import { type P2, signedArea } from '../../room/geom';
import { inside } from '../../games/loops';
import { edgeDistance } from '../../table/fit';
import { CELL, type HomeData, type Platform, type PlatformKind, distanceField } from './home';
import { type MeshData, dropSpecks, surfaceNets } from './nets';
import { LEVEL, VOX, type Volume, levelY, upKey } from './volume';

/** Tunnistettu vaakataso (WebXR) mittauksen koordinaateissa. */
export interface FlatPlane {
  y: number;
  poly: P2[];
}
export interface ScanShape {
  corners: P2[];
  known: boolean[];
  floorY: number;
  height: number;
  planes?: FlatPlane[];
}
/** Laatikko mallihuoneessa: keskipiste lattialla, koko, korkeusväli ja kierto. */
export interface Box {
  x: number;
  z: number;
  w: number;
  d: number;
  y0: number;
  y1: number;
  yaw?: number;
}

/** Huoneen oma koordinaatisto: origo keskellä, x-akseli pisimmän seinän suuntaan. */
export interface Frame {
  cx: number;
  cz: number;
  cos: number;
  sin: number;
}
export function frameOf(corners: P2[]): Frame {
  let best = 0;
  let th = 0;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l > best) {
      best = l;
      th = Math.atan2(b.z - a.z, b.x - a.x);
    }
  });
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  const u = corners.map((p) => p.x * cos + p.z * sin);
  const v = corners.map((p) => -p.x * sin + p.z * cos);
  const mu = (Math.min(...u) + Math.max(...u)) / 2;
  const mv = (Math.min(...v) + Math.max(...v)) / 2;
  return { cx: mu * cos - mv * sin, cz: mu * sin + mv * cos, cos, sin };
}
export const toHome = (f: Frame, p: P2): P2 => {
  const x = p.x - f.cx;
  const z = p.z - f.cz;
  return { x: x * f.cos + z * f.sin, z: -x * f.sin + z * f.cos };
};
export const fromHome = (f: Frame, p: P2): P2 => ({ x: f.cx + p.x * f.cos - p.z * f.sin, z: f.cz + p.x * f.sin + p.z * f.cos });

interface Grid {
  nx: number;
  ny: number;
  nz: number;
  x0: number;
  z0: number;
  corners: P2[];
  /** 1 = ruutu on huoneen sisällä. */
  room: Uint8Array;
}
function gridOf(corners: P2[], height: number): Grid {
  const xs = corners.map((p) => p.x);
  const zs = corners.map((p) => p.z);
  const x0 = Math.min(...xs);
  const z0 = Math.min(...zs);
  const nx = Math.ceil((Math.max(...xs) - x0) / CELL);
  const nz = Math.ceil((Math.max(...zs) - z0) / CELL);
  const ny = Math.ceil(height / CELL);
  const room = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (inside({ x: x0 + (i + 0.5) * CELL, z: z0 + (j + 0.5) * CELL }, corners)) room[i + j * nx] = 1;
  return { nx, ny, nz, x0, z0, corners, room };
}

/** Tätä matalammat kohoumat ovat lattiaa: matot, johdot ja mittauksen kohina. */
const FLOOR_BUMP = 0.08;
const MIN_PLATFORM_Y = 0.17;
const MAX_PLATFORM_Y = 2.2;
const MIN_AREA = 0.03;
const MIN_R = 0.07;
/** Vapaata tilaa pinnan yläpuolella, jotta siihen mahtuu jotakin. */
const HEADROOM = 0.16;
/** Puhelimen korkeus mitatessa: syvyyskuvan mittakaavavirhe siirtää lattiaa täysin ja silmien tasoa ei lainkaan. */
const EYE = 1.42;
/** Lattian loiva kohoama ruudusta seuraavaan: tätä jyrkempi nousu on huonekalun reuna. */
const SWELL = 0.028;
const SWELL_MAX = 0.36;

/** Mahdollinen pinta yhdessä ruudussa. */
interface Peak {
  y: number;
  w: number;
}

/** Kokoaa vierekkäisten ruutujen samankorkuiset huiput pinnoiksi. */
export function growPlatforms(g: { nx: number; nz: number; x0: number; z0: number }, peaks: (Peak[] | undefined)[], step = 0.035): Platform[] {
  const { nx, nz } = g;
  const seeds: { c: number; p: Peak }[] = [];
  peaks.forEach((l, c) => l?.forEach((p) => seeds.push({ c, p })));
  seeds.sort((a, b) => b.p.w - a.p.w);
  const used = new Set<Peak>();
  const out: Platform[] = [];
  for (const s of seeds) {
    if (used.has(s.p)) continue;
    used.add(s.p);
    const cells = new Map<number, Peak>([[s.c, s.p]]);
    const todo = [s.c];
    let sum = s.p.y * s.p.w;
    let w = s.p.w;
    while (todo.length) {
      const c = todo.pop()!;
      const y = cells.get(c)!.y;
      const cx = c % nx;
      for (const n of [cx > 0 ? c - 1 : -1, cx < nx - 1 ? c + 1 : -1, c - nx, c + nx]) {
        if (n < 0 || n >= nx * nz || cells.has(n)) continue;
        const q = peaks[n]?.find((p) => !used.has(p) && Math.abs(p.y - y) < step && Math.abs(p.y - sum / w) < step * 2.6);
        if (!q) continue;
        used.add(q);
        cells.set(n, q);
        sum += q.y * q.w;
        w += q.w;
        todo.push(n);
      }
    }
    if (cells.size * CELL * CELL < MIN_AREA) continue;
    const ys = [...cells.values()].map((p) => p.y).sort((a, b) => a - b);
    const p = platform(g, closeMask(g, [...cells.keys()]), ys[Math.floor(ys.length / 2)]);
    if (p) out.push(p);
  }
  return out;
}

/** Sohvan tai tyynyn pyöreä reuna näyttää mittauksessa kapealta hyllyltä vähän pinnan alla: se ei ole oma pintansa. */
export function dropLedges(platforms: Platform[], nx: number): Platform[] {
  return platforms.filter((p) => {
    if (p.area > 0.1) return true;
    for (const q of platforms) {
      if (q === p || q.y - p.y < 0.03 || q.y - p.y > 0.2) continue;
      const near = new Set<number>();
      for (const c of q.cells) for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) near.add(c + i + j * nx);
      let n = 0;
      for (const c of p.cells) if (near.has(c)) n++;
      if (n > p.cells.length * 0.35) return false;
    }
    return true;
  });
}

/** Täyttää yhden ruudun reiät ja kolot, joita mittaukseen jää. */
function closeMask(g: { nx: number; nz: number }, cells: number[]): number[] {
  const { nx, nz } = g;
  const a = new Uint8Array(nx * nz);
  for (const c of cells) a[c] = 1;
  const pass = (src: Uint8Array, grow: boolean) => {
    const o = src.slice();
    for (let j = 1; j < nz - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const c = i + j * nx;
        const n = src[c - 1] + src[c + 1] + src[c - nx] + src[c + nx];
        if (grow ? !src[c] && n >= 2 : src[c] && n < 2) o[c] = grow ? 1 : 0;
      }
    return o;
  };
  const b = pass(pass(a, true), false);
  const out: number[] = [];
  b.forEach((v, c) => v && out.push(c));
  return out;
}

function platform(g: { nx: number; nz: number; x0: number; z0: number }, cells: number[], y: number): Platform | null {
  const { nx, nz, x0, z0 } = g;
  const mask = new Uint8Array(nx * nz);
  for (const c of cells) mask[c] = 1;
  const d = distanceField(mask, nx, nz);
  let best = cells[0];
  for (const c of cells) if (d[c] > d[best]) best = c;
  const r = (d[best] - 0.5) * CELL;
  if (!cells.length || r < MIN_R) return null;
  return {
    id: 0,
    kind: 'table',
    y,
    area: cells.length * CELL * CELL,
    cells: new Uint32Array(cells),
    x: x0 + ((best % nx) + 0.5) * CELL,
    z: z0 + (Math.floor(best / nx) + 0.5) * CELL,
    r,
  };
}

function kindOf(p: Platform, all: Platform[]): PlatformKind {
  if (p.y < 0.28) return 'low';
  // Hylly: saman kohdan päällä tai alla on toinen pinta tai pinta on kapea ja korkealla.
  const set = new Set(p.cells);
  const stacked = all.some((q) => q !== p && Math.abs(q.y - p.y) < 0.7 && q.cells.reduce((n, c) => n + (set.has(c) ? 1 : 0), 0) > 0.4 * Math.min(set.size, q.cells.length));
  if (p.y > 1.45) return 'high';
  if ((stacked && p.r < 0.32) || (p.y > 1 && p.r < 0.25)) return 'shelf';
  return p.y < 0.56 ? 'seat' : 'table';
}

/** Yhteinen loppu: siistii ruudukon pintojen mukaan ja etsii lattian. */
function finish(g: Grid, height: number, known: boolean[], solid: Uint8Array, platforms: Platform[], things: MeshData): HomeData {
  const { nx, ny, nz } = g;
  const n = nx * nz;
  for (const p of platforms) {
    const k = Math.round(p.y / CELL);
    for (const c of p.cells) {
      for (let q = k - 1; q >= Math.max(0, k - 1); q--) solid[c + q * n] ||= 1;
      for (let q = k; q < Math.min(ny, k + 2); q++) solid[c + q * n] = 0;
    }
  }
  // Lattia: huoneen sisällä, ei kiinteää jalkojen tasalla.
  const free = new Uint8Array(n);
  const wallGap = distanceField(g.room, nx, nz);
  for (let c = 0; c < n; c++) {
    if (!g.room[c] || wallGap[c] < 1.5) continue;
    let ok = 1;
    for (let k = Math.ceil(FLOOR_BUMP / CELL); k < Math.min(ny, 0.55 / CELL); k++) if (solid[c + k * n]) ok = 0;
    free[c] = ok;
  }
  const seen = new Uint8Array(n);
  let best: number[] = [];
  for (let c = 0; c < n; c++) {
    if (!free[c] || seen[c]) continue;
    const list = [c];
    seen[c] = 1;
    for (let q = 0; q < list.length; q++) {
      const a = list[q];
      const ax = a % nx;
      for (const b of [ax > 0 ? a - 1 : -1, ax < nx - 1 ? a + 1 : -1, a - nx, a + nx]) {
        if (b < 0 || b >= n || seen[b] || !free[b]) continue;
        seen[b] = 1;
        list.push(b);
      }
    }
    if (list.length > best.length) best = list;
  }
  if (!best.length) best = [Math.floor(nx / 2) + Math.floor(nz / 2) * nx];
  const floor = platform(g, best, 0) ?? { id: 0, kind: 'floor' as const, y: 0, area: best.length * CELL * CELL, cells: new Uint32Array(best), x: 0, z: 0, r: MIN_R };
  const list = platforms.map((p) => ({ ...p, kind: kindOf(p, platforms) }));
  const all = [{ ...floor, kind: 'floor' as const }, ...list].map((p, id) => ({ ...p, id }));
  return { corners: g.corners, height, known, nx, ny, nz, x0: g.x0, z0: g.z0, solid, platforms: all, things };
}

/** Kartoittaa pinnat, joiden päällä on tilaa. */
function withHeadroom(g: Grid, solid: Uint8Array, peaks: (Peak[] | undefined)[]): (Peak[] | undefined)[] {
  const n = g.nx * g.nz;
  return peaks.map((l, c) =>
    l?.filter((p) => {
      for (let k = Math.ceil((p.y + 0.07) / CELL); k < Math.min(g.ny, (p.y + HEADROOM) / CELL); k++) if (solid[c + k * n]) return false;
      return true;
    }),
  );
}

/** Rakentaa pelihuoneen mittauksesta. */
export function homeFromScan(vol: Volume, s: ScanShape): { home: HomeData; frame: Frame } {
  const frame = frameOf(s.corners);
  let corners = s.corners.map((p) => toHome(frame, p));
  let known = s.known;
  if (signedArea(corners) < 0) {
    corners = corners.reverse();
    // Seinä i yhdistää kulmat i ja i + 1, joten käännetyssä järjestyksessä myös tieto siirtyy.
    known = corners.map((_, i) => s.known[(2 * corners.length - 2 - i) % corners.length]);
  }
  const g = gridOf(corners, s.height);
  const { nx, ny, nz, x0, z0 } = g;
  const n = nx * nz;
  const F = new Float32Array(n * ny).fill(NaN);
  const solid = new Uint8Array(n * ny);
  const peaks: (Peak[] | undefined)[] = new Array(n);
  const low: (Peak[] | undefined)[] = new Array(n);
  const hist = new Float32Array(180);
  const spot = (i: number, j: number) => fromHome(frame, { x: x0 + (i + 0.5) * CELL, z: z0 + (j + 0.5) * CELL });
  // Syvyyskuvan oma lattia: jos koko kuva näyttää liian lähelle tai kauas, korkeudet korjataan sen mukaan.
  const off = floorShift(vol, g, s.floorY, spot);
  const seenAt = (y: number) => y + (y < EYE ? off * (1 - y / EYE) : 0);
  const trueAt = (y: number) => (y < EYE ? (y - off) / (1 - off / EYE) : y);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const c = i + j * nx;
      if (!g.room[c]) continue;
      const w = spot(i, j);
      const vx = Math.floor(w.x / VOX);
      const vz = Math.floor(w.z / VOX);
      let fill = false;
      for (let k = ny - 1; k >= 0; k--) {
        const y = s.floorY + seenAt((k + 0.5) * CELL);
        let d = vol.at(vx, Math.floor(y / VOX), vz, 0.12);
        if (d === d) {
          const t = vol.sample(w.x, y, w.z, 0.12);
          if (t === t) d = t;
        }
        const o = c + k * n;
        if (d === d) {
          F[o] = d;
          if (d < 0) {
            solid[o] = 1;
            fill = true;
          } else if (d > 0.03) fill = false;
        } else if (fill) solid[o] = 2;
      }
      const h = heights(vol, vx, vz, hist);
      if (!h) continue;
      const at = (l: number) => trueAt(levelY(l) - s.floorY);
      peaks[c] = peaksOf(h, hist, at, MIN_PLATFORM_Y, MAX_PLATFORM_Y);
      low[c] = peaksOf(h, hist, at, -0.3, SWELL_MAX);
    }
  flatten(g, F, solid, peaks, swells(g, low));
  clearShell(g, solid, corners);
  dropFloaters(g, solid);
  const planes = (s.planes ?? []).map((p) => ({ y: p.y - s.floorY, poly: p.poly.map((q) => toHome(frame, q)) })).filter((p) => p.y > MIN_PLATFORM_Y && p.y < MAX_PLATFORM_Y && Math.abs(signedArea(p.poly)) > 0.03);
  let platforms = growPlatforms(g, withHeadroom(g, solid, peaks));
  platforms = dropLedges(mergePlanes(g, solid, platforms, planes), nx);
  for (let o = 0; o < F.length; o++) if (F[o] !== F[o]) F[o] = solid[o] ? -0.05 : 0.05;
  const things = skin(g, F, platforms, corners);
  return { home: finish(g, s.height, known, solid, platforms, things), frame };
}

/** Ruudun ja sen naapurien vaakapinnat korkeuksittain. */
function heights(vol: Volume, vx: number, vz: number, h: Float32Array): Float32Array[] | null {
  h.fill(0);
  const near: Float32Array[] = [];
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const u = vol.up.get(upKey(vx + a, vz + b));
      if (!u) continue;
      near.push(u);
      const k = a || b ? 0.5 : 1;
      for (let l = 0; l < u.length; l++) h[l] += u[l] * k;
    }
  return near.length ? near : null;
}

function peaksOf(near: Float32Array[], h: Float32Array, at: (l: number) => number, lo: number, hi: number): Peak[] {
  const out: Peak[] = [];
  const m = (l: number) => (h[l - 2] ?? 0) * 0.4 + (h[l - 1] ?? 0) * 0.8 + h[l] + (h[l + 1] ?? 0) * 0.8 + (h[l + 2] ?? 0) * 0.4;
  for (let l = 1; l < h.length - 1; l++) {
    const y = at(l);
    if (y < lo || y > hi) continue;
    const v = m(l);
    if (v < 1 || v < m(l - 1) || v <= m(l + 1)) continue;
    // Pinnan ulkopuolella naapureista vain yksi sivu kuuluu pintaan: muuten pinta kasvaisi ruudun yli reunan.
    let full = 0;
    for (const u of near) if ((u[l - 1] ?? 0) + u[l] + (u[l + 1] ?? 0) > 0.05) full++;
    if (full < 5) continue;
    let s = 0;
    let w = 0;
    for (let q = Math.max(0, l - 2); q <= Math.min(h.length - 1, l + 2); q++) {
      s += h[q] * at(q);
      w += h[q];
    }
    if (w > 0) out.push({ y: s / w, w: v });
  }
  // Kaksi huippua 7 cm sisällä on sama pinta kohinaisena.
  out.sort((a, b) => b.w - a.w);
  return out.filter((p, i) => out.slice(0, i).every((q) => Math.abs(q.y - p.y) > LEVEL * 3)).slice(0, 5);
}

/** Kuinka paljon syvyyskuvan lattia poikkeaa tunnistetusta lattiasta (m). */
function floorShift(vol: Volume, g: Grid, floorY: number, spot: (i: number, j: number) => P2): number {
  const h = new Float32Array(180);
  for (let j = 0; j < g.nz; j++)
    for (let i = 0; i < g.nx; i++) {
      if (!g.room[i + j * g.nx]) continue;
      const w = spot(i, j);
      const u = vol.up.get(upKey(Math.floor(w.x / VOX), Math.floor(w.z / VOX)));
      if (u) for (let l = 0; l < u.length; l++) h[l] += Math.min(1.5, u[l]);
    }
  let best = 0;
  let sum = 0;
  let w = 0;
  const m = (l: number) => (h[l - 1] ?? 0) + h[l] + (h[l + 1] ?? 0);
  for (let l = 1; l < h.length - 1; l++) {
    const y = levelY(l) - floorY;
    // Lähellä tunnistettua lattiaa pienempikin huippu riittää: matala koroke ei saa viedä lattian paikkaa.
    if (Math.abs(y) < 0.16) best = Math.max(best, m(l) * (1 - Math.abs(y) * 3));
  }
  if (best < 12) return 0;
  for (let l = 1; l < h.length - 1; l++) {
    const y = levelY(l) - floorY;
    if (Math.abs(y) >= 0.16 || m(l) * (1 - Math.abs(y) * 3) < best) continue;
    for (let q = Math.max(0, l - 2); q <= Math.min(h.length - 1, l + 2); q++) {
      sum += h[q] * (levelY(q) - floorY);
      w += h[q];
    }
  }
  return w ? sum / w : 0;
}

/**
 * Lattiaa on kaikki, minne lattialta pääsee ilman askelmaa: mittausvirhe nostaa lattiaa loivasti,
 * mutta huonekalu alkaa reunasta. Palauttaa lattian mitatun korkeuden ruuduittain.
 */
function swells(g: Grid, low: (Peak[] | undefined)[]): Float32Array {
  const { nx } = g;
  const top = new Float32Array(low.length);
  const seen = new Set<Peak>();
  const todo: { c: number; p: Peak }[] = [];
  low.forEach((l, c) => l?.forEach((p) => {
    if (Math.abs(p.y) > 0.05) return;
    seen.add(p);
    todo.push({ c, p });
  }));
  while (todo.length) {
    const { c, p } = todo.pop()!;
    top[c] = Math.max(top[c], p.y);
    const x = c % nx;
    for (const b of [x > 0 ? c - 1 : -1, x < nx - 1 ? c + 1 : -1, c - nx, c + nx])
      for (const q of low[b] ?? []) {
        if (seen.has(q) || Math.abs(q.y - p.y) > SWELL) continue;
        seen.add(q);
        todo.push({ c: b, p: q });
      }
  }
  return top;
}

/** Painaa lattian kohoamat takaisin lattiaksi, jotta niistä ei tule korokkeita eikä esteitä. */
function flatten(g: Grid, F: Float32Array, solid: Uint8Array, peaks: (Peak[] | undefined)[], top: Float32Array): void {
  const n = g.nx * g.nz;
  top.forEach((y, c) => {
    if (y < 0.05) return;
    const k1 = Math.min(g.ny, Math.ceil((y + 0.07) / CELL));
    // Huonekalun kyljessä oleva ruutu jätetään rauhaan.
    for (let k = k1; k < Math.min(g.ny, k1 + 4); k++) if (solid[c + k * n]) return;
    for (let k = 0; k < k1; k++) {
      solid[c + k * n] = 0;
      F[c + k * n] = 0.05;
    }
    peaks[c] = peaks[c]?.filter((p) => p.y > y + 0.05);
  });
}

/** Seinien ja katon viereinen kohina pois: ne ovat omia pintojaan. */
function clearShell(g: Grid, solid: Uint8Array, corners: P2[]): void {
  const n = g.nx * g.nz;
  for (let c = 0; c < n; c++) {
    const p = { x: g.x0 + ((c % g.nx) + 0.5) * CELL, z: g.z0 + (Math.floor(c / g.nx) + 0.5) * CELL };
    const wall = g.room[c] ? edgeDistance(p, corners) < 0.08 : true;
    for (let k = 0; k < g.ny; k++) if (wall || k < FLOOR_BUMP / CELL || k >= g.ny - 3) solid[c + k * n] = 0;
  }
}

/** Ilmassa leijuvat pienet möykyt ovat mittauksen harhaa. */
function dropFloaters(g: Grid, solid: Uint8Array, min = 14): void {
  const { nx, nz, ny } = g;
  const n = nx * nz;
  const seen = new Uint8Array(solid.length);
  for (let s = 0; s < solid.length; s++) {
    if (!solid[s] || seen[s]) continue;
    const list = [s];
    seen[s] = 1;
    for (let q = 0; q < list.length; q++) {
      const o = list[q];
      const x = o % nx;
      const z = Math.floor((o % n) / nx);
      const y = Math.floor(o / n);
      const push = (b: number) => {
        if (solid[b] && !seen[b]) {
          seen[b] = 1;
          list.push(b);
        }
      };
      if (x > 0) push(o - 1);
      if (x < nx - 1) push(o + 1);
      if (z > 0) push(o - nx);
      if (z < nz - 1) push(o + nx);
      if (y > 0) push(o - n);
      if (y < ny - 1) push(o + n);
    }
    if (list.length < min) for (const o of list) solid[o] = 0;
  }
}

/** WebXR:n tasot ovat korkeudeltaan tarkempia kuin syvyyskuva: ne korjaavat korkeuden tai lisäävät puuttuvan pinnan. */
function mergePlanes(g: Grid, solid: Uint8Array, platforms: Platform[], planes: { y: number; poly: P2[] }[]): Platform[] {
  const out = [...platforms];
  const n = g.nx * g.nz;
  for (const pl of planes) {
    const cells: number[] = [];
    for (let c = 0; c < n; c++) {
      if (!g.room[c]) continue;
      const p = { x: g.x0 + ((c % g.nx) + 0.5) * CELL, z: g.z0 + (Math.floor(c / g.nx) + 0.5) * CELL };
      if (!inside(p, pl.poly)) continue;
      let ok = true;
      for (let k = Math.ceil((pl.y + 0.08) / CELL); k < Math.min(g.ny, (pl.y + HEADROOM) / CELL); k++) if (solid[c + k * n] === 1) ok = false;
      if (ok) cells.push(c);
    }
    if (cells.length * CELL * CELL < MIN_AREA) continue;
    const set = new Set(cells);
    const same = out.filter((p) => Math.abs(p.y - pl.y) < 0.08 && p.cells.reduce((k, c) => k + (set.has(c) ? 1 : 0), 0) > 0.25 * Math.min(p.cells.length, set.size));
    for (const p of same) {
      p.cells.forEach((c) => set.add(c));
      out.splice(out.indexOf(p), 1);
    }
    const p = platform(g, closeMask(g, [...set]), pl.y);
    if (p) out.push(p);
    else out.push(...same);
  }
  return out;
}

/** Huonekalujen pinta näkymättömäksi peitoksi. Tasot suoristetaan, jotta hahmot eivät uppoa niihin. */
function skin(g: Grid, F: Float32Array, platforms: Platform[], corners: P2[]): MeshData {
  const { nx, ny, nz, x0, z0 } = g;
  // Kenttä järjestetään (x, y, z), jota pinnan rakentaja odottaa, ja reunoille lisätään tyhjää, jotta muoto sulkeutuu.
  const [mx, my, mz] = [nx + 2, ny + 2, nz + 2];
  const v = new Float32Array(mx * my * mz).fill(0.05);
  for (let k = 0; k < ny; k++)
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const c = i + j * nx;
        if (!g.room[c]) continue;
        v[i + 1 + (k + 1) * mx + (j + 1) * mx * my] = F[c + k * nx * nz];
      }
  const m = dropSpecks(surfaceNets({ nx: mx, ny: my, nz: mz, v }));
  const p = m.position;
  const top = new Map<number, number[]>();
  for (const q of platforms) for (const c of q.cells) top.set(c, [...(top.get(c) ?? []), q.y]);
  const drop = new Uint8Array(p.length / 3);
  for (let i = 0; i < p.length; i += 3) {
    const x = (p[i] = x0 + (p[i] - 0.5) * CELL);
    const y = (p[i + 1] = (p[i + 1] - 0.5) * CELL);
    const z = (p[i + 2] = z0 + (p[i + 2] - 0.5) * CELL);
    const ci = Math.floor((x - x0) / CELL);
    const cj = Math.floor((z - z0) / CELL);
    const near = ci >= 0 && cj >= 0 && ci < nx && cj < nz ? top.get(ci + cj * nx)?.find((h) => Math.abs(h - y) < 0.055) : undefined;
    if (near !== undefined) {
      p[i + 1] = near;
      m.normal.set([0, 1, 0], i);
    } else if (y < 0.07 || edgeDistance({ x, z }, corners) < 0.07) drop[i / 3] = 1;
  }
  const idx: number[] = [];
  for (let i = 0; i < m.index.length; i += 3) {
    const [a, b, c] = [m.index[i], m.index[i + 1], m.index[i + 2]];
    if (!(drop[a] && drop[b] && drop[c])) idx.push(a, b, c);
  }
  return compact({ ...m, index: new Uint32Array(idx) });
}

/** Poistaa kärjet, joita mikään kolmio ei käytä. */
function compact(m: MeshData): MeshData {
  const map = new Int32Array(m.position.length / 3).fill(-1);
  let n = 0;
  for (const i of m.index) if (map[i] < 0) map[i] = n++;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  map.forEach((to, i) => {
    if (to < 0) return;
    for (let a = 0; a < 3; a++) {
      position[to * 3 + a] = m.position[i * 3 + a];
      normal[to * 3 + a] = m.normal[i * 3 + a];
    }
  });
  return { position, normal, index: m.index.map((i) => map[i]) };
}

/** Mallihuone suoraan laatikoista: tietokoneelle ja testeihin. Kulmat positiivisessa kiertosuunnassa. */
export function homeFromBoxes(corners: P2[], height: number, boxes: Box[]): HomeData {
  const g = gridOf(corners, height);
  const { nx, ny, nz, x0, z0 } = g;
  const n = nx * nz;
  const solid = new Uint8Array(n * ny);
  const F = new Float32Array(n * ny).fill(0.05);
  const peaks: (Peak[] | undefined)[] = new Array(n);
  for (const b of boxes) {
    const c = Math.cos(b.yaw ?? 0);
    const s = Math.sin(b.yaw ?? 0);
    const reach = Math.hypot(b.w, b.d) / 2 + 0.15;
    for (let j = Math.max(0, Math.floor((b.z - reach - z0) / CELL)); j < Math.min(nz, (b.z + reach - z0) / CELL); j++)
      for (let i = Math.max(0, Math.floor((b.x - reach - x0) / CELL)); i < Math.min(nx, (b.x + reach - x0) / CELL); i++) {
        const o = i + j * nx;
        if (!g.room[o]) continue;
        const dx = x0 + (i + 0.5) * CELL - b.x;
        const dz = z0 + (j + 0.5) * CELL - b.z;
        const qx = Math.abs(dx * c - dz * s) - b.w / 2;
        const qz = Math.abs(dx * s + dz * c) - b.d / 2;
        if (qx < 0 && qz < 0) (peaks[o] ??= []).push({ y: b.y1, w: 1 });
        for (let k = Math.max(0, Math.floor(b.y0 / CELL) - 2); k < Math.min(ny, b.y1 / CELL + 2); k++) {
          const qy = Math.abs((k + 0.5) * CELL - (b.y0 + b.y1) / 2) - (b.y1 - b.y0) / 2;
          const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(0, Math.max(qx, qy, qz));
          const a = o + k * n;
          F[a] = Math.min(F[a], d);
          if (d < 0) solid[a] = 1;
        }
      }
  }
  const usable = peaks.map((l) => l?.filter((p) => p.y > MIN_PLATFORM_Y && p.y < MAX_PLATFORM_Y));
  const platforms = growPlatforms(g, withHeadroom(g, solid, usable), 0.02);
  return finish(g, height, corners.map(() => true), solid, platforms, skin(g, F, platforms, corners));
}
