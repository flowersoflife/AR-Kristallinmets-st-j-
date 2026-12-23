import * as THREE from 'three';
import type { P3 } from '../../room/geom';
import type { Home } from '../scan/home';
import { type Fx, bursts } from './fx';
import type { Paint } from './skin';
import type { Toys } from './toys';

/** Tiilen koko seinässä (m). */
export const BRICK_W = 0.16;
export const BRICK_H = 0.08;
const BRICK_D = 0.11;
const NONE = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
NONE.needsUpdate = true;

/** Seinien vauriokartta varjostimille. Mallihuone ja pelin kerros lukevat samaa. */
export const holeUniforms = {
  uWallMap: { value: NONE as THREE.Texture },
  uWallDim: { value: new THREE.Vector2(1, 1) },
};
/** Lattian aluemaski: näkyvyys, kantama tai valtaus. */
export const maskUniforms = {
  uMask: { value: NONE as THREE.Texture },
  uGrid: { value: new THREE.Vector4(0, 0, 1, 1) },
  uMaskC: { value: new THREE.Color('#ffc23d') },
  uMaskK: { value: 0 },
};
export const BRICK_GLSL = /* glsl */ `
uniform sampler2D uWallMap; uniform vec2 uWallDim;
vec2 brickId(vec2 w, out vec2 f){
  float row = floor(w.y / ${BRICK_H.toFixed(3)});
  float x = w.x / ${BRICK_W.toFixed(3)} + 0.5 * mod(row, 2.0);
  f = vec2(fract(x), fract(w.y / ${BRICK_H.toFixed(3)}));
  return vec2(floor(x), row);
}
vec4 brickAt(vec2 id){ return texelFetch(uWallMap, ivec2(int(mod(id.x, uWallDim.x)), int(clamp(id.y, 0.0, uWallDim.y - 1.0))), 0); }
bool isHole(vec2 w){ if (uWallDim.x < 2.0) return false; vec2 f; return brickAt(brickId(w, f)).r > 0.985; }
`;

/** Rikkoutuva seinä: rappaus halkeaa, tiilet paljastuvat ja lopulta putoavat. */
export const wallPaint: Paint = {
  uniforms: { ...holeUniforms, uCold: { value: 1 }, ...maskUniforms },
  glsl: /* glsl */ `${BRICK_GLSL}
uniform float uCold;
// Kulmikas halkeamaverkko: etäisyys lähimpään solun reunaan.
float shatter(vec2 p){
  vec2 i = floor(p), f = p - i; float a = 9.0, b = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y); vec3 k = vec3(i + o, 5.0);
    float d = distance(f, o + vec2(h13(k), h13(k + 11.0)));
    if (d < a) { b = a; a = d; } else if (d < b) b = d;
  }
  return b - a;
}
void wallWorks(vec3 p, vec3 n, vec2 w, inout vec3 add, inout float dark){
  if (uWallDim.x < 2.0) return;
  vec2 uv = vec2(w.x / ${BRICK_W.toFixed(3)} + 0.25, w.y / ${BRICK_H.toFixed(3)}) / uWallDim;
  vec4 soft = texture2D(uWallMap, uv);
  if (soft.r < 0.004) return;
  vec2 f; vec2 id = brickId(w, f); vec4 b = brickAt(id);
  if (b.r > 0.985) discard;
  float nz = fbm3(vec3(w * 9.0, 1.7));
  float s = soft.r + (nz - 0.5) * 0.34;
  // Halkeamat ennen kuin rappaus irtoaa.
  vec2 cw = w + 0.018 * vec2(nz, n3(vec3(w * 22.0, 8.0)));
  float web = min(shatter(cw * 4.6), shatter(cw * 11.0 + 5.0) + 0.16 * (1.0 - soft.r));
  float crack = smoothstep(0.02 + 0.06 * soft.r, 0.0, web) * smoothstep(0.02, 0.16, soft.r + (nz - 0.5) * 0.08);
  dark = max(dark, crack * 0.88);
  add = mix(add, vec3(0.02, 0.02, 0.03), crack * 0.8);
  // Huurre leviää reiän ympärille.
  float cold = smoothstep(0.03, 0.5, soft.r) * uCold;
  float f1 = 1.0 - abs(2.0 * n3(vec3(w * 17.0 + nz * 2.0, 2.0)) - 1.0), f2 = 1.0 - abs(2.0 * n3(vec3(w * 41.0 + nz * 3.0, 6.0)) - 1.0);
  float fr = pow(f1, 7.0) * 0.8 + pow(f2, 5.0) * 0.55;
  add += vec3(0.62, 0.82, 1.0) * cold * (0.10 + 0.55 * fr) * (0.45 + 0.55 * uDark);
  if (s > 0.42) {
    // Paljas tiili omalla valaistuksellaan; laastisaumat syvemmällä.
    vec2 e = min(f, 1.0 - f) * vec2(${BRICK_W.toFixed(3)}, ${BRICK_H.toFixed(3)});
    float m = smoothstep(0.004, 0.010, min(e.x, e.y) + (nz - 0.5) * 0.004);
    float hue = h13(vec3(id, 3.0));
    vec3 c = mix(vec3(0.50, 0.19, 0.13), vec3(0.72, 0.36, 0.23), hue) * (0.78 + 0.4 * n3(vec3(w * 60.0, 1.0)));
    c = mix(vec3(0.46, 0.43, 0.40) * (0.8 + 0.3 * nz), c, m);
    float bev = (1.0 - m) * 0.4 + smoothstep(0.014, 0.004, ${BRICK_H.toFixed(3)} * (1.0 - f.y)) * -0.25;
    float amb = mix(0.92, 0.34, uDark) * (1.0 - gShade * 0.4);
    vec3 lit = c * (amb * mix(vec3(1.0), vec3(0.72, 0.84, 1.2), uDark) + gLit * 0.62) * (1.0 - bev);
    // Rappauksen reuna varjostaa tiiltä.
    float lip = smoothstep(0.42, 0.475, s);
    lit *= 0.45 + 0.55 * lip;
    // Reiän reuna on kylmän valon puolella.
    lit += vec3(0.25, 0.45, 0.8) * smoothstep(0.72, 1.0, soft.r) * 0.35;
    add = lit; dark = 1.0;
  } else if (s > 0.37) {
    float k = smoothstep(0.37, 0.42, s);
    add += vec3(0.9, 0.88, 0.82) * k * (0.16 + 0.2 * gLit.r) * (1.0 - 0.6 * uDark);
  }
}
uniform sampler2D uMask; uniform vec4 uGrid; uniform vec3 uMaskC; uniform float uMaskK;
void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){
  if (kind > 0.5 && kind < 1.5) wallWorks(p, n, wuv, add, dark);
  else if (kind < 0.5 && uMaskK > 0.0) {
    // Lattian alue, jonka valittu puolustaja näkee.
    float m = texture2D(uMask, (p.xz - uGrid.xy) * uGrid.zw).r;
    float e = smoothstep(0.3, 0.5, m) - smoothstep(0.55, 0.8, m) * 0.6;
    float st = 0.75 + 0.25 * step(0.5, fract((p.x + p.z) * 9.0 - uClock * 0.35));
    add += uMaskC * e * uMaskK * (0.35 + 0.35 * uDark) * st;
  }
}`,
};

interface Flying {
  id: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  r: THREE.Euler;
  w: THREE.Vector3;
  s: number;
  t: number;
  floor: number;
}
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

/** Aukko, josta voi kulkea. */
export interface Breach {
  wall: number;
  /** Keskikohta seinää pitkin ja alareunan korkeus (m). */
  u: number;
  v0: number;
  w: number;
  h: number;
  /** Tiilet: [sarake, rivi, järjestys 0–1 keskeltä reunoille]. */
  cells: { c: number; r: number; k: number; gone: boolean }[];
}

/** Seinien tiilet: halkeamat, putoavat tiilet, reiän paksut reunat ja korjaus. */
export class WallWorks {
  readonly cols: number;
  readonly rows: number;
  private readonly data: Uint8Array;
  private readonly tex: THREE.DataTexture;
  private readonly start: number[] = [];
  private readonly total: number;
  private readonly edge = new Map<number, number>();
  private readonly fly: Flying[] = [];
  private dirty = false;

  constructor(
    readonly home: Home,
    readonly toys: Toys,
    readonly fx: Fx,
  ) {
    let run = 0;
    for (let i = 0; i < home.walls; i++) {
      this.start.push(run);
      run += home.wallLength(i);
    }
    this.total = run;
    this.cols = Math.ceil(run / BRICK_W) + 1;
    this.rows = Math.ceil(home.height / BRICK_H);
    this.data = new Uint8Array(this.cols * this.rows * 4);
    this.tex = new THREE.DataTexture(this.data, this.cols, this.rows, THREE.RGBAFormat);
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.wrapS = THREE.RepeatWrapping;
    this.tex.needsUpdate = true;
    holeUniforms.uWallMap.value = this.tex;
    holeUniforms.uWallDim.value.set(this.cols, this.rows);
  }

  private at(c: number, r: number): number {
    return ((c + this.cols) % this.cols) + r * this.cols;
  }
  /** Tiilen keskipiste huoneessa; depth > 0 = seinän ulkopuolelle. */
  private centre(c: number, r: number, depth: number): { p: P3; wall: number } {
    let x = (c + 0.5 - (r % 2) * 0.5) * BRICK_W;
    // Seinät kiertävät huoneen: ennen ensimmäistä on viimeinen.
    if (x < 0) x += this.total;
    else if (x > this.total) x -= this.total;
    let w = this.start.length - 1;
    while (w > 0 && this.start[w] > x) w--;
    return { p: this.home.wallPoint(w, x - this.start[w], (r + 0.5) * BRICK_H, -depth), wall: w };
  }
  value(c: number, r: number): number {
    return r < 0 || r >= this.rows ? 0 : this.data[this.at(c, r) * 4] / 255;
  }
  private put(c: number, r: number, v: number): void {
    if (r < 0 || r >= this.rows) return;
    this.data[this.at(c, r) * 4] = Math.round(Math.max(0, Math.min(1, v)) * 255);
    this.dirty = true;
  }

  /** Suunnittelee kaarevan aukon; tiilet järjestetään keskeltä reunoille. */
  plan(wall: number, u: number, v0: number, w: number, h: number): Breach {
    const cells: Breach['cells'] = [];
    const x0 = this.start[wall] + u;
    const r0 = Math.floor(v0 / BRICK_H + 0.3);
    for (let r = r0; r < Math.min(this.rows - 1, r0 + Math.ceil(h / BRICK_H) + 1); r++)
      for (let c = Math.floor((x0 - w) / BRICK_W) - 1; c <= (x0 + w) / BRICK_W + 1; c++) {
        const x = (c + 0.5 - (((r % 2) + 2) % 2) * 0.5) * BRICK_W - x0;
        const y = (r + 0.5) * BRICK_H - v0;
        // Kaari: alhaalla suorat reunat, ylhäällä puoliympyrä. Reuna on epätasainen.
        const half = w / 2;
        const top = h - half;
        const d = y < top ? Math.abs(x) / half : Math.hypot(x, y - top) / half;
        const rough = 0.14 * Math.sin(c * 12.9 + r * 78.2);
        const l = this.home.wallLength(wall);
        if (d + rough > 1 || x + u < 0.04 || x + u > l - 0.04) continue;
        cells.push({ c, r, k: Math.min(1, d * 0.75 + (y / h) * 0.25), gone: false });
      }
    cells.sort((a, b) => a.k - b.k);
    return { wall, u, v0, w, h, cells };
  }

  /** Halkeamat ja irtoava rappaus aukon kohdalla; k = 0–1. */
  crack(b: Breach, k: number): void {
    const n = this.home.wallLength(b.wall);
    const x0 = this.start[b.wall] + b.u;
    const pad = 0.34 * k + 0.1;
    for (let r = Math.floor((b.v0 - pad) / BRICK_H); r <= (b.v0 + b.h + pad) / BRICK_H; r++)
      for (let c = Math.floor((x0 - b.w / 2 - pad) / BRICK_W); c <= (x0 + b.w / 2 + pad) / BRICK_W; c++) {
        if (r < 0 || r >= this.rows) continue;
        const x = (c + 0.5) * BRICK_W - x0;
        if (x + b.u < -0.1 || x + b.u > n + 0.1) continue;
        const y = (r + 0.5) * BRICK_H - (b.v0 + b.h * 0.5);
        const d = Math.max(0, Math.hypot(Math.max(0, Math.abs(x) - b.w * 0.32), Math.max(0, Math.abs(y) - b.h * 0.32)));
        const v = Math.min(0.8, k * 0.85 * Math.exp(-d * (7.5 - 3.5 * k)));
        if (v > this.value(c, r)) this.put(c, r, v);
      }
  }

  /** Pudottaa n seuraavaa tiiltä. Palauttaa true, kun koko aukko on auki. */
  open(b: Breach, n: number, inward = 1): boolean {
    for (const q of b.cells) {
      if (n <= 0) break;
      if (q.gone) continue;
      n--;
      q.gone = true;
      this.put(q.c, q.r, 1);
      const { p, wall } = this.centre(q.c, q.r, 0.02);
      this.throwBrick(p, wall, inward);
      this.around(q.c, q.r);
    }
    return b.cells.every((q) => q.gone);
  }
  /** Muuraa n tiiltä takaisin, reunoilta keskelle. */
  repair(b: Breach, n: number): P3 | null {
    let last: P3 | null = null;
    for (let i = b.cells.length - 1; i >= 0 && n > 0; i--) {
      const q = b.cells[i];
      if (!q.gone) continue;
      q.gone = false;
      n--;
      this.put(q.c, q.r, 0.72);
      last = this.centre(q.c, q.r, 0).p;
      this.around(q.c, q.r);
    }
    return last;
  }
  /** Osuus aukosta, joka on auki. */
  openness(b: Breach): number {
    return b.cells.reduce((n, q) => n + (q.gone ? 1 : 0), 0) / Math.max(1, b.cells.length);
  }
  /** Osuuko seinän piste reikään (ammukset lentävät läpi). */
  isHole(wall: number, p: P3): boolean {
    const a = this.home.corners[wall];
    const u = this.start[wall] + Math.hypot(p.x - a.x, p.z - a.z);
    const r = Math.floor(p.y / BRICK_H);
    if (r < 0 || r >= this.rows) return false;
    return this.value(Math.floor(u / BRICK_W + 0.5 * (r % 2)), r) > 0.985;
  }

  /** Paksut tiilet reiän reunoille: niistä näkee, että seinä on umpinainen. */
  private around(c: number, r: number): void {
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -2; dc <= 2; dc++) {
        const [cc, rr] = [c + dc, r + dr];
        if (rr < 0 || rr >= this.rows) continue;
        const k = this.at(cc, rr);
        const have = this.edge.get(k);
        const solid = this.value(cc, rr) < 0.985;
        const rim = solid && [[-1, 0], [1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]].some(([x, y]) => this.value(cc + x, rr + y) > 0.985);
        if (rim && have === undefined) {
          // Ensimmäisen seinän alussa sarake voi olla negatiivinen.
          const id = this.toys.add(`tiili${((cc % 3) + 3) % 3}`);
          const { p, wall } = this.centre(cc, rr, BRICK_D / 2 + 0.004);
          const n = this.home.wallNormal(wall);
          this.toys.set(id, this.brick(p, Math.atan2(n.x, n.z), 0, 0, 1.0));
          this.edge.set(k, id);
        } else if (!rim && have !== undefined) {
          this.toys.remove(have);
          this.edge.delete(k);
        }
      }
  }
  private brick(p: P3, yaw: number, pitch: number, roll: number, k: number): THREE.Matrix4 {
    return _m.compose(new THREE.Vector3(p.x, p.y, p.z), _q.setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')), _s.set((BRICK_W * k) / TILE.x, (BRICK_H * k) / TILE.y, (BRICK_D * k) / TILE.z));
  }
  private throwBrick(p: P3, wall: number, inward: number): void {
    if (this.fly.length > 70) return;
    const n = this.home.wallNormal(wall);
    const f = 0.7 + Math.random() * 1.4;
    this.fly.push({
      id: this.toys.add(`tiili${Math.floor(Math.random() * 3)}`),
      p: new THREE.Vector3(p.x, p.y, p.z),
      v: new THREE.Vector3(n.x * f * inward + (Math.random() - 0.5) * 0.7, 0.3 + Math.random() * 1.1, n.z * f * inward + (Math.random() - 0.5) * 0.7),
      r: new THREE.Euler(0, Math.atan2(n.x, n.z), 0),
      w: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 14),
      s: Math.random() < 0.3 ? 0.62 : 0.94,
      t: 0,
      floor: -1,
    });
  }

  update(dt: number): void {
    for (let i = this.fly.length - 1; i >= 0; i--) {
      const f = this.fly[i];
      f.t += dt;
      const rest = BRICK_H * 0.45 * f.s;
      const ground = f.floor >= 0 ? f.floor : this.home.inside(f.p) ? this.home.heightAt(f.p.x, f.p.z, f.p.y + 0.05) : 0;
      f.v.y -= 6.5 * dt;
      f.p.addScaledVector(f.v, dt);
      f.r.x += f.w.x * dt;
      f.r.y += f.w.y * dt;
      f.r.z += f.w.z * dt;
      if (f.p.y < ground + rest && f.v.y < 0) {
        f.p.y = ground + rest;
        if (f.v.y < -0.9) bursts.dust(this.fx, { x: f.p.x, y: ground + 0.02, z: f.p.z }, 0.25);
        f.v.y *= -0.28;
        f.v.x *= 0.5;
        f.v.z *= 0.5;
        f.w.multiplyScalar(0.35);
        if (Math.abs(f.v.y) < 0.25) {
          f.v.set(0, 0, 0);
          f.w.set(0, 0, 0);
          f.r.x = Math.round(f.r.x / Math.PI) * Math.PI;
          f.r.z = Math.round(f.r.z / Math.PI) * Math.PI;
        }
      }
      const k = f.s * (f.t > 5 ? Math.max(0, 1 - (f.t - 5) / 0.8) : 1);
      if (k <= 0) {
        this.toys.remove(f.id);
        this.fly.splice(i, 1);
        continue;
      }
      this.toys.set(f.id, this.brick(f.p, f.r.y, f.r.x, f.r.z, k));
    }
    if (this.dirty) {
      this.tex.needsUpdate = true;
      this.dirty = false;
    }
  }

  dispose(): void {
    for (const id of this.edge.values()) this.toys.remove(id);
    for (const f of this.fly) this.toys.remove(f.id);
    this.edge.clear();
    this.fly.length = 0;
    this.tex.dispose();
    holeUniforms.uWallMap.value = NONE;
    holeUniforms.uWallDim.value.set(1, 1);
  }
  get length(): number {
    return this.total;
  }
}

/** Tiilimallin mitat. */
const TILE = { x: 0.25, y: 0.09, z: 0.12 };
