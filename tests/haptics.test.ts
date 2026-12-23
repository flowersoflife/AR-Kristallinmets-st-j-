import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Haptics } from '../src/home/engine/haptics';

const calls: number[][] = [];
beforeEach(() => {
  calls.length = 0;
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('navigator', { vibrate: (p: number | number[]) => calls.push([p].flat()) });
});

describe('värinä', () => {
  it('vaimea tai mitätön tapahtuma ei tunnu', () => {
    const f = new Haptics();
    expect(f.play('knock', 0.3, 0)).toBe(false);
    expect(f.play('coin', 1, 100)).toBe(false);
    expect(calls).toHaveLength(0);
  });
  it('heikko ei katkaise vahvaa, mutta vahva saa ohittaa heikon', () => {
    const f = new Haptics();
    expect(f.play('place', 1, 0)).toBe(true);
    expect(f.play('crash', 1, 61)).toBe(true);
    expect(f.play('tap', 1, 125)).toBe(false);
    expect(f.play('knock', 1, 170)).toBe(false);
    expect(f.play('knock', 1, 300)).toBe(true);
    expect(calls).toHaveLength(3);
    // Samalla hetkellä kaksi ääntä: vahvempi jää voimaan.
    f.play('thud', 1, 900);
    f.play('hiss', 1, 900);
    expect(calls).toHaveLength(5);
  });
  it('asetus muistetaan', () => {
    new Haptics().toggle();
    const f = new Haptics();
    expect(f.on).toBe(false);
    expect(f.play('win', 1, 0)).toBe(false);
    f.toggle();
    expect(new Haptics().on).toBe(true);
  });
});
