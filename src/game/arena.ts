import { type LatLon, distanceM, fromLocal } from '../core/geo';
import { mulberry32 } from '../core/random';

export interface Crystal {
  id: number;
  pos: LatLon;
  collected: boolean;
}

export interface ArenaOptions {
  radiusM: number;
  count: number;
  /** Kristallien vähimmäisetäisyys toisistaan. */
  minSpacingM: number;
  /** Kristallien vähimmäisetäisyys aloituspisteestä. */
  minFromStartM: number;
  seed: number;
}

export const DEFAULT_ARENA: ArenaOptions = {
  radiusM: 150,
  count: 8,
  minSpacingM: 25,
  minFromStartM: 20,
  seed: 1,
};

/** Pelialue: ympyrä aloituspisteen ympärillä, kristallit satunnaisesti sisällä. */
export class Arena {
  readonly crystals: Crystal[];

  constructor(
    readonly center: LatLon,
    readonly opts: ArenaOptions = DEFAULT_ARENA,
    /** Kohdat, joihin kristalli ei saa syntyä (esim. talon sisälle). */
    isBlocked?: (p: LatLon) => boolean,
  ) {
    this.crystals = spawnCrystals(center, opts, isBlocked);
  }

  contains(p: LatLon): boolean {
    return distanceM(this.center, p) <= this.opts.radiusM;
  }

  /** Lähin keräämätön kristalli ja sen etäisyys. */
  nearest(p: LatLon): { crystal: Crystal; distanceM: number } | null {
    let best: { crystal: Crystal; distanceM: number } | null = null;
    for (const c of this.crystals) {
      if (c.collected) continue;
      const d = distanceM(p, c.pos);
      if (!best || d < best.distanceM) best = { crystal: c, distanceM: d };
    }
    return best;
  }
}

export function spawnCrystals(
  center: LatLon,
  o: ArenaOptions,
  isBlocked?: (p: LatLon) => boolean,
): Crystal[] {
  const rnd = mulberry32(o.seed);
  const pts: { x: number; y: number }[] = [];
  let tries = 0;
  while (pts.length < o.count && tries < o.count * 200) {
    tries++;
    // Tasainen jakauma ympyrän sisällä (sqrt), reunasta 5 m sisään.
    const r = Math.sqrt(rnd()) * (o.radiusM - 5);
    const a = rnd() * Math.PI * 2;
    const p = { x: Math.cos(a) * r, y: Math.sin(a) * r };
    if (Math.hypot(p.x, p.y) < o.minFromStartM) continue;
    if (pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < o.minSpacingM)) continue;
    if (isBlocked?.(fromLocal(center, p))) continue;
    pts.push(p);
  }
  return pts.map((p, i) => ({ id: i, pos: fromLocal(center, p), collected: false }));
}
