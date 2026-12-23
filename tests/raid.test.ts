import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type HostLink, RaidHost, type RaidGame } from '../src/home/raid/host';
import { fill, packRoom, runs, unpackRoom } from '../src/home/raid/room';
import { type GuestMsg, type HostMsg, type HouseMsg, RAID, SQUADS, type Snap } from '../src/home/raid/rules';
import { cleanCode, newCode, seal, secretOf, unseal } from '../src/home/raid/secret';
import { homeFromBoxes } from '../src/home/scan/build';
import { MODELS, type ModelName } from '../src/home/scan/rooms';

describe('huone kaverin puhelimelle', () => {
  it('huone palautuu samana ja mahtuu pieneen viestiin', async () => {
    for (const name of Object.keys(MODELS) as ModelName[]) {
      const m = MODELS[name];
      const data = homeFromBoxes(m.corners, m.height, m.boxes);
      const packet = await packRoom(data);
      const back = await unpackRoom(JSON.parse(JSON.stringify(packet)));
      expect([back.nx, back.ny, back.nz]).toEqual([data.nx, data.ny, data.nz]);
      expect(back.solid.every((v, i) => v === (data.solid[i] ? 1 : 0))).toBe(true);
      expect(back.corners.length).toBe(data.corners.length);
      back.corners.forEach((p, i) => expect(Math.hypot(p.x - data.corners[i].x, p.z - data.corners[i].z)).toBeLessThan(0.008));
      expect(back.height).toBeCloseTo(data.height, 1);
      expect(JSON.stringify(packet).length).toBeLessThan(4000);
    }
  });
  it('jaksot kestävät pitkät ja lyhyet osuudet', () => {
    for (const lens of [[1, 1, 1], [0, 5, 127, 128, 129], [300, 20000, 1, 1, 70000]]) {
      const a: number[] = [];
      lens.forEach((n, i) => a.push(...new Array<number>(n).fill(i % 2)));
      const src = Uint8Array.from(a);
      expect([...fill(runs(src), src.length)]).toEqual(a);
    }
  });
  it('rikkinäistä huonetta ei avata', async () => {
    await expect(unpackRoom({ v: 1, c: [0, 0], h: 250, n: [4, 4, 4], o: [0, 0], s: '' })).rejects.toThrow();
    await expect(unpackRoom({ v: 1, c: [0, 0, 1, 1, 2, 2], h: 250, n: [9999, 9999, 9999], o: [0, 0], s: '' })).rejects.toThrow();
  });
});

describe('salaus', () => {
  it('sama koodi avaa viestin, väärä ei', async () => {
    const [a, b, c] = await Promise.all([secretOf('KOTIPA'), secretOf(' koti-pa '), secretOf('KOTIPB')]);
    expect(a.topic).toBe(b.topic);
    expect(a.topic).not.toBe(c.topic);
    expect(a.topic).not.toMatch(/kotipa/i);
    const msg = { t: 'here', id: 7, o: [] };
    const sealed = await seal(a.key, msg);
    expect(await unseal(b.key, sealed)).toEqual(msg);
    expect(await unseal(c.key, sealed)).toBeNull();
    const broken = sealed.slice();
    broken[20] ^= 1;
    expect(await unseal(a.key, broken)).toBeNull();
    expect(await unseal(a.key, sealed.slice(0, 12))).toBeNull();
    // Sama viesti näyttää joka kerta erilaiselta.
    expect([...(await seal(a.key, msg))]).not.toEqual([...sealed]);
  });
  it('koodi kelpaa itselleen', () => {
    for (let i = 0; i < 50; i++) {
      const c = newCode();
      expect(c).toMatch(/^[A-Z]{6}$/);
      expect(cleanCode(c)).toBe(c);
    }
    expect(cleanCode('ab c-1ä defgh')).toBe('ABCDEF');
  });
});

/** Talo, joka vain kirjaa saamansa käskyt. */
class FakeGame implements RaidGame {
  spots = [{ wall: 0, u: 1, v0: 0 }, { wall: 2, u: 0.5, v0: 0.45 }];
  hearthAt: [number, number, number] = [0.5, -0.25, 1];
  busyDoors = 0;
  log: string[] = [];
  away: boolean | null = null;
  raidHole(e: number, power: number): number {
    if (power < RAID.hole) return 0;
    this.busyDoors++;
    this.log.push(`hole ${e}`);
    return RAID.hole;
  }
  raidSend(k: string, n: number, d: number): boolean {
    this.log.push(`send ${k} ${n} ${d}`);
    return true;
  }
  raidGiant(e: number): boolean {
    this.log.push(`giant ${e}`);
    return true;
  }
  raidLaugh(): void {
    this.log.push('laugh');
  }
  raidAway(gone: boolean): void {
    this.away = gone;
  }
  raidForfeit(): void {
    this.log.push('forfeit');
  }
  raidSnap(): Pick<Snap, 'p' | 'hp' | 'f' | 'w' | 'd' | 'e'> {
    return { p: 'fight', hp: 20, f: [], w: [], d: [], e: [0, 160, 0, 0] };
  }
}
class FakeLink implements HostLink {
  onMessage: (m: GuestMsg, from: string) => void = () => {};
  online = true;
  sent: HostMsg[] = [];
  send(m: HostMsg): void {
    this.sent.push(JSON.parse(JSON.stringify(m)) as HostMsg);
  }
  async open(): Promise<void> {}
  close(bye?: HostMsg): void {
    if (bye) this.send(bye);
  }
  last<T extends HostMsg['t']>(t: T): Extract<HostMsg, { t: T }> | undefined {
    return this.sent.filter((m) => m.t === t).at(-1) as Extract<HostMsg, { t: T }> | undefined;
  }
}

describe('talon puoli', () => {
  let now = 0;
  beforeEach(() => {
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => vi.restoreAllMocks());

  const start = async () => {
    const link = new FakeLink();
    const host = new RaidHost('KOTIPA', link);
    const m = MODELS.empty;
    await host.open(homeFromBoxes(m.corners, m.height, m.boxes));
    await vi.waitFor(() => expect((host as unknown as { room: object | null }).room).toBeTruthy());
    const ready = host.ready();
    link.onMessage({ t: 'hello', id: 0 }, 'kaveri');
    expect(await ready).toBe(true);
    const game = new FakeGame();
    host.begin(game);
    const house = link.last('house') as HouseMsg;
    /** Aika kuluu molemmilla puhelimilla, ja kaveri ilmoittautuu puolen sekunnin välein. */
    const run = (sec: number, o: Extract<GuestMsg, { t: 'here' }>['o'] = [], here = true) => {
      for (let t = 0; t < sec - 1e-6; t += 0.05) {
        now += 50;
        if (here && Math.round(t * 20) % 10 === 0) link.onMessage({ t: 'here', id: house.id, o }, 'kaveri');
        host.update(0.05);
      }
    };
    return { link, host, game, house, run };
  };

  it('kaveri saa huoneen, murtokohdat ja kotilieden paikan', async () => {
    const { link, house } = await start();
    expect(link.sent[0]).toEqual({ t: 'wait' });
    expect(house.e).toEqual([[0, 100, 0], [2, 50, 45]]);
    expect(house.h).toEqual([0.5, -0.25, 1]);
    expect(house.room.c.length).toBeGreaterThanOrEqual(8);
  });
  it('käsky toteutuu kerran, vaikka se tulee monta kertaa ja väärässä järjestyksessä', async () => {
    const { host, game, run, link } = await start();
    run(RAID.prep + 1);
    const p0 = host.power;
    const two = { n: 2, a: 'send', k: 0, d: 0 } as const;
    const one = { n: 1, a: 'hole', e: 1 } as const;
    run(0.5, [two, one]);
    run(2, [one, two]);
    expect(game.log).toEqual(['hole 1', `send hiisi ${SQUADS[0].n} 0`]);
    expect(link.last('snap')?.ack).toBe(2);
    expect(host.power).toBeLessThan(p0);
  });
  it('rakennusaikana saa murtaa reikiä muttei lähettää väkeä, ja reikiä on enintään kolme', async () => {
    const { host, game, run } = await start();
    host.power = 100;
    run(1, [{ n: 1, a: 'send', k: 0, d: 0 }, { n: 2, a: 'hole', e: 0 }, { n: 3, a: 'hole', e: 1 }, { n: 4, a: 'hole', e: 0 }, { n: 5, a: 'hole', e: 1 }]);
    expect(game.log).toEqual(['hole 0', 'hole 1', 'hole 0']);
    expect(host.power).toBe(100 - 3 * RAID.hole);
  });
  it('jättiläinen herää vain kerran ja vasta, kun aika on tullut', async () => {
    const { host, game, run } = await start();
    run(RAID.prep + RAID.giantAt - 5);
    host.power = 100;
    run(0.5, [{ n: 1, a: 'giant', e: 0 }]);
    expect(game.log).toEqual([]);
    run(6);
    host.power = 100;
    run(0.5, [{ n: 2, a: 'giant', e: 0 }]);
    host.power = 100;
    run(0.5, [{ n: 3, a: 'giant', e: 1 }]);
    expect(game.log).toEqual(['giant 0']);
  });
  it('voimaa ei voi käyttää enempää kuin sitä on', async () => {
    const { host, game, run } = await start();
    run(RAID.prep + 1);
    host.power = 20;
    run(0.05, [{ n: 1, a: 'send', k: 3, d: 0 }, { n: 2, a: 'send', k: 0, d: 0 }, { n: 3, a: 'send', k: 0, d: 0 }]);
    expect(game.log).toEqual([`send hiisi ${SQUADS[0].n} 0`]);
    expect(host.power).toBeGreaterThanOrEqual(0);
  });
  it('toinen hyökkääjä ei pääse kesken ottelun sisään', async () => {
    const { link, run, game } = await start();
    run(RAID.prep + 1);
    link.onMessage({ t: 'hello', id: 0 }, 'vieras');
    expect(link.sent.at(-1)).toEqual({ t: 'full' });
    link.onMessage({ t: 'here', id: link.last('house')!.id, o: [{ n: 9, a: 'hole', e: 0 }] }, 'vieras');
    run(0.5);
    expect(game.log).toEqual([]);
  });
  it('yhteyden katketessa kello seisoo ja pitkän hiljaisuuden jälkeen talo voittaa', async () => {
    const { host, game, run } = await start();
    run(RAID.prep + 5);
    const c = host.clock;
    run(5, [], false);
    const paused = host.clock;
    expect(paused).toBeLessThan(c);
    run(10, [], false);
    expect(game.away).toBe(true);
    expect(host.clock).toBeGreaterThan(paused - 2);
    expect(game.log).toEqual([]);
    run(20, [], false);
    expect(game.log).toContain('forfeit');
  });
  it('häviäjä saa seuraavaan otteluun tasoitusta', async () => {
    const gain = async (won: boolean | null) => {
      const { host, run } = await start();
      if (won !== null) {
        host.finish(won);
        host.begin(new FakeGame());
        host.power = 0;
      }
      host.power = 0;
      host.clock = 100;
      for (let i = 0; i < 40; i++) host.update(0.05);
      void run;
      return host.power;
    };
    const plain = await gain(null);
    expect(await gain(true)).toBeGreaterThan(plain);
    expect(await gain(false)).toBeLessThan(plain);
  });
});
