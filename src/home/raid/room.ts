import type { P2 } from '../../room/geom';
import { CELL, type HomeData } from '../scan/home';

/** Huone kaverin puhelimelle: seinät, korkeus ja huonekalut viiden sentin ruudukkona. */
export interface RoomPacket {
  v: 1;
  /** Nurkat senttimetreinä: x, z, x, z… */
  c: number[];
  h: number;
  n: [number, number, number];
  o: [number, number];
  /** Kiinteät ruudut vuorottelevina jaksoina, tiivistettynä. */
  s: string;
}

const cm = (v: number): number => Math.round(v * 100);

export async function packRoom(d: HomeData): Promise<RoomPacket> {
  return { v: 1, c: d.corners.flatMap((p) => [cm(p.x), cm(p.z)]), h: cm(d.height), n: [d.nx, d.ny, d.nz], o: [cm(d.x0), cm(d.z0)], s: toText(await pipe(runs(d.solid), new CompressionStream('deflate-raw'))) };
}

/** Purettu huone. things jää tyhjäksi: hyökkääjän näkymä tekee huonekalut itse. */
export async function unpackRoom(r: RoomPacket): Promise<{ corners: P2[]; height: number; nx: number; ny: number; nz: number; x0: number; z0: number; solid: Uint8Array }> {
  const [nx, ny, nz] = r.n;
  if (r.v !== 1 || !(nx > 0 && ny > 0 && nz > 0) || nx * ny * nz > 6e6 || r.c.length < 6) throw new Error('Huoneen tiedot ovat rikki');
  const corners: P2[] = [];
  for (let i = 0; i + 1 < r.c.length; i += 2) corners.push({ x: r.c[i] / 100, z: r.c[i + 1] / 100 });
  return { corners, height: r.h / 100, nx, ny, nz, x0: r.o[0] / 100, z0: r.o[1] / 100, solid: fill(await pipe(fromText(r.s), new DecompressionStream('deflate-raw')), nx * ny * nz) };
}

/** Jaksot: tyhjiä, täysiä, tyhjiä… Pituus seitsemän bitin palasina. */
export function runs(a: Uint8Array): Uint8Array {
  const out: number[] = [];
  let on = 0;
  let n = 0;
  const put = () => {
    let v = n;
    while (v > 127) {
      out.push((v & 127) | 128);
      v >>>= 7;
    }
    out.push(v);
  };
  for (const v of a) {
    if ((v ? 1 : 0) !== on) {
      put();
      on ^= 1;
      n = 0;
    }
    n++;
  }
  put();
  return new Uint8Array(out);
}
export function fill(b: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let o = 0;
  let on = 0;
  for (let i = 0; i < b.length && o < size; ) {
    let n = 0;
    for (let k = 0; k < 28; k += 7) {
      const x = b[i++];
      n |= (x & 127) << k;
      if (x < 128) break;
    }
    if (on) out.fill(1, o, Math.min(size, o + n));
    o += n;
    on ^= 1;
  }
  return out;
}

async function pipe(b: Uint8Array, s: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(s)).arrayBuffer());
}
function toText(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}
function fromText(t: string): Uint8Array {
  const s = atob(t);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

/** Erilliset huonekalut: jokaiselle kiinteälle ruudulle palan numero (0 = tyhjä) ja palojen mitat. */
export interface Chunk {
  n: number;
  /** Korkein kohta (m) ja pohjan ala (m²). */
  top: number;
  area: number;
  x: number;
  z: number;
}
export function chunks(d: { nx: number; ny: number; nz: number; x0: number; z0: number; solid: Uint8Array }): { id: Uint16Array; list: Chunk[] } {
  const { nx, ny, nz, solid } = d;
  const a = nx * nz;
  const id = new Uint16Array(solid.length);
  const list: Chunk[] = [{ n: 0, top: 0, area: 0, x: 0, z: 0 }];
  const stack: number[] = [];
  for (let s = 0; s < solid.length; s++) {
    if (!solid[s] || id[s] || list.length > 65000) continue;
    const k = list.length;
    const c: Chunk = { n: 0, top: 0, area: 0, x: 0, z: 0 };
    const foot = new Set<number>();
    id[s] = k;
    stack.push(s);
    while (stack.length) {
      const o = stack.pop()!;
      const f = o % a;
      const x = f % nx;
      const y = (o - f) / a;
      const z = (f - x) / nx;
      c.n++;
      c.top = Math.max(c.top, (y + 1) * CELL);
      c.x += x;
      c.z += z;
      foot.add(f);
      const go = (q: number) => {
        if (solid[q] && !id[q]) {
          id[q] = k;
          stack.push(q);
        }
      };
      if (x > 0) go(o - 1);
      if (x < nx - 1) go(o + 1);
      if (z > 0) go(o - nx);
      if (z < nz - 1) go(o + nx);
      if (y > 0) go(o - a);
      if (y < ny - 1) go(o + a);
    }
    c.area = foot.size * CELL * CELL;
    c.x = d.x0 + (c.x / c.n + 0.5) * CELL;
    c.z = d.z0 + (c.z / c.n + 0.5) * CELL;
    list.push(c);
  }
  return { id, list };
}
