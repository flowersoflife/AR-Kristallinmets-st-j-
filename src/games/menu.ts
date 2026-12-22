import { GAMES, type LaunchContext, playGame } from './index';
import type { GameInfo } from './stage';

const h = (tag: string, cls = '', text = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export interface MenuContext extends LaunchContext {
  /** Kutsutaan, kun peli alkaa ja loppuu, jotta tutkanäkymä pysyy taustalla hiljaa. */
  onBusy: (busy: boolean) => void;
  /** Vanhat pelit, jotka pelataan tutkanäkymästä. */
  classics: { title: string; tagline: string; open: () => void }[];
}

/** Pelivalikko: neljä uutta peliä kuvakortteina ja vanhat pelit niiden alla. */
export class GameMenu {
  private readonly root = h('div', 'g-menu');
  private readonly sheet = document.createElement('dialog');
  private gpsTimer = 0;

  constructor(private readonly ctx: MenuContext) {
    const head = h('header');
    head.append(h('h1', '', 'Pellon pelit'), h('p', '', 'Lähde ulos, nosta puhelin ja katso mitä pellolla on.'));
    const list = h('div', 'g-cards');
    for (const g of GAMES) {
      const b = h('button', 'g-card');
      b.style.setProperty('--accent', g.accent);
      b.style.backgroundImage = `url(games/${g.id}.webp)`;
      b.append(h('b', '', g.title), h('span', '', g.tagline));
      const best = localStorage.getItem(`ennatys-${g.id}`);
      if (best) b.append(h('i', '', `Ennätys ${best}`));
      b.addEventListener('click', () => this.openSheet(g));
      list.append(b);
    }
    const old = h('div', 'g-classics');
    for (const c of ctx.classics) {
      const b = h('button', 'secondary');
      b.append(h('b', '', c.title), h('span', '', c.tagline));
      b.addEventListener('click', () => {
        this.hide();
        c.open();
      });
      old.append(b);
    }
    this.root.append(head, list, old);
    this.sheet.className = 'g-sheet';
    this.sheet.addEventListener('close', () => clearInterval(this.gpsTimer));
    document.body.append(this.root, this.sheet);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  show(): void {
    for (const [i, g] of GAMES.entries()) {
      const best = localStorage.getItem(`ennatys-${g.id}`);
      const card = this.root.querySelectorAll('.g-card')[i];
      card.querySelector('i')?.remove();
      if (best) card.append(h('i', '', `Ennätys ${best}`));
    }
    this.root.hidden = false;
  }
  hide(): void {
    this.root.hidden = true;
  }

  private openSheet(g: GameInfo): void {
    void g.load(); // ladataan ohjeen lukemisen aikana
    const s = this.sheet;
    s.style.setProperty('--accent', g.accent);
    const how = h('ol');
    g.how.forEach((t) => how.append(h('li', '', t)));
    const gps = h('p', 'g-gps');
    const out = h('button', '', 'Pelaa ulkona') as HTMLButtonElement;
    const inn = h('button', 'secondary', 'Kokeile sisällä');
    const close = h('button', 'g-round g-close', '✕');
    const row = h('div', 'buttons');
    row.append(inn, out);
    const refresh = () => {
      const a = this.ctx.getAccuracy();
      out.disabled = a === null;
      gps.textContent =
        a === null
          ? 'Odotetaan GPS-sijaintia…'
          : `${g.space}. GPS ±${a.toFixed(0)} m${a > 15 ? ', tarkentuu avoimella paikalla' : ''}. Muista katsoa myös eteesi.`;
    };
    refresh();
    clearInterval(this.gpsTimer);
    this.gpsTimer = window.setInterval(refresh, 500);
    out.addEventListener('click', () => void this.launch(g, false));
    inn.addEventListener('click', () => void this.launch(g, true));
    close.addEventListener('click', () => s.close());
    s.replaceChildren(close, h('h2', '', g.title), how, gps, row, h('p', 'g-note', 'Sisällä liikutaan ruudun ohjaimella kävelyn sijaan.'));
    s.showModal();
  }

  private async launch(g: GameInfo, indoor: boolean): Promise<void> {
    // iPhone antaa asentoanturin vain painalluksen yhteydessä.
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    void DOE.requestPermission?.().catch(() => {});
    this.sheet.close();
    this.hide();
    this.ctx.onBusy(true);
    try {
      await playGame(g, this.ctx, indoor);
    } catch (e) {
      console.error(e);
      alert(`Peli ei käynnistynyt: ${(e as Error).message}`);
    } finally {
      this.ctx.onBusy(false);
      this.show();
    }
  }
}
