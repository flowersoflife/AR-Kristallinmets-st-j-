/**
 * Pitää näytön päällä pelin ajan ja palauttaa vapautuksen. Selain vapauttaa lukon itse, kun sivu piiloutuu,
 * joten se pyydetään uudelleen, kun pelaaja palaa.
 */
export function keepAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let off = false;
  const take = async () => {
    if (off || document.visibilityState !== 'visible') return;
    try {
      const got = (await navigator.wakeLock?.request('screen')) ?? null;
      if (off) void got?.release();
      else lock = got;
    } catch {
      /* näyttö voi sammua, peli toimii silti */
    }
  };
  document.addEventListener('visibilitychange', take);
  void take();
  return () => {
    off = true;
    document.removeEventListener('visibilitychange', take);
    void lock?.release();
  };
}

/** Kertoo, kun pelaaja poistuu pelistä (puhelu, lukitus tai toinen sovellus) ja kun hän palaa. Palauttaa purkajan. */
export function watchAway(f: (gone: boolean) => void): () => void {
  const tell = () => f(document.visibilityState !== 'visible');
  document.addEventListener('visibilitychange', tell);
  return () => document.removeEventListener('visibilitychange', tell);
}
