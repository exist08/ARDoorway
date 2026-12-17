// Finds people in a square picture. Runs off the main thread so the gun never stutters.
// Plain JavaScript on purpose: the runtime starts its own helper threads and bundlers get in the way.
import * as ort from './ort/ort.wasm.min.mjs';

let session, grids = {};

async function init({ threads }) {
  const base = new URL('./ort/', import.meta.url).href;
  ort.env.wasm.wasmPaths = { mjs: base + 'ort-wasm-simd-threaded.mjs', wasm: base + 'ort-wasm-simd-threaded.wasm' };
  ort.env.wasm.numThreads = threads;
  ort.env.logLevel = 'error';
  session = await ort.InferenceSession.create(new URL('./models/person.onnx', import.meta.url).href, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}

/** Cell centre and stride for every prediction, per input size. */
function grid(size) {
  if (grids[size]) return grids[size];
  const g = [];
  for (const s of [8, 16, 32]) for (let y = 0; y < size / s; y++) for (let x = 0; x < size / s; x++) g.push(x, y, s);
  return (grids[size] = new Float32Array(g));
}

const overlap = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
};

async function run({ rgba, size, floor }) {
  const px = new Uint8ClampedArray(rgba), n = size * size, input = new Float32Array(n * 3);
  for (let i = 0, p = 0; i < n; i++, p += 4) { input[i] = px[p + 2]; input[i + n] = px[p + 1]; input[i + 2 * n] = px[p]; }
  const out = (await session.run({ images: new ort.Tensor('float32', input, [1, 3, size, size]) })).output.data;
  const g = grid(size), found = [];
  for (let i = 0, o = 0; o < out.length; i += 3, o += 6) {
    const score = out[o + 4] * out[o + 5];
    if (score < floor) continue;
    const s = g[i + 2], w = Math.exp(out[o + 2]) * s, h = Math.exp(out[o + 3]) * s;
    found.push({ x: ((out[o] + g[i]) * s - w / 2) / size, y: ((out[o + 1] + g[i + 1]) * s - h / 2) / size, w: w / size, h: h / size, score });
  }
  found.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const f of found) if (keep.length < 8 && keep.every(k => overlap(k, f) < 0.5)) keep.push(f);
  return keep;
}

onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === 'init') { await init(m); postMessage({ type: 'ready' }); }
    else { const t = performance.now(); const boxes = await run(m); postMessage({ type: 'boxes', boxes, ms: performance.now() - t }); }
  } catch (err) { postMessage({ type: 'error', during: m.type, message: String(err && err.message || err) }); }
};
