import * as THREE from 'three';
import type { Collider, EventQueue, RigidBody, World } from '@dimforge/rapier3d-compat';
import type { P3 } from '../../room/geom';
import { CELL, type Home, type RoomHit } from '../scan/home';
import { Look, type Toys } from './toys';

type Lib = typeof import('@dimforge/rapier3d-compat');
let lib: Lib | null = null;
let loading: Promise<Lib> | null = null;
/** Fysiikkamoottori ladataan vasta, kun sitä tarvitaan. Epäonnistunut lataus alkaa alusta seuraavalla kutsulla. */
export const loadPhysics = (): Promise<Lib> =>
  (loading ??= import('@dimforge/rapier3d-compat').then(
    async (m) => {
      await m.init();
      return (lib = m);
    },
    (e) => {
      loading = null;
      throw e;
    },
  ));
export const physics = (): Lib | null => lib;

/** Pelin painovoima (m/s²): hitaampi kuin oikea, jotta pienet linnat tuntuvat suurilta. */
export const G = 2.4;
const STEP = 1 / 60;

export type Mat = 'kivi' | 'puu' | 'jaa' | 'katto' | 'gem';
interface MatInfo {
  density: number;
  /** Voima, josta tulee yksi vauriopiste (kun palan sivu on 5 cm). */
  hard: number;
  hp: number;
  friction: number;
  chip: string;
}
export const MAT: Record<Mat, MatInfo> = {
  kivi: { density: 1.7, hard: 4600, hp: 1.6, friction: 0.75, chip: '#b9b4ac' },
  puu: { density: 0.75, hard: 2900, hp: 1, friction: 0.7, chip: '#c08a52' },
  jaa: { density: 0.95, hard: 2300, hp: 0.7, friction: 0.28, chip: '#bfe8ff' },
  katto: { density: 0.6, hard: 2600, hp: 0.9, friction: 0.7, chip: '#d9694a' },
  gem: { density: 0.9, hard: 1250, hp: 0.6, friction: 0.6, chip: '#ffd86b' },
};

/** Linnan osa omassa koordinaatistossaan: mitat palan sivuina, y = alareuna. */
export interface Piece {
  mat: Mat;
  model: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  turn?: boolean;
}
export interface Block {
  mat: Mat;
  fort: number;
  piece: Piece;
  body: RigidBody;
  col: Collider;
  toy: number;
  tint: THREE.Color;
  /** Mallin rajalaatikko → palan mitat. */
  base: THREE.Matrix4;
  home: { p: THREE.Vector3; q: THREE.Quaternion };
  p: THREE.Vector3;
  q: THREE.Quaternion;
  hp: number;
  /** Voima, josta tulee yksi vauriopiste: iso pala kestää enemmän. */
  hard: number;
  burn: number;
  gone: boolean;
  /** Paikalleen lentävä pala: alku ja kulunut aika. */
  fly: { p: THREE.Vector3; q: THREE.Quaternion; t: number; delay: number } | null;
  flash: number;
  show: number;
}
export interface Ball {
  body: RigidBody;
  col: Collider;
  r: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  /** Nopeus ennen viimeistä askelta (törmäyksen suuntaan). */
  was: THREE.Vector3;
  t: number;
  /** Osunut johonkin. */
  hit: boolean;
  out: boolean;
}
export interface Impact {
  p: THREE.Vector3;
  force: number;
  a: Mat | 'room' | 'ball';
  b: Mat | 'room' | 'ball';
}

const GROUND = 0x0001;
const WALLS = 0x0002;
const BLOCKS = 0x0004;
const BALLS = 0x0008;
const groups = (is: number, hits: number): number => ((is << 16) | hits) >>> 0;
const _m = new THREE.Matrix4();
const _one = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** Linnanpiha: sortuvat palat, ammukset ja huoneen pinnat, joille kaikki putoaa. */
export class Yard {
  readonly blocks: Block[] = [];
  readonly balls: Ball[] = [];
  readonly wind = new THREE.Vector3();
  private readonly world: World;
  private readonly queue: EventQueue;
  private readonly byCol = new Map<number, Block>();
  private readonly ballCol = new Map<number, Ball>();
  private acc = 0;
  private calm = 0;
  private readonly hard: number;
  /** Viime askeleen törmäykset ääniä ja pölyä varten. */
  readonly impacts: Impact[] = [];
  onBreak: ((b: Block) => void) | null = null;
  /** Ammus osui palaan tai huoneeseen ensimmäisen kerran. */
  onBall: ((s: Ball, room: RoomHit | null, b: Block | null) => void) | null = null;
  /** Pala, jota ei saa nyt vahingoittaa. */
  guard: ((b: Block) => boolean) | null = null;
  /** Reikä seinässä: ammus lentää läpi. */
  through: ((h: RoomHit) => boolean) | null = null;

  constructor(
    private readonly R: Lib,
    private readonly home: Home,
    private readonly toys: Toys,
    /** Palan sivu (m). */
    readonly u: number,
  ) {
    this.world = new R.World({ x: 0, y: -G / u, z: 0 });
    this.world.timestep = STEP;
    this.world.numSolverIterations = 6;
    this.queue = new R.EventQueue(true);
    this.hard = 0.05 / u;
    this.ground();
  }

  /** Huoneen vaakapinnat ja seinät liikkumattomina laatikoina. */
  private ground(): void {
    const { R, home, u } = this;
    const box = (x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, g: number) =>
      this.world.createCollider(
        R.ColliderDesc.cuboid(w / 2 / u, h / 2 / u, d / 2 / u)
          .setTranslation(x / u, y / u, z / u)
          .setRotation(_q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).clone())
          .setFriction(0.8)
          .setRestitution(0.12)
          .setCollisionGroups(groups(g, BLOCKS | BALLS)),
      );
    const { w, d } = home.size;
    box(0, -0.25, 0, w + 12, 0.5, d + 12, 0, GROUND);
    for (const p of home.platforms) {
      if (p.kind === 'floor') continue;
      // Solut yhdistetään suorakulmioiksi: rivi kerrallaan leveiksi ja sitten syviksi.
      const left = new Set(p.cells);
      for (const c of p.cells) {
        if (!left.has(c)) continue;
        let nx = 1;
        while ((c % home.nx) + nx < home.nx && left.has(c + nx)) nx++;
        let nz = 1;
        grow: for (; ; nz++) {
          for (let i = 0; i < nx; i++) if (!left.has(c + nz * home.nx + i)) break grow;
        }
        for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) left.delete(c + k * home.nx + i);
        const a = home.at(c);
        const cx = a.x + ((nx - 1) * CELL) / 2;
        const cz = a.z + ((nz - 1) * CELL) / 2;
        // Umpinainen huonekalu jatkuu alaspäin, ohut kansi ei.
        let t = 0.05;
        while (t < p.y && home.isSolid(cx, p.y - t - 0.03, cz)) t += 0.05;
        box(cx, p.y - t / 2, cz, nx * CELL, t, nz * CELL, 0, GROUND);
      }
    }
    for (let i = 0; i < home.walls; i++) {
      const l = home.wallLength(i);
      const n = home.wallNormal(i);
      const c = home.wallPoint(i, l / 2, home.height / 2, -0.1);
      box(c.x, c.y, c.z, l + 0.2, home.height, 0.2, Math.atan2(n.x, n.z), WALLS);
    }
  }
  /** Leijuva saari linnan tai katapultin alla. */
  isle(p: P3, r: number): void {
    const { R, u } = this;
    this.world.createCollider(
      R.ColliderDesc.cylinder(0.05 / u, r / u)
        .setTranslation(p.x / u, (p.y - 0.05) / u, p.z / u)
        .setFriction(0.85)
        .setCollisionGroups(groups(GROUND, BLOCKS | BALLS)),
    );
  }

  /** Linnan palat paikoilleen. yaw kääntää etupuolen (+z) kohti vastustajaa. */
  raise(fort: number, at: P3, yaw: number, pieces: Piece[], tint: (p: Piece) => THREE.ColorRepresentation): Block[] {
    const { R, u } = this;
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const side = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const out: Block[] = [];
    for (const piece of pieces) {
      const p = new THREE.Vector3(piece.x, piece.y + piece.h / 2, piece.z).multiplyScalar(u).applyQuaternion(turn).add(new THREE.Vector3(at.x, at.y, at.z));
      const q = piece.turn ? turn.clone().multiply(side) : turn.clone();
      const m = MAT[piece.mat];
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(p.x / u, p.y / u, p.z / u)
          .setRotation(q)
          .setLinearDamping(0.05)
          .setAngularDamping(0.25)
          .setSleeping(true),
      );
      // Hiukan todellista kokoa pienempi törmäyslaatikko pitää pinon vakaana.
      const e = 0.012;
      const col = this.world.createCollider(
        R.ColliderDesc.cuboid(piece.w / 2 - e, piece.h / 2 - 0.002, piece.d / 2 - e)
          .setDensity(m.density)
          .setFriction(m.friction)
          .setRestitution(0.06)
          .setCollisionGroups(groups(BLOCKS, GROUND | WALLS | BLOCKS | BALLS))
          .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(m.hard * this.hard * 0.12),
        body,
      );
      const info = this.toys.data.head.parts[piece.model];
      const scale = new THREE.Vector3((piece.w * u) / info.span[0], (piece.h * u) / info.span[1], (piece.d * u) / info.span[2]);
      const base = new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z).multiply(new THREE.Matrix4().makeTranslation(-info.lo[0] - info.span[0] / 2, -info.lo[1] - info.span[1] / 2, -info.lo[2] - info.span[2] / 2));
      const c = new THREE.Color(tint(piece));
      const b: Block = { mat: piece.mat, fort, piece, body, col, toy: this.toys.add(piece.model, c), tint: c, base, home: { p: p.clone(), q: q.clone() }, p, q, hp: m.hp, hard: m.hard * this.hard * Math.max(0.85, Math.sqrt(piece.w * piece.h * piece.d)), burn: 0, gone: false, fly: null, flash: 0, show: 0 };
      this.byCol.set(col.handle, b);
      this.blocks.push(b);
      out.push(b);
    }
    this.settle();
    return out;
  }
  /** Lyhyt askel päivittää hakurakenteet, vaikka kaikki nukkuu. */
  private settle(): void {
    this.world.timestep = 1e-4;
    this.world.step();
    this.world.timestep = STEP;
  }
  write(b: Block): void {
    if (b.gone || b.show <= 0) {
      this.toys.hide(b.toy);
      return;
    }
    _m.compose(b.p, b.q, b.show < 1 ? _p.setScalar(Math.max(0.01, b.show)) : _one).multiply(b.base);
    this.toys.set(b.toy, _m);
  }

  /** Ammus matkaan. r = säde paloina, m = tiheys. */
  launch(p: P3, v: THREE.Vector3, r: number, density: number): Ball {
    const { R, u } = this;
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(p.x / u, p.y / u, p.z / u)
        .setLinvel(v.x / u, v.y / u, v.z / u)
        .setAngvel({ x: v.z * 5, y: 0, z: -v.x * 5 })
        .setAngularDamping(0.6)
        .setCcdEnabled(true),
    );
    const col = this.world.createCollider(
      R.ColliderDesc.ball(r)
        .setDensity(density)
        .setFriction(0.7)
        .setRestitution(0.16)
        .setCollisionGroups(groups(BALLS, GROUND | BLOCKS))
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS | R.ActiveEvents.COLLISION_EVENTS)
        .setContactForceEventThreshold(300 * this.hard),
      body,
    );
    const s: Ball = { body, col, r, p: new THREE.Vector3(p.x, p.y, p.z), v: v.clone(), was: v.clone(), t: 0, hit: false, out: false };
    this.balls.push(s);
    this.ballCol.set(col.handle, s);
    this.calm = 0;
    return s;
  }
  drop(s: Ball): void {
    if (s.out) return;
    s.out = true;
    this.ballCol.delete(s.col.handle);
    this.world.removeRigidBody(s.body);
    this.balls.splice(this.balls.indexOf(s), 1);
  }

  /** Räjähdys: sysää ja rikkoo paloja säteen r (m) sisällä. */
  blast(at: P3, r: number, push: number, damage: number): number {
    const { u } = this;
    let n = 0;
    for (const b of this.blocks) {
      if (b.gone || b.fly) continue;
      const d = Math.hypot(b.p.x - at.x, b.p.y - at.y, b.p.z - at.z);
      // Pitkän palan lähin kohta ratkaisee, ei keskipiste.
      const reach = Math.max(0, d - Math.max(b.piece.w, b.piece.h, b.piece.d) * 0.3 * u);
      if (reach > r) continue;
      const k = 1 - reach / r;
      const m = b.body.mass();
      _p.set(b.p.x - at.x, b.p.y - at.y + 0.02, b.p.z - at.z).normalize();
      _p.y += 0.35;
      const j = (push * k * Math.pow(m, 0.7)) / u;
      b.body.applyImpulse({ x: _p.x * j, y: _p.y * j, z: _p.z * j }, true);
      b.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * j * 0.3, y: (Math.random() - 0.5) * j * 0.3, z: (Math.random() - 0.5) * j * 0.3 }, true);
      this.hurt(b, damage * k * k + damage * 0.25 * k);
      n++;
    }
    this.calm = 0;
    return n;
  }
  hurt(b: Block, k: number): void {
    if (b.gone || b.fly || this.guard?.(b)) return;
    b.hp -= k;
    b.flash = Math.min(1, b.flash + k * 0.8);
    if (b.hp <= 0) this.shatter(b);
  }
  shatter(b: Block): void {
    if (b.gone) return;
    b.gone = true;
    b.burn = 0;
    this.byCol.delete(b.col.handle);
    // Naapurit heräävät, jotta tuki pettää niiden alta.
    const r = Math.max(b.piece.w, b.piece.h, b.piece.d) * this.u * 0.5 + this.u * 1.3;
    for (const o of this.blocks) if (!o.gone && o !== b && o.p.distanceTo(b.p) < r + Math.max(o.piece.w, o.piece.h, o.piece.d) * this.u * 0.5) o.body.wakeUp();
    this.world.removeRigidBody(b.body);
    this.toys.hide(b.toy);
    this.calm = 0;
    this.onBreak?.(b);
  }
  /** Pala, joka on siirtynyt paikaltaan tai puuttuu. */
  astray(b: Block): boolean {
    return b.gone || b.p.distanceTo(b.home.p) > this.u * 0.4 || b.q.angleTo(b.home.q) > 0.35;
  }
  /** Muurari nostaa palat takaisin paikoilleen alhaalta ylös. Paluuarvo: korjattujen määrä. */
  restore(list: Block[], n: number): number {
    const lost = list.filter((b) => b.mat !== 'gem' && !b.fly && this.astray(b)).sort((a, b) => a.home.p.y - b.home.p.y || a.home.p.distanceToSquared(list[0].home.p) - b.home.p.distanceToSquared(list[0].home.p));
    const take = lost.slice(0, n);
    // Muut irtopalat eivät saa jäädä palautettavien paikalle.
    for (const b of lost.slice(n)) if (!b.gone && take.some((t) => t.home.p.distanceTo(b.p) < this.u * 1.6)) this.vanish(b);
    take.forEach((b, i) => {
      const from = b.gone ? b.home.p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.25 + Math.random() * 0.1, (Math.random() - 0.5) * 0.2)) : b.p.clone();
      const q = b.gone ? new THREE.Quaternion().random() : b.q.clone();
      if (b.gone) this.revive(b);
      b.show = b.show || 0.01;
      b.body.setEnabled(false);
      b.fly = { p: from, q, t: 0, delay: i * 0.07 };
    });
    return take.length;
  }
  private vanish(b: Block): void {
    b.gone = true;
    this.byCol.delete(b.col.handle);
    this.world.removeRigidBody(b.body);
    this.toys.hide(b.toy);
  }
  private revive(b: Block): void {
    const { R, u } = this;
    const m = MAT[b.mat];
    const { p, q } = b.home;
    b.body = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(p.x / u, p.y / u, p.z / u).setRotation(q).setLinearDamping(0.05).setAngularDamping(0.25).setSleeping(true));
    b.col = this.world.createCollider(
      R.ColliderDesc.cuboid(b.piece.w / 2 - 0.012, b.piece.h / 2 - 0.002, b.piece.d / 2 - 0.012)
        .setDensity(m.density)
        .setFriction(m.friction)
        .setRestitution(0.06)
        .setCollisionGroups(groups(BLOCKS, GROUND | WALLS | BLOCKS | BALLS))
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(m.hard * this.hard * 0.12),
      b.body,
    );
    this.byCol.set(b.col.handle, b);
    b.gone = false;
    b.hp = m.hp;
    b.show = 0.01;
  }

  /** Lentorata ilman osumia: paikka ajassa t. */
  static at(p: P3, v: P3, w: P3, t: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(p.x + v.x * t + 0.5 * w.x * t * t, p.y + v.y * t - 0.5 * G * t * t, p.z + v.z * t + 0.5 * w.z * t * t);
  }
  /** Mihin laukaus osuu ensin: linnan palaan vai huoneeseen. */
  trace(p: P3, v: P3, w: P3, max = 2.6, dt = 0.03, skip = 0): { p: THREE.Vector3; t: number; block: Block | null; room: RoomHit | null } | null {
    const { R, u } = this;
    const a = new THREE.Vector3(p.x, p.y, p.z);
    const b = new THREE.Vector3();
    const d = new THREE.Vector3();
    const ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    for (let t = dt; t < max; t += dt) {
      Yard.at(p, v, w, t, b);
      d.subVectors(b, a);
      const l = d.length();
      d.divideScalar(l || 1);
      if (t > skip) {
        ray.origin = { x: a.x / u, y: a.y / u, z: a.z / u };
        ray.dir = { x: d.x, y: d.y, z: d.z };
        const hit = this.world.castRay(ray, l / u, true, undefined, groups(BALLS, BLOCKS));
        const room = this.home.cast(a, d, l);
        const near = hit ? hit.timeOfImpact * u : 1e9;
        if (hit && (!room || near < room.dist)) return { p: a.addScaledVector(d, near), t: t - dt + (near / l) * dt, block: this.byCol.get(hit.collider.handle) ?? null, room: null };
        if (room) return { p: new THREE.Vector3(room.point.x, room.point.y, room.point.z), t, block: null, room };
      }
      a.copy(b);
    }
    return null;
  }

  /** Onko pihalla vielä liikettä. */
  get busy(): boolean {
    return this.balls.length > 0 || this.calm < 0.5 || this.blocks.some((b) => b.fly || b.burn > 0);
  }

  update(dt: number): void {
    this.impacts.length = 0;
    for (const b of this.blocks) {
      if (b.flash > 0) {
        b.flash = Math.max(0, b.flash - dt * 4);
        this.toys.look(b.toy, b.flash > 0.02 ? Look.Flash : Look.Plain, b.flash);
      }
      if (!b.fly) continue;
      const f = b.fly;
      f.t += dt;
      const k = Math.max(0, Math.min(1, (f.t - f.delay) / 0.45));
      const e = k * k * (3 - 2 * k);
      b.p.lerpVectors(f.p, b.home.p, e).setY(f.p.y + (b.home.p.y - f.p.y) * e + Math.sin(k * Math.PI) * 0.06);
      b.q.slerpQuaternions(f.q, b.home.q, e);
      b.show = Math.max(b.show, k);
      if (k >= 1) {
        const u = this.u;
        b.fly = null;
        b.show = 1;
        b.hp = MAT[b.mat].hp;
        b.body.setTranslation({ x: b.home.p.x / u, y: b.home.p.y / u, z: b.home.p.z / u }, false);
        b.body.setRotation(b.home.q, false);
        b.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
        b.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
        b.body.setEnabled(true);
        b.body.sleep();
        b.p.copy(b.home.p);
        b.q.copy(b.home.q);
        this.impacts.push({ p: b.p.clone(), force: 500 * this.hard, a: b.mat, b: b.mat });
      }
      this.write(b);
    }
    const awake = this.balls.length > 0 || this.blocks.some((b) => !b.gone && !b.fly && !b.body.isSleeping());
    if (!awake) {
      this.calm += dt;
      this.acc = 0;
      return;
    }
    this.acc = Math.min(0.1, this.acc + dt);
    while (this.acc >= STEP - 1e-6) {
      this.acc -= STEP;
      this.step();
    }
    let fast = 0;
    const { u } = this;
    for (const b of this.blocks) {
      if (b.gone || b.fly || b.body.isSleeping()) continue;
      const p = b.body.translation();
      const q = b.body.rotation();
      b.p.set(p.x * u, p.y * u, p.z * u);
      b.q.set(q.x, q.y, q.z, q.w);
      const v = b.body.linvel();
      fast = Math.max(fast, Math.hypot(v.x, v.y, v.z) * u);
      if (b.p.y < -1) this.shatter(b);
      else this.write(b);
    }
    this.calm = this.balls.length || fast > 0.045 ? 0 : this.calm + dt;
  }

  private step(): void {
    const { u, wind } = this;
    for (const s of this.balls) {
      s.t += STEP;
      const v = s.body.linvel();
      s.was.set(v.x * u, v.y * u, v.z * u);
      if (!s.hit) s.body.setLinvel({ x: v.x + (wind.x * STEP) / u, y: v.y, z: v.z + (wind.z * STEP) / u }, true);
    }
    this.world.step(this.queue);
    this.queue.drainCollisionEvents((h1, h2, on) => {
      if (!on) return;
      const s = this.ballCol.get(h1) ?? this.ballCol.get(h2);
      if (!s || s.hit) return;
      const b = this.byCol.get(h1) ?? this.byCol.get(h2) ?? null;
      s.hit = true;
      // Vaakapinta: osumakohta on pallon alla.
      const p = s.body.translation();
      const at = { x: p.x * u, y: p.y * u, z: p.z * u };
      const y = at.y - s.r * u;
      const under = b ? null : this.home.cast(at, { x: 0, y: -1, z: 0 }, s.r * u * 2);
      this.onBall?.(s, b ? null : (under ?? { kind: 'thing', point: { x: at.x, y, z: at.z }, normal: { x: 0, y: 1, z: 0 }, dist: s.r * u, wall: -1, platform: null }), b);
    });
    const breaks: [Block, number][] = [];
    this.queue.drainContactForceEvents((e) => {
      const [h1, h2] = [e.collider1(), e.collider2()];
      const f = e.totalForceMagnitude();
      const a = this.byCol.get(h1);
      const b = this.byCol.get(h2);
      const ball = this.ballCol.has(h1) || this.ballCol.has(h2);
      const at = a ?? b;
      if (!at) return;
      this.impacts.push({ p: at.p.clone(), force: f, a: a?.mat ?? (ball ? 'ball' : 'room'), b: b?.mat ?? (ball ? 'ball' : 'room') });
      for (const x of [a, b]) {
        if (!x) continue;
        const k = f / x.hard - 0.4;
        if (k > 0) breaks.push([x, k]);
      }
    });
    for (const [b, k] of breaks) this.hurt(b, Math.min(1.5, k));
    // Ammus ja huoneen pystypinnat: seinät, katto ja huonekalujen kyljet.
    for (const s of [...this.balls]) {
      if (s.out) continue;
      const p = s.body.translation();
      const to = _p.set(p.x * u, p.y * u, p.z * u);
      const v = s.body.linvel();
      s.v.set(v.x * u, v.y * u, v.z * u);
      const d = new THREE.Vector3().subVectors(to, s.p);
      const l = d.length();
      if (l > 1e-5) {
        d.divideScalar(l);
        const hit = this.home.inside(s.p) ? this.home.cast(s.p, d, l + s.r * u * 0.8) : null;
        if (hit && !this.through?.(hit)) {
          const first = !s.hit;
          s.hit = true;
          if (hit.normal.y < 0.5) {
            // Kimpoaa pinnasta ja menettää suurimman osan vauhdistaan.
            const n = hit.normal;
            const dot = s.v.x * n.x + s.v.y * n.y + s.v.z * n.z;
            const w = s.v.clone().addScaledVector(new THREE.Vector3(n.x, n.y, n.z), -1.22 * dot).multiplyScalar(0.55);
            const q = { x: hit.point.x + n.x * s.r * u, y: hit.point.y + n.y * s.r * u, z: hit.point.z + n.z * s.r * u };
            s.body.setTranslation({ x: q.x / u, y: q.y / u, z: q.z / u }, true);
            s.body.setLinvel({ x: w.x / u, y: w.y / u, z: w.z / u }, true);
            to.set(q.x, q.y, q.z);
          }
          if (first) this.onBall?.(s, hit, null);
        }
      }
      if (s.out) continue;
      s.p.copy(to);
      if (s.p.y < -0.6 || Math.hypot(s.p.x, s.p.z) > 7 || s.t > 6) this.drop(s);
    }
  }

  dispose(): void {
    for (const b of this.blocks) this.toys.remove(b.toy);
    this.blocks.length = 0;
    this.balls.length = 0;
    this.queue.free();
    this.world.free();
  }
}
