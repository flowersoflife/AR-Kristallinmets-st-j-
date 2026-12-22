import { describe, expect, it } from 'vitest';
import { rateShot } from '../src/games/photo';

const box = (cx: number, cy: number, r: number, front = true) => [
  { x: cx - r, y: cy, front },
  { x: cx + r, y: cy, front },
];

describe('valokuvan arviointi', () => {
  it('iso ja keskitetty kohde saa kolme tähteä', () => expect(rateShot(box(0, 0, 0.5))).toBe(3));
  it('sivussa oleva saa kaksi ja kaukainen yhden', () => {
    expect(rateShot(box(0.6, 0.3, 0.3))).toBe(2);
    expect(rateShot(box(0, 0, 0.1))).toBe(1);
  });
  it('rajautuva, takana oleva tai liian pieni ei kelpaa', () => {
    expect(rateShot(box(0.8, 0, 0.4))).toBe(0);
    expect(rateShot(box(0, 0, 0.5, false))).toBe(0);
    expect(rateShot(box(0, 0, 0.03))).toBe(0);
    expect(rateShot([])).toBe(0);
  });
});
