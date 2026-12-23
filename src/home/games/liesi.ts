import * as THREE from 'three';
import type { P2, P3 } from '../../room/geom';
import { type Breach, WallWorks, wallPaint } from '../engine/breach';
import { Fig, bursts } from '../engine/fx';
import { GiantArm, GiantFace } from '../engine/giant';
import { Outside } from '../engine/outside';
import { Coach, FloorMask, dist2, lob, pickSpot, seeded } from '../engine/play';
import { Puppet, Rig } from '../engine/puppet';
import { MOODS, type Touch } from '../engine/stage';
import { Look } from '../engine/toys';
import { h, icon } from '../engine/ui';
import type { Toys } from '../engine/toys';
import { type Ctx, type GameDef, type Outcome, type Run, points } from '../kit';
import type { RaidGame, RaidHost } from '../raid/host';
import { DOOR_STATES, KIND_LIST, type Kind, MOB_LIST, type Mob, RAID, type Snap } from '../raid/rules';
import type { Platform } from '../scan/home';

interface MobInfo {
  hp: number;
  speed: number;
  dmg: number;
  size: number;
  pay: number;
  tint: string;
}
export const MOBS: Record<Mob, MobInfo> = {
  hiisi: { hp: 3, speed: 0.17, dmg: 1, size: 0.17, pay: 8, tint: '#7fa24a' },
  halla: { hp: 2, speed: 0.31, dmg: 1, size: 0.17, pay: 8, tint: '#bfe6ff' },
  kiipija: { hp: 4, speed: 0.2, dmg: 1, size: 0.17, pay: 11, tint: '#a06ad0' },
  peikko: { hp: 13, speed: 0.105, dmg: 2, size: 0.2, pay: 28, tint: '#6f8f9f' },
};
export const TOWERS: Record<Kind, { name: string; pic: string; cost: number; r: number; tint: string }> = {
  jousi: { name: 'Jousi', pic: 'jousi', cost: 50, r: 0.07, tint: '#d8372b' },
  tykki: { name: 'Lumitykki', pic: 'tykki', cost: 90, r: 0.09, tint: '#2f7fd6' },
  kello: { name: 'Kello', pic: 'kello', cost: 70, r: 0.08, tint: '#ffc23d' },
  muurari: { name: 'Muurari', pic: 'muurari', cost: 60, r: 0.07, tint: '#b8683a' },
};
/** Vihollisen hahmo varusteineen. */
export function mobBody(toys: Toys, k: Mob, size = MOBS[k].size): Puppet {
  const p = new Puppet(toys, k, MOBS[k].tint, size);
  if (k === 'hiisi') p.hold('club', 'R', 0.9, new THREE.Euler(1.35, 0, 0), new THREE.Vector3(), 0xffffff);
  if (k === 'peikko') p.hold('shield', 'L', 0.95, new THREE.Euler(0, 0, 0), new THREE.Vector3(-0.12, 0.2, 0.22), '#8a5a34');
  return p;
}
/** Puolustajan hahmo tai laite. */
export function towerBody(toys: Toys, k: Kind): Rig {
  if (k === 'jousi' || k === 'muurari') {
    const p = new Puppet(toys, 'tonttu', TOWERS[k].tint, 0.15);
    if (k === 'jousi') p.hold('bow', 'L', 0.95, new THREE.Euler(0.4, 0, 0), new THREE.Vector3(0, 0.02, 0.05), 0xffffff);
    else p.hold('trowel', 'R', 1, new THREE.Euler(1.2, 0, 0), new THREE.Vector3(), 0xffffff);
    return p;
  }
  return new Rig(toys, k === 'tykki' ? 'tykki' : 'kello', TOWERS[k].tint, k === 'tykki' ? 0.24 : 0.21);
}
const MAX_LVL = 3;
/** Kantama kasvaa korkeuden mukana: ylähyllyltä näkee koko huoneen. */
const rangeOf = (k: Kind, y: number, lvl: number): number => {
  const up = Math.min(2, Math.max(0, y));
  if (k === 'jousi') return 0.95 + 0.5 * up + 0.14 * (lvl - 1);
  if (k === 'tykki') return 0.9 + 0.4 * up + 0.12 * (lvl - 1);
  if (k === 'kello') return 0.75 + 0.18 * up + 0.14 * (lvl - 1);
  return 1.15 + 0.2 * up + 0.2 * (lvl - 1);
};

interface Wave {
  doors: number;
  mobs: [Mob, number][];
  /** Väli vihollisten välillä (s). */
  gap: number;
  boss?: boolean;
}
interface Night {
  name: string;
  goal: string;
  coins: number;
  tools: Kind[];
  waves: Wave[];
  /** Vihollisten kestävyyden kerroin. */
  hard: number;
}
const NIGHTS: Night[] = [
  { name: 'Ensimmäinen koputus', goal: 'Torju kaksi hyökkäystä', coins: 110, tools: ['jousi'], hard: 1, waves: [{ doors: 1, mobs: [['hiisi', 5]], gap: 2.6 }, { doors: 1, mobs: [['hiisi', 8]], gap: 1.9 }] },
  { name: 'Kylmä veto', goal: 'Nopeat hallat tulevat kahdesta seinästä', coins: 120, tools: ['jousi', 'tykki'], hard: 1.1, waves: [{ doors: 1, mobs: [['hiisi', 6], ['halla', 3]], gap: 1.8 }, { doors: 1, mobs: [['halla', 9]], gap: 1.25 }, { doors: 2, mobs: [['hiisi', 9], ['halla', 8]], gap: 1.05 }] },
  { name: 'Köysien yö', goal: 'Kiipijät hyökkäävät hyllyille puolustajien kimppuun', coins: 145, tools: ['jousi', 'tykki', 'muurari'], hard: 1.1, waves: [{ doors: 1, mobs: [['kiipija', 4], ['hiisi', 6]], gap: 1.6 }, { doors: 1, mobs: [['halla', 8], ['kiipija', 5]], gap: 1.25 }, { doors: 2, mobs: [['hiisi', 11], ['kiipija', 7], ['halla', 4]], gap: 0.95 }] },
  { name: 'Peikkojen marssi', goal: 'Peikon kilpi vaimentaa osumat edestä', coins: 160, tools: ['jousi', 'tykki', 'kello', 'muurari'], hard: 1.15, waves: [{ doors: 1, mobs: [['hiisi', 6], ['peikko', 1]], gap: 1.8 }, { doors: 1, mobs: [['halla', 8], ['kiipija', 4]], gap: 1.3 }, { doors: 1, mobs: [['hiisi', 8], ['peikko', 2]], gap: 1.4 }, { doors: 1, mobs: [['halla', 6], ['peikko', 2], ['kiipija', 5]], gap: 1.2 }] },
  { name: 'Jättiläinen', goal: 'Joku iso kurkistaa seinän läpi. Osu silmään!', coins: 190, tools: ['jousi', 'tykki', 'kello', 'muurari'], hard: 1.2, waves: [{ doors: 1, mobs: [['hiisi', 8], ['halla', 4]], gap: 1.4 }, { doors: 1, mobs: [['hiisi', 6]], gap: 3.2, boss: true }] },
  { name: 'Loputon yö', goal: 'Kuinka monta aaltoa kestät?', coins: 160, tools: ['jousi', 'tykki', 'kello', 'muurari'], hard: 1, waves: [] },
];
/** Kaverin hyökkäys: aallot päättää toinen ihminen. */
const RAID_NIGHT: Night = { name: 'Kaveri hyökkää!', goal: 'Rakenna puolustus ennen kuin koputus alkaa', coins: 150, tools: ['jousi', 'tykki', 'kello', 'muurari'], hard: 1.1, waves: [] };
/** Loputtoman yön aallot kovenevat laskukaavalla. */
const endless = (n: number): Wave => {
  const mobs: [Mob, number][] = [['hiisi', 4 + Math.floor(n * 1.3)]];
  if (n > 0) mobs.push(['halla', 1 + n]);
  if (n > 1) mobs.push(['kiipija', Math.floor(n * 0.9)]);
  if (n > 2) mobs.push(['peikko', Math.floor((n - 1) / 2)]);
  return { doors: n % 3 === 2 ? 2 : 1, mobs, gap: Math.max(0.55, 1.9 - n * 0.1), boss: n % 6 === 5 };
};

/** Kohta, josta voi murtautua sisään. */
interface Entry {
  wall: number;
  u: number;
  v0: number;
  /** Ensimmäinen jalansija sisällä ja lattian laskeutumispiste, jos sisään tullaan huonekalun päälle. */
  stand: P3;
  land: P2;
  path: P2[];
  len: number;
  /** Montako katselupaikkaa näkee reiän (jättiläistä varten). */
  seen?: number;
}
interface Door {
  e: Entry;
  b: Breach;
  state: 'knock' | 'open' | 'shut';
  t: number;
  span: number;
  next: number;
  queue: Mob[];
  gap: number;
  /** Tiiliä vielä putoamatta avausanimaatiossa. */
  drop: number;
  /** Sekunnit, jotka muurari on jo voittanut tältä ovelta. */
  held: number;
}
type FoeState = 'wait' | 'enter' | 'fall' | 'walk' | 'hit' | 'rope' | 'top' | 'die';
interface Foe {
  id: number;
  kind: Mob;
  p: Puppet;
  hp: number;
  max: number;
  state: FoeState;
  t: number;
  path: P2[];
  i: number;
  off: P2;
  slow: number;
  stun: number;
  cool: number;
  door: Door;
  from: THREE.Vector3;
  prey: Tower | null;
  rope: { a: P3; b: P3 } | null;
  bar: number;
}
interface Tower {
  id: number;
  kind: Kind;
  lvl: number;
  at: P3;
  pl: Platform;
  body: Puppet | null;
  rig: Rig | null;
  stand: Rig;
  cool: number;
  hp: number;
  out: number;
  born: number;
  range: number;
  aim: number;
  spent: number;
}
interface Ball {
  id: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  kind: 'me' | 'tykki' | 'nuoli';
  dmg: number;
  t: number;
  foe: Foe | null;
}
interface Boss {
  door: Door;
  face: GiantFace;
  arm: GiantArm;
  /** Samat mallit lyhyemmin: naaman silmä ja varren käsi. */
  eye: Rig;
  hand: Rig;
  /** 0 = piilossa seinän takana, 1 = naama reiässä. */
  rise: number;
  hp: number;
  max: number;
  state: 'peek' | 'hurt' | 'reach' | 'slam' | 'gone' | 'dead';
  t: number;
  open: number;
  reach: number;
  look: number;
  rounds: number;
  /** Osumat käteen tällä kurotuksella. */
  slaps: number;
  /** Käden vetäydyttyä jättiläinen jää samalle reiälle. */
  stay: boolean;
}

const G = 3.2;
const DOOR_W = 0.5;
const DOOR_H = 0.56;
/** Jättiläisen silmän koko ja säde, jonka sisälle heitto tähdätään. */
const EYE = 0.5;
const EYE_AIM = 0.37;
const m4 = new THREE.Matrix4();
const q4 = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const fwd = new THREE.Vector3(0, 0, 1);

class Siege implements Run, RaidGame {
  private readonly night: Night;
  private readonly works: WallWorks;
  private readonly outside: Outside;
  private readonly mask: FloorMask;
  private readonly hearth: Rig;
  private readonly at: P3;
  private hp = 20;
  private readonly maxHp = 20;
  private coins: number;
  private readonly entries: Entry[];
  private readonly doors: Door[] = [];
  private readonly foes: Foe[] = [];
  private readonly towers: Tower[] = [];
  private readonly balls: Ball[] = [];
  private readonly motes: { p: THREE.Vector3; v: THREE.Vector3; t: number; n: number }[] = [];
  private wave = -1;
  private phase: 'prep' | 'fight' | 'calm' | 'over' = 'prep';
  private timer = 0;
  private tool: Kind | null = null;
  private ghost: { rig: Rig; ok: boolean; at: (P3 & { platform: Platform }) | null; seen: string } | null = null;
  private finger: { x: number; y: number } | null = null;
  private picked: Tower | null = null;
  private hurt = 0;
  private cool = 0;
  private kills = 0;
  private t = 0;
  private ids = 0;
  private boss: Boss | null = null;
  private coach: Coach | null = null;
  private readonly rnd: () => number;
  private readonly startBtn: HTMLButtonElement;
  private readonly drifts: { id: number; t: number; m: THREE.Matrix4 }[] = [];
  private flame = 1;
  private told = false;
  private handFlash = 0;
  private shots = 0;
  /** Omien lumipallojen osumat, yhteensä ja putkeen. */
  private own = 0;
  private row = 0;
  /** Vauhdin tasaus: lyhyiden reittien huoneessa viholliset kulkevat hitaammin. */
  private pace = 1;
  private readonly isEndless: boolean;
  /** Kaverin puhelin, joka ohjaa hyökkääjiä. */
  private readonly raid: RaidHost | null;
  private readonly shotLog: number[][] = [];
  private income = 0;

  constructor(
    private readonly c: Ctx,
    level: number,
  ) {
    const { st, home, ui } = c;
    this.raid = c.raid ?? null;
    const night = this.raid ? RAID_NIGHT : NIGHTS[level];
    this.night = { ...night, hard: night.hard * (1 - c.ease * 0.7), coins: Math.round((night.coins * (1 + c.ease * 0.6)) / 5) * 5 };
    this.isEndless = !this.raid && !this.night.waves.length;
    this.rnd = seeded(level * 977 + Math.round(home.floor.area * 100));
    this.coins = this.night.coins;
    st.setHome(home, wallPaint);
    st.setMood(MOODS.night);
    this.works = new WallWorks(home, st.toys, st.fx);
    this.outside = new Outside(home, st.toys);
    st.root.add(this.outside.group);
    this.mask = new FloorMask(home);
    this.at = this.findHearth();
    this.hearth = new Rig(st.toys, 'liesi', '#ffffff', 0.3);
    this.hearth.pos.set(this.at.x, 0, this.at.z);
    this.hearth.yaw = Math.atan2(st.eye.x - this.at.x, st.eye.z - this.at.z);
    this.entries = this.findEntries();
    const longest = Math.max(0, ...this.entries.map((e) => e.len));
    this.spots = this.entries.filter((e) => e.len >= Math.min(1.5, longest * 0.55));
    const far = this.entries.map((e) => e.len).sort((a, b) => b - a).slice(0, Math.max(3, Math.ceil(this.entries.length / 2)));
    const mean = far.reduce((a, b) => a + b, 0) / Math.max(1, far.length);
    this.pace = Math.max(0.68, Math.min(1.12, mean / 2.5));
    if (this.raid) {
      // Kaveri murtautuu läheltä liettä, joten vauhti lasketaan lyhyimmistä reiteistä.
      const near = this.spots.map((e) => e.len).sort((a, b) => a - b);
      this.pace = Math.max(0.6, Math.min(1, (near[Math.floor(near.length / 3)] ?? 2) / 2.6));
    }
    ui.setTools(this.night.tools.map((k) => ({ id: k, pic: TOWERS[k].pic, name: TOWERS[k].name, cost: TOWERS[k].cost })));
    ui.onTool = (id) => this.pickTool(id as Kind);
    this.startBtn = ui.button('hk-btn.accent', icon('bolt'), 'Aloita yö');
    this.startBtn.addEventListener('click', () => this.nextWave());
    if (!this.raid) ui.extra.replaceChildren(this.startBtn);
    st.handler = { down: (t) => this.down(t), move: (t) => (this.finger = { x: t.x, y: t.y }), up: (t) => this.lift(t), tap: (t) => this.tap(t) };
    ui.title(this.night.name, this.night.goal);
    if (this.raid) {
      this.phase = 'fight';
      this.raid.begin(this);
    } else if (level === 0) this.teach();
    this.status();
  }

  // ---- Huoneen tulkinta ----
  private findHearth(): P3 {
    const { home, st } = this.c;
    // Avoin paikka lähellä huoneen keskustaa, mutta ei pelaajan jaloissa.
    let best = -1;
    let score = -1e9;
    const ok = home.reach(0.12);
    for (const c of home.floor.cells) {
      if (!ok[c]) continue;
      const p = home.at(c);
      const cl = Math.min(0.6, home.clear[c]);
      const v = cl * 2.4 - Math.hypot(p.x, p.z) * 0.55 - Math.max(0, 0.75 - Math.hypot(p.x - st.eye.x, p.z - st.eye.z)) * 1.2;
      if (v > score) {
        score = v;
        best = c;
      }
    }
    return best < 0 ? { x: 0, y: 0, z: 0 } : { ...home.at(best), y: 0 };
  }
  private findEntries(): Entry[] {
    const { home } = this.c;
    const out: Entry[] = [];
    const ok = home.reach(0.1);
    for (let i = 0; i < home.walls; i++) {
      const l = home.wallLength(i);
      for (let u = DOOR_W / 2 + 0.12; u < l - DOOR_W / 2 - 0.1; u += 0.2) {
        const p = home.wallPoint(i, u, 0, 0.22);
        const c = home.cell(p.x, p.z);
        if (c < 0) continue;
        if (ok[c] && home.clearance(p.x, p.z) >= 0.1) {
          const path = home.path(p, this.at, 0.09);
          if (path) out.push({ wall: i, u, v0: 0, stand: { ...p, y: 0 }, land: p, path, len: length(path) });
          continue;
        }
        // Huonekalu seinän edessä: tullaan sisään sen päältä ja hypätään lattialle.
        const q = home.wallPoint(i, u, 0, 0.16);
        const pl = home.platformAt(q.x, q.z, 1.25);
        if (!pl || pl.kind === 'floor' || pl.y > 1.25 || pl.r < 0.12) continue;
        const f = home.nearestFree(q, 0.09);
        if (f < 0) continue;
        const land = home.at(f);
        if (dist2(land, q) > 1.35) continue;
        const path = home.path(land, this.at, 0.09);
        if (path) out.push({ wall: i, u, v0: pl.y, stand: { ...q, y: pl.y }, land, path, len: length(path) + dist2(land, q) + 0.4 });
      }
    }
    return out;
  }
  /** Uusi murtokohta: kaukana liedestä ja muista rei'istä. */
  private chooseEntry(first: boolean, wide = false): Entry | null {
    const { st, home } = this.c;
    let best: Entry | null = null;
    let score = -1e9;
    for (const e of this.entries) {
      if (e.len < 0.8) continue;
      const p = this.c.home.wallPoint(e.wall, e.u, 0);
      const near = Math.min(9, ...this.doors.map((d) => dist2(p, this.c.home.wallPoint(d.e.wall, d.e.u, 0))));
      if (near < (wide ? 0.95 : 0.75)) continue;
      if (wide) {
        // Jättiläisen silmän pitää näkyä seisovalle pelaajalle.
        const eye = home.wallPoint(e.wall, e.u, e.v0 + 0.45, 0.03);
        const l = home.wallLength(e.wall);
        if (e.u < 0.55 || e.u > l - 0.55) continue;
        let seen = 0;
        for (const side of [-0.6, 0, 0.6]) {
          const q = home.wallPoint(e.wall, Math.max(0.1, Math.min(l - 0.1, e.u + side)), 1.45, 1.35);
          if (home.inside(q) && home.los(q, eye, 0.05)) seen++;
        }
        if (!seen) continue;
        e.seen = seen;
      }
      const view = st.gaze.x * (p.x - st.eye.x) + st.gaze.z * (p.z - st.eye.z);
      let v = Math.min(3.2, e.len) + Math.min(2.5, near) * 0.5 + this.rnd() * 1.6 - (e.v0 > 0 ? 0.7 : 0);
      if (first) v += view > 0.3 ? 1.5 : 0;
      if (wide) v += (e.seen ?? 0) * 0.8;
      if (v > score) {
        score = v;
        best = e;
      }
    }
    return best;
  }

  // ---- Opastus ja ohjaus ----
  private teach(): void {
    const { ui, st } = this.c;
    let good: P3 | null = null;
    this.coach = new Coach(ui, [
      { text: 'Tämä on kotiliesi. Yöllä seinien takaa tulee väkeä, joka haluaa sammuttaa sen.', who: 'tonttu', done: () => true, min: 4.2, at: () => this.at, tag: 'Kotiliesi' },
      { text: 'Valitse alhaalta Jousi.', who: 'jousi', done: () => this.tool !== null || this.towers.length > 0 },
      { text: 'Napauta paikkaa huonekalun päällä. Mitä korkeammalla, sitä kauemmas jousi yltää. Keltainen alue on sen näkökenttä.', who: 'jousi', done: () => this.towers.length > 0, at: () => (good ??= this.goodSpot('jousi', 1)?.at ?? this.at), tag: 'Hyvä paikka' },
      { text: 'Hyvä! Laita toinenkin tai paina Aloita yö.', who: 'tonttu', done: () => this.phase !== 'prep' },
      { text: 'Joku koputtaa seinään. Käänny katsomaan, mistä ääni kuuluu.', who: 'hiisi', done: () => this.doors.some((d) => d.state === 'open') },
      { text: 'Heitä lumipalloja napauttamalla vihollisia. Pallo lentää myös reiästä ulos.', who: 'lumipallo', done: () => this.kills > 0, min: 3 },
    ], st);
  }
  private pickTool(k: Kind): void {
    this.closePick();
    if (this.tool === k) return this.dropTool();
    if (this.coins < TOWERS[k].cost) {
      this.c.snd.sfx('deny');
      this.c.ui.say(`${TOWERS[k].name} maksaa ${TOWERS[k].cost} kipinää. Kaada vihollisia, niin saat lisää.`, 2.4);
      return;
    }
    this.dropTool();
    this.tool = k;
    this.ghost = { rig: towerBody(this.c.st.toys, k), ok: false, at: null, seen: '' };
    this.finger = null;
    this.status();
  }
  private dropTool(): void {
    this.tool = null;
    this.ghost?.rig.remove();
    this.ghost = null;
    this.mask.show(0);
    this.status();
  }
  private down(t: Touch): boolean {
    if (!this.tool) return false;
    this.finger = { x: t.x, y: t.y };
    return this.c.st.driver.kind === 'xr' || t.moved < 1;
  }
  private lift(t: Touch): void {
    // Vedetty kohdistus päästetään irti: paikka sormen alla.
    if (this.tool && t.moved >= 14) {
      this.finger = { x: t.x, y: t.y };
      this.aimGhost();
      this.build();
    }
  }
  private tap(t: Touch): void {
    if (this.phase === 'over') return;
    if (this.tool) {
      this.finger = { x: t.x, y: t.y };
      this.aimGhost();
      this.build();
      return;
    }
    const tw = this.towerAt(t);
    if (tw && !this.foeNear(t.ray.o, t.ray.d, 0.1)) {
      this.openPick(tw);
      return;
    }
    this.closePick();
    this.throwBall(t.ray.o, t.ray.d);
  }
  private towerAt(t: Touch): Tower | null {
    let best: Tower | null = null;
    let bd = 34;
    for (const w of this.towers) {
      const q = this.c.st.project({ x: w.at.x, y: w.at.y + 0.08, z: w.at.z });
      if (!q) continue;
      const d = Math.hypot(q.x - t.x, q.y - t.y) - Math.min(40, 26 / q.z);
      if (d < bd) {
        bd = d;
        best = w;
      }
    }
    return best;
  }
  private openPick(w: Tower): void {
    const { ui, snd } = this.c;
    this.closePick();
    this.picked = w;
    snd.sfx('tap');
    this.mask.sight(w.at, w.range);
    const cost = this.upCost(w);
    const up1 = ui.button('hk-btn.small', icon('spark'), w.lvl >= MAX_LVL ? 'Täysi taso' : `Paranna ${cost}`);
    up1.disabled = w.lvl >= MAX_LVL;
    up1.addEventListener('click', () => this.upgrade(w));
    const sell = ui.button('hk-btn.soft.small', `Pura +${Math.floor(w.spent * 0.6)}`);
    sell.addEventListener('click', () => {
      this.coins += Math.floor(w.spent * 0.6);
      bursts.dust(this.c.st.fx, w.at, 0.7);
      snd.sfx('coin');
      this.removeTower(w);
      this.closePick();
      this.status();
    });
    ui.extra.replaceChildren(h('div.hk-row', up1, sell));
  }
  private closePick(): void {
    if (!this.picked) return;
    this.picked = null;
    this.mask.show(0);
    this.c.ui.extra.replaceChildren(...(this.phase === 'prep' ? [this.startBtn] : []));
  }
  private upCost(w: Tower): number {
    return Math.round((TOWERS[w.kind].cost * (0.7 + 0.35 * (w.lvl - 1))) / 5) * 5;
  }
  private upgrade(w: Tower): void {
    const cost = this.upCost(w);
    const { snd, ui, st } = this.c;
    if (w.lvl >= MAX_LVL) return;
    if (this.coins < cost) {
      snd.sfx('deny');
      ui.say('Kipinöitä ei ole vielä tarpeeksi.', 1.8);
      return;
    }
    this.coins -= cost;
    w.spent += cost;
    w.lvl++;
    w.range = rangeOf(w.kind, w.at.y, w.lvl);
    w.born = 0;
    snd.sfx('upgrade');
    bursts.magic(st.fx, { x: w.at.x, y: w.at.y + 0.1, z: w.at.z }, '#ffc23d', 1.2);
    w.body?.play('cheer');
    this.closePick();
    this.status();
  }

  private aimGhost(): void {
    const g = this.ghost;
    if (!g || !this.tool) return;
    const { st, home } = this.c;
    const f = this.finger ?? { x: innerWidth / 2, y: innerHeight * 0.46 };
    const info = TOWERS[this.tool];
    const s = pickSpot(home, st.ray(f.x, f.y), info.r);
    g.at = s;
    g.ok = !!s && this.towers.every((w) => Math.hypot(w.at.x - s.x, w.at.y - s.y, w.at.z - s.z) > info.r + TOWERS[w.kind].r) && dist2(s, this.at) > (s.y < 0.1 ? 0.26 : 0);
    if (!s) return;
    const key = `${Math.round(s.x * 25)},${Math.round(s.z * 25)},${s.y.toFixed(2)}`;
    if (key !== g.seen) {
      g.seen = key;
      this.mask.sight(s, rangeOf(this.tool, s.y, 1));
    }
  }
  private build(): void {
    const g = this.ghost;
    const k = this.tool;
    if (!g || !k) return;
    const { snd, ui, st } = this.c;
    if (!g.at || !g.ok) {
      snd.sfx('deny');
      ui.say(g.at ? 'Tähän ei mahdu. Kokeile vapaata kohtaa.' : 'Osoita huonekalun päälle tai lattiaan.', 1.8);
      return;
    }
    const at = { x: g.at.x, y: g.at.y, z: g.at.z };
    const pl = g.at.platform;
    this.coins -= TOWERS[k].cost;
    this.dropTool();
    this.addTower(k, at, pl);
    snd.sfx('place');
    navigator.vibrate?.(25);
    bursts.dust(st.fx, at, 0.6, '#fff4dc');
    this.status();
  }
  addTower(k: Kind, at: P3, pl: Platform): Tower {
    const { st } = this.c;
    const rig = towerBody(this.c.st.toys, k);
    const stand = new Rig(st.toys, 'lava', '#ffffff', k === 'jousi' || k === 'muurari' ? 0.27 : 0.34);
    stand.pos.set(at.x, at.y - 0.028, at.z);
    stand.squash.y = 0.6;
    const face = Math.atan2(this.at.x - at.x, this.at.z - at.z);
    const w: Tower = { id: ++this.ids, kind: k, lvl: 1, at, pl, body: rig instanceof Puppet ? rig : null, rig: rig instanceof Puppet ? null : rig, stand, cool: 0.6, hp: 3, out: 0, born: 0, range: rangeOf(k, at.y, 1), aim: face, spent: TOWERS[k].cost };
    if (w.body) w.body.put(at, face);
    else if (w.rig) {
      w.rig.pos.set(at.x, at.y, at.z);
      w.rig.yaw = face;
    }
    this.towers.push(w);
    return w;
  }
  private removeTower(w: Tower): void {
    w.body?.remove();
    w.rig?.remove();
    w.stand.remove();
    this.towers.splice(this.towers.indexOf(w), 1);
    for (const f of this.foes) if (f.prey === w) f.prey = null;
  }

  private status(): void {
    const { ui } = this.c;
    ui.chip('hp', 'heart', Math.ceil(this.hp), { color: '#ff5a4a', bar: this.hp / this.maxHp, hot: this.hp <= 5 });
    ui.chip('coins', 'spark', this.coins, { color: '#ffd75e' });
    const n = this.night.waves.length;
    if (!this.raid) ui.chip('wave', 'flag', this.isEndless ? `${Math.max(1, this.wave + 1)}` : `${Math.max(1, this.wave + 1)}/${n}`, { color: '#8fd0ff' });
    for (const k of this.night.tools) ui.tool(k, { on: this.tool === k, can: this.coins >= TOWERS[k].cost });
  }

  // ---- Aallot ----
  private nextWave(): void {
    const { ui, snd } = this.c;
    if (this.phase === 'fight' || this.phase === 'over') return;
    this.wave++;
    this.phase = 'fight';
    this.closePick();
    ui.extra.replaceChildren();
    const w = this.isEndless ? endless(this.wave) : this.night.waves[this.wave];
    const last = !this.isEndless && this.wave === this.night.waves.length - 1;
    ui.title(w.boss ? 'Jättiläinen!' : last ? 'Viimeinen aalto' : `Aalto ${this.wave + 1}`, w.boss ? 'Osu silmään, kun se kurkistaa' : 'Kuuntele, mistä koputetaan');
    snd.sfx('warn');
    snd.heat = Math.min(1, 0.5 + this.wave * 0.14 + (last ? 0.2 : 0));
    // Viholliset jaetaan vanhoille avoimille rei'ille ja uusille ovile.
    const list: Mob[] = [];
    const left = w.mobs.map(([k, n]) => ({ k, n }));
    while (left.some((x) => x.n > 0)) for (const x of left) if (x.n > 0 && (x.n >= Math.max(...left.map((y) => y.n)) || this.rnd() < 0.5)) {
      list.push(x.k);
      x.n--;
    }
    const use: Door[] = this.doors.filter((d) => d.state === 'open').slice(-2);
    for (let i = 0; i < w.doors && this.doors.length < 7; i++) {
      const e = (w.boss ? this.chooseEntry(false, true) : null) ?? this.chooseEntry(this.wave === 0 && i === 0);
      if (!e) break;
      use.push(this.knock(e, 9.5 + i * 2.5));
    }
    const shut = this.doors.filter((d) => d.state === 'shut');
    if (!use.length && shut.length) {
      shut[0].state = 'knock';
      shut[0].t = 0;
      shut[0].span = 6;
      use.push(shut[0]);
    }
    if (!use.length) return this.win();
    // Uudet ovet saavat enemmän väkeä kuin vanhat.
    list.forEach((k, i) => use[use.length - 1 - (i % use.length)].queue.push(k));
    for (const d of use) {
      d.gap = w.gap * use.length;
      d.next = 0.4;
    }
    if (w.boss) this.summon(use[use.length - 1]);
    this.status();
  }
  private knock(e: Entry, span: number): Door {
    const b = this.works.plan(e.wall, e.u, e.v0, DOOR_W, Math.min(DOOR_H, this.c.home.height - e.v0 - 0.2));
    const d: Door = { e, b, state: 'knock', t: 0, span, next: 0, queue: [], gap: 2, drop: 0, held: 0 };
    this.doors.push(d);
    return d;
  }
  private doorPoint(d: Door, inward = 0.02): P3 {
    return this.c.home.wallPoint(d.e.wall, d.e.u, d.e.v0 + 0.26, inward);
  }
  private updateDoors(dt: number): void {
    const { st, snd, ui, home } = this.c;
    for (const d of this.doors) {
      const p = this.doorPoint(d);
      d.t += dt;
      if (d.state === 'knock') {
        const k = Math.min(1, d.t / d.span);
        const beat = 1.45 - 0.75 * k;
        if (Math.floor(d.t / beat) !== Math.floor((d.t - dt) / beat)) {
          // Koputus: halkeama kasvaa joka iskulla, ei tasaisesti.
          this.works.crack(d.b, 0.12 + 0.88 * k);
          snd.sfx('knock', 0.55 + 0.45 * k);
          if (k > 0.3) snd.sfx('crack', 0.4 + 0.5 * k);
          bursts.dust(st.fx, p, 0.5 + 0.5 * k, '#cfc8c0');
          if (k > 0.4) bursts.chips(st.fx, p, 0.4 + 0.4 * k, '#e8e0d4');
          navigator.vibrate?.(18);
        }
        ui.mark(st, `door${d.e.wall}-${d.e.u.toFixed(2)}`, p, k > 0.75 ? 'Murtuu!' : 'Kop kop!', 'bad', true);
        // Reitti näkyy etukäteen: siihen kannattaa rakentaa.
        this.trail(d.e, k);
        if (k >= 1) {
          d.state = 'open';
          d.t = 0;
          d.drop = d.b.cells.length;
          d.next = 1.1;
          snd.sfx('crash');
          navigator.vibrate?.([60, 30, 90]);
          ui.flash('#ffffff');
          st.fx.burst({ n: 26, at: p, dir: home.wallNormal(d.e.wall), speed: 1.1, spread: 0.6, fig: Fig.Puff, color: '#f2f6ff', color2: '#c8d4e8', size: 0.09, grow: 2.6, life: 1.4, solid: 0.7, drag: 2.6, area: 0.2 });
        }
      } else if (d.state === 'open') {
        if (d.drop > 0) {
          this.works.open(d.b, Math.ceil(dt * 160));
          d.drop = d.b.cells.filter((q) => !q.gone).length;
        }
        if (this.works.openness(d.b) < 0.42 && d.drop <= 0) {
          d.state = 'shut';
          snd.sfx('upgrade');
          ui.pop(p, 'Reikä kiinni!', 'good');
        }
        // Lumi ja kylmä ilma puhaltavat reiästä.
        if (Math.random() < dt * 9) {
          const n = home.wallNormal(d.e.wall);
          st.fx.burst({ n: 1, at: { x: p.x + (Math.random() - 0.5) * 0.3 * n.z, y: d.e.v0 + Math.random() * 0.5, z: p.z + (Math.random() - 0.5) * 0.3 * n.x }, dir: n, speed: 0.55, spread: 0.12, fig: Fig.Flake, color: '#eaf6ff', size: 0.013, life: 2.2, drag: 0.7, gravity: 0.12, spin: 2, grow: 0.8, solid: 0.5 });
        }
        st.lamp({ x: p.x, y: p.y, z: p.z }, '#8fb8ff', 1.0, 0.85);
        if (d.queue.length && this.phase === 'fight') {
          d.next -= dt;
          if (d.next <= 0) {
            d.next = d.gap * (0.75 + this.rnd() * 0.5);
            this.spawn(d.queue.shift()!, d);
          }
        }
      } else if (d.queue.length) {
        if (this.raid) {
          // Kaveri päättää itse, avaako hän reiän uudestaan.
          d.queue.length = 0;
          continue;
        }
        // Muurattu reikä pitää murtaa uudestaan.
        d.state = 'knock';
        d.t = 0;
        d.span = 7;
      }
    }
  }
  private trail(e: Entry, k: number): void {
    const { st } = this.c;
    const pts = [{ x: e.stand.x, z: e.stand.z }, ...e.path];
    let run = (this.t * 0.35) % 0.26;
    let i = 0;
    let at = pts[0];
    for (let n = 0; n < 34 && i < pts.length - 1; n++) {
      const b = pts[i + 1];
      const l = dist2(at, b);
      if (l < run) {
        run -= l;
        at = b;
        i++;
        continue;
      }
      const dx = (b.x - at.x) / l;
      const dz = (b.z - at.z) / l;
      at = { x: at.x + dx * run, z: at.z + dz * run };
      run = 0.26;
      if (dist2(at, this.at) < 0.25) break;
      st.fx.chevron({ x: at.x, y: 0, z: at.z }, dx, dz, 0.05, '#ff6a55', 0.35 + 0.4 * k);
    }
  }

  // ---- Viholliset ----
  private spawn(k: Mob, d: Door): Foe {
    const { st, home } = this.c;
    const info = MOBS[k];
    const grow = this.raid ? RAID.hard + RAID.harder * Math.max(0, 1 - this.raid.clock / RAID.time) : this.isEndless ? 1 + this.wave * 0.09 : this.night.hard;
    const p = mobBody(st.toys, k, info.size * (0.94 + this.rnd() * 0.12));
    const s = (this.rnd() - 0.5) * 0.22;
    const from = home.wallPoint(d.e.wall, d.e.u + s * 1.6, 0, -0.75 - this.rnd() * 0.3);
    const n = home.wallNormal(d.e.wall);
    p.put({ ...from, y: 0 }, Math.atan2(n.x, n.z));
    p.mode = 'walk';
    const hp = Math.round(info.hp * grow);
    const f: Foe = { id: ++this.ids, kind: k, p, hp, max: hp, state: 'enter', t: 0, path: d.e.path, i: 0, off: { x: (this.rnd() - 0.5) * 0.14, z: (this.rnd() - 0.5) * 0.14 }, slow: 0, stun: 0, cool: 0.4, door: d, from: new THREE.Vector3(from.x, 0, from.z), prey: null, rope: null, bar: 0 };
    this.foes.push(f);
    if (k === 'peikko') this.c.snd.sfx('roar', 0.7);
    else if (this.rnd() < 0.35) this.c.snd.sfx('laugh', 0.6);
    return f;
  }
  private step(f: Foe, to: P2, v: number, dt: number): boolean {
    const p = f.p.pos;
    const dx = to.x - p.x;
    const dz = to.z - p.z;
    const l = Math.hypot(dx, dz);
    f.p.face = Math.atan2(dx, dz);
    f.p.speed = v;
    if (l < v * dt + 0.012) {
      p.x = to.x;
      p.z = to.z;
      return true;
    }
    p.x += (dx / l) * v * dt;
    p.z += (dz / l) * v * dt;
    return false;
  }
  private waypoint(f: Foe): P2 {
    const q = f.path[f.i];
    if (f.i === f.path.length - 1) return q;
    const o = { x: q.x + f.off.x, z: q.z + f.off.z };
    return this.c.home.clearance(o.x, o.z) > 0.05 ? o : q;
  }
  private updateFoes(dt: number): void {
    const { st, home, snd } = this.c;
    for (let i = this.foes.length - 1; i >= 0; i--) {
      const f = this.foes[i];
      const info = MOBS[f.kind];
      const p = f.p.pos;
      f.t += dt;
      f.slow = Math.max(0, f.slow - dt);
      f.stun = Math.max(0, f.stun - dt);
      f.bar = Math.max(0, f.bar - dt);
      f.p.frozen += ((f.slow > 0 ? 0.6 : 0) - f.p.frozen) * Math.min(1, dt * 7);
      if (f.state === 'die') {
        f.p.dissolve = Math.min(0.99, f.t / 0.7);
        f.p.update(dt);
        if (f.t > 0.72) {
          f.p.remove();
          this.foes.splice(i, 1);
        }
        continue;
      }
      const v = info.speed * this.pace * (f.slow > 0 ? 0.45 : 1);
      if (f.stun > 0) {
        f.p.mode = 'stun';
        f.p.speed = 0;
        f.p.update(dt);
        this.bar(f);
        continue;
      }
      switch (f.state) {
        case 'enter': {
          f.p.mode = 'walk';
          const e = f.door.e;
          const to = { x: e.stand.x + f.off.x * 0.6, z: e.stand.z + f.off.z * 0.6 };
          const total = Math.max(0.01, dist2(f.from, to));
          const done = this.step(f, to, Math.max(v, 0.22), dt);
          // Sisään tullaan kynnyksen yli tai kivutaan huonekalun korkeudelle.
          const k = 1 - dist2(p, to) / total;
          p.y = e.v0 * smooth(k * 1.25) + 0.05 * Math.sin(Math.PI * Math.min(1, k)) * (e.v0 ? 0 : 1);
          if (e.v0 && k < 0.8) f.p.mode = 'climb';
          if (!done) break;
          p.y = e.v0;
          if (e.v0 > 0) {
            f.state = 'fall';
            f.t = 0;
            f.from.copy(p);
            f.p.play('jump');
          } else this.plan(f);
          break;
        }
        case 'fall': {
          const e = f.door.e;
          const to = { x: e.land.x + f.off.x * 0.5, z: e.land.z + f.off.z * 0.5 };
          const span = 0.55 + dist2(f.from, to) * 0.35;
          const k = Math.min(1, f.t / span);
          p.x = f.from.x + (to.x - f.from.x) * k;
          p.z = f.from.z + (to.z - f.from.z) * k;
          p.y = f.from.y * (1 - k) + Math.sin(k * Math.PI) * 0.16;
          f.p.face = Math.atan2(to.x - f.from.x, to.z - f.from.z);
          if (k >= 1) {
            p.y = 0;
            f.p.play('land');
            snd.sfx('thud', 0.4);
            bursts.dust(st.fx, p, 0.4);
            this.plan(f);
          }
          break;
        }
        case 'walk': {
          f.p.mode = 'walk';
          // Tielle jäänyt puolustaja lyödään ensin pois.
          const guard = this.towers.find((w) => w.out <= 0 && w.at.y < 0.15 && dist2(w.at, p) < 0.2);
          if (guard && f.kind !== 'halla') {
            f.prey = guard;
            f.state = 'hit';
            break;
          }
          if (dist2(p, this.at) < 0.27) {
            f.prey = null;
            f.state = 'hit';
            break;
          }
          const to = this.waypoint(f);
          // Tungoksessa riittää päästä pisteen viereen.
          if (this.step(f, to, v, dt) || dist2(p, to) < (f.i === f.path.length - 1 ? 0.1 : 0.04)) {
            if (f.i < f.path.length - 1) f.i++;
            else if (f.prey) this.climb(f);
            else f.state = 'hit';
          }
          if (Math.random() < dt * 1.4) st.fx.burst({ n: 1, at: { x: p.x, y: 0.01, z: p.z }, spread: 0.05, fig: Fig.Puff, color: '#e8f0ff', size: 0.02, grow: 2, life: 0.7, solid: 0.4, drag: 3 });
          break;
        }
        case 'rope': {
          const r = f.rope!;
          f.p.mode = 'climb';
          f.p.speed = 0;
          const k = Math.min(1, (f.t * 0.24 * (f.slow > 0 ? 0.5 : 1)) / Math.max(0.05, r.b.y));
          p.set(r.a.x + (r.b.x - r.a.x) * Math.min(1, k * 1.2), r.b.y * k, r.a.z + (r.b.z - r.a.z) * Math.min(1, k * 1.2));
          f.p.face = Math.atan2(r.b.x - r.a.x, r.b.z - r.a.z);
          st.fx.beam({ x: r.b.x, y: r.b.y + 0.02, z: r.b.z }, { x: r.b.x, y: 0, z: r.b.z }, 0.006, '#7a5a3a', { solid: 1, core: 0, flow: 0 });
          if (k >= 1) {
            f.state = 'top';
            f.t = 0;
          }
          break;
        }
        case 'top': {
          f.p.mode = 'walk';
          if (!f.prey || f.prey.out > 0 || !this.towers.includes(f.prey)) {
            this.jumpDown(f);
            break;
          }
          if (dist2(p, f.prey.at) < 0.13) f.state = 'hit';
          else this.step(f, f.prey.at, v, dt);
          break;
        }
        case 'hit': {
          f.p.mode = 'idle';
          f.p.speed = 0;
          const w = f.prey;
          if (w && (w.out > 0 || !this.towers.includes(w))) {
            f.prey = null;
            if (p.y > 0.12) this.jumpDown(f);
            else f.state = 'walk';
            break;
          }
          const to = w ? w.at : this.at;
          f.p.face = Math.atan2(to.x - p.x, to.z - p.z);
          f.cool -= dt * (f.slow > 0 ? 0.5 : 1);
          if (f.cool <= 0) {
            f.cool = f.kind === 'peikko' ? 2.2 : 1.35;
            f.p.play('hit', undefined, () => (w ? this.hitTower(w) : this.hitHearth(info.dmg)));
          }
          break;
        }
        default:
          break;
      }
      // Tungoksessa väistetään, jotta joukko ei kulje yhtenä pinona.
      if (f.state === 'walk') {
        for (const g of this.foes) {
          if (g === f || g.state !== 'walk') continue;
          const dx = p.x - g.p.pos.x;
          const dz = p.z - g.p.pos.z;
          const l = Math.hypot(dx, dz);
          if (l > 0.13 || l < 1e-4) continue;
          const k = ((0.13 - l) / l) * Math.min(1, dt * 4);
          if (home.clearance(p.x + dx * k, p.z + dz * k) > 0.05) {
            p.x += dx * k;
            p.z += dz * k;
          }
        }
        p.y *= 0.8;
      }
      f.p.update(dt);
      this.bar(f);
    }
  }
  private bar(f: Foe): void {
    if (f.bar > 0 && f.hp < f.max) this.c.st.fx.bar({ x: f.p.pos.x, y: f.p.pos.y + f.p.height + 0.045, z: f.p.pos.z }, 0.09, f.hp / f.max, f.hp / f.max > 0.5 ? '#7fd36a' : '#ff6a4a', 0.0075);
  }
  /** Lattialle päässyt vihollinen valitsee kohteensa. */
  private plan(f: Foe): void {
    const { home } = this.c;
    f.state = 'walk';
    f.t = 0;
    f.i = 0;
    const p = f.p.pos;
    if (f.kind === 'kiipija') {
      const prey = this.towers.filter((w) => w.at.y > 0.2 && w.out <= 0).sort((a, b) => dist2(a.at, p) - dist2(b.at, p))[0];
      if (prey) {
        const foot = home.nearestFree(prey.at, 0.06);
        const path = foot >= 0 ? home.path(p, home.at(foot), 0.07) : null;
        if (path && dist2(home.at(foot), prey.at) < 1) {
          f.prey = prey;
          f.path = path;
          return;
        }
      }
    }
    f.prey = null;
    f.path = f.door.e.path;
    // Kesken matkaa jatkettaessa mennään lähimmästä reitin kohdasta eteenpäin.
    const own = home.path(p, this.at, 0.08);
    if (own) f.path = own;
  }
  private climb(f: Foe): void {
    const w = f.prey!;
    const p = f.p.pos;
    // Pinnan reuna kiipijän kohdalla.
    let edge: P2 = w.at;
    let bd = 1e9;
    for (const c of w.pl.cells) {
      const q = this.c.home.at(c);
      const d = dist2(q, p);
      if (d < bd) {
        bd = d;
        edge = q;
      }
    }
    f.rope = { a: { x: p.x, y: 0, z: p.z }, b: { x: edge.x, y: w.at.y, z: edge.z } };
    f.state = 'rope';
    f.t = 0;
    this.c.snd.sfx('throw', 0.6);
  }
  private jumpDown(f: Foe): void {
    const { home } = this.c;
    const c = home.nearestFree(f.p.pos, 0.08);
    const land = c >= 0 ? home.at(c) : { x: this.at.x, z: this.at.z };
    f.door = { ...f.door, e: { ...f.door.e, land } };
    f.from.copy(f.p.pos);
    f.state = 'fall';
    f.t = 0;
    f.rope = null;
    f.p.play('jump');
  }
  private hitTower(w: Tower): void {
    const { st, snd, ui } = this.c;
    if (w.out > 0) return;
    w.hp--;
    w.body?.play('hurt');
    w.body?.flash();
    snd.sfx('thud', 0.7);
    bursts.dust(st.fx, { x: w.at.x, y: w.at.y + 0.08, z: w.at.z }, 0.5);
    if (w.hp <= 0) {
      w.out = 11;
      ui.pop({ x: w.at.x, y: w.at.y + 0.2, z: w.at.z }, 'Pyörtyi!', 'bad');
      snd.sfx('lost', 0.7);
    }
  }
  private hitHearth(dmg: number): void {
    const { st, snd, ui } = this.c;
    if (this.phase === 'over') return;
    this.hp = Math.max(0, this.hp - dmg);
    this.hurt = 1;
    this.flame = 0.45;
    snd.sfx('thud');
    snd.sfx('hiss', 0.6);
    navigator.vibrate?.(45);
    ui.flash('#ff4a30');
    ui.pop({ x: this.at.x, y: 0.42, z: this.at.z }, `-${dmg}`, 'bad');
    st.fx.burst({ n: 8, at: { x: this.at.x, y: 0.12, z: this.at.z }, spread: 0.5, fig: Fig.Puff, color: '#6a6470', size: 0.05, grow: 2.4, life: 1, solid: 0.7, gravity: -0.4 });
    this.status();
    if (this.hp <= 0) this.lose();
  }

  // ---- Osumat ----
  private foeNear(o: THREE.Vector3, d: THREE.Vector3, tol: number): Foe | null {
    let best: Foe | null = null;
    let bs = 1e9;
    for (const f of this.foes) {
      if (f.state === 'die') continue;
      const p = f.p.pos;
      const cx = p.x - o.x;
      const cy = p.y + f.p.height * 0.5 - o.y;
      const cz = p.z - o.z;
      const t = cx * d.x + cy * d.y + cz * d.z;
      if (t < 0.2) continue;
      const off = Math.hypot(cx - d.x * t, cy - d.y * t, cz - d.z * t);
      // Tähtäysapu kasvaa etäisyyden mukana: sormi on paksu ja kohde pieni.
      if (off > tol + t * 0.045) continue;
      const s = off + t * 0.05;
      if (s < bs) {
        bs = s;
        best = f;
      }
    }
    return best;
  }
  throwBall(o: THREE.Vector3, d: THREE.Vector3): void {
    if (this.cool > 0 || this.phase === 'over') return;
    this.cool = 0.26;
    const { st, home, snd } = this.c;
    const from = new THREE.Vector3().copy(o).addScaledVector(d, 0.22);
    from.y -= 0.11;
    const right = new THREE.Vector3().crossVectors(d, up).normalize();
    from.addScaledVector(right, this.shots % 2 ? -0.05 : 0.05);
    const f = this.foeNear(o, d, 0.07);
    const to = new THREE.Vector3();
    if (f) {
      const dist = from.distanceTo(f.p.pos);
      const lead = (dist / 6.5) * (f.state === 'walk' || f.state === 'enter' ? MOBS[f.kind].speed * this.pace : 0);
      to.set(f.p.pos.x + Math.sin(f.p.face) * lead, f.p.pos.y + f.p.height * 0.55, f.p.pos.z + Math.cos(f.p.face) * lead);
    } else if (this.boss && this.eyeHit(o, d)) to.copy(this.boss.eye.pos);
    else if (this.boss && this.boss.state === 'reach' && near(o, d, this.boss.hand.pos) < 0.26) to.copy(this.boss.hand.pos);
    else {
      const hit = home.cast(o, d, 9);
      const through = hit && hit.kind === 'wall' && this.works.isHole(hit.wall, hit.point);
      to.copy(o).addScaledVector(d, through ? 6 : (hit?.dist ?? 5));
    }
    const t = Math.max(0.12, from.distanceTo(to) / 6.5);
    this.shots++;
    this.balls.push({ id: st.toys.add('lumipallo'), p: from, v: lob(from, to, t, G), kind: 'me', dmg: 1, t: 0, foe: f });
    this.logShot(0, from, to, t);
    snd.sfx('throw', 0.8, 0.95 + Math.random() * 0.1);
  }
  /** Oma osuma: joka viides putkeen palkitaan. */
  private ownHit(p: P3): void {
    this.own++;
    this.row++;
    if (this.row % 5) return;
    const { ui, snd } = this.c;
    const pay = this.raid ? 0 : 3;
    this.coins += pay;
    ui.pop({ x: p.x, y: p.y + 0.2, z: p.z }, `${this.row} putkeen!${pay ? ` +${pay}` : ''}`, 'gold');
    snd.sfx('gem', 0.7, 1 + Math.min(0.5, this.row * 0.02));
    if (pay) this.status();
  }
  private eyeHit(o: THREE.Vector3, d: THREE.Vector3): boolean {
    const b = this.boss;
    if (!b || b.open < 0.3) return false;
    const c = new THREE.Vector3().copy(b.eye.pos).sub(o);
    const t = c.dot(d);
    return t > 0 && c.addScaledVector(d, -t).length() < EYE_AIM;
  }
  private damage(f: Foe, dmg: number, from: P3, cold = 0): void {
    const { st, snd, ui } = this.c;
    if (f.state === 'die') return;
    // Kilpi torjuu edestä tulevat osumat.
    if (f.kind === 'peikko') {
      const a = Math.atan2(from.x - f.p.pos.x, from.z - f.p.pos.z) - f.p.yaw;
      if (Math.cos(a) > 0.35 && f.stun <= 0) {
        dmg *= 0.5;
        if (Math.random() < 0.35) ui.pop({ x: f.p.pos.x, y: f.p.pos.y + f.p.height, z: f.p.pos.z }, 'Kilpi!', 'ice');
        if (!this.told) {
          this.told = true;
          ui.say('Kilpi puolittaa osumat edestä. Kierrä peikon taakse ja heitä selkään!', 4, 'peikko');
        }
      }
    }
    f.hp -= dmg;
    f.bar = 2.5;
    f.slow = Math.max(f.slow, cold);
    f.p.flash();
    if (f.p.acting !== 'hit') f.p.play('hurt');
    if (f.hp > 0) return;
    f.state = 'die';
    f.t = 0;
    f.p.mode = 'stun';
    f.p.drop();
    this.kills++;
    snd.sfx('die', 0.8, 0.85 + Math.random() * 0.35);
    const pay = Math.round(MOBS[f.kind].pay * (this.raid ? RAID.pay : 1));
    const c = { x: f.p.pos.x, y: f.p.pos.y + f.p.height * 0.5, z: f.p.pos.z };
    bursts.magic(st.fx, c, '#a8dcff', 0.8);
    ui.pop({ ...c, y: c.y + 0.08 }, `+${pay}`, 'gold');
    for (let n = 0; n < Math.min(6, Math.ceil(pay / 4)); n++) this.motes.push({ p: new THREE.Vector3(c.x, c.y, c.z), v: new THREE.Vector3((Math.random() - 0.5) * 0.9, 0.7 + Math.random() * 0.5, (Math.random() - 0.5) * 0.9), t: -n * 0.05, n: n ? 0 : pay });
    this.status();
  }
  private splat(p: THREE.Vector3, k = 1): void {
    const { st, snd, home } = this.c;
    bursts.snow(st.fx, p, k);
    snd.sfx('snow', 0.6 + 0.4 * k);
    const y = home.heightAt(p.x, p.z, p.y + 0.06);
    if (home.inside(p) && p.y - y < 0.07 && this.drifts.length < 24) {
      const id = st.toys.add('drift');
      this.drifts.push({ id, t: 0, m: new THREE.Matrix4().compose(new THREE.Vector3(p.x, y, p.z), new THREE.Quaternion().setFromAxisAngle(up, Math.random() * 6), new THREE.Vector3(0.3 * k, 0.3, 0.3 * k)) });
    }
  }
  private updateBalls(dt: number): void {
    const { st, home, snd } = this.c;
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.t += dt;
      let dead = b.t > 3 || b.p.y < -0.3;
      const steps = Math.max(1, Math.ceil((b.v.length() * dt) / 0.05));
      for (let s = 0; s < steps && !dead; s++) {
        const h1 = dt / steps;
        if (b.kind === 'nuoli' && b.foe && b.foe.state !== 'die') {
          // Nuoli kaartaa hieman kohteensa perään, jottei hidas nuoli mene aina ohi.
          const f = b.foe.p.pos;
          const sp = b.v.length();
          const to = new THREE.Vector3(f.x - b.p.x, f.y + b.foe.p.height * 0.5 - b.p.y, f.z - b.p.z).normalize();
          b.v.lerp(to.multiplyScalar(sp), Math.min(1, h1 * 9)).setLength(sp);
        } else b.v.y -= (b.kind === 'nuoli' ? 0.3 : G) * h1;
        const was = home.inside(b.p);
        b.p.addScaledVector(b.v, h1);
        const f = this.foes.find((g) => g.state !== 'die' && Math.hypot(g.p.pos.x - b.p.x, g.p.pos.z - b.p.z) < 0.055 + g.p.size * 0.32 && b.p.y > g.p.pos.y - 0.02 && b.p.y < g.p.pos.y + g.p.height + 0.03);
        if (f) {
          if (b.kind === 'tykki') this.boom(b.p, b.dmg);
          else {
            this.damage(f, b.dmg, { x: f.p.pos.x - b.v.x, y: 0, z: f.p.pos.z - b.v.z }, 0);
            if (b.kind === 'me') {
              this.ownHit(b.p);
              // Lumipallo työntää kevyitä vihollisia taaksepäin.
              if (f.state === 'walk' && f.kind !== 'peikko') {
                const l = Math.hypot(b.v.x, b.v.z) || 1;
                const nx = f.p.pos.x + (b.v.x / l) * 0.05;
                const nz = f.p.pos.z + (b.v.z / l) * 0.05;
                if (home.clearance(nx, nz) > 0.05) {
                  f.p.pos.x = nx;
                  f.p.pos.z = nz;
                }
              }
              this.splat(b.p, 0.8);
            } else {
              snd.sfx('thud', 0.35, 1.5);
              bursts.chips(st.fx, b.p, 0.3, '#d8c090');
            }
          }
          dead = true;
          break;
        }
        const bo = this.boss;
        if (bo?.face.visible && b.p.distanceTo(bo.eye.pos) < EYE * 0.62) {
          if (bo.open > 0.35) {
            if (b.kind === 'me') this.ownHit(b.p);
            this.hitBoss(b.dmg, b.p);
          } else snd.sfx('deny', 0.5);
          this.splat(b.p, 0.9);
          dead = true;
          break;
        }
        if (bo?.face.visible) {
          // Ohi silmästä: lumi lätsähtää otsaan tai poskeen.
          const n = home.wallNormal(bo.door.e.wall);
          if (Math.hypot(b.p.x - bo.eye.pos.x + n.x * 0.5, b.p.y - bo.eye.pos.y, b.p.z - bo.eye.pos.z + n.z * 0.5) < 0.6) {
            this.splat(b.p, 0.9);
            snd.sfx('thud', 0.5, 1.3);
            if (b.kind === 'me') this.row = 0;
            dead = true;
            break;
          }
        }
        if (bo && bo.state === 'reach' && bo.reach > 0.2 && b.p.distanceTo(bo.hand.pos) < 0.24) {
          if (b.kind === 'me') this.ownHit(b.p);
          bo.slaps++;
          bo.t = Math.max(0.2, bo.t - 0.35);
          bo.hand.look(Look.Flash, 0.8);
          this.handFlash = 0.12;
          this.splat(b.p, 0.9);
          snd.sfx('thud', 0.7, 0.8);
          dead = true;
          break;
        }
        const now = home.inside(b.p);
        if (was && !now) {
          const w = nearestWall(home.corners, b.p);
          if (!this.works.isHole(w, b.p)) {
            const n = home.wallNormal(w);
            b.p.addScaledVector(n as THREE.Vector3, 0.02);
            if (b.kind === 'tykki') this.boom(b.p, b.dmg);
            else this.splat(b.p, 0.8);
            if (b.kind === 'me') this.row = 0;
            dead = true;
          }
        } else if (now && b.t > 0.03 && home.isSolid(b.p.x, b.p.y, b.p.z)) {
          if (b.kind === 'tykki') this.boom(b.p, b.dmg);
          else this.splat(b.p, b.kind === 'me' ? 0.8 : 0.3);
          if (b.kind === 'me') this.row = 0;
          dead = true;
        } else if (b.p.y < 0.01) {
          if (b.kind === 'tykki') this.boom(b.p, b.dmg);
          else this.splat(b.p, b.kind === 'me' ? 0.8 : 0.3);
          if (b.kind === 'me') this.row = 0;
          dead = true;
        }
      }
      if (dead) {
        st.toys.remove(b.id);
        this.balls.splice(i, 1);
        continue;
      }
      if (b.kind === 'nuoli') {
        q4.setFromUnitVectors(fwd, new THREE.Vector3().copy(b.v).normalize());
        st.toys.set(b.id, m4.compose(b.p, q4, new THREE.Vector3(0.17, 0.17, 0.17)));
      } else {
        const s = b.kind === 'tykki' ? 0.34 : 0.27;
        q4.setFromAxisAngle(up, b.t * 9);
        st.toys.set(b.id, m4.compose(b.p, q4, new THREE.Vector3(s, s, s)));
        if (Math.random() < 0.7) st.fx.burst({ n: 1, at: b.p, spread: 0.06, fig: Fig.Puff, color: '#ffffff', size: b.kind === 'tykki' ? 0.02 : 0.013, grow: 1.8, life: 0.35, solid: 0.6, drag: 2 });
      }
    }
  }
  /** Lumitykin osuma: vahinko ja hidastus ympärille. */
  private boom(p: THREE.Vector3, dmg: number): void {
    const { st, snd } = this.c;
    this.splat(p, 1.7);
    snd.sfx('freeze', 0.4);
    st.fx.burst({ n: 1, at: p, spread: 0, color: '#bfe4ff', size: 0.3, grow: 1.5, life: 0.25 });
    for (const f of [...this.foes]) if (f.state !== 'die' && f.p.pos.distanceTo(p) < 0.27) this.damage(f, dmg, { x: f.p.pos.x * 2 - this.at.x, y: 0, z: f.p.pos.z * 2 - this.at.z }, 2.4);
  }

  // ---- Puolustajat ----
  private target(w: Tower): Foe | null {
    const { home } = this.c;
    const eye = { x: w.at.x, y: w.at.y + 0.13, z: w.at.z };
    let best: Foe | null = null;
    let bs = 1e9;
    for (const f of this.foes) {
      if (f.state === 'die' || f.state === 'enter') continue;
      const p = f.p.pos;
      if (dist2(p, w.at) > w.range) continue;
      // Liettä lähinnä oleva ensin; kiipijä omalla hyllyllä menee kaiken edelle.
      const s = dist2(p, this.at) - (f.prey === w ? 3 : 0) + (f.kind === 'peikko' && w.kind === 'jousi' ? 0.6 : 0);
      if (s < bs && home.los(eye, { x: p.x, y: p.y + f.p.height * 0.6, z: p.z }, 0.09)) {
        bs = s;
        best = f;
      }
    }
    return best;
  }
  private updateTowers(dt: number): void {
    const { st, snd } = this.c;
    for (const w of this.towers) {
      w.born += dt;
      const pop = w.born < 0.3 ? 0.55 + 0.6 * Math.sin((w.born / 0.3) * 1.9) : 1;
      const big = 1 + 0.09 * (w.lvl - 1);
      if (w.out > 0) {
        w.out -= dt;
        if (w.body) w.body.mode = 'stun';
        for (let k = 0; k < 3; k++) {
          const a = this.t * 4 + k * 2.09;
          st.fx.mark(Fig.Star, { x: w.at.x + Math.cos(a) * 0.05, y: w.at.y + 0.19, z: w.at.z + Math.sin(a) * 0.05 }, 0.022, '#ffd75e');
        }
        if (w.out <= 0) {
          w.hp = 3;
          if (w.body) w.body.mode = 'idle';
          w.body?.play('cheer');
          snd.sfx('grow', 0.6);
        }
      }
      const boost = this.towers.some((k) => k.kind === 'kello' && k.out <= 0 && dist2(k.at, w.at) < k.range) ? 1.3 : 1;
      if (w.out <= 0) w.cool -= dt * boost;
      if (w.out <= 0 && w.cool <= 0) {
        if (w.kind === 'jousi' || w.kind === 'tykki') {
          const f = this.target(w);
          if (f) {
            w.aim = Math.atan2(f.p.pos.x - w.at.x, f.p.pos.z - w.at.z);
            if (w.kind === 'jousi') {
              w.cool = 1.45 - 0.2 * (w.lvl - 1);
              w.body!.play('shoot', 0.62, () => {
                for (let n = 0; n < (w.lvl === 3 ? 2 : 1); n++) {
                  const from = w.body!.hand('L');
                  from.y += n * 0.02;
                  if (f.state === 'die') return;
                  const v = new THREE.Vector3(f.p.pos.x - from.x, f.p.pos.y + f.p.height * 0.5 - from.y, f.p.pos.z - from.z).normalize().multiplyScalar(3.6 - n * 0.4);
                  this.balls.push({ id: st.toys.add('arrow'), p: from, v, kind: 'nuoli', dmg: w.lvl >= 2 ? 1.4 : 1, t: 0, foe: f });
                  if (!n) this.logShot(1, from, { x: f.p.pos.x, y: f.p.pos.y + f.p.height * 0.5, z: f.p.pos.z }, from.distanceTo(f.p.pos) / 3.6);
                }
                snd.sfx('bow', 0.55);
              });
            } else {
              w.cool = 2.7 - 0.3 * (w.lvl - 1);
              const y = w.aim;
              const from = new THREE.Vector3(w.at.x + Math.sin(y) * 0.09, w.at.y + 0.1, w.at.z + Math.cos(y) * 0.09);
              const time = 0.45 + dist2(from, f.p.pos) * 0.22;
              const lead = MOBS[f.kind].speed * this.pace * (f.slow > 0 ? 0.45 : 1) * (f.state === 'walk' ? time : 0);
              const to = { x: f.p.pos.x + Math.sin(f.p.face) * lead, y: f.p.pos.y + 0.05, z: f.p.pos.z + Math.cos(f.p.face) * lead };
              this.balls.push({ id: st.toys.add('lumipallo'), p: from, v: lob(from, to, time, G), kind: 'tykki', dmg: 1.6 + 0.8 * (w.lvl - 1), t: 0, foe: null });
              this.logShot(2, from, to, time);
              snd.sfx('cannon', 0.55);
              st.fx.burst({ n: 7, at: from, dir: { x: Math.sin(y), y: 0.4, z: Math.cos(y) }, speed: 0.7, spread: 0.25, fig: Fig.Puff, color: '#f4f8ff', size: 0.03, grow: 2.4, life: 0.6, solid: 0.7, drag: 3 });
              w.rig!.pitch = -0.16;
            }
          } else w.cool = 0.2;
        } else if (w.kind === 'kello') {
          const near = this.foes.filter((f) => f.state !== 'die' && dist2(f.p.pos, w.at) < w.range);
          if (near.length) {
            w.cool = 6.4 - 0.9 * (w.lvl - 1);
            snd.sfx('bell', 0.7);
            w.born = 0.31;
            this.waves.push({ p: w.at, r: w.range, t: 0 });
            for (const f of near) f.stun = Math.max(f.stun, 1.3 + 0.35 * (w.lvl - 1));
          } else w.cool = 0.3;
        } else {
          // Muurari heittää tiilen lähimpään reikään.
          const d = this.doors.filter((x) => (x.state === 'open' && x.drop <= 0) || (x.state === 'knock' && x.t / x.span < 0.9)).map((x) => ({ x, l: dist2(this.doorPoint(x), w.at) })).filter((x) => x.l < w.range).sort((a, b) => a.l - b.l)[0]?.x;
          if (d) {
            w.cool = 1.5 - 0.32 * (w.lvl - 1);
            const p = this.doorPoint(d);
            w.aim = Math.atan2(p.x - w.at.x, p.z - w.at.z);
            w.body!.play('throw', 0.5, () => {
              const to = d.state === 'open' ? this.works.repair(d.b, 1) : p;
              if (d.state === 'knock' && d.held < 5 && this.boss?.door !== d) {
                d.t = Math.max(0, d.t - 1.1);
                d.held += 1.1;
              }
              if (!to) return;
              this.bricks.push({ id: st.toys.add('tiili0'), a: w.body!.hand('R'), b: new THREE.Vector3(to.x, to.y, to.z), t: 0 });
            });
          } else w.cool = 0.4;
        }
      }
      const face = w.aim;
      if (w.body) {
        w.body.size = 0.15 * pop * big;
        w.body.face = face;
        w.body.update(dt);
      } else if (w.rig) {
        w.rig.size = (w.kind === 'tykki' ? 0.24 : 0.21) * pop * big;
        const dy = Math.atan2(Math.sin(face - w.rig.yaw), Math.cos(face - w.rig.yaw));
        w.rig.yaw += dy * Math.min(1, dt * 7);
        w.rig.pitch *= Math.exp(-dt * 9);
        const bell = w.rig.joint('bell');
        if (bell) bell.rot.x = Math.sin(this.t * 13) * 0.6 * Math.max(0, 1 - (w.born - 0.31) / 1.4) * (w.born > 0.3 ? 1 : 0);
        const barrel = w.rig.joint('barrel');
        if (barrel) barrel.rot.x = -0.32;
        w.rig.write();
      }
      w.stand.write();
      // Taso näkyy tähtinä puolustajan vieressä.
      if (w.lvl > 1 || w === this.picked) for (let k = 0; k < w.lvl; k++) st.fx.mark(Fig.Star, { x: w.at.x + (k - (w.lvl - 1) / 2) * 0.03, y: w.at.y + (w.kind === 'kello' ? 0.25 : 0.2), z: w.at.z }, 0.017, '#ffd23d', 1, 0.4);
      if (w === this.picked) st.fx.ring({ x: w.at.x, y: w.at.y, z: w.at.z }, 0.1, '#ffc23d', { dash: 12, spin: 0.08, width: 0.16 });
    }
  }
  private readonly waves: { p: P3; r: number; t: number }[] = [];
  private readonly bricks: { id: number; a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];

  // ---- Jättiläinen ----
  private summon(d: Door): void {
    const { st, home } = this.c;
    d.b = this.works.plan(d.e.wall, d.e.u, Math.max(0, d.e.v0), 0.92, Math.min(0.95, home.height - d.e.v0 - 0.2));
    d.span = 11;
    const max = Math.round(this.isEndless ? 18 + this.wave * 2 : 24);
    const face = new GiantFace(st.toys, EYE);
    const arm = new GiantArm(st.toys, 0.62);
    face.visible = false;
    this.boss = { door: d, face, arm, eye: face.eye, hand: arm.hand, rise: 0, hp: max, max, state: 'gone', t: 0, open: 0, reach: 0, look: 0, rounds: 0, slaps: 0, stay: false };
  }
  private hitBoss(dmg: number, p: THREE.Vector3): void {
    const b = this.boss!;
    const { snd, ui, st } = this.c;
    b.hp -= dmg;
    b.face.hit();
    snd.sfx('thud', 0.9);
    ui.pop(p, `-${dmg < 1.2 ? 1 : 2}`, 'gold');
    st.shake = 0.4;
    if (b.hp <= 0) {
      b.state = 'dead';
      b.t = 0;
      snd.sfx('roar', 1.2);
      snd.sfx('boom');
      ui.title('Jättiläinen pakenee!', '', 'good');
      this.coins += 60;
      this.status();
      return;
    }
    // Joka kolmannes säikäyttää sen siirtymään toisen seinän taakse.
    const third = Math.ceil((b.hp / b.max) * 3);
    if (third < 3 - b.rounds) {
      b.rounds++;
      b.state = 'hurt';
      b.t = 0;
      snd.sfx('roar', 1);
    }
  }
  private updateBoss(dt: number): void {
    const b = this.boss;
    if (!b) return;
    const { st, home, snd, ui } = this.c;
    const d = b.door;
    b.t += dt;
    const n = home.wallNormal(d.e.wall);
    const face = Math.atan2(n.x, n.z);
    const c = home.wallPoint(d.e.wall, d.e.u, d.e.v0 + 0.46, -0.46);
    let open = 0;
    let reach = 0;
    if (b.state === 'gone') {
      if (d.state === 'shut') {
        d.state = 'knock';
        d.t = 0;
        d.span = 6;
      }
      if (d.state === 'open' && d.drop <= 0 && d.t > 1.4) {
        b.state = 'peek';
        b.t = 0;
        snd.sfx('roar', 1);
        if (!b.rounds) ui.say('Osu silmään, kun se on auki!', 3.5, 'silma');
      }
    } else if (b.state === 'peek') {
      open = Math.min(1, b.t / 0.5) * (Math.sin(b.t * 1.7) > -0.86 ? 1 : 0.1);
      if (b.t > 7) {
        b.state = 'reach';
        b.t = 0;
        b.slaps = 0;
        snd.sfx('laugh', 1, 0.6);
        ui.say('Käsi tulee! Lyö sormia lumipalloilla.', 2.6, 'jatti');
      }
    } else if (b.state === 'reach') {
      // Käsi kurottaa liettä kohti; osumat työntävät sitä takaisin.
      reach = Math.min(1, Math.max(0, b.t) / 2.6);
      // Silmä siristelee vihaisena, mutta siihen ei voi nyt osua.
      open = 0.27;
      if (b.slaps >= 5) {
        b.state = 'hurt';
        b.t = 0;
        b.stay = true;
        snd.sfx('roar', 0.9, 1.3);
        ui.title('Käsi vetäytyy!', '', 'good');
      }
      if (b.t > 2.6) {
        b.state = 'slam';
        b.t = 0;
        snd.sfx('boom', 0.9);
        ui.flash('#ff4a30');
        navigator.vibrate?.([80, 40, 80]);
        this.hitHearth(2);
        for (const w of this.towers) if (w.at.y < 0.2 && dist2(w.at, this.at) < 0.5) this.hitTower(w);
      }
    } else if (b.state === 'slam') {
      reach = Math.max(0, 1 - Math.max(0, b.t - 0.5) / 0.9);
      open = 0.27;
      if (b.t > 1.5) {
        b.state = 'peek';
        b.t = 0;
      }
    } else if (b.state === 'hurt') {
      if (b.t > 0.9 && b.stay) {
        b.stay = false;
        b.state = 'peek';
        b.t = 0;
      } else if (b.t > 0.9) {
        const e = this.chooseEntry(false, true) ?? this.chooseEntry(false);
        if (e && this.doors.length < 9) {
          const nd = this.knock(e, 7);
          nd.b = this.works.plan(e.wall, e.u, e.v0, 0.92, Math.min(0.95, home.height - e.v0 - 0.2));
          b.door = nd;
          nd.queue = d.queue.splice(0, Math.ceil(d.queue.length / 2));
          nd.gap = d.gap;
        }
        b.state = 'gone';
        b.t = 0;
        b.rise = 0;
      }
    } else if (b.state === 'dead') {
      if (b.t > 1.4) {
        b.face.remove();
        b.arm.remove();
        this.boss = null;
        return;
      }
    }
    b.open += (open - b.open) * Math.min(1, dt * 12);
    b.reach += (reach - b.reach) * Math.min(1, dt * 10);
    b.face.visible = d.state === 'open' && b.state !== 'gone';
    // Naama nousee reikään alhaalta ja vetäytyy osuman jälkeen; käden jäädessä samalle reiälle se vain säpsähtää.
    const fled = b.state === 'dead' || (b.state === 'hurt' && !b.stay);
    const rise = fled ? 0 : b.state === 'hurt' ? 0.6 : 1;
    b.rise += (rise - b.rise) * Math.min(1, dt * (fled ? 3.6 : 5));
    const down = 1 - b.rise;
    const at = { x: c.x - n.x * down, y: c.y + 0.02 * Math.sin(this.t * 1.3) - 0.8 * down, z: c.z - n.z * down };
    b.face.draw(dt, this.t, at, face, st.eye, b.open, b.state === 'hurt' || b.state === 'dead' ? -1 : b.state === 'reach' || b.state === 'slam' ? 1 : 0.3);
    if (b.face.visible) {
      if (b.rise > 0.8 && Math.random() < dt * 5 * Math.max(0, Math.sin(this.t * 2.1))) st.fx.burst({ n: 1, at: b.face.nose(), dir: { x: n.x, y: -0.25, z: n.z }, speed: 0.35, spread: 0.12, fig: Fig.Puff, color: '#dfe9ff', size: 0.05, grow: 3, life: 1.1, solid: 0.25, drag: 1.2 });
      st.fx.bar({ x: c.x + n.x * 0.62, y: Math.min(home.height - 0.1, c.y + 0.62), z: c.z + n.z * 0.62 }, 0.55, b.hp / b.max, '#ff5a4a', 0.022);
      st.lamp({ x: c.x + n.x * 0.75, y: c.y + 0.15, z: c.z + n.z * 0.75 }, '#cfe0ff', 1.3, 0.9);
    }
    b.hand.visible = b.reach > 0.02;
    // Varsi tulee reiästä naaman vierestä, siltä puolelta, jolla liesi on.
    const along = home.wallPoint(d.e.wall, d.e.u + 0.1, 0, 0);
    const here = home.wallPoint(d.e.wall, d.e.u, 0, 0);
    const side = (along.x - here.x) * (this.at.x - here.x) + (along.z - here.z) * (this.at.z - here.z) > 0 ? 1 : -1;
    if (b.hand.visible) {
      const s = home.wallPoint(d.e.wall, d.e.u + side * 0.27, d.e.v0 + 0.2, -0.3);
      const to = this.at;
      const k = b.reach;
      const dx = to.x - s.x;
      const dz = to.z - s.z;
      b.hand.pos.set(s.x + dx * k * 0.86, s.y * (1 - k) + 0.24 + 0.28 * Math.sin(k * Math.PI), s.z + dz * k * 0.86);
      b.hand.yaw = Math.atan2(dx, dz);
      b.hand.pitch = 0.1 + 0.25 * k;
      const curl = b.state === 'slam' ? 0.9 : 0.25 + 0.2 * Math.sin(this.t * 6);
      for (let i = 0; i < 4; i++) {
        b.hand.joint(`f${i}a`)!.rot.x = curl * 0.7 + 0.1 * Math.sin(this.t * 5 + i);
        b.hand.joint(`f${i}b`)!.rot.x = curl;
      }
      b.hand.joint('ta')!.rot.y = -curl * 0.6;
    }
    if (this.handFlash > 0 && (this.handFlash -= dt) <= 0) b.hand.look(Look.Plain, 0);
    b.arm.draw(home.wallPoint(d.e.wall, d.e.u + side * 0.34, d.e.v0 + 0.1, -0.75), 0.22, home.wallPoint(d.e.wall, d.e.u + side * 0.29, d.e.v0 + 0.2, -0.05));
  }

  // ---- Loppu ----
  private lose(): void {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.dropTool();
    this.c.ui.title('Liesi sammui', '', 'bad');
    this.c.st.setMood({ ...MOODS.night, dark: 0.8, sun: 0.5 });
    this.finish(false);
  }
  private win(): void {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.dropTool();
    this.c.ui.title('Aamu koittaa!', 'Liesi palaa yhä', 'good');
    this.c.st.setMood(MOODS.day);
    for (const w of this.towers) {
      w.out = 0;
      w.body?.play('cheer');
    }
    this.finish(true);
  }
  private finish(won: boolean): void {
    const k = this.hp / this.maxHp;
    const waves = this.wave + (won ? 1 : 0);
    const rows: [string, string][] = [['Torjuttuja', String(this.kills)], ['Lieden hehku', `${Math.round(k * 100)} %`], ['Omat osumat', `${this.own} / ${this.shots}`]];
    // Pisteisiin vaikuttavat lieden hehku, säästetyt kipinät ja oma heittotarkkuus.
    const aim = (this.own / Math.max(1, this.shots)) * Math.min(1, this.own / Math.max(1, this.kills));
    if (this.raid) {
      this.raid.finish(won);
      const left = Math.max(0, Math.min(RAID.time, this.raid.clock));
      return this.c.end(
        won
          ? { won, stars: k >= 0.9 ? 3 : k >= 0.5 ? 2 : 1, title: this.fled ? 'Kaveri luovutti!' : 'Koti kesti!', text: this.fled ? 'Hyökkääjän yhteys katkesi, joten voitto on sinun.' : 'Aamu koitti ennen kuin kaverisi ehti sammuttaa lieden.', rows }
          : { won, stars: 0, title: 'Kaverisi sammutti lieden', text: 'Hän näkee, missä seisot ja mihin katsot. Vaihda paikkaa ja pidä puolustajia joka puolella huonetta.', rows: [['Kestit', `${Math.floor((RAID.time - left) / 60)}:${String(Math.floor((RAID.time - left) % 60)).padStart(2, '0')}`], ...rows], hero: 'hiisi' },
      );
    }
    const o: Outcome = this.isEndless
      ? { won: true, stars: this.wave >= 12 ? 3 : this.wave >= 8 ? 2 : this.wave >= 4 ? 1 : 0, title: `${this.wave} aaltoa!`, text: this.wave >= 8 ? 'Koti kesti pidempään kuin moni linna.' : 'Yö oli tällä kertaa pidempi. Nosta puolustajat korkealle ja muuraa reiät.', rows: [['Aaltoja', String(this.wave)], ...rows], score: this.wave * 100 + Math.round(this.kills * 0.4 + aim * 9) * 10 }
      : won
        ? { won, stars: k >= 0.9 ? 3 : k >= 0.5 ? 2 : 1, title: k >= 0.9 ? 'Täydellinen puolustus!' : 'Koti pelastui!', text: k >= 0.9 ? 'Yksikään hiisi ei ehtinyt lämmitellä.' : 'Liesi hiipui, mutta ei sammunut. Kolme tähteä saa, kun hehku pysyy yli 90 prosentissa.', rows, score: points(true, k * 0.45 + Math.min(1, this.coins / 300) * 0.2 + aim * 0.35) }
        : { won, stars: 0, title: 'Liesi sammui', text: 'Vinkki: laita jouset korkealle, josta ne näkevät koko reitin, ja heitä itse lumipalloja koko ajan.', rows: [['Aaltoja', String(waves)], ...rows], score: points(false, (waves / this.night.waves.length) * 0.7 + Math.min(1, this.kills / 60) * 0.2), hero: 'halla' };
    this.c.end(o);
  }

  // ---- Ruutu ----
  update(dt: number): void {
    const { st, snd, ui } = this.c;
    this.t += dt;
    this.cool = Math.max(0, this.cool - dt);
    this.hurt = Math.max(0, this.hurt - dt * 1.4);
    this.coach?.update(dt);
    this.outside.update(this.t);
    this.updateDoors(dt);
    this.updateFoes(dt);
    this.updateTowers(dt);
    this.updateBalls(dt);
    this.updateBoss(dt);
    this.works.update(dt);
    if (this.ghost && this.tool) {
      this.aimGhost();
      const g = this.ghost;
      const at = g.at;
      g.rig.visible = !!at;
      if (at) {
        const c = g.ok ? '#7fe07a' : '#ff6a55';
        g.rig.pos.set(at.x, at.y + 0.012 + 0.008 * Math.sin(this.t * 5), at.z);
        const yaw = Math.atan2(this.at.x - at.x, this.at.z - at.z);
        if (g.rig instanceof Puppet) {
          g.rig.face = yaw;
          g.rig.ghost = 0.5;
          g.rig.update(dt);
        } else {
          g.rig.yaw = yaw;
          g.rig.look(Look.Ghost, 0.5);
          g.rig.write();
        }
        st.fx.ring(at, 0.085, c, { width: 0.2, fill: 0.3 });
        st.fx.ring({ x: at.x, y: at.y, z: at.z }, rangeOf(this.tool, at.y, 1), '#ffc23d', { width: 0.012, dash: 40, spin: 0.01, alpha: 0.8 });
        this.mask.show(g.ok ? 1 : 0.35);
        ui.mark(st, 'range', { x: at.x, y: at.y + 0.24, z: at.z }, at.y > 0.15 ? `Kantama ${rangeOf(this.tool, at.y, 1).toFixed(1).replace('.', ',')} m` : 'Korkealta yltää kauemmas', g.ok ? 'good' : 'bad');
      } else {
        g.rig.write();
        this.mask.show(0);
      }
    } else if (this.picked) this.mask.show(0.8);
    // Kellon aallot ja muurarin tiilet
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      w.t += dt * 1.5;
      if (w.t >= 1) {
        this.waves.splice(i, 1);
        continue;
      }
      st.fx.wave({ x: w.p.x, y: w.p.y + 0.02, z: w.p.z }, w.r * w.t, '#ffd75e', 1 - w.t, 0.25);
      if (w.p.y > 0.1) st.fx.wave({ x: w.p.x, y: 0.01, z: w.p.z }, w.r * w.t, '#ffd75e', 1 - w.t, 0.25);
    }
    for (let i = this.bricks.length - 1; i >= 0; i--) {
      const b = this.bricks[i];
      b.t += dt * 2.6;
      if (b.t >= 1) {
        st.toys.remove(b.id);
        snd.sfx('place', 0.5);
        bursts.dust(st.fx, b.b, 0.35);
        this.bricks.splice(i, 1);
        continue;
      }
      const p = new THREE.Vector3().lerpVectors(b.a, b.b, b.t);
      p.y += Math.sin(b.t * Math.PI) * 0.22;
      st.toys.set(b.id, m4.compose(p, q4.setFromEuler(new THREE.Euler(b.t * 7, b.t * 5, 0)), new THREE.Vector3(0.35, 0.45, 0.45)));
    }
    // Kipinät lentävät lieden kautta kukkaroon.
    for (let i = this.motes.length - 1; i >= 0; i--) {
      const m = this.motes[i];
      m.t += dt;
      if (m.t < 0) continue;
      const to = new THREE.Vector3(this.at.x, 0.3, this.at.z);
      if (m.t < 0.35) m.v.y -= 2.4 * dt;
      else m.v.lerp(to.clone().sub(m.p).normalize().multiplyScalar(2.6), Math.min(1, dt * 8));
      m.p.addScaledVector(m.v, dt);
      st.fx.mark(Fig.Star, m.p, 0.026, '#ffd23d', 1, 0.2, m.t * 4);
      if (m.t > 0.4 && m.p.distanceTo(to) < 0.09) {
        if (m.n) {
          this.coins += m.n;
          snd.sfx('coin', 0.6);
          this.status();
        }
        this.motes.splice(i, 1);
      }
    }
    for (let i = this.drifts.length - 1; i >= 0; i--) {
      const d = this.drifts[i];
      d.t += dt;
      const k = d.t > 6 ? 1 - (d.t - 6) / 1.5 : Math.min(1, d.t * 9);
      if (k <= 0) {
        st.toys.remove(d.id);
        this.drifts.splice(i, 1);
      } else st.toys.set(d.id, m4.copy(d.m).scale(new THREE.Vector3(k, k, k)));
    }
    this.drawHearth(dt);
    this.flow(dt);
  }
  private drawHearth(dt: number): void {
    const { st } = this.c;
    const k = this.hp / this.maxHp;
    this.flame += ((this.phase === 'over' && k <= 0 ? 0 : 0.45 + 0.55 * k) - this.flame) * Math.min(1, dt * 2.5);
    const fl = this.hearth.joint('flame');
    const w = 0.92 + 0.08 * Math.sin(this.t * 13) + 0.05 * Math.sin(this.t * 23.7);
    if (fl) {
      fl.scale = Math.max(0.01, this.flame * 1.25 * w);
      fl.rot.y = this.t * 1.7;
    }
    this.hearth.roll = this.hurt * 0.05 * Math.sin(this.t * 40);
    this.hearth.write();
    const f = this.flame;
    const front = { x: this.at.x + Math.sin(this.hearth.yaw) * 0.12, y: 0.14, z: this.at.z + Math.cos(this.hearth.yaw) * 0.12 };
    if (f > 0.03) {
      st.lamp(front, '#ff9238', 0.7 + 1.25 * f, 1.5 * f * w);
      st.fx.mark(Fig.Glow, { x: front.x, y: 0.1, z: front.z }, 0.15 * f * w, '#ff8a2a', 0.5);
      if (Math.random() < dt * 7 * f) st.fx.burst({ n: 1, at: { x: this.at.x, y: 0.42, z: this.at.z }, dir: { x: 0, y: 1, z: 0 }, speed: 0.2, spread: 0.06, fig: Fig.Star, color: '#ffc04a', color2: '#ff5a1a', size: 0.011, life: 1.3, gravity: -0.05, drag: 0.6 });
      if (Math.random() < dt * 5) st.fx.burst({ n: 1, at: { x: this.at.x, y: 0.42, z: this.at.z }, dir: { x: 0.1, y: 1, z: 0 }, speed: 0.13, spread: 0.03, fig: Fig.Puff, color: '#6d6776', size: 0.022, grow: 3, life: 1.8, solid: 0.8, drag: 0.4 });
    }
    this.c.ui.edge(k < 0.3 && this.phase !== 'over' ? 0.4 + 0.25 * Math.sin(this.t * 4) : this.hurt * 0.6);
  }
  private flow(dt: number): void {
    const { ui, snd } = this.c;
    if (this.raid) return this.duel(dt, this.raid);
    if (this.phase === 'fight') {
      const busy = this.foes.length || this.boss || this.doors.some((d) => d.queue.length || d.state === 'knock');
      if (!busy) {
        const last = !this.isEndless && this.wave >= this.night.waves.length - 1;
        if (last) return this.win();
        this.phase = 'calm';
        this.timer = 11;
        const bonus = 25 + this.wave * 5;
        this.coins += bonus;
        snd.heat = 0.35;
        snd.sfx('star', 0.7);
        ui.title('Aalto torjuttu', `+${bonus} kipinää`, 'good');
        this.status();
        const go = ui.button('hk-btn.accent', icon('bolt'), 'Seuraava aalto');
        go.addEventListener('click', () => this.nextWave());
        ui.extra.replaceChildren(go);
        this.go = go;
      }
    } else if (this.phase === 'calm') {
      this.timer -= dt;
      if (this.go) this.go.lastChild!.textContent = `Seuraava aalto ${Math.max(0, Math.ceil(this.timer))}`;
      if (this.timer <= 0) this.nextWave();
    }
  }
  private go: HTMLButtonElement | null = null;

  // ---- Kaverin hyökkäys ----
  private duel(dt: number, r: RaidHost): void {
    const { ui, snd } = this.c;
    r.update(dt);
    if (this.phase === 'over') return;
    const left = Math.max(0, r.clock);
    const prep = left - RAID.time;
    ui.chip('clock', 'clock', prep > 0 ? `Alkaa ${Math.ceil(prep)}` : `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`, { color: '#8fd0ff', hot: prep <= 0 && left < 20 });
    if (prep <= 0 && prep + dt > 0) {
      ui.title('Hyökkäys alkaa!', 'Kuuntele, mistä koputetaan', 'bad');
      snd.sfx('warn');
    }
    if (left < 30 && left + dt >= 30) {
      ui.title('Puoli minuuttia aamuun', 'Pidä liesi palamassa');
      snd.sfx('warn', 0.7);
    }
    snd.heat = prep > 0 ? 0.35 : Math.min(1, 0.45 + this.foes.length * 0.03 + (left < 60 ? 0.2 : 0));
    // Kipinöitä tulee hieman koko ajan, ettei hiljainen hyökkääjä voita odottamalla.
    this.income += dt;
    if (this.income > 5) {
      this.income -= 5;
      this.coins += 6;
      this.status();
    }
    if (left <= 0) this.win();
  }
  /** Kaverin valittavat murtokohdat: aivan lieden vieressä olevat jäävät pois, jotta puolustaja ehtii väliin. */
  readonly spots: Entry[];
  get hearthAt(): [number, number, number] {
    return [this.at.x, this.at.z, this.hearth.yaw];
  }
  get busyDoors(): number {
    return this.doors.filter((d) => d.state !== 'shut').length;
  }
  raidHole(i: number, power: number): number {
    const e = this.spots[i];
    if (!e || this.phase !== 'fight') return 0;
    const old = this.doors.find((d) => d.e.wall === e.wall && Math.abs(d.e.u - e.u) < 0.6);
    if (old) {
      // Muurattu reikä aukeaa uudestaan halvemmalla.
      if (old.state !== 'shut' || power < RAID.reopen) return 0;
      old.state = 'knock';
      old.t = 0;
      old.span = RAID.knock * 0.7;
      old.held = 0;
      return RAID.reopen;
    }
    if (power < RAID.hole) return 0;
    const d = this.knock(e, RAID.knock);
    d.gap = 0.6;
    return RAID.hole;
  }
  raidSend(k: Mob, n: number, i: number): boolean {
    const d = this.doors[i];
    if (!d || d.state === 'shut' || this.phase !== 'fight') return false;
    for (let q = 0; q < n; q++) d.queue.push(k);
    d.gap = k === 'peikko' ? 1 : 0.6;
    return true;
  }
  raidGiant(i: number): boolean {
    const e = this.spots[i];
    if (!e || this.boss || this.phase !== 'fight') return false;
    const old = this.doors.find((d) => d.e.wall === e.wall && Math.abs(d.e.u - e.u) < 0.75);
    const d = old ?? this.knock(e, 9);
    if (old && old.state !== 'knock') {
      old.state = 'knock';
      old.t = 0;
    }
    this.summon(d);
    d.span = 9;
    this.c.ui.title('Jättiläinen!', 'Kaverisi herätti sen. Osu silmään!', 'bad');
    this.c.snd.sfx('roar', 0.8);
    return true;
  }
  raidLaugh(i: number): void {
    const { ui, snd } = this.c;
    const d = this.doors[i];
    const p = d ? this.doorPoint(d) : { x: this.at.x, y: 0.6, z: this.at.z };
    snd.sfx('laugh', 1, 0.8);
    ui.pop({ ...p, y: p.y + 0.3 }, 'Hä hä hää!', 'bad');
  }
  raidAway(gone: boolean): void {
    const { ui } = this.c;
    if (gone) ui.say('Kaverin yhteys pätkii. Odotetaan hetki.', 1.2);
  }
  /** Kaveri ei palannut: talo voittaa. */
  raidForfeit(): void {
    if (this.phase === 'over') return;
    this.fled = true;
    this.win();
  }
  private fled = false;
  /** Tilannekuva kaverin puhelimelle. */
  raidSnap(): Pick<Snap, 'p' | 'hp' | 'f' | 'w' | 'd' | 'e' | 'b' | 's' | 'k'> {
    const { st } = this.c;
    const c = (v: number) => Math.round(v * 100);
    const deg = (v: number) => Math.round((Math.atan2(Math.sin(v), Math.cos(v)) * 180) / Math.PI);
    const state = (f: Foe): number => (f.state === 'die' ? 3 : f.stun > 0 ? 4 : f.state === 'rope' ? 1 : f.state === 'hit' ? 2 : f.state === 'fall' ? 6 : f.slow > 0 ? 5 : 0);
    const b = this.boss;
    return {
      p: this.phase === 'over' ? 'over' : this.raid && this.raid.clock > RAID.time ? 'prep' : 'fight',
      hp: Math.ceil(this.hp),
      f: this.foes.map((f) => [f.id, MOB_LIST.indexOf(f.kind), c(f.p.pos.x), c(f.p.pos.y), c(f.p.pos.z), deg(f.p.face), state(f), Math.round((f.hp / f.max) * 100)]),
      w: this.towers.map((w) => [w.id, KIND_LIST.indexOf(w.kind), w.lvl, c(w.at.x), c(w.at.y), c(w.at.z), deg(w.aim), w.out > 0 ? 0 : w.hp]),
      d: this.doors.map((d) => [this.spots.indexOf(d.e), DOOR_STATES.indexOf(d.state), Math.round(d.state === 'knock' ? Math.min(1, d.t / d.span) * 100 : this.works.openness(d.b) * 100), d.queue.length]),
      e: [c(st.eye.x), c(st.eye.y), c(st.eye.z), deg(Math.atan2(st.gaze.x, st.gaze.z))],
      ...(b ? { b: [this.doors.indexOf(b.door), Math.round(b.open * 100), Math.round(b.reach * 100), Math.round((b.hp / b.max) * 100), ['gone', 'peek', 'reach', 'slam', 'hurt', 'dead'].indexOf(b.state)] } : {}),
      ...(this.shotLog.length ? { s: this.shotLog.splice(0).slice(-10) } : {}),
      k: this.kills,
    };
  }
  /** Heitto näkyy myös kaverin puhelimella. */
  private logShot(kind: number, a: P3, b: P3, t: number): void {
    if (!this.raid) return;
    const c = (v: number) => Math.round(v * 100);
    this.shotLog.push([kind, c(a.x), c(a.y), c(a.z), c(b.x), c(b.y), c(b.z), c(t)]);
  }

  /** Testipelaaja: rakentaa hyville paikoille ja heittää lumipalloja ihmisen tahtiin. skill 0–1. */
  /** Paikka, josta näkee eniten vihollisten reittejä. */
  private goodSpot(kind: Kind, skill: number): { at: P3; pl: Platform } | null {
    const { home } = this.c;
    let best: { at: P3; pl: Platform } | null = null;
    let score = 0;
    for (const pl of home.platforms) {
      for (const s of home.spots(pl, 0.07, 8, 0.05)) {
        if (this.towers.some((w) => dist2(w.at, s) < 0.2 && Math.abs(w.at.y - s.y) < 0.1) || dist2(s, this.at) < 0.3) continue;
        let n = 0;
        const r = rangeOf(kind, s.y, 1);
        for (const e of this.entries.filter((_, i) => i % 3 === 0)) for (const q of e.path) if (dist2(q, s) < r && home.los({ x: s.x, y: s.y + 0.12, z: s.z }, { x: q.x, y: 0.08, z: q.z })) n++;
        n *= skill + (1 - skill) * 2 * Math.random();
        if (n > score) {
          score = n;
          best = { at: { x: s.x, y: s.y, z: s.z }, pl };
        }
      }
    }
    return best;
  }
  bot(dt: number, skill = 0.6): void {
    const { home } = this.c;
    this.botT -= dt;
    if (this.botT <= 0) {
      this.botT = 1.4 - 0.7 * skill;
      const want: Kind[] = ['jousi', 'tykki', 'jousi', 'kello', 'jousi', 'muurari', 'tykki', 'jousi'];
      const wish = want[this.towers.length % want.length];
      const kind = this.night.tools.includes(wish) ? wish : 'jousi';
      if (this.towers.length < 4 + 4 * skill && this.coins >= TOWERS[kind].cost) {
        const best = this.goodSpot(kind, skill);
        if (best) {
          this.coins -= TOWERS[kind].cost;
          this.addTower(kind, best.at, best.pl);
        }
      } else if (this.towers.length >= 3) {
        const w = this.towers.filter((x) => x.lvl < MAX_LVL).sort((a, b) => a.lvl - b.lvl)[0];
        if (w && this.coins >= this.upCost(w)) this.upgrade(w);
      }
      if (this.phase === 'prep' && this.coins < TOWERS[kind].cost) this.nextWave();
    }
    this.throwT -= dt;
    if (this.throwT > 0) return;
    this.throwT = 1.5 - 0.9 * skill;
    const foe = this.foes.filter((x) => x.state !== 'die').sort((a, b) => dist2(a.p.pos, this.at) - dist2(b.p.pos, this.at))[0];
    const b = this.boss;
    const aim = b?.state === 'reach' ? b.hand.pos.clone() : b && b.open > 0.4 && (!foe || Math.random() < 0.6) ? b.eye.pos.clone() : foe ? foe.p.pos.clone().setY(foe.p.pos.y + 0.08) : null;
    if (!aim) return;
    // Pelaaja kävelee kohteen lähelle näköyhteyden päähän.
    const n = b && aim.equals(b.eye.pos) ? home.wallNormal(b.door.e.wall) : { x: this.at.x - aim.x, z: this.at.z - aim.z };
    const l = Math.hypot(n.x, n.z) || 1;
    const eye = new THREE.Vector3(aim.x + (n.x / l) * 1.5, 1.4, aim.z + (n.z / l) * 1.5);
    if (!home.inside(eye)) eye.set(this.at.x, 1.4, this.at.z);
    const miss = Math.random() < 0.45 * (1 - skill) ? 0.7 : 0.05;
    aim.x += (Math.random() - 0.5) * miss;
    aim.z += (Math.random() - 0.5) * miss;
    this.throwBall(eye, aim.sub(eye).normalize());
  }
  private botT = 0;
  private throwT = 0;
  get info(): object {
    return { pace: +this.pace.toFixed(2), phase: this.phase, wave: this.wave, hp: this.hp, coins: this.coins, foes: this.foes.length, towers: this.towers.length, kills: this.kills, doors: this.doors.map((d) => `${d.state}:${d.queue.length}`), entries: this.entries.length, t: +this.t.toFixed(1), boss: this.boss ? `${this.boss.state} ${this.boss.hp}` : '' };
  }

  dispose(): void {
    this.dropTool();
    this.hearth.remove();
    this.foes.forEach((f) => f.p.remove());
    [...this.towers].forEach((w) => this.removeTower(w));
    const { toys } = this.c.st;
    this.balls.forEach((b) => toys.remove(b.id));
    this.bricks.forEach((b) => toys.remove(b.id));
    this.drifts.forEach((d) => toys.remove(d.id));
    this.boss?.face.remove();
    this.boss?.arm.remove();
    this.works.dispose();
    this.outside.dispose();
    this.mask.dispose();
  }
}

/** Säteen etäisyys pisteestä. */
function near(o: THREE.Vector3, d: THREE.Vector3, p: THREE.Vector3): number {
  const c = new THREE.Vector3().copy(p).sub(o);
  const t = c.dot(d);
  return t < 0 ? 9 : c.addScaledVector(d, -t).length();
}
const length = (p: P2[]): number => p.reduce((s, q, i) => (i ? s + dist2(q, p[i - 1]) : 0), 0);
const smooth = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
/** Seinä, jonka lähellä piste on. */
function nearestWall(corners: P2[], p: P2): number {
  let best = 0;
  let bd = 1e9;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l2));
    const d = Math.hypot(p.x - a.x - (b.x - a.x) * t, p.z - a.z - (b.z - a.z) * t);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

export const LIESI: GameDef = {
  id: 'liesi',
  title: 'Muurinmurtajat',
  tagline: 'Seinät murtuvat yöllä. Puolusta kotiliettä!',
  accent: '#e0452f',
  hero: 'hiisi',
  tune: 'liesi',
  how: [
    { pic: 'liesi', text: 'Pidä kotiliesi palamassa aamuun asti. Viholliset tulevat sisään oikeista seinistäsi.' },
    { pic: 'jousi', text: 'Sijoita puolustajia sohvalle, pöydille ja hyllyille. Korkealta yltää kauemmas, mutta huonekalut peittävät näkymän.' },
    { pic: 'lumipallo', text: 'Heitä itse lumipalloja napauttamalla. Ne lentävät myös reiästä ulos.' },
    { icon: 'spark', text: 'Kaatuneista saa kipinöitä. Osta lisää väkeä tai napauta puolustajaa ja paranna sitä.' },
  ],
  levels: NIGHTS.map(({ name, goal }) => ({ name, goal })),
  net: 'Kaveri hyökkää',
  start: (c, level) => new Siege(c, level),
};
