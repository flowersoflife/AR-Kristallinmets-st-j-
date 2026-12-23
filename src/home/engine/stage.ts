import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import type { Home } from '../scan/home';
import { makeEnvironment } from './env';
import { Fx } from './fx';
import { type Paint, RoomSkin } from './skin';
import { type ToyData, Toys, toyUniforms } from './toys';

export interface Ray {
  o: THREE.Vector3;
  d: THREE.Vector3;
}
/** Kosketus tai hiiren painallus huoneen koordinaateissa. */
export interface Touch {
  /** Ruudun pisteet ja normalisoitu paikka (-1…1). */
  x: number;
  y: number;
  ray: Ray;
  /** Kuinka kauan sormi on ollut alhaalla ja kuinka paljon se on liikkunut (px). */
  time: number;
  moved: number;
}
export interface TouchHandler {
  /** true = peli ottaa vedon itselleen; muuten veto kääntää katsetta (ilman AR:ää). */
  down?(t: Touch): boolean | void;
  move?(t: Touch): void;
  up?(t: Touch): void;
  tap?(t: Touch): void;
}

export interface Mood {
  /** Huoneen himmennys 0–1. */
  dark: number;
  night?: THREE.ColorRepresentation;
  sun: number;
  sunColor: THREE.ColorRepresentation;
  env: number;
  shadow?: number;
}
export const MOODS = {
  day: { dark: 0.06, night: '#141a30', sun: 2.5, sunColor: '#fff0dc', env: 0.62, shadow: 0.46 },
  dusk: { dark: 0.34, night: '#1b1838', sun: 1.7, sunColor: '#ffd2a6', env: 0.44, shadow: 0.5 },
  night: { dark: 0.6, night: '#0e1838', sun: 0.95, sunColor: '#a9c4ff', env: 0.3, shadow: 0.55 },
  /** Palkintohylly: hämärä huone, jossa metalli kiiltää. */
  show: { dark: 0.5, night: '#1c1230', sun: 1.5, sunColor: '#ffdcae', env: 0.95, shadow: 0.5 },
} satisfies Record<string, Mood>;

const LAMPS = 4;

interface Lamp {
  p: THREE.Vector3;
  c: THREE.Color;
  r: number;
  k: number;
  score: number;
  soft: number;
}

declare const __BUILD__: string;

/** Laitteen puoli: AR-istunto tai mallihuone. */
export interface Driver {
  readonly kind: 'xr' | 'free';
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  /** Paikannus hukassa. */
  readonly lost: boolean;
  /** Oikean huoneen valon voimakkuus (1 = tavallinen) ja sävy, jos laite arvioi sen. */
  readonly light: { level: number; tint: THREE.Color; dir: THREE.Vector3 | null };
  /** Milloin viimeisin ruutu piirrettiin (ms). */
  readonly last: number;
  onFrame: ((dt: number) => void) | null;
  onClosed: (() => void) | null;
  /** Huoneen koordinaatiston siirtymä, jota laite korjaa ankkurin avulla. */
  readonly rootMatrix: THREE.Matrix4;
  /** Lyhyt tekninen tila taukovalikkoon. */
  readonly tech?: string;
  /** Katsekulman kääntö ja kävely ilman AR:ää. */
  look?(dx: number, dy: number): void;
  /** Kävelee katsomaan pistettä suunnasta yaw (ilman AR:ää). */
  visit?(p: P3, yaw: number, away: number): void;
  dispose(): Promise<void>;
}

/** Pelien yhteinen näyttämö: valot, varjot, huoneen pinta, lelut, tehosteet ja kosketus. */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly root = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffffff, 2);
  readonly fx = new Fx();
  readonly toys: Toys;
  skin: RoomSkin | null = null;
  home: Home | null = null;
  /** Pelaajan silmät ja katsesuunta huoneen koordinaateissa. */
  readonly eye = new THREE.Vector3(0, 1.5, 0);
  readonly gaze = new THREE.Vector3(0, 0, -1);
  time = 0;
  /** Pelin tahti: 0 = tauko. */
  speed = 1;
  onFrame: ((dt: number) => void) | null = null;
  readonly pad = document.createElement('div');
  handler: TouchHandler = {};
  private readonly lamps: THREE.PointLight[] = [];
  private wanted: Lamp[] = [];
  private mood: Required<Mood> = { ...MOODS.day };
  private target: Required<Mood> = { ...this.mood };
  private readonly env: THREE.Texture;
  private readonly inv = new THREE.Matrix4();
  private slow = 0;
  private lampId = 0;
  private readonly sunDir = new THREE.Vector3(0.6, 1, 0.42).normalize();
  shake = 0;

  constructor(
    readonly driver: Driver,
    data: ToyData,
    ui: HTMLElement,
  ) {
    const r = driver.renderer;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.02;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    // Oikean puhelimen grafiikkavirhe ei näy muualla: se kirjataan taukovalikon tekniseen riviin.
    r.debug.onShaderError = (gl, program, vs, fs) => {
      const log = [vs, fs].map((x) => gl.getShaderInfoLog(x)?.trim()).find(Boolean) || gl.getProgramInfoLog(program)?.trim() || 'tuntematon';
      this.fault ||= `varjostin ${log.slice(0, 140)}`;
      console.error('Varjostin ei kääntynyt:', log);
    };
    r.domElement.addEventListener('webglcontextlost', () => (this.fault = 'näytönohjain nollautui'));
    this.env = makeEnvironment(r);
    this.scene.environment = this.env;
    this.toys = new Toys(data);
    this.root.matrixAutoUpdate = false;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.normalBias = 0.006;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.radius = 2.2;
    this.root.add(this.sun, this.sun.target, this.toys.mesh, this.fx.mesh);
    for (let i = 0; i < LAMPS; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 1.5, 1.6);
      this.lamps.push(l);
      this.root.add(l);
    }
    this.scene.add(this.root);
    this.pad.className = 'hk-pad';
    ui.prepend(this.pad);
    this.bindPad();
    driver.onFrame = (dt) => this.tick(dt);
  }

  get renderer(): THREE.WebGLRenderer {
    return this.driver.renderer;
  }
  get camera(): THREE.PerspectiveCamera {
    return this.driver.camera;
  }

  /** Ottaa huoneen käyttöön. paint = pelin oma maalaus huoneen pinnoille. */
  setHome(home: Home, paint?: Paint): void {
    if (this.skin) {
      this.root.remove(this.skin.mesh);
      this.skin.dispose();
    }
    this.home = home;
    this.skin = new RoomSkin(home, this.driver.kind === 'free', paint);
    this.root.add(this.skin.mesh);
    const { w, d } = home.size;
    const c = this.sun.shadow.camera;
    const r = Math.hypot(w, d) / 2 + 0.3;
    c.left = c.bottom = -r;
    c.right = c.top = r;
    c.near = 0.1;
    c.far = 9;
    c.updateProjectionMatrix();
    this.applyMood();
  }

  /** Vaihtaa tunnelman pehmeästi. */
  setMood(m: Mood, now = false): void {
    this.target = { night: '#141a30', shadow: 0.46, ...m };
    if (now) this.mood = { ...this.target };
    this.applyMood();
  }
  private applyMood(): void {
    const m = this.mood;
    const real = this.driver.light;
    this.sun.color.set(m.sunColor).multiply(real.tint);
    this.sun.intensity = m.sun * real.level;
    this.scene.environmentIntensity = m.env * real.level;
    this.scene.environmentRotation.y = 0.6;
    if (real.dir) this.sunDir.lerp(real.dir, 0.05).normalize();
    this.sun.position.copy(this.sunDir).multiplyScalar(4.5);
    this.sun.target.position.set(0, 0, 0);
    if (this.skin) {
      this.skin.uniforms.uDark.value = m.dark;
      this.skin.uniforms.uNight.value.set(m.night).convertLinearToSRGB();
      this.skin.uniforms.uShadow.value = m.shadow;
    }
  }

  /** Valo tässä ruudussa: valaisee sekä leluja että oikeaa huonetta. */
  lamp(p: P3, c: THREE.ColorRepresentation, radius = 1, power = 1): void {
    const l: Lamp = this.pool[this.lampId] ?? (this.pool[this.lampId] = { p: new THREE.Vector3(), c: new THREE.Color(), r: 1, k: 1, score: 0, soft: 1 });
    this.lampId++;
    l.p.set(p.x, p.y, p.z);
    l.c.set(c);
    l.r = radius;
    l.k = power;
    l.score = (power * radius) / (0.6 + l.p.distanceTo(this.eye));
    this.wanted.push(l);
  }
  private readonly pool: Lamp[] = [];
  private frames = 0;
  /** Vierekkäiset valot himmentävät toisiaan, ettei pinta pala puhki valkoiseksi. */
  private soften(): void {
    for (const a of this.wanted) {
      let near = 0;
      for (const b of this.wanted) if (b !== a) near += b.k * Math.max(0, 1 - a.p.distanceTo(b.p) / Math.max(a.r, b.r));
      a.soft = 1 / (1 + 0.6 * near);
    }
  }

  /** Tekniset tiedot taukovalikkoon: niistä näkee vian syyn yhdestä kuvakaappauksesta. */
  get tech(): string {
    const n = this.home?.surfaces.length ?? 0;
    return [`${Math.round(this.rate)} kuvaa/s`, `${n} pintaa`, this.driver.tech, `versio ${__BUILD__.replace(/-/g, '\u2011')}`, this.fault && `vika: ${this.fault}`].filter(Boolean).join(' · ');
  }
  private rate = 30;
  private fault = '';

  tick(dt: number): void {
    this.time += dt;
    if (dt > 0) this.rate += (1 / dt - this.rate) * 0.04;
    toyUniforms.uTime.value = this.time;
    this.root.matrix.copy(this.driver.rootMatrix);
    this.root.matrixWorldNeedsUpdate = true;
    this.inv.copy(this.driver.rootMatrix).invert();
    const cam = this.camera;
    this.eye.setFromMatrixPosition(cam.matrixWorld).applyMatrix4(this.inv);
    this.gaze.set(0, 0, -1).transformDirection(cam.matrixWorld).transformDirection(this.inv);
    // Tunnelma liukuu kohti tavoitetta.
    const k = 1 - Math.exp(-dt * 1.4);
    const m = this.mood;
    const g = this.target;
    m.dark += (g.dark - m.dark) * k;
    m.sun += (g.sun - m.sun) * k;
    m.env += (g.env - m.env) * k;
    m.shadow += (g.shadow - m.shadow) * k;
    m.night = '#' + new THREE.Color(m.night).lerp(new THREE.Color(g.night), k).getHexString();
    m.sunColor = '#' + new THREE.Color(m.sunColor).lerp(new THREE.Color(g.sunColor), k).getHexString();
    this.applyMood();
    this.skin?.begin(this.time);
    this.fx.begin(this.time);
    this.wanted.length = 0;
    this.lampId = 0;
    try {
      this.onFrame?.(dt);
    } catch (e) {
      // Yksittäinen vika ei saa pysäyttää peliä: ruutu piirretään silti, ja syy näkyy taukovalikon tiedoissa.
      const text = String((e as Error).message ?? e).slice(0, 70);
      if (text !== this.fault) console.error(e);
      this.fault = text;
    }
    this.fx.update(dt * this.speed);
    this.soften();
    this.wanted.sort((a, b) => b.score - a.score);
    this.lamps.forEach((l, i) => {
      const w = this.wanted[i];
      l.intensity = w ? w.k * w.soft * w.r * 0.55 : 0;
      if (!w) return;
      l.position.copy(w.p);
      l.color.copy(w.c);
      l.distance = w.r * 1.25;
    });
    for (const w of this.wanted) this.skin?.glow(w.p, w.r, w.c, w.k * w.soft);
    this.fx.flush();
    // Hidas laite: varjot päivittyvät harvemmin ja hiukkasia on vähemmän.
    const every = this.slow > 0.6 ? 3 : this.slow > 0.3 ? 2 : 1;
    const sh = this.renderer.shadowMap;
    sh.autoUpdate = every === 1;
    if (++this.frames % every === 0) sh.needsUpdate = true;
    this.renderer.render(this.scene, cam);
    this.slow += ((dt > 0.045 ? 1 : 0) - this.slow) * 0.02;
    this.fx.density = this.slow > 0.6 ? 0.4 : this.slow > 0.3 ? 0.7 : 1;
  }

  /** Säde ruudun pisteestä huoneen koordinaateissa. */
  ray(x: number, y: number): Ray {
    const cam = this.camera;
    const nx = (x / innerWidth) * 2 - 1;
    const ny = 1 - (y / innerHeight) * 2;
    const o = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const d = new THREE.Vector3(nx, ny, 0.5).applyMatrix4(cam.projectionMatrixInverse).applyMatrix4(cam.matrixWorld).sub(o).normalize();
    return { o: o.applyMatrix4(this.inv), d: d.transformDirection(this.inv) };
  }
  /** Huoneen piste ruudulla; null, jos se on kameran takana. */
  project(p: P3): { x: number; y: number; z: number } | null {
    const v = new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(this.root.matrix).applyMatrix4(this.camera.matrixWorldInverse);
    if (v.z > -0.05) return null;
    const z = -v.z;
    v.applyMatrix4(this.camera.projectionMatrix);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, z };
  }

  private bindPad(): void {
    const pad = this.pad;
    let id = -1;
    let t0 = 0;
    let sx = 0;
    let sy = 0;
    let lx = 0;
    let ly = 0;
    let moved = 0;
    let own = false;
    const touch = (e: PointerEvent): Touch => ({ x: e.clientX, y: e.clientY, ray: this.ray(e.clientX, e.clientY), time: (performance.now() - t0) / 1000, moved });
    pad.addEventListener('beforexrselect', (e) => e.preventDefault());
    pad.addEventListener('pointerdown', (e) => {
      if (id >= 0) return;
      id = e.pointerId;
      t0 = performance.now();
      moved = 0;
      sx = lx = e.clientX;
      sy = ly = e.clientY;
      try {
        pad.setPointerCapture(id);
      } catch {
        /* testien keinotekoinen kosketus */
      }
      own = !!this.handler.down?.(touch(e));
      // Ohjekupla väistyy, kun sormi tähtää.
      pad.parentElement?.classList.toggle('hold', own);
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      moved = Math.max(moved, Math.hypot(e.clientX - sx, e.clientY - sy));
      if (own) this.handler.move?.(touch(e));
      else this.driver.look?.(e.clientX - lx, e.clientY - ly);
      lx = e.clientX;
      ly = e.clientY;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      pad.parentElement?.classList.remove('hold');
      const t = touch(e);
      if (own) this.handler.up?.(t);
      if (moved < 14 && t.time < 0.6 && e.type === 'pointerup') this.handler.tap?.(t);
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  dispose(): void {
    this.onFrame = null;
    this.driver.onFrame = null;
    this.skin?.dispose();
    this.toys.dispose();
    this.fx.dispose();
    this.env.dispose();
    this.sun.shadow.dispose();
    this.pad.remove();
  }
}
