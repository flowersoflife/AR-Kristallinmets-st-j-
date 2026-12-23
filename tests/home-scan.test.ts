import { describe, expect, it, vi } from 'vitest';
import { Volume } from '../src/home/scan/volume';
import { surfaceNets } from '../src/home/scan/nets';
import { type ScanShape, dropLedges, fromHome, homeFromBoxes, homeFromScan } from '../src/home/scan/build';
import { Home, type Platform, distanceField } from '../src/home/scan/home';
import { BEDROOM, EMPTY, KITCHEN, LIVING, MODELS, type RoomModel } from '../src/home/scan/rooms';
import { roomGeometry } from '../src/home/engine/skin';
import { walkScan } from './depthsim';

// Huoneen mittaus on raskas: kuormitettu kone saa käyttää siihen aikaa.
vi.setConfig({ testTimeout: 30000 });

const model = (m: RoomModel) => new Home(homeFromBoxes(m.corners, m.height, m.boxes));
const at = (h: Home, y: number, tol = 0.04) => h.platforms.filter((p) => Math.abs(p.y - y) < tol);

describe('pinta etäisyyskentästä', () => {
  it('pallon kolmiot osoittavat ulospäin ja koko täsmää', () => {
    const n = 24;
    const v = new Float32Array(n ** 3);
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) v[x + y * n + z * n * n] = Math.hypot(x - 11.5, y - 11.5, z - 11.5) - 7;
    const m = surfaceNets({ nx: n, ny: n, nz: n, v });
    let vol = 0;
    for (let i = 0; i < m.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => m.index[i + k] * 3).map((o) => [m.position[o] - 11.5, m.position[o + 1] - 11.5, m.position[o + 2] - 11.5]);
      vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    // Positiivinen tilavuus = kolmiot vastapäivään ulkoa katsottuna.
    expect(vol / ((4 / 3) * Math.PI * 343)).toBeGreaterThan(0.93);
    expect(vol / ((4 / 3) * Math.PI * 343)).toBeLessThan(1.05);
  });
  it('etäisyysmuunnos on tarkka', () => {
    const [nx, nz] = [23, 17];
    const mask = new Uint8Array(nx * nz).map((_, i) => (i * 7919) % 11 > 1 ? 1 : 0);
    const d = distanceField(mask, nx, nz);
    for (let c = 0; c < mask.length; c += 5) {
      let best = Math.min((c % nx) + 1, nx - (c % nx), Math.floor(c / nx) + 1, nz - Math.floor(c / nx));
      for (let q = 0; q < mask.length; q++) if (!mask[q]) best = Math.min(best, Math.hypot((c % nx) - (q % nx), Math.floor(c / nx) - Math.floor(q / nx)));
      expect(d[c]).toBeCloseTo(mask[c] ? best : 0, 4);
    }
  });
});

describe('valepinnat', () => {
  const NX = 40;
  const strip = (id: number, y: number, z0: number, z1: number, x0 = 5, x1 = 25): Platform => {
    const cells: number[] = [];
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) cells.push(x + z * NX);
    return { id, kind: 'seat', y, area: cells.length * 0.0025, cells: new Uint32Array(cells), x: 0, z: 0, r: ((z1 - z0) / 2) * 0.05 };
  };
  it('sohvan pyöreä etureuna ei ole oma hyllynsä', () => {
    const seat = strip(1, 0.44, 0, 12);
    const lip = strip(2, 0.32, 12, 14, 5, 23);
    expect(dropLedges([seat, lip], NX)).toEqual([seat]);
  });
  it('hyllylevyt ja erilliset pienet tasot säilyvät', () => {
    const low = strip(1, 0.42, 0, 3, 5, 17);
    const board = strip(2, 0.78, 0, 3, 5, 17);
    const stool = strip(3, 0.34, 20, 23, 5, 17);
    expect(dropLedges([low, board, stool], NX).length).toBe(3);
  });
});

describe('mallihuoneet', () => {
  it('olohuoneesta löytyvät sohva, pöytä ja hyllyt', () => {
    const h = model(LIVING);
    expect(at(h, 0.43).some((p) => p.area > 2)).toBe(true);
    expect(at(h, 0.45).some((p) => p.area > 0.5 && p.area < 0.75)).toBe(true);
    expect(h.surfaces.filter((p) => p.kind === 'shelf').length).toBeGreaterThanOrEqual(2);
    expect(h.floor.area).toBeGreaterThan(6);
  });
  it('kaikissa huoneissa on lattia ja pinnat ovat huoneen sisällä', () => {
    for (const m of Object.values(MODELS)) {
      const h = model(m);
      expect(h.floor.area).toBeGreaterThan(2);
      for (const p of h.platforms) expect(h.inside(p)).toBe(true);
      expect(h.platforms.map((p) => p.id)).toEqual(h.platforms.map((_, i) => i));
    }
    expect(model(EMPTY).surfaces.length).toBe(0);
  });
  it('säde osuu pöytään, sen alta pääsee ja seinä pysäyttää', () => {
    const h = model(KITCHEN);
    const down = h.cast({ x: -1.35, y: 2, z: -0.55 }, { x: 0, y: -1, z: 0 })!;
    expect(down.platform?.y).toBeCloseTo(0.74, 2);
    expect(h.los({ x: -2.3, y: 0.3, z: -0.75 }, { x: -0.4, y: 0.3, z: -0.75 })).toBe(true);
    expect(h.los({ x: -1.35, y: 0.3, z: -0.55 }, { x: -1.35, y: 1.6, z: -0.55 })).toBe(false);
    // L-huoneen kulman takaa ei näe.
    expect(h.los({ x: 2.2, y: 1.95, z: 0.2 }, { x: 0.4, y: 1.95, z: 1.8 })).toBe(false);
    expect(h.cast({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 })!.kind).toBe('wall');
  });
  it('reitti kiertää huonekalut', () => {
    for (const m of [LIVING, BEDROOM, KITCHEN]) {
      const h = model(m);
      const ok = h.reach(0.1);
      const far = [...h.floor.cells].filter((c) => ok[c]);
      const a = h.at(far[0]);
      const b = h.at(far[far.length - 1]);
      const p = h.path(a, b, 0.1);
      expect(p).not.toBeNull();
      for (let i = 1; i < p!.length; i++) expect(h.walkable(p![i - 1], p![i], 0.1)).toBe(true);
    }
  });
});

describe('mittaus kohinaisista syvyyskuvista', () => {
  const scan = (m: RoomModel, seconds: number, noise: number, o: { turn?: number; dx?: number; dz?: number; floorY?: number; flip?: boolean; warp?: (x: number, y: number, z: number) => number } = {}) => {
    const vol = new Volume();
    walkScan(vol, m, { seconds, noise, ...o });
    const [c, s] = [Math.cos(o.turn ?? 0), Math.sin(o.turn ?? 0)];
    const corners = m.corners.map((p) => ({ x: p.x * c - p.z * s + (o.dx ?? 0), z: p.x * s + p.z * c + (o.dz ?? 0) }));
    const shape: ScanShape = { corners: o.flip ? corners.reverse() : corners, known: corners.map(() => true), floorY: o.floorY ?? 0, height: m.height };
    return homeFromScan(vol, shape);
  };
  it('olohuone: suuret pinnat oikealla korkeudella', () => {
    const { home } = scan(LIVING, 24, 0.012);
    const h = new Home(home);
    console.log('olohuone', h.platforms.map((p) => `${p.kind} y${p.y.toFixed(2)} a${p.area.toFixed(2)} r${p.r.toFixed(2)} (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).join('\n  '));
    expect(h.platforms.some((p) => Math.abs(p.y - 0.44) < 0.05 && p.area > 1)).toBe(true);
    expect(h.floor.area).toBeGreaterThan(4);
    expect(h.data.things.index.length / 3).toBeGreaterThan(500);
    expect(h.data.things.index.length / 3).toBeLessThan(30000);
  });
  it('kierretty ja siirretty mittaus antaa saman huoneen', () => {
    const { home, frame } = scan(BEDROOM, 20, 0.012, { turn: 0.7, dx: 1.3, dz: -0.6, floorY: -1.31, flip: true });
    const h = new Home(home);
    console.log('makuuhuone', h.platforms.map((p) => `${p.kind} y${p.y.toFixed(2)} a${p.area.toFixed(2)} r${p.r.toFixed(2)} (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).join('\n  '));
    expect(h.size.w).toBeCloseTo(3.3, 2);
    expect(h.size.d).toBeCloseTo(2.9, 2);
    expect(h.platforms.some((p) => Math.abs(p.y - 0.52) < 0.05 && p.area > 1.2)).toBe(true);
    expect(h.platforms.some((p) => Math.abs(p.y - 0.74) < 0.05 && p.area > 0.25)).toBe(true);
    const back = fromHome(frame, { x: 0, z: 0 });
    expect(Math.hypot(back.x - 1.3, back.z + 0.6)).toBeLessThan(0.02);
  });
  it('tyhjä huone ei täyty olemattomista pinnoista', () => {
    const { home } = scan(EMPTY, 16, 0.02);
    const h = new Home(home);
    console.log('tyhjä', h.platforms.map((p) => `${p.kind} y${p.y.toFixed(2)} a${p.area.toFixed(2)}`).join(', '), h.data.things.index.length / 3);
    expect(h.surfaces.length).toBe(0);
    expect(h.floor.area).toBeGreaterThan(8);
  });
  it('loiva mittausvirhe ei nosta lattiasta korokkeita, mutta matala patja jää pinnaksi', () => {
    const wave = (k: number) => (x: number, y: number, z: number) => 0.05 * (Math.sin(3.1 * x + 1.7 * y + k) + Math.sin(2.3 * z - 2.9 * y + 2 * k) + Math.sin(4.3 * x - 3.7 * z + 3));
    const bed = { x: 0.9, z: 0.6, w: 0.9, d: 1.6, y0: 0, y1: 0.2 };
    const onBed = (p: { x: number; z: number }) => Math.abs(p.x - bed.x) < bed.w / 2 + 0.15 && Math.abs(p.z - bed.z) < bed.d / 2 + 0.15;
    for (const k of [1, 2, 3]) {
      const h = new Home(scan({ ...EMPTY, boxes: [bed] }, 16, 0.012, { warp: wave(k) }).home);
      expect(h.surfaces.filter((p) => !onBed(p)).length).toBe(0);
      expect(h.surfaces.reduce((a, p) => a + p.area, 0)).toBeGreaterThan(0.6);
      expect(h.floor.area).toBeGreaterThan(8.6);
    }
  });
  it('vääräkin mittakaava antaa oikeat korkeudet, koska lattian korkeus tiedetään', () => {
    for (const off of [-0.06, 0.05]) {
      const h = new Home(scan(LIVING, 24, 0.012, { warp: () => off }).home);
      // Sohva, nojatuoli ja sohvapöytä: 6 %:n virhe siirtäisi niitä korjaamatta 6 cm.
      expect(at(h, 0.43, 0.025).reduce((sum, p) => sum + p.area, 0)).toBeGreaterThan(2.7);
      expect(h.surfaces.filter((p) => p.y < 0.3).length).toBe(0);
    }
  });
});

it('huoneen seinät, lattia ja katto näkyvät sisältä päin', () => {
  for (const m of Object.values(MODELS)) {
    const g = roomGeometry(new Home(homeFromBoxes(m.corners, m.height, m.boxes)));
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const k = g.getAttribute('kind');
    const ix = g.getIndex()!;
    let bad = 0;
    for (let i = 0; i < ix.count; i += 3) {
      const [a, b, c] = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)];
      if (k.getX(a) === 3) continue;
      const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)];
      const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)];
      const d = (u[1] * v[2] - u[2] * v[1]) * n.getX(a) + (u[2] * v[0] - u[0] * v[2]) * n.getY(a) + (u[0] * v[1] - u[1] * v[0]) * n.getZ(a);
      if (d <= 0) bad++;
    }
    expect(bad).toBe(0);
  }
});
