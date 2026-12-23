import { type P2, type P3, hitRoom } from '../../room/geom';
import { inside } from '../../games/loops';
import type { MeshData } from './nets';

/** Ruudun koko metreinä. Sama kaikille peleille. */
export const CELL = 0.05;

/** low = matto tai lava, seat = sohva tai tuoli, table = pöytä, shelf = hylly tai ikkunalauta, high = kaapin päällinen. */
export type PlatformKind = 'floor' | 'low' | 'seat' | 'table' | 'shelf' | 'high';

/** Vaakapinta, jolle peli voi rakentaa: lattia, pöytä, sohva, hylly… */
export interface Platform {
  id: number;
  kind: PlatformKind;
  y: number;
  /** Pinta-ala (m²). */
  area: number;
  /** Ruudut (ix + iz · nx). */
  cells: Uint32Array;
  /** Suurimman pinnalle mahtuvan ympyrän keskipiste ja säde. */
  x: number;
  z: number;
  r: number;
}

/** Huone sellaisena kuin se siirtyy mittaussäikeestä pelille. Origo on lattialla huoneen keskellä, x-akseli pisimmän seinän suuntaan. */
export interface HomeData {
  corners: P2[];
  height: number;
  /** Mitkä seinät on oikeasti nähty (seinä i kulmasta i kulmaan i + 1). */
  known: boolean[];
  nx: number;
  ny: number;
  nz: number;
  x0: number;
  z0: number;
  /** 0 = vapaa, 1 = nähty pinta, 2 = päätelty esineen sisus. Järjestys ix + iz · nx + iy · nx · nz. */
  solid: Uint8Array;
  platforms: Platform[];
  /** Huonekalujen pinta ilman lattiaa ja seiniä. */
  things: MeshData;
}

export interface RoomHit {
  kind: 'floor' | 'ceiling' | 'wall' | 'thing';
  point: P3;
  normal: P3;
  dist: number;
  /** Seinän numero, jos osuttiin seinään. */
  wall: number;
  platform: Platform | null;
}

/** Paikka, johon jotakin mahtuu: ympyrä vaakapinnalla. */
export interface Spot extends P3 {
  r: number;
  platform: Platform;
}

/** Etäisyys lähimpään tyhjään ruutuun ruutuina (tarkka euklidinen etäisyysmuunnos). */
export function distanceField(mask: Uint8Array, nx: number, nz: number): Float32Array {
  const INF = 1e9;
  const n = Math.max(nx, nz) + 2;
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const line = (len: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = 0;
      for (;;) {
        s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]);
        if (s > z[k] || k === 0) break;
        k--;
      }
      if (s <= z[k]) {
        v[k] = q;
      } else {
        k++;
        v[k] = q;
        z[k] = s;
      }
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) ** 2 + f[v[k]];
    }
  };
  const out = new Float32Array(nx * nz);
  const tmp = new Float64Array(nx * nz);
  // Reunan ulkopuoli lasketaan tyhjäksi, joten jokaiselle riville lisätään tyhjä pää.
  for (let i = 0; i < nx; i++) {
    f[0] = f[nz + 1] = 0;
    for (let j = 0; j < nz; j++) f[j + 1] = mask[i + j * nx] ? INF : 0;
    line(nz + 2);
    for (let j = 0; j < nz; j++) tmp[i + j * nx] = d[j + 1];
  }
  for (let j = 0; j < nz; j++) {
    f[0] = f[nx + 1] = 0;
    for (let i = 0; i < nx; i++) f[i + 1] = tmp[i + j * nx];
    line(nx + 2);
    for (let i = 0; i < nx; i++) out[i + j * nx] = Math.sqrt(d[i + 1]);
  }
  return out;
}

export class Home {
  readonly corners: P2[];
  readonly height: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly platforms: Platform[];
  readonly floor: Platform;
  /** Vapaan lattian etäisyys lähimpään esteeseen metreinä; 0 = este. */
  readonly clear: Float32Array;
  /** Lattian ruutu → alue, jolta pääsee toiseen; pelit käyttävät vain suurinta. */
  private readonly free: Uint8Array;
  private readonly tops: (Platform[] | undefined)[];
  private readonly reached = new Map<number, Uint8Array>();
  private readonly margins = new Map<number, Float32Array>();

  constructor(readonly data: HomeData) {
    this.corners = data.corners;
    this.height = data.height;
    this.nx = data.nx;
    this.ny = data.ny;
    this.nz = data.nz;
    this.platforms = data.platforms;
    this.floor = data.platforms.find((p) => p.kind === 'floor')!;
    this.free = new Uint8Array(this.nx * this.nz);
    for (const c of this.floor.cells) this.free[c] = 1;
    this.clear = distanceField(this.free, this.nx, this.nz).map((v) => Math.max(0, v - 0.5) * CELL);
    this.tops = Array.from({ length: this.nx * this.nz }, () => undefined as unknown as Platform[]);
    for (const p of this.platforms) if (p.kind !== 'floor') for (const c of p.cells) (this.tops[c] ??= []).push(p);
  }

  get walls(): number {
    return this.corners.length;
  }
  /** Huonekalujen pinnat ilman lattiaa, isoin ensin. */
  get surfaces(): Platform[] {
    return this.platforms.filter((p) => p.kind !== 'floor').sort((a, b) => b.area - a.area);
  }
  /** Lattian pienin ja suurin koordinaatti. */
  get size(): { w: number; d: number } {
    const xs = this.corners.map((p) => p.x);
    const zs = this.corners.map((p) => p.z);
    return { w: Math.max(...xs) - Math.min(...xs), d: Math.max(...zs) - Math.min(...zs) };
  }

  cell(x: number, z: number): number {
    const i = Math.floor((x - this.data.x0) / CELL);
    const j = Math.floor((z - this.data.z0) / CELL);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : i + j * this.nx;
  }
  at(c: number): P2 {
    return { x: this.data.x0 + ((c % this.nx) + 0.5) * CELL, z: this.data.z0 + (Math.floor(c / this.nx) + 0.5) * CELL };
  }
  inside(p: P2): boolean {
    return inside(p, this.corners);
  }
  isSolid(x: number, y: number, z: number): boolean {
    const c = this.cell(x, z);
    const k = Math.floor(y / CELL);
    return c >= 0 && k >= 0 && k < this.ny && this.data.solid[c + k * this.nx * this.nz] > 0;
  }
  /** Etäisyys lattialla lähimpään esteeseen tai seinään (0 = este). */
  clearance(x: number, z: number): number {
    const c = this.cell(x, z);
    return c < 0 ? 0 : this.clear[c];
  }
  /** Pinta pisteen kohdalla korkeudella y (tai heti sen alla). */
  platformAt(x: number, z: number, y = 9, tol = 0.09): Platform | null {
    const c = this.cell(x, z);
    if (c < 0) return null;
    let best: Platform | null = null;
    for (const p of this.tops[c] ?? []) if (p.y <= y + tol && (!best || p.y > best.y)) best = p;
    return best ?? (this.free[c] ? this.floor : null);
  }
  /** Ylimmän kiinteän ruudun yläpinta korkeuden `below` alapuolella; lattia = 0. */
  heightAt(x: number, z: number, below = 9): number {
    const c = this.cell(x, z);
    if (c < 0) return 0;
    const n = this.nx * this.nz;
    for (let k = Math.min(this.ny, Math.ceil(below / CELL)) - 1; k >= 0; k--) {
      if (!this.data.solid[c + k * n]) continue;
      const y = (k + 1) * CELL;
      const p = this.tops[c]?.find((q) => Math.abs(q.y - y) < 0.09);
      return p ? p.y : y;
    }
    return 0;
  }

  /** Hipooko säteen r pallo huonekalua, seinää tai kattoa. */
  tight(p: P3, r: number): boolean {
    const { x, y, z } = p;
    if (y > this.height - r || !this.inside({ x: x + r, z }) || !this.inside({ x: x - r, z }) || !this.inside({ x, z: z + r }) || !this.inside({ x, z: z - r })) return true;
    return this.isSolid(x, y, z) || this.isSolid(x, y - r, z) || this.isSolid(x, y + r, z) || this.isSolid(x + r, y, z) || this.isSolid(x - r, y, z) || this.isSolid(x, y, z + r) || this.isSolid(x, y, z - r);
  }
  /** Ensimmäinen este säteellä: huonekalu, seinä, lattia tai katto. */
  cast(o: P3, d: P3, max = 14): RoomHit | null {
    const shell = this.inside(o) ? hitRoom(this.corners, this.height, o, d) : null;
    const t = this.march(o, d, Math.min(max, shell?.dist ?? max));
    if (t) {
      const p = { x: o.x + d.x * t.t, y: o.y + d.y * t.t, z: o.z + d.z * t.t };
      const at = { x: p.x + d.x * 0.02, z: p.z + d.z * 0.02 };
      const top = d.y < 0 ? this.platformAt(at.x, at.z, p.y + 0.02) : null;
      if (top && top.kind !== 'floor' && Math.abs(top.y - p.y) < 0.09) {
        const k = (top.y - o.y) / d.y;
        if (k > 0) {
          const q = { x: o.x + d.x * k, y: top.y, z: o.z + d.z * k };
          return { kind: 'thing', point: q, normal: { x: 0, y: 1, z: 0 }, dist: k, wall: -1, platform: top };
        }
      }
      return { kind: 'thing', point: p, normal: t.n, dist: t.t, wall: -1, platform: null };
    }
    if (!shell || shell.dist > max) return null;
    if (shell.surface === -2) return { kind: 'floor', point: shell.point, normal: { x: 0, y: 1, z: 0 }, dist: shell.dist, wall: -1, platform: this.floor };
    if (shell.surface === -1) return { kind: 'ceiling', point: shell.point, normal: { x: 0, y: -1, z: 0 }, dist: shell.dist, wall: -1, platform: null };
    return { kind: 'wall', point: shell.point, normal: this.wallNormal(shell.surface), dist: shell.dist, wall: shell.surface, platform: null };
  }
  /** Seinän normaali huoneeseen päin. */
  wallNormal(i: number): P3 {
    const a = this.corners[i];
    const b = this.corners[(i + 1) % this.corners.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: -(b.z - a.z) / l, y: 0, z: (b.x - a.x) / l };
  }
  wallLength(i: number): number {
    const a = this.corners[i];
    const b = this.corners[(i + 1) % this.corners.length];
    return Math.hypot(b.x - a.x, b.z - a.z);
  }
  /** Seinän piste: u metriä kulmasta i, korkeus v, inward metriä seinästä huoneeseen. */
  wallPoint(i: number, u: number, v: number, inward = 0): P3 {
    const a = this.corners[i];
    const b = this.corners[(i + 1) % this.corners.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const n = this.wallNormal(i);
    return { x: a.x + ((b.x - a.x) / l) * u + n.x * inward, y: v, z: a.z + ((b.z - a.z) / l) * u + n.z * inward };
  }

  /** Kulkee säteen ruutu kerrallaan ja palauttaa ensimmäisen kiinteän ruudun. */
  private march(o: P3, d: P3, max: number): { t: number; n: P3 } | null {
    const { solid, x0, z0 } = this.data;
    const px = (o.x - x0) / CELL;
    const py = o.y / CELL;
    const pz = (o.z - z0) / CELL;
    let i = Math.floor(px);
    let k = Math.floor(py);
    let j = Math.floor(pz);
    const si = d.x > 0 ? 1 : -1;
    const sk = d.y > 0 ? 1 : -1;
    const sj = d.z > 0 ? 1 : -1;
    const di = Math.abs(1 / d.x);
    const dk = Math.abs(1 / d.y);
    const dj = Math.abs(1 / d.z);
    let ti = d.x ? (si > 0 ? i + 1 - px : px - i) * di : Infinity;
    let tk = d.y ? (sk > 0 ? k + 1 - py : py - k) * dk : Infinity;
    let tj = d.z ? (sj > 0 ? j + 1 - pz : pz - j) * dj : Infinity;
    const end = max / CELL;
    const n = this.nx * this.nz;
    let t = 0;
    let axis = 1;
    // Lähtöruutu ohitetaan: säde alkaa usein pinnalta, jolla ampuja seisoo.
    while (t < end) {
      if (ti <= tk && ti <= tj) {
        t = ti;
        ti += di;
        i += si;
        axis = 0;
      } else if (tk <= tj) {
        t = tk;
        tk += dk;
        k += sk;
        axis = 1;
      } else {
        t = tj;
        tj += dj;
        j += sj;
        axis = 2;
      }
      if (t >= end) return null;
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) {
        if ((i < 0 && si < 0) || (j < 0 && sj < 0) || (i >= this.nx && si > 0) || (j >= this.nz && sj > 0)) return null;
        continue;
      }
      if (k < 0 && sk < 0) return null;
      if (k >= this.ny && sk > 0) return null;
      if (k < 0 || k >= this.ny || !solid[i + j * this.nx + k * n]) continue;
      return { t: t * CELL, n: { x: axis === 0 ? -si : 0, y: axis === 1 ? -sk : 0, z: axis === 2 ? -sj : 0 } };
    }
    return null;
  }
  /** Onko kahden pisteen välillä esteetön näköyhteys. skip = päistä ohitettava matka (m). */
  los(a: P3, b: P3, skip = 0.09): boolean {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dy, dz);
    if (l <= skip * 2) return true;
    const d = { x: dx / l, y: dy / l, z: dz / l };
    const o = { x: a.x + d.x * skip, y: a.y + d.y * skip, z: a.z + d.z * skip };
    if (this.march(o, d, l - skip * 2)) return false;
    // Muun muotoisessa huoneessa seinäkin voi olla välissä.
    if (this.corners.length > 4) for (let s = 0.15; s < l; s += 0.15) if (!this.inside({ x: a.x + d.x * s, z: a.z + d.z * s })) return false;
    return true;
  }

  /** Etäisyys pinnan reunaan metreinä jokaisessa ruudussa. */
  margin(p: Platform): Float32Array {
    let d = this.margins.get(p.id);
    if (!d) {
      const mask = new Uint8Array(this.nx * this.nz);
      for (const c of p.cells) mask[c] = 1;
      d = distanceField(mask, this.nx, this.nz).map((v) => Math.max(0, v - 0.5) * CELL);
      this.margins.set(p.id, d);
    }
    return d;
  }
  /** Lähin pinnan kohta, johon säteen r ympyrä mahtuu enintään `reach` metrin päästä pisteestä. */
  fit(p: Platform, x: number, z: number, r: number, reach = 0.2): P3 | null {
    const d = this.margin(p);
    const c = this.cell(x, z);
    if (c >= 0 && d[c] >= r) return { x, y: p.y, z };
    let best = -1;
    let bd = reach * reach;
    for (const q of p.cells) {
      if (d[q] < r) continue;
      const a = this.at(q);
      const e = (a.x - x) ** 2 + (a.z - z) ** 2;
      if (e < bd) {
        bd = e;
        best = q;
      }
    }
    return best < 0 ? null : { ...this.at(best), y: p.y };
  }

  /** Paikkoja pinnalta suurimmasta alkaen niin, etteivät ne mene päällekkäin. */
  spots(p: Platform, r: number, max = 99, gap = 0.04): Spot[] {
    const { nx, nz } = this;
    const mask = new Uint8Array(nx * nz);
    for (const c of p.cells) mask[c] = 1;
    const d = distanceField(mask, nx, nz);
    const out: Spot[] = [];
    const taken: { x: number; z: number; r: number }[] = [];
    const list = [...p.cells].sort((a, b) => d[b] - d[a]);
    for (const c of list) {
      if (out.length >= max) break;
      const have = (d[c] - 0.5) * CELL;
      if (have < r) break;
      const q = this.at(c);
      if (taken.some((t) => Math.hypot(t.x - q.x, t.z - q.z) < t.r + r + gap)) continue;
      out.push({ x: q.x, y: p.y, z: q.z, r: Math.min(have, r * 1.6), platform: p });
      taken.push({ x: q.x, z: q.z, r });
    }
    return out;
  }

  /** Lyhin reitti lattialla niin, että säteen r kokoinen kulkija mahtuu. Palauttaa suorat osuudet tai null. */
  path(a: P2, b: P2, r = 0.12): P2[] | null {
    const { nx, nz } = this;
    const near = (p: P2) => this.nearestFree(p, r);
    const s = near(a);
    const g = near(b);
    if (s < 0 || g < 0) return null;
    const cost = new Float32Array(nx * nz).fill(Infinity);
    const from = new Int32Array(nx * nz).fill(-1);
    // Käsitelty ruutu ei palaa jonoon. Muuten pyöristys kasvattaisi jonoa rajatta.
    const done = new Uint8Array(nx * nz);
    const heap = new Heap();
    const gx = g % nx;
    const gz = Math.floor(g / nx);
    const h = (c: number) => Math.hypot((c % nx) - gx, Math.floor(c / nx) - gz);
    cost[s] = 0;
    heap.push(s, h(s));
    while (heap.size) {
      const c = heap.pop();
      if (done[c]) continue;
      done[c] = 1;
      if (c === g) break;
      const cx = c % nx;
      const cz = Math.floor(c / nx);
      for (let k = 0; k < 8; k++) {
        const x = cx + DX[k];
        const z = cz + DZ[k];
        if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
        const n = x + z * nx;
        const cl = this.clear[n];
        if (cl < r || done[n]) continue;
        // Kapeikossa kulkeminen maksaa hieman enemmän, jotta reitti ei viistä huonekaluja.
        const w = cost[c] + DL[k] * (1 + 0.6 * Math.max(0, 1 - (cl - r) / 0.2));
        if (w >= cost[n]) continue;
        cost[n] = w;
        from[n] = c;
        heap.push(n, w + h(n));
      }
    }
    if (from[g] < 0 && s !== g) return null;
    const cells: number[] = [g];
    while (cells[0] !== s) cells.unshift(from[cells[0]]);
    // Oiotaan mutkat, joiden yli näkee.
    const pts = cells.map((c) => this.at(c));
    const out: P2[] = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = Math.min(pts.length - 1, i + 60);
      while (j > i + 1 && !this.walkable(pts[i], pts[j], r)) j--;
      out.push(pts[j]);
      i = j;
    }
    return out;
  }
  /** Pääseekö lattialla suoraan pisteestä toiseen. */
  walkable(a: P2, b: P2, r: number): boolean {
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    for (let s = 0; s <= l; s += CELL * 0.7) if (this.clearance(a.x + ((b.x - a.x) * s) / (l || 1), a.z + ((b.z - a.z) * s) / (l || 1)) < r * 0.92) return false;
    return true;
  }
  /** Lattian ruudut, joiden välillä säteen r kulkija pääsee liikkumaan (suurin yhtenäinen alue). */
  reach(r: number): Uint8Array {
    const k = Math.round(r * 100);
    let out = this.reached.get(k);
    if (out) return out;
    const { nx, nz } = this;
    const seen = new Uint8Array(nx * nz);
    let best: number[] = [];
    for (const s of this.floor.cells) {
      if (seen[s] || this.clear[s] < r) continue;
      const list = [s];
      seen[s] = 1;
      for (let q = 0; q < list.length; q++) {
        const c = list[q];
        const x = c % nx;
        for (const n of [x > 0 ? c - 1 : -1, x < nx - 1 ? c + 1 : -1, c - nx, c + nx]) {
          if (n < 0 || n >= nx * nz || seen[n] || this.clear[n] < r) continue;
          seen[n] = 1;
          list.push(n);
        }
      }
      if (list.length > best.length) best = list;
    }
    out = new Uint8Array(nx * nz);
    for (const c of best) out[c] = 1;
    this.reached.set(k, out);
    return out;
  }
  /** Lähin lattian ruutu, johon säteen r kulkija mahtuu ja josta pääsee muualle, tai -1. */
  nearestFree(p: P2, r = 0.12): number {
    const ok = this.reach(r);
    const c = this.cell(p.x, p.z);
    if (c >= 0 && ok[c]) return c;
    let best = -1;
    let bd = Infinity;
    for (const f of this.floor.cells) {
      if (!ok[f]) continue;
      const q = this.at(f);
      const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    return best;
  }
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];
const DL = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

class Heap {
  private readonly c: number[] = [];
  private readonly p: number[] = [];
  get size(): number {
    return this.c.length;
  }
  push(c: number, p: number): void {
    let i = this.c.length;
    this.c.push(c);
    this.p.push(p);
    while (i > 0) {
      const u = (i - 1) >> 1;
      if (this.p[u] <= p) break;
      this.c[i] = this.c[u];
      this.p[i] = this.p[u];
      i = u;
    }
    this.c[i] = c;
    this.p[i] = p;
  }
  pop(): number {
    const top = this.c[0];
    const c = this.c.pop()!;
    const p = this.p.pop()!;
    const n = this.c.length;
    if (!n) return top;
    let i = 0;
    for (;;) {
      let k = i * 2 + 1;
      if (k >= n) break;
      if (k + 1 < n && this.p[k + 1] < this.p[k]) k++;
      if (this.p[k] >= p) break;
      this.c[i] = this.c[k];
      this.p[i] = this.p[k];
      i = k;
    }
    this.c[i] = c;
    this.p[i] = p;
    return top;
  }
}
