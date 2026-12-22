import * as THREE from 'three';
import { Glow, Particles, ambientField, clamp, creatureMat, loft, rand, rgb, shared } from '../games/fx';
import type { Hud, Result } from '../games/hud';
import type { Sound } from '../games/audio';
import { inside } from '../games/loops';
import { type Room, hitRoom } from './geom';
import { FloatingHud, PHOTO_M } from './glasses';
import type { HandTracker } from './hand/tracker';
import { Pointer } from './pointer';
import type { RoomView } from './view';
import { MAX_SPOTS, PARAPET_M, Rubble, Shell, type Surface } from './walls';
import { SkyWorld } from './world';

const LIGHT = rgb(0xffd27a);
const VIOLET = rgb(0xb46bff);
const STONE = rgb(0x9a93a8);

const LIVES = 3;
const SHOT_R = 0.27;
/** Tähtäysapu asteina. */
const AIM_DEG = 7;
const COOLDOWN = 0.24;
/** Kädellä ja katseella tähtäys on epätarkempaa: valo hakeutuu näin läheltä hehkuvaan saumaan. */
const ASSIST_DEG = 7;
/** Nipistyksen pitäminen ampuu tällä välillä. */
const PINCH_EVERY = 0.45;
/** Lasitilassa ilman kättä: näin kauan kohdetta pitää katsoa. */
const GAZE_S = 0.7;

/** Aallot: montako valohenkeä vapautetaan ja montako varjoa hyökkää. */
const WAVES = [
  { spirits: 3, shadows: 0, title: 'Seinien takana', text: 'Ammu sinne, missä saumat hehkuvat' },
  { spirits: 4, shadows: 4, title: 'Joku koputtaa', text: 'Varjot murtautuvat sisään. Pidä ne kaukana' },
  { spirits: 5, shadows: 8, title: 'Katto rakoilee', text: 'Katso myös ylös' },
];
const TOTAL = WAVES.reduce((n, w) => n + w.spirits, 0);

interface Spirit {
  glow: Glow;
  surf: Surface;
  slot: number;
  u: number;
  v: number;
  state: 'hidden' | 'free';
  t: number;
  pos: THREE.Vector3;
}
interface Shadow {
  mesh: THREE.Mesh;
  eyes: { value: number };
  surf: Surface;
  u: number;
  v: number;
  state: 'knock' | 'fly' | 'dying';
  t: number;
  knocks: number;
  pos: THREE.Vector3;
  seed: number;
}
interface Shot {
  glow: Glow;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  shadow: Shadow | null;
  surface: Surface | null;
}

/**
 * Seinien takana: huoneen seinät muuttuvat tiilimuuriksi, jonka läpi ammutut reiät paljastavat
 * taivasmaailman. Lopuksi muuri sortuu ja oikean huoneen lattia jää leijumaan pilvien päälle.
 */
export class RoomGame {
  private readonly root = new THREE.Group();
  private readonly shell: Shell;
  private readonly world = new SkyWorld();
  private readonly rubble = new Rubble();
  private readonly fx = new Particles(1600);
  private readonly aim = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private spirits: Spirit[] = [];
  private shadows: Shadow[] = [];
  private shots: Shot[] = [];
  private pool: Glow[] = [];
  private wave = -1;
  private spiritsLeft = 0;
  private shadowsLeft = 0;
  private shadowT = 0;
  private waveT = 0;
  private freed = 0;
  private slain = 0;
  private fired = 0;
  private hits = 0;
  private lives = LIVES;
  private cool = 0;
  private t = 0;
  private phase: 'intro' | 'play' | 'finale' | 'over' = 'intro';
  private pt = 0;
  private crumble = 0;
  private cleared = false;
  private lostT = 0;
  private end: ((r: Result) => void) | null = null;
  private readonly look = new THREE.Vector3();
  private readonly pointer: Pointer | null = null;
  private readonly floating: FloatingHud | null = null;
  private pinchT = 0;
  private gaze = 0;
  private handSeen = false;
  private handUsed = false;
  private noFeed = 0;

  constructor(
    private readonly view: RoomView,
    private readonly hud: Hud,
    private readonly sound: Sound,
    private readonly room: Room,
    private readonly hands: HandTracker | null = null,
  ) {
    this.shell = new Shell(room.corners, room.height, !view.hasCamera);
    this.root.add(this.shell.group, this.world.group, this.rubble.mesh, this.fx.points);
    this.root.add(
      ambientField({ n: 240, box: 8, height: 3.4, size: 0.022, color: rgb(0xffe2b0).multiplyScalar(0.7), drift: new THREE.Vector3(0.05, 0.03, 0.04), wobble: 0.25, twinkle: 0.6 }),
    );
    if (hands) {
      this.pointer = new Pointer();
      this.root.add(this.pointer.group);
      this.floating = new FloatingHud();
      this.floating.group.visible = false;
      view.scene.add(this.floating.group);
    }
    hud.root.classList.toggle('hands', !!hands);
    view.scene.add(this.root);
    view.renderer.compile(view.scene, view.camera);
    sound.pad([110, 164.8, 220, 277.2], 0.035, 600);
    hud.reticle.className = 'g-reticle bow';
    hud.action.textContent = 'Valo';
  }

  play(): Promise<Result> {
    this.hud.action.hidden = false;
    this.hud.action.addEventListener('click', this.fire);
    this.hud.action.addEventListener('beforexrselect', prevent);
    this.view.onSelect = this.fire;
    this.view.onFrame = (dt) => this.update(dt);
    this.sound.whoosh(120, 900, 2.6, 0.25);
    return new Promise((res) => (this.end = res));
  }

  dispose(): void {
    this.view.onFrame = this.view.onSelect = null;
    this.hud.action.removeEventListener('click', this.fire);
    this.hud.action.removeEventListener('beforexrselect', prevent);
    this.hud.action.hidden = true;
    this.setSplit(false);
    this.hud.root.classList.remove('hands');
    this.view.scene.remove(this.root);
    this.shell.dispose();
    if (this.floating) {
      this.view.scene.remove(this.floating.group);
      this.root.add(this.floating.group); // vapautetaan muiden mukana
      this.floating.dispose();
    }
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
  }

  /** Lasitila päälle tai pois. */
  setSplit(on: boolean): void {
    this.view.split = on;
    this.shell.overPhoto(on);
    if (this.floating) this.floating.group.visible = on;
    this.hud.root.classList.toggle('split', on);
  }

  private update(dt: number): void {
    this.floating?.begin();
    this.tick(dt);
    if (this.view.split && this.floating) {
      const t = this.hud.texts;
      this.floating.end(this.view.camera, dt, t.title, t.line, t.stats);
    }
  }

  /** Tähtäys kädellä, tai katseella jos kättä ei näy. */
  private steer(dt: number): void {
    const h = this.hands;
    this.aim.copy(this.look);
    if (!h) return;
    const feed = this.view.feed();
    this.noFeed = feed ? 0 : this.noFeed + dt;
    h.update(this.view.renderer, this.view.camera, feed);
    if (h.visible) {
      this.aim.copy(h.steady.dir);
      this.handSeen = true;
      this.gaze = 0;
      this.pinchT = h.pinch ? this.pinchT - dt : 0;
      if (h.pinch && this.pinchT <= 0) {
        this.pinchT = PINCH_EVERY;
        if (this.fire()) this.handUsed = true;
      }
    } else if (this.view.split && this.phase === 'play' && (this.target() || this.assist())) {
      this.gaze += dt / GAZE_S;
      if (this.gaze >= 1) {
        this.gaze = 0;
        this.fire();
      }
    } else this.gaze = Math.max(0, this.gaze - dt * 3);
  }

  private get handsOff(): boolean {
    return this.hands?.state === 'failed' || this.noFeed > 3;
  }

  /** Ohje kädellä pelaamiseen, kunnes ensimmäinen nipistys onnistuu. */
  private advice(): string {
    const h = this.hands;
    if (!h) return '';
    if (this.view.split) {
      // Pitkän sivun pitää olla vaakasuorassa, muuten silmät eivät osu omiin kuviinsa.
      const long = new THREE.Vector3(innerWidth >= innerHeight ? 1 : 0, innerWidth >= innerHeight ? 0 : 1, 0).transformDirection(this.view.camera.matrixWorld);
      if (Math.abs(long.y) > 0.7) return 'Käännä puhelin vaakaan';
    }
    if (this.handsOff) {
      if (this.view.split) return this.fired < 3 ? 'Katso hehkuvaa kohtaa, niin valo lentää itsestään' : '';
      return this.t < 14 ? 'Kättä ei voi tunnistaa tällä puhelimella tai selaimella. Ammu Valo-napilla.' : '';
    }
    if (h.state === 'loading') return 'Ladataan käden tunnistusta…';
    if (!this.handSeen) return 'Nosta käsi kameran eteen, noin puolen metrin päähän';
    return this.handUsed ? '' : 'Tähtää kädellä ja nipistä peukalo ja etusormi yhteen';
  }

  private showPointer(dt: number): void {
    if (!this.pointer) return;
    const s = this.target();
    const dir = s ? null : (this.assist() ?? this.aim);
    const at = s ? s.mesh.position.clone() : new THREE.Vector3();
    if (dir) {
      const hit = hitRoom(this.room.corners, this.room.height, this.eye, dir);
      if (hit) at.set(hit.point.x, hit.point.y, hit.point.z);
      else at.copy(this.eye).addScaledVector(dir, 5);
    }
    const h = this.hands!;
    // Lasitilassa valokäsi on samalla syvyydellä kuin kamerakuva, jotta se osuu oikean käden päälle.
    const far = this.view.split ? PHOTO_M / Math.max(0.1, h.tip.distanceTo(this.eye)) : 1;
    this.pointer.update(dt, at, dir !== this.aim, clamp(this.gaze, 0, 1), h.visible ? h.joints : null, h.pinch, this.eye, far);
  }

  private mark(key: string, pos: THREE.Vector3, text: string, color = ''): void {
    if (this.view.split) this.floating?.point(pos, this.view.camera, color || '#ffc58a');
    else this.hud.mark(key, pos, text, this.view.camera, 'only', color);
  }

  private tick(dt: number): void {
    const cam = this.view.camera;
    this.eye.setFromMatrixPosition(cam.matrixWorld);
    this.look.set(0, 0, -1).transformDirection(cam.matrixWorld);
    // Ulkona huoneesta tai ilman paikannusta peli odottaa ja kamerakuva näkyy sellaisenaan.
    this.lostT = this.view.lost ? this.lostT + dt : 0;
    const out = !inside(this.eye, this.room.corners);
    const paused = this.phase !== 'over' && (this.lostT > 0.6 || out);
    this.root.visible = !paused;
    if (paused) {
      this.hud.hint(out && this.lostT <= 0.6 ? 'Astuit ulos huoneesta. Palaa sisään, niin peli jatkuu.' : 'Paikannus katosi. Osoita hetki lattiaa tai huonekaluja.');
      this.hud.endFrame();
      return;
    }
    this.t += dt;
    this.pt += dt;
    this.cool -= dt;
    this.steer(dt);
    this.hud.hint(this.advice());
    shared.uT.value = this.t;
    this.shell.reveal.value = Math.min(1, this.pt / 3.2 + (this.phase === 'intro' ? 0 : 1));
    if (this.phase === 'intro' && this.pt > 3.4) {
      this.phase = 'play';
      this.nextWave();
    } else if (this.phase === 'play') this.updateWave(dt);
    else if (this.phase === 'finale') this.updateFinale(dt);
    this.updateSpirits(dt);
    this.updateShadows(dt);
    this.updateShots(dt);
    this.world.update(dt);
    this.shell.update(dt);
    this.rubble.update(dt, (p) => inside(p, this.room.corners) && !this.floorOpen(p));
    this.showPointer(dt);
    const lock = this.phase === 'play' && this.target() !== null;
    this.hud.reticle.classList.toggle('locked', lock);
    this.hud.setStats(
      `<div class="g-row"><span>${'♥'.repeat(this.lives)}<em>${'♥'.repeat(LIVES - this.lives)}</em></span><span>✦ ${this.freed}/${TOTAL}</span></div>`,
    );
    this.hud.endFrame();
  }

  private floorOpen(p: THREE.Vector3): boolean {
    const l = this.shell.floor.local(p);
    return this.shell.floor.isOpen(l.x, l.y);
  }

  // --- Aallot ---

  private nextWave(): void {
    this.wave++;
    const w = WAVES[this.wave];
    if (!w) return this.startFinale();
    this.spiritsLeft = w.spirits;
    this.shadowsLeft = w.shadows;
    this.shadowT = 4;
    this.waveT = 0;
    this.hud.title(w.title, w.text);
    this.sound.chord([220, 277.2, 329.6], 0.14, 0.1);
  }

  private updateWave(dt: number): void {
    this.waveT += dt;
    if (this.waveT > 1.5 && this.spiritsLeft && this.spirits.filter((s) => s.state === 'hidden').length < 2) this.hideSpirit();
    this.shadowT -= dt;
    if (this.shadowsLeft && this.shadowT <= 0 && this.shadows.length < 1 + this.wave) {
      this.shadowT = 5.5 - this.wave * 1.2;
      this.shadowsLeft--;
      this.spawnShadow();
    }
    // Viimeiset varjot tulevat vaikka henget olisi jo vapautettu.
    if (!this.spiritsLeft && !this.spirits.length && !this.shadowsLeft && !this.shadows.length) this.nextWave();
  }

  /** Satunnainen ehjä kohta pinnasta; suosii leveitä seiniä. */
  private pickSpot(where: 'wall' | 'ceiling' | 'floor'): { surf: Surface; u: number; v: number } {
    const w = this.shell.walls;
    let best: { surf: Surface; u: number; v: number } | null = null;
    for (let i = 0; i < 40; i++) {
      let surf = where === 'floor' ? this.shell.floor : this.shell.ceiling;
      const flat = where !== 'wall';
      if (!flat) {
        let r = Math.random() * w.reduce((n, s) => n + s.width, 0);
        surf = w.find((s) => (r -= s.width) <= 0) ?? w[0];
      }
      const m = Math.min(0.4, surf.width * 0.3);
      const u = rand(m, surf.width - m);
      const v = flat ? rand(0.4, Math.max(0.5, surf.height - 0.4)) : rand(PARAPET_M + 0.3, Math.max(PARAPET_M + 0.35, surf.height - 0.35));
      const p = surf.world(u, v, 0.1);
      if (flat && !inside(p, this.room.corners)) continue;
      // Ei aivan jalkojen alle: sinne on hankala tähdätä.
      if (where === 'floor' && Math.hypot(p.x - this.eye.x, p.z - this.eye.z) < 0.9) continue;
      const spot = { surf, u, v };
      best ??= spot;
      const free = [...this.spirits, ...this.shadows].every((s) => s.surf !== surf || Math.hypot(s.u - u, s.v - v) > 0.7);
      if (free && !surf.isOpen(u, v)) return spot;
    }
    // Kaikki on jo rikki: mikä tahansa kohta kelpaa.
    return best ?? { surf: w[0], u: w[0].width / 2, v: Math.min(1.4, w[0].height * 0.6) };
  }

  // --- Valohenget ---

  private hideSpirit(): void {
    const spot = this.pickSpot(this.wave >= 1 && this.spiritsLeft % 3 === 2 ? 'floor' : this.wave === 2 && this.spiritsLeft % 2 === 1 ? 'ceiling' : 'wall');
    const used = this.spirits.filter((s) => s.surf === spot.surf && s.state === 'hidden').map((s) => s.slot);
    const slot = [...Array(MAX_SPOTS).keys()].find((i) => !used.includes(i))!;
    this.spiritsLeft--;
    const glow = this.takeGlow(LIGHT, 0.28);
    this.spirits.push({ ...spot, slot, glow, state: 'hidden', t: 0, pos: spot.surf.world(spot.u, spot.v, -0.45) });
  }

  private updateSpirits(dt: number): void {
    for (const s of this.spirits) {
      s.t += dt;
      const spot = s.surf.spots[s.slot];
      if (s.state === 'hidden') {
        spot.set(s.u, s.v, Math.min(1, s.t / 1.5));
        s.glow.position.copy(s.pos);
        s.glow.position.y += Math.sin(s.t * 2) * 0.04;
        const p = s.surf.world(s.u, s.v);
        if (s.t > 5) this.mark(`s${s.slot}${this.shell.surfaces.indexOf(s.surf)}`, p, 'Valohenki');
        if (s.surf.isOpen(s.u, s.v)) {
          s.state = 'free';
          s.t = 0;
          spot.z = 0;
          this.sound.chord([523.3, 659.3, 784, 1046.5], 0.07, 0.12);
        }
      } else {
        // Vapautunut henki kiertää pelaajan edestä ja sulaa valoon.
        const k = s.t / 2.2;
        const side = Math.sin(s.t * 3.4) * 0.45 * (1 - k);
        const goal = this.eye.clone().addScaledVector(this.look, 0.7);
        goal.x += -this.look.z * side;
        goal.z += this.look.x * side;
        goal.y -= 0.12;
        s.glow.position.copy(s.pos).lerp(goal, clamp(k, 0, 1) ** 1.6);
        this.fx.emit({ pos: s.glow.position, color: LIGHT, count: 2, jitter: 0.05, spread: 0.15, life: 0.9, size: 0.05 });
      }
    }
    this.spirits = this.spirits.filter((s) => {
      if (s.state !== 'free' || s.t < 2.2) return true;
      this.fx.emit({ pos: s.glow.position, color: LIGHT, count: 40, spread: 1.2, life: 0.9, size: 0.06 });
      this.giveGlow(s.glow);
      this.freed++;
      this.sound.note(880, 0.16, 1.4);
      navigator.vibrate?.(40);
      return false;
    });
  }

  // --- Varjot ---

  private spawnShadow(): void {
    const spot = this.pickSpot(this.wave === 2 && this.shadowsLeft % 3 === 0 ? 'ceiling' : 'wall');
    const eyes = { value: 0 };
    const seed = Math.random() * 50;
    const body = loft([[-0.62, 0.01, 0.01], [-0.42, 0.06, 0.05], [-0.2, 0.13, 0.11], [0, 0.2, 0.18], [0.12, 0.17, 0.16], [0.2, 0.06, 0.06], [0.21, 0.005, 0.005]], 20, 4);
    const mesh = new THREE.Mesh(
      body,
      creatureMat({
        decl: 'uniform float uEye,uSeed;',
        deform: `float tail=smoothstep(.05,-.6,p.z); p.x+=sin(uT*6.+p.z*9.+uSeed)*.13*tail; p.y+=cos(uT*5.+p.z*8.+uSeed)*.10*tail; p*=1.+.16*(vnoise(vec2(p.x*9.+uT*1.7,p.z*9.+p.y*7.-uT))-.5)*2.;`,
        surf: `float n=fbm(vP.xy*9.+vec2(uT*.5,uSeed)); col=mix(vec3(.03,.01,.07),vec3(.16,.05,.28),n); col+=vec3(.62,.25,1.)*rim*1.3;
          vec2 e=vec2(abs(vP.x)-.075,vP.y-.045-.25*(abs(vP.x)-.075)); float ey=smoothstep(1.,.55,length(e/vec2(.036,.024)))*step(.06,vP.z);
          col=mix(col,vec3(1.,.86,.55)*1.4,ey*uEye);`,
        uniforms: { uEye: eyes, uSeed: { value: seed } },
      }),
    );
    mesh.frustumCulled = false;
    this.root.add(mesh);
    this.shadows.push({ ...spot, mesh, eyes, state: 'knock', t: 0, knocks: 0, pos: spot.surf.world(spot.u, spot.v, -0.5), seed });
  }

  private updateShadows(dt: number): void {
    const v = new THREE.Vector3();
    for (const s of this.shadows) {
      s.t += dt;
      const m = s.mesh;
      if (s.state === 'knock') {
        // Kolme koputusta, joiden kohdalla saumat hehkuvat violettina, sitten läpi.
        const n = Math.floor(s.t / 0.75);
        if (n > s.knocks && n <= 3) {
          s.knocks = n;
          s.surf.heat(s.u, s.v, 0.35 + n * 0.12, 0.5 + n * 0.16);
          this.sound.glide([120, 45], 0.22, 0.4, 'sine', 400);
          navigator.vibrate?.(30);
          this.fx.emit({ pos: s.surf.world(s.u, s.v, 0.05), color: STONE.clone().multiplyScalar(0.4), count: 10, jitter: 0.2, spread: 0.3, gravity: 2, life: 1, size: 0.05, solid: 0.4 });
        }
        m.position.copy(s.pos);
        m.lookAt(this.eye);
        this.mark(`k${s.seed}`, s.surf.world(s.u, s.v), 'Kop kop', '#d7a5ff');
        if (s.t > 2.9) {
          this.breakAt(s.surf, s.u, s.v, 0.36, 2.4);
          this.sound.whoosh(700, 90, 0.7, 0.5);
          s.state = 'fly';
          s.t = 0;
        }
      } else if (s.state === 'fly') {
        s.eyes.value = Math.min(1, s.t * 3);
        v.copy(this.eye).sub(s.pos);
        const dist = v.length();
        const speed = (0.55 + this.wave * 0.12) * (s.t < 0.6 ? 1.6 : 1);
        s.pos.addScaledVector(v.normalize(), speed * dt);
        const side = Math.sin(s.t * 1.7 + s.seed) * 0.35 * Math.min(1, dist - 0.4);
        m.position.set(s.pos.x - v.z * side, s.pos.y + Math.sin(s.t * 2.6 + s.seed) * 0.1, s.pos.z + v.x * side);
        m.lookAt(this.eye);
        this.fx.emit({ pos: m.position, color: VIOLET.clone().multiplyScalar(0.25), count: 1, jitter: 0.12, spread: 0.1, life: 1, size: 0.12, solid: 0.25 });
        this.mark(`v${s.seed}`, m.position, 'Varjo', '#d7a5ff');
        if (dist < 0.5) this.hurt(s);
      } else {
        m.scale.setScalar(Math.max(0.001, 1 - s.t * 3));
      }
    }
    this.shadows = this.shadows.filter((s) => {
      if (s.state !== 'dying' || s.t < 0.33) return true;
      this.root.remove(s.mesh);
      s.mesh.geometry.dispose();
      (s.mesh.material as THREE.Material).dispose();
      return false;
    });
  }

  private kill(s: Shadow): void {
    s.state = 'dying';
    s.t = 0;
    this.fx.emit({ pos: s.mesh.position, color: VIOLET, count: 50, spread: 1.6, life: 0.9, size: 0.07 });
    this.fx.emit({ pos: s.mesh.position, color: LIGHT, count: 20, spread: 0.8, life: 0.7, size: 0.05 });
  }

  private hurt(s: Shadow): void {
    this.kill(s);
    this.lives--;
    this.hud.flash('rgba(120,40,190,.85)');
    this.sound.glide([300, 70], 0.7, 0.35, 'sawtooth', 700);
    navigator.vibrate?.([140, 60, 140]);
    if (this.lives > 0) return;
    this.finish({
      title: 'Varjot veivät valon',
      text: `Vapautit ${this.freed} valohenkeä ${TOTAL}:sta ja karkotit ${this.slain} varjoa.`,
      stars: this.freed >= TOTAL / 2 ? 1 : 0,
      score: this.score(),
    });
  }

  // --- Valopallot ---

  /** Lähin varjo tähtäysavun sisällä. */
  private target(): Shadow | null {
    let best: Shadow | null = null;
    let min = THREE.MathUtils.degToRad(AIM_DEG);
    const v = new THREE.Vector3();
    for (const s of this.shadows) {
      if (s.state !== 'fly') continue;
      v.copy(s.mesh.position).sub(this.eye);
      // Lähellä oleva varjo on iso, joten siihen osuu väljemmin.
      const a = this.aim.angleTo(v) - Math.atan(0.2 / v.length());
      if (a < min) {
        min = a;
        best = s;
      }
    }
    return best;
  }

  /** Suunta lähimpään hehkuvaan saumaan, kun tähdätään kädellä tai katseella. */
  private assist(): THREE.Vector3 | null {
    if (!this.hands || !(this.hands.visible || this.view.split)) return null;
    let best: THREE.Vector3 | null = null;
    let min = THREE.MathUtils.degToRad(ASSIST_DEG);
    for (const s of this.spirits) {
      if (s.state !== 'hidden' || s.t < 0.8) continue;
      const v = s.surf.world(s.u, s.v).sub(this.eye).normalize();
      const a = this.aim.angleTo(v);
      if (a < min) {
        min = a;
        best = v;
      }
    }
    return best;
  }

  /** Palauttaa, lähtikö laukaus. */
  private readonly fire = (): boolean => {
    if (this.cool > 0 || !this.root.visible || this.phase === 'over' || this.phase === 'intro') return false;
    this.cool = COOLDOWN;
    this.fired++;
    const shadow = this.target();
    const aim = this.assist() ?? this.aim;
    const hit = hitRoom(this.room.corners, this.room.height, this.eye, aim);
    let surface = hit ? this.shell.surface(hit.surface) : null;
    const to = hit ? new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z) : this.eye.clone().addScaledVector(aim, 5);
    if (surface) {
      const l = surface.local(to);
      if (surface.isOpen(l.x, l.y)) {
        // Reiästä läpi: pallo lentää ulos maailmaan.
        surface = null;
        to.addScaledVector(aim, 22);
      }
    }
    const from = this.eye.clone().addScaledVector(aim, 0.25);
    from.y -= 0.12;
    if (this.hands?.visible) from.copy(this.hands.tip);
    const len = shadow ? from.distanceTo(shadow.mesh.position) : from.distanceTo(to);
    this.shots.push({ glow: this.takeGlow(LIGHT, 0.2), from, to, t: 0, dur: Math.max(0.05, len / 15), shadow, surface });
    this.sound.note(660 + Math.random() * 60, 0.09, 0.35, 'triangle');
    this.sound.whoosh(1400, 500, 0.2, 0.1);
    navigator.vibrate?.(12);
    return true;
  };

  private updateShots(dt: number): void {
    this.shots = this.shots.filter((s) => {
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      if (s.shadow) s.to.copy(s.shadow.mesh.position);
      s.glow.position.lerpVectors(s.from, s.to, k);
      this.fx.emit({ pos: s.glow.position, color: LIGHT, count: 2, jitter: 0.03, spread: 0.1, life: 0.35, size: 0.06 });
      if (k < 1) return true;
      this.giveGlow(s.glow);
      if (s.shadow) {
        if (s.shadow.state === 'fly') {
          this.hits++;
          this.slain++;
          this.kill(s.shadow);
          this.sound.glide([500, 1200], 0.25, 0.14, 'triangle', 2400);
        }
      } else if (s.surface) {
        const l = s.surface.local(s.to);
        if (this.breakAt(s.surface, l.x, l.y, SHOT_R, -2.2)) this.hits++;
        else this.sound.note(180, 0.1, 0.15, 'square');
        this.fx.emit({ pos: s.to, color: LIGHT, count: 16, spread: 1, life: 0.5, size: 0.05 });
      }
      return false;
    });
  }

  /** Murtaa tiiliä; push > 0 lennättää ne sisään, < 0 ulos. */
  private breakAt(surf: Surface, u: number, v: number, r: number, push: number): boolean {
    const bricks = surf.smash(u, v, r);
    if (!bricks.length) return false;
    const yaw = Math.atan2(surf.normal.x, surf.normal.z);
    const dir = surf.normal.clone().multiplyScalar(push);
    for (const b of bricks) {
      if (surf === this.shell.floor) b.y = -0.45; // laatta putoaa suoraan pilviin
      this.rubble.add(b, dir, yaw);
    }
    this.fx.emit({ pos: surf.world(u, v, 0.05), color: STONE.clone().multiplyScalar(0.35), count: 22, jitter: r, spread: 0.5, gravity: 0.6, life: 1.3, size: 0.14, solid: 0.3 });
    this.sound.whoosh(420, 110, 0.45, 0.32);
    this.sound.glide([150, 50], 0.18, 0.25, 'sine', 500);
    return true;
  }

  // --- Loppu ---

  private startFinale(): void {
    this.phase = 'finale';
    this.pt = 0;
    this.crumble = 0;
    this.shell.open.value = 1; // seinien yläreuna ja nurkat eivät enää kannattele tyhjää
    this.hud.title('Muuri sortuu', 'Katso ympärillesi');
    this.sound.pad([146.8, 220, 293.7, 440], 0.05, 1100);
    navigator.vibrate?.([80, 60, 80, 60, 200]);
  }

  private updateFinale(dt: number): void {
    // Tiilet irtoavat katosta alaspäin; rintavarustus jää, jotta huoneen raja näkyy.
    const h = this.room.height;
    this.crumble += dt;
    const level = h - (this.crumble / 5) * (h - PARAPET_M);
    if (this.crumble < 6) {
      const c = this.shell.ceiling;
      const at = (s: Surface, u: number, v: number, r: number) => {
        const yaw = Math.atan2(s.normal.x, s.normal.z);
        s.smash(u, v, r).forEach((b, i) => i % 3 === 0 && this.rubble.add(b, s.normal.clone().multiplyScalar(-1.6), yaw));
      };
      at(c, rand(0, c.width), rand(0, c.height), 0.3 + this.crumble * 0.25);
      for (const s of this.shell.walls) at(s, rand(0, s.width), rand(Math.max(PARAPET_M, level), h), 0.3);
      // Lattiasta putoaa vain muutama laatta reunoilta: jalkojen alla pysyy lattia.
      const f = this.shell.floor;
      const u = rand(0, f.width);
      const v = rand(0, f.height);
      const p = f.world(u, v);
      if (Math.random() < dt * 1.6 && Math.hypot(p.x - this.eye.x, p.z - this.eye.z) > 1.3) this.breakAt(f, u, v, 0.35, -1);
      if (Math.random() < dt * 5) {
        this.sound.whoosh(300, 80, 0.6, 0.22);
        navigator.vibrate?.(25);
      }
    } else if (!this.cleared) {
      this.cleared = true;
      for (const s of this.shell.walls) s.smash(s.width / 2, h, Math.hypot(s.width, h));
      const c = this.shell.ceiling;
      c.smash(c.width / 2, c.height / 2, Math.hypot(c.width, c.height));
      this.sound.glide([90, 180, 120, 240, 110], 4, 0.16, 'triangle', 700);
      this.hud.title('Huone on vapaa', 'Taivasvalas tuli katsomaan');
    }
    this.world.whaleNear = clamp((this.pt - 2) / 6, 0, 1);
    if (this.pt > 19) {
      this.finish({
        title: 'Seinät väistyivät',
        text: `Vapautit kaikki ${TOTAL} valohenkeä ja karkotit ${this.slain} varjoa ${Math.round(this.t)} sekunnissa.`,
        stars: this.lives === LIVES ? 3 : 2,
        score: this.score(),
      });
    }
  }

  private score(): number {
    const acc = this.fired ? this.hits / this.fired : 0;
    return Math.round(this.freed * 100 + this.slain * 50 + (this.phase === 'finale' ? this.lives * 150 : 0) + acc * 300);
  }

  private finish(r: Result): void {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.setSplit(false); // tulos ja napit näkyvät koko ruudulla
    this.hud.action.hidden = true;
    this.end?.(r);
  }

  private takeGlow(color: THREE.Vector3, size: number): Glow {
    const g = this.pool.pop() ?? new Glow(color, size, 1);
    g.size = size;
    g.power = 1;
    this.root.add(g);
    return g;
  }
  private giveGlow(g: Glow): void {
    this.root.remove(g);
    this.pool.push(g);
  }
}

const prevent = (e: Event) => e.preventDefault();
