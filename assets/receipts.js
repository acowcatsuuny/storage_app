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

  function message(text, error = false) {
    $('receiptMessage').textContent = text;
    $('receiptMessage').classList.toggle('receipt-error', error);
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

  function setBusy(value) {
    busy = value;
    $('receiptFields').disabled = value;
    $('receiptFile').disabled = value || !!draft;
    $('recognizeReceipt').disabled = value || !draft;
    $('discardReceipt').disabled = !draft && !value;
    $('receiptImport').disabled = value || !draft;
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
      <details>
        <summary>庫存設定</summary>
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

  async function imageData(file) {
    if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) throw Error('請選擇 20 MB 以內的圖片');
    let bitmap;
    let url;
    try {
      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(file);
        } catch {
          // 某些瀏覽器可用 Image 讀取點陣圖解碼器尚未支援的照片格式。
        }
      }
      let image = bitmap;
      if (!image) {
        url = URL.createObjectURL(file);
        image = new Image();
        image.src = url;
        try { await image.decode(); } catch { throw Error('無法讀取圖片，請改用 JPEG 或 PNG'); }
      }
      if (!image.width || !image.height || image.width * image.height > 40_000_000) throw Error('圖片尺寸過大，請先縮小後重試');
      const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);
      const context = canvas.getContext('2d');
      if (!context) throw Error('此瀏覽器無法處理照片，請換瀏覽器重試');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      // 只將透明處補白，保留原本紙張與筆畫的像素。
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      let data = canvas.toDataURL('image/jpeg', 0.8);
      if (data.length > 1_000_000) data = canvas.toDataURL('image/jpeg', 0.5);
      if (!ReceiptCore.isReceiptImage(data)) throw Error('圖片壓縮後仍過大，請裁切發票範圍後重試');
      return data;
    } finally {
      bitmap?.close();
      if (url) URL.revokeObjectURL(url);
    }
  }

  async function chooseFile(event) {
    const file = event.target.files?.[0];
    if (!file || busy || draft) return;
    const current = { cancelled: false };
    job = current;
    setBusy(true);
    message('正在準備照片…');
    try {
      const image = await imageData(file);
      if (current.cancelled) return;
      sourcePhoto = file;
      draft = { image, name: file.name.slice(0, 100), id: 'r' + crypto.randomUUID(), createdAt: Date.now() };
      $('receiptPreview').src = image;
      $('receiptReview').classList.remove('hidden');
      $('receiptRows').replaceChildren();
      $('receiptRawText').value = '';
      message('照片已就緒。點「開始辨識」，再核對品名、數量及單價。');
    } catch (error) {
      if (!current.cancelled) message(error.message || '無法讀取圖片，請改用 JPEG 或 PNG', true);
    } finally {
      if (job === current) { job = null; setBusy(false); }
      $('receiptFile').value = '';
    }
  }

  async function recognize() {
    if (!draft || busy) return;
    const current = { cancelled: false, worker: null, cancel: null };
    job = current;
    setBusy(true);
    message('正在下載辨識引擎與語言資料，首次使用需要較長時間…');
    let timer;
    let engineTimer;
    try {
      const text = await new Promise((resolve, reject) => {
        current.cancel = () => reject(Error('已停止辨識'));
        let partial;
        timer = setTimeout(() => {
          if (partial !== undefined) resolve(partial);
          else reject(Error('辨識逾時，請裁切清晰的發票照片後重試'));
        }, 180_000);
        const version = encodeURIComponent(document.documentElement.dataset.appVersion);
        const start = enhanced => {
          const script = enhanced ? 'receipt-paddle-worker.mjs' : 'receipt-ocr-worker.js';
          const url = new URL(`assets/${script}?v=${version}`, document.baseURI);
          const failed = () => {
            if (current.cancelled) return;
            if (partial !== undefined) { resolve(partial); return; }
            if (!enhanced) { reject(Error('辨識未完成')); return; }
            clearTimeout(engineTimer);
            current.worker?.terminate();
            current.worker = null;
            message('正在使用備用引擎辨識發票…');
            start(false);
          };
          try {
            const worker = new Worker(url, enhanced ? { type: 'module' } : undefined);
            current.worker = worker;
            worker.onmessage = event => {
              if (current.cancelled || worker !== current.worker) return;
              clearTimeout(engineTimer);
              if (event.data.type === 'partial') {
                partial = event.data.text;
                message('正在重讀照片並核對商品明細…');
              }
              if (event.data.type === 'result') resolve(event.data.text);
              if (event.data.type === 'error') failed();
              if (event.data.type === 'progress') message(`正在辨識文字…${Math.round(event.data.progress * 100)}%`);
            };
            worker.onerror = () => { if (worker === current.worker) failed(); };
            if (enhanced) engineTimer = setTimeout(failed, 70_000);
            worker.postMessage({ image: draft.image, sourcePhoto });
          } catch {
            failed();
          }
        };
        start(!!sourcePhoto);
      });
      if (current.cancelled) return;
      $('receiptRawText').value = text.slice(0, 30_000);
      const rows = ReceiptCore.parseText(text);
      $('receiptRows').replaceChildren();
      rows.forEach(addRow);
      message(rows.length ? `找到 ${rows.length} 項候選明細。請核對後勾選要加入的物品。` : '未找到商品明細。可改選交易明細照片、手動新增明細，或只儲存發票附件。');
    } catch {
      if (!current.cancelled) message('辨識未完成。請確認網路，或手動新增明細後匯入。', true);
    } finally {
      current.cancelled = true;
      clearTimeout(timer);
      clearTimeout(engineTimer);
      if (current.worker) current.worker.terminate();
      if (job === current) { job = null; setBusy(false); }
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

  function discard() {
    const saved = attachmentSaved();
    if (job) { job.cancelled = true; job.cancel?.(); }
    job = null;
    draft = null;
    sourcePhoto = null;
    $('receiptReview').classList.add('hidden');
    $('receiptPreview').removeAttribute('src');
    $('receiptRows').replaceChildren();
    $('receiptRawText').value = '';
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
    if (busy || !draft) return;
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
    $('receiptFile').addEventListener('change', chooseFile);
    $('recognizeReceipt').addEventListener('click', confirmRecognition);
    $('discardReceipt').addEventListener('click', discard);
    $('receiptAddRow').addEventListener('click', () => addRow({ selected: true }));
    $('receiptSelectAll').addEventListener('click', () => $('receiptRows').querySelectorAll('[data-field="selected"]').forEach(input => { input.checked = true; }));
    $('receiptSelectNone').addEventListener('click', () => $('receiptRows').querySelectorAll('[data-field="selected"]').forEach(input => { input.checked = false; }));
    $('receiptParseText').addEventListener('click', () => {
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
    refresh();
    setBusy(false);
  }

  function parseEditedText() {
    $('receiptRows').replaceChildren();
    ReceiptCore.parseText($('receiptRawText').value).forEach(addRow);
    message('明細已整理，請核對後勾選要加入的物品。');
  }

  root.ReceiptFeature = { init, refresh, view };
})(window);
