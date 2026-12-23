import type { Sfx } from './audio';

/** Voimakkuus ja kuvio millisekunteina: värinä, tauko, värinä… Vain hetket, jotka saavat tuntua kädessä. */
const FEEL: Partial<Record<Sfx, readonly [power: number, ...pattern: number[]]>> = {
  tap: [0, 9],
  pull: [0, 8],
  pick: [1, 15],
  gem: [1, 15],
  place: [1, 20],
  throw: [1, 13],
  link: [1, 20],
  star: [1, 24],
  deny: [1, 14, 45, 14],
  upgrade: [1, 14, 40, 28],
  crack: [2, 20],
  knock: [2, 32],
  thud: [2, 20],
  cannon: [2, 30],
  break: [2, 30],
  freeze: [2, 45],
  spell: [2, 24, 30, 48],
  heart: [2, 28, 105, 36],
  capture: [2, 24, 40, 42],
  lost: [2, 60, 50, 60],
  field: [2, 18, 30, 22, 30, 48],
  hiss: [3, 60, 40, 90],
  warn: [3, 70, 60, 70],
  boom: [3, 80],
  crash: [3, 75, 40, 50],
  thunder: [3, 50, 30, 110],
  roar: [3, 130, 50, 170],
  win: [4, 40, 60, 40, 60, 140],
  lose: [4, 170, 80, 230],
};
const KEY = 'koti-varina';

/** Puhelimen värinä kulkee äänitehosteiden mukana, joten sama hetki kuuluu ja tuntuu. */
export class Haptics {
  readonly able = typeof navigator !== 'undefined' && 'vibrate' in navigator;
  on = typeof localStorage === 'undefined' || localStorage.getItem(KEY) !== '0';
  private until = 0;
  private power = -1;
  private last = -1e9;

  /** v = tehosteen voimakkuus: kaukaiset ja vaimeat tapahtumat eivät tunnu. */
  play(k: Sfx, v = 1, now = performance.now()): boolean {
    const f = FEEL[k];
    if (!this.on || !f || v < 0.45) return false;
    const [power, ...ms] = f;
    // Heikompi värinä ei katkaise vahvempaa, eikä kuvioita ladota peräkkäin yhdeksi surinaksi.
    if (power <= this.power && (now < this.until || now - this.last < (power ? 60 : 45))) return false;
    const list = ms.map((t, i) => (i % 2 ? t : Math.max(8, Math.round(t * (0.55 + 0.45 * Math.min(1, v))))));
    this.until = now + list.reduce((a, b) => a + b, 0);
    this.power = power;
    this.last = now;
    if (this.able) navigator.vibrate(list);
    return true;
  }
  toggle(): boolean {
    this.on = !this.on;
    localStorage.setItem(KEY, this.on ? '1' : '0');
    if (this.on) this.play('upgrade');
    else if (this.able) navigator.vibrate(0);
    return this.on;
  }
}
