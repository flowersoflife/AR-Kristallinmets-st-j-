import * as THREE from 'three';
import { timeout } from '../../room/view';
import type { Driver } from './stage';

/** Hieman alle täyden tarkkuuden: kamerakuva pysyy terävänä, vain pelin kerros kevenee. */
const XR_SCALE = 0.85;

/** Istunnon pyyntö. Kutsuttava suoraan napin painalluksesta, muuten selain hylkää sen. */
export function requestHomeXr(root: HTMLElement): Promise<XRSession> {
  return navigator.xr!.requestSession('immersive-ar', {
    requiredFeatures: ['dom-overlay'],
    optionalFeatures: ['plane-detection', 'hit-test', 'depth-sensing', 'anchors'],
    depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32', 'unsigned-short'] },
    domOverlay: { root },
  } as XRSessionInit);
}

/** AR-istunto näyttämön alle: paikannus, ankkuri ja piirtotarkkuus. */
export class XrDriver implements Driver {
  readonly kind = 'xr';
  readonly camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.04, 60);
  readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  readonly light = { level: 1, tint: new THREE.Color(1, 1, 1), dir: null };
  readonly rootMatrix = new THREE.Matrix4();
  lost = true;
  onFrame: ((dt: number) => void) | null = null;
  onClosed: (() => void) | null = null;
  /** Puhelin peitti AR-kuvan kokonaan tai näyttää sen taas. */
  onAway: ((gone: boolean) => void) | null = null;
  /** Mittauksen koukku: saa ruudun, kun paikannus toimii. */
  onScan: ((frame: XRFrame, ref: XRReferenceSpace, pose: XRViewerPose, dt: number) => void) | null = null;
  ended = false;
  hitSource: XRHitTestSource | null = null;
  /** Saiko mittaus puhelimelta syvyyskuvan? */
  depth = false;
  private pinned = false;
  private anchor: XRAnchor | null = null;
  private anchorAsked = false;
  private last = 0;
  private slow = 0;
  private scale = 1;
  private firstPose: (() => void) | null = null;

  constructor(readonly session: XRSession) {
    session.addEventListener('end', () => {
      this.ended = true;
      this.renderer.setAnimationLoop(null);
      this.onClosed?.();
    });
    session.addEventListener('visibilitychange', () => this.onAway?.(session.visibilityState === 'hidden'));
  }

  /** Käynnistää piirron ja odottaa, että puhelin on paikantanut itsensä ainakin kerran. */
  async start(): Promise<void> {
    const r = this.renderer;
    r.setClearColor(0, 0);
    r.domElement.className = 'hk-canvas';
    document.body.append(r.domElement);
    r.xr.enabled = true;
    r.xr.setReferenceSpaceType('local');
    r.xr.setFramebufferScaleFactor(XR_SCALE);
    await timeout(r.xr.setSession(this.session), 8000, 'AR-kuvan käynnistys');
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

  get tech(): string {
    return `tarkkuus ${Math.round(XR_SCALE * this.scale * 100)} % · syvyys ${this.depth ? 'kyllä' : 'ei'}`;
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
      this.camera.updateMatrixWorld();
      // Hidas puhelin piirtää pelin kerroksen pienempänä. AR-kamera antaa usein 30 kuvaa sekunnissa, joten sitä ei lasketa hitaudeksi.
      this.slow += ((dt > 0.04 ? 1 : 0) - this.slow) * 0.02;
      if (this.slow > 0.5 && this.scale > 0.65) {
        this.scale -= 0.12;
        this.slow = 0;
      }
      if (this.scale < 1) (pose.views[0] as XRView & { requestViewportScale?(s: number): void }).requestViewportScale?.(this.scale);
    }
    this.follow(frame, ref);
    if (pose && !this.lost) this.onScan?.(frame, ref, pose, dt);
    this.onFrame?.(dt);
  }

  /** Huoneen paikka kiinnitetään ankkurilla, jota puhelin tarkentaa kävellessä. */
  pin(m: THREE.Matrix4): void {
    this.rootMatrix.copy(m);
    this.pinned = true;
    this.anchor?.delete();
    this.anchor = null;
    this.anchorAsked = false;
  }
  private follow(frame: XRFrame, ref: XRReferenceSpace): void {
    if (!this.pinned || this.lost) return;
    if (this.anchor) {
      const pose = frame.trackedAnchors?.has(this.anchor) !== false && frame.getPose(this.anchor.anchorSpace, ref);
      if (pose) this.rootMatrix.fromArray(pose.transform.matrix);
      return;
    }
    if (this.anchorAsked || !frame.createAnchor) return;
    this.anchorAsked = true;
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    this.rootMatrix.decompose(p, q, new THREE.Vector3());
    try {
      frame
        .createAnchor(new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w }), ref)
        ?.then((a) => (this.anchor = a))
        .catch(() => {});
    } catch {
      /* ankkuri on vain vakautta varten, peli toimii ilmankin */
    }
  }

  async dispose(): Promise<void> {
    this.onFrame = this.onClosed = this.onScan = this.onAway = null;
    this.renderer.setAnimationLoop(null);
    this.hitSource?.cancel();
    if (!this.ended) await timeout(this.session.end(), 1500, 'Sulkeminen').catch(() => {});
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
