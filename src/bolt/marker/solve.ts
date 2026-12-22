import * as THREE from 'three';

/** Tulosteen mustan neliön sivu metreinä. */
export const TAG_M = 0.17;

/** Yksi havainto vaakatasossa olevasta merkistä puhelimen omassa koordinaatistossa. */
export interface Spot {
  at: THREE.Vector3;
  /** Merkin yläreunan suunta (rad, myötäpäivään -z-suunnasta). */
  az: number;
}

/**
 * Merkin paikka neljän kulman suunnista. Puhelin tuntee pystysuunnan, ja merkin tiedetään olevan vaakatasossa,
 * joten ainoa tuntematon on korkeusero, joka saadaan neliön tunnetusta koosta. Palauttaa null, jos kulmat eivät
 * muodosta neliötä vaakatasossa, esim. kun merkki on seinällä tai paperi on rypyssä.
 */
export function flatTag(eye: THREE.Vector3, rays: THREE.Vector3[], side = TAG_M): Spot | null {
  if (rays.some((r) => r.y > -0.12)) return null; // liian loivasti katsottuna virhe kasvaa
  const u = rays.map((r) => ({ x: r.x / -r.y, z: r.z / -r.y }));
  const len = (i: number, j: number) => Math.hypot(u[i].x - u[j].x, u[i].z - u[j].z);
  const edges = [len(0, 1), len(1, 2), len(2, 3), len(3, 0)];
  const mean = edges.reduce((a, b) => a + b, 0) / 4;
  const diag = [len(0, 2), len(1, 3)].map((d) => d / Math.SQRT2);
  if ([...edges, ...diag].some((e) => Math.abs(e / mean - 1) > 0.08)) return null;
  const drop = side / mean;
  if (drop < 0.15 || drop > 3) return null;
  const at = new THREE.Vector3(
    eye.x + (drop * (u[0].x + u[1].x + u[2].x + u[3].x)) / 4,
    eye.y - drop,
    eye.z + (drop * (u[0].z + u[1].z + u[2].z + u[3].z)) / 4,
  );
  // Suunta kaikista neljästä reunasta: ylös osoittavat sellaisenaan, oikealle osoittavat neljänneskierros vastapäivään.
  const ux = u[0].x + u[1].x - u[2].x - u[3].x;
  const uz = u[0].z + u[1].z - u[2].z - u[3].z;
  const rx = u[1].x + u[2].x - u[0].x - u[3].x;
  const rz = u[1].z + u[2].z - u[0].z - u[3].z;
  return { at, az: Math.atan2(ux + rz, -(uz - rx)) };
}

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
};

const NEED = 24;

/** Kerää havaintoja, kunnes merkkien paikat ovat vakaat. */
export class TagSurvey {
  private readonly spots: [Spot[], Spot[]] = [[], []];
  constructor(readonly count: 1 | 2) {}

  add(id: number, s: Spot): void {
    const list = this.spots[id];
    if (!list || id >= this.count) return;
    list.push(s);
    if (list.length > 60) list.shift();
  }

  /** 0–1 merkeittäin. */
  progress(id: number): number {
    return Math.min(1, this.spots[id].length / NEED);
  }

  private settle(id: number): { at: THREE.Vector3; az: number; spread: number } | null {
    const l = this.spots[id];
    if (l.length < NEED) return null;
    const at = new THREE.Vector3(median(l.map((s) => s.at.x)), median(l.map((s) => s.at.y)), median(l.map((s) => s.at.z)));
    const near = l.filter((s) => s.at.distanceTo(at) < 0.05);
    const az = Math.atan2(near.reduce((a, s) => a + Math.sin(s.az), 0), near.reduce((a, s) => a + Math.cos(s.az), 0));
    return { at, az, spread: median(l.map((s) => s.at.distanceTo(at))) };
  }

  /**
   * Yhteinen koordinaatisto: origo merkin A keskellä. Kahdella merkillä eteenpäin on merkkiä B kohti, muuten
   * merkin A yläreunan suunta. null, kun havaintoja on liian vähän tai ne heiluvat.
   */
  frame(): { matrix: THREE.Matrix4; gap: number } | null {
    const a = this.settle(0);
    if (!a || a.spread > 0.02) return null;
    let az = a.az;
    let gap = 0;
    if (this.count === 2) {
      const b = this.settle(1);
      if (!b || b.spread > 0.02) return null;
      const [dx, dz] = [b.at.x - a.at.x, b.at.z - a.at.z];
      gap = Math.hypot(dx, dz);
      if (gap < 0.5) return null;
      az = Math.atan2(dx, -dz);
    }
    return { matrix: new THREE.Matrix4().makeRotationY(-az).setPosition(a.at), gap };
  }

  /** Merkkien väli tähän mennessä, jos molemmat on nähty. */
  get gap(): number | null {
    const [a, b] = this.spots;
    return a.length && b.length ? a[a.length - 1].at.distanceTo(b[b.length - 1].at) : null;
  }
}
