/* 商品查詢只讀取資料，確認候選後才帶入表單。 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const projects = {
    food: ['Open Food Facts', 'world.openfoodfacts.org', '食品飲料'],
    beauty: ['Open Beauty Facts', 'world.openbeautyfacts.org', '個人護理'],
    petfood: ['Open Pet Food Facts', 'world.openpetfoodfacts.org', '其他'],
    product: ['Open Products Facts', 'world.openproductsfacts.org', '其他']
  };
  let app;
  let sequence = 0;
  let controller = null;
  let selectedSource = null;
  let candidates = [];
  let lastRequest = 0;
  const cache = new Map();
  const clean = value => {
    const code = String(value ?? '').normalize('NFKC').trim();
    return /^[0-9\s]+$/.test(code) ? code.replace(/\s+/g, '') : code;
  };
  const isGTIN = value => /^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(value);
  const sameCode = (a, b) => isGTIN(a) && isGTIN(b) ? a.padStart(14, '0') === b.padStart(14, '0') : a === b;

  function reset() {
    cancel();
    selectedSource = null;
  }

  function cancel() {
    sequence += 1;
    controller?.abort();
    controller = null;
    candidates = [];
    $('lookupBarcode').disabled = false;
    $('barcodeResult').replaceChildren();
  }

  function source(value) {
    if (!value || typeof value.code !== 'string' || !isGTIN(clean(value.code))) return null;
    const project = Object.values(projects).find(([name]) => name === value.provider);
    if (!project) return null;
    const code = clean(value.code);
    return { code, provider: project[0], url: `https://${project[1]}/product/${code}` };
  }

  function sourceHTML(value) {
    const checked = source(value);
    return checked ? `<p class="tiny product-source">商品資料來源 <a href="${safe(checked.url)}" target="_blank" rel="noopener noreferrer">${safe(checked.provider)}</a>（ODbL）</p>` : '';
  }

  function showCandidates(items, local) {
    candidates = items;
    $('barcodeResult').innerHTML = `<p class="tiny">${local ? '找到已保存的同條碼物品' : '找到公開商品資料'}，請核對後帶入。</p>` + items.map((item, index) =>
      `<div class="barcode-candidate"><strong>${safe(item.name)}</strong><p class="tiny">${safe(item.category)}${item.description ? ' · ' + safe(item.description) : ''}</p>
      ${sourceHTML(item.productSource)}
      <button type="button" class="action line" data-barcode-candidate="${index}">帶入品名與分類</button></div>`
    ).join('');
  }

  function productCandidate(data, code) {
    const product = data?.product;
    const name = [product?.product_name_zh, product?.product_name].find(value => typeof value === 'string' && value.trim());
    if (!product || !name) return null;
    // 若伺服器回傳其他條碼，忽略該結果，避免誤配。
    if (!sameCode(clean(product.code || data.code), code)) return null;
    const project = Object.hasOwn(projects, product.product_type) ? projects[product.product_type] : projects.product;
    const description = [product.brands, product.quantity].filter(value => typeof value === 'string').join(' · ').slice(0, 160);
    return { name: name.trim().slice(0, 80), category: project[2], description,
      productSource: { code, provider: project[0], url: `https://${project[1]}/product/${code}` } };
  }

  async function lookup() {
    const code = clean($('itemBarcode').value);
    cancel();
    if (selectedSource && !sameCode(selectedSource.code, code)) selectedSource = null;
    if (!code || code.length > 100) { $('barcodeResult').textContent = '請先掃描或輸入商品條碼'; return; }
    $('itemBarcode').value = code;
    const local = app.items().filter(item => clean(item.barcode) && sameCode(clean(item.barcode), code));
    if (local.length) {
      showCandidates(local.map(item => ({ name: item.name, category: item.category || '其他', emoji: item.emoji,
        description: `${item.location || '未設定位置'} · 目前庫存 ${Number(item.qty)}`, productSource: source(item.productSource) })), true);
      return;
    }
    if (!isGTIN(code)) { $('barcodeResult').textContent = '已保存的庫存中找不到此條碼。公開查詢支援 8、12、13、14 位數字商品條碼，可先手動填寫品名。'; return; }
    if (cache.has(code)) {
      const cached = cache.get(code);
      if (cached) showCandidates([cached], false);
      else $('barcodeResult').textContent = '公開資料庫尚未收錄此商品。請手動填寫品名，儲存後下次可依條碼查回。';
      return;
    }
    if (Date.now() - lastRequest < 4100) { $('barcodeResult').textContent = '查詢較頻繁，請稍候幾秒再查詢'; return; }
    const requestId = sequence;
    const abortController = new AbortController();
    controller = abortController;
    const timeout = setTimeout(() => abortController.abort(), 12000);
    lastRequest = Date.now();
    $('lookupBarcode').disabled = true;
    $('barcodeResult').textContent = '正在查詢商品…';
    try {
      const url = new URL(`https://world.openfoodfacts.org/api/v3/product/${code}`);
      url.searchParams.set('product_type', 'all');
      url.searchParams.set('fields', 'code,product_name,product_name_zh,brands,quantity,product_type');
      url.searchParams.set('app_name', 'DailyPantry');
      url.searchParams.set('app_version', document.documentElement.dataset.appVersion);
      const response = await fetch(url, { signal: abortController.signal, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' });
      if (requestId !== sequence) return;
      if (response.status === 429) throw Error('查詢服務暫時限制請求，請稍後再試');
      if (response.status !== 404 && !response.ok) throw Error('商品查詢服務暫時無法使用，請稍後再試或手動填寫');
      const data = response.status === 404 ? null : await response.json();
      if (requestId !== sequence) return;
      const candidate = productCandidate(data, code);
      if (cache.size >= 50) cache.delete(cache.keys().next().value);
      cache.set(code, candidate);
      if (candidate) showCandidates([candidate], false);
      else $('barcodeResult').textContent = '公開資料庫尚未收錄此商品。請手動填寫品名，儲存後下次可依條碼查回。';
    } catch (error) {
      if (requestId === sequence) $('barcodeResult').textContent = error.name === 'AbortError'
        ? '查詢逾時，請檢查網路後再試，或先手動填寫品名'
        : error.message.startsWith('查詢服務') || error.message.startsWith('商品查詢服務') ? error.message : '查詢未完成，請檢查網路後再試，或先手動填寫品名';
    } finally {
      clearTimeout(timeout);
      if (requestId === sequence) { controller = null; $('lookupBarcode').disabled = false; }
    }
  }

  let decoderDownload;

  function loadDecoder() {
    if (root.ZXing) return Promise.resolve(root.ZXing);
    if (!decoderDownload) decoderDownload = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const version = document.documentElement.dataset.appVersion;
      script.src = 'assets/vendor/zxing-library-0.22.0.min.js?v=' + encodeURIComponent(version);
      const fail = () => {
        clearTimeout(timeout);
        script.remove();
        reject(Error('無法載入條碼辨識元件，請確認網路後再試'));
      };
      const timeout = setTimeout(fail, 8000);
      script.onload = () => {
        if (!root.ZXing) { fail(); return; }
        clearTimeout(timeout);
        resolve(root.ZXing);
      };
      script.onerror = fail;
      document.head.append(script);
    }).catch(error => {
      decoderDownload = null;
      throw error;
    });
    return decoderDownload;
  }

  async function softwareReader() {
    const zxing = await loadDecoder();
    const reader = new zxing.MultiFormatReader();
    const formats = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128'];
    reader.setHints(new Map([[zxing.DecodeHintType.POSSIBLE_FORMATS, formats.map(format => zxing.BarcodeFormat[format])]]));
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw Error('無法讀取相機畫面');

    return video => {
      const { videoWidth, videoHeight } = video;
      if (!videoWidth || !videoHeight) return '';
      const scale = Math.min(1, 960 / Math.max(videoWidth, videoHeight));
      const width = Math.max(1, Math.round(videoWidth * scale));
      const height = Math.max(1, Math.round(videoHeight * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.drawImage(video, 0, 0, width, height);
      const source = new zxing.HTMLCanvasElementLuminanceSource(canvas);
      const bitmap = new zxing.BinaryBitmap(new zxing.HybridBinarizer(source));
      try {
        return reader.decodeWithState(bitmap).getText();
      } catch (error) {
        if (error instanceof zxing.NotFoundException || error instanceof zxing.FormatException ||
            error instanceof zxing.ChecksumException) return '';
        throw error;
      }
    };
  }

  async function createFrameReader() {
    if (root.BarcodeDetector) {
      let detector;
      try {
        const supported = await root.BarcodeDetector.getSupportedFormats();
        const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'].filter(format => supported.includes(format));
        if (formats.includes('ean_13')) detector = new root.BarcodeDetector({ formats });
      } catch {
        // 部分瀏覽器有此介面，但裝置無法初始化原生辨識。
      }
      if (detector) {
        let fallback;
        return async video => {
          if (!fallback) {
            try {
              const [result] = await detector.detect(video);
              return result?.rawValue || '';
            } catch {
              fallback = await softwareReader();
            }
          }
          return fallback(video);
        };
      }
    }
    return softwareReader();
  }

  function init(callbacks) {
    app = callbacks;
    $('lookupBarcode').addEventListener('click', lookup);
    $('itemBarcode').addEventListener('input', reset);
    $('barcodeResult').addEventListener('click', event => {
      const button = event.target.closest('[data-barcode-candidate]');
      if (!button) return;
      const candidate = candidates[Number(button.dataset.barcodeCandidate)];
      if (!candidate) return;
      selectedSource = source(candidate.productSource);
      app.apply(candidate);
      $('barcodeResult').innerHTML = '<p class="tiny">已帶入商品資料，請填寫本次數量、價格與到期日後儲存。</p>' + sourceHTML(selectedSource);
    });
  }

  root.BarcodeLookup = {
    init, lookup, reset, cancel, sourceHTML, createFrameReader,
    restoreSource(value) { selectedSource = source(value); },
    selectedSource() { return selectedSource && sameCode(selectedSource.code, clean($('itemBarcode').value)) ? selectedSource : null; }
  };
})(window);
