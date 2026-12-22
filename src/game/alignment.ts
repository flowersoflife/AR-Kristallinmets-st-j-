/**
 * Kohdistus: pelaaja vetää pelirakennuksen nurkan oikean rakennuksen nurkan päälle. Jokainen
 * veto kertoo, missä suunnassa tunnettu nurkka oikeasti on. Kun GPS:n ja kompassin tyypillinen
 * virhe tiedetään, vedoista ratkaistaan sekä paikan että suunnan korjaus: yksi veto jakaa
 * virheen molemmille, kaksi tai kolme eri nurkkaa kiinnittää paikan tarkasti.
 */
export interface Sighting {
  /** Nurkan paikka maailmassa (x = itä, z = etelä). */
  px: number;
  pz: number;
  /** GPS:n antama pelaajan paikka vedon hetkellä. */
  gx: number;
  gz: number;
  /** Anturin mukainen suunta nurkkaan radiaaneina (0 = pohjoinen, itä positiivinen). */
  bearing: number;
}

export interface Correction {
  /** Lisätään GPS-paikkaan. */
  x: number;
  z: number;
  /** Lisätään anturin suuntaan (radiaaneina). */
  yaw: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Sormen tarkkuus (rad) ja kartan nurkan tyypillinen virhe (m). Kaukainen nurkka kertoo lähinnä suunnan. */
const FINGER_SIGMA = 0.006;
const MAP_SIGMA_M = 0.7;

export function solveAlignment(obs: Sighting[], gpsSigmaM = 5, compassSigma = 0.25): Correction {
  const c = [0, 0, 0];
  const wp = 1 / gpsSigmaM ** 2;
  const wy = 1 / compassSigma ** 2;
  // Painotettu pienin neliösumma (Gauss–Newton).
  for (let it = 0; it < 12; it++) {
    const A = [[wp, 0, 0], [0, wp, 0], [0, 0, wy]];
    const g = [-wp * c[0], -wp * c[1], -wy * c[2]];
    for (const o of obs) {
      const dx = o.px - o.gx - c[0];
      const dz = o.pz - o.gz - c[1];
      const r2 = Math.max(1, dx * dx + dz * dz);
      const w = 1 / (FINGER_SIGMA ** 2 + MAP_SIGMA_M ** 2 / r2);
      const res = wrap(Math.atan2(dx, -dz) - o.bearing - c[2]);
      // Jäännöksen derivaatat korjausten suhteen.
      const J = [dz / r2, -dx / r2, -1];
      for (let i = 0; i < 3; i++) {
        g[i] -= w * J[i] * res;
        for (let k = 0; k < 3; k++) A[i][k] += w * J[i] * J[k];
      }
    }
    const d = solve3(A, g);
    const step = Math.min(1, 8 / (Math.hypot(d[0], d[1]) || 1));
    for (let i = 0; i < 3; i++) c[i] += d[i] * step;
    if (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) < 1e-6) break;
  }
  return { x: c[0], z: c[1], yaw: wrap(c[2]) };
}

function solve3(A: number[][], b: number[]): number[] {
  const m = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let k = i + 1; k < 3; k++) if (Math.abs(m[k][i]) > Math.abs(m[p][i])) p = k;
    [m[i], m[p]] = [m[p], m[i]];
    for (let k = 0; k < 3; k++) {
      if (k === i) continue;
      const f = m[k][i] / m[i][i];
      for (let j = i; j < 4; j++) m[k][j] -= f * m[i][j];
    }
  }
  return m.map((r, i) => r[3] / r[i]);
}

/**
 * Kameran pystysuuntainen kuvakulma asteina, kun video täyttää ruudun (object-fit: cover).
 * longFovDeg = kuvakulma videon pitkällä sivulla.
 */
export function coverFov(longFovDeg: number, videoW: number, videoH: number, screenW: number, screenH: number): number {
  const vw = videoW || (screenW > screenH ? 1280 : 720);
  const vh = videoH || (screenW > screenH ? 720 : 1280);
  const scale = Math.max(screenW / vw, screenH / vh);
  const focal = (Math.max(vw, vh) * scale) / 2 / Math.tan((longFovDeg * Math.PI) / 360);
  return (2 * Math.atan(screenH / 2 / focal) * 180) / Math.PI;
}

/** Auringon suunta (x = itä, y = ylös, z = etelä), tarkkuus noin asteen: riittää valaistukseen. */
export function sunDirection(date: Date, lat: number, lon: number): { x: number; y: number; z: number } {
  const D = Math.PI / 180;
  const n = date.getTime() / 86400000 - 10957.5; // päiviä hetkestä J2000
  const g = (357.528 + 0.9856003 * n) * D;
  const L = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D;
  const e = 23.439 * D;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const H = (280.46062 + 360.98564737 * n + lon) * D - ra;
  const la = lat * D;
  return {
    x: -Math.cos(dec) * Math.sin(H),
    y: Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H),
    z: -(Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(H)),
  };
}
