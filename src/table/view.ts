import * as THREE from 'three';
import { clamp, shared } from '../games/fx';
import { canvasTexture } from './kit';

/** Se osa näkymästä, jota pöytäpelit tarvitsevat. WebXR- ja kameranäkymä huonepelistä täyttävät tämän sellaisinaan. */
export interface TableView {
  readonly kind: 'xr' | 'gyro' | 'desk';
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly lost: boolean;
  onFrame: ((dt: number) => void) | null;
  onClosed: (() => void) | null;
  step(dt: number): void;
  dispose(): Promise<void>;
}

export const DESK_HALF = 0.38;
/** Mallipöydän puolikkaat metreinä. */
export const DESK_SIZE = { w: 0.75, d: 0.5 };

/** Tietokoneelle ilman kameraa: puupöytä hämärässä huoneessa. Hiiren oikea nappi tai nuolet kiertävät, rulla lähentää. */
export class DeskView implements TableView {
  readonly kind = 'desk';
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.02, 60);
  readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  readonly lost = false;
  onFrame: ((dt: number) => void) | null = null;
  onClosed: (() => void) | null = null;
  az = 0.35;
  el = 0.75;
  dist = 1.35;
  /** Korkeus, jota katsotaan (m); torni nostaa tätä kasvaessaan. */
  lookY = 0;
  private y = 0;
  private readonly cleanup: (() => void)[] = [];
  private readonly keys = new Set<string>();

  start(): void {
    const r = this.renderer;
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.setSize(innerWidth, innerHeight);
    r.domElement.className = 'ar-canvas shown';
    document.body.append(r.domElement);
    this.scene.background = new THREE.Color(0x2a2430);
    const wood = canvasTexture(512, 512, (c) => {
      for (let i = 0; i < 4; i++) {
        c.fillStyle = ['#8a5f3c', '#94683f', '#83583a', '#8f643f'][i];
        c.fillRect(0, i * 128, 512, 128);
        for (let k = 0; k < 60; k++) {
          c.fillStyle = `rgba(50,25,10,${Math.random() * 0.13})`;
          c.fillRect(0, i * 128 + Math.random() * 128, 512, 1 + Math.random() * 2);
        }
        c.fillStyle = 'rgba(25,12,5,.7)';
        c.fillRect(0, i * 128, 512, 2);
      }
    });
    // Kansi ei kirjoita syvyyttä, jotta pelin kuilu näkyy sen läpi samoin kuin kamerakuvan päällä.
    const top = new THREE.Mesh(new THREE.PlaneGeometry(DESK_SIZE.w * 2, DESK_SIZE.d * 2).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: wood }));
    top.receiveShadow = true;
    top.position.y = -0.0015;
    top.renderOrder = -60;
    top.material.depthWrite = false;
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(DESK_SIZE.w * 2, 0.04, DESK_SIZE.d * 2).translate(0, -0.024, 0), new THREE.MeshLambertMaterial({ color: 0x5d3d26 }));
    skirt.renderOrder = -61;
    skirt.material.depthWrite = false;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 40).rotateX(-Math.PI / 2).translate(0, -0.74, 0), new THREE.MeshLambertMaterial({ color: 0x4a4250 }));
    floor.renderOrder = -62;
    this.scene.fog = new THREE.Fog(0x2a2430, 2.5, 6);
    this.scene.add(floor, skirt, top);
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f);
      this.cleanup.push(() => window.removeEventListener(t, f));
    };
    on('resize', () => {
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      r.setSize(innerWidth, innerHeight);
    });
    on('contextmenu', (e) => e.preventDefault());
    on('pointermove', (e) => {
      if (!(e.buttons & 2)) return;
      this.az -= e.movementX * 0.006;
      this.el = clamp(this.el + e.movementY * 0.005, 0.1, 1.5);
    });
    on('wheel', (e) => (this.dist = clamp(this.dist * Math.exp(e.deltaY * 0.001), 0.5, 3)));
    on('keydown', (e) => this.keys.add(e.key));
    on('keyup', (e) => this.keys.delete(e.key));
    if (new URLSearchParams(location.search).has('manual')) return;
    let last = performance.now();
    r.setAnimationLoop(() => {
      const now = performance.now();
      this.step(Math.min((now - last) / 1000, 0.1));
      last = now;
    });
  }

  step(dt: number): void {
    const k = (a: string, b: string) => (Number(this.keys.has(a)) - Number(this.keys.has(b))) * dt;
    this.az += k('ArrowRight', 'ArrowLeft') * 1.5;
    this.el = clamp(this.el + k('ArrowUp', 'ArrowDown'), 0.1, 1.5);
    this.y += (this.lookY - this.y) * Math.min(1, dt * 2.5);
    // Kapealla ruudulla kauemmas, jotta koko pöytä mahtuu kuvaan.
    const d = this.dist * Math.max(1, 0.95 / this.camera.aspect);
    this.camera.position.set(Math.sin(this.az) * Math.cos(this.el) * d, this.y + Math.sin(this.el) * d, Math.cos(this.az) * Math.cos(this.el) * d);
    this.camera.lookAt(0, this.y, 0);
    this.camera.updateMatrixWorld(true);
    publish(this.camera, this.renderer.domElement.height);
    this.onFrame?.(dt);
    this.renderer.render(this.scene, this.camera);
  }

  async dispose(): Promise<void> {
    this.onFrame = this.onClosed = null;
    this.renderer.setAnimationLoop(null);
    this.cleanup.forEach((f) => f());
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function publish(camera: THREE.PerspectiveCamera, heightPx: number): void {
  shared.uCam.value.setFromMatrixPosition(camera.matrixWorld);
  shared.uPx.value = (heightPx * camera.projectionMatrix.elements[5]) / 2;
}
