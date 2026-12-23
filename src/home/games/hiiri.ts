import * as THREE from 'three';
import type { P2, P3 } from '../../room/geom';
import { type Breach, WallWorks } from '../engine/breach';
import { Cones, type Gaze, conePaint } from '../engine/cones';
import type { FreeDriver } from '../engine/free';
import { Fig, bursts } from '../engine/fx';
import { Outside } from '../engine/outside';
import { Arc, Coach, dist2, lob, pickSites, seeded } from '../engine/play';
import { Cat, Puppet, Rig } from '../engine/puppet';
import { MOODS, type Touch } from '../engine/stage';
import { h, icon, pic } from '../engine/ui';
import { type Ctx, type GameDef, type Outcome, type Run, points } from '../kit';
import type { Home } from '../scan/home';

interface LevelInfo {
  name: string;
  goal: string;
  /** Lattialla kiertävät ja huonekaluilla istuvat kissat. */
  floor: number;
  perch: number;
  /** Montako herkkua pitää tuoda ja montako on esillä yhtä aikaa. */
  need: number;
  show: number;
  yarn: number;
  snow: number;
  /** Harakan yhden ryöstöretken väli (s); 0 = ei harakkaa. */
  rival: number;
  giant: boolean;
  crown: boolean;
  /** Kissojen valppaus ja kävelyvauhti. */
  wit: number;
  tip?: [string, string];
}
const LEVELS: LevelInfo[] = [
  { name: 'Ensikeikka', goal: 'Tuo neljä herkkua tonttujen ovelle', floor: 1, perch: 0, need: 4, show: 3, yarn: 2, snow: 0, rival: 0, giant: false, crown: false, wit: 0.45 },
  { name: 'Kaksi vartijaa', goal: 'Tuo viisi herkkua. Toinen kissa vahtii korkealta', floor: 1, perch: 1, need: 5, show: 3, yarn: 2, snow: 1, rival: 0, giant: false, crown: false, wit: 0.48, tip: ['Lumipallo sammuttaa kissan lyhdyn hetkeksi. Valitse se alhaalta ja napauta kissaa.', 'lumipallo'] },
  { name: 'Harakan kilpa', goal: 'Tuo viisi herkkua ennen harakkaa', floor: 1, perch: 1, need: 5, show: 3, yarn: 2, snow: 2, rival: 15, giant: false, crown: false, wit: 0.56, tip: ['Harakka varastaa samoja herkkuja! Mene lähelle tai heitä lumipallo, niin se pudottaa saaliinsa.', 'harakka'] },
  { name: 'Kolmen kissan yö', goal: 'Kuusi herkkua kolmen lyhdyn alta', floor: 2, perch: 1, need: 6, show: 3, yarn: 3, snow: 2, rival: 0, giant: false, crown: false, wit: 0.62 },
  { name: 'Jättikissan silmä', goal: 'Tuo kuusi herkkua. Kun seinä aukeaa, jähmety', floor: 1, perch: 0, need: 6, show: 3, yarn: 2, snow: 2, rival: 0, giant: true, crown: false, wit: 0.68, tip: ['Jättikissa kurkistaa seinän läpi. Pysy silloin aivan paikallasi tai piilossa huonekalun takana.', 'silma'] },
  { name: 'Suuri ryöstö', goal: 'Seitsemän aarretta ja kissakuninkaan kruunu', floor: 2, perch: 1, need: 7, show: 3, yarn: 3, snow: 3, rival: 17, giant: true, crown: true, wit: 0.78 },
];
const DUO: LevelInfo = { name: 'Varkaiden kisa', goal: 'Kumpi tuo enemmän 75 sekunnissa?', floor: 1, perch: 1, need: 99, show: 3, yarn: 2, snow: 2, rival: 0, giant: false, crown: false, wit: 0.9 };
const ROUND = 75;
const HOLD = 2;
const CAT = 0.34;

type GuardState = 'patrol' | 'look' | 'notice' | 'check' | 'play' | 'dark' | 'pounce' | 'calm';
interface Guard {
  cat: Cat;
  lamp: Rig;
  gaze: Gaze;
  perch: boolean;
  /** Istuvan kissan perussuunta. */
  base: number;
  state: GuardState;
  t: number;
  path: P2[];
  look: number;
  alert: number;
  seen: P3 | null;
  leap: Arc | null;
  seed: number;
}
interface Loot {
  kind: string;
  rig: Rig;
  home: THREE.Vector3;
  p: THREE.Vector3;
  /** room = huoneessa, fly = ilmassa, held = korissa, mine = pesässä, bird = harakalla, lost = harakan pesässä. */
  state: 'room' | 'fly' | 'held' | 'mine' | 'bird' | 'lost';
  k: number;
  hook: boolean;
  crown: boolean;
  site: number;
}
interface Flight {
  l: Loot;
  from: THREE.Vector3;
  to: () => P3;
  t: number;
  time: number;
  then: () => void;
}
interface Shot {
  kind: 'lanka' | 'lumipallo';
  rig: Rig;
  p: THREE.Vector3;
  v: THREE.Vector3;
  t: number;
  /** Maahan osunut lankakerä houkuttelee kissoja näin kauan. */
  rest: number;
}
interface Bird {
  rig: Rig;
  nest: Rig;
  at: THREE.Vector3;
  state: 'wait' | 'out' | 'peck' | 'back';
  t: number;
  arc: Arc | null;
  goal: Loot | null;
  got: Loot | null;
}
interface Giant {
  state: 'away' | 'warn' | 'watch' | 'leave';
  t: number;
  hole: Breach;
  cat: Cat;
  gaze: Gaze;
  at: P3;
  n: P3;
  open: boolean;
  move: number;
  count: number;
}

const LOOKS: Record<string, number> = { juusto: 0.21, keksi: 0.3, hillo: 0.34, kruunu: 0.5 };
const COATS = ['kissa', 'kissa2', 'kissa3'];
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Tonttujen oven paikka seinän juurella. Oven edessä on vapaata lattiaa, jolle pääsee muualta huoneesta.
 * Ahtaassa huoneessa kelpaa seinän kohta, jota pääsee lähimmäksi.
 */
export function doorway(home: Home, eye: P2, gaze: P2): { wall: number; u: number } {
  const main = home.reach(0.14);
  let best = -99;
  let at = { wall: 0, u: home.wallLength(0) / 2 };
  for (const roomy of [true, false]) {
    for (let i = 0; i < home.walls; i++)
      for (let u = roomy ? 0.35 : 0.2; u < home.wallLength(i) - (roomy ? 0.3 : 0.2); u += 0.15) {
        const p = home.wallPoint(i, u, 0, 0.25);
        const q = home.wallPoint(i, u, 0, 0.6);
        let v = Math.min(0.6, home.clearance(q.x, q.z)) * 1.5 - Math.abs(dist2(p, eye) - 1.5) * 0.5 + (gaze.x * (p.x - eye.x) + gaze.z * (p.z - eye.z) > 0 ? 0.35 : 0);
        if (roomy) {
          if (home.clearance(p.x, p.z) < 0.16 || home.clearance(q.x, q.z) < 0.2 || !main[home.cell(q.x, q.z)]) continue;
        } else {
          const c = home.nearestFree(p, 0.14);
          if (c >= 0) v -= dist2(home.at(c), p) * 8;
        }
        if (v > best) {
          best = v;
          at = { wall: i, u };
        }
      }
    if (best > -99) break;
  }
  return at;
}

class Heist implements Run {
  private readonly lv: LevelInfo;
  private readonly rnd: () => number;
  private readonly k: number;
  private readonly cones: Cones;
  private readonly guards: Guard[] = [];
  private loot: Loot[] = [];
  /** Paikat, joihin herkut ilmestyvät, ja leijuvien paikkojen saaret. */
  private readonly sites: { p: P3; isle: Rig | null }[] = [];
  private spawnT = 0;
  private made = 0;
  private flights: Flight[] = [];
  private readonly shots: Shot[] = [];
  private bird: Bird | null = null;
  private giant: Giant | null = null;
  private works: WallWorks | null = null;
  private outside: Outside | null = null;
  private readonly trees: Rig[] = [];
  private readonly door: Rig;
  private readonly crew: Puppet[] = [];
  private readonly nest: P3;
  private readonly nestN: P3;
  private readonly rounds: P2[];
  private readonly left: Record<string, number>;
  private readonly hud: { el: HTMLElement; eye: HTMLElement; ear: HTMLElement; bag: HTMLElement; state: string };
  private readonly squat: HTMLButtonElement | null = null;
  private readonly me = new THREE.Vector3();
  private readonly was = new THREE.Vector3();
  private fake: THREE.Vector3 | null = null;
  private v = 0;
  private loud = 0;
  private t = 0;
  private grace = 3.5;
  private hearts = 3;
  private bag: Loot[] = [];
  private mine = 0;
  private theirs = 0;
  private tool = '';
  private over = false;
  private caughtT = 0;
  private hits = 0;
  private coach: Coach | null = null;
  private queue: { at: number; f: () => void }[] = [];
  private waves: { p: P3; r: number; t: number }[] = [];
  private turn: 1 | 2 = 1;
  private clock = ROUND;
  private readonly scores = [0, 0];
  private swap: HTMLButtonElement | null = null;
  private full = 0;

  constructor(
    private readonly c: Ctx,
    level: number,
  ) {
    const { st, home, ui } = c;
    const base = c.duo ? DUO : LEVELS[level];
    // Kapeassa huoneessa lyhdyt yltävät joka nurkkaan, joten kissat huomaavat siellä hitaammin.
    const tight = Math.max(0.8, Math.min(1, home.floor.area / 12));
    this.lv = { ...base, wit: base.wit * (1 - c.ease * 0.8) * tight };
    const { lv } = this;
    this.rnd = seeded(level * 71 + Math.round(home.floor.area * 91) + home.platforms.length * 5 + (c.duo ? 40 : 0));
    this.k = Math.max(0.72, Math.min(1.12, Math.sqrt(home.floor.area / 11)));
    st.setHome(home, conePaint);
    st.setMood({ ...MOODS.night, dark: 0.68, sun: 0.55, env: 0.3, sunColor: '#a9bcff' });
    this.me.copy(st.eye);
    this.was.copy(st.eye);

    const at = doorway(home, st.eye, st.gaze);
    this.nest = home.wallPoint(at.wall, at.u, 0, 0.05);
    this.nestN = home.wallNormal(at.wall);
    this.door = new Rig(st.toys, 'kolo', '#ffffff', 0.62);
    this.door.pos.set(this.nest.x, 0, this.nest.z);
    this.door.yaw = Math.atan2(this.nestN.x, this.nestN.z);
    for (const [i, m] of (['tonttu', 'tytto'] as const).entries()) {
      const g = new Puppet(st.toys, m, i ? '#3f8f4f' : '#e8432f', 0.17);
      const s = i ? 0.27 : -0.27;
      g.put({ x: this.nest.x + this.nestN.x * 0.1 + this.nestN.z * s, y: 0, z: this.nest.z + this.nestN.z * 0.1 - this.nestN.x * s }, this.door.yaw);
      if (!i) g.hold('lyhty', 'R', 1.2);
      this.crew.push(g);
    }

    // Herkkujen paikat huonekaluilla ja lattialla, kaukana ovesta.
    // Pelaaja kävelee itse, joten jokaiseen paikkaan on päästävä lattialta käsivarren päähän.
    const near = (p: P3) => {
      const c = home.nearestFree(p, 0.15);
      return c < 0 || dist2(home.at(c), p) < 0.75;
    };
    const all = pickSites(home, { min: 6, max: 14, r: 0.075, gap: 0.55, floor: 5, isles: 2, ok: near }).filter((q) => q.y < 1.55);
    for (const far of [1.15, 0.9, 0.65]) {
      const list = all.filter((q) => dist2(q, this.nest) > far);
      if (list.length < 5 && far > 0.7) continue;
      for (const q of list) {
        const isle = q.kind === 'isle' ? new Rig(st.toys, 'saari', '#ffffff', 0.2) : null;
        isle?.pos.set(q.x, q.y, q.z);
        this.sites.push({ p: { x: q.x, y: q.y + (isle ? 0.015 : 0), z: q.z }, isle });
      }
      break;
    }
    if (lv.crown) {
      const top = this.sites.map((q, i) => ({ q, i })).sort((a, b) => b.q.p.y - a.q.p.y || dist2(b.q.p, this.nest) - dist2(a.q.p, this.nest))[0];
      if (top) this.place('kruunu', top.i);
    }
    for (let i = 0; i < lv.show; i++) this.spawn();

    // Avoimessa huoneessa kuuset antavat näkösuojan.
    const covers: { x: number; z: number; r: number; h: number }[] = [];
    const tall = home.platforms.filter((p) => p.kind !== 'floor' && p.y > 0.35 && p.area > 0.25).length;
    if (tall < 3) {
      const free = home.spots(home.floor, 0.2, 12, 0.55).filter((s) => home.clearance(s.x, s.z) > 0.2 && dist2(s, this.nest) > 0.9 && dist2(s, st.eye) > 0.6 && this.sites.every((l) => dist2(l.p, s) > 0.4));
      for (const s of free.slice(0, 4 - tall)) {
        const tree = new Rig(st.toys, 'kuusi', '#ffffff', 1.05);
        tree.pos.set(s.x, 0, s.z);
        tree.yaw = s.x * 9;
        this.trees.push(tree);
        covers.push({ x: s.x, z: s.z, r: 0.2, h: 1.02 });
      }
    }

    // Kissat
    this.rounds = home.spots(home.floor, 0.15, 14, 0.4).filter((s) => dist2(s, this.nest) > 0.8 && covers.every((q) => dist2(q, s) > 0.35));
    if (this.rounds.length < 2) this.rounds = home.spots(home.floor, 0.1, 10, 0.3);
    const gazes: Gaze[] = [];
    const seats = home.surfaces
      .filter((p) => p.y > 0.3 && p.y < 1.45)
      .flatMap((p) => home.spots(p, 0.1, 3, 0.2))
      .filter((s) => this.sites.every((l) => dist2(l.p, s) > 0.24 || Math.abs(l.p.y - s.y) > 0.4))
      .sort((a, b) => dist2(b, this.nest) - dist2(a, this.nest));
    for (let i = 0; i < lv.floor + lv.perch; i++) {
      const perch = i >= lv.floor;
      const cat = new Cat(st.toys, COATS[i % 3], '#ffffff', CAT);
      const far = [...this.rounds].sort((a, b) => dist2(b, st.eye) + dist2(b, this.nest) * 0.5 - dist2(a, st.eye) - dist2(a, this.nest) * 0.5);
      const s: P3 = perch ? (seats[0] ?? { ...far[1 % far.length], y: 0 }) : { ...far[(i * 3) % far.length], y: 0 };
      cat.pos.set(s.x, s.y, s.z);
      const base = Math.atan2(-s.x, -s.z) + (Math.hypot(s.x, s.z) < 0.4 ? this.rnd() * 6 : 0);
      cat.yaw = cat.face = base;
      cat.mode = perch ? 'sit' : 'walk';
      const gaze: Gaze = { p: new THREE.Vector3(s.x, s.y + 0.2, s.z), dir: base, range: (perch ? 2 : 1.8) * this.k, half: perch ? 0.42 : 0.5, on: 1, alert: 0 };
      gazes.push(gaze);
      this.guards.push({ cat, lamp: new Rig(st.toys, 'lyhty', '#ffffff', 0.27), gaze, perch, base, state: 'look', t: 0.5 + i * 0.8, path: [], look: 0, alert: 0, seen: null, leap: null, seed: i * 2.4 });
    }
    if (lv.giant) this.giant = this.makeGiant(gazes);
    this.cones = new Cones(home, gazes);
    this.cones.covers = covers;
    st.root.add(this.cones.mesh);
    if (lv.rival) this.bird = this.makeBird();

    // Mittarit: näkyvyys, ääni ja kori.
    const eye = h('u');
    const ear = h('u');
    const bag = h('div.hk-bag');
    const el = h('div.hk-stealth', pic('silma'), h('i', eye), pic('hiljaa'), h('i.ear', ear), bag);
    this.hud = { el, eye, ear, bag, state: '' };
    ui.extra.append(el);
    if (st.driver.kind === 'free') {
      const d = st.driver as unknown as FreeDriver;
      d.block = (x, z) => home.clearance(x, z) < 0.1;
      this.squat = ui.button('hk-btn.soft.small.hk-squat', icon('next'));
      this.squat.setAttribute('aria-label', 'Kyykky');
      this.squat.addEventListener('click', () => {
        d.crouch = !d.crouch;
        this.squat!.classList.toggle('low', d.crouch);
      });
      ui.extra.append(this.squat);
    }
    this.left = { lanka: lv.yarn, lumipallo: lv.snow };
    ui.setTools([...(lv.yarn ? [{ id: 'lanka', pic: 'lanka', name: 'Lankakerä' }] : []), ...(lv.snow ? [{ id: 'lumipallo', pic: 'lumipallo', name: 'Lumipallo' }] : [])]);
    ui.onTool = (id) => {
      if (!this.left[id]) {
        c.snd.sfx('deny');
        return;
      }
      this.tool = this.tool === id ? '' : id;
      ui.say(this.tool === 'lanka' ? 'Napauta paikkaa, johon kissan pitää juosta.' : this.tool ? 'Napauta kissaa tai harakkaa.' : '', 4, this.tool);
      this.status();
    };
    st.handler = { down: () => false, tap: (t) => this.tap(t) };
    ui.title(c.duo ? 'Ensimmäinen varas' : lv.name, lv.goal);
    this.status();
    if (level === 0 && !c.duo) this.teach();
    else if (lv.tip) ui.say(lv.tip[0], 7, lv.tip[1]);
  }

  // ---- Rakentaminen ----
  private place(kind: string, site: number): void {
    const { st } = this.c;
    const q = this.sites[site].p;
    const p = new THREE.Vector3(q.x, q.y, q.z);
    this.loot.push({ kind, rig: new Rig(st.toys, kind, '#ffffff', LOOKS[kind]), home: p.clone(), p, state: 'room', k: 0, hook: false, crown: kind === 'kruunu', site });
    if (this.t > 0) {
      st.fx.burst({ n: 14, at: { x: q.x, y: q.y + 0.06, z: q.z }, speed: 0.35, spread: 1, fig: Fig.Star, color: '#ffe08a', size: 0.03, life: 0.8, drag: 2 });
      this.c.snd.sfx('grow', 0.5, 1.3);
    }
  }
  /** Uusi herkku ilmestyy vapaaseen paikkaan, mieluiten kauas pelaajasta ja ovesta. */
  private spawn(): void {
    const kinds = ['juusto', 'keksi', 'hillo'];
    const used = new Set(this.loot.filter((l) => l.state !== 'mine' && l.state !== 'lost').map((l) => l.site));
    let best = -1;
    let bv = -9;
    this.sites.forEach((q, i) => {
      if (used.has(i)) return;
      const v = Math.min(2.4, dist2(q.p, this.nest)) * 0.5 + Math.min(2, dist2(q.p, this.me)) * 0.4 + this.rnd() * 1.1 + (q.p.y > 0.2 ? 0.25 : 0);
      if (v > bv) {
        bv = v;
        best = i;
      }
    });
    if (best >= 0) this.place(kinds[this.made++ % 3], best);
  }
  private makeBird(): Bird {
    const { home, st } = this.c;
    // Harakan saari leijuu kaukana ovesta, seinien vieressä.
    let at = new THREE.Vector3(0, 1.5, 0);
    let best = -1;
    for (let i = 0; i < home.walls; i++) for (const f of [0.12, 0.5, 0.88]) {
      const p = home.wallPoint(i, home.wallLength(i) * f, 0, 0.42);
      const y = Math.min(home.height - 0.6, 1.5);
      if (!home.inside(p) || home.isSolid(p.x, y, p.z) || home.isSolid(p.x, y - 0.2, p.z)) continue;
      const d = dist2(p, this.nest);
      if (d > best) {
        best = d;
        at = new THREE.Vector3(p.x, y, p.z);
      }
    }
    const nest = new Rig(st.toys, 'saari', '#ffffff', 0.3);
    nest.pos.copy(at);
    const rig = new Rig(st.toys, 'harakka', '#ffffff', 0.3);
    rig.pos.copy(at);
    return { rig, nest, at, state: 'wait', t: 9, arc: null, goal: null, got: null };
  }
  private makeGiant(gazes: Gaze[]): Giant {
    const { home, st } = this.c;
    this.works = new WallWorks(home, st.toys, st.fx);
    this.outside = new Outside(home, st.toys);
    st.root.add(this.outside.group);
    const W = 1.05;
    const H = 0.86;
    // Aukko avautuu kohtaan, jonka edessä ei ole televisiota tai kaappia; sohvan yli kissa näkee hyvin.
    let best = -99;
    let at = { wall: 0, u: home.wallLength(0) / 2 };
    let v0 = 0.7;
    for (let i = 0; i < home.walls; i++)
      for (let u = 0.7; u < home.wallLength(i) - 0.7; u += 0.2)
        for (const low of [0.65, 0.85, 1.05, 1.25]) {
          if (low + H > home.height - 0.12) continue;
          let v = -Math.abs(u - home.wallLength(i) / 2) * 0.1 + Math.min(2.4, dist2(home.wallPoint(i, u, 0), this.nest)) * 0.35 - (low - 0.65) * 0.9;
          for (const y of [0.08, 0.4, 0.75]) for (const s of [-0.45, 0, 0.45]) if (!home.los(home.wallPoint(i, u + s, low + y, 1.1), home.wallPoint(i, u + s, low + y, 0.02), 0.03)) v -= 0.8;
          if (v > best) {
            best = v;
            at = { wall: i, u };
            v0 = low;
          }
        }
    const n = home.wallNormal(at.wall);
    const p = home.wallPoint(at.wall, at.u, v0 + H * 0.5, 0.06);
    const gaze: Gaze = { p: new THREE.Vector3(p.x, p.y, p.z), dir: Math.atan2(n.x, n.z), range: 7, half: 1.22, on: 0, alert: 0, haze: 0.3 };
    gazes.push(gaze);
    const cat = new Cat(st.toys, 'kissa3', '#ffffff', 2.5);
    cat.mode = 'sit';
    cat.yaw = cat.face = gaze.dir;
    cat.visible = false;
    cat.write();
    return { state: 'away', t: 11, hole: this.works.plan(at.wall, at.u, v0, W, H), cat, gaze, at: p, n, open: false, move: 0, count: 0 };
  }

  // ---- Ohjaus ----
  private get reach(): number {
    return this.c.st.driver.kind === 'xr' || this.fake ? 0.72 : 0.9;
  }
  private tap(t: Touch): void {
    if (this.over || this.swap) return;
    const { st, home, snd, ui } = this.c;
    const o = t.ray.o;
    const d = t.ray.d;
    /** Säteen etäisyys pisteestä. */
    const off = (p: P3): { d: number; s: number } => {
      const s = (p.x - o.x) * d.x + (p.y - o.y) * d.y + (p.z - o.z) * d.z;
      return { d: Math.hypot(o.x + d.x * s - p.x, o.y + d.y * s - p.y, o.z + d.z * s - p.z), s };
    };
    if (this.tool) {
      const hit = home.cast(o, d, 7);
      let goal: P3 | null = hit?.point ?? null;
      if (this.tool === 'lumipallo') {
        let near = 0.24;
        for (const p of [...this.guards.map((g) => ({ x: g.cat.pos.x, y: g.cat.pos.y + 0.17, z: g.cat.pos.z })), ...(this.bird ? [this.bird.rig.pos] : [])]) {
          const q = off(p);
          if (q.s > 0 && q.d < near) {
            near = q.d;
            goal = { x: p.x, y: p.y, z: p.z };
          }
        }
      }
      if (goal) this.toss(this.tool as Shot['kind'], goal);
      return;
    }
    // Herkun napautus: tonttu kurottaa sen koriin kauempaa, mutta hitaammin.
    let pick: Loot | null = null;
    let near = 0.17;
    for (const l of this.loot) if (l.state === 'room') {
      const q = off({ x: l.p.x, y: l.p.y + 0.05, z: l.p.z });
      if (q.s > 0 && q.d < near) {
        near = q.d;
        pick = l;
      }
    }
    if (!pick) return;
    if (pick.p.distanceTo(st.eye) > this.reach + 0.5) {
      snd.sfx('deny');
      ui.say('Mene lähemmäs.', 2, pick.kind);
      return;
    }
    pick.hook = true;
    snd.sfx('pick');
  }
  private toss(kind: Shot['kind'], goal: P3): void {
    const { st, snd } = this.c;
    this.left[kind]--;
    this.tool = '';
    const from = st.eye.clone().addScaledVector(st.gaze, 0.25);
    from.y -= 0.12;
    const l = from.distanceTo(new THREE.Vector3(goal.x, goal.y, goal.z));
    const time = Math.max(0.28, l / (kind === 'lanka' ? 3.6 : 6));
    const rig = new Rig(st.toys, kind, '#ffffff', kind === 'lanka' ? 0.3 : 0.2);
    this.shots.push({ kind, rig, p: from.clone(), v: lob(from, { x: goal.x, y: goal.y + (kind === 'lanka' ? 0.05 : 0), z: goal.z }, time, 5), t: 0, rest: 0 });
    snd.sfx('throw');
    this.c.ui.say('');
    this.status();
  }

  // ---- Pelin kulku ----
  update(dt: number): void {
    const { st, snd } = this.c;
    if (dt > 0) {
      this.t += dt;
      for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].at <= this.t) this.queue.splice(i, 1)[0].f();
      this.track(dt);
      const live = !this.over && !this.swap;
      if (live) {
        this.grace = Math.max(0, this.grace - dt);
        this.caughtT = Math.max(0, this.caughtT - dt);
        this.pickUp(dt);
        this.watch(dt);
        if (this.giant) this.giantStep(this.giant, dt);
        if (this.bird) this.birdStep(this.bird, dt);
        this.pulse(dt);
        if (this.c.duo) {
          this.clock -= dt;
          if (this.clock <= 0) this.endRound();
        }
      }
      for (const g of this.guards) this.guardStep(g, dt, live);
      this.fly(dt);
      this.works?.update(dt);
      this.outside?.update(this.t);
      this.draw(dt);
      this.coach?.update(dt);
    }
    this.cones.update(this.t, Math.max(0.12, this.me.y));
    const a = Math.max(0, ...this.guards.map((g) => g.alert), this.giant?.state === 'watch' ? 0.7 : 0);
    snd.heat = 0.25 + a * 0.6;
    st.speed = 1;
  }
  private track(dt: number): void {
    this.me.copy(this.fake ?? this.c.st.eye);
    const v = Math.hypot(this.me.x - this.was.x, this.me.z - this.was.z) / dt;
    this.was.copy(this.me);
    // Paikannuksen hyppäys ei ole askel.
    if (v < 4) this.v += (v - this.v) * (1 - Math.exp(-dt * 5));
    const quiet = 0.85 - 0.1 * this.bag.length;
    if (this.v > quiet && !this.over && !this.swap) this.loud += dt;
    else this.loud = Math.max(0, this.loud - dt * 1.5);
    if (this.loud > 0.3) {
      this.loud = -0.45;
      const R = Math.min(2.7, 1.3 + (this.v - quiet) * 1.6) * this.k;
      this.noise({ x: this.me.x, y: 0, z: this.me.z }, R);
      this.c.snd.sfx('step', 1, 0.7);
    }
  }
  /** Ääni kantaa säteen R päähän; kissat tulevat katsomaan. */
  private noise(p: P3, R: number): void {
    this.waves.push({ p: { x: p.x, y: this.c.home.heightAt(p.x, p.z, p.y + 0.1) + 0.015, z: p.z }, r: R, t: 0 });
    if (this.grace > 0) return;
    for (const g of this.guards) if (dist2(g.cat.pos, p) < R && (g.state === 'patrol' || g.state === 'look' || g.state === 'calm')) this.send(g, p);
  }
  private send(g: Guard, p: P3): void {
    g.seen = { x: p.x, y: p.y, z: p.z };
    g.t = 0;
    if (g.perch) {
      g.state = 'notice';
      g.t = -1.6;
    } else {
      g.state = 'check';
      g.path = this.c.home.path(g.cat.pos, p, 0.1)?.slice(1) ?? [];
    }
    this.c.snd.sfx('meow', 0.6, 1.1);
  }
  private get safe(): boolean {
    return dist2(this.me, this.nest) < 0.64;
  }

  private pickUp(dt: number): void {
    const { st, snd, ui } = this.c;
    this.full = Math.max(0, this.full - dt);
    for (const l of this.loot) {
      if (l.state !== 'room') continue;
      const d = Math.hypot(l.p.x - this.me.x, l.p.y + 0.05 - this.me.y, l.p.z - this.me.z);
      if (l.hook && d > this.reach + 0.65) l.hook = false;
      const on = this.caughtT <= 0 && (d < this.reach || l.hook);
      if (on && this.bag.length >= HOLD) {
        if (this.full <= 0) ui.say('Kori on täynnä. Vie saalis tonttujen ovelle.', 3, 'kolo');
        this.full = 4;
        l.hook = false;
        l.k = 0;
        continue;
      }
      const was = l.k;
      l.k = on ? l.k + dt / (l.hook && d >= this.reach ? 1.5 : l.crown ? 1.2 : 0.7) : Math.max(0, l.k - dt * 3);
      if (on && !was) snd.sfx('tick');
      if (l.k >= 1) {
        l.k = 0;
        l.hook = false;
        this.bag.push(l);
        const from = l.p.clone();
        this.send2(l, from, () => ({ x: st.eye.x + st.gaze.x * 0.22, y: st.eye.y - 0.16, z: st.eye.z + st.gaze.z * 0.22 }), 0.42, 'held', () => this.status());
        snd.sfx('gem', 0.9, 1 + this.bag.length * 0.1);
        st.fx.burst({ n: 12, at: from, speed: 0.4, spread: 1, fig: Fig.Star, color: '#ffe08a', size: 0.03, life: 0.6, drag: 2 });
        this.status();
      }
    }
    if (this.loot.filter((l) => l.state === 'room' && !l.crown).length < this.lv.show) {
      this.spawnT += dt;
      if (this.spawnT > 1.6) {
        this.spawnT = 0;
        this.spawn();
      }
    }
    // Pesällä kori tyhjenee yksi kerrallaan.
    if (this.bag.length && this.safe) {
      const list = this.bag;
      this.bag = [];
      list.forEach((l, i) => {
        l.state = 'fly';
        this.queue.push({ at: this.t + i * 0.24, f: () => this.send2(l, new THREE.Vector3(st.eye.x + st.gaze.x * 0.2, st.eye.y - 0.2, st.eye.z + st.gaze.z * 0.2), () => ({ x: this.nest.x + this.nestN.x * 0.05, y: 0.08, z: this.nest.z + this.nestN.z * 0.05 }), 0.5, 'mine', () => this.deliver(l)) });
      });
      this.crew.forEach((g) => g.play('cheer'));
      this.status();
    }
  }
  private send2(l: Loot, from: THREE.Vector3, to: () => P3, time: number, state: Loot['state'], then: () => void): void {
    l.state = 'fly';
    this.flights.push({ l, from, to, t: 0, time, then: () => {
      l.state = state;
      then();
    } });
  }
  private deliver(l: Loot): void {
    const { st, snd, ui } = this.c;
    this.mine++;
    snd.sfx('coin', 1, 1 + this.mine * 0.05);
    ui.pop({ x: this.nest.x, y: 0.42, z: this.nest.z }, l.crown ? 'Kruunu!' : '+1', 'gold');
    bursts.magic(st.fx, { x: this.nest.x + this.nestN.x * 0.06, y: 0.15, z: this.nest.z + this.nestN.z * 0.06 }, '#ffc34a', 0.7);
    this.status();
    if (this.c.duo) return;
    const crown = !this.lv.crown || this.loot.some((q) => q.crown && q.state === 'mine');
    if (this.mine >= this.lv.need && crown) this.finish(true);
    else if (this.mine === this.lv.need && !crown) ui.say('Enää kruunu puuttuu!', 4, 'kruunu');
  }

  // ---- Kissat ----
  private watch(dt: number): void {
    let max = 0;
    for (const g of this.guards) {
      if (g.state === 'pounce' || g.state === 'dark') {
        g.alert = 0;
        continue;
      }
      const s = this.safe || this.grace > 0 ? 0 : this.cones.sees(g.gaze, this.me);
      if (s > 0) {
        g.alert += dt * (0.26 + 0.85 * s) * this.lv.wit * (0.76 + 0.08 * this.hearts) * (this.v > 0.7 ? 1.25 : 1);
        g.seen = { x: this.me.x, y: this.me.y, z: this.me.z };
        if (g.alert > 0.36 && g.state !== 'notice' && g.state !== 'play') {
          g.state = 'notice';
          g.t = 0;
          this.c.snd.sfx('meow', 0.8, 0.9);
        }
        if (g.alert >= 1) {
          this.caught(g);
          return;
        }
      } else g.alert = Math.max(0, g.alert - dt * 0.55);
      max = Math.max(max, g.alert);
    }
    this.c.ui.edge(max > 0.15 ? max * 0.9 : 0, '#ff5a2e');
    this.meters(max);
    this.fear = max;
  }
  /** Sydän hakkaa sitä kiivaammin, mitä lähempänä kiinni jääminen on: vaaran huomaa mittaria katsomatta. */
  private pulse(dt: number): void {
    this.beat -= dt;
    if (this.fear < 0.1 || this.grace > 0) this.beat = 0;
    else if (this.beat <= 0) {
      this.beat = 0.95 - 0.55 * this.fear;
      this.c.snd.sfx('heart', 0.5 + 0.5 * this.fear);
    }
  }
  private fear = 0;
  private beat = 0;
  private caught(g: Guard | null): void {
    const { st, snd, ui } = this.c;
    this.hits++;
    this.log.push(g ? `${g.perch ? 'P' : 'F'}${dist2(g.cat.pos, this.me).toFixed(1)}@${this.t.toFixed(0)}` : `J@${this.t.toFixed(0)}`);
    if (!this.c.duo) this.hearts--;
    this.caughtT = 2.2;
    this.grace = 4.2;
    snd.sfx('hiss');
    snd.sfx('lost', 0.8);
    ui.flash('#ff3a2a');
    ui.edge(0);
    st.shake = Math.max(st.shake, 0.3);
    if (g) {
      const to = new THREE.Vector3(this.me.x, 0, this.me.z);
      const back = new THREE.Vector3(g.cat.pos.x - to.x, 0, g.cat.pos.z - to.z).normalize().multiplyScalar(0.5);
      to.add(back);
      to.y = this.c.home.heightAt(to.x, to.z, 0.9);
      g.state = 'pounce';
      g.t = 0;
      g.leap = new Arc(g.cat.pos.clone(), to, this.c.home, 0.25);
    }
    // Saalis palaa sinne, mistä se otettiin.
    const list = this.bag;
    this.bag = [];
    for (const l of list) {
      const from = new THREE.Vector3(this.me.x, this.me.y - 0.3, this.me.z);
      this.send2(l, from, () => l.home, 0.9, 'room', () => l.p.copy(l.home));
    }
    for (const q of this.guards) if (q !== g) {
      q.alert = 0;
      q.state = 'calm';
      q.t = 0;
    }
    this.status();
    this.meters(0);
    if (this.hearts <= 0) this.finish(false, 'Kissat saivat sinut kiinni kolmesti.');
    else ui.title('Kiinni jäit!', list.length ? 'Saalis palasi paikoilleen' : this.c.duo ? 'Jatka matkaa' : `Sydämiä jäljellä ${this.hearts}`, 'bad');
  }
  private guardStep(g: Guard, dt: number, live: boolean): void {
    const { snd } = this.c;
    const { cat } = g;
    g.t += dt;
    let want = 0;
    let speed = 0;
    let light = 1;
    const face = (p: P2) => Math.atan2(p.x - cat.pos.x, p.z - cat.pos.z);
    const step = (v: number): boolean => {
      const n = g.path[0];
      if (!n) return true;
      const d = dist2(cat.pos, n);
      if (d < 0.05) {
        g.path.shift();
        return !g.path.length;
      }
      cat.face = face(n);
      // Käännös ensin, sitten liikkeelle.
      const off = Math.abs(wrap(cat.face - cat.yaw));
      speed = v * Math.max(0, 1 - off * 0.9);
      const m = Math.min(d, speed * dt);
      cat.pos.x += ((n.x - cat.pos.x) / d) * m;
      cat.pos.z += ((n.z - cat.pos.z) / d) * m;
      return false;
    };
    if (!g.perch) cat.pos.y += (0 - cat.pos.y) * Math.min(1, dt * 6);
    switch (g.state) {
      case 'patrol':
        cat.mode = 'walk';
        want = 0.42 * Math.sin(this.t * 1.1 + g.seed);
        if (step(0.42 * this.k * (0.8 + 0.3 * this.lv.wit) * (1 + 0.035 * this.mine))) {
          g.state = 'look';
          g.t = 0;
          g.path = [];
        }
        break;
      case 'look':
        // Istuva kissa kääntää katsettaan kuin majakka; kiertävä pysähtyy hetkeksi.
        if (g.perch) {
          cat.mode = 'sit';
          const a = Math.sin(this.t * 0.62 + g.seed);
          cat.face = g.base + a * 0.6;
          want = a * 0.4;
        } else {
          cat.mode = g.t > 0.4 ? 'sit' : 'walk';
          want = 0.8 * Math.sin(g.t * 2.1);
          if (g.t > 2.1) this.walk(g);
        }
        break;
      case 'notice':
        cat.mode = g.perch ? 'sit' : 'crouch';
        if (g.seen) {
          cat.face = face(g.seen);
          want = Math.max(-0.7, Math.min(0.7, wrap(cat.face - cat.yaw)));
        }
        if (g.alert < 0.08 && g.t > 1.1) {
          if (g.perch || !g.seen) {
            g.state = 'look';
            g.t = 0;
          } else this.send(g, g.seen);
        }
        break;
      case 'check':
        cat.mode = 'walk';
        if (step(0.72 * this.k) || g.t > 7) {
          cat.mode = 'sit';
          want = 0.9 * Math.sin(g.t * 2.4);
          if (g.path.length) g.path = [];
          if (g.t > 7 || (g.seen && g.t > 2.4 && dist2(cat.pos, g.seen) < 0.5)) {
            g.state = 'look';
            g.t = 0.8;
          }
        }
        break;
      case 'play': {
        const y = this.shots.find((s) => s.kind === 'lanka' && s.rest > 0);
        if (!y) {
          g.state = 'look';
          g.t = 0;
          break;
        }
        if (g.perch) {
          cat.face = face(y.p);
          want = Math.max(-0.8, Math.min(0.8, wrap(cat.face - cat.yaw)));
        } else if (dist2(cat.pos, y.p) > 0.24 && !step(0.85 * this.k)) light = 0.9;
        else {
          cat.face = face(y.p);
          cat.mode = Math.sin(g.t * 3) > 0.2 ? 'crouch' : 'pounce';
          light = 0;
          if (Math.random() < dt * 2.2) {
            y.v.set((Math.random() - 0.5) * 0.7, 0.5, (Math.random() - 0.5) * 0.7);
            y.t = 0;
            snd.sfx('purr', 0.5);
          }
        }
        break;
      }
      case 'dark':
        light = 0;
        cat.mode = g.perch ? 'sit' : 'crouch';
        want = 0.5 * Math.sin(g.t * 13) * Math.max(0, 1 - g.t);
        if (g.t > 6.5) {
          g.state = 'look';
          g.t = 0;
          snd.sfx('tick');
        }
        break;
      case 'pounce':
        if (g.leap) {
          const k = Math.min(1, g.t / 0.42);
          g.leap.at(k, cat.pos);
          const d = g.leap.dir(k);
          cat.face = cat.yaw = Math.atan2(d.x, d.z);
          cat.mode = k < 1 ? 'pounce' : 'crouch';
          cat.mood = 1;
        }
        if (g.t > 2.2) {
          g.state = 'calm';
          g.t = 0;
          g.leap = null;
          g.alert = 0;
        }
        break;
      case 'calm':
        cat.mood = Math.max(0, cat.mood - dt);
        light = 0.45;
        if (g.perch) {
          const s = this.seat.get(g);
          if (s && cat.pos.distanceTo(s) > 0.05) {
            cat.mode = 'pounce';
            cat.face = face(s);
            cat.pos.lerp(s, 1 - Math.exp(-dt * 6));
          } else cat.mode = 'sit';
        } else {
          cat.mode = 'walk';
          if (!g.path.length) this.walk(g, true);
          g.state = 'calm';
          step(0.6 * this.k);
        }
        if (g.t > 2) {
          g.state = g.perch ? 'look' : 'patrol';
          g.t = 0;
        }
        break;
    }
    if (!live && g.state !== 'pounce') light *= this.over ? 0.35 : 0;
    if (g.perch && !this.seat.has(g)) this.seat.set(g, cat.pos.clone());
    cat.speed = speed;
    g.look += (want - g.look) * (1 - Math.exp(-dt * 4.5));
    cat.headYaw = g.look;
    cat.headPitch = g.perch ? 0.22 : 0.05;
    cat.mood += ((g.alert > 0.3 ? 0.8 : 0) - cat.mood) * Math.min(1, dt * 3);
    cat.turn = g.state === 'notice' ? 5 : 3.2;
    cat.update(dt);
    const e = cat.eyes();
    const dir = cat.yaw + g.look;
    g.gaze.dir = dir;
    g.gaze.on += (light - g.gaze.on) * (1 - Math.exp(-dt * 9));
    g.gaze.alert += (Math.min(1, g.alert * 1.25) - g.gaze.alert) * (1 - Math.exp(-dt * 10));
    g.gaze.p.set(e.x + Math.sin(dir) * 0.02, Math.max(0.1, e.y - 0.05), e.z + Math.cos(dir) * 0.02);
    g.lamp.pos.set(g.gaze.p.x, g.gaze.p.y - 0.085, g.gaze.p.z);
    g.lamp.yaw = dir;
    g.lamp.roll = 0.12 * Math.sin(this.t * 4 + g.seed) * Math.min(1, speed * 3);
    g.lamp.write();
  }
  private readonly log: string[] = [];
  private readonly seat = new Map<Guard, THREE.Vector3>();
  /** Seuraava vartiokierroksen paikka; kissat pysyvät mielellään herkkujen lähellä. */
  private walk(g: Guard, keep = false): void {
    const { home } = this.c;
    const goods = this.loot.filter((l) => l.state === 'room');
    let best: P2[] | null = null;
    let bv = -99;
    for (let i = 0; i < 7; i++) {
      const p = this.rounds[Math.floor(Math.random() * this.rounds.length)];
      if (!p || dist2(p, g.cat.pos) < 0.7) continue;
      const other = this.guards.some((q) => q !== g && !q.perch && q.path.length > 0 && dist2(q.path[q.path.length - 1], p) < 0.8);
      const v = -Math.min(9, ...goods.map((l) => dist2(l.home, p))) * 0.25 + Math.random() * 1.2 - (other ? 1 : 0);
      if (v <= bv) continue;
      const path = home.path(g.cat.pos, p, 0.1);
      if (!path || path.length < 2) continue;
      // Reilu kissa ei kävele suoraan pelaajan syliin.
      if (path.some((q, k) => k > 0 && segDist(this.me, path[k - 1], q) < 0.75) && i < 6) continue;
      if (this.cones.covers.some((c) => path.some((q, k) => k > 0 && segDist(c, path[k - 1], q) < c.r + 0.06))) continue;
      best = path.slice(1);
      bv = v;
    }
    g.path = best ?? [];
    if (!keep) g.state = 'patrol';
    g.t = 0;
  }

  // ---- Jättikissa ----
  private giantStep(b: Giant, dt: number): void {
    const { st, snd, ui } = this.c;
    b.t -= dt;
    const up = b.state === 'watch' ? 1 : 0;
    const eye = b.gaze;
    if (b.state === 'away') {
      eye.on = 0;
      if (b.t <= 0) {
        b.state = 'warn';
        b.t = 3;
        b.count++;
        ui.title('Jättikissa!', 'Jähmety, kun silmät syttyvät', 'bad');
        snd.sfx('thunder', 0.8, 0.8);
      }
    } else if (b.state === 'warn') {
      const k = 1 - b.t / 3;
      st.shake = Math.max(st.shake, 0.1 + 0.12 * Math.abs(Math.sin(this.t * 5)));
      if (!b.open) {
        this.works!.crack(b.hole, 0.15 + 0.85 * k);
        snd.creak(k);
        if (k > 0.62 && this.works!.open(b.hole, Math.ceil(dt * 170))) {
          b.open = true;
          snd.creak(0);
          snd.sfx('crash');
          st.shake = 0.5;
          bursts.dust(st.fx, b.at, 2.4);
          bursts.snow(st.fx, b.at, 2);
        }
      }
      if (b.t <= 0) {
        b.state = 'watch';
        b.t = 4.4;
        b.move = 0;
        snd.sfx('meow', 1, 0.35);
        snd.sfx('warn');
      }
    } else if (b.state === 'watch') {
      eye.on = Math.min(1, eye.on + dt * 5);
      const seen = !this.safe && this.grace <= 0 && this.cones.sees(eye, this.me) > 0;
      if (seen && this.v > 0.3 && b.t < 3.7) b.move += dt * (this.v > 0.6 ? 2 : 1);
      else b.move = Math.max(0, b.move - dt);
      eye.alert = Math.min(1, b.move / 0.4);
      this.fear = Math.max(this.fear, seen ? 0.3 + eye.alert * 0.7 : 0.15);
      ui.edge(seen ? 0.35 + eye.alert * 0.6 : 0.12, seen ? '#ffd84a' : '#59d98a');
      if (b.move > 0.4) {
        this.caught(null);
        b.state = 'leave';
        b.t = 1.4;
      } else if (b.t <= 0) {
        b.state = 'leave';
        b.t = 1.4;
        snd.sfx('purr', 1, 0.5);
        ui.edge(0);
      }
    } else {
      eye.on = Math.max(0, eye.on - dt * 3);
      eye.alert = 0;
      if (b.t <= 0) {
        b.state = 'away';
        b.t = 13 + this.rnd() * 6;
      }
    }
    // Kissan pää nousee aukkoon.
    this.rise += (up - this.rise) * (1 - Math.exp(-dt * (up ? 5 : 3)));
    if (b.state === 'warn' && b.t < 0.7) this.rise = Math.max(this.rise, 0.45 * (1 - b.t / 0.7));
    const { cat } = b;
    cat.visible = this.rise > 0.02;
    const S = cat.size;
    cat.headYaw = Math.max(-0.5, Math.min(0.5, wrap(Math.atan2(this.me.x - b.at.x, this.me.z - b.at.z) - eye.dir))) * 0.7;
    cat.mode = 'sit';
    cat.update(dt);
    const e = cat.eyes();
    const back = 0.24 + (1 - this.rise) * 0.5;
    // Asetetaan silmät aukon keskelle, runko jää seinän taakse.
    cat.pos.x += b.at.x - b.n.x * back - e.x;
    cat.pos.z += b.at.z - b.n.z * back - e.z;
    cat.pos.y += b.at.y + 0.02 - (1 - this.rise) * S * 0.45 - e.y;
    cat.write();
  }
  private rise = 0;

  // ---- Harakka ----
  private birdStep(b: Bird, dt: number): void {
    const { st, snd, ui, home } = this.c;
    b.t -= dt;
    const { rig } = b;
    const start = (to: THREE.Vector3, v: number) => {
      b.arc = new Arc(rig.pos.clone(), to, home, 0.3);
      b.t = b.arc.len / v;
      this.birdT = b.t;
    };
    const flap = b.state === 'out' || b.state === 'back';
    if (flap && b.arc) {
      const k = 1 - Math.max(0, b.t) / this.birdT;
      b.arc.at(k, rig.pos);
      const d = b.arc.dir(k);
      rig.yaw = Math.atan2(d.x, d.z);
      rig.pitch = Math.max(-0.5, Math.min(0.5, -d.y * 0.4));
    } else rig.pitch = 0;
    const l = rig.joint('wingL');
    const r = rig.joint('wingR');
    const w = flap ? Math.sin(this.t * 21) * 0.95 : -1.25 + 0.03 * Math.sin(this.t * 2);
    if (l && r) {
      l.rot.z = w;
      r.rot.z = -w;
    }
    const tail = rig.joint('tail');
    if (tail) tail.rot.x = flap ? 0.1 : 0.25 * Math.max(0, Math.sin(this.t * 5));
    if (b.state === 'wait') {
      rig.pos.y = b.at.y + 0.012 + 0.012 * Math.sin(this.t * 1.4);
      if (b.t <= 0) {
        const free = this.loot.filter((q) => q.state === 'room' && !q.crown && dist2(q.p, this.me) > 1);
        free.sort((p, q) => dist2(p.p, b.at) - dist2(q.p, b.at));
        b.goal = free[Math.floor(this.rnd() * Math.min(3, free.length))] ?? null;
        if (b.goal) {
          b.state = 'out';
          start(b.goal.p.clone().setY(b.goal.p.y + 0.06), 1.1);
          snd.sfx('caw');
        } else b.t = 2;
      }
    } else if (b.state === 'out' && b.t <= 0) {
      b.state = 'peck';
      b.t = 1.7;
    } else if (b.state === 'peck') {
      const body = rig.joint('body');
      if (body) body.rot.x = 0.5 * Math.max(0, Math.sin(this.t * 14));
      if (b.goal?.state !== 'room' || dist2(this.me, rig.pos) < 0.7) this.shoo(b);
      else if (b.t <= 0) {
        if (body) body.rot.x = 0;
        b.got = b.goal;
        b.got.state = 'bird';
        b.state = 'back';
        start(b.at.clone(), 0.95);
        snd.sfx('caw', 0.8, 1.2);
      }
    } else if (b.state === 'back' && b.t <= 0) {
      b.state = 'wait';
      b.t = this.lv.rival * (0.75 + this.rnd() * 0.5);
      if (b.got) {
        b.got.state = 'lost';
        this.theirs++;
        const a = this.theirs * 2.1;
        b.got.p.set(b.at.x + Math.sin(a) * 0.085, b.at.y + 0.02, b.at.z + Math.cos(a) * 0.085);
        b.got = null;
        ui.pop({ x: b.at.x, y: b.at.y + 0.25, z: b.at.z }, '+1', 'bad');
        snd.sfx('lost', 0.5, 1.3);
        this.status();
        if (this.theirs >= this.lv.need) this.finish(false, 'Harakka ehti viedä herkut ensin.');
      }
    }
    if (b.got) b.got.p.set(rig.pos.x, rig.pos.y - 0.07, rig.pos.z);
    rig.write();
    b.nest.pos.y = b.at.y + 0.012 * Math.sin(this.t * 1.4);
    b.nest.write();
    if (flap && Math.random() < dt * 5) st.fx.burst({ n: 1, at: rig.pos, spread: 0.1, fig: Fig.Petal, color: '#e8ecf6', size: 0.02, life: 1.2, gravity: 0.3, drag: 2 });
  }
  private birdT = 1;
  private shoo(b: Bird): void {
    const { snd, home, ui } = this.c;
    snd.sfx('caw', 1, 0.8);
    if (b.got) {
      const l = b.got;
      b.got = null;
      const from = b.rig.pos.clone();
      this.send2(l, from, () => l.home, 0.6, 'room', () => l.p.copy(l.home));
      ui.pop(from, 'Pudotti!', 'gold');
    }
    b.goal = null;
    b.state = 'back';
    b.arc = new Arc(b.rig.pos.clone(), b.at.clone(), home, 0.4);
    b.t = this.birdT = b.arc.len / 1.7;
  }

  // ---- Heitot ja lentävät esineet ----
  private fly(dt: number): void {
    const { st, home, snd, ui } = this.c;
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.time);
      const to = f.to();
      const e = k * k * (3 - 2 * k);
      f.l.p.set(f.from.x + (to.x - f.from.x) * e, f.from.y + (to.y - f.from.y) * e + Math.sin(k * Math.PI) * 0.16, f.from.z + (to.z - f.from.z) * e);
      if (k >= 1) {
        this.flights.splice(i, 1);
        f.then();
      }
    }
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.t += dt;
      s.v.y -= 5 * dt;
      const d = s.v.length() || 1;
      const hit = home.cast(s.p, { x: s.v.x / d, y: s.v.y / d, z: s.v.z / d }, d * dt + 0.03);
      let gone = false;
      if (s.kind === 'lumipallo') {
        const g = this.guards.find((q) => Math.hypot(q.cat.pos.x - s.p.x, q.cat.pos.y + 0.17 - s.p.y, q.cat.pos.z - s.p.z) < 0.22);
        const b = this.bird;
        if (g) {
          gone = true;
          bursts.snow(st.fx, s.p, 1);
          snd.sfx('snow');
          snd.sfx('hiss', 0.5, 1.3);
          g.state = 'dark';
          g.t = 0;
          g.alert = 0;
          ui.pop({ x: s.p.x, y: s.p.y + 0.15, z: s.p.z }, 'Lyhty sammui', 'gold');
        } else if (b && b.state !== 'wait' && b.rig.pos.distanceTo(s.p) < 0.24) {
          gone = true;
          bursts.snow(st.fx, s.p, 1);
          bursts.petals(st.fx, b.rig.pos, 0.8);
          snd.sfx('snow');
          this.shoo(b);
        } else if (hit) {
          gone = true;
          bursts.snow(st.fx, hit.point, 0.8);
          snd.sfx('snow');
          this.noise({ x: hit.point.x, y: hit.point.y, z: hit.point.z }, 1.7 * this.k);
        }
      } else if (hit) {
        const n = hit.normal;
        const dot = s.v.x * n.x + s.v.y * n.y + s.v.z * n.z;
        s.v.x -= 1.45 * dot * n.x;
        s.v.y -= 1.45 * dot * n.y;
        s.v.z -= 1.45 * dot * n.z;
        s.v.multiplyScalar(0.6);
        if (n.y > 0.5 && !s.rest) {
          s.rest = 0.01;
          snd.sfx('thud', 0.5, 1.4);
          for (const g of this.guards) {
            const far = dist2(g.cat.pos, s.p);
            if (g.state === 'pounce' || g.state === 'dark' || far > 3.4 * this.k) continue;
            g.state = 'play';
            g.t = 0;
            g.alert *= 0.4;
            g.path = g.perch ? [] : (home.path(g.cat.pos, s.p, 0.1)?.slice(1) ?? []);
            snd.sfx('meow', 0.7, 1.3);
          }
        }
      }
      if (!gone) {
        const m = hit ? 0 : dt;
        s.p.addScaledVector(s.v, m);
        if (s.kind === 'lanka') {
          const y = home.heightAt(s.p.x, s.p.z, s.p.y + 0.1) + 0.045;
          if (s.p.y < y) {
            s.p.y = y;
            s.v.y = Math.max(0, s.v.y);
            s.v.multiplyScalar(Math.max(0, 1 - dt * 3));
          }
          if (s.rest) {
            s.rest += dt;
            if (s.rest > 8.5) gone = true;
          }
        }
        s.rig.pos.copy(s.p);
        s.rig.roll -= s.v.x * dt * 14;
        s.rig.pitch += s.v.z * dt * 14;
        s.rig.squash.setScalar(s.rest > 8 ? (8.5 - s.rest) * 2 : 1);
        s.rig.write();
      }
      if (gone || s.t > 12) {
        s.rig.remove();
        this.shots.splice(i, 1);
      }
    }
  }

  // ---- Loppu ----
  private finish(won: boolean, why = ''): void {
    if (this.over) return;
    this.over = true;
    const { c } = this;
    c.ui.say('');
    c.ui.edge(0);
    c.ui.setTools([]);
    this.hud.el.hidden = true;
    const stars = won ? 1 + (this.hits < 2 ? 1 : 0) + (this.hits < 1 ? 1 : 0) : 0;
    c.ui.title(won ? 'Keikka onnistui!' : 'Keikka päättyi', won ? `${this.mine} herkkua talteen` : why, won ? 'good' : 'bad');
    c.snd.sfx(won ? 'gem' : 'lost');
    this.crew.forEach((g) => g.play(won ? 'cheer' : 'hurt'));
    const o: Outcome = {
      won, stars,
      title: won ? 'Täydellinen keikka!' : 'Kissat voittivat',
      text: won ? (stars === 3 ? 'Kukaan ei nähnyt vilaustakaan.' : 'Kolme tähteä irtoaa, kun et jää kertaakaan kiinni.') : `${why} Odota, että keila kääntyy, ja liiku varjosta varjoon.`,
      rows: [['Herkut', `${this.mine} / ${this.lv.need}`], ...(this.lv.rival ? [['Harakan saalis', String(this.theirs)] as [string, string]] : []), ['Kiinni jääty', `${this.hits} kertaa`], ['Aika', `${Math.floor(this.t / 60)}:${String(Math.floor(this.t % 60)).padStart(2, '0')}`]],
      score: points(won, won ? 1 - this.hits * 0.22 - this.t / 400 : (this.mine / this.lv.need) * 0.9),
      hero: won ? 'juusto' : 'kissa',
    };
    if (won && stars < 3) o.title = 'Herkut turvassa!';
    this.queue.push({ at: this.t + 1.9, f: () => c.end(o) });
  }
  private endRound(): void {
    if (this.swap || this.over) return;
    const { c } = this;
    this.scores[this.turn - 1] = this.mine;
    c.ui.edge(0);
    if (this.turn === 2) {
      this.over = true;
      const [a, b] = this.scores;
      const name = a === b ? '' : a > b ? 'Ensimmäinen varas' : 'Toinen varas';
      c.ui.setTools([]);
      this.hud.el.hidden = true;
      c.ui.title(name ? `${name} voitti!` : 'Tasapeli!', `${a} vastaan ${b}`, 'good');
      this.queue.push({ at: this.t + 1.9, f: () => c.end({ won: true, stars: 0, title: name ? `${name} voitti!` : 'Tasapeli!', text: 'Vaihtakaa järjestystä ja ottakaa uusi erä.', rows: [['Ensimmäinen varas', String(a)], ['Toinen varas', String(b)]], hero: 'juusto' }) });
      return;
    }
    c.snd.sfx('bell');
    c.ui.title('Aika loppui!', `Saalis ${this.mine}. Anna puhelin kaverille.`, 'good');
    const b = c.ui.button('hk-btn', 'Toinen varas on valmis');
    this.swap = b;
    b.addEventListener('click', () => {
      b.remove();
      this.swap = null;
      this.turn = 2;
      this.clock = ROUND;
      this.mine = 0;
      this.bag = [];
      this.flights = [];
      this.grace = 3.5;
      for (const l of this.loot) l.rig.remove();
      this.loot = [];
      this.made = 0;
      for (let i = 0; i < this.lv.show; i++) this.spawn();
      for (const g of this.guards) {
        g.alert = 0;
        g.state = 'look';
        g.t = 0;
      }
      this.left.lanka = this.lv.yarn;
      this.left.lumipallo = this.lv.snow;
      c.ui.title('Toinen varas', 'Kello käy!');
      this.status();
    });
    c.ui.extra.append(b);
    this.status();
  }

  // ---- Opastus ja mittarit ----
  private teach(): void {
    this.coach = new Coach(this.c.ui, [
      { text: 'Kissat vartioivat talven herkkuja. Pysy poissa lyhtyjen valosta!', who: 'kissa', done: () => true, min: 5 },
      { text: 'Vie puhelin herkun viereen, niin se hyppää koriin. Voit myös napauttaa sitä.', who: 'juusto', done: () => this.bag.length + this.mine > 0, min: 2, at: () => this.nearLoot(), tag: 'Herkku' },
      { text: 'Kanna saalis tonttujen ovelle. Oven luona kissat eivät näe sinua.', who: 'kolo', done: () => this.mine > 0, min: 2 },
      { text: 'Kyykisty huonekalun taakse, niin varjo kasvaa ja lyhty ei osu sinuun.', who: 'silma', done: () => this.mine > 1, min: 6 },
      { text: 'Nopeat askeleet kuuluvat. Lankakerä houkuttelee kissan muualle.', who: 'lanka', done: () => this.over, min: 7 },
    ], this.c.st);
  }
  private nearLoot(): P3 | null {
    const list = this.loot.filter((l) => l.state === 'room' && !l.hook);
    return list.length ? list.reduce((a, b) => (a.p.distanceTo(this.me) < b.p.distanceTo(this.me) ? a : b)).p : null;
  }
  private status(): void {
    const { ui } = this.c;
    const { lv } = this;
    if (this.c.duo) {
      ui.chip('saalis', '@juusto', this.mine, { color: '#ffb12e' });
      ui.chip('aika', 'clock', Math.max(0, Math.ceil(this.clock)), { hot: this.clock < 10 });
    } else {
      ui.chip('saalis', '@juusto', `${this.mine}/${lv.need}`, { color: '#ffb12e' });
      if (lv.rival) ui.chip('harakka', '@harakka', `${this.theirs}/${lv.need}`, { hot: this.theirs >= lv.need - 1 });
      ui.chip('elo', 'heart', this.hearts, { color: '#e0452f', hot: this.hearts === 1 });
    }
    for (const k of ['lanka', 'lumipallo']) ui.tool(k, { on: this.tool === k, can: this.left[k] > 0, badge: `×${this.left[k]}` });
    const { bag } = this.hud;
    bag.replaceChildren(...Array.from({ length: HOLD }, (_, i) => (this.bag[i] ? pic(this.bag[i].kind) : h('b'))));
  }
  private meters(max: number): void {
    const { eye, ear, el } = this.hud;
    eye.style.transform = `scaleX(${Math.min(1, max).toFixed(3)})`;
    const quiet = 0.85 - 0.1 * this.bag.length;
    const a = Math.min(1, this.v / quiet);
    ear.style.transform = `scaleX(${a.toFixed(3)})`;
    const state = this.safe ? 'safe' : max > 0.05 ? 'seen' : this.v > quiet ? 'loud' : '';
    if (state !== this.hud.state) el.className = `hk-stealth ${(this.hud.state = state)}`;
    if (this.c.duo) this.c.ui.chip('aika', 'clock', Math.max(0, Math.ceil(this.clock)), { hot: this.clock < 10 });
  }

  // ---- Piirto ----
  private draw(dt: number): void {
    const { st, ui } = this.c;
    const { fx } = st;
    this.door.write();
    for (const t of this.trees) {
      t.roll = 0.015 * Math.sin(this.t * 0.8 + t.pos.x * 4);
      t.write();
    }
    for (const g of this.crew) {
      g.face = Math.atan2(this.me.x - g.pos.x, this.me.z - g.pos.z);
      if (!g.acting && this.bag.length && Math.random() < dt * 0.5) g.play('wave');
      g.update(dt);
    }
    const near = { x: this.nest.x + this.nestN.x * 0.12, y: 0.014, z: this.nest.z + this.nestN.z * 0.12 };
    st.lamp({ x: near.x, y: 0.22, z: near.z }, '#ffb45a', 0.85, 1);
    const full = this.bag.length > 0;
    fx.ring(near, 0.6, this.safe ? '#8dffb0' : '#ffc65a', { width: 0.03, dash: 30, spin: 0.12, fill: full ? 0.22 + 0.1 * Math.sin(this.t * 4) : 0.12, alpha: 0.9 });
    if (full) ui.mark(st, 'ovi', { x: near.x, y: 0.5, z: near.z }, 'Tänne', 'gold', true);

    for (const q of this.sites) q.isle?.write();
    let lamps = 0;
    for (const l of this.loot) {
      const room = l.state === 'room';
      l.rig.visible = l.state !== 'held' && l.state !== 'mine';
      const bob = room ? 0.02 + 0.014 * Math.sin(this.t * 2.2 + l.home.x * 7) : 0;
      l.rig.pos.set(l.p.x, l.p.y + bob, l.p.z);
      l.rig.yaw = room ? this.t * 0.8 + l.home.z * 3 : l.rig.yaw + dt * 5;
      l.rig.squash.setScalar(1 + 0.25 * l.k);
      l.rig.write();
      if (!room) continue;
      const c = { x: l.p.x, y: l.p.y + 0.06, z: l.p.z };
      const base = { x: l.p.x, y: l.p.y + 0.012, z: l.p.z };
      const col = l.crown ? '#ffd23a' : '#ffd98a';
      fx.mark(Fig.Glow, c, 0.13 + (l.crown ? 0.05 : 0), col, 0.5);
      fx.ring(base, 0.085, col, { width: 0.14, dash: 6, spin: 0.5, alpha: 0.8 });
      const tw = Math.sin(this.t * 1.9 + l.home.x * 11);
      if (tw > 0.9) fx.mark(Fig.Star, { x: c.x + 0.04, y: c.y + 0.04, z: c.z }, 0.06 * (tw - 0.9) * 10, '#ffffff', 1);
      if (l.k > 0) {
        fx.ring(base, 0.2 - 0.11 * l.k, '#ffffff', { width: 0.18, fill: 0.25 * l.k });
        ui.mark(st, `ota${l.home.x}`, { x: c.x, y: c.y + 0.14, z: c.z }, l.hook ? 'Kurotetaan…' : 'Napataan…', 'gold');
      }
      if (lamps < 3 && c.x !== undefined && st.eye.distanceTo(l.p) < 2.6) {
        st.lamp({ x: c.x, y: c.y + 0.08, z: c.z }, col, 0.35, 0.5);
        lamps++;
      }
    }

    this.guards.forEach((g, i) => {
      const { gaze: q } = g;
      const col = new THREE.Color('#ffc46a').lerp(new THREE.Color('#ff3a20'), q.alert);
      fx.mark(Fig.Glow, q.p, 0.12 + 0.05 * q.alert, col, 0.9 * q.on);
      if (q.on > 0.05) st.lamp(q.p, col, 0.75, 0.9 * q.on);
      const head = { x: g.cat.pos.x, y: g.cat.pos.y + CAT * 1.15, z: g.cat.pos.z };
      if (g.alert > 0.06) {
        fx.bar({ x: head.x, y: head.y + 0.02, z: head.z }, 0.2, g.alert, g.alert > 0.6 ? '#ff4a2e' : '#ffc23d', 0.03);
        ui.mark(st, `kissa${i}`, { x: head.x, y: head.y + 0.13, z: head.z }, g.alert > 0.6 ? '!' : '?', g.alert > 0.6 ? 'bad big' : 'warn big', true);
      } else if (g.state === 'check') ui.mark(st, `kissa${i}`, { x: head.x, y: head.y + 0.1, z: head.z }, '?', 'warn big');
      else if (g.state === 'dark') for (let k = 0; k < 3; k++) {
        const a = this.t * 4 + k * 2.1;
        fx.mark(Fig.Star, { x: head.x + Math.cos(a) * 0.09, y: head.y, z: head.z + Math.sin(a) * 0.09 }, 0.025, '#dff2ff', 0.9);
      }
      // Tuleva reitti tassunjälkinä: siitä näkee, milloin on aika livahtaa.
      if (g.state === 'patrol' && g.path.length) {
        let a: P2 = g.cat.pos;
        let left = 1.5;
        for (const b of g.path) {
          const l = dist2(a, b);
          for (let s = 0.22; s < Math.min(l, left); s += 0.16) fx.chevron({ x: a.x + ((b.x - a.x) * s) / l, y: 0.012, z: a.z + ((b.z - a.z) * s) / l }, (b.x - a.x) / l, (b.z - a.z) / l, 0.03, '#ffb45a', 0.5 * (left / 1.5));
          left -= l;
          if (left <= 0) break;
          a = b;
        }
      }
    });
    if (this.giant && this.giant.state !== 'away') {
      const b = this.giant;
      const e = b.cat.eyes(_v);
      const k = b.gaze.on;
      if (b.cat.visible) for (const s of [-1, 1]) {
        const p = b.cat.point('head', 0.098 * s, 0.128, 0.3, _w);
        fx.mark(Fig.Glow, p, 0.17, b.gaze.alert > 0.5 ? '#ff4a2e' : '#ffd84a', 0.45 + 0.55 * k);
      }
      if (k > 0.05) st.lamp({ x: b.at.x + b.n.x * 1.1, y: b.at.y + 0.2, z: b.at.z + b.n.z * 1.1 }, '#ffe08a', 1.6, 0.8 * k);
      if (b.state === 'watch') ui.mark(st, 'jatti', { x: e.x + b.n.x * 0.5, y: b.at.y + 0.55, z: e.z + b.n.z * 0.5 }, this.v > 0.3 ? 'Pysähdy!' : 'Älä liiku', this.v > 0.3 ? 'bad big' : 'warn', true);
      else if (b.state === 'warn') ui.mark(st, 'jatti', { x: b.at.x, y: b.at.y, z: b.at.z }, `${Math.ceil(b.t)}`, 'bad big', true);
    }
    if (this.bird && this.bird.state !== 'wait') ui.mark(st, 'harakka', { x: this.bird.rig.pos.x, y: this.bird.rig.pos.y + 0.17, z: this.bird.rig.pos.z }, this.bird.got ? 'Varas!' : 'Harakka', this.bird.got ? 'bad' : 'warn', true);
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      w.t += dt * 1.6;
      if (w.t >= 1) this.waves.splice(i, 1);
      else fx.wave(w.p, w.r * w.t, '#ffffff', 0.7 * (1 - w.t), 0.05);
    }
    // Lumihiutaleet ja pöly leijuvat lyhtyjen valossa.
    if (Math.random() < dt * 5) {
      const g = this.guards[Math.floor(Math.random() * this.guards.length)];
      if (g && g.gaze.on > 0.5) {
        const a = g.gaze.dir + (Math.random() - 0.5) * g.gaze.half * 1.6;
        const r = 0.3 + Math.random() * g.gaze.range * 0.6;
        fx.burst({ n: 1, at: { x: g.gaze.p.x + Math.sin(a) * r, y: 0.05 + Math.random() * 0.25, z: g.gaze.p.z + Math.cos(a) * r }, speed: 0.03, spread: 1, fig: Fig.Star, color: '#ffe6b0', size: 0.014, life: 2.2 });
      }
    }
  }

  // ---- Bottipelaaja testejä varten ----
  private plan = { path: [] as P2[], t: 9, wait: 0, hide: 0, lag: 0 };
  /** Näkisikö jokin kissa pisteen, jos keila olisi hieman leveämpi. */
  private danger(p: P3, pad: number): number {
    let v = 0;
    for (const g of this.guards) {
      if (g.gaze.on < 0.3) continue;
      const d = dist2(g.cat.pos, p);
      if (d < g.gaze.range + pad && this.cones.sees({ ...g.gaze, half: g.gaze.half + pad, range: g.gaze.range + pad }, p) > 0) v += 1;
      else if (d < 0.5) v += 0.5;
    }
    return v;
  }
  bot(dt: number, skill: number): void {
    const { home } = this.c;
    if (!this.fake) {
      const p = home.at(home.nearestFree(this.me, 0.14));
      this.fake = new THREE.Vector3(p.x, 1.35, p.z);
    }
    if (this.swap) this.swap.click();
    if (this.over || dt <= 0) return;
    const f = this.fake;
    const b = this.plan;
    b.t += dt;
    b.hide -= dt;
    const goods = this.loot.filter((l) => l.state === 'room');
    for (const l of goods) if (!l.hook && this.bag.length < HOLD && l.p.distanceTo(f) < this.reach + 0.35) l.hook = true;
    // Taitava hiipii kyykyssä. Muutkin kumartuvat, kun herkku on matalalla.
    const stoop = !b.path.length && goods.some((l) => l.p.y < 0.6 && dist2(l.p, f) < 1);
    f.y += ((skill > 0.45 || stoop ? 0.75 : 1.2) - f.y) * Math.min(1, dt * 5);
    if (this.giant?.state === 'watch' && this.giant.t < 4 - (1 - skill) * 0.6) return;
    // Vaara: väistetään lähimpään varjoon. Taitava huomaa sen aikaisemmin.
    const pad = 0.05 + 0.28 * skill;
    const bad = this.safe ? 0 : this.danger(f, pad);
    b.lag = bad ? b.lag + dt : 0;
    if (bad && b.lag > 0.55 - 0.4 * skill && b.hide <= 0) {
      let best: P2 | null = null;
      let bv = -99;
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * 6.28;
        const r = 0.3 + Math.random() * 1.3;
        const p = { x: f.x + Math.cos(a) * r, y: f.y, z: f.z + Math.sin(a) * r };
        if (home.clearance(p.x, p.z) < 0.14 || !home.walkable(f, p, 0.14)) continue;
        const v = -this.danger(p, pad) * 4 - this.danger({ x: (f.x + p.x) / 2, y: f.y, z: (f.z + p.z) / 2 }, 0) * 2 - r + Math.min(...this.guards.map((g) => dist2(g.cat.pos, p))) * 0.8;
        if (v > bv) {
          bv = v;
          best = p;
        }
      }
      if (best) {
        b.path = [best];
        b.hide = 1.1;
      }
    }
    if (b.hide <= 0 && (b.t > 1.2 || !b.path.length)) {
      b.t = 0;
      const last = this.bag.length + this.mine >= this.lv.need && (!this.lv.crown || this.loot.some((l) => l.crown && l.state !== 'room'));
      const goHome = this.bag.length >= HOLD || !goods.length || last;
      const goal: P3 = goHome ? { x: this.nest.x + this.nestN.x * 0.35, y: 0, z: this.nest.z + this.nestN.z * 0.35 } : [...goods].sort((p, q) => dist2(p.p, f) - dist2(q.p, f))[0].p;
      b.path = home.path(f, goal, 0.14)?.slice(1) ?? [];
    }
    const n = b.path[0];
    if (!n) return;
    const d = dist2(f, n);
    if (d < 0.05) {
      b.path.shift();
      return;
    }
    const dir = { x: (n.x - f.x) / d, z: (n.z - f.z) / d };
    const ahead = (m: number) => this.danger({ x: f.x + dir.x * m, y: f.y, z: f.z + dir.z * m }, pad * 0.7) >= 1;
    // Varovainen pelaaja odottaa, jos seuraava askel olisi valossa.
    if (b.hide <= 0 && !bad && (ahead(0.25) || ahead(0.5)) && this.botCare(skill)) {
      b.wait += dt;
      if (b.wait > 6 - 3 * skill && this.left.lanka) {
        b.wait = 0;
        const g = [...this.guards].sort((p, q) => dist2(p.cat.pos, f) - dist2(q.cat.pos, f))[0];
        const far = this.rounds.filter((p) => dist2(p, f) > 1.4).sort((p, q) => dist2(p, g.cat.pos) - dist2(q, g.cat.pos))[0];
        if (far) this.toss('lanka', { x: far.x, y: 0, z: far.z });
      } else if (b.wait > 3 && this.left.lumipallo) {
        b.wait = 0;
        const g = [...this.guards].sort((p, q) => dist2(p.cat.pos, f) - dist2(q.cat.pos, f))[0];
        this.toss('lumipallo', { x: g.cat.pos.x, y: g.cat.pos.y + 0.17, z: g.cat.pos.z });
      }
      return;
    }
    if (!bad) b.wait = Math.max(0, b.wait - dt);
    const v = 0.64;
    f.x += dir.x * Math.min(d, v * dt);
    f.z += dir.z * Math.min(d, v * dt);
  }
  private care = { t: 0, on: true };
  private botCare(skill: number): boolean {
    if (this.t - this.care.t > 0.8) this.care = { t: this.t, on: Math.random() < 0.35 + skill * 0.65 };
    return this.care.on;
  }
  get info(): unknown {
    return { log: this.log, t: +this.t.toFixed(1), mine: this.mine, theirs: this.theirs, hearts: this.hearts, bag: this.bag.length, guards: this.guards.map((g) => g.state), giant: this.giant?.state, bird: this.bird?.state, loot: this.loot.map((l) => l.state).join(','), trees: this.trees.length };
  }

  dispose(): void {
    const { st } = this.c;
    for (const g of this.guards) {
      g.cat.remove();
      g.lamp.remove();
    }
    for (const l of this.loot) l.rig.remove();
    for (const q of this.sites) q.isle?.remove();
    for (const s of this.shots) s.rig.remove();
    for (const r of [this.door, ...this.crew, ...this.trees]) r.remove();
    this.bird?.rig.remove();
    this.bird?.nest.remove();
    this.giant?.cat.remove();
    this.cones.dispose();
    this.works?.dispose();
    this.outside?.dispose();
    this.c.snd.creak(0);
    if (st.driver.kind === 'free') {
      const d = st.driver as unknown as FreeDriver;
      d.block = null;
      d.crouch = false;
    }
  }
}
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
/** Pisteen etäisyys janasta lattialla. */
function segDist(p: P2, a: P2, b: P2): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
}

export const HIIRI: GameDef = {
  id: 'hiiri',
  title: 'Hiirenhiljaa',
  tagline: 'Hiivi kissojen ohi omilla jaloillasi',
  accent: '#2fa59a',
  hero: 'kissa',
  tune: 'hiiri',
  how: [
    { pic: 'kissa', text: 'Kissojen lyhdyt valaisevat lattian. Jos puhelimesi on valossa, kissa huomaa sinut.' },
    { pic: 'juusto', text: 'Kävele herkun luo ja vie puhelin sen viereen. Koriin mahtuu kaksi.' },
    { pic: 'kolo', text: 'Tuo saalis tonttujen ovelle. Ovella olet turvassa.' },
    { pic: 'silma', text: 'Huonekalut tekevät varjon. Kyykisty, niin varjo kasvaa ja pääset piiloon.' },
    { pic: 'lanka', text: 'Lankakerä houkuttelee kissat pois, lumipallo sammuttaa lyhdyn.' },
  ],
  levels: LEVELS.map((l) => ({ name: l.name, goal: l.goal })),
  duo: 'Kaksinpeli',
  start: (c, level) => new Heist(c, level),
};
