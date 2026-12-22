import * as THREE from 'three';
import { CameraView } from '../ar/cameraView';
import { type LatLon, fromLocal, toLocal } from '../core/geo';
import { TileLayer } from '../map/tiles';
import type { OrientationTracker } from '../sensors/orientation';
import { Sound } from './audio';
import { Particles, type SkyDome, clamp, shared } from './fx';
import { Hud, type Result } from './hud';

export interface MiniGame {
  readonly sky: SkyDome;
  /** Kutsutaan joka ruudulla. */
  update(dt: number): void;
  /** Piirtää pelin kohteet karttaan. */
  drawMap?(m: MapPainter): void;
}

export interface GameInfo {
  id: string;
  title: string;
  tagline: string;
  /** Lyhyt ohje ennen pelin alkua. */
  how: string[];
  accent: string;
  /** Tilantarve pellolla. */
  space: string;
  load(): Promise<new (s: Stage) => MiniGame>;
}

export interface StageOptions {
  orientation: OrientationTracker;
  /** Suodatettu GPS-sijainti. */
  getPos: () => LatLon | null;
  /** Sisätila: liikutaan ruudun ohjaimella, GPS:ää ei käytetä. */
  indoor: boolean;
  origin: LatLon;
  accent: string;
}

/** Karttaan piirtäminen maailman koordinaateissa (metriä pelin aloituspisteestä). */
export class MapPainter {
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    private readonly to: (x: number, z: number) => [number, number],
    readonly scale: number,
    readonly dpr: number,
  ) {}
  dot(x: number, z: number, color: string, r = 4): void {
    const [a, b] = this.to(x, z);
    this.ctx.fillStyle = color;
    this.ctx.shadowColor = color;
    this.ctx.shadowBlur = r * 2 * this.dpr;
    this.ctx.beginPath();
    this.ctx.arc(a, b, r * this.dpr, 0, 7);
    this.ctx.fill();
    this.ctx.shadowBlur = 0;
  }
  ring(x: number, z: number, radiusM: number, stroke: string, fill?: string): void {
    const [a, b] = this.to(x, z);
    this.ctx.beginPath();
    this.ctx.arc(a, b, radiusM * this.scale, 0, 7);
    this.paint(stroke, fill);
  }
  path(pts: { x: number; z: number }[], stroke: string, fill?: string): void {
    this.ctx.beginPath();
    for (const p of pts) this.ctx.lineTo(...this.to(p.x, p.z));
    if (fill) this.ctx.closePath();
    this.paint(stroke, fill);
  }
  private paint(stroke: string, fill?: string): void {
    if (fill) {
      this.ctx.fillStyle = fill;
      this.ctx.fill();
    }
    this.ctx.strokeStyle = stroke;
    this.ctx.lineWidth = 2 * this.dpr;
    this.ctx.stroke();
  }
}

const EYE_M = 1.5;
/** Sisätilan ohjaimen huippunopeus; reipasta kävelyä nopeampi, jotta kokeilu ei tylsistytä. */
const STICK_MPS = 5;
/** Kuvasuhteen yläraja: tarkempi kuva ei näy mutta kuumentaa puhelinta. */
const MAX_PIXEL_RATIO = 1.75;
const MIN_PIXEL_RATIO = 0.8;

/**
 * Pelinäyttämö: kamera, asento, pelaajan sijainti metreinä, kartta, äänet ja silmukka.
 * Maailma: +X = itä, -Z = pohjoinen, origo = pelin aloituspiste.
 */
export class Stage {
  readonly view: CameraView;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly hud: Hud;
  readonly sound = new Sound();
  readonly fx: Particles;
  /** Pelaajan paikka maassa (y = 0). */
  readonly player = new THREE.Vector3();
  /** Katsesuunnan yksikkövektori. */
  readonly aim = new THREE.Vector3(0, 0, -1);
  /** Pelin alusta kulunut aika sekunteina. */
  t = 0;
  /**
   * GPS:n ja kompassin korjaus: x ja z metreinä pelaajan paikkaan, yaw radiaaneina
   * katsesuuntaan (myötäpäivään).
   */
  readonly fix = { x: 0, z: 0, yaw: 0 };
  /** Paikallaan seisovan pelaajan GPS-heilunta ohitetaan, kunnes paikka siirtyy näin paljon (m). */
  stillM = 0;
  /** Pelaajan paikka ennen korjausta. */
  readonly rawPlayer = new THREE.Vector3();
  private following = true;
  private readonly target = new THREE.Vector3();
  private readonly stick = { x: 0, y: 0 };
  private readonly keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private game: MiniGame | null = null;
  private last = 0;
  private slow = 0;
  private ratio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
  private mapBig = false;
  private mapPinned: boolean | null = null;
  private mapT = 0;
  private flatT = 0;
  private readonly tiles = new TileLayer(() => {});
  private readonly cleanup: (() => void)[] = [];
  private wakeLock: { release(): Promise<void> } | null = null;
  private endCb: ((r: Result | null) => void) | null = null;
  private ended = false;
  private readonly fixedQuality = new URLSearchParams(location.search).has('hq');

  constructor(readonly opts: StageOptions) {
    this.view = new CameraView(opts.orientation, { far: 700, maxPixelRatio: MAX_PIXEL_RATIO });
    this.scene = this.view.scene;
    this.camera = this.view.camera;
    this.fx = new Particles(2400);
    this.scene.add(this.fx.points);
    this.hud = new Hud(opts.accent);
  }

  async start(Game: new (s: Stage) => MiniGame): Promise<void> {
    await this.view.start();
    if (this.ended) return;
    shared.uT.value = 0;
    this.view.renderer.setPixelRatio(this.ratio);
    this.game = new Game(this);
    this.scene.add(this.game.sky.mesh);
    this.game.sky.uniforms.uNoCam.value = this.view.video.classList.contains('no-camera') ? 1 : 0;
    this.bindInput();
    // Käännetään varjostimet etukäteen, ettei peli nyi, kun uusi kohde ilmestyy.
    this.view.renderer.compile(this.scene, this.camera);
    try {
      const wl = (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock;
      this.wakeLock = (await wl?.request('screen')) ?? null;
    } catch {
      /* näyttö voi sammua, peli toimii silti */
    }
    if (this.ended) return void this.wakeLock?.release();
    this.last = performance.now();
    if (new URLSearchParams(location.search).has('manual')) return; // testit askeltavat itse
    this.view.renderer.setAnimationLoop(() => {
      const now = performance.now();
      const ms = now - this.last;
      this.last = now;
      this.adapt(ms);
      try {
        this.step(Math.min(ms / 1000, 0.1));
      } catch (e) {
        // Yksi virhe ei saa pysäyttää kuvaa: kerrotaan se ja jatketaan seuraavasta ruudusta.
        console.error(e);
        this.hud.toast(`Virhe pelissä: ${(e as Error).message}`, 3);
        this.hud.endFrame();
      }
    });
  }

  /** Yksi ruutu: anturit, liike, pelilogiikka, piirto. */
  step(dt: number, render = true): void {
    if (this.ended || !this.game) return;
    this.t += dt;
    shared.uT.value = this.t;
    this.updateLook(dt);
    this.updatePlayer(dt);
    const u = this.game.sky.uniforms.uIn;
    u.value = Math.min(1, this.t / 2.6);
    this.camera.updateMatrixWorld(true);
    this.game.update(dt);
    if (this.ended) return;
    this.checkSensor();
    this.hud.endFrame();
    if (render) this.view.renderer.render(this.scene, this.camera);
    this.updateMap(dt);
  }

  /** Lopettaa pelin; null = pelaaja sulki pelin itse. */
  finish(r: Result | null): void {
    if (this.ended) return;
    this.ended = true;
    this.endCb?.(r);
  }
  onEnd(cb: (r: Result | null) => void): void {
    this.endCb = cb;
  }

  async dispose(): Promise<void> {
    this.ended = true;
    this.cleanup.forEach((f) => f());
    void this.wakeLock?.release();
    this.sound.stop();
    this.hud.dispose();
    await this.view.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
    this.view.renderer.forceContextLoss();
  }

  /** Siirtää pelaajan heti uuteen paikkaan (sisäkokeilun aloitus). */
  moveTo(x: number, z: number): void {
    this.target.set(x, 0, z);
    this.rawPlayer.copy(this.target);
  }

  /** Vaakaetäisyys pelaajasta. */
  distTo(p: { x: number; z: number }): number {
    return Math.hypot(p.x - this.player.x, p.z - this.player.z);
  }

  /** Kulma asteina tähtäyssuunnan ja pisteen välillä. */
  aimAngle(p: THREE.Vector3): number {
    return THREE.MathUtils.radToDeg(this.aim.angleTo(tmp.copy(p).sub(this.camera.position)));
  }

  /** Paikka pellolla: suunta asteina katsesuunnasta, etäisyys metreinä, enintään areaM origosta. */
  spot(relDeg: number, dist: number, areaM = 45): THREE.Vector3 {
    const base = Math.atan2(this.aim.x, -this.aim.z);
    const p = new THREE.Vector3();
    for (let i = 0; i < 24; i++) {
      // Jos paikka menisi alueen ulkopuolelle, kierretään suuntaa vuorotellen molemmin puolin.
      const a = base + THREE.MathUtils.degToRad(relDeg + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 15);
      p.set(this.player.x + Math.sin(a) * dist, 0, this.player.z - Math.cos(a) * dist);
      if (Math.hypot(p.x, p.z) <= areaM) return p;
    }
    return p.multiplyScalar(areaM / Math.hypot(p.x, p.z));
  }

  vibrate(p: number | number[]): void {
    navigator.vibrate?.(p);
  }

  // --- Sisäiset ---

  private updateLook(dt: number): void {
    const o = this.opts.orientation;
    if (o.hasOrientation) {
      // Tähtäyspelit vaativat nopeampaa seurantaa kuin kristallinetsintä.
      this.view.updateOrientation(dt, 0.14, 0.4);
    } else {
      o.update(dt); // käynnistää anturit uudelleen, jos niistä ei kuulu mitään
      this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    }
    if (this.fix.yaw) this.camera.quaternion.premultiply(fixQ.setFromAxisAngle(UP, -this.fix.yaw));
    this.aim.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
  }

  /** Kertoo pelaajalle, jos selain ei anna suuntatietoa, eikä jätä peliä jumiin selityksettä. */
  private checkSensor(): void {
    if (this.opts.indoor || this.t < 4) return;
    if (this.opts.orientation.frozenS > 4)
      this.hud.toast(`Suunta-anturi ei vastaa, käynnistetään uudelleen… (${this.opts.orientation.diag})`, 0.5);
  }

  private updatePlayer(dt: number): void {
    if (this.opts.indoor) {
      const k = this.keys;
      const sx = clamp(this.stick.x + (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0), -1, 1);
      const sy = clamp(this.stick.y + (k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0), -1, 1);
      const h = Math.atan2(this.aim.x, -this.aim.z);
      this.target.x += (Math.sin(h) * sy + Math.cos(h) * sx) * STICK_MPS * dt;
      this.target.z += (-Math.cos(h) * sy + Math.sin(h) * sx) * STICK_MPS * dt;
      this.rawPlayer.lerp(this.target, 1 - Math.exp(-dt * 8));
    } else {
      const pos = this.opts.getPos();
      if (pos) {
        const l = toLocal(this.opts.origin, pos);
        this.target.set(l.x, 0, -l.y);
      }
      // GPS päivittyy kerran sekunnissa: liu'utaan pehmeästi uuteen paikkaan.
      const off = this.rawPlayer.distanceTo(this.target);
      if (off > this.stillM) this.following = true;
      else if (off < 0.3) this.following = false;
      if (this.following || !this.stillM) this.rawPlayer.lerp(this.target, 1 - Math.exp(-dt * 1.4));
    }
    this.player.set(this.rawPlayer.x + this.fix.x, 0, this.rawPlayer.z + this.fix.z);
    this.camera.position.set(this.player.x, EYE_M, this.player.z);
    shared.uCam.value.copy(this.camera.position);
    shared.uPx.value = (window.innerHeight * this.ratio) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
  }

  /** Laskee piirtotarkkuutta, jos puhelin ei pysy noin 40 ruudun sekuntivauhdissa. */
  private adapt(ms: number): void {
    if (this.fixedQuality || ms > 250) return;
    this.slow = clamp(this.slow + (ms > 25 ? ms - 25 : -4), 0, 700);
    if (this.slow >= 700 && this.ratio > MIN_PIXEL_RATIO) {
      this.ratio = Math.max(MIN_PIXEL_RATIO, this.ratio * 0.82);
      this.view.renderer.setPixelRatio(this.ratio);
      this.slow = 0;
    }
  }

  private bindInput(): void {
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f);
      this.cleanup.push(() => window.removeEventListener(t, f));
    };
    on('keydown', (e) => this.keys.add(e.key.toLowerCase()));
    on('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    // Ilman asentoanturia katsetta käännetään vetämällä.
    const cv = this.view.renderer.domElement;
    let drag: { x: number; y: number } | null = null;
    cv.addEventListener('pointerdown', (e) => (drag = { x: e.clientX, y: e.clientY }));
    on('pointermove', (e) => {
      if (!drag) return;
      const k = 0.0045;
      this.yaw += (e.clientX - drag.x) * k;
      this.pitch = clamp(this.pitch + (e.clientY - drag.y) * k, -1.4, 1.4);
      drag = { x: e.clientX, y: e.clientY };
    });
    on('pointerup', () => (drag = null));
    on('pointercancel', () => (drag = null));

    this.hud.closeBtn.addEventListener('click', () => this.finish(null));
    const snd = this.hud.soundBtn;
    snd.classList.toggle('off', this.sound.muted);
    snd.addEventListener('click', () => snd.classList.toggle('off', this.sound.toggle()));
    this.hud.map.addEventListener('click', () => (this.mapPinned = !this.mapBig));
    if (this.opts.indoor) this.addStick();
  }

  private addStick(): void {
    const pad = document.createElement('div');
    pad.className = 'g-stick';
    const knob = document.createElement('div');
    pad.append(knob);
    this.hud.root.append(pad);
    const move = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect();
      let x = ((e.clientX - r.left) / r.width) * 2 - 1;
      let y = 1 - ((e.clientY - r.top) / r.height) * 2;
      const l = Math.max(1, Math.hypot(x, y));
      x /= l;
      y /= l;
      this.stick.x = x;
      this.stick.y = y;
      knob.style.transform = `translate(${x * 32}px, ${-y * 32}px)`;
    };
    pad.addEventListener('pointerdown', (e) => {
      pad.setPointerCapture(e.pointerId);
      move(e);
    });
    pad.addEventListener('pointermove', (e) => pad.hasPointerCapture(e.pointerId) && move(e));
    const up = () => {
      this.stick.x = this.stick.y = 0;
      knob.style.transform = '';
    };
    pad.addEventListener('pointerup', up);
    pad.addEventListener('pointercancel', up);
  }

  /** Kartta on nurkassa; se suurenee, kun puhelin lasketaan vaakaan tai karttaa napautetaan. */
  private updateMap(dt: number): void {
    const flat = this.opts.orientation.hasOrientation && this.aim.y < -0.85;
    this.flatT = clamp(this.flatT + (flat ? dt : -dt * 2), 0, 0.6);
    if (flat && this.flatT < 0.1) this.mapPinned = null;
    const big = this.mapPinned ?? this.flatT > 0.45;
    if (big !== this.mapBig) {
      this.mapBig = big;
      this.hud.map.classList.toggle('big', big);
      this.mapT = 0;
    }
    this.mapT -= dt;
    if (this.mapT > 0) return;
    this.mapT = big ? 0.05 : 0.14;
    const cv = this.hud.map;
    const dpr = Math.min(window.devicePixelRatio, 2);
    const w = Math.round(cv.clientWidth * dpr);
    if (!w) return;
    if (cv.width !== w) cv.width = cv.height = w;
    const c = cv.getContext('2d')!;
    const R = big ? 60 : 42;
    const scale = w / 2 / R;
    const h = Math.abs(this.aim.y) > 0.9 ? this.opts.orientation.facingDeg() + THREE.MathUtils.radToDeg(this.fix.yaw) : THREE.MathUtils.radToDeg(Math.atan2(this.aim.x, -this.aim.z));
    const rot = -THREE.MathUtils.degToRad(h);
    c.save();
    c.clearRect(0, 0, w, w);
    c.beginPath();
    c.arc(w / 2, w / 2, w / 2, 0, 7);
    c.clip();
    c.fillStyle = '#0b1020';
    c.fillRect(0, 0, w, w);
    if (!this.opts.indoor) {
      c.save();
      c.translate(w / 2, w / 2);
      c.rotate(rot);
      c.translate(-w / 2, -w / 2);
      const here = fromLocal(this.opts.origin, { x: this.player.x, y: -this.player.z });
      this.tiles.draw(c, here, scale, w / 2, w / 2, w / 2);
      c.restore();
      c.fillStyle = 'rgba(8,12,30,.62)';
      c.fillRect(0, 0, w, w);
    }
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const to = (x: number, z: number): [number, number] => {
      const a = (x - this.player.x) * scale;
      const b = (z - this.player.z) * scale;
      return [w / 2 + a * cs - b * sn, w / 2 + a * sn + b * cs];
    };
    const m = new MapPainter(c, to, scale, dpr);
    for (const r of [15, 30, 45]) m.ring(this.player.x, this.player.z, r, 'rgba(255,255,255,.08)');
    this.game?.drawMap?.(m);
    // Pelaaja ja näkökenttä.
    const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w * 0.3);
    g.addColorStop(0, 'rgba(255,255,255,.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(w / 2, w / 2);
    c.arc(w / 2, w / 2, w * 0.3, -Math.PI / 2 - 0.35, -Math.PI / 2 + 0.35);
    c.fill();
    m.dot(this.player.x, this.player.z, '#fff', big ? 5 : 3.5);
    if (!this.opts.indoor && big) {
      c.fillStyle = 'rgba(255,255,255,.7)';
      c.font = `${10 * dpr}px system-ui`;
      c.textAlign = 'center';
      c.fillText('© OpenStreetMap', w / 2, w - 14 * dpr);
      c.fillText(`${((h % 360) + 360) % 360 | 0}° · ${this.opts.orientation.diag}`, w / 2, w - 34 * dpr);
    }
    c.restore();
  }
}

const tmp = new THREE.Vector3();
const fixQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
