import type { LatLon } from '../core/geo';

/** OpenStreetMapin karttatiilet (käyttöehdot: näytä lähdemaininta, ei raskasta käyttöä). */
export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE = 256;
const EQUATOR_MPP = 156543.03392; // metriä/pikseli zoomilla 0 päiväntasaajalla

/** Piirtää karttatiilet canvasille. Tiilet ladataan tarvittaessa ja pidetään muistissa. */
export class TileLayer {
  private cache = new Map<string, HTMLImageElement>();

  constructor(
    private readonly onTileLoaded: () => void,
    private readonly urlTemplate = OSM_TILE_URL,
  ) {}

  /**
   * center: kartan keskipiste, joka piirretään kohtaan (cx, cy)
   * pxPerMeter: canvas-pikseliä metriä kohden
   */
  draw(
    ctx: CanvasRenderingContext2D,
    center: LatLon,
    pxPerMeter: number,
    cx: number,
    cy: number,
    /** Piirrettävän alueen säde pikseleinä keskipisteestä (kierretylle kartalle). */
    radiusPx?: number,
  ): void {
    if (!(pxPerMeter > 0)) return; // kartta on piilossa tai nollan korkuinen
    const cosLat = Math.cos((center.lat * Math.PI) / 180);
    const wantMpp = 1 / pxPerMeter;
    const z = clamp(Math.round(Math.log2((EQUATOR_MPP * cosLat) / wantMpp)), 3, 19);
    const tileMpp = (EQUATOR_MPP * cosLat) / 2 ** z;
    const size = TILE * (tileMpp / wantMpp); // tiilen koko canvas-pikseleinä
    const n = 2 ** z;
    const wx = ((center.lon + 180) / 360) * n; // keskipiste tiiliyksiköissä
    const latR = (center.lat * Math.PI) / 180;
    const wy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
    const { width, height } = ctx.canvas;
    const left = radiusPx ?? cx;
    const right = radiusPx ?? width - cx;
    const top = radiusPx ?? cy;
    const bottom = radiusPx ?? height - cy;
    const x0 = Math.floor(wx - left / size);
    const x1 = Math.floor(wx + right / size);
    const y0 = Math.floor(wy - top / size);
    const y1 = Math.floor(wy + bottom / size);
    for (let ty = y0; ty <= y1; ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = x0; tx <= x1; tx++) {
        const img = this.tile(z, ((tx % n) + n) % n, ty);
        if (!img.complete || img.naturalWidth === 0) continue;
        const px = cx + (tx - wx) * size;
        const py = cy + (ty - wy) * size;
        ctx.drawImage(img, Math.floor(px), Math.floor(py), Math.ceil(size) + 1, Math.ceil(size) + 1);
      }
    }
  }

  private tile(z: number, x: number, y: number): HTMLImageElement {
    const key = `${z}/${x}/${y}`;
    let img = this.cache.get(key);
    if (!img) {
      img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => this.onTileLoaded();
      img.src = this.urlTemplate
        .replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(y));
      this.cache.set(key, img);
      if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value!);
    }
    return img;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
