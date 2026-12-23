import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { Look, type Toys } from './toys';

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();

export interface Joint {
  name: string;
  id: number;
  parent: number;
  /** Nivelen paikka emoon nähden. */
  off: THREE.Vector3;
  rot: THREE.Vector3;
  want: THREE.Vector3;
  move: THREE.Vector3;
  scale: number;
  m: THREE.Matrix4;
}

/** Useasta jäykästä palasta koottu malli, jonka nivelet kääntyvät. */
export class Rig {
  readonly joints: Joint[] = [];
  readonly pos = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  roll = 0;
  size: number;
  /** Litistys ja venytys. */
  readonly squash = new THREE.Vector3(1, 1, 1);
  readonly m = new THREE.Matrix4();
  visible = true;
  tint: THREE.Color;
  private readonly index = new Map<string, number>();

  constructor(
    readonly toys: Toys,
    readonly model: string,
    tint: THREE.ColorRepresentation = 0xffffff,
    size = 0.16,
  ) {
    this.size = size;
    this.tint = new THREE.Color(tint);
    const d = toys.data;
    const rig = d.info(model).rig ?? {};
    const names = d.partsOf(model);
    // Emo ensin, jotta matriisit voi laskea järjestyksessä.
    const done = new Set<string>();
    const put = (n: string): void => {
      if (done.has(n)) return;
      const up = rig[n];
      if (up && names.includes(up)) put(up);
      done.add(n);
      const full = n ? `${model}.${n}` : model;
      const off = d.pivot(full);
      const parent = up && names.includes(up) ? this.index.get(up)! : -1;
      if (parent >= 0) off.sub(d.pivot(`${model}.${up}`));
      this.index.set(n, this.joints.length);
      this.joints.push({ name: n, id: toys.add(full, tint), parent, off, rot: new THREE.Vector3(), want: new THREE.Vector3(), move: new THREE.Vector3(), scale: 1, m: new THREE.Matrix4() });
    };
    names.forEach(put);
  }
  joint(n: string): Joint | undefined {
    const i = this.index.get(n);
    return i === undefined ? undefined : this.joints[i];
  }
  /** Kaikki nivelet liukuvat kohti tavoitettaan. */
  ease(dt: number, rate = 14): void {
    const k = 1 - Math.exp(-dt * rate);
    for (const j of this.joints) j.rot.lerp(j.want, k);
  }
  write(): void {
    if (!this.visible) {
      for (const j of this.joints) this.toys.hide(j.id);
      return;
    }
    _q.setFromEuler(_e.set(this.pitch, this.yaw, this.roll, 'YXZ'));
    this.m.compose(this.pos, _q, _s.copy(this.squash).multiplyScalar(this.size));
    for (const j of this.joints) {
      _m.compose(_p.copy(j.off).add(j.move), _q.setFromEuler(_e.set(j.rot.x, j.rot.y, j.rot.z, 'YXZ')), _s.setScalar(j.scale));
      j.m.multiplyMatrices(j.parent < 0 ? this.m : this.joints[j.parent].m, _m);
      this.toys.set(j.id, j.m);
    }
  }
  /** Piste nivelen koordinaateista huoneen koordinaatteihin (viimeksi kirjoitetussa asennossa). */
  point(n: string, x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const j = this.joint(n);
    return out.set(x, y, z).applyMatrix4(j ? j.m : this.m);
  }
  look(l: Look, k = 0): void {
    for (const j of this.joints) this.toys.look(j.id, l, k);
  }
  paint(c: THREE.ColorRepresentation): void {
    this.tint.set(c);
    for (const j of this.joints) this.toys.tint(j.id, c);
  }
  remove(): void {
    for (const j of this.joints) this.toys.remove(j.id);
    this.joints.length = 0;
  }
}

export type Act = 'hit' | 'throw' | 'shoot' | 'cheer' | 'hurt' | 'knock' | 'jump' | 'build' | 'wave' | 'land' | 'ring';
const ACT: Record<Act, number> = { hit: 0.55, throw: 0.6, shoot: 0.7, cheer: 1.1, hurt: 0.32, knock: 0.6, jump: 0.55, build: 0.5, wave: 1.4, land: 0.35, ring: 0.6 };
export type Mode = 'idle' | 'walk' | 'climb' | 'stun' | 'glide' | 'carry' | 'sit' | 'sneak';

const HAND: Record<string, [number, number, number]> = {
  tonttu: [0.13, -0.29, 0.1],
  tytto: [0.13, -0.29, 0.1],
  hiisi: [0.12, -0.31, 0.09],
  halla: [0.1, -0.2, 0.07],
  peikko: [0.2, -0.62, 0.15],
  kiipija: [0.2, -0.42, 0.09],
};

const wave = (x: number) => Math.sin(x);
const bump = (x: number) => Math.sin(Math.max(0, Math.min(1, x)) * Math.PI);
const ease = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

interface Held {
  id: number;
  arm: 'L' | 'R';
  size: number;
  rot: THREE.Euler;
  off: THREE.Vector3;
  name: string;
  /** Jousen nuoli, joka näkyy jännityksen ajan. */
  nock?: number;
}

/** Kaksijalkainen hahmo: kävely, iskut, heitot, riemu ja kaatuminen koodilla animoituina. */
export class Puppet extends Rig {
  mode: Mode = 'idle';
  /** Kävelynopeus m/s; askelpituus seuraa hahmon kokoa. */
  speed = 0;
  face = 0;
  turn = 9;
  private phase = Math.random() * 6.28;
  private act: Act | null = null;
  private actT = 0;
  private actLen = 1;
  /** Kutsutaan iskun tai heiton osumahetkellä. */
  onHit: (() => void) | null = null;
  private hitDone = false;
  private flashK = 0;
  frozen = 0;
  dissolve = 0;
  ghost: number | null = null;
  private held: Held[] = [];
  private lastYaw = 0;
  private readonly sway = new THREE.Vector4();
  private t = Math.random() * 9;
  /** Pään lisäkäännös (katse kohti jotakin). */
  headYaw = 0;
  headPitch = 0;

  get height(): number {
    return (this.toys.data.info(this.model).h ?? 0.9) * this.size * this.squash.y;
  }

  /** Antaa esineen käteen. */
  hold(name: string, arm: 'L' | 'R' = 'R', size = 1, rot = new THREE.Euler(), off = new THREE.Vector3(), tint?: THREE.ColorRepresentation): void {
    this.drop(arm);
    this.held.push({ id: this.toys.add(name, tint ?? this.tint), arm, size, rot, off, name, nock: name === 'bow' ? this.toys.add('arrow', tint ?? this.tint) : undefined });
  }
  drop(arm?: 'L' | 'R'): void {
    this.held = this.held.filter((h) => {
      if (arm && h.arm !== arm) return true;
      this.toys.remove(h.id);
      if (h.nock !== undefined) this.toys.remove(h.nock);
      return false;
    });
  }
  holding(name: string): boolean {
    return this.held.some((h) => h.name === name);
  }

  play(a: Act, len = ACT[a], onHit?: () => void): void {
    this.act = a;
    this.actT = 0;
    this.actLen = len;
    this.hitDone = false;
    this.onHit = onHit ?? null;
  }
  get acting(): Act | null {
    return this.act;
  }
  flash(k = 1): void {
    this.flashK = Math.max(this.flashK, k);
  }

  update(dt: number): void {
    const cold = 1 - this.frozen * 0.75;
    const d = dt * cold;
    this.t += d;
    // Kääntyminen lyhintä reittiä.
    let dy = ((this.face - this.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * (1 - Math.exp(-d * this.turn));
    const j = (n: string) => this.joint(n);
    const body = j('body');
    const head = j('head');
    const hat = j('hat');
    const aL = j('armL');
    const aR = j('armR');
    const lL = j('legL');
    const lR = j('legR');
    if (!body || !aL || !aR || !lL || !lR) return;
    for (const x of this.joints) {
      x.want.set(0, 0, 0);
      x.move.set(0, 0, 0);
    }
    let sq = 1;
    let rate = 16;
    this.pitch = 0;
    this.roll = 0;
    const t = this.t;
    const walk = this.mode === 'walk' || this.mode === 'carry' || this.mode === 'sneak' ? Math.min(1.4, this.speed / (this.size * 1.5)) : 0;
    this.phase += d * (walk > 0.02 ? 5 + 7 * walk : 0);
    const ph = this.phase;
    if (walk > 0.02) {
      const a = 0.55 + 0.35 * walk;
      lL.want.x = wave(ph) * a;
      lR.want.x = -wave(ph) * a;
      aL.want.x = -wave(ph) * a * 0.85;
      aR.want.x = wave(ph) * a * 0.85;
      aL.want.z = 0.12;
      aR.want.z = -0.12;
      body.want.y = wave(ph) * 0.14;
      body.want.x = 0.08 + 0.1 * walk;
      body.want.z = wave(ph) * 0.05;
      body.move.y = Math.abs(wave(ph)) * 0.035 * (0.6 + walk);
      if (head) {
        head.want.y = -wave(ph) * 0.1 + this.headYaw;
        head.want.x = -0.06 + this.headPitch;
        head.want.z = wave(ph + 0.6) * 0.06;
      }
      sq = 1 + 0.035 * wave(ph * 2);
    } else {
      const b = wave(t * 2.3);
      sq = 1 + 0.012 * b;
      aL.want.z = 0.1 + 0.05 * b;
      aR.want.z = -0.1 - 0.05 * b;
      aL.want.x = 0.05 * wave(t * 1.1);
      aR.want.x = -0.05 * wave(t * 1.1 + 1);
      body.want.z = 0.03 * wave(t * 1.15);
      if (head) {
        head.want.y = 0.22 * wave(t * 0.7) * wave(t * 0.31) + this.headYaw;
        head.want.x = 0.04 * wave(t * 1.3) + this.headPitch;
        head.want.z = 0.05 * wave(t * 0.9);
      }
    }
    if (this.mode === 'carry') {
      aL.want.set(-2.9, 0, 0.25);
      aR.want.set(-2.9, 0, -0.25);
    } else if (this.mode === 'sneak') {
      body.want.x = 0.4;
      aL.want.x = -0.9 + wave(ph) * 0.15;
      aR.want.x = -0.9 - wave(ph) * 0.15;
      sq *= 0.92;
    } else if (this.mode === 'climb') {
      const c = t * 9;
      aL.want.set(-2.7 + 0.5 * wave(c), 0, 0.25);
      aR.want.set(-2.7 - 0.5 * wave(c), 0, -0.25);
      lL.want.set(-0.5 - 0.4 * wave(c), 0, 0.2);
      lR.want.set(-0.5 + 0.4 * wave(c), 0, -0.2);
      body.want.z = 0.12 * wave(c);
      if (head) head.want.x = -0.45;
    } else if (this.mode === 'glide') {
      aL.want.set(-2.9, 0, 0.15);
      aR.want.set(-2.9, 0, -0.15);
      lL.want.x = 0.5 + 0.12 * wave(t * 5);
      lR.want.x = 0.3 + 0.12 * wave(t * 5 + 1.5);
      body.want.x = 0.35;
    } else if (this.mode === 'stun') {
      body.want.z = 0.16 * wave(t * 5);
      body.want.x = 0.12 * wave(t * 4.1);
      if (head) {
        head.want.z = 0.3 * wave(t * 5 + 1);
        head.want.x = 0.25;
      }
      aL.want.x = aR.want.x = 0.2;
    } else if (this.mode === 'sit') {
      lL.want.x = lR.want.x = -1.4;
      body.move.y = -0.12;
      lL.move.y = lR.move.y = -0.12;
    }
    if (this.act) {
      this.actT += d / this.actLen;
      const k = this.actT;
      rate = 26;
      const strike = (at: number) => {
        if (k >= at && !this.hitDone) {
          this.hitDone = true;
          this.onHit?.();
        }
      };
      switch (this.act) {
        case 'hit':
        case 'knock': {
          const up = ease(k / 0.42) * (1 - ease((k - 0.42) / 0.12));
          const dn = ease((k - 0.42) / 0.12) * (1 - ease((k - 0.68) / 0.32));
          aR.want.set(-2.7 * up - 0.75 * dn, 0, -0.25 * up);
          aL.want.x = 0.5 * up - 0.4 * dn;
          body.want.x = -0.24 * up + 0.38 * dn;
          body.want.y = 0.35 * up - 0.35 * dn;
          sq *= 1 + 0.07 * up - 0.09 * dn;
          strike(0.52);
          break;
        }
        case 'throw': {
          const up = ease(k / 0.45) * (1 - ease((k - 0.45) / 0.14));
          const dn = ease((k - 0.45) / 0.14) * (1 - ease((k - 0.7) / 0.3));
          aR.want.set(-3.5 * up - 0.9 * dn, 0, -0.4 * up);
          aL.want.set(-1.1 * up + 0.5 * dn, 0, 0.2);
          body.want.set(-0.3 * up + 0.35 * dn, 0.5 * up - 0.4 * dn, 0);
          lL.want.x -= 0.5 * up;
          sq *= 1 + 0.06 * up;
          strike(0.55);
          break;
        }
        case 'shoot': {
          const pull = ease(k / 0.5) * (1 - ease((k - 0.62) / 0.08));
          this.draw = k < 0.63 ? Math.max(0.01, pull) : 0;
          const hold = 1 - ease((k - 0.75) / 0.25);
          aL.want.set(-1.5 * hold, 0.15, 0.1);
          aR.want.set(-1.45 * hold, 0.35 - 0.7 * pull, -0.1);
          body.want.y = -0.5 * hold;
          if (head) head.want.y = 0.5 * hold;
          strike(0.64);
          break;
        }
        case 'cheer':
        case 'wave': {
          const h = Math.abs(wave(k * Math.PI * 3)) * (this.act === 'cheer' ? 1 : 0.15);
          this.jump = h * 0.16;
          aR.want.set(-2.8, 0, -0.35 + 0.3 * wave(k * 22));
          if (this.act === 'cheer') aL.want.set(-2.8, 0, 0.35 - 0.3 * wave(k * 22));
          sq *= 1 + 0.09 * h - 0.05;
          if (head) head.want.x = -0.25;
          break;
        }
        case 'hurt': {
          const b = bump(k);
          body.want.x = -0.5 * b;
          if (head) head.want.x = -0.35 * b;
          aL.want.x = aR.want.x = -0.8 * b;
          sq *= 1 - 0.14 * b;
          break;
        }
        case 'jump': {
          const b = bump(k);
          this.jump = b * 0.45;
          lL.want.x = -0.6 * b;
          lR.want.x = 0.5 * b;
          aL.want.x = aR.want.x = -1.9 * b;
          sq *= 1 + 0.1 * bump(k * 1.0) - 0.16 * bump((k - 0.85) / 0.15);
          break;
        }
        case 'build': {
          const b = Math.abs(wave(k * Math.PI * 2));
          aR.want.set(-1.6 + 0.9 * b, 0, -0.2);
          body.want.x = 0.3;
          strike(0.5);
          break;
        }
        case 'ring': {
          const b = bump(k);
          aL.want.set(-2.6 + 1.2 * b, 0, 0.1);
          aR.want.set(-2.6 + 1.2 * b, 0, -0.1);
          sq *= 1 - 0.12 * b;
          strike(0.45);
          break;
        }
        case 'land':
          sq *= 1 - 0.28 * bump(k);
          break;
      }
      if (k >= 1) {
        this.act = null;
        this.jump = 0;
      }
    } else {
      this.jump *= Math.exp(-d * 14);
      this.draw = 0;
    }
    // Hattu ja pää laahaavat liikkeen perässä.
    const vy = (this.yaw - this.lastYaw) / Math.max(d, 1e-3);
    this.lastYaw = this.yaw;
    const s = this.sway;
    s.z += (-s.x * 90 - s.z * 7 - Math.max(-8, Math.min(8, vy)) * 6) * d;
    s.w += (-s.y * 90 - s.w * 7 - (walk > 0.02 ? wave(ph * 2) * 16 : 0) - this.jump * 60) * d;
    s.x += s.z * d;
    s.y += s.w * d;
    if (hat) {
      hat.want.z = Math.max(-0.5, Math.min(0.5, s.x));
      hat.want.x = Math.max(-0.4, Math.min(0.4, s.y));
    }
    this.squash.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
    this.ease(d, rate);
    const y = this.pos.y;
    this.pos.y += this.jump * this.size;
    this.write();
    this.pos.y = y;
    for (const h of this.held) {
      const arm = h.arm === 'L' ? aL : aR;
      const at = HAND[this.model] ?? HAND.tonttu;
      const side = h.arm === 'L' ? 1 : -1;
      _e.copy(h.rot);
      // Jousi pysyy pystyssä, kun käsi nousee tähtäämään.
      if (h.nock !== undefined) _e.x += 0.9 * Math.max(0, Math.min(1, -arm.rot.x / 1.5));
      _m.compose(_p.set(at[0] * side + h.off.x * side, at[1] + h.off.y, at[2] + h.off.z), _q.setFromEuler(_e), _s.setScalar(h.size));
      if (this.visible) this.toys.set(h.id, _m.premultiply(arm.m));
      else this.toys.hide(h.id);
      if (h.nock === undefined) continue;
      if (this.visible && this.draw > 0) this.toys.set(h.nock, _m.compose(_p.set(at[0] * side, at[1] + h.off.y - 0.1 + 0.2 * this.draw, at[2] + h.off.z), _q.setFromEuler(_e.set(Math.PI / 2, 0, 0)), _s.setScalar(h.size * 1.1)).premultiply(arm.m));
      else this.toys.hide(h.nock);
    }
    this.flashK = Math.max(0, this.flashK - dt * 5);
    const ids = (f: (id: number) => void) => {
      for (const x of this.joints) f(x.id);
      for (const h of this.held) {
        f(h.id);
        if (h.nock !== undefined) f(h.nock);
      }
    };
    if (this.dissolve > 0) ids((id) => this.toys.look(id, Look.Dissolve, this.dissolve));
    else if (this.ghost !== null) ids((id) => this.toys.look(id, Look.Ghost, this.ghost!));
    else if (this.flashK > 0) ids((id) => this.toys.look(id, Look.Flash, this.flashK));
    else if (this.frozen > 0.02) ids((id) => this.toys.look(id, Look.Frozen, this.frozen));
    else ids((id) => this.toys.look(id, Look.Plain, 0));
  }
  private jump = 0;
  /** Jousen jännitys 0–1. */
  private draw = 0;

  /** Käden paikka huoneessa (heitot, nuolet). */
  hand(arm: 'L' | 'R' = 'R', out = new THREE.Vector3()): THREE.Vector3 {
    const at = HAND[this.model] ?? HAND.tonttu;
    return this.point(arm === 'L' ? 'armL' : 'armR', at[0] * (arm === 'L' ? 1 : -1), at[1], at[2], out);
  }
  /** Asettaa paikan ja kulkusuunnan. */
  put(p: P3, face?: number): void {
    this.pos.set(p.x, p.y, p.z);
    if (face !== undefined) {
      this.face = face;
      this.yaw = face;
      this.lastYaw = face;
    }
  }
  override look(l: Look, k = 0): void {
    super.look(l, k);
    for (const h of this.held) {
      this.toys.look(h.id, l, k);
      if (h.nock !== undefined) this.toys.look(h.nock, l, k);
    }
  }
  override remove(): void {
    this.drop();
    super.remove();
  }
}

export type CatMode = 'walk' | 'sit' | 'sleep' | 'crouch' | 'pounce' | 'eat';

/** Kissa: nelitahtinen kävely, elävä häntä, istuminen, vaaniminen ja loikka. */
export class Cat extends Rig {
  mode: CatMode = 'walk';
  speed = 0;
  face = 0;
  turn = 3.5;
  headYaw = 0;
  headPitch = 0;
  /** 0 = rauhallinen, 1 = kiihtynyt (häntä piiskaa). */
  mood = 0;
  private phase = Math.random() * 6;
  private t = Math.random() * 9;
  private low = 0;

  update(dt: number): void {
    this.t += dt;
    let dy = ((this.face - this.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * (1 - Math.exp(-dt * this.turn));
    const j = (n: string) => this.joint(n)!;
    for (const x of this.joints) {
      x.want.set(0, 0, 0);
      x.move.set(0, 0, 0);
    }
    const [fl, fr, bl, br] = [j('legFL'), j('legFR'), j('legBL'), j('legBR')];
    const body = j('body');
    const head = j('head');
    const t = this.t;
    const v = this.mode === 'walk' ? Math.min(2, this.speed / (this.size * 0.9)) : 0;
    this.phase += dt * (v > 0.02 ? 3 + v * 7 : 0);
    const p = this.phase;
    if (v > 0.02) {
      const a = 0.3 + 0.24 * v;
      const run = Math.max(0, v - 1);
      fl.want.x = wave(p) * a;
      br.want.x = wave(p + 0.6 - run * 0.4) * a;
      fr.want.x = wave(p + Math.PI) * a;
      bl.want.x = wave(p + Math.PI + 0.6 - run * 0.4) * a;
      body.move.y = Math.abs(wave(p)) * 0.02 * (1 + v);
      body.want.x = 0.035 * wave(p * 2) * (1 + run * 2);
      body.want.z = 0.035 * wave(p);
      body.want.y = 0.05 * wave(p);
      head.want.x = -0.04 * wave(p * 2 + 0.7);
    } else body.move.y = 0.006 * wave(t * 2);
    let low = 0;
    if (this.mode === 'sit') {
      body.want.x = -0.62;
      body.move.y = -0.12;
      head.want.x = 0.62;
      fl.want.x = fr.want.x = 0.62;
      bl.want.x = br.want.x = -0.85;
      low = 0.02;
    } else if (this.mode === 'sleep') {
      low = 0.24;
      fl.want.x = fr.want.x = -1.45;
      bl.want.x = br.want.x = 1.35;
      head.want.x = 0.5 + 0.04 * wave(t * 1.2);
      head.want.z = 0.25;
      body.want.x = 0.02 * wave(t * 1.2);
    } else if (this.mode === 'crouch') {
      low = 0.15;
      fl.want.x = -0.9;
      fr.want.x = -0.75;
      bl.want.x = 0.9;
      br.want.x = 0.8;
      body.want.x = 0.1;
      body.want.y = 0.09 * wave(t * 9);
      head.want.x = -0.1;
    } else if (this.mode === 'pounce') {
      fl.want.x = fr.want.x = -1.3;
      bl.want.x = br.want.x = 1.2;
      body.want.x = -0.18;
    } else if (this.mode === 'eat') {
      head.want.x = 0.95 + 0.12 * wave(t * 9);
      low = 0.07;
      fl.want.x = -0.35;
      fr.want.x = -0.35;
    }
    this.low += (low - this.low) * (1 - Math.exp(-dt * 7));
    body.move.y -= this.low;
    head.want.y += this.headYaw;
    head.want.x += this.headPitch;
    const lash = 1 + this.mood * 2.5;
    for (let i = 1; i <= 4; i++) {
      const s = j(`tail${i}`);
      s.want.y = wave(t * (1.6 + this.mood * 6) - i * 0.75) * 0.17 * lash;
      s.want.x = (this.mode === 'sit' || this.mode === 'sleep' ? 0.35 * (i === 1 ? 1.4 : -0.5) : 0) + 0.07 * wave(t * 1.3 - i * 0.5);
    }
    this.ease(dt, 13);
    this.write();
  }
  /** Lyhdyn tai silmien paikka. */
  eyes(out = new THREE.Vector3()): THREE.Vector3 {
    return this.point('head', 0, 0.17, 0.3, out);
  }
}
