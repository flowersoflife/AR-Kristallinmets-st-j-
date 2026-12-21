import './style.css';
import { type LatLon, bearingDeg, fromLocal, toLocal } from './core/geo';
import { type ArMode, detectArMode, preloadAr, runEncounter, runFinderView } from './ar';
import { Arena, type Crystal, DEFAULT_ARENA } from './game/arena';
import { PositionKalman } from './location/kalman';
import { SimulatedGps } from './location/simulator';
import { BrowserGps, type LocationSource, type PositionFix } from './location/source';

/** Etäisyys, jolla kristallin AR-kohtaaminen avautuu. */
const ENCOUNTER_M = 8;
/** Kohtaamisnappi katoaa vasta tätä kauempana, ettei GPS:n heilunta vilkuta sitä. */
const ENCOUNTER_EXIT_M = 12;
/** Simulaation oletusaloituspiste, jos oikeaa sijaintia ei ole. */
const SIM_ORIGIN: LatLon = { lat: 60.4045, lon: 25.1053 };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $('status');
const infoEl = $('info');
const canvas = $<HTMLCanvasElement>('radar');
const ctx = canvas.getContext('2d')!;
const btnArena = $<HTMLButtonElement>('btn-arena');
const btnSource = $<HTMLButtonElement>('btn-source');
const btnEncounter = $<HTMLButtonElement>('btn-encounter');
const btnFinder = $<HTMLButtonElement>('btn-finder');

const params = new URLSearchParams(location.search);
let simMode = params.has('sim');
let source: LocationSource;
const kalman = new PositionKalman();
let raw: PositionFix | null = null;
let pos: LatLon | null = null;
let arena: Arena | null = null;
let score = 0;
let arMode: ArMode = 'fallback';
let encounterTarget: Crystal | null = null;
let inEncounter = false;
void detectArMode().then((m) => (arMode = m));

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
  if (!arena || !pos || inEncounter) return;
  const n = arena.nearest(pos);
  if (!n) {
    setEncounter(null);
    infoEl.textContent = `Kaikki kristallit kerätty! Pisteet: ${score}`;
    return;
  }
  const limit = encounterTarget === n.crystal ? ENCOUNTER_EXIT_M : ENCOUNTER_M;
  if (n.distanceM <= limit) {
    if (encounterTarget !== n.crystal) navigator.vibrate?.(200);
    setEncounter(n.crystal);
    infoEl.textContent = `Kristalli on lähellä! Avaa AR ja etsi se. · ${score}/${arena.crystals.length}`;
    return;
  }
  setEncounter(null);
  const b = bearingDeg(pos, n.crystal.pos);
  infoEl.textContent = `Lähin kristalli ${n.distanceM.toFixed(0)} m, suunta ${compass(b)} · ${score}/${arena.crystals.length}`;
}

function setEncounter(c: Crystal | null): void {
  encounterTarget = c;
  btnEncounter.hidden = !c;
}

async function startEncounter(): Promise<void> {
  const target = encounterTarget;
  if (!target || !arena || inEncounter) return;
  inEncounter = true;
  btnEncounter.disabled = true;
  try {
    if (await runEncounter(arMode)) {
      target.collected = true;
      score++;
      setEncounter(null);
    }
  } catch (e) {
    statusEl.textContent = `AR-virhe: ${(e as Error).message}`;
  } finally {
    inEncounter = false;
    btnEncounter.disabled = false;
    checkEncounter();
    draw();
  }
}

btnEncounter.addEventListener('click', () => void startEncounter());

btnFinder.addEventListener('click', async () => {
  if (!arena || inEncounter) return;
  inEncounter = true;
  let result: 'closed' | 'encounter' = 'closed';
  try {
    result = await runFinderView({
      getPos: () => pos,
      getTargets: () => arena?.crystals ?? [],
      encounterM: ENCOUNTER_M,
    });
  } catch (e) {
    statusEl.textContent = `Kameravirhe: ${(e as Error).message}`;
  } finally {
    inEncounter = false;
    checkEncounter();
    draw();
  }
  if (result === 'encounter') void startEncounter();
});

function compass(deg: number): string {
  const names = ['P', 'KO', 'I', 'KA', 'E', 'LO', 'L', 'LU'];
  return names[Math.round(deg / 45) % 8];
}

btnArena.addEventListener('click', () => {
  if (!pos) return;
  arena = new Arena(pos, { ...DEFAULT_ARENA, seed: Date.now() & 0xffff });
  score = 0;
  setEncounter(null);
  btnFinder.hidden = false;
  preloadAr(arMode);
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
      ctx.fillStyle = c.collected ? '#3a3a4a' : c === encounterTarget ? '#ffffff' : '#5ef2ff';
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
new ResizeObserver(resize).observe(canvas);
resize();
startSource();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}
