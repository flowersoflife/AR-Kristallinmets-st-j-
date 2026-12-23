import * as THREE from 'three';

/** Pelaajan hahmo numeroina: laji, pääväri, korosteväri, päähine ja varuste. */
export interface Look {
  kind: number;
  main: number;
  trim: number;
  hat: number;
  gear: number;
}

export const KINDS = ['Velho', 'Ritari', 'Peikko', 'Robotti', 'Kettu', 'Luuranko'];
export const HATS = ['Ei mitään', 'Velhonhattu', 'Kruunu', 'Sarvet', 'Huppu'];
export const GEAR = ['Ei mitään', 'Sauva', 'Miekka', 'Siivet', 'Viitta'];
export const PAINTS = ['#8a5cff', '#e0484f', '#2f8fe8', '#2fae6b', '#f0a02c', '#e86bb4', '#e9e6df', '#2b2f42'];

const SIZES: Record<keyof Look, number> = { kind: KINDS.length, main: PAINTS.length, trim: PAINTS.length, hat: HATS.length, gear: GEAR.length };
const KEYS = Object.keys(SIZES) as (keyof Look)[];
const STORE = 'taikapallot.hahmo';

export const packLook = (l: Look): number[] => KEYS.map((k) => l[k]);
/** Lukee hahmon viestistä. Kelvoton arvo korvataan, jotta kaverin outo viesti ei kaada peliä. */
export function unpackLook(v: unknown): Look {
  const a = Array.isArray(v) ? v : [];
  const at = (i: number, or: number) => (Number.isInteger(a[i]) && a[i] >= 0 && a[i] < SIZES[KEYS[i]] ? (a[i] as number) : or);
  return { kind: at(0, 0), main: at(1, 0), trim: at(2, 4), hat: at(3, 1), gear: at(4, 1) };
}
export function randomLook(rnd: () => number = Math.random): Look {
  const l = unpackLook(KEYS.map((k) => Math.floor(rnd() * SIZES[k])));
  if (l.trim === l.main) l.trim = (l.main + 3) % PAINTS.length;
  return l;
}
export function loadLook(): Look {
  try {
    const saved = localStorage.getItem(STORE);
    if (saved) return unpackLook(JSON.parse(saved));
  } catch {
    /* rikkinäinen tallenne: arvotaan uusi */
  }
  const l = randomLook();
  saveLook(l);
  return l;
}
export const saveLook = (l: Look): void => localStorage.setItem(STORE, JSON.stringify(packLook(l)));

/** Hahmon puolikas korkeus: origo on vartalon keskellä ja jalat kohdassa -HALF. */
export const HALF = 0.88;

export class Avatar {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly arms: THREE.Object3D[] = [];
  private readonly legs: THREE.Object3D[] = [];
  private readonly wings: THREE.Object3D[] = [];
  private tail: THREE.Object3D | null = null;
  private readonly mats: THREE.MeshLambertMaterial[] = [];
  private walk = 0;

  constructor(readonly look: Look) {
    this.group.add(this.body);
    this.build();
  }

  private mat(color: THREE.ColorRepresentation, glow = 0.16): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: glow, side: THREE.DoubleSide });
    m.userData.glow = glow;
    this.mats.push(m);
    return m;
  }

  private add(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z = 0, parent: THREE.Object3D = this.body): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  /** Raaja, joka kääntyy yläpäästään. */
  private limb(x: number, y: number, len: number, r: number, mat: THREE.Material, into: THREE.Object3D[], end?: { mat: THREE.Material; r: number }): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, y, 0);
    this.add(new THREE.CapsuleGeometry(r, len - r, 4, 10), mat, 0, -len / 2, 0, g);
    if (end) this.add(new THREE.SphereGeometry(end.r, 12, 9), end.mat, 0, -len, 0.02, g);
    this.body.add(g);
    into.push(g);
    return g;
  }

  // Hahmo katsoo +z-suuntaan.
  private build(): void {
    const { kind, hat, gear } = this.look;
    const main = this.mat(PAINTS[this.look.main]);
    const trim = this.mat(PAINTS[this.look.trim], 0.3);
    const dark = this.mat(new THREE.Color(PAINTS[this.look.main]).multiplyScalar(0.45), 0.1);
    const eye = this.mat(kind === 4 || kind === 0 ? 0x1a1420 : PAINTS[this.look.trim], kind === 4 || kind === 0 ? 0 : 1);
    const sphere = (r: number) => new THREE.SphereGeometry(r, 18, 13);
    const eyes = (y: number, z: number, dx: number, r: number, m: THREE.Material = eye) => {
      for (const s of [-1, 1]) this.add(sphere(r), m, dx * s, y, z);
    };
    let headY = 0.66;
    let headR = 0.16;

    if (kind === 0) {
      const skin = this.mat(0xe8b48c, 0.12);
      const hair = this.mat(0xeeeae2, 0.2);
      this.add(new THREE.CylinderGeometry(0.17, 0.4, 1.3, 20), main, 0, -0.2);
      this.add(new THREE.CylinderGeometry(0.39, 0.41, 0.09, 20), trim, 0, -0.81);
      this.add(new THREE.TorusGeometry(0.24, 0.028, 8, 22).rotateX(Math.PI / 2), trim, 0, 0.05);
      this.add(sphere(headR), skin, 0, headY);
      this.add(new THREE.ConeGeometry(0.12, 0.44, 14).rotateX(Math.PI - 0.25), hair, 0, headY - 0.27, 0.17);
      this.add(sphere(0.035), skin, 0, headY - 0.01, 0.165);
      eyes(headY + 0.035, 0.145, 0.06, 0.02);
      for (const s of [-1, 1]) this.limb(0.24 * s, 0.4, 0.55, 0.085, main, this.arms, { mat: skin, r: 0.07 }).rotation.z = 0.22 * s;
    } else if (kind === 1) {
      const steel = this.mat(0xaeb6c4, 0.12);
      this.add(new THREE.CylinderGeometry(0.27, 0.2, 0.5, 14), steel, 0, 0.2);
      this.add(new THREE.BoxGeometry(0.26, 0.52, 0.44), main, 0, 0.17);
      this.add(new THREE.CylinderGeometry(0.22, 0.3, 0.24, 14), main, 0, -0.15);
      for (const s of [-1, 1]) this.add(sphere(0.12), steel, 0.3 * s, 0.4);
      this.add(new THREE.CylinderGeometry(0.155, 0.17, 0.32, 16), steel, 0, headY);
      this.add(new THREE.SphereGeometry(0.155, 16, 8, 0, 6.29, 0, 1.57), steel, 0, headY + 0.16);
      this.add(new THREE.BoxGeometry(0.22, 0.035, 0.06), eye, 0, headY + 0.04, 0.14);
      if (hat === 0) this.add(new THREE.ConeGeometry(0.05, 0.3, 10), trim, 0, headY + 0.42);
      for (const s of [-1, 1]) {
        this.limb(0.32 * s, 0.36, 0.56, 0.075, steel, this.arms, { mat: dark, r: 0.08 });
        this.limb(0.12 * s, -0.2, 0.64, 0.095, steel, this.legs, { mat: dark, r: 0.1 });
      }
      headR = 0.17;
    } else if (kind === 2) {
      const skin = this.mat(0x6f9a4e, 0.14);
      const tusk = this.mat(0xf4ecd2, 0.2);
      this.add(sphere(0.34).scale(1, 1.05, 0.85), skin, 0, 0.12);
      this.add(new THREE.CylinderGeometry(0.31, 0.36, 0.3, 14), main, 0, -0.18);
      this.add(new THREE.TorusGeometry(0.35, 0.045, 8, 28).rotateX(Math.PI / 2).scale(1, 1, 0.86).rotateZ(0.7), dark, 0, 0.12);
      headY = 0.58;
      headR = 0.21;
      this.add(sphere(headR).scale(1.1, 0.95, 1), skin, 0, headY);
      this.add(sphere(0.07), skin, 0, headY - 0.02, 0.22);
      eyes(headY + 0.07, 0.185, 0.085, 0.032);
      for (const s of [-1, 1]) {
        this.add(new THREE.ConeGeometry(0.028, 0.12, 8), tusk, 0.085 * s, headY - 0.08, 0.19);
        this.add(new THREE.ConeGeometry(0.06, 0.22, 8).rotateZ(-1.35 * s), skin, 0.28 * s, headY + 0.03);
        this.limb(0.37 * s, 0.32, 0.66, 0.105, skin, this.arms, { mat: skin, r: 0.13 });
        this.limb(0.17 * s, -0.3, 0.52, 0.125, skin, this.legs, { mat: skin, r: 0.13 });
      }
    } else if (kind === 3) {
      const metal = this.mat(0x7d8798, 0.12);
      this.add(new THREE.BoxGeometry(0.5, 0.52, 0.32), main, 0, 0.17);
      this.add(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 18).rotateX(Math.PI / 2), trim, 0, 0.22, 0.17);
      this.add(new THREE.BoxGeometry(0.34, 0.16, 0.26), metal, 0, -0.18);
      this.add(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 10), metal, 0, 0.47);
      this.add(new THREE.BoxGeometry(0.34, 0.28, 0.28), main, 0, headY);
      this.add(new THREE.BoxGeometry(0.28, 0.12, 0.02), dark, 0, headY + 0.03, 0.145);
      eyes(headY + 0.03, 0.155, 0.07, 0.035);
      if (hat === 0) {
        this.add(new THREE.CylinderGeometry(0.01, 0.01, 0.18, 6), metal, 0, headY + 0.22);
        this.add(sphere(0.035), trim, 0, headY + 0.32);
      }
      for (const s of [-1, 1]) {
        this.limb(0.33 * s, 0.36, 0.56, 0.06, metal, this.arms, { mat: main, r: 0.09 });
        this.limb(0.13 * s, -0.24, 0.6, 0.07, metal, this.legs, { mat: main, r: 0.11 });
      }
      headR = 0.18;
    } else if (kind === 4) {
      const fur = this.mat(0xd9722e, 0.16);
      const white = this.mat(0xf6efe4, 0.2);
      this.add(new THREE.CapsuleGeometry(0.21, 0.34, 6, 16), main, 0, 0.14);
      this.add(new THREE.TorusGeometry(0.17, 0.045, 8, 18).rotateX(Math.PI / 2), trim, 0, 0.45);
      headR = 0.19;
      this.add(sphere(headR), fur, 0, headY);
      this.add(new THREE.ConeGeometry(0.11, 0.24, 14).rotateX(Math.PI / 2), white, 0, headY - 0.05, 0.2);
      this.add(sphere(0.032), eye, 0, headY - 0.04, 0.32);
      eyes(headY + 0.05, 0.16, 0.08, 0.026);
      for (const s of [-1, 1]) {
        this.add(new THREE.ConeGeometry(0.075, 0.2, 4), fur, 0.12 * s, headY + 0.2);
        this.limb(0.26 * s, 0.36, 0.54, 0.07, fur, this.arms, { mat: white, r: 0.075 });
        this.limb(0.11 * s, -0.2, 0.64, 0.085, dark, this.legs, { mat: fur, r: 0.095 });
      }
      this.tail = new THREE.Group();
      this.tail.position.set(0, -0.2, -0.18);
      this.add(sphere(0.14).scale(1, 2.3, 1), fur, 0, 0.22, -0.16, this.tail).rotation.x = -0.5;
      this.add(sphere(0.095).scale(1, 1.5, 1), white, 0, 0.5, -0.32, this.tail).rotation.x = -0.5;
      this.body.add(this.tail);
    } else {
      const bone = this.mat(0xefe7d3, 0.22);
      const hole = this.mat(0x15121c, 0);
      this.add(new THREE.CapsuleGeometry(0.035, 0.6, 4, 8), bone, 0, 0.14);
      for (let i = 0; i < 4; i++) this.add(new THREE.TorusGeometry(0.2 - i * 0.022, 0.024, 7, 20).rotateX(Math.PI / 2).scale(1, 1, 0.75), bone, 0, 0.38 - i * 0.095);
      this.add(new THREE.TorusGeometry(0.13, 0.05, 8, 16).rotateX(Math.PI / 2), bone, 0, -0.2);
      this.add(new THREE.CylinderGeometry(0.2, 0.32, 0.34, 14, 1, true), main, 0, -0.33);
      this.add(sphere(headR), bone, 0, headY + 0.02);
      this.add(new THREE.BoxGeometry(0.17, 0.1, 0.13), bone, 0, headY - 0.13, 0.05);
      eyes(headY + 0.03, 0.125, 0.06, 0.045, hole);
      eyes(headY + 0.03, 0.16, 0.06, 0.018);
      for (const s of [-1, 1]) {
        this.limb(0.27 * s, 0.4, 0.58, 0.035, bone, this.arms, { mat: bone, r: 0.06 });
        this.limb(0.11 * s, -0.22, 0.62, 0.042, bone, this.legs, { mat: bone, r: 0.07 });
      }
    }

    const top = headY + headR * 0.72;
    if (hat === 1) {
      this.add(new THREE.CylinderGeometry(headR * 1.75, headR * 1.85, 0.025, 26), main, 0, top);
      const cone = new THREE.ConeGeometry(headR * 1.05, 0.46, 22, 5);
      const p = cone.attributes.position;
      for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + 0.1 * Math.max(0, (p.getY(i) + 0.05) / 0.28) ** 2);
      cone.computeVertexNormals();
      this.add(cone, main, 0, top + 0.23);
      this.add(new THREE.CylinderGeometry(headR * 0.95, headR * 1.05, 0.055, 22, 1, true), trim, 0, top + 0.04);
    } else if (hat === 2) {
      const gold = this.mat(0xffc93d, 0.4);
      this.add(new THREE.CylinderGeometry(headR * 0.95, headR * 0.85, 0.08, 20, 1, true), gold, 0, top + 0.05);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        this.add(new THREE.ConeGeometry(0.035, 0.11, 6), gold, Math.cos(a) * headR * 0.92, top + 0.14, Math.sin(a) * headR * 0.92);
      }
      this.add(sphere(0.03), trim, 0, top + 0.06, headR * 0.95);
    } else if (hat === 3) {
      const horn = this.mat(0xe9dcc0, 0.2);
      for (const s of [-1, 1]) {
        const h = this.add(new THREE.TorusGeometry(0.15, 0.035, 8, 14, 1.9), horn, 0.12 * s, top + 0.12);
        h.rotation.set(0, s > 0 ? 0 : Math.PI, -0.5);
      }
    } else if (hat === 4) {
      this.add(new THREE.SphereGeometry(headR * 1.28, 20, 14, 2.3, 4.85, 0, 2.2), main, 0, headY + 0.01).rotation.y = 0;
      this.add(new THREE.ConeGeometry(headR * 0.6, 0.2, 12).rotateX(-0.9), main, 0, top + 0.08, -0.1);
    }

    if (gear === 1 || gear === 2) {
      const hand = this.arms[1];
      const g = new THREE.Group();
      g.position.set(0, -0.56, 0.08);
      hand.add(g);
      if (gear === 1) {
        this.add(new THREE.CylinderGeometry(0.02, 0.026, 1.35, 8), this.mat(0x7a5230, 0.12), 0, 0.12, 0, g);
        this.add(new THREE.OctahedronGeometry(0.085), this.mat(PAINTS[this.look.trim], 0.9), 0, 0.88, 0, g);
      } else {
        this.add(new THREE.BoxGeometry(0.06, 0.8, 0.018), this.mat(0xdfe8f5, 0.35), 0, 0.5, 0, g);
        this.add(new THREE.BoxGeometry(0.24, 0.045, 0.05), trim, 0, 0.1, 0, g);
        this.add(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 8), dark, 0, 0, 0, g);
        g.rotation.x = 0.5;
      }
      hand.rotation.x = -0.5;
      hand.userData.hold = -0.5;
    } else if (gear === 3) {
      for (const s of [-1, 1]) {
        const shape = new THREE.Shape();
        shape.moveTo(0, 0);
        shape.quadraticCurveTo(0.35, 0.6, 0.95, 0.5);
        shape.quadraticCurveTo(0.8, 0.2, 0.85, -0.1);
        shape.quadraticCurveTo(0.62, 0.02, 0.55, -0.32);
        shape.quadraticCurveTo(0.35, -0.12, 0.2, -0.38);
        shape.quadraticCurveTo(0.12, -0.15, 0, 0);
        const w = new THREE.Group();
        w.position.set(0.06 * s, 0.32, -0.2);
        w.scale.x = s;
        this.add(new THREE.ShapeGeometry(shape, 8), trim, 0, 0, 0, w);
        this.body.add(w);
        this.wings.push(w);
      }
    } else if (gear === 4) {
      this.tailCape(trim);
    }
  }

  private tailCape(mat: THREE.Material): void {
    const g = new THREE.CylinderGeometry(0.24, 0.5, 1.15, 16, 5, true, Math.PI * 0.62, Math.PI * 0.76);
    this.add(g, mat, 0, -0.13, -0.05);
  }

  /** speed = liike m/s, hurt = osuman välähdys 0–1, down = kaatunut. */
  update(dt: number, t: number, speed: number, hurt: number, down: boolean): void {
    this.walk += dt * (3 + Math.min(4, speed) * 3);
    const k = Math.min(1, speed / 1.5);
    this.body.position.y = Math.sin(t * 2.2) * 0.012 + Math.abs(Math.sin(this.walk)) * 0.035 * k;
    this.arms.forEach((a, i) => (a.rotation.x = ((a.userData.hold as number | undefined) ?? 0) + Math.sin(this.walk + i * Math.PI) * 0.6 * k + Math.sin(t * 1.7 + i) * 0.05));
    this.legs.forEach((l, i) => (l.rotation.x = Math.sin(this.walk + (i + 1) * Math.PI) * 0.6 * k));
    this.wings.forEach((w, i) => (w.rotation.y = (i ? -1 : 1) * (0.35 + Math.sin(t * 5) * 0.3)));
    if (this.tail) this.tail.rotation.z = Math.sin(t * 3) * 0.25;
    this.body.rotation.x += ((down ? -1.45 : 0) - this.body.rotation.x) * (1 - Math.exp(-dt * 8));
    this.body.position.y -= -this.body.rotation.x * 0.45;
    this.body.position.x = Math.sin(t * 60) * 0.05 * hurt;
    for (const m of this.mats) m.emissiveIntensity = (m.userData.glow as number) + hurt * 0.8;
  }

  dispose(): void {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of this.mats) m.dispose();
  }
}
