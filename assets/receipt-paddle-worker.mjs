const cdn = 'https://cdn.jsdelivr.net/npm/';
const model = 'PP-OCRv6_small';

async function readReceipt(ocr, image, toTraditional, limit) {
  const [result] = await ocr.predict(image, {
    textDetLimitSideLen: limit,
    textDetLimitType: 'max'
  });
  const items = result.items.map(item => ({ ...item, text: toTraditional(item.text) }));
  const text = ReceiptCore.receiptTextFromBoxes(items);
  const rows = ReceiptCore.parseText(text);
  const nameConfidence = rows.reduce((sum, { name }) => {
    const normalized = name.normalize('NFKC');
    const matching = items.filter(item => item.text.trim().normalize('NFKC').startsWith(normalized));
    return sum + (matching.length && normalized ? Math.max(...matching.map(item => item.score)) : 0);
  }, 0);
  return { text, rows, nameConfidence };
}

self.onmessage = async ({ data }) => {
  let engine;
  let image;
  let bitmap;
  try {
    const coreURL = new URL('receipt-core.js', self.location.href);
    coreURL.search = new URL(self.location.href).search;
    const [{ PaddleOCR }, { default: openCV }, { Converter }] = await Promise.all([
      import(cdn + '@paddleocr/paddleocr-js@0.4.2/+esm'),
      import(cdn + '@techstark/opencv-js@4.10.0-release.1/+esm'),
      import(cdn + 'opencc-js@1.0.5/dist/esm/cn2t.js'),
      import(coreURL.href)
    ]);
    engine = await PaddleOCR.create({
      textDetectionModelName: model + '_det',
      textRecognitionModelName: model + '_rec',
      ortOptions: { backend: 'wasm', numThreads: 1, wasmPaths: cdn + 'onnxruntime-web@1.26.0/dist/' }
    });
    const cv = openCV instanceof Promise ? await openCV : openCV;
    bitmap = await createImageBitmap(data.sourcePhoto);
    const scale = Math.min(1, 3200 / Math.max(bitmap.width, bitmap.height), Math.sqrt(8_000_000 / (bitmap.width * bitmap.height)));
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    bitmap = null;
    image = cv.matFromImageData(context.getImageData(0, 0, canvas.width, canvas.height));

    const toTraditional = Converter({ from: 'cn', to: 'tw' });
    self.postMessage({ type: 'progress', progress: .2 });
    const first = await readReceipt(engine, image, toTraditional, 1200);
    let best = first;
    const proofOnly = ReceiptCore.isProofOnly(first.text);
    if (first.rows.length) self.postMessage({ type: 'partial', text: first.text });
    if (!proofOnly) {
      try {
        const second = await readReceipt(engine, image, toTraditional, 1920);
        const sameAmounts = first.rows.length === second.rows.length &&
          first.rows.every((row, i) => row.qty === second.rows[i].qty && row.price === second.rows[i].price);
        if (sameAmounts ? second.nameConfidence > first.nameConfidence
          : ReceiptCore.receiptTextScore(second.text) > ReceiptCore.receiptTextScore(first.text)) best = second;
      } catch {
        // 以已完成的辨識結果繼續。
      }
    }
    if (!best.rows.length && !proofOnly) self.postMessage({ type: 'error' });
    else self.postMessage({ type: 'result', text: best.text });
  } catch {
    self.postMessage({ type: 'error' });
  } finally {
    bitmap?.close();
    image?.delete();
    await engine?.dispose?.();
  }
};
