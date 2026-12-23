import * as THREE from 'three';
import type { Orchestra } from './engine/audio';
import { bursts, Fig } from './engine/fx';
import { Cat, Puppet, Rig } from './engine/puppet';
import type { Stage } from './engine/stage';
import { Look } from './engine/toys';
import type { Ui } from './engine/ui';
import { total } from './kit';
import { CROWN, PRIZES, nextGoal, prizeName, tierOf } from './prizes';
import type { Home } from './scan/home';
import { type Place, shelfPlaces } from './scan/row';

/** Jalustan mittayksikkö ja yläpinnan korkeus siinä. */
const SIZE = 0.165;
const TOP = 0.268 * SIZE;
/** Metallin tunnus varjostimelle: ei vielä, pronssi, hopea, kulta. */
const CAST = [0.05, 0.2, 0.5, 0.9];
const LIGHT = ['#7f8fd8', '#ff9a5a', '#cfe4ff', '#ffcf5a'];
/** Prisman oma valo metallin mukaan. */
const GEM = ['', '#ff5a1c', '#4aa8ff', '#ffa81c'];
const SEEN = 'koti-palkinnot';

const seenTiers = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(SEEN) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
};
const goldCount = (): number => PRIZES.filter((p) => p.id !== CROWN && tierOf(total(p.id)) === 3).length;
const tierNow = (id: string): number => (id === CROWN ? (goldCount() === PRIZES.length - 1 ? 3 : 0) : tierOf(total(id)));
/** Onko hyllylle tullut jotain, mitä pelaaja ei ole vielä käynyt katsomassa? */
export const freshPrizes = (): boolean => {
  const old = seenTiers();
  return PRIZES.some((p) => tierNow(p.id) > (old[p.id] ?? 0));
};

interface Statue {
  id: string;
  at: Place;
  base: Rig;
  body: Rig;
  /** Kohti katsojaa käännetyn patsaan oma lisäkulma. */
  turn: number;
  /** Siirto taaksepäin, jotta eteen ulottuva hahmo mahtuu jalustalle. */
  back: number;
  size: number;
  tier: number;
  /** Aiemmin nähty metalli, joka vaihtuu uuteen katselijan edessä. */
  old: number;
  /** Aika, jolloin uusi metalli paljastuu (s katselun alusta). */
  due: number;
  spin: number;
  pop: number;
}

/** Palkintopatsaat huoneen omilla pinnoilla: valikon taustalla ansaitut, katselutilassa kaikki. */
export class Trophies {
  readonly list: Statue[] = [];
  /** Rivin keskikohta. */
  readonly mid = new THREE.Vector3();
  private view: { ui: Ui; snd: Orchestra; t: number; focus: Statue | null; hold: number } | null = null;
  private t = 0;
  /** Onko yksikään patsas jo ansaittu? */
  get won(): boolean {
    return this.list.some((s) => s.tier > 0);
  }
  get viewing(): boolean {
    return !!this.view;
  }

  constructor(
    private readonly st: Stage,
    home: Home,
  ) {
    const places = shelfPlaces(home, PRIZES.length, 0.062, 0.144);
    PRIZES.forEach((p, i) => {
      const at = places[i];
      if (!at) return;
      const base = new Rig(st.toys, 'jalusta', 0xffffff, SIZE);
      base.pos.set(at.x, at.y, at.z);
      base.yaw = at.yaw;
      const { body, turn, size, back } = this.cast(p.id);
      const tier = tierNow(p.id);
      this.list.push({ id: p.id, at, base, body, turn, back, size, tier, old: tier, due: 0, spin: 0, pop: 1 });
    });
    const row = this.list.filter((s) => Math.abs(s.at.y - this.list[0].at.y) < 0.03);
    for (const s of row) this.mid.add(new THREE.Vector3(s.at.x, s.at.y + 0.14, s.at.z).divideScalar(row.length));
    for (const s of this.list) this.draw(s);
  }

  /** Patsaan malli asennossaan. */
  private cast(id: string): { body: Rig; turn: number; size: number; back: number } {
    const { toys } = this.st;
    if (id === 'liesi') {
      const p = new Puppet(toys, 'tonttu', '#c9c9c9', SIZE * 0.95);
      p.hold('bow', 'L', 1.05, new THREE.Euler(0.4, 0, 0), new THREE.Vector3(0, 0.02, 0.05), '#c9c9c9');
      p.play('shoot', 1);
      for (let i = 0; i < 11; i++) p.update(0.05);
      return { body: p, turn: 1.1, size: SIZE * 0.95, back: 0 };
    }
    if (id === 'hiiri') {
      const c = new Cat(toys, 'kissa', '#d8d8d8', SIZE * 1.02);
      c.mode = 'sit';
      for (let i = 0; i < 40; i++) c.update(0.06);
      return { body: c, turn: 0.5, size: SIZE * 1.02, back: SIZE * 0.07 };
    }
    const [model, size, turn] = (
      {
        hyllyt: ['mylly', 0.8, 0.35],
        kevat: ['kukka3', 0.95, 0.3],
        linna: ['heitin', 0.82, 0.8],
        valo: ['prisma', 1.5, 0.4],
        [CROWN]: ['kruunu', 1.05, 0],
      } as Record<string, [string, number, number]>
    )[id];
    const r = new Rig(toys, model, '#d0d0d0', size * SIZE);
    return { body: r, turn, size: size * SIZE, back: 0 };
  }

  /** Aloittaa katselun: kaikki patsaat näkyviin, laput päälle ja uudet metallit vuorotellen esiin. */
  show(ui: Ui, snd: Orchestra): void {
    const old = seenTiers();
    let due = 1.1;
    for (const s of this.list) {
      s.old = Math.min(s.tier, old[s.id] ?? 0);
      if (s.old < s.tier) {
        s.due = due;
        due += 0.75;
      }
    }
    localStorage.setItem(SEEN, JSON.stringify(Object.fromEntries(this.list.map((s) => [s.id, s.tier]))));
    this.view = { ui, snd, t: 0, focus: null, hold: 0 };
    this.st.handler = {
      tap: (e) => {
        let best: Statue | null = null;
        let near = 0.085;
        for (const s of this.list) {
          const p = new THREE.Vector3(s.at.x, s.at.y + 0.11, s.at.z);
          const d = Math.sqrt(e.ray.o.clone().sub(p).cross(e.ray.d).lengthSq());
          if (d < near) {
            near = d;
            best = s;
          }
        }
        if (!best || !this.view) return;
        this.view.focus = best;
        this.view.hold = 2.5;
        best.spin = 1;
        snd.sfx(best.tier ? 'star' : 'tick', 0.8);
        if (best.tier) bursts.magic(this.st.fx, { x: best.at.x, y: best.at.y + 0.14, z: best.at.z }, LIGHT[best.tier], 0.6);
      },
    };
  }
  hide(): void {
    if (!this.view) return;
    this.view = null;
    this.st.handler = {};
  }

  private draw(s: Statue): void {
    const tier = this.view ? s.old : s.tier;
    const on = tier > 0 || !!this.view;
    s.base.visible = s.body.visible = on;
    s.body.yaw = s.at.yaw + s.turn + (1 - (1 - s.spin) ** 2) * Math.PI * 2 * (s.spin > 0 ? 1 : 0);
    s.body.size = s.size * s.pop;
    const { body } = s;
    body.pos.set(s.at.x - Math.sin(body.yaw) * s.back, s.at.y + TOP, s.at.z - Math.cos(body.yaw) * s.back);
    if (s.id === 'hyllyt') body.joint('blades')!.rot.z = this.t * (tier ? 0.9 : 0);
    if (s.id === 'valo') {
      const g = body.joint('gem')!;
      g.rot.y = this.t * 0.8;
      g.move.y = 0.02 * Math.sin(this.t * 1.7);
    }
    if (s.id === CROWN) body.pos.y += 0.012 + 0.006 * Math.sin(this.t * 1.4);
    if (body instanceof Puppet) {
      body.face = body.yaw;
      body.update(0);
    } else body.write();
    s.base.write();
    if (!on) return;
    const { toys } = this.st;
    body.look(Look.Metal, CAST[tier]);
    const gem = s.id === 'valo' && tier ? body.joint('gem') : null;
    if (gem) {
      toys.look(gem.id, Look.Plain, 0);
      toys.tint(gem.id, GEM[tier]);
    }
    // Jalustan tähdet kertovat metallin myös kauempaa.
    s.base.joints.forEach((j) => {
      const n = j.name.startsWith('s') ? Number(j.name[1]) : 0;
      if (!n) toys.look(j.id, Look.Plain, 0);
      else {
        const lit = s.id === CROWN ? tier > 0 : tier >= n;
        toys.look(j.id, Look.Metal, lit ? CAST[3] : CAST[0]);
        toys.tint(j.id, '#ffffff');
      }
    });
  }

  update(dt: number): void {
    const { st, view } = this;
    this.t += dt;
    for (const s of this.list) {
      if (view && s.old < s.tier && view.t > s.due) {
        s.old = s.tier;
        s.pop = 1.35;
        s.spin = 1;
        const p = { x: s.at.x, y: s.at.y + 0.14, z: s.at.z };
        bursts.sparks(st.fx, p, 1.1, LIGHT[s.tier]);
        bursts.magic(st.fx, p, LIGHT[s.tier], 0.9);
        view.snd.sfx('upgrade');
        view.ui.pop({ ...p, y: p.y + 0.1 }, 'Uusi palkinto!', 'gold');
        view.focus = s;
        view.hold = 2;
      }
      s.spin = Math.max(0, s.spin - dt / 1.1);
      s.pop += (1 - s.pop) * (1 - Math.exp(-dt * 6));
      this.draw(s);
      // Satunnainen kimallus kertoo kiillotetusta metallista.
      if (s.body.visible && s.tier > 1 && Math.random() < dt * (s.tier - 1) * 0.35) {
        const a = Math.random() * 6.28;
        st.fx.burst({ n: 1, at: { x: s.at.x + Math.sin(a) * 0.035, y: s.at.y + 0.08 + Math.random() * 0.12, z: s.at.z + Math.cos(a) * 0.035 }, spread: 0, fig: Fig.Star, color: '#fff6d8', size: 0.03, grow: 0.1, life: 0.55, spin: 2 });
      }
    }
    const any = this.list.some((s) => s.body.visible);
    if (any) {
      const face = this.list[0].at.yaw;
      st.lamp({ x: this.mid.x + Math.sin(face) * 0.24, y: this.mid.y + 0.26, z: this.mid.z + Math.cos(face) * 0.24 }, '#ffd9a0', 0.8, view ? 0.95 : 0.6);
    }
    if (view) this.labels(dt);
  }

  /** Lappu sille patsaalle, jota katsotaan; nuoli ruudun reunaan, jos hylly ei ole näkyvissä. */
  private labels(dt: number): void {
    const v = this.view!;
    const { st } = this;
    v.t += dt;
    v.hold -= dt;
    const W = innerWidth;
    const H = innerHeight;
    let best: Statue | null = null;
    let near = Infinity;
    for (const s of this.list) {
      const q = st.project({ x: s.at.x, y: s.at.y + 0.12, z: s.at.z });
      if (!q || q.x < 10 || q.x > W - 10 || q.y < 60 || q.y > H - 60) continue;
      const d = Math.hypot(q.x - W / 2, (q.y - H * 0.5) * 0.5) - (s === v.focus ? (v.hold > 0 ? 999 : 12) : 0);
      if (d < near) {
        near = d;
        best = s;
      }
    }
    v.focus = best;
    if (!best) {
      v.ui.mark(st, 'hylly', this.mid, 'Palkinnot', 'gold', true);
      return;
    }
    const n = total(best.id);
    const goal = best.id === CROWN ? (best.tier ? 'koko huone on sinun' : `kun kaikki ovat kultaa: ${goldCount()}/${PRIZES.length - 1}`) : nextGoal(n) || `${n}/18 tähteä`;
    v.ui.mark(st, 'palkinto', { x: best.at.x, y: best.at.y + 0.25, z: best.at.z }, `<b>${prizeName(best.id, best.old)}</b><small>${goal}</small>`, `prize m${best.old}`);
  }

  dispose(): void {
    this.hide();
    for (const s of this.list) {
      s.base.remove();
      s.body.remove();
    }
    this.list.length = 0;
  }
}
