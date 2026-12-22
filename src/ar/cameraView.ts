import * as THREE from 'three';
import type { OrientationTracker } from '../sensors/orientation';

/**
 * Kamerakuva taustalla + läpinäkyvä three.js-näkymä päällä. Asento tulee yhteiseltä
 * OrientationTrackerilta. Koordinaatisto: -Z = pohjoinen, +X = itä, +Y = ylös.
 * Näkymä häivytetään sisään ja ulos, ettei vaihto tutkaan ole äkillinen.
 */
export class CameraView {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly video = document.createElement('video');
  private stream: MediaStream | null = null;

  constructor(
    readonly orientation: OrientationTracker,
    private readonly opts: { far?: number; maxPixelRatio?: number; sharp?: boolean } = {},
  ) {
    this.video.className = 'ar-video fade';
    this.video.playsInline = true;
    this.video.muted = true;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, opts.maxPixelRatio ?? Infinity));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.domElement.className = 'ar-canvas fade';
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.05,
      opts.far ?? 50,
    );
    this.camera.position.set(0, 1.4, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
  }

  get hasOrientation(): boolean {
    return this.orientation.hasOrientation;
  }
  get absolute(): boolean {
    return this.orientation.absolute;
  }
  get sensorName(): string {
    return this.orientation.sensorName;
  }

  async start(): Promise<void> {
    document.body.append(this.video, this.renderer.domElement);
    void this.orientation.start();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: this.opts.sharp ? 1920 : 1280 }, height: { ideal: this.opts.sharp ? 1080 : 720 } },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch {
      this.video.classList.add('no-camera');
    }
    window.addEventListener('resize', this.onResize);
    // Häivytys sisään seuraavalla ruudulla.
    requestAnimationFrame(() => {
      this.video.classList.add('shown');
      this.renderer.domElement.classList.add('shown');
    });
  }

  /** Häivyttää näkymän pois ja vapauttaa kameran. */
  async dispose(fadeMs = 350): Promise<void> {
    window.removeEventListener('resize', this.onResize);
    this.video.classList.remove('shown');
    this.renderer.domElement.classList.remove('shown');
    await new Promise((r) => setTimeout(r, fadeMs));
    this.renderer.setAnimationLoop(null);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.video.remove();
  }

  /** Kameran katsesuunta asteina (0 = pohjoinen, 90 = itä). */
  headingDeg(): number {
    return this.orientation.cameraHeadingDeg();
  }

  /** Tasoittaa asennon ja kääntää 3D-kameran; kutsu joka ruudulla. */
  updateOrientation(dt: number, tauS = 0.3, deadbandDeg = 1.5): void {
    this.orientation.update(dt, tauS, deadbandDeg);
    this.camera.quaternion.copy(this.orientation.q);
  }

  private onResize = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };
}
