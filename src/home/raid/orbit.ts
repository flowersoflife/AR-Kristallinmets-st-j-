import * as THREE from 'three';
import type { P2, P3 } from '../../room/geom';
import type { Driver } from '../engine/stage';

/** Kiertokamera hyökkääjän nukkekodille: veto kiertää, nipistys tai rulla lähentää ja kaksi sormea siirtää. */
export class OrbitDriver implements Driver {
  readonly kind = 'free';
  readonly camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.3, 80);
  readonly renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  readonly lost = false;
  readonly light = { level: 1, tint: new THREE.Color(1, 1, 1), dir: null };
  readonly rootMatrix = new THREE.Matrix4();
  onFrame: ((dt: number) => void) | null = null;
  onClosed: (() => void) | null = null;
  yaw = 0;
  pitch = 0.9;
  dist = 14;
  readonly at = new THREE.Vector3(0, 0.3, 0);
  private readonly now = { yaw: 0, pitch: 0.9, dist: 14, at: new THREE.Vector3(0, 0.3, 0) };
  private corners: P2[] = [];
  private height = 2.5;
  /** Kuvan paikka ennen kuin kamera kääntyi itse. */
  private before: { yaw: number; pitch: number; dist: number; at: THREE.Vector3 } | null = null;
  private min = 2;
  private max = 20;
  private last = 0;
  private raf = 0;
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private readonly off = new AbortController();

  constructor(
    private readonly ui: HTMLElement,
    private readonly manual = false,
  ) {
    this.renderer.domElement.className = 'hk-canvas';
    document.body.append(this.renderer.domElement);
    this.bind();
    this.resize();
    this.place(0);
  }

  start(): void {
    if (this.manual) return;
    this.last = performance.now();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const now = performance.now();
      this.step(Math.min(0.1, (now - this.last) / 1000));
      this.last = now;
    };
    this.raf = requestAnimationFrame(loop);
  }
  step(dt: number): void {
    this.place(dt);
    this.onFrame?.(dt);
  }

  /** Rajaa kuvan niin, että koko talo näkyy. Pystyruudulla pitkä sivu kulkee ruutua ylöspäin. */
  frame(corners: P2[], height: number): void {
    this.corners = corners;
    this.height = height;
    const xs = corners.map((p) => p.x);
    const zs = corners.map((p) => p.z);
    const w = Math.max(...xs) - Math.min(...xs);
    const d = Math.max(...zs) - Math.min(...zs);
    this.fit((w > d) === innerHeight > innerWidth ? Math.PI / 2 - 0.16 : -0.16);
    this.min = this.dist * 0.32;
    this.max = this.dist * 1.5;
    this.now.at.copy(this.at);
    this.now.yaw = this.yaw - 1.1;
    this.now.pitch = this.pitch - 0.5;
    this.now.dist = this.dist * 1.7;
    this.before = null;
    this.place(0);
  }
  /** Kääntyy katsomaan taloa tästä suunnasta, kunnes back kutsutaan tai pelaaja ottaa kuvan itse haltuunsa. top = piste, jonka pitää myös mahtua kuvaan. */
  face(yaw: number, top?: P3): void {
    if (!this.corners.length) return;
    this.before ??= { yaw: this.yaw, pitch: this.pitch, dist: this.dist, at: this.at.clone() };
    this.fit(this.yaw + Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)), top);
  }
  /** Kamera on kääntynyt itse, eikä pelaaja ole vielä koskenut siihen. */
  get led(): boolean {
    return !!this.before;
  }
  back(): void {
    const b = this.before;
    this.before = null;
    if (!b) return;
    this.yaw = b.yaw;
    this.pitch = b.pitch;
    this.dist = b.dist;
    this.at.copy(b.at);
  }
  private fit(yaw: number, top?: P3): void {
    const { corners, height } = this;
    const xs = corners.map((p) => p.x);
    const zs = corners.map((p) => p.z);
    const tall = innerHeight > innerWidth;
    this.yaw = yaw;
    // Seinän yli kurkistava näkyy vain matalammasta kulmasta.
    this.pitch = (tall ? 0.95 : 0.86) - (top ? 0.24 : 0);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cz = (Math.max(...zs) + Math.min(...zs)) / 2;
    // Etäisyys kasvaa, kunnes lattian nurkat ja takaseinien yläreuna mahtuvat mittarien ja korttien väliin.
    // Katseen korkeus valitaan niin, että talo osuu vapaan alueen keskelle ja näkyy mahdollisimman isona.
    const v = new THREE.Vector3();
    const at = new THREE.Vector3();
    this.dist = 24;
    for (let y = 0.6; y > -1.6; y -= 0.1) {
      at.set(cx, y, cz);
      for (let d = 4; d < this.dist; d += 0.2) {
        this.put(yaw, this.pitch, d, at);
        const mid = this.camera.position.distanceTo(at);
        const fit = corners.every((p) => {
          const back = v.set(p.x, y, p.z).distanceTo(this.camera.position) > mid;
          // Vaakaruudulla takaseinän yläosa saa jäädä mittarien taakse, jotta lattia näkyy isompana.
          v.set(cx + (p.x - cx) * 1.05, back ? height * (tall ? 1 : 0.45) : 0, cz + (p.z - cz) * 1.05).project(this.camera);
          return Math.abs(v.x) < 0.98 && v.y > (tall ? -0.56 : -0.5) && v.y < (tall ? 0.74 : 0.8);
        });
        if (!fit || (top && v.set(top.x, top.y, top.z).project(this.camera).y > (tall ? 0.8 : 0.94))) continue;
        this.dist = d;
        this.at.copy(at);
        break;
      }
    }
  }

  look(dx: number, dy: number): void {
    if (this.fingers.size > 1) return;
    this.before = null;
    this.yaw -= dx * 0.0062;
    this.pitch = Math.max(0.3, Math.min(1.5, this.pitch + dy * 0.0052));
  }
  private zoom(k: number): void {
    this.before = null;
    this.dist = Math.max(this.min, Math.min(this.max, this.dist * k));
  }
  private pan(dx: number, dy: number): void {
    const k = (this.now.dist * Math.tan((this.camera.fov * Math.PI) / 360) * 2) / innerHeight;
    const c = Math.cos(this.now.yaw);
    const s = Math.sin(this.now.yaw);
    const f = dy / Math.max(0.35, Math.sin(this.now.pitch));
    this.at.x -= (dx * c + f * s) * k;
    this.at.z -= (-dx * s + f * c) * k;
    const xs = this.corners.map((p) => p.x);
    const zs = this.corners.map((p) => p.z);
    if (!xs.length) return;
    this.at.x = Math.max(Math.min(...xs), Math.min(Math.max(...xs), this.at.x));
    this.at.z = Math.max(Math.min(...zs), Math.min(Math.max(...zs), this.at.z));
  }

  private place(dt: number): void {
    const n = this.now;
    // Lento taloon alussa on hitaampi kuin sormen seuraaminen.
    const far = Math.abs(n.dist - this.dist) + Math.abs(n.yaw - this.yaw) * 3 > 2.5;
    const k = 1 - Math.exp(-dt * (far ? 2.4 : 12));
    n.yaw += (this.yaw - n.yaw) * k;
    n.pitch += (this.pitch - n.pitch) * k;
    n.dist += (this.dist - n.dist) * k;
    n.at.lerp(this.at, k);
    this.put(n.yaw, n.pitch, n.dist, n.at);
  }
  private put(yaw: number, pitch: number, dist: number, at: THREE.Vector3): void {
    const c = this.camera;
    const r = Math.cos(pitch) * dist;
    c.position.set(at.x + Math.sin(yaw) * r, at.y + Math.sin(pitch) * dist, at.z + Math.cos(yaw) * r);
    c.lookAt(at);
    c.updateMatrixWorld();
  }

  private bind(): void {
    const o = { signal: this.off.signal };
    addEventListener('resize', () => this.resize(), o);
    this.ui.addEventListener('wheel', (e) => this.zoom(Math.exp(e.deltaY * 0.0011)), { ...o, passive: true });
    const f = this.fingers;
    this.ui.addEventListener('pointerdown', (e) => (e.target as HTMLElement).classList.contains('hk-pad') && f.set(e.pointerId, { x: e.clientX, y: e.clientY }), { ...o, capture: true });
    this.ui.addEventListener('pointermove', (e) => {
      const p = f.get(e.pointerId);
      if (!p) return;
      if (f.size === 2) {
        const [a, b] = [...f.values()];
        const l0 = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        p.x = e.clientX;
        p.y = e.clientY;
        this.zoom(l0 / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)));
        this.pan((a.x + b.x) / 2 - mx, (a.y + b.y) / 2 - my);
      } else {
        p.x = e.clientX;
        p.y = e.clientY;
      }
    }, { ...o, capture: true });
    const up = (e: PointerEvent) => f.delete(e.pointerId);
    addEventListener('pointerup', up, o);
    addEventListener('pointercancel', up, o);
  }
  private resize(): void {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.fov = innerWidth < innerHeight ? 40 : 30;
    this.camera.updateProjectionMatrix();
  }
  async dispose(): Promise<void> {
    cancelAnimationFrame(this.raf);
    this.off.abort();
    this.onFrame = this.onClosed = null;
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
