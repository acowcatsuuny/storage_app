const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(t, stock = []) {
  const { window: w } = new JSDOM(read('index.html'), { url: 'https://test.invalid/', runScripts: 'outside-only' });
  t.after(() => w.close());
  w.scrollTo = () => {};
  w.localStorage.setItem('daily_pantry_wireframe_v1', JSON.stringify(stock));
  for (const script of ['receipt-core', 'receipts', 'barcode', 'app']) w.eval(read('assets/' + script + '.js'));
  const $ = id => w.document.getElementById(id);
  w.document.querySelector('[data-nav="add"]').click();
  return { w, $, query(code) { $('itemBarcode').value = code; $('lookupBarcode').click(); },
    apply() { $('barcodeResult').querySelector('[data-barcode-candidate]').click(); } };
}

test('同商品條碼以前導零匹配本機資料，確認後才填表', t => {
  const { w, $, query, apply } = setup(t, [{ id: 'a', name: '牛奶', category: '食品飲料', qty: 7, target: 2, barcode: '036000291452' }]);
  w.fetch = () => assert.fail('本機商品不應送外部查詢');
  query('0036000291452');
  assert.match($('barcodeResult').textContent, /牛奶/);
  assert.equal($('itemName').value, '');
  apply();
  assert.equal($('itemName').value, '牛奶');
  assert.equal($('itemCategory').value, '食品飲料');
  assert.equal($('itemQty').value, '1');
});

test('公開查詢確認後保存來源，查詢本身不覆蓋已填數量及價格', async t => {
  const { w, $, query, apply } = setup(t);
  w.fetch = async url => {
    assert.equal(url.pathname, '/api/v3/product/3017620422003');
    return { ok: true, status: 200, async json() { return { code: '3017620422003', product: { product_name: 'Nutella', product_type: 'food' } }; } };
  };
  $('itemQty').value = '4';
  $('itemPrice').value = '60';
  query('３０１７６２０４２２００３');
  await flush();
  apply();
  assert.equal($('itemName').value, 'Nutella');
  assert.equal($('itemQty').value, '4');
  assert.equal($('itemPrice').value, '60');
  $('itemForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(JSON.parse(w.localStorage.getItem('daily_pantry_wireframe_v1'))[0].productSource.provider, 'Open Food Facts');
});

test('掃描成功停止相機並自動顯示候選品名', async t => {
  const { w, $ } = setup(t, [{id:'a',name:'測試牛奶',category:'食品飲料',qty:1,target:2,barcode:'3017620422003'}]);
  let stopped = false;
  Object.defineProperty(w,'isSecureContext',{ value:true });
  Object.defineProperty(w.navigator,'mediaDevices',{ value:{ getUserMedia:async()=>({getTracks:()=>[{stop(){stopped=true;}}]}) } });
  w.HTMLMediaElement.prototype.play = async () => {};
  w.BarcodeDetector = class { static async getSupportedFormats(){return ['ean_13'];} async detect(){return [{rawValue:'3017620422003'}];} };
  $('scanBarcode').click();
  await flush();
  assert.equal(stopped,true);
  assert.equal($('itemBarcode').value,'3017620422003');
  assert.match($('barcodeResult').textContent,/測試牛奶/);
});

test('手動更改條碼後，先前連線結果不會出現在新條碼下', async t => {
  const { w, $, query } = setup(t);
  let finish;
  w.fetch = () => new Promise(resolve => { finish = resolve; });
  query('3017620422003');
  $('itemBarcode').value = '12345678';
  $('itemBarcode').dispatchEvent(new w.Event('input'));
  finish({ ok:true,status:200,json:async()=>({code:'3017620422003',product:{product_name:'Nutella'}}) });
  await flush();
  assert.equal($('barcodeResult').textContent, '');
  assert.equal($('itemName').value, '');
});

test('查無公開商品時保留條碼，接著可自行登記', async t => {
  const { w, $, query } = setup(t);
  w.fetch = async () => ({ ok:false, status:404 });
  query('12345678');
  await flush();
  assert.match($('barcodeResult').textContent, /尚未收錄/);
  assert.equal($('itemBarcode').value, '12345678');
  assert.equal($('lookupBarcode').disabled, false);
});
