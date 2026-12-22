import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { CELL, type Home } from '../scan/home';
import { wallPaint } from './breach';
import { screen } from './fx';
import type { Paint } from './skin';

/** Vartijan katse: lyhdyn keila, jonka oikeat huonekalut katkaisevat. */
export interface Gaze {
  p: THREE.Vector3;
  /** Suunta (rad) kuten hahmoilla: (sin, cos) on (x, z). */
  dir: number;
  range: number;
  /** Puolikas avautumiskulma (rad). */
  half: number;
  /** Lyhdyn voima 0–1. */
  on: number;
  /** 0 = rauhallinen, 1 = hälytys. */
  alert: number;
  /** Ilmassa näkyvän kajon voima; oletus 1. */
  haze?: number;
}
/** Pelin oma näkösuoja, jos huoneessa on vähän huonekaluja. */
export interface Cover {
  x: number;
  z: number;
  r: number;
  h: number;
}

export const MAX_GAZE = 4;
const SEG = 20;
const STEP = CELL * 2;
const uniforms = {
  uSee: { value: null as THREE.DataTexture | null },
  uSeeG: { value: new THREE.Vector4(0, 0, 1, 1) },
  uGA: { value: Array.from({ length: MAX_GAZE }, () => new THREE.Vector4()) },
  uGB: { value: Array.from({ length: MAX_GAZE }, () => new THREE.Vector4()) },
  uGY: { value: new THREE.Vector4() },
};

/** Valokeilat huoneen pinnoille ja rikkoutuvat seinät samassa. */
export const conePaint: Paint = {
  uniforms: { ...wallPaint.uniforms, ...uniforms },
  glsl: /* glsl */ `${wallPaint.glsl.replace('void paint(', 'void wallPart(')}
uniform sampler2D uSee;
uniform vec4 uSeeG;
uniform vec4 uGA[${MAX_GAZE}];
uniform vec4 uGB[${MAX_GAZE}];
uniform vec4 uGY;
void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){
  wallPart(p, n, kind, wuv, add, dark);
  if (kind > 1.5 && kind < 2.5) return;
  vec2 q = p.xz + n.xz * 0.08;
  vec4 m = texture2D(uSee, (q - uSeeG.xy) * uSeeG.zw);
  for (int i = 0; i < ${MAX_GAZE}; i++) {
    vec4 b = uGB[i];
    if (b.z < 0.01) continue;
    vec2 d = q - uGA[i].xy;
    float r = length(d);
    if (r > b.x + 0.04) continue;
    float a = acos(clamp(dot(d, uGA[i].zw) / max(r, 0.001), -1.0, 1.0));
    float ed = (b.y - a) * max(r, 0.05);
    float sh = smoothstep(0.32, 0.68, m[i]);
    float in1 = smoothstep(-0.012, 0.012, ed) * smoothstep(b.x + 0.012, b.x - 0.012, r);
    float up = n.y > 0.5 ? 1.0 : smoothstep(0.95, 0.15, abs(p.y - uGY[i]) / (r + 0.12)) * (0.35 + 0.65 * max(0.0, dot(n.xz, -d / max(r, 0.01))));
    float k = in1 * sh * b.z * up;
    if (k < 0.004) continue;
    vec3 c = mix(vec3(1.0, 0.76, 0.36), vec3(1.0, 0.18, 0.1), b.w);
    float fall = 1.0 - smoothstep(0.0, b.x, r) * 0.55;
    // Lyhty valaisee oikean huoneen näkyviin.
    float d1 = dark * (1.0 - k * (0.5 + 0.42 * fall));
    add += uNight * (d1 - dark);
    dark = d1;
    float wv = 0.5 + 0.5 * sin(r * 26.0 - uClock * (2.6 + 7.0 * b.w));
    float rim = smoothstep(0.034, 0.008, abs(ed)) + smoothstep(0.034, 0.008, abs(b.x - r)) + 0.8 * sh * (1.0 - sh) * 4.0;
    add += c * k * (0.07 + 0.1 * fall + 0.05 * wv + 0.12 * exp(-r * 3.0) + 0.42 * min(1.0, rim) + 0.16 * b.w);
  }
}`,
};

/** Vartijoiden katseet: näkyvyyslaskenta, lattian valokeilat ja valon kajo ilmassa. */
export class Cones {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  covers: Cover[] = [];
  private readonly w: number;
  private readonly d: number;
  private readonly data: Uint8Array;
  private readonly cur: Float32Array;
  private readonly tex: THREE.DataTexture;
  private readonly pos: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  private readonly time = { value: 0 };
  private turn = 0;
  private readonly q = { x: 0, y: 0, z: 0 };

  constructor(
    readonly home: Home,
    readonly gazes: Gaze[],
  ) {
    this.w = Math.ceil(home.nx / 2);
    this.d = Math.ceil(home.nz / 2);
    this.data = new Uint8Array(this.w * this.d * 4).fill(255);
    this.cur = new Float32Array(this.w * this.d * 4).fill(1);
    this.tex = new THREE.DataTexture(this.data, this.w, this.d, THREE.RGBAFormat);
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.needsUpdate = true;
    uniforms.uSee.value = this.tex;
    uniforms.uSeeG.value.set(home.data.x0, home.data.z0, 1 / (this.w * STEP), 1 / (this.d * STEP));
    const g = new THREE.BufferGeometry();
    const n = MAX_GAZE * SEG * 3;
    g.setAttribute('position', (this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute));
    g.setAttribute('aC', (this.col = new THREE.BufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uT: this.time },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
        vertexShader: 'attribute vec4 aC; varying vec4 vC; varying vec3 vP; void main(){ vC = aC; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec4 vC; varying vec3 vP; uniform float uT;
void main(){
  float n = 0.75 + 0.25 * sin(vP.x * 9.0 + uT * 0.7) * sin(vP.z * 11.0 - uT * 0.5);
  gl_FragColor = vec4(vC.rgb * vC.a * vC.a * n, 0.0);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 17;
  }

  /** Onko kahden pisteen väli auki huonekaluista ja pelin omista suojista. */
  open(a: P3, b: P3): boolean {
    for (const c of this.covers) {
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const t = ((c.x - a.x) * dx + (c.z - a.z) * dz) / (dx * dx + dz * dz || 1);
      if (t <= 0 || t >= 1) continue;
      if (Math.hypot(a.x + dx * t - c.x, a.z + dz * t - c.z) < c.r && a.y + (b.y - a.y) * t < c.h) return false;
    }
    return this.home.los(a, b, 0.1);
  }
  /** 0 = ei näe, muuten läheisyys 0,05–1. */
  sees(g: Gaze, p: P3): number {
    if (g.on < 0.5) return 0;
    const [dx, dz] = [p.x - g.p.x, p.z - g.p.z];
    const r = Math.hypot(dx, dz);
    if (r > g.range) return 0;
    if (r > 0.12 && Math.acos(Math.max(-1, Math.min(1, (dx * Math.sin(g.dir) + dz * Math.cos(g.dir)) / r))) > g.half) return 0;
    return this.open(g.p, p) ? Math.max(0.05, 1 - r / g.range) : 0;
  }

  /** y = puhelimen korkeus: varjot kasvavat, kun pelaaja kyykistyy. */
  update(t: number, y: number): void {
    this.time.value = t;
    const { gazes } = this;
    for (let i = 0; i < MAX_GAZE; i++) {
      const g = gazes[i];
      if (!g || g.on < 0.01) {
        uniforms.uGB.value[i].set(0, 0, 0, 0);
        continue;
      }
      uniforms.uGA.value[i].set(g.p.x, g.p.z, Math.sin(g.dir), Math.cos(g.dir));
      uniforms.uGB.value[i].set(g.range, g.half, g.on, g.alert);
      uniforms.uGY.value.setComponent(i, g.p.y);
    }
    if (gazes.length) {
      this.turn = (this.turn + 1) % gazes.length;
      if (gazes[this.turn].on > 0.01) this.scan(this.turn, y);
    }
    this.fan();
  }
  /** Yhden katseen näkyvyyskartta kymmenen sentin ruuduissa. */
  private scan(i: number, y: number): void {
    const g = this.gazes[i];
    const { x0, z0 } = this.home.data;
    const { q } = this;
    q.y = y;
    const [s, c] = [Math.sin(g.dir), Math.cos(g.dir)];
    const lim = Math.cos(Math.min(3.1, g.half + 0.16));
    const R = g.range + 0.1;
    const a0 = Math.max(0, Math.floor((g.p.x - R - x0) / STEP));
    const a1 = Math.min(this.w - 1, Math.ceil((g.p.x + R - x0) / STEP));
    const b0 = Math.max(0, Math.floor((g.p.z - R - z0) / STEP));
    const b1 = Math.min(this.d - 1, Math.ceil((g.p.z + R - z0) / STEP));
    for (let b = b0; b <= b1; b++)
      for (let a = a0; a <= a1; a++) {
        q.x = x0 + (a + 0.5) * STEP;
        q.z = z0 + (b + 0.5) * STEP;
        const [dx, dz] = [q.x - g.p.x, q.z - g.p.z];
        const r = Math.hypot(dx, dz);
        if (r > R || (r > 0.2 && (dx * s + dz * c) / r < lim)) continue;
        const k = (a + b * this.w) * 4 + i;
        const v = r < 0.2 || this.open(g.p, q) ? 1 : 0;
        this.cur[k] += (v - this.cur[k]) * 0.6;
        this.data[k] = this.cur[k] * 255;
      }
    this.tex.needsUpdate = true;
  }
  /** Lyhdyn kajo ilmassa: viuhka, joka pysähtyy huonekaluihin. */
  private fan(): void {
    let n = 0;
    const c = new THREE.Color();
    const d = { x: 0, y: 0, z: 0 };
    for (const g of this.gazes.slice(0, MAX_GAZE)) {
      if (g.on < 0.02) continue;
      const haze = g.haze ?? 1;
      screen(new THREE.Color('#ffc46a').lerp(new THREE.Color('#ff3a20'), g.alert), c);
      let px = 0;
      let py = 0;
      let pz = 0;
      let pa = 0;
      for (let k = 0; k <= SEG; k++) {
        const a = g.dir - g.half + (2 * g.half * k) / SEG;
        const fall = -g.p.y / g.range;
        const l = Math.hypot(1, fall);
        d.x = Math.sin(a) / l;
        d.y = (fall * 0.92) / l;
        d.z = Math.cos(a) / l;
        const hit = this.home.cast(g.p, d, g.range * l);
        const t = hit ? hit.dist : g.range * l;
        const x = g.p.x + d.x * t;
        const y = g.p.y + d.y * t;
        const z = g.p.z + d.z * t;
        const e = 0.62 * (1 - t / (g.range * l)) * g.on * haze;
        if (k) {
          this.pos.setXYZ(n, g.p.x, g.p.y, g.p.z);
          this.col.setXYZW(n++, c.r, c.g, c.b, 0.62 * g.on * haze);
          this.pos.setXYZ(n, px, py, pz);
          this.col.setXYZW(n++, c.r, c.g, c.b, pa);
          this.pos.setXYZ(n, x, y, z);
          this.col.setXYZW(n++, c.r, c.g, c.b, e);
        }
        [px, py, pz, pa] = [x, y, z, e];
      }
    }
    this.mesh.geometry.setDrawRange(0, n);
    this.pos.needsUpdate = this.col.needsUpdate = true;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.tex.dispose();
    for (const b of uniforms.uGB.value) b.set(0, 0, 0, 0);
  }
}
