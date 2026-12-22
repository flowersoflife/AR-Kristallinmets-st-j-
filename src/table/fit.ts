import type { P2 } from '../room/geom';
import { inside } from '../games/loops';

/** Paikka pöydällä. Pelit piirretään yksikköympyrään, joka mahtuu aina pöydälle. */
export interface Spot {
  x: number;
  z: number;
  /** Kierto pystyakselin ympäri niin, että pelilauta on pöydän reunan suuntainen. */
  yaw: number;
  /** Yksikköympyrän säde metreinä. */
  half: number;
}

export const MIN_HALF = 0.12;
/** Suurempi lauta ei mahtuisi pystyssä olevan puhelimen kuvaan pöydän ääreltä; + suurentaa sitä. */
export const MAX_HALF = 0.28;
/** Kuinka kaukaa pöydän reunasta pelilaudan reuna pidetään. */
const MARGIN = 0.02;

/** Lyhin etäisyys monikulmion reunaan. */
export function edgeDistance(p: P2, poly: P2[]): number {
  let best = Infinity;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
    best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t));
  });
  return best;
}

/** Pienimmän ympäröivän suorakulmion suunta, eli käytännössä pöydän sivun suunta. */
export function tableAngle(poly: P2[]): number {
  let best = 0;
  let bestArea = Infinity;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-4) return;
    const th = Math.atan2(b.z - a.z, b.x - a.x);
    const c = Math.cos(th);
    const s = Math.sin(th);
    const u = poly.map((p) => p.x * c + p.z * s);
    const v = poly.map((p) => -p.x * s + p.z * c);
    const area = (Math.max(...u) - Math.min(...u)) * (Math.max(...v) - Math.min(...v));
    if (area < bestArea - 1e-6) {
      bestArea = area;
      best = th;
    }
  });
  return best;
}

/**
 * Sovittaa pelilaudan pinnalle osoitetun kohdan lähelle. Jos kohta on reunan vieressä, lauta siirtyy
 * keskemmälle, jotta siitä tulee kunnollisen kokoinen. null = pinta on liian pieni.
 */
export function fitBoard(poly: P2[], aim: P2, viewer: P2, maxHalf = MAX_HALF): Spot | null {
  if (poly.length < 3) return null;
  let best: P2 | null = null;
  let bestScore = -Infinity;
  let half = 0;
  const xs = poly.map((p) => p.x);
  const zs = poly.map((p) => p.z);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const test = (p: P2) => {
    if (!inside(p, poly)) return;
    const r = Math.min(maxHalf, edgeDistance(p, poly) - MARGIN);
    const score = r - 0.12 * Math.hypot(p.x - aim.x, p.z - aim.z);
    if (r < MIN_HALF || score <= bestScore) return;
    bestScore = score;
    best = p;
    half = r;
  };
  test(aim);
  const n = 24;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) test({ x: x0 + ((x1 - x0) * i) / n, z: z0 + ((z1 - z0) * j) / n });
  if (!best) return null;
  const c: P2 = best;
  return { x: c.x, z: c.z, half, yaw: squareYaw(tableAngle(poly), c, viewer) };
}

/** Neljästä pöydän suuntaisesta asennosta se, jossa laudan etureuna (+z) on lähinnä pelaajaa. */
export function squareYaw(tableTh: number, c: P2, viewer: P2): number {
  const want = Math.atan2(viewer.x - c.x, viewer.z - c.z);
  const q = Math.PI / 2;
  return -tableTh + Math.round((want + tableTh) / q) * q;
}

/** Pinnan reuna laudan omissa yksiköissä: keskipiste origossa, säde 1. */
export function toBoard(poly: P2[], s: Spot): P2[] {
  const c = Math.cos(s.yaw);
  const n = Math.sin(s.yaw);
  return poly.map((p) => {
    const x = (p.x - s.x) / s.half;
    const z = (p.z - s.z) / s.half;
    return { x: x * c - z * n, z: x * n + z * c };
  });
}

/** Etäisyys origosta reunaan annettuun suuntaan (0 = +x, π/2 = +z). */
export function reach(poly: P2[], angle: number): number {
  const d = { x: Math.cos(angle), z: Math.sin(angle) };
  let best = Infinity;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const den = d.x * ez - d.z * ex;
    if (Math.abs(den) < 1e-9) return;
    const t = (a.x * ez - a.z * ex) / den;
    const u = (a.x * d.z - a.z * d.x) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
  });
  return best;
}
