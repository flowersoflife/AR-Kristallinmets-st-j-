import type { Shot } from './match';

/**
 * Taikapallojen tähtäys ja osumat ilman grafiikkaa: missä suunnassa ihminen näkyy, kuka hän on ja
 * osuiko pallo. Kulmat radiaaneja: az = suunta myötäpäivään (-z eteen, +x oikealle), el = korkeuskulma.
 */
export interface Dir {
  az: number;
  el: number;
}

/** Yksi kamerakuvasta tunnistettu ihminen. */
export interface Seen extends Dir {
  /** Puolikas leveys ja korkeus kulmina. */
  hw: number;
  hh: number;
  score: number;
  /** Osa ihmisestä on kuvan ulkopuolella, joten korkeus ei kerro etäisyyttä. */
  cut: boolean;
  /** Vaatteiden värit, ks. lookOf. */
  look: number[] | null;
}

interface Sample extends Dir {
  t: number;
  hw: number;
  hh: number;
}

export interface Track extends Sample {
  id: number;
  /** Etäisyysarvio metreinä. */
  dist: number;
  vaz: number;
  vel: number;
  score: number;
  /** Varmin havainto tähän mennessä. */
  best: number;
  hits: number;
  misses: number;
  look: number[] | null;
  /** Pelaajan tunnus, jos ihminen on tunnistettu pelaajaksi. */
  who: string | null;
  history: Sample[];
}

/** Aikuinen talvivaatteissa: tunnistuskehyksen puolikas korkeus ja leveys. */
const HALF_H = 0.88;
const HALF_W = 0.27;
/** Uusi ihminen hyväksytään heti näin varmasta havainnosta, muuten vaaditaan useampi. */
const SURE = 0.5;
/** Ainakin yhden havainnon pitää olla näin varma: heikommat ovat usein pensaita ja tolppia. */
const LIKELY = 0.38;
export const MIN_SCORE = 0.22;
const FORGET_S = 1.2;

export const wrapPi = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export function distFromSize(hw: number, hh: number, cut: boolean): number {
  const d = cut ? HALF_W / Math.tan(hw) : HALF_H / Math.tan(hh);
  return Math.min(70, Math.max(1, d));
}

const gap = (a: Dir, b: Dir): number => Math.hypot(wrapPi(a.az - b.az) * Math.cos(b.el), a.el - b.el);

/** Seuraa ihmisiä kuvasta toiseen. */
export class Tracker {
  tracks: Track[] = [];
  private next = 1;

  /** covered: olisiko ihmisen pitänyt näkyä tutkitussa kuvan osassa. t = kuvan ottohetki sekunteina. */
  update(t: number, seen: Seen[], covered: (d: Dir) => boolean): void {
    const pairs: { tr: Track; s: Seen; c: number }[] = [];
    for (const tr of this.tracks) {
      const dt = Math.min(0.5, t - tr.t);
      const p = { az: tr.az + tr.vaz * dt, el: tr.el + tr.vel * dt };
      for (const s of seen) {
        const gate = 0.02 + 0.7 * Math.max(s.hh, tr.hh) + 0.25 * dt;
        const g = gap(s, p);
        const size = s.cut ? 0 : Math.abs(Math.log(s.hh / tr.hh));
        if (g < gate && size < 0.8) pairs.push({ tr, s, c: g / gate + size });
      }
    }
    pairs.sort((a, b) => a.c - b.c);
    const usedT = new Set<Track>();
    const usedS = new Set<Seen>();
    for (const { tr, s } of pairs) {
      if (usedT.has(tr) || usedS.has(s)) continue;
      usedT.add(tr);
      usedS.add(s);
      this.feed(tr, t, s);
    }
    for (const tr of this.tracks) if (!usedT.has(tr) && covered(tr)) tr.misses++;
    for (const s of seen) {
      if (usedS.has(s) || s.score < MIN_SCORE) continue;
      const tr: Track = {
        id: this.next++, t, az: s.az, el: s.el, hw: s.hw, hh: s.hh, score: s.score, best: s.score,
        dist: distFromSize(s.hw, s.hh, s.cut), vaz: 0, vel: 0, hits: s.score >= SURE ? 2 : 1, misses: 0,
        look: s.look, who: null, history: [{ t, az: s.az, el: s.el, hw: s.hw, hh: s.hh }],
      };
      this.tracks.push(tr);
    }
    this.tracks = this.tracks.filter((tr) => t - tr.t < FORGET_S && tr.misses < (tr.hits < 2 ? 1 : 5));
  }

  private feed(tr: Track, t: number, s: Seen): void {
    const dt = Math.max(0.02, t - tr.t);
    const k = Math.min(0.6, dt * 3);
    tr.vaz += (wrapPi(s.az - tr.az) / dt - tr.vaz) * k;
    tr.vel += ((s.el - tr.el) / dt - tr.vel) * k;
    tr.az = s.az;
    tr.el = s.el;
    tr.hw += (s.hw - tr.hw) * 0.6;
    tr.hh += (s.hh - tr.hh) * 0.6;
    tr.t = t;
    tr.score = s.score;
    tr.best = Math.max(tr.best, s.score);
    tr.hits++;
    tr.misses = 0;
    tr.dist += (distFromSize(s.hw, s.hh, s.cut) - tr.dist) * (s.cut ? 0.1 : 0.3);
    if (s.look) tr.look = tr.look ? tr.look.map((v, i) => v + (s.look![i] - v) * 0.2) : s.look;
    tr.history.push({ t, az: s.az, el: s.el, hw: tr.hw, hh: tr.hh });
    while (t - tr.history[0].t > 3) tr.history.shift();
  }

  /** Varmistuneet ihmiset. */
  get solid(): Track[] {
    return this.tracks.filter((t) => t.hits >= 2 && t.best >= LIKELY);
  }
}

/** Ihmisen paikka hetkellä t kahden havainnon väliltä. null, jos havainnot eivät kata hetkeä. */
export function trackAt(tr: Track, t: number, now: number): Sample | null {
  const h = tr.history;
  for (let i = h.length - 1; i > 0; i--) {
    const [a, b] = [h[i - 1], h[i]];
    if (t < a.t || t > b.t) continue;
    if (b.t - a.t > 0.7) return null;
    const k = (t - a.t) / (b.t - a.t);
    const m = (p: number, q: number) => p + (q - p) * k;
    return { t, az: a.az + wrapPi(b.az - a.az) * k, el: m(a.el, b.el), hw: m(a.hw, b.hw), hh: m(a.hh, b.hh) };
  }
  // Havaintoa hetken jälkeen ei ole vielä: odotetaan sitä hetki ja sitten arvioidaan nopeudesta.
  const last = h[h.length - 1];
  if (t < last.t || now - t < 0.3 || t - last.t > 0.35) return null;
  return { ...last, t, az: last.az + tr.vaz * (t - last.t), el: last.el + tr.vel * (t - last.t) };
}

export interface Impact {
  hit: boolean;
  /** Kuinka monta metriä pallon reuna meni vartalon ohi (0 = osui). */
  missM: number;
  /** Mille puolelle kohdetta pallo meni ampujasta katsoen. */
  side: 'left' | 'right' | 'over' | 'under';
}

/** Osuuko pallo ihmiseen, joka näkyy kehyksessä s etäisyydellä dist. */
export function impact(ball: Dir, s: Sample, dist: number, radius: number): Impact {
  const dx = wrapPi(ball.az - s.az) * Math.cos(s.el) * dist;
  const dy = (ball.el - s.el) * dist;
  // Kehyksessä on mukana kädet ja vähän ilmaa: vartalo on hieman kapeampi.
  const ox = Math.abs(dx) - Math.min(0.42, Math.max(0.16, Math.tan(s.hw) * dist * 0.85));
  const oy = Math.abs(dy) - Math.min(1, Math.tan(s.hh) * dist);
  const out = Math.hypot(Math.max(0, ox), Math.max(0, oy));
  return { hit: out <= radius, missM: Math.max(0, out - radius), side: ox >= oy ? (dx < 0 ? 'left' : 'right') : dy > 0 ? 'over' : 'under' };
}

/** Lentoaika: läheltäkin ammuttua palloa ehtii väistää, ja kaukaa pallo ei mateleta. */
export const flightS = (dist: number, kind: Shot): number => (0.35 + dist / 18) * { small: 1, big: 1.35, ice: 0.85 }[kind];

// --- Kuka kuvassa on ---

/** Mitä pelaajan paikasta tiedetään muuten kuin kamerasta. */
export interface Clue {
  id: string;
  /** Suunta ja sen epävarmuus radiaaneina, jos sijainti tunnetaan. */
  az?: number;
  azTol?: number;
  dist?: number;
  distTol?: number;
  look?: number[] | null;
}

/** GPS-sijainneista laskettu vihje. Lähellä GPS:n heitto tekee suunnasta lähes arvottoman, ja se näkyy toleranssissa. */
export function gpsClue(id: string, az: number, dist: number, accA: number, accB: number): Clue {
  const err = Math.hypot(accA, accB);
  return { id, az, azTol: Math.atan2(err + 1, Math.max(dist, 0.1)) + 0.3, dist, distTol: err + 2 + dist * 0.15 };
}

export const lookGap = (a: number[], b: number[]): number => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);
/** Vaatteiden väriero, joka on vielä samaa ihmistä eri valossa. */
const LOOK_TOL = 0.07;

/** Yhdistää kuvassa näkyvät ihmiset pelaajiin. Ihminen, joka ei sovi kenenkään sijaintiin, jää sivulliseksi (who = null). */
export function identify(tracks: Track[], clues: Clue[]): void {
  const pairs: { tr: Track; id: string; c: number }[] = [];
  for (const tr of tracks) {
    for (const q of clues) {
      let c = 0.5 * (1 - tr.score);
      if (q.az !== undefined && q.azTol !== undefined) {
        const e = Math.abs(wrapPi(tr.az - q.az)) / q.azTol;
        if (e > 1.7) continue;
        c += e * e;
      }
      if (q.dist !== undefined && q.distTol !== undefined) {
        const e = Math.abs(tr.dist - q.dist) / (q.distTol + tr.dist * 0.2);
        if (e > 2) continue;
        c += e * e * 0.5;
      }
      if (q.look && tr.look) c += (lookGap(q.look, tr.look) / LOOK_TOL) ** 2 * 1.5;
      else c += 0.8; // tuntematon asu häviää sille, jonka vaatteet täsmäävät
      if (tr.who === q.id) c -= 0.5; // ei vaihdella nimeä edestakaisin
      pairs.push({ tr, id: q.id, c });
    }
  }
  pairs.sort((a, b) => a.c - b.c);
  for (const tr of tracks) tr.who = null;
  const used = new Set<string>();
  for (const { tr, id } of pairs) {
    if (tr.who || used.has(id)) continue;
    tr.who = id;
    used.add(id);
  }
}

/**
 * Vaatteiden värit kehyksen sisältä: ylävartalon ja jalkojen kirkkaus ja kaksi värieroa (0–1).
 * box = [x, y, leveys, korkeus] kuvapisteinä, pixels = RGBA ylin rivi ensin.
 */
export function lookOf(pixels: ArrayLike<number>, w: number, h: number, box: [number, number, number, number]): number[] | null {
  const [bx, by, bw, bh] = box;
  if (bh < 24) return null;
  const part = (y0: number, y1: number): number[] => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    const xs = Math.max(1, Math.floor((bw * 0.36) / 12));
    const ys = Math.max(1, Math.floor((bh * (y1 - y0)) / 16));
    for (let y = Math.round(by + bh * y0); y < by + bh * y1; y += ys) {
      for (let x = Math.round(bx + bw * 0.32); x < bx + bw * 0.68; x += xs) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        r += pixels[i];
        g += pixels[i + 1];
        b += pixels[i + 2];
        n++;
      }
    }
    if (!n) return [0.5, 0, 0];
    const s = r + g + b + 30;
    // Väri suhteessa kirkkauteen kestää varjon ja valotuksen vaihtelun; kirkkaus saa pienen painon.
    return [((r + g + b) / n / 765) * 0.25, (r - g) / s, (b - g) / s];
  };
  return [...part(0.2, 0.5), ...part(0.58, 0.85)];
}

// --- Mikä kohta kuvasta tutkitaan ---

/** Tutkittava ala näkymän koordinaateissa (-1…1): keskipiste ja puolikas korkeus ja leveys. */
export interface Crop {
  x: number;
  y: number;
  hx: number;
  hy: number;
}

/**
 * Kaukana oleva ihminen on tunnistimelle liian pieni koko kuvassa, joten kuvasta leikataan neliö.
 * Tuttua kohdetta seurataan tiukasti, muuten vuorotellaan tähtäimen lähialueen ja koko kuvan välillä.
 * minHy = pienin leikkaus, jossa kameran omat kuvapisteet vielä riittävät; aspect = leveys / korkeus.
 */
export function pickCrop(n: number, focus: { x: number; y: number; hy: number } | null, minHy: number, aspect: number): Crop {
  const wide = Math.max(minHy, Math.min(1, aspect));
  const sq = (x: number, y: number, hy: number): Crop => ({ x, y, hy, hx: hy / aspect });
  if (focus && n % 4) return sq(focus.x, focus.y, Math.min(1, Math.max(minHy, focus.hy * 1.8)));
  const steps = focus ? [wide, minHy * 2] : [minHy, wide, minHy * 2, wide, minHy, 1];
  return sq(0, 0, Math.min(1, steps[(focus ? n >> 2 : n) % steps.length]));
}

/** Pienin leikkaus: puolikas korkeus, jossa tunnistimen 320 pistettä vastaa kameran 256 pistettä. */
export const minCrop = (shownHeightPx: number): number => Math.min(1, 256 / Math.max(256, shownHeightPx));

// --- Kameran kuvakulma ---

/**
 * Kuvakulma tarkentuu pelatessa: kun puhelinta käännetään, paikallaan pysyvän ihmisen pitäisi siirtyä
 * kuvassa täsmälleen kääntymisen verran. half = tan(puolikas vaakakulma).
 */
export class FovFit {
  private xx: number;
  private xy: number;
  constructor(readonly prior: number, weight = 0.5) {
    this.xx = weight;
    this.xy = weight * prior;
  }
  /** Kääntyminen radiaaneina ja kohteen siirtymä kuvassa (näkymän puolikas leveys = 1). */
  add(turn: number, shift: number): void {
    if (Math.abs(turn) < 0.03 || Math.abs(shift) < 0.02) return;
    const t = -turn / shift;
    if (t < this.prior * 0.6 || t > this.prior * 1.6) return; // kohde liikkui itse
    this.xx += shift * shift;
    this.xy += -turn * shift;
    if (this.xx > 6) {
      this.xy *= 6 / this.xx;
      this.xx = 6;
    }
  }
  get half(): number {
    return Math.min(this.prior * 1.15, Math.max(this.prior * 0.85, this.xy / this.xx));
  }
}
