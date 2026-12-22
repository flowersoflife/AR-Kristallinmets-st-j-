import { AR } from './aruco';

/** Tulostettavien merkkien sarja. Merkki A on numero 0 ja merkki B numero 1. */
export const TAG_SET = 'ARUCO_MIP_36h12';

export interface Pt {
  x: number;
  y: number;
}
export interface Tag {
  id: number;
  /** Mustan neliön kulmat kuvassa: ylävasen, yläoikea, alaoikea, alavasen merkin omasta suunnasta katsoen. */
  corners: [Pt, Pt, Pt, Pt];
}

let detector: InstanceType<typeof AR.Detector> | null = null;

/** Etsii merkit kuvasta ja tarkentaa kulmat alle kuvapisteen tarkkuuteen. */
export function findTags(w: number, h: number, rgba: ArrayLike<number>): Tag[] {
  detector ??= new AR.Detector({ dictionaryName: TAG_SET, maxHammingDistance: 4 });
  const found = detector.detectImage(w, h, rgba).filter((m) => m.id < 2);
  const grey = detector.grey;
  return found.flatMap((m) => {
    const c = sharpen(grey.data, w, h, m.corners);
    return c ? [{ id: m.id, corners: c }] : [];
  });
}

/** Reunat sovitetaan suoriksi monesta kohdasta ja kulmat lasketaan suorien leikkauksina. */
function sharpen(g: ArrayLike<number>, w: number, h: number, c: Pt[]): Tag['corners'] | null {
  const at = (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) return NaN;
    const [fx, fy, i] = [x - x0, y - y0, y0 * w + x0];
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
  };
  const lines = c.map((a, i) => {
    const b = c[(i + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    // Ulospäin osoittava normaali: kulmat kiertävät myötäpäivään kuvassa.
    const n = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
    const reach = Math.min(5, Math.max(2.5, len * 0.05));
    const pts: Pt[] = [];
    const count = Math.max(10, Math.min(40, Math.round(len / 2)));
    for (let k = 0; k < count; k++) {
      const t = 0.1 + (0.8 * k) / (count - 1);
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      // Musta sisällä, valkoinen ulkona: reuna on kirkastumisen painopisteessä.
      let sum = 0;
      let mom = 0;
      for (let s = -reach; s < reach; s += 0.5) {
        const d = at(p.x + n.x * (s + 0.5), p.y + n.y * (s + 0.5)) - at(p.x + n.x * s, p.y + n.y * s);
        if (d > 4) {
          sum += d;
          mom += d * (s + 0.25);
        }
      }
      if (sum > 25) pts.push({ x: p.x + (n.x * mom) / sum, y: p.y + (n.y * mom) / sum });
    }
    return pts.length >= count * 0.6 ? fitLine(pts) : null;
  });
  const out: Pt[] = [];
  for (let i = 0; i < 4; i++) {
    const [p, q] = [lines[(i + 3) % 4], lines[i]];
    if (!p || !q) return null;
    const det = p.a * q.b - q.a * p.b;
    if (Math.abs(det) < 0.05) return null;
    const v = { x: (p.c * q.b - q.c * p.b) / det, y: (p.a * q.c - q.a * p.c) / det };
    if (Math.hypot(v.x - c[i].x, v.y - c[i].y) > 8) return null;
    out.push(v);
  }
  return out as Tag['corners'];
}

/** Suora ax + by = c pienimmän neliösumman mukaan; kerran ilman selvästi poikkeavia pisteitä. */
function fitLine(pts: Pt[]): { a: number; b: number; c: number } {
  let use = pts;
  let l = { a: 1, b: 0, c: 0 };
  for (let round = 0; round < 2; round++) {
    const mx = use.reduce((s, p) => s + p.x, 0) / use.length;
    const my = use.reduce((s, p) => s + p.y, 0) / use.length;
    let [xx, xy, yy] = [0, 0, 0];
    for (const p of use) {
      xx += (p.x - mx) ** 2;
      xy += (p.x - mx) * (p.y - my);
      yy += (p.y - my) ** 2;
    }
    const t = 0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI / 2;
    l = { a: Math.cos(t), b: Math.sin(t), c: Math.cos(t) * mx + Math.sin(t) * my };
    const near = pts.filter((p) => Math.abs(l.a * p.x + l.b * p.y - l.c) < 0.7);
    if (near.length < pts.length * 0.5) break;
    use = near;
  }
  return l;
}
