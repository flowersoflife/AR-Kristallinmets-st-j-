import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/random';
import { edgeDistance, fitBoard, reach, toBoard } from '../src/table/fit';
import { type Ball, CELL, LEVELS, N, SIDE, cellPos, parseMaze, reachable, stepBall } from '../src/table/labyrinth';
import { SPOTS, Siege, type TowerKind, WAVES } from '../src/table/siegeRules';
import { drop } from '../src/table/stack';

const table = [{ x: -0.6, z: -1.4 }, { x: 0.6, z: -1.4 }, { x: 0.6, z: -0.6 }, { x: -0.6, z: -0.6 }];

describe('pelilauta pöydälle', () => {
  it('mahtuu pöydälle, vaikka osoitetaan reunaa', () => {
    const s = fitBoard(table, { x: 0.55, z: -0.7 }, { x: 0, z: 0 })!;
    expect(s.half).toBeCloseTo(0.28);
    expect(edgeDistance(s, table)).toBeGreaterThanOrEqual(s.half);
    expect(Math.abs(Math.sin(2 * s.yaw))).toBeLessThan(1e-6);
  });
  it('kääntyy vinon pöydän suuntaan ja reuna osuu oikein', () => {
    const c = Math.cos(0.4);
    const n = Math.sin(0.4);
    const poly = table.map((p) => ({ x: p.x * c - p.z * n, z: p.x * n + p.z * c }));
    const s = fitBoard(poly, { x: 0.39, z: -0.92 }, { x: 0, z: 0 })!;
    const b = toBoard(poly, s);
    // Laudan koordinaateissa jokainen sivu on akselin suuntainen.
    b.forEach((p, i) => {
      const q = b[(i + 1) % 4];
      expect(Math.min(Math.abs(p.x - q.x), Math.abs(p.z - q.z))).toBeLessThan(1e-6);
    });
    for (let a = 0; a < 6.3; a += 0.3) expect(reach(b, a)).toBeGreaterThanOrEqual(1);
  });
  it('liian pieni pinta ei kelpaa', () => {
    expect(fitBoard(table.map((p) => ({ x: p.x / 10, z: p.z / 10 })), { x: 0, z: -0.1 }, { x: 0, z: 0 })).toBeNull();
  });
});

describe('torni', () => {
  const prev = { x: 0, z: 0, w: 0.6, d: 0.6 };
  it('leikkaa yli jäävän osan', () => {
    const r = drop(prev, { x: 0.2, z: 0, w: 0.6, d: 0.6 }, 'x')!;
    expect(r.kept.w).toBeCloseTo(0.4);
    expect(r.kept.x).toBeCloseTo(0.1);
    expect(r.cut!.w).toBeCloseTo(0.2);
    expect(r.cut!.x).toBeCloseTo(0.4);
  });
  it('täydellinen osuma ja ohi', () => {
    expect(drop(prev, { x: 0, z: 0.01, w: 0.6, d: 0.6 }, 'z')!.perfect).toBe(true);
    expect(drop(prev, { x: 0.61, z: 0, w: 0.6, d: 0.6 }, 'x')).toBeNull();
  });
});

describe('labyrintti', () => {
  it.each(LEVELS.map((l, i) => [i, l] as const))('kenttä %i on läpäistävissä', (_i, rows) => {
    expect(rows.length).toBe(N);
    const ok = reachable(rows);
    rows.forEach((r, j) => {
      expect(r.length).toBe(N);
      [...r].forEach((c, i) => '*G'.includes(c) && expect(ok.has(`${i},${j}`), `${c} ${i},${j}`).toBe(true));
    });
  });
  it.each([0, 1, 2])('kentän %i ehtii läpi viemällä sormea reittiä pitkin', (level) => {
    const rows = LEVELS[level];
    const m = parseMaze(rows);
    const b: Ball = { p: { ...m.start }, v: { x: 0, z: 0 } };
    const cell = (p: { x: number; z: number }) => [Math.round(p.x / CELL + 4), Math.round(p.z / CELL + 4)];
    /** Seuraava ruutu lyhimmällä reitillä maaliin (leveyshaku maalista päin). */
    const next = (goal: { x: number; z: number }) => {
      const [gi, gj] = cell(goal);
      const [bi, bj] = cell(b.p);
      const from = new Map([[`${gi},${gj}`, [gi, gj]]]);
      const todo = [[gi, gj]];
      while (todo.length) {
        const [i, j] = todo.shift()!;
        if (i === bi && j === bj) return cellPos(from.get(`${i},${j}`)![0], from.get(`${i},${j}`)![1]);
        for (const [x, y] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
          const c = rows[y]?.[x];
          if (!c || c === '#' || c === 'o' || from.has(`${x},${y}`)) continue;
          from.set(`${x},${y}`, [i, j]);
          todo.push([x, y]);
        }
      }
      return goal;
    };
    let t = 0;
    let falls = 0;
    for (const goal of [...m.crystals, m.goal]) {
      while (Math.hypot(goal.x - b.p.x, goal.z - b.p.z) > CELL * 0.35 && t < 200) {
        const q = next(goal);
        const clip = (v: number) => Math.max(-1, Math.min(1, v));
        // Sormi jarruttaa: tähtäys hieman kuulan liikkeen taakse.
        const r = stepBall(b, { x: clip((q.x - b.p.x) / 0.4 - b.v.x * 0.9), z: clip((q.z - b.p.z) / 0.4 - b.v.z * 0.9) }, m, 0.033);
        t += 0.033;
        if (r.hole) {
          falls++;
          b.p = { ...m.start };
          b.v = { x: 0, z: 0 };
        }
      }
    }
    expect(falls).toBeLessThan(3);
    expect(t).toBeLessThan(60);
  });
  it('kuula ei karkaa seinien läpi', () => {
    const m = { ...parseMaze(LEVELS[0]), holes: [] };
    const b: Ball = { p: { ...m.start }, v: { x: 0, z: 0 } };
    const rnd = mulberry32(3);
    for (let i = 0; i < 4000; i++) {
      stepBall(b, { x: rnd() * 2 - 1, z: rnd() * 2 - 1 }, m, 0.05);
      expect(Math.max(Math.abs(b.p.x), Math.abs(b.p.z))).toBeLessThan(SIDE);
      for (const w of m.walls) expect(Math.max(Math.abs(b.p.x - w.x), Math.abs(b.p.z - w.z))).toBeGreaterThan(CELL / 2);
    }
  });
});

/** Pelaa piirityksen: rakentaa annetussa järjestyksessä ja iskee salamalla lähimpään viholliseen. */
function autoplay(seed: number, plan: TowerKind[], bolt: boolean): Siege {
  const s = new Siege(() => 1.3, mulberry32(seed));
  let i = 0;
  for (let t = 0; t < 900 && !s.over; t += 0.05) {
    if (plan.length) {
      const spot = i % SPOTS.length;
      const r = s.build(spot, plan[spot]);
      if (r === 'built' || r === 'upgraded' || r === 'max') i++;
    }
    if (bolt && s.enemies.length) s.strike([...s.enemies].sort((a, b) => Math.hypot(a.p.x, a.p.z) - Math.hypot(b.p.x, b.p.z))[0].p);
    s.step(0.05);
    s.events = [];
  }
  return s;
}
describe('linnan puolustus', () => {
  const plan: TowerKind[] = ['arrow', 'cannon', 'frost', 'arrow', 'cannon', 'arrow'];
  it('järkevä pelaaja voittaa yleensä, tornitta häviää', () => {
    const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => autoplay(n, plan, true));
    console.log(runs.map((s) => `${s.wave + 1}/${s.lives}/${s.gold}`).join(' '), '| ilman salamaa', [1, 2, 3, 4].map((n) => autoplay(n, plan, false)).map((s) => `${s.wave + 1}/${s.lives}`).join(' '));
    expect(runs.every((s) => s.over)).toBe(true);
    expect(runs.filter((s) => s.lives > 0).length).toBeGreaterThanOrEqual(5);
    const none = autoplay(1, [], true);
    expect(none.lives).toBe(0);
    expect(none.wave).toBeLessThan(WAVES.length - 1);
  });
});
