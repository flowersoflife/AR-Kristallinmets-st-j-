import * as THREE from 'three';
import type { BugKind } from './match';

export const BUG_NAMES: Record<BugKind, string> = { fly: 'Tulikärpänen', beetle: 'Kivikuoriainen', spider: 'Hämähäkki' };
/** Osuma-alueen säde metreinä. */
export const BUG_RADIUS: Record<BugKind, number> = { fly: 0.32, beetle: 0.45, spider: 0.42 };

/** Apuötökän malli. Omistajan väri näkyy silmissä ja selässä, jotta puoli erottuu. */
export class BugModel {
  readonly group = new THREE.Group();
  hurt = 0;
  private readonly body = new THREE.Group();
  private readonly legs: { o: THREE.Object3D; phase: number; side: number }[] = [];
  private readonly wings: THREE.Object3D[] = [];
  private readonly mats: THREE.MeshLambertMaterial[] = [];

  constructor(readonly kind: BugKind, color: string) {
    this.group.add(this.body);
    const own = this.mat(color, 0.75);
    if (kind === 'fly') {
      const dark = this.mat(0x3a2436, 0.15);
      const wing = new THREE.MeshLambertMaterial({ color: 0xcfe9ff, emissive: 0x88bbee, emissiveIntensity: 0.4, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
      this.ball(0.12, dark, 0, 0.02, 0.1);
      this.ball(0.15, this.mat(0xffa53a, 1), 0, -0.02, -0.14, [0.9, 0.9, 1.5]);
      this.ball(0.09, dark, 0, 0.06, 0.25);
      for (const s of [-1, 1]) {
        this.ball(0.045, own, 0.055 * s, 0.09, 0.31);
        const w = new THREE.Group();
        w.position.set(0.05 * s, 0.12, 0.05);
        const m = new THREE.Mesh(new THREE.CircleGeometry(0.2, 18).scale(1.5, 0.7, 1).rotateX(-Math.PI / 2), wing);
        m.position.set(0.28 * s, 0, -0.06);
        w.add(m);
        this.body.add(w);
        this.wings.push(w);
      }
      this.mats.push(wing);
      wing.userData.glow = 0.4;
    } else if (kind === 'beetle') {
      const stone = this.mat(0x7e8594, 0.12);
      const dark = this.mat(0x3d414e, 0.1);
      this.ball(0.4, stone, 0, 0.3, -0.05, [1, 0.72, 1.2]);
      this.ball(0.13, own, 0, 0.56, -0.08, [0.5, 0.5, 2.2]);
      this.ball(0.2, dark, 0, 0.24, 0.42);
      for (const s of [-1, 1]) this.ball(0.05, own, 0.1 * s, 0.33, 0.57);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.42, 10), stone);
      horn.position.set(0, 0.46, 0.62);
      horn.rotation.x = 0.7;
      this.body.add(horn);
      this.addLegs(3, 0.34, 0.5, 0.045, dark);
    } else {
      const fur = this.mat(0x33283f, 0.18);
      this.ball(0.27, fur, 0, 0.36, -0.24, [1, 0.9, 1.15]);
      this.ball(0.1, own, 0, 0.56, -0.26, [1, 0.5, 1.6]);
      this.ball(0.17, fur, 0, 0.32, 0.12);
      for (const [x, y, r] of [[0.05, 0.37, 0.035], [-0.05, 0.37, 0.035], [0.1, 0.34, 0.024], [-0.1, 0.34, 0.024]]) this.ball(r, own, x, y, 0.27);
      for (const s of [-1, 1]) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.13, 8).rotateX(Math.PI), this.mat(0xf2e9d8, 0.3));
        f.position.set(0.045 * s, 0.2, 0.26);
        this.body.add(f);
      }
      this.addLegs(4, 0.3, 0.75, 0.026, fur);
    }
  }

  private mat(color: THREE.ColorRepresentation, glow: number): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: glow });
    m.userData.glow = glow;
    this.mats.push(m);
    return m;
  }
  private ball(r: number, m: THREE.Material, x: number, y: number, z: number, s: [number, number, number] = [1, 1, 1]): void {
    const o = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 13).scale(...s), m);
    o.position.set(x, y, z);
    this.body.add(o);
  }
  /** Nivelletyt jalat: reisi ylös ja sääri maahan. */
  private addLegs(pairs: number, y: number, reach: number, r: number, m: THREE.Material): void {
    for (let i = 0; i < pairs; i++) {
      for (const s of [-1, 1]) {
        const g = new THREE.Group();
        g.position.set(0, y, 0.18 - (i / (pairs - 1)) * 0.36);
        g.rotation.y = s * (0.55 - (i / (pairs - 1)) * 1.1) * -1;
        const knee = new THREE.Vector3(reach * 0.55 * s, reach * 0.32, 0);
        const foot = new THREE.Vector3(reach * s, -y, 0);
        for (const [a, b] of [[new THREE.Vector3(), knee], [knee, foot]]) {
          const part = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.7, r, a.distanceTo(b), 7), m);
          part.position.copy(a).add(b).multiplyScalar(0.5);
          part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
          g.add(part);
        }
        this.body.add(g);
        this.legs.push({ o: g, phase: i * 1.6 + (s > 0 ? Math.PI : 0), side: g.rotation.y });
      }
    }
  }

  update(dt: number, t: number, moving: boolean): void {
    this.hurt = Math.max(0, this.hurt - dt * 3);
    this.wings.forEach((w, i) => (w.rotation.z = (i ? 1 : -1) * Math.sin(t * 55) * 0.7));
    for (const l of this.legs) {
      const p = t * (moving ? 16 : 1.5) + l.phase;
      l.o.rotation.y = l.side + Math.sin(p) * (moving ? 0.3 : 0.04);
      l.o.position.y += (Math.max(0, Math.cos(p)) * (moving ? 0.07 : 0.01) + (this.kind === 'beetle' ? 0.34 : 0.3) - l.o.position.y) * 0.6;
    }
    this.body.position.x = Math.sin(t * 60) * 0.06 * this.hurt;
    for (const m of this.mats) m.emissiveIntensity = (m.userData.glow as number) + this.hurt;
  }

  dispose(): void {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of this.mats) m.dispose();
  }
}
