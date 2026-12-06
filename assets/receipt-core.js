/* 發票文字處理與儲存，瀏覽器與 Node 共用。 */
(function (root) {
  'use strict';
  const MAX_ROWS = 100;
  const MAX_IMAGE_LENGTH = 1_000_000;

  function isReceiptImage(image) {
    return typeof image === 'string' && image.length <= MAX_IMAGE_LENGTH &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image);
  }

  function parseProductCodeLine(line, pendingName) {
    const codeLine = line.match(/^\d{5,12}\s+(.+)$/);
    if (!codeLine) return null;
    const details = codeLine[1];
    const quantityMatch = details.match(/^(?:(\d+|[Il])\s*[x×*]|[x×*]\s*(\d+)\s+)\s*(?=\d|$)/i);
    const taxMark = /\d\s*T$/i.test(details);
    if (!quantityMatch && !(pendingName && /\s+\d+(?:\.\d{1,2})?\s*T$/i.test(details))) return null;
    let name = pendingName;
    if (!/[\u3400-\u9fff]/.test(name)) {
      const words = name.match(/[\p{L}\d]+/gu) || [];
      // 避免把切成多個短片段的 OCR 雜訊當作商品名稱。
      if (words.join('').length < 3 || (words.length >= 4 && words.every(word => word.length <= 3))) name = '';
    }

    const quantityText = quantityMatch && (quantityMatch[1] || quantityMatch[2]);
    const quantity = Number(quantityText?.replace(/^[Il]$/i, '1')) || '';
    const amounts = quantityMatch && details.slice(quantityMatch[0].length).replace(/\s*T$/i, '')
      .trim().match(/^(\d+(?:\.\d{1,2})?)(?:\s+(\d+(?:\.\d{1,2})?))?$/);
    let price = '';
    if (quantity && amounts) {
      const first = Number(amounts[1]);
      if (amounts[2] !== undefined && Math.round(first * quantity * 100) === Math.round(Number(amounts[2]) * 100)) price = first;
      if (amounts[2] === undefined && quantity === 1 && taxMark) price = first;
    }
    return { name, qty: Number.isSafeInteger(quantity) && quantity > 0 ? quantity : '', price, selected: false };
  }

  function paperSpan(length, sampleStep, coverage) {
    let start = -1;
    let bestStart = 0;
    let bestEnd = 0;
    for (let position = 0; position <= length; position += sampleStep) {
      if (position < length && coverage(position)) {
        if (start < 0) start = position;
      } else if (start >= 0) {
        if (position - start > bestEnd - bestStart) [bestStart, bestEnd] = [start, position];
        start = -1;
      }
    }
    if (start >= 0 && length - start > bestEnd - bestStart) return [start, length];
    return [bestStart, bestEnd];
  }

  function findReceiptRegion(pixels, width, height) {
    const step = Math.max(1, Math.floor(Math.max(width, height) / 160));
    const neutralPaper = (x, y) => {
      const i = (y * width + x) * 4;
      const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
      return red + green + blue >= 522 && Math.max(red, green, blue) - Math.min(red, green, blue) <= 40;
    };
    const topSample = Math.floor(height * .15);
    const bottomSample = Math.floor(height * .85);
    const [left, right] = paperSpan(width, step, x => {
      let hits = 0;
      for (let y = topSample; y < bottomSample; y += step) if (neutralPaper(x, y)) hits++;
      return hits * step / (bottomSample - topSample) >= .58;
    });
    const span = right - left;
    if (span < width * .27 || span > width * .84 || left > width * .43 || right < width * .57) return null;

    const [top, bottom] = paperSpan(height, step, y => {
      let hits = 0;
      for (let x = left; x < right; x += step) if (neutralPaper(x, y)) hits++;
      return hits * step / span >= .53;
    });
    if (bottom - top < height * .48) return null;
    const inset = Math.max(1, Math.round(span * .012));
    return { x: left + inset, y: top, width: span - 2 * inset, height: bottom - top };
  }

  function enhanceReceiptPixels(pixels, width, height, reduceRed = false) {
    const stride = width + 1;
    const sums = new Uint32Array(stride * (height + 1));
    const gray = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const pixel = index * 4;
        const red = pixels[pixel], green = pixels[pixel + 1], blue = pixels[pixel + 2];
        gray[index] = reduceRed && red >= 150 && red - green > 25 && red - blue > 15
          ? red : (77 * red + 150 * green + 29 * blue) >> 8;
        rowSum += gray[index];
        sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + rowSum;
      }
    }
    // 每個像素以附近的紙張亮度為基準，降低陰影對文字的影響。
    const radius = Math.max(12, Math.min(50, Math.round(width * 0.034)));
    for (let y = 0; y < height; y++) {
      const top = Math.max(0, y - radius);
      const bottom = Math.min(height, y + radius + 1);
      for (let x = 0; x < width; x++) {
        const left = Math.max(0, x - radius);
        const right = Math.min(width, x + radius + 1);
        const sum = sums[bottom * stride + right] - sums[bottom * stride + left] -
          sums[top * stride + right] + sums[top * stride + left];
        const background = sum / ((bottom - top) * (right - left));
        const pixel = (y * width + x) * 4;
        const value = Math.max(0, Math.min(255, 245 + (gray[y * width + x] - background) * 3));
        pixels[pixel] = pixels[pixel + 1] = pixels[pixel + 2] = value;
      }
    }
  }

  function unitDetail(line, allowBare = false) {
    const match = line?.match(/^[^\p{L}\d$]{0,8}(\$)?\s*(\d+(?:\.\d{1,2})?)\s*[x×*]\s*(\d+|[Il|\]])\s*$/iu);
    if (!match || (!match[1] && !allowBare)) return null;
    const qty = Number(match[3].replace(/^[Il|\]]$/i, '1'));
    const price = Number(match[2]);
    return Number.isSafeInteger(qty) && qty > 0 && Number.isFinite(price) ? { qty, price } : null;
  }

  function taxDetail(line, unit, pairedReceipt) {
    const match = line.match(/^(.+?)(?:\s+|["“”'‘’：:]+)([\d][\dil]{0,9}(?:\.\d{1,2})?)\s*\[?T\s*(?:X|KX?)$/i);
    if (!match) return null;
    const name = match[1].replace(/^[^\p{L}\d]+/u, '').trim();
    const total = Number(match[2].replace(/[il]/gi, '1'));
    if (!/[\p{L}]/u.test(name)) return null;
    const verified = unit && Math.round(unit.qty * unit.price * 100) === Math.round(total * 100);
    return {
      name: name.slice(0, 80),
      qty: verified ? unit.qty : pairedReceipt || unit ? '' : 1,
      price: verified ? unit.price : pairedReceipt || unit ? '' : total,
      selected: false
    };
  }

  const invoiceProofLine = /電子發票證[明眀]聯|隨機碼\s*[:：]?\s*\d+.*總計\s*[:：]?\s*\d+/;
  const detailHeading = /^(?:[《〈(（]+)?(?:銷貨|商品|消費|交易)明細/;

  function invoiceWithoutItems(lines) {
    if (!lines.some(line => invoiceProofLine.test(line))) return false;
    return !lines.some(line => {
      if (detailHeading.test(line)) return true;
      if (taxDetail(line, null, false) || parseProductCodeLine(line, '')) return true;
      const row = line.match(/^[\p{L}][\p{L}\d ()-]{0,79}\s+(\d+)\s+(\d+(?:\.\d{1,2})?)\s+(\d+(?:\.\d{1,2})?)$/u);
      return row && Number(row[1]) > 0 && Math.round(Number(row[1]) * Number(row[2]) * 100) === Math.round(Number(row[3]) * 100);
    });
  }

  function parseText(text) {
    const candidates = [];
    const itemSectionEnd = /^(?:共\s*\d+\s*[項件]\s*小計|合計|總計|總金額|發票金額|TOTAL)\s*[:：]?\s*(?:(?:NT)?\$\s*)?\d+(?:\.\d{1,2})?\s*(?:元)?$/i;
    const metadata = /^(?:合計|總計|小計|總額|總金額|應付|實付|實收|找零|找回|現金|全支付|行動支付|悠遊卡|電子支付|福利卡|信用卡|聯名卡|卡號|卡片末四碼|刷卡|折扣|優惠|統編|統一編號|發票|電子發票|收銀|交易|日期|時間|電話|地址|營業|店號|機號|序號|隨機碼|買方|賣方|品名|品項|項目|款號|貨號|數量|單價|金額|稅額|稅別|未稅|含稅|免稅|營業稅|載具|(?:金星|商業|尊榮)?會員|共\s*\d|TOTAL|SUBTOTAL|CASH|CHANGE|TAX|VISA|MASTER)/i;
    let lines = String(text).slice(0, 30_000).split(/\r?\n/).map(original =>
      original.normalize('NFKC').trim()
        .replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '')
        .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
        .replace(/^[*+&]\d{1,4}\s+(?=[\p{L}])/u, ''));
    if (invoiceWithoutItems(lines)) return candidates;
    const heading = lines.findIndex(line => detailHeading.test(line));
    if (heading > 0 && lines.slice(0, heading).some(line => invoiceProofLine.test(line))) lines = lines.slice(heading + 1);
    const unitBeforeName = lines.some((line, index) => {
      const unit = unitDetail(lines[index - 1], true);
      const candidate = unit && taxDetail(line, unit, true);
      return candidate && candidate.qty !== '';
    });
    const embeddedMetadata = /隨機碼\s*[:：]?\s*\d|(?:^|[\s|\]])(?:發票合計|電子支付|刷卡金額|商店代號|端末機編號)\s*[:：]?\s*\$?\d/;
    // 有多筆明確的商品編號與數量時，單獨出現的數字不算商品。
    const codedReceipt = lines.filter(line => parseProductCodeLine(line, '')).length >= 2;
    const pairedReceipt = lines.filter(line => unitDetail(line)).length >= 2;
    let pendingName = '';
    for (const [index, line] of lines.entries()) {
      if (candidates.length && itemSectionEnd.test(line)) break;
      if (!line || embeddedMetadata.test(line) || metadata.test(line.replace(/^[^\p{L}\d]+/u, '')) || /^\d{2,4}[-/年]\d/.test(line) || /[折折扣]扣?\s*-\d/.test(line) || /印花|全店積分|福利點|本次點數/.test(line)) {
        pendingName = '';
        continue;
      }
      const product = parseProductCodeLine(line, pendingName);
      if (product) {
        candidates.push(product);
        pendingName = '';
        if (candidates.length === MAX_ROWS) break;
        continue;
      }
      const leadingUnit = unitBeforeName ? unitDetail(lines[index - 1], true) : null;
      const taxed = taxDetail(line, leadingUnit || unitDetail(lines[index + 1]), pairedReceipt || unitBeforeName);
      if (taxed) {
        candidates.push(taxed);
        pendingName = '';
        if (candidates.length === MAX_ROWS) break;
        continue;
      }
      if (pairedReceipt || unitBeforeName) continue;
      if (codedReceipt) {
        pendingName = /[\p{L}]/u.test(line) && !/\d{5,}/.test(line) ? line.slice(0, 80) : '';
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

  function receiptTextScore(text) {
    return parseText(text).reduce((score, item) => {
      if (!item.name) return score;
      if (item.qty !== '' && item.price !== '') return score + 3;
      return score + 1;
    }, 0);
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

  const api = { parseText, receiptTextScore, enhanceReceiptPixels, findReceiptRegion, validateRows, validateReceipts, isReceiptImage, writeStorage, MAX_ROWS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReceiptCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
