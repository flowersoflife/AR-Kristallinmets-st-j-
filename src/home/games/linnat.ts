import type { Mat, Piece } from '../engine/yard';

/** Linnan piirustus. Mitat palan sivuina, etupuoli on +z. */
export interface Fort {
  pieces: Piece[];
  /** Puolikas leveys ja syvyys sekä korkeus. */
  hx: number;
  hz: number;
  h: number;
  gems: number;
}

const MODEL: Record<Mat, string> = { kivi: 'b_kivi', puu: 'b_puu', jaa: 'b_jaa', katto: 'b_katto', gem: 'kristalli' };

class Plan {
  readonly list: Piece[] = [];
  box(mat: Mat, x: number, y: number, z: number, w: number, h: number, d: number, model = MODEL[mat], turn = false): this {
    this.list.push({ mat, model, x, y, z, w, h, d, turn });
    return this;
  }
  /** Kuution kokoinen pala. */
  cube(mat: Mat, x: number, y: number, z: number): this {
    return this.box(mat, x, y, z, 1, 1, 1);
  }
  /** Kahden palan pituinen kivi; turn = pituus syvyyssuuntaan. */
  brick(mat: Mat, x: number, y: number, z: number, turn = false): this {
    return this.box(mat, x, y, z, 2, 1, 1, mat === 'kivi' ? 'b_kivi2' : MODEL[mat], turn);
  }
  plank(x: number, y: number, z: number, w: number, d = 1, turn = false): this {
    return this.box('puu', x, y, z, w, 0.5, d, 'b_puu', turn);
  }
  /** Pystytolppa: puinen palkki tai kivipilari. */
  post(x: number, y: number, z: number, h = 2, mat: Mat = 'puu'): this {
    return this.box(mat, x, y, z, 0.72, h, 0.72, mat === 'puu' ? 'b_palkki' : MODEL[mat]);
  }
  roof(x: number, y: number, z: number, s = 1.8): this {
    return this.box('katto', x, y, z, s, s * 0.8, s);
  }
  gem(x: number, y: number, z: number): this {
    return this.box('gem', x, y, z, 0.86, 0.94, 0.82);
  }
  /** Kerros: neljä tolppaa ja kansi. Kannen yläpinta on korkeudella y + h + 0,5. */
  storey(x: number, y: number, z: number, w: number, d: number, h = 2, mat: Mat = 'puu'): this {
    const [a, b] = [w / 2 - 0.45, d / 2 - 0.45];
    for (const i of [-1, 1]) for (const k of [-1, 1]) this.post(x + i * a, y, z + k * b, h, mat);
    return this.plank(x, y + h, z - d / 4, w, d / 2).plank(x, y + h, z + d / 4, w, d / 2);
  }
  done(): Fort {
    let hx = 0;
    let hz = 0;
    let h = 0;
    for (const p of this.list) {
      const [w, d] = p.turn ? [p.d, p.w] : [p.w, p.d];
      hx = Math.max(hx, Math.abs(p.x) + w / 2);
      hz = Math.max(hz, Math.abs(p.z) + d / 2);
      h = Math.max(h, p.y + p.h);
    }
    return { pieces: this.list, hx, hz, h, gems: this.list.filter((p) => p.mat === 'gem').length };
  }
}

export type FortId = 'kivilinna' | 'suurlinna' | 'mokki' | 'jaalinna' | 'tornit' | 'temppeli' | 'kuningas' | 'mokki2';

const castle = (p: Plan): void => {
  p.brick('kivi', -2, 0, 2.2).brick('kivi', 0, 0, 2.2).brick('kivi', 2, 0, 2.2);
  p.cube('kivi', -2.5, 1, 2.2).brick('kivi', -1, 1, 2.2).brick('kivi', 1, 1, 2.2).cube('kivi', 2.5, 1, 2.2);
  p.cube('kivi', -2.5, 2, 2.2).cube('kivi', 0, 2, 2.2).cube('kivi', 2.5, 2, 2.2);
  for (const s of [-1, 1]) for (const y of [0, 1]) p.brick('kivi', s * 2.5, y, 0.7, true).brick('kivi', s * 2.5, y, -1.3, true);
  p.cube('kivi', -2.5, 2, -0.3).cube('kivi', 2.5, 2, -0.3);
  p.storey(0, 0, -0.7, 3, 2.4, 2);
  p.gem(0, 0, -0.7);
  p.cube('kivi', -1, 2.5, -0.7).cube('kivi', 1, 2.5, -0.7).gem(0, 2.5, -0.7);
  p.plank(0, 3.5, -0.7, 3, 1.4).roof(0, 4, -0.7, 2.1);
  p.gem(1.2, 0, 1.15);
};

const BUILD: Record<FortId, (p: Plan) => void> = {
  // Pelaajan linna: vahva etumuuri, avoin takaa.
  kivilinna: castle,
  // Sama linna kulmatorneilla ja neljännellä kristallilla.
  suurlinna(p) {
    castle(p);
    for (const s of [-1, 1]) p.cube('kivi', s * 2.5, 2, -1.8).cube('kivi', s * 2.5, 3, -1.8).roof(s * 2.5, 4, -1.8, 1.5);
    p.gem(-1.2, 0, 1.15);
  },
  // Hiisien hatara maja.
  mokki(p) {
    p.storey(0, 0, 0, 4, 3, 2).gem(0, 0, 0);
    p.storey(0, 2.5, 0, 2.7, 2.2, 1.6).gem(0, 2.5, 0);
    p.roof(0, 4.6, 0, 2.5);
    p.brick('puu', -1.1, 0, 2.1).brick('puu', 1.1, 0, 2.1);
  },
  mokki2(p) {
    p.storey(0, 0, 0, 3.8, 2.8, 2).gem(-0.6, 0, 0);
    p.storey(0, 2.5, 0, 2.6, 2.2, 1.5, 'kivi').gem(0, 2.5, 0).roof(0, 4.5, 0, 2.4);
    p.brick('kivi', -1.1, 0, 2).brick('kivi', 1.1, 0, 2).cube('kivi', 0, 1, 2);
  },
  // Hallan linna: liukas ja hauras, mutta täynnä muureja.
  jaalinna(p) {
    p.brick('jaa', -2, 0, 2).brick('jaa', 0, 0, 2).brick('jaa', 2, 0, 2);
    p.cube('jaa', -2.5, 1, 2).brick('jaa', -1, 1, 2).brick('jaa', 1, 1, 2).cube('jaa', 2.5, 1, 2);
    p.cube('jaa', -2.5, 2, 2).cube('jaa', 0, 2, 2).cube('jaa', 2.5, 2, 2);
    for (const s of [-1, 1]) {
      for (const y of [0, 1]) p.brick('jaa', s * 2.5, y, 0.5, true).brick('jaa', s * 2.5, y, -1.5, true);
      p.cube('jaa', s * 2.5, 2, -1.5).cube('jaa', s * 2.5, 3, -1.5).roof(s * 2.5, 4, -1.5, 1.6);
      p.gem(s * 1.2, 0, 0.5);
    }
    p.cube('jaa', 0, 0, -1).cube('jaa', 0, 1, -1).gem(0, 2, -1);
  },
  // Kiipijän kaksoistornit ja silta.
  tornit(p) {
    for (const s of [-1, 1]) {
      p.storey(s * 2, 0, 0, 3, 2.6, 2);
      p.storey(s * 2.2, 2.5, 0, 2.2, 2.2, 1.8);
      p.brick('kivi', s * 2, 0, 2);
    }
    p.plank(0, 2.5, 0, 1.9, 1.4);
    p.gem(-2, 0, 0).gem(2.2, 2.5, 0).gem(0, 3, 0).gem(-2.2, 4.8, 0);
    p.roof(2.2, 4.8, 0, 2.1);
    p.cube('kivi', 2, 1, 2).cube('kivi', -2, 1, 2);
  },
  // Peikon kivitemppeli: pilarit kannattavat raskasta kattoa.
  temppeli(p) {
    for (const x of [-1.5, 1.5]) for (const z of [-1, 1]) p.box('kivi', x, 0, z, 3, 0.6, 2, 'b_kivi2');
    for (const x of [-2.3, 0, 2.3]) for (const z of [-1.4, 1.4]) p.box('kivi', x, 0.6, z, 0.85, 2.3, 0.85);
    for (const z of [-1.4, 1.4]) p.box('kivi', -1.42, 2.9, z, 2.8, 0.6, 1, 'b_kivi2').box('kivi', 1.42, 2.9, z, 2.8, 0.6, 1, 'b_kivi2');
    for (let i = -2; i <= 2; i++) p.plank(i * 1.05, 3.5, 0, 3.8, 1, true);
    p.gem(-1.2, 0.6, 0).gem(1.2, 0.6, 0).gem(0, 0.6, 0.2).gem(0, 4, 0);
    for (const x of [-1.1, 1.1]) for (const z of [-0.8, 0.8]) p.post(x, 4, z, 1.7, 'kivi');
    p.box('kivi', 0, 5.7, 0, 3, 0.55, 2.4, 'b_kivi2').roof(0, 6.25, 0, 2.3);
  },
  // Kuninkaan linna: kaksi tornia, keskuslinna ja muuri.
  kuningas(p) {
    for (const s of [-1, 1]) {
      p.storey(s * 3.3, 0, -0.2, 2.4, 2.4, 2, 'kivi');
      p.storey(s * 3.3, 2.5, -0.2, 2.2, 2.2, 1.7);
      p.roof(s * 3.3, 4.7, -0.2, 2.2);
    }
    p.gem(-3.3, 0, -0.2).gem(3.3, 2.5, -0.2);
    p.storey(0, 0, -0.6, 3.6, 2.8, 2.2, 'kivi').gem(0, 0, -0.6);
    p.storey(0, 2.7, -0.6, 3, 2.4, 1.8).gem(0, 2.7, -0.6);
    p.cube('kivi', -1, 5, -0.6).cube('kivi', 1, 5, -0.6).gem(0, 5, -0.6);
    p.plank(0, 6, -0.6, 3, 1.4).roof(0, 6.5, -0.6, 2.4);
    p.brick('kivi', -2, 0, 2.3).brick('kivi', 0, 0, 2.3).brick('kivi', 2, 0, 2.3);
    p.brick('kivi', -1, 1, 2.3).brick('kivi', 1, 1, 2.3).cube('kivi', -2.5, 1, 2.3).cube('kivi', 2.5, 1, 2.3);
    p.cube('kivi', -1.5, 2, 2.3).cube('kivi', 1.5, 2, 2.3);
  },
};

const made = new Map<FortId, Fort>();
export function fort(id: FortId): Fort {
  let f = made.get(id);
  if (!f) {
    const p = new Plan();
    BUILD[id](p);
    made.set(id, (f = p.done()));
  }
  return f;
}
