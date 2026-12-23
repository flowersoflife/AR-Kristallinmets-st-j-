import { CELL, distanceField, type Home, type Platform } from './home';

/** Paikka hyllyllä ja suunta, johon siinä seisova esine katsoo. */
export interface Place {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/**
 * Enintään n paikkaa suorassa rivissä pinnan pituussuunnassa, katse huoneeseen päin. r = tilaa jokaisen ympärillä,
 * step = paikkojen väli. Rivi menee mahdollisimman eteen, jotta sen näkee myös alempaa.
 */
export function rowOn(home: Home, p: Platform, n: number, r: number, step: number): Place[] {
  const { nx, nz } = home;
  const mask = new Uint8Array(nx * nz);
  let mx = 0;
  let mz = 0;
  for (const c of p.cells) {
    const q = home.at(c);
    mask[c] = 1;
    mx += q.x / p.cells.length;
    mz += q.z / p.cells.length;
  }
  const d = distanceField(mask, nx, nz);
  let xx = 0;
  let xz = 0;
  let zz = 0;
  for (const c of p.cells) {
    const q = home.at(c);
    xx += (q.x - mx) ** 2;
    xz += (q.x - mx) * (q.z - mz);
    zz += (q.z - mz) ** 2;
  }
  const main = 0.5 * Math.atan2(2 * xz, xx - zz);
  let best: Place[] = [];
  let top = -1;
  for (const turn of [0, Math.PI / 2]) {
    const ux = Math.cos(main + turn);
    const uz = Math.sin(main + turn);
    // Etupuoli on se, jonka edessä on enemmän vapaata lattiaa.
    let side = 0;
    for (let k = 0.3; k < 1.5; k += 0.1) side += home.clearance(mx - uz * k, mz + ux * k) - home.clearance(mx + uz * k, mz - ux * k);
    const s = side < 0 ? -1 : 1;
    const fx = -uz * s;
    const fz = ux * s;
    for (let o = -0.8; o <= 0.8; o += 0.025) {
      for (let shift = 0; shift < step - 1e-6; shift += step / 4) {
        const row: { t: number; x: number; z: number }[] = [];
        for (let i = -14; i <= 14; i++) {
          const t = shift + i * step;
          const x = mx + ux * t + fx * o;
          const z = mz + uz * t + fz * o;
          const c = home.cell(x, z);
          if (c >= 0 && mask[c] && (d[c] - 0.5) * CELL >= r) row.push({ t, x, z });
        }
        if (!row.length) continue;
        row.sort((a, b) => Math.abs(a.t) - Math.abs(b.t));
        const use = row.slice(0, n).sort((a, b) => a.t - b.t);
        const off = Math.abs(use.reduce((q, a) => q + a.t, 0) / use.length);
        // Aukko keskellä riviä näyttää sotkulta: yhtenäinen rivi voittaa.
        const gap = (use[use.length - 1].t - use[0].t) / step - (use.length - 1);
        const score = use.length * 4 - gap - off + o * 0.7 - (turn ? 0.5 : 0);
        if (score > top) {
          top = score;
          // Katsojasta vasemmalta oikealle.
          best = use.map((a) => ({ x: a.x, y: p.y, z: a.z, yaw: Math.atan2(fx, fz) }));
          if (s < 0) best.reverse();
        }
      }
    }
  }
  return best;
}

const LIKE: Record<string, number> = { shelf: 1, table: 0.7, high: 0.35, seat: 0.05, low: -0.4 };

/** Paikat n esineelle huoneen parhailta pinnoilta: mieluiten samalta hyllyltä silmien ja vyötärön väliltä, viimeksi seinän viereltä lattialta. */
export function shelfPlaces(home: Home, n: number, r: number, step: number): Place[] {
  const list = home.surfaces
    .filter((p) => p.y > 0.2 && p.y < 1.8 && p.r >= r)
    .map((p) => {
      const row = rowOn(home, p, n, r, step);
      return { row, score: (row.length / n) * 2 + (LIKE[p.kind] ?? 0) - Math.abs(p.y - 1.05) * 0.7 };
    })
    .sort((a, b) => b.score - a.score);
  const out: Place[] = [];
  for (const s of list) {
    // Muutama yksinäinen patsas kaukana muista hukkuisi huoneeseen, mutta ilman paikkaa ei jää yksikään.
    if (out.length >= n) break;
    out.push(...s.row.slice(0, n - out.length));
  }
  if (out.length < n) {
    // Tyhjä huone: rivi pisimmän seinän viereen.
    const walls = Array.from({ length: home.walls }, (_, i) => i).sort((a, b) => home.wallLength(b) - home.wallLength(a));
    for (const i of walls) {
      const l = home.wallLength(i);
      const nrm = home.wallNormal(i);
      const free: { off: number; at: Place }[] = [];
      for (let u = l / 2 - Math.floor(l / 2 / step) * step; u < l - 0.2; u += step) {
        const p = home.wallPoint(i, u, 0, 0.24);
        if (u > 0.2 && home.clearance(p.x, p.z) >= r) free.push({ off: u - l / 2, at: { x: p.x, y: 0, z: p.z, yaw: Math.atan2(nrm.x, nrm.z) } });
      }
      free.sort((a, b) => Math.abs(a.off) - Math.abs(b.off));
      out.push(...free.slice(0, n - out.length).sort((a, b) => a.off - b.off).map((f) => f.at));
      if (out.length >= n) break;
    }
  }
  return out;
}
