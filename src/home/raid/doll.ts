import * as THREE from 'three';
import type { P2, P3 } from '../../room/geom';
import { inside } from '../../games/loops';
import { BRICK_GLSL, holeUniforms } from '../engine/breach';
import { GLSL_NOISE } from '../engine/skin';
import { CELL, Home, distanceField } from '../scan/home';
import { type MeshData, surfaceNets } from '../scan/nets';
import { type RoomPacket, chunks, unpackRoom } from './room';

/** Kaverin huone hyökkääjän puhelimella. */
export interface House {
  home: Home;
  tone: Float32Array;
  look: Float32Array;
  shade: Float32Array;
  /** Lattian ja seinien pehmeä varjostus huonekalujen vieressä: korkeudet 0, 0,5, 1 ja 1,6 m kanavissa. */
  ao: THREE.DataTexture;
}

/** Huonekalujen sävyt: huopa, puu ja maalattu pinta. */
const FELT = ['#4f7fb0', '#b8483c', '#5c8a5a', '#c98a35', '#7a6aa8'];
const WOOD = ['#b47a48', '#8e5a35', '#c79a63'];
const PAINT = ['#e8dcc4', '#d9a441', '#6fa3a0', '#c96a4c'];
const enum Pinta {
  Floor = 0,
  Wood = 1,
  Felt = 2,
  Paint = 3,
  Wall = 9,
  Plank = 10,
  Snow = 11,
}

/** Tekee kaverin huoneesta veistetyn pienoismallin: jokainen huonekalu saa oman värinsä. */
export async function buildHouse(r: RoomPacket): Promise<House> {
  const d = await unpackRoom(r);
  const { nx, ny, nz, x0, z0, solid, corners } = d;
  const a = nx * nz;
  const NX = nx + 2;
  const NY = ny + 2;
  const NZ = nz + 2;
  // Kenttä järjestyksessä x, y, z ja yksi tyhjä ruutu joka puolella; lattian alla sama kuin lattialla.
  const occ = new Float32Array(NX * NY * NZ);
  for (let z = 0; z < nz; z++) for (let y = -1; y < ny; y++) for (let x = 0; x < nx; x++) if (solid[x + z * nx + Math.max(0, y) * a]) occ[x + 1 + (y + 1) * NX + (z + 1) * NX * NY] = 1;
  const soft = blur(occ, NX, NY, NZ, 1);
  const v = new Float32Array(occ.length);
  for (let i = 0; i < v.length; i++) v[i] = 0.5 - (0.42 * occ[i] + 0.58 * soft[i]);
  const mesh = surfaceNets({ nx: NX, ny: NY, nz: NZ, v });
  const wide = blur(soft, NX, NY, NZ, 7);
  const parts = chunks(d);
  const n = mesh.position.length / 3;
  const tone = new Float32Array(n * 3);
  const look = new Float32Array(n);
  const shade = new Float32Array(n);
  const c = new THREE.Color();
  const style = parts.list.map((p, i) => {
    const kind = p.top < 1.05 && p.area > 0.75 ? Pinta.Felt : p.area < 0.13 ? Pinta.Paint : Pinta.Wood;
    const list = kind === Pinta.Felt ? FELT : kind === Pinta.Paint ? PAINT : WOOD;
    // Väri riippuu paikasta, joten sama huone näyttää aina samalta.
    return { kind, tone: list[Math.abs(Math.round(p.x * 7 + p.z * 13 + i)) % list.length] };
  });
  for (let i = 0; i < n; i++) {
    const g = [mesh.position[i * 3], mesh.position[i * 3 + 1], mesh.position[i * 3 + 2]];
    const near = (x: number, y: number, z: number) => (x < 0 || z < 0 || x >= nx || z >= nz || y < 0 || y >= ny ? 0 : parts.id[x + z * nx + y * a]);
    let id = 0;
    for (let k = 0; k < 8 && !id; k++) id = near(Math.floor(g[0]) - 1 + (k & 1), Math.floor(g[1]) - 1 + ((k >> 1) & 1), Math.floor(g[2]) - 1 + (k >> 2));
    const s = style[id];
    c.setStyle(s.tone, THREE.LinearSRGBColorSpace).toArray(tone, i * 3);
    look[i] = s.kind;
    // Taustan umpinaisuus 15 cm pinnan edessä: sisänurkat ja hyllyjen välit tummuvat.
    const q = [0, 1, 2].map((k) => Math.round(g[k] + mesh.normal[i * 3 + k] * 3));
    const o = Math.max(0, Math.min(NX - 1, q[0])) + Math.max(0, Math.min(NY - 1, q[1])) * NX + Math.max(0, Math.min(NZ - 1, q[2])) * NX * NY;
    shade[i] = 1 - Math.min(0.75, wide[o] * 1.5);
    mesh.position[i * 3] = x0 + (g[0] - 0.5) * CELL;
    mesh.position[i * 3 + 1] = Math.max(-0.01, (g[1] - 0.5) * CELL);
    mesh.position[i * 3 + 2] = z0 + (g[2] - 0.5) * CELL;
  }
  const px = new Uint8Array(NX * NZ * 4);
  [1, 10, 20, 32].forEach((y, ch) => {
    for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) px[(x + z * NX) * 4 + ch] = Math.round(Math.min(1, wide[x + Math.min(NY - 1, y) * NX + z * NX * NY] * 1.6) * 255);
  });
  const ao = new THREE.DataTexture(px, NX, NZ, THREE.RGBAFormat);
  ao.minFilter = ao.magFilter = THREE.LinearFilter;
  ao.needsUpdate = true;
  // Vapaa lattia riittää: reitit laskee talon puhelin.
  const room = new Uint8Array(a);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (inside({ x: x0 + (i + 0.5) * CELL, z: z0 + (j + 0.5) * CELL }, corners)) room[i + j * nx] = 1;
  const cells: number[] = [];
  room.forEach((ok, i) => {
    for (let k = 2; ok && k < Math.min(ny, 11); k++) if (solid[i + k * a]) ok = 0;
    if (ok) cells.push(i);
  });
  const gap = distanceField(room, nx, nz);
  const floor = { id: 0, kind: 'floor' as const, y: 0, area: cells.length * CELL * CELL, cells: new Uint32Array(cells), x: 0, z: 0, r: Math.max(...gap) * CELL };
  const home = new Home({ corners, height: d.height, known: corners.map(() => true), nx, ny, nz, x0, z0, solid, platforms: [floor], things: mesh });
  return { home, tone, look, shade, ao };
}

/** Pehmennys [1 2 1] kaikilla akseleilla n kertaa. */
function blur(src: Float32Array, nx: number, ny: number, nz: number, n: number): Float32Array {
  let a: Float32Array = src;
  let b: Float32Array = new Float32Array(src.length);
  const spare = new Float32Array(src.length);
  const pass = (step: number, len: number) => {
    for (let i = 0; i < a.length; i++) {
      const k = Math.floor(i / step) % len;
      b[i] = 0.5 * a[i] + 0.25 * ((k > 0 ? a[i - step] : a[i]) + (k < len - 1 ? a[i + step] : a[i]));
    }
    const t = a === src ? spare : a;
    a = b;
    b = t;
  };
  for (let k = 0; k < n; k++) {
    pass(1, nx);
    pass(nx, ny);
    pass(nx * ny, nz);
  }
  return a;
}

const VERT = /* glsl */ `
attribute vec3 tone; attribute float look; attribute vec2 wuv; attribute float shade;
varying vec3 vP; varying vec3 vN; varying vec3 vT; varying float vL; varying vec2 vW; varying float vS;
void main(){ vW = wuv; vN = normalize(mat3(modelMatrix) * normal); vT = tone; vL = look; vS = shade; vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = /* glsl */ `
varying vec3 vP; varying vec3 vN; varying vec3 vT; varying float vL; varying vec2 vW; varying float vS;
uniform sampler2D uAo; uniform vec4 uGridAo; uniform vec3 uHearth; uniform float uTop;
${GLSL_NOISE}
${BRICK_GLSL}
void main(){
  vec3 n = normalize(vN); vec3 a = abs(n);
  vec3 c = vT;
  vec4 occ = texture2D(uAo, (vP.xz - uGridAo.xy) * uGridAo.zw);
  float sh = vS;
  if (vL < 0.5) { // lautalattia ja pyöreä matto lieden alla
    float b = floor(vP.z / 0.16);
    float x = vP.x + b * 0.73;
    float e = min(fract(vP.z / 0.16), 1.0 - fract(vP.z / 0.16)) * 0.16;
    float k = floor(x / 1.3);
    float s = min(fract(x / 1.3), 1.0 - fract(x / 1.3)) * 1.3;
    float gr = n3(vec3(vP.x * 5.0, b * 3.1, vP.z * 70.0));
    c = mix(vec3(.60,.38,.22), vec3(.76,.53,.33), h13(vec3(b, k, 1.0))) * (0.84 + 0.22 * gr);
    c *= 0.55 + 0.45 * smoothstep(0.0, 0.007, min(e, s));
    float r = distance(vP.xz, uHearth.xy) / 0.62;
    if (r < 1.0) {
      float th = atan(vP.z - uHearth.y, vP.x - uHearth.x);
      float ring = r * 7.0;
      vec3 rug = mod(floor(ring), 2.0) < 0.5 ? vec3(.72,.20,.17) : vec3(.93,.84,.66);
      if (floor(ring) == 5.0) rug = mix(vec3(.18,.33,.36), vec3(.95,.80,.42), step(0.5, fract(th * 9.0 / 3.14159)));
      rug *= 0.78 + 0.3 * n3(vec3(th * 40.0, r * 60.0, 1.0));
      c = mix(c, rug, smoothstep(1.0, 0.985, r));
      c *= 0.7 + 0.3 * smoothstep(1.0, 0.97, r);
    } else c *= 1.0 - 0.35 * exp(-(r - 1.0) * 24.0);
    sh = 1.0 - 0.85 * occ.r;
  } else if (vL < 1.5) { // veistetty puu
    vec2 q = a.y > max(a.x, a.z) ? vP.xz : a.x > a.z ? vP.zy : vP.xy;
    float w = n3(vec3(q * 4.0, 2.0));
    c *= 0.80 + 0.22 * n3(vec3(q.x * 6.0, (q.y + 0.05 * w) * 75.0, 1.0)) + 0.07 * sin((q.y + 0.06 * w) * 150.0);
  } else if (vL < 2.5) { // huopa ja tikkaus
    c *= 0.82 + 0.24 * n3(vP * 140.0) + 0.12 * n3(vP * 11.0);
    vec2 q = a.y > 0.6 ? vP.xz : a.x > a.z ? vP.zy : vP.xy;
    vec2 g = abs(fract(q / 0.22) - 0.5) * 0.22;
    float seam = smoothstep(0.006, 0.0, min(0.11 - g.x, 0.11 - g.y));
    c *= 1.0 - 0.18 * seam;
  } else if (vL < 3.5) c *= 0.95 + 0.08 * n3(vP * 30.0);
  else if (vL < 9.5) { // tapetti ja paneeli
    if (isHole(vec2(vW.x, vP.y))) discard;
    float pan = 0.62;
    float u = vW.x;
    if (vP.y < pan) {
      c = vec3(.88,.83,.72);
      float s = min(fract(u / 0.13), 1.0 - fract(u / 0.13)) * 0.13;
      c *= 0.80 + 0.20 * smoothstep(0.0, 0.008, s);
    } else {
      c = mix(vec3(.26,.50,.51), vec3(.30,.56,.56), step(0.5, fract(u / 0.32)));
      vec2 g = vec2(u / 0.16, vP.y / 0.16); g.x += 0.5 * mod(floor(g.y), 2.0);
      vec2 f = fract(g) - 0.5; float th = atan(f.y, f.x); float r = length(f);
      float star = smoothstep(0.02, 0.0, r - 0.10 - 0.07 * abs(cos(th * 3.0)));
      c = mix(c, vec3(1.0,.82,.46), star * 0.85);
    }
    c *= 0.6 + 0.4 * smoothstep(0.0, 0.02, abs(vP.y - pan));
    c = mix(c, vec3(.92,.89,.82), step(vP.y, 0.08));
    c *= 0.975 + 0.05 * n3(vP * 9.0);
    float o = vP.y < 0.5 ? mix(occ.r, occ.g, vP.y * 2.0) : vP.y < 1.0 ? mix(occ.g, occ.b, (vP.y - 0.5) * 2.0) : mix(occ.b, occ.a, min(1.0, (vP.y - 1.0) / 0.6));
    sh = (1.0 - 0.7 * o) * (0.72 + 0.28 * smoothstep(0.0, 0.35, vP.y));
  } else if (vL < 10.5) { // ulkoseinän punainen lauta ja valkoiset nurkat
    if (isHole(vec2(vW.x, vP.y))) discard;
    float s = min(fract(vW.x / 0.11), 1.0 - fract(vW.x / 0.11)) * 0.11;
    c = vec3(.52,.13,.10) * (0.8 + 0.3 * n3(vec3(vW.x * 60.0, vP.y * 4.0, 1.0)));
    c *= 0.6 + 0.4 * smoothstep(0.0, 0.008, s);
    if (a.y > 0.6) c = vec3(.42,.28,.18);
  } else c = vec3(.90,.94,1.0) * (0.92 + 0.1 * n3(vP * 40.0));
  // Kuluneet reunat: pinnan kaarevuus vaalentaa särmät kuin veistetyssä lelussa.
  if (vL > 0.5 && vL < 3.5) {
    float cv = length(fwidth(n)) / max(length(fwidth(vP)), 1e-4);
    c = mix(c, c * 1.35 + 0.05, smoothstep(6.0, 26.0, cv) * 0.55);
    sh *= 0.70 + 0.30 * smoothstep(0.0, 0.22, vP.y);
  }
  vec3 win = normalize(vec3(-0.45, 0.72, 0.5));
  float l = 0.46 + 0.40 * max(0.0, dot(n, win)) + 0.24 * max(0.0, n.y);
  vec3 lit = c * l * sh;
  if (vL > 9.5) { // ulkona on yö
    lit = c * (vec3(.40,.48,.72) * (0.5 + 0.75 * max(0.0, dot(n, normalize(vec3(0.5, 0.42, -0.7)))) + 0.55 * max(0.0, n.y)));
    lit += c * vec3(1.0, 0.62, 0.30) * 0.28 * smoothstep(0.35, 0.0, vP.y) * step(vL, 10.5);
  }
  if (vL > 10.5) lit = c * vec3(.62,.70,.92) * (0.5 + 0.5 * max(0.0, n.y) + 0.35 * max(0.0, dot(n, normalize(vec3(0.5, 0.42, -0.7)))));
  gl_FragColor = vec4(pow(clamp(lit, 0.0, 1.0), vec3(0.94)), 1.0);
}`;

/** Seinä, joka madaltuu, kun kamera on sen ulkopuolella. */
interface Cut {
  mid: P2;
  n: P2;
  wall: THREE.Mesh;
  snow: THREE.Mesh;
  h: number;
}
const THICK = 0.13;
const LOW = 0.1;

/** Nukkekodin näkyvät osat. */
export class Doll {
  readonly group = new THREE.Group();
  private readonly cuts: Cut[] = [];
  private readonly mat: THREE.ShaderMaterial;
  private readonly height: number;

  constructor(house: House, hearth: P3) {
    const { home, ao } = house;
    this.height = Math.min(home.height, 2.7);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      toneMapped: false,
      uniforms: {
        ...holeUniforms,
        uAo: { value: ao },
        uGridAo: { value: new THREE.Vector4(home.data.x0 - CELL, home.data.z0 - CELL, 1 / ((home.nx + 2) * CELL), 1 / ((home.nz + 2) * CELL)) },
        uHearth: { value: new THREE.Vector3(hearth.x, hearth.z, 0) },
        uTop: { value: this.height },
      },
    });
    const t: MeshData = home.data.things;
    const things = this.mesh(t.position, t.normal, house.look, house.tone, null, house.shade, t.index);
    things.castShadow = true;
    this.group.add(things);
    this.shell(home);
    let run = 0;
    for (let i = 0; i < home.walls; i++) {
      const l = home.wallLength(i);
      const n = home.wallNormal(i);
      const m = home.wallPoint(i, l / 2, 0);
      const wall = this.slab(l, run);
      const snow = this.cap(l + THICK * 2, i);
      const g = new THREE.Group();
      // Paikallinen x kulkee seinää pitkin samaan suuntaan kuin seinän oma mitta.
      g.position.set(m.x, 0, m.z);
      g.rotation.y = Math.atan2(n.x, n.z);
      g.add(wall, snow);
      this.group.add(g);
      this.cuts.push({ mid: m, n, wall, snow, h: this.height });
      run += l;
    }
  }

  private mesh(position: ArrayLike<number>, normal: ArrayLike<number>, look: number | Float32Array, tone: Float32Array | null, wuv: ArrayLike<number> | null, shade: Float32Array | null, index: ArrayLike<number>): THREE.Mesh {
    const n = position.length / 3;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normal), 3));
    g.setAttribute('look', new THREE.BufferAttribute(typeof look === 'number' ? new Float32Array(n).fill(look) : look, 1));
    g.setAttribute('tone', new THREE.BufferAttribute(tone ?? new Float32Array(n * 3).fill(1), 3));
    g.setAttribute('wuv', new THREE.BufferAttribute(wuv ? new Float32Array(wuv) : new Float32Array(n * 2), 2));
    g.setAttribute('shade', new THREE.BufferAttribute(shade ?? new Float32Array(n).fill(1), 1));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
    const m = new THREE.Mesh(g, this.mat);
    m.renderOrder = -20;
    m.frustumCulled = false;
    return m;
  }
  /** Lattia ja seinien sisäpinnat; ne näkyvät vain sisältä päin, joten lähimmät seinät katoavat itsestään. */
  private shell(home: Home): void {
    const pos: number[] = [];
    const nor: number[] = [];
    const look: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const shape = home.corners.map((p) => new THREE.Vector2(p.x, p.z));
    for (const p of shape) {
      pos.push(p.x, 0, p.y);
      nor.push(0, 1, 0);
      look.push(Pinta.Floor);
      uv.push(0, 0);
    }
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(shape, [])) {
      const [p, q, r] = [shape[a], shape[b], shape[c]];
      const up = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) < 0;
      idx.push(...(up ? [a, b, c] : [a, c, b]));
    }
    let run = 0;
    for (let i = 0; i < home.walls; i++) {
      const a = home.corners[i];
      const c = home.corners[(i + 1) % home.walls];
      const n = home.wallNormal(i);
      const l = home.wallLength(i);
      const b = pos.length / 3;
      for (const [p, y, u] of [[a, 0, 0], [c, 0, l], [c, this.height, l], [a, this.height, 0]] as const) {
        pos.push(p.x, y, p.z);
        nor.push(n.x, 0, n.z);
        look.push(Pinta.Wall);
        uv.push(run + u, y);
      }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      run += l;
    }
    this.group.add(this.mesh(pos, nor, new Float32Array(look), null, uv, null, idx));
  }
  /** Seinän paksuus: laatikko seinän ulkopuolella. Korkeus skaalataan, kun seinä madaltuu. */
  private slab(l: number, run: number): THREE.Mesh {
    const box = new THREE.BoxGeometry(l + THICK * 2, 1, THICK).translate(0, 0.5, -THICK / 2 - 0.004);
    const p = box.getAttribute('position').array;
    const uv: number[] = [];
    for (let i = 0; i < p.length; i += 3) uv.push(run + l / 2 + p[i], 0);
    const m = this.mesh(p, box.getAttribute('normal').array, Pinta.Plank, null, uv, null, box.getIndex()!.array);
    box.dispose();
    return m;
  }
  /** Kuohkea lumi seinän harjalla. */
  private cap(l: number, seed: number): THREE.Mesh {
    const n = Math.max(6, Math.ceil(l / 0.09));
    const side = 7;
    const pos: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const x = (i / n - 0.5) * l;
      const end = Math.min(1, Math.min(i, n - i) / 1.6);
      const h = (0.045 + 0.025 * Math.sin(i * 0.9 + seed * 2.1) * Math.sin(i * 0.37 + seed)) * (0.45 + 0.55 * end);
      for (let k = 0; k <= side; k++) {
        const t = Math.PI * (k / side);
        const w = THICK / 2 + 0.022 * (0.6 + 0.4 * Math.sin(i * 1.7 + k + seed));
        pos.push(x, Math.sin(t) * h - 0.012, -THICK / 2 - Math.cos(t) * w);
        const nx = new THREE.Vector3(0, Math.sin(t) * w, -Math.cos(t) * h).normalize();
        nor.push(nx.x, nx.y, nx.z);
      }
    }
    for (let i = 0; i < n; i++) for (let k = 0; k < side; k++) {
      const o = i * (side + 1) + k;
      const q = o + side + 1;
      idx.push(o, o + 1, q, o + 1, q + 1, q);
    }
    return this.mesh(pos, nor, Pinta.Snow, null, null, null, idx);
  }

  /** Vain takaseinät seisovat täydessä korkeudessa: muut madaltuvat, jotta sisälle ja reikien luo näkee. */
  update(eye: P3, dt: number): void {
    const k = 1 - Math.exp(-dt * 7);
    for (const c of this.cuts) {
      const dx = eye.x - c.mid.x;
      const dz = eye.z - c.mid.z;
      const back = (dx * c.n.x + dz * c.n.z) / (Math.hypot(dx, dz) || 1) > (c.h > this.height * 0.5 ? 0.56 : 0.66);
      c.h += ((back ? this.height : LOW) - c.h) * k;
      c.wall.scale.y = c.h;
      c.snow.position.y = c.h;
    }
  }
  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.mat.dispose();
  }
}
