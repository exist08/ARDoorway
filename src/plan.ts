/**
 * The home screen picture: a flat seen from above. Two people walk around it,
 * lamplight shows what each would see through their phone, and it stops at the walls.
 */
type P = [number, number];
const INK = '#1f1b3d', LAMP = '#f6d784', STOOL = '#f2561d', FLOOR = '#dcd8e6';

// walls as [x1, y1, x2, y2] in a 100 x 100 flat; gaps are doorways
const WALLS = [
  [0, 0, 100, 0], [100, 0, 100, 100], [100, 100, 0, 100], [0, 100, 0, 0],
  [40, 0, 40, 13], [40, 25, 40, 47], [40, 59, 40, 79], [40, 90, 40, 100],
  [58, 0, 58, 22], [58, 36, 58, 66], [58, 78, 58, 100],
  [0, 36, 40, 36], [0, 70, 40, 70], [58, 52, 100, 52],
];
// hinge x, y, width, start angle, sweep direction
const DOORS: [number, number, number, number, number][] = [[40, 47, 12, 90, 1], [40, 79, 11, 90, 1], [58, 66, 12, 90, -1]];

const YOU: P[] = [[49, 90], [49, 60], [49, 31], [76, 30], [80, 16], [76, 30], [49, 30], [49, 60], [30, 53], [49, 56]];
const THEM: P[] = [[16, 14], [30, 19], [49, 19], [49, 52], [49, 72], [76, 72], [84, 88], [70, 72], [49, 70], [49, 20], [24, 19]];

class Walker {
  i = 0; x: number; y: number; a = 0; wait = 0;
  constructor(private path: P[], private speed: number) { [this.x, this.y] = path[0]; const [nx, ny] = path[1]; this.a = Math.atan2(ny - this.y, nx - this.x); }
  step(dt: number) {
    const [tx, ty] = this.path[(this.i + 1) % this.path.length], dx = tx - this.x, dy = ty - this.y, d = Math.hypot(dx, dy);
    let turn = Math.atan2(dy, dx) - this.a; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); this.a += turn * Math.min(1, dt * 4);
    if (this.wait > 0) { this.wait -= dt; return; }
    if (d < 0.6) { this.i = (this.i + 1) % this.path.length; this.wait = this.i % 3 === 0 ? 0.7 : 0; return; }
    const v = this.speed * Math.max(0.15, Math.cos(turn)); this.x += (dx / d) * v * dt; this.y += (dy / d) * v * dt;
  }
}

function cast(x: number, y: number, a: number, far: number) {
  const dx = Math.cos(a), dy = Math.sin(a); let best = far;
  for (const [x1, y1, x2, y2] of WALLS) {
    const ex = x2 - x1, ey = y2 - y1, den = dx * ey - dy * ex; if (Math.abs(den) < 1e-6) continue;
    const t = ((x1 - x) * ey - (y1 - y) * ex) / den, u = ((x1 - x) * dy - (y1 - y) * dx) / den;
    if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
  }
  return best;
}
const FOV = 0.56;
const sees = (a: Walker, b: Walker) => {
  const d = Math.hypot(b.x - a.x, b.y - a.y), an = Math.atan2(b.y - a.y, b.x - a.x), off = Math.atan2(Math.sin(an - a.a), Math.cos(an - a.a));
  return Math.abs(off) < FOV && cast(a.x, a.y, an, d + 1) >= d;
};

export function floorPlan(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d')!, you = new Walker(YOU, 13), them = new Walker(THEM, 11.5);
  let on = false, last = 0, spotted = 0, raf = 0;

  const draw = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
    const s = Math.max(w / 92, h / 92); // crop in slightly so the walls run off the edges
    c.setTransform(dpr * s, 0, 0, dpr * s, dpr * (w / 2 - 50 * s), dpr * (h / 2 - 50 * s));
    c.fillStyle = FLOOR; c.fillRect(-200, -200, 500, 500);

    const cone = (p: Walker, col: string, far: number) => {
      const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, far); g.addColorStop(0, col); g.addColorStop(0.55, col); g.addColorStop(1, col + '00');
      c.fillStyle = g; c.beginPath(); c.moveTo(p.x, p.y);
      for (let i = 0; i <= 90; i++) { const a = p.a - FOV + (2 * FOV * i) / 90, d = cast(p.x, p.y, a, far); c.lineTo(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d); }
      c.closePath(); c.fill();
    };
    cone(you, LAMP, 78);
    c.globalAlpha = 0.45; cone(them, '#f7a382', 50); c.globalAlpha = 1;

    // furniture, just enough to feel like someone's home
    c.lineWidth = 0.45; c.strokeStyle = INK; c.globalAlpha = 0.38;
    c.strokeRect(2, 2, 7, 32); c.strokeRect(9, 27, 18, 7); c.beginPath(); c.arc(5.5, 10, 1.4, 0, 7); c.moveTo(7, 15); c.arc(5.5, 15, 1.4, 0, 7); c.stroke();
    c.strokeRect(3, 42, 20, 24); c.strokeRect(5, 44, 6, 9); c.strokeRect(5, 55, 6, 9);
    c.strokeRect(86, 10, 10, 30); c.strokeRect(93, 10, 3, 30); c.strokeRect(68, 18, 9, 16); c.strokeRect(62, 90, 22, 8); c.strokeRect(6, 76, 12, 20);
    c.globalAlpha = 1;
    c.fillStyle = STOOL; for (const x of [14, 22]) { c.beginPath(); c.arc(x, 23.6, 1.7, 0, 7); c.fill(); }

    c.strokeStyle = INK; c.lineWidth = 0.4;
    for (const [x, y, r, a, dir] of DOORS) {
      const a0 = (a * Math.PI) / 180; c.beginPath(); c.arc(x, y, r, -a0, -a0 + dir * Math.PI / 2 * 0.9, dir < 0); c.lineTo(x, y); c.stroke();
    }
    c.lineWidth = 2.3; c.lineCap = 'square'; c.beginPath(); for (const [a, b, d, e] of WALLS) { c.moveTo(a, b); c.lineTo(d, e); } c.stroke();

    const dot = (p: Walker, col: string) => {
      c.save(); c.translate(p.x, p.y); c.rotate(p.a); c.fillStyle = col;
      c.beginPath(); c.arc(0, 0, 2.1, 0, 7); c.fill(); c.beginPath(); c.roundRect(1.2, -0.65, 3.4, 1.3, 0.5); c.fill(); c.restore();
    };
    if (spotted > 0) { c.strokeStyle = STOOL; c.globalAlpha = spotted; c.lineWidth = 0.7; c.beginPath(); c.arc(them.x, them.y, 3.4 + (1 - spotted) * 4, 0, 7); c.stroke(); c.globalAlpha = 1; }
    dot(them, STOOL); dot(you, INK);
  };

  const frame = (now: number) => {
    if (!on) return; const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const before = sees(you, them); you.step(dt); them.step(dt);
    if (!before && sees(you, them)) spotted = 1; spotted = Math.max(0, spotted - dt * 1.3);
    draw(); raf = requestAnimationFrame(frame);
  };
  // start at a telling moment: looking down the hallway at the other player
  for (let i = 0; i < 16; i++) { you.step(0.05); them.step(0.05); }
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  addEventListener('resize', () => on && draw());
  return {
    start() { if (on) return; on = true; last = performance.now(); if (still.matches) draw(); else raf = requestAnimationFrame(frame); },
    stop() { on = false; cancelAnimationFrame(raf); },
  };
}
