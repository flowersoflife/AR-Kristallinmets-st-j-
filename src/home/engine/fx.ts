import * as THREE from 'three';
import type { P3 } from '../../room/geom';

/** Tehostekuvion laji varjostimessa. */
export const enum Fig {
  Glow,
  Star,
  Ring,
  Bar,
  Flake,
  Puff,
  Petal,
  Beam,
  Wave,
  Heart,
  Chevron,
  Chip,
  Rune,
}

const MAX = 3000;
const STRIDE = 20;

export interface Burst {
  n: number;
  at: P3;
  /** Suunta ja hajonta (m/s). */
  dir?: P3;
  speed?: number;
  spread?: number;
  fig?: Fig;
  color: THREE.ColorRepresentation;
  color2?: THREE.ColorRepresentation;
  size?: number;
  grow?: number;
  life?: number;
  gravity?: number;
  drag?: number;
  /** 0 = pelkkää valoa, 1 = peittävä. */
  solid?: number;
  /** Lähtöalueen säde. */
  area?: number;
  spin?: number;
  /** Pinta, johon hiukkaset pysähtyvät. */
  floor?: number;
  delay?: number;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  life: number;
  size: number;
  grow: number;
  rot: number;
  spin: number;
  g: number;
  drag: number;
  solid: number;
  fig: Fig;
  r0: number;
  g0: number;
  b0: number;
  r1: number;
  g1: number;
  b1: number;
  floor: number;
}

const c0 = new THREE.Color();
const c1 = new THREE.Color();
/** Väri sellaisena kuin se näkyy ruudulla (varjostin ei muunna värejä). */
export const screen = (c: THREE.ColorRepresentation, out = c0): THREE.Color => out.set(c).convertLinearToSRGB();

/** Kaikki läpinäkyvät tehosteet yhdessä piirtokutsussa: hiukkaset, renkaat, palkit, säteet ja merkit. */
export class Fx {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly buf = new Float32Array(MAX * STRIDE);
  private readonly ib = new THREE.InstancedInterleavedBuffer(this.buf, STRIDE);
  private n = 0;
  private readonly parts: Particle[] = [];
  private readonly time = { value: 0 };
  /** Kertoo hiukkasten määrän; hitaalla laitteella pienempi. */
  density = 1;

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.ib.setUsage(THREE.DynamicDrawUsage);
    ['iA', 'iB', 'iC', 'iD', 'iE'].forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(this.ib, 4, i * 4)));
    g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({
      uniforms: { uT: this.time },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */ `
attribute vec4 iA, iB, iC, iD, iE;
varying vec2 vQ; varying vec4 vC; varying vec4 vE; varying float vM; varying float vAsp; varying float vNear;
void main(){
  vQ = position.xy; vC = iD; vE = iE; vM = mod(iA.w, 100.0);
  vec3 p;
  if (iA.w < 100.0) {
    // Kameraan päin kääntyvä kuvio: iB.x = kierto, iB.w ja iC.w = koko.
    vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec2 q = position.xy * vec2(iB.w, iC.w);
    float c = cos(iB.x), s = sin(iB.x);
    q = vec2(q.x*c - q.y*s, q.x*s + q.y*c);
    p = (modelMatrix * vec4(iA.xyz, 1.0)).xyz + r*q.x + u*q.y;
  } else if (iA.w < 200.0) {
    p = (modelMatrix * vec4(iA.xyz + iB.xyz * position.x * iB.w + iC.xyz * position.y * iC.w, 1.0)).xyz;
  } else {
    // Säde: iC on pituussuunta, leveys kääntyy kameraan päin.
    vM = mod(iA.w, 100.0);
    vec3 a = (modelMatrix * vec4(iA.xyz, 1.0)).xyz;
    vec3 d = mat3(modelMatrix) * iC.xyz;
    vec3 side = normalize(cross(d, cameraPosition - a) + 1e-6);
    p = a + d * position.y * iC.w + side * position.x * iB.w;
  }
  vAsp = iC.w / max(iB.w, 1e-5);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vNear = smoothstep(0.12, 0.35, -mv.z);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vQ; varying vec4 vC; varying vec4 vE; varying float vM; varying float vAsp; varying float vNear;
uniform float uT;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec2 q = vQ; float r = length(q); float a = 0.0; vec3 c = vC.rgb; float solid = vC.a;
  int m = int(vM + 0.5);
  if (m == 0) a = exp(-r*r*4.5) * smoothstep(1.0, 0.7, r);
  else if (m == 1) { float s = max(0.0, 1.0 - r); vec2 k = abs(q); a = s*s*(0.4 + 0.025/(k.x*k.y + 0.012)); a = min(a, 1.6); }
  else if (m == 2) {
    // Rengas: vE = (paksuus, katkoviivat, pyöriminen, täytön voima)
    float w = vE.x; float fw = fwidth(r) * 1.2;
    float e = smoothstep(1.0 + fw, 1.0 - fw, r) * smoothstep(1.0 - w - fw, 1.0 - w + fw, r);
    float ang = atan(q.y, q.x) / 6.2831853 + vE.z;
    if (vE.y > 0.5) { float d = abs(fract(ang * vE.y) - 0.5); e *= smoothstep(0.33, 0.27, d); }
    a = e + vE.w * smoothstep(1.0, 1.0 - fw, r) * (0.45 + 0.55 * r * r);
  } else if (m == 3) {
    // Palkki: vE.x = täyttö, vE.y = kehyksen väri
    vec2 b = vec2(1.0, 1.0) - abs(q); b.x *= 1.0 / max(vAsp, 1e-3);
    float rad = 0.9; vec2 k = max(vec2(rad) - b, 0.0); float d = length(k) - rad;
    float fw = fwidth(d); float body = smoothstep(fw, -fw, d); float inn = smoothstep(fw, -fw, d + 0.3);
    float fill = step(q.x * 0.5 + 0.5, vE.x);
    vec3 col = mix(vec3(0.13, 0.08, 0.12), mix(vec3(0.3, 0.22, 0.27), c * (0.85 + 0.3 * step(0.1, q.y)), fill), inn);
    gl_FragColor = vec4(col, 1.0) * body * vE.w * vNear; return;
  } else if (m == 4) {
    float an = atan(q.y, q.x); float k = 6.2831853 / 6.0; an = abs(mod(an + k*0.5, k) - k*0.5); vec2 p = r * vec2(cos(an), sin(an));
    float l = smoothstep(0.075, 0.03, p.y) * step(p.x, 0.95);
    float b1 = smoothstep(0.06, 0.02, abs(p.y - (p.x - 0.42) * 1.1)) * step(0.42, p.x) * step(p.x, 0.68);
    float b2 = smoothstep(0.06, 0.02, abs(p.y - (p.x - 0.68) * 1.1)) * step(0.68, p.x) * step(p.x, 0.84);
    a = max(l, max(b1, b2)) + 0.25 * exp(-r*r*5.0);
  } else if (m == 5) {
    float n = n2(q * 1.7 + vE.xy * 9.0) * 0.65 + n2(q * 4.1 + vE.yx * 7.0) * 0.35;
    a = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.9);
    c *= 0.82 + 0.3 * n + 0.12 * q.y;
  } else if (m == 6) { float w = 0.42 * sqrt(max(0.0, 1.0 - q.y*q.y)) * (1.0 - 0.35*q.y); a = smoothstep(w, w - 0.12, abs(q.x)); c *= 0.8 + 0.35 * (q.y*0.5+0.5); }
  else if (m == 7) {
    // Säde: vE = (virtaus, katkot, ydin, välke)
    float x = abs(q.x); float core = exp(-x*x*(28.0 + 40.0*vE.z)); float halo = exp(-x*x*5.0) * 0.4;
    float y = q.y * vAsp * 0.5;
    float fl = 0.75 + 0.25 * sin(y * 1.9 - uT * vE.x * 9.0) + 0.15 * sin(y * 4.7 - uT * vE.x * 15.0);
    if (vE.y > 0.5) fl *= smoothstep(0.35, 0.2, abs(fract(y * 0.22 - uT * vE.x) - 0.5));
    a = (core + halo) * fl; a *= smoothstep(1.0, 1.0 - min(0.4, 1.6 / max(vAsp, 1.0)), abs(q.y));
    c = mix(c, vec3(1.0), core * 0.65 * vE.z);
  } else if (m == 8) { float w = vE.x; a = smoothstep(1.0, 0.94, r) * smoothstep(1.0 - w, 1.0, r); }
  else if (m == 9) { vec2 p = q * 1.15; p.y = -p.y * 1.05 - 0.12; p.x = abs(p.x); float d = length(p - vec2(0.38, -0.3)) - 0.44; float e = max(p.x * 0.75 + p.y * 0.66 - 0.6, -p.y - 0.15); d = min(d, max(e, -p.y - 0.12)); a = smoothstep(0.04, -0.04, d); c *= 0.9 + 0.3 * smoothstep(0.35, 0.0, length(q - vec2(-0.35, 0.35))); }
  else if (m == 10) { float d = abs(q.y - 0.5 + abs(q.x) * 0.9); a = smoothstep(0.26, 0.18, d) * step(abs(q.x), 0.85); }
  else if (m == 11) { vec2 k = abs(q); a = step(max(k.x * (1.0 + 0.4 * vE.x), k.y * (1.0 + 0.5 * vE.y)), 0.8); c *= 0.75 + 0.35 * q.y; }
  else {
    // Riimukehä
    float fw = fwidth(r) * 1.3; float t = uT * 0.35 + vE.z;
    float e = smoothstep(fw, 0.0, abs(r - 0.95) - 0.018) + smoothstep(fw, 0.0, abs(r - 0.72) - 0.012);
    float an = atan(q.y, q.x) / 6.2831853; float s = fract(an * 12.0 + t); float id = floor(an * 12.0 + t);
    vec2 g = vec2(s - 0.5, (r - 0.835) * 6.0); float rn = h2(vec2(mod(id, 12.0), 3.0));
    float gl = smoothstep(0.09, 0.03, abs(abs(g.x) - 0.16 * rn)) * step(abs(g.y), 0.42) + smoothstep(0.1, 0.04, abs(g.y - (rn - 0.5) * 0.6)) * step(abs(g.x), 0.24);
    float tri = smoothstep(fw * 1.5, 0.0, abs(max(abs(q.x * cos(t) + q.y * sin(t)) * 0.866 + (q.y * cos(t) - q.x * sin(t)) * 0.5, -(q.y * cos(t) - q.x * sin(t))) - 0.36) - 0.01);
    a = e + min(gl, 1.0) * 0.9 + tri * 0.8 * step(r, 0.72) + vE.w * exp(-r*r*3.0) * smoothstep(1.0, 0.8, r);
  }
  a *= vE.w > 0.0 && (m == 0 || m == 1 || m == 4 || m == 5 || m == 6 || m == 9 || m == 11 || m == 8 || m == 7 || m == 10) ? vE.w : 1.0;
  a *= vNear;
  gl_FragColor = vec4(c * a, clamp(a * solid, 0.0, 1.0));
}`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  /** Ruudun alussa: tyhjentää edellisen ruudun merkit. */
  begin(t: number): void {
    this.n = 0;
    this.time.value = t;
  }
  private put(x: number, y: number, z: number, mode: number, bx: number, by: number, bz: number, w: number, cx: number, cy: number, cz: number, h: number, r: number, g: number, b: number, solid: number, e0 = 0, e1 = 0, e2 = 0, e3 = 1): void {
    if (this.n >= MAX) return;
    const o = this.n++ * STRIDE;
    const f = this.buf;
    f[o] = x;
    f[o + 1] = y;
    f[o + 2] = z;
    f[o + 3] = mode;
    f[o + 4] = bx;
    f[o + 5] = by;
    f[o + 6] = bz;
    f[o + 7] = w;
    f[o + 8] = cx;
    f[o + 9] = cy;
    f[o + 10] = cz;
    f[o + 11] = h;
    f[o + 12] = r;
    f[o + 13] = g;
    f[o + 14] = b;
    f[o + 15] = solid;
    f[o + 16] = e0;
    f[o + 17] = e1;
    f[o + 18] = e2;
    f[o + 19] = e3;
  }

  /** Kameraan päin kääntyvä kuvio tälle ruudulle. */
  mark(fig: Fig, p: P3, size: number, c: THREE.ColorRepresentation, alpha = 1, solid = 0, rot = 0): void {
    const k = screen(c);
    this.put(p.x, p.y, p.z, fig, rot, 0, 0, size, 0, 0, 0, size, k.r, k.g, k.b, solid, 0.3, 0.7, 0, alpha);
  }
  /** Rengas vaakapinnalla. */
  ring(p: P3, r: number, c: THREE.ColorRepresentation, o: { width?: number; dash?: number; spin?: number; fill?: number; solid?: number; alpha?: number } = {}): void {
    const k = screen(c);
    const a = o.alpha ?? 1;
    this.put(p.x, p.y + 0.006, p.z, 100 + Fig.Ring, 1, 0, 0, r, 0, 0, 1, r, k.r * a, k.g * a, k.b * a, o.solid ?? 0.25, o.width ?? 0.1, o.dash ?? 0, (o.spin ?? 0) * this.time.value, o.fill ?? 0);
  }
  rune(p: P3, r: number, c: THREE.ColorRepresentation, alpha = 1, spin = 0, normal?: P3): void {
    const k = screen(c);
    if (normal && Math.abs(normal.y) < 0.5) this.put(p.x + normal.x * 0.01, p.y, p.z + normal.z * 0.01, 100 + Fig.Rune, -normal.z, 0, normal.x, r, 0, 1, 0, r, k.r * alpha, k.g * alpha, k.b * alpha, 0, 0, 0, spin, 0.35);
    else this.put(p.x, p.y + 0.008, p.z, 100 + Fig.Rune, 1, 0, 0, r, 0, 0, 1, r, k.r * alpha, k.g * alpha, k.b * alpha, 0, 0, 0, spin, 0.35);
  }
  /** Laajeneva aaltorengas vaakapinnalla (kutsutaan joka ruudussa) tai annetulla normaalilla. */
  wave(p: P3, r: number, c: THREE.ColorRepresentation, alpha: number, width = 0.35): void {
    const k = screen(c);
    this.put(p.x, p.y + 0.01, p.z, 100 + Fig.Wave, 1, 0, 0, r, 0, 0, 1, r, k.r, k.g, k.b, 0.1, width, 0, 0, alpha);
  }
  bar(p: P3, w: number, frac: number, c: THREE.ColorRepresentation, h = 0.0085): void {
    const k = screen(c);
    this.put(p.x, p.y, p.z, Fig.Bar, 0, 0, 0, w / 2, 0, 0, 0, h, k.r, k.g, k.b, 1, Math.max(0, Math.min(1, frac)), 0, 0, 1);
  }
  /** Valonsäde kahden pisteen välillä. */
  beam(a: P3, b: P3, w: number, c: THREE.ColorRepresentation, o: { flow?: number; dash?: boolean; core?: number; alpha?: number; solid?: number } = {}): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dy, dz) || 1e-6;
    const k = screen(c);
    this.put((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, 200 + Fig.Beam, 0, 0, 0, w, dx / l, dy / l, dz / l, l / 2, k.r, k.g, k.b, o.solid ?? 0, o.flow ?? 0.5, o.dash ? 1 : 0, o.core ?? 1, o.alpha ?? 1);
  }
  /** Nuoli vaakapinnalla suuntaan (dx, dz). */
  chevron(p: P3, dx: number, dz: number, size: number, c: THREE.ColorRepresentation, alpha = 1): void {
    const k = screen(c);
    this.put(p.x, p.y + 0.008, p.z, 100 + Fig.Chevron, dz, 0, -dx, size, dx, 0, dz, size, k.r, k.g, k.b, 0.3, 0, 0, 0, alpha);
  }

  /** Hiukkaspurkaus. */
  burst(b: Burst): void {
    const n = Math.max(1, Math.round(b.n * this.density));
    screen(b.color, c0);
    screen(b.color2 ?? b.color, c1);
    const sp = b.spread ?? 0.4;
    const area = b.area ?? 0;
    for (let i = 0; i < n; i++) {
      if (this.parts.length > MAX * 0.7) return;
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const k = (0.35 + 0.65 * Math.random()) * sp;
      const v = b.speed ?? 0;
      const e = 0.75 + 0.5 * Math.random();
      this.parts.push({
        x: b.at.x + s * Math.cos(th) * area * Math.random(),
        y: b.at.y + u * area * Math.random() * 0.6,
        z: b.at.z + s * Math.sin(th) * area * Math.random(),
        vx: (b.dir?.x ?? 0) * v * e + s * Math.cos(th) * k,
        vy: (b.dir?.y ?? 0) * v * e + u * k,
        vz: (b.dir?.z ?? 0) * v * e + s * Math.sin(th) * k,
        t: -(b.delay ?? 0) * Math.random(),
        life: (b.life ?? 0.7) * (0.7 + 0.6 * Math.random()),
        size: (b.size ?? 0.02) * (0.65 + 0.7 * Math.random()),
        grow: b.grow ?? 0.3,
        rot: Math.random() * 6.28,
        spin: (b.spin ?? 0) * (Math.random() * 2 - 1),
        g: b.gravity ?? 0,
        drag: b.drag ?? 1.5,
        solid: b.solid ?? 0,
        fig: b.fig ?? Fig.Glow,
        r0: c0.r,
        g0: c0.g,
        b0: c0.b,
        r1: c1.r,
        g1: c1.g,
        b1: c1.b,
        floor: b.floor ?? -9,
      });
    }
  }

  update(dt: number): void {
    const ps = this.parts;
    let w = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.t += dt;
      if (p.t >= p.life) continue;
      ps[w++] = p;
      if (p.t < 0) continue;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d;
      p.vz *= d;
      p.vy = p.vy * d - p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < p.floor) {
        p.y = p.floor;
        p.vy = Math.abs(p.vy) * 0.3;
        p.vx *= 0.6;
        p.vz *= 0.6;
        p.spin *= 0.5;
      }
      p.rot += p.spin * dt;
      const k = p.t / p.life;
      const size = p.size * (1 + (p.grow - 1) * k);
      const a = Math.min(1, k * 12) * (p.solid ? 1 - k * k * k : 1 - k * k);
      this.put(p.x, p.y, p.z, p.fig, p.rot, 0, 0, size, 0, 0, 0, size, p.r0 + (p.r1 - p.r0) * k, p.g0 + (p.g1 - p.g0) * k, p.b0 + (p.b1 - p.b0) * k, p.solid, p.size * 37, p.rot * 0.01, 0, a);
    }
    ps.length = w;
  }
  /** Lähettää ruudun merkit näytönohjaimelle. */
  flush(): void {
    const g = this.mesh.geometry;
    g.instanceCount = this.n;
    this.ib.clearUpdateRanges();
    if (this.n) {
      this.ib.addUpdateRange(0, this.n * STRIDE);
      this.ib.needsUpdate = true;
    }
    this.mesh.visible = this.n > 0;
  }
  clear(): void {
    this.parts.length = 0;
    this.n = 0;
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Valmiit purkaukset, joita kaikki pelit käyttävät. */
export const bursts = {
  snow: (fx: Fx, at: P3, k = 1) => {
    fx.burst({ n: 14 * k, at, spread: 0.7, fig: Fig.Puff, color: '#ffffff', color2: '#d6e8ff', size: 0.035 * k, grow: 2.2, life: 0.5, solid: 0.85, drag: 4, gravity: 0.6 });
    fx.burst({ n: 10 * k, at, spread: 1, fig: Fig.Flake, color: '#e8f6ff', size: 0.014, life: 0.9, gravity: 1.8, drag: 1.2, spin: 6, solid: 0.6 });
  },
  dust: (fx: Fx, at: P3, k = 1, color = '#d9c8ae') => fx.burst({ n: 12 * k, at, spread: 0.45, fig: Fig.Puff, color, size: 0.04 * k, grow: 2.4, life: 0.8, solid: 0.7, drag: 3, gravity: -0.05 }),
  chips: (fx: Fx, at: P3, k = 1, color = '#b8604a', floor = 0) => fx.burst({ n: 14 * k, at, spread: 1.5, fig: Fig.Chip, color, size: 0.011, grow: 0.8, life: 1, solid: 1, drag: 0.4, gravity: 5, spin: 14, floor }),
  sparks: (fx: Fx, at: P3, k = 1, color = '#ffc34d') => {
    fx.burst({ n: 14 * k, at, spread: 1.1, fig: Fig.Star, color, color2: '#ff7a2a', size: 0.024, grow: 0.2, life: 0.55, drag: 2.5, gravity: 1.2 });
    fx.burst({ n: 1, at, spread: 0, color, size: 0.16 * k, grow: 1.7, life: 0.22 });
  },
  magic: (fx: Fx, at: P3, color: THREE.ColorRepresentation, k = 1) => {
    fx.burst({ n: 18 * k, at, spread: 0.5, fig: Fig.Star, color, size: 0.022, grow: 0.1, life: 0.9, drag: 2, gravity: -0.35 });
    fx.burst({ n: 1, at, spread: 0, color, size: 0.2 * k, grow: 1.6, life: 0.3 });
  },
  petals: (fx: Fx, at: P3, k = 1) => fx.burst({ n: 12 * k, at, spread: 0.5, fig: Fig.Petal, color: '#ff9fbf', color2: '#ffd3e0', size: 0.016, grow: 0.8, life: 1.5, solid: 1, drag: 2, gravity: 0.35, spin: 5 }),
  boom: (fx: Fx, at: P3, k = 1) => {
    fx.burst({ n: 1, at, spread: 0, color: '#ffe0a0', color2: '#ff8a2a', size: 0.3 * k, grow: 1.8, life: 0.3 });
    fx.burst({ n: 18 * k, at, spread: 1.3, fig: Fig.Puff, color: '#ffb45a', color2: '#4a4048', size: 0.055 * k, grow: 2.1, life: 0.75, solid: 0.8, drag: 3.5, gravity: -0.4 });
    fx.burst({ n: 20 * k, at, spread: 2, fig: Fig.Star, color: '#ffd27a', color2: '#ff5a1f', size: 0.022, grow: 0.2, life: 0.7, drag: 2, gravity: 2 });
  },
};
