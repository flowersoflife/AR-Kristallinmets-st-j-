import { type LatLon, bearingDeg, distanceM } from '../core/geo';

/** Loitsukaksintaistelun säännöt. Puhtaita funktioita, jotta ne voi testata ilman puhelinta. */
export const RULES = {
  maxHp: 100,
  damage: 25,
  /** Loitsun kantama metreinä. */
  rangeM: 120,
  /** Loitsun lentonopeus (m/s): osuma tapahtuu vasta, kun loitsu ehtii perille. */
  spellSpeedMps: 30,
  /** Odotusaika loitsujen välillä (ms). */
  cooldownMs: 2500,
  /** Uudelleensyntyminen kaatumisen jälkeen (ms). */
  respawnMs: 6000,
  /** "Kohteen säde" metreinä tähtäystoleranssia varten (kattaa GPS:n heiton). */
  hitRadiusM: 7,
  minToleranceDeg: 6,
  maxToleranceDeg: 25,
} as const;

export interface AimResult {
  hit: boolean;
  distanceM: number;
  /** Kuinka paljon tähtäys meni ohi (astetta, etumerkitön). */
  errorDeg: number;
  toleranceDeg: number;
}

export function wrap180(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

/**
 * Osuuko loitsu: tähtäyssuunnan pitää osua kohteeseen toleranssin sisällä. Lähellä toleranssi
 * on suurempi, koska GPS:n muutaman metrin heitto näkyy silloin isona kulmana.
 */
export function aimCheck(from: LatLon, aimHeadingDeg: number, target: LatLon): AimResult {
  const d = distanceM(from, target);
  const toleranceDeg = Math.min(
    RULES.maxToleranceDeg,
    Math.max(RULES.minToleranceDeg, (Math.atan2(RULES.hitRadiusM, d) * 180) / Math.PI),
  );
  const errorDeg = Math.abs(wrap180(bearingDeg(from, target) - aimHeadingDeg));
  return { hit: d <= RULES.rangeM && errorDeg <= toleranceDeg, distanceM: d, errorDeg, toleranceDeg };
}

/** Valitsee tähtäyksen parhaan kohteen (pienin ohitus suhteessa toleranssiin). */
export function pickTarget<T extends { pos: LatLon }>(
  from: LatLon,
  aimHeadingDeg: number,
  candidates: T[],
): { target: T; aim: AimResult } | null {
  let best: { target: T; aim: AimResult } | null = null;
  for (const t of candidates) {
    const aim = aimCheck(from, aimHeadingDeg, t.pos);
    if (!aim.hit) continue;
    if (!best || aim.errorDeg / aim.toleranceDeg < best.aim.errorDeg / best.aim.toleranceDeg) {
      best = { target: t, aim };
    }
  }
  return best;
}

/** Lentoaika millisekunteina. */
export function flightMs(distance: number): number {
  return (distance / RULES.spellSpeedMps) * 1000;
}

/** Satunnainen 4-kirjaiminen pelikoodi (ei sekoittuvia kirjaimia). */
export function newGameCode(rnd: () => number = Math.random): string {
  const abc = 'ABCDEFGHJKLMNPRSTUVXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += abc[Math.floor(rnd() * abc.length)];
  return s;
}
