const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

function setup(t) {
  const { window } = new JSDOM(read('index.html'), { url: 'https://test.invalid/', runScripts: 'outside-only' });
  t.after(() => window.close());
  const { document } = window;
  const $ = id => document.getElementById(id);
  window.scrollTo = () => {};
  window.localStorage.setItem('daily_pantry_wireframe_v1', JSON.stringify([
    { id: 'a', name: '牛奶', category: '食品飲料', location: '冰箱', favorite: true, qty: 9, target: 3, price: 75, expiry: '2099-01-01' },
    { id: 'b', name: '牛奶', category: '食品飲料', location: '廚房', qty: 2, target: 5, barcode: '3017620422003', emoji: '🥛' }
  ]));
  for (const script of ['receipt-core', 'receipts', 'barcode', 'app']) window.eval(read('assets/' + script + '.js'));
  return { window, document, $, openAdd() { document.querySelector('[data-nav="add"]').click(); }, enterName(value) {
    $('itemName').value = value;
    $('itemName').dispatchEvent(new window.Event('input'));
  }};
}

test('新增同名時可選來源，確認才帶入，並保留本次填寫資料', t => {
  const { window, document, $, openAdd, enterName } = setup(t);
  openAdd();
  $('itemQty').value = '4';
  $('itemPrice').value = '50';
  $('itemExpiry').value = '2099-12-31';
  enterName('牛');
  assert.equal($('nameMatch').hidden, true);
  enterName(' 牛奶 ');
  assert.equal($('nameMatch').hidden, false);
  assert.equal($('nameMatchSource').options.length, 2);
  assert.equal($('itemBarcode').value, '');
  $('nameMatchSource').value = 'b';
  $('applyNameMatch').click();
  assert.equal($('itemQty').value, '4');
  assert.equal($('itemPrice').value, '50');
  assert.equal($('itemExpiry').value, '2099-12-31');
  assert.equal($('itemLocation').value, '廚房');
  assert.equal($('itemTarget').value, '5');
  assert.equal($('itemBarcode').value, '3017620422003');
  assert.equal($('nameMatch').hidden, true);
  enterName('其他東西');
  enterName('牛奶');
  $('skipNameMatch').click();
  assert.equal($('nameMatch').hidden, true);
  $('itemForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
  const records = JSON.parse(window.localStorage.getItem('daily_pantry_wireframe_v1'));
  assert.equal(records.length, 3);
  assert.equal(records.find(item => item.id === 'a').qty, 9);
  assert.equal(records.find(item => item.id === 'b').qty, 2);
  const row = document.querySelector('#inventoryItems [data-action="detail"][data-id="a"]');
  row.click();
  document.querySelector('#detailContent [data-action="edit"]').click();
  enterName('牛奶');
  assert.equal($('nameMatch').hidden, true);
});

test('上方重要物品可從庫存、補貨及到期畫面返回，取消在新增標題左側', t => {
  const { document, $, openAdd } = setup(t);
  assert.equal($('favoriteCount').textContent, '1');
  assert.equal(document.querySelector('.nav [data-nav="home"]'), null);
  const favorites = $('favoriteCount').closest('button');
  for (const [selector, screen] of [
    ['[data-view="inventory"]', 'inventoryScreen'], ['[data-view="shop"]', 'shopScreen'], ['[data-action="soon"]', 'inventoryScreen']
  ]) {
    document.querySelector('.summary ' + selector).click();
    assert($(screen).classList.contains('show'));
    favorites.click();
    assert($('homeScreen').classList.contains('show'));
  }
  openAdd();
  const heading = $('formHeading');
  assert.match(heading.previousElementSibling.textContent, /取消/);
  heading.previousElementSibling.click();
  assert($('inventoryScreen').classList.contains('show'));
});
