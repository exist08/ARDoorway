import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GAME } from './config';

type V2 = [number, number];
/** Average colour of the room as the camera sees it, 0..1 per channel. */
export type RoomLight = { top: number[]; bottom: number[]; left: number[]; right: number[] };

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x: number) => { x = clamp(x); return x * x * (3 - 2 * x); };
/** 0 -> 1 between a and b, back to 0 between c and d */
const window4 = (t: number, a: number, b: number, c: number, d: number) => ease((t - a) / (b - a)) * (1 - ease((t - c) / (d - c)));

/** A damped spring: snappy, overshoots a little, never needs a timeline. */
class Spring {
  x = 0; v = 0;
  constructor(private k: number, private c: number) {}
  step(dt: number, target = 0) { this.v += ((target - this.x) * this.k - this.v * this.c) * dt; this.x += this.v * dt; }
}

/* ---------- geometry helpers: x = forward, y = up in the drawing, extruded across the width ---------- */

function shape(pts: V2[], holes: V2[][] = []) {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(...p)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(...p))));
  return s;
}
function slab(pts: V2[], width: number, bevel: number, holes: V2[][] = [], segs = 2) {
  const g = new THREE.ExtrudeGeometry(shape(pts, holes), {
    depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: segs, curveSegments: 10,
  });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(Math.PI / 2);
  return g;
}
function arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 8): V2[] {
  return Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as V2; });
}

function noiseTexture(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void, repeat = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  return t;
}

export class Gun {
  readonly scene = new THREE.Scene();
  private renderer: THREE.WebGLRenderer;
  private cam = new THREE.PerspectiveCamera(46, 1, 0.01, 5);
  private rig = new THREE.Group();
  private body = new THREE.Group();
  private slide = new THREE.Group();
  private mag = new THREE.Group();
  private trigger = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private flash = new THREE.Group();
  private flashLight = new THREE.PointLight(0xffc27a, 0, 1.2, 1.6);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x777777, 1);
  private key = new THREE.DirectionalLight(0xffffff, 1.6);
  private cases: { m: THREE.Mesh; v: THREE.Vector3; w: THREE.Vector3; life: number }[] = [];

  private kick = new Spring(260, 19);
  private rise = new Spring(190, 15);
  private roll = new Spring(170, 15);
  private swayX = new Spring(90, 14);
  private swayY = new Spring(90, 14);
  private slideT = 1;
  private flashT = 1;
  private reloadT = -1;
  private aim = 0; private aiming = false; private raise = 0; private raised = true;
  private empty = false;
  private turn = { x: 0, y: 0, bob: 0 };
  private time = 0;
  private spread = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.setClearColor(0, 0);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.55;
    pm.dispose();
    this.key.position.set(-0.6, 1.4, 0.7);
    this.scene.add(this.hemi, this.key, this.rig);
    this.rig.add(this.body, this.armL, this.armR);
    this.buildPistol();
    this.buildFlash();
    this.buildCases();
  }

  async load(url = './models/arms.bin') {
    const buf = await (await fetch(url)).arrayBuffer();
    const head = new DataView(buf).getUint32(0, true);
    const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, head)));
    const base = 4 + head;
    const weave = noiseTexture(128, (c, s) => {
      c.fillStyle = '#808080'; c.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 4) for (let x = 0; x < s; x += 4) {
        const k = ((x + y) / 4) % 2 ? 150 : 105; const j = k + (Math.random() - 0.5) * 40;
        c.fillStyle = `rgb(${j},${j},${j})`; c.fillRect(x, y, 4, 4);
      }
    });
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, bumpMap: weave, bumpScale: 0.35 });
    mat.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 maskA; attribute vec3 maskB; varying vec3 vA; varying vec3 vB;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvA = maskA; vB = maskB;');
      // distances arrive in 1/100 mm; AA() turns one into an edge exactly a pixel wide
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vA; varying vec3 vB;
        float AA(float d) { return clamp(0.5 + d / max(fwidth(d), 1e-4), 0.0, 1.0); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        float strap = AA(620.0 - abs(vA.x)), cloth = AA(vA.y), cuff = AA(3300.0 - vA.z);
        vec3 skin = mix(vec3(0.030, 0.030, 0.038), vec3(0.011, 0.011, 0.015), AA(vB.y));
        skin *= 1.0 - 0.55 * (1.0 - smoothstep(20.0, 90.0, vB.z));
        skin = mix(skin, vec3(0.62, 0.115, 0.016) * (1.0 - 0.35 * AA(abs(vA.x) - 520.0)), strap);
        vec3 sleeve = mix(vec3(0.085, 0.078, 0.215), vec3(0.046, 0.042, 0.135), cuff);
        float ao = vB.x / 10000.0;
        diffuseColor.rgb = mix(skin, sleeve, cloth) * pow(ao, 1.25);`);
    };
    meta.forEach((m: any, i: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, base + m.position, m.n * 3), 3));
      g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Int8Array(buf, base + m.normal, m.n * 4), 4), 3, 0, true));
      const mask = new THREE.InterleavedBuffer(new Int16Array(buf, base + m.mask, m.n * 6), 6);
      g.setAttribute('maskA', new THREE.InterleavedBufferAttribute(mask, 3, 0)); g.setAttribute('maskB', new THREE.InterleavedBufferAttribute(mask, 3, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, base + m.uv, m.n * 2), 2));
      g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, base + m.index, m.i), 1));
      const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false;
      (i === 0 ? this.armR : this.armL).add(mesh);
    });
  }

  /* ---------- the pistol: an invented compact 9 mm-sized design, not a real model ---------- */

  private buildPistol() {
    const smudge = noiseTexture(256, (c, s) => {
      c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, s, s);
      for (let i = 0; i < 900; i++) { const v = 130 + Math.random() * 125; c.strokeStyle = `rgba(${v},${v},${v},.22)`; c.lineWidth = 0.5 + Math.random() * 2.5; const x = Math.random() * s, y = Math.random() * s; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 20 + Math.random() * 90, y + (Math.random() - 0.5) * 6); c.stroke(); }
    }, 9);
    const steel = new THREE.MeshStandardMaterial({ color: 0x42434e, metalness: 0.9, roughness: 0.34, roughnessMap: smudge });
    const worn = new THREE.MeshStandardMaterial({ color: 0x8d8f98, metalness: 1, roughness: 0.28 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x0c0c10, metalness: 0.3, roughness: 0.75 });
    const grain = noiseTexture(128, (c, s) => {
      c.fillStyle = '#777'; c.fillRect(0, 0, s, s);
      for (let i = 0; i < 2600; i++) { const v = 60 + Math.random() * 150; c.fillStyle = `rgb(${v},${v},${v})`; c.beginPath(); c.arc(Math.random() * s, Math.random() * s, 1.1, 0, 7); c.fill(); }
    }, 22);
    const polymer = new THREE.MeshStandardMaterial({ color: 0x1b1b22, metalness: 0.05, roughness: 0.72, bumpMap: grain, bumpScale: 0.25 });
    const stipple = new THREE.MeshStandardMaterial({ color: 0x15151b, metalness: 0, roughness: 0.9, bumpMap: grain, bumpScale: 0.9 });
    const paint = (c: number) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.55, roughness: 0.5 });
    const add = (p: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); p.add(o); return o; };
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

    // slide
    const S = this.slide; this.body.add(S);
    add(S, slab([[-0.074, 0.0015], [0.107, 0.0015], [0.112, 0.008], [0.112, 0.022], [0.106, 0.030], [-0.070, 0.030], [-0.074, 0.027]], 0.0265, 0.0026, [], 3), steel);
    // flat top rib and lightening cuts near the muzzle
    add(S, slab([[-0.052, 0.029], [0.098, 0.029], [0.096, 0.0312], [-0.050, 0.0312]], 0.0125, 0.0006), dark);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) { const g = box(0.0012, 0.0195, 0.0021); const o = add(S, g, dark, side * 0.01295, 0.0155, 0.0665 - i * 0.0047); o.rotation.x = -0.22; }
      for (let i = 0; i < 4; i++) { const o = add(S, box(0.0012, 0.0175, 0.0021), dark, side * 0.01295, 0.0155, -0.082 - i * 0.0047); o.rotation.x = -0.22; }
    }
    // ejection port, chamber and extractor
    add(S, slab([[0.004, 0.0165], [0.043, 0.0165], [0.043, 0.0308], [0.004, 0.0308]], 0.0155, 0.0008), worn, 0.0062, 0.0005, 0);
    add(S, box(0.0016, 0.0032, 0.026), worn, 0.0131, 0.0125, 0.012);
    // striker plate at the back
    add(S, slab([[-0.0752, 0.005], [-0.073, 0.005], [-0.073, 0.0245], [-0.0752, 0.0245]], 0.0135, 0.0009), dark);
    add(S, new THREE.CylinderGeometry(0.0026, 0.0026, 0.002, 20).rotateX(Math.PI / 2), worn, 0, 0.0150, 0.0752);
    // sights: an orange bead between two pale dots
    for (const side of [-1, 1]) {
      add(S, slab([[-0.066, 0.029], [-0.053, 0.029], [-0.055, 0.0375], [-0.066, 0.0375]], 0.0062, 0.0005), dark, side * 0.0059, 0, 0);
      add(S, new THREE.CircleGeometry(0.00125, 18), paint(0xd9d4ee), side * 0.0059, 0.0343, 0.06605);
    }
    add(S, box(0.018, 0.0022, 0.012), dark, 0, 0.0312, 0.0595);
    add(S, slab([[0.094, 0.029], [0.104, 0.029], [0.102, 0.0378], [0.096, 0.0378]], 0.0034, 0.0004), dark);
    add(S, new THREE.CircleGeometry(0.00145, 18), paint(0xff5a1f), 0, 0.0352, -0.0947);

    // barrel
    const B = this.body;
    add(B, new THREE.CylinderGeometry(0.0072, 0.0072, 0.02, 28, 1, true).rotateX(Math.PI / 2), worn, 0, 0.0175, -0.106);
    add(B, new THREE.RingGeometry(0.0046, 0.0072, 28).rotateY(Math.PI), worn, 0, 0.0175, -0.116);
    add(B, new THREE.CircleGeometry(0.0047, 24).rotateY(Math.PI), dark, 0, 0.0175, -0.1155);
    add(B, new THREE.CylinderGeometry(0.0068, 0.0068, 0.08, 24).rotateX(Math.PI / 2), worn, 0, 0.0185, -0.045);

    // frame with rail and trigger guard
    const guardHole: V2[] = [...arc(-0.004, -0.0165, 0.0095, 90, 270), ...arc(0.017, -0.0165, 0.0095, -90, 0), [0.0265, -0.008], [0.0235, -0.006]];
    add(B, slab([[-0.076, 0.001], [0.098, 0.001], [0.098, -0.0075], [0.094, -0.012], [0.036, -0.012], [0.0325, -0.018], [0.0305, -0.0275], [0.024, -0.0305], [-0.004, -0.0305], [-0.016, -0.030], [-0.030, -0.028], [-0.070, -0.020], [-0.084, -0.008], [-0.084, -0.003]], 0.0245, 0.0022, [guardHole]), polymer);
    for (let i = 0; i < 4; i++) add(B, box(0.0195, 0.0022, 0.0042), dark, 0, -0.0122, -0.052 - i * 0.0095);
    // grip, its textured panels and the beavertail
    const g0: V2[] = [[-0.0145, -0.010], [-0.018, -0.030], [-0.0215, -0.048], [-0.0275, -0.070], [-0.034, -0.0935], [-0.037, -0.100], [-0.089, -0.100], [-0.0885, -0.094], [-0.081, -0.066], [-0.0735, -0.040], [-0.0665, -0.018], [-0.070, -0.008]];
    add(B, slab(g0, 0.0285, 0.0062, [], 5), polymer);
    add(B, slab([[-0.0255, -0.032], [-0.0345, -0.066], [-0.043, -0.092], [-0.080, -0.092], [-0.0735, -0.066], [-0.0655, -0.034]], 0.0300, 0.0014), stipple);
    // controls
    add(B, slab([[-0.040, -0.004], [-0.006, -0.004], [-0.006, -0.0015], [-0.030, 0.0012], [-0.040, 0.0012]], 0.0272, 0.0006), steel);
    add(B, box(0.0278, 0.0055, 0.0075), steel, 0, -0.0245, 0.0285);
    add(B, box(0.0268, 0.0028, 0.011), steel, 0, -0.0035, -0.028);
    add(this.trigger, slab([[0.004, 0.002], [0.0005, -0.004], [0.0012, -0.011], [0.0058, -0.0172], [0.0082, -0.0165], [0.0052, -0.010], [0.0052, -0.004], [0.009, 0.002]], 0.0068, 0.0008), dark);
    this.trigger.position.set(0, -0.0075, 0.002); B.add(this.trigger);

    // magazine (slides out during a reload)
    const M = this.mag; B.add(M);
    add(M, slab([[-0.035, -0.020], [-0.0455, -0.099], [-0.0795, -0.099], [-0.062, -0.020]], 0.0185, 0.0012), steel);
    add(M, slab([[-0.033, -0.099], [-0.0345, -0.1085], [-0.092, -0.1085], [-0.0905, -0.099]], 0.0292, 0.0022, [], 3), polymer);
    const round = new THREE.MeshStandardMaterial({ color: 0xc8913a, metalness: 1, roughness: 0.3 });
    add(M, new THREE.CapsuleGeometry(0.0044, 0.018, 4, 14).rotateX(Math.PI / 2), round, 0, -0.0175, 0.048);
  }

  private buildFlash() {
    const tex = noiseTexture(256, (c, s) => {
      c.clearRect(0, 0, s, s); c.translate(s / 2, s / 2); c.globalCompositeOperation = 'lighter';
      const n = 9;
      for (let i = 0; i < n; i++) {
        c.save(); c.rotate((i / n) * 6.283 + Math.sin(i * 7) * 0.25);
        const L = s * (0.26 + 0.22 * Math.abs(Math.sin(i * 12.9)));
        const g = c.createLinearGradient(0, 0, L, 0); g.addColorStop(0, 'rgba(255,236,190,.95)'); g.addColorStop(0.4, 'rgba(255,170,70,.6)'); g.addColorStop(1, 'rgba(255,90,20,0)');
        c.fillStyle = g; c.beginPath(); c.moveTo(0, -s * 0.035); c.quadraticCurveTo(L * 0.5, -s * 0.05, L, 0); c.quadraticCurveTo(L * 0.5, s * 0.05, 0, s * 0.035); c.fill(); c.restore();
      }
      const r = c.createRadialGradient(0, 0, 0, 0, 0, s * 0.26); r.addColorStop(0, 'rgba(255,255,245,1)'); r.addColorStop(0.35, 'rgba(255,214,140,.8)'); r.addColorStop(1, 'rgba(255,120,30,0)');
      c.fillStyle = r; c.fillRect(-s / 2, -s / 2, s, s);
    });
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.flash.add(new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.15), m));
    const long = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.07).rotateY(Math.PI / 2), m); long.position.z = -0.05; this.flash.add(long);
    this.flash.position.set(0, 0.0175, -0.128); this.flash.visible = false;
    this.body.add(this.flash);
    this.flashLight.position.set(0, 0.05, -0.15); this.body.add(this.flashLight);
  }

  private buildCases() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xd19b45, metalness: 1, roughness: 0.25 });
    const geo = new THREE.CylinderGeometry(0.0046, 0.0046, 0.018, 14).rotateX(Math.PI / 2);
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(geo, mat); m.visible = false; this.rig.add(m); this.cases.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 }); }
  }

  /* ---------- controls ---------- */

  fire(last: boolean) {
    this.kick.v += 2.1 * (1 - this.aim * 0.35);
    this.rise.v += 3.4 * (1 - this.aim * 0.45) * (0.9 + Math.random() * 0.25);
    this.roll.v += (Math.random() - 0.42) * 2.6;
    this.slideT = 0; this.flashT = 0; this.empty = last;
    this.flash.rotation.z = Math.random() * 6.28; const s = 0.8 + Math.random() * 0.5; this.flash.scale.setScalar(s);
    const c = this.cases.find(k => k.life <= 0);
    if (c) {
      c.life = 0.9; c.m.visible = true; c.m.position.set(0.016, 0.030, -0.02).applyMatrix4(this.body.matrix);
      c.v.set(0.75 + Math.random() * 0.4, 1.0 + Math.random() * 0.5, 0.25 + Math.random() * 0.3); c.w.set(Math.random() * 30, Math.random() * 30, 8);
    }
  }
  dryFire() { this.kick.v += 0.15; }
  reload() { this.reloadT = 0; }
  cancelReload() { this.reloadT = -1; }
  setAim(on: boolean) { this.aiming = on; }
  setRaised(on: boolean) { this.raised = on; }
  setEmpty(on: boolean) { this.empty = on; }
  /** Phone rotation speed (rad/s) and how bouncy the walk is, so the gun lags and bobs. */
  setMotion(yaw: number, pitch: number, bob: number) { this.turn.x = yaw; this.turn.y = pitch; this.turn.bob = bob; }
  get aimAmount() { return this.aim; }

  setRoomLight(l: RoomLight) {
    const lum = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    const avg = (lum(l.top) + lum(l.bottom) + lum(l.left) + lum(l.right)) / 4;
    const k = 0.45 + 1.15 * Math.pow(avg, 0.8);
    const tint = (c: number[], o: THREE.Color) => { const m = Math.max(0.05, Math.max(...c)); o.setRGB(0.35 + 0.65 * c[0] / m, 0.35 + 0.65 * c[1] / m, 0.35 + 0.65 * c[2] / m); };
    const mix = 0.12, h = new THREE.Color(), g = new THREE.Color(), d = new THREE.Color();
    tint(l.top, h); tint(l.bottom, g); tint(l.top.map((v, i) => (v + l.left[i] + l.right[i]) / 3), d);
    this.hemi.color.lerp(h, mix); this.hemi.groundColor.lerp(g.multiplyScalar(0.5), mix); this.key.color.lerp(d, mix);
    this.hemi.intensity += (1.25 * k - this.hemi.intensity) * mix;
    this.key.intensity += (2.3 * k - this.key.intensity) * mix;
    this.scene.environmentIntensity += (0.75 * k - this.scene.environmentIntensity) * mix;
    const side = clamp((lum(l.right) - lum(l.left)) * 3, -1, 1);
    this.key.position.x += (side * 1.3 - 0.2 - this.key.position.x) * mix;
  }

  resize(w: number, h: number) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / h;
    // hold the horizontal size steady so the gun also fits when the phone is upright
    this.cam.fov = w >= h ? 46 : 2 * Math.atan(Math.tan(23 * Math.PI / 180) * Math.min(1.45, 1.5 * h / w / 2)) * 180 / Math.PI;
    this.cam.updateProjectionMatrix();
    this.spread = w >= h ? 1 : 0.52; // closer to the middle on an upright phone
  }

  update(dt: number) {
    dt = Math.min(dt, 0.05); this.time += dt;
    for (let i = 0; i < 2; i++) {
      const h = dt / 2;
      this.kick.step(h); this.rise.step(h); this.roll.step(h);
      this.swayX.step(h, clamp(this.turn.x * 0.016, -0.05, 0.05)); this.swayY.step(h, clamp(this.turn.y * 0.016, -0.05, 0.05));
    }
    const rl = this.reloadT >= 0 ? this.reloadT : -1;
    this.aim += ((this.aiming && rl < 0 ? 1 : 0) - this.aim) * (1 - Math.exp(-dt * 16));
    this.raise += ((this.raised ? 1 : 0) - this.raise) * (1 - Math.exp(-dt * 9));
    const a = ease(this.aim), hip = 1 - a, t = this.time, bob = this.turn.bob;

    // base pose: low right, muzzle converging on the crosshair; aiming brings the sights to the eye
    const px = 0.086 * hip * this.spread, py = -0.082 * hip - 0.0353 * a, pz = -0.375 * hip - 0.33 * a;
    const R = this.rig;
    R.position.set(
      px + Math.sin(t * 1.1) * 0.0012 * hip + Math.sin(t * 8.2) * 0.005 * bob * (0.3 + 0.7 * hip) + this.swayX.x * (0.5 + 0.5 * hip),
      py + Math.sin(t * 1.7) * 0.0016 * (0.25 + 0.75 * hip) + Math.abs(Math.sin(t * 8.2)) * 0.006 * bob * (0.3 + 0.7 * hip) + this.swayY.x * (0.5 + 0.5 * hip) - (1 - this.raise) * 0.22,
      pz + this.kick.x * 0.55,
    );
    R.rotation.set(0.045 * hip + this.rise.x * 0.75 - this.swayY.x * 1.1 - (1 - this.raise) * 0.7, 0.125 * hip * this.spread + this.swayX.x * 1.4, -0.035 * hip + this.roll.x * 0.35 - this.swayX.x * 1.2);

    // slide: back fast, home a little slower; stays back on an empty magazine
    this.slideT += dt / 0.11;
    const s = this.slideT;
    let back = s < 0.3 ? s / 0.3 : clamp(1 - (s - 0.3) / 0.7);
    if (this.empty && s >= 0.3) back = 0.92;

    // reload
    this.armL.position.set(0, 0, 0); this.armL.rotation.set(0, 0, 0); this.mag.position.set(0, 0, 0); this.mag.visible = true;
    if (rl >= 0) {
      this.reloadT += dt / (GAME.reloadMs / 1000);
      const q = this.reloadT;
      const tilt = window4(q, 0, 0.16, 0.76, 0.97);
      R.rotation.z += -0.50 * tilt; R.rotation.x += 0.30 * tilt; R.rotation.y += 0.26 * tilt;
      R.position.x -= 0.030 * tilt; R.position.y += 0.034 * tilt; R.position.z -= 0.03 * tilt;
      const drop = clamp((q - 0.14) / 0.20), insert = ease((q - 0.44) / 0.18);
      if (q < 0.42) { const d = drop * drop; this.mag.position.set(0, -0.30 * d, 0.07 * d); this.mag.visible = drop < 1; }
      else { const d = 1 - insert; this.mag.position.set(-0.05 * d, -0.22 * d, 0.06 * d); }
      const away = window4(q, 0.08, 0.36, 0.44, 0.62), d = away;
      this.armL.position.set(-0.055 * d, -0.235 * d, 0.075 * d); this.armL.rotation.set(0.15 * d, 0, 0.25 * d);
      const seat = window4(q, 0.60, 0.635, 0.64, 0.72); R.position.y += 0.010 * seat; R.rotation.x += 0.05 * seat;
      if (this.empty) { back = q < 0.78 ? 0.92 : clamp(0.92 - (q - 0.78) / 0.05); if (q > 0.84) this.empty = false; }
      const snap = window4(q, 0.79, 0.82, 0.83, 0.92); R.rotation.x += 0.045 * snap;
      if (q >= 1) { this.reloadT = -1; this.empty = false; }
    }
    this.slide.position.z = 0.034 * back;
    this.trigger.rotation.x = s < 0.5 ? 0.28 : 0;

    this.flashT += dt / 0.055;
    const f = clamp(1 - this.flashT);
    this.flash.visible = f > 0; this.flashLight.intensity = f * 0.9;

    for (const c of this.cases) if (c.life > 0) {
      c.life -= dt; c.v.y -= 6.5 * dt; c.m.position.addScaledVector(c.v, dt);
      c.m.rotation.x += c.w.x * dt; c.m.rotation.y += c.w.y * dt; c.m.visible = c.life > 0;
    }
    this.renderer.render(this.scene, this.cam);
  }
}
