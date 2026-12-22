/**
 * Huoneen muoto syvyyskuvista. Jokainen syvyyskuva yhdistetään 5 cm ruudukkoon, jossa jokainen ruutu
 * tietää etäisyytensä lähimpään pintaan (TSDF). Yksittäisen kuvan kohina keskiarvoistuu pois, ja mikä
 * tahansa huonekalu tallentuu sellaisena kuin se on. Ei riipu selaimesta, joten toimii myös säikeessä.
 */

export const VOX = 0.05;
const B = 8;
const BLOCK_M = VOX * B;
/** Pinnan molemmin puolin päivitettävä matka (m). */
const TRUNC = 0.15;
const MAX_W = 30;
/** Vapaan tilan todisteen paino: poistaa ohi kävelleet ihmiset, muttei syö ohuita hyllylevyjä. */
const CARVE_W = 0.07;
/** Vaakapintojen korkeusjako (m) ja mitattava korkeusväli mittauksen alkupisteestä. */
export const LEVEL = 0.025;
const LEVEL_MIN = -2.6;
const LEVELS = 176;

export interface DepthShot {
  /** Etäisyys metreinä katselusuunnassa; u ja v ovat 0–1 kuvan vasemmasta yläkulmasta. */
  depthAt(u: number, v: number): number;
  /** Projektio- ja kameramatriisi sarakkeittain. */
  proj: ArrayLike<number>;
  cam: ArrayLike<number>;
}

interface Block {
  d: Float32Array;
  w: Float32Array;
}

const key = (x: number, y: number, z: number) => ((x + 512) << 20) | ((y + 512) << 10) | (z + 512);

export class Volume {
  readonly blocks = new Map<number, Block>();
  /** Ylöspäin osoittavien pintojen todisteet: ruutu (x, z) → paino korkeuksittain. */
  readonly up = new Map<number, Float32Array>();
  shots = 0;
  private lastKey = -1;
  private last: Block | null = null;
  private pts = new Float32Array(0);

  private block(bx: number, by: number, bz: number, make: boolean): Block | null {
    const k = key(bx, by, bz);
    if (k === this.lastKey && (this.last || !make)) return this.last;
    let b = this.blocks.get(k) ?? null;
    if (!b && make) this.blocks.set(k, (b = { d: new Float32Array(B * B * B), w: new Float32Array(B * B * B) }));
    this.lastKey = k;
    this.last = b;
    return b;
  }

  /** Yhdistää yhden syvyyskuvan. cols × rows = montako sädettä kuvasta otetaan. */
  add(shot: DepthShot, cols = 60, rows = 104): void {
    const { proj, cam } = shot;
    const n = cols * rows;
    if (this.pts.length < n * 4) this.pts = new Float32Array(n * 4);
    const p = this.pts;
    // Ruudukko siirtyy joka kerralla hieman, jotta kaikki kohdat tulevat mitatuiksi.
    const ju = Math.random();
    const jv = Math.random();
    for (let j = 0, q = 0; j < rows; j++)
      for (let i = 0; i < cols; i++, q += 4) {
        const u = (i + ju) / cols;
        const v = (j + jv) / rows;
        const z = shot.depthAt(u, v);
        if (!(z > 0.25 && z < 6)) {
          p[q + 3] = 0;
          continue;
        }
        const x = (z * (u * 2 - 1 + proj[8])) / proj[0];
        const y = (z * (1 - v * 2 + proj[9])) / proj[5];
        p[q] = cam[0] * x + cam[4] * y - cam[8] * z + cam[12];
        p[q + 1] = cam[1] * x + cam[5] * y - cam[9] * z + cam[13];
        p[q + 2] = cam[2] * x + cam[6] * y - cam[10] * z + cam[14];
        p[q + 3] = z;
      }
    const [ex, ey, ez] = [cam[12], cam[13], cam[14]];
    for (let j = 1; j < rows - 1; j++)
      for (let i = 1; i < cols - 1; i++) {
        const q = (j * cols + i) * 4;
        const z = p[q + 3];
        if (!z) continue;
        const [l, r, t, b] = [q - 4, q + 4, q - cols * 4, q + cols * 4];
        const [zl, zr, zt, zb] = [p[l + 3], p[r + 3], p[t + 3], p[b + 3]];
        if (!zl || !zr || !zt || !zb) continue;
        // Reunan kohdalla syvyyskuva venyttää pinnan irti esineestä: nämä näytteet jätetään pois.
        const jump = Math.max(Math.abs(zl + zr - 2 * z), Math.abs(zt + zb - 2 * z));
        if (jump > 0.05 + 0.05 * z) continue;
        const ax = p[r] - p[l];
        const ay = p[r + 1] - p[l + 1];
        const az = p[r + 2] - p[l + 2];
        const bx = p[t] - p[b];
        const by = p[t + 1] - p[b + 1];
        const bz = p[t + 2] - p[b + 2];
        let nx = ay * bz - az * by;
        let ny = az * bx - ax * bz;
        let nz = ax * by - ay * bx;
        const nl = Math.hypot(nx, ny, nz);
        if (!nl) continue;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const dx = p[q] - ex;
        const dy = p[q + 1] - ey;
        const dz = p[q + 2] - ez;
        const len = Math.hypot(dx, dy, dz);
        const rx = dx / len;
        const ry = dy / len;
        const rz = dz / len;
        const cos = Math.abs(nx * rx + ny * ry + nz * rz);
        if (cos < 0.12) continue;
        const w = Math.min(1, 1 / (z * z)) * (0.3 + 0.7 * cos);
        this.stamp(ex, ey, ez, rx, ry, rz, len, cos, w);
        if (ny * (nx * rx + ny * ry + nz * rz < 0 ? 1 : -1) > 0.82) this.addUp(p[q], p[q + 1], p[q + 2], w);
      }
    this.shots++;
  }

  private stamp(ex: number, ey: number, ez: number, rx: number, ry: number, rz: number, len: number, cos: number, w: number): void {
    // Vapaa tila kameran ja pinnan välissä: päivitetään vain jo nähtyjä ruutuja.
    const free = len - TRUNC;
    for (let s = 0.35; s < free; s += VOX * 1.4) this.put(ex + rx * s, ey + ry * s, ez + rz * s, TRUNC, w * CARVE_W, false);
    for (let s = Math.max(0.1, free); s < len + TRUNC; s += VOX * 0.8) {
      const vx = Math.floor((ex + rx * s) / VOX);
      const vy = Math.floor((ey + ry * s) / VOX);
      const vz = Math.floor((ez + rz * s) / VOX);
      const c = ((vx + 0.5) * VOX - ex) * rx + ((vy + 0.5) * VOX - ey) * ry + ((vz + 0.5) * VOX - ez) * rz;
      const sd = Math.max(-TRUNC, Math.min(TRUNC, (len - c) * cos));
      const bl = this.block(vx >> 3, vy >> 3, vz >> 3, true)!;
      const i = (vx & 7) + (vy & 7) * B + (vz & 7) * B * B;
      const o = bl.w[i];
      bl.d[i] = (bl.d[i] * o + sd * w) / (o + w);
      bl.w[i] = Math.min(MAX_W, o + w);
    }
  }
  private put(x: number, y: number, z: number, sd: number, w: number, make: boolean): void {
    const vx = Math.floor(x / VOX);
    const vy = Math.floor(y / VOX);
    const vz = Math.floor(z / VOX);
    const bl = this.block(vx >> 3, vy >> 3, vz >> 3, make);
    if (!bl) return;
    const i = (vx & 7) + (vy & 7) * B + (vz & 7) * B * B;
    const o = bl.w[i];
    bl.d[i] = (bl.d[i] * o + sd * w) / (o + w);
    bl.w[i] = Math.min(MAX_W, o + w);
  }

  private addUp(x: number, y: number, z: number, w: number): void {
    const l = (y - LEVEL_MIN) / LEVEL - 0.5;
    const i = Math.floor(l);
    if (i < 0 || i >= LEVELS - 1) return;
    const k = upKey(Math.floor(x / VOX), Math.floor(z / VOX));
    let h = this.up.get(k);
    if (!h) this.up.set(k, (h = new Float32Array(LEVELS)));
    const f = l - i;
    h[i] += w * (1 - f);
    h[i + 1] += w * f;
  }

  /** Etäisyys pintaan ruudun keskeltä (negatiivinen = sisällä) tai NaN, jos ruutua ei ole nähty. */
  at(vx: number, vy: number, vz: number, minW = 0.25): number {
    const b = this.block(vx >> 3, vy >> 3, vz >> 3, false);
    if (!b) return NaN;
    const i = (vx & 7) + (vy & 7) * B + (vz & 7) * B * B;
    return b.w[i] >= minW ? b.d[i] : NaN;
  }
  /** Sama pehmennettynä kahdeksan ruudun väliltä mielivaltaisessa pisteessä. Tuntemattomat jätetään pois. */
  sample(x: number, y: number, z: number, minW = 0.25): number {
    const fx = x / VOX - 0.5;
    const fy = y / VOX - 0.5;
    const fz = z / VOX - 0.5;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const iz = Math.floor(fz);
    let s = 0;
    let w = 0;
    for (let c = 0; c < 8; c++) {
      const ox = c & 1;
      const oy = (c >> 1) & 1;
      const oz = c >> 2;
      const k = Math.abs(1 - ox - (fx - ix)) * Math.abs(1 - oy - (fy - iy)) * Math.abs(1 - oz - (fz - iz));
      if (k < 1e-4) continue;
      const v = this.at(ix + ox, iy + oy, iz + oz, minW);
      if (v !== v) continue;
      s += v * k;
      w += k;
    }
    return w > 0.35 ? s / w : NaN;
  }

  /** Nähtyjen lohkojen rajat metreinä. */
  bounds(): { min: [number, number, number]; max: [number, number, number] } | null {
    if (!this.blocks.size) return null;
    const min: [number, number, number] = [1e9, 1e9, 1e9];
    const max: [number, number, number] = [-1e9, -1e9, -1e9];
    for (const k of this.blocks.keys()) {
      const c = [((k >> 20) & 1023) - 512, ((k >> 10) & 1023) - 512, (k & 1023) - 512];
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], c[a] * BLOCK_M);
        max[a] = Math.max(max[a], (c[a] + 1) * BLOCK_M);
      }
    }
    return { min, max };
  }
}

export const upKey = (ix: number, iz: number) => (ix + 1024) * 2048 + (iz + 1024);
export const upCell = (k: number): [number, number] => [Math.floor(k / 2048) - 1024, (k % 2048) - 1024];
export const levelY = (l: number) => LEVEL_MIN + (l + 0.5) * LEVEL;
