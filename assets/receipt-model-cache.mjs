const cacheKey = 'daily-pantry-paddle-models-v1';
const modelBase = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';

async function indexedModel(url, blob) {
  if (!globalThis.indexedDB) return null;
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(cacheKey, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('models');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('models', blob ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('models');
      const request = blob ? store.put(blob, url) : store.get(url);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function prepareReceiptModel(name, cacheStorage = globalThis.caches, fetchModel = globalThis.fetch, report = () => {}) {
  const url = new URL(name + '_onnx_infer.tar', modelBase).href;
  let cache;
  let blob;
  try {
    cache = await cacheStorage?.open(cacheKey);
    const response = await cache?.match(url);
    if (response?.ok) blob = await response.blob();
  } catch {
    cache = null;
  }
  if (!blob?.size) blob = await indexedModel(url).catch(() => null);
  if (blob?.size) {
    report('hit');
    return { url, blob, persisted: true };
  }

  try {
    report('fetching');
    const response = await fetchModel(url, { cache: 'force-cache' });
    if (!response.ok) throw Error('無法下載辨識模型。');
    blob = await response.blob();
    if (!blob.size) throw Error('辨識模型檔案為空。');
  } catch (error) {
    report('failed');
    throw error;
  }

  let persisted = false;
  try {
    if (cache) {
      await cache.put(url, new Response(blob));
      persisted = true;
    }
  } catch {
    // 網頁快取無法使用時，改用資料庫保存模型。
  }
  if (!persisted) persisted = (await indexedModel(url, blob).catch(() => null)) === url;
  report(persisted ? 'saved' : 'uncached');
  return { url, blob, persisted };
}
