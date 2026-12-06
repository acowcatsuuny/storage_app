import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const output = new URL('assets/vendor/paddle-runtime/', root);
const onnxDist = new URL('node_modules/onnxruntime-web/dist/', root);

await mkdir(output, { recursive: true });
await build({
  absWorkingDir: fileURLToPath(root),
  stdin: {
    contents: [
      "export { PaddleOCR } from '@paddleocr/paddleocr-js';",
      "export { default as openCV } from '@techstark/opencv-js';",
      "export { Converter } from 'opencc-js/cn2t';"
    ].join('\n'),
    resolveDir: fileURLToPath(root)
  },
  outfile: fileURLToPath(new URL('paddle-runtime.mjs', output)),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'safari17',
  minify: true,
  alias: { 'onnxruntime-web': 'onnxruntime-web/wasm' },
  conditions: ['onnxruntime-web-use-extern-wasm'],
  // The runtime selects these imports only in non-browser environments.
  external: ['fs', 'path', 'crypto', 'os', 'node:*'],
  legalComments: 'linked'
});
await Promise.all(['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].map(name =>
  copyFile(new URL(name, onnxDist), new URL(name, output))));
