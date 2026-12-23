import { describe, expect, it } from 'vitest';
import { CROWN, PRIZES, missing, nextGoal, prizeName, tierOf } from '../src/home/prizes';
import { homeFromBoxes } from '../src/home/scan/build';
import { Home } from '../src/home/scan/home';
import { MODELS, type ModelName } from '../src/home/scan/rooms';
import { shelfPlaces } from '../src/home/scan/row';

const homeOf = (name: ModelName): Home => {
  const m = MODELS[name];
  return new Home({ ...homeFromBoxes(m.corners, m.height, m.boxes), things: [] });
};
const R = 0.062;
const STEP = 0.144;

describe('palkintojen metallit', () => {
  it('pronssi, hopea ja kulta tulevat tähdistä', () => {
    expect([0, 3, 4, 9, 10, 15, 16, 18].map(tierOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    expect(missing(0)).toBe(4);
    expect(missing(9)).toBe(1);
    expect(missing(17)).toBe(0);
  });
  it('nimet ja tavoitteet taipuvat oikein', () => {
    expect(prizeName('liesi', 0)).toBe('Jousimies');
    expect(prizeName('linna', 2)).toBe('Hopeinen katapultti');
    expect(prizeName(CROWN, 3)).toBe('Talon kruunu');
    expect(nextGoal(9)).toBe('hopea 1 tähden päässä');
    expect(nextGoal(16)).toBe('');
  });
});

describe('palkintohyllyn paikka', () => {
  for (const name of Object.keys(MODELS) as ModelName[])
    it(`${name}: jokaiselle palkinnolle on paikka, eivätkä ne osu toisiinsa`, () => {
      const home = homeOf(name);
      const list = shelfPlaces(home, PRIZES.length, R, STEP);
      expect(list).toHaveLength(PRIZES.length);
      for (const [i, a] of list.entries()) {
        const p = home.platformAt(a.x, a.z, a.y);
        expect(p?.y).toBeCloseTo(a.y, 5);
        for (const b of list.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z) > STEP - 1e-6 || Math.abs(a.y - b.y) > 0.3).toBe(true);
      }
    });

  it('olohuoneessa rivi on samalla hyllyllä, vasemmalta oikealle ja kasvot huoneeseen päin', () => {
    const home = homeOf('living');
    const list = shelfPlaces(home, PRIZES.length, R, STEP);
    expect(new Set(list.map((p) => p.y)).size).toBe(1);
    const { yaw } = list[0];
    // Katsojan oikea puoli, kun hän seisoo rivin edessä ja katsoo sitä.
    const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    for (let i = 1; i < list.length; i++) expect((list[i].x - list[i - 1].x) * right.x + (list[i].z - list[i - 1].z) * right.z).toBeGreaterThan(STEP * 0.9);
    const mid = list[3];
    expect(home.clearance(mid.x + Math.sin(yaw) * 0.9, mid.z + Math.cos(yaw) * 0.9)).toBeGreaterThan(0.1);
  });

  it('kapealle lipalle ei ahdeta patsaita, joiden jalusta ei mahdu', () => {
    const home = homeOf('living');
    for (const a of shelfPlaces(home, PRIZES.length, R, STEP)) {
      // Jalustan reuna (5 cm) on joka suunnassa saman pinnan päällä.
      for (let k = 0; k < 8; k++) expect(home.platformAt(a.x + Math.cos(k) * 0.035, a.z + Math.sin(k) * 0.035, a.y)?.y).toBeCloseTo(a.y, 5);
    }
  });
});
