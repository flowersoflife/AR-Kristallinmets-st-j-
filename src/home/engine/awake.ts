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

/**
 * Kertoo, kun pelaaja poistuu pelistä (puhelu, lukitus tai toinen sovellus) ja kun hän palaa. Poistuminen lasketaan
 * vasta, kun ruutuja ei enää piirretä: AR-tilassa peli voi näkyä, vaikka selain pitäisi itse sivua piilotettuna.
 */
export class Away {
  private timer = 0;
  private gone = false;
  /** frame = milloin viimeisin ruutu piirrettiin (ms). */
  constructor(
    private readonly frame: () => number,
    private readonly tell: (gone: boolean) => void,
  ) {
    document.addEventListener('visibilitychange', this.page);
  }
  private readonly page = (): void => this.check(document.visibilityState !== 'visible');
  private get drawing(): boolean {
    return performance.now() - this.frame() < 700;
  }
  /** Laite ilmoitti, että peli peittyi tai tuli taas näkyviin. */
  check(hidden: boolean): void {
    clearInterval(this.timer);
    if (!hidden) return this.set(false);
    this.timer = window.setInterval(() => this.set(!this.drawing), 400);
  }
  private set(gone: boolean): void {
    if (gone === this.gone) return;
    this.gone = gone;
    this.tell(gone);
  }
  close(): void {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.page);
  }
}
