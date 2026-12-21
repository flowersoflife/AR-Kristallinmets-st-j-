import type { FinderOptions, FinderResult } from './finder';

/** Avaa etsintänäkymän (kamera + kristallit valopylväinä). */
export async function runFinderView(opts: FinderOptions): Promise<FinderResult> {
  const { runFinder } = await import('./finder');
  return runFinder(opts);
}

/** Lataa kameranäkymän koodin etukäteen, jotta se aukeaa nopeasti. */
export function preloadAr(): void {
  void import('./finder');
}
