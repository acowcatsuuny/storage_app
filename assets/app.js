(()=>{'use strict';
const KEY='daily_pantry_wireframe_v1';const SHOP_KEY='daily_pantry_manual_shop_v1';const CAT_KEY='daily_pantry_custom_categories_v1';const LOC_KEY='daily_pantry_custom_locations_v1';const BASE_LOCATIONS=['浴室','廚房','冰箱','冷凍庫','客廳','臥室','書桌','儲物櫃','玄關'];const PEN_FIX_KEY='daily_pantry_pen_emoji_fix_v15';const BASE_CATEGORIES=['個人護理','食品飲料','清潔用品','文具用品','其他'];const $=id=>document.getElementById(id);const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const two=n=>String(n).padStart(2,'0');const shifted=d=>{const x=new Date();x.setDate(x.getDate()+d);return `${x.getFullYear()}-${two(x.getMonth()+1)}-${two(x.getDate())}`};
const APP_VERSION=document.documentElement.dataset.appVersion;
const EMOJI_OPTIONS=['📦','🧻','🪥','🧴','🧼','🧽','🧹','🧺','🧦','👕','👟','🛁','🥛','🍞','🍎','🍌','🥚','🍚','🍜','🥫','☕','💊','🩹','🖊️','🖋️','✏️','📚','🔋','💡','🐱','🐶','🦖'];
const EMOJI_BY_CATEGORY={'個人護理':'🧴','食品飲料':'🥛','清潔用品':'🧽','文具用品':'✏️','其他':'📦'};
const EMOJI_BY_ITEM=[['衛生紙','🧻'],['面紙','🧻'],['擦手紙','🧻'],['紙巾','🧻'],['牙刷','🪥'],['牙膏','🪥'],['洗面乳','🧴'],['洗髮','🧴'],['沐浴乳','🧴'],['肥皂','🧼'],['海綿','🧽'],['菜瓜布','🧽'],['牛奶','🥛'],['吐司','🍞'],['麵包','🍞'],['原子筆','🖊️'],['鋼珠筆','🖊️'],['中性筆','🖊️'],['簽字筆','🖊️'],['鋼筆','🖋️'],['鉛筆','✏️']];
function defaultEmoji(category,name=''){const match=EMOJI_BY_ITEM.find(([word])=>String(name).includes(word));return match?match[1]:(EMOJI_BY_CATEGORY[category]||'📦')}
function emojiOf(i){return i.emoji===undefined?defaultEmoji(i.category,i.name):String(i.emoji||'')}
function emojiHtml(i){const em=emojiOf(i);return em?`<span class="item-emoji" aria-hidden="true">${safe(em)}</span>`:''}
function setEmoji(value){$('itemEmoji').value=String(value||'');syncEmoji()}
function syncEmoji(){const e=$('itemEmoji').value.trim();$('emojiPreview').textContent=e||'—';$('emojiCurrentLabel').textContent=e?'目前選擇：'+e:'目前選擇：不使用';document.querySelectorAll('#emojiChoices [data-emoji]').forEach(b=>{const active=b.dataset.emoji===e;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active))})}
const demo=[{id:'a1',name:'洗面乳',qty:1,target:2,category:'個人護理',location:'浴室',expiry:'',price:180,barcode:'',url:'',favorite:true,photo:''},{id:'a2',name:'衛生紙',qty:5,target:2,category:'清潔用品',location:'儲物櫃',expiry:'',price:150,barcode:'',url:'',favorite:true,photo:''},{id:'a3',name:'牛奶',qty:2,target:1,category:'食品飲料',location:'冰箱',expiry:shifted(3),price:95,barcode:'',url:'',favorite:true,photo:''},{id:'a4',name:'原子筆',qty:3,target:1,category:'文具用品',location:'書桌',expiry:'',price:30,barcode:'',url:'',favorite:false,photo:''}];
function load(key, fallback){try{let s=localStorage.getItem(key);return s?JSON.parse(s):fallback}catch{return fallback}}
let stock=load(KEY,demo),shopping=load(SHOP_KEY,[]),customCategories=load(CAT_KEY,[]),customLocations=load(LOC_KEY,[]);
if(!Array.isArray(stock))stock=demo;
if(!Array.isArray(shopping))shopping=[];
if(!Array.isArray(customCategories))customCategories=[];
customCategories=[...new Set(customCategories.filter(c=>typeof c==='string').map(c=>c.trim()).filter(c=>c&&!BASE_CATEGORIES.includes(c)))];
if(!Array.isArray(customLocations))customLocations=[];
customLocations=[...new Set(customLocations.filter(c=>typeof c==='string').map(c=>c.trim()).filter(c=>c&&!BASE_LOCATIONS.includes(c)))];
// 修正早期版本把「原子筆」當成鉛筆的舊資料；僅執行一次，不覆蓋未來的手動選擇。
try{if(!localStorage.getItem(PEN_FIX_KEY)){
  stock.forEach(i=>{if(typeof i.name==='string'&&i.name.includes('原子筆')&&i.emoji==='✏️')i.emoji='🖊️'});
  localStorage.setItem(PEN_FIX_KEY,'1');localStorage.setItem(KEY,JSON.stringify(stock));
}}catch(e){};
const RECEIPT_KEY = 'daily_pantry_receipts_v1';
let receipts = [];
let receiptLoadFailed = false;
try {
  const savedReceipts = localStorage.getItem(RECEIPT_KEY);
  receipts = ReceiptCore.validateReceipts(savedReceipts ? JSON.parse(savedReceipts) : []);
} catch {
  receiptLoadFailed = true;
}
function storedValue(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
let stockBaseline = storedValue(KEY);
let receiptBaseline = storedValue(RECEIPT_KEY);

function persistReceiptState(nextStock, nextReceipts, additionalEntries = []) {
  if (localStorage.getItem(KEY) !== stockBaseline || localStorage.getItem(RECEIPT_KEY) !== receiptBaseline) {
    throw Error('另一個頁面已更新資料，請先重新整理再操作');
  }
  const stockJSON = nextStock === stock ? stockBaseline : JSON.stringify(nextStock);
  const receiptJSON = JSON.stringify(nextReceipts);
  try {
    const entries = [[RECEIPT_KEY, receiptJSON]];
    if (nextStock !== stock) entries.push([KEY, stockJSON]);
    ReceiptCore.writeStorage(localStorage, [...entries, ...additionalEntries]);
  } catch {
    throw Error('儲存失敗，已保留本次資料。請先匯出備份並確認儲存空間，再重試');
  }
  stock = nextStock;
  receipts = nextReceipts;
  stockBaseline = stockJSON;
  receiptBaseline = receiptJSON;
}

function receiptsWithAttachment(receipt) {
  if (receiptLoadFailed) throw Error('已保存的發票資料無法讀取，請先匯出備份並還原有效備份');
  const checked = ReceiptCore.validateReceipts([receipt])[0];
  return receipts.some(entry => entry.id === checked.id) ? receipts : [...receipts, checked];
}

function saveReceiptAttachment(receipt) {
  persistReceiptState(stock, receiptsWithAttachment(receipt));
}

function importReceiptBatch(rows, receipt) {
  const nextReceipts = receiptsWithAttachment(receipt);
  const importedAt = Date.now();
  const checkedRows = ReceiptCore.validateRows(rows.map(row => ({ ...row, selected: true })));
  const items = checkedRows.map(row => ({
    ...row, id: 'i' + crypto.randomUUID(), emoji: defaultEmoji(row.category, row.name),
    barcode: '', url: '', favorite: true, photo: '', receiptId: receipt.id,
    history: [{ type: 'restock', at: importedAt, quantity: row.qty, before: 0, after: row.qty }]
  }));
  persistReceiptState([...items, ...stock], nextReceipts);
  render();
}

function allCategories(){
  const found=stock.map(i=>i.category).filter(c=>typeof c==='string'&&c.trim());
  const list=[...new Set([...BASE_CATEGORIES.filter(c=>c!=='其他'),...customCategories,...found.filter(c=>c!=='其他'),'其他'])];
  return list;
}
function updateCategorySelect(wanted){
  const select=$('itemCategory');const value=wanted??select.value;
  select.innerHTML=allCategories().map(c=>`<option value="${safe(c)}">${safe(c)}</option>`).join('');
  if(value&&allCategories().includes(value))select.value=value;
}
function createCategory(){
  dialog('新增自訂分類',`<p>輸入新分類名稱，例如「寵物用品」、「保健用品」、「廚房用品」。</p><input id="newCategoryName" class="new-cat-input" maxlength="24" placeholder="請輸入分類名稱" aria-label="新分類名稱"><p class="hint">新增的分類會保存在此瀏覽器，並出現在分類選單與庫存篩選。</p>`,[
    {label:'取消',onClick:closeDialog},
    {label:'新增分類',className:'solid',onClick:()=>{
      const value=$('newCategoryName').value.trim().replace(/\s+/g,' ');
      if(!value){notify('請輸入分類名稱');return}
      if(allCategories().some(c=>c.toLocaleLowerCase()===value.toLocaleLowerCase())){notify('此分類已存在，請直接選擇');return}
      customCategories.push(value);
      try{localStorage.setItem(CAT_KEY,JSON.stringify(customCategories))}catch(e){notify('無法儲存分類，請確認瀏覽器儲存空間')}
      updateCategorySelect(value);suggestEmoji();closeDialog();render();notify('已新增分類「'+value+'」');
    }}]);
  $('newCategoryName').focus();
  $('newCategoryName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('modalActions').lastElementChild.click()}});
}
const CABINET_KEY = 'daily_pantry_cabinet_settings_v1';
const CABINET_STYLES = { fridge: '冰箱', wood: '木層架', cupboard: '收納櫃', drawer: '抽屜', box: '收納盒', table: '桌面' };
const DEFAULT_SHELVES = 3;
const MAX_SHELVES = 12;
const validShelfCount = count => Number.isInteger(count) && count >= 1 && count <= MAX_SHELVES;
let cabinetSettings = readCabinetSettings(load(CABINET_KEY, []));
let cabinetBaseline = storedValue(CABINET_KEY);
let inventoryCabinets = false;
let cabinetLocation = '冰箱';

function readCabinetSettings(value) {
  const settings = new Map();
  if (Array.isArray(value)) for (const entry of value) {
    if (!Array.isArray(entry)) continue;
    const [location, setting] = entry;
    if (typeof location !== 'string' || typeof setting?.name !== 'string' || !Object.hasOwn(CABINET_STYLES, setting.style)) continue;
    const name = setting.name.trim().slice(0, 32);
    if (name) settings.set(location, { name, style: setting.style,
      ...(validShelfCount(setting.shelfCount) ? { shelfCount: setting.shelfCount } : {}),
      ...(typeof setting.typeId === 'string' && setting.typeId.startsWith('type:') ? { typeId: setting.typeId } : {}),
      ...(typeof setting.place === 'string' && location.startsWith('container:') ? { place: setting.place } : {}) });
  }
  return settings;
}

function locationLabel(location) {
  return cabinetSettings.get(location)?.name || location || '未設定位置';
}

function allLocations(){
  const found=stock.map(i=>i.location).filter(c=>typeof c==='string'&&c.trim());
  return [...new Set([...BASE_LOCATIONS,...customLocations,...found])];
}
function updateLocationSelect(wanted){
  const select=$('itemLocation');const value=wanted??select.value;
  select.innerHTML='<option value="">未設定位置</option>'+allLocations().map(c=>`<option value="${safe(c)}">${safe(locationLabel(c))}</option>`).join('');
  if(value&&allLocations().includes(value))select.value=value;
  updateItemContainer();
}
function updateLocationFilter(){
  const select=$('locationFilter');const value=select.value;
  select.innerHTML='<option value="全部">全部位置</option><option value="未設定">未設定位置</option>'+allLocations().map(c=>`<option value="${safe(c)}">${safe(locationLabel(c))}</option>`).join('');
  select.value=Array.from(select.options).some(o=>o.value===value)?value:'全部';
}
function createLocation(onCreated){
  dialog('新增收納位置',`<p>輸入新收納位置，例如「書桌抽屜」、「浴室鏡櫃」、「衣櫃第二層」。</p><input id="newLocationName" class="new-cat-input" maxlength="32" placeholder="請輸入收納位置名稱" aria-label="新收納位置名稱"><p class="hint">新增後會自動儲存在此瀏覽器，也可在庫存清單依位置篩選。</p>`,[
    {label:'取消',onClick:closeDialog},
    {label:'新增位置',className:'solid',onClick:()=>{
      const value=$('newLocationName').value.trim().replace(/\s+/g,' ');
      if(!value){notify('請輸入收納位置名稱');return}
      if(allLocations().some(c=>[c, locationLabel(c)].some(name=>name.toLocaleLowerCase()===value.toLocaleLowerCase()))){notify('此收納位置已存在，請直接選擇');return}
      const locations = [...customLocations, value];
      try { localStorage.setItem(LOC_KEY, JSON.stringify(locations)); }
      catch { notify('無法儲存位置，請確認瀏覽器儲存空間'); return; }
      customLocations = locations;
      updateLocationSelect(value);
      closeDialog();
      if (onCreated) onCreated(value);
      render();
      notify('已新增收納位置「'+value+'」');
    }}]);
  $('newLocationName').focus();
  $('newLocationName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('modalActions').lastElementChild.click()}});
}
let page='home',filter='全部',statusFilter='',selected=null,editId=null,formPhoto='',toastHandle=null,scanState=null,lastPage='inventory',detailReturnPage='inventory',emojiTouched=false;
function suggestEmoji(){if(!emojiTouched)setEmoji(defaultEmoji($('itemCategory').value,$('itemName').value.trim()))}
function notify(msg){$('toast').textContent=msg;$('toast').classList.remove('hidden');clearTimeout(toastHandle);toastHandle=setTimeout(()=>$('toast').classList.add('hidden'),2700)}
function save(){
  for (const item of stock) {
    if (item.shopDismissed && !needsRestock(item)) delete item.shopDismissed;
  }
  try{localStorage.setItem(KEY,JSON.stringify(stock));stockBaseline=localStorage.getItem(KEY);localStorage.setItem(SHOP_KEY,JSON.stringify(shopping));localStorage.setItem(CAT_KEY,JSON.stringify(customCategories));localStorage.setItem(LOC_KEY,JSON.stringify(customLocations))}catch{notify('儲存空間不足，請先匯出備份或移除圖片')}render()}
function days(date){if(!date)return Infinity;const [y,m,d]=date.split('-').map(Number),t=new Date();return Math.round((new Date(y,m-1,d)-new Date(t.getFullYear(),t.getMonth(),t.getDate()))/86400000)}
const low=i=>Number(i.qty)<=Number(i.target),near=i=>days(i.expiry)<=7;
const expiredFood = item => item.category === '食品飲料' && days(item.expiry) < 0;
const needsRestock = item => low(item) || expiredFood(item);
const inAutoShopping = item => needsRestock(item) && item.shopDismissed !== true;

function shoppingGroups() {
  const auto = stock.filter(inAutoShopping);
  const manual = shopping.filter(item => !auto.some(entry => entry.name === item.name));
  return { auto, manual };
}

function status(i){if(Number(i.qty)===0)return ['已用完','out'];if(days(i.expiry)<0)return ['已過期','expired'];if(low(i))return ['需要補貨','low'];if(near(i))return ['即將到期','low'];return ['庫存正常','']}
function get(id){return stock.find(i=>String(i.id)===String(id))}
function nav(destination){if(page==='add'&&destination!=='add'){BarcodeLookup.cancel();if(scanState)closeDialog()}if(destination==='add'){editId=null;resetForm();if(page==='inventory'&&inventoryCabinets)updateLocationSelect(cabinetLocation)}if(destination==='detail'&&!get(selected)){destination='inventory'}if(destination==='shop'&&page!=='shop')lastPage=page;page=destination;if(destination==='receipt')ReceiptFeature.refresh();if(destination==='shop'){$('backFromShop').textContent='← 返回'+({home:'重要物品',inventory:'庫存清單',detail:'物品資訊',backup:'資料備份'}[lastPage]||'重要物品')};document.querySelectorAll('.screen').forEach(s=>s.classList.toggle('show',s.id===destination+'Screen'));document.querySelectorAll('[data-nav]').forEach(b=>b.classList.toggle('active',b.dataset.nav===destination));const titles={home:['重要物品','常用與即將需要補貨的物品，一眼掌握。'],inventory:[inventoryCabinets?'收納視圖':'庫存清單','你擁有的日用品與剩餘數量。'],detail:['物品資訊','查看商品細節、更新數量與期限。'],add:[editId?'編輯物品':'新增物品','新增庫存資訊，從此不再忘記。'],shop:['購物清單','低庫存自動提醒，補貨更有效率。'],backup:['資料備份','保留資料，換裝置也能延續使用。'],receipt:['發票匯入','辨識明細、核對後批次加入庫存。']};$('pageTitle').textContent=titles[destination][0];$('pageSubtitle').textContent=titles[destination][1];render();window.scrollTo({top:0,behavior:'instant'})}
function row(i){const st=status(i);return `<article class="item ${Number(i.qty)===0?'is-out':low(i)?'is-low':''}" data-action="detail" data-id="${safe(i.id)}"><div class="item-upper"><button class="favorite ${i.favorite?'on':''}" title="${i.favorite?'取消重要物品':'標為重要物品'}" aria-label="${i.favorite?'取消重要物品':'標為重要物品'}：${safe(i.name)}" data-action="favorite" data-id="${safe(i.id)}">${i.favorite?'★':'☆'}</button><div class="item-name"><div class="item-title">${emojiHtml(i)}${safe(i.name)}</div><div class="item-sub">${safe(i.category)} · ${safe(itemPlaceLabel(i))}</div></div><button class="small-btn" data-action="detail" data-id="${safe(i.id)}">物品資訊 ›</button></div><div class="item-bottom"><span class="status ${st[1]}">${st[0]}${near(i)?' · '+(days(i.expiry)<0?'過期':'剩 '+days(i.expiry)+' 天'):''}</span><div class="qty-controls"><button data-action="minus" data-id="${safe(i.id)}" aria-label="減少 ${safe(i.name)} 數量" ${Number(i.qty)<=0?'disabled':''}>−</button><span>${Number(i.qty)}</span><button data-action="plus" data-id="${safe(i.id)}" aria-label="增加 ${safe(i.name)} 數量">＋</button></div></div><div class="link-row"><button class="small-btn" data-action="shop-item" data-id="${safe(i.id)}">＋ 加入購物清單</button></div></article>`}
function cabinetPlaces() {
  return [...allLocations(), ''];
}

function adjacentCabinet(step) {
  const places = cabinetPlaces();
  const index = places.indexOf(cabinetLocation);
  return places[(index + step + places.length) % places.length];
}

const dedicatedLocations = ['冰箱', '冷凍庫', '儲物櫃'];

function containersAt(place) {
  const containers = [{ id: '', name: '直接放在此處', style: 'direct' }];
  const legacy = cabinetSettings.get(place);
  if (legacy || dedicatedLocations.includes(place) ||
      stock.some(item => (item.location || '') === place && containerOf(item) === 'legacy')) {
    containers.push({ id: 'legacy', name: legacy?.name || place || '原有層架', style: cabinetStyle(place), shelfCount: legacy?.shelfCount, typeId: legacy?.typeId });
  }
  for (const [id, setting] of cabinetSettings) {
    if (setting.place === place) containers.push({ id, ...setting });
  }
  return containers;
}

function containerOf(item) {
  const place = item.location || '';
  const id = item.cabinetContainer;
  if (id === undefined) {
    return Number.isInteger(item.cabinetShelf) || cabinetSettings.has(place) || dedicatedLocations.includes(place) ? 'legacy' : '';
  }
  return id === 'legacy' || (id && cabinetSettings.get(id)?.place === place) ? id : '';
}

function containerOptions(containers) {
  return containers.map(container => `<option value="${safe(container.id)}">${safe(container.name)}</option>`).join('');
}

function updateItemContainer(wanted = '', shelf = 0) {
  const containers = containersAt($('itemLocation').value);
  const select = $('itemContainer');
  select.innerHTML = containerOptions(containers);
  if (containers.some(container => container.id === wanted)) select.value = wanted;
  $('itemContainerField').hidden = containers.length < 2;
  updateItemShelf(shelf);
}

function updateItemShelf(wanted = 0) {
  const container = containersAt($('itemLocation').value).find(entry => entry.id === $('itemContainer').value);
  const labels = shelfLabels(container);
  $('itemShelfField').hidden = !hasShelves(container?.style);
  const select = $('itemShelf');
  select.replaceChildren(...labels.map((label, index) => new Option(label, String(index))));
  select.value = String(Math.min(wanted, labels.length - 1));
}

function itemPlaceLabel(item) {
  const label = locationLabel(item.location);
  const container = cabinetSettings.get(containerOf(item));
  return container?.place === (item.location || '') ? label + ' · ' + container.name : label;
}

const hasShelves = style => ['fridge', 'wood', 'cupboard'].includes(style);

function shelfLabels(container) {
  if (!hasShelves(container?.style)) return [''];
  const count = container.shelfCount || DEFAULT_SHELVES;
  if (count === DEFAULT_SHELVES) return ['上層', '中層', '下層'];
  return Array.from({ length: count }, (_, index) => `第 ${index + 1} 層`);
}

function itemShelf(item) {
  return Number.isInteger(item.cabinetShelf) && item.cabinetShelf >= 0 ? item.cabinetShelf : 0;
}

function cabinetStyle(location) {
  return cabinetSettings.get(location)?.style ||
    (/冰箱|冷凍/.test(location) ? 'fridge' : /廚房|書桌|客廳/.test(location) ? 'wood' : 'cupboard');
}

function cabinetItem(item) {
  const id = safe(item.id);
  const [label, state] = status(item);
  const remaining = days(item.expiry);
  const expiry = remaining < 0 && label !== '已過期' ? '已過期' : remaining >= 0 && remaining <= 7 ? '剩 ' + remaining + ' 天' : '';
  const reminders = [state ? label : '', expiry].filter(Boolean);
  const image = typeof item.photo === 'string' && item.photo.startsWith('data:image/jpeg;base64,')
    ? `<img src="${safe(item.photo)}" alt="" loading="lazy" draggable="false">`
    : `<span aria-hidden="true">${safe(emojiOf(item) || '📦')}</span>`;
  return `<article class="cabinet-item" data-cabinet-item="${id}">
    <button type="button" class="cabinet-product" data-action="detail" data-id="${id}">
      <span class="cabinet-product-visual">${image}</span>
      <strong>${safe(item.name)}</strong>
      <span class="tiny">庫存 ${Number(item.qty)}</span>
      ${reminders.length ? `<span class="status ${state}">${reminders.join(' · ')}</span>` : ''}
    </button>
    <button class="cabinet-grip" type="button" data-move-item="${id}" aria-label="移動 ${safe(item.name)}">⠿ 移動</button>
  </article>`;
}

function renderCabinet(filtered) {
  if (!cabinetPlaces().includes(cabinetLocation)) cabinetLocation = '冰箱';
  const visible = filtered.filter(item => (item.location || '') === cabinetLocation);
  $('cabinetTitle').textContent = locationLabel(cabinetLocation);
  $('cabinetCount').textContent = `${visible.length} 項物品`;
  $('addCabinet').hidden = !cabinetLocation;
  $('cabinetPrevious').setAttribute('aria-label', '上一個位置：' + locationLabel(adjacentCabinet(-1)));
  $('cabinetNext').setAttribute('aria-label', '下一個位置：' + locationLabel(adjacentCabinet(1)));
  $('cabinetBody').innerHTML = containersAt(cabinetLocation).map(container => {
    const placed = visible.filter(item => containerOf(item) === container.id);
    const layers = shelfLabels(container);
    return `<section class="storage-container" data-container="${safe(container.id)}" data-style="${safe(container.style)}">
      <div class="storage-container-heading"><h4>${safe(container.name)}</h4>${container.id
        ? `<button class="small-btn" type="button" data-configure-container="${safe(container.id)}" aria-label="設定 ${safe(container.name)}">設定</button>` : ''}</div>
      ${layers.map((label, shelf) => {
        const items = layers.length === 1 ? placed : placed.filter(item => Math.min(itemShelf(item), layers.length - 1) === shelf);
        return `<div class="cabinet-shelf" data-shelf="${shelf}">
          ${label ? `<h5>${label}</h5>` : ''}<div class="cabinet-items">
          ${items.length ? items.map(cabinetItem).join('') : '<span class="tiny cabinet-empty">目前沒有物品</span>'}
          </div></div>`;
      }).join('')}
    </section>`;
  }).join('');
}

function toggleInventoryView() {
  showInventoryView(!inventoryCabinets);
  render();
}

function showInventoryView(cabinets) {
  inventoryCabinets = cabinets;
  if (inventoryCabinets) {
    const filter = $('locationFilter').value;
    if (filter !== '全部') cabinetLocation = filter === '未設定' ? '' : filter;
  } else {
    $('locationFilter').value = cabinetLocation || '未設定';
  }
  $('inventoryItems').hidden = $('listLocationFilter').hidden = inventoryCabinets;
  $('cabinetPanel').hidden = !inventoryCabinets;
  $('inventoryHeading').textContent = $('pageTitle').textContent = inventoryCabinets ? '收納視圖' : '庫存清單';
  $('inventoryViewToggle').textContent = inventoryCabinets ? '庫存清單' : '收納視圖';
}

function cabinetTypes() {
  return new Map([
    ...Object.entries(CABINET_STYLES).map(([id, name]) => [id, { name, style: id }]),
    ...[...cabinetSettings].filter(([id]) => id.startsWith('type:'))
  ]);
}

function saveCabinetSettings(next) {
  const json = JSON.stringify([...next]);
  try {
    if (localStorage.getItem(CABINET_KEY) !== cabinetBaseline) {
      return '另一個頁面已更新收納設定，請先重新整理。';
    }
    localStorage.setItem(CABINET_KEY, json);
  } catch {
    return '無法儲存收納設定，請確認瀏覽器儲存空間。';
  }
  cabinetSettings = next;
  cabinetBaseline = json;
  return '';
}

function configureCabinet(id) {
  const place = cabinetLocation;
  const current = containersAt(place).find(container => container.id === id);
  if (!place || id === '' || (id && !current)) return;
  dialog(current ? '收納容器設定' : '新增收納容器', `
    <div class="field"><label for="cabinetName">容器名稱</label>
      <input id="cabinetName" maxlength="32" value="${safe(current?.name)}">
    </div>
    <div class="field"><label for="cabinetStyle">外觀</label>
      <select id="cabinetStyle"></select>
    </div>
    <details id="cabinetTypeEditor" class="field">
      <summary>新增自訂類型</summary>
      <div class="field"><label for="cabinetTypeName">新類型名稱</label><input id="cabinetTypeName" maxlength="32" placeholder="例如：鞋架"></div>
      <div class="field"><label for="cabinetBaseStyle">使用哪種外觀</label>
        <select id="cabinetBaseStyle">${Object.entries(CABINET_STYLES).map(([key, label]) =>
          `<option value="${key}">${label}</option>`).join('')}</select>
      </div>
      <button class="action line" id="saveCabinetType" type="button">儲存自訂類型</button>
      <p id="cabinetTypeError" role="alert"></p>
    </details>
    <div class="field" id="cabinetShelfField"><label for="cabinetShelfCount">層數</label>
      <input id="cabinetShelfCount" type="number" min="1" max="${MAX_SHELVES}" step="1" value="${current?.shelfCount || DEFAULT_SHELVES}">
      <p class="tiny">縮減層數後，超出的物品會先顯示在最後一層。恢復層數後，尚未重新移動的物品會回到原層。</p>
    </div>
    <p id="cabinetSettingsError" role="alert"></p>`, [
    { label: '取消', onClick: closeDialog },
    { label: '儲存', className: 'solid', onClick: () => {
      const name = $('cabinetName').value.trim().replace(/\s+/g, ' ');
      const typeId = $('cabinetStyle').value;
      const style = cabinetTypes().get(typeId)?.style;
      const error = $('cabinetSettingsError');
      if (!name || !style) { error.textContent = '請輸入名稱並選擇外觀。'; return; }
      if (containersAt(place).some(container => container.id !== id && container.name.toLowerCase() === name.toLowerCase())) {
        error.textContent = '這個位置已有同名的收納容器。'; return;
      }
      const shelfCount = hasShelves(style) ? $('cabinetShelfCount').valueAsNumber : DEFAULT_SHELVES;
      if (!validShelfCount(shelfCount)) { error.textContent = '請輸入 1 到 ' + MAX_SHELVES + ' 的整數層數。'; return; }
      const key = id === 'legacy' ? place : id || 'container:' + crypto.randomUUID();
      const next = new Map(cabinetSettings).set(key, { name, style,
        ...(typeId.startsWith('type:') ? { typeId } : {}),
        ...(shelfCount === DEFAULT_SHELVES ? {} : { shelfCount }), ...(id === 'legacy' ? {} : { place }) });
      error.textContent = saveCabinetSettings(next);
      if (error.textContent) return;
      closeDialog();
      render();
      notify('已儲存收納容器');
    }}
  ]);
  const styleSelect = $('cabinetStyle');
  const updateShelfField = () => { $('cabinetShelfField').hidden = !hasShelves(cabinetTypes().get(styleSelect.value)?.style); };
  function updateTypeOptions(wanted) {
    const types = cabinetTypes();
    styleSelect.replaceChildren(...[...types].map(([key, type]) => new Option(type.name, key)));
    if (types.has(wanted)) styleSelect.value = wanted;
    updateShelfField();
  }
  styleSelect.addEventListener('change', updateShelfField);
  $('saveCabinetType').addEventListener('click', () => {
    const name = $('cabinetTypeName').value.trim().replace(/\s+/g, ' ');
    const style = $('cabinetBaseStyle').value;
    const error = $('cabinetTypeError');
    if (!name || !Object.hasOwn(CABINET_STYLES, style)) { error.textContent = '請輸入新類型名稱並選擇外觀。'; return; }
    const normalized = name.normalize('NFKC').toLowerCase();
    if ([...cabinetTypes().values()].some(type => type.name.normalize('NFKC').toLowerCase() === normalized)) {
      error.textContent = '已有同名的容器類型。'; return;
    }
    const typeId = 'type:' + crypto.randomUUID();
    error.textContent = saveCabinetSettings(new Map(cabinetSettings).set(typeId, { name, style }));
    if (error.textContent) return;
    updateTypeOptions(typeId);
    $('cabinetTypeName').value = '';
    $('cabinetTypeEditor').open = false;
    styleSelect.focus();
    notify('已儲存自訂類型');
  });
  updateTypeOptions(current?.typeId || current?.style || 'cupboard');
  $('cabinetName').focus();
}

function moveCabinetItem(id, location, containerId, shelf) {
  const item = get(id);
  if (!item || !cabinetPlaces().includes(location)) return;
  const container = containersAt(location).find(entry => entry.id === containerId);
  if (!container) return;
  if (!hasShelves(container.style)) shelf = 0;
  if (!Number.isInteger(shelf) || shelf < 0 || shelf >= shelfLabels(container).length) return;
  if ((item.location || '') === location && containerOf(item) === containerId && itemShelf(item) === shelf) return;
  const updated = stock.map(entry => entry === item ? { ...entry, location, cabinetContainer: containerId, cabinetShelf: shelf } : entry);
  try {
    if (localStorage.getItem(KEY) !== stockBaseline) {
      notify('另一個頁面已更新庫存，請先重新整理'); return;
    }
    const json = JSON.stringify(updated);
    localStorage.setItem(KEY, json);
    stockBaseline = json;
  } catch { notify('移動未儲存，請確認瀏覽器儲存空間'); return; }
  stock = updated;
  cabinetLocation = location;
  render();
  notify('已移動到「' + locationLabel(location) + '」' + (containerId ? container.name : ''));
}

function chooseCabinetDestination(id) {
  const item = get(id);
  if (!item) return;
  dialog('移動「' + item.name + '」', `
    <label for="moveCabinetLocation">位置</label><select id="moveCabinetLocation">${cabinetPlaces().map(location =>
      `<option value="${safe(location)}" ${(item.location || '') === location ? 'selected' : ''}>${safe(locationLabel(location))}</option>`).join('')}</select>
    <label for="moveCabinetContainer">收納容器</label><select id="moveCabinetContainer"></select>
    <div id="moveCabinetShelfField"><label for="moveCabinetShelf">層架</label><select id="moveCabinetShelf"></select></div>`, [
    { label: '取消', onClick: closeDialog },
    { label: '確認移動', className: 'solid', onClick: () => {
      const location = $('moveCabinetLocation').value;
      const shelf = Number($('moveCabinetShelf').value);
      const container = $('moveCabinetContainer').value;
      closeDialog();
      moveCabinetItem(id, location, container, shelf);
    }}
  ]);
  const place = $('moveCabinetLocation');
  const container = $('moveCabinetContainer');
  function updateLayers(wanted = 0) {
    const selected = containersAt(place.value).find(entry => entry.id === container.value);
    const labels = shelfLabels(selected);
    $('moveCabinetShelfField').hidden = !hasShelves(selected?.style);
    $('moveCabinetShelf').innerHTML = labels.map((label, shelf) => `<option value="${shelf}">${label}</option>`).join('');
    $('moveCabinetShelf').value = String(Math.min(wanted, labels.length - 1));
  }
  function updateContainers(wanted = '', shelf = 0) {
    container.innerHTML = containerOptions(containersAt(place.value));
    container.value = wanted;
    updateLayers(shelf);
  }
  place.addEventListener('change', () => updateContainers());
  container.addEventListener('change', () => updateLayers());
  updateContainers(containerOf(item), itemShelf(item));
  place.focus();
}

let cabinetDrag;
let skipDragClick = false;
const cabinetPanel = $('cabinetPanel');
cabinetPanel.addEventListener('pointerdown', event => {
  const grip = event.target.closest('[data-move-item]');
  if (cabinetDrag || event.button !== 0) return;
  skipDragClick = false;
  if (!grip) return;
  cabinetDrag = { pointer: event.pointerId, id: grip.dataset.moveItem, x: event.clientX, y: event.clientY };
  grip.setPointerCapture?.(event.pointerId);
});
cabinetPanel.addEventListener('pointermove', event => {
  const drag = cabinetDrag;
  if (drag?.pointer !== event.pointerId) return;
  if (!drag.preview) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
    drag.preview = document.createElement('span');
    drag.preview.className = 'cabinet-drag-preview';
    drag.preview.textContent = get(drag.id)?.name || '物品';
    document.body.append(drag.preview);
  }
  drag.preview.style.left = event.clientX + 'px';
  drag.preview.style.top = event.clientY + 'px';
  drag.target?.classList.remove('cabinet-drop-target');
  drag.target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-shelf],[data-container],[data-cabinet-step]');
  drag.target?.classList.add('cabinet-drop-target');
});
function finishCabinetDrag(event) {
  const drag = cabinetDrag;
  if (drag?.pointer !== event.pointerId) return;
  cabinetDrag = null;
  if (!drag.preview) return;
  skipDragClick = true;
  drag.preview.remove();
  drag.target?.classList.remove('cabinet-drop-target');
  if (event.type !== 'pointerup') return;
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-shelf],[data-container],[data-cabinet-step]');
  const container = target?.closest('[data-container]');
  if (container) moveCabinetItem(drag.id, cabinetLocation, container.dataset.container, Number(target.dataset.shelf || 0));
  else if (target?.dataset.cabinetStep) moveCabinetItem(drag.id, adjacentCabinet(Number(target.dataset.cabinetStep)), '', 0);
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) cabinetPanel.addEventListener(event, finishCabinetDrag);
cabinetPanel.addEventListener('click', event => {
  const grip = event.target.closest('[data-move-item]');
  if (skipDragClick && event.detail) {
    skipDragClick = false;
    event.stopPropagation();
    return;
  }
  skipDragClick = false;
  if (grip) chooseCabinetDestination(grip.dataset.moveItem);
  const settings = event.target.closest('[data-configure-container]');
  if (settings) configureCabinet(settings.dataset.configureContainer);
});
for (const button of cabinetPanel.querySelectorAll('[data-cabinet-step]')) {
  button.addEventListener('click', event => {
    if (skipDragClick && event.detail) return;
    cabinetLocation = adjacentCabinet(Number(button.dataset.cabinetStep));
    render();
  });
}
$('inventoryViewToggle').addEventListener('click', toggleInventoryView);
$('openHomeStorage').addEventListener('click', () => {
  statusFilter = '';
  if (!inventoryCabinets) showInventoryView(true);
  nav('inventory');
});
$('addCabinet').addEventListener('click', () => configureCabinet());
$('addStoragePlace').addEventListener('click', () => createLocation(location => { cabinetLocation = location; }));

function render(){
const showingExpiry = page === 'inventory' && statusFilter === 'expiry';
for (const button of document.querySelectorAll('.summary .counter')) {
  const current = showingExpiry ? button.dataset.action === 'soon' : button.dataset.view === page;
  if (current) button.setAttribute('aria-current', 'page');
  else button.removeAttribute('aria-current');
}
$('totalCount').textContent=stock.length;$('lowCount').textContent=stock.filter(inAutoShopping).length;$('soonCount').textContent=stock.filter(near).length;
const favorites=stock.filter(i=>i.favorite);$('favoriteCount').textContent=favorites.length;$('favoriteItems').innerHTML=favorites.length?favorites.map(row).join(''):'<div class="empty"><div class="visual">☆</div>尚未標記重要物品。<br>到庫存清單點星號即可加入。</div>';
updateLocationFilter();
const cats = ['全部', ...allCategories()];
$('categoryFilters').innerHTML = cats.map(c => `<button class="chip ${c===filter?'current':''}" data-filter="${safe(c)}">${safe(c)}</button>`).join('');
const query = $('searchInput').value.trim().toLowerCase();
const location = $('locationFilter').value;
const filtered = stock.filter(item => (filter === '全部' || item.category === filter) &&
  (statusFilter !== 'expiry' || near(item)) &&
  [item.name, item.location, itemPlaceLabel(item), item.barcode].join(' ').toLowerCase().includes(query));
$('statusFilterBadge').innerHTML = statusFilter === 'expiry' ? '<button class="chip current status-filter-badge" data-action="clear-status-filter">到期提醒 ✕</button>' : '';
if (page === 'inventory' && inventoryCabinets) renderCabinet(filtered);
else {
  const list = filtered.filter(item => location === '全部' || (location === '未設定' ? !item.location : item.location === location));
  $('inventoryItems').innerHTML = list.length ? list.map(row).join('') : '<div class="empty"><div class="visual">📦</div>目前沒有符合條件的物品。</div>';
}
if(page==='detail'){const i=get(selected);if(i)detail(i)}
const { auto, manual } = shoppingGroups();
const autoRows = auto.map(item => {
  const reason = expiredFood(item) ? '食品已過期，自動補貨' : '庫存不足，自動補貨';
  return shopRow(item.name, true, item.id, item.url, Number(item.qty), reason);
});
const manualRows = manual.map(item => {
  const matches = stock.filter(i => i.name === item.name);
  const quantity = matches.length ? matches.reduce((sum, i) => sum + Number(i.qty), 0) : null;
  return shopRow(item.name, false, item.id, '', quantity, '手動新增項目');
});
$('shoppingItems').innerHTML = [...autoRows, ...manualRows].join('') || '<div class="empty"><div class="visual">🛒</div>購物清單目前是空的。</div>';
}
function shopRow(name, auto, id, url, quantity, reason) {
  const quantityLabel = quantity === null ? '尚未建立庫存' : `目前庫存：${quantity}`;
  const link=url&&/^https?:\/\//i.test(url)?url:'https://www.google.com/search?tbm=shop&q='+encodeURIComponent(name);
  return `<div class="shopping-row">
    <button style="font-size:20px" data-action="shop-done" data-id="${safe(id)}" data-auto="${auto}" aria-label="完成購買 ${safe(name)}">☐</button>
    <div class="fill"><div class="buy-name">${safe(name)}</div><div class="detail-sub">${reason}</div><div class="shop-quantity">${quantityLabel}</div></div>
    <a href="${safe(link)}" target="_blank" rel="noopener noreferrer">搜尋購買 ↗</a>
    <button class="small-btn alert" type="button" data-action="shop-remove" data-id="${safe(id)}" data-auto="${auto}" aria-label="從購物清單移除 ${safe(name)}">移除</button>
  </div>`;
}
const HISTORY_LABELS = { use: '使用', restock: '補貨', replace: '補貨（取代過期庫存）', adjust: '庫存校正' };
const historyTime = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short' });

function recordQuantity(item, type, before, quantity = Math.abs(item.qty - before)) {
  if (!Array.isArray(item.history)) item.history = [];
  item.history.push({ type, at: Date.now(), quantity, before, after: item.qty });
}

function inventoryHistory(item) {
  const now = Date.now();
  const records = (Array.isArray(item.history) ? item.history : [])
    .filter(entry => entry && Object.hasOwn(HISTORY_LABELS, entry.type) &&
      Number.isFinite(entry.at) && entry.at >= 0 && entry.at <= now &&
      Number.isFinite(entry.quantity) && entry.quantity > 0 &&
      Number.isFinite(entry.before) && Number.isFinite(entry.after))
    .reverse()
    .sort((a, b) => b.at - a.at);
  const lastRestock = records.find(entry => entry.type === 'restock' || entry.type === 'replace');

  const day = 86_400_000;
  const recent = records.filter(entry => entry.at > now - 30 * day);
  const used = recent.reduce((total, entry) => total + (entry.type === 'use' ? entry.quantity : 0), 0);
  const historyDays = records.length ? Math.ceil((now - records.at(-1).at) / day) : 0;
  const observedDays = Math.min(30, Math.max(1, historyDays));
  const rate = used ? (used / observedDays).toLocaleString('zh-TW', { maximumFractionDigits: 2 }) : '';
  const usage = rate ? `每日約 ${rate} 件（觀察 ${observedDays} 天）` : '近 30 天尚無使用紀錄';

  return `<section class="detail inventory-history" aria-labelledby="historyHeading">
    <h3 id="historyHeading">使用與進貨紀錄</h3>
    <dl>
      <div><dt>上次補貨</dt><dd>${lastRestock ? historyTime.format(lastRestock.at) : '尚無補貨紀錄'}</dd></div>
      <div><dt>消耗速度</dt><dd>${usage}</dd></div>
    </dl>
    ${records.length ? `<details><summary>查看歷程（${records.length} 筆）</summary><ul>
      ${records.map(entry => `<li>
        <strong>${HISTORY_LABELS[entry.type]} ${entry.quantity} 件</strong>
        <span class="tiny">${historyTime.format(entry.at)} · 庫存 ${entry.before} → ${entry.after}</span>
      </li>`).join('')}
    </ul></details>` : '<p class="tiny">尚無庫存紀錄。使用 − 會記錄消耗，使用 ＋ 或完成補貨會記錄進貨。</p>'}
  </section>`;
}

function detailPhoto(item) {
  if (!item.photo) return '';
  const photo = typeof item.photo === 'string' && item.photo.startsWith('data:image/jpeg;base64,')
    ? `<img src="${safe(item.photo)}" alt="${safe(item.name)} 的照片">`
    : '';
  return `<div class="detail-photo">
    ${photo}
    <button class="action danger" type="button" data-action="remove-photo" data-id="${safe(item.id)}">刪除照片</button>
  </div>`;
}

function removePhoto(item) {
  if (!item?.photo) return;
  dialog('刪除照片', `<p>要刪除「${safe(item.name)}」的照片嗎？</p>
    <p id="removePhotoError" role="alert"></p>`, [
    { label: '取消', onClick: closeDialog },
    { label: '刪除照片', className: 'danger', onClick: () => {
      const updated = stock.map(entry => entry === item ? { ...entry, photo: '' } : entry);
      try {
        localStorage.setItem(KEY, JSON.stringify(updated));
      } catch {
        $('removePhotoError').textContent = '無法儲存變更，照片仍保留。請再試一次。';
        return;
      }
      stock = updated;
      stockBaseline = localStorage.getItem(KEY);
      closeDialog();
      render();
      notify('已刪除照片');
    }}
  ]);
}

function detail(i){const st=status(i);$('detailContent').innerHTML=`<div class="detail"><div class="tiny">${safe(i.category)} · ${safe(itemPlaceLabel(i))}</div><div class="big-name">${emojiHtml(i)}${safe(i.name)}</div><div style="margin-top:7px"><span class="status ${st[1]}">${st[0]}</span></div><div class="detail-data"><div><div class="label">到期日期</div><div class="value">${safe(i.expiry||'未設定')}</div></div><div><div class="label">商品價格</div><div class="value">${i.price!==''&&i.price!=null?'NT$ '+Number(i.price):'未設定'}</div></div><div><div class="label">目標存量</div><div class="value">${Number(i.target)}</div></div><div><div class="label">商品條碼</div><div class="value" style="font-size:12px;word-break:break-word">${safe(i.barcode||'未設定')}</div></div></div>${BarcodeLookup.sourceHTML(i.productSource)}${detailPhoto(i)}${i.receiptId?`<button class="action line btn-wide" type="button" data-action="receipt-view" data-id="${safe(i.receiptId)}">查看購買發票</button>`:''}</div><div class="detail-qty"><div><strong>目前庫存</strong><div class="tiny">點選－或＋更新數量</div></div><div class="qty-controls"><button data-action="minus" data-id="${safe(i.id)}" ${Number(i.qty)<=0?'disabled':''}>−</button><span>${i.qty}</span><button data-action="plus" data-id="${safe(i.id)}">＋</button></div></div><div class="tiny" style="margin:0 0 8px;font-weight:750">物品管理</div><div class="stack"><button class="action solid" data-action="edit" data-id="${safe(i.id)}">✎ 編輯物品資訊</button><button class="action" data-action="shop-item" data-id="${safe(i.id)}">加入購物清單</button></div><div class="stack" style="margin-top:9px"><button class="action line" data-action="favorite" data-id="${safe(i.id)}">${i.favorite?'★ 取消重要標記':'☆ 標記重要'}</button><button class="action danger" data-action="delete" data-id="${safe(i.id)}">🗑 刪除物品</button></div>${inventoryHistory(i)}`}
let dismissedNameMatch = '';
const comparableName = name => String(name ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function updateNameMatch() {
  const panel = $('nameMatch');
  const name = comparableName($('itemName').value);
  if (name !== dismissedNameMatch) dismissedNameMatch = '';
  const matches = page === 'add' && !editId && name && name !== dismissedNameMatch
    ? stock.filter(item => comparableName(item.name) === name) : [];
  panel.hidden = !matches.length;
  if (!matches.length) return;

  $('nameMatchMessage').textContent = '庫存有同名物品，要帶入資料嗎？';
  const source = $('nameMatchSource');
  source.hidden = $('nameMatchLabel').hidden = matches.length === 1;
  source.replaceChildren(...matches.map(item => {
    const label = [item.category, locationLabel(item.location), item.expiry ? '到期 ' + item.expiry : '', '庫存 ' + item.qty]
      .filter(Boolean).join(' · ');
    return new Option(label, String(item.id));
  }));
}

function dismissNameMatch() {
  dismissedNameMatch = comparableName($('itemName').value);
  $('nameMatch').hidden = true;
}

function applyNameMatch() {
  if (page !== 'add' || editId || $('nameMatch').hidden) return;
  const item = get($('nameMatchSource').value);
  if (!item || comparableName(item.name) !== comparableName($('itemName').value)) return updateNameMatch();
  updateCategorySelect(item.category);
  updateLocationSelect(item.location || '');
  updateItemContainer(containerOf(item));
  $('itemTarget').value = item.target ?? 2;
  $('itemBarcode').value = item.barcode ?? '';
  $('itemShopUrl').value = item.url ?? '';
  BarcodeLookup.reset();
  BarcodeLookup.restoreSource(item.productSource);
  setEmoji(emojiOf(item));
  emojiTouched = true;
  dismissNameMatch();
  $('itemName').focus();
  notify('已帶入同名物品資料');
}

function resetForm(){ dismissedNameMatch='';$('nameMatch').hidden=true;if(scanState)closeDialog();BarcodeLookup.reset();updateCategorySelect();updateLocationSelect();$('itemForm').reset();updateItemContainer();emojiTouched=false;setEmoji(defaultEmoji($('itemCategory').value,''));$('itemQty').value=1;$('itemTarget').value=2;$('itemFavorite').checked=true;formPhoto='';$('photoStatus').textContent='圖片會縮小後儲存在目前瀏覽器；可選擇不拍攝。';$('formHeading').textContent='新增物品'; }
function edit(id){const i=get(id);if(!i)return;page='add';nav('add');editId=i.id;const fields={itemName:i.name,itemQty:i.qty,itemTarget:i.target,itemCategory:i.category,itemLocation:i.location,itemExpiry:i.expiry,itemPrice:i.price,itemBarcode:i.barcode,itemShopUrl:i.url};Object.entries(fields).forEach(([key,v])=>$(key).value=v??'');BarcodeLookup.restoreSource(i.productSource);$('itemFavorite').checked=!!i.favorite;setEmoji(emojiOf(i));emojiTouched=true;updateCategorySelect(i.category);updateLocationSelect(i.location);updateItemContainer(containerOf(i), itemShelf(i));formPhoto=i.photo||'';$('formHeading').textContent='編輯物品';$('pageTitle').textContent='編輯物品'}
function dialog(title,html,buttons){$('modalTitle').textContent=title;$('modalBody').innerHTML=html;$('modalActions').innerHTML='';buttons.forEach(b=>{const el=document.createElement('button');el.className='action '+(b.className||'');el.textContent=b.label;el.onclick=b.onClick;$('modalActions').append(el)});$('modalShade').classList.remove('hidden')}
function closeDialog(){stopScanner();$('modalShade').classList.add('hidden')}
function remove(id){const i=get(id);if(!i)return;dialog('刪除物品',`<p>確定刪除「${safe(i.name)}」？刪除後無法復原。</p>`,[{label:'取消',onClick:closeDialog},{label:'確認刪除',className:'danger',onClick:()=>{stock=stock.filter(x=>x.id!==id);closeDialog();save();nav('inventory');notify('已刪除物品')}}])}
function change(id, diff) {
  const item = get(id);
  if (!item) return;
  const before = Number(item.qty);
  const after = Math.max(0, before + diff);
  if (after === before) return;
  item.qty = after;
  recordQuantity(item, diff < 0 ? 'use' : 'restock', before);
  save();
  notify(`${item.name}：目前數量 ${item.qty}`);
}
function addShopping(item) {
  delete item.shopDismissed;
  if (!needsRestock(item) && !shopping.some(entry => entry.name === item.name)) {
    shopping.push({ id: 's' + Date.now() + Math.random().toString(36).slice(2), name: item.name });
  }
  save();
  notify('已加入購物清單');
  nav('shop');
}

function removeShopping(id, auto) {
  if (auto) {
    const item = get(id);
    if (!item) return;
    item.shopDismissed = true;
  } else {
    shopping = shopping.filter(entry => String(entry.id) !== String(id));
  }
  save();
  notify('已移出購物清單');
}

function addManualShop(){const name=$('shopInput').value.trim();if(!name)return notify('請輸入購物項目');if(shopping.some(i=>i.name===name)||stock.some(i=>i.name===name&&inAutoShopping(i)))return notify('此項目已在購物清單');shopping.push({id:'s'+Date.now()+Math.random().toString(36).slice(2),name});$('shopInput').value='';save();notify('已加入購物清單')}
function completeRestock(item) {
  const replaceExpired = expiredFood(item);
  const instructions = replaceExpired
    ? '確認後會用新買的數量取代這筆過期庫存。未填寫新到期日會清除舊日期。'
    : '確認後會把新買的數量加到目前庫存。';
  const expiryField = replaceExpired
    ? `<div class="field"><label for="restockExpiry">新到期日（選填）</label><input id="restockExpiry" type="date" min="${shifted(0)}"></div>`
    : '';

  dialog('完成補貨', `<p>請輸入「${safe(item.name)}」這次買回來的數量。${instructions}</p>
    <div class="field"><label for="restockQty">補貨數量</label><input id="restockQty" type="number" min="1" step="1" value="1"></div>
    ${expiryField}`, [
    { label: '取消', onClick: closeDialog },
    { label: replaceExpired ? '取代過期庫存' : '更新庫存', className: 'solid', onClick: () => {
      const quantity = Number($('restockQty').value);
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        notify('請輸入正整數');
        return;
      }
      if (replaceExpired) {
        const expiry = $('restockExpiry').value;
        if (expiry && days(expiry) < 0) {
          notify('新到期日不可早於今天');
          return;
        }
        item.expiry = expiry;
      }
      const before = Number(item.qty);
      item.qty = replaceExpired ? quantity : before + quantity;
      recordQuantity(item, replaceExpired ? 'replace' : 'restock', before, quantity);
      closeDialog();
      save();
      notify('已更新庫存');
    }}
  ]);
}

function sendShop(){const { auto, manual } = shoppingGroups();const content=['🛒 日日庫存購物清單',...[...auto, ...manual].map(i=>'☐ '+i.name)].join('\n');if(navigator.share){navigator.share({title:'日日庫存購物清單',text:content}).catch(()=>{})}else if(navigator.clipboard?.writeText){navigator.clipboard.writeText(content).then(()=>notify('購物清單已複製')).catch(()=>downloadText(content,'購物清單.txt','text/plain'))}else{downloadText(content,'購物清單.txt','text/plain')}}
function downloadText(content,name,type){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function exportData(){downloadText(JSON.stringify({version:'wireframe-'+APP_VERSION,stock,shopping,categories:customCategories,locations:customLocations,cabinets:[...cabinetSettings],receipts},null,2),'日日庫存-備份.json','application/json');notify('已匯出備份')}
function stopScanner(){if(scanState){scanState.stop=true;scanState.stream?.getTracks().forEach(t=>t.stop());scanState=null}}
async function scan() {
  if (scanState) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    dialog('條碼掃描尚不可用', '<p>相機掃描需要 HTTPS 與相機權限。你可以手動輸入條碼並查商品。</p>', [
      { label: '知道了', className: 'solid', onClick: closeDialog }
    ]);
    return;
  }
  const current = { stream: null, stop: false };
  scanState = current;
  dialog('掃描商品條碼', '<video id="camVideo" class="cam" autoplay muted playsinline></video><p class="hint">將商品條碼置中，或關閉相機後手動查詢。</p>', [
    { label: '關閉相機', className: 'solid', onClick: closeDialog }
  ]);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    if (current.stop) { stream.getTracks().forEach(track => track.stop()); return; }
    current.stream = stream;
    const video = $('camVideo');
    video.srcObject = stream;
    await video.play();
    if (current.stop) return;
    const readBarcode = await BarcodeLookup.createFrameReader();
    for (let attempts = 0; attempts < 160 && !current.stop; attempts++) {
      const code = await readBarcode(video);
      if (current.stop) return;
      if (code) {
        $('itemBarcode').value = code;
        closeDialog();
        BarcodeLookup.lookup();
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    if (!current.stop) {
      closeDialog();
      notify('目前無法辨識條碼，請改用手動輸入');
    }
  } catch (error) {
    if (current.stop) return;
    closeDialog();
    const message = {
      NotAllowedError: '請在瀏覽器允許相機權限後再試',
      NotFoundError: '找不到可用的相機',
      NotReadableError: '相機暫時無法使用，請關閉其他正在使用相機的 App 後再試'
    }[error.name] || (error.name === 'Error' ? error.message : '暫時無法辨識條碼');
    dialog('掃描失敗', `<p>${safe(message)}。可手動輸入條碼後查商品。</p>`, [
      { label: '知道了', className: 'solid', onClick: closeDialog }
    ]);
  }
}
$('addCategory').addEventListener('click',createCategory);updateCategorySelect();$('addLocation').addEventListener('click',()=>createLocation());updateLocationSelect();$('locationFilter').addEventListener('change',render);$('itemLocation').addEventListener('change',()=>updateItemContainer());$('itemContainer').addEventListener('change',()=>updateItemShelf());
$('emojiChoices').innerHTML=EMOJI_OPTIONS.map(e=>`<button type="button" data-emoji="${safe(e)}" aria-label="選擇 ${safe(e)}" aria-pressed="false">${safe(e)}</button>`).join('');
$('emojiChoices').addEventListener('click',e=>{const b=e.target.closest('[data-emoji]');if(b){emojiTouched=true;setEmoji(b.dataset.emoji)}});
$('itemEmoji').addEventListener('input',()=>{emojiTouched=true;syncEmoji()});
$('itemName').addEventListener('input', () => { suggestEmoji(); updateNameMatch(); });
$('applyNameMatch').addEventListener('click', applyNameMatch);
$('skipNameMatch').addEventListener('click', () => { dismissNameMatch(); $('itemName').focus(); });$('itemCategory').addEventListener('change',suggestEmoji);
$('emojiClear').addEventListener('click',()=>{emojiTouched=true;setEmoji('')});
syncEmoji();
$('itemPhoto').addEventListener('change',e=>{const f=e.target.files?.[0];if(!f)return;const img=new Image(),url=URL.createObjectURL(f);img.onload=()=>{const c=document.createElement('canvas');const s=Math.min(1,700/Math.max(img.width,img.height));c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);c.getContext('2d').drawImage(img,0,0,c.width,c.height);formPhoto=c.toDataURL('image/jpeg',.64);URL.revokeObjectURL(url);$('photoStatus').textContent=`已選取 ${f.name}，照片將隨庫存記錄儲存。`};img.onerror=()=>{$('photoStatus').textContent='無法讀取圖片，請換一張試試';URL.revokeObjectURL(url)};img.src=url});
$('itemForm').addEventListener('submit',e=>{e.preventDefault();const name=$('itemName').value.trim(),qty=Number($('itemQty').value),target=Number($('itemTarget').value);if(!name||!Number.isSafeInteger(qty)||qty<0||!Number.isSafeInteger(target)||target<0){notify('請填寫有效名稱與整數數量');return}const i={id:editId||'i'+Date.now()+Math.random().toString(36).slice(2),name,emoji:$('itemEmoji').value.trim(),qty,target,category:$('itemCategory').value,location:$('itemLocation').value.trim(),cabinetContainer:$('itemContainer').value,expiry:$('itemExpiry').value,price:$('itemPrice').value.trim(),barcode:$('itemBarcode').value.trim(),url:$('itemShopUrl').value.trim(),favorite:$('itemFavorite').checked,photo:formPhoto};if(!$('itemShelfField').hidden)i.cabinetShelf=Number($('itemShelf').value);const productSource=BarcodeLookup.selectedSource();if(productSource)i.productSource=productSource;if (editId) {
  const previous = get(editId);
  if (Array.isArray(previous?.history)) i.history = previous.history;
  if (previous?.shopDismissed === true) i.shopDismissed = true;
  if (previous?.receiptId) i.receiptId = previous.receiptId;
  if (previous?.location === i.location && containerOf(previous) === i.cabinetContainer &&
      i.cabinetShelf === Math.min(itemShelf(previous), $('itemShelf').options.length - 1)) {
    i.cabinetShelf = itemShelf(previous);
  }
  if (previous && Number(previous.qty) !== qty) recordQuantity(i, 'adjust', Number(previous.qty));
  stock = stock.map(item => item.id === editId ? i : item);
} else {
  stock.unshift(i);
}save();editId=null;resetForm();nav('inventory');notify('物品已儲存')});
$('backFromDetail').addEventListener('click',()=>nav(detailReturnPage));
$('backFromShop').addEventListener('click',()=>{const destination=['home','inventory','detail','backup'].includes(lastPage)?lastPage:'home';nav(destination)});
$('searchInput').addEventListener('input',render);$('shopInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addManualShop()}});$('addShop').addEventListener('click',addManualShop);$('shareShop').addEventListener('click',sendShop);$('scanBarcode').addEventListener('click',scan);$('exportData').addEventListener('click',exportData);$('importButton').addEventListener('click',()=>$('importFile').click());
$('importFile').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.stock) || !Array.isArray(data.shopping)) throw Error('檔案格式不符合');
    const restoredReceipts = ReceiptCore.validateReceipts(data.receipts);
    const restoredCabinets = readCabinetSettings(data.cabinets);
    const receiptIds = new Set(restoredReceipts.map(receipt => receipt.id));
    const restoredStock = data.stock.filter(item => item && typeof item.name === 'string' && item.name.trim()).map(item => {
      const restored = { ...item, id: item.id || 'i' + crypto.randomUUID(), qty: Math.max(0, Number(item.qty) || 0), target: Math.max(0, Number(item.target) || 0) };
      if (!receiptIds.has(restored.receiptId)) delete restored.receiptId;
      return restored;
    });
    const restoredShopping = data.shopping.filter(item => item && typeof item.name === 'string');
    const restoredCategories = [...new Set([...(Array.isArray(data.categories) ? data.categories : []), ...restoredStock.map(item => item.category)]
      .filter(value => typeof value === 'string').map(value => value.trim()).filter(value => value && !BASE_CATEGORIES.includes(value)))];
    const restoredLocations = [...new Set([...(Array.isArray(data.locations) ? data.locations : []), ...restoredStock.map(item => item.location)]
      .filter(value => typeof value === 'string').map(value => value.trim()).filter(value => value && !BASE_LOCATIONS.includes(value)))];
    dialog('匯入庫存備份', `<p>匯入 ${restoredStock.length} 筆庫存及 ${restoredReceipts.length} 張發票會覆蓋目前資料。確定嗎？</p>`, [
      { label: '取消', onClick: closeDialog },
      { label: '確認匯入', className: 'solid', onClick: () => {
        try {
          if (localStorage.getItem(CABINET_KEY) !== cabinetBaseline) throw Error('另一個頁面已更新櫃子設定，請先重新整理');
          persistReceiptState(restoredStock, restoredReceipts, [
            [SHOP_KEY, JSON.stringify(restoredShopping)], [CAT_KEY, JSON.stringify(restoredCategories)], [LOC_KEY, JSON.stringify(restoredLocations)], [CABINET_KEY, JSON.stringify([...restoredCabinets])]
          ]);
          shopping = restoredShopping;
          customCategories = restoredCategories;
          customLocations = restoredLocations;
          cabinetSettings = restoredCabinets;
          cabinetBaseline = storedValue(CABINET_KEY);
          receiptLoadFailed = false;
          updateCategorySelect();
          updateLocationSelect();
          ReceiptFeature.refresh();
          closeDialog();
          nav('inventory');
          notify('匯入完成');
        } catch (error) {
          closeDialog();
          notify(error.message);
        }
      }}
    ]);
  } catch (error) {
    notify('無法匯入：' + error.message);
  } finally {
    event.target.value = '';
  }
});
$('modalShade').addEventListener('click',e=>{if(e.target===$('modalShade'))closeDialog()});document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDialog()});
document.addEventListener('click',e=>{const b=e.target.closest('[data-nav],[data-view],[data-filter],[data-action]');if(!b)return;if(b.matches('article.item')&&e.target.closest('button,a,input,select,textarea,summary'))return;const {nav:n,view,filter:f,action,id}=b.dataset;if(n){if(n==='inventory')statusFilter='';nav(n);return}if(view){if(view==='inventory')statusFilter='';nav(view);return}if(f){filter=f;render();return}const i=get(id);switch(action){case 'soon':if(inventoryCabinets)showInventoryView(false);statusFilter='expiry';filter='全部';$('searchInput').value='';$('locationFilter').value='全部';nav('inventory');break;case 'clear-status-filter':statusFilter='';render();break;case 'favorite':if(i){i.favorite=!i.favorite;save()}break;case 'minus':change(id,-1);break;case 'plus':change(id,1);break;case 'detail':selected=id;detailReturnPage=page;nav('detail');break;case 'edit':edit(id);break;case 'delete':remove(id);break;case 'remove-photo':removePhoto(i);break;case 'receipt-view':ReceiptFeature.view(id);break;case 'shop-item':if(i)addShopping(i);break;case 'shop-remove':removeShopping(id,b.dataset.auto==='true');break;case 'shop-done':if(b.dataset.auto==='true'){if(i)completeRestock(i)}else{shopping=shopping.filter(s=>String(s.id)!==String(id));save();notify('購物項目已完成')}break;}}
);
BarcodeLookup.init({
  items: () => stock,
  apply(candidate) {
    $('itemName').value = candidate.name;
    dismissNameMatch();
    updateCategorySelect(candidate.category);
    emojiTouched = candidate.emoji !== undefined;
    if (emojiTouched) setEmoji(candidate.emoji);
    else suggestEmoji();
  }
});
const restoredReceipt = ReceiptFeature.init({
  categories: allCategories, locations: allLocations, locationLabel, receipts: () => receipts,
  importBatch: importReceiptBatch, saveAttachment: saveReceiptAttachment, dialog, closeDialog, notify
});
if (restoredReceipt) nav('receipt');
else render();
})();
