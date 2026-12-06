async function readReceipt(ocr, image, toTraditional, limit) {
  const [result] = await ocr.predict(image, {
    textDetLimitSideLen: limit,
    textDetLimitType: 'max'
  });
  const items = result.items.map(item => ({ ...item, text: toTraditional(item.text) }));
  return receiptCandidate(items);
}

function receiptCandidate(items) {
  const text = ReceiptCore.receiptTextFromBoxes(items);
  const rows = ReceiptCore.parseText(text);
  const nameScores = rows.map(({ name }) => {
    const normalized = nameKey(name);
    const matching = items.filter(item => nameKey(item.text).startsWith(normalized));
    return matching.length && normalized ? Math.max(...matching.map(item => item.score)) : 0;
  });
  const nameConfidence = nameScores.reduce((sum, score) => sum + score, 0);
  return { items, text, rows, nameScores, nameConfidence, balanced: ReceiptCore.receiptBalances(text, rows) };
}

function samePrices(first, second) {
  return first.rows.length === second.rows.length &&
    first.rows.every((row, index) => row.qty === second.rows[index].qty && row.price === second.rows[index].price);
}

function nameKey(name) {
  return name.normalize('NFKC').replace(/\s+/g, '');
}

function voteCount(candidate, other) {
  return candidate.rows.reduce((total, row, index) =>
    total + Number(nameKey(row.name) === nameKey(other.rows[index].name)), 0);
}

function stronger(first, second) {
  if (samePrices(first, second)) return second.nameConfidence > first.nameConfidence ? second : first;
  if (first.balanced !== second.balanced) return second.balanced ? second : first;
  return ReceiptCore.receiptTextScore(second.text) > ReceiptCore.receiptTextScore(first.text) ? second : first;
}

self.onmessage = async ({ data }) => {
  const lightweight = data.modelSize === 'tiny';
  const model = lightweight ? 'PP-OCRv6_tiny' : 'PP-OCRv6_small';
  let engine;
  let image;
  let contrastImage;
  let bitmap;
  let canvas;
  let phase = 'models';
  try {
    const coreURL = new URL('receipt-core.js', self.location.href);
    coreURL.search = new URL(self.location.href).search;
    const cacheURL = new URL('receipt-model-cache.mjs', coreURL.href);
    cacheURL.search = coreURL.search;
    const { prepareReceiptModel } = await import(cacheURL.href);
    const parts = ['det', 'rec'];
    const loadModel = async suffix => {
      const report = status => self.postMessage({ type: 'model-status', model: suffix, status });
      const held = data.models?.[suffix];
      if (held instanceof Blob && held.size) {
        report('memory');
        return { url: new URL(`cached-paddle-model-${suffix}`, coreURL).href, blob: held };
      }
      const asset = await prepareReceiptModel(model + '_' + suffix, undefined, undefined, report);
      if (!asset.persisted) self.postMessage({ type: 'model-file', model: suffix, blob: asset.blob });
      return asset;
    };
    if (data.preloadOnly) {
      const results = await Promise.allSettled(parts.map(loadModel));
      self.postMessage({ type: results.every(result => result.status === 'fulfilled') ? 'models-ready' : 'error', phase });
      return;
    }
    const [detector, recognizer] = await Promise.all(parts.map(loadModel));
    const modelBlobs = new Map([[detector.url, detector.blob], [recognizer.url, recognizer.blob]]);
    phase = 'engine';
    self.postMessage({ type: 'models-ready' });
    const runtimeURL = new URL('vendor/paddle-runtime/paddle-runtime.mjs', coreURL);
    const [{ PaddleOCR, openCV, Converter }] = await Promise.all([
      import(runtimeURL.href),
      import(coreURL.href)
    ]);
    engine = await PaddleOCR.create({
      textDetectionModelName: model + '_det',
      textDetectionModelAsset: { url: detector.url },
      textRecognitionModelName: model + '_rec',
      textRecognitionModelAsset: { url: recognizer.url },
      fetch: async url => {
        const blob = modelBlobs.get(url);
        if (!blob) throw Error('找不到辨識模型。');
        return new Response(blob);
      },
      ortOptions: { backend: 'wasm', numThreads: 1, wasmPaths: new URL('.', runtimeURL).href }
    });
    phase = 'photo';
    self.postMessage({ type: 'phase', phase });
    const cv = openCV instanceof Promise ? await openCV : openCV;
    if (data.pixels) {
      image = cv.matFromImageData(data.pixels);
      data.pixels = null;
    } else {
      bitmap = await createImageBitmap(data.sourcePhoto);
      const maxEdge = lightweight ? 2200 : 4096;
      const maxPixels = lightweight ? 3_000_000 : 12_500_000;
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height), Math.sqrt(maxPixels / (bitmap.width * bitmap.height)));
      canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      bitmap = null;
      image = cv.matFromImageData(context.getImageData(0, 0, canvas.width, canvas.height));
    }

    const toTraditional = Converter({ from: 'cn', to: 'tw' });
    phase = 'recognition';
    self.postMessage({ type: 'progress', progress: .2 });
    const first = await readReceipt(engine, image, toTraditional, lightweight ? 960 : 1200);
    let best = first;
    const proofOnly = ReceiptCore.isProofOnly(first.text);
    if (first.rows.length) self.postMessage({ type: 'partial', text: first.text });
    if (!proofOnly && (!lightweight || !first.balanced)) {
      try {
        let base = first;
        if (!lightweight && !first.balanced && ReceiptCore.receiptHasTotal(first.text)) {
          // 近拍照片的數字直欄容易黏在一起，換偵測尺度重新切分。
          const compact = await readReceipt(engine, image, toTraditional, 960);
          base = best = stronger(first, compact);
          if (base.balanced) self.postMessage({ type: 'partial', text: base.text });
        }

        const second = await readReceipt(engine, image, toTraditional, lightweight ? 1200 : 1920);
        best = stronger(base, second);
        if (best === base && base !== first && base.balanced && !samePrices(base, second)) {
          const repaired = receiptCandidate(ReceiptCore.reconcileReceiptNames(base.items, second.items, base.rows));
          if (samePrices(base, repaired)) best = repaired;
        }
        const tiedNumbers = base.rows.length > 0 && samePrices(base, second);
        const uncertainName = tiedNumbers && base.rows.some((row, index) =>
          nameKey(row.name) !== nameKey(second.rows[index].name) &&
          Math.min(base.nameScores[index], second.nameScores[index]) < .95);
        if (canvas && !lightweight && (uncertainName || !best.balanced)) {
          const contrasted = new OffscreenCanvas(canvas.width, canvas.height);
          const filter = contrasted.getContext('2d', { willReadFrequently: true });
          filter.filter = 'grayscale(1) contrast(1.35)';
          filter.drawImage(canvas, 0, 0);
          contrastImage = cv.matFromImageData(filter.getImageData(0, 0, canvas.width, canvas.height));
          const third = await readReceipt(engine, contrastImage, toTraditional, 1800);
          if (tiedNumbers && samePrices(base, third)) {
            const firstVotes = voteCount(base, third);
            const secondVotes = voteCount(second, third);
            if (firstVotes !== secondVotes) best = firstVotes > secondVotes ? base : second;
          } else if (!best.balanced) best = stronger(best, third);
        }
      } catch {
        // 以已完成的辨識結果繼續。
      }
    }
    if (!best.rows.length && !proofOnly) self.postMessage({ type: 'error', phase });
    else self.postMessage({ type: 'result', text: best.text });
  } catch {
    self.postMessage({ type: 'error', phase });
  } finally {
    bitmap?.close();
    if (canvas) canvas.height = canvas.width = 0;
    contrastImage?.delete();
    image?.delete();
    await engine?.dispose?.();
  }
};
