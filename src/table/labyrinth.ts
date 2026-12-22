import type { P2 } from '../room/geom';

/** Kuulalabyrintin kentät ja kuulan liike ilman grafiikkaa. */

/** # seinä, o reikä, * kristalli, S alku, G portti, . lattia */
export const LEVELS: string[][] = [
  [
    'S..#.....',
    '...#.*...',
    '...#..##.',
    '##.#..#..',
    '......#..',
    '.o.####.*',
    '.........',
    '*.##..o..',
    '..#G.....',
  ],
  [
    '*..#...*.',
    '...#.....',
    '.o....#.o',
    '...##.#..',
    '##..S.#..',
    '...##....',
    '.o..#.##.',
    '....#.#..',
    '*..o..#G.',
  ],
  [
    'G.#..*..o',
    '..#.....*',
    'o....o#..',
    '..##..#..',
    '...#S.#.o',
    '.o.##....',
    '......#o.',
    '.##.o.#..',
    '*.#.....*',
  ],
];

export const N = 9;
/** Ruudun koko laudan yksiköissä. */
export const CELL = 0.15;
export const BALL_R = CELL * 0.3;
export const HOLE_R = CELL * 0.4;
/** Laudan puolikas. */
export const SIDE = (N * CELL) / 2;

const ACC = 1.5;
const DRAG = 0.55;
const BOUNCE = 0.35;
const VMAX = 1.6;

export const cellPos = (col: number, row: number): P2 => ({ x: (col - (N - 1) / 2) * CELL, z: (row - (N - 1) / 2) * CELL });

export interface Maze {
  walls: P2[];
  holes: P2[];
  crystals: P2[];
  start: P2;
  goal: P2;
}

export function parseMaze(rows: string[]): Maze {
  const m: Maze = { walls: [], holes: [], crystals: [], start: cellPos(0, 0), goal: cellPos(0, 0) };
  rows.forEach((r, j) =>
    [...r].forEach((c, i) => {
      const p = cellPos(i, j);
      if (c === '#') m.walls.push(p);
      else if (c === 'o') m.holes.push(p);
      else if (c === '*') m.crystals.push(p);
      else if (c === 'S') m.start = p;
      else if (c === 'G') m.goal = p;
    }),
  );
  return m;
}

export interface Ball {
  p: P2;
  v: P2;
}

/** Yksi askel. Palauttaa törmäyksen voiman (0 = ei osumaa) ja reiän, johon kuula putosi. */
export function stepBall(b: Ball, tilt: P2, m: Maze, dt: number): { hit: number; hole: P2 | null } {
  let hit = 0;
  const steps = Math.max(1, Math.ceil(dt / 0.005));
  const h = dt / steps;
  for (let s = 0; s < steps; s++) {
    b.v.x += tilt.x * ACC * h;
    b.v.z += tilt.z * ACC * h;
    for (const o of m.holes) {
      // Reiän pyöristetty reuna vetää kuulaa hieman puoleensa.
      const dx = o.x - b.p.x;
      const dz = o.z - b.p.z;
      const d = Math.hypot(dx, dz);
      if (d < HOLE_R * 0.8) return { hit, hole: o };
      if (d < HOLE_R * 1.15) {
        b.v.x += (dx / d) * 1.2 * h;
        b.v.z += (dz / d) * 1.2 * h;
      }
    }
    const k = Math.exp(-DRAG * h);
    b.v.x *= k;
    b.v.z *= k;
    const sp = Math.hypot(b.v.x, b.v.z);
    if (sp > VMAX) {
      b.v.x *= VMAX / sp;
      b.v.z *= VMAX / sp;
    }
    b.p.x += b.v.x * h;
    b.p.z += b.v.z * h;
    const push = (nx: number, nz: number, depth: number) => {
      b.p.x += nx * depth;
      b.p.z += nz * depth;
      const vn = b.v.x * nx + b.v.z * nz;
      if (vn < 0) {
        hit = Math.max(hit, -vn);
        b.v.x -= (1 + BOUNCE) * vn * nx;
        b.v.z -= (1 + BOUNCE) * vn * nz;
      }
    };
    for (const w of m.walls) {
      const cx = Math.min(w.x + CELL / 2, Math.max(w.x - CELL / 2, b.p.x));
      const cz = Math.min(w.z + CELL / 2, Math.max(w.z - CELL / 2, b.p.z));
      const dx = b.p.x - cx;
      const dz = b.p.z - cz;
      const d = Math.hypot(dx, dz);
      if (d < BALL_R && d > 1e-6) push(dx / d, dz / d, BALL_R - d);
    }
    const L = SIDE - BALL_R;
    if (b.p.x > L) push(-1, 0, b.p.x - L);
    if (b.p.x < -L) push(1, 0, -L - b.p.x);
    if (b.p.z > L) push(0, -1, b.p.z - L);
    if (b.p.z < -L) push(0, 1, -L - b.p.z);
  }
  return { hit, hole: null };
}

/** Ruudut, joihin kuula pääsee alusta reikiin putoamatta. */
export function reachable(rows: string[]): Set<string> {
  const j0 = rows.findIndex((r) => r.includes('S'));
  const seen = new Set<string>();
  const todo = [[rows[j0].indexOf('S'), j0]];
  while (todo.length) {
    const [i, j] = todo.pop()!;
    const k = `${i},${j}`;
    const c = rows[j]?.[i];
    if (!c || c === '#' || c === 'o' || seen.has(k)) continue;
    seen.add(k);
    todo.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  return seen;
}
