import * as THREE from 'three';
import { type LatLon, bearingDeg, distanceM } from '../core/geo';
import { coverFov } from '../game/alignment';
import type { Sound } from '../games/audio';
import { Glow, Particles, clamp, premultMat, rgb, runeCircle, shared } from '../games/fx';
import type { Hud, Result } from '../games/hud';
import { GyroView, type RoomView } from '../room/view';
import type { OrientationTracker } from '../sensors/orientation';
import { type Clue, type Dir, FovFit, type Track, flightS, gpsClue, identify, impact, minCrop, pickCrop, trackAt, wrapPi } from './aim';
import { Avatar, HALF, packLook, randomLook, unpackLook } from './avatar';
import { BUG_NAMES, BUG_RADIUS, BugModel } from './bugs';
import { PeopleFinder, dirOf, vecOf } from './detect/finder';
import { BOLT, type Bug, type BugKind, type Harm, type Incoming, type Match, type MatchEvents, type Outcome, type Rank, type Rival, type SharedPose, type Shot, type Spell, type Zap } from './match';

/** Yhteinen koordinaatisto, jos pelaajat ovat kohdistaneet puhelimensa samaan merkkiin. */
export interface SharedFrame {
  /** Oma paikka ja suunta yhteisessä koordinaatistossa. */
  mine(camera: THREE.Camera): SharedPose;
  /** Toisen pelaajan vartalon keskikohta omassa koordinaatistossa. */
  body(p: SharedPose, out: THREE.Vector3): THREE.Vector3;
}

export interface BoltContext {
  view: RoomView;
  hud: Hud;
  sound: Sound;
  orientation: OrientationTracker;
  getPos: () => LatLon | null;
  getAccuracy: () => number | null;
  /** null = harjoittelu yksin. */
  code: string | null;
  frame: SharedFrame | null;
  tags: number;
  /** Kohdistaa merkkiin uudelleen kesken pelin; each kutsutaan joka ruudulla. */
  realign?: (each: () => void) => Promise<void>;
}

interface Ball {
  id: string;
  kind: Shot;
  start: number;
  from: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  glow: Glow;
  /** Kohteet, joiden etäisyyden pallo on jo ohittanut. */
  passed: Set<string>;
  pending: { key: string; t: number; ball: Dir; dist: number }[];
  /** Pelaaja, jota kohti pallo lähti. */
  aimed: string | null;
  aimedTrack: number | null;
}

interface Figure {
  group: THREE.Group;
  avatar: Avatar;
  look: string;
  /** Kävelyanimaation vauhti, m/s. */
  speed: number;
  ring: ReturnType<typeof runeCircle>;
  shield: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  pos: THREE.Vector3;
  seen: boolean;
  shake: number;
}

/** Lentävä tulikärpäsen ammus. az0 = kohteen suunta laukaisuhetkellä, null = kohdetta ei näkynyt. */
interface Spark {
  z: Zap;
  glow: Glow;
  from: THREE.Vector3;
  az0: number | null;
}

interface Spot {
  model: BugModel;
  pos: THREE.Vector3;
  bug: Bug;
  seen: boolean;
}

/** Hahmo on hieman ihmistä leveämpi, jotta se peittää pelaajan. */
const WIDE = 1.15;
const EYE_M = 1.5;
const ICE = '#9fe8ff';
const FIRE = '#ffa53a';
const SPELLS: { id: 'heal' | BugKind; name: string; icon: string }[] = [
  { id: 'heal', name: 'Paranna', icon: '<path d="M12 20C5 15 3 11.5 3 8.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 9 1.5C21 11.5 19 15 12 20Z"/><path d="M12 10v6M9 13h6"/>' },
  { id: 'fly', name: 'Kärpänen', icon: '<ellipse cx="12" cy="14" rx="3" ry="5.5"/><circle cx="12" cy="7" r="2"/><path d="M10 11C6 6 2 7 2.5 10s4 4 7 2.5M14 11c4-5 8-4 7.5-1s-4 4-7 2.5"/>' },
  { id: 'beetle', name: 'Kuoriainen', icon: '<path d="M6 13a6 6.5 0 0 1 12 0v2a6 6 0 0 1-12 0ZM12 7v14M9 7.5a3 3 0 0 1 6 0M12 4.5V2M6 11 3 9M6 15H2.5M7 18l-3 2.5M18 11l3-2M18 15h3.5M17 18l3 2.5"/>' },
  { id: 'spider', name: 'Hämähäkki', icon: '<circle cx="12" cy="14.5" r="4"/><circle cx="12" cy="8.5" r="2"/><path d="M8.5 13 5 10V5M15.5 13 19 10V5M8 15l-5-1v-3M16 15l5-1v-3M8.5 17 5 18v3M15.5 17l3.5 1v3"/>' },
];

const FALLBACK_M = 12;
const RANGE_M = 60;
const FOV_KEY = 'taikapallot.kuvakulma';
const HEX = (c: string): THREE.Vector3 => rgb(parseInt(c.slice(1), 16));
const WHITE = new THREE.Vector3(1, 1, 1);

export class BoltGame implements MatchEvents {
  readonly finder = new PeopleFinder();
  match!: Match;
  private readonly fx = new Particles(1400, 0.6);
  private readonly root = new THREE.Group();
  private readonly balls: Ball[] = [];
  private readonly inbound = new Map<string, Glow>();
  private readonly figures = new Map<string, Figure>();
  private readonly shieldBtn = button('g-side g-shield', 'Kilpi');
  private readonly iceBtn = button('g-side g-ice', 'Jää');
  private readonly spells = document.createElement('div');
  private readonly spellBtns = new Map<Spell, HTMLButtonElement>();
  private readonly bugs = new Map<string, Spot>();
  private readonly sparks: Spark[] = [];
  /** Pelaajien viimeksi tiedetyt paikat, jotta ötökät eivät hypi, kun pelaaja katoaa kuvasta. */
  private readonly lastAt = new Map<string, THREE.Vector3>();
  private readonly startBtn = button('g-start', 'Aloita erä');
  private readonly nameBtn = button('g-side g-name', 'Kuka?');
  private readonly alignBtn = button('g-align', 'Kohdista');
  private readonly names = document.createElement('div');
  private readonly ward = document.createElement('div');
  private t = 0;
  private looks = 0;
  private charge = -1;
  private practice = { shots: 0, hits: 0 };
  private fit: FovFit | null = null;
  private fitFor = '';
  private readonly last = new Map<number, { yaw: number; x: number; t: number }>();
  private lookYaw = 0;
  private seenAt = 0;
  private readonly aim = new THREE.Vector3(0, 0, -1);
  private readonly eye = new THREE.Vector3();
  private done: (() => void) | null = null;
  private countShown = 0;

  constructor(private readonly c: BoltContext) {
    const { view, hud } = c;
    this.root.add(this.fx.points);
    const sun = new THREE.DirectionalLight(0xffffff, 1.3);
    sun.position.set(2, 5, 3);
    this.root.add(new THREE.HemisphereLight(0xffffff, 0x556080, 1.7), sun);
    view.scene.add(this.root);
    hud.root.classList.add('bolt');
    hud.reticle.className = 'g-reticle bow';
    this.ward.className = 'g-ward';
    this.names.className = 'g-names';
    this.names.hidden = this.nameBtn.hidden = this.startBtn.hidden = true;
    this.shieldBtn.hidden = !c.code;
    this.alignBtn.hidden = !c.realign;
    this.alignBtn.addEventListener('click', () => void this.realign());
    this.spells.className = 'g-spells';
    for (const s of SPELLS) {
      const b = button('', '');
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${s.icon}</svg><span>${s.name}</span><small>${BOLT.cost[s.id]}</small>`;
      b.hidden = s.id === 'heal' && !c.code;
      b.addEventListener('pointerdown', () => (s.id === 'heal' ? this.heal() : this.summon(s.id)));
      this.spellBtns.set(s.id, b);
      this.spells.append(b);
    }
    this.iceBtn.addEventListener('pointerdown', () => this.fire('ice'));
    hud.root.append(this.ward, this.alignBtn, this.shieldBtn, this.iceBtn, this.spells, this.startBtn, this.nameBtn, this.names);
    hud.action.hidden = false;
    for (const b of [hud.action, this.shieldBtn, this.iceBtn, this.spells, this.startBtn, this.nameBtn, this.names, this.alignBtn, hud.closeBtn, hud.soundBtn]) b.addEventListener('beforexrselect', (e) => e.preventDefault());
    hud.action.addEventListener('pointerdown', (e) => {
      hud.action.setPointerCapture(e.pointerId);
      this.charge = this.t;
    });
    hud.action.addEventListener('pointerup', () => this.release());
    hud.action.addEventListener('pointercancel', () => (this.charge = -1));
    hud.action.addEventListener('contextmenu', (e) => e.preventDefault());
    this.shieldBtn.addEventListener('pointerdown', () => this.shield());
    this.startBtn.addEventListener('click', () => this.match.startRound());
    this.nameBtn.addEventListener('click', () => this.openNames());
    this.finder.onResult = (t) => this.sawPeople(t);
    view.onFrame = (dt) => this.frame(dt);
  }

  /** Pelaa, kunnes pelaaja valitsee lopputuloksesta "Muut pelit". */
  play(): Promise<void> {
    return new Promise((res) => (this.done = res));
  }

  /** Puhelimen paikannus ajelehtii kävellessä: merkin katsominen uudelleen korjaa sen. */
  private async realign(): Promise<void> {
    const { hud } = this.c;
    hud.root.classList.add('aligning');
    try {
      await this.c.realign!(() => this.match.tick(performance.now() / 1000, this.whereAmI()));
      hud.toast('Kohdistettu uudelleen.', 1.5);
    } catch (e) {
      hud.toast(`Kohdistus ei onnistunut: ${(e as Error).message}`, 3);
    } finally {
      hud.root.classList.remove('aligning');
    }
  }

  // --- Ruutusilmukka ---

  private frame(dt: number): void {
    const { view, hud } = this.c;
    this.t += dt;
    shared.uT.value = this.t;
    if (view instanceof GyroView) this.fitFov(view);
    const now = performance.now() / 1000;
    this.eye.setFromMatrixPosition(view.camera.matrixWorld);
    this.aim.set(0, 0, -1).transformDirection(view.camera.matrixWorld);
    this.match.tick(now, this.whereAmI());
    this.look();
    this.moveBalls(now);
    this.moveInbound(now);
    this.drawPeople(dt, now);
    this.drawBugs(dt, now);
    this.moveSparks(now);
    this.drawHud(now);
    hud.endFrame();
  }

  private get compass(): boolean {
    return this.c.view.kind === 'gyro' && this.c.orientation.absolute;
  }

  private whereAmI() {
    const pos = this.c.getPos();
    const acc = this.c.getAccuracy();
    return {
      gps: pos && acc !== null ? { pos, acc } : null,
      heading: this.compass ? this.c.orientation.cameraHeadingDeg() : null,
      pose: this.c.frame && !this.c.view.lost ? this.c.frame.mine(this.c.view.camera) : null,
      tags: this.c.tags,
    };
  }

  /** Kameran kuvakulma: alkuarvo videon koosta ja tarkennus sen mukaan, miten kohteet siirtyvät kuvassa. */
  private fitFov(view: GyroView): void {
    const { w, h } = view.videoSize;
    if (!w) return;
    const cam = view.camera;
    const key = `${w}x${h}@${innerWidth}x${innerHeight}`;
    if (key !== this.fitFor) {
      this.fitFor = key;
      const saved = Number(localStorage.getItem(FOV_KEY)) || Number(localStorage.getItem('taikakyla.kuvakulma')) || 66;
      const v = coverFov(clamp(saved, 45, 90), w, h, innerWidth, innerHeight);
      this.fit = new FovFit(Math.tan(THREE.MathUtils.degToRad(v / 2)) * cam.aspect);
    }
    const v = 2 * THREE.MathUtils.radToDeg(Math.atan(this.fit!.half / cam.aspect));
    if (Math.abs(v - cam.fov) < 0.15) return;
    cam.fov = v;
    cam.updateProjectionMatrix();
  }

  // --- Tunnistus ---

  /** Suunta näkymän koordinaatteina, tai null jos se on kuvan ulkopuolella. */
  private project(d: Dir): { x: number; y: number } | null {
    const cam = this.c.view.camera;
    vecOf(d, tmp).add(this.eye).applyMatrix4(cam.matrixWorldInverse);
    if (tmp.z > -0.05) return null;
    tmp.applyMatrix4(cam.projectionMatrix);
    return Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1 ? { x: tmp.x, y: tmp.y } : null;
  }

  private look(): void {
    const { view } = this.c;
    const feed = view.feed();
    if (!feed || !this.finder.idle) return;
    const now = performance.now() / 1000;
    const cam = view.camera;
    const minHy = minCrop(feed.rows ?? 1080);
    // Lentävän pallon kohde on tärkein, sitten tähtäintä lähin ihminen.
    const inFlight = this.balls.find((b) => b.aimedTrack !== null)?.aimedTrack;
    const tr = this.finder.tracker.tracks.find((x) => x.id === inFlight) ?? this.nearest(Infinity);
    let focus: { x: number; y: number; hy: number } | null = null;
    if (tr) {
      const dt = Math.min(0.3, now - tr.t);
      const p = this.project({ az: tr.az + tr.vaz * dt, el: tr.el + tr.vel * dt });
      if (p) focus = { ...p, hy: Math.tan(tr.hh) * cam.projectionMatrix.elements[5] };
    }
    const f = dirOf(this.aim);
    this.lookYaw = f.az;
    this.finder.look(view.renderer, cam, feed, pickCrop(this.looks++, focus, minHy, cam.projectionMatrix.elements[5] / cam.projectionMatrix.elements[0]));
  }

  private sawPeople(t: number): void {
    const solid = this.finder.tracker.solid;
    if (solid.length) this.seenAt = this.t;
    identify(solid, this.clues());
    if (!this.fit || Math.abs(this.aim.y) > 0.4) return;
    for (const tr of solid) {
      if (tr.t !== t) continue;
      const x = Math.tan(clamp(wrapPi(tr.az - this.lookYaw), -1.2, 1.2)) / this.fit.half;
      const p = this.last.get(tr.id);
      if (p && t - p.t < 0.5) this.fit.add(wrapPi(this.lookYaw - p.yaw), x - p.x);
      this.last.set(tr.id, { yaw: this.lookYaw, x, t });
    }
    if (this.last.size > 30) this.last.clear();
  }

  private clues(): Clue[] {
    const me = this.c.getPos();
    const acc = this.c.getAccuracy();
    return [...this.match.rivals.values()].map((r) => {
      const b = this.bodyOf(r);
      if (b) {
        const d = b.distanceTo(this.eye);
        return { id: r.id, az: dirOf(b.sub(this.eye).normalize()).az, azTol: Math.atan2(0.7, d) + 0.03, dist: d, distTol: 1 + d * 0.15, look: r.look };
      }
      if (!me || acc === null || !r.gps || !this.compass) return { id: r.id, look: r.look };
      const q = gpsClue(r.id, THREE.MathUtils.degToRad(bearingDeg(me, r.gps.pos)), distanceM(me, r.gps.pos), acc, r.gps.acc);
      return { ...q, look: r.look };
    });
  }

  /** Vartalon keskikohta merkkikohdistuksen mukaan, jos molemmat ovat kohdistaneet. Viestin viive arvioidaan nopeudesta. */
  private bodyOf(r: Rival): THREE.Vector3 | null {
    if (!this.c.frame || !r.pose || r.tags !== this.c.tags || this.c.view.lost) return null;
    const { now, prev, t, dt } = r.pose;
    const age = performance.now() / 1000 - t;
    if (age > 1.5) return null;
    const k = Math.min(0.3, age + 0.08) / dt;
    const p: SharedPose = [now[0] + (now[0] - prev[0]) * k, now[1], now[2] + (now[2] - prev[2]) * k, now[3]];
    return this.c.frame.body(p, new THREE.Vector3());
  }

  /** Tähtäintä lähin ihminen enintään max radiaanin päässä vartalon reunasta. */
  private nearest(max: number): Track | null {
    const a = dirOf(this.aim);
    let best: Track | null = null;
    let least = max;
    for (const tr of this.finder.tracker.solid) {
      const g = Math.hypot(Math.max(0, Math.abs(wrapPi(tr.az - a.az)) - tr.hw), Math.max(0, Math.abs(tr.el - a.el) - tr.hh));
      if (g < least || (!best && g <= least)) {
        least = g;
        best = tr;
      }
    }
    return best;
  }

  /** Harjoittelussa jokainen ihminen on maali; pelissä vain pelaajaksi tunnistettu. */
  private valid(tr: Track): boolean {
    return !this.match.rivals.size || tr.who !== null;
  }

  // --- Ampuminen ---

  private release(): void {
    if (this.charge < 0) return;
    const big = this.t - this.charge >= BOLT.chargeS && this.match.affords('big');
    this.charge = -1;
    this.fire(big ? 'big' : 'small');
  }

  private fire(kind: Shot): void {
    const { hud, sound } = this.c;
    if (!this.match.down && !this.enough(kind)) return;
    const big = kind === 'big';
    const bug = this.aimedBug();
    const tr = bug ? null : this.nearest(0.12);
    let dist = bug?.pos.distanceTo(this.eye) ?? tr?.dist ?? FALLBACK_M;
    let to = tr?.who ?? null;
    if (!tr && !bug) {
      // Kamera ei näe ketään, mutta merkkikohdistus voi tietää, että pelaaja on tähtäimessä.
      for (const r of this.match.rivals.values()) {
        const b = this.bodyOf(r);
        if (b && b.clone().sub(this.eye).normalize().angleTo(this.aim) < 0.12) {
          to = r.id;
          dist = b.distanceTo(this.eye);
        }
      }
    }
    const dur = flightS(dist, kind);
    const id = this.match.shoot(to, dur, kind);
    if (!id) return;
    const glow = new Glow(HEX(kind === 'ice' ? ICE : this.match.color), big ? 0.6 : 0.32, 1.3);
    this.root.add(glow);
    this.balls.push({ id, kind, start: performance.now() / 1000, from: this.eye.clone(), dir: this.aim.clone(), speed: dist / dur, glow, passed: new Set(), pending: [], aimed: to, aimedTrack: tr?.id ?? null });
    this.practice.shots++;
    if (kind === 'ice') sound.glide([1800, 900], 0.3, 0.12, 'sine', 4000);
    sound.whoosh(big ? 300 : 700, big ? 1400 : 2600, big ? 0.6 : 0.35, 0.35);
    navigator.vibrate?.(big ? 60 : 25);
    if (!tr && !to && !bug && this.finder.state === 'on') hud.toast('Tähtäimessä ei ole ketään.', 1.2);
  }

  private moveBalls(now: number): void {
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      const color = HEX(b.kind === 'ice' ? ICE : this.match.color);
      const big = b.kind === 'big';
      const age = now - b.start;
      const p = tmp2.copy(b.dir).multiplyScalar(b.speed * age).add(b.from);
      const rel = tmp3.copy(p).sub(this.eye);
      const far = rel.length();
      // Pallo näyttää lähtevän kädestä ja asettuu heti tähtäyslinjalle.
      b.glow.position.copy(p);
      b.glow.position.y -= 0.28 * Math.exp(-age * 9);
      if (far > 0.8) this.fx.emit({ pos: b.glow.position, color, count: big ? 3 : 2, jitter: big ? 0.15 : 0.06, spread: 0.25, life: 0.45, size: big ? 0.22 : 0.12 });
      if (age > 0.12) {
        const ball = dirOf(rel.normalize());
        for (const tg of this.targets()) {
          if (b.passed.has(tg.key) || far < tg.dist) continue;
          b.passed.add(tg.key);
          b.pending.push({ key: tg.key, t: now, ball, dist: tg.dist });
        }
      }
      if (this.judge(b, now) || ((far > RANGE_M || age > 7) && !b.pending.length)) {
        this.root.remove(b.glow);
        b.glow.material.dispose();
        this.balls.splice(i, 1);
      }
    }
  }

  /** Kaikki, joihin pallo voi osua: kuvassa näkyvät ihmiset ja merkkikohdistuksella tunnetut pelaajat, joita kamera ei näe. */
  private targets(): { key: string; dist: number }[] {
    const out = this.finder.tracker.solid.filter((t) => this.valid(t)).map((t) => ({ key: `t${t.id}`, dist: t.dist }));
    for (const r of this.match.rivals.values()) {
      if (this.finder.tracker.solid.some((t) => t.who === r.id)) continue;
      const b = this.bodyOf(r);
      if (b) out.push({ key: `p${r.id}`, dist: b.distanceTo(this.eye) });
    }
    for (const [id, s] of this.bugs) if (s.bug.owner !== this.match.id) out.push({ key: `b${id}`, dist: s.pos.distanceTo(this.eye) });
    return out;
  }

  /** Ratkaisee pallon ohitukset, kun kamera on ehtinyt kuvata kohteen osumahetkellä. true = osui, pallo katoaa. */
  private judge(b: Ball, now: number): boolean {
    for (let i = b.pending.length - 1; i >= 0; i--) {
      const q = b.pending[i];
      const radius = BOLT.radius[b.kind];
      if (q.key[0] === 'b') {
        // Ötökkä piirretään samaan kuvaan, joten sen paikka tiedetään heti.
        b.pending.splice(i, 1);
        const spot = this.bugs.get(q.key.slice(1));
        if (!spot) continue;
        const at = dirOf(tmp.copy(spot.pos).sub(this.eye).normalize());
        if (Math.hypot(wrapPi(q.ball.az - at.az) * Math.cos(at.el), q.ball.el - at.el) * q.dist > BUG_RADIUS[spot.bug.kind] + radius * 0.5) continue;
        spot.model.hurt = 1;
        this.burst(spot.pos, HEX(this.match.color), b.kind === 'big' ? 60 : 30);
        this.match.hitBug(b.id, spot.bug, b.kind);
        return true;
      }
      if (q.key[0] === 'p') {
        b.pending.splice(i, 1);
        const r = this.match.rivals.get(q.key.slice(1));
        const body = r && this.bodyOf(r);
        if (!r || !body) continue;
        const d = body.distanceTo(this.eye);
        const s = { t: q.t, ...dirOf(tmp.copy(body).sub(this.eye).normalize()), hw: Math.atan(0.3 / d), hh: Math.atan(0.88 / d) };
        const im = impact(q.ball, s, d, radius);
        if (im.hit) return this.strike(b, r, body);
        this.nearMiss(b, r.id, im.missM, im.side);
        continue;
      }
      const tr = this.finder.tracker.tracks.find((x) => `t${x.id}` === q.key);
      const s = tr && trackAt(tr, q.t, now);
      if (!tr || !s) {
        if (tr && now - q.t < 0.6) continue;
        b.pending.splice(i, 1);
        if (b.aimedTrack !== null && q.key === `t${b.aimedTrack}`) this.c.hud.toast('Kohde katosi kuvasta. Pidä se näkyvissä, kunnes pallo on perillä.', 2.2);
        continue;
      }
      b.pending.splice(i, 1);
      const im = impact(q.ball, s, q.dist, radius);
      const r = tr.who ? this.match.rivals.get(tr.who) : undefined;
      if (im.hit) return this.strike(b, r, vecOf(q.ball, new THREE.Vector3()).multiplyScalar(q.dist).add(this.eye), tr);
      if (b.aimedTrack === tr.id) this.nearMiss(b, r?.id ?? null, im.missM, im.side);
    }
    return false;
  }

  private strike(b: Ball, r: Rival | undefined, at: THREE.Vector3, tr?: Track): true {
    const { hud, sound } = this.c;
    const color = HEX(b.kind === 'ice' ? ICE : this.match.color);
    const big = b.kind === 'big';
    const size = Math.max(0.12, at.distanceTo(this.eye) * 0.02);
    this.fx.emit({ pos: at, color, count: big ? 90 : 45, spread: big ? 5 : 3, life: 0.8, size: size * 1.4 });
    this.fx.emit({ pos: at, color: WHITE, count: 16, spread: 2, life: 0.4, size });
    const fig = this.figures.get(r?.id ?? `t${tr?.id}`);
    if (fig) fig.shake = 1;
    this.practice.hits++;
    if (r) this.match.hit(b.id, r.id, b.kind);
    else {
      sound.note(880, 0.2, 0.6, 'triangle');
      navigator.vibrate?.(60);
      hud.toast(`Osuma! ${this.practice.hits}/${this.practice.shots}`, 1.6);
    }
    return true;
  }

  private nearMiss(b: Ball, who: string | null, missM: number, side: string): void {
    const cm = Math.max(1, Math.round(missM * 100));
    const where = { left: 'vasemmalta', right: 'oikealta', over: 'yläpuolelta', under: 'alapuolelta' }[side];
    this.c.hud.toast(`Ohi ${where}, ${cm < 100 ? `${cm} cm` : `${(cm / 100).toFixed(1).replace('.', ',')} m`}`, 1.8);
    if (who && missM < 3) this.match.missed(b.id, who, cm);
  }

  // --- Loitsut ---

  private enough(s: Spell): boolean {
    if (this.match.affords(s)) return true;
    this.c.hud.toast(`Mana ei riitä: tarvitset ${BOLT.cost[s]}`, 1.2);
    return false;
  }

  private heal(): void {
    const m = this.match;
    if (m.down || performance.now() / 1000 < m.healReady) return;
    if (m.hp >= BOLT.maxHp) return this.c.hud.toast('Elämäsi ovat jo täynnä.', 1.2);
    if (!this.enough('heal') || !m.heal()) return;
    this.c.hud.flash('#6bff9a');
    this.c.sound.chord([523, 659, 988], 0.05);
  }

  /** Apuötökkä käy tähtäimessä olevan pelaajan kimppuun, tai lähimmän, jos tähtäimessä ei ole ketään. */
  private summon(kind: BugKind): void {
    const m = this.match;
    const { hud, sound } = this.c;
    if (m.down || m.waiting) return;
    if (m.bugs.length >= BOLT.maxBugs) return hud.toast(`Sinulla on jo ${BOLT.maxBugs} apuötökkää.`, 1.4);
    if (!this.enough(kind)) return;
    const alive = [...m.rivals.values()].filter((r) => r.hp > 0);
    const who = this.nearest(Infinity)?.who;
    const to = (alive.find((r) => r.id === who) ?? alive[0])?.id ?? null;
    if (m.rivals.size && !to) return hud.toast('Kaikki vastustajat ovat kaatuneina.', 1.4);
    if (!m.summon(kind, to)) return;
    sound.glide([180, 420, 300], 0.45, 0.16, 'triangle', 1500);
    navigator.vibrate?.(40);
    hud.toast({ fly: 'Tulikärpänen ampuu puolestasi.', beetle: 'Kivikuoriainen ottaa osumat vastaan.', spider: 'Hämähäkki juoksee vastustajan kimppuun!' }[kind], 1.8);
  }

  // --- Apuötökät ---

  /** Pelaajan vartalon paikka. Kuvasta kadonnut pelaaja pysyy viimeksi tiedetyssä kohdassa. null = harjoittelun maali. */
  private place(id: string | null): THREE.Vector3 {
    if (id === this.match.id) return this.eye.clone().setY(this.eye.y - EYE_M + HALF);
    const key = id ?? '';
    const r = id === null ? undefined : this.match.rivals.get(id);
    const fig = r && this.figures.get(r.id);
    const tr = id === null ? this.nearest(Infinity) : null;
    let at: THREE.Vector3 | null = fig?.seen ? fig.pos.clone() : tr ? vecOf(tr).multiplyScalar(tr.dist).add(this.eye) : null;
    if (!at && r && this.compass && (r.gps || r.heading !== null)) at = this.sourceOf(r);
    if (!at) at = this.lastAt.get(key) ?? vecOf({ az: dirOf(this.aim).az, el: -0.06 }).multiplyScalar(id === null ? 7 : FALLBACK_M).add(this.eye);
    this.lastAt.set(key, at);
    return at.clone();
  }

  /** Ötökän paikka omistajan ja kohteen väliseltä linjalta. Kaikki puhelimet laskevat sen itse, joten yhteistä koordinaatistoa ei tarvita. */
  private bugPlace(b: Bug, now: number, out: THREE.Vector3): number {
    const from = this.place(b.owner);
    const to = this.place(b.to);
    const age = Math.max(0, now - b.born);
    const u = tmp2.copy(to).sub(from).setY(0);
    const d = Math.max(0.5, u.length());
    u.divideScalar(d);
    const side = Number(b.id.split(':')[1]) % 2 ? 1 : -1;
    const face = Math.atan2(u.x, u.z);
    if (b.kind === 'spider') {
      const k = Math.min(1, age / BOLT.bugs.spider.lifeS);
      const run = Math.min(2, d * 0.3) * (1 - k) + (d - 0.5) * k;
      const sway = Math.sin(age * 2.6) * 0.5 * Math.sin(k * Math.PI) * side;
      out.copy(from).addScaledVector(u, run);
      out.set(out.x - u.z * sway, from.y + (to.y - from.y) * k - HALF, out.z + u.x * sway);
      return face;
    }
    const fly = b.kind === 'fly';
    const spread = fly ? 0.55 : 0.25;
    const rise = Math.min(1, age / 0.6);
    out.copy(from).addScaledVector(u, fly ? Math.min(3, d * 0.4) : Math.min(3.2, d * 0.45));
    out.x -= u.z * spread * side;
    out.z += u.x * spread * side;
    out.y += fly ? -0.2 + 1.05 * rise + Math.sin(age * 2.1) * 0.12 : -HALF - 0.5 * (1 - rise);
    return face;
  }

  private drawBugs(dt: number, now: number): void {
    const { hud, view } = this.c;
    const m = this.match;
    for (const s of this.bugs.values()) s.seen = false;
    const all: { b: Bug; color: string }[] = m.bugs.map((b) => ({ b, color: m.color }));
    for (const r of m.rivals.values()) for (const b of r.bugs) if (now < b.born + BOLT.bugs[b.kind].lifeS) all.push({ b, color: r.color });
    for (const { b, color } of all) {
      let s = this.bugs.get(b.id);
      const fresh = !s;
      if (!s) {
        s = { model: new BugModel(b.kind, color), pos: new THREE.Vector3(), bug: b, seen: true };
        this.root.add(s.model.group);
        this.bugs.set(b.id, s);
      }
      s.seen = true;
      s.bug = b;
      const face = this.bugPlace(b, now, tmp3);
      if (fresh || s.pos.distanceTo(tmp3) > 4) s.model.group.position.copy(tmp3);
      else s.model.group.position.lerp(tmp3, 1 - Math.exp(-dt * 9));
      s.model.group.rotation.y = face;
      s.model.update(dt, this.t, b.kind === 'spider');
      // Osuma-alueen keskikohta: maassa kulkevalla mallin origo on jaloissa.
      s.pos.copy(s.model.group.position);
      if (b.kind !== 'fly') s.pos.y += 0.35;
      if (fresh) this.burst(s.pos, HEX(color), 40);
      if (b.owner !== m.id && b.to === m.id && b.kind !== 'beetle') hud.mark(`b${b.id}`, s.pos, `${BUG_NAMES[b.kind]}!`, view.camera, 'only', '#ffb05a');
    }
    for (const [id, s] of this.bugs) {
      if (s.seen) continue;
      this.burst(s.pos, HEX(s.bug.kind === 'fly' ? FIRE : '#d8d0ff'), 40);
      this.root.remove(s.model.group);
      s.model.dispose();
      this.bugs.delete(id);
    }
  }

  private burst(at: THREE.Vector3, color: THREE.Vector3, count: number): void {
    this.fx.emit({ pos: at, color, count, spread: 2.4, life: 0.7, size: Math.max(0.1, at.distanceTo(this.eye) * 0.025) });
  }

  /** Lähin vastustajan ötökkä tähtäimessä, jos se on lähempänä kuin tähtäimessä oleva ihminen. */
  private aimedBug(): Spot | null {
    let best: Spot | null = null;
    let least = this.nearest(0)?.dist ?? Infinity;
    for (const s of this.bugs.values()) {
      if (s.bug.owner === this.match.id) continue;
      const d = s.pos.distanceTo(this.eye);
      if (d < least && tmp.copy(s.pos).sub(this.eye).angleTo(this.aim) < (BUG_RADIUS[s.bug.kind] + 0.1) / d) {
        least = d;
        best = s;
      }
    }
    return best;
  }

  /** Kohteen suunta kamerakuvasta, tai null jos häntä ei juuri nyt näy. */
  private seenAz(to: string | null): { az: number; dist: number } | null {
    const tr = to === null ? this.nearest(Infinity) : this.finder.tracker.solid.find((t) => t.who === to);
    return tr ? { az: tr.az, dist: tr.dist } : null;
  }

  zap(z: Zap): void {
    const glow = new Glow(HEX(FIRE), 0.26, 1.4);
    this.root.add(glow);
    const from = this.bugs.get(z.bug)?.pos.clone() ?? this.place(z.by);
    this.sparks.push({ z, glow, from, az0: this.seenAz(z.to)?.az ?? null });
    this.c.sound.glide([900, 500], 0.18, z.to === this.match.id ? 0.16 : 0.08, 'sawtooth', 2400);
  }

  private moveSparks(now: number): void {
    const { hud, view } = this.c;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      const k = (now - s.z.start) / BOLT.zapFlightS;
      const atMe = s.z.to === this.match.id;
      const goal = atMe ? tmp.copy(this.eye).setY(this.eye.y - 0.15) : tmp.copy(this.place(s.z.to));
      s.glow.position.lerpVectors(s.from, goal, Math.min(atMe ? 0.96 : 1, k));
      this.fx.emit({ pos: s.glow.position, color: HEX(FIRE), count: 2, jitter: 0.05, spread: 0.3, life: 0.35, size: 0.12 });
      if (atMe) hud.mark(`z${s.z.id}`, s.from, 'Väistä!', view.camera, 'only', '#ff8a7a');
      if (k < 1) continue;
      if (s.z.by === this.match.id) this.judgeZap(s);
      this.root.remove(s.glow);
      s.glow.material.dispose();
      this.sparks.splice(i, 1);
    }
  }

  /** Kärpänen ampuu siihen, missä kohde oli. Sivulle ehtinyt väisti; näkymättömään kohteeseen osuu joka toinen. */
  private judgeZap(s: Spark): void {
    const { z, az0 } = s;
    const at = this.seenAz(z.to);
    const moved = at && az0 !== null ? Math.abs(wrapPi(at.az - az0)) * at.dist : null;
    if (z.to && moved !== null && moved > 0.7) return this.match.missed(z.id, z.to, Math.round(moved * 100));
    if (moved === null && Math.random() < 0.5) return;
    this.burst(s.glow.position, HEX(FIRE), 20);
    if (z.to) this.match.hit(z.id, z.to, 'zap');
    else if (at) this.c.hud.toast('Tulikärpänen osui maaliin.', 1.4);
  }

  // --- Vastustajan pallot ---

  /** Suunta, josta pelaajan pallo tulee: ensisijaisesti kamerasta, sitten merkistä, GPS:stä ja kompassista. */
  private sourceOf(r: Rival | undefined): THREE.Vector3 {
    const flat = dirOf(this.aim).az;
    if (!r) return vecOf({ az: flat, el: 0 }).multiplyScalar(FALLBACK_M).add(this.eye);
    const tr = this.finder.tracker.solid.find((t) => t.who === r.id);
    if (tr) return vecOf(tr).multiplyScalar(tr.dist).add(this.eye);
    const b = this.bodyOf(r);
    if (b) return b;
    const me = this.c.getPos();
    let az = flat;
    if (this.compass && r.heading !== null) az = THREE.MathUtils.degToRad(r.heading + 180);
    else if (this.compass && me && r.gps) az = THREE.MathUtils.degToRad(bearingDeg(me, r.gps.pos));
    return vecOf({ az, el: 0 }).multiplyScalar(FALLBACK_M).add(this.eye);
  }

  private moveInbound(now: number): void {
    const { hud, view } = this.c;
    const live = new Set<string>();
    for (const s of this.match.incoming) {
      const r = this.match.rivals.get(s.by);
      const k = (now - s.start) / s.dur;
      if (k > 1 || !s.atMe) continue;
      live.add(s.id);
      const color = HEX(s.kind === 'ice' ? ICE : (r?.color ?? '#ffffff'));
      const big = s.kind === 'big';
      let g = this.inbound.get(s.id);
      if (!g) {
        g = new Glow(color, big ? 0.55 : 0.3, 1.3);
        this.root.add(g);
        this.inbound.set(s.id, g);
      }
      const from = this.sourceOf(r);
      g.position.lerpVectors(from, tmp.copy(this.eye).setY(this.eye.y - 0.12), Math.min(0.97, k));
      this.fx.emit({ pos: g.position, color, count: 2, jitter: 0.08, spread: 0.2, life: 0.4, size: big ? 0.22 : 0.13 });
      hud.mark(`in${s.id}`, from, 'Väistä!', view.camera, 'only', '#ff8a7a');
    }
    for (const [id, g] of this.inbound) {
      if (live.has(id)) continue;
      this.root.remove(g);
      g.material.dispose();
      this.inbound.delete(id);
    }
  }

  // --- Kuva ---

  private figure(key: string, color: string, look: number[]): Figure {
    let f = this.figures.get(key);
    const id = look.join();
    if (f?.look === id) return f;
    const avatar = new Avatar(unpackLook(look));
    if (f) {
      f.group.remove(f.avatar.group);
      f.avatar.dispose();
      f.group.add(avatar.group);
      return Object.assign(f, { avatar, look: id });
    }
    const ring = runeCircle(HEX(color), 0.75);
    ring.position.y = 0;
    const group = new THREE.Group();
    const shield = shieldBubble();
    group.add(avatar.group, ring, shield);
    this.root.add(group);
    f = { group, avatar, look: id, speed: 0, ring, shield, pos: new THREE.Vector3(), seen: false, shake: 0 };
    this.figures.set(key, f);
    return f;
  }

  private drawPeople(dt: number, now: number): void {
    const { hud, view } = this.c;
    for (const f of this.figures.values()) f.seen = false;
    const camOnly = new Set<string>();
    for (const tr of this.finder.tracker.solid) {
      const lead = clamp(now - tr.t, 0, 0.15);
      const at = vecOf({ az: tr.az + tr.vaz * lead, el: tr.el + tr.vel * lead }, tmp).multiplyScalar(tr.dist).add(this.eye);
      if (!this.valid(tr)) {
        hud.mark(`t${tr.id}`, tmp2.copy(at).setY(at.y + Math.tan(tr.hh) * tr.dist), 'Ei pelaaja', view.camera, false, '#aab');
        continue;
      }
      const r = tr.who ? this.match.rivals.get(tr.who) : undefined;
      if (r) camOnly.add(r.id);
      const half = Math.min(1.1, Math.tan(tr.hh) * tr.dist);
      let label = r ? `${r.name}  ${r.hp > 0 ? `${r.hp} ❤` : 'kaatui'}  ${tr.dist.toFixed(0)} m` : `Maali  ${tr.dist.toFixed(0)} m`;
      const b = r && this.bodyOf(r);
      if (b) {
        // Vertailu: paljonko merkkikohdistus ja kamera ovat eri mieltä sivusuunnassa.
        const off = Math.abs(wrapPi(dirOf(tmp2.copy(b).sub(this.eye).normalize()).az - tr.az)) * tr.dist;
        label += `  merkki ±${Math.round(off * 100)} cm`;
      }
      this.pose(r?.id ?? `t${tr.id}`, r?.color ?? '#c79bff', r?.avatar ?? this.targetLook(tr.id), at, half, label, dt, r ? r.hp <= 0 : false);
    }
    for (const r of this.match.rivals.values()) {
      if (camOnly.has(r.id)) continue;
      const b = this.bodyOf(r);
      if (b) this.pose(r.id, r.color, r.avatar, b, 0.88, `${r.name}  ${r.hp} ❤  ${b.distanceTo(this.eye).toFixed(0)} m  (merkistä)`, dt, r.hp <= 0, true);
    }
    for (const [key, f] of this.figures) {
      if (f.seen) continue;
      this.root.remove(f.group);
      f.group.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      });
      this.figures.delete(key);
    }
  }

  /** Harjoittelun maali saa oman satunnaisen hahmonsa. */
  private targetLook(id: number): number[] {
    let k = id;
    return packLook(randomLook(() => ((k = (k * 73 + 41) % 997) / 997)));
  }

  private pose(key: string, color: string, look: number[], at: THREE.Vector3, half: number, label: string, dt: number, down: boolean, edge = false): void {
    const fresh = !this.figures.has(key);
    const f = this.figure(key, color, look);
    tmp2.copy(f.pos);
    f.seen = true;
    if (fresh || f.pos.distanceTo(at) > 4) f.pos.copy(at);
    else f.pos.lerp(at, 1 - Math.exp(-dt * 13));
    const v = fresh ? 0 : Math.max(0, f.pos.distanceTo(tmp2) / Math.max(dt, 0.005) - 0.35);
    f.speed += (Math.min(5, v) - f.speed) * (1 - Math.exp(-dt * 5));
    f.shake = Math.max(0, f.shake - dt * 2);
    f.group.position.copy(f.pos);
    f.avatar.group.rotation.y = Math.atan2(this.eye.x - f.pos.x, this.eye.z - f.pos.z);
    f.avatar.group.scale.set((half / HALF) * WIDE, half / HALF, (half / HALF) * WIDE);
    f.avatar.update(dt, this.t, f.speed, f.shake, down);
    f.ring.position.y = -half + 0.03;
    f.ring.material.uniforms.uP.value = down ? 0.25 : 1;
    const up = (this.match.rivals.get(key)?.shieldUntil ?? 0) > performance.now() / 1000 && !down;
    const u = f.shield.material.uniforms;
    u.uP.value += ((up ? 1 : 0) - u.uP.value) * (1 - Math.exp(-dt * 16));
    u.uHit.value = Math.max(0, u.uHit.value - dt * 2.5);
    f.shield.visible = u.uP.value > 0.02;
    f.shield.scale.set(0.8, half + 0.3, 0.8);
    if (up) label += '  kilpi';
    this.c.hud.mark(key, tmp2.copy(f.pos).setY(f.pos.y + half + 0.42), label, this.c.view.camera, edge, color);
  }

  private drawHud(now: number): void {
    const { hud, view, code } = this.c;
    const m = this.match;
    const r = m.round;
    const left = r?.started ? Math.max(0, Math.ceil(r.to - now)) : 0;
    const row = (a: string, b: string) => `<div class="g-row"><span>${a}</span><span>${b}</span></div>`;
    const mana = `<div class="g-bar mana${now < m.frozenUntil ? ' frozen' : ''}"><i style="width:${Math.round((m.mana / BOLT.mana) * 100)}%"></i></div>`;
    const swarm = m.bugs.length ? `Ötököitä ${m.bugs.length}/${BOLT.maxBugs}` : '';
    if (code) {
      const place = m.ranks().findIndex((x) => x.me) + 1;
      const n = m.rivals.size + 1;
      hud.setStats(
        `<div class="g-bar${m.hp <= 35 ? ' low' : ''}"><i style="width:${m.down ? 0 : m.hp}%"></i></div>` +
          mana +
          row(`${m.score} pistettä`, r?.started ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : `Koodi ${code}`) +
          row(n > 1 ? (r?.started ? `Sija ${place}/${n}` : `Pelaajia ${n}`) : 'Odotetaan kavereita', swarm),
      );
    } else hud.setStats(mana + row('Harjoittelu', `Osumat ${this.practice.hits}/${this.practice.shots}`) + (swarm && row(swarm, '')));

    const wait = Math.ceil((r && !r.started ? r.from : 0) - now);
    if (wait > 0 && wait !== this.countShown && wait <= 3) {
      hud.title(String(wait), 'Hajaantukaa');
      this.c.sound.note(440, 0.15, 0.3, 'triangle');
    }
    this.countShown = wait;

    const tr = this.nearest(0);
    const locked = !!this.aimedBug() || (!!tr && this.valid(tr) && (tr.who ? m.rivals.get(tr.who)!.hp > 0 : true));
    hud.reticle.className = `g-reticle bow${locked ? ' locked' : ''}`;
    const held = this.charge >= 0 ? this.t - this.charge : 0;
    const big = held >= BOLT.chargeS && m.affords('big');
    const idle = m.down || m.waiting || m.shielded;
    hud.action.classList.toggle('empty', idle || now < m.fireReady || !m.affords('small'));
    hud.action.classList.toggle('full', big);
    hud.action.style.setProperty('--load', `${Math.min(1, held / BOLT.chargeS) * 100}%`);
    setText(hud.action, m.down ? 'Kaatunut' : big ? 'Päästä!' : 'Ammu');
    const cool = m.shieldReady - now;
    this.shieldBtn.classList.toggle('off', cool > 0 || m.down || !m.affords('shield'));
    this.iceBtn.classList.toggle('off', idle || now < m.fireReady || !m.affords('ice'));
    for (const [id, b] of this.spellBtns) {
      const no = m.down || !m.affords(id) || (id === 'heal' ? m.hp >= BOLT.maxHp || now < m.healReady : m.waiting || m.bugs.length >= BOLT.maxBugs);
      b.classList.toggle('off', no);
    }
    setText(this.shieldBtn, cool > 0 && !m.shielded ? `${Math.ceil(cool)} s` : 'Kilpi');
    this.ward.classList.toggle('on', m.shielded);
    hud.root.classList.toggle('fallen', m.down);
    this.startBtn.hidden = !code || !!r || !m.rivals.size;
    this.nameBtn.hidden = m.rivals.size < 2 || !tr || !this.names.hidden;

    let hint = '';
    if (!view.hasCamera) hint = 'Peli tarvitsee kameran. Salli kameran käyttö selaimen asetuksista.';
    else if (this.finder.state === 'failed') hint = 'Ihmisten tunnistus ei käynnistynyt. Sulje peli ja avaa se uudelleen Chromessa.';
    else if (this.finder.state === 'loading') hint = 'Ladataan ihmisten tunnistusta, ensimmäisellä kerralla noin 15 Mt…';
    else if (m.down) hint = `Kaaduit! Jatkat ${Math.ceil(m.downUntil - now)} s päästä`;
    else if (r && !r.started) hint = `Erä alkaa ${Math.max(1, wait)} s päästä`;
    else if (view.lost) hint = 'Paikannus hukassa. Osoita kameraa hetki maahan tai seinään.';
    else if (this.t - this.seenAt > 6 && !this.balls.length) hint = 'Osoita kameralla ihmistä. Parhaiten näkyy valoisassa, alle 40 metrin päästä.';
    else if (code && !m.rivals.size) hint = `Kaveri liittyy koodilla ${code}. Voit harjoitella sillä välin.`;
    const odd = this.c.tags ? [...m.rivals.values()].find((x) => x.tags !== this.c.tags) : undefined;
    if (!hint && odd && !r) hint = `${odd.name} ei käytä samaa merkkiasetusta, joten häneen osutaan vain kameralla.`;
    hud.hint(hint);
  }

  private shield(): void {
    const m = this.match;
    if (m.down || performance.now() / 1000 < m.shieldReady || !this.enough('shield') || !m.raiseShield()) return;
    this.charge = -1;
    this.c.sound.glide([220, 660], 0.4, 0.12, 'triangle', 1800);
    navigator.vibrate?.(30);
  }

  /** Kolmen tai useamman pelissä: kerrotaan kuka tähtäimessä on, ja peli muistaa hänen vaatteensa. */
  private openNames(): void {
    const tr = this.nearest(0.05);
    if (!tr?.look) return this.c.hud.toast('Mene lähemmäs, jotta vaatteet erottuvat.', 2);
    const id = tr.id;
    const close = () => (this.names.hidden = true);
    const items = [...this.match.rivals.values()].map((r) => {
      const b = button('', r.name);
      b.addEventListener('click', () => {
        const t = this.finder.tracker.tracks.find((x) => x.id === id);
        if (t?.look) {
          this.match.tellLook(r.id, t.look);
          identify(this.finder.tracker.solid, this.clues());
          this.c.hud.toast(`${r.name} tunnistetaan nyt vaatteista.`, 2);
        } else this.c.hud.toast('Hän ehti kadota kuvasta. Yritä uudelleen.', 2);
        close();
      });
      return b;
    });
    const no = button('secondary', 'Peru');
    no.addEventListener('click', close);
    const p = document.createElement('p');
    p.textContent = 'Kuka tähtäimessä on?';
    this.names.replaceChildren(p, ...items, no);
    this.names.hidden = false;
  }

  // --- Pelin tapahtumat ---

  joined(name: string): void {
    this.c.hud.toast(`${name} liittyi peliin`, 2.5);
    this.c.sound.chord([523, 659, 784]);
  }
  left(name: string): void {
    this.c.hud.toast(`${name} poistui`, 2.5);
  }
  shot(s: Incoming): void {
    if (!s.atMe || this.match.down) return;
    this.c.sound.whoosh(1800, 500, Math.max(0.3, s.dur), 0.3);
    navigator.vibrate?.(40);
  }
  hurt(by: Rival | undefined, kind: Harm, result: Outcome, dmg: number): void {
    const { hud, sound } = this.c;
    const who = by?.name ?? 'Joku';
    if (result === 'guard') {
      const spot = this.bugs.get(this.match.bugs.find((b) => b.kind === 'beetle')?.id ?? '');
      if (spot) spot.model.hurt = 1;
      hud.toast('Kivikuoriainen otti osuman puolestasi', 1.6);
      return sound.note(220, 0.25, 0.5, 'triangle');
    }
    if (result === 'block') {
      hud.flash('#8fd8ff');
      hud.toast(`Kilpi torjui: ${who}`, 1.6);
      return sound.note(1200, 0.2, 0.5, 'triangle');
    }
    const down = result === 'down';
    hud.flash(kind === 'ice' ? ICE : '#ff4a3a');
    navigator.vibrate?.(down ? [200, 80, 300] : 180);
    sound.glide([300, 90], 0.4, 0.3, 'square', 700);
    if (down) {
      this.charge = -1;
      hud.title('Kaaduit', `${who} osui`);
    } else if (kind === 'ice') hud.toast(`${who} jäädytti sinut: mana ei palaudu hetkeen, −${dmg}`, 2.2);
    else if (kind === 'zap') hud.toast(`Tulikärpänen osui, −${dmg}. Ammu se tai väistä.`, 1.8);
    else if (kind === 'bite') hud.toast(`Hämähäkki puri, −${dmg}`, 1.8);
    else hud.toast(`${who} osui sinuun, −${dmg}`, 1.8);
  }
  dodged(by: Rival | undefined, cm: number): void {
    this.c.hud.toast(`Väistit pallon! ${by?.name ?? 'Kaveri'} ampui ${cm < 100 ? `${cm} cm` : `${Math.round(cm / 100)} m`} ohi`, 1.8);
  }
  bit(b: Bug): void {
    const at = this.bugs.get(b.id)?.pos;
    if (at) this.burst(at, HEX('#d8d0ff'), 60);
    if (!b.to) this.c.hud.toast('Hämähäkki pääsi maaliin asti.', 1.6);
  }
  bugHit(_owner: Rival | undefined, dead: boolean): void {
    this.c.sound.note(dead ? 660 : 330, 0.18, 0.5, 'triangle');
    if (dead) this.c.hud.toast(`Ötökkä tuhottu, +${BOLT.points.bug}`, 1.6);
  }
  bugLost(b: Bug, by: Rival | undefined): void {
    this.c.hud.toast(`${by?.name ?? 'Joku'} tuhosi: ${BUG_NAMES[b.kind]}`, 1.6);
  }
  landed(who: Rival | undefined, kind: Harm, result: Outcome, points: number): void {
    const { hud, sound } = this.c;
    const n = who?.name ?? 'Kaveri';
    if (result === 'block' && who) {
      const f = this.figures.get(who.id);
      if (f) f.shield.material.uniforms.uHit.value = 1;
      sound.note(1200, 0.15, 0.5, 'triangle');
    }
    if (result === 'block') return hud.toast(`${n} torjui kilvellä`, 1.6);
    if (result === 'guard') return hud.toast(`${n}: kivikuoriainen otti osuman`, 1.6);
    // Ötökät käyvät kaatuneenkin kimppuun, eikä siitä tarvitse kertoa.
    if (result === 'safe') return kind === 'zap' || kind === 'bite' ? undefined : hud.toast(`${n} on hetken suojassa`, 1.6);
    navigator.vibrate?.(60);
    sound.chord(result === 'down' ? [523, 659, 784, 1046] : [784, 1046], 0.06);
    if (result === 'down') hud.title(`${n} kaatui`, `+${points} pistettä`);
    else if (kind === 'zap') hud.toast(`Tulikärpäsesi osui: ${n}`, 1.4);
    else if (kind === 'bite') hud.toast(`Hämähäkkisi puri: ${n}, +${points}`, 1.6);
    else hud.toast(`${kind === 'ice' ? 'Jäädytit' : 'Osuma'}: ${n}, +${points}`, 1.6);
  }
  revived(): void {
    this.c.hud.toast('Olet taas pelissä, hetken suojassa.', 2);
  }
  round(phase: 'countdown' | 'go' | 'end', ranks: Rank[]): void {
    const { hud, sound } = this.c;
    if (phase === 'countdown') return hud.reset();
    if (phase === 'go') {
      hud.reset();
      hud.title('Nyt!', 'Kolme minuuttia');
      return sound.chord([392, 523, 784]);
    }
    this.names.hidden = true;
    const place = ranks.findIndex((r) => r.me) + 1;
    const list = document.createElement('ol');
    list.className = 'g-ranks';
    for (const r of ranks) {
      const li = document.createElement('li');
      li.textContent = `${r.name}: ${r.score} p, kaatui ${r.downs}`;
      if (r.me) li.className = 'me';
      list.append(li);
    }
    const tie = ranks.length > 1 && ranks[0].score === ranks[1].score && ranks[0].downs === ranks[1].downs && place <= 2;
    const res: Result = {
      title: tie ? 'Tasapeli' : place === 1 ? 'Voitit erän' : `Sija ${place}`,
      text: `Palloistasi osui ${this.practice.hits}/${this.practice.shots}.`,
      stars: tie ? 2 : Math.max(1, 4 - place),
      score: this.match.score,
      extra: list,
    };
    this.practice = { shots: 0, hits: 0 };
    sound.chord(place === 1 ? [523, 659, 784, 1046, 1318] : [440, 523, 659]);
    const key = 'ennatys-bolt';
    const best = Math.max(res.score, Number(localStorage.getItem(key) ?? 0));
    localStorage.setItem(key, String(best));
    void hud.results(res, best).then((w) => (w === 'again' ? hud.reset() : this.done?.()));
  }

  dispose(): void {
    this.c.view.onFrame = null;
    this.finder.dispose();
    this.c.view.scene.remove(this.root);
    if (this.fit && this.c.view instanceof GyroView) {
      // Muistetaan kuvakulma pitkän sivun kulmana seuraavaa kertaa varten.
      const { w, h } = this.c.view.videoSize;
      const k = Math.max(innerWidth / w, innerHeight / h);
      const focal = innerWidth / 2 / this.fit.half;
      const long = THREE.MathUtils.radToDeg(2 * Math.atan((Math.max(w, h) * k) / 2 / focal));
      if (Number.isFinite(long)) localStorage.setItem(FOV_KEY, long.toFixed(1));
    }
  }
}

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const tmp3 = new THREE.Vector3();

/** Pelaajan ympärille nouseva kupla: reunat hohtavat ja pinnalla kiertää valojuovia. uHit = torjunnan välähdys. */
function shieldBubble(): Figure['shield'] {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 24),
    premultMat(
      `varying vec3 vP; varying float vR; void main(){ vP=position; vec4 w=modelMatrix*vec4(position,1.);
        vec3 n=normalize((modelMatrix*vec4(normal/vec3(dot(modelMatrix[0].xyz,modelMatrix[0].xyz),dot(modelMatrix[1].xyz,modelMatrix[1].xyz),dot(modelMatrix[2].xyz,modelMatrix[2].xyz)),0.)).xyz);
        vR=1.-abs(dot(n,normalize(uCam-w.xyz))); gl_Position=projectionMatrix*viewMatrix*w; }`,
      `uniform float uP,uHit; varying vec3 vP; varying float vR; void main(){
        float a=atan(vP.z,vP.x); float l=pow(.5+.5*sin(a*6.+vP.y*9.-uT*5.),12.)*.35;
        float i=pow(vR,2.2)*1.3+.16+l+uHit*.9; gl_FragColor=vec4(vec3(.45,.82,1.)*i,.22+.3*vR)*uP; }`,
      { uP: { value: 0 }, uHit: { value: 0 } },
      { side: THREE.FrontSide },
    ),
  );
  m.renderOrder = 35;
  m.visible = false;
  return m;
}

function button(cls: string, text: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = text;
  return b;
}
function setText(e: HTMLElement, t: string): void {
  if (e.textContent !== t) e.textContent = t;
}
