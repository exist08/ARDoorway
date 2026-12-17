import { DETECT } from './config';
import type { Camera } from './camera';
import type { RoomLight } from './gun';

/** A person, measured inside the square around the crosshair: 0..1, crosshair at 0.5, 0.5. */
export type Box = { x: number; y: number; w: number; h: number; score: number };
export type Zone = 'head' | 'body' | null;

const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : (w * h) / (a.w * a.h + b.w * b.h - w * h);
};

export class Detector {
  people: Box[] = [];
  /** When the picture behind `people` was taken. */
  seenAt = 0;
  stats = { ms: 0, perSecond: 0, size: DETECT.sizes[0], threads: 1 };
  onResult: () => void = () => {};
  onLight: (l: RoomLight) => void = () => {};
  /** Set while the player aims, so far-away people get more pixels. */
  zoom = 1;

  private worker?: Worker;
  private ready?: Promise<void>;
  private busy = false;
  private running = false;
  private turn = 0;
  private level = 0;
  private recent: number[] = [];
  private times: number[] = [];
  private followed: { box: Box; at: number }[] = [];
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
  private takenAt = 0;
  /** Typical time between results (ms). */
  private gap = 80;

  constructor(private camera: Camera) {}

  load() {
    const cores = navigator.hardwareConcurrency || 2;
    const threads = self.crossOriginIsolated ? Math.min(3, Math.max(1, cores >> 1)) : 1;
    // some phones refuse the multi-core version, so fall back to one core with a fresh worker
    this.ready ??= this.boot(threads).catch(e => { if (threads === 1) throw e; return this.boot(1); }).catch(e => {
      this.ready = undefined;
      throw new Error('The person detector did not load. Check your connection and try again. (' + e.message + ')');
    });
    return this.ready;
  }

  private boot(threads: number) {
    this.worker?.terminate();
    const w = this.worker = new Worker(new URL('detector-worker.js', document.baseURI), { type: 'module' });
    this.stats.threads = threads;
    return new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error('timed out')), 45000);
      w.onerror = e => { clearTimeout(timer); fail(new Error(e.message || 'worker failed')); };
      w.onmessage = e => {
        const m = e.data;
        if (m.type === 'ready') { clearTimeout(timer); done(); }
        else if (m.type === 'error' && m.during === 'init') { clearTimeout(timer); fail(new Error(m.message)); }
        else { this.busy = false; if (m.type === 'boxes') this.accept(m.boxes, m.ms); else console.error('detector:', m.message); }
      };
      w.postMessage({ type: 'init', threads });
    });
  }

  start() { if (this.running) return; this.running = true; this.tick(++this.turn); }
  stop() { this.running = false; this.turn++; this.people = []; this.followed = []; }

  private tick = (turn: number) => {
    if (turn !== this.turn) return; // left over from before a stop
    const v = this.camera.video as HTMLVideoElement & { requestVideoFrameCallback?: (f: () => void) => number };
    if (!this.busy && v.readyState >= 2) this.look();
    // wait for the next real camera picture where the browser can tell us about it
    if (v.requestVideoFrameCallback && !document.hidden) v.requestVideoFrameCallback(() => this.tick(turn)); else setTimeout(() => this.tick(turn), 30);
  };

  private look() {
    const size = DETECT.sizes[this.level], sq = this.camera.aimSquare(innerWidth, innerHeight, this.zoom);
    if (!sq) return;
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    this.takenAt = performance.now();
    this.ctx.drawImage(this.camera.video, sq.x, sq.y, sq.side, sq.side, 0, 0, size, size);
    const img = this.ctx.getImageData(0, 0, size, size);
    this.readLight(img.data, size);
    this.busy = true;
    this.worker!.postMessage({ type: 'run', rgba: img.data.buffer, size, floor: DETECT.keepConfidence }, [img.data.buffer]);
  }

  private accept(boxes: Box[], ms: number) {
    const now = performance.now();
    this.followed = this.followed.filter(f => now - f.at < DETECT.memoryMs);
    this.people = boxes.filter(b => b.score >= DETECT.confidence || this.followed.some(f => overlap(f.box, b) > 0.3));
    for (const b of this.people) this.followed.push({ box: b, at: this.takenAt });
    this.seenAt = this.takenAt;

    if (this.times.length) this.gap += (Math.min(400, now - this.times[this.times.length - 1]) - this.gap) * 0.2;
    this.times.push(now); while (this.times[0] < now - 1000) this.times.shift();
    // the first few runs are always slow while things warm up, and a single hiccup shouldn't count: use the middle value
    this.recent.push(ms); if (this.recent.length > 20) this.recent.shift();
    const typical = [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1];
    if (this.recent.length >= 20 && typical > DETECT.slowMs && this.level < DETECT.sizes.length - 1) { this.level++; this.recent = []; }
    this.stats.ms = typical; this.stats.perSecond = this.times.length; this.stats.size = DETECT.sizes[this.level];
    this.onResult();
  }

  /** What the crosshair is on right now, if the last look is recent enough. */
  under(maxAge = Math.max(200, 2.2 * this.gap)): Zone {
    if (performance.now() - this.seenAt > maxAge) return null;
    let best: Zone = null;
    for (const b of this.people) {
      const pad = b.w * DETECT.aimAssist;
      if (0.5 < b.x - pad || 0.5 > b.x + b.w + pad || 0.5 < b.y - pad || 0.5 > b.y + b.h + pad) continue;
      // only trust "head" on a full-height person who fills a fair bit of the picture
      const tall = b.h > b.w * 1.7 && b.h > 0.16, cx = b.x + b.w / 2;
      if (tall && 0.5 < b.y + b.h * DETECT.headShare && Math.abs(0.5 - cx) < b.w * 0.36) return 'head';
      best = 'body';
    }
    return best;
  }

  private readLight(d: Uint8ClampedArray, n: number) {
    const avg = (x0: number, x1: number, y0: number, y1: number) => {
      let r = 0, g = 0, b = 0, c = 0; const step = Math.max(1, Math.floor(n / 26));
      for (let y = Math.floor(y0 * n); y < y1 * n; y += step) for (let x = Math.floor(x0 * n); x < x1 * n; x += step) { const i = (y * n + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; c++; }
      return [r / c / 255, g / c / 255, b / c / 255];
    };
    this.onLight({ top: avg(0, 1, 0, 0.3), bottom: avg(0, 1, 0.7, 1), left: avg(0, 0.3, 0, 1), right: avg(0.7, 1, 0, 1) });
  }
}
