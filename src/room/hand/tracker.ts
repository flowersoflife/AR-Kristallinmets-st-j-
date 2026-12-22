import * as THREE from 'three';
import type { CameraFeed } from '../feed';
import { FeedPass } from '../feed';
import { SteadyDir, pinching, placeHand } from './gesture';
import type { FromWorker, ToWorker } from './worker';

const LONG_PX = 384;
const LOST_S = 0.45;

let ready: Promise<Worker> | null = null;

/** Lataa käden tunnistuksen (noin 10 Mt). Sama säie kelpaa seuraaviinkin peleihin. */
export function loadHands(): Promise<Worker> {
  ready ??= new Promise<Worker>((res, rej) => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const fail = (why: string) => {
      w.terminate();
      ready = null; // seuraava yritys saa alkaa puhtaalta pöydältä
      rej(new Error(why));
    };
    w.onerror = (e) => fail(e.message || 'Käden tunnistus ei käynnistynyt');
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      if (e.data.kind === 'ready') res(w);
      else if (e.data.kind === 'error') fail(e.data.message);
    };
    w.postMessage({ model: new URL('models/hand_landmarker.task', document.baseURI).href } satisfies ToWorker);
  });
  return ready;
}

/** Seuraa kättä kamerakuvasta ja antaa tähtäyssuunnan ja nipistyksen. */
export class HandTracker {
  /** Käden pisteet pelin koordinaatistossa. */
  readonly joints = Array.from({ length: 21 }, () => new THREE.Vector3());
  readonly steady = new SteadyDir();
  /** Peukalon ja etusormen väli, josta valo lähtee. */
  readonly tip = new THREE.Vector3();
  pinch = false;
  visible = false;
  state: 'loading' | 'on' | 'failed' = 'loading';
  private w: Worker | null = null;
  private pass: FeedPass | null = null;
  private busy = false;
  private pixels: Uint8Array | null = null;
  private lastSeen = -1;
  private lastT = 0;
  private dead = false;
  private readonly projInv = new THREE.Matrix4();
  private readonly world = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();

  constructor() {
    loadHands().then(
      (w) => {
        if (this.dead) return;
        this.w = w;
        this.state = 'on';
        w.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
      },
      (e) => {
        console.warn('Käden tunnistus:', e);
        this.state = 'failed';
      },
    );
  }

  /** Kutsutaan joka ruudulla; uusi kuva lähetetään vasta, kun edellinen on käsitelty. */
  update(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, feed: CameraFeed | null): void {
    const now = performance.now() / 1000;
    if (this.visible && now - this.lastSeen > LOST_S) this.lose();
    if (!this.w || this.busy || !feed) return;
    const p = camera.projectionMatrix.elements;
    const aspect = p[5] / p[0];
    const w = Math.round(aspect >= 1 ? LONG_PX : LONG_PX * aspect);
    const h = Math.round(aspect >= 1 ? LONG_PX / aspect : LONG_PX);
    if (this.pass && (this.pass.target.width !== w || this.pass.target.height !== h)) {
      this.pass.dispose();
      this.pass = null;
    }
    this.pass ??= new FeedPass(w, h);
    if (this.pixels?.byteLength !== w * h * 4) this.pixels = new Uint8Array(w * h * 4);
    this.busy = true;
    // Asento kuvan ottohetkellä: tulos valmistuu vasta parin ruudun päästä.
    this.projInv.copy(camera.projectionMatrix).invert();
    this.world.copy(camera.matrixWorld);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.pass
      .read(renderer, feed, this.pixels)
      .then((px) => {
        if (this.dead || !this.w) return;
        const buf = px.buffer as ArrayBuffer;
        this.w.postMessage({ pixels: buf, w, h, t: performance.now() } satisfies ToWorker, [buf]);
        this.pixels = null;
      })
      .catch((e) => {
        console.warn('Kamerakuvan luku:', e);
        this.state = 'failed';
      });
  }

  private receive(m: FromWorker): void {
    this.busy = false;
    if (this.dead) return;
    if (m.kind === 'error') {
      console.warn('Käden tunnistus:', m.message);
      this.state = 'failed';
      this.w = null;
      return;
    }
    if (m.kind !== 'hand') return;
    this.pixels = new Uint8Array(m.pixels);
    if (!m.points || !m.metric) return;
    const now = performance.now() / 1000;
    placeHand(m.points, m.metric, this.projInv, this.world, this.joints);
    this.tip.copy(this.joints[4]).add(this.joints[8]).multiplyScalar(0.5);
    this.steady.add(this.tip.clone().sub(this.eye).normalize(), Math.min(0.3, now - this.lastT));
    this.pinch = pinching(m.metric, this.pinch);
    this.visible = true;
    this.lastSeen = this.lastT = now;
  }

  private lose(): void {
    this.visible = this.pinch = false;
    this.steady.reset();
  }

  dispose(): void {
    this.dead = true;
    if (this.w) this.w.onmessage = null;
    this.pass?.dispose();
  }
}
