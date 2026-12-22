import type { P2 } from '../room/geom';

/** Linnan puolustuksen säännöt ilman grafiikkaa. Yksikkö = pelilaudan säde, linna origossa. */

export type EnemyKind = 'goblin' | 'runner' | 'ogre' | 'giant';
export type TowerKind = 'arrow' | 'frost' | 'cannon';

export const ENEMIES: Record<EnemyKind, { hp: number; speed: number; gold: number; bite: number; r: number }> = {
  goblin: { hp: 20, speed: 0.075, gold: 5, bite: 1, r: 0.045 },
  runner: { hp: 14, speed: 0.14, gold: 5, bite: 1, r: 0.045 },
  ogre: { hp: 110, speed: 0.045, gold: 16, bite: 3, r: 0.08 },
  giant: { hp: 1500, speed: 0.024, gold: 0, bite: 20, r: 0.17 },
};
export const TOWERS: Record<TowerKind, { cost: number; range: number; every: number; dmg: number; splash: number; slow: number }> = {
  arrow: { cost: 40, range: 0.58, every: 0.6, dmg: 8, splash: 0, slow: 0 },
  frost: { cost: 60, range: 0.5, every: 1.5, dmg: 5, splash: 0.5, slow: 1.7 },
  cannon: { cost: 80, range: 0.64, every: 1.9, dmg: 22, splash: 0.17, slow: 0 },
};
export const MAX_LEVEL = 3;
export const LIVES = 12;
export const BOLT_CHARGE = 6;
const BOLT_R = 0.2;
const BOLT_DMG = 38;
const START_GOLD = 120;
export const CASTLE_R = 0.2;
export const ISLAND_R = 0.66;
export const SPOT_R = 0.46;
export const SPOTS: P2[] = [0, 1, 2, 3, 4, 5].map((i) => ({ x: Math.cos((i * Math.PI) / 3 + Math.PI / 6) * SPOT_R, z: Math.sin((i * Math.PI) / 3 + Math.PI / 6) * SPOT_R }));

const W = (goblin: number, runner = 0, ogre = 0, giant = 0) => ({ goblin, runner, ogre, giant });
export const WAVES = [W(8), W(10, 6), W(14, 7, 2), W(12, 18, 4), W(20, 10, 7), W(18, 12, 3, 1)];
const BREAK_S = 7;
/** Kauempaa kuin tästä ei kiivetä: pitkän pöydän päästä käveltäisiin turhan kauan. */
const FAR = 1.7;

export interface Enemy {
  id: number;
  kind: EnemyKind;
  hp: number;
  max: number;
  p: P2;
  y: number;
  /** Kulkusuunta, kulma x-akselista kohti z-akselia. */
  dir: number;
  state: 'climb' | 'walk';
  t: number;
  /** Kiipeämisen kesto. */
  climb: number;
  slow: number;
  /** Viimeisin osuma, välähdystä varten. */
  hurt: number;
  sway: number;
}
export interface Tower {
  spot: number;
  kind: TowerKind;
  level: number;
  cool: number;
  aim: number;
}
export interface Missile {
  kind: TowerKind;
  from: P2;
  fromY: number;
  target: Enemy;
  to: P2;
  t: number;
  dur: number;
  dmg: number;
  splash: number;
}
export type SiegeEvent =
  | { type: 'spawn'; e: Enemy }
  | { type: 'over'; e: Enemy }
  | { type: 'die'; e: Enemy }
  | { type: 'bite'; e: Enemy }
  | { type: 'shoot'; t: Tower }
  | { type: 'boom'; p: P2; kind: TowerKind }
  | { type: 'wave'; n: number }
  | { type: 'cleared'; n: number }
  | { type: 'end'; won: boolean };

export class Siege {
  enemies: Enemy[] = [];
  towers: Tower[] = [];
  missiles: Missile[] = [];
  events: SiegeEvent[] = [];
  gold = START_GOLD;
  lives = LIVES;
  wave = -1;
  /** Aika seuraavaan aaltoon. */
  rest = BREAK_S + 3;
  bolt = BOLT_CHARGE;
  kills = 0;
  over = false;
  /** Suunnat, joista tämä tai seuraava aalto kiipeää. */
  gates: number[] = [];
  private queue: { kind: EnemyKind; at: number }[] = [];
  private waveT = 0;
  private id = 0;

  /** edge(kulma) = pöydän reunan etäisyys keskeltä siihen suuntaan. */
  constructor(
    private readonly edge: (angle: number) => number,
    private readonly rnd: () => number = Math.random,
  ) {
    this.pickGates();
  }

  private pickGates(): void {
    const n = Math.min(4, 1 + Math.ceil((this.wave + 1) / 1.5));
    const a = this.rnd() * Math.PI * 2;
    this.gates = Array.from({ length: n }, (_, i) => {
      let g = a + (i * Math.PI * 2) / n + (this.rnd() - 0.5) * 0.7;
      // Pitkällä pöydällä suositaan suuntia, joissa oikea reuna on tarpeeksi lähellä.
      for (let k = 0; k < 20 && this.edge(g) > FAR; k++) g += 0.31;
      return g;
    });
  }

  /** Kohta, josta suunnasta a tuleva vihollinen nousee pöydälle. */
  entry(a: number): P2 & { r: number } {
    const r = Math.min(FAR, Math.max(0.85, this.edge(a)));
    return { x: Math.cos(a) * r, z: Math.sin(a) * r, r };
  }

  upgradeCost(t: Tower): number {
    return Math.round(TOWERS[t.kind].cost * (0.75 + 0.5 * t.level));
  }
  /** Rakentaa uuden tornin tai parantaa vanhaa. Palauttaa, onnistuiko. */
  build(spot: number, kind: TowerKind): 'built' | 'upgraded' | 'poor' | 'max' {
    const old = this.towers.find((t) => t.spot === spot);
    if (old?.level === MAX_LEVEL) return 'max';
    const cost = old ? this.upgradeCost(old) : TOWERS[kind].cost;
    if (this.gold < cost) return 'poor';
    this.gold -= cost;
    if (old) old.level++;
    else this.towers.push({ spot, kind, level: 1, cool: 0.3, aim: 0 });
    return old ? 'upgraded' : 'built';
  }
  /** Pelaajan oma salama. */
  strike(p: P2): boolean {
    if (this.bolt < BOLT_CHARGE || this.over) return false;
    this.bolt = 0;
    this.blast(p, BOLT_R, BOLT_DMG, 0);
    return true;
  }
  /** Seuraava aalto heti; odottamatta jätetystä ajasta saa kultaa. */
  hurry(): void {
    if (this.rest <= 0) return;
    this.gold += Math.floor(this.rest);
    this.rest = 0.001;
  }

  private blast(p: P2, r: number, dmg: number, slow: number): void {
    for (const e of [...this.enemies]) {
      if (Math.hypot(e.p.x - p.x, e.p.z - p.z) > r + ENEMIES[e.kind].r) continue;
      if (slow) e.slow = slow;
      this.damage(e, dmg);
    }
  }
  private damage(e: Enemy, dmg: number): void {
    if (e.hp <= 0) return;
    e.hp -= dmg;
    e.hurt = 0.14;
    if (e.hp > 0) return;
    this.gold += ENEMIES[e.kind].gold;
    this.kills++;
    this.events.push({ type: 'die', e });
    this.enemies = this.enemies.filter((x) => x !== e);
  }

  private startWave(): void {
    this.wave++;
    this.waveT = 0;
    const w = WAVES[this.wave];
    const mix: EnemyKind[] = [];
    const left = { ...w, giant: 0 };
    while (left.goblin + left.runner + left.ogre > 0) {
      const pick = (['goblin', 'runner', 'ogre'] as const).filter((k) => left[k] > 0);
      const k = pick[Math.floor(this.rnd() * pick.length)];
      left[k]--;
      mix.push(k);
    }
    this.queue = mix.map((kind, i) => ({ kind, at: i * (1.25 - this.wave * 0.09) }));
    if (w.giant) this.queue.unshift({ kind: 'giant', at: 0 });
    this.events.push({ type: 'wave', n: this.wave });
  }
  private spawn(kind: EnemyKind): void {
    const g = kind === 'giant' ? this.gates[0] : this.gates[Math.floor(this.rnd() * this.gates.length)];
    const a = g + (kind === 'giant' ? 0 : (this.rnd() - 0.5) * 0.5);
    const { x, z } = this.entry(a);
    const hp = ENEMIES[kind].hp * (kind === 'giant' ? 1 : 1 + 0.24 * this.wave);
    const climb = kind === 'giant' ? 5 : kind === 'ogre' ? 2.6 : kind === 'runner' ? 0.9 : 1.6;
    const e: Enemy = { id: this.id++, kind, hp, max: hp, p: { x, z }, y: -1, dir: a + Math.PI, state: 'climb', t: 0, climb, slow: 0, hurt: 0, sway: this.rnd() * 6.28 };
    this.enemies.push(e);
    this.events.push({ type: 'spawn', e });
  }

  step(dt: number): void {
    if (this.over) return;
    this.bolt = Math.min(BOLT_CHARGE, this.bolt + dt);
    if (this.rest > 0) {
      this.rest -= dt;
      if (this.rest <= 0) this.startWave();
    } else {
      this.waveT += dt;
      while (this.queue.length && this.queue[0].at <= this.waveT) this.spawn(this.queue.shift()!.kind);
    }
    for (const e of [...this.enemies]) this.move(e, dt);
    if (this.over) return;
    for (const t of this.towers) this.shoot(t, dt);
    for (const m of [...this.missiles]) {
      m.t += dt;
      if (this.enemies.includes(m.target)) m.to = { ...m.target.p };
      if (m.t < m.dur) continue;
      this.missiles.splice(this.missiles.indexOf(m), 1);
      this.events.push({ type: 'boom', p: m.to, kind: m.kind });
      if (m.splash) this.blast(m.to, m.splash, m.dmg, 0);
      else this.damage(m.target, m.dmg);
    }
    if (this.rest <= 0 && !this.queue.length && !this.enemies.length) {
      if (this.wave === WAVES.length - 1) return this.finish(true);
      this.events.push({ type: 'cleared', n: this.wave });
      this.gold += 20 + this.wave * 5;
      this.rest = BREAK_S;
      this.missiles = [];
      this.pickGates();
    }
  }

  private finish(won: boolean): void {
    this.over = true;
    this.events.push({ type: 'end', won });
  }

  private move(e: Enemy, dt: number): void {
    const s = ENEMIES[e.kind];
    e.t += dt;
    e.hurt = Math.max(0, e.hurt - dt);
    e.slow = Math.max(0, e.slow - dt);
    const k = e.slow > 0 ? (e.kind === 'giant' ? 0.75 : 0.5) : 1;
    if (e.state === 'climb') {
      e.y = Math.min(0, -1 + e.t / e.climb);
      if (e.t < e.climb) return;
      e.state = 'walk';
      e.y = 0;
      this.events.push({ type: 'over', e });
    }
    const d = Math.hypot(e.p.x, e.p.z);
    if (d < CASTLE_R + s.r * 0.6) {
      this.lives = Math.max(0, this.lives - s.bite);
      this.events.push({ type: 'bite', e });
      this.enemies = this.enemies.filter((x) => x !== e);
      if (this.lives <= 0) this.finish(false);
      return;
    }
    let vx = -e.p.x / d;
    let vz = -e.p.z / d;
    if (e.kind !== 'giant') {
      const sw = Math.sin(e.sway + e.t * 0.8) * 0.45;
      [vx, vz] = [vx - vz * sw, vz + vx * sw];
      // Tornit kierretään, jätti astuu niiden yli.
      for (const t of this.towers) {
        const o = SPOTS[t.spot];
        const dx = e.p.x - o.x;
        const dz = e.p.z - o.z;
        const l = Math.hypot(dx, dz);
        const near = 0.13 + s.r;
        if (l > near) continue;
        const f = (1 - l / near) * 5;
        const side = (dx * vz - dz * vx >= 0 ? 1 : -1) * 0.5;
        vx += ((dx - dz * side) / l) * f;
        vz += ((dz + dx * side) / l) * f;
      }
    }
    const l = Math.hypot(vx, vz) || 1;
    e.p.x += (vx / l) * s.speed * k * dt;
    e.p.z += (vz / l) * s.speed * k * dt;
    e.dir = Math.atan2(vz, vx);
  }

  private shoot(t: Tower, dt: number): void {
    t.cool -= dt;
    if (t.cool > 0) return;
    const s = TOWERS[t.kind];
    const o = SPOTS[t.spot];
    const range = s.range + 0.05 * (t.level - 1);
    const dmg = s.dmg * 1.65 ** (t.level - 1);
    let best: Enemy | null = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (e.state === 'climb') continue;
      if (Math.hypot(e.p.x - o.x, e.p.z - o.z) > range) continue;
      // Ensin se, joka on lähimpänä linnaa.
      const d = Math.hypot(e.p.x, e.p.z);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) return;
    t.cool = s.every;
    t.aim = Math.atan2(best.p.z - o.z, best.p.x - o.x);
    this.events.push({ type: 'shoot', t });
    if (t.kind === 'frost') {
      this.blast(o, range, dmg, s.slow);
      return;
    }
    const dist = Math.hypot(best.p.x - o.x, best.p.z - o.z);
    this.missiles.push({ kind: t.kind, from: o, fromY: t.kind === 'arrow' ? 0.27 : 0.2, target: best, to: { ...best.p }, t: 0, dur: t.kind === 'arrow' ? 0.1 + dist * 0.35 : 0.3 + dist * 0.7, dmg, splash: s.splash });
  }
}
