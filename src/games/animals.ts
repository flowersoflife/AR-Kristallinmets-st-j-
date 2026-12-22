import * as THREE from 'three';
import { mulberry32 } from '../core/random';

export interface Animal {
  name: string;
  /** Lause, joka näytetään eläimen herätessä. */
  line: string;
  color: number;
  /** 0 = kävely, 1 = lento, 2 = uinti, 3 = laukka. */
  gait: number;
  /** Ääriviiva yksiköissä 0–100 (x oikealle, y ylös). */
  outline: [number, number][];
  /** Tähtikuvan reitti: ääriviivan pisteiden numerot järjestyksessä. */
  nodes: number[];
}

export const ANIMALS: Animal[] = [
  {
    name: 'Hauki',
    line: 'Hauki ui linnunradan virtaan',
    color: 0x6ff0c0,
    gait: 2,
    outline: [[100, 50], [92, 55], [80, 60], [60, 63], [40, 62], [32, 61], [27, 72], [17, 74], [18, 60], [10, 56], [0, 70], [-3, 68], [2, 51], [-3, 32], [0, 31], [10, 45], [18, 42], [16, 30], [27, 31], [33, 41], [50, 38], [47, 30], [57, 31], [61, 38], [72, 40], [69, 33], [77, 34], [81, 42], [92, 46]],
    nodes: [0, 2, 4, 7, 10, 13, 18, 20, 27],
  },
  {
    name: 'Joutsen',
    line: 'Joutsen nousee siivilleen',
    color: 0xbfe2ff,
    gait: 1,
    outline: [[101, 45], [95, 48], [89, 49], [83, 47], [74, 41], [64, 36], [54, 31], [42, 28], [28, 30], [13, 33], [3, 38], [13, 41], [25, 42], [31, 45], [22, 58], [15, 74], [14, 92], [25, 85], [35, 75], [45, 64], [53, 53], [59, 45], [67, 45], [76, 50], [84, 56], [90, 57], [95, 53]],
    nodes: [0, 24, 21, 18, 16, 14, 10, 7, 4],
  },
  {
    name: 'Karhu',
    line: 'Otso kävelee yli taivaan',
    color: 0xffc27a,
    gait: 0,
    outline: [[101, 41], [99, 46], [91, 53], [88, 60], [83, 61], [80, 57], [72, 59], [62, 65], [48, 62], [32, 62], [17, 58], [8, 47], [8, 30], [6, 12], [4, 3], [17, 2], [18, 13], [23, 25], [28, 25], [30, 14], [28, 4], [40, 3], [39, 16], [41, 26], [50, 25], [58, 25], [58, 12], [57, 3], [69, 2], [68, 14], [71, 26], [74, 15], [76, 4], [88, 3], [84, 16], [83, 30], [87, 35], [95, 36]],
    nodes: [0, 3, 7, 9, 11, 14, 18, 25, 28, 33, 35],
  },
  {
    name: 'Hirvi',
    line: 'Hirvi kantaa sarvissaan tähtiä',
    color: 0xd9a6ff,
    gait: 0,
    outline: [[101, 57], [100, 63], [91, 69], [87, 73], [92, 82], [102, 87], [100, 92], [91, 89], [94, 100], [88, 100], [84, 89], [80, 101], [74, 100], [78, 86], [68, 95], [64, 91], [77, 78], [79, 71], [70, 64], [60, 67], [42, 60], [24, 60], [14, 56], [10, 46], [14, 34], [9, 22], [8, 3], [14, 3], [16, 20], [23, 33], [27, 35], [26, 20], [24, 3], [30, 3], [32, 20], [35, 36], [48, 35], [58, 36], [58, 20], [57, 3], [63, 3], [64, 20], [67, 34], [70, 20], [71, 3], [77, 3], [75, 22], [76, 40], [80, 48], [86, 51], [90, 46], [92, 54], [97, 54]],
    nodes: [0, 3, 6, 9, 12, 15, 19, 21, 23, 26, 30, 37, 40, 47],
  },
  {
    name: 'Revontulikettu',
    line: 'Kettu juoksee, ja sen häntä sytyttää revontulet',
    color: 0xff9a5c,
    gait: 3,
    outline: [[102, 48], [92, 55], [87, 60], [87, 72], [80, 68], [75, 61], [67, 58], [50, 57], [36, 58], [27, 56], [16, 61], [0, 69], [-19, 70], [-32, 63], [-39, 52], [-27, 50], [-10, 48], [6, 45], [20, 45], [21, 39], [13, 30], [3, 24], [-7, 14], [-2, 9], [10, 18], [25, 27], [35, 38], [48, 39], [60, 39], [70, 33], [82, 27], [95, 20], [99, 25], [87, 34], [79, 42], [85, 45], [94, 45]],
    nodes: [0, 3, 6, 8, 11, 14, 17, 22, 26, 28, 31, 34],
  },
];

/** Pehmennetty suljettu ääriviiva. */
export function smoothOutline(a: Animal, per = 4): THREE.Vector2[] {
  const n = a.outline.length;
  const P = (i: number) => a.outline[(i + n) % n];
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    for (let s = 0; s < per; s++) {
      const t = s / per;
      const f = (k: 0 | 1) => {
        const m1 = (p2[k] - p0[k]) * 0.36;
        const m2 = (p3[k] - p1[k]) * 0.36;
        const t2 = t * t;
        const t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[k] + (t3 - t2) * m2;
      };
      out.push(new THREE.Vector2(f(0), f(1)));
    }
  }
  return out;
}

export function insidePolygon(p: { x: number; y: number }, poly: { x: number; y: number }[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Tasaisesti siroteltuja pisteitä eläimen sisälle. */
export function sampleInside(poly: THREE.Vector2[], n: number, seed = 7): THREE.Vector2[] {
  const rnd = mulberry32(seed);
  const box = new THREE.Box2().setFromPoints(poly);
  const out: THREE.Vector2[] = [];
  while (out.length < n) {
    const p = new THREE.Vector2(box.min.x + rnd() * (box.max.x - box.min.x), box.min.y + rnd() * (box.max.y - box.min.y));
    if (insidePolygon(p, poly)) out.push(p);
  }
  return out;
}
