import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AR } from '../src/bolt/marker/aruco';
import { TAG_M, TagSurvey, flatTag } from '../src/bolt/marker/solve';
import { TAG_SET, findTags } from '../src/bolt/marker/tag';

const W = 480;
const H = 1040;
const codes = new AR.Dictionary(TAG_SET).codeList;
/** Toistettava satunnaisuus, jotta testi antaa aina saman tuloksen. */
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

interface Placed {
  id: number;
  x: number;
  z: number;
  az: number;
}

/** Piirtää lattialla olevat merkit kameran näkeminä: reunojen pehmennys, epätasainen valo ja kohina. */
function photo(cam: THREE.PerspectiveCamera, tags: Placed[]): Uint8Array {
  const px = new Uint8Array(W * H * 4);
  const inv = cam.projectionMatrixInverse;
  const v = new THREE.Vector3();
  const shade = (x: number, y: number): number => {
    v.set((x / W) * 2 - 1, 1 - (y / H) * 2, 0.5).applyMatrix4(inv).transformDirection(cam.matrixWorld);
    if (v.y > -0.01) return 150;
    const k = -cam.position.y / v.y;
    const [gx, gz] = [cam.position.x + v.x * k, cam.position.z + v.z * k];
    for (const t of tags) {
      const [dx, dz] = [gx - t.x, gz - t.z];
      // Merkin oma koordinaatisto: r oikealle, u ylöspäin.
      const u = dx * Math.sin(t.az) - dz * Math.cos(t.az);
      const r = dx * Math.cos(t.az) + dz * Math.sin(t.az);
      const c = Math.floor((r / TAG_M + 0.5) * 8);
      const q = Math.floor((0.5 - u / TAG_M) * 8);
      if (c >= 0 && c < 8 && q >= 0 && q < 8) return c && q && c < 7 && q < 7 && codes[t.id][(q - 1) * 6 + c - 1] === '1' ? 215 : 30;
      if (Math.abs(r) < 0.105 && Math.abs(u) < 0.14) return 225;
    }
    return 105 + 25 * Math.sin(gx * 23) * Math.sin(gz * 31);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (const [a, b] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) s += shade(x + a, y + b);
      const g = (s / 4) * (0.7 + (0.3 * x) / W) + (rnd() - 0.5) * 14;
      px.fill(g < 0 ? 0 : g, (y * W + x) * 4, (y * W + x) * 4 + 3);
      px[(y * W + x) * 4 + 3] = 255;
    }
  }
  return px;
}

/** Kohdistaa puhelimen, joka katsoo merkkejä kahdesta kohdasta. */
function survey(tags: Placed[], count: 1 | 2, angle: number) {
  const s = new TagSurvey(count);
  const cam = new THREE.PerspectiveCamera(66, W / H, 0.05, 50);
  const mid = tags.length > 1 ? { x: (tags[0].x + tags[1].x) / 2, z: (tags[0].z + tags[1].z) / 2 } : tags[0];
  let seen = 0;
  for (let i = 0; i < 2; i++) {
    const a = angle + i * 0.3;
    cam.position.set(mid.x + Math.sin(a) * 1.1, 1.4 + i * 0.03, mid.z + Math.cos(a) * 1.1);
    cam.lookAt(mid.x, 0, mid.z);
    cam.updateMatrixWorld(true);
    for (const t of findTags(W, H, photo(cam, tags))) {
      const rays = t.corners.map((p) => new THREE.Vector3((p.x / W) * 2 - 1, 1 - (p.y / H) * 2, 0.5).applyMatrix4(cam.projectionMatrixInverse).transformDirection(cam.matrixWorld));
      const spot = flatTag(cam.position, rays);
      if (!spot) continue;
      seen++;
      for (let k = 0; k < 12; k++) s.add(t.id, spot);
    }
  }
  return { frame: s.frame(), seen };
}

describe('merkkikohdistus', () => {
  const A: Placed = { id: 0, x: 0.2, z: -0.1, az: 0.4 };
  const B: Placed = { id: 1, x: 0.2 + 0.75 * Math.sin(1.1), z: -0.1 - 0.75 * Math.cos(1.1), az: -0.7 };

  it('yksi merkki: paikka alle sentin ja suunta alle asteen tarkkuudella', () => {
    const { frame, seen } = survey([A], 1, 0.3);
    expect(seen).toBe(2);
    const p = new THREE.Vector3().setFromMatrixPosition(frame!.matrix);
    expect(Math.hypot(p.x - A.x, p.z - A.z)).toBeLessThan(0.01);
    expect(Math.abs(p.y)).toBeLessThan(0.02);
    const f = new THREE.Vector3(0, 0, -1).transformDirection(frame!.matrix);
    const off = THREE.MathUtils.radToDeg(Math.abs(Math.atan2(f.x, -f.z) - A.az));
    console.log(`yksi merkki: paikka ${(Math.hypot(p.x - A.x, p.z - A.z) * 1000).toFixed(1)} mm, suunta ${off.toFixed(2)}°`);
    expect(off).toBeLessThan(1);
  });

  it('kaksi puhelinta eri puolilta: toisen paikka 20 metrin päässä alle 20 cm virheellä', () => {
    const one = survey([A, B], 2, -1.2).frame!;
    const two = survey([A, B], 2, 1.7).frame!;
    expect(one.gap).toBeCloseTo(0.75, 1);
    const at = new THREE.Vector3(14, 1.4, -14);
    const shared = at.clone().applyMatrix4(two.matrix.clone().invert());
    const err = shared.applyMatrix4(one.matrix).distanceTo(at);
    console.log(`kaksi merkkiä: 20 m päässä virhe ${(err * 100).toFixed(1)} cm`);
    expect(err).toBeLessThan(0.2);
  });

  it('seinällä oleva tai vino merkki hylätään', () => {
    const eye = new THREE.Vector3(0, 1.4, 1);
    const wall = [[-0.085, 0.985], [0.085, 0.985], [0.085, 0.815], [-0.085, 0.815]].map(([x, y]) => new THREE.Vector3(x, y - 0.4, -0.2).sub(eye).normalize());
    expect(flatTag(eye, wall)).toBeNull();
  });
});
