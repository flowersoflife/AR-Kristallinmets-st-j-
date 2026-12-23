import { describe, expect, it } from 'vitest';
import { FovFit, type Seen, Tracker, distFromSize, flightS, gpsClue, identify, impact, lookOf, minCrop, pickCrop, trackAt } from '../src/bolt/aim';
import { packLook, unpackLook } from '../src/bolt/avatar';
import { BOLT, Match, type MatchEvents } from '../src/bolt/match';
import type { NetMessage } from '../src/duel/net';

/** Ihminen suunnassa az (rad) etäisyydellä d (m). */
const person = (az: number, d: number, more: Partial<Seen> = {}): Seen => ({ az, el: 0, hw: Math.atan(0.27 / d), hh: Math.atan(0.88 / d), score: 0.7, cut: false, look: null, ...more });
const all = () => true;

describe('taikapallojen tähtäys', () => {
  it('etäisyys tulee ihmisen koosta', () => {
    const p = person(0, 14);
    expect(distFromSize(p.hw, p.hh, false)).toBeCloseTo(14, 3);
    expect(distFromSize(p.hw, 1, true)).toBeCloseTo(14, 3);
  });

  it('sama ihminen pysyy samana, epävarma havainto vaatii toisen', () => {
    const t = new Tracker();
    for (let i = 0; i < 10; i++) t.update(i * 0.1, [person(i * 0.012, 12), person(0.5, 20)], all);
    expect(t.solid).toHaveLength(2);
    expect(t.solid.map((x) => x.id)).toEqual([1, 2]);
    expect(t.solid[0].vaz).toBeCloseTo(0.12, 1);
    const u = new Tracker();
    u.update(0, [person(0, 30, { score: 0.3 })], all);
    expect(u.solid).toHaveLength(0);
    u.update(0.1, [person(0, 30, { score: 0.3 })], all);
    expect(u.solid).toHaveLength(0); // pensas, joka näyttää vähän ihmiseltä
    u.update(0.2, [person(0, 30, { score: 0.4 })], all);
    expect(u.solid).toHaveLength(1);
    for (let i = 3; i < 9; i++) u.update(i * 0.1, [], all);
    expect(u.tracks).toHaveLength(0);
  });

  it('pohjoissuunnan yli kulkeva ihminen ei katkea', () => {
    const t = new Tracker();
    for (let i = 0; i < 6; i++) t.update(i * 0.1, [person(Math.PI - 0.02 + i * 0.01 - (i > 1 ? 2 * Math.PI : 0), 10)], all);
    expect(t.solid).toHaveLength(1);
  });

  it('osuma ratkeaa kohteen paikasta pallon tulohetkellä', () => {
    const t = new Tracker();
    // Juoksija 10 metrin päässä, 3 m/s sivulle.
    for (let i = 0; i <= 10; i++) t.update(i * 0.1, [person(i * 0.03, 10)], all);
    const tr = t.solid[0];
    const at = trackAt(tr, 0.75, 1.05)!;
    expect(at.az).toBeCloseTo(0.225, 3);
    expect(impact({ az: 0.225, el: 0 }, at, 10, BOLT.radius.small).hit).toBe(true);
    // Lähtöhetken paikkaan ammuttu pallo menee ohi, koska kohde ehti väistää.
    const miss = impact({ az: 0, el: 0 }, at, 10, BOLT.radius.small);
    expect(miss.hit).toBe(false);
    expect(miss.side).toBe('left');
    expect(miss.missM).toBeCloseTo(2.25 - 0.2295 - BOLT.radius.small, 2);
  });

  it('odottaa osumahetken jälkeistä kuvaa eikä arvaa vanhasta', () => {
    const t = new Tracker();
    for (let i = 0; i <= 5; i++) t.update(i * 0.1, [person(0, 10)], all);
    expect(trackAt(t.solid[0], 0.6, 0.65)).toBeNull();
    expect(trackAt(t.solid[0], 0.6, 0.95)).not.toBeNull();
    expect(trackAt(t.solid[0], 1.2, 1.6)).toBeNull();
  });

  it('väistöön jää aikaa myös läheltä', () => {
    expect(flightS(3, 'ice')).toBeGreaterThan(0.4);
    expect(flightS(3, 'small')).toBeGreaterThan(0.45);
    expect(flightS(15, 'big')).toBeGreaterThan(flightS(15, 'small'));
  });

  it('leikkaus seuraa kohdetta ja etsii välillä muualta', () => {
    const min = minCrop(1920);
    expect(min).toBeCloseTo(0.133, 2);
    const c = pickCrop(1, { x: 0.2, y: 0, hy: 0.1 }, min, 0.5);
    expect([c.x, c.hy, c.hx]).toEqual([0.2, expect.closeTo(0.18), expect.closeTo(0.36)]);
    expect(pickCrop(4, { x: 0.2, y: 0, hy: 0.1 }, min, 0.5).x).toBe(0);
    expect(new Set([0, 1, 2, 5].map((n) => pickCrop(n, null, min, 0.5).hy)).size).toBe(4);
  });

  it('kuvakulma korjautuu kääntelystä, mutta kohdetta seuratessa ei', () => {
    const f = new FovFit(0.35);
    for (let i = 0; i < 40; i++) f.add(i % 2 ? 0.1 : -0.1, i % 2 ? -0.1 / 0.38 : 0.1 / 0.38);
    expect(f.half).toBeCloseTo(0.375, 2);
    const g = new FovFit(0.35);
    for (let i = 0; i < 40; i++) g.add(0.1, 0.001);
    expect(g.half).toBeCloseTo(0.35, 5);
  });
});

describe('kuka kuvassa on', () => {
  const tracks = (...s: Seen[]) => {
    const t = new Tracker();
    t.update(0, s, all);
    return t.tracks;
  };
  it('kaksinpelissä ainoa ihminen on kaveri ilman sijaintiakin', () => {
    const [a] = tracks(person(1, 10));
    identify([a], [{ id: 'liisa' }]);
    expect(a.who).toBe('liisa');
  });
  it('GPS:n mukaan väärässä suunnassa oleva on sivullinen', () => {
    const [a, b] = tracks(person(0, 30), person(1.8, 30));
    identify([a, b], [gpsClue('liisa', 1.7, 32, 5, 5)]);
    expect([a.who, b.who]).toEqual([null, 'liisa']);
  });
  it('vaatteet erottavat vierekkäiset pelaajat', () => {
    const red = [0.1, 0.4, -0.05, 0.03, 0, 0];
    const blue = [0.06, -0.05, 0.3, 0.03, 0, 0];
    const [a, b] = tracks(person(0, 12, { look: blue }), person(0.15, 12, { look: red }));
    identify([a, b], [{ ...gpsClue('punainen', 0.02, 12, 6, 6), look: red }, { ...gpsClue('sininen', 0.1, 12, 6, 6), look: blue }]);
    expect([a.who, b.who]).toEqual(['sininen', 'punainen']);
  });
  it('nimetty asu voittaa vanhan arvauksen', () => {
    const [a] = tracks(person(0, 12, { look: [0.1, 0.4, 0, 0, 0, 0] }));
    a.who = 'liisa';
    identify([a], [{ id: 'liisa' }, { id: 'antti', look: [0.1, 0.41, 0, 0, 0, 0] }]);
    expect(a.who).toBe('antti');
  });
  it('vaatteiden väri luetaan kehyksen sisältä', () => {
    const px = new Uint8Array(100 * 100 * 4).fill(120);
    for (let y = 20; y < 50; y++) for (let x = 40; x < 60; x++) px.set([220, 20, 20, 255], (y * 100 + x) * 4);
    const l = lookOf(px, 100, 100, [30, 0, 40, 100])!;
    expect(l[1]).toBeGreaterThan(0.5);
    expect(Math.abs(l[4])).toBeLessThan(0.05);
  });
});

/** Kaksi tai useampi puhelin saman välittäjän takana. */
function table(...ids: string[]) {
  const log: string[] = [];
  const nets = ids.map((id) => ({
    id,
    onMessage: (_: NetMessage) => {},
    send(type: string, data: Record<string, unknown>) {
      for (const n of nets) if (n.id !== id) n.onMessage(JSON.parse(JSON.stringify({ ...data, type, from: id })));
    },
  }));
  const ms = nets.map((n) => {
    const ev = new Proxy({} as MatchEvents, { get: (_, k) => (...a: unknown[]) => log.push(`${n.id} ${String(k)} ${a.filter((x) => typeof x !== 'object').join(' ')}`.trim()) });
    return new Match(n.id, n.id.toUpperCase(), n, ev);
  });
  const none = { gps: null, heading: null, pose: null };
  let now = 0;
  const run = (s: number) => {
    for (const end = now + s; now < end - 1e-9; ) {
      now += 0.05;
      ms.forEach((m) => m.tick(now, none));
    }
  };
  run(1);
  return { ms, run, log, nets };
}

describe('taikapallojen moninpeli', () => {
  it('erä kulkee samaan tahtiin ja pisteet täsmäävät', () => {
    const { ms: [a, b, c], run, log } = table('a', 'b', 'c');
    expect(a.rivals.size).toBe(2);
    a.startRound();
    expect(b.shoot('a', 1, 'small')).toBeNull(); // lähtölaskennassa ei ammuta
    run(BOLT.countdownS + 0.2);
    expect([a, b, c].every((m) => m.round?.started)).toBe(true);
    for (let i = 0; i < 5; i++) {
      const id = a.shoot('b', 0.8, 'small')!;
      expect(id).toBeTruthy();
      expect(b.incoming.at(-1)?.atMe).toBe(true);
      expect(c.incoming.at(-1)?.atMe).toBe(false);
      a.hit(id, 'b', 'small');
      a.hit(id, 'b', 'small'); // sama osuma kahdesti ei vie elämää kahdesti
      run(1);
    }
    expect(b.down).toBe(true);
    expect(a.score).toBe(5 * BOLT.points.small + BOLT.points.down);
    expect(b.shoot('a', 1, 'small')).toBeNull();
    run(BOLT.downS);
    expect(b.hp).toBe(100);
    run(BOLT.roundS);
    expect(a.round).toBeNull();
    expect(c.ranks().map((r) => r.id)).toEqual(['a', 'c', 'b']);
    expect(log.filter((l) => l.includes('round end'))).toHaveLength(3);
  });

  it('kilpi torjuu, ja sen takaa ei ammuta', () => {
    const { ms: [a, b], run } = table('a', 'b');
    const id = a.shoot('b', 0.5, 'big')!;
    expect(b.raiseShield()).toBe(true);
    const seen = () => a.rivals.get('b')!.shieldUntil;
    const until = seen();
    expect(until).toBeGreaterThan(0); // kaveri näkee kilven
    expect(b.shoot('a', 1, 'small')).toBeNull();
    a.hit(id, 'b', 'big');
    expect(b.hp).toBe(100);
    expect(a.score).toBe(0);
    run(2);
    expect(seen()).toBe(until); // tilaviesti ei pidennä eikä pyyhi kilpeä
    expect(b.raiseShield()).toBe(false);
    a.hit(a.shoot('b', 0.5, 'big')!, 'b', 'big');
    expect(b.hp).toBe(55);
  });

  it('myöhässä tullut pääsee käynnissä olevaan erään, ja kaksi aloitusta sulautuu yhdeksi', () => {
    const { ms: [a, b], run, nets } = table('a', 'b');
    a.startRound();
    nets[1].send('go', { r: ['b-9', 5, 185] });
    run(6);
    expect(a.round?.id).toBe(b.round?.id);
  });

  it('rikkinäiset viestit eivät kaada peliä', () => {
    const { ms: [a], nets } = table('a', 'b');
    for (const [t, d] of [['hit', {}], ['st', { hp: 'x', r: [1, 2] }], ['pose', { p: [1, null] }], ['go', { r: 'x' }], ['look', { who: 'a' }], ['shot', { dur: 1e9 }]] as const) nets[1].send(t, d);
    expect(a.hp).toBe(100);
    expect(a.rivals.get('b')?.hp).toBe(100);
  });

  it('mana kuluu loitsuihin ja palautuu, ja jääpallo pysäyttää palautumisen', () => {
    const { ms: [a, b], run } = table('a', 'b');
    for (let i = 0; i < 4; i++) {
      expect(a.shoot('b', 1, 'big')).toBeTruthy();
      a.fireReady = 0;
    }
    expect(a.mana).toBe(4);
    expect(a.shoot('b', 1, 'small')).toBeNull();
    expect(a.raiseShield()).toBe(false);
    run(2);
    expect(a.mana).toBeCloseTo(4 + 2 * BOLT.manaPerS, 1);
    b.hit('x', 'a', 'ice');
    const cold = a.mana;
    run(BOLT.freezeS - 0.2);
    expect(a.mana).toBe(cold);
    run(3);
    expect(a.mana).toBeGreaterThan(cold + 10);
    a.mana = 100;
    a.hp = 40;
    expect(a.heal()).toBe(true);
    expect(a.hp).toBe(75);
    expect(a.heal()).toBe(false); // odotusaika
  });

  it('ötökät näkyvät muille, purevat, suojaavat ja niitä voi ampua', () => {
    const { ms: [a, b], run, log } = table('a', 'b');
    a.summon('spider', 'b');
    run(1);
    const seen = b.rivals.get('a')!.bugs;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ kind: 'spider', to: 'b', owner: 'a' });
    run(BOLT.bugs.spider.lifeS);
    expect(b.hp).toBe(100 - BOLT.damage.bite);
    expect(a.score).toBe(BOLT.points.bite);
    expect(b.rivals.get('a')!.bugs).toHaveLength(0);

    b.summon('beetle', 'a');
    run(0.1);
    a.hit('h1', 'b', 'small');
    expect(b.hp).toBe(100 - BOLT.damage.bite); // kuoriainen otti osuman
    expect(b.bugs[0].hp).toBe(BOLT.bugs.beetle.hp - BOLT.damage.small);
    a.hitBug('h2', a.rivals.get('b')!.bugs[0], 'big');
    a.hitBug('h2', a.rivals.get('b')!.bugs[0], 'big');
    expect(b.bugs).toHaveLength(0);
    expect(a.score).toBe(BOLT.points.bite + BOLT.points.bug);

    a.mana = 100;
    a.summon('fly', 'b');
    run(6);
    expect(log.filter((l) => l === 'a zap')).toHaveLength(2);
    expect(log.filter((l) => l === 'b zap')).toHaveLength(2);
    a.startRound();
    expect(a.bugs).toHaveLength(0);
    expect(a.summon('fly', 'b')).toBe(false); // lähtölaskennassa ei kutsuta
  });

  it('hahmo kulkee tilaviestissä, ja kelvoton hahmo korvataan', () => {
    const { ms: [a, b], run, nets } = table('a', 'b');
    b.avatar = [3, 2, 1, 4, 2];
    run(1);
    expect(a.rivals.get('b')!.avatar).toEqual([3, 2, 1, 4, 2]);
    nets[1].send('st', { av: [99, -1, 'x', 1.5], bg: [['q', 'dragon'], 5, ['z', 'fly', null, 1, 9]] });
    expect(packLook(unpackLook(a.rivals.get('b')!.avatar))).toEqual(a.rivals.get('b')!.avatar);
    expect(a.rivals.get('b')!.bugs.map((x) => x.kind)).toEqual(['fly']);
  });
});
