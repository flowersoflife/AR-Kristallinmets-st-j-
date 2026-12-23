import type { P2 } from '../../room/geom';
import { inside } from '../../games/loops';
import type { Frame } from './build';
import { CELL, type HomeData } from './home';
import { VOX, type Volume, levelY, upCell } from './volume';

/**
 * Tuttu huone: aiemmin mitattu huone tunnistetaan muutamasta syvyyskuvasta, eikä sitä tarvitse kiertää uudelleen.
 * Kaksi seinäsuuntaa rajaa mahdolliset asennot, huonekalujen pinnat ratkaisevat niistä oikean, ja lopuksi huone
 * hienosäädetään paikalleen mitattua pintaa vasten.
 */
export interface Found {
  /** Monesko tallennettu huone. */
  room: number;
  frame: Frame;
  /** Kuinka suuri osa nähdystä selittyy tallennetulla huoneella (0–1). */
  fit: number;
}

const QUARTER = Math.PI / 2;
/** Näin monta huonekalujen ruutua pitää olla näkyvissä, ennen kuin huonetta uskalletaan sanoa tutuksi. */
const MIN_TOPS = 70;
const MIN_FIT = 0.72;
/** Paras asento voittaa muut vähintään näin selvästi: neliönmuotoinen huone voisi muuten kääntyä väärin päin. */
const MARGIN = 0.1;

/** Tallennettu huone vertailua varten. */
class Memory {
  /** 0 = huoneen ulkopuoli, 1 = seinän vieri, 2 = huoneen sisällä. */
  private readonly zone: Uint8Array;
  /** Seinät: suunta sisäänpäin neljänneskierroksina ja etäisyys huoneen keskipisteestä sitä pitkin. */
  readonly walls: { k: number; s: number }[] = [];
  /** Pisteitä huonekalujen ja seinien pinnalta hienosäätöä varten. */
  readonly skin: Float32Array;

  constructor(readonly home: HomeData) {
    const { corners, nx, nz, x0, z0, height } = home;
    this.zone = new Uint8Array(nx * nz);
    const near = (p: P2) => [[0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]].map(([x, z]) => inside({ x: p.x + x, z: p.z + z }, corners));
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const p = { x: x0 + (i + 0.5) * CELL, z: z0 + (j + 0.5) * CELL };
        const n = near(p);
        this.zone[i + j * nx] = inside(p, corners) && n.every(Boolean) ? 2 : n.some(Boolean) ? 1 : 0;
      }
    const pts: number[] = [];
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % corners.length];
      const l = Math.hypot(b.x - a.x, b.z - a.z);
      let n = { x: -(b.z - a.z) / l, z: (b.x - a.x) / l };
      const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      if (!inside({ x: m.x + n.x * 0.06, z: m.z + n.z * 0.06 }, corners)) n = { x: -n.x, z: -n.z };
      const q = Math.atan2(n.z, n.x) / QUARTER;
      if (Math.abs(q - Math.round(q)) < 0.1) this.walls.push({ k: (Math.round(q) + 4) % 4, s: a.x * n.x + a.z * n.z });
      // Seinää katsotaan vain niistä kohdista, joiden edessä ei ole kaappia.
      for (let u = 0.15; u < l; u += 0.3)
        for (let y = 0.4; y < height - 0.2; y += 0.4) {
          const x = a.x + ((b.x - a.x) * u) / l;
          const z = a.z + ((b.z - a.z) * u) / l;
          if (!this.solid(x + n.x * 0.13, y, z + n.z * 0.13)) pts.push(x, y, z);
        }
    });
    const v = home.things.position;
    const step = Math.max(1, Math.floor(v.length / 3 / 700));
    for (let i = 0; i + 2 < v.length; i += step * 3) pts.push(v[i], v[i + 1], v[i + 2]);
    this.skin = new Float32Array(pts);
  }
  private solid(x: number, y: number, z: number): boolean {
    const { nx, ny, nz, x0, z0, solid } = this.home;
    const i = Math.floor((x - x0) / CELL);
    const j = Math.floor((z - z0) / CELL);
    const k = Math.floor(y / CELL);
    return i >= 0 && j >= 0 && k >= 0 && i < nx && j < nz && k < ny && solid[i + j * nx + k * nx * nz] > 0;
  }
  /** Sopiiko nähty vaakapinta tallennettuun huoneeseen: 1 = kyllä, −1 = ei, 0 = ei voi sanoa. */
  view(x: number, y: number, z: number): number {
    const { nx, nz, x0, z0 } = this.home;
    const i = Math.floor((x - x0) / CELL);
    const j = Math.floor((z - z0) / CELL);
    const zone = i < 0 || j < 0 || i >= nx || j >= nz ? 0 : this.zone[i + j * nx];
    if (zone < 2) return zone - 1;
    if (y < 0.08) {
      // Lattia näkyy kohdassa, jossa pitäisi seistä kaappi tai sohva.
      const full = (a: number, b: number) => this.solid(x + a * CELL, 0.13, z + b * CELL) && this.solid(x + a * CELL, 0.22, z + b * CELL);
      return full(0, 0) && full(1, 0) && full(-1, 0) && full(0, 1) && full(0, -1) ? -1 : 1;
    }
    if (y < 0.18) return 0;
    if (this.solid(x, y + 0.14, z)) return -1;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (this.solid(x + a * CELL, y - 0.02 + c * CELL, z + b * CELL)) return 1;
    return -1;
  }
}

/** Nähdyt vaakapinnat: x, korkeus lattiasta, z. Harvennetaan, koska vaihtoehtoja on paljon. */
function seenTops(vol: Volume, floorY: number): Float32Array {
  const low: number[] = [];
  const high: number[] = [];
  for (const [key, h] of vol.up) {
    let b = 0;
    for (let l = 1; l < h.length; l++) if (h[l] > h[b]) b = l;
    if (h[b] < 0.4) continue;
    const y = levelY(b) - floorY;
    if (y < -0.12 || y > 2) continue;
    const [i, j] = upCell(key);
    (y < 0.12 ? low : high).push((i + 0.5) * VOX, y, (j + 0.5) * VOX);
  }
  const thin = (a: number[], n: number) => {
    const step = Math.max(1, Math.ceil(a.length / 3 / n));
    return step === 1 ? a : a.filter((_, i) => Math.floor(i / 3) % step === 0);
  };
  return new Float32Array([...thin(low, 600), ...thin(high, 900)]);
}

/** Pystypinnat silmien korkeudella: huoneen suunta ja seinien etäisyydet origosta neljään suuntaan. */
function seenWalls(vol: Volume, floorY: number): { th: number; peaks: { k: number; q: number; w: number }[] } | null {
  const pts: number[] = [];
  let re = 0;
  let im = 0;
  for (const [key, bl] of vol.blocks) {
    const by = (((key >> 10) & 1023) - 512) * 8;
    const y0 = by * VOX - floorY;
    if (y0 + 8 * VOX < 1.1 || y0 > 2.3) continue;
    const bx = (((key >> 20) & 1023) - 512) * 8;
    const bz = ((key & 1023) - 512) * 8;
    for (let i = 0; i < 512; i++) {
      const d = bl.d[i];
      if (bl.w[i] < 0.25 || Math.abs(d) > 0.045) continue;
      const vx = bx + (i & 7);
      const vy = by + ((i >> 3) & 7);
      const vz = bz + (i >> 6);
      const y = (vy + 0.5) * VOX - floorY;
      if (y < 1.1 || y > 2.3) continue;
      const gx = vol.at(vx + 1, vy, vz) - vol.at(vx - 1, vy, vz);
      const gz = vol.at(vx, vy, vz + 1) - vol.at(vx, vy, vz - 1);
      const l = Math.hypot(gx, gz);
      if (!(l > 0.04)) continue;
      const a = 4 * Math.atan2(gz, gx);
      re += Math.cos(a);
      im += Math.sin(a);
      pts.push((vx + 0.5) * VOX - (gx / l) * d, (vz + 0.5) * VOX - (gz / l) * d, gx / l, gz / l);
    }
  }
  if (pts.length < 4 * 80) return null;
  const th = Math.atan2(im, re) / 4;
  const peaks: { k: number; q: number; w: number }[] = [];
  for (let k = 0; k < 4; k++) {
    const c = Math.cos(th + k * QUARTER);
    const s = Math.sin(th + k * QUARTER);
    const bins = new Map<number, [number, number]>();
    for (let i = 0; i < pts.length; i += 4) {
      if (pts[i + 2] * c + pts[i + 3] * s < 0.92) continue;
      const q = pts[i] * c + pts[i + 1] * s;
      const b = bins.get(Math.round(q / VOX)) ?? [0, 0];
      b[0]++;
      b[1] += q;
      bins.set(Math.round(q / VOX), b);
    }
    const sum = (b: number, a: 0 | 1) => [b - 1, b, b + 1].reduce((n, x) => n + (bins.get(x)?.[a] ?? 0), 0);
    const all = [...bins.keys()].map((b) => ({ b, n: sum(b, 0) })).sort((x, y) => y.n - x.n);
    const got: number[] = [];
    for (const { b, n } of all) {
      if (n < Math.max(40, (all[0].n ?? 0) * 0.2) || got.length >= 3) break;
      if (got.some((g) => Math.abs(g - b) < 4)) continue;
      got.push(b);
      peaks.push({ k, q: sum(b, 1) / n, w: n });
    }
  }
  return { th, peaks };
}

interface Try {
  room: number;
  frame: Frame;
  s: number;
  k: number;
  f: number;
  tops: number;
}

function judge(m: Memory, f: Frame, tops: Float32Array): { s: number; k: number; f: number; tops: number } {
  const n = [0, 0, 0, 0];
  for (let i = 0; i < tops.length; i += 3) {
    const dx = tops[i] - f.cx;
    const dz = tops[i + 2] - f.cz;
    const v = m.view(dx * f.cos + dz * f.sin, tops[i + 1], -dx * f.sin + dz * f.cos);
    if (v) n[(tops[i + 1] < 0.08 ? 0 : 2) + (v > 0 ? 0 : 1)]++;
  }
  const floor = n[0] / Math.max(1, n[0] + n[1]);
  const k = n[2] / Math.max(1, n[2] + n[3]);
  return { s: 0.55 * k + 0.45 * floor, k, f: floor, tops: n[2] + n[3] };
}

/** Siirtää huonetta senttejä ja asteita, kunnes sen pinnat osuvat mitattuihin. Palauttaa myös keskimääräisen virheen. */
function settle(vol: Volume, m: Memory, f0: Frame, floorY: number): { frame: Frame; err: number; seen: number } {
  let p = [f0.cx, f0.cz, Math.atan2(f0.sin, f0.cos)];
  let seen = 0;
  const cost = (q: number[]) => {
    const c = Math.cos(q[2]);
    const s = Math.sin(q[2]);
    let sum = 0;
    seen = 0;
    for (let i = 0; i < m.skin.length; i += 3) {
      const [x, y, z] = [m.skin[i], m.skin[i + 1], m.skin[i + 2]];
      const d = vol.sample(q[0] + x * c - z * s, floorY + y, q[1] + x * s + z * c, 0.2);
      // Näkemättömän pisteen hinta on vakio, jottei huone karkaa sinne, minne ei ole katsottu.
      if (d !== d) sum += 0.07;
      else {
        seen++;
        sum += Math.min(0.13, Math.abs(d));
      }
    }
    return sum;
  };
  let best = cost(p);
  for (const [step, turn] of [[0.07, 0.03], [0.035, 0.015], [0.016, 0.007], [0.008, 0.0035]]) {
    for (let round = 0; round < 8; round++) {
      let moved = false;
      for (let a = 0; a < 3; a++)
        for (const s of [1, -1]) {
          const q = [...p];
          q[a] += s * (a < 2 ? step : turn);
          const v = cost(q);
          if (v < best - 1e-6) {
            best = v;
            p = q;
            moved = true;
          }
        }
      if (!moved) break;
    }
  }
  const total = cost(p);
  const err = seen ? (total - 0.07 * (m.skin.length / 3 - seen)) / seen : 1;
  return { frame: { cx: p[0], cz: p[1], cos: Math.cos(p[2]), sin: Math.sin(p[2]) }, err, seen };
}

export class Recall {
  private readonly rooms: Memory[];
  constructor(rooms: HomeData[]) {
    this.rooms = rooms.map((r) => new Memory(r));
  }

  /** Etsii tallennetun huoneen siitä, mitä on tähän mennessä nähty; null, jos mikään ei sovi selvästi. */
  find(vol: Volume, floorY: number): Found | null {
    const tops = seenTops(vol, floorY);
    if (!this.rooms.length || tops.length < 3 * 150) return null;
    const seen = seenWalls(vol, floorY);
    if (!seen) return null;
    const tries: Try[] = [];
    this.rooms.forEach((m, room) => {
      for (let r = 0; r < 4; r++) {
        // Keskipisteen ehdokkaat kahdella akselilla: jokainen nähty seinä jokaisen samaan suuntaan katsovan seinän päälle.
        const axis = [0, 1].map((a) => {
          const list: { v: number; w: number }[] = [];
          for (const p of seen.peaks)
            for (const w of m.walls) {
              const k = (w.k + r) % 4;
              if (k !== p.k || k % 2 !== a) continue;
              const v = (p.q - w.s) * (k < 2 ? 1 : -1);
              const same = list.find((x) => Math.abs(x.v - v) < 0.1);
              if (same) {
                same.v = (same.v * same.w + v * p.w) / (same.w + p.w);
                same.w += p.w;
              } else list.push({ v, w: p.w });
            }
          return list.sort((x, y) => y.w - x.w).slice(0, 5);
        });
        const c = Math.cos(seen.th + r * QUARTER);
        const s = Math.sin(seen.th + r * QUARTER);
        const [ox, oz] = [Math.cos(seen.th), Math.sin(seen.th)];
        for (const a of axis[0])
          for (const b of axis[1]) {
            const frame = { cx: a.v * ox - b.v * oz, cz: a.v * oz + b.v * ox, cos: c, sin: s };
            tries.push({ room, frame, ...judge(m, frame, tops) });
          }
      }
    });
    tries.sort((a, b) => b.s - a.s);
    const top = tries[0];
    if (!top || top.tops < MIN_TOPS || top.s < 0.6) return null;
    const apart = (a: Frame, b: Frame) => Math.hypot(a.cx - b.cx, a.cz - b.cz) > 0.35 || a.cos * b.cos + a.sin * b.sin < 0.9;
    // Sama huone voi olla tallessa kahdesti, joten vain erilainen asento on kilpailija.
    const next = tries.find((t) => (t.room === top.room ? apart(t.frame, top.frame) : t.s < top.s - 0.02 || apart(t.frame, top.frame)));
    const m = this.rooms[top.room];
    const fine = settle(vol, m, top.frame, floorY);
    const j = judge(m, fine.frame, tops);
    const ok = j.tops >= MIN_TOPS && j.k >= MIN_FIT && j.f >= 0.85 && fine.seen >= 120 && fine.err < 0.055 && (!next || j.s - next.s > MARGIN);
    return ok ? { room: top.room, frame: fine.frame, fit: j.s } : null;
  }
}
