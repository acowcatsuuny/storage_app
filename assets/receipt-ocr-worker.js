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
    const blob = image instanceof Blob ? image : await (await fetch(image)).blob();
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

async function* originalImages(photo) {
  if (!photo || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return;
  const bitmap = await createImageBitmap(photo);
  try {
    const scale = Math.min(1, 2700 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    yield new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());

    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const region = ReceiptCore.findReceiptRegion(pixels.data, pixels.width, pixels.height);
    if (region) {
      const crop = new OffscreenCanvas(region.width, region.height);
      const cropped = crop.getContext('2d', { willReadFrequently: true });
      if (cropped) {
        cropped.drawImage(canvas, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
        yield await encodeEnhanced(crop, cropped, cropped.getImageData(0, 0, region.width, region.height), true);
      }
    } else {
      yield await encodeEnhanced(canvas, context, pixels, true);
    }
  } finally {
    bitmap.close();
  }
}

async function columnImage(photo) {
  if (!photo || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  const bitmap = await createImageBitmap(photo);
  try {
    const canvas = new OffscreenCanvas(1, 1);
    const paint = (x, y, width, height, limit) => {
      const scale = limit / Math.max(width, height);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, x, y, width, height, 0, 0, canvas.width, canvas.height);
      return context;
    };
    const full = paint(0, 0, bitmap.width, bitmap.height, 2700);
    const data = full.getImageData(0, 0, canvas.width, canvas.height);
    const region = ReceiptCore.findReceiptRegion(data.data, data.width, data.height);
    const factor = bitmap.width / canvas.width;
    const bounds = region ? [region.x, region.y, region.width, region.height].map(value => value * factor)
      : [0, 0, bitmap.width, bitmap.height];
    const context = paint(...bounds, 2300);
    return await encodeEnhanced(canvas, context, context.getImageData(0, 0, canvas.width, canvas.height), true);
  } finally {
    bitmap.close();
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
        if (progress.status === 'recognizing text' && !optionalPass) self.postMessage({ type: 'progress', progress: progress.progress });
      },
      errorHandler: () => { if (!optionalPass) self.postMessage({ type: 'error' }); }
    });
    await engine.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' });
    const [fullImage, croppedImage] = await prepareImages(event.data.image);
    const { data } = await engine.recognize(fullImage);
    let text = data.text;
    let score = ReceiptCore.receiptTextScore(text);
    // 另一種影像處理若漏讀證明聯標題，不能僅憑零散數字就替換結果。
    const minimumScore = ReceiptCore.isProofOnly(text) ? 18 : 0;
    optionalPass = true;
    self.postMessage({ type: 'partial', text });
    const compare = async image => {
      const { data: alternative } = await engine.recognize(image);
      const alternativeScore = ReceiptCore.receiptTextScore(alternative.text);
      if (alternativeScore > score && alternativeScore >= minimumScore) {
        text = alternative.text;
        score = alternativeScore;
        self.postMessage({ type: 'partial', text });
      }
    };
    try {
      if (croppedImage) await compare(croppedImage);
      for await (const image of originalImages(event.data.sourcePhoto)) await compare(image);
      // 整塊模式沒有辨識出多列可靠明細時，再以單欄版面重讀。
      if (score < 45) {
        const column = await columnImage(event.data.sourcePhoto);
        if (column) {
          await engine.setParameters({ tessedit_pageseg_mode: '4' });
          await compare(column);
        }
      }
    } catch {
      // 額外的影像處理失敗時仍可回傳已完成的辨識。
    }
    self.postMessage({ type: 'result', text });
  } catch {
    self.postMessage({ type: 'error' });
  } finally {
    if (engine) await engine.terminate();
  }
};
