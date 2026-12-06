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
    let name = pendingName.replace(/^\*\s*(?=\p{L})/u, '');
    if (!/[\u3400-\u9fff]/.test(name)) {
      const words = name.match(/[\p{L}\d]+/gu) || [];
      // 避免把切成多個短片段的 OCR 雜訊當作商品名稱。
      if (words.join('').length < 3 || (words.length >= 4 && words.every(word => word.length <= 3))) name = '';
    }

    const quantityText = quantityMatch && (quantityMatch[1] || quantityMatch[2]);
    const quantity = Number(quantityText?.replace(/^[Il]$/i, '1')) || '';
    const amounts = quantityMatch && details.slice(quantityMatch[0].length).replace(/\s*T$/i, '')
      .trim().match(/^\$?\s*(\d+(?:\.\d{1,2})?)(?:(?:\s+\$?\s*|\$\s*)(\d+(?:\.\d{1,2})?))?$/);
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
    const match = line?.match(/^[^\p{L}\d$]{0,8}(\$)?\s*(\d+(?:\.\d{1,2})?)\s*[x×*]\s*(\d+|[Il|\]])\s*(?:特價)?$/iu);
    if (!match || (!match[1] && !allowBare)) return null;
    const qty = Number(match[3].replace(/^[Il|\]]$/i, '1'));
    const price = Number(match[2]);
    return Number.isSafeInteger(qty) && qty > 0 && Number.isFinite(price) ? { qty, price } : null;
  }

  function taxDetail(line, unit, pairedReceipt) {
    const match = line.match(/^(.+?)(?:\s+\$?|["“”'‘’：:]+)([\d][\dil]{0,9}(?:\.\d{1,2})?)\s*(?:\[?T\s*(?:X|KX?)|促T)\s*[|!,()]*$/i);
    if (!match) return null;
    const name = match[1].replace(/^.{1,10}?\s{2,}(?=\([A-Z]\)\p{Script=Han})/u, '')
      .replace(/^[^\p{L}\d(]+/u, '').trim();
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

  function calculatedDetail(line, previous) {
    const match = line.match(/^(?:(.*?)\s+)?\$?(\d+(?:\.\d{1,2})?)(\s*[x×*]\s*)(\d+(?:\.\d{1,2})?)\s+\$?(\d+(?:\.\d{1,2})?)\s*(?:T\s*[XK]?|XX)(?:\s+[a-z])?\s*[|!]*$/iu);
    if (!match) {
      const qtyOnly = line.match(/^(?:[^\d\s]{1,5}\s+)?(\d+)(Q|0)\s+(\d+(?:\.\d{1,2})?)\s*TX\s*[|!]*$/i);
      const pricedCode = qtyOnly && previous?.match(/^[^\p{L}\d]*([\w-]+)\s+\$?(\d+(?:\.\d{1,2})?)\s*[@0]\s*[|!]*$/u);
      if (!pricedCode || !/[A-Z]/i.test(pricedCode[1])) return null;
      const qty = Number(qtyOnly[1]), price = Number(pricedCode[2]);
      if (!Number.isSafeInteger(qty) || qty < 1 || Math.round(price * qty * 100) !== Math.round(Number(qtyOnly[3]) * 100)) return null;
      return { name: pricedCode[1], qty, price, selected: false };
    }
    const name = (match[1] || previous || '').replace(/^[^\p{L}\d]+/u, '').trim();
    const quantityFirst = match[3] === '*';
    const qty = Number(match[quantityFirst ? 2 : 4]);
    const price = Number(match[quantityFirst ? 4 : 2]);
    const total = Number(match[5]);
    if (!/\p{L}/u.test(name) || !Number.isSafeInteger(qty) || qty < 1 || Math.round(price * qty * 100) !== Math.round(total * 100)) return null;
    return { name: name.slice(0, 80), qty, price, selected: false };
  }

  const invoiceProofLine = /電子發票證[明眀]聯|隨機碼\s*[:：]?\s*\d+.*總計\s*[:：]?\s*\d+/;
  const detailHeading = /^(?:[《〈(（|]+\s*)?(?:銷貨|商品|消費|交易|購買|購物|銷售)明細/;

  function invoiceWithoutItems(lines) {
    if (!lines.some(line => invoiceProofLine.test(line))) return false;
    return !lines.some(line => {
      if (detailHeading.test(line)) return true;
      if (taxDetail(line, null, false) || calculatedDetail(line) || parseProductCodeLine(line, '')) return true;
      const row = line.match(/^[\p{L}][\p{L}\d ()-]{0,79}\s+(\d+)\s+(\d+(?:\.\d{1,2})?)\s+(\d+(?:\.\d{1,2})?)$/u);
      return row && Number(row[1]) > 0 && Math.round(Number(row[1]) * Number(row[2]) * 100) === Math.round(Number(row[3]) * 100);
    });
  }

  function boxBounds(poly) {
    if (!Array.isArray(poly) || poly.length !== 4) return null;
    const xs = poly.map(point => point[0]), ys = poly.map(point => point[1]);
    if (!xs.concat(ys).every(Number.isFinite)) return null;
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  function boxOverlap(a, b) {
    const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const intersection = width * height;
    const area = rect => (rect.right - rect.left) * (rect.bottom - rect.top);
    return intersection / (area(a) + area(b) - intersection);
  }

  function reconcileReceiptNames(items, alternate, rows) {
    const key = name => name.normalize('NFKC').replace(/\s+/g, '');
    const knownNames = new Set(rows.map(row => key(row.name)));
    return items.map(item => {
      const name = key(item.text);
      if (!knownNames.has(name) || !name || item.score >= .9) return item;
      const bounds = boxBounds(item.poly);
      if (!bounds) return item;
      const chars = [...name];
      let best = item;
      for (const candidate of alternate) {
        if (candidate.score < item.score + .07 || candidate.score <= best.score) continue;
        const alternativeChars = [...key(candidate.text)];
        if (alternativeChars.length !== chars.length ||
            chars.filter((char, index) => char !== alternativeChars[index]).length !== 1) continue;
        const otherBounds = boxBounds(candidate.poly);
        if (otherBounds && boxOverlap(bounds, otherBounds) >= .7) best = candidate;
      }
      return best === item ? item : { ...item, text: best.text, score: best.score };
    });
  }

  function receiptTextFromBoxes(items) {
    const boxes = [];
    for (const { text, poly } of items.slice(0, 600)) {
      const bounds = boxBounds(poly);
      if (!text?.trim() || !bounds) continue;
      const { left, right, top, bottom } = bounds;
      const height = bottom - top;
      if (height <= 0 || right <= left) continue;
      const value = text.trim().normalize('NFKC');
      const stackedAmounts = height > (right - left) * 1.5 &&
        /^\d+(?:\.\d{1,2})?(?:\s+\d+(?:\.\d{1,2})?){1,2}$/.test(value);
      if (stackedAmounts) {
        const amounts = value.split(/\s+/);
        const rowHeight = height / amounts.length;
        amounts.forEach((amount, index) => boxes.push({
          text: amount, left, right, height: rowHeight, y: top + (index + .5) * rowHeight
        }));
      // 窄邊上直排的店名和印花不參與橫式商品列。
      } else if (value.length <= 2 || height <= (right - left) * 1.5) {
        boxes.push({ text: value, left, right, height, y: (top + bottom) / 2 });
      }
    }
    boxes.sort((a, b) => a.y - b.y || a.left - b.left);
    const lines = [];
    for (const box of boxes) {
      const line = lines.at(-1);
      const sharesRow = line && Math.abs(line.y - box.y) <= Math.min(line.height, box.height) * .43 &&
        line.parts.every(part => Math.min(part.right, box.right) - Math.max(part.left, box.left) <
          Math.min(part.right - part.left, box.right - box.left) * .25);
      if (sharesRow) line.parts.push(box);
      else lines.push({ y: box.y, height: box.height, parts: [box] });
    }
    return lines.map(line => line.parts.sort((a, b) => a.left - b.left).map(box => box.text).join('  ')).join('\n');
  }

  function receiptLines(text) {
    return String(text).slice(0, 30_000).split(/\r?\n/).map(original =>
      original.normalize('NFKC').trim()
        .replace(/ {2,}([一二三四五六七八九]) {2,}(?=\$?\d+(?:[.,]\d+)?(?:\s|T|$))/gi,
          (_, digit) => '  ' + ('一二三四五六七八九'.indexOf(digit) + 1) + '  ')
        .replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '')
        .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
        .replace(/^[*+&]\d{1,4}\s+(?=[\p{L}])/u, '')
        .replace(/^\s*[|「」]+\s*|\s*[|!]+$/g, '')
        .replace(/^[A-Z]{1,3}\s+(?=(?:小計|合計|總計|總金額)\s*(?:[:：$]|\d))/i, '')).filter(Boolean);
  }

  function subtotalCents(line) {
    const match = line.match(/^[^\p{L}\d]*(?:小計(?:金額)?|合計|總計|總金額)(?:\s*[:：]?\s*(?:\d+\s*件\s*)?|\s{2,}\p{L}{1,4}\s{2,})\$?\s*(\d+(?:\.\d{1,2})?)$/u);
    return match ? Math.round(Number(match[1]) * 100) : null;
  }

  function parseText(text) {
    const candidates = [];
    const itemSectionEnd = /^(?:共\s*\d+\s*[項件]\s*小計|合計|總計|小計(?:金額)?|應付金額|總金額|發票金額|TOTAL)\s*[:：]?\s*(?:(?:NT)?\$\s*)?\d+(?:\.\d{1,2})?\s*(?:元)?$/i;
    const metadata = /^(?:合計|總計|小計|總額|總金額|總數量|應付|實付|實收|付台幣|找零|找回|找錢|現金|付款別|全支付|行動支付|悠遊卡|電子支付|福利卡|信用卡|聯名卡|卡號|卡片末四碼|刷卡|折扣|優惠|統編|統一編號|發票|電子發票|收銀|交易|日期|時間|電話|地址|營業|店號|店名|門市|機號|序號|收據|OP[:：]|隨機碼|買方|賣方|品名|品項|項目|款號|貨號|數量|單價|金額|稅額|稅別|未稅|含稅|免稅|營業稅|載具|(?:金星|商業|尊榮)?會員|共\s*\d|TOTAL|SUBTOTAL|CASH|CHANGE|TAX|VISA|MASTER)/i;
    let lines = receiptLines(text);
    if (invoiceWithoutItems(lines)) return candidates;
    const heading = lines.findIndex(line => detailHeading.test(line));
    if (heading >= 0) lines = lines.slice(heading + 1);
    const unitBeforeName = lines.some((line, index) => {
      const unit = unitDetail(lines[index - 1], true);
      const candidate = unit && taxDetail(line, unit, true);
      return candidate && candidate.qty !== '';
    });
    const embeddedMetadata = /隨機碼\s*[:：]?\s*\d|(?:^|[\s|\]])(?:發票合計|電子支付|刷卡金額|商店代號|端末機編號)\s*[:：]?\s*\$?\d/;
    // 有多筆明確的商品編號與數量時，單獨出現的數字不算商品。
    const codedReceipt = lines.filter(line => parseProductCodeLine(line, '')).length >= 2;
    const pairedReceipt = lines.filter(line => unitDetail(line)).length >= 2;
    const calculatedRows = lines.map((line, index) => {
      const previous = lines[index - 1];
      return calculatedDetail(line, previous && !metadata.test(previous) && !/印花|積分|點數/.test(previous) ? previous : '');
    });
    const confirmed = [];
    let pendingName = '';
    for (const [index, line] of lines.entries()) {
      if (itemSectionEnd.test(line)) break;
      if (!line || embeddedMetadata.test(line) || metadata.test(line.replace(/^[^\p{L}\d]+/u, '')) || /^\d{2,4}[-/年]\d/.test(line) || /[折折扣]扣?\s*-\d/.test(line) || /印花|全店積分|福利點|本次點數/.test(line)) {
        pendingName = '';
        continue;
      }
      const calculated = calculatedRows[index];
      if (calculated) {
        candidates.push(calculated);
        confirmed.push(calculated);
        pendingName = '';
        if (candidates.length === MAX_ROWS) break;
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
        confirmed.push(taxed);
        pendingName = '';
        if (candidates.length === MAX_ROWS) break;
        continue;
      }
      if (pairedReceipt || unitBeforeName || /^\$?\d+\s*[x×*]/i.test(line)) continue;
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
    // 只有在明確商品列的總額吻合票面小計時，才捨棄其他未確認的候選列。
    if (confirmed.length && confirmed.every(item => item.qty !== '' && item.price !== '')) {
      const cents = confirmed.reduce((sum, item) => sum + Math.round(item.qty * item.price * 100), 0);
      if (cents > 0 && lines.some(line => subtotalCents(line) === cents)) return confirmed;
    }
    return candidates;
  }

  function isProofOnly(text) {
    return invoiceWithoutItems(receiptLines(text));
  }

  function receiptHasTotal(text) {
    return receiptLines(text).some(line => subtotalCents(line) > 0);
  }

  function receiptBalances(text, rows) {
    if (!rows.length || rows.some(item => item.qty === '' || item.price === '')) return false;
    const cents = rows.reduce((sum, item) => sum + Math.round(item.qty * item.price * 100), 0);
    return cents > 0 && receiptLines(text).some(line => subtotalCents(line) === cents);
  }

  function receiptTextScore(text) {
    const lines = receiptLines(text);
    const rows = parseText(text);
    if (!rows.length) return 0;
    let strongest = 0;
    let verified = 0;
    for (const row of rows) {
      if (!row.name || row.qty === '' || row.price === '') continue;
      const han = [...row.name.matchAll(/\p{Script=Han}/gu)].length;
      const nameScore = Math.max(0, Math.min(han, 8) + (han || /[\p{L}]{3}/u.test(row.name) ? 1 : 0) -
        (/\s{3,}|[|§]|^[a-z]{1,3}\s+\p{Script=Han}/u.test(row.name) ? 3 : 0));
      const confirmed = lines.some((line, index) => {
        const item = calculatedDetail(line, lines[index - 1]) ||
          taxDetail(line, unitDetail(lines[index - 1], true) || unitDetail(lines[index + 1]), false);
        return item?.name === row.name && item.qty === row.qty && item.price === row.price;
      });
      strongest = Math.max(strongest, nameScore);
      if (confirmed) verified += 8 + nameScore;
    }
    const balanced = receiptBalances(text, rows);
    return strongest + verified + (balanced ? (verified ? 4 : 8) : 0);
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

  const api = { parseText, receiptHasTotal, receiptBalances, receiptTextFromBoxes, reconcileReceiptNames, isProofOnly, receiptTextScore, enhanceReceiptPixels, findReceiptRegion, validateRows, validateReceipts, isReceiptImage, writeStorage, MAX_ROWS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReceiptCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
