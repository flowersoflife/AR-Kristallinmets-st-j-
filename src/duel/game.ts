import { type LatLon, destination } from '../core/geo';
import { DuelNet, type NetMessage } from './net';
import { RULES, flightMs, pickTarget } from './rules';

export interface RemotePlayer {
  id: string;
  name: string;
  color: string;
  pos: LatLon;
  accuracy: number;
  hp: number;
  score: number;
  lastSeen: number;
}

export interface Spell {
  from: LatLon;
  to: LatLon;
  start: number;
  durationMs: number;
  mine: boolean;
  /** Osuuko tämä loitsu minuun. */
  atMe: boolean;
  color: string;
}

const COLORS = ['#ff6b6b', '#ffd34d', '#7bff8a', '#c38bff', '#ff9f43', '#4dd2ff'];
const POS_INTERVAL_MS = 1000;
const STALE_MS = 15000;

/** Moninpelin tila: oma pelaaja, muut pelaajat ja lennossa olevat loitsut. */
export class DuelGame {
  readonly me: { id: string; name: string; color: string; hp: number; score: number; deadUntil: number };
  readonly players = new Map<string, RemotePlayer>();
  spells: Spell[] = [];
  private net: DuelNet | null = null;
  private pos: LatLon | null = null;
  private accuracy = 10;
  private cooldownUntil = 0;
  private timer: number | null = null;
  status = 'Ei yhteyttä';
  code = '';
  /** Pelin tapahtumat tekstinä (näytetään ruudulla). */
  onEvent: (text: string) => void = () => {};
  onHitMe: () => void = () => {};
  onChange: () => void = () => {};

  constructor(name: string, private readonly brokers?: string[]) {
    const id = Math.random().toString(36).slice(2, 10);
    this.me = { id, name, color: COLORS[hash(id) % COLORS.length], hp: RULES.maxHp, score: 0, deadUntil: 0 };
  }

  get active(): boolean {
    return this.net !== null;
  }

  get dead(): boolean {
    return performance.now() < this.me.deadUntil;
  }

  join(code: string): void {
    this.leave();
    this.code = code;
    this.net = new DuelNet(code, this.me.id, this.brokers);
    this.net.onStatus = (s) => {
      this.status = s;
      this.onChange();
    };
    this.net.onMessage = (m) => this.handle(m);
    void this.net.connect().then(() => this.sendPos());
    this.timer = window.setInterval(() => {
      this.sendPos();
      const now = performance.now();
      for (const [id, p] of this.players) if (now - p.lastSeen > STALE_MS) this.players.delete(id);
      this.spells = this.spells.filter((s) => now - s.start < s.durationMs + 300);
      this.onChange();
    }, POS_INTERVAL_MS);
  }

  leave(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.net?.close();
    this.net = null;
    this.players.clear();
    this.spells = [];
  }

  setPosition(p: LatLon, accuracy: number): void {
    this.pos = p;
    this.accuracy = accuracy;
  }

  /** 0..1, kuinka valmis seuraava loitsu on. */
  cooldownProgress(): number {
    const left = this.cooldownUntil - performance.now();
    return left <= 0 ? 1 : 1 - left / RULES.cooldownMs;
  }

  /** Ampuu loitsun tähtäyssuuntaan. Palauttaa kohteen nimen, jos tähtäys osui. */
  cast(aimHeadingDeg: number): { hit: boolean; targetName?: string } | null {
    if (!this.pos || this.dead || this.cooldownProgress() < 1) return null;
    this.cooldownUntil = performance.now() + RULES.cooldownMs;
    const alive = [...this.players.values()].filter((p) => p.hp > 0);
    const pick = pickTarget(this.pos, aimHeadingDeg, alive);
    const to = pick ? pick.target.pos : destination(this.pos, aimHeadingDeg, RULES.rangeM);
    const d = pick ? pick.aim.distanceM : RULES.rangeM;
    this.spells.push({
      from: this.pos,
      to,
      start: performance.now(),
      durationMs: flightMs(d),
      mine: true,
      atMe: false,
      color: this.me.color,
    });
    this.net?.send('spell', {
      lat: this.pos.lat,
      lon: this.pos.lon,
      h: aimHeadingDeg,
      tid: pick?.target.id ?? null,
      d,
      c: this.me.color,
    });
    return { hit: !!pick, targetName: pick?.target.name };
  }

  private sendPos(): void {
    if (!this.pos || !this.net) return;
    this.net.send('pos', {
      n: this.me.name,
      c: this.me.color,
      lat: this.pos.lat,
      lon: this.pos.lon,
      acc: Math.round(this.accuracy),
      hp: this.dead ? 0 : this.me.hp,
      sc: this.me.score,
    });
  }

  private handle(m: NetMessage): void {
    const now = performance.now();
    if (m.type === 'pos') {
      const known = this.players.get(m.from);
      if (!known) this.onEvent(`${String(m.n)} liittyi peliin`);
      this.players.set(m.from, {
        id: m.from,
        name: String(m.n ?? '?').slice(0, 16),
        color: String(m.c ?? '#fff'),
        pos: { lat: Number(m.lat), lon: Number(m.lon) },
        accuracy: Number(m.acc ?? 10),
        hp: Number(m.hp ?? RULES.maxHp),
        score: Number(m.sc ?? 0),
        lastSeen: now,
      });
    } else if (m.type === 'spell') {
      const from = { lat: Number(m.lat), lon: Number(m.lon) };
      const atMe = m.tid === this.me.id;
      const target = typeof m.tid === 'string' ? this.players.get(m.tid) : undefined;
      const d = Number(m.d ?? RULES.rangeM);
      const to = atMe && this.pos ? this.pos : target ? target.pos : destination(from, Number(m.h), d);
      const dur = flightMs(d);
      this.spells.push({ from, to, start: now, durationMs: dur, mine: false, atMe, color: String(m.c ?? '#fff') });
      if (atMe) setTimeout(() => this.takeHit(m.from), dur);
    } else if (m.type === 'ko') {
      const victim = this.players.get(m.from)?.name ?? '?';
      if (m.by === this.me.id) {
        this.me.score++;
        this.onEvent(`Kaadoit pelaajan ${victim}! Pisteet: ${this.me.score}`);
      } else {
        const by = this.players.get(String(m.by))?.name ?? '?';
        this.onEvent(`${by} kaatoi pelaajan ${victim}`);
      }
    } else if (m.type === 'leave') {
      const p = this.players.get(m.from);
      if (p) this.onEvent(`${p.name} poistui`);
      this.players.delete(m.from);
    }
    this.onChange();
  }

  private takeHit(fromId: string): void {
    if (this.dead) return;
    this.me.hp = Math.max(0, this.me.hp - RULES.damage);
    this.onHitMe();
    const by = this.players.get(fromId)?.name ?? '?';
    if (this.me.hp <= 0) {
      this.me.deadUntil = performance.now() + RULES.respawnMs;
      this.net?.send('ko', { by: fromId });
      this.onEvent(`${by} kaatoi sinut! Palaat ${RULES.respawnMs / 1000} s kuluttua.`);
      setTimeout(() => {
        this.me.hp = RULES.maxHp;
        this.onEvent('Olet taas pelissä!');
        this.sendPos();
        this.onChange();
      }, RULES.respawnMs);
    } else {
      this.onEvent(`${by} osui sinuun! Elämä ${this.me.hp}`);
    }
    this.sendPos();
    this.onChange();
  }
}

function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}
