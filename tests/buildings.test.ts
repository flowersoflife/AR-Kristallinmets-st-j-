import { describe, expect, it } from 'vitest';
import { distanceM, fromLocal } from '../src/core/geo';
import { coverFov, solveAlignment, sunDirection } from '../src/game/alignment';
import { type RawBuilding, clipToTile, eavesFor, selectBuildings, signedArea, simplifyRing, tileX, tileY, toBuilding } from '../src/map/buildings';

const box = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const raw = (ring: { x: number; y: number }[], o: Partial<RawBuilding> = {}): RawBuilding => ({ ring, height: 5, minHeight: 0, outline: false, ...o });

describe('rakennukset kartasta', () => {
  it('säilyttää rakennuksen oikean koon metreinä', () => {
    const p = { lat: 60.4045, lon: 25.1053 };
    const q = fromLocal(p, { x: 20, y: -10 });
    const tx = Math.floor(tileX(p.lon));
    const ty = Math.floor(tileY(p.lat));
    const X = (lon: number) => (tileX(lon) - tx) * 4096;
    const Y = (lat: number) => (tileY(lat) - ty) * 4096;
    const b = toBuilding(raw([{ x: X(p.lon), y: Y(p.lat) }, { x: X(q.lon), y: Y(p.lat) }, { x: X(q.lon), y: Y(q.lat) }, { x: X(p.lon), y: Y(q.lat) }]), tx, ty, 4096)!;
    const sides = b.ring.map((c, i) => distanceM(c, b.ring[(i + 1) % 4])).sort((a, c) => a - c);
    expect(sides[0]).toBeCloseTo(10, 0);
    expect(sides[3]).toBeCloseTo(20, 0);
  });

  it('sulauttaa osat ääriviivaan ja pitää korkeimman korkeuden', () => {
    const r = selectBuildings([raw(box(100, 100, 100, 100), { outline: true, height: 8 }), raw(box(120, 120, 20, 20), { height: 22 }), raw(box(500, 500, 40, 40))], 4096);
    expect(r).toHaveLength(2);
    expect(r[0].height).toBe(22);
  });

  it('tiilen rajalla oleva rakennus tulee vain yhdestä tiilestä', () => {
    const inThis = selectBuildings([raw(box(-10, 100, 40, 20))], 4096);
    const inNext = selectBuildings([raw(box(4086, 100, 40, 20))], 4096);
    expect(inThis.length + inNext.length).toBe(1);
    expect(signedArea(clipToTile(box(-64, 0, 164, 50), 4096))).toBeCloseTo(5000);
  });

  it('poistaa turhat nurkat mutta ei oikeita', () => {
    expect(simplifyRing([{ x: 0, y: 0 }, { x: 5, y: 0.1 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }])).toHaveLength(4);
    expect(simplifyRing([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 5, y: 4 }, { x: 5, y: 8 }, { x: 0, y: 8 }])).toHaveLength(6);
  });

  it('käyttää kartan korkeutta, muuten kokoarviota', () => {
    expect(eavesFor(19, 300)).toBe(19);
    expect(eavesFor(5, 20)).toBeLessThan(eavesFor(5, 200));
  });
});

describe('kohdistus', () => {
  const truth = { x: 4, z: -3, yaw: 0.2 };
  const see = (px: number, pz: number, gx = 0, gz = 0) => ({
    px, pz, gx, gz,
    bearing: Math.atan2(px - gx - truth.x, -(pz - gz - truth.z)) - truth.yaw,
  });

  it('yksi veto osuu tarkasti vedettyyn suuntaan', () => {
    const o = see(20, -10);
    const c = solveAlignment([o]);
    const got = Math.atan2(20 - c.x, 10 + c.z) - c.yaw;
    expect(Math.abs(got - o.bearing)).toBeLessThan(0.015);
  });

  it('kolme nurkkaa eri suunnissa korjaa GPS:n ja kompassin virheen', () => {
    const c = solveAlignment([see(20, -10), see(-15, -20), see(2, 25)]);
    expect(Math.hypot(c.x - truth.x, c.z - truth.z)).toBeLessThan(1.2);
    expect(c.yaw).toBeCloseTo(truth.yaw, 1);
  });

  it('kaukaiset, melkein samassa suunnassa olevat nurkat eivät siirrä pelaajaa kauas', () => {
    const a = see(5, -90);
    const b = see(12, -92);
    a.bearing += 0.01; // kartan ja sormen virhettä
    b.bearing -= 0.01;
    const c = solveAlignment([a, b]);
    expect(Math.hypot(c.x, c.z)).toBeLessThan(8);
  });

  it('ilman vetoja ei korjata mitään', () => {
    const c = solveAlignment([]);
    expect(Math.hypot(c.x, c.z, c.yaw)).toBe(0);
  });
});

it('kuvakulma: pystyvideo rajautuu sivuilta, vaakaruutu ylhäältä ja alhaalta', () => {
  expect(coverFov(64, 720, 1280, 400, 900)).toBeCloseTo(64);
  expect(coverFov(64, 1280, 720, 1280, 720)).toBeCloseTo(38.7, 0);
});

it('aurinko: etelässä keskipäivällä, talvella matalalla, yöllä horisontin alla', () => {
  const noon = sunDirection(new Date('2026-12-21T10:18:00Z'), 60.4, 25.1);
  expect((Math.asin(noon.y) * 180) / Math.PI).toBeCloseTo(6.2, 0);
  expect(noon.z).toBeGreaterThan(0.98);
  expect(sunDirection(new Date('2026-12-21T06:00:00Z'), 60.4, 25.1).x).toBeGreaterThan(0.5);
  expect(sunDirection(new Date('2026-12-21T22:00:00Z'), 60.4, 25.1).y).toBeLessThan(0);
});
