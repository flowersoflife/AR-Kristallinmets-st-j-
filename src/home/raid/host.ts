import type { HomeData } from '../scan/home';
import { Link } from './link';
import { type RoomPacket, packRoom } from './room';
import { type GuestMsg, type HostMsg, type Mob, type Order, RAID, SQUADS, type Snap } from './rules';

/** Mitä kaverin hyökkäys tarvitsee käynnissä olevasta puolustuspelistä. */
export interface RaidGame {
  /** Kohdat, joista voi murtautua. */
  readonly spots: { wall: number; u: number; v0: number }[];
  /** Kotilieden x, z ja suunta. */
  readonly hearthAt: [number, number, number];
  readonly busyDoors: number;
  /** Aloittaa reiän murtamisen, jos voima riittää. Palauttaa hinnan tai 0, jos se ei onnistu. */
  raidHole(entry: number, power: number): number;
  raidSend(k: Mob, n: number, door: number): boolean;
  raidGiant(entry: number): boolean;
  raidLaugh(door: number): void;
  raidAway(gone: boolean): void;
  raidForfeit(): void;
  raidSnap(): Pick<Snap, 'p' | 'hp' | 'f' | 'w' | 'd' | 'e' | 'b' | 's' | 'k'>;
}

/** Yhteyden osa, jota talo käyttää. Testeissä sen tilalla on botti. */
export interface HostLink {
  onMessage: (m: GuestMsg, from: string) => void;
  send(m: HostMsg): void;
  open(): Promise<void>;
  close(bye?: HostMsg): void;
  readonly online: boolean;
}

const SNAP_MS = 165;
/** Näin kauan hiljaa ollut kaveri on poissa, ja näin kauan häntä odotetaan (ms). */
const AWAY_MS = 6000;
const GIVE_UP_MS = 30000;

/** Talon puoli: ottaa kaverin käskyt vastaan, laskee hänen voimansa ja lähettää tilannekuvat. */
export class RaidHost {
  power = RAID.power;
  clock = RAID.prep + RAID.time;
  private game: RaidGame | null = null;
  private room: RoomPacket | null = null;
  private guest = '';
  private heard = 0;
  private id = 0;
  private last = 0;
  private todo: Order[] = [];
  private sentAt = 0;
  private houseAt = 0;
  private result: 0 | 1 | null = null;
  private waiting: ((v: true) => void) | null = null;
  private giantUsed = false;
  /** Milloin update kutsuttiin edellisen kerran: siitä näkee, onko peli tauolla. */
  private idle = 0;
  /** Tasoitus: hyökkääjän voima kasvaa talon voitosta ja pienenee tappiosta, jotta uusinnoista tulee tiukkoja. */
  private edge = 1;
  /** Onko kaveri jo pelannut tällä yhteydellä. */
  met = false;

  constructor(
    readonly code: string,
    readonly link: HostLink = new Link<GuestMsg, HostMsg>(code, 'talo'),
  ) {
    link.onMessage = (m, from) => this.take(m, from);
  }
  open(data: HomeData): Promise<void> {
    void packRoom(data).then((r) => (this.room = r));
    return this.link.open();
  }
  /** Odottaa, että kaveri on valmis. */
  ready(): Promise<true> {
    this.game = null;
    return new Promise((res) => (this.waiting = res));
  }

  private take(m: GuestMsg, from: string): void {
    const now = performance.now();
    if (from !== this.guest && this.guest && now - this.heard < AWAY_MS) {
      if (m.t === 'hello') this.link.send({ t: 'full' });
      return;
    }
    if (from !== this.guest) this.last = 0;
    this.guest = from;
    this.heard = now;
    if (m.t === 'hello') {
      if (this.game) this.house(m.id);
      else {
        this.link.send({ t: 'wait' });
        this.waiting?.(true);
        this.waiting = null;
      }
    } else if (m.t === 'here' && m.id === this.id) {
      for (const o of m.o) if (o.n > this.last && !this.todo.some((x) => x.n === o.n)) this.todo.push(o);
      this.todo.sort((a, b) => a.n - b.n);
    } else if (m.t === 'bye') {
      this.heard = now - GIVE_UP_MS + 1500;
    }
  }
  private house(seen: number): void {
    const now = performance.now();
    if (seen === this.id || !this.room || !this.game || now - this.houseAt < 700) return;
    this.houseAt = now;
    this.link.send({ t: 'house', id: this.id, room: this.room, h: this.game.hearthAt.map((v) => Math.round(v * 1000) / 1000) as [number, number, number], e: this.game.spots.map((s) => [s.wall, Math.round(s.u * 100), Math.round(s.v0 * 100)]) });
  }

  /** Peli alkoi. */
  begin(g: RaidGame): void {
    this.game = g;
    this.met = true;
    this.id = 1 + Math.floor(Math.random() * 1e9);
    this.power = RAID.power;
    this.clock = RAID.prep + RAID.time;
    this.todo = [];
    this.last = 0;
    this.result = null;
    this.giantUsed = false;
    this.houseAt = 0;
    this.house(0);
  }
  finish(won: boolean): void {
    this.result = won ? 0 : 1;
    this.edge = Math.max(0.7, Math.min(1.5, this.edge * (won ? 1.13 : 0.88)));
    this.sentAt = 0;
  }

  update(dt: number): void {
    const g = this.game;
    if (!g) return;
    const now = performance.now();
    const away = now - this.heard;
    const gone = away > AWAY_MS;
    if (this.result === null) {
      if (gone) {
        g.raidAway(true);
        if (away > GIVE_UP_MS) g.raidForfeit();
      } else {
        this.clock -= dt;
        const t = RAID.time - this.clock;
        if (t > 0) this.power = Math.min(RAID.max, this.power + (RAID.regen + RAID.ramp * t) * this.edge * dt);
      }
      while (this.todo.length) this.obey(this.todo.shift()!, g);
    }
    this.idle = dt > 0 ? 0 : this.idle + 1;
    if (now - this.sentAt < SNAP_MS) return;
    this.sentAt = now;
    const s = g.raidSnap();
    this.link.send({ t: 'snap', id: this.id, z: this.idle > 5 ? 1 : 0, c: Math.max(0, Math.round(this.clock * 10)), pw: Math.floor(this.power), ack: this.last, ...s, ...(this.result === null ? {} : { r: this.result }) });
  }

  private obey(o: Order, g: RaidGame): void {
    this.last = Math.max(this.last, o.n);
    if (this.clock > RAID.time && o.a !== 'hole') return;
    if (o.a === 'hole') {
      if (g.busyDoors < RAID.holes) this.power -= g.raidHole(o.e, this.power);
    } else if (o.a === 'send') {
      const s = SQUADS[o.k];
      if (s && this.power >= s.cost && g.raidSend(s.kind, s.n, o.d)) this.power -= s.cost;
    } else if (o.a === 'giant') {
      if (!this.giantUsed && this.power >= RAID.giant && RAID.time - this.clock >= RAID.giantAt && g.raidGiant(o.e)) {
        this.giantUsed = true;
        this.power -= RAID.giant;
      }
    } else g.raidLaugh(o.d);
  }

  close(): void {
    this.game = null;
    this.waiting = null;
    this.link.close({ t: 'bye' });
  }
}
