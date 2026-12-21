import { describe, expect, it } from 'vitest';
import { distanceM } from '../src/core/geo';
import { Arena, DEFAULT_ARENA, spawnCrystals } from '../src/game/arena';

const c = { lat: 60.4, lon: 25.1 };

describe('arena', () => {
  it('kristallit ovat alueen sisällä ja riittävän kaukana toisistaan', () => {
    const cr = spawnCrystals(c, DEFAULT_ARENA);
    expect(cr).toHaveLength(DEFAULT_ARENA.count);
    for (const a of cr) {
      const d = distanceM(c, a.pos);
      expect(d).toBeLessThanOrEqual(DEFAULT_ARENA.radiusM);
      expect(d).toBeGreaterThanOrEqual(DEFAULT_ARENA.minFromStartM - 0.5);
      for (const b of cr) {
        if (a !== b) expect(distanceM(a.pos, b.pos)).toBeGreaterThanOrEqual(DEFAULT_ARENA.minSpacingM - 0.5);
      }
    }
  });
  it('sama siemen tuottaa saman alueen', () => {
    expect(spawnCrystals(c, DEFAULT_ARENA)).toEqual(spawnCrystals(c, DEFAULT_ARENA));
  });
  it('nearest ohittaa kerätyt', () => {
    const a = new Arena(c);
    const first = a.nearest(c)!;
    first.crystal.collected = true;
    expect(a.nearest(c)!.crystal.id).not.toBe(first.crystal.id);
  });
});
