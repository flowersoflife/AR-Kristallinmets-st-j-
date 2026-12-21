import { describe, expect, it } from 'vitest';
import { distanceM, fromLocal } from '../src/core/geo';
import { blocked, hidingSpots, houseFromTaps, houseSides, insideHouse } from '../src/game/obstacles';

const O = { lat: 60.4, lon: 25.1 };
const at = (x: number, y: number) => fromLocal(O, { x, y });

describe('esteet', () => {
  const house = houseFromTaps(at(0, 0), at(12, 0), at(5, 8))!;

  it('talo kolmesta napautuksesta', () => {
    const [a, b] = houseSides(house);
    expect(a).toBeCloseTo(12, 0);
    expect(b).toBeCloseTo(8, 0);
  });

  it('pisteen sijainti talon sisällä', () => {
    expect(insideHouse(house, at(6, 4))).toBe(true);
    expect(insideHouse(house, at(6, 10))).toBe(false);
    expect(insideHouse(house, at(-1, 4), 1.5)).toBe(true);
    expect(blocked([house], at(6, 4))).toBe(true);
  });

  it('liian pieni talo hylätään', () => {
    expect(houseFromTaps(at(0, 0), at(0.5, 0), at(0, 5))).toBeNull();
  });

  it('piilopaikka on talon takana aloituspisteestä katsottuna', () => {
    const start = at(6, -40);
    const [spot] = hidingSpots([house], start);
    expect(insideHouse(house, spot)).toBe(false);
    // Kauempana kuin talon kaukaisin seinä (y = 8) ja suunnilleen samassa linjassa.
    expect(distanceM(start, spot)).toBeGreaterThan(48);
    expect(distanceM(spot, at(6, 12))).toBeLessThan(1);
  });
});
