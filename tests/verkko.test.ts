import { describe, expect, it } from 'vitest';
import { Board, SHADE, crosses, places, within } from '../src/home/games/verkko';
import { homeFromBoxes } from '../src/home/scan/build';
import { Home } from '../src/home/scan/home';
import { MODELS } from '../src/home/scan/rooms';

const EMPTY = { corners: [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }], height: 2.5 };
const room = (boxes: Parameters<typeof homeFromBoxes>[2] = []) => new Home(homeFromBoxes(EMPTY.corners, EMPTY.height, boxes));
const at = (x: number, z: number, y = 0) => ({ x, y, z });

describe('Valon verkon säännöt', () => {
  it('janat leikkaavat vain keskeltä, eivät yhteisestä päästä', () => {
    const [a, b, c, d] = [at(0, 0), at(1, 1), at(0, 1), at(1, 0)];
    expect(crosses(a, b, c, d)).toBe(true);
    expect(crosses(a, b, a, d)).toBe(false);
    expect(crosses(a, c, b, d)).toBe(false);
    expect(within(at(0.2, 0.2), a, c, d)).toBe(true);
    expect(within(at(0.8, 0.8), a, c, d)).toBe(false);
  });

  it('kolme toisensa näkevää prismaa sytyttää kentän, jonka ala on kolmion ala', () => {
    const b = new Board(room());
    for (const p of [at(0, 0), at(0.95, 0), at(0, 0.95)]) b.play(b.plan(1, p));
    expect(b.links).toHaveLength(3);
    expect(b.fields).toHaveLength(1);
    expect(b.share(1) * 16).toBeCloseTo(0.45, 1);
    expect(b.share(2)).toBe(0);
  });

  it('huonekalu katkaisee säteen lattialla mutta ei sen yli', () => {
    const wall = [{ x: 0.5, z: 0, w: 0.2, d: 1.6, y0: 0, y1: 0.4, yaw: 0 }];
    const b = new Board(room(wall));
    b.play(b.plan(1, at(0, 0)));
    const low = b.plan(1, at(1, 0));
    expect(low.links).toHaveLength(0);
    expect(low.lost[0].why).toBe('este');
    // Säde lähtee uudesta prismasta ja pysähtyy laatikon lähempään kylkeen.
    expect(low.lost[0].at.x).toBeGreaterThan(0.55);
    expect(low.lost[0].at.x).toBeLessThan(0.7);
    b.play(b.plan(1, at(-0.6, 0), 0.5));
    expect(b.plan(1, at(1, 0), 0.5).links.length).toBeGreaterThan(0);
  });

  it('säteet eivät risteä ja vihollisen kenttään ei voi rakentaa', () => {
    const b = new Board(room());
    b.play(b.plan(2, at(0, -0.6)));
    b.play(b.plan(2, at(0, 0.6)));
    b.play(b.plan(1, at(-0.5, 0)));
    const m = b.plan(1, at(0.5, 0));
    expect(m.links).toHaveLength(0);
    expect(m.lost[0].why).toBe('risteys');
    expect(m.lost[0].at.x).toBeCloseTo(0, 1);
    b.play(b.plan(2, at(1, 0)));
    expect(b.fields).toHaveLength(1);
    expect(b.plan(1, at(0.3, 0)).ok).toBe(false);
  });

  it('kenttä vangitsee sisäänsä jäävän yksinäisen prisman', () => {
    const b = new Board(room());
    b.play(b.plan(2, at(0, 0)));
    b.play(b.plan(1, at(-0.6, -0.4)));
    b.play(b.plan(1, at(0.6, -0.4)));
    const m = b.plan(1, at(0, 0.6));
    expect(m.taken).toHaveLength(1);
    b.play(m);
    expect(b.prisms.filter((p) => p.owner === 2)).toHaveLength(0);
    expect(b.share(1)).toBeGreaterThan(0.03);
  });

  it('varjopatsas katkaisee vain vihollisen säteet läheltä ja estää uudet', () => {
    const b = new Board(room());
    for (const p of [at(-0.6, 0), at(0.6, 0), at(0, 1)]) b.play(b.plan(1, p));
    expect(b.fields).toHaveLength(1);
    const r = b.shade(2, at(0, -SHADE * 0.8));
    expect(r.links).toHaveLength(1);
    expect(b.fields).toHaveLength(0);
    expect(b.share(1)).toBe(0);
    expect(b.plan(1, at(0, -0.9)).links.some((q) => q.x === 0)).toBe(false);
  });

  it('kiteestä saa lisäpisteet, ja kopio ei muuta alkuperäistä', () => {
    const b = new Board(room(), [at(0.3, 0.3)]);
    b.play(b.plan(1, at(0, 0)));
    b.play(b.plan(1, at(0.9, 0)));
    const m = b.plan(1, at(0, 0.9));
    expect(m.gems).toBe(1);
    const c = b.clone();
    c.play(m);
    expect(c.gemsOf(1)).toBe(1);
    expect(b.fields).toHaveLength(0);
    expect(b.share(1)).toBe(0);
  });

  it('jokaisesta mallihuoneesta löytyy ehdokkaita, ja vuoropeli pysyy tasoverkkona', () => {
    for (const r of Object.values(MODELS)) {
      const home = new Home(homeFromBoxes(r.corners, r.height, r.boxes));
      const list = places(home, 1.72);
      expect(list.length).toBeGreaterThan(25);
      expect(list.length).toBeLessThanOrEqual(135);
      const b = new Board(home);
      for (let i = 0; i < 14; i++) {
        const { m } = b.best(((i % 2) + 1) as 1 | 2, list, 2, i % 2);
        if (m?.ok) b.play(m);
      }
      for (const p of b.links) for (const q of b.links) if (p !== q) expect(crosses(p.a, p.b, q.a, q.b)).toBe(false);
      expect(b.share(1) + b.share(2)).toBeGreaterThan(0.15);
      expect(b.share(1) + b.share(2)).toBeLessThanOrEqual(1);
    }
  });
});
