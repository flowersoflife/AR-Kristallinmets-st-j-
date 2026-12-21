import './style.css';
import { type LatLon, bearingDeg, fromLocal, toLocal } from './core/geo';
import { preloadAr, runFinderView } from './ar';
import { Arena, type Crystal, DEFAULT_ARENA } from './game/arena';
import { PositionKalman } from './location/kalman';
import { SimulatedGps } from './location/simulator';
import { BrowserGps, type LocationSource, type PositionFix } from './location/source';
import { TileLayer } from './map/tiles';
import { OrientationTracker } from './sensors/orientation';

/** Etäisyys, jolla kristallin voi kerätä. */
const COLLECT_M = 10;
/** Keräysnappi katoaa vasta tätä kauempana, ettei GPS:n heilunta vilkuta sitä. */
const COLLECT_EXIT_M = 14;
/** Simulaation oletusaloituspiste, jos oikeaa sijaintia ei ole. */
const SIM_ORIGIN: LatLon = { lat: 60.4045, lon: 25.1053 };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const appEl = $('app');
const statusEl = $('status');
const infoEl = $('info');
const canvas = $<HTMLCanvasElement>('radar');
const ctx = canvas.getContext('2d')!;
const btnArena = $<HTMLButtonElement>('btn-arena');
const btnSource = $<HTMLButtonElement>('btn-source');
const btnCollect = $<HTMLButtonElement>('btn-collect');
const btnFinder = $<HTMLButtonElement>('btn-finder');

const params = new URLSearchParams(location.search);
let simMode = params.has('sim');
let source: LocationSource;
const kalman = new PositionKalman();
let raw: PositionFix | null = null;
let pos: LatLon | null = null;
let arena: Arena | null = null;
let score = 0;
let encounterTarget: Crystal | null = null;
let inEncounter = false;
const tiles = new TileLayer(() => draw());
/** Yhteinen asentoseuraaja tutkalle ja kameranäkymälle. */
const orientation = new OrientationTracker(true);
void orientation.start();
let facing: number | null = null;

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
  const limit = encounterTarget === n.crystal ? COLLECT_EXIT_M : COLLECT_M;
  if (n.distanceM <= limit) {
    if (encounterTarget !== n.crystal) navigator.vibrate?.(200);
    setEncounter(n.crystal);
    infoEl.textContent = `Kristalli on lähellä! · ${score}/${arena.crystals.length}`;
    return;
  }
  setEncounter(null);
  const b = bearingDeg(pos, n.crystal.pos);
  infoEl.textContent = `Lähin kristalli ${n.distanceM.toFixed(0)} m, suunta ${compass(b)} · ${score}/${arena.crystals.length} · nosta puhelin pystyyn etsiäksesi kameralla`;
}

function setEncounter(c: Crystal | null): void {
  encounterTarget = c;
  btnCollect.hidden = !c;
}

btnCollect.addEventListener('click', () => {
  const c = encounterTarget;
  if (!c || c.collected) return;
  c.collected = true;
  score++;
  navigator.vibrate?.([60, 40, 160]);
  setEncounter(null);
  checkEncounter();
  draw();
});

/** Automaattinen kameranäkymä sallitaan vasta, kun puhelin on käynyt vaakatasossa. */
let autoFinderArmed = true;

async function openFinder(): Promise<void> {
  if (!arena || inEncounter) return;
  inEncounter = true;
  autoFinderArmed = false;
  appEl.classList.add('dimmed');
  let result: 'closed' | 'flat' = 'closed';
  try {
    result = await runFinderView({
      getPos: () => pos,
      getTargets: () => arena?.crystals ?? [],
      encounterM: COLLECT_EXIT_M,
      closeWhenFlat: true,
      orientation,
      onCollect: (id) => {
        const c = arena?.crystals.find((x) => x.id === id);
        if (c && !c.collected) {
          c.collected = true;
          score++;
        }
      },
    });
  } catch (e) {
    statusEl.textContent = `Kameravirhe: ${(e as Error).message}`;
  } finally {
    inEncounter = false;
    appEl.classList.remove('dimmed');
    if (result === 'flat') autoFinderArmed = true;
    checkEncounter();
    draw();
  }
}

btnFinder.addEventListener('click', () => void openFinder());

// Kallistus: pystyasento avaa kameranäkymän, vaaka-asento palauttaa tutkaan (finder sulkee itse).
const UPRIGHT_BETA = 60;
const FLAT_BETA = 30;
const UPRIGHT_HOLD_MS = 500;
let uprightSince = 0;
window.addEventListener('deviceorientation', (e) => {
  if (e.beta === null) return;
  const beta = Math.abs(e.beta);
  if (beta < FLAT_BETA) autoFinderArmed = true;
  if (beta > UPRIGHT_BETA) uprightSince ||= performance.now();
  else uprightSince = 0;
  if (
    uprightSince &&
    performance.now() - uprightSince > UPRIGHT_HOLD_MS &&
    autoFinderArmed &&
    arena &&
    !inEncounter
  ) {
    uprightSince = 0;
    void openFinder();
  }
});

function compass(deg: number): string {
  const names = ['P', 'KO', 'I', 'KA', 'E', 'LO', 'L', 'LU'];
  return names[Math.round(deg / 45) % 8];
}

btnArena.addEventListener('click', () => {
  if (!pos) return;
  const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  void DOE.requestPermission?.().catch(() => {});
  void orientation.start();
  arena = new Arena(pos, { ...DEFAULT_ARENA, seed: Date.now() & 0xffff });
  score = 0;
  setEncounter(null);
  btnFinder.hidden = false;
  preloadAr();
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
  // Karttatausta (OpenStreetMap), tummennettuna pelin tyyliin.
  tiles.draw(ctx, center, scale, cx, cy);
  ctx.fillStyle = 'rgba(18,16,28,0.45)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.font = `${10 * devicePixelRatio}px system-ui`;
  ctx.textAlign = 'right';
  ctx.fillText('© OpenStreetMap', canvas.width - 6 * devicePixelRatio, canvas.height - 6 * devicePixelRatio);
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
  if (facing !== null) {
    // Katsesuunta: 60° levyinen keila, joka kääntyy puhelimen mukana.
    const a = ((facing - 90) * Math.PI) / 180;
    const r = 70 * devicePixelRatio;
    const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
    grad.addColorStop(0, 'rgba(255,211,77,0.65)');
    grad.addColorStop(1, 'rgba(255,211,77,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, r, a - Math.PI / 6, a + Math.PI / 6);
    ctx.closePath();
    ctx.fill();
  }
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

// Tutkan oma ruutusilmukka: päivittää katsesuunnan, kun kameranäkymä ei ole auki.
let lastFrame = performance.now();
function radarLoop(now: number): void {
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (!inEncounter && orientation.hasOrientation) {
    orientation.update(dt, 0.35, 2);
    const f = orientation.facingDeg();
    if (facing === null || Math.abs(((f - facing + 540) % 360) - 180) > 0.5) {
      facing = f;
      draw();
    }
  }
  requestAnimationFrame(radarLoop);
}
requestAnimationFrame(radarLoop);

window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(canvas);
resize();
startSource();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}
