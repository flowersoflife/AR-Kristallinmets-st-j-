import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { Fig, bursts } from '../engine/fx';
import { Arc, Coach, SEEN, pickSites, pickSpot, seeded } from '../engine/play';
import { Puppet, Rig } from '../engine/puppet';
import { LightSheets, type Sheet } from '../engine/sheets';
import type { Paint } from '../engine/skin';
import { MOODS, type Touch } from '../engine/stage';
import { Look } from '../engine/toys';
import { type Ctx, type GameDef, type Outcome, type Run, points } from '../kit';
import { CELL } from '../scan/home';
import { Board, type Field, type Move, type Owner, type Place, type Prism, SHADE, TALL, places } from './verkko';

type Tool = 'prisma' | 'korkea' | 'varjo';
interface LevelInfo {
  name: string;
  goal: string;
  foe: { name: string; gen: string; model: string; wit: number };
  prisms: number;
  tall: number;
  shades: number;
  gems: number;
  /** Vastustajalla on valmiiksi näin monta prismaa. */
  head: number;
  /** Vastustajalla on näin monta prismaa vähemmän kuin pelaajalla. */
  less?: number;
  first: Owner;
  tip?: [string, string];
}
const LEVELS: LevelInfo[] = [
  { name: 'Ensimmäinen säde', goal: 'Valaise huoneesta enemmän kuin Himmi', foe: { name: 'Himmi', gen: 'Himmin', model: 'hiisi', wit: 0.05 }, prisms: 6, tall: 0, shades: 0, gems: 0, head: 0, less: 1, first: 1 },
  { name: 'Valokiteet', goal: 'Jokainen kide kentässäsi on arvokas', foe: { name: 'Usva', gen: 'Usvan', model: 'halla', wit: 0.18 }, prisms: 7, tall: 0, shades: 0, gems: 3, head: 0, first: 1, tip: ['Kide antaa neljä prosenttia sille, jonka valokentässä se on.', 'kristalli'] },
  { name: 'Näköala', goal: 'Tolpalta valo näkee huonekalujen yli', foe: { name: 'Köysi', gen: 'Köyden', model: 'kiipija', wit: 0.32 }, prisms: 6, tall: 2, shades: 0, gems: 3, head: 0, first: 2, tip: ['Tolppaprisma näkee sohvan ja pöydän yli ja kantaa kauemmas. Niitä on kaksi.', 'prismatolppa'] },
  { name: 'Varjopatsaat', goal: 'Katkaise vihollisen säteet oikealla hetkellä', foe: { name: 'Hämy', gen: 'Hämyn', model: 'halla', wit: 0.38 }, prisms: 7, tall: 1, shades: 1, gems: 3, head: 0, first: 1, tip: ['Varjopatsas katkaisee kaikki vihollisen säteet 40 sentin päästä.', 'toteemi'] },
  { name: 'Kaamos saapuu', goal: 'Vihollinen on jo sytyttänyt oman nurkkansa', foe: { name: 'Kaamos', gen: 'Kaamoksen', model: 'peikko', wit: 0.4 }, prisms: 8, tall: 2, shades: 2, gems: 4, head: 2, first: 1 },
  { name: 'Revontulten mestari', goal: 'Mestari laskee siirtonsa etukäteen', foe: { name: 'Revontuli', gen: 'Revontulen', model: 'halla', wit: 0.62 }, prisms: 9, tall: 2, shades: 2, gems: 4, head: 0, first: 2 },
];
const DUO: LevelInfo = { name: 'Valon kaksintaistelu', goal: 'Sytyttäkää prismoja vuorotellen', foe: { name: 'Violetti', gen: 'Violetin', model: 'tytto', wit: 0 }, prisms: 7, tall: 2, shades: 1, gems: 4, head: 0, first: 1 };

const COLOR: Record<Owner, string> = { 1: '#ffb12e', 2: '#7d5cff' };
const PALE: Record<Owner, string> = { 1: '#ffe2a0', 2: '#c4b4ff' };
const SIZE = 0.26;

const lightUniforms = {
  uCover: { value: null as THREE.DataTexture | null },
  uGrid2: { value: new THREE.Vector4(0, 0, 1, 1) },
  uC1: { value: new THREE.Color(COLOR[1]).convertLinearToSRGB() },
  uC2: { value: new THREE.Color(COLOR[2]).convertLinearToSRGB() },
};
/** Oma alue palauttaa huoneen valoisaksi, vihollisen alue uppoaa violettiin kaamokseen. */
const netPaint: Paint = {
  uniforms: lightUniforms,
  glsl: /* glsl */ `
uniform sampler2D uCover;
uniform vec4 uGrid2;
uniform vec3 uC1;
uniform vec3 uC2;
float netCaustic(vec2 q){
  float a = 0.0;
  for (int i = 0; i < 3; i++) {
    float f = float(i);
    q += vec2(sin(q.y * 1.7 + uClock * (0.5 + 0.13 * f) + f * 2.1), cos(q.x * 1.6 - uClock * (0.42 + 0.1 * f) + f)) * 0.55;
    a += 1.0 / (1.0 + 26.0 * abs(sin(q.x * 1.3 + f) * cos(q.y * 1.4 - f)));
  }
  return a * 0.34;
}
void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){
  if (kind > 0.5 && kind < 2.5) return;
  vec4 m = texture2D(uCover, (p.xz + n.xz * 0.02 - uGrid2.xy) * uGrid2.zw);
  float a = max(m.r, m.g);
  if (a < 0.004) return;
  float k = smoothstep(0.2, 0.8, a);
  float up = n.y > 0.5 ? 1.0 : 0.5;
  float w = netCaustic(p.xz * 5.2 + p.y * 2.0);
  float rim = smoothstep(0.12, 0.5, a) * smoothstep(0.98, 0.55, a);
  if (m.r >= m.g) {
    float d = dark * (1.0 - k * 0.94);
    add += uNight * (d - dark);
    dark = d;
    add += (uC1 * (0.075 + 0.34 * w) + vec3(0.05)) * k * up * (1.0 - 0.45 * gShade) + uC1 * rim * 0.42 * up;
  } else {
    float d = mix(dark, 0.78, k * 0.55);
    add += uNight * (d - dark);
    dark = d;
    float fr = pow(1.0 - abs(2.0 * n3(vec3(p.xz * 13.0, uClock * 0.1)) - 1.0), 6.0);
    add += uC2 * k * up * (0.12 + 0.34 * w + 0.22 * fr) + uC2 * rim * 0.5 * up;
  }
}`,
};

interface Lamp {
  p: Prism;
  rig: Rig;
  poles: Rig[];
  t: number;
  dying: number;
}
interface Ray2 {
  a: Prism;
  b: Prism;
  owner: Owner;
  /** Aika syttymisestä; kasvaa a:sta b:hen. */
  t: number;
  gone: number;
}
interface Choice {
  tool: Tool;
  at: P3;
  m: Move | null;
  v: number;
}
type Phase = 'think' | 'aim' | 'walk' | 'glow' | 'over';

class Net implements Run {
  private readonly lv: LevelInfo;
  private readonly rnd: () => number;
  private readonly board: Board;
  private readonly spots: Place[];
  private readonly sheets = new LightSheets();
  private list: Sheet[] = [];
  private readonly sheetOf = new Map<Field, Sheet>();
  private ghosts: Sheet[] = [];
  private readonly lamps: Lamp[] = [];
  private readonly rays: Ray2[] = [];
  private readonly statues: Rig[] = [];
  private readonly gemRigs: { rig: Rig; p: P3 }[] = [];
  private readonly left: Record<Owner, Record<Tool, number>>;
  private readonly walker: Record<Owner, Puppet>;
  private phase: Phase = 'aim';
  private turn: Owner = 1;
  private t = 0;
  private pt = 0;
  private tool: Tool = 'prisma';
  private spot: P3 | null = null;
  private mv: Move | null = null;
  private cut: ReturnType<Board['cut']> | null = null;
  private readonly ghost: Rig;
  private readonly pole: Rig[];
  private readonly shadeGhost: Rig;
  private readonly ok: HTMLButtonElement;
  private okText = '';
  private brain: Generator<void, Choice | null> | null = null;
  private wait = 0;
  private walk: { arc: Arc; t: number; time: number; then: () => void } | null = null;
  private queue: { at: number; f: () => void }[] = [];
  private dragging = false;
  private coach: Coach | null = null;
  private hint: P3 | null = null;
  private over = false;
  private botT = 0;
  private captured = 0;
  // Lattian valomaski: tavoite ja nykyinen arvo.
  private readonly mask: Uint8Array;
  private readonly cur: Float32Array;
  private readonly tex: THREE.DataTexture;
  private wave = { x: 0, z: 0, t: 9 };
  private moving = true;

  constructor(
    private readonly c: Ctx,
    private readonly level: number,
  ) {
    const { st, home, ui } = c;
    const base = c.duo ? DUO : LEVELS[level];
    this.lv = { ...base, foe: { ...base.foe, wit: base.foe.wit * (1 - c.ease) } };
    const { lv } = this;
    this.rnd = seeded(level * 53 + Math.round(home.floor.area * 83) + home.platforms.length * 3 + (c.duo ? 99 : 0));
    const gems = lv.gems ? pickSites(home, { min: lv.gems, max: lv.gems + 3, r: 0.07, gap: 0.95, floor: 2, isles: 0 }).filter((s) => s.kind !== 'isle') : [];
    // Kiteet eri korkeuksille: korkein ensin, sitten muut satunnaisesti.
    gems.sort((a, b) => b.y - a.y);
    const pick = [...gems.slice(0, 1), ...gems.slice(1).sort(() => this.rnd() - 0.5)].slice(0, lv.gems);
    this.board = new Board(home, pick.map((g) => ({ x: g.x, y: g.y, z: g.z })));
    this.spots = places(home, Math.min(SEEN, home.height - 0.4)).filter((s) => pick.every((g) => Math.hypot(g.x - s.x, g.z - s.z) > 0.1 || Math.abs(g.y - s.y) > 0.1));
    const n = home.nx * home.nz;
    this.mask = new Uint8Array(n * 4);
    this.cur = new Float32Array(n * 2);
    this.tex = new THREE.DataTexture(this.mask, home.nx, home.nz, THREE.RGBAFormat);
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.needsUpdate = true;
    lightUniforms.uCover.value = this.tex;
    lightUniforms.uGrid2.value.set(home.data.x0, home.data.z0, 1 / (home.nx * CELL), 1 / (home.nz * CELL));
    st.setHome(home, netPaint);
    st.setMood({ ...MOODS.night, dark: 0.62, sun: 0.7, env: 0.34, sunColor: '#b9c8ff' });
    st.root.add(this.sheets.mesh);
    for (const g of this.board.gems) {
      const rig = new Rig(st.toys, 'kristalli', '#bff4ff', 0.17);
      this.gemRigs.push({ rig, p: g });
    }
    this.left = { 1: { prisma: lv.prisms, korkea: lv.tall, varjo: lv.shades }, 2: { prisma: lv.prisms - (lv.less ?? 0), korkea: lv.tall, varjo: lv.shades } };
    this.walker = { 1: new Puppet(st.toys, 'tonttu', '#e8432f', 0.12), 2: new Puppet(st.toys, lv.foe.model, COLOR[2], lv.foe.model === 'peikko' ? 0.1 : 0.12) };
    const door = this.spots.filter((s) => s.y < 0.02);
    const eye = st.eye;
    const near = [...door].sort((a, b) => Math.abs(Math.hypot(a.x - eye.x, a.z - eye.z) - 0.9) - Math.abs(Math.hypot(b.x - eye.x, b.z - eye.z) - 0.9))[0] ?? this.spots[0];
    const far = [...door].sort((a, b) => Math.hypot(b.x - near.x, b.z - near.z) - Math.hypot(a.x - near.x, a.z - near.z))[0] ?? this.spots[0];
    this.walker[1].put(near, 0);
    this.walker[2].put(far, 0);
    this.walker[1].hold('lyhty', 'R', 1.1);
    this.ghost = new Rig(st.toys, 'prisma', COLOR[1], SIZE);
    this.pole = [0, 1, 2].map(() => new Rig(st.toys, 'b_kivi', '#cfd6e6', 0.05));
    this.shadeGhost = new Rig(st.toys, 'toteemi', '#9a7cff', 0.24);
    for (const r of [this.ghost, ...this.pole, this.shadeGhost]) {
      r.look(Look.Ghost, 0.5);
      r.visible = false;
      r.write();
    }
    this.ok = ui.button('hk-btn', 'Sytytä');
    this.ok.hidden = true;
    this.ok.addEventListener('click', () => this.commit());
    ui.extra.append(this.ok);
    ui.setTools([
      { id: 'prisma', pic: 'prisma', name: 'Prisma' },
      ...(lv.tall ? [{ id: 'korkea', pic: 'prismatolppa', name: 'Tolppa' }] : []),
      ...(lv.shades ? [{ id: 'varjo', pic: 'toteemi', name: 'Varjo' }] : []),
    ]);
    ui.onTool = (id) => this.pickTool(id as Tool);
    st.handler = { down: (t) => this.down(t), move: (t) => this.move(t), up: () => (this.dragging = false), tap: (t) => this.point(t) };
    ui.title(lv.name, lv.goal);
    // Etumatka: vihollisen valmis nurkka.
    for (let i = 0; i < lv.head; i++) {
      const { m } = this.board.best(2, this.spots.filter((s) => Math.hypot(s.x - far.x, s.z - far.z) < 1.5));
      if (m?.ok) this.apply(m, true);
    }
    this.turn = lv.first;
    this.begin();
    if (!c.duo && level === 0) this.teach();
    else if (lv.tip) ui.say(lv.tip[0], 7, lv.tip[1]);
  }

  // ---- Vuorot ----
  private human(o: Owner): boolean {
    return o === 1 || this.c.duo;
  }
  private get other(): Owner {
    return this.turn === 1 ? 2 : 1;
  }
  private count(o: Owner): number {
    return this.left[o].prisma + this.left[o].korkea;
  }
  private begin(): void {
    const { ui } = this.c;
    const [a, b] = [this.count(1), this.count(2)];
    if (!a && !b) {
      this.finish();
      return;
    }
    if (!this.count(this.turn)) this.turn = this.other;
    if (this.human(this.turn) && !this.room()) {
      // Täysi huone: loput prismat eivät enää mahdu mihinkään.
      ui.say('Uusi prisma ei enää mahdu mihinkään.', 3, 'prisma');
      this.left[this.turn].prisma = this.left[this.turn].korkea = 0;
      this.begin();
      return;
    }
    this.pt = 0;
    this.spot = null;
    this.mv = null;
    this.cut = null;
    this.ghosts = [];
    this.rebuild();
    if (this.human(this.turn)) {
      this.phase = 'aim';
      if (!this.left[this.turn][this.tool]) this.tool = this.left[this.turn].prisma ? 'prisma' : 'korkea';
      this.ghost.paint(COLOR[this.turn]);
      if (this.c.duo) {
        ui.accent(COLOR[this.turn]);
        ui.title(this.turn === 1 ? 'Kulta' : 'Violetti', 'Sinun vuorosi');
      }
      this.c.snd.sfx('tick');
      if (this.level === 0 && !this.c.duo && this.board.prisms.filter((p) => p.owner === 1).length < 3) this.hint = this.board.best(1, this.spots, 1).m?.p ?? null;
      else this.hint = null;
    } else {
      this.phase = 'think';
      this.wait = 0.7 + this.rnd() * 0.5;
      this.brain = this.search(this.turn, this.lv.foe.wit);
    }
    this.status();
  }
  /** Onko vuorossa olevalla vielä yhtään laillista siirtoa? */
  private room(): boolean {
    const l = this.left[this.turn];
    return this.spots.some((s) => (l.prisma > 0 && this.board.plan(this.turn, s).ok) || (l.korkea > 0 && this.board.plan(this.turn, s, TALL).ok));
  }
  private next(): void {
    this.turn = this.other;
    this.begin();
  }

  // ---- Tekoäly ----
  /** Paras siirto; laskenta jakautuu usealle ruudulle. */
  private *search(o: Owner, wit: number): Generator<void, Choice | null> {
    const { board: b, spots } = this;
    const foe: Owner = o === 1 ? 2 : 1;
    const noise = () => (Math.random() - 0.5) * 0.09 * (1 - wit);
    // Heikompi vastustaja huomaa vain osan paikoista.
    const sees = 0.08 + 0.92 * wit;
    const all: Choice[] = [];
    const left = this.left[o];
    for (let i = 0; i < spots.length; i++) {
      if (Math.random() > sees) continue;
      if (left.prisma) {
        const m = b.plan(o, spots[i]);
        if (m.ok) all.push({ tool: 'prisma', at: spots[i], m, v: b.value(m) + noise() });
      }
      if (left.korkea) {
        const m = b.plan(o, spots[i], TALL);
        if (m.ok) all.push({ tool: 'korkea', at: spots[i], m, v: b.value(m) - (left.prisma ? 0.018 : 0) + noise() });
      }
      if (i % 14 === 13) yield;
    }
    if (left.varjo && this.count(o) > 0) {
      for (const s of spots) {
        if (Math.random() > sees) continue;
        const r = b.cut(o, s);
        if (r.links.length) all.push({ tool: 'varjo', at: s, m: null, v: r.loss / b.total + r.links.length * 0.006 - 0.035 + noise() });
      }
      yield;
    }
    if (!all.length) return null;
    all.sort((p, q) => q.v - p.v);
    const deep = wit < 0.3 ? 0 : wit < 0.6 ? 4 : 9;
    const top = all.slice(0, Math.max(1, deep));
    if (deep) for (const q of top) {
      const c = b.clone();
      if (q.m) c.play(q.m);
      else c.shade(o, q.at);
      const back = c.best(foe, spots, 2, Math.floor(Math.random() * 2));
      yield;
      const own = c.best(o, spots, 3, Math.floor(Math.random() * 3));
      q.v += -Math.max(0, back.v) * 0.8 * wit + Math.max(0, own.v) * 0.35 * wit;
      yield;
    }
    top.sort((p, q) => q.v - p.v);
    return top[0];
  }

  // ---- Ohjaus ----
  private pickTool(k: Tool): void {
    if (this.phase !== 'aim' || !this.human(this.turn)) return;
    if (!this.left[this.turn][k]) {
      this.c.snd.sfx('deny');
      return;
    }
    this.tool = k;
    if (this.spot) this.aim(this.spot);
    this.status();
  }
  private down(t: Touch): boolean {
    if (this.phase !== 'aim' || !this.human(this.turn)) return false;
    if (this.c.st.driver.kind === 'xr') {
      this.dragging = true;
      this.point(t);
      return true;
    }
    // Ilman AR:ää veto kääntää katsetta, ellei sormi ole prisman päällä.
    if (!this.spot) return false;
    const q = this.c.st.project({ x: this.spot.x, y: this.spot.y + 0.08, z: this.spot.z });
    this.dragging = !!q && Math.hypot(q.x - t.x, q.y - t.y) < 60;
    return this.dragging;
  }
  private move(t: Touch): void {
    if (this.dragging) this.point(t);
  }
  private point(t: Touch): void {
    if (this.phase !== 'aim' || !this.human(this.turn)) return;
    const p = pickSpot(this.c.home, t.ray, this.tool === 'varjo' ? 0.05 : 0.045, (q) => q.y < SEEN + 0.1);
    if (!p) return;
    if (this.spot && Math.hypot(p.x - this.spot.x, p.y - this.spot.y, p.z - this.spot.z) < 0.012) return;
    if (!this.spot) this.c.snd.sfx('pick');
    this.aim(p);
  }
  private aim(p: P3): void {
    this.spot = { x: p.x, y: p.y, z: p.z };
    this.ghosts = [];
    this.mv = null;
    this.cut = null;
    if (this.tool === 'varjo') this.cut = this.board.cut(this.turn, p);
    else {
      this.mv = this.board.plan(this.turn, p, this.tool === 'korkea' ? TALL : 0);
      for (const f of this.mv.fields) this.ghosts.push({ pts: [this.eye(f.a), this.eye(f.b), this.eye(f.c)], color: PALE[this.turn], born: this.t - 2, gone: 0, pale: true });
    }
    this.rebuild();
  }
  private eye(p: Prism | P3): P3 {
    return this.board.eye(p as Prism);
  }
  private commit(): void {
    if (this.phase !== 'aim' || !this.spot) return;
    const at = this.spot;
    if (this.tool === 'varjo') {
      if (!this.cut) return;
      this.go({ tool: 'varjo', at, m: null, v: 0 });
      return;
    }
    if (!this.mv?.ok) {
      this.c.snd.sfx('deny');
      return;
    }
    this.go({ tool: this.tool, at, m: this.mv, v: 0 });
  }
  /** Hahmo lentää paikalle ja sytyttää. */
  private go(q: Choice): void {
    const o = this.turn;
    this.left[o][q.tool]--;
    this.phase = 'walk';
    this.hint = null;
    this.spot = null;
    this.mv = null;
    this.cut = null;
    this.ghosts = [];
    this.rebuild();
    const w = this.walker[o];
    const from = w.pos.clone();
    const side = Math.atan2(from.x - q.at.x, from.z - q.at.z) || 0;
    const to = new THREE.Vector3(q.at.x + Math.sin(side) * 0.1, q.at.y, q.at.z + Math.cos(side) * 0.1);
    const pl = this.c.home.platformAt(to.x, to.z, q.at.y + 0.05, 0.05);
    if (!pl || Math.abs(pl.y - q.at.y) > 0.06) to.set(q.at.x, q.at.y, q.at.z);
    const arc = new Arc(from, to, this.c.home, 0.1);
    this.walk = {
      arc, t: 0, time: Math.max(0.35, Math.min(1.2, arc.len / (this.human(o) ? 3.4 : 2.3))),
      then: () => {
        w.play('build');
        if (q.m) this.apply(q.m, false);
        else this.darken(o, q.at);
      },
    };
    this.c.snd.sfx('whoosh', 0.45, 1.3);
    this.status();
  }
  private later(at: number, f: () => void): void {
    this.queue.push({ at: this.t + at, f });
  }

  /** Siirto laudalle ja sen loisto näyttämölle. */
  private apply(m: Move, quiet: boolean): void {
    const { st, snd, ui } = this.c;
    const { board } = this;
    const before = new Set(board.fields);
    board.play(m);
    const p = m.p;
    const rig = new Rig(st.toys, 'prisma', COLOR[m.owner], SIZE);
    const poles: Rig[] = [];
    if (p.lift) for (let i = 0; i < 3; i++) poles.push(new Rig(st.toys, 'b_kivi', '#cfd6e6', 0.05));
    this.lamps.push({ p, rig, poles, t: quiet ? 2 : 0, dying: 0 });
    const L = m.links.length;
    m.links.forEach((q, i) => this.rays.push({ a: p, b: q, owner: m.owner, t: quiet ? 2 : -0.18 - i * 0.13, gone: 0 }));
    if (!quiet) {
      snd.sfx('place');
      this.later(0.1, () => bursts.magic(st.fx, this.eye(p), COLOR[m.owner], 0.9));
      m.links.forEach((q, i) => this.later(0.18 + i * 0.13 + 0.2, () => {
        snd.sfx('link', 0.8, 1 + i * 0.12);
        bursts.sparks(st.fx, this.eye(q), 0.5, PALE[m.owner]);
      }));
    }
    const lit = quiet ? 0 : 0.35 + L * 0.13;
    for (const f of board.fields) if (!before.has(f)) {
      const s: Sheet = { pts: [this.eye(f.a), this.eye(f.b), this.eye(f.c)], color: COLOR[m.owner], born: quiet ? this.t - 3 : this.t + lit, gone: 0 };
      this.sheetOf.set(f, s);
      this.list.push(s);
    }
    this.fade(before);
    if (m.taken.length) {
      this.captured += m.owner === 1 ? m.taken.length : 0;
      m.taken.forEach((q, i) => this.later(lit + 0.15 + i * 0.12, () => this.burst(q, m.owner)));
    }
    this.moving = true;
    if (quiet) this.wave = { x: p.x, z: p.z, t: 9 };
    else {
      this.wave = { x: p.x, z: p.z, t: -lit };
      if (m.fields.length) this.later(lit, () => {
        snd.sfx('field');
        st.shake = Math.max(st.shake, 0.12);
        const v = (m.gain / board.total) * 100;
        if (v >= 0.5) ui.pop({ x: p.x, y: p.y + 0.3 + p.lift, z: p.z }, `+${Math.max(1, Math.round(v + m.gems * 4))} %`, m.owner === 1 ? 'gold' : 'bad');
        this.status();
      });
      if (m.gems) this.later(lit + 0.3, () => snd.sfx('gem'));
      this.phase = 'glow';
      this.pt = 0;
      this.wait = lit + (m.fields.length ? 0.75 : 0.25) + m.taken.length * 0.2;
      navigator.vibrate?.(18);
    }
    this.rebuild();
  }
  /** Sammuneet kentät ja säteet pois. */
  private fade(before: Set<Field>): void {
    const live = new Set(this.board.fields);
    for (const f of before) if (!live.has(f)) {
      const s = this.sheetOf.get(f);
      if (s) s.gone = this.t + 0.4;
      this.sheetOf.delete(f);
    }
    const links = this.board.links;
    for (const r of this.rays) if (!r.gone && !links.some((l) => (l.a === r.a && l.b === r.b) || (l.a === r.b && l.b === r.a))) r.gone = this.t + 0.35;
  }
  private burst(q: Prism, by: Owner): void {
    const { st, snd, ui } = this.c;
    const l = this.lamps.find((x) => x.p === q);
    if (l) l.dying = 0.01;
    const e = this.eye(q);
    bursts.magic(st.fx, e, COLOR[q.owner], 1.4);
    bursts.chips(st.fx, e, 1, COLOR[q.owner], q.y);
    snd.sfx('capture');
    ui.pop({ x: e.x, y: e.y + 0.1, z: e.z }, 'Vangittu!', by === 1 ? 'gold' : 'bad');
    this.walker[q.owner].play('hurt');
    this.walker[by].play('cheer');
  }
  private darken(o: Owner, at: P3): void {
    const { st, snd, ui } = this.c;
    const before = new Set(this.board.fields);
    const r = this.board.shade(o, at);
    const rig = new Rig(st.toys, 'toteemi', '#ffffff', 0.24);
    rig.pos.set(at.x, at.y, at.z);
    rig.yaw = Math.atan2(-at.x, -at.z);
    this.statues.push(rig);
    this.fade(before);
    snd.sfx('place', 0.9, 0.7);
    st.fx.burst({ n: 26, at: { x: at.x, y: at.y + 0.1, z: at.z }, spread: 0.7, fig: Fig.Puff, color: '#2a1c4a', color2: '#5a4a8a', size: 0.09, grow: 2, life: 1, solid: 0.8, drag: 2.5, gravity: -0.1 });
    this.later(0.3, () => {
      if (!r.links.length) return;
      snd.sfx('break');
      for (const l of r.links) {
        const m = { x: (l.a.x + l.b.x) / 2, y: (this.eye(l.a).y + this.eye(l.b).y) / 2, z: (l.a.z + l.b.z) / 2 };
        bursts.sparks(st.fx, m, 0.8, COLOR[l.owner]);
      }
      const v = Math.round((r.loss / this.board.total) * 100);
      ui.pop({ x: at.x, y: at.y + 0.32, z: at.z }, r.fields.length ? `Pimeni ${Math.max(1, v)} %` : `${r.links.length} sädettä poikki`, o === 1 ? 'gold' : 'bad');
      this.status();
    });
    this.wave = { x: at.x, z: at.z, t: -0.35 };
    this.moving = true;
    this.phase = 'glow';
    this.pt = 0;
    this.wait = 1.1;
    this.rebuild();
  }

  private finish(): void {
    if (this.over) return;
    this.over = true;
    this.phase = 'over';
    this.pt = 0;
    const { c, board } = this;
    const [a, b] = [board.share(1), board.share(2)];
    const lead = a - b;
    const won = lead > 0;
    this.ok.hidden = true;
    c.ui.setTools([]);
    c.ui.say('');
    const pc = (v: number) => `${Math.round(v * 100)} %`;
    const stars = won ? 1 + (lead > 0.07 ? 1 : 0) + (lead > 0.14 ? 1 : 0) : 0;
    const name = won ? 'Kulta' : 'Violetti';
    c.ui.title(c.duo ? `${name} voitti!` : won ? 'Valo voitti!' : 'Pimeys voitti', `${pc(a)} vastaan ${pc(b)}`, won || c.duo ? 'good' : 'bad');
    this.walker[1].play(won ? 'cheer' : 'knock');
    this.walker[2].play(won ? 'knock' : 'cheer');
    const o: Outcome = {
      won: won || c.duo,
      stars,
      title: c.duo ? `${name} voitti!` : won ? 'Huone loistaa!' : `${this.lv.foe.name} peitti huoneen`,
      text: c.duo ? 'Vaihtakaa aloittajaa ja ottakaa uusi erä.' : won ? (stars === 3 ? 'Mestarillinen valon verkko!' : 'Kolme tähteä irtoaa, kun johdat vähintään 15 prosenttiyksiköllä.') : 'Suuret kolmiot voittavat pienet. Etsi paikat, joista näkee kauas.',
      rows: [[c.duo ? 'Kulta' : 'Sinun valosi', pc(a)], [c.duo ? 'Violetti' : this.lv.foe.name, pc(b)], ['Vangitut prismat', String(this.captured)]],
      score: points(won, won ? lead * 2 + this.captured * 0.03 : a * 1.5),
      hero: won ? 'prisma' : this.lv.foe.model,
    };
    this.later(2.2, () => c.end(o));
  }

  // ---- Opastus ja mittarit ----
  private teach(): void {
    const mine = () => this.board.prisms.filter((p) => p.owner === 1).length;
    const n = () => this.board.fields.some((f) => f.owner === 1);
    this.coach = new Coach(this.c.ui, [
      { text: 'Pimeys on vallannut huoneen. Napauta hehkuvaa kohtaa ja paina Sytytä.', who: 'prisma', done: () => mine() > 0 },
      { text: 'Hienoa! Sytytä toinen prisma niin, että ne näkevät toisensa. Huonekalut katkaisevat säteen.', who: 'tonttu', done: () => mine() > 1, min: 3 },
      { text: 'Kolmas prisma sulkee kolmion, ja huone herää siltä kohdalta valoon.', who: 'prisma', done: () => n(), min: 3 },
      { text: 'Mitä korkeammalla prisma on, sitä kauemmas sen valo kantaa. Kokeile pöytää tai hyllyä!', who: 'silma', done: () => mine() > 4, min: 6 },
      { text: 'Säteet eivät risteä. Jos vihollisen prisma jää kolmiosi sisään, se sammuu.', who: 'hiisi', done: () => this.over, min: 7 },
    ]);
  }
  private status(): void {
    const { ui } = this.c;
    const { board, lv } = this;
    const [a, b] = [board.share(1), board.share(2)];
    const me = this.human(this.turn);
    const mid = this.phase === 'over' ? '' : this.c.duo ? (this.turn === 1 ? 'Kulta' : 'Violetti') : me ? 'Sinun vuorosi' : `${lv.foe.name} miettii`;
    ui.versus(a, b, mid, { ca: COLOR[1], cb: COLOR[2], ia: 'spark', ib: 'eye', ta: `${Math.round(a * 100)}%`, tb: `${Math.round(b * 100)}%` });
    const l = this.left[this.c.duo ? this.turn : 1];
    for (const k of ['prisma', 'korkea', 'varjo'] as Tool[]) ui.tool(k, { on: k === this.tool, can: l[k] > 0 && me, badge: `×${l[k]}` });
  }

  // ---- Ruudun päivitys ----
  update(dt: number): void {
    const { st, snd } = this.c;
    this.t += dt;
    this.pt += dt;
    if (dt > 0) {
      for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].at <= this.t) this.queue.splice(i, 1)[0].f();
      this.step(dt);
      this.light(dt);
      this.draw(dt);
      this.coach?.update(dt);
    }
    this.sheets.update(this.t);
    const lead = this.board.share(2) - this.board.share(1);
    snd.heat = 0.3 + Math.max(0, Math.min(0.5, lead * 2)) + (this.count(1) < 3 ? 0.15 : 0);
    st.speed = 1;
  }
  private step(dt: number): void {
    if (this.phase === 'think') {
      this.wait -= dt;
      const r = this.brain?.next();
      if (r?.done) {
        this.brain = null;
        this.plan = r.value;
      }
      if (!this.brain && this.wait <= 0) {
        const q = this.plan;
        this.plan = null;
        if (q) this.go(q);
        else {
          this.left[this.turn].prisma = this.left[this.turn].korkea = 0;
          this.next();
        }
      }
    } else if (this.phase === 'walk' && this.walk) {
      const w = this.walk;
      const p = this.walker[this.turn];
      w.t += dt;
      const k = Math.min(1, w.t / w.time);
      const e = k * k * (3 - 2 * k);
      w.arc.at(e, p.pos);
      const d = w.arc.dir(e);
      p.face = Math.atan2(d.x, d.z);
      p.mode = 'glide';
      if (Math.random() < dt * 40) this.c.st.fx.burst({ n: 1, at: p.pos, spread: 0.05, fig: Fig.Star, color: PALE[this.turn], size: 0.02, grow: 0.2, life: 0.6, drag: 1 });
      if (k >= 1) {
        p.mode = 'idle';
        this.walk = null;
        w.then();
      }
    } else if (this.phase === 'glow') {
      if (this.pt > this.wait) this.next();
    }
  }
  private plan: Choice | null = null;

  /** Valo leviää lattialla aaltona sytytyspaikasta. */
  private light(dt: number): void {
    if (!this.moving) return;
    const { home } = this.c;
    const { cover } = this.board;
    const w = this.wave;
    w.t += dt;
    if (w.t < 0) return;
    const R = w.t * 2.6;
    let busy = false;
    const k = Math.min(1, dt * 5);
    for (let c = 0; c < cover.length; c++) {
      const a = cover[c] === 1 ? 1 : 0;
      const b = cover[c] === 2 ? 1 : 0;
      const i = c * 2;
      if (this.cur[i] === a && this.cur[i + 1] === b) continue;
      busy = true;
      const x = home.data.x0 + ((c % home.nx) + 0.5) * CELL;
      const z = home.data.z0 + (Math.floor(c / home.nx) + 0.5) * CELL;
      if (R < 9 && Math.hypot(x - w.x, z - w.z) > R) continue;
      for (const [q, v] of [[i, a], [i + 1, b]]) {
        const d = v - this.cur[q];
        this.cur[q] = Math.abs(d) < 0.02 ? v : this.cur[q] + d * k;
      }
    }
    // Pehmennys tekee kentän reunasta suoran, vaikka ruudut ovat viisi senttiä.
    const [nx, nz] = [home.nx, home.nz];
    for (let z = 1; z < nz - 1; z++) for (let x = 1; x < nx - 1; x++) {
      const i = (x + z * nx) * 2;
      for (let q = 0; q < 2; q++) {
        const j = i + q;
        const u = this.cur;
        const s = u[j] * 4 + (u[j - 2] + u[j + 2] + u[j - nx * 2] + u[j + nx * 2]) * 2 + u[j - 2 - nx * 2] + u[j + 2 - nx * 2] + u[j - 2 + nx * 2] + u[j + 2 + nx * 2];
        this.mask[(i >> 1) * 4 + q] = s * 15.9;
      }
    }
    this.tex.needsUpdate = true;
    if (!busy) this.moving = false;
  }
  private rebuild(): void {
    this.list = this.list.filter((s) => !s.gone || this.t - s.gone < 1);
    const out: Sheet[] = [...this.list, ...this.ghosts];
    for (const r of this.rays) out.push({ pts: [this.eye(r.a), this.eye(r.b)], color: COLOR[r.owner], born: this.t - Math.max(0, r.t) + Math.max(0, -r.t) + (r.t < 1 ? 0.2 : 0), gone: r.gone, fall: 0.42 });
    this.sheets.set(out);
  }

  // ---- Piirto ----
  private draw(dt: number): void {
    const { st, ui } = this.c;
    const { fx } = st;
    const { board } = this;
    // Säteet
    let old = false;
    for (let i = this.rays.length - 1; i >= 0; i--) {
      const r = this.rays[i];
      r.t += dt;
      if (r.t < 0) continue;
      const die = r.gone ? this.t - r.gone : -1;
      if (die > 0.45) {
        this.rays.splice(i, 1);
        old = true;
        continue;
      }
      const a = this.eye(r.a);
      const b = this.eye(r.b);
      const k = Math.min(1, r.t / 0.22);
      const to = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
      const al = die > 0 ? Math.max(0, 1 - die / 0.45) * (0.5 + 0.5 * Math.sin(this.t * 60)) : 1;
      fx.beam(a, to, 0.026 + 0.012 * Math.max(0, 1 - r.t * 2), COLOR[r.owner], { flow: 1.2, core: 1, alpha: 0.95 * al });
      if (k < 1) fx.mark(Fig.Star, to, 0.07, '#ffffff', 1);
    }
    if (old) this.rebuild();
    // Prismat
    const eye = st.eye;
    const byDist = [...this.lamps].sort((a, b) => eye.distanceToSquared(a.rig.pos) - eye.distanceToSquared(b.rig.pos));
    byDist.forEach((l, i) => {
      l.t += dt;
      const { p, rig } = l;
      const up = Math.min(1, l.t * 3.4);
      const pop = up < 1 ? up * (1.7 - 0.7 * up) : 1;
      if (l.dying) l.dying += dt;
      const fade = l.dying ? Math.max(0, 1 - l.dying * 2) : 1;
      rig.pos.set(p.x, p.y + p.lift, p.z);
      rig.yaw = p.id * 1.3;
      rig.squash.setScalar(Math.max(0.01, pop * fade));
      const gem = rig.joint('gem');
      if (gem) {
        gem.rot.y = this.t * 1.1 + p.id;
        gem.move.y = 0.02 * Math.sin(this.t * 1.9 + p.id);
      }
      rig.write();
      this.column(l.poles, p, pop * fade);
      const e = this.eye(p);
      const s = 0.8 + 0.2 * Math.sin(this.t * 2.6 + p.id * 2);
      fx.mark(Fig.Glow, e, 0.13 * s * fade, COLOR[p.owner], 0.75);
      fx.mark(Fig.Star, e, 0.05 * s * fade, '#ffffff', 0.85, 0, this.t * 0.4 + p.id);
      if (i < 9) st.lamp(e, COLOR[p.owner], p.owner === 1 ? 0.75 : 0.6, (p.owner === 1 ? 1 : 0.8) * fade * up);
    });
    for (let i = this.lamps.length - 1; i >= 0; i--) if (this.lamps[i].dying > 0.55) {
      const l = this.lamps.splice(i, 1)[0];
      l.rig.remove();
      l.poles.forEach((q) => q.remove());
    }
    for (const s of this.statues) {
      s.write();
      if (Math.random() < dt * 5) fx.burst({ n: 1, at: { x: s.pos.x, y: s.pos.y + 0.02, z: s.pos.z }, spread: 0.12, fig: Fig.Puff, color: '#2a1c4a', color2: '#4a3a7a', size: 0.05, grow: 2, life: 1.3, solid: 0.6, drag: 2, gravity: -0.08 });
    }
    // Kiteet
    for (const g of this.gemRigs) {
      const o = board.cover[this.c.home.cell(g.p.x, g.p.z)] as 0 | Owner;
      const col = o ? COLOR[o] : '#bff4ff';
      if (g.rig.tint.getHexString() !== new THREE.Color(col).getHexString()) g.rig.paint(col);
      g.rig.pos.set(g.p.x, g.p.y + 0.012 + 0.012 * Math.sin(this.t * 2 + g.p.x * 5), g.p.z);
      g.rig.yaw = this.t * 0.7 + g.p.z;
      g.rig.write();
      const c = { x: g.p.x, y: g.p.y + 0.055, z: g.p.z };
      fx.mark(Fig.Glow, c, 0.12, col, 0.55);
      fx.ring({ x: g.p.x, y: g.p.y + 0.012, z: g.p.z }, 0.085, col, { width: 0.12, dash: 8, spin: 0.4 });
      if (this.phase === 'aim') ui.mark(st, `kide${g.p.x}`, { x: c.x, y: c.y + 0.12, z: c.z }, '+4%', o ? (o === 1 ? 'gold' : 'bad') : '');
    }
    for (const o of [1, 2] as Owner[]) {
      const w = this.walker[o];
      if (this.phase !== 'walk' || this.turn !== o) w.face = Math.atan2(eye.x - w.pos.x, eye.z - w.pos.z);
      w.update(dt);
    }
    const w1 = this.walker[1];
    st.lamp({ x: w1.pos.x, y: w1.pos.y + 0.09, z: w1.pos.z }, '#ffb45a', 0.4, 0.6);
    if (!this.human(this.turn) && (this.phase === 'think' || this.phase === 'walk')) ui.mark(st, 'foe', { x: this.walker[2].pos.x, y: this.walker[2].pos.y + 0.19, z: this.walker[2].pos.z }, this.lv.foe.name, 'bad', true);
    this.drawAim();
  }
  private column(poles: Rig[], p: { x: number; y: number; z: number }, k: number): void {
    poles.forEach((r, i) => {
      const h = TALL / 3;
      r.pos.set(p.x, p.y + (i + 0.5) * h * k, p.z);
      r.squash.set(1.1 - i * 0.16, (h * k) / 0.05, 1.1 - i * 0.16);
      r.write();
    });
  }
  private drawAim(): void {
    const { st, ui } = this.c;
    const { fx } = st;
    const on = this.phase === 'aim' && this.human(this.turn);
    const s = on ? this.spot : null;
    const shade = this.tool === 'varjo';
    this.ghost.visible = !!s && !shade;
    this.shadeGhost.visible = !!s && shade;
    const lift = this.tool === 'korkea' ? TALL : 0;
    for (const r of this.pole) r.visible = !!s && !shade && lift > 0;
    let text = '';
    if (on && this.hint && !s) {
      const p = { x: this.hint.x, y: this.hint.y + 0.012, z: this.hint.z };
      fx.ring(p, 0.09 + 0.012 * Math.sin(this.t * 4), '#ffe08a', { width: 0.2, dash: 8, spin: 0.8, fill: 0.35 });
      fx.beam(p, { x: p.x, y: p.y + 0.5, z: p.z }, 0.05, '#ffe08a', { alpha: 0.5 });
      ui.mark(st, 'hint', { x: p.x, y: p.y + 0.2, z: p.z }, 'Tähän', 'gold', true);
    }
    if (s) {
      const col = COLOR[this.turn];
      const base = { x: s.x, y: s.y + 0.012, z: s.z };
      if (shade) {
        this.shadeGhost.pos.set(s.x, s.y, s.z);
        this.shadeGhost.yaw = Math.atan2(-s.x, -s.z);
        fx.ring(base, SHADE, '#b79aff', { width: 0.05, dash: 26, spin: 0.3, fill: 0.3 });
        const r = this.cut!;
        for (const l of r.links) fx.beam(this.eye(l.a), this.eye(l.b), 0.05, '#ff4a6a', { dash: true, flow: 0.6, alpha: 0.9 });
        const v = Math.round((r.loss / this.board.total) * 100);
        text = r.links.length ? `Katkaise ${r.links.length} ${r.links.length === 1 ? 'säde' : 'sädettä'}${v ? `, −${v} %` : ''}` : 'Ei säteitä lähellä';
      } else {
        const m = this.mv!;
        this.ghost.pos.set(s.x, s.y + lift, s.z);
        const gem = this.ghost.joint('gem');
        if (gem) gem.rot.y = this.t * 2;
        this.ghost.paint(m.ok ? col : '#ff4a4a');
        this.column(this.pole, s, 1);
        const e = this.eye(m.p);
        fx.ring({ x: e.x, y: s.y + 0.014, z: e.z }, m.p.reach, col, { width: 0.012, dash: 90, spin: 0.05, alpha: 0.7 });
        fx.ring(base, 0.075, m.ok ? col : '#ff4a4a', { width: 0.16, fill: 0.3 });
        st.lamp(e, col, 0.6, 0.7);
        if (m.ok) for (const q of m.links) fx.beam(e, this.eye(q), 0.022, PALE[this.turn], { flow: 1.6, dash: true, alpha: 0.95 });
        m.lost.slice(0, 5).forEach((l, i) => {
          fx.beam(e, l.at, 0.012, '#ff5a5a', { dash: true, flow: 0.5, alpha: 0.55 });
          if (m.ok) ui.mark(st, `este${i}`, l.at, '✕', 'bad');
        });
        for (const q of m.taken) {
          const f = this.eye(q);
          fx.mark(Fig.Ring, f, 0.1 + 0.02 * Math.sin(this.t * 9), '#ffffff', 1, 0.5);
          ui.mark(st, `vanki${q.id}`, { x: f.x, y: f.y + 0.12, z: f.z }, 'Vangitse!', 'gold');
        }
        const v = Math.round((m.gain / this.board.total) * 100) + m.gems * 4;
        text = !m.ok ? (this.board.cover[this.c.home.cell(s.x, s.z)] === (this.turn === 1 ? 2 : 1) ? 'Vihollisen kenttä' : 'Liian lähellä') : m.fields.length ? `Sytytä +${Math.max(1, v)} %` : m.links.length ? `Sytytä, ${m.links.length} ${m.links.length === 1 ? 'säde' : 'sädettä'}` : 'Sytytä';
      }
    }
    this.ghost.write();
    this.shadeGhost.write();
    for (const r of this.pole) if (!r.visible) r.write();
    this.ok.hidden = !s;
    this.ok.disabled = !s || (shade ? !this.cut?.links.length : !this.mv?.ok);
    if (text !== this.okText) this.ok.textContent = this.okText = text;
  }

  // ---- Bottipelaaja testejä varten ----
  bot(dt: number, skill: number): void {
    if (this.phase !== 'aim') return;
    this.botT += dt;
    if (this.botT < 0.2) return;
    this.botT = 0;
    const g = this.search(this.turn, skill);
    let r = g.next();
    while (!r.done) r = g.next();
    if (r.value) this.go(r.value);
    else {
      this.left[this.turn].prisma = this.left[this.turn].korkea = 0;
      this.next();
    }
  }
  get info(): unknown {
    const { board: b } = this;
    return { phase: this.phase, a: +b.share(1).toFixed(3), b: +b.share(2).toFixed(3), prisms: b.prisms.length, links: b.links.length, fields: b.fields.length, spots: this.spots.length, left: this.left, captured: this.captured };
  }

  dispose(): void {
    for (const l of this.lamps) {
      l.rig.remove();
      l.poles.forEach((q) => q.remove());
    }
    for (const r of [this.ghost, ...this.pole, this.shadeGhost, ...this.statues, ...this.gemRigs.map((g) => g.rig)]) r.remove();
    this.walker[1].remove();
    this.walker[2].remove();
    this.sheets.dispose();
    this.tex.dispose();
    this.ok.remove();
  }
}
export const VALO: GameDef = {
  id: 'valo',
  title: 'Valon verkko',
  tagline: 'Sytytä prismoja ja valaise huone takaisin',
  accent: '#7b5cd6',
  hero: 'prisma',
  tune: 'valo',
  how: [
    { pic: 'prisma', text: 'Napauta lattiaa tai huonekalua ja sytytä prisma. Se yhdistyy omiin prismoihin, jotka se näkee.' },
    { icon: 'tri', text: 'Kolme toisiinsa yhdistynyttä prismaa valaisee kolmion. Isoin alue voittaa.' },
    { pic: 'prismatolppa', text: 'Huonekalut katkaisevat säteen. Korkealta valo näkee yli ja kantaa kauemmas.' },
    { pic: 'hiisi', text: 'Säteet eivät risteä. Sulje vihollisen prisma kolmiosi sisään, niin se sammuu.' },
    { pic: 'toteemi', text: 'Varjopatsas katkaisee vihollisen säteet läheltään.' },
  ],
  levels: LEVELS.map((l) => ({ name: l.name, goal: l.goal })),
  duo: 'Kaksinpeli',
  start: (c, level) => new Net(c, level),
};
