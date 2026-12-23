import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { Fig, bursts } from '../engine/fx';
import { Coach, SEEN, lob, pickSites, seeded } from '../engine/play';
import { Puppet, Rig } from '../engine/puppet';
import type { Paint } from '../engine/skin';
import { MOODS, type Touch } from '../engine/stage';
import { Look } from '../engine/toys';
import { type Ctx, type GameDef, type Outcome, type Run, points } from '../kit';
import type { Home } from '../scan/home';

type Kind = 'kukka' | 'kulta' | 'liekki';
type Power = 'aurinko' | 'sade';
/** 1 = kevät (pelaaja), −1 = halla. */
type Side = 1 | -1;

const KINDS: Record<Kind, { name: string; pic: string; cost: number; tint: string; ice: string; power: number; r: number; hp: number }> = {
  kukka: { name: 'Kukka', pic: 'kukka2', cost: 25, tint: '#ff7ab4', ice: '#bfe8ff', power: 1, r: 0.66, hp: 5 },
  kulta: { name: 'Kulta', pic: 'kukkakulta', cost: 35, tint: '#ffcf3a', ice: '#fff6d8', power: 0.7, r: 0.42, hp: 4 },
  liekki: { name: 'Liekki', pic: 'kukkaliekki', cost: 45, tint: '#ff5a2a', ice: '#b79bff', power: 0.75, r: 0.46, hp: 6 },
};
const POWERS: Record<Power, { name: string; pic: string; cool: number }> = {
  aurinko: { name: 'Aurinko', pic: 'aurinko', cool: 34 },
  sade: { name: 'Sade', pic: 'sade', cool: 40 },
};

interface LevelInfo {
  name: string;
  goal: string;
  time: number;
  /** Hallan tahti, taito ja tulot pelaajaan verrattuna. */
  pace: number;
  wit: number;
  pay: number;
  start: number;
  kinds: Kind[];
  powers: Power[];
  /** Hallan valmiit jääsydämet. */
  fort?: number;
  /** Jäätyneet tontut, jotka pitää sulattaa. */
  folk?: number;
  /** Kaikki jääsydämet pitää tuhota. */
  raze?: boolean;
  beams?: boolean;
}
const LEVELS: LevelInfo[] = [
  { name: 'Ensikukka', goal: 'Peitä huoneesta enemmän kuin Halla', time: 110, pace: 7, wit: 0.2, pay: 0.55, start: 60, kinds: ['kukka'], powers: [] },
  { name: 'Auringonsäteet', goal: 'Valtaa valoläikät ennen Hallaa', time: 140, pace: 4.6, wit: 0.45, pay: 0.8, start: 60, kinds: ['kukka', 'kulta'], powers: ['sade'], beams: true },
  { name: 'Jäätyneet tontut', goal: 'Sulata kaikki tontut ennen kuin aika loppuu', time: 180, pace: 5.4, wit: 0.4, pay: 0.62, start: 90, kinds: ['kukka', 'kulta', 'liekki'], powers: ['aurinko'], fort: 5, folk: 5 },
  { name: 'Hallayö', goal: 'Halla on oppinut ampumaan. Pidä yli puolet huoneesta', time: 160, pace: 3.4, wit: 0.75, pay: 0.97, start: 70, kinds: ['kukka', 'kulta', 'liekki'], powers: ['aurinko', 'sade'], beams: true },
  { name: 'Jäälinna', goal: 'Murra jokainen jääsydän', time: 230, pace: 9, wit: 0.4, pay: 0.14, start: 120, kinds: ['kukka', 'kulta', 'liekki'], powers: ['aurinko', 'sade'], fort: 7, raze: true },
  { name: 'Ikuinen talvi', goal: 'Halla omistaa huoneen. Ota se takaisin', time: 200, pace: 2.8, wit: 0.95, pay: 1.05, start: 90, kinds: ['kukka', 'kulta', 'liekki'], powers: ['aurinko', 'sade'], fort: 4, beams: true },
];

interface Heart {
  id: number;
  side: Side;
  kind: Kind;
  lvl: number;
  at: P3;
  rig: Rig;
  /** 0–1 itämisen vaihe. */
  grow: number;
  hp: number;
  cool: number;
  hurt: number;
  stun: number;
  lost: number;
  dead: number;
  pop: number;
}
interface Seed {
  id: number;
  side: Side;
  kind: Kind;
  p: THREE.Vector3;
  v: THREE.Vector3;
  t: number;
  to: P3;
}
interface Dart {
  id: number;
  p: THREE.Vector3;
  to: Heart;
  side: Side;
  t: number;
  dmg: number;
}
interface Sprig {
  id: number;
  p: P3;
  f: number;
  yaw: number;
  size: number;
  warm: string;
  cold: string;
  side: Side | 0;
  k: number;
}

const CS = 0.1;
const field = {
  uField: { value: null as THREE.Data3DTexture | null },
  uF0: { value: new THREE.Vector3() },
  uF1: { value: new THREE.Vector3() },
  uRain: { value: 0 },
};
/** Niitty ja jää oikean huoneen pinnoilla. Kenttä on kolmiulotteinen, joten hyllyt, lattia ja sohvan kyljet elävät omaa elämäänsä. */
const meadow: Paint = {
  uniforms: field,
  glsl: /* glsl */ `
uniform highp sampler3D uField;
uniform vec3 uF0;
uniform vec3 uF1;
uniform float uRain;
vec2 h22(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
// Kukat ruudukossa: palauttaa peiton ja värin numeron.
vec3 bloom(vec2 uv, float size){
  vec2 g = uv / size, c = floor(g);
  vec3 best = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 k = c + vec2(i, j);
    vec2 r = h22(k + 3.1);
    if (r.x < 0.42) continue;
    vec2 d = g - (k + 0.2 + 0.6 * h22(k + 9.7));
    float a = atan(d.y, d.x) + r.y * 6.28;
    float petals = 0.15 + 0.075 * cos(a * 5.0);
    float m = smoothstep(petals + 0.03, petals - 0.02, length(d));
    float mid = smoothstep(0.075, 0.045, length(d));
    if (m > best.x) best = vec3(m, r.y, mid);
  }
  return best;
}
// Lehdet limittäin: korkeus ja sävy.
vec2 leaves(vec2 uv){
  float top = 0.0, tone = 0.0;
  for (int l = 0; l < 2; l++) {
    vec2 g = uv * (l == 0 ? 24.0 : 34.0) + float(l) * 7.3, c = floor(g);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 k = c + vec2(i, j), r = h22(k + float(l) * 19.0);
      vec2 d = g - (k + r);
      float a = r.x * 6.28;
      d = mat2(cos(a), -sin(a), sin(a), cos(a)) * d;
      float w = 0.36 * (1.0 - d.x * d.x * 1.4);
      float e = smoothstep(0.0, 0.1, w - abs(d.y)) * step(abs(d.x), 0.8);
      float z = r.y * 0.5 + 0.5 - 0.25 * abs(d.y) - 0.1 * smoothstep(0.04, 0.0, abs(d.y));
      if (e * z > top) { top = e * z; tone = r.y; }
    }
  }
  return vec2(top, tone);
}
vec2 ice2(vec2 uv){
  vec2 g = floor(uv), f = fract(uv);
  float a = 9.0, b = 9.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 k = vec2(i, j), r = h22(g + k);
    float d = length(k + r - f);
    if (d < a) { b = a; a = d; id = r.x; } else if (d < b) b = d;
  }
  return vec2(b - a, id);
}
void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){
  if (kind > 1.5 && kind < 2.5) return;
  float s = texture(uField, (p + n * 0.035 - uF0) * uF1).r * 2.0 - 1.0;
  if (abs(s) < 0.03) return;
  float flat1 = step(0.6, n.y);
  vec2 uv = flat1 > 0.5 ? p.xz : (kind > 0.5 && kind < 1.5 ? wuv : vec2(p.x + p.z, p.y));
  float wob = (n3(p * 8.0) - 0.5) * 0.34 + (n3(p * 27.0) - 0.5) * 0.22;
  float e = s + wob * (1.0 - 0.55 * abs(s));
  float light = (0.62 + 0.38 * uDark) * (1.0 - 0.42 * gShade);
  vec3 c; float a;
  if (e > 0.0) {
    vec2 lf = leaves(uv);
    float big = n3(p * 3.1 + 4.0);
    c = mix(vec3(0.09, 0.27, 0.06), vec3(0.42, 0.66, 0.16), lf.x * (0.45 + 0.55 * big));
    c = mix(c, vec3(0.62, 0.74, 0.2), lf.y * lf.x * 0.35);
    vec3 b1 = bloom(uv + 0.013, 0.085), b2 = bloom(uv * 1.0 + 5.3, 0.052);
    vec3 col1 = b1.y < 0.3 ? vec3(1.0, 0.55, 0.75) : b1.y < 0.6 ? vec3(1.0, 0.98, 0.95) : b1.y < 0.85 ? vec3(0.72, 0.6, 1.0) : vec3(1.0, 0.45, 0.35);
    float dens = smoothstep(0.45, 0.62, n3(p * 2.3 + 11.0));
    c = mix(c, mix(vec3(0.98, 0.93, 0.98), vec3(1.0, 0.85, 0.3), b2.z), b2.x * smoothstep(0.3, 0.6, e) * (1.0 - dens) * (0.4 + 0.6 * flat1));
    c = mix(c, mix(col1, vec3(1.0, 0.82, 0.22), b1.z), b1.x * smoothstep(0.4, 0.7, e) * dens * (0.35 + 0.65 * flat1));
    // Seinillä köynnös, jonka raoista oikea seinä näkyy.
    a = smoothstep(0.1, 0.3, e) * mix(smoothstep(0.35, 0.5, lf.x + e * 0.35), 0.97, flat1);
    c *= light * (1.0 + 0.25 * uRain);
    c += vec3(0.95, 1.0, 0.45) * smoothstep(0.1, 0.03, abs(e - 0.16)) * 0.55;
    c += gLit * c * 1.3;
  } else {
    e = -e;
    vec2 v = ice2(uv * 9.0), w = ice2(uv * 27.0 + 3.0);
    float crack = smoothstep(0.055, 0.0, v.x);
    float frost = fbm3(p * 21.0);
    c = mix(vec3(0.36, 0.6, 0.86), vec3(0.82, 0.93, 1.0), 0.35 * v.y + 0.65 * frost);
    c = mix(c, vec3(0.97, 1.0, 1.0), smoothstep(0.52, 0.66, n3(p * 5.0) + 0.12 * w.y) * (0.35 + 0.65 * flat1));
    c = mix(c, vec3(0.16, 0.36, 0.66), crack * 0.55);
    float tw = pow(h13(floor(p * 260.0)), 40.0) * (0.5 + 0.5 * sin(uClock * 3.0 + p.x * 90.0 + p.z * 70.0));
    a = smoothstep(0.1, 0.3, e) * mix(0.45 + 0.55 * smoothstep(0.4, 0.6, frost + e * 0.25), 0.94, flat1);
    c *= light;
    c += vec3(0.7, 0.9, 1.0) * tw * 0.9;
    c += vec3(0.45, 0.85, 1.0) * smoothstep(0.1, 0.03, abs(e - 0.16)) * 0.7;
    c += gLit * vec3(0.5, 0.75, 1.0) * 0.4;
  }
  add = mix(add, c, a);
  dark = 1.0 - (1.0 - dark) * (1.0 - a);
}`,
};

const WARM = ['grass', 'grass', 'grass', 'daisy', 'daisy', 'clover', 'tulip', 'bell', 'mushroom'];
const COLD = ['frostfern', 'shard', 'shard', 'drift', 'drift', 'frostfern'];
const WARM_TINT = ['#ffffff', '#ff8ab8', '#ffd24a', '#ff6a4a', '#b48cff'];
const m4 = new THREE.Matrix4();
const q4 = new THREE.Quaternion();
const v1 = new THREE.Vector3();
const s1 = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);

/** Kolmiulotteinen valtakenttä huoneen pintojen lähellä. */
export class Field {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly v: Float32Array;
  private readonly want: Float32Array;
  private readonly bytes: Uint8Array;
  readonly shell: Int32Array;
  private readonly tex: THREE.Data3DTexture;
  /** Ylöspäin olevat ruudut, joista pisteet lasketaan. */
  readonly tops: { p: P3; f: number }[] = [];
  private at = 0;
  private readonly x0: number;
  private readonly z0: number;

  constructor(home: Home) {
    const d = home.data;
    this.x0 = d.x0 - CS;
    this.z0 = d.z0 - CS;
    this.nx = Math.ceil((home.nx * 0.05) / CS) + 3;
    this.nz = Math.ceil((home.nz * 0.05) / CS) + 3;
    this.ny = Math.ceil(home.height / CS) + 2;
    const n = this.nx * this.ny * this.nz;
    this.v = new Float32Array(n);
    this.want = new Float32Array(n);
    this.bytes = new Uint8Array(n).fill(128);
    // Vain pintojen lähellä olevat ruudut lasketaan. Väri luetaan pinnalta viereisten ruutujen väliltä, joten mukaan
    // otetaan jokaisen näkyvän pinnan ympäriltä kaikki ruudut, joista lukema voi tulla.
    const near = new Uint8Array(n);
    const span = (v: number, r: number, m: number): [number, number] => [Math.max(0, Math.ceil(v - r)), Math.min(m - 1, Math.floor(v + r))];
    const mark = (x: number, y: number, z: number, rx: number, ry: number, rz: number): void => {
      const [i0, i1] = span((x - this.x0) / CS - 0.5, rx / CS, this.nx);
      const [j0, j1] = span(y / CS + 0.5, ry / CS, this.ny);
      const [k0, k1] = span((z - this.z0) / CS - 0.5, rz / CS, this.nz);
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) near[i + this.nx * (j + this.ny * k)] = 1;
    };
    const flat = home.nx * home.nz;
    const { solid } = d;
    for (let v = 0; v < solid.length; v++) {
      if (!solid[v]) continue;
      const c = v % flat;
      const k = (v - c) / flat;
      const i = c % home.nx;
      const j = (c - i) / home.nx;
      const x = (i > 0 && !solid[v - 1]) || (i < home.nx - 1 && !solid[v + 1]);
      const z = (j > 0 && !solid[v - home.nx]) || (j < home.nz - 1 && !solid[v + home.nx]);
      const y = !solid[v + flat] || (k > 0 && !solid[v - flat]);
      if (!x && !y && !z) continue;
      const q = home.at(c);
      mark(q.x, (k + 0.5) * 0.05, q.z, x ? 0.19 : 0.13, y ? 0.19 : 0.13, z ? 0.19 : 0.13);
    }
    const wall = (x: number, z: number): boolean => [[0.17, 0], [-0.17, 0], [0, 0.17], [0, -0.17]].some(([a, c]) => !home.inside({ x: x + a, z: z + c }));
    const list: number[] = [];
    for (let k = 0; k < this.nz; k++) for (let i = 0; i < this.nx; i++) {
      const x = this.x0 + (i + 0.5) * CS;
      const z = this.z0 + (k + 0.5) * CS;
      if (![[0, 0], [0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]].some(([a, c]) => home.inside({ x: x + a, z: z + c }))) continue;
      const side = wall(x, z);
      for (let j = 0; j < this.ny; j++) {
        const y = (j - 0.5) * CS;
        const id = i + this.nx * (j + this.ny * k);
        if (near[id] || y < 0.13 || (side && y <= 1.5)) list.push(id);
      }
    }
    this.shell = Int32Array.from(list);
    this.tex = new THREE.Data3DTexture(this.bytes, this.nx, this.ny, this.nz);
    this.tex.format = THREE.RedFormat;
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.unpackAlignment = 1;
    this.tex.needsUpdate = true;
    field.uField.value = this.tex;
    field.uF0.value.set(this.x0, -CS, this.z0);
    field.uF1.value.set(1 / (this.nx * CS), 1 / (this.ny * CS), 1 / (this.nz * CS));
    for (const pl of home.platforms) {
      if (pl.kind !== 'floor' && pl.y > Math.min(SEEN, home.height - 0.35)) continue;
      for (const c of pl.cells) {
        const i = c % home.nx;
        const j = Math.floor(c / home.nx);
        if (i % 2 || j % 2) continue;
        const q = home.at(c);
        const p = { x: q.x, y: pl.kind === 'floor' ? 0 : pl.y, z: q.z };
        this.tops.push({ p, f: this.index(p.x, p.y + 0.03, p.z) });
      }
    }
  }
  index(x: number, y: number, z: number): number {
    const i = Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / CS)));
    const j = Math.max(0, Math.min(this.ny - 1, Math.floor(y / CS + 1)));
    const k = Math.max(0, Math.min(this.nz - 1, Math.floor((z - this.z0) / CS)));
    return i + this.nx * (j + this.ny * k);
  }
  get(p: P3): number {
    return this.v[this.index(p.x, p.y + 0.03, p.z)];
  }
  /** Laskee osan kentästä uudestaan ja liu'uttaa kaikkia ruutuja kohti tavoitetta. */
  update(dt: number, push: (x: number, y: number, z: number) => number, part = 6): void {
    const { shell, want, v, bytes, nx, ny } = this;
    const n = Math.ceil(shell.length / part);
    for (let c = 0; c < n; c++) {
      const id = shell[this.at];
      this.at = (this.at + 1) % shell.length;
      const i = id % nx;
      const j = Math.floor(id / nx) % ny;
      const k = Math.floor(id / (nx * ny));
      want[id] = push(this.x0 + (i + 0.5) * CS, (j - 0.5) * CS, this.z0 + (k + 0.5) * CS);
    }
    const r = dt * 0.85;
    for (let c = 0; c < shell.length; c++) {
      const id = shell[c];
      const d = want[id] - v[id];
      if (d !== 0) {
        v[id] += Math.max(-r, Math.min(r, d));
        bytes[id] = 128 + v[id] * 127;
      }
    }
    this.tex.needsUpdate = true;
  }
  fill(f: (x: number, y: number, z: number) => number): void {
    this.update(99, f, 1);
  }
  dispose(): void {
    this.tex.dispose();
  }
}

class Spring implements Run {
  private readonly lv: LevelInfo;
  private readonly rnd: () => number;
  private readonly fieldOf: Field;
  private readonly hearts: Heart[] = [];
  private readonly seeds: Seed[] = [];
  private readonly darts: Dart[] = [];
  private readonly sprigs: Sprig[] = [];
  private readonly girl: Puppet;
  private readonly king: Puppet;
  private readonly folk: { p: Puppet; at: P3; warm: number; free: boolean; ice: Rig }[] = [];
  private beam: { at: P3; t: number; warm: number; cold: number } | null = null;
  private beamT = 9;
  private sun: number;
  private cold: number;
  private tool: Kind = 'kukka';
  private armed: Power | null = null;
  private readonly ready: Record<Power, number> = { aurinko: 12, sade: 10 };
  private rain = 0;
  private heat: { p: P3; t: number }[] = [];
  private left: number;
  private t = 0;
  private share = { warm: 0, cold: 0 };
  private over = false;
  private planted = 0;
  private broken = 0;
  private ids = 0;
  private aiT: number;
  private coach: Coach | null = null;
  private finger: { x: number; y: number } | null = null;
  private readonly scale: number;
  private tick = 0;
  private spot = 0;

  constructor(
    private readonly c: Ctx,
    private readonly level: number,
  ) {
    const { st, home, ui } = c;
    const lv = LEVELS[level];
    this.lv = { ...lv, pace: lv.pace * (1 + c.ease), wit: lv.wit * (1 - c.ease * 0.5), pay: lv.pay * (1 - c.ease * 0.6), time: lv.time + (lv.fort ? Math.round((c.ease * 100) / 10) * 10 : 0) };
    this.rnd = seeded(level * 311 + Math.round(home.floor.area * 91));
    this.left = this.lv.time;
    this.sun = this.lv.start;
    this.cold = this.lv.start * 0.8;
    this.aiT = 5;
    this.fieldOf = new Field(home);
    // Kukkien kantama seuraa huoneen kokoa, jotta pelin kesto pysyy samana.
    this.scale = Math.max(0.78, Math.min(1.25, Math.sqrt((this.fieldOf.tops.length * CS * CS) / 16)));
    st.setHome(home, meadow);
    st.setMood(MOODS.dusk);
    this.girl = new Puppet(st.toys, 'tytto', '#3fae6a', 0.17);
    this.king = new Puppet(st.toys, 'halla', '#bfe6ff', 0.21);
    this.setup();
    this.plantDecor();
    this.fieldOf.fill((x, y, z) => this.push(x, y, z));
    ui.setTools([
      ...this.lv.kinds.map((k) => ({ id: k, pic: KINDS[k].pic, name: KINDS[k].name, cost: KINDS[k].cost })),
      ...this.lv.powers.map((k) => ({ id: k, pic: POWERS[k].pic, name: POWERS[k].name })),
    ]);
    ui.onTool = (id) => this.choose(id);
    st.handler = {
      down: (t) => {
        this.finger = { x: t.x, y: t.y };
        return st.driver.kind === 'xr';
      },
      move: (t) => (this.finger = { x: t.x, y: t.y }),
      up: (t) => {
        this.finger = null;
        if (t.moved >= 14) this.act(t);
      },
      tap: (t) => {
        this.finger = null;
        this.act(t);
      },
    };
    ui.title(this.lv.name, this.lv.goal);
    if (level === 0) this.teach();
    else if (level === 1) ui.say('Kultakukka tuottaa lisää auringonvaloa. Valoläikkä antaa ison potin sille, joka kasvaa sen alle.', 7, 'kukkakulta');
    else if (level === 2) ui.say('Liekkikukka ampuu lähimpiä jääsydämiä. Aurinko sulattaa ison alueen kerralla.', 7, 'kukkaliekki');
    this.status();
  }

  private setup(): void {
    const { home, st } = this.c;
    // Kasvusto ei yllä leijuviin saariin, joten tyhjässäkin huoneessa kaikki paikat ovat oikeilla pinnoilla.
    const sites = pickSites(home, { min: 8, max: 16, r: 0.12, gap: 0.6, floor: home.surfaces.length < 4 ? 10 : 6, isles: -1, low: 0.08 });
    const d = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    const ahead = (s: P3) => {
      const dx = s.x - st.eye.x;
      const dz = s.z - st.eye.z;
      const l = Math.max(0.3, Math.hypot(dx, dz));
      return (dx * st.gaze.x + dz * st.gaze.z) / l - Math.abs(l - 1.1) * 0.4 - Math.max(0, s.y - 1) * 0.6;
    };
    const mine = [...sites].sort((a, b) => ahead(b) - ahead(a))[0];
    const far = [...sites].filter((s) => s !== mine).sort((a, b) => d(b, mine) + b.y * 0.3 - d(a, mine) - a.y * 0.3);
    this.put(1, 'kukka', mine, 2, 1);
    this.girl.put({ x: mine.x + 0.13, y: mine.y, z: mine.z + 0.05 }, Math.atan2(st.eye.x - mine.x, st.eye.z - mine.z));
    this.girl.play('wave');
    const n = this.lv.fort ?? 1;
    far.slice(0, n).forEach((s, i) => this.put(-1, i % 3 === 2 && this.lv.wit > 0.55 ? 'liekki' : 'kukka', s, this.lv.fort ? (i < 2 ? 2 : 1) : 2, 1));
    const throne = far[0];
    this.king.put({ x: throne.x - 0.15, y: throne.y, z: throne.z }, Math.atan2(mine.x - throne.x, mine.z - throne.z));
    // Tontut jäihin kauas pelaajan kukasta, mutta aina pinnalle, jolle kevät yltää.
    const ice: P3[] = [];
    for (const s of far.slice(1)) {
      const pl = s.platform ?? home.floor;
      const q = home.fit(pl, s.x + 0.12, s.z + 0.04, 0.05, 0.25) ?? home.fit(pl, s.x, s.z, 0.04, 0.3);
      if (q && ice.every((o) => d(o, q) > 0.4) && this.fieldOf.tops.some((t) => d(t.p, q) < 0.16)) ice.push(q);
    }
    for (let i = 0; i < Math.min(ice.length, this.lv.folk ?? 0); i++) {
      const at = ice[i];
      const p = new Puppet(st.toys, 'tonttu', ['#d8372b', '#ffb52e', '#3b7dd8', '#8a4fd0', '#3fae6a'][i % 5], 0.17);
      p.put(at, this.rnd() * 6);
      p.frozen = 1;
      const block = new Rig(st.toys, 'b_jaa', '#bfe6ff', 0.15);
      block.pos.set(at.x, at.y + 0.08, at.z);
      block.squash.y = 1.15;
      this.folk.push({ p, at, warm: 0, free: false, ice: block });
    }
  }
  private plantDecor(): void {
    const { toys } = this.c.st;
    const tops = this.fieldOf.tops;
    const share = Math.min(0.42, 620 / tops.length);
    for (const t of tops) {
      if (this.rnd() > share) continue;
      const p = { x: t.p.x + (this.rnd() - 0.5) * 0.08, y: t.p.y, z: t.p.z + (this.rnd() - 0.5) * 0.08 };
      const warm = WARM[Math.floor(this.rnd() * WARM.length)];
      const cold = COLD[Math.floor(this.rnd() * COLD.length)];
      const id = toys.add(warm, warm === 'grass' || warm === 'clover' || warm === 'mushroom' ? '#ffffff' : WARM_TINT[Math.floor(this.rnd() * WARM_TINT.length)]);
      this.sprigs.push({ id, p, f: t.f, yaw: this.rnd() * 6.28, size: (warm === 'grass' ? 0.17 : warm === 'mushroom' ? 0.2 : 0.19) * (0.75 + this.rnd() * 0.6), warm, cold, side: 0, k: 0 });
    }
  }

  // ---- Voimakenttä ----
  private reach(h: Heart): number {
    return KINDS[h.kind].r * (1 + 0.24 * (h.lvl - 1)) * this.scale;
  }
  private might(h: Heart): number {
    return KINDS[h.kind].power * (0.8 + 0.4 * h.lvl) * h.grow * (h.stun > 0 ? 0.25 : 1) * (h.side === 1 && this.rain > 0 ? 1.55 : 1);
  }
  /** Kevään ja hallan voimien erotus pisteessä: −1…1. Kasvusto valuu alaspäin helposti ja kiipeää hitaasti. */
  private push(x: number, y: number, z: number): number {
    let warm = 0;
    let ice = 0;
    for (const h of this.hearts) {
      if (h.dead) continue;
      const dx = x - h.at.x;
      if (dx > 1.6 || dx < -1.6) continue;
      const dz = z - h.at.z;
      if (dz > 1.6 || dz < -1.6) continue;
      let dy = y - h.at.y;
      dy = dy < 0 ? -dy * 0.62 : dy * 1.7;
      const r = this.reach(h);
      const d2 = (dx * dx + dz * dz + dy * dy) / (r * r);
      if (d2 >= 1) continue;
      const f = this.might(h) * (1 - d2);
      if (h.side === 1) warm += f;
      else ice += f;
    }
    for (const b of this.heat) {
      const d2 = ((x - b.p.x) ** 2 + (z - b.p.z) ** 2 + ((y - b.p.y) * 0.8) ** 2) / 0.36;
      if (d2 < 1) warm += 5 * (1 - d2);
    }
    if (warm < 0.06 && ice < 0.06) return 0;
    const k = (warm - ice) / Math.max(0.35, warm + ice);
    return Math.max(-1, Math.min(1, k * 1.6));
  }

  // ---- Istutus ----
  private put(side: Side, kind: Kind, at: P3, lvl = 1, grow = 0): Heart {
    const { toys } = this.c.st;
    const K = KINDS[kind];
    const rig = new Rig(toys, side === 1 ? `kukka${lvl}` : `jaa${lvl}`, side === 1 ? K.tint : K.ice, 0.3);
    rig.pos.set(at.x, at.y, at.z);
    rig.yaw = this.rnd() * 6.28;
    const h: Heart = { id: ++this.ids, side, kind, lvl, at: { x: at.x, y: at.y, z: at.z }, rig, grow, hp: K.hp, cool: 1.5, hurt: 0, stun: 0, lost: 0, dead: 0, pop: grow ? 0 : 1 };
    h.hp = this.hpOf(h);
    this.hearts.push(h);
    return h;
  }
  private hpOf(h: Heart): number {
    return KINDS[h.kind].hp * (0.6 + 0.4 * h.lvl);
  }
  private nearOwn(p: P3, side: Side): Heart | null {
    return this.hearts.find((h) => h.side === side && !h.dead && Math.hypot(h.at.x - p.x, h.at.y - p.y, h.at.z - p.z) < 0.17) ?? null;
  }
  private choose(id: string): void {
    const { ui, snd } = this.c;
    if (id in KINDS) {
      this.tool = id as Kind;
      this.armed = null;
      snd.sfx('tap');
      if (this.lv.kinds.length > 1) ui.say({ kukka: 'Kukka levittää kevättä laajalle.', kulta: 'Kultakukka tuottaa auringonvaloa, mutta leviää vähän.', liekki: 'Liekkikukka ampuu jääsydämiä noin metrin päähän.' }[this.tool], 2.4, KINDS[this.tool].pic);
      this.status();
      return;
    }
    const k = id as Power;
    if (this.ready[k] > 0) {
      snd.sfx('deny');
      return;
    }
    if (k === 'sade') {
      this.rain = 9;
      this.ready.sade = POWERS.sade.cool;
      snd.sfx('grow');
      ui.title('Kevätsade!', 'Kukat kasvavat yli rajojen', 'good');
      return;
    }
    this.armed = this.armed === k ? null : k;
    ui.say(this.armed ? 'Napauta kohtaa, jonka aurinko sulattaa.' : '', 3, 'aurinko');
    this.status();
  }
  private spotAt(x: number, y: number): P3 | null {
    const { st, home } = this.c;
    const ray = st.ray(x, y);
    const hit = home.cast(ray.o, ray.d, 8);
    if (!hit) return null;
    let pl = hit.platform;
    let q = hit.point;
    if (!pl) {
      q = { x: q.x - hit.normal.x * 0.06, y: q.y, z: q.z - hit.normal.z * 0.06 };
      pl = home.platformAt(q.x, q.z, q.y + 0.12, 0.05) ?? home.platformAt(hit.point.x + hit.normal.x * 0.08, hit.point.z + hit.normal.z * 0.08, hit.point.y);
      if (hit.kind === 'wall' && pl) q = { x: hit.point.x + hit.normal.x * 0.1, y: pl.y, z: hit.point.z + hit.normal.z * 0.1 };
    }
    if (!pl) return null;
    return home.fit(pl, q.x, q.z, 0.045, 0.2);
  }
  private act(t: Touch): void {
    if (this.over) return;
    const { ui, snd } = this.c;
    const p = this.spotAt(t.x, t.y);
    if (!p) {
      snd.sfx('deny');
      return;
    }
    if (this.armed === 'aurinko') {
      this.armed = null;
      this.ready.aurinko = POWERS.aurinko.cool;
      this.blaze(p);
      this.status();
      return;
    }
    const K = KINDS[this.tool];
    if (this.sun < K.cost) {
      snd.sfx('deny');
      ui.say(`Tämä siemen tarvitsee ${K.cost} valoa. Valoa kertyy sitä enemmän, mitä isompi alueesi on.`, 2.4);
      return;
    }
    const own = this.nearOwn(p, 1);
    if (own && (own.lvl >= 3 || own.kind !== this.tool)) {
      snd.sfx('deny');
      ui.say(own.lvl >= 3 ? 'Tämä kukka on jo täydessä mitassaan.' : 'Tässä kasvaa jo toinen kukka.', 1.8);
      return;
    }
    if (!own && this.fieldOf.get(p) < -0.25) {
      snd.sfx('deny');
      ui.say('Jäässä siemen ei idä. Istuta rajan tuntumaan, niin kevät työntää jään tieltään.', 2.6, 'siemen');
      return;
    }
    this.sun -= K.cost;
    const from = new THREE.Vector3().copy(t.ray.o).addScaledVector(t.ray.d, 0.25);
    from.y -= 0.1;
    this.toss(1, this.tool, from, p);
    snd.sfx('throw', 0.7, 1.2);
    this.status();
  }
  private toss(side: Side, kind: Kind, from: THREE.Vector3, to: P3): void {
    const { toys } = this.c.st;
    const t = 0.35 + from.distanceTo(to as THREE.Vector3) * 0.2;
    this.seeds.push({ id: toys.add(side === 1 ? 'siemen' : 'jaasiemen', side === 1 ? KINDS[kind].tint : KINDS[kind].ice), side, kind, p: from.clone(), v: lob(from, to, t, 4), t, to });
  }
  /** Siemen osui pintaan: uusi kukka tai vanhan kasvu. */
  private sprout(s: Seed): void {
    const { st, snd } = this.c;
    const old = this.nearOwn(s.to, s.side);
    if (old && old.lvl < 3) {
      old.lvl++;
      old.rig.remove();
      const K = KINDS[old.kind];
      old.rig = new Rig(st.toys, s.side === 1 ? `kukka${old.lvl}` : `jaa${old.lvl}`, s.side === 1 ? K.tint : K.ice, 0.3);
      old.rig.pos.set(old.at.x, old.at.y, old.at.z);
      old.hp = this.hpOf(old);
      old.pop = 1;
    } else {
      // Jää on voinut ehtiä paikalle lennon aikana.
      if (this.fieldOf.get(s.to) * s.side < -0.35) {
        bursts.snow(st.fx, s.to, 0.6);
        snd.sfx('wither', 0.5);
        return;
      }
      this.put(s.side, s.kind, s.to);
    }
    if (s.side === 1) {
      this.planted++;
      snd.sfx('grow', 0.8, 0.95 + Math.random() * 0.15);
      bursts.petals(st.fx, { x: s.to.x, y: s.to.y + 0.06, z: s.to.z }, 0.8);
      bursts.dust(st.fx, s.to, 0.5, '#c9a878');
    } else {
      snd.sfx('freeze', 0.55);
      bursts.snow(st.fx, s.to, 0.9);
    }
  }
  /** Auringonläikkä: sulattaa ja lamauttaa. */
  private blaze(p: P3): void {
    const { st, snd, ui } = this.c;
    this.heat.push({ p, t: 5 });
    snd.sfx('spell');
    snd.sfx('star', 0.7);
    ui.flash('#ffe08a');
    bursts.magic(st.fx, { x: p.x, y: p.y + 0.1, z: p.z }, '#ffd24a', 2.4);
    for (const h of this.hearts) if (h.side === -1 && !h.dead && Math.hypot(h.at.x - p.x, h.at.y - p.y, h.at.z - p.z) < 0.62) {
      h.stun = 6;
      this.harm(h, 5);
    }
  }
  private harm(h: Heart, dmg: number): void {
    const { st, snd } = this.c;
    if (h.dead) return;
    h.hp -= dmg;
    h.hurt = 1;
    if (h.hp > 0) return;
    h.dead = 0.01;
    this.broken += h.side === -1 ? 1 : 0;
    const p = { x: h.at.x, y: h.at.y + 0.08, z: h.at.z };
    if (h.side === -1) {
      snd.sfx('crash', 0.5, 1.5);
      bursts.chips(st.fx, p, 1.3, '#cfeeff');
      bursts.magic(st.fx, p, '#8fd8ff', 1.1);
      this.sun += 10;
      this.c.ui.pop(p, '+10', 'gold');
    } else {
      snd.sfx('wither', 0.8);
      bursts.petals(st.fx, p, 1.2);
      this.cold += 8;
    }
  }

  // ---- Halla ajattelee samoilla säännöillä ----
  /** Paras istutuspaikka joukkueelle: kuinka paljon uutta aluetta se toisi. */
  private best(side: Side, kind: Kind, tries: number): { p: P3; v: number } | null {
    const { tops, v } = this.fieldOf;
    let out: { p: P3; v: number } | null = null;
    const r = KINDS[kind].r * this.scale * 0.8;
    for (let i = 0; i < tries; i++) {
      const t = tops[Math.floor(Math.random() * tops.length)];
      if (v[t.f] * side < -0.2) continue;
      if (this.nearOwn(t.p, side)) continue;
      let gain = 0;
      const step = Math.max(1, Math.floor(tops.length / 420));
      for (let k = i % step; k < tops.length; k += step) {
        const q = tops[k];
        let dy = q.p.y - t.p.y;
        dy = dy < 0 ? -dy * 0.62 : dy * 1.7;
        const d = Math.hypot(q.p.x - t.p.x, q.p.z - t.p.z, dy);
        if (d > r) continue;
        const now = v[q.f] * side;
        gain += now > 0.4 ? 0.04 : now > -0.1 ? 1 : 1.35 * (1 - d / r);
      }
      if (this.beam) gain += 14 * Math.max(0, 1 - Math.hypot(this.beam.at.x - t.p.x, this.beam.at.y - t.p.y, this.beam.at.z - t.p.z) / 0.6);
      if (side === 1) for (const f of this.folk) if (!f.free) gain += 16 * Math.max(0, 1 - Math.hypot(f.at.x - t.p.x, f.at.y - t.p.y, f.at.z - t.p.z) / 0.5);
      if (!out || gain > out.v) out = { p: t.p, v: gain };
    }
    return out;
  }
  think(side: Side, wit: number): void {
    const purse = side === 1 ? this.sun : this.cold;
    const own = this.hearts.filter((h) => h.side === side && !h.dead);
    const foes = this.hearts.filter((h) => h.side !== side && !h.dead);
    const can = (k: Kind) => (side === -1 || this.lv.kinds.includes(k)) && purse >= KINDS[k].cost;
    let kind: Kind = 'kukka';
    if (wit > 0.35 && can('kulta') && own.filter((h) => h.kind === 'kulta').length < Math.min(4, 1 + this.t / 40) && this.left > 50 && Math.random() < 0.4) kind = 'kulta';
    else if (wit > 0.5 && can('liekki') && foes.length && Math.random() < (this.lv.raze && side === 1 ? 0.6 : 0.3)) kind = 'liekki';
    if (!can(kind)) return;
    // Jäälinnassa Halla korvaa vain osan murretuista sydämistä, joten linna kuluu loppuun.
    if (side === -1 && this.lv.raze && own.length > 3 && this.t > 30) return;
    let to = this.best(side, kind, Math.round(4 + wit * 26));
    if (kind === 'liekki') {
      // Ampuja mahdollisimman lähelle vihollista omalle maalle.
      const spots = this.fieldOf.tops.filter((t) => this.fieldOf.v[t.f] * side > 0.1);
      let bd = 1e9;
      for (let i = 0; i < 40 && spots.length; i++) {
        const p = spots[Math.floor(Math.random() * spots.length)].p;
        for (const f of foes) {
          const d = Math.abs(Math.hypot(f.at.x - p.x, f.at.y - p.y, f.at.z - p.z) - 0.6);
          if (d < bd && !this.nearOwn(p, side)) {
            bd = d;
            to = { p, v: 40 };
          }
        }
      }
    }
    // Testipelaaja tavoittelee tason omaa päämäärää kuten ihminen.
    const goals = side === 1 ? [...this.folk.filter((f) => !f.free).map((f) => f.at), ...(this.lv.raze ? foes.map((f) => f.at) : [])] : [];
    if (goals.length && Math.random() < 0.65) {
      const g = goals[Math.floor(Math.random() * goals.length)];
      const near = this.fieldOf.tops.filter((t) => this.fieldOf.v[t.f] > -0.2 && Math.hypot(t.p.x - g.x, t.p.y - g.y, t.p.z - g.z) < 0.7).sort((a, b) => Math.hypot(a.p.x - g.x, a.p.y - g.y, a.p.z - g.z) - Math.hypot(b.p.x - g.x, b.p.y - g.y, b.p.z - g.z));
      if (near.length) {
        const old = this.nearOwn(near[0].p, 1);
        to = { p: old && old.lvl < 3 ? old.at : near[0].p, v: 30 };
        if (old) kind = old.kind;
      }
    }
    if (!can(kind)) return;
    // Vahvista vanhaa, jos uutta tilaa ei löydy tai raja painaa päälle.
    const weak = own.filter((h) => h.lvl < 3 && h.kind === 'kukka').sort((a, b) => this.fieldOf.get(a.at) * side - this.fieldOf.get(b.at) * side)[0];
    if (weak && kind === 'kukka' && (!to || to.v < 9 + wit * 5 || (this.fieldOf.get(weak.at) * side < 0.7 && Math.random() < wit))) to = { p: weak.at, v: 1 };
    if (!to) return;
    if (side === 1) this.sun -= KINDS[kind].cost;
    else this.cold -= KINDS[kind].cost;
    const from = side === 1 ? this.girl.hand('R') : this.king.hand('R');
    if (side === -1) {
      this.king.face = Math.atan2(to.p.x - this.king.pos.x, to.p.z - this.king.pos.z);
      this.king.play('throw');
    }
    this.toss(side, kind, from, to.p);
  }

  private teach(): void {
    let good: P3 | null = null;
    this.coach = new Coach(this.c.ui, [
      { text: 'Halla jäädyttää huonettasi. Kasvata kevät sen tilalle!', who: 'halla', done: () => true, min: 3.6 },
      { text: 'Napauta lattiaa, sohvaa tai pöytää. Siemen lentää siihen ja kasvattaa kukan.', who: 'kukka2', done: () => this.planted > 0, at: () => (good ??= this.best(1, 'kukka', 60)?.p ?? null), tag: 'Istuta tähän' },
      { text: 'Hyvä! Istuta seuraava vähän kauemmas, niin alue laajenee.', who: 'tytto', done: () => this.planted > 2, min: 3 },
      { text: 'Kun napautat samaa kukkaa uudestaan, se vahvistuu ja työntää jäätä.', who: 'kukka3', done: () => this.hearts.some((h) => h.side === 1 && h.lvl > 1 && h.id > 1), min: 5 },
      { text: 'Korkealta kasvusto valuu alas. Kukka hyllyllä kattaa myös lattian sen alla.', who: 'siemen', done: () => this.left < 20, min: 7 },
    ], this.c.st);
  }
  private status(): void {
    const { ui } = this.c;
    ui.chip('sun', '@aurinko', Math.floor(this.sun), { color: '#ffd24a' });
    const s = Math.max(0, Math.ceil(this.left));
    ui.versus(this.share.warm, this.share.cold, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, { ca: '#4fb35a', cb: '#5aaeea', ia: 'flower', ib: 'flake', hot: s <= 15 });
    if (this.lv.folk) ui.chip('folk', '@tonttu', `${this.folk.filter((f) => f.free).length}/${this.folk.length}`);
    if (this.lv.raze) ui.chip('raze', '@jaa1', String(this.hearts.filter((h) => h.side === -1 && !h.dead).length));
    for (const k of this.lv.kinds) ui.tool(k, { on: this.tool === k && !this.armed, can: this.sun >= KINDS[k].cost });
    for (const k of this.lv.powers) ui.tool(k, { on: this.armed === k, cool: this.ready[k] / POWERS[k].cool, badge: this.ready[k] > 0 ? `${Math.ceil(this.ready[k])} s` : 'Valmis' });
  }

  update(dt: number): void {
    const { st, snd } = this.c;
    this.t += dt;
    if (!this.over && dt) {
      this.left -= dt;
      const w = this.hearts.filter((h) => h.side === 1 && h.kind === 'kulta' && !h.dead).reduce((s, h) => s + h.lvl, 0);
      const c = this.hearts.filter((h) => h.side === -1 && h.kind === 'kulta' && !h.dead).reduce((s, h) => s + h.lvl, 0);
      this.sun = Math.min(250, this.sun + dt * (3.4 + 3.6 * this.share.warm + 0.62 * w));
      this.cold = Math.min(200, this.cold + dt * this.lv.pay * (3.4 + 3.6 * this.share.cold + 0.62 * c));
      this.aiT -= dt;
      if (this.aiT <= 0) {
        this.aiT = this.lv.pace * (0.7 + Math.random() * 0.6);
        this.think(-1, this.lv.wit);
      }
      this.coach?.update(dt);
    }
    for (const k of this.lv.powers) this.ready[k] = Math.max(0, this.ready[k] - dt);
    this.rain = Math.max(0, this.rain - dt);
    field.uRain.value += ((this.rain > 0 ? 1 : 0) - field.uRain.value) * Math.min(1, dt * 2);
    this.heat = this.heat.filter((h) => (h.t -= dt) > 0);
    this.updateSeeds(dt);
    this.updateHearts(dt);
    this.updateDarts(dt);
    if (dt) this.fieldOf.update(dt, (x, y, z) => this.push(x, y, z));
    this.updateSprigs(dt);
    this.updateBeam(dt);
    this.updateFolk(dt);
    this.girl.face = Math.atan2(st.eye.x - this.girl.pos.x, st.eye.z - this.girl.pos.z);
    this.girl.update(dt);
    if (!this.king.acting) this.king.face = Math.atan2(st.eye.x - this.king.pos.x, st.eye.z - this.king.pos.z);
    this.king.update(dt);
    for (const h of this.heat) {
      const k = Math.min(1, h.t);
      st.lamp({ x: h.p.x, y: h.p.y + 0.35, z: h.p.z }, '#ffd24a', 1.3, 2.2 * k);
      st.fx.beam({ x: h.p.x, y: this.c.home.height, z: h.p.z }, h.p, 0.5, '#ffe08a', { alpha: 0.3 * k, core: 0.2, flow: 0.4 });
      st.fx.ring({ x: h.p.x, y: h.p.y + 0.012, z: h.p.z }, 0.58, '#ffd24a', { width: 0.03, dash: 24, spin: 0.08, alpha: k });
    }
    if (this.rain > 0) {
      const { w, d } = this.c.home.size;
      for (let i = 0; i < 3; i++) st.fx.burst({ n: 1, at: { x: (Math.random() - 0.5) * w, y: this.c.home.height - 0.2, z: (Math.random() - 0.5) * d }, dir: { x: 0.05, y: -1, z: 0 }, speed: 2.6, spread: 0.02, fig: Fig.Petal, color: '#aee4ff', size: 0.011, life: 0.9, gravity: 1 });
    }
    // Kohdistus sormen alla
    if (this.finger && !this.over) {
      const p = this.spotAt(this.finger.x, this.finger.y);
      if (p) {
        const K = KINDS[this.tool];
        const own = this.nearOwn(p, 1);
        const bad = !this.armed && ((!own && this.fieldOf.get(p) < -0.25) || this.sun < K.cost);
        const c = this.armed ? '#ffd24a' : bad ? '#ff6a55' : K.tint;
        st.fx.ring({ x: p.x, y: p.y + 0.01, z: p.z }, 0.07, c, { width: 0.25, fill: 0.35 });
        st.fx.ring({ x: p.x, y: p.y + 0.01, z: p.z }, this.armed ? 0.58 : K.r * this.scale, c, { width: 0.02, dash: 30, spin: 0.03 });
      }
    }
    this.tick -= dt;
    if (this.tick <= 0) {
      this.tick = 0.25;
      this.count();
      this.status();
      if (!this.over) this.judge();
    }
    snd.heat += ((this.left < 25 ? 1 : 0.4 + Math.abs(this.share.warm - this.share.cold) * 0.2 + (this.share.warm > 0.4 ? 0.2 : 0)) - snd.heat) * Math.min(1, dt * 0.8);
  }
  private count(): void {
    const { tops, v } = this.fieldOf;
    let w = 0;
    let c = 0;
    for (const t of tops) {
      if (v[t.f] > 0.12) w++;
      else if (v[t.f] < -0.12) c++;
    }
    this.share = { warm: w / tops.length, cold: c / tops.length };
  }
  private updateSeeds(dt: number): void {
    const { st } = this.c;
    for (let i = this.seeds.length - 1; i >= 0; i--) {
      const s = this.seeds[i];
      s.t -= dt;
      s.v.y -= 4 * dt;
      s.p.addScaledVector(s.v, dt);
      if (s.t <= 0) {
        st.toys.remove(s.id);
        this.seeds.splice(i, 1);
        this.sprout(s);
        continue;
      }
      st.toys.set(s.id, m4.compose(s.p, q4.setFromEuler(new THREE.Euler(s.t * 9, s.t * 6, 0)), s1.setScalar(0.22)));
      st.fx.burst({ n: 1, at: s.p, spread: 0.05, fig: s.side === 1 ? Fig.Petal : Fig.Flake, color: s.side === 1 ? KINDS[s.kind].tint : '#dff4ff', size: 0.013, life: 0.6, solid: 0.6, drag: 2, spin: 3 });
    }
  }
  private updateHearts(dt: number): void {
    const { st } = this.c;
    for (let i = this.hearts.length - 1; i >= 0; i--) {
      const h = this.hearts[i];
      const f = this.fieldOf.get(h.at) * h.side;
      if (h.dead) {
        h.dead += dt * 1.6;
        h.rig.size = 0.3 * Math.max(0.01, 1 - h.dead);
        h.rig.roll = h.dead * 1.2;
        h.rig.write();
        if (h.dead >= 1) {
          h.rig.remove();
          this.hearts.splice(i, 1);
        }
        continue;
      }
      h.grow = Math.min(1, h.grow + dt / 1.8);
      h.hurt = Math.max(0, h.hurt - dt * 4);
      h.stun = Math.max(0, h.stun - dt);
      h.pop = Math.max(0, h.pop - dt * 2.4);
      h.hp = Math.min(this.hpOf(h), h.hp + dt * 0.12);
      // Vieraan alueen keskelle jäänyt sydän sammuu.
      h.lost = f < -0.1 && h.grow >= 1 ? h.lost + dt : Math.max(0, h.lost - dt);
      if (h.lost > 2.4) {
        h.hp = 0;
        this.harm(h, 1);
        continue;
      }
      const wind = Math.sin(this.t * 1.7 + h.id) * 0.05;
      const g = h.grow < 1 ? h.grow * (1 + 0.35 * Math.sin(h.grow * Math.PI)) : 1 + 0.3 * h.pop * Math.sin(h.pop * 9);
      const base = h.side === 1 ? 0.3 : 0.33;
      h.rig.size = Math.max(0.01, base * g * (h.stun > 0 ? 0.8 : 1));
      h.rig.roll = h.side === 1 ? wind + h.lost * 0.2 : 0.05 * h.hurt * Math.sin(this.t * 60);
      h.rig.pitch = h.side === 1 ? 0.05 * Math.sin(this.t * 1.3 + h.id * 2) : 0;
      h.rig.look(h.hurt > 0.4 ? Look.Flash : Look.Plain, h.hurt * 0.8);
      h.rig.write();
      const top = { x: h.at.x, y: h.at.y + (h.side === 1 ? [0.15, 0.18, 0.23][h.lvl - 1] : [0.12, 0.16, 0.21][h.lvl - 1]), z: h.at.z };
      const col = h.side === 1 ? KINDS[h.kind].tint : h.kind === 'liekki' ? '#a98cff' : '#6fc8ff';
      if ((h.id + Math.floor(this.t * 2)) % 4 === 0) st.lamp(top, col, 0.45, 0.45 * h.grow);
      st.fx.mark(Fig.Glow, top, 0.06 + 0.01 * Math.sin(this.t * 3 + h.id), col, 0.4 * h.grow);
      if (h.hp < this.hpOf(h) - 0.3) st.fx.bar({ x: top.x, y: top.y + 0.06, z: top.z }, 0.08, h.hp / this.hpOf(h), h.side === 1 ? '#7fd36a' : '#6fc8ff', 0.0075);
      if (h.kind === 'kulta' && Math.random() < dt * 1.6) st.fx.burst({ n: 1, at: top, dir: { x: 0, y: 1, z: 0 }, speed: 0.18, spread: 0.06, fig: Fig.Star, color: '#ffe08a', size: 0.014, life: 1.1 });
      if (h.kind === 'liekki' && h.grow >= 1 && h.stun <= 0) {
        h.cool -= dt;
        if (h.cool <= 0) {
          let best: Heart | null = null;
          let bd = 1.0 * this.scale + 0.12 * (h.lvl - 1);
          for (const q of this.hearts) {
            if (q.side === h.side || q.dead) continue;
            const d = Math.hypot(q.at.x - h.at.x, q.at.y - h.at.y, q.at.z - h.at.z);
            if (d < bd && this.c.home.los(top, { x: q.at.x, y: q.at.y + 0.1, z: q.at.z })) {
              bd = d;
              best = q;
            }
          }
          if (best) {
            h.cool = 2.3 - 0.35 * (h.lvl - 1);
            h.pop = 0.5;
            this.darts.push({ id: st.toys.add(h.side === 1 ? 'kipina' : 'shard', h.side === 1 ? '#ff8a3a' : '#c8b4ff'), p: new THREE.Vector3(top.x, top.y, top.z), to: best, side: h.side, t: 0, dmg: 1 + 0.4 * (h.lvl - 1) });
            this.c.snd.sfx(h.side === 1 ? 'throw' : 'freeze', 0.25, 1.4);
          } else h.cool = 0.3;
        }
      }
    }
  }
  private updateDarts(dt: number): void {
    const { st } = this.c;
    for (let i = this.darts.length - 1; i >= 0; i--) {
      const d = this.darts[i];
      d.t += dt;
      v1.set(d.to.at.x, d.to.at.y + 0.09, d.to.at.z).sub(d.p);
      const l = v1.length();
      const step = 1.6 * dt;
      if (l < step + 0.02 || d.t > 3) {
        this.harm(d.to, d.dmg);
        st.fx.burst({ n: 8, at: d.p, spread: 0.7, fig: Fig.Star, color: d.side === 1 ? '#ff9a3a' : '#c8b4ff', size: 0.018, life: 0.4 });
        st.toys.remove(d.id);
        this.darts.splice(i, 1);
        continue;
      }
      d.p.addScaledVector(v1, step / l);
      d.p.y += Math.sin(Math.min(1, d.t * 2) * Math.PI) * dt * 0.25;
      st.toys.set(d.id, m4.compose(d.p, q4.setFromUnitVectors(up, v1.normalize()), s1.setScalar(d.side === 1 ? 0.3 : 0.16)));
      st.fx.burst({ n: 1, at: d.p, spread: 0.04, color: d.side === 1 ? '#ff8a3a' : '#a98cff', size: 0.035, life: 0.3 });
    }
  }
  /** Ruohot, kukat, jäänpuikot ja kinokset nousevat alueen omistajan mukaan. */
  private updateSprigs(dt: number): void {
    const { toys } = this.c.st;
    const v = this.fieldOf.v;
    const n = this.sprigs.length;
    const batch = Math.ceil(n / 3);
    const d = dt * 3;
    for (let c = 0; c < batch; c++) {
      const s = this.sprigs[(this.spot = (this.spot + 1) % n)];
      const f = v[s.f];
      const want: Side | 0 = f > 0.35 ? 1 : f < -0.35 ? -1 : 0;
      const was = s.k;
      if (want !== s.side) {
        s.k = Math.max(0, s.k - d * 3.4);
        if (s.k <= 0) {
          s.side = want;
          if (want) toys.swap(s.id, want === 1 ? s.warm : s.cold);
        }
      } else if (want && s.k < 1) s.k = Math.min(1, s.k + d * 1.7);
      if (s.k === was && s.k !== 0 && !(s.k === 1 && was < 1)) continue;
      if (s.k <= 0) {
        toys.hide(s.id);
        continue;
      }
      const e = s.k * (1 + 0.45 * Math.sin(s.k * Math.PI));
      const size = s.size * (s.side === 1 ? 1 : s.cold === 'drift' ? 1.6 : 0.95) * e;
      toys.set(s.id, m4.compose(v1.set(s.p.x, s.p.y, s.p.z), q4.setFromAxisAngle(up, s.yaw), s1.set(size, size, size)));
    }
  }
  /** Auringonläikkä huoneessa: kumpi kasvaa sen alle? */
  private updateBeam(dt: number): void {
    if (!this.lv.beams) return;
    const { st, home, snd, ui } = this.c;
    if (!this.beam) {
      this.beamT -= dt;
      if (this.beamT > 0 || this.left < 14 || this.over) return;
      const { tops, v } = this.fieldOf;
      // Mieluiten rajan tuntumaan tai vapaalle maalle.
      const pick = [...Array(30)].map(() => tops[Math.floor(Math.random() * tops.length)]).sort((a, b) => Math.abs(v[a.f]) - Math.abs(v[b.f]))[0];
      this.beam = { at: pick.p, t: 0, warm: 0, cold: 0 };
      snd.sfx('star', 0.8);
      ui.say('Auringonsäde! Kasvata kukka sen alle, niin saat 40 valoa.', 3.5, 'aurinko');
      return;
    }
    const b = this.beam;
    b.t += dt;
    const f = this.fieldOf.get(b.at);
    if (f > 0.25) b.warm += dt;
    else if (f < -0.25) b.cold += dt;
    const k = Math.min(1, b.t * 1.5);
    st.fx.beam({ x: b.at.x + 0.2, y: home.height, z: b.at.z - 0.15 }, b.at, 0.2, '#ffe9a8', { alpha: 0.55 * k, core: 0.25, flow: 0.3 });
    st.lamp({ x: b.at.x, y: b.at.y + 0.3, z: b.at.z }, '#ffe08a', 0.9, 1.3 * k);
    st.fx.ring({ x: b.at.x, y: b.at.y + 0.012, z: b.at.z }, 0.14, '#ffd24a', { width: 0.12, dash: 12, spin: 0.1, alpha: k });
    st.fx.ring({ x: b.at.x, y: b.at.y + 0.014, z: b.at.z }, 0.14 * Math.max(b.warm, b.cold) / 3, b.warm > b.cold ? '#ff8ab8' : '#8fd8ff', { width: 1, fill: 0.8 });
    ui.mark(st, 'beam', { x: b.at.x, y: b.at.y + 0.2, z: b.at.z }, '+40', 'gold', true);
    if (b.warm >= 3 || b.cold >= 3 || b.t > 26) {
      const p = { x: b.at.x, y: b.at.y + 0.1, z: b.at.z };
      if (b.warm >= 3) {
        this.sun += 40;
        snd.sfx('coin');
        snd.sfx('win', 0.4);
        ui.pop(p, '+40', 'gold');
        bursts.magic(st.fx, p, '#ffd24a', 1.8);
      } else if (b.cold >= 3) {
        this.cold += 40;
        snd.sfx('lost', 0.7);
        ui.pop(p, 'Halla vei!', 'bad');
        bursts.snow(st.fx, p, 1.5);
      }
      this.beam = null;
      this.beamT = 13 + Math.random() * 6;
    }
  }
  private updateFolk(dt: number): void {
    const { st, snd, ui } = this.c;
    this.folk.forEach((f, i) => {
      if (!f.free) {
        const v = this.fieldOf.get(f.at);
        f.warm = Math.max(0, Math.min(1, f.warm + (v > 0.25 ? dt * 0.8 : -dt * 0.3)));
        f.p.frozen = 1 - f.warm * 0.6;
        f.ice.size = 0.15 * (1 - 0.35 * f.warm);
        f.ice.look(Look.Ghost, 0.15);
        ui.mark(st, `folk${i}`, { x: f.at.x, y: f.at.y + 0.26, z: f.at.z }, 'Apua!', 'ice', this.level === 2 && !this.over);
        if (f.warm >= 1) {
          f.free = true;
          f.p.frozen = 0;
          f.p.play('cheer', 2.4);
          snd.sfx('capture');
          bursts.chips(st.fx, { x: f.at.x, y: f.at.y + 0.1, z: f.at.z }, 1.4, '#cfeeff');
          bursts.petals(st.fx, { x: f.at.x, y: f.at.y + 0.2, z: f.at.z }, 1.4);
          ui.pop({ x: f.at.x, y: f.at.y + 0.25, z: f.at.z }, 'Kiitos!', 'good');
          f.ice.visible = false;
          this.sun += 15;
        }
      } else if (!f.p.acting && Math.random() < dt * 0.2) f.p.play('jump');
      f.ice.write();
      f.p.update(dt);
    });
  }

  private judge(): void {
    const ice = this.hearts.filter((h) => h.side === -1 && !h.dead).length + this.seeds.filter((s) => s.side === -1).length;
    const mine = this.hearts.filter((h) => h.side === 1 && !h.dead).length + this.seeds.filter((s) => s.side === 1).length;
    if (this.lv.folk && this.folk.every((f) => f.free)) return this.finish(true, this.left / this.lv.time > 0.4 ? 3 : this.left / this.lv.time > 0.18 ? 2 : 1);
    if (!ice && this.t > 6) return this.finish(true, this.lv.raze ? (this.left > this.lv.time * 0.35 ? 3 : this.left > this.lv.time * 0.15 ? 2 : 1) : 3);
    if (!mine && this.sun < 25) return this.finish(false, 0);
    if (this.left > 0) return;
    if (this.lv.folk || this.lv.raze) return this.finish(false, 0);
    const { warm, cold } = this.share;
    const k = warm / Math.max(0.01, warm + cold);
    this.finish(warm > cold, warm > cold ? (k >= 0.68 ? 3 : k >= 0.58 ? 2 : 1) : 0);
  }
  private finish(won: boolean, stars: number): void {
    const { st, ui } = this.c;
    this.over = true;
    this.finger = null;
    this.count();
    this.status();
    st.setMood(won ? MOODS.day : MOODS.night);
    ui.title(won ? 'Kevät voitti!' : 'Halla vei huoneen', '', won ? 'good' : 'bad');
    (won ? this.girl : this.king).play('cheer', 3);
    if (won) for (let i = 0; i < 9; i++) {
      const t = this.fieldOf.tops[Math.floor(Math.random() * this.fieldOf.tops.length)];
      bursts.petals(st.fx, { x: t.p.x, y: t.p.y + 0.5, z: t.p.z }, 1.2);
    }
    const w = Math.round(this.share.warm * 100);
    const o: Outcome = {
      won,
      stars,
      title: won ? (this.lv.folk ? 'Kaikki tontut vapaina!' : this.lv.raze ? 'Jäälinna suli!' : 'Kevät voitti!') : this.lv.folk ? 'Tontut jäivät jäihin' : this.lv.raze ? 'Jäälinna kesti' : 'Halla vei huoneen',
      text: won ? (stars === 3 ? 'Huone kukkii lattiasta ylähyllylle.' : 'Hyvin kasvatettu! Kolmeen tähteen tarvitaan nopeampi alku: istuta kauas ensin, vahvista vasta sitten.') : 'Vinkki: levitä alussa kukkia nopeasti laajalle ja käytä korkeita hyllyjä. Vahvista vasta, kun rajat kohtaavat.',
      rows: [['Kevättä', `${w} %`], ['Jäätä', `${Math.round(this.share.cold * 100)} %`], ['Istutuksia', String(this.planted)], ['Murrettuja jääsydämiä', String(this.broken)]],
      score: points(won, won ? this.share.warm * 0.6 + (Math.max(0, this.left) / this.lv.time) * 0.4 : this.share.warm),
      hero: won ? 'tytto' : 'halla',
    };
    this.c.end(o);
  }

  bot(dt: number, skill = 0.6): void {
    this.botT -= dt;
    if (this.botT > 0 || this.over) return;
    this.botT = 3.6 - 2.4 * skill;
    this.think(1, skill * 0.95);
    if (skill > 0.4) {
      if (this.lv.powers.includes('sade') && this.ready.sade <= 0) this.choose('sade');
      if (this.lv.powers.includes('aurinko') && this.ready.aurinko <= 0) {
        const f = this.hearts.filter((h) => h.side === -1).sort((a, b) => b.lvl - a.lvl)[0];
        if (f) {
          this.ready.aurinko = POWERS.aurinko.cool;
          this.blaze(f.at);
        }
      }
    }
  }
  private botT = 1.5;
  get info(): object {
    return { t: Math.round(this.t), warm: +this.share.warm.toFixed(2), cold: +this.share.cold.toFixed(2), sun: Math.round(this.sun), ice: Math.round(this.cold), hearts: this.hearts.map((h) => `${h.side > 0 ? '+' : '-'}${h.kind[0]}${h.kind[1]}${h.lvl}`).join(' '), tops: this.fieldOf.tops.length, sprigs: this.sprigs.length, scale: +this.scale.toFixed(2), folk: this.folk.filter((f) => f.free).length };
  }

  dispose(): void {
    const { toys } = this.c.st;
    this.hearts.forEach((h) => h.rig.remove());
    this.seeds.forEach((s) => toys.remove(s.id));
    this.darts.forEach((d) => toys.remove(d.id));
    this.sprigs.forEach((s) => toys.remove(s.id));
    this.folk.forEach((f) => {
      f.p.remove();
      f.ice.remove();
    });
    this.girl.remove();
    this.king.remove();
    this.fieldOf.dispose();
  }
}

export const KEVAT: GameDef = {
  id: 'kevat',
  title: 'Kevät ja Halla',
  tagline: 'Kasvata huoneeseen kukkameri ennen kuin se jäätyy',
  accent: '#4fae5b',
  hero: 'halla',
  tune: 'kevat',
  how: [
    { pic: 'kukka2', text: 'Napauta mitä tahansa pintaa, niin siemen itää siihen. Kevät leviää kukan ympärille.' },
    { pic: 'jaa1', text: 'Halla levittää jäätä samoilla säännöillä. Kumpi on vahvempi, vie maan. Jäähän jäänyt kukka kuihtuu.' },
    { pic: 'siemen', text: 'Kasvusto valuu alaspäin. Hyllyn ja pöydän päältä kukka kattaa myös lattian niiden alla.' },
    { pic: 'aurinko', text: 'Valoa kertyy sitä enemmän, mitä suurempi alueesi on. Napauta kukkaa uudestaan, niin se vahvistuu.' },
  ],
  levels: LEVELS.map(({ name, goal }) => ({ name, goal })),
  start: (c, level) => new Spring(c, level),
};
