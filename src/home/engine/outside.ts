import * as THREE from 'three';
import type { P2 } from '../../room/geom';
import type { Home } from '../scan/home';
import { GLSL_NOISE } from './skin';
import type { Toys } from './toys';

/** Pisteen etäisyys seinästä. */
function gap(home: Home, wall: number, p: P2): number {
  const a = home.corners[wall];
  const b = home.corners[(wall + 1) % home.walls];
  const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2 || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l2));
  return Math.hypot(p.x - a.x - (b.x - a.x) * t, p.z - a.z - (b.z - a.z) * t);
}

/** Talvinen maisema seinien takana: revontulet, tähdet, metsänraja ja hanki. Näkyy vain reikien läpi. */
export class Outside {
  readonly group = new THREE.Group();
  private readonly u = { uT: { value: 0 }, uStorm: { value: 0 }, uDim: { value: 1 } };
  private readonly ids: number[] = [];
  private readonly mats: THREE.Material[] = [];

  constructor(
    home: Home,
    private readonly toys: Toys,
    /** Hangen kirkkaus: ulkoa katsottuna yö on tummempi kuin reiästä kurkistettaessa. */
    dim = 1,
  ) {
    this.u.uDim.value = dim;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(24, 24, 14),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        toneMapped: false,
        uniforms: this.u,
        vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `varying vec3 vD; uniform float uT; uniform float uStorm;
${GLSL_NOISE}
float ridge(float a, float f, float seed){ return n3(vec3(cos(a) * f, sin(a) * f, seed)); }
void main(){
  vec3 d = normalize(vD); float y = d.y; float a = atan(d.z, d.x);
  vec3 c = mix(vec3(0.16, 0.27, 0.52), vec3(0.025, 0.05, 0.17), smoothstep(-0.02, 0.6, y));
  c += vec3(0.35, 0.30, 0.42) * exp(-max(y, 0.0) * 9.0) * 0.55;
  // Tähdet
  vec3 g = d * 60.0; vec3 id = floor(g); float s = h13(id);
  c += vec3(0.9, 0.95, 1.0) * step(0.985, s) * smoothstep(0.32, 0.0, length(fract(g) - 0.5)) * (0.6 + 0.4 * sin(uT * 3.0 + s * 900.0)) * smoothstep(0.05, 0.25, y);
  // Revontulet aaltoilevina verhoina
  float w = a * 2.6 + 0.9 * sin(a * 1.7 + uT * 0.10) + uT * 0.05;
  float cur = n3(vec3(w * 2.2, uT * 0.09, 1.0)) * 0.6 + n3(vec3(w * 6.0, uT * 0.16, 4.0)) * 0.4;
  float base = 0.17 + 0.10 * sin(a * 3.0 + uT * 0.13);
  float h = (y - base) / 0.55;
  float au = smoothstep(0.42, 0.78, cur) * smoothstep(0.0, 0.05, h) * exp(-max(h, 0.0) * 3.2) * (0.65 + 0.35 * n3(vec3(w * 40.0, 0.0, uT * 0.4)));
  c += mix(vec3(0.15, 1.0, 0.55), vec3(0.65, 0.25, 0.95), smoothstep(0.05, 0.6, h)) * au * 1.05 * (1.0 - uStorm);
  // Kuu
  vec3 m = normalize(vec3(0.5, 0.42, -0.7)); float md = distance(d, m);
  c += vec3(1.0, 0.97, 0.86) * (smoothstep(0.062, 0.055, md) * (0.85 + 0.15 * n3(d * 40.0)) + 0.22 * exp(-md * 7.0));
  // Kaksi metsänrajaa
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float q = a * (26.0 + fk * 18.0);
    float tr = 1.0 - abs(fract(q) - 0.5) * 2.0;
    float hh = (0.075 - fk * 0.03) + 0.07 * ridge(a, 3.0, fk * 5.0) + (0.075 - 0.02 * fk) * tr * (0.45 + 0.55 * h13(vec3(floor(q), fk, 2.0)));
    float in1 = smoothstep(hh, hh - 0.006, y);
    vec3 tc = mix(vec3(0.10, 0.17, 0.33), vec3(0.045, 0.085, 0.17), fk);
    tc = mix(tc, vec3(0.55, 0.68, 0.92), 0.35 * smoothstep(0.25, 1.0, tr) * smoothstep(hh - 0.05, hh, y));
    c = mix(c, tc, in1);
  }
  c = mix(c, vec3(0.50, 0.60, 0.82), uStorm * 0.6);
  gl_FragColor = vec4(c, 1.0);
}`,
      }),
    );
    dome.renderOrder = -32;
    const { w, d } = home.size;
    // Ylhäältä katsottuna hanki jatkuu taivaankannen reunaan asti.
    const span = dim < 1 ? 50 : 26;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span, 1, 1).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        toneMapped: false,
        uniforms: this.u,
        vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `varying vec3 vP; uniform float uT; uniform float uDim;
${GLSL_NOISE}
void main(){
  float r = length(vP.xz);
  float n = fbm3(vec3(vP.xz * 1.1, 3.0)); float n2 = fbm3(vec3(vP.xz * 1.1 + 0.12, 3.0));
  vec3 c = mix(vec3(0.40, 0.52, 0.80), vec3(0.80, 0.88, 1.0), smoothstep(0.2, 0.75, n + (n - n2) * 4.0));
  c *= uDim;
  // Ikkunoista lankeaa lämmin valo hangelle talon lähellä.
  c = mix(c, vec3(1.0, 0.80, 0.55), 0.35 * exp(-max(0.0, r - ${(Math.hypot(w, d) / 2).toFixed(2)} + 0.8) * 1.6));
  c *= 0.62 + 0.38 * smoothstep(12.0, 3.0, r);
  c += step(0.992, h13(floor(vec3(vP.xz * 70.0, uT * 0.8)))) * 0.35;
  c = mix(c, vec3(0.16, 0.25, 0.47), smoothstep(6.0, 12.5, r));
  c = mix(c, vec3(0.05, 0.09, 0.18), smoothstep(13.0, 22.0, r));
  gl_FragColor = vec4(c, 1.0);
}`,
      }),
    );
    ground.position.y = -0.03;
    ground.renderOrder = -31;
    this.mats.push(dome.material, ground.material);
    dome.frustumCulled = ground.frustumCulled = false;
    this.group.add(dome, ground);
    // Kuusia ja kiviä talon ympärille: lähimmät liikkuvat selvästi, kun reiästä kurkistaa.
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let run = 0;
    for (let i = 0; i < home.walls; i++) {
      const l = home.wallLength(i);
      for (let u = 0.3 + (run % 0.7); u < l; u += 0.95) {
        const s = Math.sin(run * 12.9 + u * 7.7) * 43758.5;
        const r = s - Math.floor(s);
        const far = (dim < 1 ? 1.7 : 1.1) + r * 2.4;
        const p = home.wallPoint(i, u, 0, -far);
        // Ulkoa katsottuna kuusi ei saa peittää murtokohtia, ei myöskään L-huoneen sisänurkassa.
        if (dim < 1 && home.walls > 0 && Array.from({ length: home.walls }, (_, k) => gap(home, k, p)).some((d) => d < 1.55)) continue;
        const size = 0.55 + 0.5 * ((r * 7.3) % 1);
        const id = toys.add(r < 0.55 ? 'kuusi' : r < 0.88 ? 'kuusi2' : 'kivi1');
        toys.set(id, m.compose(new THREE.Vector3(p.x, -0.03, p.z), q.setFromAxisAngle(up, r * 30), new THREE.Vector3(size, size * (0.9 + r * 0.4), size)));
        this.ids.push(id);
      }
      run += l;
    }
  }
  update(t: number): void {
    this.u.uT.value = t;
  }
  storm(k: number): void {
    this.u.uStorm.value = k;
  }
  dispose(): void {
    this.ids.forEach((i) => this.toys.remove(i));
    this.group.removeFromParent();
    this.mats.forEach((m) => m.dispose());
    for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose();
  }
}
