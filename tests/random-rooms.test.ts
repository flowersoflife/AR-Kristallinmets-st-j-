import { describe, expect, it } from 'vitest';
import { pickSites } from '../src/home/engine/play';
import { doorway } from '../src/home/games/hiiri';
import { Field } from '../src/home/games/kevat';
import { homeFromBoxes, homeFromScan, toHome } from '../src/home/scan/build';
import { Home } from '../src/home/scan/home';
import { shelfPlaces } from '../src/home/scan/row';
import { Volume } from '../src/home/scan/volume';
import { walkScan } from './depthsim';
import { KINDS, dice, randomModel, randomRoom } from './randomroom';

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

  it('tonttujen ovelle pääsee ahtaimmassakin huoneessa', () => {
    // Kaappi täyttää huoneen niin, että lattiaa jää vain 42 sentin kaistale.
    const strip = new Home(homeFromBoxes([{ x: -0.9, z: -1.1 }, { x: 0.9, z: -1.1 }, { x: 0.9, z: 1.1 }, { x: -0.9, z: 1.1 }], 2.4, [{ x: 0.21, z: 0, w: 1.38, d: 2.2, y0: 0, y1: 0.9, yaw: 0 }]));
    for (const { name, home } of [...rooms, { name: 'kaistale', home: strip }]) {
      const { wall, u } = doorway(home, { x: 0, z: 0 }, { x: 0, z: -1 });
      const door = home.wallPoint(wall, u, 0, 0.05);
      const q = home.at(home.nearestFree(door, 0.14));
      // Saalis on perillä, kun pelaaja on alle 64 sentin päässä ovesta.
      expect(Math.hypot(q.x - door.x, q.z - door.z), name).toBeLessThan(0.6);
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

describe('satunnaisten huoneiden mittaus kohinaisista syvyyskuvista', () => {
  // Tavallinen, L-kirjaimen muotoinen ja täyteen ahdettu huone.
  const measure = (seed: number, close: boolean) => {
    const m = randomModel(seed);
    const real = new Home(homeFromBoxes(m.corners, m.height, m.boxes));
    // Pelaaja katselee ympärilleen huoneen väljimmässä kohdassa ja sitten sen toisella puolella.
    const cells = [...real.floor.cells];
    const roomy = real.at(cells.reduce((a, c) => (real.clear[c] > real.clear[a] ? c : a)));
    const away = (c: number) => (real.clear[c] > 0.3 ? Math.hypot(real.at(c).x - roomy.x, real.at(c).z - roomy.z) : 0);
    const other = real.at(cells.reduce((a, c) => (away(c) > away(a) ? c : a)));
    const vol = new Volume();
    const boxes = m.boxes.map((b) => ({ ...b, look: 'wood' as const }));
    const sees = (q: { x: number; z: number }, p: { x: number; y: number; z: number }) => real.los({ x: q.x, y: 1.45, z: q.z }, { x: p.x, y: p.y + 0.06, z: p.z });
    const spots = [roomy, other];
    // Ohjeen mukaan hyllyjä katsotaan vielä noin metrin päästä.
    if (close)
      for (const p of real.surfaces) {
        if (p.kind !== 'shelf' || p.y > 1.2 || p.area < 0.12 || spots.slice(2).some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1.3)) continue;
        const off = (c: number) => Math.abs(Math.hypot(real.at(c).x - p.x, real.at(c).z - p.z) - 1) + (sees(real.at(c), p) ? 0 : 1);
        const free = cells.filter((c) => real.clear[c] >= 0.2);
        const best = free.reduce((a, c) => (off(c) < off(a) ? c : a), free[0]);
        if (off(best) < 0.6) spots.push(real.at(best));
      }
    spots.forEach((at, i) => walkScan(vol, { name: '', corners: m.corners, height: m.height, boxes, start: { ...at, yaw: 0 } }, { seconds: i < 2 ? 12 : 6, noise: 0.012, seed: seed + i }));
    const { home, frame } = homeFromScan(vol, { corners: m.corners, known: m.corners.map(() => true), floorY: 0, height: m.height });
    const near = (p: { x: number; y: number; z: number }) => spots.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 2.6 && sees(q, p));
    return { real, seen: new Home(home), frame, near };
  };

  // Kaukaa hyllylevy on kuvassa vain muutaman pisteen korkuinen, läheltä katsottuna levyistä ei saa puuttua juuri mitään.
  it.each([['kahdesta paikasta katsottuna suurin osa pinnoista löytyy', false, 0.2], ['kun hyllyjä katsoo myös metrin päästä, löytyvät melkein kaikki', true, 0.06]] as const)('%s', (_name, close, limit) => {
    const lost: string[] = [];
    let all = 0;
    for (const seed of [2, 4, 5, 9, 16]) {
      const { real, seen, frame, near } = measure(seed, close);
      const sets = seen.platforms.map((p) => ({ y: p.y, cells: new Set(p.cells) }));
      for (const p of real.surfaces) {
        if (p.area < 0.15 || p.y > 1.2 || !near(p)) continue;
        all++;
        const hit = [...p.cells].filter((c) => {
          const q = toHome(frame, real.at(c));
          return sets.some((o) => Math.abs(o.y - p.y) < 0.07 && o.cells.has(seen.cell(q.x, q.z)));
        }).length;
        if (hit < p.cells.length * 0.35) lost.push(`${KINDS[seed % KINDS.length]} ${seed}: ${p.kind} y ${p.y.toFixed(2)} ala ${p.area.toFixed(2)}`);
      }
      expect(seen.floor.area, `lattia ${seed}`).toBeGreaterThan(real.floor.area * 0.6);
    }
    expect(all).toBeGreaterThan(20);
    expect(lost.length, `${all} pinnasta: ${lost.join(', ')}`).toBeLessThanOrEqual(all * limit);
  }, 60000);
});
