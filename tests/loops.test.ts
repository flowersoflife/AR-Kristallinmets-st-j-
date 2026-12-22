import { describe, expect, it } from 'vitest';
import { type P2, closeLoop, dist, inside, polygonArea, trimTrail } from '../src/games/loops';

const circle = (r: number, part = 1, n = 40): P2[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2 * part;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r };
  });

describe('piirityskehä', () => {
  it('täysi kierros sulkee kehän ja puolikas ei', () => {
    expect(closeLoop(circle(10))).not.toBeNull();
    expect(closeLoop(circle(10, 0.5))).toBeNull();
  });
  it('sisällä olevat erotetaan ulkona olevista', () => {
    const loop = closeLoop(circle(10))!;
    expect(inside({ x: 0, z: 0 }, loop)).toBe(true);
    expect(inside({ x: 14, z: 0 }, loop)).toBe(false);
    expect(polygonArea(loop)).toBeGreaterThan(290);
  });
  it('paikallaan heiluva GPS ei sulje kehää', () => {
    const jitter = Array.from({ length: 60 }, (_, i) => ({ x: Math.sin(i * 1.7) * 2, z: Math.cos(i * 2.3) * 2 }));
    expect(closeLoop(jitter)).toBeNull();
  });
  it('edestakaisin kävely ei sulje kehää', () => {
    const line = [...Array(20).keys()].map((i) => ({ x: i * 1.5, z: 0 }));
    expect(closeLoop([...line, ...[...line].reverse()])).toBeNull();
  });
  it('jälki lyhenee vanhimmasta päästä', () => {
    const line = [...Array(50).keys()].map((i) => ({ x: i * 2, z: 0 }));
    const t = trimTrail(line, 40);
    expect(t[t.length - 1]).toEqual({ x: 98, z: 0 });
    expect(dist(t[0], t[t.length - 1])).toBeLessThanOrEqual(40);
  });
});
