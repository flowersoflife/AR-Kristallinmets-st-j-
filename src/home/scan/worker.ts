import { type ScanShape, homeFromScan } from './build';
import type { HomeData } from './home';
import { type Found, Recall } from './known';
import { type MeshData, dropSpecks, surfaceNets } from './nets';
import { VOX, Volume, levelY } from './volume';

/** Syvyyskuva sellaisenaan tai valmiiksi luettuna ruudukkona. */
export interface ShotMsg {
  t: 'shot';
  buf: ArrayBuffer;
  float: boolean;
  w: number;
  h: number;
  /** Raakaluvun kerroin metreiksi. */
  scale: number;
  /** Näkymän koordinaateista (0–1, vasen yläkulma) syvyyskuvan koordinaatteihin, sarakkeittain; null = suoraan. */
  uv: Float32Array | null;
  proj: Float32Array;
  cam: Float32Array;
}
export type ToWorker = ShotMsg | { t: 'peek'; shape: ScanShape } | { t: 'finish'; shape: ScanShape } | { t: 'reset' } | { t: 'rooms'; rooms: HomeData[] } | { t: 'recall'; floorY: number };
export type FromWorker =
  | { t: 'mesh'; mesh: MeshData; shots: number }
  | { t: 'floor'; y: number }
  | { t: 'known'; found: Found | null }
  | { t: 'peek'; home: HomeData; frame: { cx: number; cz: number; cos: number; sin: number } }
  | { t: 'home'; home: HomeData; frame: { cx: number; cz: number; cos: number; sin: number } };

/** Lukee syvyyden kuvan pisteestä; lähin ruutu riittää, koska kohina keskiarvoistuu myöhemmin. */
export function reader(m: ShotMsg): (u: number, v: number) => number {
  const d = m.float ? new Float32Array(m.buf) : new Uint16Array(m.buf);
  const k = m.uv;
  return (u, v) => {
    const x = k ? k[0] * u + k[4] * v + k[12] : u;
    const y = k ? k[1] * u + k[5] * v + k[13] : v;
    const i = Math.floor(x * m.w);
    const j = Math.floor(y * m.h);
    return i < 0 || j < 0 || i >= m.w || j >= m.h ? 0 : d[j * m.w + i] * m.scale;
  };
}

/** Pinta esikatseluun: harva ruudukko tiheäksi ja siitä verkko. */
export function preview(vol: Volume): MeshData | null {
  const b = vol.bounds();
  if (!b) return null;
  const n = [0, 1, 2].map((a) => Math.round((b.max[a] - b.min[a]) / VOX) + 1);
  if (n[0] * n[1] * n[2] > 6e6) return null;
  const v = new Float32Array(n[0] * n[1] * n[2]).fill(NaN);
  const lo = b.min.map((x) => Math.round(x / VOX));
  for (const [k, bl] of vol.blocks) {
    const bx = (((k >> 20) & 1023) - 512) * 8 - lo[0];
    const by = (((k >> 10) & 1023) - 512) * 8 - lo[1];
    const bz = ((k & 1023) - 512) * 8 - lo[2];
    for (let i = 0; i < 512; i++) {
      if (bl.w[i] < 0.2) continue;
      v[bx + (i & 7) + (by + ((i >> 3) & 7)) * n[0] + (bz + (i >> 6)) * n[0] * n[1]] = bl.d[i];
    }
  }
  const m = dropSpecks(surfaceNets({ nx: n[0], ny: n[1], nz: n[2], v }), 60);
  for (let i = 0; i < m.position.length; i++) m.position[i] = (m.position[i] + 0.5 + lo[i % 3]) * VOX;
  return m;
}

/** Lattian korkeus: alin taso, jolla on selvästi vaakapintaa. */
export function floorOf(vol: Volume): number | null {
  const h = new Float32Array(176);
  for (const u of vol.up.values()) for (let i = 0; i < u.length; i++) h[i] += Math.min(1.5, u[i]);
  let top = 0;
  for (const v of h) top = Math.max(top, v);
  if (top < 12) return null;
  for (let i = 1; i < h.length - 1; i++) {
    const v = h[i - 1] + h[i] + h[i + 1];
    if (v < top * 0.22 || h[i] < h[i - 1] || h[i] < h[i + 1]) continue;
    return (levelY(i - 1) * h[i - 1] + levelY(i) * h[i] + levelY(i + 1) * h[i + 1]) / v;
  }
  return null;
}

if ('WorkerGlobalScope' in globalThis) {
  let vol = new Volume();
  let last = 0;
  let recall: Recall | null = null;
  const send = (m: FromWorker, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
  self.onmessage = (e: MessageEvent<ToWorker>) => {
    const m = e.data;
    if (m.t === 'reset') {
      vol = new Volume();
      return;
    }
    if (m.t === 'rooms') {
      recall = m.rooms.length ? new Recall(m.rooms) : null;
      return;
    }
    if (m.t === 'recall') {
      send({ t: 'known', found: recall?.find(vol, m.floorY) ?? null });
      return;
    }
    if (m.t === 'shot') {
      vol.add({ depthAt: reader(m), proj: m.proj, cam: m.cam });
      const now = performance.now();
      if (now - last < 900) return;
      last = now;
      const y = floorOf(vol);
      if (y !== null) send({ t: 'floor', y });
      const mesh = preview(vol);
      if (mesh) send({ t: 'mesh', mesh, shots: vol.shots }, [mesh.position.buffer, mesh.normal.buffer, mesh.index.buffer]);
      last = performance.now();
      return;
    }
    const { home, frame } = homeFromScan(vol, m.shape);
    send({ t: m.t === 'peek' ? 'peek' : 'home', home, frame } as FromWorker);
  };
}
