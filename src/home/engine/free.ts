import * as THREE from 'three';
import type { RoomModel } from '../scan/rooms';
import { buildModelRoom } from './model';
import type { P3 } from '../../room/geom';
import type { Driver } from './stage';

const EYE = 1.5;

/** Mallihuone ilman AR:ää: katse kääntyy vetämällä ja liikkuminen näppäimillä tai ruudun ohjaimella. */
export class FreeDriver implements Driver {
  readonly kind = 'free';
  readonly camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.04, 60);
  readonly renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  readonly lost = false;
  readonly light = { level: 1, tint: new THREE.Color(1, 1, 1), dir: null };
  readonly rootMatrix = new THREE.Matrix4();
  onFrame: ((dt: number) => void) | null = null;
  onClosed: (() => void) | null = null;
  yaw = 0;
  pitch = -0.42;
  /** Kyykky laskee silmät tälle korkeudelle. */
  crouch = false;
  /** Estää kävelemisen huonekalun läpi peleissä, joissa omalla paikalla on väliä. */
  block: ((x: number, z: number) => boolean) | null = null;
  readonly room: THREE.Group;
  private readonly keys = new Set<string>();
  private readonly stick = { x: 0, y: 0 };
  private readonly knob: HTMLElement;
  private readonly pos = new THREE.Vector3();
  private eyeY = EYE;
  private last = 0;
  private raf = 0;
  private readonly off = new AbortController();

  constructor(
    readonly model: RoomModel,
    ui: HTMLElement,
    private readonly manual = false,
  ) {
    const r = this.renderer;
    r.domElement.className = 'hk-canvas';
    document.body.append(r.domElement);
    this.room = buildModelRoom(model);
    this.pos.set(model.start.x, 0, model.start.z);
    this.yaw = model.start.yaw;
    this.camera.rotation.order = 'YXZ';
    this.knob = document.createElement('div');
    this.knob.className = 'hk-stick';
    this.knob.append(document.createElement('i'));
    ui.append(this.knob);
    this.knob.hidden = !matchMedia('(pointer: coarse)').matches;
    this.bind();
    this.resize();
    this.place(0);
  }

  start(scene: THREE.Scene): void {
    scene.add(this.room);
    if (this.manual) return;
    this.last = performance.now();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.step(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }
  /** Yksi ruutu; testeissä kutsutaan käsin. */
  step(dt: number): void {
    this.place(dt);
    this.onFrame?.(dt);
  }
  /** Siirtää pelaajan suoraan (testit ja kuvat). */
  goto(x: number, z: number, yaw: number, pitch: number, y = EYE): void {
    this.pos.set(x, 0, z);
    this.yaw = yaw;
    this.pitch = pitch;
    this.eyeY = y;
    this.fixedY = y;
    this.place(0);
  }
  private fixedY: number | null = null;

  /** Kävelee katsomaan pistettä; oma ohjaus keskeyttää kävelyn. */
  visit(p: P3, yaw: number, away: number): void {
    this.trip = { x: p.x + Math.sin(yaw) * away, z: p.z + Math.cos(yaw) * away, yaw, pitch: Math.atan2(p.y - EYE, away) };
  }
  private trip: { x: number; z: number; yaw: number; pitch: number } | null = null;

  look(dx: number, dy: number): void {
    const k = 0.0042;
    this.trip = null;
    this.yaw += dx * k;
    this.pitch = Math.max(-1.35, Math.min(1.2, this.pitch + dy * k));
  }
  private place(dt: number): void {
    const f = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) - this.stick.y;
    const s = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) + this.stick.x;
    if (f || s) this.trip = null;
    if (this.trip) {
      const q = this.trip;
      const k = 1 - Math.exp(-dt * 3.2);
      this.pos.x += (q.x - this.pos.x) * k;
      this.pos.z += (q.z - this.pos.z) * k;
      this.yaw += (((((q.yaw - this.yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI) * k;
      this.pitch += (q.pitch - this.pitch) * k;
    }
    const v = 1.25 * (this.crouch || this.keys.has('ShiftLeft') ? 0.45 : 1);
    const dx = (-Math.sin(this.yaw) * f + Math.cos(this.yaw) * s) * v * dt;
    const dz = (-Math.cos(this.yaw) * f - Math.sin(this.yaw) * s) * v * dt;
    // Este ohitetaan liukumalla sen reunaa pitkin.
    const stuck = this.block?.(this.pos.x, this.pos.z);
    if (stuck || !this.block?.(this.pos.x + dx, this.pos.z)) this.pos.x += dx;
    if (stuck || !this.block?.(this.pos.x, this.pos.z + dz)) this.pos.z += dz;
    const xs = this.model.corners.map((p) => p.x);
    const zs = this.model.corners.map((p) => p.z);
    this.pos.x = Math.max(Math.min(...xs) + 0.2, Math.min(Math.max(...xs) - 0.2, this.pos.x));
    this.pos.z = Math.max(Math.min(...zs) + 0.2, Math.min(Math.max(...zs) - 0.2, this.pos.z));
    const want = this.crouch || this.keys.has('KeyC') ? 0.72 : (this.fixedY ?? EYE);
    this.eyeY += (want - this.eyeY) * (1 - Math.exp(-dt * 8));
    this.camera.position.set(this.pos.x, this.eyeY, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.camera.updateMatrixWorld();
  }
  private bind(): void {
    const o = { signal: this.off.signal };
    addEventListener('keydown', (e) => !(e.target as HTMLElement).closest?.('input') && this.keys.add(e.code), o);
    addEventListener('keyup', (e) => this.keys.delete(e.code), o);
    addEventListener('blur', () => this.keys.clear(), o);
    addEventListener('resize', () => this.resize(), o);
    const k = this.knob;
    const i = k.firstElementChild as HTMLElement;
    const set = (e: PointerEvent) => {
      const b = k.getBoundingClientRect();
      let x = (e.clientX - b.left) / b.width - 0.5;
      let y = (e.clientY - b.top) / b.height - 0.5;
      const l = Math.hypot(x, y) * 2;
      if (l > 1) {
        x /= l;
        y /= l;
      }
      this.stick.x = x * 2;
      this.stick.y = y * 2;
      i.style.transform = `translate(${x * 60}%, ${y * 60}%)`;
    };
    k.addEventListener('pointerdown', (e) => {
      k.setPointerCapture(e.pointerId);
      set(e);
    });
    k.addEventListener('pointermove', (e) => k.hasPointerCapture(e.pointerId) && set(e));
    const stop = () => {
      this.stick.x = this.stick.y = 0;
      i.style.transform = '';
    };
    k.addEventListener('pointerup', stop);
    k.addEventListener('pointercancel', stop);
  }
  private resize(): void {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    // Pystyruudulla kuvakulma levennetään, jotta huoneesta näkee enemmän.
    this.camera.fov = innerWidth < innerHeight ? 68 : 56;
    this.camera.updateProjectionMatrix();
  }
  async dispose(): Promise<void> {
    cancelAnimationFrame(this.raf);
    this.off.abort();
    this.onFrame = this.onClosed = null;
    this.room.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.knob.remove();
  }
}
