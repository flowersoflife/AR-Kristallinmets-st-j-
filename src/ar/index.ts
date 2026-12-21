/** AR-kohtaamisen valinta: WebXR jos laite tukee, muuten kamera + asentoanturi. */
export type ArMode = 'webxr' | 'fallback';

export async function detectArMode(): Promise<ArMode> {
  if (new URLSearchParams(location.search).get('ar') === 'fallback') return 'fallback';
  try {
    if (navigator.xr && (await navigator.xr.isSessionSupported('immersive-ar'))) return 'webxr';
  } catch {
    /* ei tukea */
  }
  return 'fallback';
}

export async function runEncounter(mode: ArMode): Promise<boolean> {
  if (mode === 'webxr') {
    const { runWebXrEncounter } = await import('./webxr');
    try {
      return await runWebXrEncounter();
    } catch (e) {
      console.warn('WebXR epäonnistui, käytetään varatilaa', e);
    }
  }
  const { runFallbackEncounter } = await import('./fallback');
  return runFallbackEncounter();
}

export async function runFinderView(
  opts: import('./finder').FinderOptions,
): Promise<import('./finder').FinderResult> {
  const { runFinder } = await import('./finder');
  return runFinder(opts);
}

/** Lataa AR-moduulit etukäteen, jotta AR-istunto ehtii käynnistyä napautuksen aikana. */
export function preloadAr(mode: ArMode): void {
  if (mode === 'webxr') void import('./webxr');
  void import('./fallback');
  void import('./finder');
}
