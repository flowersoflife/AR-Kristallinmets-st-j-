import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { WallWorks, wallPaint } from '../engine/breach';
import { Fig, bursts } from '../engine/fx';
import { Outside } from '../engine/outside';
import { Coach, SEEN, seeded } from '../engine/play';
import { Puppet, Rig } from '../engine/puppet';
import type { Paint } from '../engine/skin';
import { MOODS, type Ray, type Touch } from '../engine/stage';
import { type Ball, type Block, G, MAT, Yard, loadPhysics, physics } from '../engine/yard';
import { type Ctx, type GameDef, type Outcome, type Run, points } from '../kit';
import type { Home, Platform, RoomHit } from '../scan/home';
import { type Fort, type FortId, fort } from './linnat';

type Ammo = 'lumi' | 'jarkale' | 'pommi' | 'tuli';
const AMMO: Record<Ammo, { name: string; pic: string; model: string; r: number; density: number; trail: string; tint: string }> = {
  lumi: { name: 'Lumi', pic: 'lumipallo', model: 'lumipallo', r: 0.52, density: 4.4, trail: '#ffffff', tint: '#ffffff' },
  jarkale: { name: 'Kivi', pic: 'jarkale', model: 'jarkale', r: 0.74, density: 7.5, trail: '#cbbba4', tint: '#ffffff' },
  pommi: { name: 'Pommi', pic: 'pommi', model: 'pommi', r: 0.5, density: 3, trail: '#6d6470', tint: '#ffffff' },
  tuli: { name: 'Tuli', pic: 'tuli', model: 'tulipallo', r: 0.5, density: 2.4, trail: '#ff9a3a', tint: '#ffffff' },
};
const KINDS = Object.keys(AMMO) as Ammo[];
/** Laukauksen nousukulmat: suora iskee kovaa, kaari ylittää muurit. */
const ELEV = { suora: (17 * Math.PI) / 180, kaari: (50 * Math.PI) / 180 };
type Bow = keyof typeof ELEV;
const VMIN = 0.7;
const VMAX = 3.7;
/** Ammuksen paksuus huonekaluja vasten (m) ja pisin järkevä matka linnojen välillä. */
const THICK = 0.034;
const FAR = 3.4;
/** Kierros, josta alkaen pommeja jaetaan lisää. */
const RUSH = 13;
const CALM: P3 = { x: 0, y: 0, z: 0 };

interface Foe {
  name: string;
  /** Omistusmuoto: "Hötön katapultti". */
  gen: string;
  model: string;
  color: string;
  fort: FortId;
  /** Tähtäysvirhe radiaaneina. */
  err: number;
  /** Kuinka usein vastustaja keksii parhaan siirron (0–1). */
  wit: number;
  ammo?: Partial<Record<Ammo, number>>;
  mason?: number;
}
interface LevelInfo {
  name: string;
  goal: string;
  foes: Foe[];
  mine: FortId;
  ammo: Partial<Record<Ammo, number>>;
  mason: number;
  wind: number;
  outpost: boolean;
  gift: boolean;
  /** Kuinka suuri osa lentoradasta näkyy tähdätessä. */
  aim: number;
  par: number;
  tip?: [string, string];
}
const RED = '#e8432f';
const HOTO: Foe = { name: 'Hötö', gen: 'Hötön', model: 'hiisi', color: '#5fb03a', fort: 'mokki', err: 0.15, wit: 0.35 };
const HYHMA: Foe = { name: 'Hyhmä', gen: 'Hyhmän', model: 'halla', color: '#4fb0ff', fort: 'jaalinna', err: 0.12, wit: 0.5 };
const LEVELS: LevelInfo[] = [
  { name: 'Ensilaukaus', goal: 'Riko hiiden kristallit ennen kuin omasi särkyvät', foes: [HOTO], mine: 'kivilinna', ammo: {}, mason: 0, wind: 0, outpost: false, gift: false, aim: 1, par: 5 },
  { name: 'Jäälinna', goal: 'Hallan muurit ovat liukkaat ja hauraat', foes: [HYHMA], mine: 'kivilinna', ammo: { jarkale: 2 }, mason: 0, wind: 0.08, outpost: false, gift: false, aim: 0.8, par: 7, tip: ['Kivi on raskas ja murtaa muurin kerralla. Niitä on vain kaksi.', 'jarkale'] },
  {
    name: 'Kaksoistornit', goal: 'Katkaise tukipylväät, niin torni kaatuu', foes: [{ name: 'Köysi', gen: 'Köyden', model: 'kiipija', color: '#a562e8', fort: 'tornit', err: 0.1, wit: 0.6, ammo: { jarkale: 1 }, mason: 1 }],
    mine: 'kivilinna', ammo: { jarkale: 2, pommi: 2 }, mason: 1, wind: 0.14, outpost: true, gift: false, aim: 0.62, par: 8, tip: ['Sinulla on nyt kaksi katapulttia. Napauta sitä, jolla haluat ampua.', 'heitin'],
  },
  {
    name: 'Vuorenpeikko', goal: 'Kivitemppeliin tarvitaan raskaat aseet', foes: [{ name: 'Murikka', gen: 'Murikan', model: 'peikko', color: '#d9963a', fort: 'temppeli', err: 0.1, wit: 0.6, ammo: { jarkale: 2 }, mason: 1 }],
    mine: 'suurlinna', ammo: { jarkale: 2, pommi: 2, tuli: 1 }, mason: 2, wind: 0.2, outpost: true, gift: true, aim: 0.55, par: 9, tip: ['Osu kuumailmapalloon, niin saat siinä riippuvan ammuksen.', 'pallo'],
  },
  {
    name: 'Kaksi rintamaa', goal: 'Hötö ja Hyhmä hyökkäävät yhdessä', foes: [{ ...HOTO, fort: 'mokki2', err: 0.1, wit: 0.6, ammo: { tuli: 1 } }, { ...HYHMA, err: 0.095, wit: 0.7, ammo: { jarkale: 1 } }],
    mine: 'suurlinna', ammo: { jarkale: 2, pommi: 2, tuli: 2 }, mason: 2, wind: 0.2, outpost: true, gift: true, aim: 0.5, par: 11,
  },
  {
    name: 'Peikkokuningas', goal: 'Viisi kristallia ja tarkka tykkimies', foes: [{ name: 'Kuningas', gen: 'Kuninkaan', model: 'peikko', color: '#c23a6a', fort: 'kuningas', err: 0.075, wit: 0.85, ammo: { jarkale: 2, pommi: 1, tuli: 1 }, mason: 2 }],
    mine: 'suurlinna', ammo: { jarkale: 3, pommi: 3, tuli: 2 }, mason: 3, wind: 0.26, outpost: true, gift: true, aim: 0.45, par: 12,
  },
];
const DUO: LevelInfo = {
  name: 'Kaksintaistelu', goal: 'Ampukaa vuorotellen ja antakaa puhelin toiselle', foes: [{ name: 'Sininen', gen: 'Sinisen', model: 'tytto', color: '#3f8ff0', fort: 'suurlinna', err: 0, wit: 0 }],
  mine: 'suurlinna', ammo: { jarkale: 2, pommi: 2, tuli: 2 }, mason: 2, wind: 0.16, outpost: true, gift: true, aim: 0.6, par: 99,
};

// ---- Paikat linnoille ----
interface Seat extends P3 {
  yaw: number;
  u: number;
  platform: Platform | null;
  kind: 'thing' | 'floor' | 'isle';
}
const SIZES = [0.06, 0.056, 0.052, 0.048, 0.044, 0.04, 0.036, 0.033];
const PLACE: Record<string, string> = { floor: 'Lattia', low: 'Koroke', seat: 'Matala pinta', table: 'Pöytätaso', shelf: 'Hylly', high: 'Korkea taso', isle: 'Taivassaari' };

/** Mahtuuko linna pinnalle tässä asennossa ja onko sen yllä tilaa. */
function fits(home: Home, pl: Platform, x: number, z: number, yaw: number, rx: number, rz: number, h: number): boolean {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const nx = Math.ceil((2 * rx) / 0.07);
  const nz = Math.ceil((2 * rz) / 0.07);
  for (let i = 0; i <= nx; i++)
    for (let k = 0; k <= nz; k++) {
      const a = -rx + (2 * rx * i) / nx;
      const b = -rz + (2 * rz * k) / nz;
      const px = x + a * c + b * s;
      const pz = z - a * s + b * c;
      if (home.platformAt(px, pz, pl.y + 0.03, 0.05) !== pl) return false;
      if ((i % 2 === 0 || i === nx) && (k % 2 === 0 || k === nz)) for (let y = 0.1; y < h; y += 0.1) if (home.isSolid(px, pl.y + y, pz)) return false;
    }
  return true;
}
function findSeats(home: Home, f: Fort): Seat[] {
  const yaws: number[] = [];
  for (let i = 0; i < home.walls; i++) {
    const n = home.wallNormal(i);
    const a = Math.atan2(n.x, n.z);
    if (home.wallLength(i) > 0.5 && !yaws.some((b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.15)) yaws.push(a);
  }
  const out: Seat[] = [];
  const top = Math.min(SEEN - 0.12, home.height - 0.6);
  for (const pl of home.platforms) {
    if (pl.y > top) continue;
    const floor = pl.kind === 'floor';
    const step = floor ? 4 : pl.cells.length > 400 ? 3 : 2;
    const list: (Seat & { score: number })[] = [];
    for (const c of pl.cells) {
      if ((c % home.nx) % step || Math.floor(c / home.nx) % step) continue;
      if (floor && home.clear[c] < 0.16) continue;
      const p = home.at(c);
      let best: (Seat & { score: number }) | null = null;
      for (const yaw of yaws) {
        const face = (-p.x * Math.sin(yaw) - p.z * Math.cos(yaw)) / (Math.hypot(p.x, p.z) + 0.4);
        for (const u of SIZES) {
          const score = u * 20 + face * 0.12;
          if (best && score <= best.score) break;
          if (!fits(home, pl, p.x, p.z, yaw, f.hx * u, f.hz * u, f.h * u)) continue;
          best = { x: p.x, y: pl.y, z: p.z, yaw, u, platform: pl, kind: floor ? 'floor' : 'thing', score };
          break;
        }
      }
      if (best) list.push(best);
    }
    // Lattialla linna saa olla reunalla, jotta keskelle jää tilaa kävellä.
    list.sort((a, b) => b.score - a.score + (floor ? (Math.min(1.8, Math.hypot(b.x, b.z)) - Math.min(1.8, Math.hypot(a.x, a.z))) * 0.12 : 0));
    let n = 0;
    for (const s of list) {
      if (n >= (floor ? 3 : 2)) break;
      if (out.some((q) => Math.hypot(q.x - s.x, (q.y - s.y) * 0.7, q.z - s.z) < 0.85)) continue;
      out.push(s);
      n++;
    }
  }
  // Leijuva saari on aina yksi vaihtoehto ja pelastaa tyhjän huoneen.
  const want = Math.max(1, 4 - out.length);
  const r = Math.hypot(f.hx, f.hz) * 0.046;
  const open = home.floor.cells.filter((c) => home.clear[c] > r + 0.12).sort((a, b) => home.clear[b] - home.clear[a]);
  let n = 0;
  for (let i = 0; i < open.length && n < want; i += 11) {
    const p = home.at(open[i]);
    const y = Math.min(home.height - 1.1, [1.05, 0.75, 1.3][n % 3]);
    if (out.some((q) => Math.hypot(q.x - p.x, (q.y - y) * 0.6, q.z - p.z) < 0.95)) continue;
    out.push({ x: p.x, y, z: p.z, yaw: Math.atan2(-p.x, -p.z), u: 0.046, platform: null, kind: 'isle' });
    n++;
  }
  return out;
}

/** Nopeus, jolla kulmassa el lähtevä ammus osuu maaliin (tuuli korjattuna). */
function throwAt(p: P3, to: P3, el: number, w: P3, out = new THREE.Vector3()): THREE.Vector3 | null {
  let tx = to.x;
  let tz = to.z;
  for (let k = 0; k < 5; k++) {
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = Math.hypot(dx, dz);
    const den = d * Math.tan(el) - (to.y - p.y);
    if (den < 0.01 || d < 0.05) return null;
    const v = Math.sqrt((G * d * d) / (2 * Math.cos(el) ** 2 * den));
    if (v > VMAX || v < VMIN) return null;
    const t = d / (v * Math.cos(el));
    out.set((dx / d) * v * Math.cos(el), v * Math.sin(el), (dz / d) * v * Math.cos(el));
    tx = to.x - 0.5 * w.x * t * t;
    tz = to.z - 0.5 * w.z * t * t;
  }
  return out;
}
/** Pääseekö ammus paikasta toiseen osumatta huonekaluihin, seiniin tai kattoon. */
function lane(home: Home, p: P3, to: P3): boolean {
  const b = new THREE.Vector3();
  for (const el of [ELEV.kaari, ELEV.suora]) {
    const v = throwAt(p, to, el, CALM);
    if (!v) continue;
    const step = 0.045 / v.length();
    let ok = true;
    for (let t = step; ok && t < 5; t += step) {
      Yard.at(p, v, CALM, t, b);
      if (Math.hypot(b.x - to.x, b.z - to.z) < 0.16) break;
      ok = !home.tight(b, THICK);
    }
    if (ok) return true;
  }
  return false;
}
/** Mahtuuko katapultti tähän: tilaa ampujalle ja varrelle. */
const roomy = (home: Home, x: number, y: number, z: number, r: number): boolean =>
  home.inside({ x: x + 0.13, z }) && home.inside({ x: x - 0.13, z }) && home.inside({ x, z: z + 0.13 }) && home.inside({ x, z: z - 0.13 }) &&
  [0.06, 0.16, 0.26].every((h) => [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].every(([a, b]) => !home.isSolid(x + a, y + h, z + b)));

type Post = P3 & { isle: boolean; clear: boolean };
/**
 * Katapultin paikka linnan vieressä: pinnalla, jos siltä pääsee ampumaan, muuten pienellä saarella linnan sivulla tai
 * yläpuolella. clear = lentorata vastustajan linnaan on vapaa. ok = muut ehdot paikalle.
 */
function post(home: Home, seat: Seat, f: Fort, u: number, foe: Seat, ok: (p: P3) => boolean = () => true): Post {
  const to = Math.atan2(foe.x - seat.x, foe.z - seat.z);
  // Sekä linnan yläosaan että alimpiin kristalleihin pitää päästä.
  const open = (x: number, y: number, z: number) => [3, 1].every((h) => lane(home, { x, y: y + 0.12, z }, { x: foe.x, y: foe.y + h * u, z: foe.z }));
  const [rx, rz] = [f.hx * u, f.hz * u];
  const spots = [90, -90, 65, -65, 115, -115, 40, -40, 145, -145, 0, 180].map((d) => {
    const a = to + (d * Math.PI) / 180;
    const l = a - seat.yaw;
    return { x: Math.sin(a), z: Math.cos(a), e: Math.min(rx / Math.max(1e-3, Math.abs(Math.sin(l))), rz / Math.max(1e-3, Math.abs(Math.cos(l)))) };
  });
  let at: Post | null = null;
  for (const air of [false, true]) for (const more of air ? [0.09, 0.13, 0.24] : [0.09, 0.13]) for (const q of spots) {
    const x = seat.x + q.x * (q.e + more);
    const z = seat.z + q.z * (q.e + more);
    const y = seat.y + (air ? 0.02 : 0);
    if (!air && (seat.kind === 'isle' || ![[0, 0], [0.055, 0], [-0.055, 0], [0, 0.055], [0, -0.055]].every(([a, b]) => home.platformAt(x + a, z + b, seat.y + 0.03, 0.05) === seat.platform))) continue;
    if (!roomy(home, x, y, z, 0.06) || !ok({ x, y, z })) continue;
    const clear = open(x, y, z);
    if (clear) return { x, y, z, isle: air, clear };
    at ??= { x, y, z, isle: air, clear };
  }
  const y = seat.y + f.h * u + 0.12;
  const clear = roomy(home, seat.x, y, seat.z, 0.06) && ok({ x: seat.x, y, z: seat.z }) && open(seat.x, y, seat.z);
  return clear || !at ? { x: seat.x, y, z: seat.z, isle: true, clear } : at;
}

// ---- Huoneen maalaus: seinien reiät, noki, lumiroiskeet ja linnojen pihat ----
const MARKS = 16;
const SIDES = 3;
const yardUniforms = {
  uMarks: { value: Array.from({ length: MARKS }, () => new THREE.Vector4(0, -9, 0, 0)) },
  uYard: { value: Array.from({ length: SIDES }, () => new THREE.Vector4(0, -9, 0, 0)) },
  uYardC: { value: Array.from({ length: SIDES }, () => new THREE.Color(0, 0, 0)) },
};
const warPaint: Paint = {
  uniforms: { ...wallPaint.uniforms, ...yardUniforms },
  glsl: /* glsl */ `${wallPaint.glsl.replace('void paint(', 'void wallPart(')}
uniform vec4 uMarks[${MARKS}];
uniform vec4 uYard[${SIDES}];
uniform vec3 uYardC[${SIDES}];
void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){
  wallPart(p, n, kind, wuv, add, dark);
  if (n.y > 0.5) for (int i = 0; i < ${SIDES}; i++) {
    float R = uYard[i].w;
    if (R <= 0.0 || abs(p.y - uYard[i].y) > 0.07) continue;
    float d = distance(p.xz, uYard[i].xz);
    if (d > R * 1.25) continue;
    // Lumipiha: epätasainen reuna, sisällä joukkueen värinen katkoviiva.
    float e = 1.0 - (d + (n3(p * 21.0) - 0.5) * 0.3 * R) / R;
    float ins = smoothstep(0.0, 0.06, e);
    float sp = n3(p * 55.0);
    vec3 c = vec3(0.84, 0.91, 1.0) * (0.66 - 0.18 * uDark + 0.12 * sp) * (1.0 - 0.5 * gShade) + gLit * 0.5;
    c += step(0.95, h13(floor(p * 300.0))) * 0.1;
    add = mix(add, c, ins * 0.96);
    dark = 1.0 - (1.0 - dark) * (1.0 - ins * 0.96);
    float ang = atan(p.z - uYard[i].z, p.x - uYard[i].x);
    float dash = smoothstep(0.30, 0.24, abs(fract(ang * 28.0 / 6.2832) - 0.5));
    float line = smoothstep(0.022, 0.012, abs(d / R - 0.84)) * dash;
    add = mix(add, uYardC[i] * (0.75 + 0.6 * gLit), line);
  }
  for (int i = 0; i < ${MARKS}; i++) {
    float w = uMarks[i].w;
    if (w == 0.0) continue;
    vec3 q = p - uMarks[i].xyz;
    float d = length(q), r = abs(w);
    if (d > r * 1.7) continue;
    vec3 u = q / max(d, 0.001);
    float ray = n3(u * 4.5 + float(i) * 7.0) * 0.6 + n3(u * 13.0 + float(i) * 3.0) * 0.4;
    float k = d / r + (ray - 0.5) * 1.1;
    if (w > 0.0) {
      float a = smoothstep(1.15, 0.15, k) * 0.86;
      add = mix(add, vec3(0.014, 0.011, 0.016), a);
      dark = max(dark, a);
    } else {
      float a = smoothstep(1.0, 0.8, k) * smoothstep(1.6, 1.0, d / r);
      vec3 c = vec3(0.84, 0.91, 1.0) * (0.7 - 0.18 * uDark + 0.14 * n3(p * 70.0) - 0.16 * smoothstep(0.55, 1.0, k)) * (1.0 - 0.5 * gShade) + gLit * 0.45;
      add = mix(add, c, a * 0.95);
      dark = max(dark, a * 0.95);
    }
  }
}`,
};

// ---- Pelin osat ----
interface Engine {
  rig: Rig;
  gunner: Puppet;
  isle: Rig | null;
  at: P3;
  yaw: number;
  want: number;
  /** Viritys 0–1; laukauksen jälkeen varsi heilahtaa eteen. */
  cock: number;
  swing: number;
  /** Vuorot, joiden ajan katapultti on rikki. */
  out: number;
  main: boolean;
  load: number;
}
interface Side {
  id: number;
  name: string;
  gen: string;
  model: string;
  color: string;
  human: boolean;
  foe: Foe | null;
  fort: Fort;
  seat: Seat;
  blocks: Block[];
  gems: number;
  total: number;
  engines: Engine[];
  ammo: Record<Ammo, number>;
  mason: number;
  err: number;
  flag: Rig;
  isle: Rig | null;
  shots: number;
}
interface Shot {
  ball: Ball | null;
  kind: Ammo;
  side: Side;
  toy: number;
  base: THREE.Matrix4;
  t: number;
  hitT: number;
  slowT: number;
  path: THREE.Vector3[];
}
interface Plan {
  e: Engine;
  v: THREE.Vector3;
  score: number;
  kind: Ammo;
  gem: Block;
}
type Phase = 'place' | 'rise' | 'aim' | 'fire' | 'fly' | 'mend' | 'over';

const V0 = new THREE.Vector3();
const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const M0 = new THREE.Matrix4();
const Q0 = new THREE.Quaternion();
const E0 = new THREE.Euler();
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 0.87;
const flame = (k: number) => (k < 0.5 ? '#ffd45a' : '#ff7a2a');

class War implements Run {
  private readonly lv: LevelInfo;
  private readonly rnd: () => number;
  private readonly works: WallWorks;
  private readonly outside: Outside;
  private readonly seats: Seat[];
  private readonly ghosts: Rig[] = [];
  private yard: Yard | null = null;
  private readonly sides: Side[] = [];
  private phase: Phase = 'place';
  private pt = 0;
  private t = 0;
  private turn = 0;
  private order: number[] = [];
  private round = 1;
  private pickN = 0;
  private readonly picked: Seat[] = [];
  private kind: Ammo = 'lumi';
  private bow: Bow = 'kaari';
  private sel = 0;
  private drag: { x: number; y: number; dx: number; dy: number } | null = null;
  private pull = { pow: 0, v: new THREE.Vector3(), ok: false };
  private shot: Shot | null = null;
  private last: THREE.Vector3[] = [];
  private think: { t: number; plan: Plan | null; mend: boolean } | null = null;
  private slow = 1;
  private slowT = 0;
  private marks = 0;
  private coach: Coach | null = null;
  private gift: { rig: Rig; cargo: Rig; kind: Ammo; p: THREE.Vector3; t: number } | null = null;
  private quiet = 0;
  private flakes = 0;
  private creak = 0;
  private winner: Side | null = null;
  private mended = 0;
  private botT = 0;
  private hint = 0;
  private broke = 0;

  constructor(
    private readonly c: Ctx,
    private readonly level: number,
  ) {
    const { st, home, ui } = c;
    const base = c.duo ? DUO : LEVELS[level];
    this.lv = { ...base, foes: base.foes.map((f) => ({ ...f, err: f.err * (1 + c.ease * 1.6), wit: f.wit * (1 - c.ease * 0.7) })) };
    this.rnd = seeded(level * 97 + Math.round(home.floor.area * 91) + home.platforms.length * 7);
    for (const v of [...yardUniforms.uMarks.value, ...yardUniforms.uYard.value]) v.set(0, -9, 0, 0);
    this.works = new WallWorks(home, st.toys, st.fx);
    this.outside = new Outside(home, st.toys);
    st.root.add(this.outside.group);
    st.setHome(home, warPaint);
    st.setMood({ ...MOODS.dusk, dark: 0.26, sun: 2.1, sunColor: '#ffcf9a' });
    this.fetch();
    // Enintään kahdeksan paikkaa, mahdollisimman erilaiset ensin.
    const found = findSeats(home, fort(this.lv.mine));
    const good = found.filter((s) => this.match(s));
    const all = good.length ? good : found;
    this.seats = [];
    for (const gap of [1.25, 1, 0.85]) for (const s of all) {
      const same = this.seats.filter((q) => q.platform === s.platform).length;
      if (this.seats.length < 8 && !this.seats.includes(s) && (gap < 1 || !same) && this.seats.every((q) => Math.hypot(q.x - s.x, (q.y - s.y) * 0.7, q.z - s.z) > gap)) this.seats.push(s);
    }
    for (const s of this.seats) this.ghost(s);
    st.handler = { down: (t) => this.down(t), move: (t) => this.move(t), up: () => this.up(), tap: (t) => this.tap(t) };
    ui.onTool = (id) => this.tool(id);
    ui.title(this.lv.name, this.lv.goal);
    ui.say(c.duo ? 'Punainen pelaaja: napauta paikkaa, johon rakennat linnasi.' : 'Valitse linnallesi paikka: napauta hehkuvaa tornia.', 0, c.duo ? 'tonttu' : 'torni3');
  }

  // ---- Paikan valinta ----
  private ghost(s: Seat): void {
    const g = new Rig(this.c.st.toys, 'torni3', RED, 4.2 * s.u);
    g.look(5, 0.3);
    g.pos.set(s.x, s.y, s.z);
    g.yaw = s.yaw;
    this.ghosts.push(g);
  }
  /** Paikat, joihin vastustajan linna mahtuu. */
  private readonly foeSeats = new Map<FortId, Seat[]>();
  /** Kelpaako pari: sopiva matka ja vapaa lentorata kumpaankin suuntaan. */
  private pair(s: Seat, q: Seat, f: Fort): boolean {
    const { home } = this.c;
    const u = Math.min(s.u, q.u);
    const d = Math.hypot(q.x - s.x, q.z - s.z);
    return d > 1 && d < FAR && post(home, s, fort(this.lv.mine), u, q).clear && post(home, q, f, u, s).clear;
  }
  /** Paras vastustajan paikka linnalle s: ensin huonekalut, sitten s:n lähelle tehty uusi paikka. */
  private rival(s: Seat, taken: Seat[], id: FortId): Seat | null {
    const { home } = this.c;
    const f = fort(id);
    let list = this.foeSeats.get(id);
    if (!list) this.foeSeats.set(id, (list = findSeats(home, f)));
    const all = [s, ...taken];
    const score = (q: Seat) => -Math.abs(Math.hypot(q.x - s.x, q.z - s.z) - 2) * 0.8 + Math.min(q.u, s.u) * 22 + (q.kind === 'thing' ? 0.5 : q.kind === 'isle' ? -0.25 : 0);
    const best = list
      .filter((q) => all.every((a) => Math.hypot(a.x - q.x, a.z - q.z) > 1))
      .sort((a, b) => score(b) - score(a))
      .find((q) => this.pair(s, q, f));
    return best ?? this.nearby(s, taken, f);
  }
  /** Isossa salissa tai ahtaassa huoneessa vastustaja saa paikan läheltä: lattialta tai leijuvalta saarelta. */
  private nearby(s: Seat, taken: Seat[], f: Fort): Seat | null {
    const { home } = this.c;
    const r = Math.hypot(f.hx, f.hz) * 0.046 + 0.1;
    const ring = [...home.floor.cells]
      .filter((c, i) => i % 9 === 0 && home.clear[c] > 0.16)
      .map((c) => ({ c, p: home.at(c), d: 0 }))
      .filter((q) => (q.d = Math.hypot(q.p.x - s.x, q.p.z - s.z)) > 1.05 && q.d < 3 && taken.every((a) => Math.hypot(a.x - q.p.x, a.z - q.p.z) > 1))
      .sort((a, b) => Math.abs(a.d - 1.9) - Math.abs(b.d - 1.9));
    let tries = 0;
    for (const { c, p } of ring) {
      const yaw = Math.atan2(s.x - p.x, s.z - p.z);
      const u = 0.052;
      let q: Seat | null = null;
      if (fits(home, home.floor, p.x, p.z, yaw, f.hx * u, f.hz * u, f.h * u)) q = { x: p.x, y: 0, z: p.z, yaw, u, platform: home.floor, kind: 'floor' };
      else if (home.clear[c] > r) q = { x: p.x, y: Math.min(home.height - 1.1, [1.05, 0.75, 1.3][tries % 3]), z: p.z, yaw, u: 0.046, platform: null, kind: 'isle' };
      if (!q) continue;
      if (this.pair(s, q, f)) return q;
      if (++tries > 40) break;
    }
    return null;
  }
  /** Vastustajien paikat, jos pelaajan linna on kohdassa s; null, jos sieltä ei pääse ampumaan kaikkia. */
  private match(s: Seat): Seat[] | null {
    const have = this.matched.get(s);
    if (have !== undefined) return have;
    let out: Seat[] | null = [];
    for (const f of this.lv.foes) {
      const q = this.rival(s, out, f.fort);
      if (!q) {
        out = null;
        break;
      }
      out.push(q);
    }
    this.matched.set(s, out);
    return out;
  }
  private readonly matched = new Map<Seat, Seat[] | null>();
  /** Kaksinpelissä toisen pelaajan mahdolliset paikat. */
  private second: Seat[] | null = null;

  private choose(s: Seat): void {
    const { c } = this;
    this.picked.push(s);
    c.snd.sfx('place');
    if (c.duo && this.picked.length < 2) {
      this.pickN = 1;
      const f = fort(this.lv.foes[0].fort);
      this.second = this.seats.filter((q) => q !== s && this.pair(s, q, f));
      if (!this.second.length) {
        const q = this.nearby(s, [], f) ?? this.seats.find((o) => o !== s);
        if (q) {
          this.second = [q];
          if (!this.seats.includes(q)) {
            this.seats.push(q);
            this.ghost(q);
          }
        }
      }
      c.ui.say('Sininen pelaaja: valitse sinä nyt oma paikkasi.', 0, 'tytto');
      return;
    }
    if (!c.duo) {
      const far = (id: FortId) => [...(this.foeSeats.get(id) ?? findSeats(c.home, fort(id)))].sort((a, b) => Math.hypot(b.x - s.x, b.z - s.z) - Math.hypot(a.x - s.x, a.z - s.z))[0];
      this.picked.push(...(this.match(s) ?? this.lv.foes.map((f) => far(f.fort))));
    }
    for (const g of this.ghosts) g.remove();
    this.ghosts.length = 0;
    c.ui.say('');
    this.phase = 'rise';
    this.pt = 0;
  }
  /** Linnat nousevat pala palalta. */
  private build(): void {
    const { st, home } = this.c;
    const R = physics()!;
    const u = Math.min(...this.picked.map((s) => s.u));
    this.yard = new Yard(R, home, st.toys, u);
    this.yard.onBreak = (b) => this.broken(b);
    this.yard.onBall = (s, room, b) => this.landed(s, room, b);
    // Oma laukaus ei riko omia kristalleja, eikä tietokoneen yksi laukaus saa ratkaista koko ottelua.
    this.yard.guard = (b) => b.mat === 'gem' && !!this.shot && (b.fort === this.shot.side.id || (b.fort === 0 && !this.c.duo && this.took >= 1));
    this.yard.through = (h) => h.kind === 'wall' && this.works.isHole(h.wall, h.point);
    const { lv } = this;
    this.picked.forEach((seat, i) => {
      const foe = i ? lv.foes[i - 1] : null;
      const f = fort(foe ? foe.fort : lv.mine);
      const color = foe?.color ?? RED;
      let isle: Rig | null = null;
      if (seat.kind === 'isle') {
        const r = Math.hypot(f.hx, f.hz) * u + 0.03;
        isle = new Rig(st.toys, 'saari', '#ffffff', r / 0.66);
        isle.pos.set(seat.x, seat.y - 0.03 * isle.size, seat.z);
        this.yard!.isle(seat, r);
      }
      const jitter = new Map<number, number>();
      const blocks = this.yard!.raise(i, seat, seat.yaw, f.pieces, (p) => {
        if (p.mat === 'gem' || p.mat === 'katto') return color;
        const k = 0.86 + this.rnd() * 0.16;
        jitter.set(jitter.size, k);
        return new THREE.Color(k, k * (0.98 + this.rnd() * 0.03), k * 0.98);
      });
      // Palat putoavat paikoilleen alhaalta ylös.
      const low = [...blocks].sort((a, b) => a.home.p.y - b.home.p.y);
      low.forEach((b, k) => {
        b.body.setEnabled(false);
        b.fly = { p: b.home.p.clone().add(new THREE.Vector3((this.rnd() - 0.5) * 0.1, 0.22, (this.rnd() - 0.5) * 0.1)), q: b.home.q.clone().multiply(Q0.setFromEuler(E0.set(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5))), t: 0, delay: 0.15 + i * 0.5 + (k / low.length) * 1.5 };
      });
      const flag = new Rig(st.toys, 'lippu', color, 3.4 * u);
      flag.visible = false;
      const none = { lumi: 99, jarkale: 0, pommi: 0, tuli: 0 };
      const side: Side = {
        id: i, name: foe?.name ?? (this.c.duo ? 'Punainen' : 'Sinä'), gen: foe?.gen ?? 'Punaisen', model: foe?.model ?? 'tonttu', color, human: !i || this.c.duo, foe, fort: f, seat, blocks, gems: f.gems, total: f.gems, engines: [],
        ammo: { ...none, ...(foe && !this.c.duo ? foe.ammo : lv.ammo) }, mason: foe && !this.c.duo ? foe.mason ?? 0 : lv.mason, err: foe?.err ?? 0, flag, isle, shots: 0,
      };
      this.sides.push(side);
      const R0 = Math.hypot(f.hx, f.hz) * u;
      yardUniforms.uYard.value[i].set(seat.x, seat.y, seat.z, seat.kind === 'isle' ? 0 : R0 * 1.22);
      yardUniforms.uYardC.value[i].set(color).convertLinearToSRGB();
    });
    for (const s of this.sides) {
      const others = this.sides.filter((q) => q !== s && (s.id === 0 || q.id === 0));
      this.mount(s, others[0].seat, true);
      if (lv.outpost) this.mount(s, others[others.length - 1].seat, false);
    }
    this.order = this.sides.length > 2 ? [0, 1, 0, 2] : [0, 1];
  }
  /** Katapultti linnan viereen tai etuvartioon toiselle huonekalulle. */
  private mount(s: Side, foe: Seat, main: boolean): void {
    const { st, home } = this.c;
    const u = this.yard!.u;
    const size = 0.17;
    const aim = { x: foe.x, y: foe.y + 3 * u, z: foe.z };
    const others = (x: number, y: number, z: number): boolean =>
      this.sides.every((o) => o.engines.every((e) => Math.hypot(e.at.x - x, e.at.y - y, e.at.z - z) > 0.3)) &&
      this.sides.every((o) => (o === s && main) || Math.hypot(o.seat.x - x, o.seat.z - z) > Math.hypot(o.fort.hx, o.fort.hz) * u + 0.16 || Math.abs(o.seat.y - y) > 0.5);
    let at: (P3 & { isle: boolean }) | null = null;
    if (main) at = post(home, s.seat, s.fort, u, foe, (p) => others(p.x, p.y, p.z));
    else {
      // Etuvartio: mahdollisimman eri suunnasta kuin päälinna.
      const m = s.engines[0].at;
      const a0 = Math.atan2(m.x - foe.x, m.z - foe.z);
      let bs = -1e9;
      const cand: (P3 & { isle: boolean })[] = [];
      for (const pl of home.platforms) {
        if (pl.y > SEEN - 0.15) continue;
        for (const q of home.spots(pl, 0.075, pl.kind === 'floor' ? 14 : 4, 0.25)) if (pl.kind !== 'floor' || home.clearance(q.x, q.z) > 0.1) cand.push({ x: q.x, y: pl.y, z: q.z, isle: false });
      }
      for (const c of home.floor.cells) if (home.clear[c] > 0.35 && c % 23 === 0) cand.push({ ...home.at(c), y: 0.8 + ((c * 0.37) % 0.6), isle: true });
      for (const q of cand) {
        const d = Math.hypot(q.x - foe.x, q.z - foe.z);
        if (d < 0.75 || d > 3 || Math.hypot(q.x - m.x, q.z - m.z) < 0.6 || !roomy(home, q.x, q.y, q.z, 0.05) || !others(q.x, q.y, q.z)) continue;
        const a = Math.atan2(q.x - foe.x, q.z - foe.z) - a0;
        const turn = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
        const score = Math.min(1.7, turn) - Math.abs(d - 1.5) * 0.35 + (q.isle ? -0.5 : 0) + (q.y > 0.3 ? 0.2 : 0) + (lane(home, { x: q.x, y: q.y + 0.12, z: q.z }, aim) ? 1.5 : -2);
        if (score > bs) {
          bs = score;
          at = q;
        }
      }
      if (!at || bs < 0) return;
    }
    const yaw = Math.atan2(foe.x - at.x, foe.z - at.z);
    const rig = new Rig(st.toys, 'heitin', s.color, size);
    rig.pos.set(at.x, at.y, at.z);
    let isle: Rig | null = null;
    if (at.isle) {
      isle = new Rig(st.toys, 'saari', '#ffffff', 0.16);
      isle.pos.set(at.x, at.y - 0.005, at.z);
      this.yard!.isle(at, 0.1);
    }
    const gunner = new Puppet(st.toys, s.model, s.color, s.model === 'peikko' ? 0.085 : 0.095);
    const g = this.beside(at, yaw);
    gunner.put(g, yaw);
    if (s.foe?.name === 'Kuningas') this.crowns.push({ rig: new Rig(st.toys, 'kruunu', '#ffd24a', 0.085), on: gunner });
    s.engines.push({ rig, gunner, isle, at, yaw, want: yaw, cock: 0, swing: 0, out: 0, main, load: 1 });
  }
  private beside(at: P3, yaw: number): P3 {
    return { x: at.x + Math.cos(yaw) * 0.075, y: at.y, z: at.z - Math.sin(yaw) * 0.075 };
  }
  private muzzle(e: Engine, yaw: number): THREE.Vector3 {
    const s = e.rig.size;
    return new THREE.Vector3(e.at.x + Math.sin(yaw) * 0.16 * s, e.at.y + 0.74 * s, e.at.z + Math.cos(yaw) * 0.16 * s);
  }
  private get now(): Side {
    return this.sides[this.order[this.turn % this.order.length]];
  }
  private enemies(s: Side): Side[] {
    return this.sides.filter((q) => q !== s && (s.id === 0 || q.id === 0) && q.gems > 0);
  }

  // ---- Vuorot ----
  private begin(): void {
    const s = this.now;
    if (s.id > 0 && s.gems <= 0) {
      this.turn++;
      this.begin();
      return;
    }
    const { ui, snd } = this.c;
    this.phase = 'aim';
    this.pt = 0;
    this.drag = null;
    this.think = null;
    for (const e of s.engines) if (e.out > 0) e.out--;
    if (s.engines.every((e) => e.out > 0)) for (const e of s.engines) e.out = 0;
    if (s.engines[this.sel]?.out || !s.engines[this.sel]) this.sel = Math.max(0, s.engines.findIndex((e) => !e.out));
    if (this.turn % this.order.length === 0) {
      if (this.turn) this.round++;
      this.weather();
      this.rush();
    }
    if (s.human) {
      if (!s.ammo[this.kind]) this.kind = 'lumi';
      this.tools();
      snd.sfx('tick');
      if (this.c.duo) {
        ui.accent(s.color);
        ui.title(s.name, 'Sinun vuorosi');
      } else if (this.turn === 0) this.teach();
      snd.feel.play('link');
    } else {
      this.think = { t: 1.1 + this.rnd() * 0.8, plan: null, mend: false };
      const f = s.foe!;
      const hurt = s.blocks.filter((b) => b.mat !== 'gem' && this.yard!.astray(b)).length / Math.max(1, s.blocks.length);
      if (s.mason > 0 && hurt > 0.42 && this.rnd() < f.wit) this.think.mend = true;
      else this.think.plan = this.decide(s);
    }
    this.status();
  }
  /** Tuuli vaihtuu kierroksittain ja joka kolmannella tulee lahjapallo. */
  private weather(): void {
    const y = this.yard!;
    if (this.lv.wind) {
      const a = Math.atan2(y.wind.z, y.wind.x) + (this.rnd() - 0.5) * 2.4;
      const k = this.lv.wind * (0.35 + this.rnd() * 0.9);
      y.wind.set(Math.cos(a) * k, 0, Math.sin(a) * k);
    }
    if (this.lv.gift && !this.gift && this.round >= 2 && this.round % 3 === 2) this.send();
  }
  /** Pitkäksi venyvä ottelu ratkeaa: kumpikin puoli saa pommin joka toisella kierroksella. */
  private rush(): void {
    if (this.round < RUSH || (this.round - RUSH) % 2) return;
    for (const s of this.sides) s.ammo.pommi++;
    if (this.round > RUSH) return;
    this.c.ui.title('Loppukiri!', 'Kumpikin linna saa lisää pommeja');
    this.c.snd.sfx('warn');
  }
  private send(): void {
    const { st, home } = this.c;
    const [a, b] = [this.sides[0].seat, this.sides[1].seat];
    const kind = (['jarkale', 'pommi', 'tuli'] as Ammo[])[Math.floor(this.rnd() * 3)];
    const side = this.rnd() < 0.5 ? 1 : -1;
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const l = Math.hypot(dx, dz) || 1;
    for (const w of [0.35, 0.15, -0.3, 0]) {
      const p = new THREE.Vector3((a.x + b.x) / 2 + (-dz / l) * w * side, Math.min(home.height - 0.5, Math.max(a.y, b.y) + 0.45), (a.z + b.z) / 2 + (dx / l) * w * side);
      if (!home.inside(p) || home.isSolid(p.x, p.y, p.z) || home.isSolid(p.x, p.y + 0.15, p.z)) continue;
      const rig = new Rig(st.toys, 'pallo', '#ffc23d', 0.2);
      const cargo = new Rig(st.toys, AMMO[kind].model, '#ffffff', 0.32);
      this.gift = { rig, cargo, kind, p, t: 0 };
      this.c.snd.sfx('bell', 0.7);
      return;
    }
  }
  private end(): void {
    const s = this.now;
    const me = this.sides[0];
    const alive = this.sides.slice(1).filter((q) => q.gems > 0);
    if (me.gems <= 0 || !alive.length) {
      this.finish(me.gems <= 0 ? (this.c.duo ? this.sides[1] : s.id ? s : this.sides[1]) : me);
      return;
    }
    this.turn++;
    this.begin();
  }
  private finish(w: Side): void {
    if (this.phase === 'over') return;
    const { c, lv } = this;
    this.phase = 'over';
    this.pt = 0;
    this.winner = w;
    c.ui.say('');
    c.ui.setTools([]);
    const me = this.sides[0];
    const won = w === me;
    const lost = me.total - me.gems;
    const stars = won ? 1 + (lost <= 1 ? 1 : 0) + (me.shots <= lv.par ? 1 : 0) : 0;
    c.ui.title(c.duo ? `${w.name} voitti!` : won ? 'Voitto!' : 'Linna kaatui', '', won || c.duo ? 'good' : 'bad');
    for (const s of this.sides) for (const e of s.engines) e.gunner.play(s === w ? 'cheer' : 'knock');
    const o: Outcome = {
      won: won || c.duo,
      stars,
      title: c.duo ? `${w.name} voitti!` : won ? 'Linna valloitettu!' : 'Linnasi kaatui',
      text: c.duo ? 'Vaihtakaa paikkoja ja ottakaa revanssi.' : won ? (stars === 3 ? 'Mestarin tarkkuutta!' : lost > 1 ? 'Pidä omat kristallisi ehjinä, niin saat enemmän tähtiä.' : `Kolme tähteä irtoaa, kun selviät ${lv.par} laukauksella.`) : `${w.gen} tykkimies oli tällä kertaa tarkempi. Kokeile toista paikkaa linnallesi.`,
      rows: [['Laukauksia', String(me.shots)], ['Omia kristalleja jäljellä', `${me.gems} / ${me.total}`], ['Rikottuja paloja', String(this.broke)]],
      score: points(won, won ? (me.gems / me.total) * 0.5 + (1 - me.shots / (lv.par * 2.5)) * 0.35 + Math.min(1, this.broke / 60) * 0.15 : 0.9 * (1 - w.gems / w.total) + 0.1 * Math.min(1, this.broke / 60)),
      hero: c.duo ? w.model : won ? 'tonttu' : w.model,
    };
    c.end(o);
  }

  // ---- Vastustajan ja botin tähtäys ----
  private worth(s: Side, kind: Ammo, hit: ReturnType<Yard['trace']>, gem: Block): number {
    if (!hit) return -9;
    const u = this.yard!.u;
    const d = hit.p.distanceTo(gem.p) / u;
    if (hit.block?.fort === s.id) return -30;
    if (hit.block === gem) return 11 + (kind === 'lumi' ? 1.5 : 0);
    let v = (hit.block ? 6 : 1.5) - d * 0.85;
    if (hit.block?.mat === 'puu' || hit.block?.mat === 'jaa') v += 0.8;
    if (kind === 'jarkale') v += hit.block ? 1.6 : -2;
    if (kind === 'pommi') v = 8.4 - d * 1.15;
    if (kind === 'tuli') v = 5.5 - d * 0.7 + this.yard!.blocks.filter((b) => !b.gone && b.fort === gem.fort && (b.mat === 'puu' || b.mat === 'jaa') && b.p.distanceTo(hit.p) < 2.2 * u).length * 0.5;
    return v;
  }
  /** Paras laukaus: käy läpi katapultit, kristallit, kulmat ja ammukset. */
  private decide(s: Side, wit = s.foe?.wit ?? 1): Plan | null {
    const y = this.yard!;
    let best: Plan | null = null;
    const kinds = KINDS.filter((k) => s.ammo[k] > 0);
    for (const e of s.engines) {
      if (e.out) continue;
      for (const q of this.enemies(s)) for (const gem of q.blocks) {
        if (gem.mat !== 'gem' || gem.gone) continue;
        const yaw = Math.atan2(gem.p.x - e.at.x, gem.p.z - e.at.z);
        const p = this.muzzle(e, yaw);
        for (const dy of [0, 1.1, -0.4]) for (const el of [ELEV.kaari, ELEV.suora]) {
          const v = throwAt(p, V1.set(gem.p.x, gem.p.y + dy * y.u, gem.p.z), el, y.wind);
          if (!v || this.jammed(p, v)) continue;
          const hit = y.trace(p, v, y.wind, 3, 0.035, 0.1);
          for (const kind of kinds) {
            const score = this.worth(s, kind, hit, gem) - (kind === 'lumi' ? 0 : 1.1) + Math.random() * 5 * (1 - wit);
            if (!best || score > best.score) best = { e, v: v.clone(), score, kind, gem };
          }
        }
      }
    }
    return best;
  }
  /** Törmääkö ammus huonekaluun heti lähdettyään? */
  private jammed(p: P3, v: P3): boolean {
    for (let t = 0.03; t < 0.34; t += 0.03) if (this.c.home.tight(Yard.at(p, v, this.yard!.wind, t, V2), THICK)) return true;
    return false;
  }
  /** Varmistaa linnojen noustua, että jokaisesta pääsee ampumaan. Muuten katapultti siirtyy leijuvalle saarelle. */
  private assure(): void {
    const { home } = this.c;
    for (const s of this.sides) {
      const e = s.engines[0];
      const good = () => (this.decide(s, 1)?.score ?? -9) > 1.5;
      if (good()) continue;
      const was = { ...e.at };
      const foe = this.enemies(s)[0].seat;
      const a0 = Math.atan2(foe.x - s.seat.x, foe.z - s.seat.z);
      const R = Math.hypot(s.fort.hx, s.fort.hz) * this.yard!.u;
      search: for (const up of [0.15, 0.32, 0.5, 0.75]) for (const out of [0, R + 0.12, R + 0.3]) for (const turn of out ? [0, 0.8, -0.8, 1.6, -1.6, 2.6, -2.6] : [0]) {
        const y = s.seat.y + s.fort.h * this.yard!.u + up - (out ? 0.12 : 0);
        e.at = { x: s.seat.x + Math.sin(a0 + turn) * out, y, z: s.seat.z + Math.cos(a0 + turn) * out };
        if (y > home.height - 0.5 || !roomy(home, e.at.x, y, e.at.z, 0.06) || !good()) {
          e.at = was;
          continue;
        }
        e.rig.pos.set(e.at.x, y, e.at.z);
        e.gunner.put(this.beside(e.at, e.yaw), e.yaw);
        if (!e.isle) e.isle = new Rig(this.c.st.toys, 'saari', '#ffffff', 0.16);
        e.isle.pos.set(e.at.x, y - 0.005, e.at.z);
        this.yard!.isle(e.at, 0.1);
        break search;
      }
    }
  }
  private wobble(v: THREE.Vector3, err: number): THREE.Vector3 {
    const a = gauss() * err;
    const k = 1 + gauss() * err * 0.6;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return v.set((v.x * c + v.z * s) * k, v.y * k, (-v.x * s + v.z * c) * k);
  }

  // ---- Laukaus ----
  private fire(s: Side, e: Engine, v: THREE.Vector3, kind: Ammo): void {
    this.phase = 'fire';
    this.pt = 0;
    s.shots++;
    this.took = 0;
    if (kind !== 'lumi') s.ammo[kind]--;
    e.yaw = e.want = Math.atan2(v.x, v.z);
    this.pull.v.copy(v);
    this.shot = { ball: null, kind, side: s, toy: -1, base: new THREE.Matrix4(), t: 0, hitT: -1, slowT: 0, path: [] };
    this.firing = e;
    e.gunner.play('throw');
    e.swing = 1;
    this.c.snd.sfx('bow', 0.9, 0.7);
    this.c.snd.sfx('whoosh', 0.8, kind === 'jarkale' ? 0.7 : 1);
    if (s.human) this.tools();
    this.status();
  }
  private firing: Engine | null = null;
  /** Tämän laukauksen rikkomat kristallit. */
  private took = 0;
  private release(): void {
    const sh = this.shot!;
    const e = this.firing!;
    const { st } = this.c;
    const y = this.yard!;
    const a = AMMO[sh.kind];
    const p = this.muzzle(e, e.yaw);
    sh.ball = y.launch(p, this.pull.v, a.r, a.density);
    const info = st.toys.data.head.parts[a.model];
    const k = (2 * a.r * y.u) / Math.min(...info.span);
    sh.base = new THREE.Matrix4().makeScale(k, k, k).multiply(M0.makeTranslation(-info.lo[0] - info.span[0] / 2, sh.kind === 'pommi' ? 0 : -info.lo[1] - info.span[1] / 2, -info.lo[2] - info.span[2] / 2));
    sh.toy = st.toys.add(a.model);
    this.phase = 'fly';
    this.pt = 0;
    e.load = 0;
    st.fx.burst({ n: 8, at: p, spread: 0.35, fig: Fig.Puff, color: a.trail, size: 0.03, grow: 2, life: 0.4, solid: 0.6, drag: 3 });
  }
  /** Ensimmäinen osuma: jälki huoneeseen, räjähdys tai liekit. */
  private landed(ball: Ball, room: RoomHit | null, b: Block | null): void {
    const sh = this.shot;
    if (!sh || sh.ball !== ball) return;
    const { st, snd, home } = this.c;
    sh.hitT = sh.t;
    const p = room ? room.point : ball.p;
    const loud = Math.min(1, 1.3 / (0.6 + st.eye.distanceTo(V0.set(p.x, p.y, p.z))));
    if (room) {
      const n = room.normal;
      const big = sh.kind === 'jarkale' ? 0.3 : sh.kind === 'pommi' ? 0.46 : 0;
      if (room.kind === 'wall') {
        const a = home.corners[room.wall];
        const u = Math.hypot(p.x - a.x, p.z - a.z);
        const w = big || 0.2;
        const hole = this.works.plan(room.wall, u, Math.max(0, Math.min(home.height - w - 0.1, p.y - w / 2)), w, w);
        this.works.crack(hole, big ? 1 : 0.3);
        if (big) {
          this.works.open(hole, 99, sh.kind === 'pommi' ? 0.6 : -1);
          snd.sfx('crash', loud);
          bursts.dust(st.fx, p, 1.3, '#d8cfc4');
          st.shake = Math.max(st.shake, 0.5 * loud);
        }
      } else if (big) snd.sfx('thud', loud);
      if (sh.kind === 'lumi') {
        this.stamp(p, n, -0.11);
        bursts.snow(st.fx, { x: p.x + n.x * 0.03, y: p.y + n.y * 0.03, z: p.z + n.z * 0.03 }, 1.1);
        snd.sfx('snow', loud);
      } else if (room.kind !== 'wall') this.stamp(p, n, sh.kind === 'pommi' ? 0.2 : 0.1);
    } else if (sh.kind === 'lumi') {
      bursts.snow(st.fx, ball.p, 0.9);
      snd.sfx('snow', loud * 0.8);
    }
    if (sh.kind === 'tuli') this.ignite(ball.p, b);
    if (this.slowT <= 0 && b?.mat === 'gem' && this.sides[b.fort]?.gems === 1) this.linger();
  }
  private linger(): void {
    this.slow = 0.28;
    this.slowT = 1.1;
  }
  private stamp(p: P3, n: P3, r: number): void {
    yardUniforms.uMarks.value[this.marks++ % MARKS].set(p.x + n.x * 0.004, p.y + n.y * 0.004, p.z + n.z * 0.004, r);
  }
  private boom(p: P3): void {
    const { st, snd } = this.c;
    const y = this.yard!;
    bursts.boom(st.fx, p, 1.25);
    st.fx.burst({ n: 10, at: p, spread: 0.7, fig: Fig.Puff, color: '#8a8088', color2: '#d8d0d4', size: 0.08, grow: 2.2, life: 1.3, solid: 0.7, drag: 2.4, gravity: -0.25 });
    snd.sfx('boom');
    st.shake = Math.max(st.shake, 0.8);
    this.c.ui.flash('#ffb45a');
    y.blast(p, 3.6 * y.u, 1.25, 2.3);
    this.jolt(p, 0.2);
    const pl = this.c.home.platformAt(p.x, p.z, p.y + 0.05, 0.05);
    if (pl && p.y - pl.y < 0.16) this.stamp({ x: p.x, y: pl.y, z: p.z }, { x: 0, y: 1, z: 0 }, 0.19);
  }
  private ignite(p: P3, b: Block | null): void {
    const { st, snd } = this.c;
    const y = this.yard!;
    snd.sfx('boom', 0.55, 1.6);
    st.fx.burst({ n: 26, at: p, spread: 0.8, fig: Fig.Glow, color: '#ffd45a', color2: '#ff5a1a', size: 0.06, grow: 0.3, life: 0.6, drag: 3, gravity: -0.6 });
    y.blast(p, 1.8 * y.u, 0.35, 0.2);
    let n = 0;
    for (const q of y.blocks) {
      if (q.gone || q.mat === 'kivi' || q.mat === 'gem') continue;
      const d = (Math.hypot(q.p.x - p.x, q.p.y - p.y, q.p.z - p.z) - Math.max(q.piece.w, q.piece.h) * 0.25 * y.u) / y.u;
      if (d > 2 && q !== b) continue;
      if (q.mat === 'jaa') y.hurt(q, 0.55 * (1.4 - d / 2));
      else {
        q.burn = 3.4 + Math.random();
        n++;
      }
    }
    if (n) snd.sfx('crack', 0.6);
    const sh = this.shot;
    if (sh?.ball) this.drop(sh);
  }
  /** Lähiosuma katapulttiin rikkoo sen yhdeksi vuoroksi. */
  private jolt(p: P3, r: number): void {
    for (const s of this.sides) for (const e of s.engines) {
      if (e.out > 1 || Math.hypot(e.at.x - p.x, e.at.y + 0.06 - p.y, e.at.z - p.z) > r) continue;
      e.out = 2;
      e.gunner.play('knock');
      const { st, snd, ui } = this.c;
      const at = { x: e.at.x, y: e.at.y + 0.08, z: e.at.z };
      bursts.chips(st.fx, at, 1.6, '#a8733f', e.at.y);
      bursts.dust(st.fx, at, 1);
      snd.sfx('crash', 0.8, 1.2);
      ui.pop(at, 'Katapultti rikki!', s.human ? 'bad' : 'gold');
    }
  }
  private drop(sh: Shot): void {
    if (sh.ball) this.yard!.drop(sh.ball);
    sh.ball = null;
    if (sh.toy >= 0) this.c.st.toys.remove(sh.toy);
    sh.toy = -1;
    this.last = sh.side.human ? sh.path : [];
  }
  /** Pala hajosi. */
  private broken(b: Block): void {
    const { st, snd, ui } = this.c;
    const u = this.yard!.u;
    const s = this.sides[b.fort];
    if (this.shot?.side.id === 0) this.broke++;
    if (b.mat !== 'gem') {
      const k = Math.sqrt(b.piece.w * b.piece.h * b.piece.d);
      bursts.chips(st.fx, b.p, 0.8 * k, MAT[b.mat].chip, b.p.y - 0.3);
      bursts.dust(st.fx, b.p, 0.5 * Math.min(1.5, k), b.mat === 'jaa' ? '#e2f4ff' : '#cfc3b2');
      if (this.quiet <= 0) {
        snd.sfx(b.mat === 'kivi' ? 'crash' : b.mat === 'jaa' ? 'break' : 'crack', 0.75, b.mat === 'katto' ? 0.8 : 1);
        this.quiet = 0.06;
      }
      return;
    }
    s.gems--;
    this.took++;
    this.hist.push(`${this.turn}:${this.shot ? this.shot.side.id + this.shot.kind : '-'}>${s.id}`);
    s.engines.forEach((e) => e.gunner.play('hurt'));
    bursts.magic(st.fx, b.p, s.color, 1.8);
    bursts.sparks(st.fx, b.p, 1.6, '#fff0b8');
    st.fx.wave(b.p, 4 * u, s.color, 0.9);
    this.rings.push({ p: b.p.clone(), t: 0, c: s.color });
    snd.sfx('gem');
    snd.sfx('field', 0.8, 1.3);
    st.shake = Math.max(st.shake, 0.35);
    const mine = s.id === 0;
    const good = this.c.duo ? this.shot?.side !== s : !mine;
    ui.pop({ x: b.p.x, y: b.p.y + 0.08, z: b.p.z }, s.gems ? (good ? 'Kristalli rikki!' : 'Oma kristalli!') : 'Linna kaatui!', good ? 'gold' : 'bad');
    if (mine && !this.c.duo) ui.flash('#ff5a4a');
    if (this.shot && this.shot.side !== s) for (const e of this.shot.side.engines) e.gunner.play('cheer');
    if (!s.gems) {
      this.linger();
      s.flag.paint(this.shot?.side.color ?? RED);
      snd.sfx('capture');
    }
    this.status();
  }
  private readonly hist: string[] = [];
  private readonly rings: { p: THREE.Vector3; t: number; c: string }[] = [];

  // ---- Ohjaus ----
  private get mine(): boolean {
    return this.phase === 'aim' && this.now.human && !!this.yard;
  }
  private near(r: Ray, p: P3): number {
    const [cx, cy, cz] = [p.x - r.o.x, p.y - r.o.y, p.z - r.o.z];
    const t = cx * r.d.x + cy * r.d.y + cz * r.d.z;
    return t < 0.1 ? 9 : Math.hypot(cx - r.d.x * t, cy - r.d.y * t, cz - r.d.z * t) - 0.05 * t;
  }
  private engineAt(r: Ray, slack: number): number {
    let best = -1;
    let bd = slack;
    this.now.engines.forEach((e, i) => {
      const d = this.near(r, { x: e.at.x, y: e.at.y + 0.07, z: e.at.z });
      if (d < bd && !e.out) {
        bd = d;
        best = i;
      }
    });
    return best;
  }
  private down(t: Touch): boolean {
    if (!this.mine) return this.phase === 'place' && this.c.st.driver.kind === 'xr';
    const hit = this.engineAt(t.ray, 0.12);
    if (hit >= 0) this.sel = hit;
    else if (this.c.st.driver.kind !== 'xr') return false;
    this.drag = { x: t.x, y: t.y, dx: 0, dy: 0 };
    this.pull.ok = false;
    return true;
  }
  private move(t: Touch): void {
    if (!this.drag) return;
    this.drag.dx = t.x - this.drag.x;
    this.drag.dy = t.y - this.drag.y;
  }
  /** Veto taaksepäin ruudulla → laukaus eteenpäin huoneessa, kuin ritsalla. */
  private stretch(): void {
    const d = this.drag;
    if (!d) return;
    const { st } = this.c;
    const full = Math.min(230, Math.min(innerWidth, innerHeight) * 0.5);
    const len = Math.hypot(d.dx, d.dy);
    const pow = Math.min(1, len / full);
    this.pull.pow = pow;
    this.pull.ok = pow > 0.09;
    if (len < 4) return;
    const g = Math.hypot(st.gaze.x, st.gaze.z) || 1;
    const [fx, fz] = [st.gaze.x / g, st.gaze.z / g];
    const x = (fz * d.dx + fx * d.dy) / len;
    const z = (-fx * d.dx + fz * d.dy) / len;
    const el = ELEV[this.bow];
    const v = VMIN + (VMAX - VMIN) * pow;
    this.pull.v.set(x * v * Math.cos(el), v * Math.sin(el), z * v * Math.cos(el));
    const e = this.now.engines[this.sel];
    e.want = Math.atan2(x, z);
    e.cock += (pow - e.cock) * 0.4;
    if (Math.abs(pow - this.creak) > 0.12) {
      this.creak = pow;
      this.c.snd.creak(pow);
    }
  }
  private up(): void {
    if (!this.drag) return;
    this.stretch();
    this.drag = null;
    if (!this.mine) return;
    const e = this.now.engines[this.sel];
    if (this.pull.ok) this.fire(this.now, e, this.pull.v.clone(), this.kind);
    else e.cock = 0;
  }
  private tap(t: Touch): void {
    if (this.phase === 'place') {
      let best: Seat | null = null;
      let bd = 0.16;
      for (const s of this.seats) {
        if (this.blocked(s)) continue;
        for (const h of [0.04, 0.16, 0.28]) {
          const d = this.near(t.ray, { x: s.x, y: s.y + h, z: s.z });
          if (d < bd) {
            bd = d;
            best = s;
          }
        }
      }
      if (best) this.choose(best);
      return;
    }
    if (!this.mine) return;
    const i = this.engineAt(t.ray, 0.14);
    if (i >= 0 && i !== this.sel) {
      this.sel = i;
      this.c.snd.sfx('tap');
    }
  }
  private blocked(s: Seat): boolean {
    return !!this.second && !this.second.includes(s);
  }
  private tool(id: string): void {
    if (!this.mine) return;
    const s = this.now;
    if (id === 'kaari') {
      this.bow = this.bow === 'kaari' ? 'suora' : 'kaari';
      this.tools();
      this.c.ui.say(this.bow === 'kaari' ? 'Kaari: lentää muurien yli.' : 'Suora: matala ja kova, iskee muuriin.', 2);
      return;
    }
    if (id === 'muurari') {
      if (s.mason <= 0) {
        this.c.snd.sfx('deny');
        return;
      }
      this.mend(s);
      return;
    }
    const k = id as Ammo;
    if (s.ammo[k] <= 0) {
      this.c.snd.sfx('deny');
      return;
    }
    this.kind = k;
    this.tools();
  }
  private mend(s: Side): void {
    const n = this.yard!.restore(s.blocks, s.id ? 12 : 14);
    if (!n) {
      if (s.human) this.c.ui.say('Linnasi on jo ehjä.', 2);
      return;
    }
    s.mason--;
    this.mended += n;
    this.phase = 'mend';
    this.pt = 0;
    this.c.snd.sfx('upgrade');
    s.engines.forEach((e) => e.gunner.play('build'));
    this.c.ui.pop({ x: s.seat.x, y: s.seat.y + s.fort.h * this.yard!.u, z: s.seat.z }, `Muurari korjasi ${n} palaa`, 'good');
    if (s.human) this.tools();
  }
  private shown = '';
  private tools(): void {
    const s = this.now;
    const { ui } = this.c;
    const list = ['kaari', ...KINDS.filter((k) => k === 'lumi' || s.ammo[k] > 0 || (this.lv.ammo[k] ?? 0) > 0), ...(this.lv.mason ? ['muurari'] : [])];
    const key = `${list.join()}${this.bow}`;
    if (key !== this.shown) {
      this.shown = key;
      ui.setTools(list.map((k) => (k === 'kaari' ? { id: k, pic: this.bow, name: this.bow === 'kaari' ? 'Kaari' : 'Suora' } : k === 'muurari' ? { id: k, pic: 'muurari', name: 'Korjaa' } : { id: k, pic: AMMO[k as Ammo].pic, name: AMMO[k as Ammo].name })));
    }
    for (const k of list) {
      const n = k === 'muurari' ? s.mason : k === 'kaari' || k === 'lumi' ? -1 : s.ammo[k as Ammo];
      ui.tool(k, { on: k === this.kind, can: this.mine && n !== 0, badge: n < 0 ? '' : `×${n}` });
    }
  }

  // ---- Opastus ja mittarit ----
  private teach(): void {
    const { lv } = this;
    if (this.level === 0) {
      const me = this.sides[0];
      const foe = this.sides[1];
      this.coach = new Coach(this.c.ui, [
        { text: 'Paina sormi katapultin päälle, vedä poispäin hiidestä ja päästä irti. Aivan kuin ritsalla.', who: 'heitin', done: () => me.shots > 0 },
        { text: 'Pisteviiva näyttää lentoradan. Vihreät kristallit pitää rikkoa, tai niiden tukipuut kaataa.', who: 'kristalli', done: () => me.shots > 1 || foe.gems < foe.total, min: 5 },
        { text: 'Kaari lentää muurin yli, suora murtaa muurin. Vaihda napista alhaalla.', who: 'kaari', done: () => me.shots > 2 || foe.gems < foe.total, min: 5 },
        { text: 'Voit kävellä katsomaan linnaa läheltä ja etsiä sen heikon kohdan.', who: 'silma', done: () => me.shots > 3 || this.phase === 'over', min: 5 },
      ]);
    } else if (lv.tip) this.c.ui.say(lv.tip[0], 7, lv.tip[1]);
  }
  private status(): void {
    const [a, b] = [this.sides[0], this.sides.slice(1)];
    if (!a) return;
    const gems = b.reduce((n, s) => n + s.gems, 0);
    const all = b.reduce((n, s) => n + s.total, 0);
    const s = this.now;
    const mid = this.phase === 'over' ? '' : s.human ? (this.c.duo ? s.name : 'Sinun vuorosi') : `${s.name} tähtää`;
    this.c.ui.versus(a.gems / a.total, gems / all, mid, { ca: a.color, cb: b[0].color, ia: 'shield', ib: 'target', ta: String(a.gems), tb: String(gems), hot: !s.human });
    if (this.lv.wind) {
      const w = this.yard!.wind;
      const g = this.c.st.gaze;
      const ang = Math.atan2(w.x * -g.z + w.z * g.x, w.x * g.x + w.z * g.z);
      const i = ((Math.round((ang / Math.PI) * 4) % 8) + 8) % 8;
      this.c.ui.chip('wind', '@tuuli', `${'↑↗→↘↓↙←↖'[i]} ${Math.max(1, Math.round((w.length() / 0.26) * 5))}`);
    }
  }
  private danger(): number {
    const a = this.sides[0];
    return a ? 1 - a.gems / a.total : 0;
  }

  /** Fysiikka ladataan jo paikkaa valitessa. Verkon pätkiessä yritetään, kunnes onnistuu. */
  private fetch(): void {
    loadPhysics().then(
      () => (this.offline = false),
      () => {
        this.offline = true;
        this.retry = window.setTimeout(() => this.fetch(), 3000);
      },
    );
  }
  private offline = false;
  private retry = 0;

  // ---- Ruudun päivitys ----
  update(dt0: number): void {
    const { c } = this;
    const { st, snd } = c;
    if (this.slowT > 0) {
      this.slowT -= dt0;
      if (this.slowT <= 0) this.slow = 1;
    }
    const dt = dt0 * this.slow;
    st.speed = this.slow;
    this.t += dt;
    this.pt += dt;
    this.quiet -= dt0;
    this.outside.update(this.t);
    this.works.update(dt);
    if (this.phase === 'place') {
      this.drawSeats();
      return;
    }
    if (!this.yard) {
      if (!physics()) {
        const text = this.offline ? 'Linnojen lataus ei onnistunut. Tarkista verkkoyhteys, yritän uudelleen.' : 'Ladataan linnoja…';
        if (this.pt > 1 && c.ui.saying !== text) c.ui.say(text, 0);
        return;
      }
      if (this.pt > 1) c.ui.say('');
      this.pt = 0;
      this.build();
    }
    const y = this.yard!;
    y.update(dt);
    this.listen();
    this.burn(dt);
    if (dt0 > 0) this.step(dt);
    this.stretch();
    if (dt0 > 0) this.draw(dt);
    snd.heat = 0.35 + 0.4 * this.danger() + (this.phase === 'fly' ? 0.15 : 0);
    this.coach?.update(dt0);
  }
  private step(dt: number): void {
    const y = this.yard!;
    const s = this.now;
    if (this.phase === 'rise') {
      if (this.pt > 0.6 && !y.blocks.some((b) => b.fly)) {
        this.c.snd.sfx('bell', 0.8);
        this.assure();
        this.begin();
      }
    } else if (this.phase === 'aim' && !s.human && this.think) {
      this.think.t -= dt;
      const p = this.think.plan;
      if (p) {
        p.e.want = Math.atan2(p.v.x, p.v.z);
        p.e.cock = Math.min(1, p.e.cock + dt * 0.9);
      }
      if (this.think.t <= 0) {
        if (this.think.mend) this.mend(s);
        if (this.phase !== 'aim') return;
        if (!p) {
          this.end();
          return;
        }
        // Vastustaja tarkentaa jokaisella laukauksella.
        this.fire(s, p.e, this.wobble(p.v, s.err * Math.max(0.6, Math.pow(0.93, s.shots))), p.kind);
      }
    } else if (this.phase === 'fire') {
      if (this.pt > 0.13) this.release();
    } else if (this.phase === 'mend') {
      if (this.pt > 0.5 && !y.blocks.some((b) => b.fly)) this.end();
    } else if (this.phase === 'fly') this.fly(dt);
    else if (this.phase === 'over' && this.winner && Math.random() < dt * 5) {
      const f = this.winner.seat;
      const p = { x: f.x + (Math.random() - 0.5) * 0.8, y: f.y + 0.45 + Math.random() * 0.4, z: f.z + (Math.random() - 0.5) * 0.8 };
      bursts.sparks(this.c.st.fx, p, 1.3, ['#ffd84a', this.winner.color, '#ffffff'][Math.floor(Math.random() * 3)]);
      if (Math.random() < 0.5) this.c.snd.sfx('spell', 0.4, 0.8 + Math.random() * 0.6);
    }
  }
  private fly(dt: number): void {
    const { st, snd, ui } = this.c;
    const y = this.yard!;
    const sh = this.shot!;
    sh.t += dt;
    const b = sh.ball;
    if (b && !b.out) {
      const q = b.body.rotation();
      st.toys.set(sh.toy, M0.compose(b.p, Q0.set(q.x, q.y, q.z, q.w), V0.set(1, 1, 1)).multiply(sh.base));
      if (sh.hitT < 0) {
        sh.path.push(b.p.clone());
        const a = AMMO[sh.kind];
        st.fx.burst({ n: 1, at: b.p, spread: 0.05, fig: sh.kind === 'tuli' ? Fig.Glow : Fig.Puff, color: a.trail, color2: sh.kind === 'tuli' ? '#ff4a1a' : a.trail, size: sh.kind === 'tuli' ? 0.05 : 0.026, grow: 1.7, life: 0.55, solid: sh.kind === 'tuli' ? 0 : 0.5, drag: 2 });
        if (sh.kind === 'tuli') st.lamp(b.p, '#ff8a2a', 0.6, 1.2);
        if (sh.side.id) ui.mark(st, 'shot', b.p, '!', 'bad', true);
        // Lahjapallo puhkeaa läheltä ohi lentävästä ammuksesta.
        const g = this.gift;
        if (g && b.p.distanceTo(V0.set(g.p.x, g.p.y + 0.09, g.p.z)) < 0.14) {
          sh.side.ammo[g.kind]++;
          bursts.magic(st.fx, g.p, '#ffd84a', 1.5);
          snd.sfx('coin');
          snd.sfx('upgrade', 0.8);
          ui.pop(g.p, `+1 ${AMMO[g.kind].name}`, 'gold');
          g.rig.remove();
          g.cargo.remove();
          this.gift = null;
        }
        // Viimeinen kristalli: hidastus juuri ennen osumaa.
        if (this.slowT <= 0) for (const s of this.enemies(sh.side)) if (s.gems === 1) {
          const gem = s.blocks.find((q2) => q2.mat === 'gem' && !q2.gone);
          if (gem && gem.p.distanceTo(b.p) < 0.24) {
            this.linger();
            break;
          }
        }
      } else {
        const dead = sh.t - sh.hitT;
        this.jolt(b.p, 0.07 + b.r * y.u);
        sh.slowT = b.v.length() < 0.22 ? sh.slowT + dt : 0;
        if (sh.kind === 'pommi' && dead > 0.1) {
          const p = b.p.clone();
          this.drop(sh);
          this.boom(p);
        } else if (sh.kind === 'lumi' && dead > 0.38) {
          bursts.snow(st.fx, b.p, 0.8);
          this.drop(sh);
        } else if (sh.kind === 'jarkale' && (sh.slowT > 0.5 || dead > 3.5)) {
          bursts.dust(st.fx, b.p, 0.8);
          this.drop(sh);
        }
      }
    } else if (sh.toy >= 0) this.drop(sh);
    if ((!sh.ball && !y.busy) || (!sh.ball && sh.t > 6.5) || sh.t > 9) {
      if (sh.ball) this.drop(sh);
      this.shot = null;
      this.end();
    }
  }
  /** Törmäysten äänet ja pöly. */
  private listen(): void {
    const { st, snd } = this.c;
    const y = this.yard!;
    if (!y.impacts.length) return;
    const k0 = 0.05 / y.u;
    const list = y.impacts.sort((a, b) => b.force - a.force).slice(0, 4);
    for (const i of list) {
      const f = i.force / k0;
      if (f < 420) break;
      if (f > 1500 && (i.a === 'room' || i.b === 'room') && Math.random() < 0.6) bursts.dust(st.fx, { x: i.p.x, y: i.p.y - y.u * 0.3, z: i.p.z }, 0.3, '#d8cdbd');
      if (this.quiet > 0) continue;
      const m = i.a === 'room' || i.a === 'ball' ? i.b : i.a;
      const v = Math.min(0.8, 0.12 + f / 6500);
      snd.sfx(m === 'kivi' ? 'thud' : m === 'jaa' ? 'tap' : m === 'gem' ? 'coin' : 'knock', v, m === 'puu' ? 1.25 + Math.random() * 0.4 : 0.9 + Math.random() * 0.3);
      this.quiet = 0.055;
    }
  }
  private burn(dt: number): void {
    const { st } = this.c;
    const y = this.yard!;
    let lamp = false;
    for (const b of y.blocks) {
      if (b.burn <= 0 || b.gone) continue;
      b.burn -= dt;
      y.hurt(b, dt * 0.42);
      if (b.gone) continue;
      if (Math.random() < dt * 26) st.fx.burst({ n: 1, at: { x: b.p.x, y: b.p.y, z: b.p.z }, dir: { x: 0, y: 0.25, z: 0 }, spread: 0.06, fig: Fig.Glow, color: flame(Math.random()), color2: '#d8300a', size: 0.05, grow: 0.3, life: 0.5, area: y.u * 0.8, gravity: -0.5, drag: 1 });
      if (Math.random() < dt * 3) st.fx.burst({ n: 1, at: b.p, dir: { x: 0, y: 0.3, z: 0 }, spread: 0.05, fig: Fig.Puff, color: '#4a4248', color2: '#8a8288', size: 0.04, grow: 2.4, life: 1.2, solid: 0.5, gravity: -0.2, drag: 1 });
      if (!lamp) {
        st.lamp(b.p, '#ff8a2a', 0.8, 1.1 + Math.random() * 0.4);
        lamp = true;
      }
      // Tuli leviää viereiseen puuhun.
      if (Math.random() < dt * 0.9) {
        const q = y.blocks.find((o) => !o.gone && o.burn <= 0 && (o.mat === 'puu' || o.mat === 'katto') && o.hp >= MAT[o.mat].hp && o.p.distanceTo(b.p) < 2.2 * y.u);
        if (q && b.burn > 1) q.burn = 2.6;
      }
    }
  }

  // ---- Piirto ----
  private drawSeats(): void {
    const { st, ui } = this.c;
    const col = this.pickN ? this.lv.foes[0].color : RED;
    this.seats.forEach((s, i) => {
      const g = this.ghosts[i];
      const off = this.blocked(s);
      g.visible = !off;
      if (g.tint.getHexString() !== new THREE.Color(col).getHexString()) g.paint(col);
      g.pos.y = s.y + 0.012 + 0.012 * Math.sin(this.t * 2.4 + i);
      g.write();
      if (off) return;
      const p = { x: s.x, y: s.y + 0.012, z: s.z };
      st.fx.ring(p, 0.19 + 0.012 * Math.sin(this.t * 3 + i), col, { width: 0.09, dash: 12, spin: 0.5, fill: 0.16, alpha: 0.95 });
      const name = PLACE[s.kind === 'isle' ? 'isle' : (s.platform?.kind ?? 'floor')];
      ui.mark(st, `seat${i}`, { x: s.x, y: s.y + 4.2 * s.u * 1.95 + 0.05, z: s.z }, name, 'gold', i === 0);
    });
    this.picked.forEach((s, i) => {
      st.fx.ring({ x: s.x, y: s.y + 0.012, z: s.z }, 0.2, i ? this.lv.foes[0].color : RED, { width: 0.12, fill: 0.4 });
    });
  }
  private draw(dt: number): void {
    const { st, ui } = this.c;
    const y = this.yard!;
    const { fx } = st;
    if (this.sides.length && this.lv.wind && Math.floor(this.t * 4) !== Math.floor((this.t - dt) * 4)) this.status();
    for (const s of this.sides) {
      s.isle?.write();
      // Lippu liehuu korkeimman ehjän palan päällä.
      const top = s.blocks.reduce<Block | null>((a, b) => (!b.gone && !b.fly && b.show >= 1 && b.mat !== 'gem' && (!a || b.p.y > a.p.y) ? b : a), null);
      s.flag.visible = !!top;
      if (top) {
        const h = top.p.y + (top.mat === 'katto' ? 0.36 * top.piece.h : 0.5) * y.u * 0.9;
        s.flag.pos.lerp(V0.set(top.p.x, h, top.p.z), s.flag.pos.lengthSq() ? Math.min(1, dt * 12) : 1);
        s.flag.yaw = Math.atan2(y.wind.x + 0.02, y.wind.z + 0.01) - Math.PI / 2;
        const c = s.flag.joint('cloth');
        if (c) c.rot.y = 0.28 * Math.sin(this.t * 5 + s.id);
      }
      s.flag.write();
      for (const b of s.blocks) {
        if (b.mat !== 'gem' || b.gone || b.show < 1) continue;
        const k = 0.75 + 0.25 * Math.sin(this.t * 3 + b.home.p.x * 40);
        fx.mark(Fig.Glow, b.p, 0.13 * k + 0.03, s.color, 0.55);
        fx.mark(Fig.Star, { x: b.p.x, y: b.p.y + 0.018, z: b.p.z }, 0.03 * k, '#ffffff', 0.8 * k, 0, this.t * 0.7);
        st.lamp(b.p, s.color, 0.42, 0.75 * k);
      }
      const tall = { x: s.seat.x, y: s.seat.y + (s.fort.h + 2.4) * y.u, z: s.seat.z };
      if (s.id && this.phase !== 'over' && s.gems) ui.mark(st, `fort${s.id}`, tall, `${s.name} <small>${'◆'.repeat(s.gems)}</small>`, 'bad', this.phase === 'aim' && this.now.human);
      for (const e of s.engines) this.drawEngine(s, e, dt);
    }
    for (const c of this.crowns) {
      c.on.point('head', 0, 0.42, 0, c.rig.pos);
      c.rig.yaw = c.on.yaw;
      c.rig.pitch = 0.12;
      c.rig.write();
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      if (r.t > 0.7) this.rings.splice(i, 1);
      else fx.wave(r.p, 0.08 + r.t * 0.5, r.c, 1 - r.t / 0.7);
    }
    const g = this.gift;
    if (g) {
      g.t += dt;
      g.p.y += Math.sin(g.t * 1.3) * dt * 0.03;
      g.p.x += y.wind.x * dt * 0.08;
      g.p.z += y.wind.z * dt * 0.08;
      g.rig.pos.copy(g.p);
      g.rig.yaw = g.t * 0.3;
      const k = Math.min(1, g.t * 2);
      g.rig.squash.setScalar(k);
      g.rig.write();
      g.cargo.pos.set(g.p.x, g.p.y - 0.03, g.p.z);
      g.cargo.yaw = g.t;
      g.cargo.write();
      fx.mark(Fig.Glow, { x: g.p.x, y: g.p.y + 0.1, z: g.p.z }, 0.2, '#ffc23d', 0.35);
      if (this.phase === 'aim' && this.now.human) ui.mark(st, 'gift', { x: g.p.x, y: g.p.y + 0.27, z: g.p.z }, `+1 ${AMMO[g.kind].name}`, 'gold');
      if (!this.c.home.inside(g.p)) {
        g.rig.remove();
        g.cargo.remove();
        this.gift = null;
      }
    }
    if (this.lv.wind) {
      // Lumihiutaleet kulkevat tuulen mukana ja näyttävät sen suunnan.
      this.flakes += dt * 16;
      const { w, d } = this.c.home.size;
      while (this.flakes > 1) {
        this.flakes--;
        const at = { x: (Math.random() - 0.5) * w, y: 0.4 + Math.random() * (this.c.home.height - 0.6), z: (Math.random() - 0.5) * d };
        fx.burst({ n: 1, at, dir: { x: y.wind.x * 3, y: -0.12, z: y.wind.z * 3 }, spread: 0.05, fig: Fig.Flake, color: '#eaf6ff', size: 0.013, grow: 1, life: 2.2, drag: 0, solid: 0.5, spin: 2 });
      }
    }
    if (this.mine) this.drawAim(dt);
  }
  private drawEngine(s: Side, e: Engine, dt: number): void {
    const { st, ui } = this.c;
    const { fx } = st;
    e.isle?.write();
    const d = Math.atan2(Math.sin(e.want - e.yaw), Math.cos(e.want - e.yaw));
    e.yaw += d * Math.min(1, dt * 9);
    e.swing = Math.max(0, e.swing - dt * 1.4);
    if (this.phase !== 'aim' && this.phase !== 'fire') e.cock = Math.max(0, e.cock - dt * 2);
    e.load = Math.min(1, e.load + dt * (this.phase === 'aim' ? 2.5 : 0));
    const arm = e.rig.joint('arm');
    // Viritettynä varsi painuu taakse, laukaistessa se lyö eteen ja palaa hitaasti.
    const hit = e.swing > 0 ? Math.sin(Math.min(1, (1 - e.swing) * 7) * 1.57) * Math.min(1, e.swing * 1.6) : 0;
    if (arm) arm.rot.x = -0.25 - 0.55 * e.cock * (1 - hit) + 1.25 * hit;
    const rise = Math.min(1, Math.max(0, this.t - 0.4) * 1.2);
    e.rig.squash.setScalar(e.out ? 1 : Math.max(0.01, rise));
    e.rig.yaw = e.yaw;
    e.rig.roll = e.out ? 0.32 : 0;
    e.rig.write();
    const active = s === this.now && this.phase === 'aim' && s.engines[this.sel] === e && s.human;
    if ((active || (s === this.now && !s.human && this.think?.plan?.e === e && this.phase === 'aim')) && !e.out) {
      const a = AMMO[active ? this.kind : this.think!.plan!.kind];
      const p = e.rig.point('arm', 0, 0.5, -0.3, V0);
      this.cup ??= new Map();
      let c = this.cup.get(e);
      if (!c || c.model !== a.model) {
        c?.remove();
        this.cup.set(e, (c = new Rig(st.toys, a.model, '#ffffff', 0.24)));
      }
      c.pos.copy(p);
      c.visible = true;
      c.squash.setScalar(e.load);
      c.write();
    } else {
      const c = this.cup?.get(e);
      if (c) {
        c.visible = false;
        c.write();
      }
    }
    const g = e.gunner;
    if (this.phase === 'aim' && s === this.now) {
      const q = this.beside(e.at, e.yaw);
      g.pos.lerp(V1.set(q.x, q.y, q.z), Math.min(1, dt * 5));
      g.face = e.yaw;
    }
    g.mode = e.out ? 'stun' : 'idle';
    g.update(dt);
    if (e.out && Math.random() < dt * 5) fx.burst({ n: 1, at: { x: e.at.x, y: e.at.y + 0.06, z: e.at.z }, dir: { x: 0, y: 0.15, z: 0 }, spread: 0.05, fig: Fig.Puff, color: '#5a525a', color2: '#9a9298', size: 0.035, grow: 2.2, life: 1.1, solid: 0.5, drag: 1 });
    const top = { x: e.at.x, y: e.at.y + 0.2, z: e.at.z };
    if (s === this.now && this.phase === 'aim' && s.human && !e.out) {
      if (active) {
        fx.ring({ x: e.at.x, y: e.at.y + 0.012, z: e.at.z }, 0.095 + 0.006 * Math.sin(this.t * 5), s.color, { width: 0.14, dash: 10, spin: 0.8, fill: 0.15 });
        if (!this.drag) ui.mark(st, 'pull', top, 'Vedä', 'good', true);
      } else ui.mark(st, `eng${e.main}`, top, 'Vaihda tähän', '', false);
    }
    if (e.out) ui.mark(st, `out${s.id}${e.main}`, top, 'Rikki', 'bad');
  }
  private cup: Map<Engine, Rig> | null = null;
  private readonly crowns: { rig: Rig; on: Puppet }[] = [];

  /** Ritsan nauha, lentorata ja viime laukauksen jälki. */
  private drawAim(dt: number): void {
    const { st } = this.c;
    const { fx } = st;
    const y = this.yard!;
    const s = this.now;
    const e = s.engines[this.sel];
    if (!e) return;
    for (let i = 2; i < this.last.length; i += 3) fx.mark(Fig.Glow, this.last[i], 0.016, '#ffffff', 0.4);
    this.hint += dt;
    if (!this.drag) {
      if (this.level === 0 && s.shots === 0 && !this.c.duo) {
        // Haamuveto näyttää eleen.
        const foe = this.enemies(s)[0]?.seat;
        if (foe) {
          const a = Math.atan2(foe.x - e.at.x, foe.z - e.at.z);
          const k = Math.min(1, (this.hint % 1.8) / 1.1);
          const p = { x: e.at.x - Math.sin(a) * 0.24 * k, y: e.at.y + 0.05, z: e.at.z - Math.cos(a) * 0.24 * k };
          fx.beam({ x: e.at.x, y: e.at.y + 0.05, z: e.at.z }, p, 0.018, '#ffe08a', { flow: -1, alpha: 0.9 });
          fx.mark(Fig.Ring, p, 0.045, '#ffffff', 0.9);
        }
      }
      return;
    }
    if (!this.pull.ok) return;
    const { v, pow } = this.pull;
    const yaw = Math.atan2(v.x, v.z);
    const p = this.muzzle(e, yaw);
    const back = { x: e.at.x - Math.sin(yaw) * (0.06 + 0.2 * pow), y: e.at.y + 0.05, z: e.at.z - Math.cos(yaw) * (0.06 + 0.2 * pow) };
    const hot = pow > 0.85 ? '#ff7a4a' : pow > 0.5 ? '#ffc24a' : '#a8f07a';
    fx.beam({ x: e.at.x, y: e.at.y + 0.06, z: e.at.z }, back, 0.02 + 0.012 * pow, hot, { alpha: 1, solid: 0.7 });
    fx.mark(Fig.Ring, back, 0.05, '#ffffff', 1, 0.6);
    const hit = y.trace(p, v, y.wind, 3, 0.03, 0.06);
    const end = hit?.t ?? 2.2;
    const see = this.lv.aim >= 1 ? end : end * this.lv.aim;
    const n = Math.min(60, Math.ceil(see / 0.03));
    const run = (this.t * 1.6) % 1;
    for (let i = 0; i < n; i++) {
      const t = (i + run) * 0.03;
      if (t > see || t < 0.03) continue;
      Yard.at(p, v, y.wind, t, V0);
      const k = 1 - t / (see + 0.05);
      fx.mark(Fig.Glow, V0, 0.026 * (0.5 + 0.5 * k), hot, 0.35 + 0.65 * k, 0.45);
      fx.mark(Fig.Glow, V0, 0.011, '#ffffff', 0.9 * (0.3 + 0.7 * k), 0.8);
    }
    if (hit && this.lv.aim >= 1) {
      fx.mark(Fig.Ring, hit.p, 0.075 + 0.01 * Math.sin(this.t * 8), hot, 1, 0.5);
      fx.mark(Fig.Glow, hit.p, 0.09, hot, 0.6);
    }
  }

  // ---- Bottipelaaja testejä varten ----
  bot(dt: number, skill: number): void {
    if (this.phase === 'place') {
      const free = this.seats.filter((s) => !this.blocked(s));
      this.choose(free[Math.floor(Math.random() * free.length)] ?? this.seats[0]);
      return;
    }
    if (!this.mine) return;
    this.botT += dt;
    if (this.botT < 0.3) return;
    this.botT = 0;
    const s = this.now;
    const hurt = s.blocks.filter((b) => b.mat !== 'gem' && this.yard!.astray(b)).length / s.blocks.length;
    if (s.mason && hurt > 0.45 && Math.random() < skill) {
      this.mend(s);
      if (this.phase !== 'aim') return;
    }
    const p = this.decide(s, 0.3 + 0.7 * skill);
    if (!p) {
      this.end();
      return;
    }
    this.fire(s, p.e, this.wobble(p.v, (0.02 + 0.12 * (1 - skill)) * Math.max(0.6, Math.pow(0.92, s.shots))), p.kind);
  }
  get info(): unknown {
    return { phase: this.phase, round: this.round, gems: this.sides.map((s) => s.gems), shots: this.sides.map((s) => s.shots), seats: this.seats.length, u: this.yard?.u, picked: this.picked.map((s) => `${s.kind} ${s.x.toFixed(2)} ${s.y.toFixed(2)} ${s.z.toFixed(2)} u${s.u}`), hist: this.hist.join(' '), eng: this.sides.map((s) => s.engines.map((e) => (e.isle ? 'saari' : 'pinta') + (e.main ? '' : '2')).join()) };
  }

  dispose(): void {
    const { toys } = this.c.st;
    clearTimeout(this.retry);
    for (const g of this.ghosts) g.remove();
    for (const s of this.sides) {
      s.flag.remove();
      s.isle?.remove();
      for (const e of s.engines) {
        e.rig.remove();
        e.isle?.remove();
        e.gunner.remove();
      }
    }
    for (const c of this.crowns) c.rig.remove();
    for (const r of this.cup?.values() ?? []) r.remove();
    this.gift?.rig.remove();
    this.gift?.cargo.remove();
    if (this.shot && this.shot.toy >= 0) toys.remove(this.shot.toy);
    this.yard?.dispose();
    this.works.dispose();
    this.outside.dispose();
    this.c.st.speed = 1;
  }
}

export const LINNA: GameDef = {
  id: 'linna',
  title: 'Linnasota',
  tagline: 'Katapultit huonekalulta toiselle',
  accent: '#ef8a2b',
  hero: 'heitin',
  tune: 'linna',
  how: [
    { pic: 'torni3', text: 'Valitse linnallesi paikka: hylly, pöytä, sohva, lattia tai leijuva saari.' },
    { pic: 'heitin', text: 'Vedä katapulttia taaksepäin kuin ritsaa ja päästä irti.' },
    { pic: 'kristalli', text: 'Riko vastustajan kristallit. Osu suoraan tai kaada linna niiden päältä.' },
    { pic: 'kaari', text: 'Kaari lentää muurien ja huonekalujen yli, suora iskee kovemmin.' },
    { pic: 'pommi', text: 'Pommi, kivi ja tuli ovat vahvoja mutta niitä on vähän. Muurari korjaa linnasi, mutta vie vuoron.' },
  ],
  levels: LEVELS.map((l) => ({ name: l.name, goal: l.goal })),
  duo: 'Kaksinpeli',
  start: (c, level) => new War(c, level),
};
