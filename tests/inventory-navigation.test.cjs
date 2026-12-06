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
  const selectedSummary = () => [...document.querySelectorAll('.summary [aria-current="page"]')];
  assert.deepEqual(selectedSummary(), [favorites]);
  for (const [selector, screen] of [
    ['[data-view="inventory"]', 'inventoryScreen'], ['[data-view="shop"]', 'shopScreen'], ['[data-action="soon"]', 'inventoryScreen']
  ]) {
    const selected = document.querySelector('.summary ' + selector);
    selected.click();
    assert($(screen).classList.contains('show'));
    assert.deepEqual(selectedSummary(), [selected]);
    if (selector.includes('soon')) {
      $('statusFilterBadge').querySelector('button').click();
      assert.deepEqual(selectedSummary(), [$('totalCount').closest('button')]);
    }
    favorites.click();
    assert($('homeScreen').classList.contains('show'));
    assert.deepEqual(selectedSummary(), [favorites]);
  }
  openAdd();
  assert.deepEqual(selectedSummary(), []);
  const heading = $('formHeading');
  assert.match(heading.previousElementSibling.textContent, /取消/);
  heading.previousElementSibling.click();
  assert($('inventoryScreen').classList.contains('show'));
});

test('櫃子沿用收納位置，移動物品與改名可保存，新增時帶入當前位置', t => {
  const { window, document, $ } = setup(t);
  document.querySelector('[data-nav="inventory"]').click();
  $('locationFilter').value = '冰箱';
  $('locationFilter').dispatchEvent(new window.Event('change'));
  $('inventoryViewToggle').click();
  assert.equal($('inventoryItems').hidden, true);
  assert.equal($('cabinetPanel').hidden, false);
  assert.equal($('cabinetTitle').textContent, '冰箱');
  assert.equal($('cabinetBody').querySelector('[data-container=legacy]').dataset.style, 'fridge');
  assert.equal($('cabinetBody').querySelector('[data-shelf] [data-cabinet-item]').dataset.cabinetItem, 'a');

  $('cabinetBody').querySelector('[data-configure-container=legacy]').click();
  $('cabinetName').value = '廚房冰箱';
  $('cabinetStyle').value = 'wood';
  $('modalActions').lastElementChild.click();
  assert.equal($('cabinetTitle').textContent, '廚房冰箱');
  assert.equal($('cabinetBody').querySelector('[data-container=legacy]').dataset.style, 'wood');
  const settings = JSON.parse(window.localStorage.getItem('daily_pantry_cabinet_settings_v1'));
  assert.deepEqual(settings, [['冰箱', { name: '廚房冰箱', style: 'wood' }]]);
  let move = $('cabinetBody').querySelector('[data-move-item]');
  move.click();
  $('moveCabinetLocation').value = '廚房';
  $('moveCabinetLocation').dispatchEvent(new window.Event('change'));
  $('modalActions').lastElementChild.click();

  const records = JSON.parse(window.localStorage.getItem('daily_pantry_wireframe_v1'));
  const item = records.find(item => item.id === 'a');
  assert.equal(item.location, '廚房');
  assert.equal(item.cabinetShelf, 0);
  assert.equal(item.cabinetContainer, '');
  assert.equal(item.qty, 9);
  assert.equal($('cabinetTitle').textContent, '廚房');
  assert.equal($('cabinetBody').querySelector('[data-style="direct"] [data-cabinet-item]').dataset.cabinetItem, 'a');
  $('inventoryScreen').querySelector('[data-view="add"]').click();
  assert.equal($('itemLocation').value, '廚房');
  assert.match(Array.from($('itemLocation').options).find(o => o.value === '冰箱').textContent, /廚房冰箱/);
});

test('櫃子支援指標拖曳換層，也可從相鄰櫃子箭頭切換', t => {
  const { window, document, $ } = setup(t);
  document.querySelector('[data-nav="inventory"]').click();
  $('locationFilter').value = '冰箱';
  $('locationFilter').dispatchEvent(new window.Event('change'));
  $('inventoryViewToggle').click();
  function dragTo(target) {
    const handle = $('cabinetBody').querySelector('[data-move-item]');
    document.elementFromPoint = () => target;
    for (const [type, x] of [['pointerdown', 0], ['pointermove', 20], ['pointerup', 20]]) {
      const event = new window.MouseEvent(type, { bubbles: true, button: 0, clientX: x });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      handle.dispatchEvent(event);
    }
  }
  dragTo($('cabinetBody').querySelector('[data-shelf="1"]'));
  const data = JSON.parse(window.localStorage.getItem('daily_pantry_wireframe_v1'));
  assert.equal(data.find(item => item.id === 'a').cabinetShelf, 1);
  $('cabinetNext').click();
  assert.equal($('cabinetTitle').textContent, '冷凍庫');
  $('cabinetPrevious').click();
  assert.equal($('cabinetTitle').textContent, '冰箱');
  assert.equal($('cabinetBody').querySelector('[data-shelf="1"] [data-cabinet-item]').dataset.cabinetItem, 'a');
  dragTo($('cabinetNext'));
  assert.equal($('cabinetTitle').textContent, '冷凍庫');
  assert.equal($('cabinetBody').querySelector('[data-style="direct"] [data-cabinet-item]').dataset.cabinetItem, 'a');
  $('inventoryViewToggle').click();
  assert.equal($('locationFilter').value, '冷凍庫');
  assert.match($('inventoryItems').textContent, /牛奶/);
});

test('同一廚房可同時有抽屜、收納盒和直接放置的物品，並可備份還原', async t => {
  const { window, document, $ } = setup(t);
  document.querySelector('[data-nav="inventory"]').click();
  $('locationFilter').value = '廚房';
  $('inventoryViewToggle').click();
  assert.equal($('cabinetBody').querySelector('[data-style="direct"] [data-cabinet-item]').dataset.cabinetItem, 'b');
  for (const [name, style] of [['餐具抽屜', 'drawer'], ['備品盒', 'box']]) {
    $('addCabinet').click();
    $('cabinetName').value = name;
    $('cabinetStyle').value = style;
    $('modalActions').lastElementChild.click();
  }
  assert.equal($('cabinetBody').querySelectorAll('.storage-container').length, 3);
  const zone = $('cabinetBody').querySelector('[data-style="drawer"]');
  $('cabinetBody').querySelector('[data-move-item="b"]').click();
  $('moveCabinetContainer').value = zone.dataset.container;
  $('moveCabinetContainer').dispatchEvent(new window.Event('change'));
  $('modalActions').lastElementChild.click();
  assert.equal($('cabinetBody').querySelector('[data-style="drawer"] [data-cabinet-item]').dataset.cabinetItem, 'b');
  const saved = JSON.parse(window.localStorage.getItem('daily_pantry_wireframe_v1')).find(item => item.id === 'b');
  assert.equal(saved.location, '廚房');
  assert.equal(saved.cabinetContainer, zone.dataset.container);
  document.querySelector('#inventoryScreen [data-view="add"]').click();
  assert.equal($('itemLocation').value, '廚房');
  assert.deepEqual([...$('itemContainer').options].map(option => option.textContent), ['直接放在此處', '餐具抽屜', '備品盒']);
  $('itemName').value = '湯匙';
  $('itemContainer').value = zone.dataset.container;
  $('itemForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.match($('cabinetBody').querySelector('[data-style="drawer"]').textContent, /湯匙/);

  let exported;
  window.Blob = class { constructor(parts) { exported = parts.join(''); } };
  window.URL.createObjectURL = () => 'blob:test';
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = () => {};
  $('exportData').click();
  const backup = JSON.parse(exported);
  assert.equal(backup.cabinets.find(([id]) => id === zone.dataset.container)[1].place, '廚房');
  Object.defineProperty($('importFile'), 'files', { value: [{ text: async () => exported }] });
  $('importFile').dispatchEvent(new window.Event('change'));
  await new Promise(resolve => setImmediate(resolve));
  $('modalActions').lastElementChild.click();
  assert.match($('cabinetBody').querySelector('[data-style="drawer"]').textContent, /湯匙/);
});

test('可設定不同層數，縮減後物品顯示在最後一層，恢復層數後回原層', t => {
  const { window, document, $ } = setup(t);
  document.querySelector('[data-nav="inventory"]').click();
  $('locationFilter').value = '冰箱';
  $('inventoryViewToggle').click();
  const zone = () => $('cabinetBody').querySelector('[data-container=legacy]');
  function shelves(count) {
    zone().querySelector('[data-configure-container]').click();
    $('cabinetShelfCount').value = String(count);
    $('modalActions').lastElementChild.click();
    assert.equal(zone().querySelectorAll('[data-shelf]').length, count);
  }
  shelves(5);
  zone().querySelector('[data-move-item]').click();
  assert.equal($('moveCabinetShelf').options.length, 5);
  $('moveCabinetShelf').value = '4';
  $('modalActions').lastElementChild.click();
  shelves(2);
  assert.equal(zone().querySelector('[data-shelf="1"] [data-cabinet-item]').dataset.cabinetItem, 'a');
  shelves(5);
  assert.equal(zone().querySelector('[data-shelf="4"] [data-cabinet-item]').dataset.cabinetItem, 'a');
  const settings = JSON.parse(window.localStorage.getItem('daily_pantry_cabinet_settings_v1'));
  assert.equal(settings[0][1].shelfCount, 5);
});

test('重要物品可直接開啟收納視圖，重複進入仍顯示收納視圖', t => {
  const { document, $ } = setup(t);
  const home = document.querySelector('.summary [data-view="home"]');
  document.querySelector('.summary [data-action="soon"]').click();
  home.click();
  for (let attempt = 0; attempt < 2; attempt++) {
    $('openHomeStorage').click();
    assert($('inventoryScreen').classList.contains('show'));
    assert.equal($('cabinetPanel').hidden, false);
    assert.equal($('pageTitle').textContent, '收納視圖');
    assert.equal($('statusFilterBadge').textContent, '');
    home.click();
  }
});

test('點卡片空白處進入物品資訊，數量按鈕仍可獨立操作', t => {
  const { document, $ } = setup(t);
  const card = $('favoriteItems').querySelector('.item');
  card.querySelector('[data-action=plus]').click();
  assert($('homeScreen').classList.contains('show'));
  assert.match($('favoriteItems').querySelector('.qty-controls').textContent, /10/);
  $('favoriteItems').querySelector('.item-bottom').click();
  assert($('detailScreen').classList.contains('show'));
  assert.match($('detailContent').textContent, /牛奶/);
});

test('容器可新增並選用自訂類型，下一次新增仍可選用', t => {
  const { window, document, $ } = setup(t);
  document.querySelector('[data-nav="inventory"]').click();
  $('locationFilter').value = '廚房';
  $('inventoryViewToggle').click();
  $('addCabinet').click();
  $('cabinetTypeName').value = '工具箱';
  $('cabinetBaseStyle').value = 'box';
  $('saveCabinetType').click();
  const typeId = $('cabinetStyle').value;
  assert.match(typeId, /^type:/);
  assert.equal($('cabinetShelfField').hidden, true);
  $('cabinetName').value = '修理工具箱';
  $('modalActions').lastElementChild.click();
  assert.match($('cabinetBody').querySelector('[data-style=box]').textContent, /修理工具箱/);
  $('addCabinet').click();
  assert.equal([...$('cabinetStyle').options].find(option => option.value === typeId).textContent, '工具箱');
  const settings = JSON.parse(window.localStorage.getItem('daily_pantry_cabinet_settings_v1'));
  assert.deepEqual(settings.find(([id]) => id === typeId)[1], { name: '工具箱', style: 'box' });
  assert.equal(settings.find(([, value]) => value.name === '修理工具箱')[1].typeId, typeId);
});

test('新增與編輯可直接指定有層架的容器樓層', t => {
  const { window, document, $, openAdd } = setup(t);
  openAdd();
  $('itemLocation').value = '冰箱';
  $('itemLocation').dispatchEvent(new window.Event('change'));
  assert.equal($('itemShelfField').hidden, true);
  $('itemContainer').value = 'legacy';
  $('itemContainer').dispatchEvent(new window.Event('change'));
  assert.equal($('itemShelfField').hidden, false);
  $('itemShelf').value = '2';
  $('itemName').value = '測試優格';
  $('itemForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
  const getItem = () => JSON.parse(window.localStorage.getItem('daily_pantry_wireframe_v1')).find(item => item.name === '測試優格');
  assert.equal(getItem().cabinetShelf, 2);
  document.querySelector('#inventoryItems [data-action="detail"][data-id="'+getItem().id+'"]').click();
  document.querySelector('#detailContent [data-action="edit"]').click();
  assert.equal($('itemShelf').value, '2');
  $('itemShelf').value = '1';
  $('itemShelf').dispatchEvent(new window.Event('change'));
  $('itemForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.equal(getItem().cabinetShelf, 1);
});
