import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { Rig } from './puppet';
import { Look, type Toys } from './toys';

/** Naama on mallinnettu 0,6-kertaisena silmään nähden, ja silmäkuoppa on siinä tässä pisteessä (tools/art/beasts.py). */
const UNIT = 0.6;
const SOCKET = new THREE.Vector3(0, 1.1, 0.35);
/** Käsivarren palan pituus mallissa. */
const PIECE = 0.42;

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const a1 = new THREE.Vector3();
const b1 = new THREE.Vector3();
const c1 = new THREE.Vector3();
const d1 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const m1 = new THREE.Matrix4();
const s1 = new THREE.Vector3();
const clamp = (v: number, k: number) => Math.max(-k, Math.min(k, v));

/** Seinän takaa kurkistava yksisilmäinen jättiläinen. Silmä istuu naaman kuoppaan ja kääntyy sen mukana. */
export class GiantFace {
  readonly eye: Rig;
  private readonly face: Rig;
  private mood = 0;
  private flash = 0;

  constructor(
    toys: Toys,
    /** Silmän koko metreinä. */
    readonly size: number,
  ) {
    this.eye = new Rig(toys, 'silma', '#ffffff', size);
    this.face = new Rig(toys, 'naama', '#ffffff', size / UNIT);
  }
  set visible(v: boolean) {
    this.eye.visible = this.face.visible = v;
  }
  get visible(): boolean {
    return this.eye.visible;
  }
  /** Osuma välähtää silmässä ja hieman naamassa. */
  hit(): void {
    this.flash = 0.14;
    this.eye.look(Look.Flash, 0.9);
    this.face.look(Look.Flash, 0.35);
  }
  /**
   * at = silmän keskipiste, yaw = suunta huoneeseen, gaze = mitä jättiläinen katsoo, open = silmä auki 0–1,
   * mood = −1 säikähtänyt … 1 vihainen.
   */
  draw(dt: number, t: number, at: P3, yaw: number, gaze: P3, open: number, mood: number): void {
    if (this.flash > 0 && (this.flash -= dt) <= 0) {
      this.eye.look(Look.Plain, 0);
      this.face.look(Look.Plain, 0);
    }
    if (this.visible) {
      this.mood += (mood - this.mood) * Math.min(1, dt * 7);
      const far = Math.hypot(gaze.x - at.x, gaze.z - at.z);
      const w = Math.atan2(gaze.x - at.x, gaze.z - at.z) - yaw;
      const turn = clamp(Math.atan2(Math.sin(w), Math.cos(w)), 1);
      const tilt = clamp(-Math.atan2(gaze.y - at.y, far), 0.6);
      // Pää kääntyy katseen mukana puolittain, silmä loput.
      const head = turn * 0.32;
      const nod = tilt * 0.3 + 0.03 * Math.sin(t * 1.1);
      const lean = 0.05 * Math.sin(t * 0.8) + 0.04 * this.mood * Math.sin(t * 17);
      this.eye.pos.set(at.x, at.y, at.z);
      this.eye.yaw = yaw + head;
      this.eye.pitch = nod;
      this.eye.roll = lean;
      const e = this.eye.joint('eye')!;
      e.rot.set(clamp(tilt - nod, 0.5), clamp(turn - head, 0.6) + 0.04 * Math.sin(t * 7), 0);
      this.eye.joint('lidT')!.rot.x = -1.05 * open;
      this.eye.joint('lidB')!.rot.x = 0.8 * open;
      const k = this.face.size;
      a1.copy(SOCKET).multiplyScalar(k).applyAxisAngle(Y, yaw);
      this.face.pos.set(at.x - a1.x, at.y - a1.y, at.z - a1.z);
      this.face.yaw = yaw;
      this.face.joint('face')!.rot.set(nod, head, lean);
      for (const s of [1, -1]) {
        const b = this.face.joint(s > 0 ? 'browL' : 'browR')!;
        b.rot.z = s * 0.3 * this.mood;
        b.move.y = 0.035 * open - 0.05 * Math.max(0, this.mood);
      }
    }
    this.eye.write();
    this.face.write();
  }
  /** Paikka, josta hengitys höyryää. */
  nose(out = new THREE.Vector3()): THREE.Vector3 {
    return this.face.point('face', 0, -0.56, 0.42, out);
  }
  remove(): void {
    this.eye.remove();
    this.face.remove();
  }
}

/** Käsi, jonka varsi jatkuu kaarena olkapäältä asti. */
export class GiantArm {
  readonly hand: Rig;
  private readonly ids: number[] = [];

  constructor(
    private readonly toys: Toys,
    private readonly size: number,
  ) {
    this.hand = new Rig(toys, 'koura', '#ffffff', size);
    this.hand.visible = false;
  }
  /**
   * from = varren alkupää, via = reikä, jonka läpi varsi kulkee matkalla. Käden paikka ja asento luetaan
   * hand-mallista. lift = kaaren korkeus varren pituuteen nähden.
   */
  draw(from: P3, lift = 0.3, via?: P3): void {
    this.hand.write();
    if (!this.hand.visible) {
      for (const id of this.ids) this.toys.hide(id);
      return;
    }
    // Varsi alkaa kämmenen takaosasta ja nousee kaarella olkapäähän.
    // (kämmenen nivel on ranteen takana, joten varren pää osuu melkein siihen).
    this.hand.point('palm', 0, 0.01, 0.07, a1);
    const mid = via ?? from;
    b1.set(mid.x, mid.y, mid.z);
    const span = a1.distanceTo(b1);
    c1.addVectors(a1, b1).multiplyScalar(0.5);
    c1.y += span * lift;
    const rest = via ? Math.hypot(from.x - via.x, from.y - via.y, from.z - via.z) : 0;
    const cut = span / (span + rest || 1);
    const n = Math.max(1, Math.min(18, Math.ceil((span * 1.1 + rest) / (this.size * PIECE * 0.8))));
    while (this.ids.length < n) this.ids.push(this.toys.add(this.ids.length % 3 === 1 ? 'varsi2' : 'varsi1'));
    const at = (t: number, out: THREE.Vector3) => {
      if (via && t > cut) return out.set(from.x, from.y, from.z).lerp(b1, (1 - t) / (1 - cut));
      const k = t / cut;
      return out.copy(a1).multiplyScalar((1 - k) ** 2).addScaledVector(c1, 2 * k * (1 - k)).addScaledVector(b1, k * k);
    };
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    this.ids.forEach((id, i) => {
      if (i >= n) return this.toys.hide(id);
      at(i / n, p);
      at((i + 1) / n, q);
      d1.subVectors(p, q);
      const len = d1.length();
      q1.setFromUnitVectors(Z, d1.divideScalar(len || 1));
      // Palat ovat kääntyneet eri asentoihin, jottei toisto erotu.
      q1.multiply(q2.setFromAxisAngle(Z, (i % 3 === 1 ? 0 : i * 2.1) + 0.2));
      const k = this.size * (0.98 + 0.42 * ((i + 0.5) / n));
      m1.compose(p.add(q).multiplyScalar(0.5), q1, s1.set(k, k, (len * 1.42) / PIECE));
      this.toys.set(id, m1);
    });
  }
  remove(): void {
    this.hand.remove();
    for (const id of this.ids) this.toys.remove(id);
    this.ids.length = 0;
  }
}
