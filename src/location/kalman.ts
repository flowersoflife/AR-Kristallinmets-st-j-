import { type LatLon, type LocalPoint, fromLocal, toLocal } from '../core/geo';

/**
 * Yksinkertainen sijainnin Kalman-suodatin (vakionopeusmalli, akselit erikseen).
 * Mittauksen epävarmuutena käytetään GPS:n ilmoittamaa tarkkuutta (accuracy, metreinä).
 */
export class PositionKalman {
  /** Kiihtyvyyden kohina (m/s²). Kävelylle 0.5–1.5 on sopiva. */
  constructor(private readonly processNoise = 1.0) {}

  private origin: LatLon | null = null;
  private lastT = 0;
  // Tila per akseli: [paikka, nopeus] ja kovarianssi 2x2.
  private ax = axisInit();
  private ay = axisInit();

  reset(): void {
    this.origin = null;
  }

  /** Syöttää mittauksen ja palauttaa suodatetun sijainnin. t millisekunteina. */
  update(measured: LatLon, accuracyM: number, t: number): LatLon {
    const r = Math.max(accuracyM, 1) ** 2;
    if (!this.origin) {
      this.origin = measured;
      this.lastT = t;
      this.ax = axisInit(0, r);
      this.ay = axisInit(0, r);
      return measured;
    }
    const dt = Math.max(0, (t - this.lastT) / 1000);
    this.lastT = t;
    const m = toLocal(this.origin, measured);
    axisStep(this.ax, m.x, r, dt, this.processNoise);
    axisStep(this.ay, m.y, r, dt, this.processNoise);
    return fromLocal(this.origin, { x: this.ax.p, y: this.ay.p });
  }

  /** Arvioitu nopeus (m/s) itä- ja pohjoissuunnassa. */
  velocity(): LocalPoint {
    return { x: this.ax.v, y: this.ay.v };
  }
}

interface Axis {
  p: number;
  v: number;
  pp: number;
  pv: number;
  vv: number;
}

function axisInit(p = 0, var0 = 100): Axis {
  return { p, v: 0, pp: var0, pv: 0, vv: 4 };
}

function axisStep(a: Axis, z: number, r: number, dt: number, q: number): void {
  // Ennuste
  a.p += a.v * dt;
  const q2 = q * q;
  const pp = a.pp + dt * (2 * a.pv + dt * a.vv) + (q2 * dt ** 4) / 4;
  const pv = a.pv + dt * a.vv + (q2 * dt ** 3) / 2;
  const vv = a.vv + q2 * dt * dt;
  // Päivitys
  const s = pp + r;
  const kp = pp / s;
  const kv = pv / s;
  const y = z - a.p;
  a.p += kp * y;
  a.v += kv * y;
  a.pp = (1 - kp) * pp;
  a.pv = (1 - kp) * pv;
  a.vv = vv - kv * pv;
}
