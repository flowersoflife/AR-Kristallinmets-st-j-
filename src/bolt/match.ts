import type { LatLon } from '../core/geo';
import type { NetMessage } from '../duel/net';

export const BOLT = {
  maxHp: 100,
  damage: { small: 20, big: 45 },
  /** Pallon säde metreinä: osumaan riittää, että pallo hipaisee vartaloa. */
  radius: { small: 0.1, big: 0.25 },
  cooldownS: { small: 0.7, big: 1.5 },
  /** Näin kauan nappia pidetään pohjassa, jotta lähtee iso pallo. */
  chargeS: 0.8,
  shieldS: 1.3,
  shieldWaitS: 5,
  downS: 5,
  /** Paluun jälkeen hetken suoja. */
  safeS: 2,
  countdownS: 5,
  roundS: 180,
  points: { small: 1, big: 2, down: 3 },
} as const;

const COLORS = ['#ff6b6b', '#ffd34d', '#7bff8a', '#c38bff', '#ff9f43', '#4dd2ff'];
const STALE_S = 12;

/** Paikka yhteisessä merkkikoordinaatistossa: x, y, z metreinä ja puhelimen suunta (rad). */
export type SharedPose = [number, number, number, number];

export interface Rival {
  id: string;
  name: string;
  color: string;
  hp: number;
  score: number;
  downs: number;
  gps: { pos: LatLon; acc: number } | null;
  /** Kompassisuunta asteina, jos puhelin tietää sen. */
  heading: number | null;
  pose: { now: SharedPose; prev: SharedPose; t: number; dt: number } | null;
  look: number[] | null;
  tags: number;
  /** Mihin asti pelaajan kilpi on pystyssä (oman kellon mukaan). */
  shieldUntil: number;
  seen: number;
}

export interface Me {
  gps: { pos: LatLon; acc: number } | null;
  heading: number | null;
  pose: SharedPose | null;
  /** Montako merkkiä kohdistukseen käytetään; koordinaatisto on yhteinen vain samalla määrällä. */
  tags?: number;
}

export interface Incoming {
  id: string;
  by: string;
  big: boolean;
  start: number;
  dur: number;
  /** Tähdättiinkö minuun vai menikö pallo muualle. */
  atMe: boolean;
}

export interface Rank {
  id: string;
  name: string;
  score: number;
  downs: number;
  me: boolean;
}

interface Net {
  onMessage: (m: NetMessage) => void;
  send(type: string, data: Record<string, unknown>): void;
}

export interface MatchEvents {
  joined(name: string): void;
  left(name: string): void;
  shot(s: Incoming): void;
  /** Minuun osui, tai kilpi torjui. */
  hurt(by: Rival | undefined, dmg: number, blocked: boolean, down: boolean): void;
  dodged(by: Rival | undefined, cm: number): void;
  /** Vahvistus siitä, mitä osumastani seurasi. */
  landed(who: Rival | undefined, result: 'hit' | 'block' | 'down' | 'safe', points: number): void;
  revived(): void;
  round(phase: 'countdown' | 'go' | 'end', ranks: Rank[]): void;
}

const num = (v: unknown, or = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : or);
const nums = (v: unknown, n: number): number[] | null => (Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x)) ? (v as number[]) : null);

/**
 * Pelin tila ja viestit. Ampuja ratkaisee osuman omasta kamerastaan, ja osuman saanut puhelin päättää
 * elämistä ja kilvestä. Aika annetaan ulkoa sekunteina, jotta säännöt voi testata.
 */
export class Match {
  readonly rivals = new Map<string, Rival>();
  hp: number = BOLT.maxHp;
  score = 0;
  downs = 0;
  downUntil = 0;
  safeUntil = 0;
  shieldUntil = 0;
  shieldReady = 0;
  fireReady = 0;
  incoming: Incoming[] = [];
  round: { id: string; from: number; to: number; started: boolean } | null = null;
  readonly color: string;
  /** Viimeksi päättynyt erä: kaverin hieman jäljessä oleva kello ei saa avata sitä uudelleen. */
  private ended = '';
  private now = 0;
  private sendT = 0;
  private poseT = 0;
  private seq = 0;
  private readonly handled = new Set<string>();
  private readonly awarded = new Set<string>();

  constructor(
    readonly id: string,
    readonly name: string,
    private readonly net: Net,
    private readonly on: MatchEvents,
  ) {
    let h = 0;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    this.color = COLORS[h % COLORS.length];
    net.onMessage = (m) => this.receive(m);
  }

  get down(): boolean {
    return this.now < this.downUntil;
  }
  get shielded(): boolean {
    return this.now < this.shieldUntil;
  }
  /** Lähtölaskennan aikana ei ammuta. */
  get waiting(): boolean {
    return !!this.round && !this.round.started;
  }

  tick(now: number, me: Me): void {
    const wasDown = this.down;
    this.now = now;
    if (wasDown && !this.down) {
      this.hp = BOLT.maxHp;
      this.safeUntil = now + BOLT.safeS;
      this.sendT = 0;
      this.on.revived();
    }
    for (const [id, r] of this.rivals) {
      if (now - r.seen < STALE_S) continue;
      this.rivals.delete(id);
      this.on.left(r.name);
    }
    this.incoming = this.incoming.filter((s) => now < s.start + s.dur + 0.1);
    const r = this.round;
    if (r && !r.started && now >= r.from) {
      r.started = true;
      this.on.round('go', []);
    }
    if (r && now >= r.to) {
      this.round = null;
      this.ended = r.id;
      this.on.round('end', this.ranks());
    }
    if (now >= this.sendT) {
      this.sendT = now + 0.5;
      this.sendState(me);
    }
    if (me.pose && now >= this.poseT) {
      this.poseT = now + 0.1;
      this.net.send('pose', { p: me.pose.map((v) => Math.round(v * 1000) / 1000) });
    }
  }

  private sendState(me: Me): void {
    const r = this.round;
    this.net.send('st', {
      n: this.name,
      hp: this.down ? 0 : this.hp,
      sc: this.score,
      dn: this.downs,
      ...(me.gps && { lat: me.gps.pos.lat, lon: me.gps.pos.lon, acc: Math.round(me.gps.acc) }),
      ...(me.heading !== null && { hd: Math.round(me.heading) }),
      ...(me.tags && { mk: me.tags }),
      ...(r && { r: [r.id, r.from - this.now, r.to - this.now] }),
    });
  }

  ranks(): Rank[] {
    const all: Rank[] = [{ id: this.id, name: this.name, score: this.score, downs: this.downs, me: true }];
    for (const r of this.rivals.values()) all.push({ id: r.id, name: r.name, score: r.score, downs: r.downs, me: false });
    return all.sort((a, b) => b.score - a.score || a.downs - b.downs);
  }

  startRound(): void {
    if (this.round) return;
    const id = `${this.id}-${++this.seq}`;
    this.enterRound(id, BOLT.countdownS, BOLT.countdownS + BOLT.roundS);
    this.net.send('go', { r: [id, BOLT.countdownS, BOLT.countdownS + BOLT.roundS] });
  }

  private enterRound(id: string, from: number, to: number): void {
    this.round = { id, from: this.now + from, to: this.now + to, started: from <= 0 };
    this.score = this.downs = 0;
    this.hp = BOLT.maxHp;
    this.downUntil = this.shieldUntil = this.shieldReady = this.safeUntil = 0;
    this.incoming = [];
    for (const r of this.rivals.values()) r.score = r.downs = 0;
    this.on.round(from > 0 ? 'countdown' : 'go', []);
  }

  private hearRound(v: unknown): void {
    if (!Array.isArray(v) || typeof v[0] !== 'string') return;
    const [id, from, to] = [v[0], num(v[1]), Math.min(num(v[2]), 3600)];
    const mine = this.round;
    if (mine?.id === id || id === this.ended || to <= 2) return;
    // Kaksi aloittaa yhtä aikaa: kaikki siirtyvät erään, jonka tunnus on aakkosissa ensin.
    if (mine && id > mine.id) return;
    this.enterRound(id, from, to);
  }

  raiseShield(): boolean {
    if (this.down || this.now < this.shieldReady) return false;
    this.shieldUntil = this.now + BOLT.shieldS;
    this.shieldReady = this.now + BOLT.shieldWaitS;
    this.net.send('ward', { s: BOLT.shieldS });
    return true;
  }

  /** Laukaus muiden nähtäväksi. to = pelaaja, jota kohti tähdättiin. Palauttaa tunnuksen osumaa varten. */
  shoot(to: string | null, dur: number, big: boolean): string | null {
    if (this.down || this.waiting || this.now < this.fireReady || this.shielded) return null;
    this.fireReady = this.now + BOLT.cooldownS[big ? 'big' : 'small'];
    const id = `${this.id}:${++this.seq}`;
    this.net.send('shot', { id, to, dur, big });
    return id;
  }
  /** Pallo osui pelaajaan omassa kamerakuvassani. */
  hit(shot: string, to: string, big: boolean): void {
    this.net.send('hit', { id: shot, to, big });
  }
  missed(shot: string, to: string, cm: number): void {
    this.net.send('miss', { id: shot, to, cm });
  }
  /** Pelaajan vaatteiden värit kaikkien tietoon. */
  tellLook(who: string, look: number[]): void {
    const r = this.rivals.get(who);
    if (r) r.look = look;
    this.net.send('look', { who, look: look.map((v) => Math.round(v * 1000) / 1000) });
  }

  private receive(m: NetMessage): void {
    const r = this.rivals.get(m.from);
    if (r) r.seen = this.now;
    switch (m.type) {
      case 'st': return this.heardState(m, r);
      case 'pose': {
        const p = nums(m.p, 4) as SharedPose | null;
        if (!r || !p) return;
        const dt = r.pose ? this.now - r.pose.t : 0;
        r.pose = { now: p, prev: r.pose && dt < 0.6 ? r.pose.now : p, t: this.now, dt: Math.max(0.05, dt) };
        return;
      }
      case 'ward':
        if (r) r.shieldUntil = this.now + Math.min(BOLT.shieldS, Math.max(0, num(m.s)));
        return;
      case 'go': return this.hearRound(m.r);
      case 'shot': {
        const s: Incoming = { id: String(m.id), by: m.from, big: !!m.big, start: this.now, dur: Math.min(6, Math.max(0.1, num(m.dur, 1))), atMe: m.to === this.id };
        this.incoming.push(s);
        return this.on.shot(s);
      }
      case 'hit': {
        if (m.to !== this.id || this.handled.has(String(m.id))) return;
        this.handled.add(String(m.id));
        return this.takeHit(String(m.id), m.from, !!m.big);
      }
      case 'miss':
        if (m.to === this.id && !this.down) this.on.dodged(r, num(m.cm));
        return;
      case 'res': {
        if (m.to !== this.id || this.awarded.has(String(m.id))) return;
        this.awarded.add(String(m.id));
        const res = m.res === 'down' || m.res === 'block' || m.res === 'safe' ? m.res : 'hit';
        const pts = res === 'hit' || res === 'down' ? BOLT.points[m.big ? 'big' : 'small'] + (res === 'down' ? BOLT.points.down : 0) : 0;
        this.score += pts;
        return this.on.landed(r, res, pts);
      }
      case 'look': {
        const look = nums(m.look, 6);
        const who = this.rivals.get(String(m.who));
        if (look && who) who.look = look;
        return;
      }
      case 'leave':
        if (!r) return;
        this.rivals.delete(m.from);
        return this.on.left(r.name);
    }
  }

  private heardState(m: NetMessage, old: Rival | undefined): void {
    let h = 0;
    for (const c of m.from) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const gps = typeof m.lat === 'number' && typeof m.lon === 'number' ? { pos: { lat: m.lat, lon: m.lon }, acc: num(m.acc, 10) } : null;
    this.rivals.set(m.from, {
      id: m.from,
      name: String(m.n ?? '?').slice(0, 16),
      color: COLORS[h % COLORS.length],
      hp: num(m.hp, BOLT.maxHp),
      score: num(m.sc),
      downs: num(m.dn),
      gps,
      heading: typeof m.hd === 'number' ? m.hd : null,
      pose: old?.pose ?? null,
      look: old?.look ?? null,
      tags: num(m.mk),
      shieldUntil: old?.shieldUntil ?? 0,
      seen: this.now,
    });
    if (!old) {
      this.sendT = 0; // uusi pelaaja näkee minut heti
      this.on.joined(this.rivals.get(m.from)!.name);
    }
    this.hearRound(m.r);
  }

  private takeHit(id: string, by: string, big: boolean): void {
    const r = this.rivals.get(by);
    const reply = (res: string) => this.net.send('res', { id, to: by, res, big });
    this.incoming = this.incoming.filter((s) => s.id !== id);
    if (this.down || this.waiting || this.now < this.safeUntil) return reply('safe');
    // Viesti tulee hieman pallon perässä, joten juuri laskettu kilpikin vielä torjuu.
    if (this.now < this.shieldUntil + 0.25) {
      reply('block');
      return this.on.hurt(r, 0, true, false);
    }
    const dmg = BOLT.damage[big ? 'big' : 'small'];
    this.hp = Math.max(0, this.hp - dmg);
    const down = this.hp <= 0;
    if (down) {
      this.downs++;
      this.downUntil = this.now + BOLT.downS;
    }
    this.sendT = 0;
    reply(down ? 'down' : 'hit');
    this.on.hurt(r, dmg, false, down);
  }
}
