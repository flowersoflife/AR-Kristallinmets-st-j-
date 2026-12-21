import { describe, expect, it } from 'vitest';
import { distanceM, fromLocal } from '../src/core/geo';
import { mulberry32 } from '../src/core/random';
import { PositionKalman } from '../src/location/kalman';

const o = { lat: 60.4, lon: 25.1 };

describe('PositionKalman', () => {
  it('pienentää GPS-kohinaa paikallaan seistessä', () => {
    const rnd = mulberry32(42);
    const g = () => (rnd() + rnd() + rnd() - 1.5) * 2 * 4; // ~±4 m kohina
    const k = new PositionKalman();
    let rawErr = 0;
    let filtErr = 0;
    for (let i = 0; i < 120; i++) {
      const m = fromLocal(o, { x: g(), y: g() });
      const f = k.update(m, 4, i * 1000);
      if (i >= 20) {
        rawErr += distanceM(o, m);
        filtErr += distanceM(o, f);
      }
    }
    expect(filtErr).toBeLessThan(rawErr * 0.75);
  });
  it('seuraa kävelyä ilman suurta viivettä', () => {
    const k = new PositionKalman();
    let f = o;
    for (let i = 0; i <= 60; i++) f = k.update(fromLocal(o, { x: 0, y: i * 1.4 }), 3, i * 1000);
    expect(distanceM(f, fromLocal(o, { x: 0, y: 60 * 1.4 }))).toBeLessThan(3);
  });
});
