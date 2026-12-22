/** Pinta etäisyyskentästä (surface nets): yksi kärki ruutua kohti, joten kolmioita tulee vähän ja muoto pysyy pehmeänä. */

export interface Field {
  nx: number;
  ny: number;
  nz: number;
  /** Etäisyydet järjestyksessä x + y·nx + z·nx·ny; NaN = tuntematon. */
  v: Float32Array;
}
export interface MeshData {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
}

/**
 * Kärjet ovat ruudukon yksiköissä: näyte (i, j, k) on pisteessä (i, j, k). Pinta suljetaan vain sieltä,
 * missä kaikki kahdeksan näytettä tunnetaan.
 */
export function surfaceNets(f: Field): MeshData {
  const { nx, ny, nz, v } = f;
  const sy = nx;
  const sz = nx * ny;
  const ids = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const c = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        const o = x + y * sy + z * sz;
        let inside = 0;
        let ok = true;
        for (let k = 0; k < 8; k++) {
          const d = v[o + (k & 1) + ((k >> 1) & 1) * sy + (k >> 2) * sz];
          if (d !== d) {
            ok = false;
            break;
          }
          c[k] = d;
          if (d < 0) inside++;
        }
        if (!ok || inside === 0 || inside === 8) continue;
        let px = 0;
        let py = 0;
        let pz = 0;
        let n = 0;
        for (let k = 0; k < 8; k++)
          for (let a = 0; a < 3; a++) {
            const b = 1 << a;
            if (k & b) continue;
            const d0 = c[k];
            const d1 = c[k | b];
            if (d0 < 0 === d1 < 0) continue;
            const t = d0 / (d0 - d1);
            px += (k & 1) + (a === 0 ? t : 0);
            py += ((k >> 1) & 1) + (a === 1 ? t : 0);
            pz += (k >> 2) + (a === 2 ? t : 0);
            n++;
          }
        ids[o] = pos.length / 3;
        pos.push(x + px / n, y + py / n, z + pz / n);
        // Gradientti ruudun yli osoittaa pinnasta ulospäin.
        let gx = c[1] + c[3] + c[5] + c[7] - c[0] - c[2] - c[4] - c[6];
        let gy = c[2] + c[3] + c[6] + c[7] - c[0] - c[1] - c[4] - c[5];
        let gz = c[4] + c[5] + c[6] + c[7] - c[0] - c[1] - c[2] - c[3];
        const l = Math.hypot(gx, gy, gz) || 1;
        nor.push((gx /= l), (gy /= l), (gz /= l));
      }
  // Jokainen särmä, jonka päät ovat eri puolilla pintaa, saa nelikulmion ympäröivistä neljästä ruudusta.
  const quad = (a: number, b: number, d: number, e: number, flip: boolean) => {
    const [p, q, r, s] = [ids[a], ids[b], ids[d], ids[e]];
    if (p < 0 || q < 0 || r < 0 || s < 0) return;
    if (flip) idx.push(p, q, r, p, r, s);
    else idx.push(p, r, q, p, s, r);
  };
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const o = x + y * sy + z * sz;
        const d = v[o];
        if (d !== d) continue;
        const s = d < 0;
        const vx = v[o + 1];
        const vy = v[o + sy];
        const vz = v[o + sz];
        if (vx === vx && vx < 0 !== s) quad(o, o - sy, o - sy - sz, o - sz, s);
        if (vy === vy && vy < 0 !== s) quad(o, o - sz, o - sz - 1, o - 1, s);
        if (vz === vz && vz < 0 !== s) quad(o, o - 1, o - 1 - sy, o - sy, s);
      }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), index: new Uint32Array(idx) };
}

/** Poistaa pienet irralliset palat (kohina ilmassa). */
export function dropSpecks(m: MeshData, minVerts = 60): MeshData {
  const n = m.position.length / 3;
  const root = new Int32Array(n);
  for (let i = 0; i < n; i++) root[i] = i;
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  for (let i = 0; i < m.index.length; i += 3) {
    const a = find(m.index[i]);
    root[find(m.index[i + 1])] = a;
    root[find(m.index[i + 2])] = find(a);
  }
  const size = new Int32Array(n);
  for (let i = 0; i < n; i++) size[find(i)]++;
  const idx: number[] = [];
  for (let i = 0; i < m.index.length; i += 3) if (size[find(m.index[i])] >= minVerts) idx.push(m.index[i], m.index[i + 1], m.index[i + 2]);
  return { ...m, index: new Uint32Array(idx) };
}
