import './style.css';
import { type LatLon, bearingDeg, fromLocal, toLocal } from './core/geo';
import { preloadAr, runFinderView } from './ar';
import { Arena, type Crystal, DEFAULT_ARENA } from './game/arena';
import {
  type Obstacle,
  type TreeShape,
  TREE_DEFAULTS,
  blocked,
  hidingSpots,
  houseFromTaps,
  loadObstacles,
  obstaclesNear,
  saveObstacles,
} from './game/obstacles';
import { PositionKalman } from './location/kalman';
import { SimulatedGps } from './location/simulator';
import { BrowserGps, type LocationSource, type PositionFix } from './location/source';
import { TileLayer } from './map/tiles';
import { OrientationTracker } from './sensors/orientation';
import { DuelGame } from './duel/game';
import { newGameCode } from './duel/rules';
import { GameMenu } from './games/menu';
import { TABLE_GAMES } from './table/info';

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
const btnEdit = $<HTMLButtonElement>('btn-edit');
const editBar = $('edit-bar');
const mainButtons = $('main-buttons');
const btnDuel = $<HTMLButtonElement>('btn-duel');
const duelDialog = $<HTMLDialogElement>('duel-dialog');
const duelName = $<HTMLInputElement>('duel-name');
const duelCode = $<HTMLInputElement>('duel-code');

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

// Esteet (talot ja puut), joiden taakse kristallit piiloutuvat kameranäkymässä.
let obstacles: Obstacle[] = loadObstacles();
/** Kompassin korjaus, joka säilyy kameranäkymän avausten välillä. */
const calibration = { offsetDeg: 0 };
type EditTool = 'house' | TreeShape;
/** Muokkaustila: null = peli, muuten valittu työkalu (tai 'none' ennen valintaa). */
let editTool: EditTool | 'none' | null = null;
let pendingTaps: LatLon[] = [];
/** Muokkausnäkymän säde metreinä (kartta lähempänä, jotta talot erottuvat). */
const EDIT_RADIUS_M = 45;

/** Simulaation aloituspiste; ?simrand siirtää sitä satunnaisesti (useamman välilehden testaus). */
function simOrigin(): LatLon {
  if (!params.has('simrand')) return SIM_ORIGIN;
  const r = Math.random() * 60 + 20;
  const a = Math.random() * Math.PI * 2;
  return fromLocal(SIM_ORIGIN, { x: Math.cos(a) * r, y: Math.sin(a) * r });
}

function startSource(): void {
  source?.stop();
  kalman.reset();
  source = simMode
    ? new SimulatedGps(pos ?? simOrigin())
    : new BrowserGps((msg) => (statusEl.textContent = msg));
  btnSource.textContent = simMode ? 'Vaihda: oikea GPS' : 'Vaihda: simulaatio';
  statusEl.textContent = `${source.name}: odotetaan sijaintia…`;
  source.start(onFix);
}

function onFix(fix: PositionFix): void {
  raw = fix;
  pos = kalman.update(fix, fix.accuracy, fix.t);
  duel?.setPosition(pos, fix.accuracy);
  updateStatus();
  btnArena.disabled = false;
  checkEncounter();
  draw();
}

declare const __BUILD__: string;

function updateStatus(): void {
  const acc = raw ? ` · tarkkuus ±${raw.accuracy.toFixed(0)} m` : '';
  const dir =
    facing === null ? ' · suunta: ei anturia' : ` · suunta ${facing.toFixed(0)}° (${orientation.sensorName})`;
  const mp = duel?.active ? ` · ⚔ ${duel.code}: ${duel.status}, velhoja ${duel.players.size}` : '';
  statusEl.textContent = `${source.name}${acc}${dir}${mp} · v${__BUILD__}`;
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
  if ((!arena && !duel?.active) || inEncounter || editTool) return;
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
      obstacles: pos ? obstaclesNear(obstacles, pos) : [],
      calibration,
      extensions: duel?.active
        ? [new (await import('./duel/finderDuel')).DuelFinderLayer(duel)]
        : [],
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
    (arena || duel?.active) &&
    !menu.visible &&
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
  const near = obstaclesNear(obstacles, pos);
  arena = new Arena(pos, { ...DEFAULT_ARENA, seed: Date.now() & 0xffff }, (p) => blocked(near, p));
  // Jokaisen talon taakse yksi kristalli, jotta piiloutumisen näkee varmasti.
  for (const spot of hidingSpots(near, pos)) {
    if (arena.contains(spot) && !blocked(near, spot)) {
      arena.crystals.push({ id: arena.crystals.length, pos: spot, collected: false });
    }
  }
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
  if (!pos) return;
  const rect = canvas.getBoundingClientRect();
  const { scale, cx, cy } = view();
  const sx = (e.clientX - rect.left) * devicePixelRatio - cx;
  const sy = (e.clientY - rect.top) * devicePixelRatio - cy;
  // Kumotaan kartan kierto.
  const r = -mapRotation();
  const x = (sx * Math.cos(r) - sy * Math.sin(r)) / scale;
  const y = -(sx * Math.sin(r) + sy * Math.cos(r)) / scale;
  const tapped = fromLocal(mapCenter()!, { x, y });
  if (editTool) {
    onEditTap(tapped);
    return;
  }
  // Simulaatiossa tutkan napautus kävelyttää pelaajan sinne.
  if (source instanceof SimulatedGps) source.walkTo(tapped);
});

// --- Esteiden muokkaus ---

btnEdit.addEventListener('click', () => {
  if (!pos) {
    infoEl.textContent = 'Odotetaan sijaintia ennen esteiden merkitsemistä…';
    return;
  }
  editTool = 'none';
  pendingTaps = [];
  editBar.hidden = false;
  mainButtons.hidden = true;
  btnFinder.hidden = true;
  setEncounter(null);
  updateEditUi();
});

editBar.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  if (!btn || !editTool) return;
  const tool = btn.dataset.tool as EditTool | undefined;
  if (tool) {
    editTool = tool;
    pendingTaps = [];
  }
  const last = obstacles[obstacles.length - 1];
  switch (btn.dataset.act) {
    case 'taller':
    case 'lower': {
      const k = btn.dataset.act === 'taller' ? 1 : -1;
      if (last?.kind === 'house') last.eavesM = Math.max(2, last.eavesM + k);
      if (last?.kind === 'tree') last.heightM = Math.max(4, last.heightM + 2 * k);
      saveObstacles(obstacles);
      break;
    }
    case 'undo':
      if (pendingTaps.length) pendingTaps.pop();
      else obstacles.pop();
      saveObstacles(obstacles);
      break;
    case 'done':
      editTool = null;
      pendingTaps = [];
      editBar.hidden = true;
      mainButtons.hidden = false;
      btnFinder.hidden = !arena;
      checkEncounter();
      draw();
      return;
  }
  updateEditUi();
});

function onEditTap(p: LatLon): void {
  if (editTool === 'none' || !editTool) return;
  if (editTool === 'house') {
    pendingTaps.push(p);
    if (pendingTaps.length === 3) {
      const [a, b, c] = pendingTaps;
      pendingTaps = [];
      const h = houseFromTaps(a, b, c);
      if (h) obstacles.push(h);
      else infoEl.textContent = 'Talo jäi liian pieneksi, yritä uudelleen.';
    }
  } else {
    obstacles.push({ kind: 'tree', pos: p, shape: editTool, ...TREE_DEFAULTS[editTool] });
  }
  saveObstacles(obstacles);
  updateEditUi();
}

function updateEditUi(): void {
  for (const b of editBar.querySelectorAll<HTMLButtonElement>('button[data-tool]')) {
    b.classList.toggle('active', b.dataset.tool === editTool);
  }
  const last = obstacles[obstacles.length - 1];
  const lastTxt =
    last?.kind === 'house'
      ? ` Viimeisin talo: räystäs ${last.eavesM} m (▲▼ muuttaa).`
      : last?.kind === 'tree'
        ? ` Viimeisin puu: ${last.heightM} m (▲▼ muuttaa).`
        : '';
  const steps = ['Napauta talon yhtä nurkkaa.', 'Napauta saman seinän toista nurkkaa.', 'Napauta talon vastakkaista seinää.'];
  infoEl.textContent =
    editTool === 'house'
      ? `${steps[pendingTaps.length]}${lastTxt}`
      : editTool === 'spruce' || editTool === 'birch'
        ? `Napauta puun paikkaa kartalla.${lastTxt}`
        : `Merkitse kartalle talot ja isot puut, joiden taakse kristallit voivat piiloutua. Esteitä: ${obstacles.length}.`;
  draw();
}

/** Kartan keskipiste: muokatessa pelaaja, muuten pelialueen keskus. */
function mapCenter(): LatLon | null {
  return editTool ? pos : (arena?.center ?? pos);
}

/** Kartan kierto radiaaneina: muokatessa pohjoinen ylös, muuten katsesuunta ylös. */
function mapRotation(): number {
  return editTool || facing === null ? 0 : (-facing * Math.PI) / 180;
}

function view() {
  const w = canvas.width;
  const h = canvas.height;
  const radius = editTool ? EDIT_RADIUS_M : (arena?.opts.radiusM ?? DEFAULT_ARENA.radiusM) * 1.1;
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
  const center = mapCenter() ?? pos;
  // Kartta kääntyy kompassin tapaan: katsesuunta osoittaa aina ylöspäin.
  const rot = mapRotation();
  mapRot = rot;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.translate(-cx, -cy);
  // Karttatausta (OpenStreetMap), tummennettuna pelin tyyliin. Piirretään kääntövaraa varten
  // isommalle alueelle kuin canvas.
  tiles.draw(ctx, center, scale, cx, cy, Math.hypot(canvas.width, canvas.height) / 2);
  ctx.fillStyle = 'rgba(18,16,28,0.45)';
  const big = Math.hypot(canvas.width, canvas.height);
  ctx.fillRect(cx - big, cy - big, big * 2, big * 2);
  const P = (p: LatLon) => {
    const l = toLocal(center, p);
    return [cx + l.x * scale, cy - l.y * scale] as const;
  };
  drawObstacles(P, scale);
  if (arena && !editTool) {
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
  drawDuel(P);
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
  ctx.restore();

  const dpr = devicePixelRatio;
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.font = `${10 * dpr}px system-ui`;
  ctx.textAlign = 'right';
  ctx.fillText('© OpenStreetMap', canvas.width - 6 * dpr, canvas.height - 6 * dpr);
  // Pohjoisnuoli oikeassa yläkulmassa.
  const nx = canvas.width - 28 * dpr;
  const ny = 28 * dpr;
  ctx.save();
  ctx.translate(nx, ny);
  ctx.fillStyle = 'rgba(18,16,28,0.7)';
  ctx.beginPath();
  ctx.arc(0, 0, 20 * dpr, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(rot);
  ctx.fillStyle = '#ff5c5c';
  ctx.beginPath();
  ctx.moveTo(0, -15 * dpr);
  ctx.lineTo(6 * dpr, 2 * dpr);
  ctx.lineTo(-6 * dpr, 2 * dpr);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${10 * dpr}px system-ui`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // P-kirjain nuolen vastakkaiselle puolelle, aina pystyssä.
  ctx.fillText('P', nx - Math.sin(rot) * 9 * dpr, ny + Math.cos(rot) * 9 * dpr);
  ctx.textBaseline = 'alphabetic';
}

/** Kartan nykyinen kierto; kuvakkeet piirretään pystyyn kierrosta huolimatta. */
let mapRot = 0;

function drawObstacles(P: (p: LatLon) => readonly [number, number], scale: number): void {
  const dpr = devicePixelRatio;
  for (const o of obstacles) {
    if (o.kind === 'house') {
      ctx.fillStyle = 'rgba(200,190,170,0.55)';
      ctx.strokeStyle = '#e8dcc0';
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      o.corners.forEach((c, i) => {
        const [x, y] = P(c);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      const [x, y] = P(o.pos);
      ctx.fillStyle = o.shape === 'spruce' ? 'rgba(40,140,70,0.7)' : 'rgba(120,190,90,0.6)';
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3 * dpr, o.crownM * scale), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#ffd34d';
  for (const t of pendingTaps) {
    const [x, y] = P(t);
    ctx.beginPath();
    ctx.arc(x, y, 5 * dpr, 0, Math.PI * 2);
    ctx.fill();
  }
}

function diamond(x: number, y: number, r: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-mapRot);
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.4);
  ctx.lineTo(r, 0);
  ctx.lineTo(0, r * 1.4);
  ctx.lineTo(-r, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// --- Loitsukaksintaistelu (moninpeli) ---
let duel: DuelGame | null = null;
const brokerParam = params.get('broker');

function ensureDuel(name: string): DuelGame {
  if (!duel) {
    duel = new DuelGame(name, brokerParam ? brokerParam.split(',') : undefined);
    duel.onChange = () => {
      updateStatus();
      if (!inEncounter) draw();
    };
    duel.onEvent = (t) => {
      if (!inEncounter) infoEl.textContent = t;
    };
    duel.onHitMe = () => navigator.vibrate?.([120, 60, 120]);
  }
  duel.me.name = name;
  return duel;
}

function openDuelDialog(): void {
  duelName.value = localStorage.getItem('duelName') ?? '';
  duelCode.value = duel?.code || params.get('peli')?.toUpperCase() || '';
  $('duel-leave').hidden = !duel?.active;
  updateShare();
  duelDialog.showModal();
}

function updateShare(): void {
  const code = duelCode.value.trim().toUpperCase();
  $('duel-share').textContent = code
    ? `Kutsu kaveri: ${location.origin}${location.pathname}?peli=${code}`
    : 'Keksi tai luo koodi ja kerro se muille pelaajille.';
}

btnDuel.addEventListener('click', openDuelDialog);
duelCode.addEventListener('input', updateShare);
$('duel-new').addEventListener('click', () => {
  duelCode.value = newGameCode();
  updateShare();
});
$('duel-cancel').addEventListener('click', () => duelDialog.close());
$('duel-leave').addEventListener('click', () => {
  duel?.leave();
  btnDuel.textContent = '⚔ Kaksintaistelu';
  btnFinder.hidden = !arena;
  duelDialog.close();
  updateStatus();
  draw();
});
$('duel-join').addEventListener('click', () => {
  const name = duelName.value.trim() || 'Velho';
  const code = duelCode.value.trim().toUpperCase();
  if (!/^[A-Z0-9]{3,8}$/.test(code)) {
    duelCode.focus();
    return;
  }
  localStorage.setItem('duelName', name);
  const g = ensureDuel(name);
  if (pos) g.setPosition(pos, raw?.accuracy ?? 10);
  g.join(code);
  void orientation.start();
  btnDuel.textContent = `⚔ ${code}`;
  btnFinder.hidden = false;
  preloadAr();
  infoEl.textContent = 'Nosta puhelin pystyyn, tähtää vastustajaan ristikolla ja ammu loitsu!';
  duelDialog.close();
  updateStatus();
});
if (params.get('peli')) setTimeout(openDuelDialog, 300);

/** Muut pelaajat ja loitsut tutkalle. */
function drawDuel(P: (p: LatLon) => readonly [number, number]): void {
  if (!duel?.active) return;
  const dpr = devicePixelRatio;
  const now = performance.now();
  for (const sp of duel.spells) {
    const k = Math.min(1, (now - sp.start) / sp.durationMs);
    const [ax, ay] = P(sp.from);
    const [bx, by] = P(sp.to);
    ctx.strokeStyle = sp.color;
    ctx.globalAlpha = 0.6 * (1 - k);
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax + (bx - ax) * k, ay + (by - ay) * k);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const p of duel.players.values()) {
    const [x, y] = P(p.pos);
    ctx.fillStyle = p.hp > 0 ? p.color : '#555';
    ctx.beginPath();
    ctx.arc(x, y, 9 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-mapRot);
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${11 * dpr}px system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText(`${p.name} ${p.hp > 0 ? '❤' + p.hp : '💀'}`, 0, -14 * dpr);
    ctx.restore();
  }
}

// Tutkan oma ruutusilmukka: päivittää katsesuunnan, kun kameranäkymä ei ole auki.
let lastFrame = performance.now();
function radarLoop(now: number): void {
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (!inEncounter && duel?.spells.length) draw();
  if (!inEncounter && orientation.hasOrientation) {
    orientation.update(dt, 0.35, 2);
    const f = orientation.facingDeg();
    if (facing === null || Math.abs(((f - facing + 540) % 360) - 180) > 0.5) {
      facing = f;
      draw();
      updateStatus();
    }
  }
  requestAnimationFrame(radarLoop);
}
requestAnimationFrame(radarLoop);

// --- Pelivalikko ---
const menu = new GameMenu({
  orientation,
  getPos: () => pos,
  getAccuracy: () => raw?.accuracy ?? null,
  onBusy: (busy) => {
    // Pelin aikana tutka ei piirrä eikä avaa omaa kameranäkymäänsä.
    inEncounter = busy;
    appEl.classList.toggle('dimmed', busy);
    if (!busy) draw();
  },
  classics: [
    { title: 'Kristallinmetsästäjä', tagline: 'Etsi kristallit pellolta', open: () => {} },
    { title: 'Loitsukaksintaistelu', tagline: 'Moninpeli kavereille', open: openDuelDialog },
  ],
});
if (params.get('peli')) menu.hide();
else if (params.has('pallot')) menu.openBoltSheet((params.get('pallot') ?? '').toUpperCase(), '', params.has('merkit') ? Number(params.get('merkit')) : undefined);
else if (params.has('hyokkaa')) menu.openRaidSheet(params.get('hyokkaa') ?? '');
else if (params.has('puolusta')) void menu.openHomeSheet('liesi', '', true);
else if (params.has('koti')) void menu.openHomeSheet(params.get('koti') ?? '');
else if (params.has('seinat')) void menu.openRoomSheet();
else if (params.has('poyta')) void menu.openTableSheet(TABLE_GAMES.find((g) => g.id === params.get('poyta')) ?? TABLE_GAMES[0]);
$('btn-menu').addEventListener('click', () => menu.show());

window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(canvas);
resize();
startSource();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}
