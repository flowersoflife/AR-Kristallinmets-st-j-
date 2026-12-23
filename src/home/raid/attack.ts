import * as THREE from 'three';
import type { P2, P3 } from '../../room/geom';
import { Orchestra, TUNES } from '../engine/audio';
import { Away, keepAwake } from '../engine/awake';
import { type Breach, WallWorks, wallPaint } from '../engine/breach';
import { Fig, bursts } from '../engine/fx';
import { GiantArm, GiantFace } from '../engine/giant';
import { Outside } from '../engine/outside';
import { dist2 } from '../engine/play';
import { Puppet, Rig } from '../engine/puppet';
import { MOODS, type Mood, Stage, type Touch } from '../engine/stage';
import type { ToyData } from '../engine/toys';
import { Ui, h, icon, pic } from '../engine/ui';
import { MOBS, TOWERS, mobBody, towerBody } from '../games/liesi';
import type { Home } from '../scan/home';
import { Doll, type House, buildHouse } from './doll';
import { Link } from './link';
import { OrbitDriver } from './orbit';
import { DOOR_STATES, type GuestMsg, type HostMsg, type HouseMsg, KIND_LIST, MOB_LIST, type Order, RAID, SQUADS, type Snap, type Wish } from './rules';

/** Hahmot ovat nukkekodissa hieman todellista isompia, jotta ne erottuvat puhelimen ruudulta. */
const BIG = 2.05;
const RAID_MOOD: Mood = { dark: 0.27, night: '#101c46', sun: 1.25, sunColor: '#b9ccff', env: 0.4, shadow: 0.5 };
/** Jättiläinen seisoo talon takana ja kurkistaa seinän yli. */
const GIANT = 2.7;
const DOOR_W = 0.5;
const DOOR_H = 0.56;
const G = 3.2;
const m4 = new THREE.Matrix4();
const q4 = new THREE.Quaternion();
const v3 = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);
const fwd = new THREE.Vector3(0, 0, 1);

/** Pehmeä siirtymä tilannekuvasta toiseen. */
class Glide {
  readonly at = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private t = 1;
  face = 0;
  private span = 0.18;
  private fresh = true;
  to(x: number, y: number, z: number, deg: number, span: number): void {
    this.b.set(x / 100, y / 100, z / 100);
    if (this.fresh) this.at.copy(this.b);
    this.fresh = false;
    this.a.copy(this.at);
    this.t = 0;
    this.span = span;
    this.face = (deg * Math.PI) / 180;
  }
  step(dt: number): void {
    this.t = Math.min(1.25, this.t + dt / this.span);
    this.at.lerpVectors(this.a, this.b, this.t);
  }
  get speed(): number {
    return this.a.distanceTo(this.b) / this.span;
  }
}
interface Enemy {
  k: number;
  p: Puppet;
  g: Glide;
  state: number;
  hp: number;
  bar: number;
  gone: number;
  cool: number;
}
interface Guard {
  k: number;
  body: Rig;
  stand: Rig;
  at: P3;
  aim: number;
  lvl: number;
  out: boolean;
  born: number;
}
interface Hole {
  e: number;
  wall: number;
  u: number;
  v0: number;
  b: Breach;
  state: (typeof DOOR_STATES)[number];
  k: number;
  queue: number;
  beat: number;
  crew: Puppet[];
}
interface Shot {
  id: number;
  a: THREE.Vector3;
  b: THREE.Vector3;
  t: number;
  span: number;
  kind: number;
}

/** Hyökkääjän näkymä: kaverin huone nukkekotina. Kaikki lasketaan kaverin puhelimessa, täällä näytetään tilannekuvat. */
class Attack {
  over: 0 | 1 | null = null;
  kills = 0;
  private readonly home: Home;
  private readonly doll: Doll;
  private readonly works: WallWorks;
  private readonly outside: Outside;
  private readonly hearth: Rig;
  private readonly at: P3;
  private readonly foes = new Map<number, Enemy>();
  private readonly guards = new Map<number, Guard>();
  private readonly holes: Hole[] = [];
  private readonly shots: Shot[] = [];
  private readonly friend: Puppet;
  private readonly eye = new Glide();
  private readonly cone: THREE.Mesh;
  private readonly shown: number[] = [];
  private snap: Snap | null = null;
  private snapAt = 0;
  private span = 0.18;
  private orders: Order[] = [];
  private n = 0;
  private pick = -1;
  private t = 0;
  private hp = 20;
  private flame = 1;
  private hurt = 0;
  private giant: { p: Puppet; face: GiantFace; arm: GiantArm; reach: number; t: number; hp: number; hole: number } | null = null;
  private giantUsed = false;
  private giantArmed = false;
  private sent = 0;
  private step = 0;
  private stepT = 0;
  private laughT = 0;
  private hereAt = 0;
  private press: { e: number; t: number } | null = null;

  constructor(
    private readonly st: Stage,
    private readonly ui: Ui,
    private readonly snd: Orchestra,
    private readonly link: Link<HostMsg, GuestMsg>,
    private readonly msg: HouseMsg,
    house: House,
  ) {
    const { home } = house;
    this.home = home;
    st.setHome(home, wallPaint);
    st.setMood(RAID_MOOD, true);
    this.at = { x: msg.h[0], y: 0, z: msg.h[1] };
    this.doll = new Doll(house, this.at);
    st.root.add(this.doll.group);
    this.works = new WallWorks(home, st.toys, st.fx);
    this.outside = new Outside(home, st.toys, 0.5);
    st.root.add(this.outside.group);
    this.hearth = new Rig(st.toys, 'liesi', '#ffffff', 0.52);
    this.hearth.pos.set(this.at.x, 0, this.at.z);
    this.hearth.yaw = msg.h[2];
    this.friend = new Puppet(st.toys, 'tonttu', '#3f8cff', 0.78);
    this.friend.visible = false;
    this.cone = cone();
    st.root.add(this.cone);
    // Seinillä hehkuvat kohdat, joista pääsee läpi: harvennettuna, mutta napautus löytää väleistäkin.
    msg.e.forEach(([w, u], i) => {
      if (this.shown.every((k) => msg.e[k][0] !== w || Math.abs(msg.e[k][1] - u) > 52)) this.shown.push(i);
    });
    ui.accent('#7a4fc0');
    ui.setTools([...SQUADS.map((s, i) => ({ id: `s${i}`, pic: s.kind, name: s.name, cost: s.cost })), { id: 'giant', pic: 'jatti', name: 'Jätti', cost: RAID.giant }]);
    ui.onTool = (id) => this.tool(id);
    st.handler = { down: (t) => this.down(t), up: () => (this.press = null), tap: (t) => this.tap(t) };
    ui.title('Hyökkää!', 'Sammuta kaverisi kotiliesi');
  }

  // ---- Viestit ----
  take(s: Snap): void {
    if (s.id !== this.msg.id || (this.over !== null && s.r === undefined)) return;
    const now = performance.now();
    if (this.snapAt) this.span += (Math.max(0.1, Math.min(0.5, (now - this.snapAt) / 1000)) - this.span) * 0.2;
    this.snapAt = now;
    this.snap = s;
    this.orders = this.orders.filter((o) => o.n > s.ack);
    this.kills = s.k ?? this.kills;
    this.readHoles(s);
    this.readFoes(s);
    this.readGuards(s);
    for (const q of s.s ?? []) this.shoot(q);
    this.eye.to(s.e[0], s.e[1], s.e[2], s.e[3], this.span);
    if (s.hp < this.hp) this.scorch(this.hp - s.hp);
    this.hp = s.hp;
    this.readGiant(s);
    if (s.r !== undefined && this.over === null) this.finish(s.r);
  }
  /** Lähettää käskyt uudestaan, kunnes talo kuittaa ne. */
  heartbeat(): void {
    const now = performance.now();
    if (now - this.hereAt < (this.orders.length ? 220 : 700)) return;
    this.hereAt = now;
    this.link.send({ t: 'here', id: this.msg.id, o: this.orders.slice(-12) });
  }
  private wish(w: Wish): void {
    this.orders.push({ ...w, n: ++this.n } as Order);
    this.hereAt = 0;
  }

  private get orbit(): OrbitDriver | null {
    return this.st.driver instanceof OrbitDriver ? this.st.driver : null;
  }
  private point(e: number, y = 0.28, inward = 0): P3 {
    const [w, u, v0] = this.msg.e[e];
    return this.home.wallPoint(w, u / 100, v0 / 100 + y, inward);
  }
  private readHoles(s: Snap): void {
    const { st, snd, ui } = this;
    s.d.forEach(([e, state, k, queue], i) => {
      let q = this.holes[i];
      if (!q) {
        if (!this.msg.e[e]) return;
        const [wall, u, v0] = this.msg.e[e];
        const wide = s.b?.[0] === i;
        q = this.holes[i] = { e, wall, u: u / 100, v0: v0 / 100, b: this.works.plan(wall, u / 100, v0 / 100, wide ? 0.92 : DOOR_W, wide ? 0.95 : DOOR_H), state: 'knock', k: 0, queue: 0, beat: 0, crew: [] };
        this.pick = i;
      }
      q.queue = queue;
      const was = q.state;
      q.state = DOOR_STATES[state] ?? 'shut';
      if (q.state === 'knock') {
        q.k = k / 100;
        if (was !== 'knock') this.works.repair(q.b, 99);
      } else if (was === 'knock' && q.state === 'open') {
        this.works.open(q.b, 99);
        snd.sfx('crash');
        st.fx.burst({ n: 24, at: this.point(q.e, 0.25), dir: this.home.wallNormal(q.wall), speed: 1.1, spread: 0.6, fig: Fig.Puff, color: '#f2f6ff', color2: '#c8d4e8', size: 0.12, grow: 2.6, life: 1.3, solid: 0.7, drag: 2.6, area: 0.2 });
        ui.pop(this.point(q.e, 0.7), 'Murtui!', 'gold');
      } else if (was !== 'shut' && q.state === 'shut') {
        this.works.repair(q.b, 99);
        snd.sfx('deny');
        ui.pop(this.point(q.e, 0.7), 'Muurattu umpeen!', 'bad');
        if (this.pick === i) this.pick = this.holes.findIndex((x) => x && x.state !== 'shut');
      }
    });
  }
  private readFoes(s: Snap): void {
    const { st, snd } = this;
    const live = new Set<number>();
    for (const [id, k, x, y, z, deg, state, hp] of s.f) {
      live.add(id);
      let f = this.foes.get(id);
      if (!f) {
        f = { k, p: mobBody(st.toys, MOB_LIST[k], MOBS[MOB_LIST[k]].size * BIG), g: new Glide(), state, hp, bar: 0, gone: 0, cool: 0 };
        this.foes.set(id, f);
      }
      f.g.to(x, y, z, deg, this.span);
      if (hp < f.hp) {
        f.bar = 2.5;
        f.p.flash();
      }
      f.hp = hp;
      if (state === 3 && f.state !== 3) this.fall(f);
      f.state = state;
    }
    for (const f of this.foes.values()) if (!f.gone && ![...live].some((id) => this.foes.get(id) === f)) this.fall(f);
    if (s.f.length) snd.heat = Math.min(1, 0.45 + s.f.length * 0.03);
  }
  private fall(f: Enemy): void {
    if (f.gone) return;
    f.gone = 0.001;
    f.p.mode = 'stun';
    f.p.drop();
    this.snd.sfx('die', 0.5, 0.85 + Math.random() * 0.3);
    bursts.magic(this.st.fx, { x: f.g.at.x, y: f.g.at.y + 0.12, z: f.g.at.z }, '#a8dcff', 0.9);
  }
  private readGuards(s: Snap): void {
    const { st, snd } = this;
    const live = new Set<number>();
    for (const [id, k, lvl, x, y, z, deg, hp] of s.w) {
      live.add(id);
      let g = this.guards.get(id);
      if (!g) {
        const at = { x: x / 100, y: y / 100, z: z / 100 };
        const small = KIND_LIST[k] === 'jousi' || KIND_LIST[k] === 'muurari';
        g = { k, body: towerBody(st.toys, KIND_LIST[k]), stand: new Rig(st.toys, 'lava', '#ffffff', (small ? 0.27 : 0.34) * 1.8), at, aim: 0, lvl, out: false, born: 0 };
        g.body.size *= 1.85;
        g.stand.pos.set(at.x, at.y - 0.035, at.z);
        g.stand.squash.y = 0.6;
        if (g.body instanceof Puppet) g.body.put(at, (deg * Math.PI) / 180);
        else g.body.pos.set(at.x, at.y, at.z);
        this.guards.set(id, g);
        bursts.dust(st.fx, at, 0.8, '#fff4dc');
        snd.sfx('place', 0.6);
      }
      g.aim = (deg * Math.PI) / 180;
      if (lvl > g.lvl) bursts.magic(st.fx, { x: g.at.x, y: g.at.y + 0.15, z: g.at.z }, '#ffc23d', 1);
      g.lvl = lvl;
      if (hp === 0 && !g.out) {
        this.ui.pop({ x: g.at.x, y: g.at.y + 0.4, z: g.at.z }, 'Pyörtyi!', 'good');
        snd.sfx('lost', 0.6);
      }
      g.out = hp === 0;
    }
    for (const [id, g] of this.guards) if (!live.has(id)) {
      bursts.dust(st.fx, g.at, 0.7);
      g.body.remove();
      g.stand.remove();
      this.guards.delete(id);
    }
  }
  private shoot([kind, ax, ay, az, bx, by, bz, cs]: number[]): void {
    const { st, snd } = this;
    this.shots.push({ id: st.toys.add(kind === 1 ? 'arrow' : 'lumipallo'), a: new THREE.Vector3(ax, ay, az).divideScalar(100), b: new THREE.Vector3(bx, by, bz).divideScalar(100), t: 0, span: Math.max(0.12, cs / 100), kind });
    snd.sfx(kind === 0 ? 'throw' : kind === 1 ? 'bow' : 'cannon', kind === 0 ? 0.5 : 0.25);
  }
  private scorch(n: number): void {
    const { st, snd, ui } = this;
    this.hurt = 1;
    this.flame = 0.4;
    snd.sfx('hiss', 0.8);
    snd.sfx('coin', 0.7);
    ui.flash('#ffc23d');
    ui.pop({ x: this.at.x, y: 0.7, z: this.at.z }, `-${n}`, 'gold');
    st.fx.burst({ n: 9, at: { x: this.at.x, y: 0.2, z: this.at.z }, spread: 0.6, fig: Fig.Puff, color: '#6a6470', size: 0.07, grow: 2.4, life: 1, solid: 0.7, gravity: -0.4 });
  }
  private readGiant(s: Snap): void {
    const { st, snd } = this;
    if (s.b && !this.giant) {
      this.giant = { p: new Puppet(st.toys, 'peikko', '#86b9bd', GIANT), face: new GiantFace(st.toys, GIANT * 0.18), arm: new GiantArm(st.toys, 0.7), reach: 0, t: 0, hp: 100, hole: -1 };
      this.giantUsed = true;
      snd.sfx('roar');
    } else if (!s.b && this.giant) {
      this.orbit?.back();
      bursts.dust(st.fx, this.giant.p.pos, 2.5);
      this.dropGiant();
    }
    // Jättiläinen näkyy parhaiten, kun sen seinä on kuvan takaosassa. Kun se siirtyy toisen seinän taakse, kamera
    // seuraa, ellei pelaaja ole jo ottanut kuvaa haltuunsa.
    const g = this.giant;
    const q = s.b && this.holes[s.b[0]];
    if (!g || !s.b || !q || g.hole === s.b[0]) return;
    if (g.hole < 0 || this.orbit?.led) {
      const n = this.home.wallNormal(q.wall);
      const top = this.home.wallPoint(q.wall, q.u, GIANT * 1.42, -0.3 - 0.62 * GIANT);
      // Vaakaruudulla tila loppuisi kesken ja talo kutistuisi liikaa.
      this.orbit?.face(Math.atan2(n.x, n.z) + 0.24, innerHeight > innerWidth ? top : undefined);
    }
    g.hole = s.b[0];
  }
  private finish(r: 0 | 1): void {
    this.over = r;
    const { ui, snd, st } = this;
    ui.setTools([]);
    ui.extra.replaceChildren();
    st.handler = {};
    if (r) {
      ui.title('Liesi sammui!', 'Hiidet juhlivat', 'good');
      snd.sfx('win');
    } else {
      ui.title('Aamu koitti', 'Talo kesti tällä kertaa', 'bad');
      snd.sfx('lose');
      st.setMood({ ...MOODS.day, dark: 0.1 });
    }
  }

  // ---- Ohjaus ----
  /** Lähin murtokohta sormen alla. */
  private entryAt(x: number, y: number, reach = 46): number {
    let best = -1;
    let bd = reach;
    this.msg.e.forEach((_, i) => {
      const q = this.st.project(this.point(i, 0.22));
      if (!q) return;
      const d = Math.hypot(q.x - x, q.y - y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }
  private holeAt(e: number): number {
    const [w, u] = this.msg.e[e];
    return this.holes.findIndex((q) => q && q.wall === w && Math.abs(q.u - u / 100) < 0.6);
  }
  private down(t: Touch): void {
    const e = this.entryAt(t.x, t.y);
    this.press = e >= 0 ? { e, t: this.t } : null;
  }
  private get active(): number {
    return this.holes.filter((q) => q && q.state !== 'shut').length;
  }
  private tap(t: Touch): void {
    const { ui, snd } = this;
    const s = this.snap;
    if (!s || s.p === 'over') return;
    const e = this.entryAt(t.x, t.y);
    if (e < 0) {
      if (!this.holes.length) ui.say('Napauta hehkuvaa kohtaa seinän juuressa.', 2.5, 'hiisi');
      return;
    }
    const i = this.holeAt(e);
    if (this.giantArmed) return this.wake(e);
    if (i >= 0 && this.holes[i].state !== 'shut') {
      this.pick = i;
      snd.sfx('tap');
      return;
    }
    const cost = i >= 0 ? RAID.reopen : RAID.hole;
    if (this.active >= RAID.holes) {
      snd.sfx('deny');
      ui.say('Kolme reikää on jo auki. Lähetä niistä väkeä sisään.', 2.4);
      return;
    }
    if (s.pw < cost) {
      snd.sfx('deny');
      ui.say(`Reikä vaatii ${cost} voimaa. Voima kertyy itsestään.`, 2.2);
      return;
    }
    this.wish({ a: 'hole', e });
    if (i >= 0) this.pick = i;
    snd.sfx('knock');
    ui.pop(this.point(e, 0.5), `-${cost}`, 'bad');
    bursts.dust(this.st.fx, this.point(e, 0.2), 0.8, '#cfc8c0');
  }
  private wake(e: number): void {
    this.giantArmed = false;
    this.wish({ a: 'giant', e });
    this.snd.sfx('roar', 0.8);
    this.ui.pop(this.point(e, 0.8), `-${RAID.giant}`, 'bad');
  }
  private tool(id: string): void {
    const { ui, snd } = this;
    const s = this.snap;
    if (!s || s.p === 'over') return;
    const no = (t: string) => {
      snd.sfx('deny');
      ui.say(t, 2.4);
    };
    if (id === 'giant') {
      const wait = Math.ceil(RAID.giantAt - (RAID.time - s.c / 10));
      if (this.giantUsed) return no('Jättiläinen herää vain kerran.');
      if (wait > 0) return no(`Jättiläinen herää ${wait} sekunnin päästä.`);
      if (s.pw < RAID.giant) return no(`Jättiläinen vaatii ${RAID.giant} voimaa.`);
      this.giantArmed = !this.giantArmed;
      return;
    }
    const k = +id.slice(1);
    const q = SQUADS[k];
    if (s.p === 'prep') return no('Kaverisi rakentaa vielä. Murra reikä valmiiksi!');
    if (this.pick < 0 || !this.holes[this.pick] || this.holes[this.pick].state === 'shut') return no('Napauta ensin seinää ja murra siihen reikä.');
    if (s.pw < q.cost) return no(`${q.name}: tarvitset ${q.cost} voimaa.`);
    this.wish({ a: 'send', k, d: this.pick });
    this.sent++;
    snd.sfx('laugh', 0.5, 0.9 + 0.2 * Math.random());
    const c = this.holes[this.pick];
    ui.pop(this.point(c.e, 0.6), `+${q.n}`, 'good');
    // Voima näkyy heti, vaikka kuittaus tulee hetken päästä.
    s.pw -= q.cost;
  }
  laugh(): void {
    if (this.t - this.laughT < 4) return;
    this.laughT = this.t;
    this.wish({ a: 'laugh', d: Math.max(0, this.pick) });
    this.snd.sfx('laugh', 0.8, 0.8);
  }

  // ---- Ruutu ----
  update(dt: number): void {
    const { st, ui, home } = this;
    this.t += dt;
    this.stepT += dt;
    this.heartbeat();
    this.doll.update(st.eye, dt);
    this.outside.update(this.t);
    this.works.update(dt);
    this.drawHoles(dt);
    this.drawFoes(dt);
    this.drawGuards(dt);
    this.drawShots(dt);
    this.drawFriend(dt);
    this.drawGiant(dt);
    this.drawHearth(dt);
    this.status();
    this.teach();
    const lag = (performance.now() - this.snapAt) / 1000;
    if (this.over === null && this.snapAt && lag > 2.5) ui.say('Yhteys kaveriin pätkii. Odotetaan hetki.', 0.5);
    else if (this.snap?.z && this.over === null) ui.say('Kaverisi on tauolla.', 0.5);
    // Lumisade talon yllä
    const { w, d } = home.size;
    if (Math.random() < dt * 26) st.fx.burst({ n: 1, at: { x: (Math.random() - 0.5) * (w + 3), y: 2.9, z: (Math.random() - 0.5) * (d + 3) }, dir: { x: 0.2, y: -1, z: 0.1 }, speed: 0.55, spread: 0.1, fig: Fig.Flake, color: '#eaf6ff', size: 0.03, life: 5, drag: 0, spin: 1.5, grow: 1, solid: 0.5 });
  }
  get silent(): number {
    return this.snapAt ? performance.now() - this.snapAt : 0;
  }
  private status(): void {
    const { ui } = this;
    const s = this.snap;
    if (!s || this.over !== null) return;
    const left = s.c / 10;
    const prep = left - RAID.time;
    ui.chip('hp', '@liesi', s.hp, { hot: s.hp <= 5 });
    ui.chip('clock', 'clock', prep > 0 ? `Alkaa ${Math.ceil(prep)}` : `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`, { color: '#8fd0ff', hot: prep <= 0 && left < 20 });
    ui.chip('pw', 'spark', s.pw, { color: '#c79aff', bar: s.pw / RAID.max });
    SQUADS.forEach((q, i) => ui.tool(`s${i}`, { can: s.pw >= q.cost && s.p === 'fight' }));
    const wait = RAID.giantAt - (RAID.time - left);
    ui.tool('giant', { can: !this.giantUsed && wait <= 0 && s.pw >= RAID.giant, on: this.giantArmed, cool: this.giantUsed ? 1 : Math.max(0, Math.min(1, wait / RAID.giantAt)) });
  }
  /** Kolme neuvoa siinä järjestyksessä kuin niitä tarvitaan. */
  private teach(): void {
    const { ui, st } = this;
    if (this.over !== null || !this.snap) return;
    if (this.giantArmed) {
      ui.say('Napauta seinää, jonka takaa jättiläinen kurottaa sisään.', 0.6, 'jatti');
      return;
    }
    // Heräävä jättiläinen kurkistaa seinän yli juuri siitä, missä neuvo muuten olisi.
    if (this.giant && this.giant.t < 6) return;
    const go = (n: number) => {
      this.step = n;
      this.stepT = 0;
    };
    if (this.step === 0) {
      if (this.holes.length) return go(1);
      if (this.stepT > 1.6) ui.say('Napauta seinää, niin hiidet alkavat murtaa siihen reikää.', 0.6, 'hiisi');
      const e = this.best();
      if (e >= 0) ui.mark(st, 'neuvo', this.point(e, 0.62), 'Tästä sisään', 'gold', true);
    } else if (this.step === 1) {
      if (this.sent || (this.foes.size && this.stepT > 12)) return go(2);
      if (this.snap.p === 'fight') ui.say('Valitse alhaalta, keitä lähetät reiästä sisään.', 0.6, 'halla');
      else ui.say('Reikä murtuu kohta. Vedä sormella ja katso taloa joka puolelta.', 0.6, 'hiisi');
    } else if (this.step === 2) {
      ui.say('Sininen valo on kaverisi katse. Murra seuraava reikä hänen selkänsä taakse!', 0.6, 'tonttu');
      if (this.stepT > 6.5) go(3);
    }
  }
  /** Murtokohta, jota kaveri ei katso. */
  private best(): number {
    let best = -1;
    let score = -1e9;
    const f = this.eye;
    for (const i of this.shown) {
      const p = this.point(i);
      const dx = p.x - f.at.x;
      const dz = p.z - f.at.z;
      const l = Math.hypot(dx, dz) || 1;
      const v = -(dx * Math.sin(f.face) + dz * Math.cos(f.face)) / l + 0.12 * l;
      if (v > score) {
        score = v;
        best = i;
      }
    }
    return best;
  }

  private drawHoles(dt: number): void {
    const { st, snd, ui, home } = this;
    const s = this.snap;
    const free = this.active < RAID.holes && this.over === null;
    const beat = 0.5 + 0.5 * Math.sin(this.t * 3.2);
    if (free || this.giantArmed) for (const i of this.shown) {
      if (this.holeAt(i) >= 0 && this.holes[this.holeAt(i)].state !== 'shut') continue;
      const p = this.point(i, 0.02, -0.16);
      const hot = this.press?.e === i;
      st.fx.ring({ x: p.x, y: 0.03, z: p.z }, 0.13 + 0.015 * beat, this.giantArmed ? '#ff6a4a' : '#ffb43d', { width: 0.24, solid: 0.8, alpha: hot ? 1 : 0.7 + 0.3 * beat, fill: hot ? 0.6 : 0.25 });
    }
    if (this.press) {
      const p = this.point(this.press.e, 0.02, -0.16);
      st.fx.ring({ x: p.x, y: 0.035, z: p.z }, 0.2, '#ffffff', { width: 0.2, dash: 8, spin: 0.2, solid: 0.9 });
    }
    this.holes.forEach((q, i) => {
      if (!q) return;
      const n = home.wallNormal(q.wall);
      const out = home.wallPoint(q.wall, q.u, 0, -0.32);
      const mine = i === this.pick && this.over === null;
      if (q.state === 'knock') {
        q.beat += dt;
        const pace = 1.45 - 0.75 * q.k;
        if (q.beat > pace) {
          q.beat = 0;
          this.works.crack(q.b, 0.12 + 0.88 * q.k);
          snd.sfx('knock', 0.3 + 0.3 * q.k);
          bursts.dust(st.fx, this.point(q.e, 0.2, -0.05), 0.6, '#cfc8c0');
          q.crew.forEach((c) => c.play('hit'));
        }
        ui.mark(st, `h${i}`, this.point(q.e, 0.72), `Murtuu ${Math.round(q.k * 100)} %`, 'warn');
      }
      // Väkeä reiän takana: murtajat ja jonossa odottavat.
      const want = q.state === 'shut' ? 0 : Math.min(4, Math.max(q.state === 'knock' ? 2 : 0, q.queue));
      while (q.crew.length < want) {
        const c = mobBody(st.toys, 'hiisi', MOBS.hiisi.size * BIG);
        const k = q.crew.length;
        const side = (k % 2 ? 1 : -1) * (0.13 + 0.12 * Math.floor(k / 2));
        c.put({ x: out.x + n.z * side - n.x * 0.06 * k, y: 0, z: out.z - n.x * side - n.z * 0.06 * k }, Math.atan2(n.x, n.z));
        q.crew.push(c);
        bursts.dust(st.fx, c.pos, 0.5, '#e8f0ff');
      }
      while (q.crew.length > want) {
        const c = q.crew.pop()!;
        bursts.dust(st.fx, c.pos, 0.4, '#e8f0ff');
        c.remove();
      }
      for (const c of q.crew) c.update(dt);
      if (q.state === 'open') {
        st.lamp(this.point(q.e, 0.3, -0.2), '#8fb8ff', 1.0, 0.9);
        if (Math.random() < dt * 8) st.fx.burst({ n: 1, at: this.point(q.e, Math.random() * 0.5), dir: n, speed: 0.6, spread: 0.2, fig: Fig.Flake, color: '#eaf6ff', size: 0.024, life: 1.8, drag: 0.7, gravity: 0.12, spin: 2, grow: 0.8, solid: 0.5 });
      }
      if (mine && q.state !== 'shut') {
        st.fx.ring({ x: out.x, y: 0.04, z: out.z }, 0.3, '#c79aff', { width: 0.16, dash: 14, spin: 0.12, fill: 0.25, solid: 0.8 });
        for (let k = 0; k < 3; k++) {
          const d = 0.2 - ((this.t * 0.5 + k / 3) % 1) * 0.6;
          st.fx.chevron({ x: out.x - n.x * d, y: 0.05, z: out.z - n.z * d }, n.x, n.z, 0.1, '#e6d2ff', 0.9);
        }
        if (q.state === 'open') {
          const seen = this.seen(this.point(q.e));
          ui.mark(st, `h${i}`, this.point(q.e, 0.72), seen ? 'Kaveri katsoo tänne' : 'Selän takana!', seen ? 'bad' : 'good');
        }
      }
      if (q.queue && s?.p === 'fight') ui.mark(st, `j${i}`, { x: out.x - n.x * 0.2, y: 0.05, z: out.z - n.z * 0.2 }, `${q.queue} jonossa`);
    });
  }
  /** Onko piste kaverin näkökentässä. */
  private seen(p: P2): boolean {
    const dx = p.x - this.eye.at.x;
    const dz = p.z - this.eye.at.z;
    return (dx * Math.sin(this.eye.face) + dz * Math.cos(this.eye.face)) / (Math.hypot(dx, dz) || 1) > 0.8;
  }
  private drawFoes(dt: number): void {
    const { st } = this;
    for (const [id, f] of this.foes) {
      f.g.step(dt);
      const p = f.p;
      if (f.gone) {
        f.gone += dt;
        p.dissolve = Math.min(0.99, f.gone / 0.7);
        p.update(dt);
        if (f.gone > 0.72) {
          p.remove();
          this.foes.delete(id);
        }
        continue;
      }
      p.pos.copy(f.g.at);
      p.face = f.g.face;
      const v = Math.min(0.5, f.g.speed);
      p.mode = f.state === 4 ? 'stun' : f.state === 1 ? 'climb' : f.state === 2 ? 'idle' : v > 0.03 ? 'walk' : 'idle';
      p.speed = p.mode === 'walk' ? v / BIG : 0;
      p.frozen += ((f.state === 5 ? 0.6 : 0) - p.frozen) * Math.min(1, dt * 7);
      f.cool -= dt;
      if (f.state === 2 && f.cool <= 0) {
        f.cool = MOB_LIST[f.k] === 'peikko' ? 2.2 : 1.35;
        p.play('hit');
      }
      p.update(dt);
      f.bar = Math.max(0, f.bar - dt);
      if (f.bar && f.hp < 100) st.fx.bar({ x: p.pos.x, y: p.pos.y + p.height + 0.07, z: p.pos.z }, 0.16, f.hp / 100, f.hp > 50 ? '#7fd36a' : '#ff6a4a', 0.014);
    }
  }
  private drawGuards(dt: number): void {
    const { st } = this;
    for (const g of this.guards.values()) {
      g.born += dt;
      if (g.body instanceof Puppet) {
        g.body.mode = g.out ? 'stun' : 'idle';
        g.body.face = g.aim;
        g.body.update(dt);
      } else {
        const dy = Math.atan2(Math.sin(g.aim - g.body.yaw), Math.cos(g.aim - g.body.yaw));
        g.body.yaw += dy * Math.min(1, dt * 7);
        const barrel = g.body.joint('barrel');
        if (barrel) barrel.rot.x = -0.32;
        g.body.write();
      }
      g.stand.write();
      const c = TOWERS[KIND_LIST[g.k]].tint;
      if (g.out) for (let k = 0; k < 3; k++) {
        const a = this.t * 4 + k * 2.09;
        st.fx.mark(Fig.Star, { x: g.at.x + Math.cos(a) * 0.08, y: g.at.y + 0.3, z: g.at.z + Math.sin(a) * 0.08 }, 0.035, '#ffd75e');
      }
      else st.fx.ring({ x: g.at.x, y: g.at.y + 0.012, z: g.at.z }, 0.14, c, { width: 0.14, alpha: 0.5 });
    }
  }
  private drawShots(dt: number): void {
    const { st } = this;
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const b = this.shots[i];
      b.t += dt / b.span;
      if (b.t >= 1) {
        st.toys.remove(b.id);
        this.shots.splice(i, 1);
        if (b.kind !== 1) bursts.snow(st.fx, b.b, b.kind === 2 ? 1.6 : 0.9);
        continue;
      }
      const arc = 0.5 * G * b.span * b.span * b.t * (1 - b.t) * (b.kind === 1 ? 0.1 : 1);
      v3.lerpVectors(b.a, b.b, b.t);
      v3.y += arc;
      if (b.kind === 1) {
        q4.setFromUnitVectors(fwd, new THREE.Vector3().subVectors(b.b, b.a).normalize());
        st.toys.set(b.id, m4.compose(v3, q4, new THREE.Vector3(0.28, 0.28, 0.28)));
      } else {
        const k = b.kind === 2 ? 0.55 : 0.45;
        q4.setFromAxisAngle(up, b.t * 7);
        st.toys.set(b.id, m4.compose(v3, q4, new THREE.Vector3(k, k, k)));
        if (Math.random() < 0.6) st.fx.burst({ n: 1, at: v3, spread: 0.06, fig: Fig.Puff, color: '#ffffff', size: 0.024, grow: 1.8, life: 0.35, solid: 0.6, drag: 2 });
      }
    }
  }
  /** Kaveri näkyy haamuna, jonka katse valaisee lattian. */
  private drawFriend(dt: number): void {
    if (!this.snap) return;
    const e = this.eye;
    e.step(dt);
    const p = this.friend;
    p.visible = true;
    p.pos.set(e.at.x, 0, e.at.z);
    p.face = e.face;
    p.mode = e.speed > 0.15 ? 'walk' : 'idle';
    p.speed = Math.min(0.8, e.speed) / 4;
    p.ghost = 0.3;
    p.update(dt);
    this.cone.position.set(e.at.x, 0.022, e.at.z);
    this.cone.rotation.y = e.face;
    this.st.fx.ring({ x: e.at.x, y: 0.03, z: e.at.z }, 0.26, '#6fb8ff', { width: 0.1, alpha: 0.9, solid: 0.7 });
    if (this.over === null && this.step === 2) this.ui.mark(this.st, 'kaveri', { x: e.at.x, y: 1.05, z: e.at.z }, 'Kaveri', 'ally');
  }
  private drawGiant(dt: number): void {
    const g = this.giant;
    const b = this.snap?.b;
    if (!g || !b) return;
    const q = this.holes[b[0]];
    if (!q) return;
    const { st, home } = this;
    g.t += dt;
    const n = home.wallNormal(q.wall);
    const at = home.wallPoint(q.wall, q.u, 0, -0.3 - 0.62 * GIANT);
    g.p.put({ ...at, y: 0 }, Math.atan2(n.x, n.z));
    g.p.mode = b[4] === 4 ? 'stun' : 'idle';
    // Lyöntiliike veisi kädet seinän läpi, joten vartalo pysyy paikallaan. Pää on sama yksisilmäinen, jonka puolustaja näkee reiässä.
    const head = g.p.joint('head');
    if (head) head.scale = 0.001;
    g.p.update(dt);
    if (b[3] < g.hp) g.face.hit();
    g.hp = b[3];
    g.p.point('head', 0, 0, 0, v3);
    const eye = { x: v3.x + n.x * GIANT * 0.19, y: v3.y + GIANT * 0.19, z: v3.z + n.z * GIANT * 0.19 };
    g.face.draw(dt, g.t, eye, Math.atan2(n.x, n.z), { x: this.at.x, y: 0.2, z: this.at.z }, b[4] === 4 ? 0.1 : 0.95, b[4] === 4 ? -1 : 0.3 + 0.7 * g.reach);
    g.reach += (b[2] / 100 - g.reach) * Math.min(1, dt * 8);
    const { hand } = g.arm;
    hand.visible = g.reach > 0.03;
    const from = home.wallPoint(q.wall, q.u, q.v0 + 0.3, -0.4);
    const dx = this.at.x - from.x;
    const dz = this.at.z - from.z;
    hand.pos.set(from.x + dx * g.reach * 0.86, from.y * (1 - g.reach) + 0.24 + 0.28 * Math.sin(g.reach * Math.PI), from.z + dz * g.reach * 0.86);
    hand.yaw = Math.atan2(dx, dz);
    hand.pitch = 0.1 + 0.25 * g.reach;
    // Varsi kulkee jättiläisen olkapäältä reiän läpi; hahmon oma käsi väistyy sen tieltä.
    const own = g.p.joint('armR');
    if (own) own.scale = hand.visible ? 0.001 : 1;
    const right = { x: n.z, z: -n.x };
    g.arm.draw({ x: at.x - right.x * 0.62, y: GIANT * 0.7, z: at.z - right.z * 0.62 }, 0.16, home.wallPoint(q.wall, q.u, q.v0 + 0.3, -0.05));
    st.fx.bar(home.wallPoint(q.wall, q.u, home.height * 0.62, 0.1), 0.8, b[3] / 100, '#ff5a4a', 0.045);
  }
  private dropGiant(): void {
    this.giant?.p.remove();
    this.giant?.face.remove();
    this.giant?.arm.remove();
    this.giant = null;
  }
  private drawHearth(dt: number): void {
    const { st } = this;
    const k = this.hp / 20;
    this.hurt = Math.max(0, this.hurt - dt * 1.4);
    this.flame += ((this.over === 1 ? 0 : 0.45 + 0.55 * k) - this.flame) * Math.min(1, dt * 2.5);
    const w = 0.92 + 0.08 * Math.sin(this.t * 13) + 0.05 * Math.sin(this.t * 23.7);
    const fl = this.hearth.joint('flame');
    if (fl) {
      fl.scale = Math.max(0.01, this.flame * 1.25 * w);
      fl.rot.y = this.t * 1.7;
    }
    this.hearth.roll = this.hurt * 0.05 * Math.sin(this.t * 40);
    this.hearth.write();
    if (this.flame > 0.03) {
      st.lamp({ x: this.at.x, y: 0.5, z: this.at.z }, '#ff9a3f', 1.7 + 0.6 * this.flame, 1.9 * this.flame * w);
      st.fx.mark(Fig.Glow, { x: this.at.x, y: 0.2, z: this.at.z }, 0.3 * this.flame * w, '#ff8a2a', 0.5);
      if (Math.random() < dt * 6) st.fx.burst({ n: 1, at: { x: this.at.x, y: 0.56, z: this.at.z }, dir: { x: 0.1, y: 1, z: 0 }, speed: 0.2, spread: 0.03, fig: Fig.Puff, color: '#8d8796', size: 0.04, grow: 3, life: 2.2, solid: 0.7, drag: 0.4 });
      if (Math.random() < dt * 7) st.fx.burst({ n: 1, at: { x: this.at.x, y: 0.5, z: this.at.z }, dir: { x: 0, y: 1, z: 0 }, speed: 0.3, spread: 0.1, fig: Fig.Star, color: '#ffc04a', color2: '#ff5a1a', size: 0.02, life: 1.3, gravity: -0.05, drag: 0.6 });
    }
  }

  dispose(): void {
    const { toys } = this.st;
    this.foes.forEach((f) => f.p.remove());
    this.guards.forEach((g) => {
      g.body.remove();
      g.stand.remove();
    });
    this.holes.forEach((q) => q?.crew.forEach((c) => c.remove()));
    this.shots.forEach((s) => toys.remove(s.id));
    this.dropGiant();
    this.friend.remove();
    this.hearth.remove();
    this.works.dispose();
    this.outside.dispose();
    this.doll.dispose();
    this.cone.removeFromParent();
    this.cone.geometry.dispose();
    (this.cone.material as THREE.Material).dispose();
  }
}

/** Kaverin katse: valokeila lattialla. */
function cone(): THREE.Mesh {
  const r = 2.4;
  const half = 0.5;
  const g = new THREE.CircleGeometry(r, 24, Math.PI / 2 - half, half * 2).rotateX(-Math.PI / 2).rotateY(Math.PI);
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vP; void main(){ float d = length(vP) / ${r.toFixed(1)}; float a = abs(atan(vP.x, vP.y)) / ${half.toFixed(2)};
  float k = (1.0 - d) * (1.0 - d) * 0.55 + 0.10 * (1.0 - d); k *= smoothstep(1.0, 0.75, a); k += 0.22 * smoothstep(0.90, 1.0, a) * (1.0 - d);
  gl_FragColor = vec4(vec3(0.30, 0.62, 1.0) * k, 1.0); }`,
    }),
  );
  m.renderOrder = 3;
  return m;
}

/**
 * Hyökkäys kaverin taloon. Tämä puhelin ei tarvitse AR:ää: kaverin huone näkyy nukkekotina, jota voi kiertää.
 * Kutsuttava napin painalluksesta, jotta äänet saavat alkaa.
 */
export async function playRaid(code: string, toys: Promise<ToyData>): Promise<void> {
  const ui = new Ui();
  const snd = new Orchestra();
  snd.start();
  const paintSound = () => ui.soundBtn.replaceChildren(icon(snd.muted ? 'mute' : 'sound'));
  paintSound();
  ui.soundBtn.addEventListener('click', () => {
    snd.toggle();
    paintSound();
  });
  ui.onTap = () => snd.sfx('tap');
  const manual = new URLSearchParams(location.search).has('manual');
  const link = new Link<HostMsg, GuestMsg>(code, 'vieras');
  let quit!: (v: null) => void;
  const closed = new Promise<null>((res) => (quit = res));
  ui.corner('close', () => quit(null));
  let st: Stage | null = null;
  let driver: OrbitDriver | null = null;
  let run: Attack | null = null;
  let tick = 0;
  const rest = keepAwake();
  const away = new Away(
    () => driver?.last ?? 0,
    (gone) => snd.hush(gone),
  );
  try {
    let news: HouseMsg | null = null;
    let arrive: ((m: HouseMsg) => void) | null = null;
    let note = '';
    let left = false;
    link.onMessage = (m) => {
      if (m.t === 'house') {
        news = m;
        arrive?.(m);
      } else if (m.t === 'snap') run?.take(m);
      else if (m.t === 'wait') note = 'Kaverisi löytyi! Odotetaan, että hän aloittaa.';
      else if (m.t === 'full') note = 'Talossa on jo toinen hyökkääjä. Odota vuoroasi.';
      else if (m.t === 'bye') left = true;
    };
    const wait = h('p.hk-wait', 'Yhdistetään…');
    const card = (text: string) => ui.show(h('div.hk-panel', pic('hiisi', 'hk-hero'), h('h2', 'Hyökkäys kaverin taloon'), h('div.hk-code', ...code.split('').map((c) => h('b', c))), h('p', text), wait, h('div.hk-row', button(ui, 'soft', 'Peruuta', () => quit(null)))));
    card('Kaverisi avaa pelin Muurinmurtajat ja valitsee ”Kaveri hyökkää”. Hyökkäys alkaa, kun hän on valmis.');
    snd.play(TUNES.hub);
    const toy = await Promise.race([toys, closed]);
    if (!toy) return;
    driver = new OrbitDriver(ui.root, manual);
    const stage = (st = new Stage(driver, toy, ui.root));
    stage.renderer.setClearColor('#0c1530');
    driver.start();
    void link.open().catch(() => (note = 'Yhteyttä ei saatu. Tarkista verkko.'));
    if (manual) Object.assign(window, { raid: { st: stage, ui, link, driver, get run() { return run; } } });
    let seen = 0;
    for (;;) {
      // Koputetaan kaverin ovelle, kunnes huone tulee.
      const t0 = performance.now();
      note = '';
      left = false;
      const knock = () => {
        link.send({ t: 'hello', id: seen });
        wait.textContent = note || (!link.online ? 'Yhdistetään…' : performance.now() - t0 > 20000 ? 'Kaveria ei löydy vielä. Tarkista koodi ja pyydä häntä avaamaan peli.' : 'Etsitään kaveria…');
      };
      knock();
      tick = window.setInterval(knock, 1200);
      const msg = await Promise.race([
        new Promise<HouseMsg>((res) => {
          arrive = (m) => m.id !== seen && res(m);
          if (news) arrive(news);
        }),
        closed,
      ]);
      clearInterval(tick);
      arrive = null;
      if (!msg) return;
      seen = msg.id;
      const house = await buildHouse(msg.room);
      ui.hide();
      ui.clear();
      snd.play(TUNES.liesi);
      stage.fx.clear();
      const now: Attack = (run = new Attack(stage, ui, snd, link, msg, house));
      driver.frame(house.home.corners, house.home.height);
      const jeer = button(ui, 'soft.small.hk-jeer', 'Naura', () => now.laugh());
      ui.extra.replaceChildren(jeer);
      const end = await Promise.race([
        new Promise<'over' | 'lost'>((res) => {
          stage.onFrame = (dt) => {
            now.update(dt);
            ui.frame(stage, dt);
            if (now.over !== null) res('over');
            else if (left || now.silent > 25000) res('lost');
          };
        }),
        closed,
      ]);
      if (!end) return;
      stage.onFrame = (dt) => {
        now.update(dt);
        ui.frame(stage, dt);
      };
      snd.play(null);
      if (end === 'over') await Promise.race([new Promise((r) => setTimeout(r, 2200)), closed]);
      ui.clear();
      const again = await Promise.race([
        new Promise<boolean>((res) => {
          const won = now.over === 1;
          const title = end === 'lost' ? 'Yhteys katkesi' : won ? 'Voitit!' : 'Talo kesti';
          const text = end === 'lost' ? 'Kaverisi lopetti pelin tai hänen verkkonsa katkesi.' : won ? 'Hiidet sammuttivat kaverisi kotilieden.' : 'Kokeile murtaa reiät kaverin selän takaa ja lähetä kaksi joukkoa yhtä aikaa eri suunnista.';
          ui.corner('close', () => quit(null));
          ui.show(h('div.hk-panel', pic(won ? 'hiisi' : 'tonttu', 'hk-hero'), h('h2', title), h('p', text), h('div.hk-row', button(ui, 'soft', 'Lopeta', () => res(false)), button(ui, '', 'Uusi erä', () => res(true)))));
        }),
        closed,
      ]);
      now.dispose();
      run = null;
      stage.onFrame = null;
      if (!again) return;
      news = null;
      card('Odotetaan, että kaverisi valitsee ”Uusi erä”.');
      snd.play(TUNES.hub);
    }
  } finally {
    rest();
    away.close();
    clearInterval(tick);
    link.close({ t: 'bye' });
    snd.stop();
    run?.dispose();
    st?.dispose();
    await driver?.dispose();
    ui.dispose();
  }
}
function button(ui: Ui, cls: string, text: string, f: () => void): HTMLButtonElement {
  const b = ui.button(`hk-btn${cls ? '.' + cls : ''}`, text);
  b.addEventListener('click', f);
  return b;
}

/** Testihyökkääjä: murtaa reiät selän taakse ja lähettää joukkoja voiman mukaan. skill 0–1. */
export function think(s: Snap, spots: number[][], at: (e: number) => P2, hearth: P2, skill: number): Wish | null {
  if (s.p === 'over') return null;
  const open = s.d.filter((d) => d[1] !== 2);
  const eye = { x: s.e[0] / 100, z: s.e[2] / 100 };
  const face = (s.e[3] * Math.PI) / 180;
  const seen = (p: P2) => ((p.x - eye.x) * Math.sin(face) + (p.z - eye.z) * Math.cos(face)) / (dist2(p, eye) || 1);
  const want = s.c / 10 > RAID.time - 40 ? 1 : skill > 0.5 ? 3 : 2;
  if (open.length < want && s.pw >= RAID.hole) {
    let best = -1;
    let score = -1e9;
    spots.forEach((_, i) => {
      const p = at(i);
      if (s.d.some((d) => d[1] !== 2 && dist2(at(d[0]), p) < 0.9)) return;
      const v = -seen(p) * skill - dist2(p, hearth) * 0.35 * skill + Math.random() * 1.2;
      if (v > score) {
        score = v;
        best = i;
      }
    });
    if (best >= 0) return { a: 'hole', e: best };
  }
  if (s.p !== 'fight') return null;
  if (!s.b && skill > 0.4 && s.pw >= RAID.giant && RAID.time - s.c / 10 > RAID.giantAt && open.length) return { a: 'giant', e: open[0][0] };
  const door = s.d.map((d, i) => ({ d, i })).filter((x) => x.d[1] === 1).sort((a, b) => seen(at(a.d[0])) - seen(at(b.d[0])))[0];
  if (!door || s.pw < 14 + 40 * skill * Math.random()) return null;
  const list = SQUADS.map((_, i) => i).filter((i) => SQUADS[i].cost <= s.pw);
  return list.length ? { a: 'send', k: list[Math.floor(Math.random() * list.length)], d: door.i } : null;
}
