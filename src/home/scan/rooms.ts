import type { P2 } from '../../room/geom';
import type { Box } from './build';

/** Huonekalun osa mallihuoneessa. look = pinnan ulkoasu piirtäjälle. */
export interface ModelBox extends Box {
  look: 'wood' | 'dark' | 'white' | 'fabric' | 'cushion' | 'rug' | 'books' | 'plant' | 'screen' | 'metal';
}
export interface RoomModel {
  name: string;
  corners: P2[];
  height: number;
  boxes: ModelBox[];
  /** Pelaajan lähtöpaikka ja katselusuunta (rad). */
  start: { x: number; z: number; yaw: number };
}

const rect = (w: number, d: number): P2[] => [
  { x: -w / 2, z: -d / 2 },
  { x: w / 2, z: -d / 2 },
  { x: w / 2, z: d / 2 },
  { x: -w / 2, z: d / 2 },
];
const box = (look: ModelBox['look'], x: number, z: number, w: number, d: number, y0: number, y1: number, yaw = 0): ModelBox => ({ look, x, z, w, d, y0, y1, yaw });
/** Kansi ja neljä jalkaa. */
const table = (x: number, z: number, w: number, d: number, h: number, look: ModelBox['look'] = 'wood'): ModelBox[] => [
  box(look, x, z, w, d, h - 0.04, h),
  ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => box(look, x + i * (w / 2 - 0.05), z + j * (d / 2 - 0.05), 0.05, 0.05, 0, h - 0.04)),
];
/** Avohylly: kyljet, tausta ja hyllylevyt. along = 'x', kun hyllyn leveys on x-suunnassa. */
const shelf = (x: number, z: number, w: number, d: number, h: number, levels: number, along: 'x' | 'z', back: 1 | -1, books = true): ModelBox[] => {
  const o: ModelBox[] = [];
  const put = (look: ModelBox['look'], u: number, v: number, lu: number, lv: number, y0: number, y1: number) =>
    o.push(along === 'x' ? box(look, x + u, z + v, lu, lv, y0, y1) : box(look, x + v, z + u, lv, lu, y0, y1));
  put('white', -w / 2 + 0.01, 0, 0.02, d, 0, h);
  put('white', w / 2 - 0.01, 0, 0.02, d, 0, h);
  put('white', 0, (d / 2 - 0.005) * back, w - 0.04, 0.01, 0, h);
  for (let i = 0; i <= levels; i++) {
    const y = 0.06 + ((h - 0.06) * i) / levels;
    put('white', 0, 0, w - 0.04, d, y - 0.022, y);
    if (books && i < levels && i % 2 === 0) put('books', -w / 4 + 0.02, 0.02 * back, w / 2 - 0.1, d * 0.62, y, y + ((h - 0.06) / levels) * 0.72);
  }
  return o;
};

/** Olohuone: kulmasohva, sohvapöytä, avohylly, tv-taso ja nojatuoli. */
export const LIVING: RoomModel = {
  name: 'Olohuone',
  corners: rect(4.8, 3.9),
  height: 2.55,
  start: { x: 0.35, z: 1.35, yaw: 0.25 },
  boxes: [
    box('rug', 0.1, 0.1, 2.3, 1.6, 0, 0.012),
    box('fabric', -1.95, -0.1, 0.9, 2.3, 0.05, 0.43),
    box('fabric', -2.28, -0.1, 0.24, 2.3, 0.43, 0.82),
    box('fabric', -0.95, -1.55, 1.1, 0.8, 0.05, 0.43),
    box('fabric', -1.4, -1.83, 2.0, 0.24, 0.43, 0.82),
    box('cushion', -2.02, 0.75, 0.16, 0.42, 0.43, 0.8, 0.18),
    ...table(-0.35, -0.05, 1.05, 0.6, 0.45),
    ...shelf(1.35, -1.77, 1.2, 0.34, 1.85, 5, 'x', -1),
    box('wood', 2.18, 0.35, 0.42, 1.6, 0.06, 0.5),
    box('screen', 2.24, 0.35, 0.05, 1.15, 0.55, 1.2),
    box('dark', 1.55, 1.45, 0.75, 0.75, 0.08, 0.42, 0.5),
    box('dark', 1.82, 1.72, 0.2, 0.8, 0.42, 0.86, 0.785),
    ...table(-1.95, 1.55, 0.5, 0.5, 0.55, 'dark'),
    box('plant', -1.95, 1.55, 0.2, 0.2, 0.55, 0.78),
  ],
};

/** Pieni makuuhuone: sänky, yöpöytä, työpöytä, vaatekaappi ja seinähylly. */
export const BEDROOM: RoomModel = {
  name: 'Makuuhuone',
  corners: rect(3.3, 2.9),
  height: 2.45,
  start: { x: 0.55, z: 0.75, yaw: 0.7 },
  boxes: [
    box('fabric', -0.85, -0.4, 1.4, 2.0, 0.12, 0.52),
    box('cushion', -0.85, -1.18, 1.2, 0.34, 0.52, 0.64),
    box('wood', 0.12, -1.22, 0.42, 0.4, 0, 0.5),
    ...table(1.34, -0.55, 0.6, 1.2, 0.74, 'white'),
    box('screen', 1.52, -0.55, 0.04, 0.6, 0.86, 1.22),
    box('white', -0.95, 1.18, 1.3, 0.55, 0, 2.05),
    box('wood', 1.53, 0.7, 0.22, 0.8, 1.38, 1.41),
    box('books', 1.55, 0.92, 0.16, 0.26, 1.41, 1.64),
  ],
};

/** Keittiö ja eteinen: L-muotoinen huone, ruokapöytä tuoleineen ja työtaso. */
export const KITCHEN: RoomModel = {
  name: 'Keittiö',
  corners: [
    { x: -2.5, z: -2.0 },
    { x: 2.5, z: -2.0 },
    { x: 2.5, z: 0.4 },
    { x: 0.7, z: 0.4 },
    { x: 0.7, z: 2.0 },
    { x: -2.5, z: 2.0 },
  ],
  height: 2.6,
  start: { x: -0.3, z: 0.7, yaw: 0.2 },
  boxes: [
    ...table(-1.35, -0.55, 1.3, 0.8, 0.74),
    ...[
      [-1.7, -1.25, 1],
      [-1.0, -1.25, 1],
      [-1.35, 0.2, -1],
    ].flatMap(([x, z, s]) => [...table(x, z, 0.4, 0.4, 0.46, 'dark'), box('dark', x, z - 0.19 * s, 0.4, 0.03, 0.46, 0.9)]),
    box('white', 1.35, -1.7, 2.3, 0.6, 0, 0.88),
    box('dark', 1.35, -1.69, 2.32, 0.62, 0.88, 0.91),
    box('white', 1.35, -1.83, 2.3, 0.34, 1.45, 2.15),
    box('metal', 2.18, -0.3, 0.62, 0.62, 0, 1.75),
    box('white', -2.3, 1.2, 0.36, 1.0, 0, 0.82),
  ],
};

/** Tyhjä huone: pelien pitää toimia ilman huonekalujakin. */
export const EMPTY: RoomModel = { name: 'Tyhjä huone', corners: rect(3.6, 3.2), height: 2.5, start: { x: 0, z: 1, yaw: 0 }, boxes: [] };

export const MODELS = { living: LIVING, bedroom: BEDROOM, kitchen: KITCHEN, empty: EMPTY };
export type ModelName = keyof typeof MODELS;
