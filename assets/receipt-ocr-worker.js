/* 主頁從初始化起就持有此 Worker，可隨時停止整個 OCR 工作與其子 Worker。 */
'use strict';
importScripts('vendor/tesseract-7.0.0.min.js');

self.onmessage = async event => {
  let engine;
  try {
    engine = await Tesseract.createWorker(['chi_tra', 'eng'], 1, {
      workerPath: new URL('vendor/worker-7.0.0.min.js', self.location.href).href,
      corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0',
      logger: progress => {
        if (progress.status === 'recognizing text') self.postMessage({ type: 'progress', progress: progress.progress });
      },
      errorHandler: () => self.postMessage({ type: 'error' })
    });
    await engine.setParameters({ preserve_interword_spaces: '1' });
    const { data } = await engine.recognize(event.data.image);
    self.postMessage({ type: 'result', text: data.text });
  } catch {
    self.postMessage({ type: 'error' });
  } finally {
    if (engine) await engine.terminate();
  }
};
