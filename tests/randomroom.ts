import type { P2 } from '../src/room/geom';
import { type Box, homeFromBoxes } from '../src/home/scan/build';
import { Home } from '../src/home/scan/home';

export const KINDS = ['pieni', 'käytävä', 'tavallinen', 'iso', 'L', 'täysi', 'sali'] as const;

/** Toistettava satunnaisluku 0–1. */
export function dice(seed: number): () => number {
  let s = seed * 7919 + 13;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RandomModel {
  kind: (typeof KINDS)[number];
  corners: P2[];
  height: number;
  boxes: Box[];
}
export const randomRoom = (seed: number): Home => {
  const m = randomModel(seed);
  return new Home(homeFromBoxes(m.corners, m.height, m.boxes));
};
/** Satunnaisesti kalustettu huone: pelien pitää toimia vessasta saliin ja tyhjästä täyteen ahdettuun. */
export function randomModel(seed: number): RandomModel {
  const R = dice(seed);
  const U = (a: number, b: number) => a + (b - a) * R();
  const kind = KINDS[seed % KINDS.length];
  const [w, d] = kind === 'pieni' ? [U(1.8, 2.5), U(1.9, 2.6)] : kind === 'käytävä' ? [U(1.25, 1.6), U(3.8, 6)] : kind === 'iso' ? [U(5, 7), U(4.5, 6)] : kind === 'sali' ? [U(7, 9.5), U(6, 8.5)] : [U(2.9, 4.8), U(2.8, 4.6)];
  const [x1, z1] = [w / 2, d / 2];
  let corners = [{ x: -x1, z: -z1 }, { x: x1, z: -z1 }, { x: x1, z: z1 }, { x: -x1, z: z1 }];
  if (kind === 'L') {
    const [cx, cz] = [x1 - U(0.9, w * 0.45), z1 - U(0.9, d * 0.45)];
    corners = [{ x: -x1, z: -z1 }, { x: x1, z: -z1 }, { x: x1, z: cz }, { x: cx, z: cz }, { x: cx, z: z1 }, { x: -x1, z: z1 }];
  }
  const inside = (x: number, z: number) => Math.abs(x) < x1 && Math.abs(z) < z1 && !(kind === 'L' && x > corners[3].x && z > corners[3].z);
  const boxes: Box[] = [];
  const used: { x: number; z: number; r: number }[] = [];
  const full = { pieni: 0.5, käytävä: 0.4, tavallinen: 0.4, iso: 0.4, L: 0.4, täysi: 1, sali: 0.12 }[kind];
  const n = Math.round(full * w * d * U(0.6, 1.2));
  for (let i = 0, tries = 0; i < n && tries < 200; tries++) {
    const type = (['sohva', 'pöytä', 'pöytä', 'hylly', 'hylly', 'kaappi', 'laatikko', 'seinähylly'] as const)[Math.floor(R() * 8)];
    const [bw, bd] = { sohva: [U(1.4, 2.4), 0.85], pöytä: [U(0.5, 1.7), U(0.45, 0.95)], hylly: [U(0.6, 1.8), U(0.24, 0.4)], kaappi: [U(0.6, 1.6), 0.58], laatikko: [U(0.25, 0.8), U(0.25, 0.7)], seinähylly: [U(0.5, 1.4), 0.22] }[type];
    let x: number;
    let z: number;
    let yaw = 0;
    if ((type === 'pöytä' || type === 'laatikko') && R() < 0.6) {
      x = U(0.5 - x1, x1 - 0.5);
      z = U(0.5 - z1, z1 - 0.5);
      yaw = R() < 0.5 ? 0 : U(-0.8, 0.8);
    } else {
      const e = Math.floor(R() * 4);
      const room = (e % 2 ? z1 : x1) - bw / 2;
      if (room < 0) continue;
      const u = U(-room, room);
      const v = bd / 2 + 0.01;
      [x, z, yaw] = [[u, v - z1, 0], [x1 - v, u, -Math.PI / 2], [u, z1 - v, Math.PI], [v - x1, u, Math.PI / 2]][e];
    }
    /** Osa huonekalun omissa koordinaateissa. */
    const put = (u: number, v: number, pw: number, pd: number, y0: number, y1: number) =>
      boxes.push({ x: x + u * Math.cos(yaw) + v * Math.sin(yaw), z: z - u * Math.sin(yaw) + v * Math.cos(yaw), w: pw, d: pd, y0, y1, yaw });
    const r = bd / 2 + 0.05;
    const line = [-1, -0.5, 0, 0.5, 1].map((k) => ({ x: x + k * Math.max(0, bw / 2 - r) * Math.cos(yaw), z: z - k * Math.max(0, bw / 2 - r) * Math.sin(yaw), r }));
    const low = type !== 'seinähylly';
    if (line.some((q) => !inside(q.x, q.z)) || (low && line.some((q) => used.some((o) => Math.hypot(o.x - q.x, o.z - q.z) < o.r + r)))) continue;
    if (low) used.push(...line);
    i++;
    if (type === 'sohva') {
      const h = U(0.36, 0.48);
      put(0, 0, bw, bd, 0.04, h);
      put(0, 0.11 - bd / 2, bw, 0.22, h, h + 0.4);
    } else if (type === 'pöytä') {
      const h = U(0.38, 1.05);
      put(0, 0, bw, bd, h - 0.04, h);
      for (const a of [-1, 1]) for (const b of [-1, 1]) put(a * (bw / 2 - 0.04), b * (bd / 2 - 0.04), 0.05, 0.05, 0, h - 0.04);
    } else if (type === 'hylly') {
      const h = U(0.8, 2.2);
      const m = Math.max(2, Math.round(h / U(0.3, 0.42)));
      for (const a of [-1, 1]) put(a * (bw / 2 - 0.01), 0, 0.02, bd, 0, h);
      put(0, 0.01 - bd / 2, bw, 0.02, 0, h);
      for (let k = 0; k <= m; k++) {
        const y = 0.06 + ((h - 0.06) * k) / m;
        put(0, 0, bw, bd, y - 0.022, y);
        if (k < m && R() < 0.5) put(U(-0.2, 0.2) * bw, -0.02, bw * U(0.2, 0.7), bd * 0.6, y, y + ((h - 0.06) / m) * 0.7);
      }
    } else if (type === 'kaappi') put(0, 0, bw, bd, 0, U(1.8, 2.25));
    else if (type === 'laatikko') put(0, 0, bw, bd, 0, U(0.15, 1.1));
    else {
      const y = U(1.1, 1.9);
      put(0, 0, bw, bd, y - 0.03, y);
    }
  }
  return { kind, corners, height: U(2.3, 3.1), boxes };
}
