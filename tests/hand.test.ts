import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SteadyDir, pinching, placeHand } from '../src/room/hand/gesture';
import { eyeViews } from '../src/room/glasses';
import { Shell } from '../src/room/walls';

/** Käsi, jonka kämmen on 10 cm ja peukalon ja etusormen väli gap metriä. */
function metric(gap: number): Float32Array {
  const m = new Float32Array(63);
  m.set([0, 0.05, 0], 0);
  m.set([0, -0.05, 0], 27);
  m.set([0, -0.08, 0], 12);
  m.set([gap, -0.08, 0], 24);
  return m;
}

describe('käsiohjaus', () => {
  it('nipistys alkaa tiukasti ja irtoaa löysästi', () => {
    expect(pinching(metric(0.02), false)).toBe(true);
    expect(pinching(metric(0.04), false)).toBe(false);
    expect(pinching(metric(0.04), true)).toBe(true);
    expect(pinching(metric(0.06), true)).toBe(false);
  });

  it('kuvan piste osuu samaan kohtaan ruudulla, ja etäisyys tulee kämmenen koosta', () => {
    const cam = new THREE.PerspectiveCamera(60, 0.5, 0.05, 100);
    cam.position.set(1, 1.5, 2);
    cam.rotation.set(-0.3, 0.7, 0.2, 'YXZ');
    cam.updateMatrixWorld(true);
    const m = metric(0.02);
    const px = new Float32Array(63).fill(0.5);
    const place = (size: number) => {
      px.set([0.3, 0.6 + size / 2, 0], 0);
      px.set([0.3, 0.6 - size / 2, 0], 27);
      px.set([0.7, 0.2, 0], 24);
      const out = Array.from({ length: 21 }, () => new THREE.Vector3());
      return { out, dist: placeHand(px, m, cam.projectionMatrixInverse, cam.matrixWorld, out) };
    };
    const near = place(0.3);
    const v = near.out[8].clone().project(cam);
    expect(v.x).toBeCloseTo(0.4, 4);
    expect(v.y).toBeCloseTo(0.6, 4);
    expect(place(0.15).dist).toBeCloseTo(near.dist * 2, 3);
  });

  it('suodin vaimentaa tärinän mutta seuraa liikettä', () => {
    const s = new SteadyDir();
    const at = (a: number) => new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
    let worst = 0;
    for (let i = 0; i < 60; i++) {
      s.add(at(i % 2 ? 0.01 : -0.01), 0.05);
      if (i > 20) worst = Math.max(worst, s.dir.angleTo(at(0)));
    }
    expect(worst).toBeLessThan(0.007);
    for (let i = 0; i < 8; i++) s.add(at(0.5), 0.05);
    expect(s.dir.angleTo(at(0.5))).toBeLessThan(0.05);
  });
});

describe('lasitila', () => {
  const cam = (w: number, h: number) => new THREE.PerspectiveCamera(60, w / h, 0.05, 400).projectionMatrix.elements;

  it('jakaa ruudun pitkän sivun suunnassa ja siirtää silmiä samaan suuntaan', () => {
    const [a, b] = eyeViews(800, 400, cam(800, 400), 0.15, 0.05, 400);
    expect([a.rect, b.rect]).toEqual([[0, 0, 400, 400], [400, 0, 400, 400]]);
    expect(b.offset.x - a.offset.x).toBeCloseTo(0.063);
    const [c, d] = eyeViews(400, 800, cam(400, 800), 0.15, 0.05, 400);
    expect([c.rect, d.rect]).toEqual([[0, 0, 400, 400], [0, 400, 400, 400]]);
    expect(d.offset.y - c.offset.y).toBeCloseTo(0.063);
  });

  it('kuvan keskikohdat ovat linssien välin päässä toisistaan ja kuvasuhde säilyy', () => {
    const [a, b] = eyeViews(1000, 460, cam(1000, 460), 0.15, 0.05, 400);
    const x = (v: typeof a) => {
      const p = new THREE.Vector3(0, 0, -5).applyMatrix4(v.proj);
      return ((v.rect[0] + ((p.x + 1) / 2) * v.rect[2]) / 1000) * 0.15;
    };
    expect(x(b) - x(a)).toBeCloseTo(0.063, 4);
    expect(a.proj.elements[0] * a.rect[2]).toBeCloseTo(a.proj.elements[5] * a.rect[3], 3);
  });
});

describe('lattian laatat', () => {
  it('osuma mihin tahansa kohtaan laattaa murtaa sen, myös kulmassa', () => {
    const shell = () => new Shell([{ x: -2, z: -1.5 }, { x: 2, z: -1.5 }, { x: 2, z: 1.5 }, { x: -2, z: 1.5 }], 2.5, false).floor;
    for (let i = 0; i < 200; i++) {
      const f = shell();
      const u = 0.1 + ((i * 0.377) % 3.8);
      const v = 0.1 + ((i * 0.213) % 2.8);
      f.smash(u, v, 0.27);
      expect(f.isOpen(u, v)).toBe(true);
    }
  });
});
