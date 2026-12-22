import * as THREE from 'three';
import { type CameraFeed, FeedPass } from '../../room/feed';
import { type Crop, type Dir, type Seen, Tracker, lookOf } from '../aim';
import type { Box, FromWorker, ToWorker } from './worker';

const SIZE = 320;
let ready: Promise<Worker> | null = null;

/** Lataa ihmisten tunnistuksen (noin 5 Mt ja MediaPipe). Sama säie kelpaa seuraaviinkin peleihin. */
export function loadFinder(): Promise<Worker> {
  ready ??= new Promise<Worker>((res, rej) => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const fail = (why: string) => {
      w.terminate();
      ready = null; // seuraava yritys saa alkaa puhtaalta pöydältä
      rej(new Error(why));
    };
    w.onerror = (e) => fail(e.message || 'Ihmisten tunnistus ei käynnistynyt');
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      if (e.data.kind === 'ready') res(w);
      else if (e.data.kind === 'error') fail(e.data.message);
    };
    w.postMessage({ model: new URL('models/person_detector.tflite', document.baseURI).href } satisfies ToWorker);
  });
  return ready;
}

export const dirOf = (v: THREE.Vector3): Dir => ({ az: Math.atan2(v.x, -v.z), el: Math.asin(Math.max(-1, Math.min(1, v.y))) });
export const vecOf = (d: Dir, out = new THREE.Vector3()): THREE.Vector3 =>
  out.set(Math.sin(d.az) * Math.cos(d.el), Math.sin(d.el), -Math.cos(d.az) * Math.cos(d.el));

/** Kuvassa näkyvät ihmiset maailman suuntina, päivittyy noin kymmenen kertaa sekunnissa. */
export class PeopleFinder {
  readonly tracker = new Tracker();
  state: 'loading' | 'on' | 'failed' = 'loading';
  /** Viimeisimmän tunnistuksen kesto (ms) ja tahti (kertaa sekunnissa). */
  ms = 0;
  rate = 0;
  /** Kutsutaan jokaisen tutkitun kuvan jälkeen; t = kuvan ottohetki sekunteina. */
  onResult: ((t: number) => void) | null = null;
  private w: Worker | null = null;
  private pass: FeedPass | null = null;
  private busy = false;
  private dead = false;
  private pixels: Uint8Array | null = null;
  private sent = { t: 0, crop: { x: 0, y: 0, hx: 1, hy: 1 } as Crop };
  private lastDone = 0;
  private readonly projInv = new THREE.Matrix4();
  private readonly viewProj = new THREE.Matrix4();
  private readonly world = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();

  constructor() {
    loadFinder().then(
      (w) => {
        if (this.dead) return;
        this.w = w;
        this.state = 'on';
        w.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
      },
      (e) => this.fail(e),
    );
  }

  private fail(e: unknown): void {
    console.warn('Ihmisten tunnistus:', e);
    this.state = 'failed';
  }

  get idle(): boolean {
    return !!this.w && !this.busy;
  }

  /** Lähettää kuvan tutkittavaksi, kun edellinen on valmis. Kameran asento otetaan talteen samalla hetkellä. */
  look(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, feed: CameraFeed, crop: Crop): void {
    if (!this.idle) return;
    this.pass ??= new FeedPass(SIZE, SIZE);
    this.pixels ??= new Uint8Array(SIZE * SIZE * 4);
    this.busy = true;
    this.sent = { t: performance.now() / 1000, crop };
    this.projInv.copy(camera.projectionMatrix).invert();
    this.world.extractRotation(camera.matrixWorld);
    this.viewProj.copy(this.world).invert().premultiply(camera.projectionMatrix);
    this.pass.read(renderer, feed, this.pixels, crop).then(
      (px) => {
        if (this.dead || !this.w) return;
        const buf = px.buffer as ArrayBuffer;
        this.pixels = null;
        this.w.postMessage({ pixels: buf, w: SIZE, h: SIZE, t: this.sent.t } satisfies ToWorker, [buf]);
      },
      (e) => this.fail(e),
    );
  }

  private receive(m: FromWorker): void {
    this.busy = false;
    if (this.dead) return;
    if (m.kind === 'error') {
      this.w = null;
      return this.fail(m.message);
    }
    if (m.kind !== 'people') return;
    const px = new Uint8Array(m.pixels);
    this.pixels = px;
    const now = performance.now() / 1000;
    this.ms += (m.ms - this.ms) * (this.ms ? 0.2 : 1);
    if (this.lastDone) this.rate += (1 / Math.max(0.01, now - this.lastDone) - this.rate) * 0.1;
    this.lastDone = now;
    const { t, crop } = this.sent;
    this.tracker.update(t, m.boxes.map((b) => this.place(b, crop, px)), (d) => this.inside(d, crop));
    this.onResult?.(t);
  }

  /** Kehyksen reunat maailman suuntina sillä asennolla, joka puhelimella oli kuvaa otettaessa. */
  private place(b: Box, c: Crop, px: Uint8Array): Seen {
    const dir = (u: number, v: number) => {
      this.v.set(c.x + (u / SIZE - 0.5) * 2 * c.hx, c.y - (v / SIZE - 0.5) * 2 * c.hy, 0.5);
      return this.v.applyMatrix4(this.projInv).applyMatrix4(this.world).normalize().clone();
    };
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const mid = dir(cx, cy);
    const edge = SIZE * 0.012;
    return {
      ...dirOf(mid),
      hw: mid.angleTo(dir(b.x + b.w, cy)),
      hh: mid.angleTo(dir(cx, b.y)),
      score: b.score,
      cut: b.y < edge || b.y + b.h > SIZE - edge,
      look: lookOf(px, SIZE, SIZE, [b.x, b.y, b.w, b.h]),
    };
  }

  private inside(d: Dir, c: Crop): boolean {
    vecOf(d, this.v).applyMatrix4(this.viewProj);
    return this.v.z < 1 && Math.abs(this.v.x - c.x) < c.hx * 0.8 && Math.abs(this.v.y - c.y) < c.hy * 0.8;
  }

  dispose(): void {
    this.dead = true;
    if (this.w) this.w.onmessage = null;
    this.pass?.dispose();
  }
}
