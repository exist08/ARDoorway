import './style.css';
import { encode } from 'uqr';
import { AIM_ZOOM, DETECT, GAME } from './config';
import { Camera } from './camera';
import { Detector, type Zone } from './detector';
import type { Gun } from './gun';
import type { Link } from './net';
import { Match } from './match';
import { Sound } from './sound';
import { floorPlan } from './plan';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const body = document.body, hud = $('hud');
const camera = new Camera($<HTMLVideoElement>('cam'));
const detector = new Detector(camera);
const sound = new Sound();
const plan = floorPlan($<HTMLCanvasElement>('plan'));

// The 3D gun (three.js and the arms model) and the networking are most of the download, so they only
// load once someone shows they want to play. The home screen stays light for phones and search engines.
let gun: Gun | undefined;
let gunReady: Promise<void> | undefined;
function loadGun() {
  gunReady ??= import('./gun').then(async ({ Gun }) => {
    const g = new Gun($<HTMLCanvasElement>('gun')); await g.load(); g.resize(innerWidth, innerHeight); gun = g;
  }).catch(e => { gunReady = undefined; throw new Error('The game didn’t finish loading. Check your connection and try again. (' + e.message + ')'); });
  return gunReady;
}
const loadLink = () => import('./net').then(m => m.Link);
for (const id of ['go', 'solo']) for (const t of ['pointerdown', 'focus']) $(id).addEventListener(t, () => { loadGun().catch(() => {}); if (id === 'go') loadLink().catch(() => {}); }, { once: true });

let match: Match | null = null;        // null while practising
let solo = false;
let ammo = GAME.magazine;
let reloadingUntil = 0;
let firing = false, aiming = false;
let lastShot = -1e9;
let waiting: { at: number }[] = [];    // shots still hoping to see someone in the next picture
let total = 0, totalAt = 0;            // damage in the current burst
let lastSeenSomeone = 0;
let hurtFlash = 0;
let wakeLock: { release(): Promise<void> } | null = null;

/* ---------- screens ---------- */

type Screen = 'home' | 'invite' | 'game' | 'over';
function show(s: Screen) {
  body.dataset.screen = s;
  if (s === 'home') plan.start(); else plan.stop();
  if (s === 'game') { camera.video.play().catch(() => {}); detector.start(); gun?.resize(innerWidth, innerHeight); } else { detector.stop(); release(); }
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = s === 'game' ? '#1f1b3d' : s === 'invite' ? '#f6d784' : '#dcd8e6';
}
let toastTimer = 0;
function toast(text: string) { const t = $('toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t.classList.remove('show'), 6000); }

/** Camera, motion, sound and the detector. Runs from a tap, because phones insist on one. */
async function prepare() {
  sound.unlock();
  await askForMotion();
  await camera.start();
  await Promise.all([detector.load(), loadGun()]);
}
async function askForMotion() {
  const D = (window as any).DeviceMotionEvent;
  try { if (D?.requestPermission && (await D.requestPermission()) !== 'granted') return; } catch { return; }
  if (D) { removeEventListener('devicemotion', onMotion); addEventListener('devicemotion', onMotion); }
}
async function goFullScreen() {
  try { wakeLock = await (navigator as any).wakeLock?.request('screen'); } catch { /* not supported */ }
  if (!matchMedia('(pointer: coarse)').matches) return;
  try { await document.documentElement.requestFullscreen?.(); await (screen.orientation as any).lock?.('landscape'); } catch { /* iPhone browsers don't allow it */ }
}

async function busy(button: HTMLButtonElement, label: string, job: () => Promise<void>) {
  const before = button.textContent; button.disabled = true; button.textContent = label;
  try { await job(); } catch (e: any) { toast(e.message); if (body.dataset.screen === 'home') camera.stop(); }
  button.disabled = false; button.textContent = before;
}

/* ---------- getting two phones together ---------- */

const joinCode = () => location.hash.slice(1).toLowerCase().replace(/[^a-z0-9]/g, '');

function homeWords() {
  const c = joinCode();
  $('go').textContent = c ? 'Join the match' : 'Start a match';
  $('pitch').textContent = c ? 'You’ve been invited to a 1v1 where this home is the map. Your camera finds the other player, and the walls are real cover.' : 'A 1v1 shooter where your home is the map. Your camera finds the other player, and your walls are real cover.';
}
addEventListener('hashchange', homeWords);

$('go').onclick = () => busy($<HTMLButtonElement>('go'), 'Getting the camera ready…', async () => {
  const code = joinCode();
  const [Link] = await Promise.all([loadLink(), prepare()]);
  const link = new Link();
  const m = wire(new Match(code ? 'guest' : 'host', link), link);
  if (code) link.join(code);
  else {
    let made: string;
    try { made = await link.host(); } catch (e) { m.leave(); match = null; throw e; }
    const url = `${location.origin}${location.pathname}#${made}`;
    $('qr').innerHTML = qr(url); $('share').onclick = () => share(url);
  }
  $('invite').classList.toggle('joined', !!code); $('share').hidden = $('begin').hidden = !!code;
  m.setReady(); show('invite'); inviteWords();
});

function wire(m: Match, link: Link) {
  match = m; solo = false; seenRound = -1; seenPhase = '';
  m.onChange = onMatch;
  m.onHurt = (hp, dmg) => { hurtFlash = Math.min(1, 0.45 + dmg / 90); sound.hurt(); navigator.vibrate?.(hp ? 60 : [90, 50, 160]); paintHealth(); };
  m.onFriendHp = hp => { if (hp === 0) { $('cross').classList.remove('on'); } };
  m.onLeft = () => { toast('The other player left.'); quit(); };
  link.onFail = why => { toast(why); quit(); };
  return m;
}
function inviteWords() {
  if (!match) return;
  const host = match.side === 'host', here = match.friendReady && !match.paused;
  $('inviteTitle').textContent = here ? 'You’re both in' : host ? 'Scan this with the other phone' : 'Joining…';
  $('inviteText').textContent = here
    ? host ? `Split up before you start. You’ll get ${GAME.firstCountdown} seconds to find cover.` : 'Split up and find a hiding place. The other player starts the match.'
    : host ? 'Use its camera app. It opens this page and joins your match.' : 'Keep both phones on the same Wi-Fi if this takes more than a few seconds.';
  $<HTMLButtonElement>('begin').disabled = !here;
}
$('begin').onclick = () => { sound.unlock(); goFullScreen(); match?.begin(); };
$('inviteBack').onclick = $('overLeave').onclick = $('leave').onclick = () => quit();
$('again').onclick = () => { match?.again(); if (match?.side === 'guest') $('overText').textContent = 'Asking for another match…'; };

async function share(url: string) {
  try { if (navigator.share) return await navigator.share({ title: 'Doorway', text: 'Join my match', url }); } catch (e: any) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Link copied. Send it to the other player.'); } catch { toast(url); }
}
function qr(text: string) {
  const q = encode(text, { border: 1, ecc: 'M' }); let d = '';
  q.data.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x} ${y}h1v1h-1z`; }));
  return `<svg viewBox="0 0 ${q.size} ${q.size}" shape-rendering="crispEdges"><path fill="#1f1b3d" d="${d}"/></svg>`;
}

function quit() {
  $<HTMLDialogElement>('pause').close?.();
  match?.leave(); match = null; solo = false; camera.stop();
  wakeLock?.release().catch(() => {}); wakeLock = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  homeWords(); show('home');
}

/* ---------- what the match is doing ---------- */

let seenRound = -1, seenPhase = '';
function onMatch() {
  const m = match; if (!m) return;
  if (m.phase === 'lobby') return inviteWords();
  const fresh = m.phase !== seenPhase || m.round !== seenRound; seenPhase = m.phase; seenRound = m.round;
  if (m.phase === 'over') {
    const won = m.last === m.side;
    $('over').classList.toggle('lost', !won); $('overTitle').textContent = won ? 'You won' : 'You lost';
    $('overText').textContent = `${m.mine} to ${m.theirs}.`;
    if (body.dataset.screen !== 'over') { $<HTMLDialogElement>('pause').close?.(); won ? sound.won() : sound.lost(); show('over'); }
    return;
  }
  if (body.dataset.screen !== 'game') { if (m.side === 'guest') goFullScreen(); hud.classList.remove('solo'); show('game'); }
  $('mine').textContent = String(m.mine); $('theirs').textContent = String(m.theirs);
  if (fresh && m.phase === 'countdown') {
    refill(); release(); total = 0; $('dmg').classList.remove('show');
    if (m.last) m.last === m.side ? sound.won() : sound.lost();
  }
  if (fresh && m.phase === 'live') sound.tick(true);
  paintHealth(); banner();
}

let tick = -1;
function banner() {
  const b = $('banner'), m = match; if (!m) return b.classList.remove('show');
  $('cross').hidden = m.phase !== 'live' || m.paused;
  const [title, sub, num] = Array.from(b.children) as HTMLElement[];
  const set = (a: string, c: string, n: string) => { if (title.textContent !== a) title.textContent = a; if (sub.textContent !== c) sub.textContent = c; if (num.textContent !== n) num.textContent = n; b.classList.add('show'); };
  if (m.paused) return set('Lost the other phone', 'Waiting for it to come back', '');
  if (m.phase !== 'countdown') return b.classList.remove('show');
  const left = Math.max(1, Math.ceil((m.endsAt - performance.now()) / 1000));
  if (left !== tick) { tick = left; if (left <= 3) sound.tick(); }
  set(!m.last ? 'Find cover' : m.last === m.side ? 'You got them' : 'They got you', !m.last ? `First to ${GAME.winsNeeded} wins` : 'Find new cover', String(left));
}

/* ---------- practice ---------- */

$('solo').onclick = () => busy($<HTMLButtonElement>('solo'), 'Getting the camera ready…', async () => {
  await prepare(); solo = true; match = null; hud.classList.add('solo'); $('banner').classList.remove('show'); $('cross').hidden = false; refill(); paintHealth();
  setBoxes(true); goFullScreen(); show('game'); hint('Point at someone and fire', 3500);
});

/* ---------- the gun ---------- */

const armed = () => body.dataset.screen === 'game' && (solo || (match?.phase === 'live' && !match.paused && match.hp > 0));

function pull() {
  const now = performance.now();
  if (!armed() || now < reloadingUntil || now - lastShot < GAME.tapGap) return;
  if (ammo <= 0) { gun?.dryFire(); sound.dry(); lastShot = now; startReload(); return; }
  lastShot = now; ammo--; paintAmmo(); gun?.fire(ammo === 0); sound.shot(); navigator.vibrate?.(18); blaze = 1;
  $('cross').classList.add('kick'); setTimeout(() => $('cross').classList.remove('kick'), 70);
  const z = detector.under(); if (z) land(z); else waiting.push({ at: now });
  if (now - lastSeenSomeone > 900) hint('No one in view', 1100);
}
/** A picture just came back: give recent shots a second chance, since the camera lags the trigger a little. */
detector.onResult = () => {
  if (detector.people.length) lastSeenSomeone = performance.now();
  const seen = detector.seenAt, z = waiting.length ? detector.under(1000) : null;
  waiting = waiting.filter(s => {
    if (seen < s.at) return performance.now() - s.at < 1500;
    if (z && seen - s.at < DETECT.lateHitMs) land(z);
    return false;
  });
  if (!$('boxes').hidden) drawBoxes();
};
function land(z: NonNullable<Zone>) {
  if (!armed()) return;
  const dmg = z === 'head' ? GAME.headDamage : GAME.bodyDamage, now = performance.now();
  total = now - totalAt < 1600 ? total + dmg : dmg; totalAt = now;
  const d = $('dmg'); d.textContent = String(total); d.className = 'show' + (z === 'head' ? ' head' : '');
  sound.hit(z === 'head'); match?.hitFriend(dmg);
}

function startReload() {
  const now = performance.now(); if (!armed() || now < reloadingUntil || ammo === GAME.magazine) return;
  reloadingUntil = now + GAME.reloadMs; gun?.reload(); sound.reload(); setAim(false);
}
function refill() { ammo = GAME.magazine; reloadingUntil = 0; waiting = []; gun?.cancelReload(); gun?.setEmpty(false); paintAmmo(); }
function setAim(on: boolean) { aiming = on && armed() && performance.now() >= reloadingUntil; gun?.setAim(aiming); $('cross').classList.toggle('aim', aiming); }
function release() { firing = false; setAim(false); document.querySelectorAll('.pad.down').forEach(p => p.classList.remove('down')); }

function pad(id: string, down: () => void, up: () => void = () => {}) {
  const b = $(id);
  b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* already gone */ } b.classList.add('down'); sound.unlock(); down(); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, () => { b.classList.remove('down'); up(); });
}
pad('fire', () => { firing = true; pull(); }, () => { firing = false; });
pad('aim', () => setAim(true), () => setAim(false));
pad('reload', startReload);
hud.addEventListener('touchstart', e => { if (!(e.target as HTMLElement).closest('#menu')) e.preventDefault(); }, { passive: false });
hud.addEventListener('contextmenu', e => e.preventDefault());

// a keyboard makes testing on a laptop bearable
addEventListener('keydown', e => {
  if (body.dataset.screen !== 'game' || $<HTMLDialogElement>('pause').open) return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { firing = true; pull(); } } else if (e.code === 'KeyR') startReload(); else if (e.key === 'Shift') setAim(true); else if (e.code === 'KeyD' && !e.repeat) setBoxes(!!$('boxes').hidden);
});
addEventListener('keyup', e => { if (e.code === 'Space') firing = false; if (e.key === 'Shift') setAim(false); });

/* ---------- drawing the screen ---------- */

$('rounds').innerHTML = '<i></i>'.repeat(GAME.magazine);
function paintAmmo() {
  $('ammo').textContent = String(ammo); Array.from($('rounds').children).forEach((r, i) => r.classList.toggle('spent', i < GAME.magazine - ammo));
  hud.classList.toggle('few', ammo <= 5);
}
function paintHealth() {
  const hp = match?.hp ?? GAME.health; $('hp').textContent = String(hp); $('hpbar').style.transform = `scaleX(${hp / GAME.health})`;
  hud.classList.toggle('low', hp <= 35); document.querySelector('.health')!.setAttribute('aria-valuenow', String(hp));
}
let hintTimer = 0;
function hint(text: string, ms: number) { const h = $('hint'); h.textContent = text; h.classList.add('show'); clearTimeout(hintTimer); hintTimer = window.setTimeout(() => h.classList.remove('show'), ms); }

function setBoxes(on: boolean) { $('boxes').hidden = $('stats').hidden = !on; $<HTMLInputElement>('optBoxes').checked = on; }
function drawBoxes() {
  const cv = $<HTMLCanvasElement>('boxes'), w = innerWidth, h = innerHeight, c = cv.getContext('2d')!;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  c.clearRect(0, 0, w, h); const side = Math.min(w, h), ox = (w - side) / 2, oy = (h - side) / 2;
  c.strokeStyle = '#ffffff40'; c.lineWidth = 1; c.strokeRect(ox + 0.5, oy + 0.5, side - 1, side - 1);
  c.font = '600 14px Archivo, sans-serif';
  for (const b of detector.people) {
    const x = ox + b.x * side, y = oy + b.y * side; c.strokeStyle = '#f6d784'; c.lineWidth = 2.5; c.strokeRect(x, y, b.w * side, b.h * side);
    c.fillStyle = '#f6d784'; c.fillText(`${Math.round(b.score * 100)}%`, x + 5, Math.max(14, y + 16));
  }
  const s = detector.stats;
  $('stats').textContent = `${s.perSecond} looks a second\n${Math.round(s.ms)} ms each\n${s.size} px, ${s.threads} ${s.threads > 1 ? 'cores' : 'core'}`;
}

$('menu').onclick = () => { release(); $<HTMLDialogElement>('pause').showModal(); $('leave').textContent = solo ? 'Stop practicing' : 'Leave the match'; document.querySelector('#pause h2')!.textContent = solo ? 'Paused' : 'Careful, the match is still on'; };
$('resume').onclick = () => $<HTMLDialogElement>('pause').close();
$('optBoxes').onchange = e => setBoxes((e.target as HTMLInputElement).checked);
$('optSound').onchange = e => { sound.on = (e.target as HTMLInputElement).checked; };

/* ---------- motion: the gun trails behind quick turns and bobs as you walk ---------- */

let bob = 0;
// Safari has long reported rotation as x, y, z where the standard says z, x, y
const safariOrder = 'GestureEvent' in window;
function onMotion(e: DeviceMotionEvent) {
  const r = e.rotationRate, a = e.acceleration, k = Math.PI / 180;
  const rx = ((safariOrder ? r?.alpha : r?.beta) ?? 0) * k, ry = ((safariOrder ? r?.beta : r?.gamma) ?? 0) * k;
  const angle = screen.orientation?.angle ?? (window as any).orientation ?? 0;
  const [yaw, pitch] = angle === 90 ? [-rx, -ry] : angle === 270 || angle === -90 ? [rx, ry] : [-ry, rx];
  const shake = a ? Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0) : 0;
  bob += (Math.min(1, Math.max(0, (shake - 0.7) / 3)) - bob) * 0.06;
  gun?.setMotion(yaw * -1, pitch * -1, bob);
}

/* ---------- every frame ---------- */

let before = performance.now(), blaze = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - before) / 1000); before = now;
  if (body.dataset.screen !== 'game') return;
  if (reloadingUntil && now >= reloadingUntil) { reloadingUntil = 0; ammo = GAME.magazine; paintAmmo(); }
  if (firing && now - lastShot > GAME.holdGap) pull();
  if (aiming && !armed()) setAim(false);
  if (!gun) return;
  gun.setRaised(solo || match?.phase === 'live'); gun.update(dt);

  const zoom = 1 + (AIM_ZOOM - 1) * gun.aimAmount; detector.zoom = zoom; camera.video.style.transform = zoom > 1.002 ? `scale(${zoom.toFixed(3)})` : '';
  $('cross').classList.toggle('on', armed() && !!detector.under(350)); $('cross').style.opacity = gun.aimAmount > 0.6 ? '.55' : '1';
  if (now - totalAt > 1300) $('dmg').classList.remove('show');

  blaze = Math.max(0, blaze - dt / 0.07); $('blaze').style.opacity = String(blaze * 0.6);
  hurtFlash = Math.max(0, hurtFlash - dt * 1.6); const missing = 1 - (match?.hp ?? GAME.health) / GAME.health;
  $('hurt').style.opacity = String(Math.min(1, missing * 0.75 + hurtFlash));
  if (match) banner();
}
detector.onLight = l => gun?.setRoomLight(l);
addEventListener('resize', () => gun?.resize(innerWidth, innerHeight));
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return release();
  // phones cut the camera off when you switch apps
  if (body.dataset.screen !== 'home' && !camera.live) try { await camera.start(); } catch (e: any) { toast(e.message); }
  if (body.dataset.screen === 'game') try { await camera.video.play(); wakeLock = await (navigator as any).wakeLock?.request('screen'); } catch { /* fine without it */ }
});

homeWords(); show('home'); requestAnimationFrame(frame);
if (joinCode()) addEventListener('load', () => setTimeout(() => { loadGun().catch(() => {}); loadLink().catch(() => {}); }, 300), { once: true });
