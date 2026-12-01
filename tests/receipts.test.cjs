const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../assets/receipt-core.js');

const row = { selected: true, name: '牛奶', qty: '2', price: '50', target: '2', expiry: '', category: '食品飲料' };
const image = 'data:image/jpeg;base64,/9j/AA==';

test('解析多行與數量，價格轉為單價，總額與折扣不建立庫存', () => {
  const rows = core.parseText('統一編號 12345678\n電子發票證明聯\n2026/12/01\n牛 奶 2 50 100\n衛生紙 x2 120\n麵包\n1 35\n折扣 -10\n總計 245\n現金 300\n找零 55');
  assert.deepEqual(rows.map(({ name, qty, price }) => ({ name, qty, price })), [
    { name: '牛奶', qty: 2, price: 50 }, { name: '衛生紙', qty: 2, price: 60 }, { name: '麵包', qty: 1, price: 35 }
  ]);
  assert(rows.every(row => row.selected === false));
});

test('驗證選取項目，拒絕空白與無效數量單價日期', () => {
  assert.throws(() => core.validateRows([{ ...row, selected: false }]), /勾選/);
  for (const invalid of [{ qty: '' }, { qty: 0 }, { qty: 1.5 }, { price: -1 }, { target: '' }, { name: '' }, { expiry: '2026-02-30' }]) {
    assert.throws(() => core.validateRows([{ ...row, ...invalid }]));
  }
  assert.equal(core.validateRows([{ ...row, price: '' }])[0].price, '');
  assert.equal(core.validateRows([row])[0].qty, 2);
});

test('舊備份無發票亦可匯入，拒絕惡意圖片與重複 ID', () => {
  assert.deepEqual(core.validateReceipts(undefined), []);
  const receipt = { id: 'r1', name: '發票', image, createdAt: 1 };
  assert.equal(core.validateReceipts([receipt])[0].image, image);
  assert.throws(() => core.validateReceipts([{ ...receipt, image: 'data:image/svg+xml,<svg onload=alert(1)>' }]));
  assert.throws(() => core.validateReceipts([receipt, receipt]));
});

test('多鍵儲存失敗會還原先前所有鍵', () => {
  const values = new Map([['stock', 'old']]);
  const storage = { getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key), setItem(key, value) {
    if (key === 'stock' && value === 'new') throw Error('quota');
    values.set(key, value);
  }};
  assert.throws(() => core.writeStorage(storage, [['receipts', 'photo'], ['stock', 'new']]));
  assert.equal(values.get('stock'), 'old');
  assert.equal(values.has('receipts'), false);
});


test('支援幣別與小數單價，限制過多候選明細', () => {
  const rows = core.parseText('牛奶 $50\nBread NT$35.50');
  assert.deepEqual(rows.map(row => row.price), [50, 35.5]);
  assert.equal(core.parseText(Array(110).fill('牛奶 50').join('\n')).length, 100);
});

test('辨識分行的商品明細，略過支付資訊，無法確認的欄位保持空白', () => {
  const text = [
    'STORE LOGO', '店名 5001', '新竹市東區 300', '會員', '海鮮捲', '180446 1x 99 1',
    '豬肉熱狗&汽水', '133616 1x 50 50 T',
    'Jk REA EA SH', '200703 i Ta 120 T',
    'SL IW WE PY TI', '599822 Ix 198 198 T',
    '總金額 (T) 476', '聯名卡 476', '卡號 0000', '卡倒: 0000', '找堆 0'
  ].join('\n');
  const rows = core.parseText(text);
  assert.deepEqual(rows.map(({ name, qty, price }) => ({ name, qty, price })), [
    { name: '海鮮捲', qty: 1, price: '' },
    { name: '豬肉熱狗&汽水', qty: 1, price: 50 },
    { name: '', qty: '', price: '' },
    { name: '', qty: 1, price: 198 },
  ]);
  assert(rows.every(item => !item.selected));
});
