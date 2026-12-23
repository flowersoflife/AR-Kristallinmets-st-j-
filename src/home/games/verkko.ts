import type { P3 } from '../../room/geom';
import { CELL, type Home, type Platform } from '../scan/home';

/** Pelaajat: 1 = valo, 2 = kaamos. */
export type Owner = 1 | 2;
export interface Prism extends P3 {
  id: number;
  owner: Owner;
  /** Jalustan jatke (m): korkea prisma näkee huonekalujen yli. */
  lift: number;
  /** Valon kantama (m). */
  reach: number;
}
export interface Link {
  a: Prism;
  b: Prism;
  owner: Owner;
}
export interface Field {
  a: Prism;
  b: Prism;
  c: Prism;
  owner: Owner;
  cells: number[];
}
export interface Shade extends P3 {
  owner: Owner;
}
/** Paikka, johon prisman voi sytyttää. */
export interface Place extends P3 {
  platform?: Platform | null;
}
export interface Lost {
  to: Prism;
  /** Kohta, johon säde pysähtyy, ja syy. */
  at: P3;
  why: 'este' | 'risteys' | 'varjo';
}
export interface Move {
  owner: Owner;
  p: Prism;
  links: Prism[];
  lost: Lost[];
  fields: Field[];
  /** Uudet ruudut omalle alueelle. */
  gain: number;
  /** Vastustajalta pois lähtevät ruudut. */
  loss: number;
  taken: Prism[];
  gems: number;
  ok: boolean;
}
type Seg = { x: number; z: number };

/** Prisman jalokiven korkeus pinnasta. */
export const EYE = 0.135;
export const TALL = 0.5;
/** Varjopatsas katkaisee säteet tältä etäisyydeltä (m). */
export const SHADE = 0.4;
/** Kiteen arvo osuutena huoneesta. */
export const GEM = 0.04;
const NEAR = 0.2;

const side = (a: Seg, b: Seg, p: Seg): number => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
/** Leikkaavatko janat ylhäältä katsottuna (yhteinen päätepiste ei ole leikkaus). */
export function crosses(a: Seg, b: Seg, c: Seg, d: Seg): boolean {
  if (a === c || a === d || b === c || b === d) return false;
  const s1 = side(a, b, c);
  const s2 = side(a, b, d);
  const s3 = side(c, d, a);
  const s4 = side(c, d, b);
  return s1 * s2 < 0 && s3 * s4 < 0;
}
export function within(p: Seg, a: Seg, b: Seg, c: Seg): boolean {
  const [u, v, w] = [side(a, b, p), side(b, c, p), side(c, a, p)];
  return (u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0);
}
/** Pisteen etäisyys janasta ylhäältä katsottuna. */
export function away(p: Seg, a: Seg, b: Seg): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
}

/** Valon verkon säännöt: säteet, kentät, valtaukset ja pisteet ilman piirtoa. */
export class Board {
  prisms: Prism[] = [];
  links: Link[] = [];
  fields: Field[] = [];
  shades: Shade[] = [];
  /** Kenen valossa ruutu on: 0, 1 tai 2. */
  cover: Uint8Array;
  readonly total: number;
  private readonly room: Uint8Array;
  private next = 1;
  private readonly seen: Map<string, boolean>;
  /** Kantaman kerroin huoneen koon mukaan. */
  readonly k: number;

  constructor(
    readonly home: Home,
    readonly gems: P3[] = [],
    from?: Board,
  ) {
    const n = home.nx * home.nz;
    if (from) {
      this.room = from.room;
      this.total = from.total;
      this.k = from.k;
      this.seen = from.seen;
      this.prisms = [...from.prisms];
      this.links = [...from.links];
      this.fields = [...from.fields];
      this.shades = [...from.shades];
      this.cover = from.cover.slice();
      this.next = from.next;
      return;
    }
    this.seen = new Map();
    this.cover = new Uint8Array(n);
    this.room = new Uint8Array(n);
    let t = 0;
    for (let c = 0; c < n; c++) if (home.inside(home.at(c))) {
      this.room[c] = 1;
      t++;
    }
    this.total = Math.max(1, t);
    this.k = Math.max(0.75, Math.min(1.25, Math.sqrt((t * CELL * CELL) / 17)));
  }
  clone(): Board {
    return new Board(this.home, this.gems, this);
  }

  reachAt(y: number): number {
    return (1.6 + 0.85 * y) * this.k;
  }
  eye(p: { x: number; y: number; z: number; lift?: number }): P3 {
    return { x: p.x, y: p.y + EYE + (p.lift ?? 0), z: p.z };
  }
  /** Onko kahden prisman välissä huonekaluja. */
  private sees(a: Prism, b: Prism): boolean {
    const [p, q] = a.id < b.id ? [a, b] : [b, a];
    const key = `${p.x.toFixed(3)},${p.y.toFixed(2)},${p.z.toFixed(3)},${p.lift}|${q.x.toFixed(3)},${q.y.toFixed(2)},${q.z.toFixed(3)},${q.lift}`;
    let v = this.seen.get(key);
    if (v === undefined) this.seen.set(key, (v = this.home.los(this.eye(p), this.eye(q), 0.07)));
    return v;
  }
  private shadow(a: Seg, b: Seg, owner: Owner): boolean {
    return this.shades.some((s) => s.owner !== owner && away(s, a, b) < SHADE);
  }
  private linked(a: Prism, b: Prism): boolean {
    return this.links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
  }
  /** Ruudut, jotka jäävät kolmion sisään. */
  raster(a: Seg, b: Seg, c: Seg): number[] {
    const { home } = this;
    const { x0, z0 } = home.data;
    const out: number[] = [];
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x, c.x) - x0) / CELL));
    const i1 = Math.min(home.nx - 1, Math.ceil((Math.max(a.x, b.x, c.x) - x0) / CELL));
    const k0 = Math.max(0, Math.floor((Math.min(a.z, b.z, c.z) - z0) / CELL));
    const k1 = Math.min(home.nz - 1, Math.ceil((Math.max(a.z, b.z, c.z) - z0) / CELL));
    const p = { x: 0, z: 0 };
    for (let k = k0; k <= k1; k++)
      for (let i = i0; i <= i1; i++) {
        const q = i + k * home.nx;
        if (!this.room[q]) continue;
        p.x = x0 + (i + 0.5) * CELL;
        p.z = z0 + (k + 0.5) * CELL;
        if (within(p, a, b, c)) out.push(q);
      }
    return out;
  }

  /** Mitä tapahtuisi, jos prisma sytytettäisiin tähän. */
  plan(owner: Owner, at: P3, lift = 0): Move {
    const p: Prism = { id: this.next, owner, x: at.x, y: at.y, z: at.z, lift, reach: this.reachAt(at.y + EYE + lift) };
    const m: Move = { owner, p, links: [], lost: [], fields: [], gain: 0, loss: 0, taken: [], gems: 0, ok: true };
    const c = this.home.cell(at.x, at.z);
    const foe: Owner = owner === 1 ? 2 : 1;
    if (c < 0 || this.cover[c] === foe) m.ok = false;
    if (this.prisms.some((q) => Math.hypot(q.x - p.x, (q.y + q.lift - p.y - p.lift) * 0.5, q.z - p.z) < NEAR)) m.ok = false;
    const e = this.eye(p);
    const near = this.prisms
      .filter((q) => q.owner === owner)
      .map((q) => ({ q, d: Math.hypot(q.x - p.x, q.y + q.lift - p.y - p.lift, q.z - p.z) }))
      .filter(({ q, d }) => d <= Math.max(q.reach, p.reach))
      .sort((a, b) => a.d - b.d);
    for (const { q } of near) {
      const hit = this.links.find((l) => crosses(p, q, l.a, l.b));
      const f = this.eye(q);
      const mid = (t: number): P3 => ({ x: e.x + (f.x - e.x) * t, y: e.y + (f.y - e.y) * t, z: e.z + (f.z - e.z) * t });
      if (hit) {
        const s = side(hit.a, hit.b, p);
        m.lost.push({ to: q, at: mid(s / (s - side(hit.a, hit.b, q))), why: 'risteys' });
      } else if (this.shadow(p, q, owner)) {
        const s = this.shades.find((h) => h.owner !== owner && away(h, p, q) < SHADE)!;
        const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        m.lost.push({ to: q, at: mid(Math.max(0, Math.min(1, ((s.x - p.x) * (q.x - p.x) + (s.z - p.z) * (q.z - p.z)) / (l * l)))), why: 'varjo' });
      } else if (!this.sees(p, q)) {
        const dir = { x: f.x - e.x, y: f.y - e.y, z: f.z - e.z };
        const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
        const h = this.home.cast(e, { x: dir.x / l, y: dir.y / l, z: dir.z / l }, l);
        m.lost.push({ to: q, at: h ? h.point : mid(0.5), why: 'este' });
      } else m.links.push(q);
    }
    if (!m.ok) return m;
    const mark = new Set<number>();
    for (let i = 0; i < m.links.length; i++)
      for (let k = i + 1; k < m.links.length; k++) {
        const [a, b] = [m.links[i], m.links[k]];
        if (!this.linked(a, b)) continue;
        const cells = this.raster(p, a, b);
        if (cells.length < 6) continue;
        m.fields.push({ a: p, b: a, c: b, owner, cells });
        for (const q of cells) mark.add(q);
        for (const q of this.prisms) if (q.owner === foe && !m.taken.includes(q) && within(q, p, a, b)) m.taken.push(q);
      }
    for (const q of mark) {
      if (this.cover[q] !== owner) m.gain++;
      if (this.cover[q] === foe) m.loss++;
    }
    // Vangitun prisman kentät sammuvat myös kolmion ulkopuolelta.
    if (m.taken.length) {
      const gone = new Set<number>();
      for (const f of this.fields) if (m.taken.includes(f.a) || m.taken.includes(f.b) || m.taken.includes(f.c)) for (const q of f.cells) if (!mark.has(q)) gone.add(q);
      m.loss += gone.size;
    }
    m.gems = this.gems.filter((g) => {
      const q = this.home.cell(g.x, g.z);
      return mark.has(q) && this.cover[q] !== owner;
    }).length;
    return m;
  }
  /** Toteuttaa siirron. */
  play(m: Move): void {
    this.next++;
    this.prisms.push(m.p);
    for (const q of m.links) this.links.push({ a: m.p, b: q, owner: m.owner });
    this.drop(m.taken);
    for (const f of m.fields) this.fields.push(f);
    this.paint();
  }
  private drop(gone: Prism[]): void {
    if (!gone.length) return;
    this.prisms = this.prisms.filter((p) => !gone.includes(p));
    this.links = this.links.filter((l) => !gone.includes(l.a) && !gone.includes(l.b));
    this.fields = this.fields.filter((f) => !gone.includes(f.a) && !gone.includes(f.b) && !gone.includes(f.c));
  }
  /** Säteet ja kentät, jotka varjopatsas tässä katkaisisi. */
  cut(owner: Owner, at: P3): { links: Link[]; fields: Field[]; loss: number } {
    const links = this.links.filter((l) => l.owner !== owner && away(at, l.a, l.b) < SHADE);
    const has = (a: Prism, b: Prism) => links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
    const fields = this.fields.filter((f) => f.owner !== owner && (has(f.a, f.b) || has(f.b, f.c) || has(f.c, f.a)));
    const gone = new Set<number>();
    for (const f of fields) for (const q of f.cells) gone.add(q);
    for (const f of this.fields) if (f.owner !== owner && !fields.includes(f)) for (const q of f.cells) gone.delete(q);
    return { links, fields, loss: gone.size };
  }
  shade(owner: Owner, at: P3): ReturnType<Board['cut']> {
    const r = this.cut(owner, at);
    this.links = this.links.filter((l) => !r.links.includes(l));
    this.fields = this.fields.filter((f) => !r.fields.includes(f));
    this.shades.push({ x: at.x, y: at.y, z: at.z, owner });
    this.paint();
    return r;
  }
  private paint(): void {
    this.cover.fill(0);
    for (const f of this.fields) for (const c of f.cells) this.cover[c] = f.owner;
  }

  /** Osuus huoneesta (0–1) kiteineen. */
  share(owner: Owner): number {
    let n = 0;
    for (const c of this.cover) if (c === owner) n++;
    return n / this.total + this.gemsOf(owner) * GEM;
  }
  gemsOf(owner: Owner): number {
    return this.gems.filter((g) => this.cover[this.home.cell(g.x, g.z)] === owner).length;
  }

  /** Siirron arvo: ala, kiteet, vangit ja tulevien kenttien mahdollisuudet. */
  value(m: Move): number {
    if (!m.ok) return -9;
    let v = (m.gain + m.loss) / this.total + m.gems * GEM + m.taken.length * 0.03;
    // Pitkät säteet ja kaksi samalla kertaa rakentavat pohjaa seuraaville kentille.
    let s = 0;
    for (const q of m.links) s += Math.min(1.8, Math.hypot(q.x - m.p.x, q.z - m.p.z));
    v += Math.min(3, s) * 0.012;
    if (!m.links.length) v -= 0.03;
    return v;
  }
  best(owner: Owner, places: Place[], step = 1, from = 0): { m: Move | null; v: number } {
    let m: Move | null = null;
    let v = -9;
    for (let i = from; i < places.length; i += step) {
      const q = this.plan(owner, places[i]);
      const w = this.value(q);
      if (w > v) {
        v = w;
        m = q;
      }
    }
    return { m, v };
  }
}

/** Tekoälyn ehdokaspaikat tasaisesti kaikilta näkyviltä pinnoilta. */
export function places(home: Home, top: number, max = 130): Place[] {
  const out: Place[] = [];
  for (const gap of [0.26, 0.32, 0.4, 0.5]) {
    out.length = 0;
    for (const pl of home.platforms) {
      if (pl.y > top) continue;
      const floor = pl.kind === 'floor';
      // Kapea ja pieni pinta on useammin mittauksen harha kuin hylly.
      if (!floor && pl.r < 0.1 && pl.area < 0.1) continue;
      const m = home.margin(pl);
      const mine: Place[] = [];
      const cells = [...pl.cells].sort((a, b) => m[b] - m[a]);
      for (const c of cells) {
        if (floor ? home.clear[c] < 0.09 : m[c] < 0.045) continue;
        const p = home.at(c);
        // Prisman yllä pitää olla ilmaa.
        if (home.isSolid(p.x, pl.y + 0.1, p.z) || home.isSolid(p.x, pl.y + 0.2, p.z)) continue;
        if (mine.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < gap * (floor ? 1.25 : 0.85))) continue;
        mine.push({ x: p.x, y: pl.y, z: p.z, platform: pl });
      }
      out.push(...mine);
    }
    if (out.length <= max) break;
  }
  return out;
}
