/* 主頁從初始化起就持有此 Worker，可隨時停止整個 OCR 工作與其子 Worker。 */
'use strict';
const coreURL = new URL('receipt-core.js', self.location.href);
coreURL.search = new URL(self.location.href).search;
importScripts('vendor/tesseract-7.0.0.min.js', coreURL.href);

async function encodeEnhanced(canvas, context, data, reduceRed = false) {
  ReceiptCore.enhanceReceiptPixels(data.data, data.width, data.height, reduceRed);
  context.putImageData(data, 0, 0);
  const normalized = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await normalized.arrayBuffer());
}

async function prepareImages(image) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return [image];
  let bitmap;
  try {
    const blob = await (await fetch(image)).blob();
    bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return [image];
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const region = ReceiptCore.findReceiptRegion(data.data, data.width, data.height);
    const full = await encodeEnhanced(canvas, context, data);
    if (!region) return [full];

    try {
      const crop = new OffscreenCanvas(region.width, region.height);
      const regionContext = crop.getContext('2d', { willReadFrequently: true });
      if (!regionContext) return [full];
      regionContext.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
      const regionData = regionContext.getImageData(0, 0, region.width, region.height);
      return [full, await encodeEnhanced(crop, regionContext, regionData, true)];
    } catch {
      return [full];
    }
  } catch {
    return [image];
  } finally {
    bitmap?.close?.();
  }
}

self.onmessage = async event => {
  let engine;
  let optionalPass = false;
  try {
    engine = await Tesseract.createWorker(['chi_tra', 'eng'], 1, {
      workerPath: new URL('vendor/worker-7.0.0.min.js', self.location.href).href,
      corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0',
      logger: progress => {
        if (progress.status === 'recognizing text') self.postMessage({ type: 'progress', progress: progress.progress });
      },
      errorHandler: () => { if (!optionalPass) self.postMessage({ type: 'error' }); }
    });
    await engine.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' });
    const [fullImage, croppedImage] = await prepareImages(event.data.image);
    const { data } = await engine.recognize(fullImage);
    let text = data.text;
    if (croppedImage) {
      optionalPass = true;
      try {
        const cropped = await engine.recognize(croppedImage);
        if (ReceiptCore.receiptTextScore(cropped.data.text) > ReceiptCore.receiptTextScore(text)) text = cropped.data.text;
      } catch {
        // 保留已完成的全幅辨識。
      }
    }
    self.postMessage({ type: 'result', text });
  } catch {
    self.postMessage({ type: 'error' });
  } finally {
    if (engine) await engine.terminate();
  }
};
