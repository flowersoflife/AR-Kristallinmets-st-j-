/** Tornin pinoamisen säännöt ilman grafiikkaa. */
export interface Slab {
  x: number;
  z: number;
  /** Leveys x- ja z-suunnassa. */
  w: number;
  d: number;
}
export type Axis = 'x' | 'z';

export interface Drop {
  kept: Slab;
  /** Yli jäänyt pala, joka putoaa. */
  cut: Slab | null;
  perfect: boolean;
}

/** Tätä pienempi heitto luetaan täydelliseksi osumaksi. */
export const PERFECT = 0.02;

/** Pudottaa kerroksen edellisen päälle; null = ohi. */
export function drop(prev: Slab, cur: Slab, axis: Axis, tol = PERFECT): Drop | null {
  const size = axis === 'x' ? 'w' : 'd';
  const off = cur[axis] - prev[axis];
  if (Math.abs(off) <= tol) return { kept: { ...cur, [axis]: prev[axis] }, cut: null, perfect: true };
  const lo = Math.max(cur[axis] - cur[size] / 2, prev[axis] - prev[size] / 2);
  const hi = Math.min(cur[axis] + cur[size] / 2, prev[axis] + prev[size] / 2);
  const left = hi - lo;
  if (left < 0.015) return null;
  const rest = cur[size] - left;
  const kept = { ...cur, [axis]: (lo + hi) / 2, [size]: left };
  const cut = { ...cur, [axis]: off > 0 ? hi + rest / 2 : lo - rest / 2, [size]: rest };
  return { kept, cut, perfect: false };
}

/** Kasvattaa kerrosta takaisin kohti alkuperäistä kokoa (palkinto täydellisten sarjasta). */
export const regrow = (s: Slab, max: number, by = 0.06): Slab => ({ ...s, w: Math.min(max, s.w + by), d: Math.min(max, s.d + by) });

/** Liukuvan kerroksen nopeus: kasvaa tornin mukana mutta tasaantuu. */
export const slideSpeed = (level: number): number => 0.62 + 0.75 * (1 - Math.exp(-level / 22));
