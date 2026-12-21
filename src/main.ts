import './style.css';
import { type LatLon, bearingDeg, fromLocal, toLocal } from './core/geo';
import { Arena, DEFAULT_ARENA } from './game/arena';
import { PositionKalman } from './location/kalman';
import { SimulatedGps } from './location/simulator';
import { BrowserGps, type LocationSource, type PositionFix } from './location/source';

/** Etäisyys, jolla kristallin kohtaaminen alkaa (vaiheessa 4 tästä avautuu AR). */
const ENCOUNTER_M = 8;
/** Simulaation oletusaloituspiste, jos oikeaa sijaintia ei ole. */
const SIM_ORIGIN: LatLon = { lat: 60.4045, lon: 25.1053 };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $('status');
const infoEl = $('info');
const canvas = $<HTMLCanvasElement>('radar');
const ctx = canvas.getContext('2d')!;
const btnArena = $<HTMLButtonElement>('btn-arena');
const btnSource = $<HTMLButtonElement>('btn-source');

const params = new URLSearchParams(location.search);
let simMode = params.has('sim');
let source: LocationSource;
const kalman = new PositionKalman();
let raw: PositionFix | null = null;
let pos: LatLon | null = null;
let arena: Arena | null = null;
let score = 0;

function startSource(): void {
  source?.stop();
  kalman.reset();
  source = simMode
    ? new SimulatedGps(pos ?? SIM_ORIGIN)
    : new BrowserGps((msg) => (statusEl.textContent = msg));
  btnSource.textContent = simMode ? 'Vaihda: oikea GPS' : 'Vaihda: simulaatio';
  statusEl.textContent = `${source.name}: odotetaan sijaintia…`;
  source.start(onFix);
}

function onFix(fix: PositionFix): void {
  raw = fix;
  pos = kalman.update(fix, fix.accuracy, fix.t);
  statusEl.textContent = `${source.name} · tarkkuus ±${fix.accuracy.toFixed(0)} m`;
  btnArena.disabled = false;
  checkEncounter();
  draw();
}

function checkEncounter(): void {
  if (!arena || !pos) return;
  const n = arena.nearest(pos);
  if (!n) {
    infoEl.textContent = `Kaikki kristallit kerätty! Pisteet: ${score}`;
    return;
  }
  if (n.distanceM <= ENCOUNTER_M) {
    // Vaihe 4: tähän WebXR-kohtaaminen. Nyt kerätään suoraan.
    n.crystal.collected = true;
    score++;
    navigator.vibrate?.(200);
    infoEl.textContent = `Kristalli kerätty! (${score}/${arena.crystals.length})`;
    return;
  }
  const b = bearingDeg(pos, n.crystal.pos);
  infoEl.textContent = `Lähin kristalli ${n.distanceM.toFixed(0)} m, suunta ${compass(b)} · ${score}/${arena.crystals.length}`;
}

function compass(deg: number): string {
  const names = ['P', 'KO', 'I', 'KA', 'E', 'LO', 'L', 'LU'];
  return names[Math.round(deg / 45) % 8];
}

btnArena.addEventListener('click', () => {
  if (!pos) return;
  arena = new Arena(pos, { ...DEFAULT_ARENA, seed: Date.now() & 0xffff });
  score = 0;
  checkEncounter();
  draw();
});

btnSource.addEventListener('click', () => {
  simMode = !simMode;
  startSource();
});

canvas.addEventListener('pointerdown', (e) => {
  // Simulaatiossa tutkan napautus kävelyttää pelaajan sinne.
  if (!(source instanceof SimulatedGps) || !pos) return;
  const rect = canvas.getBoundingClientRect();
  const { scale, cx, cy } = view();
  const x = ((e.clientX - rect.left) * devicePixelRatio - cx) / scale;
  const y = -((e.clientY - rect.top) * devicePixelRatio - cy) / scale;
  const center = arena?.center ?? pos;
  source.walkTo(fromLocal(center, { x, y }));
});

function view() {
  const w = canvas.width;
  const h = canvas.height;
  const radius = (arena?.opts.radiusM ?? DEFAULT_ARENA.radiusM) * 1.1;
  return { scale: Math.min(w, h) / 2 / radius, cx: w / 2, cy: h / 2 };
}

function resize(): void {
  canvas.width = canvas.clientWidth * devicePixelRatio;
  canvas.height = canvas.clientHeight * devicePixelRatio;
  draw();
}

function draw(): void {
  const { scale, cx, cy } = view();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!pos) return;
  const center = arena?.center ?? pos;
  const P = (p: LatLon) => {
    const l = toLocal(center, p);
    return [cx + l.x * scale, cy - l.y * scale] as const;
  };
  if (arena) {
    ctx.strokeStyle = '#7b5cff';
    ctx.lineWidth = 2 * devicePixelRatio;
    ctx.beginPath();
    ctx.arc(cx, cy, arena.opts.radiusM * scale, 0, Math.PI * 2);
    ctx.stroke();
    for (const c of arena.crystals) {
      const [x, y] = P(c.pos);
      ctx.fillStyle = c.collected ? '#3a3a4a' : '#5ef2ff';
      diamond(x, y, 7 * devicePixelRatio);
    }
  }
  if (raw) {
    const [rx, ry] = P(raw);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.arc(rx, ry, 3 * devicePixelRatio, 0, Math.PI * 2);
    ctx.fill();
  }
  const [px, py] = P(pos);
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath();
  ctx.arc(px, py, 8 * devicePixelRatio, 0, Math.PI * 2);
  ctx.fill();
}

function diamond(x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.4);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r * 1.4);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fill();
}

window.addEventListener('resize', resize);
resize();
startSource();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}
