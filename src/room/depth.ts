import type { P3, WallSeg } from './geom';

/**
 * Seinät syvyyskuvasta. Tasojen tunnistus tarvitsee kuviointia, joten tasainen maalattu seinä jää siltä
 * löytymättä; syvyysarvio kattaa senkin. Pisteistä pidetään vain pystypinnat huonekalujen yläpuolelta.
 */

/** Pystypinnan näyte: paikka, vaakasuuntainen normaali kameraan päin ja etäisyys mittaushetkellä. */
export interface DepthSample extends P3 {
  nx: number;
  nz: number;
  far: number;
}

const GRID_X = 22;
const GRID_Y = 32;
/** Normaali lasketaan näin monen ruudun päästä: lähempää mitattuna kohina kääntelisi sitä. */
const STEP = 2;
const MIN_M = 0.4;
const MAX_M = 7.5;

/**
 * Lukee syvyyskuvan harvana ruudukkona. `depthAt` saa kuvan koordinaatit 0–1 (vasen yläkulma) ja
 * palauttaa metrit; `proj` ja `cam` ovat projektio- ja kameramatriisi sarakkeittain.
 */
export function sampleDepth(depthAt: (x: number, y: number) => number, proj: ArrayLike<number>, cam: ArrayLike<number>): DepthSample[] {
  // Ruudukko siirtyy hieman joka kerralla, jotta mittaus peittää seinän eikä vain samoja rivejä.
  const ju = Math.random();
  const jv = Math.random();
  const pts: (P3 & { far: number } | null)[] = [];
  for (let j = 0; j < GRID_Y; j++)
    for (let i = 0; i < GRID_X; i++) {
      const u = (i + ju) / GRID_X;
      const v = (j + jv) / GRID_Y;
      const z = depthAt(u, v);
      if (!(z > MIN_M && z < MAX_M)) {
        pts.push(null);
        continue;
      }
      const x = (z * (u * 2 - 1 + proj[8])) / proj[0];
      const y = (z * (1 - v * 2 + proj[9])) / proj[5];
      pts.push({
        x: cam[0] * x + cam[4] * y - cam[8] * z + cam[12],
        y: cam[1] * x + cam[5] * y - cam[9] * z + cam[13],
        z: cam[2] * x + cam[6] * y - cam[10] * z + cam[14],
        far: z,
      });
    }
  const out: DepthSample[] = [];
  for (let j = STEP; j < GRID_Y - STEP; j++)
    for (let i = STEP; i < GRID_X - STEP; i++) {
      const k = j * GRID_X + i;
      const [c, l, r, t, b] = [pts[k], pts[k - STEP], pts[k + STEP], pts[k - STEP * GRID_X], pts[k + STEP * GRID_X]];
      if (!c || !l || !r || !t || !b) continue;
      const a = { x: r.x - l.x, y: r.y - l.y, z: r.z - l.z };
      const d = { x: t.x - b.x, y: t.y - b.y, z: t.z - b.z };
      let nx = a.y * d.z - a.z * d.y;
      const ny = a.z * d.x - a.x * d.z;
      let nz = a.x * d.y - a.y * d.x;
      const len = Math.hypot(nx, ny, nz);
      const flat = Math.hypot(nx, nz);
      if (!len || Math.abs(ny) / len > 0.3) continue;
      nx /= flat;
      nz /= flat;
      if ((cam[12] - c.x) * nx + (cam[14] - c.z) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      out.push({ x: c.x, y: c.y, z: c.z, nx, nz, far: c.far });
    }
  return out;
}

const BIN = 0.08;
/** Kattavuuden ruutu seinän pinnalla (m). */
const CELL = 0.25;
/** Tätä pienempi pinta ei vielä ole seinä (m²). */
const MIN_AREA = 0.9;

/** Näytteet yhdistetään tämän kokoisiin kuutioihin, joten pitkäkin mittaus muistaa kaikki seinät. */
const VOXEL = 0.1;
/** Osumien yläraja: vanha mittaus ei saa jyrätä uudempaa ja tarkempaa. */
const MAX_HITS = 8;

interface Voxel extends DepthSample {
  hits: number;
}

/** Kerää näytteet ja etsii niistä seinälinjat huoneen pääsuunnissa. */
export class DepthWalls {
  private readonly voxels = new Map<string, Voxel>();
  constructor(readonly max = 9000) {}

  /** Yhdistetyt näytteet (enintään `max`). */
  get samples(): Iterable<DepthSample> {
    return this.voxels.values();
  }

  add(s: DepthSample[]): void {
    for (const p of s) {
      const q = Math.round(Math.atan2(p.nz, p.nx) / (Math.PI / 4)) & 7;
      const key = `${Math.floor(p.x / VOXEL)},${Math.floor(p.y / VOXEL)},${Math.floor(p.z / VOXEL)},${q}`;
      const v = this.voxels.get(key);
      if (!v) {
        this.voxels.set(key, { ...p, hits: 1 });
        // Täynnä: unohdetaan pisimpään näkemättä ollut.
        if (this.voxels.size > this.max) this.voxels.delete(this.voxels.keys().next().value!);
        continue;
      }
      v.hits = Math.min(MAX_HITS, v.hits + 1);
      const k = 1 / v.hits;
      for (const f of ['x', 'y', 'z', 'nx', 'nz', 'far'] as const) v[f] += (p[f] - v[f]) * k;
      this.voxels.delete(key);
      this.voxels.set(key, v);
    }
  }

  /** Vain näytteet, jotka ovat lattiasta 1,1–2,4 m: sohvat ja pöydät jäävät alle. */
  walls(floorY: number): WallSeg[] {
    const band = [...this.voxels.values()].filter((p) => p.y - floorY > 1.1 && p.y - floorY < 2.4);
    if (band.length < 40) return [];
    let re = 0;
    let im = 0;
    for (const p of band) {
      const a = 4 * Math.atan2(p.nz, p.nx);
      re += (Math.cos(a) * p.hits) / p.far;
      im += (Math.sin(a) * p.hits) / p.far;
    }
    const th = Math.atan2(im, re) / 4;
    const out: WallSeg[] = [];
    for (let k = 0; k < 4; k++) {
      // d osoittaa huoneesta ulos, seinän normaali sisään.
      const d = { x: Math.cos(th + (k * Math.PI) / 2), z: Math.sin(th + (k * Math.PI) / 2) };
      const t = { x: -d.z, z: d.x };
      const side = band
        .filter((p) => -(p.nx * d.x + p.nz * d.z) > 0.86)
        .map((p) => ({ e: p.x * d.x + p.z * d.z, s: p.x * t.x + p.z * t.z, y: p.y, w: p.hits / p.far }));
      const bins = new Map<number, number>();
      for (const p of side) {
        const b = Math.round(p.e / BIN);
        bins.set(b, (bins.get(b) ?? 0) + p.w);
      }
      const smooth = (b: number) => (bins.get(b) ?? 0) + 0.7 * ((bins.get(b - 1) ?? 0) + (bins.get(b + 1) ?? 0));
      const peaks = [...bins.keys()].filter((b) => smooth(b) >= smooth(b - 1) && smooth(b) > smooth(b + 1)).sort((a, b) => smooth(b) - smooth(a));
      for (const b of peaks.slice(0, 4)) {
        const near = side.filter((p) => Math.abs(p.e - b * BIN) < 2 * BIN);
        const w = near.reduce((n, p) => n + p.w, 0);
        const e = near.reduce((n, p) => n + p.e * p.w, 0) / w;
        const area = new Set(near.map((p) => `${Math.floor(p.s / CELL)},${Math.floor(p.y / CELL)}`)).size * CELL * CELL;
        if (area < MIN_AREA || near.length < 25) continue;
        // Reunimmaiset 3 % pois, etteivät yksittäiset harhapisteet venytä seinää.
        const s = near.map((p) => p.s).sort((x, y) => x - y);
        const lo = s[Math.floor(s.length * 0.03)];
        const hi = s[Math.ceil(s.length * 0.97) - 1];
        const at = (q: number) => ({ x: d.x * e + t.x * q, z: d.z * e + t.z * q });
        out.push({ a: at(lo), b: at(hi), top: Math.max(...near.map((p) => p.y)), area });
      }
    }
    return out;
  }
}
