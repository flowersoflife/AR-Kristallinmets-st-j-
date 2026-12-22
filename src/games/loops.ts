/** Piirityspelin geometria: milloin kävelty jälki muodostaa kehän ja mitä sen sisään jää. */
export interface P2 {
  x: number;
  z: number;
}

export interface LoopRules {
  /** Kuinka lähelle vanhaa jälkeä pitää palata. GPS heiluu, joten metri ei riitä. */
  radius: number;
  /** Kehän vähimmäispituus metreinä. */
  minLength: number;
  /** Kehän vähimmäisala; estää paikallaan seisovan GPS-värinän laukaisemat kehät. */
  minArea: number;
}

export const LOOP_RULES: LoopRules = { radius: 5, minLength: 26, minArea: 45 };

export const dist = (a: P2, b: P2) => Math.hypot(a.x - b.x, a.z - b.z);

export function polygonArea(p: P2[]): number {
  let s = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j].x * p[i].z - p[i].x * p[j].z;
  return Math.abs(s) / 2;
}

export function inside(q: P2, poly: P2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > q.z !== b.z > q.z && q.x < ((b.x - a.x) * (q.z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}

/** Palauttaa suurimman kehän, jonka jäljen viimeinen piste sulkee, tai null. */
export function closeLoop(trail: P2[], rules: LoopRules = LOOP_RULES): P2[] | null {
  const end = trail[trail.length - 1];
  if (!end) return null;
  let len = 0;
  let best: P2[] | null = null;
  for (let i = trail.length - 2; i >= 0; i--) {
    len += dist(trail[i], trail[i + 1]);
    if (len < rules.minLength || dist(trail[i], end) > rules.radius) continue;
    const poly = trail.slice(i);
    if (polygonArea(poly) >= rules.minArea) best = poly;
  }
  return best;
}

/** Lyhentää jälkeä vanhimmasta päästä, kunnes se on enintään max metriä. */
export function trimTrail(trail: P2[], max: number): P2[] {
  let len = 0;
  for (let i = trail.length - 1; i > 0; i--) {
    len += dist(trail[i], trail[i - 1]);
    if (len > max) return trail.slice(i);
  }
  return trail;
}
