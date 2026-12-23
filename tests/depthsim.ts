import type { DepthShot, Volume } from '../src/home/scan/volume';
import type { RoomModel } from '../src/home/scan/rooms';

/** Toistettava satunnaisuus testeihin. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type V3 = [number, number, number];
/** Säteen matka lähimpään pintaan mallihuoneessa. */
export function trace(m: RoomModel, o: V3, d: V3): number {
  let t = 1e9;
  if (d[1] < 0) t = Math.min(t, -o[1] / d[1]);
  if (d[1] > 0) t = Math.min(t, (m.height - o[1]) / d[1]);
  m.corners.forEach((a, i) => {
    const b = m.corners[(i + 1) % m.corners.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const det = d[0] * -ez + ex * d[2];
    if (Math.abs(det) < 1e-9) return;
    const s = ((a.x - o[0]) * -ez + ex * (a.z - o[2])) / det;
    const u = (d[0] * (a.z - o[2]) - d[2] * (a.x - o[0])) / det;
    if (s > 0 && u >= 0 && u <= 1) t = Math.min(t, s);
  });
  for (const b of m.boxes) {
    const c = Math.cos(b.yaw ?? 0);
    const s = Math.sin(b.yaw ?? 0);
    const ox = o[0] - b.x;
    const oz = o[2] - b.z;
    const p = [ox * c - oz * s, o[1] - (b.y0 + b.y1) / 2, ox * s + oz * c];
    const q = [d[0] * c - d[2] * s, d[1], d[0] * s + d[2] * c];
    const h = [b.w / 2, (b.y1 - b.y0) / 2, b.d / 2];
    let lo = 0;
    let hi = t;
    for (let a = 0; a < 3; a++) {
      const k = 1 / (q[a] || 1e-12);
      let t0 = (-h[a] - p[a]) * k;
      let t1 = (h[a] - p[a]) * k;
      if (t0 > t1) [t0, t1] = [t1, t0];
      lo = Math.max(lo, t0);
      hi = Math.min(hi, t1);
    }
    if (hi > lo && lo > 0) t = lo;
  }
  return t;
}

/** Kävelee huoneessa puhelin kädessä ja syöttää kohinaiset syvyyskuvat mittaukselle. offset siirtää ja kiertää koordinaatiston kuten oikea AR-istunto. warp on pysyvä suhteellinen virhe siinä pisteessä, johon säde osuu. */
export function walkScan(vol: Volume, m: RoomModel, o: { seconds: number; seed?: number; noise?: number; floorY?: number; turn?: number; dx?: number; dz?: number; from?: number; to?: number; warp?: (x: number, y: number, z: number) => number }): void {
  const r = rng(o.seed ?? 1);
  const noise = o.noise ?? 0.015;
  const [W, H] = [60, 104];
  const [px, py] = [2.35, 1.35];
  const n = Math.round(o.seconds * 6);
  const turn = o.turn ?? 0;
  const [ct, st] = [Math.cos(turn), Math.sin(turn)];
  const depth = new Float32Array(W * H);
  // Mittaus arpoo näytepisteensä: testissä arvonta on toistettava, jotta tulos on sama joka koneella.
  const dice = Math.random;
  Math.random = rng((o.seed ?? 1) + 77);
  for (let f = 0; f < n; f++) {
    // from ja to rajaavat kierrosta: koko matka on kaksi kierrosta huoneen ympäri.
    const a = (o.from ?? 0) + ((o.to ?? 1) - (o.from ?? 0)) * (f / n);
    // Kaksi kierrosta ympäri: ensin vaakaan, sitten alaviistoon. Askel eteen ja sivulle.
    const yaw = a * Math.PI * 4 + (r() - 0.5) * 0.1;
    const pitch = -0.18 - 0.5 * (0.5 - 0.5 * Math.cos(a * Math.PI * 9)) + (r() - 0.5) * 0.06;
    const ex = m.start.x + 0.35 * Math.sin(a * 11);
    const ez = m.start.z + 0.3 * Math.cos(a * 7) - 0.3;
    const eye: V3 = [ex, 1.42 + 0.06 * Math.sin(a * 23), ez];
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    const right: V3 = [cy, 0, -sy];
    const back: V3 = [sy * cp, -sp, cy * cp];
    const up: V3 = [sy * sp, cp, cy * sp];
    // Kuvakohtainen matalataajuinen virhe: mittakaava ja kallistus vähän pielessä.
    const bias = 1 + (r() - 0.5) * noise * 1.2;
    const [tu, tv] = [(r() - 0.5) * noise, (r() - 0.5) * noise];
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const u = (i + 0.5) / W;
        const v = (j + 0.5) / H;
        const x = (u * 2 - 1) / px;
        const y = (1 - v * 2) / py;
        const d: V3 = [right[0] * x + up[0] * y - back[0], right[1] * x + up[1] * y - back[1], right[2] * x + up[2] * y - back[2]];
        const t = trace(m, eye, d);
        const off = 1 + (o.warp?.(eye[0] + d[0] * t, eye[1] + d[1] * t, eye[2] + d[2] * t) ?? 0);
        depth[i + j * W] = (t * (bias + tu * (u - 0.5) + tv * (v - 0.5)) + (r() + r() + r() - 1.5) * noise * t * t * 0.35) * off;
      }
    // Koordinaatiston kierto ja siirto.
    const T = (p: V3, w: number): V3 => [p[0] * ct - p[2] * st + w * (o.dx ?? 0), p[1] + w * (o.floorY ?? 0), p[0] * st + p[2] * ct + w * (o.dz ?? 0)];
    const [R, U, B, E] = [T(right, 0), T(up, 0), T(back, 0), T(eye, 1)];
    const shot: DepthShot = {
      proj: [px, 0, 0, 0, 0, py, 0, 0, 0, 0, -1, -1, 0, 0, -0.1, 0],
      cam: [...R, 0, ...U, 0, ...B, 0, ...E, 1],
      depthAt: (u, v) => depth[Math.min(W - 1, Math.floor(u * W)) + Math.min(H - 1, Math.floor(v * H)) * W],
    };
    vol.add(shot);
  }
  Math.random = dice;
}
