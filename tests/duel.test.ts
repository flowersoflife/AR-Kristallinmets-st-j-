import { describe, expect, it } from 'vitest';
import { bearingDeg, destination, distanceM } from '../src/core/geo';
import { RULES, aimCheck, newGameCode, pickTarget, wrap180 } from '../src/duel/rules';

const me = { lat: 60.4, lon: 25.1 };

describe('loitsukaksintaistelun säännöt', () => {
  it('destination palauttaa pisteen oikeaan suuntaan ja etäisyydelle', () => {
    const p = destination(me, 135, 80);
    expect(distanceM(me, p)).toBeCloseTo(80, 0);
    expect(bearingDeg(me, p)).toBeCloseTo(135, 0);
  });
  it('suoraan kohteeseen tähdätty loitsu osuu', () => {
    const t = destination(me, 40, 50);
    expect(aimCheck(me, 40, t).hit).toBe(true);
  });
  it('30° ohi 50 m päässä ei osu', () => {
    const t = destination(me, 40, 50);
    expect(aimCheck(me, 70, t).hit).toBe(false);
  });
  it('lähellä toleranssi on suurempi kuin kaukana', () => {
    const near = aimCheck(me, 0, destination(me, 0, 15)).toleranceDeg;
    const far = aimCheck(me, 0, destination(me, 0, 100)).toleranceDeg;
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThanOrEqual(RULES.minToleranceDeg);
  });
  it('kantaman ulkopuolelle ei osu', () => {
    expect(aimCheck(me, 0, destination(me, 0, RULES.rangeM + 20)).hit).toBe(false);
  });
  it('pickTarget valitsee tarkimmin tähdätyn', () => {
    const a = { id: 'a', pos: destination(me, 10, 60) };
    const b = { id: 'b', pos: destination(me, 2, 60) };
    expect(pickTarget(me, 0, [a, b])?.target.id).toBe('b');
  });
  it('wrap180 ja pelikoodi', () => {
    expect(wrap180(350)).toBe(-10);
    expect(newGameCode()).toMatch(/^[A-Z]{4}$/);
  });
});
