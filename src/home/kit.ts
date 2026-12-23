import type { Orchestra } from './engine/audio';
import { TUNES } from './engine/audio';
import { MOODS, type Stage } from './engine/stage';
import { type Ui, h, icon, pic, stars } from './engine/ui';
import type { RaidHost } from './raid/host';
import { inviteUrl } from './raid/secret';
import type { Home } from './scan/home';
import { missing, prizeName, tierOf } from './prizes';
import type { Trophies } from './trophies';

export interface Level {
  name: string;
  goal: string;
}
export interface Outcome {
  won: boolean;
  stars: number;
  title: string;
  text: string;
  rows?: [string, string][];
  /** Pisteet: ks. points(). */
  score?: number;
  hero?: string;
}
/** Kaikkien pelien pisteet samalla asteikolla: voitto 1000 ja suorituksesta (k 0–1) päälle, tappiosta alle 1000. */
export const points = (won: boolean, k: number): number => (won ? 1000 : 0) + Math.round(Math.min(1, Math.max(0, k)) * 99) * 10;
const num = (n: number): string => n.toLocaleString('fi-FI');
/** Käynnissä oleva peli. */
export interface Run {
  update(dt: number): void;
  dispose(): void;
}
export interface Ctx {
  st: Stage;
  ui: Ui;
  snd: Orchestra;
  home: Home;
  /** Kaksi pelaajaa samalla puhelimella. */
  duo: boolean;
  /** Helpotus 0–0,6: huoneet ovat erilaisia, joten taso helpottuu, kun sille on hävitty monta kertaa peräkkäin. */
  ease: number;
  /** Kaverin hyökkäys toiselta puhelimelta. */
  raid?: RaidHost;
  /** Peli päättyi. */
  end(o: Outcome): void;
}
export interface GameDef {
  id: string;
  title: string;
  tagline: string;
  accent: string;
  /** Tuloskortin hahmo ja kansikuva public/home/cards/<id>.webp. */
  hero: string;
  tune: string;
  how: { pic?: string; icon?: string; text: string }[];
  levels: Level[];
  /** Kaksinpelin nimi, jos peliä voi pelata kahdestaan samalla puhelimella. */
  duo?: string;
  /** Napin teksti, jos kaveri voi pelata toista puolta omalta puhelimeltaan. */
  net?: string;
  start(c: Ctx, level: number): Run;
}

interface Save {
  stars: number[];
  best: number[];
  /** Tappiot peräkkäin joka tasolla. */
  lost?: number[];
  seen?: boolean;
  /** 2 = pisteet yhteisellä asteikolla. */
  v?: number;
}
const KEY = (id: string) => `koti-${id}`;
export function load(id: string): Save {
  try {
    const s = JSON.parse(localStorage.getItem(KEY(id)) ?? '') as Save;
    if (Array.isArray(s.stars) && Array.isArray(s.best)) return s.v === 2 ? s : { ...s, best: [], v: 2 };
  } catch {
    /* ei vielä pelattu */
  }
  return { stars: [], best: [], v: 2 };
}
const EASE = 0.15;
const easing = (id: string, level: number): number => Math.min(0.6, (load(id).lost?.[level] ?? 0) * EASE);
const store = (id: string, s: Save) => localStorage.setItem(KEY(id), JSON.stringify(s));
export const total = (id: string): number => load(id).stars.reduce((a, b) => a + (b || 0), 0);

/** Haaste: kaksi pelaajaa yrittää samaa tasoa vuorotellen samalla puhelimella. */
interface Dare {
  best: [number, number];
  turn: 0 | 1;
  /** Kummallekin sama helpotus kuin ensimmäisellä yrityksellä. */
  ease: number;
}
const WHO = ['Pelaaja 1', 'Pelaaja 2'];

export interface Choice {
  level: number;
  duo: boolean;
  net?: boolean;
}
/** Odottaa valintaa; sulkeutuminen (null) voittaa aina. */
type Pick<T> = (v: T) => void;
const choose = <T>(build: (pick: Pick<T>) => void, closed: Promise<null>): Promise<T | null> => Promise.race([new Promise<T>(build), closed]);

export class Shell {
  private paused = false;
  /** Avaa taukovalikon. Käytössä vain kesken pelin. */
  halt: (() => void) | null = null;
  private dare: Dare | null = null;
  constructor(
    readonly st: Stage,
    readonly ui: Ui,
    readonly snd: Orchestra,
    readonly closed: Promise<null>,
  ) {
    ui.onTap = () => snd.sfx('tap');
  }

  private btn(text: string, cls: string, f: () => void, ic = ''): HTMLButtonElement {
    const b = this.ui.button(`hk-btn${cls ? '.' + cls : ''}${text ? '' : '.bare'}`, ic ? icon(ic) : null, text);
    b.addEventListener('click', f);
    if (!text) b.setAttribute('aria-label', ic === 'help' ? 'Näin pelaat' : ic === 'again' ? 'Vaihda koodi' : 'Takaisin');
    return b;
  }

  /** Pelivalikko. rooms: mallihuoneen vaihto, kun AR:ää ei ole. */
  hub(games: GameDef[], extra: { label: string; icon: string; id: string; hot?: boolean }[]): Promise<string | null> {
    const { ui } = this;
    ui.accent('#e0452f');
    this.snd.play(TUNES.hub);
    this.snd.heat = 0.3;
    return choose<string>((pick) => {
      const cards = games.map((g, i) => {
        const n = total(g.id);
        const b = ui.button('hk-game', this.card(g), h('b', g.title), h('span', g.tagline), n ? h('i', icon('star'), String(n)) : null);
        b.style.setProperty('--accent', g.accent);
        b.style.animationDelay = `${i * 45}ms`;
        b.addEventListener('click', () => pick(g.id));
        return b;
      });
      const all = games.reduce((s, g) => s + total(g.id), 0);
      const row = h('div.hk-row', ...extra.map((x) => this.btn(x.label, x.hot ? 'small.hot' : 'soft.small', () => pick(x.id), x.icon)));
      ui.show(h('h1.hk-logo', 'Neljän seinän ', h('br'), 'sisällä', h('small', all ? `Tähtiä ${all} / ${games.reduce((s, g) => s + g.levels.length * 3, 0)}` : 'Kuusi strategiapeliä, joiden kenttä on oma huoneesi')), h('div.hk-games', ...cards), row);
    }, this.closed);
  }
  /** Palkintohylly: valikko väistyy, ja palkinnot seisovat huoneen omilla pinnoilla. */
  async shelf(t: Trophies, games: GameDef[]): Promise<true | null> {
    const { ui, st, snd } = this;
    ui.hide();
    ui.clear();
    st.setMood(MOODS.show);
    t.show(ui, snd);
    ui.chip('tahdet', 'star', `${games.reduce((s, g) => s + total(g.id), 0)} / ${games.reduce((s, g) => s + g.levels.length * 3, 0)}`, { color: '#ffd75e' });
    const how = st.driver.visit ? 'Napauta patsasta!' : 'Kävele katsomaan ja napauta patsasta!';
    ui.say(t.won ? `Palkintosi seisovat huoneesi omilla pinnoilla. ${how}` : `Nämä patsaat odottavat tähtiäsi. Ne muuttuvat pronssiksi, hopeaksi ja kullaksi. ${how}`, 8, 'kruunu');
    st.driver.visit?.(t.mid, t.list[0]?.at.yaw ?? 0, innerWidth < innerHeight ? 1.75 : 1.2);
    try {
      return await choose<true>((pick) => {
        const back = () => pick(true);
        ui.corner('close', back);
        ui.dock.append(this.btn('Takaisin', 'soft.small', back, 'back'));
      }, this.closed);
    } finally {
      t.hide();
      ui.clear();
      st.setMood(MOODS.dusk);
    }
  }
  private card(g: GameDef): HTMLImageElement {
    const i = document.createElement('img');
    i.src = `${import.meta.env.BASE_URL}home/cards/${g.id}.webp`;
    i.alt = '';
    i.className = 'hk-pic';
    i.addEventListener('error', () => {
      i.src = pic(g.hero).src;
      i.style.objectFit = 'contain';
    }, { once: true });
    return i;
  }

  /** Tasovalikko. Paluuarvo: taso, −1 = takaisin; duo = kaksinpeli samalla puhelimella, net = kaveri toisella puhelimella. */
  levels(g: GameDef): Promise<Choice | null> {
    const { ui } = this;
    ui.accent(g.accent);
    const s = load(g.id);
    const quit = ui.closeBtn.onclick as (() => void) | null;
    const done = s.stars.filter((x) => x > 0).length;
    return choose<Choice>((pick) => {
      const next = g.levels.findIndex((_, i) => !s.stars[i]);
      const list = g.levels.map((l, i) => {
        // Yhden tason saa aina ohittaa, jos se tuntuu liian vaikealta.
        const open = i <= done + 1;
        const b = ui.button(`hk-level${open ? '' : '.locked'}${i === next ? '.next' : ''}`, h('b', String(i + 1)), h('span', l.name), open ? stars(s.stars[i] ?? 0) : icon('lock'), h('small', s.stars[i] && s.best[i] >= 100 ? h('em', num(s.best[i])) : null, l.goal));
        b.disabled = !open;
        b.addEventListener('click', () => pick({ level: i, duo: false }));
        return b;
      });
      const back = () => {
        ui.corner('close', quit);
        pick({ level: -1, duo: false });
      };
      ui.corner('close', back);
      const more = g.duo ?? g.net;
      const how = this.btn(more ? '' : 'Näin pelaat', 'soft.small', () => void this.how(g).then(() => {
        ui.corner('close', back);
        ui.show(panel);
      }), 'help');
      const panel = h(
        'div.hk-panel',
        h('div.hk-ribbon', g.title),
        this.goal(g),
        h('div.hk-levels', ...list),
        h('div.hk-row', this.btn(more ? '' : 'Takaisin', 'soft.small', back, 'back'), more ? this.btn(more, 'accent.small', () => pick({ level: 0, duo: true, net: !!g.net }), 'duo') : null, how),
      );
      ui.show(panel);
    }, this.closed);
  }

  /** Pelin seuraava palkinto: patsas, jonka metalli paranee tähdillä. */
  private goal(g: GameDef): HTMLElement {
    const n = total(g.id);
    const left = missing(n);
    const t = tierOf(n) + (left ? 1 : 0);
    return h(`div.hk-prize.m${t}`, pic(`patsas_${g.id}`), h('span', h('b', prizeName(g.id, t)), h('small', left ? `Palkinto ${left} tähden päässä` : 'Seisoo palkintohyllylläsi')));
  }

  /** Aula, jossa odotetaan toisen puhelimen pelaajaa. new = koodi vaihdetaan. */
  async lobby(g: GameDef, host: RaidHost): Promise<'go' | 'back' | 'new' | null> {
    const { ui } = this;
    // Ohjeet luetaan ennen odotusta, jotta kaveri ei joudu odottamaan lukijaa.
    if (!load(g.id).seen && !(await this.how(g))) return null;
    ui.accent(g.accent);
    const again = host.met;
    let tick = 0;
    try {
      return await choose<'go' | 'back' | 'new'>((pick) => {
        const back = () => pick('back');
        ui.corner('close', back);
        const wait = h('p.hk-wait', 'Yhdistetään…');
        const t0 = performance.now();
        tick = window.setInterval(() => {
          wait.textContent = !host.link.online ? (performance.now() - t0 > 12000 ? 'Yhteyttä ei saatu vielä. Tarkista verkko.' : 'Yhdistetään…') : again ? 'Odotetaan, että kaverisi on valmis…' : 'Odotetaan kaveria…';
        }, 400);
        const copy = this.btn('Kopioi linkki', 'soft.small', () => {
          const url = inviteUrl(host.code);
          navigator.clipboard.writeText(url).then(
            () => (copy.lastChild!.textContent = 'Kopioitu!'),
            () => (wait.textContent = url),
          );
        }, 'link');
        ui.show(
          h(
            'div.hk-panel',
            h('div.hk-ribbon', g.net ?? ''),
            h('p', 'Kaverisi näkee huoneesi nukkekotina omalla puhelimellaan ja murtaa reikiä sen seiniin. Pidä liesi palamassa kolme minuuttia!'),
            h('div.hk-code', ...host.code.split('').map((c) => h('b', c))),
            h('p.hk-fine', 'Kaveri avaa kutsulinkin tai valitsee pelivalikosta ”Hyökkää kaverin taloon” ja kirjoittaa koodin.'),
            wait,
            h('div.hk-row', this.btn('', 'soft.small', back, 'back'), copy, this.btn('', 'soft.small', () => pick('new'), 'again')),
          ),
        );
        void host.ready().then(() => pick('go'));
      }, this.closed);
    } finally {
      clearInterval(tick);
    }
  }

  /** Ohjekortti. */
  how(g: GameDef): Promise<true | null> {
    const s = load(g.id);
    s.seen = true;
    store(g.id, s);
    return choose<true>((pick) => {
      this.ui.corner('close', () => pick(true));
      this.ui.accent(g.accent);
      this.ui.show(
        h(
          'div.hk-panel',
          h('div.hk-ribbon', 'Näin pelaat'),
          h('div.hk-how', ...g.how.map((x) => h('div', x.pic ? pic(x.pic) : icon(x.icon ?? 'target'), h('span', x.text)))),
          h('div.hk-row', this.btn('Selvä!', '', () => pick(true))),
        ),
      );
    }, this.closed);
  }

  /** Puhelin vaihtaa kättä haasteessa. */
  private hand(g: GameDef, level: number, d: Dare): Promise<true | null> {
    return choose<true>((pick) => {
      this.ui.corner('close', () => pick(true));
      this.ui.accent(g.accent);
      this.ui.show(
        h(
          'div.hk-panel',
          pic(g.hero, 'hk-hero'),
          h('h2', `${WHO[d.turn]}, sinun vuorosi!`),
          h('p', `${WHO[1 - d.turn]} sai tasolla ”${g.levels[level].name}”`),
          h('div.hk-points', h('b', num(d.best[1 - d.turn])), 'pistettä'),
          h('p', 'Pystytkö parempaan?'),
          h('div.hk-row', this.btn('Pystyn!', '', () => pick(true), 'next')),
        ),
      );
    }, this.closed);
  }

  /** Pelaa yhden tason loppuun. dare = kaveri yrittää samaa tasoa. */
  async play(g: GameDef, level: number, duo: boolean, home: Home, raid?: RaidHost): Promise<'menu' | 'again' | 'next' | 'dare' | null> {
    const { ui, st, snd, dare } = this;
    if (!load(g.id).seen && !(await this.how(g))) return null;
    if (dare && !(await this.hand(g, level, dare))) return null;
    const ease = duo ? 0 : (dare?.ease ?? easing(g.id, level));
    ui.hide();
    ui.clear();
    ui.accent(g.accent);
    st.handler = {};
    st.speed = 1;
    snd.heat = 0.3;
    snd.play(TUNES[g.tune] ?? null);
    let over!: (o: Outcome) => void;
    const result = new Promise<Outcome>((res) => (over = res));
    const run = g.start({ st, ui, snd, home, duo, ease, raid, end: (o) => over(o) }, level);
    if (new URLSearchParams(location.search).has('manual')) Object.assign(window, { kotiRun: run });
    this.paused = false;
    let lost = 0;
    st.onFrame = (dt) => {
      // Paikannuksen katkos pysäyttää pelin, jottei pelaaja häviä sen takia.
      lost = st.driver.lost ? lost + dt : 0;
      const stop = this.paused || lost > 0.6;
      if (lost > 0.6) ui.say('Paikannus hukassa. Näytä puhelimelle huonetta, niin peli jatkuu.', 1);
      run.update(stop ? 0 : Math.min(dt, 0.066));
      ui.frame(st, dt);
    };
    const menu = new Promise<'menu' | 'again'>((res) => {
      const stop = () => {
        if (this.paused) return;
        this.paused = true;
        void this.pause(g).then((r) => {
          this.paused = false;
          if (r === 'go') {
            ui.hide();
            ui.corner('pause', stop);
          } else if (r) res(r);
        });
      };
      ui.corner('pause', stop);
      this.halt = stop;
    });
    const r = await Promise.race([result, menu, this.closed]);
    this.halt = null;
    ui.corner('close', null);
    if (r === null || typeof r === 'string') {
      if (r !== 'again') this.dare = null;
      st.onFrame = null;
      st.handler = {};
      run.dispose();
      ui.clear();
      st.fx.clear();
      return r;
    }
    // Loppuhetki jää elämään kortin taustalle.
    st.handler = {};
    st.onFrame = (dt) => {
      run.update(dt);
      ui.frame(st, dt);
    };
    snd.play(null);
    snd.sfx(r.won ? 'win' : 'lose');
    const score = duo ? 0 : (r.score ?? 0);
    const old = load(g.id).best[level] ?? 0;
    const tier = tierOf(total(g.id));
    if (!duo) {
      const s = load(g.id);
      s.best[level] = Math.max(old, score);
      for (let i = 0; i < level; i++) s.best[i] ??= 0;
      // Haasteessa pelaa välillä kaveri: hänen tappionsa ei helpota tasoa eikä voittonsa avaa uusia.
      if (!dare) {
        s.stars[level] = Math.max(s.stars[level] ?? 0, r.stars);
        for (let i = 0; i < level; i++) s.stars[i] ??= 0;
        (s.lost ??= [])[level] = r.won ? 0 : (s.lost[level] ?? 0) + 1;
        for (let i = 0; i < level; i++) s.lost[i] ??= 0;
      }
      store(g.id, s);
    }
    await new Promise((res) => setTimeout(res, 1300));
    ui.clear();
    if (dare) dare.best[dare.turn] = Math.max(dare.best[dare.turn], score);
    const out = dare ? await this.duel(g, dare, score) : await this.result(g, level, duo, r, score, old, tierOf(total(g.id)) > tier);
    if (out === 'dare') {
      if (dare) dare.turn = dare.best[0] === dare.best[1] ? (dare.turn ? 0 : 1) : dare.best[0] > dare.best[1] ? 1 : 0;
      else this.dare = { best: [score, 0], turn: 1, ease };
    } else this.dare = null;
    st.onFrame = null;
    run.dispose();
    ui.clear();
    st.fx.clear();
    ui.hide();
    return out;
  }

  private pause(g: GameDef): Promise<'go' | 'again' | 'menu' | null> {
    const { feel } = this.snd;
    const label = () => (feel.on ? 'Värinä päällä' : 'Värinä pois');
    const buzz = this.btn(label(), 'soft.small', () => {
      feel.toggle();
      buzz.lastChild!.textContent = label();
    }, 'buzz');
    return choose<'go' | 'again' | 'menu'>((pick) => {
      this.ui.corner('close', () => pick('go'));
      this.ui.show(
        h(
          'div.hk-panel',
          h('div.hk-ribbon', 'Tauko'),
          h('p', g.title),
          h('div.hk-levels', this.btn('Jatka', '', () => pick('go'), 'next'), this.btn('Aloita alusta', 'soft', () => pick('again'), 'again'), this.btn('Valikkoon', 'soft', () => pick('menu'), 'back')),
          feel.able ? h('div.hk-row', buzz) : null,
          h('p.hk-tech', this.st.tech),
        ),
      );
    }, this.closed);
  }

  /** Haasteen tilanne yhden vuoron jälkeen. */
  private duel(g: GameDef, d: Dare, score: number): Promise<'menu' | 'dare' | null> {
    const [a, b] = d.best;
    const lead = a === b ? -1 : a > b ? 0 : 1;
    // Häviöllä oleva yrittää seuraavaksi, tasatilanteessa vuoro vaihtuu.
    const next = lead < 0 ? 1 - d.turn : 1 - lead;
    return choose<'menu' | 'dare'>((pick) => {
      this.ui.corner('close', () => pick('menu'));
      this.ui.show(
        h(
          'div.hk-panel',
          pic(g.hero, 'hk-hero'),
          h('h2', lead < 0 ? 'Tasapeli!' : `${WHO[lead]} johtaa!`),
          h('p', lead === d.turn ? `${num(score)} pistettä riitti ohitukseen.` : lead < 0 ? 'Täsmälleen samat pisteet. Kumpi venyy vielä?' : `${num(score)} pistettä ei aivan riittänyt.`),
          h('div.hk-duel', ...d.best.map((n, i) => h(`div${i === lead ? '.top' : ''}`, h('span', WHO[i]), h('b', num(n)), i === lead ? icon('star') : null))),
          h('div.hk-row.big', this.btn(`${WHO[next]} yrittää`, '', () => pick('dare'), 'duo')),
          h('div.hk-row.two', this.btn('Valikkoon', 'soft.small', () => pick('menu'))),
        ),
      );
    }, this.closed);
  }

  private result(g: GameDef, level: number, duo: boolean, o: Outcome, score: number, old: number, prize: boolean): Promise<'menu' | 'again' | 'next' | 'dare' | null> {
    const more = !duo && o.won && level + 1 < g.levels.length;
    // Pisteet lasketaan näkyviin tähtien tahdissa.
    const sum = h('b', '0');
    const best = h('span.hk-best', score > old ? (old ? 'Uusi ennätys!' : '') : `Ennätys ${num(old)}`);
    if (score > old && old) best.classList.add('new');
    const t0 = performance.now() + 380;
    const count = () => {
      const k = Math.min(1, Math.max(0, (performance.now() - t0) / 900));
      sum.textContent = num(Math.round((score * (1 - (1 - k) ** 3)) / 10) * 10);
      if (k < 1 && !duo) setTimeout(count, 33);
      else sum.textContent = num(score);
    };
    count();
    return choose<'menu' | 'again' | 'next' | 'dare'>((pick) => {
      this.ui.corner('close', () => pick('menu'));
      const big = h('div.hk-bigstars', ...[0, 1, 2].map((i) => {
        const s = icon('star', i < o.stars ? 'on' : '');
        s.style.animationDelay = `${0.35 + i * 0.28}s`;
        if (i < o.stars) setTimeout(() => this.snd.sfx('star', 0.9, 1 + i * 0.12), 420 + i * 280);
        return s;
      }));
      this.ui.show(
        h(
          'div.hk-panel',
          pic(o.hero ?? g.hero, 'hk-hero'),
          h('h2', o.title),
          duo ? null : big,
          duo ? null : h('div.hk-points', sum, 'pistettä', best),
          h('p', o.text),
          o.rows?.length ? h('div.hk-table', ...o.rows.map(([a, b]) => h('div', a, h('b', b)))) : null,
          prize ? h(`div.hk-prize.new.m${tierOf(total(g.id))}`, pic(`patsas_${g.id}`), h('span', h('small', 'Uusi palkinto hyllyllesi'), h('b', prizeName(g.id, tierOf(total(g.id)))))) : null,
          duo || o.won ? null : h('p.hk-ease', 'Seuraava yritys on hieman helpompi.'),
          h('div.hk-row.big', more ? this.btn('Seuraava taso', '', () => pick('next'), 'next') : this.btn(duo ? 'Uusi erä' : 'Uudestaan', '', () => pick('again'), 'again')),
          h('div.hk-row.two', this.btn('Valikkoon', 'soft.small', () => pick('menu')), duo ? null : this.btn('Haasta kaveri', 'accent.small', () => pick('dare'), 'duo')),
        ),
      );
    }, this.closed);
  }

  /** Näyttämö rauhalliseksi valikon ajaksi. */
  rest(): void {
    this.st.setMood(MOODS.dusk);
    this.st.handler = {};
  }
}
