/* 發票照片與確認明細。只有確認匯入才會寫入庫存。 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  let app;
  let draft = null;
  let sourcePhoto = null;
  let job = null;
  let busy = false;
  let stage = 'text';
  let crop = null;
  let cropDrag = null;
  let cropPanning = false;
  let nativePreviewURL = '';
  const isIPhone = /iPhone|iPod/i.test(navigator.userAgent);
  const engineNames = { small: 'PaddleOCR', tiny: 'PaddleOCR 輕量模式', tesseract: 'Tesseract.js' };
  const modelLabels = { det: '文字偵測', rec: '文字辨識' };
  const modelStatusLabels = {
    checking: '正在檢查快取', hit: '從快取讀取', fetching: '正在取得模型（下載或使用瀏覽器快取）',
    saved: '本次取得並已存入快取', uncached: '本次取得，未能寫入快取',
    memory: '使用目前頁面已下載的模型', failed: '模型載入失敗', ended: '未完成檢查或取得'
  };
  const paddlePhases = { models: '模型取得', engine: '引擎初始化', photo: '照片處理', recognition: '文字辨識' };
  const retainedModels = {};
  let modelStatus = null;
  let modelDownload = null;
  let modelDownloadNotice = '';
  const modelDownloadTimeout = 180_000;
  const paddleInitializationTimeout = 60_000;
  let lastResult = null;
  let interruptedOCR = false;
  const draftKey = 'daily_pantry_receipt_draft_v1';
  const wholePhoto = { left: 0, top: 0, right: 100, bottom: 100 };

  function message(text, error = false) {
    $('receiptMessage').textContent = text;
    $('receiptMessage').classList.toggle('receipt-error', error);
  }

  function checkpoint(recognizing = false, partialText = '') {
    try {
      if (!draft) {
        sessionStorage.removeItem(draftKey);
        return;
      }
      sessionStorage.setItem(draftKey, JSON.stringify({
        draft, crop, engine: $('receiptEngine').value,
        text: ($('receiptRawText').value || partialText).slice(0, 30_000),
        result: lastResult?.engine, interrupted: recognizing || interruptedOCR
      }));
    } catch {
      // 無法使用工作階段儲存時，仍可在目前頁面操作。
    }
  }

  function restoreDraft() {
    let saved;
    let receipt;
    try {
      saved = JSON.parse(sessionStorage.getItem(draftKey));
      if (!saved) return false;
      [receipt] = ReceiptCore.validateReceipts([saved.draft]);
    } catch {
      checkpoint();
      return false;
    }
    draft = receipt;
    interruptedOCR = saved.interrupted === true;
    $('receiptPreview').src = draft.image;
    $('receiptReview').classList.remove('hidden');
    const recoverWithTesseract = interruptedOCR && isIPhone && saved.engine === 'paddle';
    if (!recoverWithTesseract && Array.from($('receiptEngine').options).some(option => option.value === saved.engine)) {
      $('receiptEngine').value = saved.engine;
    }
    setEngine();
    updateCrop(saved.crop || null);
    const text = typeof saved.text === 'string' ? saved.text.slice(0, 30_000) : '';
    $('receiptRawText').value = text;
    const resultEngine = saved.result === 'backup' ? 'tesseract' : saved.result;
    if (text && Object.hasOwn(engineNames, resultEngine)) {
      showResultSource({ engine: resultEngine, text, needsReview: needsOCRReview(text, ReceiptCore.parseText(text)) });
    }
    const recoveryMessage = recoverWithTesseract
      ? '已預選 Tesseract.js，也可改選 PaddleOCR（輕量模式）重試。'
      : '可重新辨識或繼續編輯。';
    message(interruptedOCR
      ? '上次辨識中斷。已恢復照片和已有文字。' + recoveryMessage
      : '已恢復上次的發票草稿。');
    return true;
  }

  function attachmentSaved() {
    return !!draft && app.receipts().some(receipt => receipt.id === draft.id);
  }

  function updateAttachmentButton() {
    const saved = attachmentSaved();
    const button = $('receiptSaveAttachment');
    button.disabled = busy || !draft || saved;
    button.textContent = saved ? '發票附件已儲存' : '只儲存發票附件';
  }

  function needsOCRReview(text, rows) {
    if (!rows.length || ReceiptCore.receiptBalances(text, rows)) return false;
    if (ReceiptCore.receiptHasTotal(text)) return true;
    const chineseColumns = /(?:品名|項目)[^\n]*(?:數量|單價|售價)/.test(text);
    const latinNames = rows.filter(row => /[A-Z]/i.test(row.name) && !/\p{Script=Han}/u.test(row.name));
    return chineseColumns && latinNames.length >= 2 && latinNames.length * 2 >= rows.length;
  }

  function showResultSource(result = null) {
    lastResult = result;
    const source = $('receiptResultSource');
    source.hidden = !result;
    source.classList.toggle('receipt-error', !!result?.needsReview);
    const retryHint = isIPhone && result?.engine === 'tesseract' && $('receiptEngine').value === 'paddle'
      ? '可按「開始辨識／重新辨識」再試 PaddleOCR 輕量模式。'
      : '';
    const reviewHint = result?.needsReview ? '品名或金額有待核對，請先修正再整理。' : '';
    source.textContent = result
      ? `辨識來源：${engineNames[result.engine]}${reviewHint || retryHint ? '。' : ''}${reviewHint}${retryHint}`
      : '';
  }

  function showStage(next) {
    stage = next;
    $('receiptTextStage').hidden = stage !== 'text';
    $('receiptFields').hidden = stage === 'text';
    $('receiptRowsHeading').textContent = stage === 'classify' ? '設定分類' : '核對品項';
    $('receiptClassify').hidden = stage === 'classify';
    $('receiptImport').hidden = stage !== 'classify';
    $('receiptImport').disabled = busy || !draft || stage !== 'classify';
    $('receiptRows').querySelectorAll('.receipt-item-settings').forEach(details => {
      details.hidden = stage !== 'classify';
    });
  }

  function showModelStatus() {
    const element = $('receiptModelStatus');
    element.hidden = $('receiptEngine').value !== 'paddle';
    element.textContent = modelStatus
      ? Object.entries(modelLabels).map(([key, label]) => {
        const { state, fetched } = modelStatus[key];
        const retryNote = state === 'hit' && fetched ? '（本次辨識曾嘗試取得模型）' : '';
        return label + modelStatusLabels[state] + retryNote + '。';
      }).join('') + modelDownloadNotice
      : '可先下載模型。開始辨識後會顯示模型的快取狀態。';
  }

  function finishModelStatus() {
    if (!modelStatus) return;
    for (const model of Object.values(modelStatus)) {
      if (model.state === 'checking' || model.state === 'fetching') model.state = 'ended';
    }
    showModelStatus();
  }

  function resetModelStatus(retry = false) {
    if (!retry) {
      modelStatus = { det: { fetched: false }, rec: { fetched: false } };
      modelDownloadNotice = '';
    }
    for (const model of Object.values(modelStatus)) model.state = 'checking';
    showModelStatus();
  }

  function handleModelStatus({ model, status }) {
    if (!modelStatus || !Object.hasOwn(modelStatus, model) || !Object.hasOwn(modelStatusLabels, status)) return;
    modelStatus[model].state = status;
    if (status === 'fetching') modelStatus[model].fetched = true;
    showModelStatus();
  }

  function keepModelFile({ model, blob }) {
    if (Object.hasOwn(modelLabels, model) && blob instanceof Blob && blob.size) retainedModels[model] = blob;
  }

  function updateEngineControls() {
    const button = $('receiptDownloadModels');
    button.hidden = $('receiptEngine').value !== 'paddle';
    button.disabled = busy && !modelDownload;
    button.textContent = modelDownload ? '取消下載模型' : '先下載 PaddleOCR 模型';
    $('receiptEngine').disabled = busy || !!modelDownload;
    $('recognizeReceipt').disabled = busy || !!modelDownload || !draft || !$('receiptCropTools').hidden;
  }

  function downloadModels() {
    if (modelDownload) {
      modelDownload.finish('已取消下載，可再次下載。');
      return;
    }
    if (busy || $('receiptEngine').value !== 'paddle') return;
    resetModelStatus();
    let worker;
    let timer;
    const finish = notice => {
      if (modelDownload !== current) return;
      clearTimeout(timer);
      worker?.terminate();
      modelDownload = null;
      modelDownloadNotice = notice;
      finishModelStatus();
      updateEngineControls();
    };
    const current = { finish };
    modelDownload = current;
    updateEngineControls();
    const failed = '模型下載未完成，可重新下載。';
    try {
      const version = encodeURIComponent(document.documentElement.dataset.appVersion);
      const url = new URL(`assets/receipt-paddle-worker.mjs?v=${version}`, document.baseURI);
      worker = new Worker(url, { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (modelDownload !== current) return;
        if (data.type === 'model-status') handleModelStatus(data);
        if (data.type === 'model-file') keepModelFile(data);
        if (data.type === 'error') finish(failed);
        if (data.type === 'models-ready') {
          const cached = Object.values(modelStatus).every(({ state }) => state === 'hit' || state === 'saved');
          finish(cached
            ? '兩個模型已就緒，可開始辨識。'
            : '兩個模型已就緒，可開始辨識。部分模型只保留在目前頁面，重新整理後可能需要再下載。');
        }
      };
      worker.onerror = () => finish(failed);
      timer = setTimeout(() => finish('模型下載逾時，可重新下載。'), modelDownloadTimeout);
      worker.postMessage({ preloadOnly: true, modelSize: isIPhone ? 'tiny' : 'small', models: retainedModels });
    } catch {
      finish(failed);
    }
  }

  function setEngine() {
    const native = $('receiptEngine').value === 'live-text';
    $('receiptLiveTextHelp').hidden = !native;
    $('recognizeReceipt').textContent = native ? '使用 iPhone 原況文字' : '開始辨識／重新辨識';
    if (!native) clearNativePreview();
    showModelStatus();
    updateEngineControls();
  }

  function clearNativePreview() {
    if (nativePreviewURL) URL.revokeObjectURL(nativePreviewURL);
    nativePreviewURL = '';
    $('receiptNativePreview').removeAttribute('src');
    $('receiptNativePreview').hidden = true;
  }

  function updateCrop(rect) {
    crop = rect;
    clearNativePreview();
    const box = $('receiptCropBox');
    box.hidden = !rect;
    if (rect) {
      Object.assign(box.style, { left: rect.left + '%', top: rect.top + '%',
        width: (rect.right - rect.left) + '%', height: (rect.bottom - rect.top) + '%' });
    }
    const value = rect || wholePhoto;
    $('receiptCropTools').querySelectorAll('[data-crop-edge]').forEach(input => {
      input.value = value[input.dataset.cropEdge];
    });
  }

  function setCropMode(panning) {
    cropPanning = panning;
    cropDrag = null;
    const editing = !$('receiptCropTools').hidden;
    const surface = $('receiptCropSurface');
    surface.classList.toggle('is-selecting', editing && !panning);
    surface.classList.toggle('is-panning', editing && panning);
    $('receiptCropMode').textContent = panning ? '開始框選' : '移動照片';
    $('receiptCropHint').textContent = panning
      ? '拖曳照片找到明細，再點「開始框選」。'
      : '在照片上從一角拖曳到另一角，框住所需明細。';
  }

  function editCrop(editing) {
    $('receiptCropTools').hidden = !editing;
    $('receiptCropViewTools').hidden = !editing;
    const viewport = $('receiptCropViewport');
    viewport.classList.toggle('is-editing', editing);
    viewport.tabIndex = editing ? 0 : -1;
    viewport.scrollLeft = viewport.scrollTop = 0;
    $('receiptCropZoom').value = 100;
    $('receiptCropZoomValue').textContent = '100%';
    $('receiptCropSurface').style.removeProperty('--receipt-crop-zoom');
    $('receiptEditCrop').hidden = editing;
    setCropMode(false);
    updateEngineControls();
  }

  function zoomCrop() {
    const viewport = $('receiptCropViewport');
    const surface = $('receiptCropSurface');
    const value = Number($('receiptCropZoom').value);
    const wasFit = !surface.style.getPropertyValue('--receipt-crop-zoom');
    const x = (viewport.scrollLeft + viewport.clientWidth / 2) / Math.max(1, viewport.scrollWidth);
    const y = (viewport.scrollTop + viewport.clientHeight / 2) / Math.max(1, viewport.scrollHeight);
    const label = value + '%';
    if (value === 100) surface.style.removeProperty('--receipt-crop-zoom');
    else surface.style.setProperty('--receipt-crop-zoom', label);
    $('receiptCropZoomValue').textContent = label;
    viewport.scrollLeft = x * viewport.scrollWidth - viewport.clientWidth / 2;
    viewport.scrollTop = y * viewport.scrollHeight - viewport.clientHeight / 2;
    if (wasFit && value > 100) setCropMode(true);
  }

  function cropPoint(event) {
    const bounds = $('receiptCropSurface').getBoundingClientRect();
    const percent = ratio => Math.max(0, Math.min(100, 100 * ratio));
    return { x: percent((event.clientX - bounds.left) / bounds.width),
      y: percent((event.clientY - bounds.top) / bounds.height) };
  }

  function wireCrop() {
    const surface = $('receiptCropSurface');
    const viewport = $('receiptCropViewport');
    $('receiptCropZoom').addEventListener('input', zoomCrop);
    $('receiptCropMode').addEventListener('click', () => setCropMode(!cropPanning));
    surface.addEventListener('pointerdown', event => {
      if (busy || cropDrag || $('receiptCropTools').hidden || event.button !== 0) return;
      cropDrag = cropPanning
        ? { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, pointerId: event.pointerId }
        : { ...cropPoint(event), pointerId: event.pointerId, previous: crop };
      surface.setPointerCapture?.(event.pointerId);
    });
    const drag = event => {
      if (cropDrag?.pointerId !== event.pointerId) return;
      if (cropPanning) {
        viewport.scrollLeft = cropDrag.left + cropDrag.x - event.clientX;
        viewport.scrollTop = cropDrag.top + cropDrag.y - event.clientY;
        return;
      }
      const { x, y } = cropPoint(event);
      if (Math.abs(x - cropDrag.x) < 3 || Math.abs(y - cropDrag.y) < 3) return;
      updateCrop({ left: Math.min(x, cropDrag.x), right: Math.max(x, cropDrag.x),
        top: Math.min(y, cropDrag.y), bottom: Math.max(y, cropDrag.y) });
    };
    surface.addEventListener('pointermove', drag);
    surface.addEventListener('pointerup', event => {
      if (cropDrag?.pointerId !== event.pointerId) return;
      drag(event);
      cropDrag = null;
    });
    surface.addEventListener('pointercancel', event => {
      if (cropDrag?.pointerId !== event.pointerId) return;
      if (!cropPanning) updateCrop(cropDrag.previous);
      cropDrag = null;
    });
    $('receiptCropTools').addEventListener('input', event => {
      const edge = event.target.dataset.cropEdge;
      if (!edge) return;
      const rect = { ...(crop || wholePhoto) };
      const minimum = edge === 'right' ? rect.left + 3 : edge === 'bottom' ? rect.top + 3 : 0;
      const maximum = edge === 'left' ? rect.right - 3 : edge === 'top' ? rect.bottom - 3 : 100;
      rect[edge] = Math.max(minimum, Math.min(maximum, Number(event.target.value)));
      updateCrop(rect);
    });
    $('receiptEditCrop').addEventListener('click', () => editCrop(true));
    $('receiptCropDone').addEventListener('click', () => { editCrop(false); checkpoint(); });
    $('receiptCropReset').addEventListener('click', () => { updateCrop(null); editCrop(false); checkpoint(); });
  }

  function setBusy(value) {
    busy = value;
    $('receiptFields').disabled = value;
    $('receiptTextStage').disabled = value;
    $('receiptCropTools').disabled = value;
    $('receiptCropViewTools').disabled = value;
    $('receiptEditCrop').disabled = value;
    $('receiptFile').disabled = value || !!draft;
    $('receiptTakePhoto').disabled = value || !!draft;
    updateEngineControls();
    $('discardReceipt').disabled = !draft && !value;
    $('discardReceipt').textContent = value ? (draft ? '停止辨識' : '停止讀取照片') : '放棄這次匯入';
    $('receiptImport').disabled = value || !draft || stage !== 'classify';
    updateAttachmentButton();
    $('receiptProgress').classList.toggle('hidden', !value);
    $('receiptReview').setAttribute('aria-busy', String(value));
  }

  function optionList(values, selected, emptyLabel, label = value => value) {
    const empty = emptyLabel ? `<option value="">${emptyLabel}</option>` : '';
    return empty + values.map(value => `<option value="${safe(value)}" ${value === selected ? 'selected' : ''}>${safe(label(value))}</option>`).join('');
  }

  function addRow(row = {}) {
    const count = $('receiptRows').children.length;
    if (count >= ReceiptCore.MAX_ROWS) return message('每次最多處理 100 項明細', true);
    const card = document.createElement('div');
    card.className = 'receipt-row';
    const needsReview = row.selected === false && (!row.name || row.qty === '' || row.price === '');
    card.innerHTML = `<label class="receipt-select"><input type="checkbox" data-field="selected" ${row.selected ? 'checked' : ''}>加入這項物品</label>
      ${needsReview ? '<p class="tiny">部分欄位未讀清楚，請對照照片補填。</p>' : ''}
      <div class="field"><label>品名<input data-field="name" maxlength="80" value="${safe(row.name)}" autocomplete="off"></label></div>
      <div class="grid2">
        <div class="field"><label>數量<input data-field="qty" type="number" min="1" step="1" value="${safe(row.qty ?? 1)}"></label></div>
        <div class="field"><label>單價（新台幣）<input data-field="price" type="number" min="0" step="0.01" placeholder="${needsReview ? '請核對金額' : '選填'}" value="${safe(row.price ?? '')}"></label></div>
      </div>
      <details class="receipt-item-settings" ${stage === 'classify' ? '' : 'hidden'}>
        <summary>分類與庫存設定</summary>
        <div class="grid2">
          <div class="field"><label>分類<select data-field="category">${optionList(app.categories(), row.category || '其他')}</select></label></div>
          <div class="field"><label>收納位置<select data-field="location">${optionList(app.locations(), row.location || '', '未設定位置', app.locationLabel)}</select></label></div>
          <div class="field"><label>到期日<input data-field="expiry" type="date" value="${safe(row.expiry || '')}"></label></div>
          <div class="field"><label>補貨門檻<input data-field="target" type="number" min="0" step="1" value="${safe(row.target ?? 2)}"></label></div>
        </div>
      </details>`;
    $('receiptRows').append(card);
  }

  function readRows() {
    return Array.from($('receiptRows').children, card => {
      const row = {};
      card.querySelectorAll('[data-field]').forEach(input => {
        row[input.dataset.field] = input.type === 'checkbox' ? input.checked : input.value;
      });
      return row;
    });
  }

  function waitForPhoto(promise, ms, disposeLate, signal) {
    return new Promise((resolve, reject) => {
      let finished = false;
      const cleanup = () => {
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      };
      const cancel = () => {
        cleanup();
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(Error('讀取照片逾時，請重新選取照片。'));
      }, ms);
      promise.then(value => {
        if (finished) {
          disposeLate?.(value);
          return;
        }
        cleanup();
        resolve(value);
      }, error => {
        if (finished) return;
        cleanup();
        reject(error);
      });
      if (signal?.aborted) cancel();
      else signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  function renderPhoto(canvas, source, scale) {
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return true;
  }

  async function jpegDataURL(blob, signal) {
    if (blob?.type !== 'image/jpeg' || blob.size > 750_000) return null;
    const reader = new FileReader();
    try {
      return await waitForPhoto(new Promise((resolve, reject) => {
        reader.onload = () => resolve(ReceiptCore.isReceiptImage(reader.result) &&
          reader.result.startsWith('data:image/jpeg;base64,/9j/') ? reader.result : null);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      }), 4_000, null, signal);
    } finally {
      if (reader.readyState === FileReader.LOADING) reader.abort();
    }
  }

  async function attachmentImage(canvas, image, signal) {
    const longest = Math.max(image.width, image.height);
    for (const limit of [2000, 1500, 1125, 840, 630, 470, 350]) {
      try {
        if (!renderPhoto(canvas, image, Math.min(1, limit / longest))) continue;
        for (const quality of [.8, .5]) {
          const data = canvas.toDataURL('image/jpeg', quality);
          if (ReceiptCore.isReceiptImage(data)) return data;
        }
      } catch {
        // 部分瀏覽器會拒絕輸出，接著試較小尺寸。
      }
    }
    try {
      if (typeof canvas.toBlob === 'function' && renderPhoto(canvas, image, Math.min(1, 1125 / longest))) {
        const jpeg = await waitForPhoto(new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .7)), 4_000, null, signal);
        const data = await jpegDataURL(jpeg, signal);
        if (data) return data;
      }
    } catch {
      signal.throwIfAborted();
      // 若原始 JPEG 已符合附件上限，可以直接沿用。
    }
    return null;
  }

  async function preparePhoto(image, file, signal, allowOriginal = false) {
    if (!image.width || !image.height) throw Error('無法讀取照片尺寸。');
    const canvas = document.createElement('canvas');
    try {
      const attachment = await attachmentImage(canvas, image, signal) || (allowOriginal && await jpegDataURL(file, signal));
      signal.throwIfAborted();
      if (!attachment) return null;
      const pixels = image.width * image.height;
      let source = file;
      if (pixels > 16_000_000 || file.size > 20 * 1024 * 1024) {
        if (isIPhone) return { attachment, source: null };
        const scale = Math.min(1, 4096 / Math.max(image.width, image.height), Math.sqrt(8_000_000 / pixels));
        try {
          source = renderPhoto(canvas, image, scale)
            ? await waitForPhoto(new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .9)), 4_000, null, signal)
            : null;
        } catch {
          signal.throwIfAborted();
          source = null;
        }
        if (!source?.size) source = photoBlob(attachment);
      }
      return { attachment, source };
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  async function bitmapPhoto(file, signal) {
    if (typeof createImageBitmap !== 'function') return null;
    const bitmap = await waitForPhoto(createImageBitmap(file), 4_000, late => late.close(), signal);
    try {
      return await preparePhoto(bitmap, file, signal);
    } finally {
      bitmap.close();
    }
  }

  async function elementPhoto(file, signal, timeout) {
    const url = URL.createObjectURL(file);
    const image = new Image();
    try {
      const loaded = typeof image.decode === 'function' ? null : new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
      });
      image.src = url;
      try {
        await waitForPhoto(loaded || image.decode(), timeout, null, signal);
      } catch (error) {
        if (signal.aborted || error?.message?.includes('逾時')) throw error;
        throw Error('無法讀取圖片，請改用 JPEG 或 PNG。');
      }
      const photo = await preparePhoto(image, file, signal, true);
      if (!photo) throw Error('無法縮小發票照片，請裁切明細範圍或改用較小的 JPEG 或 PNG。');
      return photo;
    } finally {
      image.onload = image.onerror = null;
      image.removeAttribute?.('src');
      URL.revokeObjectURL(url);
    }
  }

  async function imageData(file, signal) {
    const isImage = file.type ? file.type.startsWith('image/') : /\.(?:jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name);
    if (!isImage) throw Error('請選擇圖片檔案。');
    if (file.size > 64 * 1024 * 1024) throw Error('原始照片超過 64 MB，請選擇較小的圖片。');
    if (isIPhone) {
      try {
        return await elementPhoto(file, signal, 3_000);
      } catch (error) {
        signal.throwIfAborted();
        const photo = await bitmapPhoto(file, signal).catch(() => null);
        signal.throwIfAborted();
        if (photo) return photo;
        throw error;
      }
    }
    const photo = await bitmapPhoto(file, signal).catch(() => null);
    signal.throwIfAborted();
    return photo || elementPhoto(file, signal, 10_000);
  }

  function photoBlob(data) {
    const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0));
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  function drawPhotoSelection(canvas, image, rect, width, height, maxEdge, maxPixels) {
    if (!width || !height) throw Error('照片預覽尚未載入，請稍候再辨識。');
    const x = Math.floor(width * rect.left / 100), y = Math.floor(height * rect.top / 100);
    const w = Math.ceil(width * rect.right / 100) - x, h = Math.ceil(height * rect.bottom / 100) - y;
    const scale = Math.min(1, maxEdge / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const context = canvas.getContext('2d');
    if (!context) throw Error('無法處理照片選區，請重新選取照片。');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
    return context;
  }

  function previewPixels(rect) {
    const canvas = document.createElement('canvas');
    const preview = $('receiptPreview');
    try {
      const context = drawPhotoSelection(canvas, preview, rect || wholePhoto, preview.naturalWidth,
        preview.naturalHeight, 2200, 3_000_000);
      const { width, height, data } = context.getImageData(0, 0, canvas.width, canvas.height);
      return { width, height, data };
    } catch {
      // 預覽尚未可用時，仍可嘗試由 Worker 處理 JPEG。
      return null;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  async function encodeCrop(image, rect, width, height) {
    const canvas = document.createElement('canvas');
    try {
      drawPhotoSelection(canvas, image, rect, width, height, isIPhone ? 3000 : 4096,
        isIPhone ? 4_500_000 : 12_500_000);
      const cropped = await waitForPhoto(new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .92)), 10_000);
      if (!cropped) throw Error('無法裁切照片，請使用整張照片重試。');
      return cropped;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  async function croppedPhoto(file, rect) {
    if (!rect) return file;
    if (typeof createImageBitmap === 'function') {
      let bitmap;
      try {
        bitmap = await waitForPhoto(createImageBitmap(file), 4_000, late => late.close());
        return await encodeCrop(bitmap, rect, bitmap.width, bitmap.height);
      } catch {
        // 點陣圖無法解碼或繪製時，改用已載入的預覽照片。
      } finally {
        bitmap?.close();
      }
    }
    const preview = $('receiptPreview');
    return encodeCrop(preview, rect, preview.naturalWidth, preview.naturalHeight);
  }

  async function chooseFile(event) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file || busy || draft) return;
    const controller = new AbortController();
    const current = { cancelled: false, cancel: () => controller.abort() };
    job = current;
    setBusy(true);
    message('正在讀取照片並建立預覽…');
    try {
      const { attachment: image, source } = await imageData(file, controller.signal);
      if (current.cancelled) return;
      sourcePhoto = source;
      draft = { image, name: file.name.slice(0, 100), id: 'r' + crypto.randomUUID(), createdAt: Date.now() };
      $('receiptPreview').src = image;
      $('receiptReview').classList.remove('hidden');
      $('receiptRows').replaceChildren();
      $('receiptRawText').value = '';
      showResultSource();
      showStage('text');
      updateCrop(null);
      const camera = input.id === 'receiptCamera';
      editCrop(camera);
      checkpoint();
      message(camera ? '照片已就緒。請選取辨識範圍，再完成選區。' : '照片已就緒，可選取辨識範圍或直接辨識。');
    } catch (error) {
      if (!current.cancelled) message(error.message || '無法讀取圖片，請改用 JPEG 或 PNG', true);
    } finally {
      if (job === current) {
        job = null;
        input.value = '';
        setBusy(false);
      }
    }
  }

  async function recognize() {
    if (!draft || busy || modelDownload || !$('receiptCropTools').hidden) return;
    const selectedEngine = $('receiptEngine').value;
    const native = selectedEngine === 'live-text';
    const lightPaddle = isIPhone && selectedEngine === 'paddle';
    const current = { cancelled: false, worker: null, cancel: null, finishEarly: null };
    job = current;
    setBusy(true);
    message(crop ? '正在準備辨識選區…' : native ? '正在準備原況文字預覽…' : '正在載入辨識引擎與模型…');
    let timer;
    let engineTimer;
    try {
      checkpoint(!native);
      const photo = await croppedPhoto((!lightPaddle && sourcePhoto) || photoBlob(draft.image), crop);
      if (current.cancelled) return;
      if (native) {
        clearNativePreview();
        if (crop) {
          nativePreviewURL = URL.createObjectURL(photo);
          $('receiptNativePreview').src = nativePreviewURL;
          $('receiptNativePreview').hidden = false;
        }
        showStage('text');
        message('請使用 iPhone 原況文字複製或掃描，再將文字放入辨識結果框。');
        return;
      }
      message('正在載入辨識引擎與模型…');
      const result = await new Promise((resolve, reject) => {
        current.cancel = () => reject(Error('已停止辨識'));
        let partial;
        const timeout = '發票辨識逾時。照片已保留，可重新辨識或手動新增明細。';
        timer = setTimeout(() => {
          if (partial !== undefined) resolve(partial);
          else reject(Error(timeout));
        }, selectedEngine === 'paddle' ? modelDownloadTimeout + 110_000 : 110_000);
        const version = encodeURIComponent(document.documentElement.dataset.appVersion);
        const start = (engine, retry = false) => {
          const enhanced = engine !== 'tesseract';
          let phase = 'models';
          if (enhanced) resetModelStatus(retry);
          const script = enhanced ? 'receipt-paddle-worker.mjs' : 'receipt-ocr-worker.js';
          const url = new URL(`assets/${script}?v=${version}`, document.baseURI);
          const failed = reason => {
            if (current.cancelled) return;
            clearTimeout(engineTimer);
            if (partial !== undefined) { resolve(partial); return; }
            if (!enhanced) { reject(Error(reason)); return; }
            current.worker?.terminate();
            current.worker = null;
            if (engine === 'tiny' && !retry) {
              message('PaddleOCR 輕量模式未完成，正在重試一次…');
              start('tiny', true);
              return;
            }
            modelDownloadNotice = `PaddleOCR 未完成${paddlePhases[phase]}，已改用 Tesseract.js。`;
            finishModelStatus();
            message('PaddleOCR 尚未完成，正在使用 Tesseract.js 辨識…');
            start('tesseract');
          };
          const waitForWorker = ms => {
            clearTimeout(engineTimer);
            engineTimer = setTimeout(() => failed(timeout), ms);
          };
          const workerError = '辨識未完成。照片已保留，可重新辨識或手動新增明細。';
          try {
            const worker = new Worker(url, enhanced ? { type: 'module' } : undefined);
            current.worker = worker;
            worker.onmessage = event => {
              if (current.cancelled || worker !== current.worker) return;
              const { type, text, progress } = event.data;
              if (enhanced && Object.hasOwn(paddlePhases, event.data.phase)) phase = event.data.phase;
              if (type === 'model-status' && enhanced) handleModelStatus(event.data);
              if (type === 'model-file' && enhanced) keepModelFile(event.data);
              if (type === 'models-ready' && enhanced) {
                phase = 'engine';
                message('模型已載入，正在初始化辨識引擎…');
                waitForWorker(paddleInitializationTimeout);
              }
              if (type === 'partial') {
                partial = { text, engine };
                checkpoint(true, text);
                const rows = ReceiptCore.parseText(text);
                if (ReceiptCore.receiptBalances(text, rows)) {
                  current.finishEarly = () => resolve({ text, engine });
                  $('discardReceipt').textContent = '使用目前結果';
                  message(`已核對 ${rows.length} 項與票面總額。可使用目前結果，或等待品名重讀。`);
                } else {
                  message('已讀到部分結果，正在核對明細…');
                }
                waitForWorker(18_000);
              }
              if (type === 'result') resolve({ text, engine });
              if (type === 'error') failed(workerError);
              if (type === 'progress' && partial === undefined) {
                if (enhanced) phase = 'recognition';
                message(enhanced ? `${engineNames[engine]} 正在辨識發票文字…` : `Tesseract.js 正在辨識…${Math.round(progress * 100)}%`);
                waitForWorker(35_000);
              }
            };
            worker.onerror = () => { if (worker === current.worker) failed(workerError); };
            waitForWorker(enhanced ? modelDownloadTimeout : 30_000);
            if (enhanced) {
              const pixels = lightPaddle ? previewPixels(crop) : null;
              worker.postMessage({ modelSize: engine, models: retainedModels,
                sourcePhoto: pixels ? null : photo, pixels
              }, pixels ? [pixels.data.buffer] : []);
            } else {
              worker.postMessage({ image: crop ? photo : draft.image, sourcePhoto: null });
            }
          } catch {
            failed(workerError);
          }
        };
        start(selectedEngine === 'paddle' ? (lightPaddle ? 'tiny' : 'small') : 'tesseract');
      });
      if (current.cancelled) return;
      interruptedOCR = false;
      const text = result.text.slice(0, 30_000);
      $('receiptRawText').value = text;
      const rows = ReceiptCore.parseText(text);
      showResultSource({ engine: result.engine, text: $('receiptRawText').value, needsReview: needsOCRReview(text, rows) });
      $('receiptRows').replaceChildren();
      showStage('text');
      if (!rows.length) {
        message('未找到商品明細。可改選交易明細照片、手動新增明細，或只儲存發票附件。');
      } else {
        const differs = ReceiptCore.receiptHasTotal(text) && !ReceiptCore.receiptBalances(text, rows);
        message(differs
          ? `找到 ${rows.length} 項候選明細。合計與票面金額不同，請先在辨識結果框核對。`
          : `找到 ${rows.length} 項候選明細。請先校對辨識結果，再整理成明細。`);
      }
    } catch (error) {
      if (!current.cancelled) message(error.message, true);
    } finally {
      current.cancelled = true;
      clearTimeout(timer);
      clearTimeout(engineTimer);
      if (current.worker) current.worker.terminate();
      if (job === current) {
        if (selectedEngine === 'paddle') finishModelStatus();
        job = null;
        checkpoint();
        setBusy(false);
      }
    }
  }

  function confirmRecognition() {
    if ($('receiptRows').children.length) {
      app.dialog('重新辨識', '<p>重新辨識會取代目前尚未匯入的明細。要繼續嗎？</p>', [
        { label: '取消', onClick: app.closeDialog },
        { label: '重新辨識', className: 'solid', onClick: () => { app.closeDialog(); recognize(); } }
      ]);
    } else recognize();
  }

  function stopOrDiscard() {
    if (!job || !draft) { discard(); return; }
    const current = job;
    if (current.finishEarly) { current.finishEarly(); return; }
    current.cancelled = true;
    current.worker?.terminate();
    current.worker = null;
    current.cancel?.();
    job = null;
    checkpoint();
    setBusy(false);
    finishModelStatus();
    message('已停止辨識。照片已保留，可重新辨識或手動新增明細。');
  }

  function discard() {
    const saved = attachmentSaved();
    if (job) { job.cancelled = true; job.cancel?.(); }
    job = null;
    draft = null;
    sourcePhoto = null;
    if (!modelDownload) {
      modelStatus = null;
      modelDownloadNotice = '';
      showModelStatus();
    }
    interruptedOCR = false;
    checkpoint();
    updateCrop(null);
    editCrop(false);
    showStage('text');
    $('receiptCamera').value = '';
    $('receiptReview').classList.add('hidden');
    $('receiptPreview').removeAttribute('src');
    $('receiptRows').replaceChildren();
    $('receiptRawText').value = '';
    showResultSource();
    $('receiptFile').value = '';
    setBusy(false);
    message(saved ? '已結束這次匯入，發票附件仍可在下方查看。' : '已放棄這次匯入，可重新選取發票。');
  }

  function saveAttachment() {
    if (busy || !draft || attachmentSaved()) return;
    try {
      app.saveAttachment(draft);
      refresh();
      message('發票附件已儲存，可在下方查看，也可以繼續匯入勾選的明細。');
    } catch (error) {
      message(error.message || '無法儲存發票附件，請稍後重試', true);
    }
  }

  function importSelected() {
    if (busy || !draft || stage !== 'classify') return;
    try {
      const rows = ReceiptCore.validateRows(readRows());
      app.importBatch(rows, draft);
      discard();
      refresh();
      message(`已保存發票，並新增 ${rows.length} 項庫存。`);
      app.notify(`已匯入 ${rows.length} 項物品`);
    } catch (error) {
      message(error.message || '無法保存，請先匯出備份並確認瀏覽器儲存空間', true);
    }
  }

  function refresh() {
    const records = app.receipts();
    updateAttachmentButton();
    $('receiptArchive').innerHTML = records.length ? records.slice().reverse().map(receipt =>
      `<button class="action line receipt-archive-row" type="button" data-receipt-id="${safe(receipt.id)}">${safe(receipt.name)}<span class="tiny">${new Date(receipt.createdAt).toLocaleDateString('zh-TW')}</span></button>`
    ).join('') : '<p class="tiny">尚無已儲存的發票附件。</p>';
  }

  function view(id) {
    const receipt = app.receipts().find(entry => entry.id === id);
    if (!receipt || !ReceiptCore.isReceiptImage(receipt.image)) return app.notify('找不到這張發票照片');
    app.dialog('發票照片', `<img class="receipt-full-image" src="${safe(receipt.image)}" alt="${safe(receipt.name)}"><p>${safe(receipt.name)}</p>`, [
      { label: '關閉', className: 'solid', onClick: app.closeDialog }
    ]);
  }

  function init(callbacks) {
    app = callbacks;
    $('receiptDownloadModels').addEventListener('click', downloadModels);
    $('receiptFile').addEventListener('change', chooseFile);
    $('receiptCamera').addEventListener('change', chooseFile);
    $('receiptTakePhoto').addEventListener('click', () => $('receiptCamera').click());
    if (isIPhone) $('receiptPaddleOption').textContent = 'PaddleOCR（輕量模式）';
    else $('receiptLiveTextOption').remove();
    $('receiptEngine').value = 'tesseract';
    $('receiptEngine').addEventListener('change', () => {
      setEngine();
      showResultSource(lastResult);
      checkpoint();
    });
    $('receiptRawText').addEventListener('change', () => checkpoint());
    setEngine();
    wireCrop();
    $('recognizeReceipt').addEventListener('click', confirmRecognition);
    $('discardReceipt').addEventListener('click', stopOrDiscard);
    $('receiptAddRow').addEventListener('click', () => addRow({ selected: true }));
    $('receiptManualRow').addEventListener('click', () => { showStage('rows'); addRow({ selected: true }); });
    $('receiptBackToText').addEventListener('click', () => showStage('text'));
    $('receiptClassify').addEventListener('click', () => {
      if (!$('receiptRows').children.length) { message('請先整理或手動新增明細。', true); return; }
      showStage('classify');
      $('receiptRows').querySelectorAll(':checked[data-field="selected"]').forEach(input => {
        input.closest('.receipt-row').querySelector('.receipt-item-settings').open = true;
      });
      message('可設定要匯入品項的分類與收納位置。');
    });
    $('receiptSelectAll').addEventListener('click', () => $('receiptRows').querySelectorAll('[data-field="selected"]').forEach(input => { input.checked = true; }));
    $('receiptSelectNone').addEventListener('click', () => $('receiptRows').querySelectorAll('[data-field="selected"]').forEach(input => { input.checked = false; }));
    $('receiptParseText').addEventListener('click', () => {
      if (lastResult?.needsReview && lastResult.text === $('receiptRawText').value) {
        return app.dialog('請先核對辨識結果', '<p>偵測到品名或金額可能有誤。可先在照片旁校對文字，再整理成明細。</p>', [
          { label: '返回校對', onClick: app.closeDialog },
          { label: '我已核對，繼續整理', className: 'solid', onClick: () => { app.closeDialog(); parseEditedText(); } }
        ]);
      }
      if ($('receiptRows').children.length) {
        return app.dialog('重新整理明細', '<p>這會以原始文字取代目前尚未匯入的明細。</p>', [
          { label: '取消', onClick: app.closeDialog },
          { label: '取代明細', onClick: () => { app.closeDialog(); parseEditedText(); }, className: 'solid' }
        ]);
      }
      parseEditedText();
    });
    $('receiptSaveAttachment').addEventListener('click', saveAttachment);
    $('receiptImport').addEventListener('click', importSelected);
    $('receiptArchive').addEventListener('click', event => {
      const button = event.target.closest('[data-receipt-id]');
      if (button) view(button.dataset.receiptId);
    });
    const restored = restoreDraft();
    refresh();
    setBusy(false);
    return restored;
  }

  function parseEditedText() {
    const rows = ReceiptCore.parseText($('receiptRawText').value);
    if (!rows.length) { message('未找到可整理的明細。可修改辨識文字或手動新增明細。', true); return; }
    $('receiptRows').replaceChildren();
    showStage('rows');
    rows.forEach(addRow);
    message('請核對品名、數量與單價，勾選後再設定分類。');
  }

  root.ReceiptFeature = { init, refresh, view };
})(window);
