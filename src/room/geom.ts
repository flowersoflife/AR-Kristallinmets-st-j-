/** Huoneen geometria: tasoista seiniksi, seinistä huoneeksi ja osumat pintoihin. Ei riipu selaimesta. */

export interface P2 {
  x: number;
  z: number;
}
export interface P3 extends P2 {
  y: number;
}

/** Tunnistettu pystytaso lattiaan projisoituna. */
export interface WallSeg {
  a: P2;
  b: P2;
  top: number;
  area: number;
}

/** Huone: lattian kulmat (positiivinen kiertosuunta), lattian ja katon korkeus. */
export interface Room {
  corners: P2[];
  floorY: number;
  height: number;
}

export type PlaneInfo =
  | { kind: 'wall'; wall: WallSeg }
  | { kind: 'flat'; y: number; area: number };

/** Kääntää WebXR-tason (4×4-matriisi sarakkeittain + monikulmio tason xz-koordinaateissa) huoneen mittoihin. */
export function describePlane(m: ArrayLike<number>, polygon: P2[]): PlaneInfo | null {
  if (polygon.length < 3) return null;
  const pts = polygon.map((p) => ({
    x: m[0] * p.x + m[8] * p.z + m[12],
    y: m[1] * p.x + m[9] * p.z + m[13],
    z: m[2] * p.x + m[10] * p.z + m[14],
  }));
  const area = Math.abs(signedArea(polygon));
  const ny = m[5];
  if (Math.abs(ny) > 0.9) return { kind: 'flat', y: pts.reduce((s, p) => s + p.y, 0) / pts.length, area };
  if (Math.abs(ny) > 0.25) return null; // vino pinta, esim. kattoikkuna tai nojatuoli
  const l = Math.hypot(m[4], m[6]);
  const dir = { x: -m[6] / l, z: m[4] / l };
  const c = { x: 0, z: 0 };
  for (const p of pts) {
    c.x += p.x / pts.length;
    c.z += p.z / pts.length;
  }
  const s = pts.map((p) => (p.x - c.x) * dir.x + (p.z - c.z) * dir.z);
  const lo = Math.min(...s);
  const hi = Math.max(...s);
  return {
    kind: 'wall',
    wall: {
      a: { x: c.x + dir.x * lo, z: c.z + dir.z * lo },
      b: { x: c.x + dir.x * hi, z: c.z + dir.z * hi },
      top: Math.max(...pts.map((p) => p.y)),
      area,
    },
  };
}

export function signedArea(p: P2[]): number {
  let s = 0;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    s += a.x * b.z - b.x * a.z;
  });
  return s / 2;
}

export interface BoxFit {
  corners: P2[];
  /** Mitkä neljästä sivusta perustuvat tunnistettuun seinään; seinä i kulkee kulmasta i kulmaan i+1. */
  known: boolean[];
}

const ANGLE_TOL = Math.cos((14 * Math.PI) / 180);
/** Samaan seinään kuuluvat tasot ovat tätä lähempänä toisiaan (m). */
const SAME_WALL_M = 0.2;

/**
 * Sovittaa suorakulmaisen huoneen tunnistettuihin seiniin. Tarvitsee vähintään kolme sivua;
 * puuttuva neljäs arvioidaan viereisten seinien ulottumasta.
 */
export function fitBox(walls: WallSeg[], from: P2): BoxFit | null {
  let re = 0;
  let im = 0;
  const segs = walls
    .map((w) => {
      const dx = w.b.x - w.a.x;
      const dz = w.b.z - w.a.z;
      const len = Math.hypot(dx, dz);
      const ang = Math.atan2(dz, dx);
      re += Math.cos(4 * ang) * w.area;
      im += Math.sin(4 * ang) * w.area;
      return { w, dx: dx / len, dz: dz / len, len };
    })
    .filter((s) => s.len > 0.3);
  if (segs.length < 3) return null;
  const th = Math.atan2(im, re) / 4;
  const dirs = [0, 1, 2, 3].map((k) => ({ x: Math.cos(th + (k * Math.PI) / 2), z: Math.sin(th + (k * Math.PI) / 2) }));
  const along = (p: P2, d: P2) => (p.x - from.x) * d.x + (p.z - from.z) * d.z;

  const picked = dirs.map((d) => {
    const c = segs
      .filter((s) => Math.abs(s.dx * d.z - s.dz * d.x) > ANGLE_TOL)
      .map((s) => ({ s, dist: (along(s.w.a, d) + along(s.w.b, d)) / 2 }))
      .filter((x) => x.dist > 0.3);
    let best: { dist: number; members: typeof c } | null = null;
    let bestScore = 0;
    for (const x of c) {
      const members = c.filter((y) => Math.abs(y.dist - x.dist) < SAME_WALL_M);
      const area = members.reduce((n, y) => n + y.s.w.area, 0);
      // Kaapin kylki on lähempänä kuin seinä: suositaan hieman kauempaa pintaa.
      const score = area * (1 + 0.25 * Math.min(x.dist, 4));
      if (score > bestScore) {
        bestScore = score;
        best = { dist: members.reduce((n, y) => n + y.dist * y.s.w.area, 0) / area, members };
      }
    }
    return best;
  });
  const known = picked.map((p) => p !== null);
  if (known.filter(Boolean).length < 3) return null;
  const D = picked.map((p, k) => {
    if (p) return p.dist;
    const side = [...picked[(k + 1) % 4]!.members, ...picked[(k + 3) % 4]!.members];
    const reach = Math.max(...side.flatMap((x) => [along(x.s.w.a, dirs[k]), along(x.s.w.b, dirs[k])]));
    return Math.min(8, Math.max(1, reach));
  });
  // Kulma i on sivujen i-1 ja i välissä, joten sivu i kulkee kulmasta i kulmaan i+1.
  const corners = dirs.map((d, i) => {
    const e = dirs[(i + 3) % 4];
    const De = D[(i + 3) % 4];
    return { x: from.x + d.x * D[i] + e.x * De, z: from.z + d.z * D[i] + e.z * De };
  });
  return { corners, known };
}

const cross = (a: P2, b: P2, c: P2) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);

function edgesCross(a: P2, b: P2, c: P2, d: P2): boolean {
  return cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
}

/** Järjestää kulmat samaan kiertosuuntaan; null, jos niistä ei synny kelvollista huonetta. */
export function cleanCorners(p: P2[]): P2[] | null {
  if (p.length < 3 || Math.abs(signedArea(p)) < 1.5) return null;
  for (let i = 0; i < p.length; i++) {
    const b = p[(i + 1) % p.length];
    if (Math.hypot(b.x - p[i].x, b.z - p[i].z) < 0.25) return null;
    for (let j = i + 2; j < p.length; j++) {
      if ((j + 1) % p.length !== i && edgesCross(p[i], b, p[j], p[(j + 1) % p.length])) return null;
    }
  }
  return signedArea(p) > 0 ? [...p] : [...p].reverse();
}

/** Vetää pisteen lähellä olevien seinälinjojen päälle; kahden seinän lähellä osutaan nurkkaan. */
export function snapToWalls(p: P2, walls: WallSeg[], tol = 0.25): P2 {
  const q = { ...p };
  const near = walls
    .map((w) => {
      const l = Math.hypot(w.b.x - w.a.x, w.b.z - w.a.z) || 1;
      const n = { x: -(w.b.z - w.a.z) / l, z: (w.b.x - w.a.x) / l };
      return { n, d: () => (q.x - w.a.x) * n.x + (q.z - w.a.z) * n.z };
    })
    .filter((w) => Math.abs(w.d()) < tol);
  for (let i = 0; i < 6; i++)
    for (const w of near) {
      const d = w.d();
      q.x -= w.n.x * d;
      q.z -= w.n.z * d;
    }
  return Math.hypot(q.x - p.x, q.z - p.z) < tol * 2 ? q : p;
}

export interface Hit {
  /** Seinän numero, -1 = katto, -2 = lattia. */
  surface: number;
  point: P3;
  dist: number;
}

/** Ensimmäinen huoneen pinta, johon säde sisältä päin osuu. Lattia on tasolla y = 0. */
export function hitRoom(corners: P2[], height: number, o: P3, d: P3): Hit | null {
  let best: Hit | null = null;
  const add = (surface: number, t: number) => {
    if (t > 0.01 && (!best || t < best.dist))
      best = { surface, dist: t, point: { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t } };
  };
  if (d.y > 1e-5) add(-1, (height - o.y) / d.y);
  if (d.y < -1e-5) add(-2, -o.y / d.y);
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const ux = (b.x - a.x) / l;
    const uz = (b.z - a.z) / l;
    // Sisäänpäin osoittava normaali on (-uz, ux).
    const dn = -d.x * uz + d.z * ux;
    if (dn > -1e-5) return;
    const t = ((o.x - a.x) * uz - (o.z - a.z) * ux) / dn;
    const s = (o.x + d.x * t - a.x) * ux + (o.z + d.z * t - a.z) * uz;
    if (s >= 0 && s <= l) add(i, t);
  });
  return best;
}
