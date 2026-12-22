import * as THREE from 'three';

/** MediaPipen pisteet: 0 ranne, 4 peukalon pää, 5 ja 9 rystyset, 8 etusormen pää. */
const D = (m: ArrayLike<number>, a: number, b: number) =>
  Math.hypot(m[a * 3] - m[b * 3], m[a * 3 + 1] - m[b * 3 + 1], m[a * 3 + 2] - m[b * 3 + 2]);

/** Kämmenen pituus ranteesta keskirystyseen metreinä, etäisyyden arviointiin. */
const PALM_M = 0.095;
const PINCH_ON = 0.33;
const PINCH_OFF = 0.5;

/** Peukalon ja etusormen väli kämmenen pituuteen verrattuna. */
export const pinchRatio = (metric: ArrayLike<number>): number => D(metric, 4, 8) / Math.max(1e-4, D(metric, 0, 9));

/** Nipistys kahdella kynnyksellä, ettei se vilku päälle ja pois rajalla. */
export function pinching(metric: ArrayLike<number>, was: boolean): boolean {
  return pinchRatio(metric) < (was ? PINCH_OFF : PINCH_ON);
}

/**
 * Kuvan pisteet (0–1, origo vasen yläkulma) avaruuteen: suunta tulee kuvasta ja etäisyys siitä,
 * kuinka isolta kämmen näyttää. Kuvan pitää kattaa sama ala kuin kameran.
 */
export function placeHand(
  points: ArrayLike<number>,
  metric: ArrayLike<number>,
  projInv: THREE.Matrix4,
  world: THREE.Matrix4,
  out: THREE.Vector3[],
): number {
  const dir = (i: number, v: THREE.Vector3) => {
    v.set(points[i * 3] * 2 - 1, 1 - points[i * 3 + 1] * 2, 0.5).applyMatrix4(projInv);
    return v.multiplyScalar(-1 / v.z);
  };
  const a = dir(0, new THREE.Vector3());
  const b = dir(9, new THREE.Vector3());
  // Kämmen voi olla vinossa kameraan nähden: mitataan vain kuvan suuntainen osuus.
  const across = (Math.hypot(metric[0] - metric[27], metric[1] - metric[28]) / Math.max(1e-4, D(metric, 0, 9))) * PALM_M;
  const dist = THREE.MathUtils.clamp(across / Math.max(1e-4, a.distanceTo(b)), 0.2, 0.9);
  const mid = metric[29];
  for (let i = 0; i < out.length; i++) {
    const depth = dist + THREE.MathUtils.clamp(metric[i * 3 + 2] - mid, -0.12, 0.12);
    dir(i, out[i]).multiplyScalar(depth).applyMatrix4(world);
  }
  return dist;
}

/** Yhden euron suodin suunnalle: paikallaan vakaa, nopeassa liikkeessä viiveetön. */
export class SteadyDir {
  readonly dir = new THREE.Vector3();
  private readonly prev = new THREE.Vector3();
  private speed = 0;
  private fresh = true;

  reset(): void {
    this.fresh = true;
  }
  add(raw: THREE.Vector3, dt: number): void {
    if (this.fresh) {
      this.fresh = false;
      this.speed = 0;
      this.dir.copy(raw);
      this.prev.copy(raw);
      return;
    }
    const k = (hz: number) => 1 - Math.exp(-2 * Math.PI * hz * dt);
    this.speed += (this.prev.angleTo(raw) / Math.max(dt, 1e-3) - this.speed) * k(1.5);
    this.prev.copy(raw);
    this.dir.lerp(raw, k(1.6 + this.speed * 9)).normalize();
  }
}
