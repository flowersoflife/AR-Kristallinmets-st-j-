/** Maantieteelliset apufunktiot. Lyhyillä (alle ~1 km) etäisyyksillä käytetään paikallista tasokoordinaatistoa. */

export interface LatLon {
  lat: number;
  lon: number;
}

/** Paikallinen piste metreinä origosta: x = itä, y = pohjoinen. */
export interface LocalPoint {
  x: number;
  y: number;
}

export const EARTH_RADIUS_M = 6_371_000;
const DEG = Math.PI / 180;

/** Haversine-etäisyys metreinä. */
export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Suuntima a:sta b:hen asteina (0 = pohjoinen, 90 = itä). */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const y = Math.sin((b.lon - a.lon) * DEG) * Math.cos(b.lat * DEG);
  const x =
    Math.cos(a.lat * DEG) * Math.sin(b.lat * DEG) -
    Math.sin(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.cos((b.lon - a.lon) * DEG);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}

/** Muuntaa koordinaatin paikalliseksi pisteeksi origon suhteen (equirectangular, riittää pellolle). */
export function toLocal(origin: LatLon, p: LatLon): LocalPoint {
  return {
    x: (p.lon - origin.lon) * DEG * EARTH_RADIUS_M * Math.cos(origin.lat * DEG),
    y: (p.lat - origin.lat) * DEG * EARTH_RADIUS_M,
  };
}

/** Käänteismuunnos toLocal-funktiolle. */
export function fromLocal(origin: LatLon, p: LocalPoint): LatLon {
  return {
    lat: origin.lat + p.y / EARTH_RADIUS_M / DEG,
    lon: origin.lon + p.x / (EARTH_RADIUS_M * Math.cos(origin.lat * DEG)) / DEG,
  };
}

/** Piste, joka on etäisyyden päässä annetusta suunnasta (lyhyille matkoille). */
export function destination(from: LatLon, headingDeg: number, distance: number): LatLon {
  const r = headingDeg * DEG;
  return fromLocal(from, { x: Math.sin(r) * distance, y: Math.cos(r) * distance });
}
