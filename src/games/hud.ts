import * as THREE from 'three';

export interface Result {
  title: string;
  text: string;
  /** 0–3 tähteä. */
  stars: number;
  score: number;
  /** Lisäsisältö, esim. valokuva-albumi. */
  extra?: HTMLElement;
}

const el = (cls: string, tag = 'div', text = ''): HTMLElement => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/** Pelien käyttöliittymä kameranäkymän päällä. */
export class Hud {
  readonly root = el('g-hud fade');
  readonly stats = el('g-stats');
  readonly reticle = el('g-reticle');
  readonly action = el('g-action', 'button') as HTMLButtonElement;
  readonly closeBtn = el('g-round g-close', 'button', '✕') as HTMLButtonElement;
  readonly soundBtn = el('g-round g-sound', 'button', '♪') as HTMLButtonElement;
  readonly map = document.createElement('canvas');
  private readonly msg = el('g-msg');
  private readonly banner = el('g-banner');
  private readonly flashEl = el('g-flash');
  private readonly marksEl = el('g-marks');
  private marks = new Map<string, { el: HTMLElement; seen: boolean }>();
  private titleUntil = 0;
  private msgUntil = 0;
  private base = '';
  private v = new THREE.Vector3();

  constructor(accent: string) {
    this.root.style.setProperty('--accent', accent);
    this.map.className = 'g-map';
    this.action.hidden = true;
    this.root.append(this.flashEl, this.marksEl, this.reticle, this.closeBtn, this.soundBtn, this.stats, this.msg, this.banner, this.map, this.action);
    document.body.append(this.root);
    // Ajastin eikä requestAnimationFrame: sivun oma ruutusilmukka on pysähdyksissä WebXR-istunnon aikana.
    setTimeout(() => this.root.classList.add('shown'), 30);
  }

  /** Nyt näkyvät tekstit niille, jotka piirtävät ne itse (lasitila). */
  get texts(): { title: string; line: string; stats: string } {
    const [b, s] = performance.now() < this.titleUntil ? [...this.banner.children].map((e) => e.textContent ?? '') : ['', ''];
    return { title: b, line: (!this.msg.hidden && this.msg.textContent) || s, stats: [...this.stats.querySelectorAll('span')].map((e) => [...e.childNodes].filter((n) => n.nodeName !== 'EM').map((n) => n.textContent).join('')).join('   ') };
  }
  /** Pysyvä ohjeteksti. */
  hint(text: string): void {
    this.base = text;
  }
  /** Hetkellinen viesti, joka menee ohjeen edelle. */
  toast(text: string, sec = 2.5): void {
    this.setMsg(text);
    this.msgUntil = performance.now() + sec * 1000;
  }
  private setMsg(t: string): void {
    if (this.msg.textContent !== t) this.msg.textContent = t;
    this.msg.hidden = !t;
  }

  /** Iso otsikko keskelle ruutua. */
  title(big: string, small = ''): void {
    this.titleUntil = performance.now() + 3600;
    this.banner.replaceChildren(el('', 'b', big), el('', 'span', small));
    this.banner.classList.remove('on');
    void this.banner.offsetWidth;
    this.banner.classList.add('on');
  }

  flash(color: string): void {
    this.flashEl.style.setProperty('--flash', color);
    this.flashEl.classList.remove('on');
    void this.flashEl.offsetWidth;
    this.flashEl.classList.add('on');
  }

  setStats(html: string): void {
    if (this.stats.innerHTML !== html) this.stats.innerHTML = html;
  }

  /**
   * Nimilappu maailman pisteen kohdalle. `edge`: jos kohde ei ole kuvassa, näytetään nuoli
   * ruudun reunassa sen suuntaan ('only' = pelkkä nuoli, ei lappua kuvan päällä). Lappu katoaa, kun sitä ei enää pyydetä.
   */
  mark(key: string, pos: THREE.Vector3, text: string, cam: THREE.PerspectiveCamera, edge: boolean | 'only' = false, color = ''): void {
    let m = this.marks.get(key);
    if (!m) {
      m = { el: el('g-mark'), seen: true };
      this.marksEl.append(m.el);
      this.marks.set(key, m);
    }
    this.v.copy(pos).applyMatrix4(cam.matrixWorldInverse);
    const behind = this.v.z > 0;
    const right = this.v.x > 0;
    this.v.applyMatrix4(cam.projectionMatrix);
    const on = !behind && Math.abs(this.v.x) < 0.95 && Math.abs(this.v.y) < 0.9;
    if (on ? edge === 'only' : !edge) return;
    m.seen = true;
    m.el.style.setProperty('--c', color || 'var(--accent)');
    let x = (this.v.x + 1) / 2;
    let y = (1 - this.v.y) / 2;
    if (!on) {
      if (behind || Math.abs(this.v.x) >= 0.95) {
        x = right ? 0.985 : 0.015;
        y = behind ? 0.45 : Math.min(0.7, Math.max(0.25, y));
        text = right ? `${text} ➜` : `⬅ ${text}`;
        m.el.style.transform = `translate(${x * 100}vw, ${y * 100}dvh) translate(${right ? -100 : 0}%, -50%)`;
      } else {
        const up = this.v.y > 0;
        text = up ? `▲ ${text}` : `▼ ${text}`;
        m.el.style.transform = `translate(${x * 100}vw, ${up ? 24 : 74}dvh) translate(-50%, -50%)`;
      }
    } else {
      m.el.style.transform = `translate(${x * 100}vw, ${y * 100}dvh) translate(-50%, -140%)`;
    }
    if (m.el.textContent !== text) m.el.textContent = text;
  }

  endFrame(): void {
    for (const m of this.marks.values()) {
      m.el.hidden = !m.seen;
      m.seen = false;
    }
    if (performance.now() > this.msgUntil) this.setMsg(this.base);
  }

  results(r: Result, best: number): Promise<'again' | 'menu'> {
    const card = el('g-result');
    card.append(el('g-stars', 'div', '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars)));
    card.append(el('', 'h2', r.title), el('', 'p', r.text));
    card.append(el('g-score', 'div', `${r.score}`), el('g-best', 'div', r.score > 0 && r.score >= best ? 'Uusi ennätys!' : `Ennätys ${best}`));
    if (r.extra) card.append(r.extra);
    const again = el('', 'button', 'Uudestaan');
    const menu = el('secondary', 'button', 'Muut pelit');
    const row = el('buttons');
    row.append(menu, again);
    card.append(row);
    this.root.classList.add('done');
    this.root.append(card);
    return new Promise((res) => {
      again.addEventListener('click', () => res('again'));
      menu.addEventListener('click', () => res('menu'));
    });
  }

  /** Poistaa lopputuloksen, jotta sama käyttöliittymä kelpaa uuteen kierrokseen. */
  reset(): void {
    this.root.classList.remove('done');
    this.root.querySelector('.g-result')?.remove();
  }

  dispose(): void {
    this.root.classList.remove('shown');
    setTimeout(() => this.root.remove(), 350);
  }
}
