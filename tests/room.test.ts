import { describe, expect, it } from 'vitest';
import { type WallSeg, cleanCorners, describePlane, fitBox, hitRoom, signedArea, snapToWalls } from '../src/room/geom';
import { DepthWalls, sampleDepth } from '../src/room/depth';

const seg = (ax: number, az: number, bx: number, bz: number, h = 2): WallSeg => ({
  a: { x: ax, z: az },
  b: { x: bx, z: bz },
  top: h,
  area: Math.hypot(bx - ax, bz - az) * h,
});
const rot = (w: WallSeg, a: number): WallSeg => {
  const r = (p: { x: number; z: number }) => ({ x: p.x * Math.cos(a) - p.z * Math.sin(a), z: p.x * Math.sin(a) + p.z * Math.cos(a) });
  return { ...w, a: r(w.a), b: r(w.b) };
};
// Huone x -2…3, z -1.5…2.5
const N = seg(-1.5, -1.5, 2, -1.5);
const S = seg(-2, 2.5, 1, 2.5);
const W = seg(-2, -1, -2, 2);
const E = seg(3, -1, 3, 1.5);
const spans = (c: { x: number; z: number }[]) => [
  Math.min(...c.map((p) => p.x)),
  Math.max(...c.map((p) => p.x)),
  Math.min(...c.map((p) => p.z)),
  Math.max(...c.map((p) => p.z)),
];

describe('huoneen sovitus', () => {
  it('löytää neljästä seinästä suorakulmion', () => {
    const f = fitBox([N, S, W, E], { x: 0, z: 0 })!;
    expect(f.known).toEqual([true, true, true, true]);
    [-2, 3, -1.5, 2.5].forEach((v, i) => expect(spans(f.corners)[i]).toBeCloseTo(v, 5));
    expect(signedArea(f.corners)).toBeCloseTo(20, 5);
  });
  it('toimii missä kulmassa huone onkaan', () => {
    for (const a of [0.3, 0.8, 1.4, 2.9]) {
      const f = fitBox([N, S, W, E].map((w) => rot(w, a)), { x: 0, z: 0 })!;
      expect(signedArea(f.corners)).toBeCloseTo(20, 4);
    }
  });
  it('arvioi puuttuvan neljännen seinän viereisistä', () => {
    const f = fitBox([N, S, W], { x: 0, z: 0 })!;
    expect(f.known.filter(Boolean).length).toBe(3);
    expect(spans(f.corners)[1]).toBeCloseTo(2, 5);
    const i = f.known.indexOf(false);
    expect(f.corners[i].x).toBeCloseTo(2, 5);
    expect(f.corners[(i + 1) % 4].x).toBeCloseTo(2, 5);
  });
  it('ei erehdy kaapin kylkeen', () => {
    const f = fitBox([N, S, W, E, seg(2.3, -1, 2.3, -0.2)], { x: 0, z: 0 })!;
    expect(spans(f.corners)[1]).toBeCloseTo(3, 5);
  });
  it('kahdesta seinästä ei vielä arvata', () => {
    expect(fitBox([N, W], { x: 0, z: 0 })).toBeNull();
    expect(fitBox([N, seg(0, -1.5, 1, -1.5), W], { x: 0, z: 0 })).toBeNull();
  });
});

describe('kulmat ja osumat', () => {
  const sq = [{ x: 0, z: 0 }, { x: 0, z: 4 }, { x: 4, z: 4 }, { x: 4, z: 0 }];
  it('kääntää kiertosuunnan ja hylkää ristiin menevät kulmat', () => {
    expect(signedArea(cleanCorners(sq)!)).toBeCloseTo(16);
    expect(cleanCorners([sq[0], sq[2], sq[1], sq[3]])).toBeNull();
    expect(cleanCorners(sq.slice(0, 2))).toBeNull();
  });
  it('vetää merkin nurkkaan', () => {
    const p = snapToWalls({ x: 2.9, z: 2.4 }, [S, E]);
    expect(p.x).toBeCloseTo(3);
    expect(p.z).toBeCloseTo(2.5);
    expect(snapToWalls({ x: 0, z: 0 }, [S, E])).toEqual({ x: 0, z: 0 });
  });
  it('säde osuu oikeaan pintaan', () => {
    const c = cleanCorners(sq)!;
    const o = { x: 2, y: 1.5, z: 1 };
    const h = hitRoom(c, 2.5, o, { x: 0, y: 0, z: 1 })!;
    expect(h.dist).toBeCloseTo(3);
    expect([c[h.surface].z, c[(h.surface + 1) % 4].z]).toEqual([4, 4]);
    expect(hitRoom(c, 2.5, o, { x: 0, y: 1, z: 0 })!.surface).toBe(-1);
    expect(hitRoom(c, 2.5, o, { x: 0, y: -1, z: 0 })!.surface).toBe(-2);
  });
  it('tunnistaa seinän ja lattian WebXR-tasosta', () => {
    const poly = [{ x: -1, z: -1 }, { x: 1, z: -1 }, { x: 1, z: 1 }, { x: -1, z: 1 }];
    const flat = describePlane([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.4, 0, 1], poly);
    expect(flat).toMatchObject({ kind: 'flat', y: -1.4, area: 4 });
    // Tason y-akseli (normaali) osoittaa huoneessa +z-suuntaan.
    const wall = describePlane([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, -3, 1], poly);
    expect(wall).toMatchObject({ kind: 'wall', wall: { top: 2, area: 4 } });
    if (wall?.kind === 'wall') {
      expect(wall.wall.a.z).toBeCloseTo(-3);
      expect(Math.abs(wall.wall.a.x - wall.wall.b.x)).toBeCloseTo(2);
    }
  });
});

describe('seinät syvyyskuvasta', () => {
  // Kamera huoneen 6 × 5 m keskellä 1,5 m korkeudella; sohva pohjoisseinän edessä alle 0,9 m.
  const room = [{ x: -3, z: -2.5 }, { x: 3, z: -2.5 }, { x: 3, z: 2.5 }, { x: -3, z: 2.5 }];
  const P = [2.2, 0, 0, 0, 0, 1.1, 0, 0, 0, 0, -1, -1, 0, 0, -0.1, 0];
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const look = (walls: DepthWalls, yaw: number, amount: number) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const cam = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0.4, 1.5, 0.3, 1];
    walls.add(
      sampleDepth(
        (u, v) => {
          const x = (u * 2 - 1) / P[0];
          const y = (1 - 2 * v) / P[5];
          const dir = { x: c * x - s, y, z: -s * x - c };
          const h = hitRoom(room, 2.8, { x: 0.4, y: 1.5, z: 0.3 }, dir)!;
          const sofa = dir.z < 0 ? (-1.6 - 0.3) / dir.z : Infinity;
          const d = sofa < h.dist && 1.5 + dir.y * sofa < 0.85 ? sofa : h.dist;
          return d * (1 + noise() * amount);
        },
        P,
        cam,
      ),
    );
  };
  it('löytää tasaiset seinät sohvan takaa ja koko huoneen', () => {
    const w = new DepthWalls();
    for (let i = 0; i < 80; i++) look(w, (i / 80) * Math.PI * 2, 0.01);
    const f = fitBox(w.walls(0), { x: 0.4, z: 0.3 })!;
    expect(f.known).toEqual([true, true, true, true]);
    const s = spans(f.corners);
    [-3, 3, -2.5, 2.5].forEach((v, i) => expect(Math.abs(s[i] - v)).toBeLessThan(0.12));
  });
  it('muistaa ensimmäiset seinät pitkänkin mittauksen jälkeen', () => {
    const w = new DepthWalls();
    for (let i = 0; i < 80; i++) look(w, (i / 80) * Math.PI * 2, 0.03);
    for (let i = 0; i < 300; i++) look(w, (i % 5) * 0.05, 0.03);
    const f = fitBox(w.walls(0), { x: 0.4, z: 0.3 })!;
    expect(f.known).toEqual([true, true, true, true]);
    const s = spans(f.corners);
    [-3, 3, -2.5, 2.5].forEach((v, i) => expect(Math.abs(s[i] - v)).toBeLessThan(0.15));
  });
  it('yhden seinän katselu ei vielä tee huonetta', () => {
    const w = new DepthWalls();
    for (let i = 0; i < 20; i++) look(w, 0, 0.01);
    expect(w.walls(0).length).toBe(1);
    expect(fitBox(w.walls(0), { x: 0.4, z: 0.3 })).toBeNull();
  });
});
