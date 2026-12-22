import * as THREE from 'three';
import { rand } from '../games/fx';
import { ball, box, matte, merge, mesh, tube } from './kit';
import { CASTLE_R, type EnemyKind, ISLAND_R, SPOTS, type TowerKind } from './siegeRules';

/** Linnan puolustuksen mallit. Kaikki syntyy koodissa, hahmot katsovat suuntaan +z. */

export const ISLAND_H = 0.03;

const goblin = () =>
  merge([
    box([0.044, 0.045, 0.032], [0, 0.047, 0], 0x7a4a2c),
    box([0.046, 0.012, 0.034], [0, 0.034, 0], 0x3b2616),
    ball(0.027, [0, 0.087, 0.004], 0x7fb33f, [1.1, 0.95, 1]),
    ...[-1, 1].flatMap((s) => [
      paintedCone(0.011, 0.05, [s * 0.042, 0.092, 0], [0, 0, -s * 1.35], 0x6f9f35),
      box([0.014, 0.026, 0.016], [s * 0.012, 0.013, 0], 0x4d3320),
      box([0.012, 0.036, 0.012], [s * 0.03, 0.05, 0.01], 0x7fb33f, [-0.5, 0, 0]),
      box([0.008, 0.008, 0.004], [s * 0.011, 0.092, 0.029], 0xfff27a),
    ]),
    box([0.006, 0.075, 0.006], [0.036, 0.062, 0.024], 0x5b4028, [0.25, 0, 0]),
    paintedCone(0.009, 0.022, [0.036, 0.108, 0.034], [0.25, 0, 0], 0xc9d0d6),
  ]);

const runner = () =>
  merge([
    ball(0.026, [0, 0.042, 0], 0x5a4f63, [0.85, 0.85, 1.7]),
    ball(0.019, [0, 0.056, 0.047], 0x6a5e74, [0.9, 0.9, 1.2]),
    paintedCone(0.009, 0.024, [0, 0.053, 0.072], [Math.PI / 2, 0, 0], 0x3a3142),
    paintedCone(0.008, 0.07, [0, 0.055, -0.07], [-1.9, 0, 0], 0x4a4053),
    ...[-1, 1].flatMap((s) => [
      box([0.009, 0.034, 0.009], [s * 0.016, 0.017, 0.026], 0x3a3142),
      box([0.009, 0.034, 0.009], [s * 0.016, 0.017, -0.026], 0x3a3142),
      paintedCone(0.007, 0.022, [s * 0.011, 0.078, 0.042], [0, 0, 0], 0x4a4053),
      box([0.006, 0.006, 0.004], [s * 0.009, 0.061, 0.067], 0xff5a3a),
    ]),
    // Ratsastaja
    box([0.026, 0.028, 0.02], [0, 0.077, -0.006], 0x8a3b2a),
    ball(0.016, [0, 0.102, -0.004], 0x8fc04a),
  ]);

const ogre = () =>
  merge([
    ball(0.06, [0, 0.092, 0], 0x8b7f9e, [1.05, 1.1, 0.9]),
    ball(0.044, [0, 0.07, 0.018], 0xa79bb8, [1, 0.9, 0.9]),
    ball(0.032, [0, 0.165, 0.012], 0x9689aa, [1, 0.95, 1]),
    box([0.098, 0.03, 0.09], [0, 0.05, 0], 0x4a3323),
    ...[-1, 1].flatMap((s) => [
      box([0.032, 0.045, 0.036], [s * 0.028, 0.022, 0], 0x7d7190),
      box([0.028, 0.085, 0.03], [s * 0.074, 0.09, 0.014], 0x8b7f9e, [-0.35, 0, s * 0.2]),
      paintedCone(0.008, 0.024, [s * 0.014, 0.158, 0.043], [0.3, 0, 0], 0xf3ead2),
      box([0.008, 0.007, 0.004], [s * 0.012, 0.175, 0.043], 0xffd23a),
    ]),
    paintedCone(0.022, 0.13, [0.08, 0.085, 0.07], [-1.9, 0, 0], 0x6b4a2c),
  ]);

function paintedCone(r: number, h: number, p: [number, number, number], rot: [number, number, number], hex: number): THREE.BufferGeometry {
  const g = tube(r, 0.001, h, [0, -h / 2, 0], hex, 6);
  return g.rotateX(rot[0]).rotateY(rot[1]).rotateZ(rot[2]).translate(...p);
}

export const crowdGeometry: Record<Exclude<EnemyKind, 'giant'>, () => THREE.BufferGeometry> = { goblin, runner, ogre };

/** Jättiläinen: raajat erikseen, jotta se voi tarttua pöydän reunaan ja astella. */
export function giant(): { root: THREE.Group; arms: THREE.Mesh[]; legs: THREE.Mesh[]; head: THREE.Mesh; mat: THREE.MeshLambertMaterial } {
  const mat = matte({ emissive: 0x000000 });
  const rock = 0x6d7a72;
  const moss = 0x5f8a42;
  const root = new THREE.Group();
  root.add(
    mesh(
      merge([
        ball(0.14, [0, 0.32, 0], rock, [1.15, 1.05, 0.85]),
        ball(0.11, [0, 0.21, 0], 0x616d66, [1.05, 0.8, 0.85]),
        ball(0.07, [-0.13, 0.41, -0.02], moss, [1.2, 0.7, 1], 0),
        ball(0.075, [0.13, 0.41, -0.02], moss, [1.2, 0.7, 1], 0),
        ball(0.06, [0, 0.38, -0.1], moss, [1.8, 1, 0.8], 0),
        tube(0.014, 0.008, 0.08, [0.05, 0.42, -0.09], 0x5a4030, 5),
        ball(0.035, [0.05, 0.52, -0.09], moss, [1, 1, 1], 0),
      ]),
      mat,
    ),
  );
  const head = mesh(
    merge([
      ball(0.075, [0, 0.03, 0], 0x7b887f, [1.05, 0.95, 1], 1),
      box([0.11, 0.022, 0.05], [0, 0.055, 0.05], 0x5d6962),
      box([0.02, 0.016, 0.01], [-0.03, 0.035, 0.072], 0xffb52e),
      box([0.02, 0.016, 0.01], [0.03, 0.035, 0.072], 0xffb52e),
      box([0.07, 0.014, 0.012], [0, -0.012, 0.068], 0x2c3430),
      ball(0.05, [0, 0.095, -0.01], moss, [1.3, 0.55, 1.2], 0),
    ]),
    mat,
  );
  head.position.set(0, 0.45, 0.05);
  root.add(head);
  const limb = (g: THREE.BufferGeometry, x: number, y: number) => {
    const m = mesh(g, mat);
    m.position.set(x, y, 0);
    root.add(m);
    return m;
  };
  const arm = () => merge([tube(0.04, 0.05, 0.2, [0, -0.2, 0], rock, 7), ball(0.062, [0, -0.24, 0], 0x59655e, [1, 0.9, 1.1], 0)]);
  const leg = () => merge([tube(0.055, 0.06, 0.14, [0, -0.15, 0], 0x616d66, 7), box([0.12, 0.035, 0.15], [0, -0.165, 0.015], 0x4e5953)]);
  return { root, head, mat, arms: [limb(arm(), -0.19, 0.38), limb(arm(), 0.19, 0.38)], legs: [limb(leg(), -0.075, 0.185), limb(leg(), 0.075, 0.185)] };
}

const LIT = () => new THREE.MeshBasicMaterial({ color: 0xffc35a });

export function castle(): THREE.Group {
  const g = new THREE.Group();
  const wall = 0xc4b8a4;
  const dark = 0x9d917e;
  const roof = 0x3f6fa8;
  const parts: THREE.BufferGeometry[] = [];
  const r = CASTLE_R * 0.6;
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      parts.push(tube(0.042, 0.038, 0.15, [x * r, 0, z * r], wall, 10, 0.1), tube(0.047, 0.047, 0.018, [x * r, 0.145, z * r], dark, 10));
      parts.push(tube(0.052, 0.002, 0.08, [x * r, 0.163, z * r], roof, 10, 0.12));
    }
  for (const s of [-1, 1]) {
    parts.push(box([2 * r, 0.095, 0.03], [0, 0.0475, s * r], wall, undefined, 0.1), box([0.03, 0.095, 2 * r], [s * r, 0.0475, 0], wall, undefined, 0.1));
    for (let i = -2; i <= 2; i++) parts.push(box([0.018, 0.018, 0.034], [i * 0.036, 0.104, s * r], dark), box([0.034, 0.018, 0.018], [s * r, 0.104, i * 0.036], dark));
  }
  parts.push(box([0.05, 0.06, 0.006], [0, 0.03, r + 0.016], 0x4a3120));
  parts.push(tube(0.072, 0.064, 0.26, [0, 0, 0], wall, 12, 0.1), tube(0.078, 0.078, 0.022, [0, 0.255, 0], dark, 12), tube(0.084, 0.002, 0.14, [0, 0.277, 0], roof, 12, 0.12));
  parts.push(box([0.005, 0.09, 0.005], [0, 0.45, 0], 0x4a3a2c));
  g.add(mesh(merge(parts), matte()));
  const win: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const h = i % 2 ? 0.17 : 0.215;
    win.push(box([0.013, 0.026, 0.006], [0, h, 0.069], 0xffffff).rotateY(a));
  }
  for (const x of [-1, 1]) for (const z of [-1, 1]) win.push(box([0.01, 0.022, 0.005], [0, 0.11, 0.04], 0xffffff).rotateY(Math.atan2(x, z)).translate(x * r, 0, z * r));
  g.add(new THREE.Mesh(merge(win), LIT()));
  g.position.y = ISLAND_H;
  return g;
}

/** Ruohosaari linnan ympärillä: polku, puita ja kiviä. */
export function island(): THREE.Mesh {
  const parts = [
    tube(ISLAND_R + 0.03, ISLAND_R, ISLAND_H * 0.6, [0, 0, 0], 0x7c5f41, 44, 0.15),
    tube(ISLAND_R + 0.004, ISLAND_R - 0.01, ISLAND_H * 0.4, [0, ISLAND_H * 0.6, 0], 0x7ea04a, 44, 0.16),
    tube(CASTLE_R + 0.03, CASTLE_R + 0.02, 0.004, [0, ISLAND_H, 0], 0xb59c74, 28, 0.12),
  ];
  const free = (x: number, z: number, d: number) => SPOTS.every((s) => Math.hypot(s.x - x, s.z - z) > d) && Math.hypot(x, z) > CASTLE_R + 0.06;
  for (let n = 0, k = 0; n < 26 && k < 500; k++) {
    const a = rand(0, 6.283);
    const r = rand(0.27, ISLAND_R - 0.04);
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    if (!free(x, z, 0.12)) continue;
    n++;
    const h = rand(0.06, 0.11);
    if (n % 6 === 0) parts.push(ball(rand(0.012, 0.026), [x, ISLAND_H + 0.006, z], 0x9a958c, [1, 0.8, 1], 0));
    else {
      const green = [0x3f7a3c, 0x4d8a3e, 0x356b40][n % 3];
      parts.push(tube(0.006, 0.005, 0.02, [x, ISLAND_H, z], 0x5b4028, 5), tube(h * 0.36, h * 0.16, h * 0.55, [x, ISLAND_H + 0.016, z], green, 7, 0.15), tube(h * 0.27, 0.001, h * 0.6, [x, ISLAND_H + 0.016 + h * 0.4, z], green, 7, 0.15));
    }
  }
  return mesh(merge(parts), matte());
}

/** Torni; turret kääntyy kohti maalia. */
export function tower(kind: TowerKind, level: number): { root: THREE.Group; turret: THREE.Object3D } {
  const root = new THREE.Group();
  const turret = new THREE.Group();
  const gold = 0xe8b23c;
  const bands = (r: number, y0: number) => Array.from({ length: level - 1 }, (_, i) => tube(r, r, 0.009, [0, y0 + i * 0.022, 0], gold, 12));
  const m = matte();
  if (kind === 'arrow') {
    root.add(
      mesh(
        merge([
          tube(0.06, 0.044, 0.13, [0, 0, 0], 0xb5a58c, 9, 0.12),
          tube(0.057, 0.06, 0.03, [0, 0.13, 0], 0x7a5433, 9),
          ...[0, 1, 2, 3, 4].map((i) => box([0.008, 0.045, 0.008], [Math.cos(i * 1.2566) * 0.05, 0.18, Math.sin(i * 1.2566) * 0.05], 0x5b3c24)),
          tube(0.075, 0.002, 0.085, [0, 0.2, 0], 0xb4452f, 9, 0.15),
          ...bands(0.058, 0.03),
        ]),
        m,
      ),
    );
    turret.add(mesh(merge([box([0.012, 0.012, 0.07], [0, 0.175, 0.02], 0x5b3c24), box([0.07, 0.008, 0.01], [0, 0.176, 0.045], 0x3e2a1a)]), m));
  } else if (kind === 'frost') {
    root.add(mesh(merge([tube(0.07, 0.055, 0.04, [0, 0, 0], 0x8fa3b0, 8, 0.12), ...bands(0.068, 0.004)]), m));
    const ice = new THREE.MeshLambertMaterial({ color: 0x9fe6ff, emissive: 0x2a86b8, emissiveIntensity: 0.8, flatShading: true });
    const spikes = [0, 1, 2, 3, 4].map((i) => {
      const a = i * 1.2566;
      const h = i ? 0.09 : 0.2;
      const g = new THREE.CylinderGeometry(0.004, i ? 0.018 : 0.034, h, 5).translate(0, h / 2, 0);
      if (i) g.rotateX(0.45).rotateY(a).translate(Math.sin(a) * 0.026, 0, Math.cos(a) * 0.026);
      return g.translate(0, 0.035, 0);
    });
    turret.add(mesh(merge(spikes), ice));
  } else {
    root.add(mesh(merge([tube(0.072, 0.062, 0.09, [0, 0, 0], 0x7d7a80, 10, 0.12), tube(0.074, 0.074, 0.02, [0, 0.09, 0], 0x5f5c63, 10), ...bands(0.073, 0.02)]), m));
    turret.add(
      mesh(
        merge([ball(0.045, [0, 0.12, 0], 0x4a4650), paintedBarrel(), box([0.012, 0.03, 0.05], [-0.034, 0.12, 0.01], 0x7a5433), box([0.012, 0.03, 0.05], [0.034, 0.12, 0.01], 0x7a5433)]),
        m,
      ),
    );
  }
  root.add(turret);
  root.scale.setScalar(1 + 0.12 * (level - 1));
  return { root, turret };
}

const paintedBarrel = () =>
  merge([tube(0.026, 0.021, 0.1, [0, 0, 0], 0x3c3944, 10), tube(0.028, 0.028, 0.014, [0, 0.09, 0], 0xe8b23c, 10)]).rotateX(Math.PI / 2 - 0.35).translate(0, 0.125, 0.01);
