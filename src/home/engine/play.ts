import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { CELL, type Home, type Platform } from '../scan/home';
import { maskUniforms } from './breach';
import type { Ray } from './stage';
import type { Ui } from './ui';

export interface Pick extends P3 {
  platform: Platform;
}
/** Paikka, johon sormi osoittaa ja johon säteen r esine mahtuu. */
export function pickSpot(home: Home, ray: Ray, r: number, ok: (p: Platform) => boolean = () => true): Pick | null {
  const hit = home.cast(ray.o, ray.d, 8);
  if (!hit) return null;
  let pl = hit.platform;
  let { x, z } = hit.point;
  if (!pl) {
    // Osuttiin kylkeen tai seinään: kokeillaan pintaa hieman eteenpäin ja sen alta.
    x -= hit.normal.x * 0.06;
    z -= hit.normal.z * 0.06;
    pl = home.platformAt(x, z, hit.point.y + 0.12, 0.05) ?? home.platformAt(hit.point.x + hit.normal.x * 0.05, hit.point.z + hit.normal.z * 0.05, hit.point.y);
  }
  if (!pl || !ok(pl)) return null;
  const p = home.fit(pl, x, z, r, 0.16);
  return p && { ...p, platform: pl };
}

/** Lattian aluemaski varjostimelle. */
export class FloorMask {
  private readonly data: Uint8Array;
  private readonly tex: THREE.DataTexture;
  constructor(readonly home: Home) {
    this.data = new Uint8Array(home.nx * home.nz);
    this.tex = new THREE.DataTexture(this.data, home.nx, home.nz, THREE.RedFormat);
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.unpackAlignment = 1;
    this.tex.needsUpdate = true;
    maskUniforms.uMask.value = this.tex;
    maskUniforms.uGrid.value.set(home.data.x0, home.data.z0, 1 / (home.nx * CELL), 1 / (home.nz * CELL));
  }
  /** Ruudut, jotka näkyvät pisteestä kantaman sisällä. */
  sight(from: P3, range: number, eye = 0.12): number {
    this.data.fill(0);
    const o = { x: from.x, y: from.y + eye, z: from.z };
    let n = 0;
    for (const c of this.home.floor.cells) {
      const p = this.home.at(c);
      const d = Math.hypot(p.x - from.x, p.z - from.z);
      if (d > range || !this.home.los(o, { x: p.x, y: 0.07, z: p.z }, 0.07)) continue;
      this.data[c] = 255;
      n++;
    }
    this.tex.needsUpdate = true;
    return n * CELL * CELL;
  }
  show(k: number, c: THREE.ColorRepresentation = '#ffc23d'): void {
    maskUniforms.uMaskK.value = k;
    maskUniforms.uMaskC.value.set(c);
  }
  dispose(): void {
    maskUniforms.uMaskK.value = 0;
    this.tex.dispose();
  }
}

export interface Lesson {
  text: string;
  who?: string;
  /** Seuraava ohje tulee, kun tämä palauttaa toden. */
  done: () => boolean;
  /** Näkyy ainakin näin kauan (s). */
  min?: number;
}
/** Opastaa ensimmäisellä tasolla askel kerrallaan pelin aikana. */
export class Coach {
  private i = 0;
  private t = 0;
  constructor(
    private readonly ui: Ui,
    private readonly list: Lesson[],
  ) {}
  get active(): boolean {
    return this.i < this.list.length;
  }
  update(dt: number): void {
    const l = this.list[this.i];
    if (!l) return;
    if (this.t === 0) this.ui.say(l.text, 0, l.who);
    this.t += dt;
    if (this.t > (l.min ?? 1.2) && l.done()) {
      this.i++;
      this.t = 0;
      if (!this.active) this.ui.say('');
    }
  }
}

/** Heiton lähtönopeus niin, että kaari osuu maaliin ajassa t. */
export function lob(from: P3, to: P3, t: number, g: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set((to.x - from.x) / t, (to.y - from.y) / t + 0.5 * g * t, (to.z - from.z) / t);
}
export const dist2 = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);
/** Siemenellinen satunnaisuus, jotta taso on sama joka kerta samassa huoneessa. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
