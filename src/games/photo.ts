/** Valokuvan arviointi. Pisteet ovat kuvan koordinaateissa: reunat ±1. */
export interface FramePoint {
  x: number;
  y: number;
  /** Onko piste kameran edessä. */
  front: boolean;
}

/**
 * Tähdet 0–3 rajauksen mukaan. Kohteen kaikkien avainpisteiden pitää mahtua kuvaan;
 * lisätähdet tulevat koosta ja keskityksestä.
 */
export function rateShot(points: FramePoint[]): number {
  if (!points.length || points.some((p) => !p.front || Math.abs(p.x) > 1 || Math.abs(p.y) > 1)) return 0;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.max(x1 - x0, y1 - y0) / 2;
  const off = Math.hypot((x0 + x1) / 2, (y0 + y1) / 2);
  if (size < 0.07) return 0;
  return 1 + (size > 0.24 ? 1 : 0) + (size > 0.24 && off < 0.38 ? 1 : 0);
}
