/* 發票文字處理與儲存，瀏覽器與 Node 共用。 */
(function (root) {
  'use strict';
  const MAX_ROWS = 100;
  const MAX_IMAGE_LENGTH = 1_000_000;

  function isReceiptImage(image) {
    return typeof image === 'string' && image.length <= MAX_IMAGE_LENGTH &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image);
  }

  function parseText(text) {
    const candidates = [];
    const metadata = /^(?:合計|總計|小計|總額|總金額|應付|實付|實收|找零|找回|現金|信用卡|刷卡|折扣|優惠|統編|統一編號|發票|電子發票|收銀|交易|日期|時間|電話|地址|營業|店號|機號|序號|隨機碼|買方|賣方|品名|品項|項目|數量|單價|金額|稅額|稅別|未稅|含稅|免稅|營業稅|載具|會員|共\s*\d|TOTAL|SUBTOTAL|CASH|CHANGE|TAX|VISA|MASTER)/i;
    let pendingName = '';
    for (const original of String(text).slice(0, 30_000).split(/\r?\n/)) {
      const line = original.normalize('NFKC').trim()
        .replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '')
        .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '');
      if (!line || metadata.test(line) || /^\d{2,4}[-/年]\d/.test(line) || /[折折扣]扣?\s*-\d/.test(line)) {
        pendingName = '';
        continue;
      }
      // 接受「品名 數量 單價 合計」、「品名 x數量 合計」和「品名 合計」。
      const match = line.match(/^(.*?)\s+((?:(?:NT\$|\$)\s*)?(?:[xX×*]\s*)?\d+(?:\.\d+)?(?:\s*(?:[xX×*]\s*)?(?:NT\$|\$)?\s*\d+(?:\.\d+)?){0,2})\s*(?:元)?$/);
      const continuation = pendingName && line.match(/^(?:[xX×*]\s*)?\d+(?:\.\d+)?(?:\s+(?:NT\$|\$)?\s*\d+(?:\.\d+)?){0,2}\s*(?:元)?$/);
      if ((!match || !/[\p{L}]/u.test(match[1])) && !continuation) {
        pendingName = /[\p{L}]/u.test(line) && !/[\d]{5}/.test(line) ? line.slice(0, 80) : '';
        continue;
      }
      const name = (continuation ? pendingName : match[1]).replace(/\s*\$$/, '').trim();
      const numbers = (continuation ? line : match[2]).match(/\d+(?:\.\d+)?/g).map(Number);
      pendingName = '';
      if (!name || metadata.test(name) || !/[\p{L}]/u.test(name) || /[-−]\s*$/.test(name)) continue;
      const quantity = numbers.length > 1 ? numbers[0] : 1;
      const total = numbers.at(-1);
      if (!Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isFinite(total)) continue;
      candidates.push({ name: name.slice(0, 80), qty: quantity, price: Number((total / quantity).toFixed(2)), selected: false });
      if (candidates.length === MAX_ROWS) break;
    }
    return candidates;
  }

  function validateRows(rows) {
    const selected = rows.filter(row => row.selected);
    if (!selected.length) throw Error('請至少勾選一項要加入的物品');
    if (selected.length > MAX_ROWS) throw Error('每次最多匯入 100 項物品');
    return selected.map((row, index) => {
      const name = String(row.name || '').trim();
      const qty = Number(row.qty);
      const price = row.price === '' ? '' : Number(row.price);
      const target = Number(row.target);
      const expiry = row.expiry || '';
      if (!name || name.length > 80) throw Error(`第 ${index + 1} 項請填寫 1～80 字的品名`);
      if (row.qty === '' || !Number.isSafeInteger(qty) || qty < 1) throw Error(`「${name}」的數量必須是正整數`);
      if (price !== '' && (!Number.isFinite(price) || price < 0)) throw Error(`「${name}」的單價必須是零或正數`);
      if (row.target === '' || !Number.isSafeInteger(target) || target < 0) throw Error(`「${name}」的補貨門檻必須是非負整數`);
      if (expiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || new Date(expiry + 'T00:00:00Z').toISOString().slice(0, 10) !== expiry)) {
        throw Error(`「${name}」的到期日格式不正確`);
      }
      return { name, qty, price, target, expiry, category: String(row.category || '其他'), location: String(row.location || '') };
    });
  }

  function validateReceipts(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw Error('備份的發票資料格式不正確');
    const ids = new Set();
    return value.map(receipt => {
      if (!receipt || typeof receipt.id !== 'string' || !receipt.id || ids.has(receipt.id) ||
          !isReceiptImage(receipt.image) || !Number.isFinite(receipt.createdAt) || receipt.createdAt < 0) {
        throw Error('備份包含無效或重複的發票照片');
      }
      ids.add(receipt.id);
      return { id: receipt.id, image: receipt.image, createdAt: receipt.createdAt, name: String(receipt.name || '發票').slice(0, 100) };
    });
  }

  // 同步寫入，任一鍵失敗就還原先前值，避免只寫入一部分庫存。
  function writeStorage(storage, entries) {
    const previous = entries.map(([key]) => [key, storage.getItem(key)]);
    const written = [];
    try {
      entries.forEach(([key, value], index) => {
        storage.setItem(key, value);
        written.push(previous[index]);
      });
    } catch (error) {
      for (const [key, value] of written.reverse()) {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      }
      throw error;
    }
  }

  const api = { parseText, validateRows, validateReceipts, isReceiptImage, writeStorage, MAX_ROWS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReceiptCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
