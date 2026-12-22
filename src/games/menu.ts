import { GAMES, type LaunchContext, playGame } from './index';
import type { GameInfo } from './stage';
import { chromeLink, isSamsungBrowser } from '../room/browser';
import { ROOM_INFO } from '../room/info';
import { TABLE_GAMES, type TableInfo } from '../table/info';

const HANDS_KEY = 'huonepeliKasi';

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

/** Pelivalikko: uudet pelit kuvakortteina ja vanhat pelit niiden alla. */
export class GameMenu {
  private readonly root = h('div', 'g-menu');
  private readonly sheet = document.createElement('dialog');
  private gpsTimer = 0;

  constructor(private readonly ctx: MenuContext) {
    const head = h('header');
    head.append(h('h1', '', 'Pellon pelit'), h('p', '', 'Lähde ulos, nosta puhelin ja katso mitä pellolla on. Tai jää sisään: pelit syntyvät pöydällesi ja huoneesi seiniin.'));
    const list = h('div', 'g-cards');
    for (const g of GAMES) list.append(this.card(g, () => this.openSheet(g)));
    const indoor = h('div', 'g-cards');
    indoor.append(this.card(ROOM_INFO, () => void this.openRoomSheet()));
    const table = h('div', 'g-cards');
    for (const g of TABLE_GAMES) table.append(this.card(g, () => void this.openTableSheet(g)));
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
    this.root.append(head, h('h2', '', 'Pöydällä'), table, h('h2', '', 'Koko huoneessa'), indoor, h('h2', '', 'Ulkona'), list, old);
    this.sheet.className = 'g-sheet';
    this.sheet.addEventListener('close', () => clearInterval(this.gpsTimer));
    document.body.append(this.root, this.sheet);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  private card(g: { id: string; title: string; tagline: string; accent: string }, open: () => void): HTMLElement {
    const b = h('button', 'g-card');
    b.dataset.id = g.id;
    b.style.setProperty('--accent', g.accent);
    b.style.backgroundImage = `url(games/${g.id}.webp)`;
    b.append(h('b', '', g.title), h('span', '', g.tagline));
    b.addEventListener('click', open);
    this.showBest(b);
    return b;
  }
  private showBest(card: HTMLElement): void {
    const best = localStorage.getItem(`ennatys-${card.dataset.id}`);
    card.querySelector('i')?.remove();
    if (best) card.append(h('i', '', `Ennätys ${best}`));
  }

  show(): void {
    this.root.querySelectorAll<HTMLElement>('.g-card').forEach((c) => this.showBest(c));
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

  /** Huonepelin aloitus: seinien tunnistus, jos puhelin tukee sitä, muuten kulmat merkitään itse. */
  async openRoomSheet(error = ''): Promise<void> {
    const s = this.sheet;
    clearInterval(this.gpsTimer);
    s.style.setProperty('--accent', ROOM_INFO.accent);
    const how = h('ol');
    ROOM_INFO.how.forEach((t) => how.append(h('li', '', t)));
    const status = h('p', 'g-gps', 'Tarkistetaan, tukeeko puhelin huoneen tunnistusta…');
    const auto = h('button', '', 'Tunnista huone') as HTMLButtonElement;
    const manual = h('button', 'secondary', 'Merkitse kulmat itse') as HTMLButtonElement;
    const close = h('button', 'g-round g-close', '✕');
    close.addEventListener('click', () => s.close());
    auto.disabled = manual.disabled = true;
    const row = h('div', 'buttons');
    row.append(manual, auto);
    const note = h('p', 'g-note', 'Raivaa lattialle tilaa. Muuri voi peittää huonekaluja, joten liiku rauhallisesti.');
    const tick = h('input') as HTMLInputElement;
    tick.type = 'checkbox';
    tick.checked = localStorage.getItem(HANDS_KEY) === '1';
    const hands = h('label', 'g-check');
    const text = h('span', '', 'Käsiohjaus ja lasitila');
    text.append(h('small', '', 'Kokeilu: tähtää kädellä kameran edessä ja ammu nipistämällä. Lataa kerran noin 11 Mt.'));
    hands.append(tick, text);
    s.replaceChildren(close, h('h2', '', ROOM_INFO.title), how, ...(error ? [h('p', 'g-error', error)] : []), status, hands, row, note);
    if (!s.open) s.showModal();
    // Koodi ladataan etukäteen, koska AR pitää käynnistää heti napin painalluksesta.
    const room = await import('../room');
    const ok = await room.xrSupported();
    status.textContent = ok
      ? 'Puhelimesi tukee huoneen tunnistusta. Voit kävellä huoneessa pelin aikana.'
      : 'Tämä laite tai selain ei tue huoneen tunnistusta. Androidin Chromessa se toimii. Voit silti merkitä kulmat itse ja pelata paikallasi seisten.';
    auto.hidden = !ok;
    auto.disabled = manual.disabled = false;
    if (!ok) manual.className = '';
    const android = /Android/i.test(navigator.userAgent);
    if (android && (isSamsungBrowser() || error)) {
      // Samsungin selaimessa AR jää mustaksi, joten tarjotaan ensin Chromea.
      const chrome = h('button', '', 'Avaa Chromessa');
      chrome.addEventListener('click', () => (location.href = chromeLink()));
      row.append(chrome);
      if (isSamsungBrowser()) {
        auto.hidden = true;
        manual.className = 'secondary';
        status.textContent = 'Tämä sivu on auki Samsungin selaimessa, jossa huoneen tunnistus voi jäädä mustaksi. Avaa peli Chromessa.';
      }
    }
    // Käden tunnistus latautuu valmiiksi huoneen mittauksen aikana.
    const preload = () => tick.checked && void room.loadHands().catch(() => {});
    tick.addEventListener('change', () => {
      localStorage.setItem(HANDS_KEY, tick.checked ? '1' : '0');
      preload();
    });
    preload();
    const run = async (mode: 'xr' | 'gyro') => {
      const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      if (mode === 'gyro') void DOE.requestPermission?.().catch(() => {});
      const game = room.playRoom(this.ctx.orientation, mode, tick.checked);
      s.close();
      this.hide();
      this.ctx.onBusy(true);
      let failed = '';
      try {
        await game;
      } catch (e) {
        console.error(e);
        failed = `Huoneen tunnistus ei käynnistynyt (${(e as Error).message}). Avaa peli Chromessa tai merkitse kulmat itse.`;
      } finally {
        this.ctx.onBusy(false);
        this.show();
      }
      if (failed) void this.openRoomSheet(failed);
    };
    auto.addEventListener('click', () => void run('xr'));
    manual.addEventListener('click', () => void run('gyro'));
  }

  /** Pöytäpelin aloitus: pöytä tunnistetaan, tai lauta asetetaan käsin paikallaan istuen. */
  async openTableSheet(g: TableInfo, error = ''): Promise<void> {
    const s = this.sheet;
    clearInterval(this.gpsTimer);
    s.style.setProperty('--accent', g.accent);
    const how = h('ol');
    g.how.forEach((t) => how.append(h('li', '', t)));
    const status = h('p', 'g-gps', 'Tarkistetaan, tukeeko puhelin pöydän tunnistusta…');
    const auto = h('button', '', 'Etsi pöytä') as HTMLButtonElement;
    const manual = h('button', 'secondary', 'Ilman tunnistusta') as HTMLButtonElement;
    const close = h('button', 'g-round g-close', '✕');
    close.addEventListener('click', () => s.close());
    auto.disabled = manual.disabled = true;
    const row = h('div', 'buttons');
    row.append(manual, auto);
    s.replaceChildren(close, h('h2', '', g.title), how, ...(error ? [h('p', 'g-error', error)] : []), status, row, h('p', 'g-note', 'Tyhjennä pöydältä noin 60 × 60 cm. Kuviollinen tai puinen pinta löytyy helpommin kuin valkoinen tai lasinen.'));
    if (!s.open) s.showModal();
    // Koodi ladataan etukäteen, koska AR pitää käynnistää heti napin painalluksesta.
    void g.load().catch(() => {});
    const table = await import('../table');
    const ok = await table.xrSupported();
    // Tietokoneella ilman AR:ää peli käyttää mallipöytää.
    const phone = /Android|iPhone|iPad/i.test(navigator.userAgent);
    status.textContent = ok
      ? 'Puhelimesi tukee pöydän tunnistusta. Voit kiertää pöytää pelin aikana.'
      : phone
        ? 'Tämä laite tai selain ei tue pöydän tunnistusta. Androidin Chromessa se toimii. Voit silti pelata paikallasi istuen.'
        : 'Tietokoneella peli aukeaa mallipöydälle. Hiiren oikea nappi kiertää kuvaa, rulla lähentää.';
    if (!ok && !phone) manual.textContent = 'Pelaa mallipöydällä';
    auto.hidden = !ok;
    auto.disabled = manual.disabled = false;
    if (!ok) manual.className = '';
    if (/Android/i.test(navigator.userAgent) && (isSamsungBrowser() || error)) {
      const chrome = h('button', '', 'Avaa Chromessa');
      chrome.addEventListener('click', () => (location.href = chromeLink(location.href, 'poyta', g.id)));
      row.append(chrome);
      if (isSamsungBrowser()) {
        auto.hidden = true;
        manual.className = 'secondary';
        status.textContent = 'Tämä sivu on auki Samsungin selaimessa, jossa AR voi jäädä mustaksi. Avaa peli Chromessa.';
      }
    }
    const run = async (mode: 'xr' | 'gyro') => {
      const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      if (mode === 'gyro') void DOE.requestPermission?.().catch(() => {});
      const game = table.playTable(g, this.ctx.orientation, mode);
      s.close();
      this.hide();
      this.ctx.onBusy(true);
      let failed = '';
      try {
        await game;
      } catch (e) {
        console.error(e);
        failed = `Peli ei käynnistynyt (${(e as Error).message}). Avaa peli Chromessa tai kokeile ilman tunnistusta.`;
      } finally {
        this.ctx.onBusy(false);
        this.show();
      }
      if (failed) void this.openTableSheet(g, failed);
    };
    auto.addEventListener('click', () => void run('xr'));
    manual.addEventListener('click', () => void run('gyro'));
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
