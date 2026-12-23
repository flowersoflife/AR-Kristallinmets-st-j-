import { GAMES, type LaunchContext, playGame } from './index';
import type { GameInfo } from './stage';
import { chromeLink, isSamsungBrowser } from '../room/browser';
import { HOME_INFO, RAID_INFO } from '../home/info';
import { CODE_LENGTH, cleanCode, inviteUrl, myCode } from '../home/raid/secret';
import { ROOM_INFO } from '../room/info';
import { BOLT_INFO } from '../bolt/info';
import { newGameCode } from '../duel/rules';
import { TABLE_GAMES, type TableInfo } from '../table/info';

const HANDS_KEY = 'huonepeliKasi';
const TAGS_KEY = 'taikapallot.merkit';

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
    const home = h('div', 'g-cards');
    const big = this.card(HOME_INFO, () => void this.openHomeSheet());
    big.classList.add('wide');
    home.append(big);
    const table = h('div', 'g-cards');
    for (const g of TABLE_GAMES) table.append(this.card(g, () => void this.openTableSheet(g)));
    const versus = h('div', 'g-cards');
    const raid = this.card(RAID_INFO, () => this.openRaidSheet());
    raid.classList.add('wide');
    versus.append(raid, this.card(BOLT_INFO, () => this.openBoltSheet()));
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
    this.root.append(head, h('h2', '', 'Sisällä'), home, h('h2', '', 'Kavereita vastaan'), versus, h('h2', '', 'Pöydällä'), table, h('h2', '', 'Koko huoneessa'), indoor, h('h2', '', 'Ulkona'), list, old);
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

  /**
   * Sisäpelikokoelman aloitus: huone mitataan AR:llä tai pelataan mallihuoneessa. start = suoraan yhteen peliin,
   * net = suoraan odottamaan hyökkäävää kaveria.
   */
  async openHomeSheet(start = '', error = '', net = false): Promise<void> {
    const s = this.sheet;
    clearInterval(this.gpsTimer);
    s.style.setProperty('--accent', net ? RAID_INFO.accent : HOME_INFO.accent);
    const how = h('ol');
    (net ? RAID_INFO.defend : HOME_INFO.how).forEach((t) => how.append(h('li', '', t)));
    const status = h('p', 'g-gps', 'Ladataan pelejä…');
    const auto = h('button', '', 'Mittaa huone') as HTMLButtonElement;
    const model = h('button', 'secondary', 'Kokeile mallihuoneessa') as HTMLButtonElement;
    const close = h('button', 'g-round g-close', '✕');
    close.addEventListener('click', () => s.close());
    auto.disabled = model.disabled = true;
    const row = h('div', 'buttons');
    row.append(model, auto);
    const note = 'Raivaa lattialle hieman tilaa ja sytytä valot: puhelin näkee huoneen paremmin. Liiku rauhallisesti ja katso myös eteesi.';
    s.replaceChildren(close, h('h2', '', net ? 'Puolusta taloasi' : HOME_INFO.title), how, ...(error ? [h('p', 'g-error', error)] : []), ...(net ? [this.invite()] : []), status, row, h('p', 'g-note', net ? `Huoneen muoto lähtee kaverille salattuna, eikä kamerakuva lähde puhelimesta. ${note}` : note));
    if (!s.open) s.showModal();
    // Koodi ja mallit ladataan etukäteen, koska AR pitää käynnistää heti napin painalluksesta.
    let home: typeof import('../home');
    try {
      home = await import('../home');
      await home.preloadHome();
    } catch {
      status.textContent = 'Pelit eivät latautuneet. Tarkista verkkoyhteys ja avaa tämä uudelleen.';
      return;
    }
    const ok = await home.xrSupported();
    const phone = /Android|iPhone|iPad/i.test(navigator.userAgent);
    status.textContent = ok
      ? 'Puhelimesi tukee huoneen mittausta.'
      : phone
        ? 'Tämä laite tai selain ei tue huoneen mittausta. Androidin Chromessa se toimii. Voit silti pelata mallihuoneessa.'
        : 'Tietokoneella pelataan mallihuoneessa. Vedä hiirellä katsoaksesi ja kävele W, A, S ja D -näppäimillä.';
    auto.hidden = !ok;
    auto.disabled = model.disabled = false;
    if (!ok) model.className = '';
    if (/Android/i.test(navigator.userAgent) && (isSamsungBrowser() || error)) {
      const chrome = h('button', '', 'Avaa Chromessa');
      chrome.addEventListener('click', () => (location.href = net ? chromeLink(location.href, 'puolusta') : chromeLink(location.href, 'koti', start)));
      row.append(chrome);
      if (isSamsungBrowser()) {
        auto.hidden = true;
        model.className = 'secondary';
        status.textContent = 'Tämä sivu on auki Samsungin selaimessa, jossa AR voi jäädä mustaksi. Avaa pelit Chromessa.';
      }
    }
    const run = async (mode: 'xr' | 'free') => {
      const game = home.playHome(mode, start || undefined, net);
      s.close();
      this.hide();
      this.ctx.onBusy(true);
      let failed = '';
      try {
        await game;
      } catch (e) {
        console.error(e);
        failed = `Peli ei käynnistynyt (${(e as Error).message}). Avaa peli Chromessa tai kokeile mallihuoneessa.`;
      } finally {
        this.ctx.onBusy(false);
        this.show();
      }
      if (failed) void this.openHomeSheet(start, failed, net);
    };
    auto.addEventListener('click', () => void run('xr'));
    model.addEventListener('click', () => void run('free'));
  }
  /** Oman talon koodi ja kutsun lähetys. Kutsu lähtee ennen AR:ää, koska jakovalikko voi sulkea AR-istunnon. */
  private invite(): HTMLElement {
    const box = h('div', 'g-invite');
    const code = myCode();
    const send = h('button', '', 'Lähetä kutsu');
    const said = h('small', '', 'Sama koodi toimii joka kerta. Kaveri voi avata kutsun heti ja odottaa sinua.');
    box.append(h('b', '', code), send, said);
    send.addEventListener('click', async () => {
      const url = inviteUrl(code);
      try {
        if (navigator.share) {
          await navigator.share({ title: RAID_INFO.title, text: 'Hyökkää talooni! Murra reikä huoneeni seinään ja sammuta kotiliesi.', url });
          said.textContent = 'Kutsu lähti. Aloita nyt alta.';
        } else {
          await navigator.clipboard.writeText(url);
          said.textContent = `Linkki kopioitu: ${url}`;
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') said.textContent = `Lähetä kaverille tämä linkki: ${url}`;
      }
    });
    return box;
  }

  /** Kaverin hyökkäys: hyökkääjä kirjoittaa kaverinsa koodin, puolustaja siirtyy oman huoneensa mittaukseen. */
  openRaidSheet(code = '', error = ''): void {
    const s = this.sheet;
    clearInterval(this.gpsTimer);
    s.style.setProperty('--accent', RAID_INFO.accent);
    const how = h('ol');
    RAID_INFO.how.forEach((t) => how.append(h('li', '', t)));
    const field = h('label', 'g-field', 'Kaverisi koodi');
    const input = h('input', 'g-code') as HTMLInputElement;
    input.value = cleanCode(code);
    input.placeholder = '_'.repeat(CODE_LENGTH);
    input.autocomplete = 'off';
    input.autocapitalize = 'characters';
    input.spellcheck = false;
    input.addEventListener('input', () => (input.value = cleanCode(input.value)));
    field.append(input);
    const fields = h('div', 'g-fields');
    fields.append(field);
    const note = h('p', 'g-note', 'Koodi on kaverisi kutsussa. Tämä puoli toimii kaikilla puhelimilla ja tietokoneella, eikä se käytä kameraa.');
    const defend = h('button', 'secondary', 'Puolusta omaa taloa');
    const go = h('button', '', 'Hyökkää') as HTMLButtonElement;
    const close = h('button', 'g-round g-close', '✕');
    close.addEventListener('click', () => s.close());
    const row = h('div', 'buttons');
    row.append(defend, go);
    s.replaceChildren(close, h('h2', '', RAID_INFO.title), how, ...(error ? [h('p', 'g-error', error)] : []), fields, row, note);
    if (!s.open) s.showModal();
    // Koodi ja mallit ladataan etukäteen, jotta äänet saavat alkaa heti napin painalluksesta.
    let home: typeof import('../home') | null = null;
    go.disabled = true;
    import('../home').then(
      (m) => {
        home = m;
        go.disabled = false;
        void m.preloadHome().catch(() => {});
      },
      () => (note.textContent = 'Peli ei latautunut. Tarkista verkkoyhteys ja avaa tämä uudelleen.'),
    );
    defend.addEventListener('click', () => void this.openHomeSheet('liesi', '', true));
    const run = async () => {
      if (!home) return;
      if (input.value.length !== CODE_LENGTH) {
        note.textContent = `Koodissa on ${CODE_LENGTH} kirjainta. Kaverisi näkee sen omassa pelissään.`;
        input.focus();
        return;
      }
      const wanted = input.value;
      const game = home.playRaid(wanted);
      s.close();
      this.hide();
      this.ctx.onBusy(true);
      let failed = '';
      try {
        await game;
      } catch (e) {
        console.error(e);
        failed = `Peli ei käynnistynyt: ${(e as Error).message}.`;
      } finally {
        this.ctx.onBusy(false);
        this.show();
      }
      if (failed) this.openRaidSheet(wanted, failed);
    };
    go.addEventListener('click', () => void run());
    input.addEventListener('keydown', (e) => e.key === 'Enter' && void run());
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

  /** Moninpelin aloitus: nimi, yhteinen koodi ja kutsulinkki. */
  openBoltSheet(code = '', error = '', tags = Number(localStorage.getItem(TAGS_KEY) ?? 0)): void {
    const s = this.sheet;
    clearInterval(this.gpsTimer);
    s.style.setProperty('--accent', BOLT_INFO.accent);
    const how = h('ol');
    BOLT_INFO.how.forEach((t) => how.append(h('li', '', t)));
    const field = (label: string, value: string, max: number) => {
      const l = h('label', 'g-field', label);
      const i = h('input') as HTMLInputElement;
      i.value = value;
      i.maxLength = max;
      i.autocomplete = 'off';
      l.append(i);
      return { l, i };
    };
    const name = field('Nimesi', localStorage.getItem('duelName') ?? '', 16);
    const room = field('Pelikoodi, sama kaikilla', code || newGameCode(), 8);
    room.i.autocapitalize = 'characters';
    const marks = h('label', 'g-field g-wide', 'Tarkennus tulostetuilla merkeillä');
    const pick = h('select') as HTMLSelectElement;
    for (const [v, t] of [['0', 'Ei merkkejä, pelkkä kamera'], ['1', 'Yksi merkki maassa'], ['2', 'Kaksi merkkiä 1–2 m välein (tarkin)']]) {
      const o = h('option', '', t) as HTMLOptionElement;
      o.value = v;
      pick.append(o);
    }
    pick.value = String(tags === 1 || tags === 2 ? tags : 0);
    const help = h('small', '');
    const print = h('a', '', 'Tulostettavat merkit (PDF)') as HTMLAnchorElement;
    print.href = 'merkit.pdf';
    print.target = '_blank';
    help.append('Kaikki valitsevat saman ja katsovat samoja merkkejä pelin alussa. ', print);
    marks.append(pick, help);
    pick.addEventListener('change', () => localStorage.setItem(TAGS_KEY, pick.value));
    const invite = h('button', 'secondary', 'Kutsu kaveri');
    const solo = h('button', 'secondary', 'Harjoittele');
    const play = h('button', '', 'Pelaa');
    const close = h('button', 'g-round g-close', '✕');
    const fields = h('div', 'g-fields');
    fields.append(name.l, room.l, marks);
    const looks = h('button', 'secondary g-wide', 'Muokkaa hahmoa') as HTMLButtonElement;
    looks.addEventListener('click', () => void bolt?.editAvatar());
    fields.append(looks);
    const row = h('div', 'buttons');
    row.append(invite, solo, play);
    const note = h('p', 'g-note', 'Kamerakuva ei lähde puhelimesta. Nimi ja sijainti kulkevat julkisen viestipalvelimen kautta, ja koodin tietävä voi nähdä ne. Pelatkaa paikassa, jossa voi liikkua turvallisesti.');
    close.addEventListener('click', () => s.close());
    const wanted = () => room.i.value.trim().toUpperCase();
    const valid = () => {
      const ok = /^[A-Z0-9]{3,8}$/.test(wanted());
      if (!ok) {
        note.textContent = 'Koodissa on 3–8 kirjainta tai numeroa, ilman ääkkösiä.';
        room.i.focus();
      }
      return ok;
    };
    invite.addEventListener('click', async () => {
      if (!valid()) return;
      const url = `${location.origin}${location.pathname}?pallot=${wanted()}${pick.value === '0' ? '' : `&merkit=${pick.value}`}`;
      try {
        if (navigator.share) await navigator.share({ title: BOLT_INFO.title, text: 'Tule taikapallosille', url });
        else {
          await navigator.clipboard.writeText(url);
          note.textContent = `Linkki kopioitu: ${url}`;
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') note.textContent = `Lähetä kaverille tämä linkki: ${url}`;
      }
    });
    const run = async (c: string | null) => {
      const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      void DOE.requestPermission?.().catch(() => {});
      const who = name.i.value.trim() || 'Velho';
      localStorage.setItem('duelName', who);
      s.close();
      this.hide();
      this.ctx.onBusy(true);
      let failed = '';
      try {
        await bolt!.playBolt(this.ctx, who, c, Number(pick.value) as 0 | 1 | 2);
      } catch (e) {
        console.error(e);
        failed = `Peli ei käynnistynyt: ${(e as Error).message}.${pick.value === '0' ? '' : ' Voit pelata myös ilman merkkejä.'}`;
      } finally {
        this.ctx.onBusy(false);
        this.show();
      }
      if (failed) this.openBoltSheet(wanted(), failed);
    };
    solo.addEventListener('click', () => void run(null));
    play.addEventListener('click', () => valid() && void run(wanted()));
    s.replaceChildren(close, h('h2', '', BOLT_INFO.title), how, ...(error ? [h('p', 'g-error', error)] : []), fields, row, note);
    if (!s.open) s.showModal();
    // Koodi ladataan etukäteen, koska AR pitää käynnistää heti napin painalluksesta. Samalla latautuu tunnistus.
    let bolt: typeof import('../bolt') | null = null;
    looks.disabled = (solo as HTMLButtonElement).disabled = (play as HTMLButtonElement).disabled = true;
    void import('../bolt').then(
      async (m) => {
        bolt = m;
        looks.disabled = (solo as HTMLButtonElement).disabled = (play as HTMLButtonElement).disabled = false;
        m.loadFinder().catch(() => {});
        if (!isSamsungBrowser() && (await m.xrSupported())) return;
        pick.value = '0';
        pick.disabled = true;
        help.textContent = 'Merkit toimivat Androidin Chromessa. Tällä laitteella pelataan pelkällä kameralla.';
      },
      () => (note.textContent = 'Peli ei latautunut. Tarkista verkkoyhteys ja avaa sivu uudelleen.'),
    );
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
