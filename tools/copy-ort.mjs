// Puts the detector's runtime next to the game so it is served from your own site, not a CDN.
import { cpSync, mkdirSync } from 'node:fs';
const from = 'node_modules/onnxruntime-web/dist/', to = 'public/ort/';
mkdirSync(to, { recursive: true });
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) cpSync(from + f, to + f);
