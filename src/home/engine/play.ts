import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { CELL, type Home, type Platform } from '../scan/home';
import { maskUniforms } from './breach';
import type { Ray, Stage } from './stage';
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
  /** Paikka huoneessa, johon ohje viittaa: lappu ja nuoli osoittavat sinne. */
  at?: () => P3 | null;
  tag?: string;
}
/** Opastaa ensimmäisellä tasolla askel kerrallaan pelin aikana. */
export class Coach {
  private i = 0;
  private t = 0;
  constructor(
    private readonly ui: Ui,
    private readonly list: Lesson[],
    private readonly st: Stage | null = null,
  ) {}
  get active(): boolean {
    return this.i < this.list.length;
  }
  update(dt: number): void {
    // Jo tehtyä ei neuvota.
    while (this.t === 0 && this.active && this.list[this.i].min === undefined && this.list[this.i].done()) this.i++;
    const l = this.list[this.i];
    if (!l) {
      if (this.t === 0 && this.i === this.list.length) {
        this.i++;
        this.ui.say('');
      }
      return;
    }
    if (this.t === 0) this.ui.say(l.text, 0, l.who);
    this.t += dt;
    const p = this.st && l.at?.();
    if (p && this.st) {
      this.ui.mark(this.st, 'ohje', { x: p.x, y: p.y + 0.2, z: p.z }, l.tag ?? 'Tähän', 'gold', true);
      this.st.fx.ring({ x: p.x, y: p.y + 0.012, z: p.z }, 0.1 + 0.02 * Math.sin(this.t * 5), '#ffd24a', { width: 0.14, dash: 10, spin: 0.2 });
    }
    // Pelaaja saa edetä nopeammin kuin ohje: seuraavan askeleen teko riittää.
    const next = this.list[this.i + 1];
    const ahead = this.t > 1 && !!next && next.min === undefined && next.done();
    if ((this.t > (l.min ?? 1.2) && l.done()) || ahead) {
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

/** Korkein pinta, jonka seisova pelaaja vielä näkee (m). */
export const SEEN = 1.72;
/** Pelipaikka huoneessa: huonekalun päällä, lattialla tai ilmassa leijuvalla saarella. */
export interface Site extends P3 {
  r: number;
  platform: Platform | null;
  kind: 'thing' | 'floor' | 'isle';
}
/**
 * Valitsee huoneen muodoista pelipaikat: ensin huonekalut, sitten lattia ja lopuksi leijuvat saaret,
 * jotta peli toimii myös lähes tyhjässä huoneessa.
 */
export function pickSites(home: Home, o: { min: number; max: number; r: number; gap: number; floor?: number; isles?: number; low?: number; ok?: (p: P3) => boolean }): Site[] {
  const out: Site[] = [];
  const far = (p: P3, gap: number): boolean => out.every((q) => Math.hypot(q.x - p.x, (q.y - p.y) * 0.9, q.z - p.z) > gap);
  const add = (p: P3, r: number, platform: Platform | null, kind: Site['kind'], gap = o.gap): boolean => {
    if (out.length >= o.max || !far(p, gap) || o.ok?.(p) === false) return false;
    out.push({ x: p.x, y: p.y, z: p.z, r, platform, kind });
    return true;
  };
  // Huonekalut: ensin yksi paikka joka pinnalle, sitten isoille toinen ja kolmas.
  // Silmien korkeuden yläpuolella olevaa pintaa ei näe, joten sinne ei sijoiteta mitään.
  const tops = home.surfaces.filter((p) => p.y < Math.min(SEEN, home.height - 0.35));
  const lists = tops.map((p) => {
    const big = home.spots(p, o.r, 4, o.gap - 2 * o.r);
    return big.length ? big : home.spots(p, o.low ?? o.r * 0.7, 2, o.gap - 2 * o.r);
  });
  for (let k = 0; k < 4; k++) for (const l of lists) if (l[k]) add(l[k], l[k].r, l[k].platform, 'thing');
  const floor = home.spots(home.floor, o.r, 14, Math.max(0.1, o.gap * 1.35 - 2 * o.r)).filter((s) => home.clearance(s.x, s.z) >= o.r);
  let n = 0;
  for (const s of floor) if (n < (o.floor ?? 3) && add(s, o.r, home.floor, 'floor', o.gap * 1.1)) n++;
  // Leijuvat saaret korkeuseroiksi, jos huonekaluja on vähän. isles = -1 kieltää ne kokonaan.
  const high = out.filter((s) => s.y > 0.7).length;
  let isles = o.isles === -1 ? 0 : Math.max(o.min - out.length, Math.min(o.isles ?? 2, 3 - high));
  const cells = home.floor.cells.filter((c) => home.clear[c] > 0.3).sort((a, b) => home.clear[b] - home.clear[a]);
  for (let step = 0; step < 3 && isles > 0; step++) {
    for (let i = 0; i < cells.length && isles > 0; i += 7) {
      const p = home.at(cells[i]);
      const y = 0.75 + ((isles * 0.37 + i * 0.013) % 0.75);
      if (add({ x: p.x, y: Math.min(home.height - 0.8, y), z: p.z }, o.r * 1.1, null, 'isle', o.gap * (1.15 - step * 0.2))) isles--;
    }
  }
  // Pienessä huoneessa tyydytään tiheämpään.
  if (out.length < o.min) for (const s of home.spots(home.floor, o.r, 20, 0.12)) if (out.length < o.min) add(s, o.r, home.floor, 'floor', o.gap * 0.75);
  return out;
}

/** Kaari kahden paikan välillä niin, ettei se kulje huonekalujen läpi. */
export class Arc {
  readonly len: number;
  private c: THREE.Vector3;
  constructor(
    readonly a: THREE.Vector3,
    readonly b: THREE.Vector3,
    home: Home,
    lift = 0.12,
  ) {
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const flat = Math.hypot(b.x - a.x, b.z - a.z);
    const top = Math.max(a.y, b.y) + lift + flat * 0.12;
    // Kaari kiertää esteen ylhäältä tai huoneen keskustan puolelta, esimerkiksi hyllylevyjen edestä.
    const l0 = Math.hypot(mid.x, mid.z) || 1;
    const inn = { x: -mid.x / l0, z: -mid.z / l0 };
    const max = home.height * 2 - 0.24 - (a.y + b.y) / 2;
    this.c = mid.clone().setY(Math.min(max, top));
    let best = 1e9;
    let pick = this.c.clone();
    search: for (const side of [0, 0.35, 0.7, 1.05]) {
      for (const up of side ? [-0.5, 0, 0.3, 0.7] : [0, 0.25, 0.55, 0.9]) {
        const y = up < 0 ? (a.y + b.y) / 2 : top + up;
        this.c.set(mid.x + inn.x * side, Math.min(max, y), mid.z + inn.z * side);
        const n = this.blocked(home);
        const cost = n * 10 + side + Math.max(0, up);
        if (cost < best) {
          best = cost;
          pick = this.c.clone();
          if (!n) break search;
        }
      }
    }
    this.c.copy(pick);
    let l = 0;
    const p = new THREE.Vector3().copy(a);
    const q = new THREE.Vector3();
    for (let i = 1; i <= 16; i++) {
      this.at(i / 16, q);
      l += p.distanceTo(q);
      p.copy(q);
    }
    this.len = l;
  }
  /** Kuinka moni kohta kaaresta osuu huonekaluun tai seinän taakse. */
  private blocked(home: Home): number {
    const p = new THREE.Vector3();
    let n = 0;
    for (let i = 3; i < 22; i++) {
      this.at(i / 24, p);
      if (!home.inside(p) || home.isSolid(p.x, p.y, p.z) || home.isSolid(p.x, p.y - 0.06, p.z)) n++;
    }
    return n;
  }
  at(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const u = 1 - t;
    return out.set(
      u * u * this.a.x + 2 * u * t * this.c.x + t * t * this.b.x,
      u * u * this.a.y + 2 * u * t * this.c.y + t * t * this.b.y,
      u * u * this.a.z + 2 * u * t * this.c.z + t * t * this.b.z,
    );
  }
  /** Kulkusuunta (derivaatta). */
  dir(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const u = 1 - t;
    return out.set(
      2 * u * (this.c.x - this.a.x) + 2 * t * (this.b.x - this.c.x),
      2 * u * (this.c.y - this.a.y) + 2 * t * (this.b.y - this.c.y),
      2 * u * (this.c.z - this.a.z) + 2 * t * (this.b.z - this.c.z),
    );
  }
}
