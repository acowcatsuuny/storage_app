const cacheKey = 'daily-pantry-paddle-models-v1';
const modelBase = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';

export async function receiptModelURL(name, cacheStorage = globalThis.caches, fetchModel = globalThis.fetch) {
  const url = new URL(name + '_onnx_infer.tar', modelBase).href;
  let cache;
  let response;
  try {
    cache = await cacheStorage?.open(cacheKey);
    response = await cache?.match(url);
  } catch {
    // 瀏覽器限制快取時，仍可使用原本的模型網址。
  }
  if (!cache) return url;

  if (!response?.ok) {
    response = await fetchModel(url, { cache: 'force-cache' });
    if (!response.ok) throw Error('無法下載辨識模型。');
    try { await cache.put(url, response.clone()); } catch { /* 快取空間不足時仍可辨識。 */ }
  }
  return URL.createObjectURL(await response.blob());
}
