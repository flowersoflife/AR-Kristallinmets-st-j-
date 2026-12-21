import { type LatLon, fromLocal, toLocal } from '../core/geo';
import type { FixListener, LocationSource } from './source';

/**
 * Simulaatiotila: sijaintia liikutetaan nuolinäppäimillä / WASD:lla tai napauttamalla
 * tutkaa. Lisää GPS:n kaltaista kohinaa, jotta suodatinta voi testata sisällä.
 */
export class SimulatedGps implements LocationSource {
  readonly name = 'Simulaatio';
  private pos = { x: 0, y: 0 };
  private target: { x: number; y: number } | null = null;
  private keys = new Set<string>();
  private timer: number | null = null;
  private listener: FixListener | null = null;

  constructor(
    private readonly origin: LatLon,
    private readonly speedMps = 1.4,
    private readonly noiseM = 3,
  ) {}

  /** Asettaa kävelykohteen (esim. tutkan napautus). */
  walkTo(p: LatLon): void {
    this.target = toLocal(this.origin, p);
  }

  start(listener: FixListener): void {
    this.listener = listener;
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    const stepMs = 500;
    this.timer = window.setInterval(() => this.tick(stepMs / 1000), stepMs);
    this.tick(0);
  }

  stop(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.type === 'keydown') this.keys.add(e.key.toLowerCase());
    else this.keys.delete(e.key.toLowerCase());
  };

  private tick(dt: number): void {
    let dx = 0;
    let dy = 0;
    const k = this.keys;
    if (k.has('arrowup') || k.has('w')) dy += 1;
    if (k.has('arrowdown') || k.has('s')) dy -= 1;
    if (k.has('arrowright') || k.has('d')) dx += 1;
    if (k.has('arrowleft') || k.has('a')) dx -= 1;
    if (dx || dy) {
      this.target = null;
    } else if (this.target) {
      dx = this.target.x - this.pos.x;
      dy = this.target.y - this.pos.y;
      if (Math.hypot(dx, dy) < this.speedMps * dt) {
        this.pos = { ...this.target };
        this.target = null;
        dx = dy = 0;
      }
    }
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      this.pos.x += (dx / len) * this.speedMps * dt;
      this.pos.y += (dy / len) * this.speedMps * dt;
    }
    const noisy = {
      x: this.pos.x + gauss() * this.noiseM,
      y: this.pos.y + gauss() * this.noiseM,
    };
    const ll = fromLocal(this.origin, noisy);
    this.listener?.({ ...ll, accuracy: this.noiseM * 1.5, t: performance.now() });
  }
}

function gauss(): number {
  const u = 1 - Math.random();
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
