const cacheKey = 'daily-pantry-paddle-models-v1';
const modelBase = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';

export async function receiptModelURL(name, cacheStorage = globalThis.caches, fetchModel = globalThis.fetch, report = () => {}) {
  const url = new URL(name + '_onnx_infer.tar', modelBase).href;
  let cache;
  let response;
  try {
    cache = await cacheStorage?.open(cacheKey);
    response = await cache?.match(url);
  } catch {
    cache = null;
  }
  if (!cache) {
    report('unavailable');
    return url;
  }

  try {
    if (response?.ok) {
      const objectURL = URL.createObjectURL(await response.blob());
      report('hit');
      return objectURL;
    }

    report('fetching');
    response = await fetchModel(url, { cache: 'force-cache' });
    if (!response.ok) throw Error('無法下載辨識模型。');
    let state = 'saved';
    try {
      await cache.put(url, response.clone());
    } catch {
      state = 'uncached';
    }
    const objectURL = URL.createObjectURL(await response.blob());
    report(state);
    return objectURL;
  } catch (error) {
    report('failed');
    throw error;
  }
}
