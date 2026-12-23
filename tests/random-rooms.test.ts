import { describe, expect, it } from 'vitest';
import { pickSites } from '../src/home/engine/play';
import { Field } from '../src/home/games/kevat';
import { shelfPlaces } from '../src/home/scan/row';
import { KINDS, dice, randomRoom } from './randomroom';

/** Pelit luvataan mihin tahansa huoneeseen, joten perusasiat tarkistetaan kymmenissä satunnaisissa huoneissa. */
describe('satunnaiset huoneet', () => {
  const rooms = Array.from({ length: 56 }, (_, seed) => ({ seed, name: `${KINDS[seed % KINDS.length]} ${seed}`, home: randomRoom(seed) }));

  it('lattialla on tilaa ja pelipaikkoja riittää', () => {
    for (const { name, home } of rooms) {
      expect(home.floor.cells.length, name).toBeGreaterThan(80);
      const sites = pickSites(home, { min: 6, max: 14, r: 0.075, gap: 0.55, floor: 5, isles: 2 });
      expect(sites.length, name).toBeGreaterThanOrEqual(4);
      for (const s of sites) expect(home.inside(s), name).toBe(true);
      expect(shelfPlaces(home, 7, 0.062, 0.144), name).toHaveLength(7);
    }
  });

  it('kasvusto yltää jokaiselle pinnalle pinnan korkeudesta riippumatta', () => {
    for (const { name, home } of rooms) {
      const field = new Field(home);
      const shell = new Set(field.shell);
      expect(field.tops.filter((t) => !shell.has(t.f)).length, name).toBe(0);
    }
  });

  it('reitti löytyy nopeasti eikä kulje huonekalujen läpi', () => {
    let paths = 0;
    let ms = 0;
    for (const { seed, name, home } of rooms) {
      const R = dice(seed + 500);
      const cells = home.floor.cells;
      const pick = () => home.at(cells[Math.floor(R() * cells.length)]);
      home.nearestFree(pick(), 0.1);
      const t = performance.now();
      const found = Array.from({ length: 24 }, () => home.path(pick(), pick(), 0.1));
      ms += performance.now() - t;
      for (const p of found) {
        if (!p) continue;
        paths++;
        for (let i = 1; i < p.length; i++) expect(home.walkable(p[i - 1], p[i], 0.1), name).toBe(true);
      }
    }
    expect(paths).toBeGreaterThan(1200);
    expect(ms / paths).toBeLessThan(4);
    // Tämä reitti ison huoneen halki vei ennen sekunteja, koska samat ruudut palasivat jonoon yhä uudestaan.
    const big = rooms[17].home;
    const t = performance.now();
    expect(big.path({ x: -1.799, z: -0.523 }, { x: 2.301, z: 1.627 }, 0.08)?.length).toBeGreaterThan(1);
    expect(performance.now() - t).toBeLessThan(250);
  }, 60000);
});
