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

test('全聯明細可讀含 TX 的商品並略過全支付及印花', () => {
  const lines = [
    '+33 義美全脂鮮乳 167', '*97 NONIO亮白漱口 139[TX', '+35 NONIO牙膏-亮白 99TX',
    '&35 全菲仕樂印花張', '$0 *2 0TX', '共3項 小 計: 405', '[PRES 5', 'we 計: 405', '全支付 405', '福利卡卡號 XXXX'
  ];
  assert.deepEqual(core.parseText(lines.join('\n')), [
    { name: '義美全脂鮮乳', qty: 1, price: 167, selected: false },
    { name: 'NONIO亮白漱口', qty: 1, price: 139, selected: false },
    { name: 'NONIO牙膏-亮白', qty: 1, price: 99, selected: false }
  ]);
});

test('大創跨行明細以小計核對單價乘數量，讀不清楚的金額留白', () => {
  const lines = [
    '收納箱 39 TX', '$39 X 1', '杯子 117 TX', '$39X3', '方型保鮮盒 39 TK', '$30 X 1',
    '折紙玩具 39 TX', '合計 234', '現金 300'
  ];
  assert.deepEqual(core.parseText(lines.join('\n')), [
    { name: '收納箱', qty: 1, price: 39, selected: false },
    { name: '杯子', qty: 3, price: 39, selected: false },
    { name: '方型保鮮盒', qty: '', price: '', selected: false },
    { name: '折紙玩具', qty: '', price: '', selected: false }
  ]);
});

test('照片背景有明確的紙張邊界時可縮小辨識範圍，滿版影像保留全幅', () => {
  const width = 120;
  const height = 160;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    const paper = x >= 28 && x < 89 && y >= 12 && y < 149;
    pixels.set(paper ? [235, 234, 231, 255] : [154, 105, 65, 255], p);
  }
  const region = core.findReceiptRegion(pixels, width, height);
  assert(region && region.x >= 26 && region.x <= 31);
  assert(region.width >= 53 && region.width <= 63);
  assert(region.y >= 10 && region.y <= 14);
  assert.equal(core.findReceiptRegion(pixels.fill(245), width, height), null);
});

test('只有發票證明聯時不把隨機碼、總額和條碼周邊雜訊列為商品', () => {
  const proof = ['7-ELEVEN', '電子發票證明聯', '和]隨機碼:7439 總計:39 1', '麵包店 39', '區1', '慈愛 902805 序008520 機1'];
  assert.equal(core.isProofOnly(proof.join('\n')), true);
  assert.equal(core.isProofOnly([...proof, '交易明細', '牛奶 2 50 100'].join('\n')), false);
  assert.deepEqual(core.parseText(proof.join('\n')), []);
  assert.deepEqual(core.parseText([...proof, '交易明細', '牛奶 2 50 100'].join('\n')), [
    { name: '牛奶', qty: 2, price: 50, selected: false }
  ]);
});

test('單價乘數量印在品名前時可核對金額，並忽略小計和付款雜訊', () => {
  const lines = ['宜得利銷貨明細表', '款號 8987521', '349 X 1', '伸縮式洗滌槽置架 深 349TX',
    'pt 349', 'mp 發票合計: 349', '| 電子支付 347'];
  assert.deepEqual(core.parseText(lines.join('\n')), [
    { name: '伸縮式洗滌槽置架深', qty: 1, price: 349, selected: false }
  ]);
  assert.deepEqual(core.parseText('39 X 3\n杯子 117 TX'), [
    { name: '杯子', qty: 3, price: 39, selected: false }
  ]);
});

test('發票品名和數量單價分行時，以算式總額核對商品，略過付款', () => {
  const receipt = '項目 數量 金額\n珍珠奶茶(冰)-中\n40 x 2 80TX\n小計金額 80\n付台幣 $80';
  assert.deepEqual(core.parseText(receipt), [
    {name:'珍珠奶茶(冰)-中',qty:2,price:40,selected:false}
  ]);
  assert.deepEqual(core.parseText('電器周邊\n1*2,380 2,380 TX'), [
    {name:'電器周邊',qty:1,price:2380,selected:false}
  ]);
});

test('可讀同列乘法、促銷稅別以及貨號後的數量列', () => {
  const receipt = '玩具Toys 1,125 ×1 1,125TX\n小計 1,125\n現金 1200';
  assert.deepEqual(core.parseText(receipt), [
    {name:'玩具Toys',qty:1,price:1125,selected:false}
  ]);
  assert.deepEqual(core.parseText('銷貨明細表\n09000-SPAO 590@\n1Q 590TX\n小計 590'), [
    {name:'09000-SPAO',qty:1,price:590,selected:false}
  ]);
  assert.deepEqual(core.parseText('| PLUS 修正內帶 $19TX |!\nP.C柯比乾酪切片 159促T\n合計 178'), [
    {name:'PLUS 修正內帶',qty:1,price:19,selected:false},
    {name:'P.C柯比乾酪切片',qty:1,price:159,selected:false}
  ]);
});

test('影像重讀優先採用單價乘數量能核對、且品名清楚的結果', () => {
  const clear = '電器周邊\n\n1*2,380 2,380 TX\n小計 2,380';
  const noisy = 'D L: 2211\nCWB 1000\nABC 410\nEE 590';
  assert.deepEqual(core.parseText(clear), [
    {name:'電器周邊',qty:1,price:2380,selected:false}
  ]);
  assert(core.receiptTextScore(clear) > core.receiptTextScore(noisy));
});

test('貨號單價可核對 1Q 被讀成 10 的數量格式', () => {
  assert.deepEqual(core.parseText('銷貨明細表\n09000-SPAO 590@\nI 10 590TX\n小計 590'), [
    {name:'09000-SPAO',qty:1,price:590,selected:false}
  ]);
});

test('核對後的算式相同時，優先採用沒有行首雜訊的品名', () => {
  const clear = '珍珠奶茶(冰)-中\n40 x 2 80TX';
  const noisy = 'hi 珍珠奶茶(冰) 中\n40 x 2 80TX\n小計金額 80';
  assert(core.receiptTextScore(clear) > core.receiptTextScore(noisy));
});

test('小計前混入短英文字母時仍結束商品區，避免把小計或付款尾段當品項', () => {
  const footer = 'oH 小計            99\n加 現金 99\n加 5 1\nx hn 782016082000736800';
  assert.deepEqual(core.parseText(footer), []);
  assert.deepEqual(core.parseText('交易明細\n家福鮮乳優格 99促T\n' + footer), [
    { name: '家福鮮乳優格', qty: 1, price: 99, selected: false }
  ]);
});

test('以文字框位置重組商品和小計各自的欄位，忽略直排邊飾', () => {
  const box = (text, x, y, w, h) => ({text, poly: [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]});
  const text = core.receiptTextFromBoxes([
    box('99促T', 250, 42, 60, 19), box('家福鮮乳優格', 20, 40, 108, 20),
    box('交易明細', 40, 8, 130, 30), box('Carrefour', 3, 7, 13, 102),
    box('99', 252, 65, 20, 16), box('小計', 20, 63, 38, 18),
    box('99', 251, 84, 20, 18), box('現金', 19, 83, 40, 18)
  ]);
  assert.equal(text, '交易明細\n家福鮮乳優格  99促T\n小計  99\n現金  99');
  assert.deepEqual(core.parseText(text), [
    {name:'家福鮮乳優格',qty:1,price:99,selected:false}
  ]);
});

test('貨號格式只在數量和列印總額都核對時還原誤讀的單價符號', () => {
  const rows = core.parseText('銷貨明細表\n12345-ABCD 5900\n1Q 590TX\n小計1件 590');
  assert.deepEqual(rows, [{name:'12345-ABCD',qty:1,price:590,selected:false}]);
});

test('拆開被 OCR 合成直排方框的相鄰商品金額', () => {
  const box = (text, x, y, w, h) => ({text, poly: [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]});
  const text = core.receiptTextFromBoxes([
    box('小雞腿', 20, 22, 92, 30), box('77', 260, 20, 24, 25),
    box('新鮮香菇', 20, 53, 115, 30), box('46 29', 260, 47, 24, 61),
    box('袋裝紅蘿蔔', 20, 85, 127, 29)
  ]);
  assert.deepEqual(core.parseText(text).map(({name,qty,price}) => [name,qty,price]), [
    ['小雞腿',1,77], ['新鮮香菇',1,46], ['袋裝紅蘿蔔',1,29]
  ]);
});

test('貨號後的單價和金額可含分離或相連的貨幣符號，星號標記不寫入品名', () => {
  const text = '貨號 數量 單價 金額\nABC 脫水器\n12345678 1 X 129 $ 129T\n* XYZ 保鮮盒\n87654321 1X 149$ 149T\n總計 $278';
  assert.deepEqual(core.parseText(text).map(({name,qty,price}) => [name,qty,price]), [
    ['ABC 脫水器',1,129], ['XYZ 保鮮盒',1,149]
  ]);
});

test('同一文字框的重讀可修正不確定品名，鄰列與金額欄保持原資料', () => {
  const box = (text, score, x, y, w, h) => ({text, score, poly:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]});
  const name = box('小雕腿', .74, 12, 48, 98, 26);
  const amount = box('77', .95, 230, 49, 27, 24);
  const revised = core.reconcileReceiptNames([name, amount], [
    box('小雞腿', .91, 13, 49, 97, 26),
    box('小雞翅', .98, 14, 84, 97, 26),
    box('11', .99, 230, 49, 27, 24)
  ], [{name:'小雕腿',qty:1,price:77}]);
  assert.deepEqual(revised.map(item=>item.text), ['小雞腿','77']);
  assert.equal(name.text, '小雕腿');
});

test('分欄辨識的中文數量不會黏到品名，品名內的中文字仍保留', () => {
  assert.deepEqual(core.parseText('怡漾鹼性離子水  一  29\n一口餅  二  58\n合計 87').map(row=>[row.name,row.qty,row.price]), [
    ['怡漾鹼性離子水',1,29], ['一口餅',2,29]
  ]);
});
