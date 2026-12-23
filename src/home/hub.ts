import * as THREE from 'three';
import { bursts, Fig } from './engine/fx';
import { Cat, Puppet, Rig } from './engine/puppet';
import type { Paint } from './engine/skin';
import type { Stage } from './engine/stage';
import type { Home, Spot } from './scan/home';
import { Trophies } from './trophies';

/** Kultainen aalto, joka herättää huoneen kalibroinnin jälkeen. */
export function wavePaint(): Paint & { set(at: THREE.Vector3, r: number, k: number): void } {
  const u = { uWaveAt: { value: new THREE.Vector3() }, uWaveR: { value: -1 }, uWaveK: { value: 0 } };
  return {
    uniforms: u,
    glsl: /* glsl */ `uniform vec3 uWaveAt; uniform float uWaveR; uniform float uWaveK;
float hline(float v){ float f = fwidth(v); return smoothstep(0.44 - f, 0.47, abs(fract(v) - 0.5)); }
void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){
  if (uWaveK <= 0.0 || kind > 1.5 && kind < 2.5) return;
  float d = distance(p, uWaveAt) + 0.12 * (n3(p * 3.0) - 0.5);
  float e = d - uWaveR;
  vec3 a = abs(n); vec3 g = p * 5.0;
  float l = a.y > 0.6 ? max(hline(g.x), hline(g.z)) : max(hline(g.y), a.x > a.z ? hline(g.z) : hline(g.x));
  float front = exp(-e * e * 60.0);
  float trail = smoothstep(0.0, -0.05, e) * exp(e * 1.5);
  vec3 c = mix(vec3(1.0, 0.62, 0.18), vec3(0.3, 0.9, 1.0), smoothstep(0.0, -1.2, e));
  add += (c * (front * 0.9 + trail * l * 0.55) + vec3(1.0, 0.9, 0.6) * front * front * 0.5) * uWaveK;
}`,
    set(at, r, k) {
      u.uWaveAt.value.copy(at);
      u.uWaveR.value = r;
      u.uWaveK.value = k;
    },
  };
}

/** Valikon elävä taustamaisema: talot, tontut, kissa ja ansaitut palkinnot huonekalujen päällä. */
export class HubScene {
  /** shy = seisoo palkintohyllyllä ja väistyy katselun ajaksi. */
  private readonly folk: { p: Puppet; at: Spot; t: number; shy: boolean; out: boolean }[] = [];
  private readonly rigs: { r: Rig; t: number; shy: boolean }[] = [];
  private cat: Cat | null = null;
  readonly prizes: Trophies;
  private readonly lamps: { p: THREE.Vector3; c: string }[] = [];
  private t = 0;
  private gone = false;

  constructor(
    private readonly st: Stage,
    home: Home,
    private readonly wave: ReturnType<typeof wavePaint>,
    reveal: boolean,
  ) {
    const tints = ['#d8372b', '#2f7fd6', '#4fa457', '#e8a020', '#8a5bd0'];
    const props = ['talo1', 'kuusi', 'talo2', 'lyhty', 'mylly', 'kuusi2', 'talo3', 'torni1'];
    const list = [...home.surfaces.filter((p) => p.kind !== 'floor'), home.floor].filter((p) => p.r > 0.08);
    let k = 0;
    const base = reveal ? 0.9 : 0;
    this.prizes = new Trophies(st, home);
    const taken = (s: Spot) => this.prizes.list.some((q) => Math.abs(q.at.y - s.y) < 0.05 && Math.hypot(q.at.x - s.x, q.at.z - s.z) < 0.17);
    for (const pl of list) {
      // Ansaittujen palkintojen pinta jää niille, jotta patsaat erottuvat.
      const shy = pl.kind !== 'floor' && this.prizes.list.filter((q) => home.platformAt(q.at.x, q.at.z, q.at.y) === pl).length > 3;
      if (shy && this.prizes.won) continue;
      const spots = home.spots(pl, 0.075, pl.kind === 'floor' ? 5 : 8, 0.12).filter((s) => shy || !taken(s)).slice(0, pl.kind === 'floor' ? 5 : 3);
      spots.forEach((s, i) => {
        const d = Math.hypot(s.x - st.eye.x, s.z - st.eye.z);
        const at = base + d * 0.55;
        if (!this.cat && pl.kind === 'seat' && pl.r > 0.2) {
          this.cat = new Cat(st.toys, 'kissa', 0xffffff, 0.3);
          this.cat.pos.set(s.x, s.y, s.z);
          this.cat.mode = 'sleep';
          this.cat.yaw = this.cat.face = 0.8;
          this.cat.visible = false;
          return;
        }
        if (i % 2 === 0 && this.folk.length < 9) {
          const p = new Puppet(st.toys, k % 2 ? 'tytto' : 'tonttu', tints[k % tints.length], 0.15);
          p.put(s, Math.atan2(st.eye.x - s.x, st.eye.z - s.z));
          p.visible = false;
          this.folk.push({ p, at: s, t: at, shy, out: false });
        } else if (this.rigs.length < 9) {
          const r = new Rig(st.toys, props[k % props.length], tints[(k + 2) % tints.length], 0.17);
          r.pos.set(s.x, s.y, s.z);
          r.yaw = Math.atan2(st.eye.x - s.x, st.eye.z - s.z) + 0.3;
          r.visible = false;
          this.rigs.push({ r, t: at, shy });
          if (this.lamps.length < 4) this.lamps.push({ p: new THREE.Vector3(s.x, s.y + 0.16, s.z), c: k % 3 ? '#ffb35a' : '#7fc8ff' });
        }
        k++;
      });
    }
    if (reveal) st.fx.clear();
    this.reveal = reveal;
  }
  private readonly reveal: boolean;

  update(dt: number): void {
    // Pelin ohjekortti voi olla vielä auki, kun maisema on jo purettu.
    if (this.gone) return;
    const { st } = this;
    this.t += dt;
    const t = this.reveal ? this.t : this.t + 9;
    this.wave.set(st.eye, (t - 0.5) * 1.7, Math.max(0, 1 - Math.max(0, t - 3.2) / 1.2));
    for (const f of this.folk) {
      const k = Math.min(1, (t - f.t) / 0.35);
      if (k <= 0) continue;
      f.p.visible = !(f.shy && this.prizes.viewing);
      if (!f.out) {
        f.out = true;
        if (this.reveal) {
          bursts.sparks(st.fx, { x: f.at.x, y: f.at.y + 0.05, z: f.at.z }, 0.6);
          f.p.play('cheer');
        }
      }
      f.p.size = 0.15 * (k < 1 ? Math.sin(k * 2.2) * 1.15 : 1);
      f.p.face = Math.atan2(st.eye.x - f.at.x, st.eye.z - f.at.z);
      if (!f.p.acting && Math.random() < dt * 0.12) f.p.play(Math.random() < 0.6 ? 'wave' : 'cheer');
      f.p.update(dt);
    }
    for (const { r, t: at, shy } of this.rigs) {
      const k = Math.min(1, (t - at) / 0.35);
      if (k <= 0) continue;
      r.visible = !(shy && this.prizes.viewing);
      r.size = 0.17 * (k < 1 ? Math.sin(k * 2.2) * 1.15 : 1);
      const b = r.joint('blades');
      if (b) b.rot.z = this.t * 1.3;
      r.write();
    }
    if (this.cat) {
      this.cat.visible = t > 2;
      this.cat.update(dt);
    }
    this.prizes.update(dt);
    if (t > 1.6) for (const l of this.lamps) st.lamp(l.p, l.c, 0.8, 0.9 + 0.1 * Math.sin(this.t * 7 + l.p.x * 9));
    // Harva lumisade tuo syvyyttä.
    if (Math.random() < dt * 14) st.fx.burst({ n: 1, at: { x: st.eye.x + st.gaze.x * 1.4 + (Math.random() - 0.5) * 2.4, y: st.eye.y + 0.7, z: st.eye.z + st.gaze.z * 1.4 + (Math.random() - 0.5) * 2.4 }, dir: { x: 0.2, y: -1, z: 0.1 }, speed: 0.22, spread: 0.1, fig: Fig.Flake, color: '#eaf6ff', size: 0.014, life: 5, drag: 0, spin: 1.5, grow: 1, solid: 0.5 });
  }
  dispose(): void {
    if (this.gone) return;
    this.gone = true;
    this.folk.forEach((f) => f.p.remove());
    this.rigs.forEach((x) => x.r.remove());
    this.cat?.remove();
    this.prizes.dispose();
    this.wave.set(this.st.eye, -1, 0);
  }
}
