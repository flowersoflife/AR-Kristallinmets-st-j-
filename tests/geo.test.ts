import { describe, expect, it } from 'vitest';
import { bearingDeg, distanceM, fromLocal, toLocal } from '../src/core/geo';

const o = { lat: 60.4, lon: 25.1 };

describe('geo', () => {
  it('etäisyys 0.001° pohjoiseen on noin 111 m', () => {
    expect(distanceM(o, { lat: 60.401, lon: 25.1 })).toBeCloseTo(111.2, 0);
  });
  it('suuntima itään on 90°', () => {
    expect(bearingDeg(o, { lat: 60.4, lon: 25.11 })).toBeCloseTo(90, 0);
  });
  it('toLocal ja fromLocal ovat toistensa käänteiset', () => {
    const p = { x: 123.4, y: -56.7 };
    const back = toLocal(o, fromLocal(o, p));
    expect(back.x).toBeCloseTo(p.x, 6);
    expect(back.y).toBeCloseTo(p.y, 6);
  });
  it('paikallinen etäisyys vastaa haversinea pellon mittakaavassa', () => {
    const q = fromLocal(o, { x: 100, y: 100 });
    expect(distanceM(o, q)).toBeCloseTo(Math.hypot(100, 100), 0);
  });
});
