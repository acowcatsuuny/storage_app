// 執行前需讓 NODE_PATH 包含 jsdom，測試不會連網或讀取真實庫存。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const flush = () => new Promise(resolve => setTimeout(resolve, 10));
const image = 'data:image/jpeg;base64,/9j/AA==';

function setup({ userAgent, session = [] } = {}) {
  const dom = new JSDOM(source('index.html'), { url: 'https://test.invalid/storage_app/', runScripts: 'outside-only' });
  const w = dom.window;
  w.scrollTo = () => {};
  for (const [key, value] of session) w.sessionStorage.setItem(key, value);
  if (userAgent) Object.defineProperty(w.navigator, 'userAgent', { value: userAgent });
  w.localStorage.setItem('daily_pantry_wireframe_v1', JSON.stringify([{ id: 'old', name: '既有物品', category: '其他', qty: 7, target: 1, history: [{ type: 'restock', at: 1, quantity: 7, before: 0, after: 7 }] }]));
  w.localStorage.setItem('daily_pantry_pen_emoji_fix_v15', '1');
  w.URL.createObjectURL = () => 'blob:test';
  w.URL.revokeObjectURL = () => {};
  w.Image = class { width = 500; height = 1000; async decode() {} };
  w.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage() {} });
  w.HTMLCanvasElement.prototype.toDataURL = () => image;
  const workers = [];
  w.Worker = class {
    constructor() { this.terminated = false; workers.push(this); }
    postMessage() { queueMicrotask(() => this.onmessage({ data: { type: 'result', text: '牛奶 2 50 100\n麵包 1 35\n總計 135' } })); }
    terminate() { this.terminated = true; }
  };
  for (const file of ['receipt-core.js', 'receipts.js', 'barcode.js', 'app.js']) w.eval(source('assets/' + file));
  const $ = id => w.document.getElementById(id);
  const stored = () => JSON.parse(w.localStorage.getItem('daily_pantry_wireframe_v1'));
  async function choose(id = 'receiptFile') {
    Object.defineProperty($(id), 'files', { configurable: true, value: [new w.File(['sample'], '發票.jpg', { type: 'image/jpeg' })] });
    $(id).dispatchEvent(new w.Event('change'));
    await flush();
  }
  async function read() {
    await choose();
    $('recognizeReceipt').click();
    await flush();
    $('receiptParseText').click();
    $('receiptClassify').click();
  }
  return { w, $, dom, choose, read, stored, workers };
}

test('正常入口選圖與辨識，修正、勾選後匯入，照片只保存一份，備份往返', async () => {
  const { w, $, dom, read, stored } = setup();
  w.document.querySelector('[data-view="receipt"]').click();
  assert($('receiptScreen').classList.contains('show'));
  assert.equal($('receiptFile').type, 'file');
  assert.equal($('receiptFile').accept, 'image/*');
  assert.equal($('receiptFile').hasAttribute('capture'), false, '發票匯入應讓使用者選擇既有照片');
  await read();
  const cards = $('receiptRows').children;
  assert.equal(cards.length, 2);
  assert.equal(cards[0].querySelector('[data-field="name"]').closest('details'), null);
  assert.equal(cards[0].querySelector('[data-field="category"]').closest('details').open, false);
  assert.equal($('receiptRawText').closest('#receiptTextStage').hidden, true);
  assert.equal(stored().length, 1);
  $('receiptImport').click();
  assert.match($('receiptMessage').textContent, /勾選/);
  cards[0].querySelector('[data-field="name"]').value = '修正牛奶';
  cards[0].querySelector('[data-field="selected"]').checked = true;
  $('receiptImport').click();
  const items = stored();
  assert.equal(items.length, 2);
  assert.equal(items[0].name, '修正牛奶');
  assert.equal(items[0].qty, 2);
  assert.equal(items[0].price, 50);
  assert.equal(items[1].qty, 7);
  assert.equal(JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1')).length, 1);
  $('receiptImport').click();
  assert.equal(stored().length, 2);
  w.document.querySelector('[data-action="detail"]').click();
  w.document.querySelector('[data-action="receipt-view"]').click();
  assert.equal($('modalBody').querySelector('img').getAttribute('src'), image);
  let exported;
  w.Blob = class { constructor(parts) { exported = parts.join(''); } };
  w.HTMLAnchorElement.prototype.click = () => {};
  $('exportData').click();
  const backup = JSON.parse(exported);
  assert.equal(backup.receipts[0].image, image);
  assert.equal(backup.stock[0].receiptId, backup.receipts[0].id);
  Object.defineProperty($('importFile'), 'files', { configurable: true, value: [{ text: async () => exported }] });
  $('importFile').dispatchEvent(new w.Event('change'));
  await flush();
  $('modalActions').lastElementChild.click();
  assert.deepEqual(stored(), backup.stock);
  // 編輯物品後仍保留發票連結。
  w.document.querySelector('[data-action="detail"]').click();
  w.document.querySelector('[data-action="edit"]').click();
  $('itemName').value = '編輯後';
  $('itemForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(stored()[0].receiptId, backup.receipts[0].id);
  dom.window.close();
});

test('第二個寫入失敗時復原照片與庫存，重試只建立一次', async () => {
  const { w, $, dom, read, stored } = setup();
  await read();
  $('receiptSelectAll').click();
  const originalSet = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = function (key, value) { if (key === 'daily_pantry_wireframe_v1') throw Error('quota'); return originalSet.call(this, key, value); };
  $('receiptImport').click();
  assert.equal(stored().length, 1);
  assert.equal(w.localStorage.getItem('daily_pantry_receipts_v1'), null);
  assert.equal($('receiptRows').children.length, 2);
  assert.match($('receiptMessage').textContent, /儲存失敗/);
  w.Storage.prototype.setItem = originalSet;
  $('receiptImport').click();
  assert.equal(stored().length, 3);
  assert.equal(JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1')).length, 1);
  dom.window.close();
});

test('初始化期間取消會終止 Worker，遲到的結果不會寫入新草稿', async () => {
  const { w, $, dom, choose, stored } = setup();
  let worker;
  w.Worker = class {
    constructor() { worker = this; this.terminated = false; }
    postMessage() {}
    terminate() { this.terminated = true; }
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  $('discardReceipt').click();
  await flush();
  assert.equal(worker.terminated, true);
  await choose();
  worker.onmessage({ data: { type: 'result', text: '舊結果 50' } });
  assert.equal($('receiptRows').children.length, 0);
  assert.equal(stored().length, 1);
  dom.window.close();
});

test('辨識引擎初始化失敗會終止 Worker 並允許重新辨識', async () => {
  const { w, $, dom, choose, stored } = setup();
  let worker;
  w.Worker = class {
    constructor() { worker = this; this.terminated = false; }
    postMessage() { queueMicrotask(() => this.onmessage({ data: { type: 'error' } })); }
    terminate() { this.terminated = true; }
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.equal(worker.terminated, true);
  assert.equal($('recognizeReceipt').disabled, false);
  assert.match($('receiptMessage').textContent, /辨識未完成/);
  assert.equal(stored().length, 1);
  dom.window.close();
});

test('舊備份可還原、無效照片備份不覆蓋資料', async () => {
  const { w, $, dom, stored } = setup();
  const before = stored();
  const input = data => Object.defineProperty($('importFile'), 'files', { configurable: true, value: [{ text: async () => JSON.stringify(data) }] });
  input({ stock: [], shopping: [], receipts: [{ id: 'bad', image: 'javascript:alert(1)' }] });
  $('importFile').dispatchEvent(new w.Event('change'));
  await flush();
  assert.deepEqual(stored(), before);
  input({ stock: [{ id: 'restored', name: '舊版備份物品', qty: 3, target: 1 }], shopping: [] });
  $('importFile').dispatchEvent(new w.Event('change'));
  await flush();
  $('modalActions').lastElementChild.click();
  assert.equal(stored()[0].name, '舊版備份物品');
  assert.deepEqual(JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1')), []);
  dom.window.close();
});


test('另頁更新庫存時停止匯入，保留草稿供使用者處理', async () => {
  const { w, $, dom, read, stored } = setup();
  await read();
  $('receiptSelectAll').click();
  const changed = [...stored(), { id: 'other-tab', name: '另一頁新增物品', qty: 1, target: 0 }];
  w.localStorage.setItem('daily_pantry_wireframe_v1', JSON.stringify(changed));
  $('receiptImport').click();
  assert.deepEqual(stored(), changed);
  assert.match($('receiptMessage').textContent, /另一個頁面/);
  assert.equal(w.localStorage.getItem('daily_pantry_receipts_v1'), null);
  assert.equal($('receiptRows').children.length, 2);
  dom.window.close();
});

test('辨識後可只存附件，稍後匯入共用同一張照片，備份也含附件', async t => {
  const { w, $, dom, read, stored } = setup();
  t.after(() => dom.window.close());
  await read();
  const save = $('receiptSaveAttachment');
  assert.ok(save, '發票頁應提供只儲存附件的操作');
  save.click();
  assert.equal(stored().length, 1);
  const [attachment] = JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1'));
  assert.equal(attachment.image, image);
  assert.equal(save.disabled, true);
  assert.equal($('receiptRows').children.length, 2);
  $('receiptArchive').querySelector('button').click();
  assert.equal($('modalBody').querySelector('img').getAttribute('src'), image);
  $('modalActions').querySelector('button').click();

  let exported;
  w.Blob = class { constructor(parts) { exported = parts.join(''); } };
  w.HTMLAnchorElement.prototype.click = () => {};
  $('exportData').click();
  assert.deepEqual(JSON.parse(exported).receipts, [attachment]);

  $('receiptRows').querySelector('[data-field="selected"]').checked = true;
  $('receiptImport').click();
  assert.equal(stored().length, 2);
  assert.equal(stored()[0].receiptId, attachment.id);
  assert.deepEqual(JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1')), [attachment]);
});

test('發票照片使用解碼後的點陣圖縮放，並在準備完成後釋放圖片', async () => {
  const { w, $, dom, choose } = setup();
  let drawn;
  let closed = false;
  const bitmap = { width: 4080, height: 3060, close() { closed = true; } };
  w.createImageBitmap = async () => bitmap;
  w.HTMLCanvasElement.prototype.getContext = function () {
    return { fillRect() {}, drawImage(source) { drawn = [source, this.canvas.width, this.canvas.height]; }, canvas: this };
  };
  await choose();
  assert.deepEqual(drawn, [bitmap, 2000, 1500]);
  assert.equal(closed, true);
  assert.equal($('recognizeReceipt').disabled, false);
  dom.window.close();
});

test('主要 OCR 引擎失敗時切換備用 Worker，保留草稿且可正常查看明細', async () => {
  const { w, $, dom, read, stored } = setup();
  const created = [];
  $('receiptEngine').value = 'paddle';
  w.Worker = class {
    constructor(url, options) {
      this.script = url.pathname;
      this.type = options?.type;
      created.push(this);
    }
    postMessage() {
      const data = this.type === 'module' ? { type: 'error' } : { type: 'result', text: '玻璃盆栽 1 49' };
      queueMicrotask(() => this.onmessage({ data }));
    }
    terminate() { this.terminated = true; }
  };
  await read();
  assert.equal(created.length, 2);
  assert.deepEqual(created.map(worker => worker.script.split('/').at(-1)), ['receipt-paddle-worker.mjs', 'receipt-ocr-worker.js']);
  assert(created.every(worker => worker.terminated));
  assert.equal($('receiptRows').querySelector('[data-field="name"]').value, '玻璃盆栽');
  assert.equal(stored().length, 1);
  dom.window.close();
});

test('快速解碼卡住時自動改用瀏覽器圖片讀取，遲到的點陣圖會釋放', async () => {
  const { w, $, dom, choose } = setup();
  const time = w.setTimeout.bind(w);
  w.setTimeout = (fn, delay, ...args) => time(fn, delay >= 4000 ? 1 : delay, ...args);
  let release;
  let closed = false;
  w.createImageBitmap = () => new Promise(resolve => { release = resolve; });
  await choose();
  assert.equal($('recognizeReceipt').disabled, false);
  release({ close() { closed = true; } });
  await flush();
  assert.equal(closed, true);
  dom.window.close();
});

test('照片讀取逾時會恢復選圖，不會將預覽留在處理中', async () => {
  const { w, $, dom, choose } = setup();
  const time = w.setTimeout.bind(w);
  w.setTimeout = (fn, delay, ...args) => time(fn, delay >= 4000 ? 1 : delay, ...args);
  w.Image = class { decode() { return new Promise(() => {}); } };
  await choose();
  assert.equal($('receiptFile').disabled, false);
  assert.match($('receiptMessage').textContent, /逾時/);
  assert($('receiptProgress').classList.contains('hidden'));
  dom.window.close();
});

test('停止辨識會保留照片以便重試或手動輸入', async () => {
  const { w, $, dom, choose } = setup();
  let worker;
  w.Worker = class {
    constructor() { worker = this; }
    postMessage() {}
    terminate() { this.terminated = true; }
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.equal($('discardReceipt').textContent, '停止辨識');
  $('discardReceipt').click();
  assert(worker.terminated);
  assert.equal($('receiptPreview').getAttribute('src'), image);
  assert.equal($('receiptAddRow').matches(':disabled'), false);
  assert.equal($('recognizeReceipt').disabled, false);
  dom.window.close();
});

test('主要引擎停在載入時切換備用；備用也卡住時保留照片並恢復操作', async () => {
  const { w, $, dom, choose } = setup();
  const time = w.setTimeout.bind(w);
  w.setTimeout = (fn, delay, ...args) => time(fn, [180_000, 30_000].includes(delay) ? 2 : delay, ...args);
  const created = [];
  $('receiptEngine').value = 'paddle';
  w.Worker = class {
    constructor(url) { this.script = url.pathname; created.push(this); }
    postMessage(data) { this.sourcePhoto = data.sourcePhoto; }
    terminate() { this.terminated = true; }
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.deepEqual(created.map(worker=>worker.script.split('/').at(-1)), ['receipt-paddle-worker.mjs','receipt-ocr-worker.js']);
  assert.equal(created[1].sourcePhoto, null);
  assert(created.every(worker=>worker.terminated));
  assert.match($('receiptMessage').textContent, /逾時/);
  assert.equal($('receiptPreview').getAttribute('src'), image);
  assert.equal($('recognizeReceipt').disabled, false);
  dom.window.close();
});

test('已收到部分明細但後續核對卡住時，顯示已有結果', async () => {
  const { w, $, dom, choose } = setup();
  const time = w.setTimeout.bind(w);
  w.setTimeout = (fn, delay, ...args) => time(fn, delay === 18_000 ? 2 : delay, ...args);
  w.Worker = class {
    postMessage() { queueMicrotask(() => this.onmessage({ data: { type: 'partial', text: '牛奶 1 50' } })); }
    terminate() {}
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.equal($('receiptRawText').value, '牛奶 1 50');
  assert.equal($('receiptRows').children.length, 0);
  assert.equal($('recognizeReceipt').disabled, false);
  dom.window.close();
});

test('已核對票面總額的部分結果可立即使用，結束後續重讀並保留照片', async () => {
  const { w, $, dom, choose } = setup();
  let worker;
  w.Worker = class {
    constructor() { worker = this; }
    postMessage() {
      queueMicrotask(() => this.onmessage({ data: { type: 'partial', text: '小雞腿 77\n合計 77' } }));
    }
    terminate() { this.terminated = true; }
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.equal($('discardReceipt').textContent, '使用目前結果');
  $('discardReceipt').click();
  await flush();
  assert(worker.terminated);
  assert.match($('receiptRawText').value, /^小雞腿 77/);
  assert.equal($('receiptRows').children.length, 0);
  assert.equal($('receiptPreview').getAttribute('src'), image);
  assert.equal($('recognizeReceipt').disabled, false);
  dom.window.close();
});

test('辨識文字先集中校對，再整理品項並開啟分類', async () => {
  const { $, dom, choose, stored } = setup();
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.equal($('receiptRawText').value, '牛奶 2 50 100\n麵包 1 35\n總計 135');
  assert.equal($('receiptRows').children.length, 0);
  $('receiptRawText').value = '鮮奶 2 50 100\n總計 100';
  $('receiptParseText').click();
  const row = $('receiptRows').firstElementChild;
  assert.equal(row.querySelector('[data-field="name"]').value, '鮮奶');
  assert.equal(row.querySelector('.receipt-item-settings').hidden, true);
  assert.equal($('receiptImport').hidden, true);
  assert.equal(stored().length, 1);
  $('receiptSelectAll').click();
  $('receiptClassify').click();
  assert.equal(row.querySelector('.receipt-item-settings').hidden, false);
  row.querySelector('[data-field="category"]').value = '食品飲料';
  $('receiptImport').click();
  assert.equal(stored()[0].category, '食品飲料');
  assert.equal(stored()[0].name, '鮮奶');
  dom.window.close();
});

test('iPhone 可選原況文字，貼入結果後可整理', async () => {
  const { $, dom, choose, workers } = setup({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)'});
  await choose();
  $('receiptEngine').value = 'live-text';
  assert.equal($('receiptEngineField').hidden, false);
  $('recognizeReceipt').click();
  await flush();
  assert.equal(workers.length, 0);
  assert.match($('receiptMessage').textContent, /原況文字/);
  $('receiptRawText').value = '蘋果 30';
  $('receiptParseText').click();
  assert.equal($('receiptRows').querySelector('[data-field="name"]').value, '蘋果');
  $('receiptEngine').value = 'paddle';
  assert.equal($('receiptEngine').value, 'paddle');
  dom.window.close();
});

test('相機照片先選辨識區，Worker 收到裁切影像並保留整張附件', async () => {
  const { w, $, dom, choose } = setup();
  const cropBlob = new w.Blob(['cropped'], { type:'image/jpeg' });
  w.createImageBitmap = async () => ({width:400,height:600,close(){}});
  let cropCall;
  w.HTMLCanvasElement.prototype.getContext = () => ({ fillRect(){}, drawImage(...args){if(args.length===9) cropCall=args.slice(1);} });
  w.HTMLCanvasElement.prototype.toBlob = callback => callback(cropBlob);
  let sent;
  w.Worker = class {
    postMessage(data) { sent=data; queueMicrotask(()=>this.onmessage({data:{type:'result',text:'蘋果 30'}})); }
    terminate() {}
  };
  assert.equal($('receiptCamera').getAttribute('capture'), 'environment');
  await choose('receiptCamera');
  assert.equal($('receiptCropTools').hidden, false);
  assert.equal($('recognizeReceipt').disabled, true);
  const left = $('receiptCropTools').querySelector('[data-crop-edge="left"]');
  left.value = 25;
  left.dispatchEvent(new w.Event('input', {bubbles:true}));
  $('receiptCropDone').click();
  $('recognizeReceipt').click();
  await flush();
  assert.deepEqual(cropCall, [100,0,300,600,0,0,300,600]);
  assert.equal(sent.image, cropBlob);
  assert.equal(sent.sourcePhoto, null);
  assert.equal($('receiptPreview').getAttribute('src'), image);
  $('receiptSaveAttachment').click();
  assert.equal(JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1'))[0].image, image);
  dom.window.close();
});

test('下載過的 PaddleOCR 模型下一次從快取讀取', async () => {
  const { prepareReceiptModel } = await import('../assets/receipt-model-cache.mjs');
  const entries = new Map();
  const cache = { async match(key) { return entries.get(key)?.clone(); },
    async put(key, response) { entries.set(key, response); } };
  let requests = 0;
  const fetchModel = async () => {requests++;return new Response('model archive');};
  const storage = { async open() { return cache; } };
  await prepareReceiptModel('PP-OCRv6_small_det', storage, fetchModel);
  const second = await prepareReceiptModel('PP-OCRv6_small_det', storage, fetchModel);
  assert.equal(requests, 1);
  assert.equal(await second.blob.text(), 'model archive');
});

test('相簿和相機照片壓縮仍過大時會縮小像素，兩個入口都能進入選區', async t => {
  for (const id of ['receiptFile', 'receiptCamera']) {
    const { w, $, dom, choose } = setup();
    t.after(() => dom.window.close());
    const attemptedWidths = [];
    w.createImageBitmap = async () => ({ width: 4032, height: 3024, close() {} });
    w.HTMLCanvasElement.prototype.toDataURL = function () {
      attemptedWidths.push(this.width);
      return this.width > 1500 ? 'data:image/jpeg;base64,' + 'A'.repeat(1_000_000) : image;
    };
    await choose(id);
    assert(attemptedWidths.some(width => width > 1500));
    assert(attemptedWidths.some(width => width <= 1500));
    assert.equal($('receiptPreview').getAttribute('src'), image);
    assert.equal($('receiptCropTools').hidden, id !== 'receiptCamera');
    assert(!$('receiptMessage').classList.contains('receipt-error'));
  }
});

test('4800 萬畫素照片可先縮小供辨識，附件仍可儲存', async t => {
  const { w, $, dom, choose } = setup();
  t.after(() => dom.window.close());
  w.createImageBitmap = async () => ({ width: 8064, height: 6048, close() {} });
  const scaled = new w.Blob(['reduced image'], { type: 'image/jpeg' });
  $('receiptEngine').value = 'paddle';
  let encodedSize, sourcePhoto;
  w.HTMLCanvasElement.prototype.toBlob = function (callback) {
    encodedSize = this.width * this.height;
    callback(scaled);
  };
  w.Worker = class {
    postMessage(data) {
      sourcePhoto = data.sourcePhoto;
      queueMicrotask(() => this.onmessage({ data: { type: 'result', text: '牛奶 50' } }));
    }
    terminate() {}
  };
  await choose();
  assert.equal($('recognizeReceipt').disabled, false);
  $('recognizeReceipt').click();
  await flush();
  assert(encodedSize > 0 && encodedSize <= 8_010_000);
  assert.equal(sourcePhoto, scaled);
  $('receiptSaveAttachment').click();
  assert.equal(JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1'))[0].image, image);
});

test('iPhone 輕量 PaddleOCR 重試一次後仍失敗才切換 Tesseract.js', async t => {
  const { w, $, dom, choose } = setup({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)'});
  t.after(() => dom.window.close());
  $('receiptEngine').value = 'paddle';
  const workers = [];
  w.Worker = class {
    constructor(url) { this.script = url.pathname.split('/').at(-1); workers.push(this); }
    postMessage(data) {
      this.data = data;
      const result = this.script === 'receipt-paddle-worker.mjs'
        ? { type: 'error' }
        : { type: 'result', text: '收納袋 49\n合計 49' };
      queueMicrotask(() => this.onmessage({ data: result }));
    }
    terminate() { this.terminated = true; }
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.deepEqual(workers.map(worker => [worker.script, worker.data.modelSize]),
    [['receipt-paddle-worker.mjs', 'tiny'], ['receipt-paddle-worker.mjs', 'tiny'], ['receipt-ocr-worker.js', undefined]]);
  assert.equal(workers[0].data.sourcePhoto.size, 4, '輕量引擎應使用已縮小的預覽 JPEG');
  assert(workers.every(worker => worker.terminated));
  assert.match($('receiptResultSource').textContent, /Tesseract\.js/);
  assert.match($('receiptRawText').value, /收納袋/);
});

test('iPhone 輕量 PaddleOCR 第二次成功時保留其結果，不啟動 Tesseract.js', async t => {
  const { w, $, dom, choose } = setup({ userAgent: 'Mozilla/5.0 (iPhone)' });
  t.after(() => dom.window.close());
  $('receiptEngine').value = 'paddle';
  const workers = [];
  w.Worker = class {
    constructor(url) {
      this.script = url.pathname.split('/').at(-1);
      this.order = workers.push(this);
    }
    postMessage(data) {
      assert.equal(data.modelSize, 'tiny');
      if (this.order === 2) assert(workers[0].terminated);
      queueMicrotask(() => this.onmessage({ data: this.order === 1
        ? { type: 'error' }
        : { type: 'result', text: '收納袋 49\n合計 49' } }));
    }
    terminate() { this.terminated = true; }
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.deepEqual(workers.map(worker => worker.script), ['receipt-paddle-worker.mjs', 'receipt-paddle-worker.mjs']);
  assert.match($('receiptResultSource').textContent, /PaddleOCR 輕量模式/);
  assert.match($('receiptRawText').value, /收納袋/);
});

test('備用引擎的可疑中文品名先要求校對，人工修正後可整理', async t => {
  const { w, $, dom, choose } = setup();
  t.after(() => dom.window.close());
  $('receiptEngine').value = 'paddle';
  w.Worker = class {
    constructor(url,options){this.main=options?.type==='module';}
    postMessage() {
      const result=this.main?{type:'error'}:{type:'result',text:'品名 數量 售價\nTARE 164 49\nIEEE PIE 1 139\nPBAEETHE 1 130\n合計 356'};
      queueMicrotask(()=>this.onmessage({data:result}));
    }
    terminate() {}
  };
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.match($('receiptResultSource').textContent, /Tesseract\.js/);
  $('receiptParseText').click();
  assert.match($('modalTitle').textContent, /先核對/);
  assert.equal($('receiptRows').children.length,0);
  $('modalActions').firstElementChild.click();
  $('receiptRawText').value='收納袋 49\n合計 49';
  $('receiptParseText').click();
  assert.equal($('receiptRows').children.length,1);
});

test('辨識途中重載會恢復發票和部分文字，iPhone 重試預選 Tesseract.js', async t => {
  const userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)';
  const first = setup({ userAgent });
  t.after(() => first.dom.window.close());
  first.$('receiptEngine').value = 'paddle';
  first.w.Worker = class {
    postMessage() { this.onmessage({ data: { type: 'partial', text: '收納袋 49' } }); }
    terminate() {}
  };
  await first.choose();
  first.$('recognizeReceipt').click();
  await flush();
  assert.equal(first.$('receiptRawText').value, '');
  const second = setup({ userAgent, session: Object.entries(first.w.sessionStorage) });
  t.after(() => second.dom.window.close());
  assert(second.$('receiptScreen').classList.contains('show'));
  assert.equal(second.$('receiptPreview').getAttribute('src'), image);
  assert.equal(second.$('receiptRawText').value, '收納袋 49');
  assert.match(second.$('receiptMessage').textContent, /中斷.*Tesseract\.js/);
  assert.equal(second.$('receiptEngine').value, 'tesseract');
  assert.equal(second.workers.length, 0);
  let request;
  second.w.Worker = class {
    postMessage(data) {
      request = data;
      this.onmessage({ data: { type: 'result', text: '收納袋 49\n合計 49' } });
    }
    terminate() {}
  };
  second.$('recognizeReceipt').click();
  await flush();
  assert.equal(request.modelSize, undefined);
  assert.match(second.$('receiptResultSource').textContent, /Tesseract\.js/);
  assert.equal(second.stored().length, 1);
  second.$('discardReceipt').click();
  assert.equal(second.w.sessionStorage.length, 0);
});

test('桌面與 iPhone 預設啟動 Tesseract.js，並可改用 PaddleOCR', async t => {
  for (const userAgent of [undefined, 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)']) {
    const { w, $, dom, choose } = setup({ userAgent });
    t.after(() => dom.window.close());
    const scripts = [];
    w.Worker = class {
      constructor(url) { scripts.push(url.pathname.split('/').at(-1)); }
      postMessage() { this.onmessage({ data: { type: 'result', text: '蘋果 30' } }); }
      terminate() {}
    };
    await choose();
    assert.equal($('receiptEngineField').hidden, false);
    assert.equal($('receiptEngine').value, 'tesseract');
    assert.equal(Boolean($('receiptLiveTextOption')), Boolean(userAgent));
    $('recognizeReceipt').click();
    await flush();
    assert.deepEqual(scripts, ['receipt-ocr-worker.js']);
    assert.match($('receiptResultSource').textContent, /Tesseract\.js/);
    $('receiptEngine').value = 'paddle';
    $('receiptEngine').dispatchEvent(new w.Event('change'));
    $('recognizeReceipt').click();
    await flush();
    assert.deepEqual(scripts, ['receipt-ocr-worker.js', 'receipt-paddle-worker.mjs']);
    if (userAgent) assert.match($('receiptResultSource').textContent, /輕量模式/);
    assert.match($('receiptResultSource').textContent, /PaddleOCR/);
  }
});

test('點陣圖可解碼但畫布拒絕繪圖時，改用圖片元素完成發票預覽', async t => {
  const { w, $, dom, choose } = setup();
  t.after(() => dom.window.close());
  let closed = false;
  const bitmap = { width: 4032, height: 3024, close() { closed = true; } };
  w.createImageBitmap = async () => bitmap;
  w.HTMLCanvasElement.prototype.getContext = () => ({
    fillRect() {},
    drawImage(source) {
      if (source === bitmap) throw Error('畫布無法繪製此點陣圖');
      assert(closed, '重試前應釋放第一個點陣圖');
    }
  });
  w.HTMLCanvasElement.prototype.toBlob = callback => callback(new w.Blob(['crop'], { type: 'image/jpeg' }));
  await choose('receiptCamera');
  assert.equal($('receiptPreview').getAttribute('src'), image);
  assert.equal($('receiptCropTools').hidden, false);
  assert.equal(closed, true);
  const preview = $('receiptPreview');
  Object.defineProperties(preview, { naturalWidth: { value: 500 }, naturalHeight: { value: 1000 } });
  const left = $('receiptCropTools').querySelector('[data-crop-edge="left"]');
  left.value = 20;
  left.dispatchEvent(new w.Event('input', { bubbles: true }));
  $('receiptCropDone').click();
  $('recognizeReceipt').click();
  await flush();
  assert.match($('receiptRawText').value, /牛奶/);
});

test('畫布無法直接輸出 JPEG 資料網址時，改以 Blob 建立可儲存的 JPEG', async t => {
  const { w, $, dom, choose } = setup();
  t.after(() => dom.window.close());
  w.HTMLCanvasElement.prototype.toDataURL = () => 'data:,';
  w.HTMLCanvasElement.prototype.toBlob = callback => callback(new w.Blob(
    [Uint8Array.from([255, 216, 255, 0])], { type: 'image/jpeg' }
  ));
  await choose();
  assert.equal($('receiptPreview').getAttribute('src'), image);
  $('receiptSaveAttachment').click();
  assert.equal(JSON.parse(w.localStorage.getItem('daily_pantry_receipts_v1'))[0].image, image);
});

test('停止讀取會立即釋放照片網址，遲到的解碼不會覆蓋重選的照片', async t => {
  const { w, $, dom, choose } = setup();
  t.after(() => dom.window.close());
  const revoked = [];
  w.URL.revokeObjectURL = url => revoked.push(url);
  let finishOldDecode;
  const NativeImage = w.Image;
  w.Image = class extends NativeImage {
    decode() { return new Promise(resolve => { finishOldDecode = resolve; }); }
  };
  await choose();
  assert.equal($('discardReceipt').textContent, '停止讀取照片');
  $('discardReceipt').click();
  await flush();
  assert.deepEqual(revoked, ['blob:test']);
  assert.equal($('receiptFile').disabled, false);
  w.Image = NativeImage;
  const nextImage = 'data:image/jpeg;base64,/9j/AAA=';
  w.HTMLCanvasElement.prototype.toDataURL = () => nextImage;
  await choose();
  finishOldDecode();
  await flush();
  assert.equal($('receiptPreview').getAttribute('src'), nextImage);
});

test('iPhone 選圖優先用圖片元素，大圖可直接預覽而無須等待第二次壓縮', async t => {
  const { w, $, dom, choose } = setup({ userAgent: 'Mozilla/5.0 (iPhone)' });
  t.after(() => dom.window.close());
  let bitmapCalls = 0, encodeCalls = 0;
  w.createImageBitmap = () => { bitmapCalls++; return new Promise(() => {}); };
  w.Image = class { width = 8064; height = 6048; async decode() {} };
  w.HTMLCanvasElement.prototype.toBlob = () => { encodeCalls++; };
  await choose();
  assert.equal($('receiptPreview').getAttribute('src'), image);
  assert.equal($('recognizeReceipt').disabled, false);
  assert.equal(bitmapCalls, 0);
  assert.equal(encodeCalls, 0);
});

test('輕量 PaddleOCR 分別顯示兩個模型的快取來源與取得狀態', async t => {
  const { w, $, dom, choose } = setup({ userAgent: 'Mozilla/5.0 (iPhone)' });
  t.after(() => dom.window.close());
  await choose();
  const status = $('receiptModelStatus');
  assert.equal(status.hidden, true);
  $('receiptEngine').value = 'paddle';
  $('receiptEngine').dispatchEvent(new w.Event('change'));
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /開始辨識後/);
  let worker;
  w.Worker = class {
    constructor() { worker = this; }
    postMessage() {}
    terminate() {}
  };
  $('recognizeReceipt').click();
  await flush();
  assert.match(status.textContent, /正在檢查快取/);
  worker.onmessage({ data: { type: 'model-status', model: 'det', status: 'hit' } });
  worker.onmessage({ data: { type: 'model-status', model: 'rec', status: 'fetching' } });
  assert.match(status.textContent, /文字偵測從快取讀取/);
  assert.match(status.textContent, /文字辨識正在取得模型/);
  worker.onmessage({ data: { type: 'model-status', model: 'rec', status: 'saved' } });
  worker.onmessage({ data: { type: 'result', text: '收納袋 49' } });
  await flush();
  assert.match(status.textContent, /文字辨識本次取得並已存入快取/);
  $('discardReceipt').click();
  assert.match(status.textContent, /開始辨識後/);
});

test('模型載入回報新取得及已命中快取，無法寫入時不宣稱已快取', async () => {
  const { prepareReceiptModel } = await import('../assets/receipt-model-cache.mjs');
  let cached;
  let writable = true;
  const statuses = [];
  const cache = {
    async match() { return cached?.clone(); },
    async put(_key, response) { if (!writable) throw Error('quota'); cached = response; }
  };
  const model = async () => {
    await prepareReceiptModel('PP-OCRv6_tiny_det', { open: async () => cache },
      async () => new Response('model'), state => statuses.push(state));
  };
  await model();
  await model();
  cached = undefined;
  writable = false;
  await model();
  assert.deepEqual(statuses, ['fetching', 'saved', 'hit', 'fetching', 'uncached']);
});

test('選圖前可單獨下載輕量 PaddleOCR，完成後顯示已快取', async t => {
  const { w, $, dom } = setup({ userAgent: 'Mozilla/5.0 (iPhone)' });
  t.after(() => dom.window.close());
  let worker;
  w.Worker = class {
    constructor() { worker = this; }
    postMessage(data) { this.data = data; }
    terminate() { this.terminated = true; }
  };
  $('receiptEngine').value = 'paddle';
  $('receiptEngine').dispatchEvent(new w.Event('change'));
  assert.equal($('receiptEngineField').closest('#receiptReview'), null);
  const button = $('receiptDownloadModels');
  assert.equal(button.hidden, false);
  button.click();
  assert.equal(worker.data.preloadOnly, true);
  assert.equal(worker.data.modelSize, 'tiny');
  assert.equal($('receiptEngine').disabled, true);
  worker.onmessage({data: {type: 'model-status', model: 'det', status: 'saved'}});
  worker.onmessage({data: {type: 'model-status', model: 'rec', status: 'hit'}});
  worker.onmessage({data: {type: 'models-ready'}});
  assert.match($('receiptModelStatus').textContent, /兩個模型已就緒/);
  assert.equal(worker.terminated, true);
  assert.equal($('receiptEngine').disabled, false);
});

test('模型下載與 PaddleOCR 引擎初始化使用各自的逾時', async t => {
  const { w, $, dom, choose } = setup({ userAgent: 'Mozilla/5.0 (iPhone)' });
  t.after(() => dom.window.close());
  const original = w.setTimeout.bind(w);
  w.setTimeout = (fn, delay, ...args) => original(fn, delay === 60_000 ? 1 : delay, ...args);
  const workers = [];
  w.Worker = class {
    constructor() { workers.push(this); }
    postMessage() { this.onmessage({data: {type: 'model-status', model: 'det', status: 'fetching'}}); }
    terminate() { this.terminated = true; }
  };
  await choose();
  $('receiptEngine').value = 'paddle';
  $('recognizeReceipt').click();
  await flush();
  assert.equal(workers.length, 1);
  assert.equal(workers[0].terminated, undefined);
  workers[0].onmessage({data: {type: 'models-ready'}});
  await flush();
  assert.equal(workers[0].terminated, true);
});

test('可取消模型下載並重試，上一個 Worker 的遲到結果不會影響新下載', t => {
  const { w, $, dom } = setup();
  t.after(() => dom.window.close());
  const workers = [];
  w.Worker = class {
    constructor() { workers.push(this); }
    postMessage() {}
    terminate() { this.terminated = true; }
  };
  $('receiptEngine').value = 'paddle';
  $('receiptEngine').dispatchEvent(new w.Event('change'));
  const button = $('receiptDownloadModels');
  button.click();
  button.click();
  assert.equal(workers[0].terminated, true);
  assert.match($('receiptModelStatus').textContent, /已取消下載/);
  button.click();
  workers[0].onmessage({data: {type: 'models-ready'}});
  assert.equal(workers[1].terminated, undefined);
  assert.equal(button.textContent, '取消下載模型');
  button.click();
});

test('快取不可用時仍下載模型檔並回報暫存狀態', async () => {
  const { prepareReceiptModel } = await import('../assets/receipt-model-cache.mjs');
  const events = [];
  const model = await prepareReceiptModel('PP-OCRv6_tiny_det', { open: async () => { throw Error('denied'); } },
    async () => new Response('model'), state => events.push(state));
  assert.equal(await model.blob.text(), 'model');
  assert.deepEqual(events, ['fetching', 'uncached']);
});

test('預下載只有暫存模型時，開始辨識會將兩個模型交給 Worker', async t => {
  const { w, $, dom, choose } = setup({ userAgent: 'Mozilla/5.0 (iPhone)' });
  t.after(() => dom.window.close());
  const workers = [];
  w.Worker = class {
    constructor() { workers.push(this); }
    postMessage(data) { this.data = data; }
    terminate() {}
  };
  $('receiptEngine').value = 'paddle';
  $('receiptEngine').dispatchEvent(new w.Event('change'));
  $('receiptDownloadModels').click();
  const det = new w.Blob(['det']), rec = new w.Blob(['rec']);
  workers[0].onmessage({ data: { type: 'model-status', model: 'det', status: 'uncached' } });
  workers[0].onmessage({ data: { type: 'model-status', model: 'rec', status: 'uncached' } });
  workers[0].onmessage({ data: { type: 'model-file', model: 'det', blob: det } });
  workers[0].onmessage({ data: { type: 'model-file', model: 'rec', blob: rec } });
  workers[0].onmessage({ data: { type: 'models-ready' } });
  assert.match($('receiptModelStatus').textContent, /可開始辨識.*目前頁面/);
  await choose();
  $('recognizeReceipt').click();
  await flush();
  assert.deepEqual(workers[1].data.models.det, det);
  assert.deepEqual(workers[1].data.models.rec, rec);
});

test('iPhone 將目前選區的像素傳給輕量 PaddleOCR，Worker 不必解碼 JPEG', async t => {
  const { w, $, dom, choose } = setup({ userAgent: 'Mozilla/5.0 (iPhone)' });
  t.after(() => dom.window.close());
  Object.defineProperties($('receiptPreview'), {
    naturalWidth: { value: 500 },
    naturalHeight: { value: 1000 }
  });
  let drawn, workerRequest, transfers;
  w.HTMLCanvasElement.prototype.getContext = function () {
    return {
      fillRect() {},
      drawImage(...args) { if (args.length === 9) drawn = args; },
      getImageData(_x, _y, width, height) {
        return { width, height, data: new w.Uint8ClampedArray(width * height * 4) };
      }
    };
  };
  w.HTMLCanvasElement.prototype.toBlob = callback => callback(new w.Blob(['crop'], { type: 'image/jpeg' }));
  await choose('receiptCamera');
  const left = $('receiptCropTools').querySelector('[data-crop-edge="left"]');
  left.value = 20;
  left.dispatchEvent(new w.Event('input', { bubbles: true }));
  $('receiptCropDone').click();
  $('receiptEngine').value = 'paddle';
  w.Worker = class {
    postMessage(data, transfer) {
      workerRequest = data;
      transfers = transfer;
      this.onmessage({ data: { type: 'result', text: '收納袋 49' } });
    }
    terminate() {}
  };
  $('recognizeReceipt').click();
  await flush();
  assert.deepEqual(drawn, [$('receiptPreview'), 100, 0, 400, 1000, 0, 0, 400, 1000]);
  assert.equal(workerRequest.sourcePhoto, null);
  assert.equal(workerRequest.pixels.width, 400);
  assert.equal(workerRequest.pixels.height, 1000);
  assert.equal(transfers[0], workerRequest.pixels.data.buffer);
});

test('放大後可移動照片再框選，辨識範圍仍以原圖比例計算', async t => {
  const { w, $, dom, choose } = setup();
  t.after(() => dom.window.close());
  await choose();
  $('receiptEditCrop').click();
  const viewport = $('receiptCropViewport');
  const surface = $('receiptCropSurface');
  const zoom = $('receiptCropZoom');
  const mode = $('receiptCropMode');
  const box = $('receiptCropBox');
  const left = $('receiptCropTools').querySelector('[data-crop-edge="left"]');
  left.value = 20;
  left.dispatchEvent(new w.Event('input', { bubbles: true }));
  zoom.value = 200;
  zoom.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal($('receiptCropZoomValue').textContent, '200%');
  assert.equal(box.style.left, '20%');
  assert.equal(mode.textContent, '開始框選');
  surface.getBoundingClientRect = () => ({ left: -100, top: -100, width: 600, height: 1000 });
  const pointer = (type, x, y) => {
    const event = new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    surface.dispatchEvent(event);
  };
  const originalScroll = viewport.scrollLeft;
  pointer('pointerdown', 100, 100);
  pointer('pointerup', 40, 70);
  assert.equal(viewport.scrollLeft, originalScroll + 60);
  assert.equal(box.style.left, '20%');
  mode.click();
  pointer('pointerdown', 50, 100);
  pointer('pointerup', 200, 300);
  assert.equal(box.style.left, '25%');
  assert.equal(box.style.top, '20%');
  assert.equal(box.style.width, '25%');
  assert.equal(box.style.height, '20%');
  $('receiptCropDone').click();
  assert.equal(zoom.value, '100');
  assert.equal(box.style.left, '25%');
  assert.equal($('recognizeReceipt').disabled, false);
});
