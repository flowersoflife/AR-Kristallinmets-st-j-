import type { LatLon } from '../core/geo';
import type { NetMessage } from '../duel/net';
import { packLook, unpackLook } from './avatar';

/** Pallot: tavallinen, iso ja jääpallo, joka vie manaa. */
export type Shot = 'small' | 'big' | 'ice';
export type BugKind = 'fly' | 'beetle' | 'spider';
/** Mikä pelaajaan osui: pallo, tulikärpäsen ammus tai hämähäkin purema. */
export type Harm = Shot | 'zap' | 'bite';
export type Spell = Shot | 'shield' | 'heal' | BugKind;

export const BOLT = {
  maxHp: 100,
  damage: { small: 20, big: 45, ice: 12, zap: 6, bite: 28 },
  /** Pallon säde metreinä: osumaan riittää, että pallo hipaisee vartaloa. Reilu, koska hahmo on ihmistä leveämpi. */
  radius: { small: 0.28, big: 0.5, ice: 0.32 },
  cooldownS: { small: 0.7, big: 1.5, ice: 1 },
  mana: 100,
  manaPerS: 8,
  /** Kaatunut palaa peliin vähintään tällä manalla. */
  manaBack: 50,
  cost: { small: 8, big: 24, ice: 18, shield: 20, heal: 35, fly: 35, beetle: 35, spider: 30 },
  /** Jääpallo vie manaa ja pysäyttää sen palautumisen hetkeksi. */
  iceMana: 22,
  freezeS: 3,
  heal: 35,
  healWaitS: 6,
  maxBugs: 3,
  bugs: { fly: { hp: 20, lifeS: 25 }, beetle: { hp: 45, lifeS: 30 }, spider: { hp: 20, lifeS: 6 } },
  zapEveryS: 3.5,
  zapFlightS: 0.9,
  /** Näin kauan nappia pidetään pohjassa, jotta lähtee iso pallo. */
  chargeS: 0.8,
  shieldS: 1.3,
  shieldWaitS: 3,
  downS: 5,
  /** Paluun jälkeen hetken suoja. */
  safeS: 2,
  countdownS: 5,
  roundS: 180,
  points: { small: 1, big: 2, ice: 1, zap: 0, bite: 2, down: 3, bug: 1 },
} as const;

/** Apuötökkä. Omistajan puhelin päättää sen elämistä, ja muut näkevät sen tilaviesteistä. */
export interface Bug {
  id: string;
  owner: string;
  kind: BugKind;
  /** Kenen kimppuun se käy; null = harjoittelun maali. */
  to: string | null;
  born: number;
  hp: number;
  zapAt: number;
}

export interface Zap {
  id: string;
  bug: string;
  by: string;
  to: string | null;
  start: number;
}
export type Outcome = 'hit' | 'block' | 'guard' | 'down' | 'safe';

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
  /** Hahmo pakattuna, ks. avatar.ts. */
  avatar: number[];
  bugs: Bug[];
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
  kind: Shot;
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
  /** Minuun osui, tai kilpi tai kuoriainen torjui. */
  hurt(by: Rival | undefined, kind: Harm, result: Outcome, dmg: number): void;
  dodged(by: Rival | undefined, cm: number): void;
  /** Vahvistus siitä, mitä osumastani seurasi. */
  landed(who: Rival | undefined, kind: Harm, result: Outcome, points: number): void;
  /** Tulikärpänen ampuu. Oman kärpäsen osuman ratkaisee tämä puhelin. */
  zap(z: Zap): void;
  /** Oma hämähäkki pääsi perille. */
  bit(b: Bug): void;
  /** Osuin toisen ötökkään. */
  bugHit(owner: Rival | undefined, dead: boolean): void;
  /** Oma ötökkä tuhottiin. */
  bugLost(b: Bug, by: Rival | undefined): void;
  revived(): void;
  round(phase: 'countdown' | 'go' | 'end', ranks: Rank[]): void;
}

const num = (v: unknown, or = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : or);
const nums = (v: unknown, n: number): number[] | null => (Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x)) ? (v as number[]) : null);
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const SHOTS: readonly Shot[] = ['small', 'big', 'ice'];
const HARMS: readonly Harm[] = [...SHOTS, 'zap', 'bite'];
const isBug = (v: unknown): v is BugKind => v === 'fly' || v === 'beetle' || v === 'spider';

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
  mana: number = BOLT.mana;
  /** Jäässä mana ei palaudu. */
  frozenUntil = 0;
  healReady = 0;
  /** Omat apuötökät. */
  bugs: Bug[] = [];
  /** Oma hahmo muille lähetettäväksi. */
  avatar: number[] = packLook(unpackLook(null));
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
    if (this.now >= this.frozenUntil) this.mana = Math.min(BOLT.mana, this.mana + BOLT.manaPerS * Math.min(1, Math.max(0, now - this.now)));
    this.now = now;
    if (wasDown && !this.down) {
      this.hp = BOLT.maxHp;
      this.mana = Math.max(this.mana, BOLT.manaBack);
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
    this.moveBugs();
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
      av: this.avatar,
      ...(this.bugs.length && { bg: this.bugs.map((b) => [b.id, b.kind, b.to, Math.round((this.now - b.born) * 100) / 100, b.hp]) }),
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
    this.mana = BOLT.mana;
    this.downUntil = this.shieldUntil = this.shieldReady = this.safeUntil = this.frozenUntil = this.healReady = 0;
    this.incoming = [];
    this.bugs = [];
    for (const r of this.rivals.values()) {
      r.score = r.downs = 0;
      r.bugs = [];
    }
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

  /** Riittääkö mana loitsuun. */
  affords(s: Spell): boolean {
    return this.mana >= BOLT.cost[s];
  }

  raiseShield(): boolean {
    if (this.down || this.now < this.shieldReady || !this.affords('shield')) return false;
    this.mana -= BOLT.cost.shield;
    this.shieldUntil = this.now + BOLT.shieldS;
    this.shieldReady = this.now + BOLT.shieldWaitS;
    this.net.send('ward', { s: BOLT.shieldS });
    return true;
  }

  heal(): boolean {
    if (this.down || this.hp >= BOLT.maxHp || this.now < this.healReady || !this.affords('heal')) return false;
    this.mana -= BOLT.cost.heal;
    this.healReady = this.now + BOLT.healWaitS;
    this.hp = Math.min(BOLT.maxHp, this.hp + BOLT.heal);
    this.sendT = 0;
    return true;
  }

  /** Kutsuu apuötökän, joka käy pelaajan to kimppuun. */
  summon(kind: BugKind, to: string | null): boolean {
    if (this.down || this.waiting || this.bugs.length >= BOLT.maxBugs || !this.affords(kind)) return false;
    this.mana -= BOLT.cost[kind];
    this.bugs.push({ id: `${this.id}:${++this.seq}`, owner: this.id, kind, to, born: this.now, hp: BOLT.bugs[kind].hp, zapAt: this.now + 1.5 });
    this.sendT = 0;
    return true;
  }

  private moveBugs(): void {
    for (const b of [...this.bugs]) {
      const foe = b.to === null ? null : this.rivals.get(b.to);
      const gone = b.to !== null && (!foe || foe.hp <= 0);
      if (gone) {
        // Kohde kaatui tai poistui: kärpänen ja kuoriainen vaihtavat kohdetta, hämähäkki juoksee loppuun.
        const other = [...this.rivals.values()].find((r) => r.hp > 0);
        if (other && b.kind !== 'spider') b.to = other.id;
      }
      if (this.now >= b.born + BOLT.bugs[b.kind].lifeS) {
        this.bugs = this.bugs.filter((x) => x !== b);
        this.sendT = 0;
        if (b.kind !== 'spider' || (b.to !== null && !foe)) continue;
        if (b.to) this.hit(b.id, b.to, 'bite');
        this.on.bit(b);
      } else if (b.kind === 'fly' && this.now >= b.zapAt && !gone) {
        b.zapAt = this.now + BOLT.zapEveryS;
        const z: Zap = { id: `${this.id}:${++this.seq}`, bug: b.id, by: this.id, to: b.to, start: this.now };
        this.net.send('zap', { id: z.id, bug: z.bug, to: z.to });
        this.on.zap(z);
      }
    }
  }

  /** Laukaus muiden nähtäväksi. to = pelaaja, jota kohti tähdättiin. Palauttaa tunnuksen osumaa varten. */
  shoot(to: string | null, dur: number, kind: Shot): string | null {
    if (this.down || this.waiting || this.now < this.fireReady || this.shielded || !this.affords(kind)) return null;
    this.mana -= BOLT.cost[kind];
    this.fireReady = this.now + BOLT.cooldownS[kind];
    const id = `${this.id}:${++this.seq}`;
    this.net.send('shot', { id, to, dur, kind });
    return id;
  }
  /** Pallo osui pelaajaan omassa kamerakuvassani. */
  hit(shot: string, to: string, kind: Harm): void {
    this.net.send('hit', { id: shot, to, kind });
  }
  /** Pallo osui toisen ötökkään. */
  hitBug(shot: string, b: Bug, kind: Shot): void {
    this.net.send('bhit', { id: shot, to: b.owner, bug: b.id, kind });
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
        const s: Incoming = { id: String(m.id), by: m.from, kind: oneOf(m.kind, SHOTS, 'small'), start: this.now, dur: Math.min(6, Math.max(0.1, num(m.dur, 1))), atMe: m.to === this.id };
        this.incoming.push(s);
        return this.on.shot(s);
      }
      case 'hit': {
        if (m.to !== this.id || this.handled.has(String(m.id))) return;
        this.handled.add(String(m.id));
        return this.takeHit(String(m.id), m.from, oneOf(m.kind, HARMS, 'small'));
      }
      case 'zap':
        return this.on.zap({ id: String(m.id), bug: String(m.bug), by: m.from, to: typeof m.to === 'string' ? m.to : null, start: this.now });
      case 'bhit': {
        const b = this.bugs.find((x) => x.id === m.bug);
        if (m.to !== this.id || !b || this.handled.has(String(m.id))) return;
        this.handled.add(String(m.id));
        const dead = this.hurtBug(b, oneOf(m.kind, SHOTS, 'small'), r);
        return this.net.send('bres', { id: m.id, to: m.from, dead });
      }
      case 'bres': {
        if (m.to !== this.id || this.awarded.has(String(m.id))) return;
        this.awarded.add(String(m.id));
        if (m.dead === true) this.score += BOLT.points.bug;
        return this.on.bugHit(r, m.dead === true);
      }
      case 'miss':
        if (m.to === this.id && !this.down) this.on.dodged(r, num(m.cm));
        return;
      case 'res': {
        if (m.to !== this.id || this.awarded.has(String(m.id))) return;
        this.awarded.add(String(m.id));
        const res = oneOf<Outcome>(m.res, ['down', 'block', 'guard', 'safe'], 'hit');
        const kind = oneOf(m.kind, HARMS, 'small');
        const pts = res === 'hit' || res === 'down' ? BOLT.points[kind] + (res === 'down' ? BOLT.points.down : 0) : 0;
        this.score += pts;
        return this.on.landed(r, kind, res, pts);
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
      avatar: packLook(unpackLook(m.av)),
      bugs: this.heardBugs(m, old?.bugs ?? []),
    });
    if (!old) {
      this.sendT = 0; // uusi pelaaja näkee minut heti
      this.on.joined(this.rivals.get(m.from)!.name);
    }
    this.hearRound(m.r);
  }

  private heardBugs(m: NetMessage, old: Bug[]): Bug[] {
    if (!Array.isArray(m.bg)) return [];
    const out: Bug[] = [];
    for (const v of m.bg.slice(0, BOLT.maxBugs)) {
      if (!Array.isArray(v) || typeof v[0] !== 'string' || !isBug(v[1])) continue;
      const was = old.find((b) => b.id === v[0]);
      const born = this.now - Math.max(0, num(v[3]));
      // Viestien viive vaihtelee: pieni ero ei saa nykiä juoksevaa hämähäkkiä.
      out.push({ id: v[0], owner: m.from, kind: v[1], to: typeof v[2] === 'string' ? v[2] : null, born: was && Math.abs(was.born - born) < 0.6 ? was.born : born, hp: num(v[4], 1), zapAt: 0 });
    }
    return out;
  }

  /** true = ötökkä tuhoutui. */
  private hurtBug(b: Bug, kind: Harm, by: Rival | undefined): boolean {
    b.hp -= BOLT.damage[kind];
    this.sendT = 0;
    if (b.hp > 0) return false;
    this.bugs = this.bugs.filter((x) => x !== b);
    this.on.bugLost(b, by);
    return true;
  }

  private takeHit(id: string, by: string, kind: Harm): void {
    const r = this.rivals.get(by);
    const reply = (res: Outcome) => this.net.send('res', { id, to: by, res, kind });
    this.incoming = this.incoming.filter((s) => s.id !== id);
    if (this.down || this.waiting || this.now < this.safeUntil) return reply('safe');
    // Viesti tulee hieman pallon perässä, joten juuri laskettu kilpikin vielä torjuu.
    if (this.now < this.shieldUntil + 0.25) {
      reply('block');
      return this.on.hurt(r, kind, 'block', 0);
    }
    const guard = this.bugs.find((b) => b.kind === 'beetle');
    if (guard) {
      reply('guard');
      this.on.hurt(r, kind, 'guard', 0);
      this.hurtBug(guard, kind, r);
      return;
    }
    const dmg = BOLT.damage[kind];
    if (kind === 'ice') {
      this.mana = Math.max(0, this.mana - BOLT.iceMana);
      this.frozenUntil = this.now + BOLT.freezeS;
    }
    this.hp = Math.max(0, this.hp - dmg);
    const down = this.hp <= 0;
    if (down) {
      this.downs++;
      this.downUntil = this.now + BOLT.downS;
    }
    this.sendT = 0;
    reply(down ? 'down' : 'hit');
    this.on.hurt(r, kind, down ? 'down' : 'hit', dmg);
  }
}
