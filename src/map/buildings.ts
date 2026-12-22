import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { type LatLon, type LocalPoint, fromLocal, toLocal } from '../core/geo';

/**
 * Rakennusten pohjat kartta-aineistosta (OpenStreetMap, OpenFreeMapin vektoritiilet).
 * Ilmainen palvelu ilman avainta. Zoomilla 14 koordinaatin tarkkuus on Suomessa noin 0,3 m.
 */
const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const Z = 14;
/** Aineiston oletuskorkeus, kun rakennuksen korkeutta ei ole merkitty karttaan. */
const UNKNOWN_HEIGHT_M = 5;

export interface Building {
  /** Pysyvä tunniste sijainnista, jotta korjattu korkeus löytyy seuraavalla kerralla. */
  id: string;
  /** Pohjan nurkat vastapäivään (ylhäältä katsottuna), ilman toistettua loppupistettä. */
  ring: LatLon[];
  /** Räystään korkeus metreinä (arvio, jos kartassa ei ole korkeutta). */
  eavesM: number;
}

/** Tiilen sisäinen piste; y kasvaa etelään. */
interface TilePoint {
  x: number;
  y: number;
}

export interface RawBuilding {
  ring: TilePoint[];
  height: number;
  minHeight: number;
  /** Ääriviiva, jonka sisällä on erikseen piirretyt rakennuksen osat. */
  outline: boolean;
}

export const tileX = (lon: number) => ((lon + 180) / 360) * 2 ** Z;
export const tileY = (lat: number) =>
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z;
const lonOf = (x: number) => (x / 2 ** Z) * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;

/** Pinta-ala etumerkillä: positiivinen = vastapäivään, kun y kasvaa ylöspäin. */
export function signedArea(r: { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function pointInRing(p: { x: number; y: number }, r: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i];
    const b = r[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Lyhin etäisyys pisteestä monikulmion reunaan. */
export function distToRing(p: LocalPoint, r: LocalPoint[]): number {
  let best = Infinity;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t));
  }
  return best;
}

const mean = (r: TilePoint[]): TilePoint => ({
  x: r.reduce((s, p) => s + p.x, 0) / r.length,
  y: r.reduce((s, p) => s + p.y, 0) / r.length,
});

/** Poistaa nurkat, jotka poikkeavat suorasta alle tolM (tiilen pyöristys tekee turhia mutkia). */
export function simplifyRing(ring: LocalPoint[], tolM = 0.4): LocalPoint[] {
  const r = ring.slice();
  while (r.length > 4) {
    let best = -1;
    let bd = tolM;
    for (let i = 0; i < r.length; i++) {
      const a = r[(i + r.length - 1) % r.length];
      const b = r[(i + 1) % r.length];
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9;
      const d = Math.abs((b.x - a.x) * (r[i].y - a.y) - (b.y - a.y) * (r[i].x - a.x)) / l;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best < 0) break;
    r.splice(best, 1);
  }
  return r;
}

/** Leikkaa monikulmion tiilen rajoihin (Sutherland–Hodgman). */
export function clipToTile(ring: TilePoint[], extent: number): TilePoint[] {
  let r = ring;
  const sides: [keyof TilePoint, number, number][] = [['x', 0, 1], ['x', extent, -1], ['y', 0, 1], ['y', extent, -1]];
  for (const [k, lim, sg] of sides) {
    const out: TilePoint[] = [];
    r.forEach((b, i) => {
      const a = r[(i + r.length - 1) % r.length];
      const ia = (a[k] - lim) * sg >= 0;
      const ib = (b[k] - lim) * sg >= 0;
      if (ia !== ib) {
        const t = (lim - a[k]) / (b[k] - a[k]);
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
      if (ib) out.push(b);
    });
    r = out;
    if (r.length < 3) return [];
  }
  return r;
}

/**
 * Yksi monikulmio rakennusta kohden: osat sulautetaan ääriviivaansa, ja tiilen reunan yli
 * ulottuva rakennus tulee vain kerran (tai leikattuna, jos se jatkuu puskurinkin yli).
 */
export function selectBuildings(raw: RawBuilding[], extent: number): RawBuilding[] {
  const outlines = raw.filter((b) => b.outline).map((b) => ({ ...b }));
  const rest: RawBuilding[] = [];
  for (const b of raw) {
    if (b.outline) continue;
    const host = outlines.find((o) => pointInRing(mean(b.ring), o.ring));
    if (host) host.height = Math.max(host.height, b.height);
    else if (b.minHeight < 2.5) rest.push(b); // ilmassa oleva osa ilman runkoa ohitetaan
  }
  const out: RawBuilding[] = [];
  for (const b of [...outlines, ...rest]) {
    const cut = b.ring.some((p) => p.x <= -60 || p.y <= -60 || p.x >= extent + 60 || p.y >= extent + 60);
    if (cut) {
      const ring = clipToTile(b.ring, extent);
      if (ring.length >= 3) out.push({ ...b, ring });
    } else {
      const c = mean(b.ring);
      if (c.x >= 0 && c.x < extent && c.y >= 0 && c.y < extent) out.push(b);
    }
  }
  return out;
}

/** Räystään korkeus: kartan arvo, tai koon mukainen arvio. */
export function eavesFor(height: number, areaM2: number): number {
  if (height !== UNKNOWN_HEIGHT_M) return Math.max(2.4, height);
  if (areaM2 < 45) return 2.6;
  if (areaM2 < 110) return 3.4;
  return areaM2 < 350 ? 5 : 6.5;
}

export function toBuilding(b: RawBuilding, tx: number, ty: number, extent: number): Building | null {
  const geo = b.ring.map((p) => ({ lat: latOf(ty + p.y / extent), lon: lonOf(tx + p.x / extent) }));
  const o = geo[0];
  let loc = geo.map((p) => toLocal(o, p));
  loc = simplifyRing(loc.filter((p, i) => i === 0 || Math.hypot(p.x - loc[i - 1].x, p.y - loc[i - 1].y) > 0.05));
  if (loc.length < 3) return null;
  const area = signedArea(loc);
  if (Math.abs(area) < 8) return null;
  if (area < 0) loc.reverse();
  const c = mean(b.ring);
  return {
    id: `${(tx + c.x / extent).toFixed(4)}/${(ty + c.y / extent).toFixed(4)}`,
    ring: loc.map((p) => fromLocal(o, p)),
    eavesM: eavesFor(b.height, Math.abs(area)),
  };
}

export function decodeTile(data: ArrayBuffer | Uint8Array, tx: number, ty: number): Building[] {
  const layer = new VectorTile(new PbfReader(data)).layers.building;
  if (!layer) return [];
  const raw: RawBuilding[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3) continue;
    for (const g of f.loadGeometry()) {
      const ring = g.slice(0, -1).map((p) => ({ x: p.x, y: p.y }));
      // Sisäpihat (reiät) kiertävät toisin päin; ne ohitetaan. Tiilessä y kasvaa alaspäin.
      if (ring.length < 3 || signedArea(ring) <= 0) continue;
      raw.push({
        ring,
        height: Number(f.properties.render_height ?? UNKNOWN_HEIGHT_M),
        minHeight: Number(f.properties.render_min_height ?? 0),
        outline: f.properties.hide_3d === true,
      });
    }
  }
  return selectBuildings(raw, layer.extent)
    .map((b) => toBuilding(b, tx, ty, layer.extent))
    .filter((b) => b !== null);
}

/** Hakee ja muistaa rakennukset pelaajan ympäriltä. */
export class BuildingSource {
  private readonly tiles = new Map<string, Building[] | 'loading'>();
  private template: Promise<string> | null = null;
  private retryAt = 0;
  error = false;

  /** Kutsutaan, kun uusia rakennuksia on ladattu. */
  constructor(private readonly onLoaded: (b: Building[]) => void) {}

  get loading(): boolean {
    return [...this.tiles.values()].includes('loading');
  }

  /** Varmistaa, että säteen radiusM sisällä olevat tiilet on haettu. */
  ensure(p: LatLon, radiusM: number): void {
    if (performance.now() < this.retryAt) return;
    const a = fromLocal(p, { x: -radiusM, y: radiusM });
    const b = fromLocal(p, { x: radiusM, y: -radiusM });
    for (let x = Math.floor(tileX(a.lon)); x <= Math.floor(tileX(b.lon)); x++)
      for (let y = Math.floor(tileY(a.lat)); y <= Math.floor(tileY(b.lat)); y++)
        if (!this.tiles.has(`${x}/${y}`)) void this.load(x, y);
  }

  private async load(x: number, y: number): Promise<void> {
    const key = `${x}/${y}`;
    this.tiles.set(key, 'loading');
    try {
      this.template ??= fetch(TILEJSON_URL)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((j) => j.tiles[0] as string);
      const url = (await this.template).replace('{z}', `${Z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const list = decodeTile(await r.arrayBuffer(), x, y);
      this.tiles.set(key, list);
      this.error = false;
      this.onLoaded(list);
    } catch (e) {
      console.warn('Rakennusten haku epäonnistui', e);
      this.error = true;
      this.template = null;
      this.tiles.delete(key);
      this.retryAt = performance.now() + 5000; // heikko verkko pellolla: yritetään uudelleen
    }
  }
}
