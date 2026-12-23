import type { P3 } from '../../room/geom';
import type { Stage } from './stage';

type Kids = (Node | string | null | undefined | false)[];
/** Lyhyt DOM-rakentaja: h('div.luokka', …). */
export function h<K extends keyof HTMLElementTagNameMap = 'div'>(spec: string, ...kids: Kids): HTMLElementTagNameMap[K] {
  const [tag, ...cls] = spec.split('.');
  const e = document.createElement(tag || 'div') as HTMLElementTagNameMap[K];
  if (cls.length) e.className = cls.join(' ');
  e.append(...kids.filter((k): k is Node | string => !!k));
  return e;
}

const SVG: Record<string, string> = {
  close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/>',
  pause: '<path d="M8 6v12M16 6v12" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>',
  sound: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M15 9a4 4 0 010 6M17.5 6.5a8 8 0 010 11" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
  mute: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  star: '<path d="M12 2.6l2.8 6 6.6.8-4.9 4.5 1.3 6.5L12 17.1l-5.8 3.3 1.3-6.5L2.6 9.4l6.6-.8z" fill="currentColor" stroke="var(--ink)" stroke-width="1.4" stroke-linejoin="round"/>',
  heart: '<path d="M12 20.5C5 15.5 2.8 12 2.8 8.6A4.7 4.7 0 0112 6.6a4.7 4.7 0 019.2 2c0 3.4-2.2 6.9-9.2 11.9z" fill="currentColor"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.6" fill="currentColor"/><path d="M8 10.5V8a4 4 0 018 0v2.5" stroke="currentColor" stroke-width="2.6" fill="none"/>',
  spark: '<path d="M12 1.8c1 5.6 3.6 8.6 9.4 10.2C15.6 13.6 13 16.6 12 22.2 11 16.6 8.4 13.6 2.6 12 8.4 10.4 11 7.4 12 1.8z" fill="currentColor"/>',
  tri: '<path d="M12 4.5L20.5 19H3.5z" fill="#ffe28a"/><circle cx="12" cy="4.6" r="2.7" fill="#fff"/><circle cx="20.3" cy="19" r="2.7" fill="#fff"/><circle cx="3.7" cy="19" r="2.7" fill="#fff"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5" stroke="currentColor" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  next: '<path d="M9.5 5.5L16 12l-6.5 6.5" stroke="currentColor" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  again: '<path d="M19 12a7 7 0 11-2.2-5.1" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M19.5 3v5h-5z" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12.5" r="8" stroke="currentColor" stroke-width="2.8" fill="none"/><path d="M12 8v5l3 2" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
  flag: '<path d="M6 21V4M6 4.6c4-2.4 7 2 12 0v8.6c-5 2-8-2.4-12 0" stroke="currentColor" stroke-width="2.4" fill="currentColor" stroke-linejoin="round" stroke-linecap="round"/>',
  duo: '<circle cx="8" cy="8" r="3.4" fill="currentColor"/><circle cx="16" cy="8" r="3.4" fill="currentColor"/><path d="M2.5 19c0-4 2.4-6 5.5-6s5.5 2 5.5 6zM13.8 13.4c.7-.3 1.4-.4 2.2-.4 3.1 0 5.5 2 5.5 6h-6" fill="currentColor"/>',
  eye: '<path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z" stroke="currentColor" stroke-width="2.4" fill="none"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  bolt: '<path d="M13.5 2L5 13.5h5.4L9.6 22 19 9.8h-5.7z" fill="currentColor"/>',
  shield: '<path d="M12 2.5l8 2.8v6c0 5-3.4 8.4-8 10.2-4.6-1.800-8-5.2-8-10.2v-6z" fill="currentColor"/>',
  flake: '<path d="M12 2v20M3.4 7l17.200 10M20.600 7L3.400 17M12 6l-2.500-2.500M12 6l2.500-2.500M12 18l-2.500 2.500M12 18l2.500 2.500" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  flower: '<g fill="currentColor"><circle cx="12" cy="6.500" r="3.600"/><circle cx="17.300" cy="10.400" r="3.600"/><circle cx="15.300" cy="16.600" r="3.600"/><circle cx="8.700" cy="16.600" r="3.600"/><circle cx="6.700" cy="10.400" r="3.600"/></g><circle cx="12" cy="12" r="2.700" fill="#ffd75e"/>',
  target: '<circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="2.600" fill="none"/><circle cx="12" cy="12" r="2.600" fill="currentColor"/>',
  link: '<path d="M10 14a4.200 4.200 0 006 0l3-3a4.200 4.200 0 00-6-6l-1.200 1.200M14 10a4.200 4.200 0 00-6 0l-3 3a4.200 4.200 0 006 6l1.200-1.200" stroke="currentColor" stroke-width="2.800" fill="none" stroke-linecap="round"/>',
  help: '<path d="M8.500 9a3.600 3.600 0 117 .9c-.6 1.700-3.400 2-3.400 4.300" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="12" cy="18.600" r="1.900" fill="currentColor"/>',
  cup: '<path d="M7 3.200h10v6.300a5 5 0 01-10 0z" fill="currentColor"/><path d="M7 5H3.700c0 3.500 1.200 5.300 3.900 5.600M17 5h3.300c0 3.500-1.200 5.300-3.900 5.600" stroke="currentColor" stroke-width="2.200" fill="none"/><path d="M12 14v4M8 20.600h8" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
  buzz: '<rect x="7.500" y="3" width="9" height="18" rx="2.400" fill="currentColor"/><path d="M4 8.500v7M20 8.500v7M1.300 10.500v3M22.700 10.500v3" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/>',
  room: '<path d="M4 20V9l8-5.500L20 9v11z" stroke="currentColor" stroke-width="2.600" fill="none" stroke-linejoin="round"/><path d="M10 20v-6h4v6" fill="currentColor"/>',
};
export type IconName = keyof typeof SVG;
export function icon(name: string, cls = ''): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `hk-i ${cls}`);
  s.setAttribute('fill', 'none');
  s.innerHTML = SVG[name] ?? '';
  return s;
}
/** Mallista piirretty kuvake. */
export function pic(name: string, cls = ''): HTMLImageElement {
  const i = document.createElement('img');
  i.src = `${import.meta.env.BASE_URL}home/icons/${name}.webp`;
  i.alt = '';
  i.draggable = false;
  i.className = `hk-pic ${cls}`;
  return i;
}

export const stars = (n: number, of = 3): HTMLElement => {
  const e = h('span.hk-stars');
  for (let i = 0; i < of; i++) e.append(icon('star', i < n ? 'on' : ''));
  return e;
};

export interface Tool {
  id: string;
  pic: string;
  name: string;
  /** Hinta; null = maksuton. */
  cost?: number | null;
  note?: string;
}
interface ToolEl {
  el: HTMLButtonElement;
  cost: HTMLElement;
  cool: HTMLElement;
}

/** Sisäpelien käyttöliittymä. Sama juuri on AR-istunnon näyttökerros. */
export class Ui {
  readonly root = h('div.hk');
  readonly closeBtn = this.button('hk-round.hk-close', icon('close'));
  readonly soundBtn = this.button('hk-round.hk-sound', icon('sound'));
  readonly stats = h('div.hk-stats');
  readonly dock = h('div.hk-dock');
  readonly extra = h('div.hk-extra');
  private readonly tip = h('div.hk-tip');
  private readonly banner = h('div.hk-banner');
  private readonly marks = h('div.hk-marks');
  private readonly glow = h('div.hk-glow');
  readonly screen = h('div.hk-screen');
  private readonly live = new Map<string, { el: HTMLElement; seen: boolean; html: string; w: number }>();
  private readonly chips = new Map<string, { el: HTMLElement; v: HTMLElement; bar?: HTMLElement; val: string }>();
  private readonly tools = new Map<string, ToolEl>();
  private pops: { el: HTMLElement; p: P3; t: number; w: number; x: number; y: number; lift: number }[] = [];
  /** Ruudun reunassa jo olevat nuolilaput: seuraava siirtyy niiden alle. */
  private edges: { el: HTMLElement; id: string; n: number; x: number; y: number }[] = [];
  private tipT = 0;
  /** Vapaa alue mittarien ja alareunan korttien välissä (px). */
  private top = 0;
  private low = innerHeight;
  private areaT = 0;
  private slip = 0;
  onTool: ((id: string) => void) | null = null;
  onTap: (() => void) | null = null;

  constructor() {
    this.root.append(this.marks, this.glow, this.stats, this.closeBtn, this.soundBtn, this.tip, this.banner, this.extra, this.dock, this.screen);
    this.screen.hidden = true;
    document.body.append(this.root);
    document.documentElement.classList.add('hk-on');
  }
  /** Vasemman yläkulman nappi: tauko pelin aikana, muualla sulkeminen. */
  corner(ic: 'close' | 'pause', f: (() => void) | null): void {
    if (this.closeBtn.dataset.ic !== ic) {
      this.closeBtn.dataset.ic = ic;
      this.closeBtn.replaceChildren(icon(ic));
      this.closeBtn.setAttribute('aria-label', ic === 'pause' ? 'Tauko' : 'Sulje');
    }
    this.closeBtn.onclick = f;
  }
  accent(c: string): void {
    this.root.style.setProperty('--accent', c);
  }
  /** Nappi, jonka painallus ei mene AR-istunnon läpi peliin. */
  button(cls: string, ...kids: Kids): HTMLButtonElement {
    const b = h<'button'>(`button.${cls}`, ...kids);
    b.type = 'button';
    b.addEventListener('beforexrselect', (e) => e.preventDefault());
    b.addEventListener('click', () => this.onTap?.());
    return b;
  }

  /** Ylärivin mittari: kuvake, luku ja halutessa palkki (0–1). */
  chip(id: string, ic: string, value: string | number, o: { color?: string; bar?: number; label?: string; hot?: boolean } = {}): void {
    let c = this.chips.get(id);
    if (!c) {
      const v = h('b');
      const el = h('div.hk-chip', ic.startsWith('@') ? pic(ic.slice(1)) : icon(ic), v, o.label ? h('small', o.label) : null);
      c = { el, v, val: '' };
      if (o.bar !== undefined) {
        c.bar = h('i');
        el.append(h('div.hk-meter', c.bar));
        el.classList.add('wide');
      }
      if (o.color) el.style.setProperty('--c', o.color);
      this.stats.append(el);
      this.chips.set(id, c);
    }
    const s = String(value);
    if (c.val !== s) {
      if (c.val) {
        c.el.classList.remove('bump');
        void c.el.offsetWidth;
        c.el.classList.add('bump');
      }
      c.v.textContent = c.val = s;
    }
    if (c.bar && o.bar !== undefined) c.bar.style.transform = `scaleX(${Math.max(0, Math.min(1, o.bar)).toFixed(3)})`;
    c.el.classList.toggle('hot', !!o.hot);
  }
  /** Köydenveto: kahden puolen osuudet (0–1) samassa palkissa, keskellä esimerkiksi aika. */
  versus(a: number, b: number, mid: string, o: { ca: string; cb: string; ia: string; ib: string; hot?: boolean; ta?: string; tb?: string }): void {
    if (!this.duel) {
      const v = { el: h('div.hk-versus'), a: h('i'), b: h('i'), ta: h('b'), tb: h('b'), m: h('span') };
      v.el.style.setProperty('--ca', o.ca);
      v.el.style.setProperty('--cb', o.cb);
      v.el.append(v.a, v.b, icon(o.ia), v.ta, v.m, v.tb, icon(o.ib));
      this.stats.append(v.el);
      this.duel = v;
    }
    const d = this.duel;
    d.a.style.width = `${(Math.max(0, Math.min(1, a)) * 100).toFixed(1)}%`;
    d.b.style.width = `${(Math.max(0, Math.min(1, b)) * 100).toFixed(1)}%`;
    d.ta.textContent = o.ta ?? `${Math.round(a * 100)}`;
    d.tb.textContent = o.tb ?? `${Math.round(b * 100)}`;
    d.m.textContent = mid;
    d.m.classList.toggle('hot', !!o.hot);
  }
  private duel: { el: HTMLElement; a: HTMLElement; b: HTMLElement; ta: HTMLElement; tb: HTMLElement; m: HTMLElement } | null = null;
  dropChip(id: string): void {
    this.chips.get(id)?.el.remove();
    this.chips.delete(id);
  }

  /** Alareunan kortit. */
  setTools(list: Tool[]): void {
    this.dock.replaceChildren();
    this.tools.clear();
    for (const t of list) {
      const cost = h('em');
      const cool = h('i.hk-cool');
      const el = this.button('hk-tool', pic(t.pic), h('span', t.name), cost, cool);
      if (t.cost != null) cost.append(icon('spark'), String(t.cost));
      else cost.hidden = true;
      el.addEventListener('click', () => this.onTool?.(t.id));
      this.dock.append(el);
      this.tools.set(t.id, { el, cost, cool });
    }
  }
  tool(id: string, o: { on?: boolean; can?: boolean; cost?: number | null; cool?: number; badge?: string }): void {
    const t = this.tools.get(id);
    if (!t) return;
    if (o.on !== undefined) t.el.classList.toggle('on', o.on);
    if (o.can !== undefined) t.el.classList.toggle('poor', !o.can);
    if (o.cool !== undefined) t.cool.style.transform = `scaleY(${Math.max(0, Math.min(1, o.cool)).toFixed(3)})`;
    if (o.cost !== undefined && o.cost !== null && t.cost.dataset.v !== String(o.cost)) {
      t.cost.dataset.v = String(o.cost);
      t.cost.hidden = false;
      t.cost.replaceChildren(icon('spark'), String(o.cost));
    }
    if (o.badge !== undefined && t.cost.dataset.v !== o.badge) {
      t.cost.dataset.v = o.badge;
      t.cost.hidden = !o.badge;
      t.cost.replaceChildren(o.badge);
    }
  }

  /** Ohjekupla. sec = 0 pitää sen näkyvissä. */
  say(text: string, sec = 4, who = ''): void {
    if (!text) {
      this.tip.classList.remove('on');
      this.tipT = 0;
      return;
    }
    this.tip.replaceChildren(...(who ? [pic(who)] : []), h('span', text));
    this.tip.classList.toggle('who', !!who);
    this.tip.classList.add('on');
    this.tipT = sec ? performance.now() + sec * 1000 : Infinity;
  }
  get saying(): string {
    return this.tipT > performance.now() ? (this.tip.textContent ?? '') : '';
  }
  title(big: string, small = '', tone = ''): void {
    this.banner.replaceChildren(h('b', big), small ? h('span', small) : '');
    this.banner.className = `hk-banner ${tone}`;
    void this.banner.offsetWidth;
    this.banner.classList.add('on');
  }
  flash(c: string): void {
    this.glow.style.setProperty('--g', c);
    this.glow.classList.remove('on');
    void this.glow.offsetWidth;
    this.glow.classList.add('on');
  }
  /** Reunojen sävy, joka pysyy (vaara, paljastuminen). 0 = pois. */
  edge(k: number, c = '#e0452f'): void {
    this.root.style.setProperty('--edge', k > 0.01 ? k.toFixed(2) : '0');
    if (k > 0.01) this.root.style.setProperty('--edgec', c);
  }

  /** Lappu huoneen pisteen kohdalla; katoaa, kun sitä ei enää pyydetä. */
  mark(st: Stage, key: string, p: P3, html: string, cls = '', edge = false): void {
    let m = this.live.get(key);
    if (!m) {
      m = { el: h('div.hk-mark'), seen: true, html: '', w: 0 };
      this.marks.append(m.el);
      this.live.set(key, m);
    }
    m.seen = true;
    const q = st.project(p);
    const W = innerWidth;
    const H = innerHeight;
    // Mittarien ja korttien alle jäävä lappu piilotetaan tai nostetaan niiden reunalle.
    const on = q && q.x > -20 && q.x < W + 20 && q.y > this.top && q.y < this.low;
    if (!on && !edge) {
      m.el.hidden = true;
      return;
    }
    m.el.hidden = false;
    const fresh = m.html !== html;
    if (fresh) m.el.innerHTML = m.html = html;
    const c = `hk-mark ${cls} ${on ? '' : 'off'}`;
    if (m.el.className !== c) m.el.className = c;
    // Puolikas leveys pitää lapun kokonaan ruudussa.
    if (fresh) m.w = m.el.offsetWidth / 2;
    let x = q?.x ?? 0;
    let y = on ? Math.min(this.low - 17, Math.max(this.top + 17, q.y)) : (q?.y ?? H * 0.4);
    if (!on) {
      // Ruudun ulkopuolella: nuoli reunaan sinne päin, mihin pitää kääntyä.
      const dx = p.x - st.eye.x;
      const dz = p.z - st.eye.z;
      const right = -st.gaze.z * dx + st.gaze.x * dz > 0;
      const below = q && q.x > 0 && q.x < W && q.y >= this.low;
      const above = q && q.x > 0 && q.x < W && q.y <= this.top;
      const dir = below ? 'down' : above ? 'up' : right ? 'right' : 'left';
      m.el.dataset.dir = dir;
      // Samanlaiset laput samalla sivulla yhdistyvät yhdeksi, jossa on lukumäärä.
      const id = below || above ? key : `${dir}/${cls}/${html}`;
      const twin = this.edges.find((e) => e.id === id);
      if (twin) {
        twin.n++;
        m.el.hidden = true;
        return;
      }
      x = below || above ? Math.min(W - m.w - 18, Math.max(m.w + 18, x)) : right ? W - 34 : 34;
      y = below ? this.low - 16 : above ? this.top + 18 : Math.min(H * 0.7, this.low - 24, Math.max(H * 0.25, this.top + 24, q ? y : H * 0.42));
      for (let i = 0; i < 6 && this.edges.some((e) => Math.abs(e.x - x) < 80 && Math.abs(e.y - y) < 34); i++) y += above ? 36 : below ? -36 : y > H * 0.55 ? -36 : 36;
      this.edges.push({ el: m.el, id, n: 1, x, y });
    }
    if (on) x = Math.min(W - m.w - 5, Math.max(m.w + 5, x));
    m.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
  }
  /** Ylös leijuva teksti huoneen pisteessä. */
  pop(p: P3, text: string, cls = ''): void {
    if (this.pops.length > 14) this.pops.shift()?.el.remove();
    const el = h(`div.hk-pop${cls ? '.' + cls : ''}`, text);
    this.marks.append(el);
    this.pops.push({ el, p: { ...p }, t: 0, w: el.offsetWidth / 2, x: 0, y: 0, lift: -1 });
  }

  /** Ruudun lopussa: vanhentuneet laput pois ja leijuvat tekstit eteenpäin. */
  frame(st: Stage, dt: number): void {
    const now = performance.now();
    if (now > this.areaT) {
      this.areaT = now + 250;
      // Mittarit voivat rivittyä kapealla ruudulla: ohjekupla väistää niiden alle.
      const stats = this.stats.getBoundingClientRect().bottom;
      this.slip = Math.max(0, Math.round(stats + 9 - (this.tip.offsetTop - this.slip)));
      this.tip.style.marginTop = this.slip ? `${this.slip}px` : '';
      const tip = this.tip.classList.contains('on') ? this.tip.getBoundingClientRect().bottom : 0;
      this.top = Math.max(8, stats, tip);
      const dock = this.dock.childElementCount ? this.dock.getBoundingClientRect().top : innerHeight;
      const extra = this.extra.childElementCount ? this.extra.getBoundingClientRect().top : innerHeight;
      this.low = Math.min(innerHeight - 8, dock || innerHeight, extra || innerHeight);
    }
    for (const [k, m] of this.live) {
      if (!m.seen) {
        m.el.remove();
        this.live.delete(k);
      }
      m.seen = false;
    }
    for (const e of this.edges) e.el.dataset.n = e.n > 1 ? ` ×${e.n}` : '';
    this.edges.length = 0;
    this.pops = this.pops.filter((p) => {
      p.t += dt;
      if (p.t > 1.1) {
        p.el.remove();
        return false;
      }
      const q = st.project({ x: p.p.x, y: p.p.y + p.t * 0.12, z: p.p.z });
      const x = q ? Math.min(innerWidth - p.w - 6, Math.max(p.w + 6, q.x)) : 0;
      p.el.hidden = !q || Math.abs(x - q.x) > p.w + 30;
      if (q) {
        if (p.lift < 0) {
          // Uusi teksti nousee samassa paikassa jo olevien yläpuolelle.
          p.lift = 0;
          for (let i = 0; i < 4 && this.pops.some((o) => o !== p && o.lift >= 0 && !o.el.hidden && Math.abs(o.x - x) < o.w + p.w && Math.abs(o.y - q.y + p.lift) < 24); i++) p.lift += 25;
        }
        p.x = x;
        p.y = q.y - p.lift;
        p.el.style.transform = `translate(${x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%) scale(${(p.t < 0.12 ? 0.5 + p.t * 5 : 1.1 - Math.min(0.1, (p.t - 0.12) * 0.5)).toFixed(2)})`;
      }
      p.el.style.opacity = String(Math.min(1, (1.1 - p.t) * 3));
      return true;
    });
    if (this.tipT && performance.now() > this.tipT) {
      this.tip.classList.remove('on');
      this.tipT = 0;
    }
  }

  /** Pelin aikaiset osat pois. */
  clear(): void {
    this.setTools([]);
    this.stats.replaceChildren();
    this.duel = null;
    this.chips.clear();
    this.extra.replaceChildren();
    for (const m of this.live.values()) m.el.remove();
    this.live.clear();
    for (const p of this.pops) p.el.remove();
    this.pops = [];
    this.say('');
    this.edge(0);
    this.onTool = null;
    this.banner.classList.remove('on');
  }
  /** Näyttää koko ruudun kortin. */
  show(...kids: Kids): void {
    this.screen.replaceChildren(...kids.filter((k): k is Node | string => !!k));
    this.screen.hidden = false;
    this.screen.scrollTop = 0;
    this.root.classList.add('menu');
  }
  hide(): void {
    this.screen.hidden = true;
    this.screen.replaceChildren();
    this.root.classList.remove('menu');
  }
  dispose(): void {
    this.root.remove();
    document.documentElement.classList.remove('hk-on');
  }
}
