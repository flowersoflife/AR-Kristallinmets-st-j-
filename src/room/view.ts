import * as THREE from 'three';
import { CameraView } from '../ar/cameraView';
import { clamp, shared } from '../games/fx';
import type { OrientationTracker } from '../sensors/orientation';
import { DepthWalls, sampleDepth } from './depth';
import type { CameraFeed } from './feed';
import { Glasses } from './glasses';
import { type PlaneInfo, type WallSeg, describePlane } from './geom';

/** Tunnistettu taso piirtämistä ja huoneen sovitusta varten, nykyisessä koordinaatistossa. */
export interface SeenPlane {
  id: object;
  info: PlaneInfo;
  matrix: THREE.Matrix4;
  polygon: { x: number; z: number }[];
  changed: number;
}

/** Näkymä huoneeseen: WebXR (oikea paikannus) tai pelkkä asentoanturi paikallaan seisten. */
export interface RoomView {
  readonly kind: 'xr' | 'gyro';
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  /** Onko kamerakuva käytössä (tietokoneella ei välttämättä ole). */
  readonly hasCamera: boolean;
  /** Paikannus hukassa: kamerakuva näkyy, mutta puhelimen paikkaa ei tiedetä. */
  readonly lost: boolean;
  planes(): SeenPlane[];
  /** Seinät kaikista lähteistä: tunnistetut tasot ja syvyyskuva. */
  walls(): WallSeg[];
  /** Syvyyskuvan näytteet, jos puhelin tuottaa niitä. */
  readonly depth: DepthWalls | null;
  /** Mittaus on valmis: lopetetaan raskas seinien etsintä. */
  scanDone(): void;
  /** Lattian korkeus, jos se on jo löytynyt. */
  floorY(): number | null;
  /** Siirtää koordinaatiston niin, että annettu piste on uusi origo. */
  recenter(x: number, y: number, z: number): void;
  onSelect: (() => void) | null;
  onFrame: ((dt: number) => void) | null;
  /** Kutsutaan, jos näkymä sulkeutuu itsestään, esim. puhelimen takaisin-napista. */
  onClosed: (() => void) | null;
  /** Kamerakuva tekstuurina tässä ruudussa, jos selain antaa sen. */
  feed(): CameraFeed | null;
  /** Lasitila: kuva piirretään erikseen kummallekin silmälle. */
  split: boolean;
  /** Yksi ruutu käsin (testit). */
  step(dt: number): void;
  dispose(): Promise<void>;
}

export function timeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} ei vastannut ajoissa`)), ms)),
  ]);
}

function publishCamera(camera: THREE.PerspectiveCamera, heightPx: number): void {
  shared.uCam.value.setFromMatrixPosition(camera.matrixWorld);
  shared.uPx.value = (heightPx * camera.projectionMatrix.elements[5]) / 2;
}

export async function xrSupported(): Promise<boolean> {
  try {
    return !!navigator.xr && (await timeout(navigator.xr.isSessionSupported('immersive-ar'), 3000, 'Tuen tarkistus'));
  } catch {
    return false;
  }
}

/** Istunnon pyyntö. Kutsuttava suoraan napin painalluksesta, muuten selain hylkää sen. */
export function requestXr(root: HTMLElement, cameraAccess = false): Promise<XRSession> {
  return navigator.xr!.requestSession('immersive-ar', {
    requiredFeatures: ['dom-overlay'],
    optionalFeatures: ['plane-detection', 'hit-test', 'depth-sensing', ...(cameraAccess ? ['camera-access'] : [])],
    depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32', 'unsigned-short'] },
    domOverlay: { root },
  } as XRSessionInit);
}

/** Kevyempi istunto pöytäpeleille: pinnat, osumatesti ja ankkuri, joka pitää pelin kiinni pöydässä. */
export function requestTableXr(root: HTMLElement): Promise<XRSession> {
  return navigator.xr!.requestSession('immersive-ar', {
    requiredFeatures: ['dom-overlay'],
    optionalFeatures: ['plane-detection', 'hit-test', 'anchors'],
    domOverlay: { root },
  } as XRSessionInit);
}

/** Istunto taikapallojen merkkikohdistukseen: tarkka paikannus, kamerakuva ja ankkuri merkin kohdalle. */
export function requestMarkerXr(root: HTMLElement): Promise<XRSession> {
  return navigator.xr!.requestSession('immersive-ar', {
    requiredFeatures: ['dom-overlay'],
    optionalFeatures: ['camera-access', 'anchors'],
    domOverlay: { root },
  } as XRSessionInit);
}

/** Hieman alle täyden tarkkuuden: kamerakuva pysyy terävänä, vain pelin kerros kevenee. */
const XR_SCALE = 0.8;

export class XrView implements RoomView {
  readonly kind = 'xr';
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 400);
  readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  readonly hasCamera = true;
  lost = true;
  onSelect: (() => void) | null = null;
  onFrame: ((dt: number) => void) | null = null;
  onClosed: (() => void) | null = null;
  /** Tukeeko selain tasojen tunnistusta tässä istunnossa. */
  planesSupported = false;
  depth: DepthWalls | null = null;
  split = false;
  private readonly glasses = new Glasses();
  private photo: CameraFeed | null = null;
  private scanning = true;
  private depthT = 0;
  private wallsT = 0;
  private depthSegs: WallSeg[] = [];
  private seen: SeenPlane[] = [];
  private floor: number | null = null;
  private hitSource: XRHitTestSource | null = null;
  /** Vaakapinnan piste ruudun keskellä osumatestistä; toimii ennen kuin tasoja on tunnistettu. */
  centre: THREE.Vector3 | null = null;
  private pinWanted: THREE.Matrix4 | null = null;
  private anchor: XRAnchor | null = null;
  private anchorAsked = false;
  private last = 0;
  private ended = false;
  private firstPose: (() => void) | null = null;

  constructor(readonly session: XRSession) {
    session.addEventListener('end', () => {
      this.ended = true;
      this.renderer.setAnimationLoop(null);
      this.onClosed?.();
    });
    session.addEventListener('select', () => this.onSelect?.());
  }

  /** Käynnistää piirron ja odottaa, että puhelin on paikantanut itsensä ainakin kerran. */
  async start(): Promise<void> {
    const r = this.renderer;
    r.domElement.className = 'ar-canvas';
    document.body.append(r.domElement);
    r.xr.enabled = true;
    r.xr.setReferenceSpaceType('local');
    r.xr.setFramebufferScaleFactor(XR_SCALE);
    await timeout(r.xr.setSession(this.session), 8000, 'AR-kuvan käynnistys');
    // Osumatesti on vain apuna lattian löytämisessä, joten sen puuttuminen ei haittaa.
    void this.session
      .requestReferenceSpace('viewer')
      .then((space) => this.session.requestHitTestSource?.({ space }))
      .then((s) => (this.hitSource = s ?? null))
      .catch(() => {});
    const pose = new Promise<void>((res) => (this.firstPose = res));
    this.last = performance.now();
    r.setAnimationLoop((_t, frame) => {
      const now = performance.now();
      const dt = Math.min((now - this.last) / 1000, 0.1);
      this.last = now;
      if (frame) this.frame(frame, dt);
    });
    await timeout(pose, 15000, 'Puhelimen paikannus');
  }

  private frame(frame: XRFrame, dt: number): void {
    const ref = this.renderer.xr.getReferenceSpace();
    if (!ref || this.ended) return;
    const pose = frame.getViewerPose(ref);
    this.lost = !pose || pose.emulatedPosition;
    if (pose) {
      this.firstPose?.();
      this.firstPose = null;
      this.renderer.xr.updateCamera(this.camera);
      publishCamera(this.camera, this.renderer.xr.getCamera().cameras[0]?.viewport?.w || innerHeight);
    }
    const xrCam = (pose?.views[0] as (XRView & { camera?: { height: number } }) | undefined)?.camera;
    const texture = xrCam && this.renderer.xr.getCameraTexture(xrCam as never);
    this.photo = texture ? { texture, crop: FULL, rows: xrCam!.height } : null;
    this.followPin(frame, ref);
    if (this.scanning) {
      this.readPlanes(frame, ref);
      this.readCentre(frame, ref);
      if (pose && !this.lost) this.readDepth(frame, pose, dt);
    }
    this.onFrame?.(dt);
    if (this.ended) return;
    if (this.split && pose) this.glasses.render(this.renderer, this.scene, this.camera, this.photo, publishCamera, this.renderer.xr.getCamera().cameras[0]?.viewport);
    else this.renderer.render(this.scene, this.camera);
  }

  feed(): CameraFeed | null {
    return this.photo;
  }

  private readPlanes(frame: XRFrame, ref: XRReferenceSpace): void {
    const set = frame.detectedPlanes;
    this.planesSupported = !!set;
    this.seen = [];
    let low = Infinity;
    const cam = this.camera.position.y;
    set?.forEach((p) => {
      const pose = frame.getPose(p.planeSpace, ref);
      if (!pose) return;
      const polygon = p.polygon.map((q) => ({ x: q.x, z: q.z }));
      const info = describePlane(pose.transform.matrix, polygon);
      if (!info) return;
      this.seen.push({ id: p, info, matrix: new THREE.Matrix4().fromArray(pose.transform.matrix), polygon, changed: p.lastChangedTime });
      if (info.kind === 'flat' && info.area > 0.25 && info.y < cam - 0.6) low = Math.min(low, info.y);
    });
    if (low < Infinity) this.floor = low;
    else if (this.hitSource && !this.lost) {
      const m = frame.getHitTestResults(this.hitSource)[0]?.getPose(ref)?.transform.matrix;
      if (m && m[5] > 0.95 && m[13] < cam - 0.8) this.floor = Math.min(this.floor ?? Infinity, m[13]);
    }
  }

  private readCentre(frame: XRFrame, ref: XRReferenceSpace): void {
    this.centre = null;
    if (!this.hitSource || this.lost) return;
    const m = frame.getHitTestResults(this.hitSource)[0]?.getPose(ref)?.transform.matrix;
    if (m && m[5] > 0.95) this.centre = new THREE.Vector3(m[12], m[13], m[14]);
  }

  /** Kiinnittää matriisin oikeaan maailmaan. Kun puhelin tarkentaa paikannustaan, matriisi seuraa mukana. */
  pin(m: THREE.Matrix4): void {
    this.pinWanted = m;
    this.anchor?.delete();
    this.anchor = null;
    this.anchorAsked = false;
  }
  private followPin(frame: XRFrame, ref: XRReferenceSpace): void {
    const m = this.pinWanted;
    if (!m || this.lost) return;
    if (this.anchor) {
      const pose = frame.trackedAnchors?.has(this.anchor) !== false && frame.getPose(this.anchor.anchorSpace, ref);
      if (pose) m.fromArray(pose.transform.matrix);
      return;
    }
    if (this.anchorAsked || !frame.createAnchor) return;
    this.anchorAsked = true;
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    m.decompose(p, q, new THREE.Vector3());
    try {
      frame
        .createAnchor(new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w }), ref)
        ?.then((a) => (this.anchor = a))
        .catch(() => {});
    } catch {
      /* ankkuri on vain vakautta varten, peli toimii ilmankin */
    }
  }

  /** Syvyyskuvasta luetaan näyte kahdeksan kertaa sekunnissa; seinälinjat lasketaan harvemmin. */
  private readDepth(frame: XRFrame, pose: XRViewerPose, dt: number): void {
    this.depthT -= dt;
    this.wallsT -= dt;
    if (this.depthT > 0) return;
    this.depthT = 0.12;
    try {
      const v = pose.views[0];
      const info = frame.getDepthInformation?.(v);
      if (!info) return;
      this.depth ??= new DepthWalls();
      this.depth.add(sampleDepth((x, y) => info.getDepthInMeters(x, y), v.projectionMatrix, v.transform.matrix));
    } catch {
      this.depthT = Infinity; // puhelin ei anna syvyyskuvaa tässä istunnossa
      return;
    }
    if (this.wallsT > 0 || this.floor === null) return;
    this.wallsT = 0.5;
    this.depthSegs = this.depth.walls(this.floor);
  }

  planes(): SeenPlane[] {
    return this.seen;
  }
  walls(): WallSeg[] {
    return [...wallsOf(this.seen), ...this.depthSegs];
  }
  scanDone(): void {
    this.scanning = false;
    this.seen = [];
    try {
      this.session.pauseDepthSensing?.();
    } catch {
      /* syvyyskuvaa ei ollut käytössä */
    }
  }
  floorY(): number | null {
    return this.floor;
  }
  recenter(x: number, y: number, z: number): void {
    const xr = this.renderer.xr;
    const ref = xr.getReferenceSpace();
    if (!ref) return;
    xr.setReferenceSpace(ref.getOffsetReferenceSpace(new XRRigidTransform({ x, y, z })));
    if (this.floor !== null) this.floor -= y;
  }
  step(): void {}

  async dispose(): Promise<void> {
    this.onFrame = this.onClosed = this.onSelect = null;
    this.renderer.setAnimationLoop(null);
    this.hitSource?.cancel();
    this.glasses.dispose();
    // Istunnon sulkeutumista ei jäädä odottamaan loputtomiin, ettei peli jumiudu.
    if (!this.ended) await timeout(this.session.end(), 1500, 'Sulkeminen').catch(() => {});
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

const FULL = new THREE.Vector2(1, 1);
const EYE_M = 1.5;

/** Varatila ilman WebXR:ää: kamerakuva ja asentoanturi. Pelaaja seisoo paikallaan ja kääntyilee. */
export class GyroView implements RoomView {
  readonly kind = 'gyro';
  readonly lost = false;
  readonly depth = null;
  onSelect: (() => void) | null = null;
  onFrame: ((dt: number) => void) | null = null;
  onClosed: (() => void) | null = null;
  split = false;
  private readonly glasses = new Glasses();
  private readonly photo: CameraFeed;
  private readonly view: CameraView;
  private readonly eye = new THREE.Vector3(0, EYE_M, 0);
  private yaw = 0;
  private pitch = 0;
  private closed = false;
  private wake: { release(): Promise<void> } | null = null;
  private readonly cleanup: (() => void)[] = [];

  /** sharp: tarkempi kamerakuva (1080p) kaukaisten kohteiden tunnistamiseen. */
  constructor(private readonly orientation: OrientationTracker, sharp = false) {
    this.view = new CameraView(orientation, { far: 400, maxPixelRatio: 1.75, sharp });
    const texture = new THREE.VideoTexture(this.view.video);
    texture.colorSpace = THREE.NoColorSpace;
    this.photo = { texture, crop: new THREE.Vector2(1, 1) };
  }
  get scene(): THREE.Scene {
    return this.view.scene;
  }
  get camera(): THREE.PerspectiveCamera {
    return this.view.camera;
  }
  get renderer(): THREE.WebGLRenderer {
    return this.view.renderer;
  }
  /** Kamerakuvan koko pisteinä. */
  get videoSize(): { w: number; h: number } {
    return { w: this.view.video.videoWidth, h: this.view.video.videoHeight };
  }
  get hasCamera(): boolean {
    return !this.view.video.classList.contains('no-camera');
  }

  async start(): Promise<void> {
    await this.view.start();
    this.bindPointer();
    // Näytön hereillä pitoa ei jäädä odottamaan: peli toimii ilmankin.
    const wl = (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock;
    void wl
      ?.request('screen')
      .then((w) => (this.closed ? w.release() : void (this.wake = w)))
      .catch(() => {});
    if (new URLSearchParams(location.search).has('manual')) return;
    let last = performance.now();
    this.renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      this.step(dt);
    });
  }

  step(dt: number): void {
    if (this.orientation.hasOrientation) this.view.updateOrientation(dt, 0.14, 0.4);
    else this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    this.camera.position.copy(this.eye);
    this.camera.updateMatrixWorld(true);
    publishCamera(this.camera, this.renderer.domElement.height);
    this.onFrame?.(dt);
    if (this.split) this.glasses.render(this.renderer, this.scene, this.camera, this.feed(), publishCamera);
    else this.renderer.render(this.scene, this.camera);
  }

  feed(): CameraFeed | null {
    const v = this.view.video;
    if (!this.hasCamera || !v.videoWidth) return null;
    // Sama rajaus kuin videon object-fit: cover.
    const k = v.videoWidth / v.videoHeight / this.camera.aspect;
    this.photo.crop.set(k > 1 ? 1 / k : 1, k > 1 ? 1 : k);
    this.photo.rows = v.videoHeight * this.photo.crop.y;
    return this.photo;
  }

  planes(): SeenPlane[] {
    return [];
  }
  walls(): WallSeg[] {
    return [];
  }
  scanDone(): void {}
  floorY(): number {
    return EYE_M - this.eye.y;
  }
  recenter(x: number, y: number, z: number): void {
    this.eye.sub(new THREE.Vector3(x, y, z));
  }

  /** Napautus = laukaus, veto = katseen kääntö, jos asentoanturia ei ole. */
  private bindPointer(): void {
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f);
      this.cleanup.push(() => window.removeEventListener(t, f));
    };
    let drag: { x: number; y: number; moved: number } | null = null;
    this.renderer.domElement.addEventListener('pointerdown', (e) => (drag = { x: e.clientX, y: e.clientY, moved: 0 }));
    on('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      this.yaw += dx * 0.0045;
      this.pitch = clamp(this.pitch + dy * 0.0045, -1.4, 1.4);
      drag = { x: e.clientX, y: e.clientY, moved: drag.moved + Math.hypot(dx, dy) };
    });
    on('pointerup', () => {
      if (drag && drag.moved < 12) this.onSelect?.();
      drag = null;
    });
    on('pointercancel', () => (drag = null));
  }

  async dispose(): Promise<void> {
    this.onFrame = this.onClosed = this.onSelect = null;
    this.closed = true;
    this.cleanup.forEach((f) => f());
    void this.wake?.release();
    this.glasses.dispose();
    this.photo.texture.dispose();
    await this.view.dispose();
    this.renderer.forceContextLoss();
  }
}

const wallsOf = (planes: SeenPlane[]): WallSeg[] =>
  planes.flatMap((p) => (p.info.kind === 'wall' && p.info.wall.area > 0.15 ? [p.info.wall] : []));
