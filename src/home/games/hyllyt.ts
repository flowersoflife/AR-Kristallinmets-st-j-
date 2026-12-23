import * as THREE from 'three';
import { Fig, bursts } from '../engine/fx';
import { Arc, Coach, type Site, pickSites, seeded } from '../engine/play';
import { Puppet, Rig } from '../engine/puppet';
import type { Paint } from '../engine/skin';
import { MOODS, type Ray, type Touch } from '../engine/stage';
import { h, icon } from '../engine/ui';
import { type Ctx, type GameDef, type Outcome, type Run, points } from '../kit';

type Kind = 'kyla' | 'torni';
type Power = 'salama' | 'kilpi' | 'tuuli';

/** Joukkueet: 0 = puolueeton, 1 = pelaaja, muut tietokoneen. */
const TEAMS = [
  { name: 'Autio', color: '#b9b2a4', dark: '#6f6a60', folk: '' },
  { name: 'Tontut', color: '#e8432f', dark: '#8f1f16', folk: 'tonttu' },
  { name: 'Hiidet', color: '#5fb03a', dark: '#2f6418', folk: 'hiisi' },
  { name: 'Hallat', color: '#4fb0ff', dark: '#1f5f9f', folk: 'halla' },
  { name: 'Kiipijät', color: '#a562e8', dark: '#5a2c92', folk: 'kiipija' },
];

interface Node {
  id: number;
  s: Site;
  kind: Kind;
  owner: number;
  men: number;
  lvl: number;
  size: number;
  main: Rig;
  extra: Rig[];
  base: Rig[];
  flag: Rig;
  folk: Puppet | null;
  pop: number;
  shield: number;
  cool: number;
  hurt: number;
  crown: boolean;
  /** Kuinka monta väkeä on tulossa omilta ja muilta (tekoälyä varten). */
  inc: number[];
}
interface Craft {
  rig: Rig;
  rider: Puppet | null;
  off: THREE.Vector3;
}
interface Flight {
  owner: number;
  from: Node;
  to: Node;
  n: number;
  /** Laskeutumatta olevat perillä. */
  t: number;
  arc: Arc;
  time: number;
  up: boolean;
  craft: Craft[];
  land: number;
  high: number;
}
interface LevelInfo {
  name: string;
  goal: string;
  foes: { team: number; pace: number; wit: number; start: number }[];
  min: number;
  max: number;
  powers: Power[];
  towers: number;
  crown?: number;
  neutral: [number, number];
  start: number;
  /** Näin kauan vastustajat jättävät pelaajan rauhaan (s). */
  grace: number;
  /** Aika kolmeen tähteen (s) kymmenen kylän kentällä. */
  par: number;
  /** Yö laskeutuu näin pitkän ajan kuluttua (s), ja silloin voittaa se, jolla on eniten kyliä. */
  dusk?: number;
}
const LEVELS: LevelInfo[] = [
  { name: 'Ensimmäinen lento', goal: 'Valloita hiisien kylä', foes: [{ team: 2, pace: 7, wit: 0.25, start: 10 }], min: 6, max: 7, powers: [], towers: 0, neutral: [4, 8], start: 22, grace: 60, par: 95 },
  { name: 'Naapurikahakka', goal: 'Hiidet valloittavat vapaita kyliä. Ehdi ensin!', foes: [{ team: 2, pace: 5, wit: 0.5, start: 15 }], min: 8, max: 10, powers: ['salama'], towers: 1, neutral: [6, 12], start: 20, grace: 40, par: 130, dusk: 270 },
  { name: 'Vartiotornit', goal: 'Tornit ampuvat ohi lentäviä. Kierrä tai valtaa ne', foes: [{ team: 3, pace: 4.2, wit: 0.6, start: 18 }], min: 9, max: 12, powers: ['salama', 'kilpi'], towers: 3, neutral: [7, 14], start: 20, grace: 34, par: 150, dusk: 300 },
  { name: 'Kruununryöstö', goal: 'Pidä huoneen korkein paikka 60 sekuntia', foes: [{ team: 2, pace: 3, wit: 0.8, start: 22 }], min: 8, max: 11, powers: ['salama', 'kilpi', 'tuuli'], towers: 1, crown: 60, neutral: [7, 13], start: 22, grace: 26, par: 150 },
  { name: 'Kolmen kuninkaan sota', goal: 'Kaksi vastustajaa, jotka taistelevat myös keskenään', foes: [{ team: 2, pace: 3.3, wit: 0.7, start: 18 }, { team: 3, pace: 3.3, wit: 0.7, start: 18 }], min: 10, max: 13, powers: ['salama', 'kilpi', 'tuuli'], towers: 2, neutral: [6, 13], start: 22, grace: 30, par: 210, dusk: 330 },
  { name: 'Koko huoneen valtias', goal: 'Kolme valtakuntaa ja sinä. Vain yksi jää', foes: [{ team: 2, pace: 3.6, wit: 0.75, start: 18 }, { team: 3, pace: 3.6, wit: 0.75, start: 18 }, { team: 4, pace: 3.6, wit: 0.75, start: 18 }], min: 11, max: 14, powers: ['salama', 'kilpi', 'tuuli'], towers: 3, neutral: [8, 15], start: 28, grace: 42, par: 260, dusk: 390 },
];
const POWERS: Record<Power, { name: string; pic: string; cool: number }> = {
  salama: { name: 'Salama', pic: 'salama', cool: 26 },
  kilpi: { name: 'Kilpi', pic: 'kilpi', cool: 32 },
  tuuli: { name: 'Myötätuuli', pic: 'tuuli', cool: 38 },
};

const MAXN = 14;
const land = {
  uAt: { value: Array.from({ length: MAXN }, () => new THREE.Vector4(0, -9, 0, 0)) },
  uCol: { value: Array.from({ length: MAXN }, () => new THREE.Vector4(0, 0, 0, 0)) },
};
/** Valtakuntien värit huoneen pinnoilla: alue kasvaa väkimäärän mukana ja rajat näkyvät viivoina. */
const landPaint: Paint = {
  uniforms: land,
  glsl: /* glsl */ `
uniform vec4 uAt[${MAXN}];
uniform vec4 uCol[${MAXN}];
void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){
  if (kind > 0.5 && kind < 2.5) return;
  float best = -9.0, second = -9.0;
  vec4 col = vec4(0.0);
  for (int i = 0; i < ${MAXN}; i++) {
    if (uAt[i].w <= 0.0) continue;
    vec3 d = p - uAt[i].xyz;
    d.y *= 2.2;
    float v = 1.0 - length(d) / uAt[i].w;
    if (v > best) { if (distance(uCol[i].rgb, col.rgb) > 0.05) second = best; best = v; col = uCol[i]; }
    else if (v > second && distance(uCol[i].rgb, col.rgb) > 0.05) second = v;
  }
  if (best < -0.08) return;
  float wob = 0.05 * (n3(p * 17.0) - 0.5);
  float e = best + wob;
  float line = smoothstep(0.075, 0.03, abs(e - 0.035)) ;
  float rim = second > -0.05 ? smoothstep(0.05, 0.01, best - second) * step(0.0, e) : 0.0;
  float inside = smoothstep(0.0, 0.03, e);
  float weave = 0.5 + 0.5 * sin((p.x + p.z) * 88.0 + (n.y > 0.5 ? 0.0 : p.y * 88.0));
  float up = 0.45 + 0.55 * step(0.5, n.y);
  float a = inside * (0.2 + 0.09 * smoothstep(0.4, 0.6, weave)) * up;
  a = max(a, max(line, rim) * 0.85 * up);
  float pulse = col.a * (0.5 + 0.5 * sin(uClock * 6.0 - best * 16.0));
  vec3 c = col.rgb * (0.75 + 0.5 * max(line, rim) + 0.8 * pulse) + gLit * col.rgb * 0.5;
  add = mix(add, c * (1.0 - 0.35 * gShade), a);
  dark = 1.0 - (1.0 - dark) * (1.0 - a);
}`,
};

const E0 = new THREE.Vector3();

class Realm implements Run {
  private readonly lv: LevelInfo;
  private readonly nodes: Node[] = [];
  private readonly flights: Flight[] = [];
  private readonly arcs = new Map<number, Arc>();
  private readonly links = new Map<number, Set<number>>();
  private readonly clocks: number[] = [];
  private readonly rnd: () => number;
  private t = 0;
  private from: Node | null = null;
  private drag = false;
  private finger = { x: 0, y: 0 };
  private aim: Node | null = null;
  private all = false;
  private armed: Power | null = null;
  private readonly ready: Record<Power, number> = { salama: 6, kilpi: 6, tuuli: 6 };
  private wind = 0;
  private hold = [0, 0, 0, 0, 0];
  private over = false;
  /** Peli ratkesi yön tullen laskemalla kylät. */
  private dusk = false;
  private warned = false;
  private coach: Coach | null = null;
  private sent = 0;
  private taken = 0;
  private readonly zaps: { a: THREE.Vector3; b: THREE.Vector3; t: number; c: string; w: number }[] = [];
  private readonly deco: Rig[] = [];
  private readonly crown: Rig | null = null;
  private lostMen = 0;

  constructor(
    private readonly c: Ctx,
    level: number,
  ) {
    const { st, home, ui } = c;
    const lv = LEVELS[level];
    const { ease } = c;
    this.lv = { ...lv, start: Math.round(lv.start * (1 + ease * 0.7)), foes: lv.foes.map((f) => ({ ...f, pace: f.pace * (1 + ease), wit: f.wit * (1 - ease * 0.7), start: Math.round(f.start * (1 - ease * 0.5)) })) };
    this.rnd = seeded(level * 131 + Math.round(home.floor.area * 77) + home.platforms.length);
    st.setHome(home, landPaint);
    st.setMood(MOODS.dusk);
    this.build();
    if (this.lv.crown) this.crown = new Rig(st.toys, 'kruunu', '#ffd24a', 0.34);
    ui.setTools([
      { id: 'maara', pic: 'liidokki', name: 'Lähetä' },
      ...this.lv.powers.map((k) => ({ id: k, pic: POWERS[k].pic, name: POWERS[k].name })),
    ]);
    ui.onTool = (id) => this.tool(id);
    st.handler = { down: (t) => this.down(t), move: (t) => (this.finger = { x: t.x, y: t.y }), up: (t) => this.up(t), tap: (t) => this.tap(t) };
    ui.title(this.lv.name, this.lv.goal);
    if (level === 0) this.teach();
    else if (level === 1) ui.say('Salama iskee yhteen vihollisen kylään. Valitse se alhaalta ja napauta kohdetta.', 6, 'salama');
    else if (level === 3) ui.say('Kruunu on huoneen korkeimmalla paikalla. Aika juoksee sille, joka pitää sen.', 6, 'kruunu');
    this.status();
  }

  // ---- Kentän rakentaminen huoneen muodoista ----
  private build(): void {
    const { st, home } = this.c;
    const { toys } = st;
    const sites = pickSites(home, { min: this.lv.min, max: this.lv.max, r: 0.13, gap: 0.62, floor: 4, isles: 2, low: 0.085 });
    // Pääkaupungit mahdollisimman kauas toisistaan, pelaajan omansa näkyviin.
    const seen = (s: Site) => {
      const dx = s.x - st.eye.x;
      const dz = s.z - st.eye.z;
      return (dx * st.gaze.x + dz * st.gaze.z) / Math.max(0.3, Math.hypot(dx, dz)) - Math.abs(Math.hypot(dx, dz) - 1.2) * 0.35 - (s.y > 1.3 ? 0.8 : 0);
    };
    const order = [...sites].sort((a, b) => seen(b) - seen(a));
    const heads: Site[] = [order[0]];
    for (let k = 0; k < this.lv.foes.length; k++) {
      const next = sites.filter((s) => !heads.includes(s)).sort((a, b) => Math.min(...heads.map((q) => dist3(q, b))) - Math.min(...heads.map((q) => dist3(q, a))))[0];
      if (next) heads.push(next);
    }
    const rest = sites.filter((s) => !heads.includes(s));
    const tall = [...rest].sort((a, b) => b.y - a.y);
    const top = this.lv.crown ? tall[0] : null;
    // Vartiotornit korkeille paikoille, mutta ei aivan pääkaupunkien viereen.
    const towers = new Set(tall.filter((s) => s !== top && heads.every((q) => dist3(q, s) > 0.8)).slice(0, this.lv.towers));
    sites.forEach((s, i) => {
      const cap = heads.indexOf(s);
      const owner = cap < 0 ? 0 : cap === 0 ? 1 : this.lv.foes[cap - 1].team;
      const kind: Kind = towers.has(s) ? 'torni' : 'kyla';
      const [lo, hi] = this.lv.neutral;
      const men = owner === 1 ? this.lv.start : owner ? this.lv.foes[cap - 1].start : Math.round(lo + this.rnd() * (hi - lo) + (s === top ? 9 : 0));
      const n: Node = { id: i, s, kind, owner, men, lvl: owner ? 2 : 1, size: Math.max(0.72, Math.min(1.45, s.r / 0.128)), main: null as unknown as Rig, extra: [], base: [], flag: new Rig(toys, 'lippu', TEAMS[owner].color, 0.26), folk: null, pop: 0, shield: 0, cool: 1, hurt: 0, crown: s === top, inc: [0, 0, 0, 0, 0] };
      if (s.kind === 'isle') {
        const isle = new Rig(toys, 'saari', '#ffffff', 0.36);
        isle.pos.set(s.x, s.y, s.z);
        isle.yaw = this.rnd() * 6;
        n.base.push(isle);
      } else {
        // Tallattu polku vie talon ovelle.
        const snow = new Rig(toys, 'hanki', '#ffffff', 0.27 * n.size);
        snow.pos.set(s.x, s.y - 0.011, s.z);
        snow.yaw = Math.atan2(-s.x, -s.z) + 0.3;
        n.base.push(snow);
      }
      this.nodes.push(n);
      this.raise(n);
      for (let k = 0; k < 2; k++) {
        const a = this.rnd() * 6.28;
        const d = 0.105 * n.size + this.rnd() * 0.018;
        const tree = new Rig(toys, this.rnd() < 0.6 ? 'kuusi' : 'kuusi2', '#ffffff', 0.045 + this.rnd() * 0.025);
        tree.pos.set(s.x + Math.cos(a) * d, s.y, s.z + Math.sin(a) * d);
        tree.yaw = a;
        tree.write();
        this.deco.push(tree);
      }
    });
    this.lv.foes.forEach((_, k) => (this.clocks[k] = 2 + k * 0.9));
    this.connect();
    // Jokaisen pääkaupungin naapurissa on kaksi helppoa kylää, jotta alku ei jumitu.
    for (const n of this.nodes.filter((q) => q.owner)) {
      const near = [...(this.links.get(n.id) ?? [])].map((id) => this.nodes[id]).filter((q) => !q.owner && !q.crown).sort((a, b) => this.flyTime(n, a) - this.flyTime(n, b));
      near.slice(0, 2).forEach((q, k) => {
        q.men = Math.min(q.men, this.lv.neutral[0] - 1 + k * 2);
        if (q.kind === 'torni') {
          q.kind = 'kyla';
          this.raise(q);
        }
      });
    }
    // Huoneen muoto ei saa ratkaista peliä valmiiksi: huonommalta paikalta aloittava saa lisää väkeä.
    const reach = (n: Node) => [...(this.links.get(n.id) ?? [])].reduce((q, id) => q + 1 / (2 + this.flyTime(n, this.nodes[id])), 0.05);
    const mine = this.nodes.find((n) => n.owner === 1)!;
    const foes = this.nodes.filter((n) => n.owner > 1);
    const edge = foes.reduce((q, n) => q + reach(n), 0) / Math.max(1, foes.length) / reach(mine);
    mine.men = Math.round(mine.men * Math.max(0.9, Math.min(1.7, edge)));
  }
  /** Lentoreitit: läheiset kylät ja korkealta alas myös kaukaiset. Verkko on aina yhtenäinen. */
  private connect(): void {
    const N = this.nodes;
    const link = (a: Node, b: Node) => (this.links.get(a.id) ?? this.links.set(a.id, new Set()).get(a.id)!).add(b.id);
    for (const a of N) {
      const near = N.filter((b) => b !== a).sort((p, q) => dist3(p.s, a.s) - dist3(q.s, a.s));
      near.slice(0, 2).forEach((b) => {
        link(a, b);
        link(b, a);
      });
      for (const b of near) if (dist3(a.s, b.s) <= 1.55 + 1.35 * Math.max(0, a.s.y - b.s.y)) link(a, b);
    }
    // Lyhin virittävä puu varmistaa, että joka kylään pääsee.
    const inn = new Set([N[0]]);
    while (inn.size < N.length) {
      let best: [Node, Node] | null = null;
      let bd = 1e9;
      for (const a of inn) for (const b of N) if (!inn.has(b) && dist3(a.s, b.s) < bd) {
        bd = dist3(a.s, b.s);
        best = [a, b];
      }
      if (!best) break;
      link(best[0], best[1]);
      link(best[1], best[0]);
      inn.add(best[1]);
    }
  }
  private linked(a: Node, b: Node): boolean {
    return !!this.links.get(a.id)?.has(b.id);
  }
  private arc(a: Node, b: Node): Arc {
    const k = a.id * 64 + b.id;
    let r = this.arcs.get(k);
    if (!r) this.arcs.set(k, (r = new Arc(new THREE.Vector3(a.s.x, a.s.y + 0.16, a.s.z), new THREE.Vector3(b.s.x, b.s.y + 0.1, b.s.z), this.c.home)));
    return r;
  }
  private flyTime(a: Node, b: Node, owner = 0): number {
    const dy = b.s.y - a.s.y;
    const v = dy > 0.12 ? 0.3 : dy < -0.12 ? 0.62 : 0.46;
    return this.arc(a, b).len / (v * (owner === 1 && this.wind > 0 ? 1.8 : 1));
  }
  /** Pitkittynyt sota ratkeaa: hyökkääjien iskuvoima kasvaa kahden minuutin jälkeen. */
  private rage(): number {
    return 1 + Math.max(0, this.t - 120) / 150;
  }
  private cap(n: Node): number {
    return Math.round(10 + n.lvl * 9 * Math.min(1.2, n.size));
  }
  private grow(n: Node): number {
    return n.kind === 'torni' ? 0.22 : 0.42 + 0.27 * n.lvl;
  }
  private reach(n: Node): number {
    return 0.62 + 0.13 * n.lvl;
  }

  /** Rakennukset tason, lajin ja omistajan mukaan. */
  private raise(n: Node): void {
    const { toys } = this.c.st;
    n.main?.remove();
    n.extra.forEach((r) => r.remove());
    n.extra = [];
    const col = TEAMS[n.owner].color;
    const k = n.size * (n.s.kind === 'isle' ? 1.05 : 1);
    const { x, y, z } = n.s;
    const yaw = Math.atan2(-x, -z) + 0.3;
    n.main = new Rig(toys, n.kind === 'torni' ? `torni${n.lvl}` : `talo${n.lvl}`, col, (n.kind === 'torni' ? 0.17 : 0.16) * k);
    n.main.pos.set(x, y, z);
    n.main.yaw = yaw;
    if (n.kind === 'kyla') for (let i = 0; i < n.lvl; i++) {
      const a = yaw + 1.9 + i * 1.55;
      const r = new Rig(toys, i === 1 ? 'mylly' : 'talo1', col, (i === 1 ? 0.075 : 0.07) * k);
      r.pos.set(x + Math.sin(a) * 0.095 * k, y, z + Math.cos(a) * 0.095 * k);
      r.yaw = a;
      n.extra.push(r);
    }
    n.flag.paint(col);
    // Lippu pihalla talon vieressä: mahtuu matalaankin hyllyväliin.
    n.flag.size = 0.25 * k;
    n.flag.pos.set(x + Math.sin(yaw + 0.75) * 0.1 * k, y, z + Math.cos(yaw + 0.75) * 0.1 * k);
    n.pop = 1;
    const folk = TEAMS[n.owner].folk;
    if (n.folk?.model !== folk) {
      n.folk?.remove();
      n.folk = folk ? new Puppet(toys, folk, col, 0.075) : null;
      const a = yaw - 0.7;
      n.folk?.put({ x: x + Math.sin(a) * 0.115 * k, y, z: z + Math.cos(a) * 0.115 * k }, yaw);
    }
  }

  // ---- Opastus ----
  private teach(): void {
    const own = this.nodes.find((n) => n.owner === 1)!;
    const near = this.nodes.filter((n) => !n.owner && this.linked(own, n)).sort((a, b) => a.men - b.men || dist3(a.s, own.s) - dist3(b.s, own.s))[0];
    this.coach = new Coach(this.c.ui, [
      { text: 'Punaiset kylät ovat sinun. Kylissä syntyy koko ajan uutta väkeä.', who: 'tonttu', done: () => true, min: 4 },
      { text: 'Paina sormi oman kylän päälle, vedä harmaaseen kylään ja päästä irti.', who: 'liidokki', done: () => this.sent > 0, at: () => near?.s ?? null, tag: 'Vedä tähän' },
      { text: 'Hienoa! Jos kohde ei mahdu ruutuun, pidä sormi pohjassa ja käännä puhelinta.', who: 'tonttu', done: () => this.taken > 0, min: 4 },
      { text: 'Korkealta liidetään nopeasti ja kauas. Ylöspäin noustaan hitaasti kuumailmapallolla.', who: 'pallo', done: () => this.nodes.filter((n) => n.owner === 1).length >= 3, min: 5 },
      { text: 'Napauta omaa kylää ja paranna sitä. Sitten kohti hiisien kylää!', who: 'talo3', done: () => this.over, min: 5 },
    ], this.c.st);
  }

  // ---- Ohjaus ----
  private nodeAt(r: Ray, own = false): Node | null {
    let best: Node | null = null;
    let bs = 1e9;
    for (const n of this.nodes) {
      if (own && n.owner !== 1) continue;
      const cx = n.s.x - r.o.x;
      const cy = n.s.y + 0.09 - r.o.y;
      const cz = n.s.z - r.o.z;
      const t = cx * r.d.x + cy * r.d.y + cz * r.d.z;
      if (t < 0.15) continue;
      const off = Math.hypot(cx - r.d.x * t, cy - r.d.y * t, cz - r.d.z * t);
      if (off > 0.13 + t * 0.055) continue;
      const s = off + t * 0.03;
      if (s < bs) {
        bs = s;
        best = n;
      }
    }
    return best;
  }
  private down(t: Touch): boolean {
    if (this.over) return false;
    this.finger = { x: t.x, y: t.y };
    if (this.armed) return this.c.st.driver.kind === 'xr';
    const n = this.nodeAt(t.ray, true);
    if (!n) return false;
    this.closePanel();
    this.from = n;
    this.drag = true;
    navigator.vibrate?.(12);
    return true;
  }
  private up(t: Touch): void {
    if (!this.drag) return;
    this.drag = false;
    const to = this.nodeAt(t.ray);
    const a = this.from;
    if (a && to && to !== a) {
      this.order(a, to);
      this.from = null;
    } else if (t.moved >= 14) this.from = null;
  }
  private tap(t: Touch): void {
    if (this.over) return;
    const n = this.nodeAt(t.ray);
    if (this.armed) {
      if (n) this.cast(this.armed, n);
      else this.arm(null);
      return;
    }
    if (this.from && n && n !== this.from && !this.drag) {
      this.order(this.from, n);
      this.from = null;
      this.closePanel();
      return;
    }
    if (n?.owner === 1) {
      this.from = n;
      this.openPanel(n);
      this.c.snd.sfx('tap');
    } else {
      this.from = null;
      this.closePanel();
      if (n) this.c.ui.say('Valitse ensin oma kylä, josta väki lähtee.', 2.2);
    }
  }
  private order(a: Node, b: Node): void {
    const { ui, snd } = this.c;
    if (!this.linked(a, b)) {
      snd.sfx('deny');
      ui.say(b.s.y > a.s.y + 0.2 ? 'Liian korkealla ja kaukana. Etene lähempää tai nouse ensin muualle.' : 'Liian kaukana. Valtaa kylä matkan varrelta.', 2.6);
      return;
    }
    const n = Math.floor(a.men * (this.all ? 1 : 0.5));
    if (n < 1) {
      snd.sfx('deny');
      return;
    }
    this.sent++;
    this.launch(a, b, n);
  }
  private tool(id: string): void {
    const { ui, snd } = this.c;
    if (id === 'maara') {
      this.all = !this.all;
      ui.say(this.all ? 'Seuraava lento vie koko väen.' : 'Seuraava lento vie puolet väestä.', 1.8);
      this.status();
      return;
    }
    const k = id as Power;
    if (this.ready[k] > 0) {
      snd.sfx('deny');
      ui.say(`${POWERS[k].name} latautuu vielä ${Math.ceil(this.ready[k])} s.`, 1.6);
      return;
    }
    if (k === 'tuuli') {
      this.wind = 9;
      this.ready.tuuli = POWERS.tuuli.cool;
      snd.sfx('wind');
      ui.title('Myötätuuli!', '', 'good');
      return;
    }
    this.arm(this.armed === k ? null : k);
  }
  private arm(k: Power | null): void {
    this.armed = k;
    this.from = null;
    this.closePanel();
    if (k) this.c.ui.say(k === 'salama' ? 'Napauta vihollisen kylää.' : 'Napauta omaa kylää.', 3, POWERS[k].pic);
    this.status();
  }
  private cast(k: Power, n: Node, owner = 1): void {
    const { snd, ui, st } = this.c;
    if (k === 'salama') {
      if (n.owner === owner) return this.c.snd.sfx('deny');
      const hit = Math.min(14, Math.ceil(n.men * 0.5));
      if (n.shield <= 0) n.men = Math.max(0, n.men - hit);
      n.hurt = 1;
      const p = new THREE.Vector3(n.s.x, n.s.y + 0.05, n.s.z);
      this.zaps.push({ a: new THREE.Vector3(n.s.x + 0.15, this.c.home.height - 0.05, n.s.z - 0.1), b: p, t: 0, c: '#fff2a0', w: 0.05 });
      snd.sfx('thunder');
      navigator.vibrate?.([40, 30, 70]);
      ui.flash('#fff6c8');
      ui.pop({ x: p.x, y: p.y + 0.2, z: p.z }, n.shield > 0 ? 'Kilpi torjui!' : `-${hit}`, 'bad');
      bursts.sparks(st.fx, p, 1.6);
      bursts.dust(st.fx, p, 1);
    } else {
      if (n.owner !== owner) return this.c.snd.sfx('deny');
      n.shield = 12;
      snd.sfx('spell');
      bursts.magic(st.fx, { x: n.s.x, y: n.s.y + 0.1, z: n.s.z }, '#7fd8ff', 1.4);
    }
    if (owner === 1) {
      this.ready[k] = POWERS[k].cool;
      this.arm(null);
      ui.say('');
    }
  }
  private openPanel(n: Node): void {
    const { ui } = this.c;
    const up = this.upCost(n);
    const a = ui.button('hk-btn.small', icon('spark'), n.lvl >= 3 ? 'Täysi taso' : `Paranna ${up} väellä`);
    a.disabled = n.lvl >= 3 || n.men < up + 1;
    a.addEventListener('click', () => {
      this.improve(n);
      this.closePanel();
    });
    const b = ui.button('hk-btn.soft.small', n.kind === 'torni' ? 'Muuta kyläksi 8' : 'Muuta torniksi 8');
    b.disabled = n.men < 9;
    b.addEventListener('click', () => {
      this.convert(n);
      this.closePanel();
    });
    ui.extra.replaceChildren(h('div.hk-row', a, b));
    this.panel = n;
    this.panelMen = Math.floor(n.men);
  }
  private panel: Node | null = null;
  private panelMen = 0;
  private closePanel(): void {
    if (!this.panel) return;
    this.panel = null;
    this.c.ui.extra.replaceChildren();
  }
  private upCost(n: Node): number {
    return n.lvl === 1 ? 10 : 18;
  }
  private improve(n: Node): boolean {
    const cost = this.upCost(n);
    if (n.lvl >= 3 || n.men < cost + 1) return false;
    n.men -= cost;
    n.lvl++;
    this.raise(n);
    this.fanfare(n, 'upgrade');
    return true;
  }
  private convert(n: Node): boolean {
    if (n.men < 9) return false;
    n.men -= 8;
    n.kind = n.kind === 'torni' ? 'kyla' : 'torni';
    this.raise(n);
    this.fanfare(n, 'place');
    return true;
  }
  private fanfare(n: Node, s: 'upgrade' | 'place' | 'capture'): void {
    const { st, snd } = this.c;
    if (n.owner === 1 || s === 'capture') snd.sfx(s, 0.8);
    bursts.dust(st.fx, n.s, 0.7, '#fff4dc');
    bursts.magic(st.fx, { x: n.s.x, y: n.s.y + 0.1, z: n.s.z }, TEAMS[n.owner].color, 1);
    n.folk?.play('cheer');
  }

  // ---- Lennot ----
  private launch(a: Node, b: Node, n: number): void {
    const { st, snd } = this.c;
    a.men -= n;
    b.inc[a.owner] += n;
    const up = b.s.y > a.s.y + 0.12;
    const team = TEAMS[a.owner];
    const craft: Craft[] = [];
    const count = up ? Math.min(3, Math.ceil(n / 8)) : Math.min(6, Math.ceil(n / 3.5));
    for (let i = 0; i < count; i++) {
      const row = Math.ceil(i / 2);
      const side = i === 0 ? 0 : i % 2 ? 1 : -1;
      const rig = new Rig(st.toys, up ? 'pallo' : 'liidokki', team.color, up ? 0.17 : 0.145);
      // Liitäjä roikkuu siiven alla, pallon kyydissä kurkistetaan korista.
      const rider = i < 4 ? new Puppet(st.toys, team.folk || 'tonttu', team.color, up ? 0.05 : 0.062) : null;
      if (rider) rider.mode = up ? 'idle' : 'glide';
      craft.push({ rig, rider, off: up ? new THREE.Vector3(side * row * 0.14, row * -0.06, row * -0.1) : new THREE.Vector3(side * row * 0.11, row * 0.02, row * -0.12) });
    }
    this.flights.push({ owner: a.owner, from: a, to: b, n, t: 0, arc: this.arc(a, b), time: this.flyTime(a, b, a.owner), up, craft, land: 0, high: a.s.y - b.s.y });
    a.pop = Math.max(a.pop, 0.5);
    if (a.owner === 1) snd.sfx(up ? 'grow' : 'whoosh', 0.7);
    else snd.sfx('whoosh', 0.25, 0.8);
  }
  private updateFlights(dt: number): void {
    const { st } = this.c;
    const p = new THREE.Vector3();
    const d = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      const v = f.owner === 1 && this.wind > 0 ? 1.8 : 1;
      if (f.t < 1) f.t = Math.min(1, f.t + (dt / f.time) * v);
      const k = f.t;
      f.arc.at(k, p);
      f.arc.dir(Math.min(0.98, k), d);
      const yaw = Math.atan2(d.x, d.z);
      const grade = Math.atan2(d.y, Math.hypot(d.x, d.z));
      s.set(Math.cos(yaw), 0, -Math.sin(yaw));
      const open = Math.min(1, k * 8) * (k > 0.93 && f.t >= 1 ? 0.6 : 1);
      f.craft.forEach((c, j) => {
        const wob = Math.sin(this.t * 3 + j * 1.7);
        const back = c.off.z * open;
        c.rig.pos.set(p.x + s.x * c.off.x * open + Math.sin(yaw) * back, p.y + c.off.y * open + wob * 0.008 + (f.up ? 0 : 0.03), p.z + s.z * c.off.x * open + Math.cos(yaw) * back);
        c.rig.yaw = yaw + wob * 0.05;
        c.rig.pitch = f.up ? 0.05 * wob : -grade * 0.8;
        c.rig.roll = wob * (f.up ? 0.05 : 0.13);
        const size = f.up ? 0.17 : 0.145;
        c.rig.size = size * Math.min(1, 0.3 + k * 6);
        c.rig.write();
        if (c.rider) {
          const q = c.rig.pos;
          c.rider.put({ x: q.x, y: q.y + (f.up ? 0.012 : -0.062), z: q.z }, yaw);
          c.rider.update(dt);
        }
        if (Math.random() < dt * (f.up ? 3 : 9)) st.fx.burst({ n: 1, at: c.rig.pos, spread: 0.02, fig: f.up ? Fig.Glow : Fig.Puff, color: f.up ? '#ffb04a' : '#ffffff', size: f.up ? 0.03 : 0.014, grow: 1.8, life: 0.5, solid: f.up ? 0 : 0.4, drag: 2 });
      });
      // Lentäjien määrä näkyy joukon yllä.
      this.c.ui.mark(st, `f${f.from.id}-${f.to.id}-${f.owner}-${i}`, { x: p.x, y: p.y + (f.up ? 0.26 : 0.1), z: p.z }, String(Math.ceil(f.n)), `men t${f.owner}`);
      if (f.t >= 1) {
        f.land += dt;
        while (f.land > 0.045 && f.n > 0) {
          f.land -= 0.045;
          this.arrive(f);
        }
        if (f.n <= 0) {
          this.drop(f);
          this.flights.splice(i, 1);
        }
      }
    }
  }
  private drop(f: Flight): void {
    for (const c of f.craft) {
      c.rig.remove();
      c.rider?.remove();
    }
  }
  /** Yksi lentäjä laskeutuu: vahvistaa omia tai taistelee. */
  private arrive(f: Flight): void {
    const { st, snd, ui } = this.c;
    const n = f.to;
    f.n--;
    n.inc[f.owner] = Math.max(0, n.inc[f.owner] - 1);
    if (n.owner === f.owner) {
      n.men += 1;
      n.pop = Math.max(n.pop, 0.35);
      return;
    }
    n.hurt = Math.max(n.hurt, 0.6);
    if (n.shield > 0) {
      st.fx.burst({ n: 2, at: { x: n.s.x, y: n.s.y + 0.16, z: n.s.z }, spread: 0.7, fig: Fig.Star, color: '#9fe4ff', size: 0.02, life: 0.4 });
      return;
    }
    const might = (this.rage() * (f.high > 0.3 ? 1.25 : 1)) / (n.kind === 'torni' ? 1.45 : 1);
    n.men -= might;
    if (Math.random() < 0.5) {
      st.fx.burst({ n: 2, at: { x: n.s.x + (Math.random() - 0.5) * 0.14, y: n.s.y + 0.06, z: n.s.z + (Math.random() - 0.5) * 0.14 }, dir: { x: 0, y: 1, z: 0 }, speed: 0.5, spread: 0.4, fig: Fig.Star, color: TEAMS[f.owner].color, size: 0.02, life: 0.5, gravity: 1.2 });
      snd.sfx('thud', n.owner === 1 || f.owner === 1 ? 0.35 : 0.12, 1.2 + Math.random() * 0.4);
    }
    if (n.men < 0) {
      const was = n.owner;
      n.owner = f.owner;
      n.men = 1;
      n.lvl = Math.max(1, n.lvl - (was ? 1 : 0));
      if (this.from === n) this.from = null;
      if (this.panel === n) this.closePanel();
      this.raise(n);
      this.fanfare(n, 'capture');
      if (f.owner === 1 || was === 1) ui.pop({ x: n.s.x, y: n.s.y + 0.3, z: n.s.z }, f.owner === 1 ? 'Valloitettu!' : 'Menetetty!', f.owner === 1 ? 'good' : 'bad');
      if (f.owner === 1) {
        this.taken++;
        navigator.vibrate?.([25, 30, 45]);
      } else if (was === 1) {
        snd.sfx('lost');
        ui.flash('#ff4a30');
        this.lostMen++;
      }
      this.status();
    }
  }

  // ---- Kylät ----
  private updateNodes(dt: number): void {
    const { st, ui, snd } = this.c;
    const eye = st.eye;
    this.nodes.forEach((n, i) => {
      const team = TEAMS[n.owner];
      const cap = this.cap(n);
      if (n.owner) {
        if (n.men < cap) n.men = Math.min(cap, n.men + this.grow(n) * dt);
        else n.men -= Math.min(n.men - cap, dt * 0.7);
      }
      n.shield = Math.max(0, n.shield - dt);
      n.pop = Math.max(0, n.pop - dt * 3.2);
      n.hurt = Math.max(0, n.hurt - dt * 3);
      const bob = n.s.kind === 'isle' ? Math.sin(this.t * 0.9 + i) * 0.012 : 0;
      const e = 1 + 0.22 * Math.sin(n.pop * Math.PI) * n.pop;
      const shake = n.hurt * 0.05 * Math.sin(this.t * 50 + i);
      n.main.squash.set(1 / Math.sqrt(e), e, 1 / Math.sqrt(e));
      n.main.roll = shake;
      n.main.pos.y = n.s.y + bob;
      n.main.write();
      n.extra.forEach((r) => {
        r.squash.copy(n.main.squash);
        r.pos.y = n.s.y + bob;
        const b = r.joint('blades');
        if (b) b.rot.z += dt * 1.6;
        r.write();
      });
      n.base.forEach((r) => {
        r.pos.y = n.s.y + bob - (n.s.kind === 'isle' ? 0.004 : 0.012);
        r.write();
      });
      const cloth = n.flag.joint('cloth');
      if (cloth) cloth.rot.y = 0.35 * Math.sin(this.t * 4 + i);
      n.flag.yaw = 0.8 + 0.2 * Math.sin(this.t * 0.7 + i);
      n.flag.pos.y = n.s.y + bob;
      n.flag.write();
      if (n.folk) {
        n.folk.pos.y = n.s.y + bob;
        if (Math.hypot(eye.x - n.s.x, eye.z - n.s.z) < 1.6 && !n.folk.acting && Math.random() < dt * 0.12) n.folk.play(n.owner === 1 ? 'wave' : 'jump');
        n.folk.face = Math.atan2(eye.x - n.folk.pos.x, eye.z - n.folk.pos.z);
        n.folk.update(dt);
      }
      // Alueen väri ja koko
      const u = land.uAt.value[i];
      const want = n.owner ? 0.2 + 0.0062 * Math.min(45, n.men) : 0.0001;
      u.set(n.s.x, n.s.y, n.s.z, u.w + (want - u.w) * Math.min(1, dt * 4));
      const c = new THREE.Color(team.color).convertLinearToSRGB();
      const hot = n === this.aim ? 1 : n === this.from ? 0.7 : n.hurt * 0.6;
      land.uCol.value[i].set(c.r, c.g, c.b, hot);
      if (n.owner && i % 2 === Math.floor(this.t) % 2) st.lamp({ x: n.s.x, y: n.s.y + 0.16, z: n.s.z }, '#ffb765', 0.55, 0.5);
      // Lukumäärä
      const full = n.men >= cap - 0.5 && n.owner === 1;
      ui.mark(st, `n${i}`, { x: n.s.x, y: n.s.y + bob + (n.kind === 'torni' ? 0.17 : 0.14) * n.size * (1 + n.lvl * 0.42) + 0.07, z: n.s.z }, `${n.crown ? '♛ ' : ''}${Math.floor(Math.max(0, n.men))}`, `men big t${n.owner} ${full ? 'full' : ''} ${n === this.from || n === this.aim ? 'hot' : ''}`);
      if (n.shield > 0) {
        const a = Math.min(1, n.shield);
        st.fx.mark(Fig.Glow, { x: n.s.x, y: n.s.y + 0.1, z: n.s.z }, 0.2, '#6fd0ff', 0.28 * a);
        st.fx.ring({ x: n.s.x, y: n.s.y + 0.015, z: n.s.z }, 0.17, '#8fe0ff', { dash: 10, spin: 0.12, width: 0.12, alpha: a });
        st.fx.ring({ x: n.s.x, y: n.s.y + 0.12, z: n.s.z }, 0.15, '#8fe0ff', { dash: 14, spin: -0.1, width: 0.05, alpha: a * 0.8 });
      }
      // Torni ampuu ohi lentäviä vihollisia.
      if (n.kind === 'torni') {
        n.cool -= dt;
        if (n.cool <= 0) {
          const top = new THREE.Vector3(n.s.x, n.s.y + [0.13, 0.27, 0.31][n.lvl - 1] * n.size, n.s.z);
          const f = this.flights.find((q) => q.owner !== n.owner && q.t < 1 && q.t > 0.06 && q.arc.at(q.t, E0).distanceTo(top) < this.reach(n));
          if (f) {
            n.cool = (0.75 - 0.11 * n.lvl) * (n.owner ? 1 : 1.9);
            const at = f.arc.at(f.t, new THREE.Vector3());
            this.zaps.push({ a: top, b: at, t: 0, c: n.owner ? team.color : '#ffe08a', w: 0.018 });
            st.fx.burst({ n: 5, at, spread: 0.6, fig: Fig.Star, color: '#ffe08a', size: 0.02, life: 0.35 });
            snd.sfx('bow', 0.3, 1.2);
            f.n--;
            f.to.inc[f.owner] = Math.max(0, f.to.inc[f.owner] - 1);
            if (f.n <= 0) {
              bursts.magic(st.fx, at, TEAMS[f.owner].color, 0.8);
              this.drop(f);
              this.flights.splice(this.flights.indexOf(f), 1);
            }
          } else n.cool = 0.12;
        }
        if (n === this.from || n === this.aim || this.drag) st.fx.ring({ x: n.s.x, y: n.s.y + 0.01, z: n.s.z }, this.reach(n), team.color, { dash: 36, spin: 0.01, width: 0.012, alpha: 0.6 });
      }
    });
    for (let i = this.nodes.length; i < MAXN; i++) land.uAt.value[i].w = 0;
  }

  // ---- Tekoäly ----
  think(team: number, wit: number): void {
    const own = this.nodes.filter((n) => n.owner === team);
    if (!own.length) return;
    const foesNear = (n: Node) => n.inc.reduce((s, v, k) => s + (k !== team ? v : 0), 0);
    // Uhatun kylän apu
    if (Math.random() < wit) {
      for (const n of own) {
        const threat = foesNear(n) - n.men - n.inc[team];
        if (threat > 0) {
          const help = own.filter((a) => a !== n && this.linked(a, n) && a.men * 0.6 > threat).sort((a, b) => this.flyTime(a, n) - this.flyTime(b, n))[0];
          if (help) return this.launch(help, n, Math.floor(help.men * 0.6));
        }
      }
    }
    let best: { to: Node; from: Node[]; v: number } | null = null;
    for (const b of this.nodes) {
      if (b.owner === team || (b.owner === 1 && team !== 1 && this.t < this.lv.grace)) continue;
      const near = own.filter((a) => this.linked(a, b) && a.men > 5).sort((p, q) => q.men - p.men).slice(0, wit > 0.6 ? 3 : 2);
      if (!near.length) continue;
      const time = Math.max(...near.map((a) => this.flyTime(a, b)));
      const guard = (b.men + (b.owner ? this.grow(b) * time : 0) + b.inc[b.owner] - b.inc[team] * 0.9) * (b.kind === 'torni' ? 1.45 : 1) / this.rage() + 2;
      if (b.shield > 1 || (b.inc[team] > guard && wit > 0.4)) continue;
      const send = near.map((a) => Math.floor(a.men * (foesNear(a) > a.men * 0.5 ? 0.25 : 0.62)));
      let sum = 0;
      const use: Node[] = [];
      near.forEach((a, i) => {
        if (sum < guard + 1) {
          sum += send[i] * (a.s.y - b.s.y > 0.3 ? 1.25 : 1);
          use.push(a);
        }
      });
      if (sum < guard) continue;
      const worth = 10 + b.lvl * 3 + (b.kind === 'torni' ? 2 : 0) + (b.owner ? 6 : 0) + (b.owner === 1 ? 3 * wit : 0) + (b.crown ? 26 : 0);
      const v = worth / (guard + time * 1.6 + 4) + Math.random() * (1.1 - wit) * 0.9;
      if (!best || v > best.v) best = { to: b, from: use, v };
    }
    if (best) {
      for (const a of best.from) this.launch(a, best.to, Math.max(1, Math.floor(a.men * 0.62)));
      return;
    }
    // Ei hyvää kohdetta: parannetaan täysiä kyliä tai siirretään väkeä rintamalle.
    const rich = own.filter((n) => n.lvl < 3 && n.men > this.upCost(n) + 8).sort((a, b) => b.men - a.men)[0];
    if (rich && Math.random() < 0.3 + wit * 0.6) {
      this.improve(rich);
      return;
    }
    const idle = own.filter((n) => n.men > this.cap(n) * 0.8).sort((a, b) => b.men - a.men)[0];
    if (idle && wit > 0.4) {
      const front = own.filter((n) => n !== idle && this.linked(idle, n)).sort((a, b) => this.front(a, team) - this.front(b, team))[0];
      if (front && this.front(front, team) < this.front(idle, team)) this.launch(idle, front, Math.floor(idle.men * 0.6));
    }
  }
  /** Matka lähimpään vieraaseen kylään. */
  private front(n: Node, team: number): number {
    return Math.min(...this.nodes.filter((b) => b.owner !== team).map((b) => dist3(b.s, n.s)), 99);
  }

  private status(): void {
    const { ui } = this.c;
    const mine = this.nodes.filter((n) => n.owner === 1).length;
    ui.chip('mine', 'flag', `${mine}/${this.nodes.length}`, { color: TEAMS[1].color });
    if (!this.lv.crown) for (const f of this.lv.foes) {
      const k = this.nodes.filter((n) => n.owner === f.team).length;
      ui.chip(`t${f.team}`, 'flag', String(k), { color: TEAMS[f.team].color });
    }
    ui.tool('maara', { on: this.all, badge: this.all ? 'Kaikki' : 'Puolet' });
    for (const k of this.lv.powers) ui.tool(k, { on: this.armed === k });
  }

  update(dt: number): void {
    const { st, ui, snd } = this.c;
    this.t += dt;
    this.wind = Math.max(0, this.wind - dt);
    for (const k of this.lv.powers) {
      const was = this.ready[k];
      this.ready[k] = Math.max(0, was - dt);
      ui.tool(k, { cool: this.ready[k] / POWERS[k].cool, badge: this.ready[k] > 0 ? `${Math.ceil(this.ready[k])} s` : 'Valmis' });
    }
    if (!this.over && dt) {
      this.lv.foes.forEach((f, i) => {
        this.clocks[i] -= dt;
        if (this.clocks[i] <= 0) {
          this.clocks[i] = f.pace * (0.75 + Math.random() * 0.5);
          this.think(f.team, f.wit);
        }
      });
      this.coach?.update(dt);
    }
    // Kohde sormen alla. Säde lasketaan joka ruudussa, koska puhelinta voi kääntää kesken vedon.
    this.aim = null;
    if (this.from && this.from.owner !== 1) this.from = null;
    if (this.from) {
      const to = this.drag ? this.nodeAt(st.ray(this.finger.x, this.finger.y)) : null;
      if (to && to !== this.from) this.aim = to;
      this.drawPlan(this.from, this.aim);
    }
    if (this.panel && Math.floor(this.panel.men) !== this.panelMen) this.openPanel(this.panel);
    // Alussa nuoli näyttää, missä päin huonetta oma kylä on.
    if ((this.t < 9 || this.coach?.active) && !this.sent) {
      const n = this.nodes.find((x) => x.owner === 1);
      const q = n && st.project(n.s);
      if (n && (!q || q.x < 0 || q.x > innerWidth || q.y < 0 || q.y > innerHeight)) ui.mark(st, 'home', { x: n.s.x, y: n.s.y + 0.1, z: n.s.z }, 'Kyläsi', 'good', true);
    }
    this.updateFlights(dt);
    this.updateNodes(dt);
    this.updateCrown(dt);
    if (this.lv.dusk && !this.over) {
      const left = Math.max(0, Math.ceil(this.lv.dusk - this.t));
      if (left <= 90) {
        ui.chip('dusk', 'clock', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, { color: '#ffd24a', hot: left <= 20 });
        if (left === 90 && !this.warned) {
          this.warned = true;
          ui.say('Yö laskeutuu pian. Silloin voittaa se, jolla on eniten kyliä.', 6, 'lippu');
          snd.sfx('tick', 0.8);
        }
      }
    }
    for (let i = this.zaps.length - 1; i >= 0; i--) {
      const z = this.zaps[i];
      z.t += dt * 4.5;
      if (z.t >= 1) this.zaps.splice(i, 1);
      else if (z.w > 0.03) {
        // Salama: murtoviiva katosta kylään.
        let p = z.a;
        for (let k = 1; k <= 6; k++) {
          const q = new THREE.Vector3().lerpVectors(z.a, z.b, k / 6);
          if (k < 6) q.add(E0.set((Math.random() - 0.5) * 0.14, 0, (Math.random() - 0.5) * 0.14));
          st.fx.beam(p, q, z.w * (1 - z.t * 0.6), z.c, { alpha: 1 - z.t, core: 1 });
          p = q;
        }
        st.lamp(z.b, '#fff0a0', 1.6, 2.4 * (1 - z.t));
      } else st.fx.beam(z.a, z.b, z.w, z.c, { alpha: 1 - z.t, core: 0.8 });
    }
    if (this.wind > 0 && Math.random() < dt * 30) {
      const { w, d } = this.c.home.size;
      st.fx.burst({ n: 1, at: { x: (Math.random() - 0.5) * w, y: 0.3 + Math.random() * 1.5, z: (Math.random() - 0.5) * d }, dir: { x: 1, y: 0.1, z: 0.4 }, speed: 1.4, spread: 0.1, fig: Fig.Petal, color: '#ffffff', size: 0.02, life: 0.9, solid: 0.6 });
    }
    // Musiikin kiihkeys sotatilanteen mukaan
    const war = this.flights.filter((f) => f.to.owner !== f.owner && (f.owner === 1 || f.to.owner === 1)).length;
    snd.heat += (Math.min(1, 0.35 + war * 0.16) - snd.heat) * Math.min(1, dt);
    if (!this.over && dt) this.judge();
  }
  private drawPlan(a: Node, b: Node | null): void {
    const { st, ui } = this.c;
    const p = new THREE.Vector3();
    st.fx.ring({ x: a.s.x, y: a.s.y + 0.012, z: a.s.z }, 0.16, '#fff4dc', { dash: 12, spin: 0.1, width: 0.12 });
    // Kaikki reitit heikosti, valittu kirkkaasti.
    for (const id of this.links.get(a.id) ?? []) {
      const n = this.nodes[id];
      const arc = this.arc(a, n);
      const on = n === b;
      const up = n.s.y > a.s.y + 0.12;
      const c = n.owner === 1 ? '#fff4dc' : up ? '#ffb04a' : '#8fe0ff';
      const dots = Math.ceil(arc.len / 0.09);
      for (let i = 1; i < dots; i++) {
        const k = (i + ((this.t * 1.6) % 1)) / dots;
        if (k > 1) continue;
        arc.at(k, p);
        st.fx.mark(on ? Fig.Star : Fig.Glow, p, on ? 0.024 : 0.012, c, on ? 1 : 0.55, on ? 0.6 : 0.3);
      }
      if (!b) st.fx.ring({ x: n.s.x, y: n.s.y + 0.012, z: n.s.z }, 0.15, c, { width: 0.07, alpha: 0.7 });
    }
    if (!b) return;
    const ok = this.linked(a, b);
    st.fx.ring({ x: b.s.x, y: b.s.y + 0.014, z: b.s.z }, 0.18, ok ? '#7fe07a' : '#ff6a55', { width: 0.16, spin: -0.15, dash: 10 });
    const n = Math.floor(a.men * (this.all ? 1 : 0.5));
    const time = this.flyTime(a, b, 1);
    const need = (b.men + (b.owner && b.owner !== 1 ? this.grow(b) * time : 0)) * (b.kind === 'torni' ? 1.45 : 1) / (a.s.y - b.s.y > 0.3 ? 1.25 : 1);
    const txt = !ok ? 'Liian kaukana' : b.owner === 1 ? `+${n}` : n > need ? `${n} riittää` : `${n} / ${Math.ceil(need) + 1}`;
    ui.mark(st, 'plan', { x: b.s.x, y: b.s.y + 0.02, z: b.s.z }, `${txt}${ok ? ` · ${Math.max(1, Math.round(time))} s` : ''}`, !ok ? 'bad' : b.owner === 1 || n > need ? 'good' : 'warn');
  }
  private updateCrown(dt: number): void {
    const n = this.nodes.find((x) => x.crown);
    if (!n || !this.crown) return;
    const { st, ui, snd } = this.c;
    const top = n.s.y + (n.kind === 'torni' ? 0.17 : 0.16) * n.size * [0.8, 1.15, 1.6][n.lvl - 1] + 0.24;
    this.crown.pos.set(n.s.x, top + 0.015 * Math.sin(this.t * 2), n.s.z);
    this.crown.yaw = this.t * 0.9;
    this.crown.write();
    st.lamp({ x: n.s.x, y: top + 0.05, z: n.s.z }, '#ffd24a', 0.8, 0.9);
    if (Math.random() < dt * 5) st.fx.burst({ n: 1, at: this.crown.pos, spread: 0.12, area: 0.05, fig: Fig.Star, color: '#ffe08a', size: 0.016, life: 0.9, gravity: 0.1 });
    const need = this.lv.crown!;
    if (n.owner && !this.over && dt) {
      const was = this.hold[n.owner];
      // Vastustajan kello käy hitaammin, jotta kruunun ehtii vielä riistää takaisin.
      this.hold[n.owner] = Math.min(need, was + dt * (n.owner === 1 ? 1 : 0.75));
      if (Math.floor(was / 5) !== Math.floor(this.hold[n.owner] / 5)) snd.sfx('tick', 0.6);
    }
    ui.chip('crown', '@kruunu', `${Math.floor(this.hold[1])}/${need}`, { color: '#ffd24a', bar: this.hold[1] / need });
    for (const f of this.lv.foes) ui.chip(`c${f.team}`, 'clock', `${Math.floor(this.hold[f.team])}/${need}`, { color: TEAMS[f.team].color, hot: this.hold[f.team] > need * 0.7 });
  }

  private judge(): void {
    const alive = (k: number) => this.nodes.some((n) => n.owner === k) || this.flights.some((f) => f.owner === k);
    if (!alive(1)) return this.finish(false, 'Viimeinenkin kylä menetettiin');
    if (this.lv.crown) {
      if (this.hold[1] >= this.lv.crown) return this.finish(true);
      if (this.lv.foes.some((f) => this.hold[f.team] >= this.lv.crown!)) return this.finish(false, 'Kruunu jäi vastustajalle');
    }
    if (!this.lv.foes.some((f) => alive(f.team))) return this.finish(true);
    if (this.lv.dusk && this.t >= this.lv.dusk) {
      // Tasatilanteessa ratkaisee väen määrä.
      const worth = (k: number) => this.nodes.reduce((s, n) => s + (n.owner === k ? 1000 + n.men : 0), 0);
      const mine = worth(1);
      const top = [...this.lv.foes].sort((a, b) => worth(b.team) - worth(a.team))[0];
      this.dusk = true;
      if (mine > worth(top.team)) this.finish(true);
      else this.finish(false, `${TEAMS[top.team].name} pitivät useampaa kylää yön tullen`);
    }
  }
  private finish(won: boolean, why = ''): void {
    const { ui, st } = this.c;
    this.over = true;
    this.from = null;
    this.drag = false;
    this.closePanel();
    st.setMood(won ? MOODS.day : MOODS.night);
    ui.title(won ? 'Huone on sinun!' : 'Hävisit huoneen', won ? '' : why, won ? 'good' : 'bad');
    for (const n of this.nodes) if (n.owner === (won ? 1 : 2)) n.folk?.play('cheer', 3);
    if (won) for (const n of this.nodes) bursts.petals(st.fx, { x: n.s.x, y: n.s.y + 0.3, z: n.s.z }, 0.6);
    const par = this.lv.par * (0.6 + 0.04 * this.nodes.length);
    const s = Math.round(this.t);
    const time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const starsN = !won ? 0 : s <= par ? 3 : s <= par * 1.7 && !this.dusk ? 2 : 1;
    const p = Math.round(par / 5) * 5;
    const o: Outcome = {
      won,
      stars: starsN,
      title: won ? (starsN === 3 ? 'Salamasota!' : this.dusk ? 'Voitit laskennassa!' : 'Huone valloitettu!') : why,
      text: won
        ? starsN === 3
          ? 'Lennosto ehti joka hyllylle ennen kuin vastustaja ehti hengähtää.'
          : `Kolme tähteä saa alle ${Math.floor(p / 60)}:${String(p % 60).padStart(2, '0')} ajalla. Valtaa korkeat paikat ensin: sieltä liidetään nopeasti minne vain.`
        : 'Vinkki: paranna yksi kylä kunnolla ja iske kahdesta kylästä samaan kohteeseen yhtä aikaa.',
      rows: [['Aika', time], ['Valloituksia', String(this.taken)]],
      score: points(won, won ? 1 - s / (this.lv.dusk ?? this.lv.par * 3) : this.taken / 20),
      hero: won ? 'tonttu' : TEAMS[this.lv.foes[0].team].folk,
    };
    this.c.end(o);
  }

  /** Testipelaaja käyttää samaa ajattelua kuin vastustajat. */
  bot(dt: number, skill = 0.6): void {
    this.botT -= dt;
    if (this.botT > 0 || this.over) return;
    this.botT = 4.6 - 2.8 * skill;
    this.think(1, skill);
    if (skill > 0.4) for (const k of this.lv.powers) if (this.ready[k] <= 0) {
      if (k === 'salama') {
        const n = this.nodes.filter((x) => x.owner > 1).sort((a, b) => b.men - a.men)[0];
        if (n && n.men > 14) this.cast('salama', n);
      } else if (k === 'kilpi') {
        const n = this.nodes.find((x) => x.owner === 1 && x.inc.reduce((s, v, i) => s + (i !== 1 ? v : 0), 0) > x.men);
        if (n) this.cast('kilpi', n);
      } else if (this.flights.some((f) => f.owner === 1)) this.tool('tuuli');
    }
  }
  private botT = 1;
  get info(): object {
    return { rage: +this.rage().toFixed(2), t: Math.round(this.t), nodes: this.nodes.map((n) => `${n.owner}${n.kind[0]}${n.lvl}:${Math.floor(n.men)}@${n.s.y.toFixed(1)}`).join(' '), flights: this.flights.length, hold: this.hold.map(Math.floor).join('/') };
  }

  dispose(): void {
    for (const f of this.flights) this.drop(f);
    for (const n of this.nodes) {
      n.main.remove();
      n.extra.forEach((r) => r.remove());
      n.base.forEach((r) => r.remove());
      n.flag.remove();
      n.folk?.remove();
    }
    this.deco.forEach((r) => r.remove());
    this.crown?.remove();
    for (const u of land.uAt.value) u.w = 0;
  }
}

const dist3 = (a: Site, b: Site): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const HYLLYT: GameDef = {
  id: 'hyllyt',
  title: 'Hyllyjen herrat',
  tagline: 'Valloita sohva, pöytä ja jokainen hylly',
  accent: '#3b7dd8',
  hero: 'tonttu',
  tune: 'hyllyt',
  how: [
    { pic: 'talo1', text: 'Huonekaluillesi nousee kyliä. Kylissä syntyy väkeä, jolla valloitat seuraavat.' },
    { pic: 'liidokki', text: 'Vedä omasta kylästä kohteeseen. Jos kohde on selkäsi takana, pidä sormi pohjassa ja käänny.' },
    { pic: 'pallo', text: 'Ylhäältä alas liidetään nopeasti, kauas ja iskuvoimalla. Ylös noustaan hitaasti, joten korkeat hyllyt ratkaisevat.' },
    { pic: 'torni1', text: 'Torni ampuu ohi lentäviä. Napauta omaa kylää, niin voit parantaa sen tai muuttaa torniksi.' },
  ],
  levels: LEVELS.map(({ name, goal }) => ({ name, goal })),
  start: (c, level) => new Realm(c, level),
};
