import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { WallWorks } from '../src/home/engine/breach';
import type { Fx } from '../src/home/engine/fx';
import type { Toys } from '../src/home/engine/toys';
import { homeFromBoxes } from '../src/home/scan/build';
import { Home } from '../src/home/scan/home';
import { MODELS, type ModelName } from '../src/home/scan/rooms';

/** Kappalevarasto, joka vain kirjaa mallien nimet ja paikat. */
class FakeToys {
  names = new Map<number, string>();
  at = new Map<number, THREE.Matrix4>();
  private n = 0;
  add(name: string): number {
    if (!/^tiili[0-2]$/.test(name)) throw new Error(`Malli puuttuu: ${name}`);
    this.names.set(++this.n, name);
    return this.n;
  }
  set(id: number, m: THREE.Matrix4): void {
    this.at.set(id, m.clone());
  }
  remove(id: number): void {
    if (!this.names.delete(id)) throw new Error('Kappale poistettiin kahdesti');
    this.at.delete(id);
  }
}

describe('reiät seiniin', () => {
  it('reiän voi avata ja muurata jokaisen seinän joka kohdassa', () => {
    for (const name of Object.keys(MODELS) as ModelName[]) {
      const m = MODELS[name];
      const home = new Home({ ...homeFromBoxes(m.corners, m.height, m.boxes), things: [] });
      const toys = new FakeToys();
      const works = new WallWorks(home, toys as unknown as Toys, { burst: () => {} } as unknown as Fx);
      for (let w = 0; w < home.walls; w++)
        for (let u = 0.05; u < home.wallLength(w); u += 0.17) {
          const b = works.plan(w, u, 0, 0.5, 0.56);
          works.crack(b, 1);
          for (let i = 0; i < 200 && !works.open(b, 2); i++);
          expect(works.openness(b)).toBe(1);
          works.repair(b, 999);
          expect(works.openness(b)).toBe(0);
        }
      // Lentäneet tiilet häviävät lattialta vähitellen.
      for (let i = 0; i < 200; i++) works.update(0.05);
      expect(toys.names.size, name).toBe(0);
    }
  });
  it('reiän reunatiilet ovat reiän vieressä, myös huoneen ensimmäisessä nurkassa', () => {
    const m = MODELS.living;
    const home = new Home({ ...homeFromBoxes(m.corners, m.height, m.boxes), things: [] });
    for (const [w, u] of [[0, 0.2], [0, home.wallLength(0) - 0.2], [home.walls - 1, home.wallLength(home.walls - 1) - 0.2], [1, 1]] as const) {
      const toys = new FakeToys();
      const works = new WallWorks(home, toys as unknown as Toys, { burst: () => {} } as unknown as Fx);
      works.open(works.plan(w, u, 0, 0.5, 0.56), 999);
      for (let i = 0; i < 200; i++) works.update(0.05);
      const c = home.wallPoint(w, u, 0.28);
      expect(toys.at.size).toBeGreaterThan(4);
      for (const q of toys.at.values()) expect(Math.hypot(q.elements[12] - c.x, q.elements[14] - c.z)).toBeLessThan(0.75);
    }
  });
});
