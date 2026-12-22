import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import { screen } from './fx';

/** Valopinta: kolmionmuotoinen kenttä tai säteestä alas laskeutuva verho. */
export interface Sheet {
  pts: P3[];
  color: THREE.ColorRepresentation;
  /** Syttymishetki ja sammumishetki (0 = palaa). */
  born: number;
  gone: number;
  /** Verhon korkeus (m). */
  fall?: number;
  /** Haaleampi esikatselu. */
  pale?: boolean;
}

/** Revontulimaiset valopinnat yhdessä piirtokutsussa. */
export class LightSheets {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: THREE.BufferAttribute;
  private readonly bary: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  private readonly inf: THREE.BufferAttribute;
  private readonly time = { value: 0 };

  constructor(private readonly max = 600) {
    const g = new THREE.BufferGeometry();
    const at = (n: number) => new THREE.BufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    g.setAttribute('position', (this.pos = at(3)));
    g.setAttribute('aB', (this.bary = at(3)));
    g.setAttribute('aC', (this.col = at(3)));
    g.setAttribute('aI', (this.inf = at(4)));
    g.setDrawRange(0, 0);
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
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
        vertexShader: /* glsl */ `
attribute vec3 aB, aC; attribute vec4 aI;
varying vec3 vB, vC, vP; varying vec4 vI; varying float vNear;
void main(){
  vB = aB; vC = aC; vI = aI; vP = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNear = -mv.z;
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
varying vec3 vB, vC, vP; varying vec4 vI; varying float vNear;
uniform float uT;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
void main(){
  float age = uT - vI.y;
  if (age < 0.0) discard;
  float die = vI.z > 0.0 ? clamp((uT - vI.z) * 1.8, 0.0, 1.0) : 0.0;
  float a;
  if (vI.x < 0.5) {
    // Kenttä avautuu reunoilta keskelle ja väreilee kuin revontuli.
    float e = min(vB.x, min(vB.y, vB.z)) * 3.0;
    float open = smoothstep(0.0, 0.8, age) * 1.08;
    float n = n2(vP.xz * 3.1 + uT * 0.13);
    float band = 0.5 + 0.5 * sin((vP.x * 0.8 + vP.z) * 10.0 + n * 6.0 + uT * 0.9);
    a = 0.055 + 0.15 * band * n + 0.26 * exp(-e * 9.0);
    a = a * step(e, open) + 0.9 * exp(-abs(e - open) * 14.0) * (1.0 - smoothstep(0.75, 1.0, age));
    a += die * (1.0 - die) * 1.2 * n;
  } else {
    float s = n2(vec2(vB.x * vB.z * 8.0 + vI.w, uT * 0.4)), s2 = n2(vec2(vB.x * vB.z * 34.0 + vI.w * 3.0, uT * 0.9));
    a = pow(1.0 - vB.y, 2.0) * (0.12 + 0.46 * s * s + 0.26 * s2 * s) * smoothstep(0.1, 0.6, age);
  }
  a *= (1.0 - die) * (vI.x > 1.5 || vI.x < -0.5 ? 0.5 : 1.0) * smoothstep(0.12, 0.6, vNear);
  gl_FragColor = vec4(vC * a, a * 0.1);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 18;
  }

  set(list: Sheet[]): void {
    let n = 0;
    const put = (p: P3, b: number[], c: THREE.Color, k: number, s: Sheet, seed: number) => {
      this.pos.setXYZ(n, p.x, p.y, p.z);
      this.bary.setXYZ(n, b[0], b[1], b[2]);
      this.col.setXYZ(n, c.r, c.g, c.b);
      this.inf.setXYZW(n, k, s.born, s.gone, seed);
      n++;
    };
    const c = new THREE.Color();
    list.forEach((s, i) => {
      if (n + 6 > this.max) return;
      screen(s.color, c);
      const [a, b, d] = s.pts;
      if (d) {
        const k = s.pale ? -1 : 0;
        put(a, [1, 0, 0], c, k, s, i);
        put(b, [0, 1, 0], c, k, s, i);
        put(d, [0, 0, 1], c, k, s, i);
        return;
      }
      const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const f = s.fall ?? 0.5;
      const k = s.pale ? 2 : 1;
      const [a2, b2] = [{ ...a, y: a.y - f }, { ...b, y: b.y - f }];
      put(a, [0, 0, l], c, k, s, i * 1.7);
      put(b, [1, 0, l], c, k, s, i * 1.7);
      put(b2, [1, 1, l], c, k, s, i * 1.7);
      put(a, [0, 0, l], c, k, s, i * 1.7);
      put(b2, [1, 1, l], c, k, s, i * 1.7);
      put(a2, [0, 1, l], c, k, s, i * 1.7);
    });
    this.mesh.geometry.setDrawRange(0, n);
    for (const a of [this.pos, this.bary, this.col, this.inf]) a.needsUpdate = true;
  }
  update(t: number): void {
    this.time.value = t;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
