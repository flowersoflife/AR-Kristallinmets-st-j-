import * as THREE from 'three';

/** Mallitiedoston pala: jäykkä kappale, joka kääntyy nivelensä (pivot) ympäri. */
interface PartInfo {
  v: number;
  nv: number;
  i: number;
  ni: number;
  lo: [number, number, number];
  span: [number, number, number];
  pivot: [number, number, number];
}
export interface ModelInfo {
  rig?: Record<string, string>;
  h?: number;
  [k: string]: unknown;
}
interface Header {
  parts: Record<string, PartInfo>;
  info: Record<string, ModelInfo>;
  nv: number;
  ni: number;
}

/** Mallikirjasto: kaikkien pelien kappaleet yhdessä pakatussa tiedostossa. */
export class ToyData {
  constructor(
    readonly head: Header,
    private readonly pos: Uint16Array,
    private readonly nor: Int8Array,
    private readonly col: Uint8Array,
    private readonly mat: Uint8Array,
    private readonly idx: Uint16Array,
  ) {}

  static async load(url: string): Promise<ToyData> {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error('Pelin malleja ei saatu ladattua.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Jotkin palvelimet purkavat paketin jo itse.
    const packed = bytes[0] === 0x1f && bytes[1] === 0x8b;
    const raw = packed ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : bytes.buffer;
    return ToyData.parse(raw);
  }
  static parse(raw: ArrayBuffer): ToyData {
    const n = new Uint32Array(raw, 0, 1)[0];
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n))) as Header;
    let o = 4 + n;
    const take = (bytes: number) => {
      const at = o;
      o += bytes + ((4 - (bytes % 4)) % 4);
      return at;
    };
    const pos = new Uint16Array(raw, take(head.nv * 6), head.nv * 3);
    const nor = new Int8Array(raw, take(head.nv * 4), head.nv * 4);
    const col = new Uint8Array(raw, take(head.nv * 4), head.nv * 4);
    const mat = new Uint8Array(raw, take(head.nv * 4), head.nv * 4);
    const idx = new Uint16Array(raw, take(head.ni * 2), head.ni);
    return new ToyData(head, pos, nor, col, mat, idx);
  }

  has(name: string): boolean {
    return name in this.head.parts;
  }
  /** Mallin palat: 'hiisi' → ['body', 'head', …]; yksiosaisella ['']. */
  partsOf(model: string): string[] {
    if (this.has(model)) return [''];
    return Object.keys(this.head.parts)
      .filter((k) => k.startsWith(model + '.'))
      .map((k) => k.slice(model.length + 1));
  }
  pivot(name: string): THREE.Vector3 {
    return new THREE.Vector3(...this.head.parts[name].pivot);
  }
  info(model: string): ModelInfo {
    return this.head.info[model] ?? {};
  }
  geometry(name: string): THREE.BufferGeometry {
    const p = this.head.parts[name];
    if (!p) throw new Error(`Malli puuttuu: ${name}`);
    const pos = new Float32Array(p.nv * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = p.lo[i % 3] + (this.pos[p.v * 3 + i] / 65535) * p.span[i % 3];
    const nor = new Int8Array(p.nv * 3);
    for (let i = 0; i < p.nv; i++) for (let a = 0; a < 3; a++) nor[i * 3 + a] = this.nor[(p.v + i) * 4 + a];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(p.v * 4, (p.v + p.nv) * 4), 4, true));
    g.setAttribute('props', new THREE.BufferAttribute(this.mat.slice(p.v * 4, (p.v + p.nv) * 4), 4, true));
    g.setIndex(new THREE.BufferAttribute(this.idx.slice(p.i, p.i + p.ni), 1));
    return g;
  }
}

/** Kappaleen tila pinnan ulkonäössä. */
export const enum Look {
  Plain = 1,
  /** Valkoinen välähdys osumasta. */
  Flash = 2,
  /** Jäässä. */
  Frozen = 3,
  /** Hajoaa reunasta hehkuen. */
  Dissolve = 4,
  /** Valittu tai paikkaa etsivä: sävytetty hologrammi. */
  Ghost = 5,
  /** Valettu patsas: k = 0,05 tumma kivi (ei vielä ansaittu), 0,2 pronssi, 0,5 hopea, 0,9 kulta. */
  Metal = 6,
}

export const toyUniforms = {
  uTime: { value: 0 },
  /** Reunavalon väri. */
  uRim: { value: new THREE.Color(0.75, 0.85, 1.1) },
  uGlow: { value: 2.2 },
};

/** Maalatun lelun pinta: kärkiväri, reunavalo, kankaan nukka, jään läpikuultavuus ja tilat. */
export function toyMaterial(batched = true, tint: THREE.ColorRepresentation = 0xffffff): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 1 });
  const uInst = { value: new THREE.Vector4(...new THREE.Color(tint).toArray(), Look.Plain) };
  m.userData.inst = uInst.value;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, toyUniforms, { uInst });
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 props;
uniform vec4 uInst;
varying vec4 vToy;
varying vec4 vProps;
varying vec3 vTint;
varying float vUnit;
varying vec3 vLocal;`,
      )
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(1.0);
${batched ? 'vec4 inst = getBatchingColor(getIndirectIndex(gl_DrawID));' : 'vec4 inst = uInst;'}
vec3 base = color.rgb * color.rgb;
vToy = vec4(mix(base, base * inst.rgb, color.a), inst.a);
vTint = inst.rgb;
vProps = props;
vLocal = position;
vUnit = props.w > 0.02 && props.w < 0.03 ? 0.28 : 1.0;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vToy;
varying vec4 vProps;
varying vec3 vTint;
varying float vUnit;
varying vec3 vLocal;
uniform float uTime;
uniform vec3 uRim;
uniform float uGlow;
// Muuratut ja laudoitetut pinnat: pid = kuvion numero, palauttaa korkeuden ja sävyn.
float hs(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 cells(vec2 uv, vec2 size, float gap, float shift){
  vec2 g = uv / size;
  float row = floor(g.y);
  g.x += shift * mod(row, 2.0);
  vec2 k = floor(g), f = (g - k) * size;
  vec2 e = min(f, size - f);
  vec2 w = fwidth(uv) * 0.75 + 0.0001;
  vec2 m = smoothstep(vec2(gap) - w, vec2(gap) + w + gap * 0.7, e);
  return vec2(m.x * m.y, hs(k + 3.7));
}
vec2 toyPattern(float pid, vec3 p, vec3 n){
  vec3 a = abs(n);
  float side = a.x > a.z ? p.z : p.x;
  if (pid < 1.5) return a.y > 0.8 ? vec2(1.0, 0.5) : cells(vec2(atan(p.x, p.z) * 0.24, p.y), vec2(0.105, 0.07), 0.004, 0.5);
  if (pid < 2.5) return cells(a.y > 0.7 ? p.xz : vec2(side, p.y), vec2(0.13, 0.066), 0.004, 0.5);
  if (pid < 3.5) return cells(a.y > 0.7 ? p.xz : vec2(side * 0.12, p.y), vec2(3.0, 0.056), 0.003, 0.0);
  if (pid < 4.5) return cells(a.y > 0.7 ? vec2(p.z * 0.1, p.x) : vec2(p.y * 0.1, side), vec2(3.0, 0.06), 0.003, 0.0);
  if (pid < 5.5) return cells(a.y > 0.7 ? p.xz : vec2(side, p.y), vec2(0.052, 0.028), 0.0026, 0.5);
  return vec2(1.0, 0.5);
}
float th(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float tn(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(th(i), th(i+vec3(1,0,0)), f.x), mix(th(i+vec3(0,1,0)), th(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(th(i+vec3(0,0,1)), th(i+vec3(1,0,1)), f.x), mix(th(i+vec3(0,1,1)), th(i+vec3(1,1,1)), f.x), f.y), f.z);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `float look = floor(vToy.a + 0.001);
float amt = clamp(vToy.a - look, 0.0, 1.0);
vec3 toy = vToy.rgb;
// Hieno pintakuvio lähikuviin: kankaan ja puun rakeisuus.
float gr = tn(vLocal * 46.0);
toy *= 0.93 + 0.14 * gr;
float pid = floor(vProps.y * 10.0 + 0.5);
bool pat = pid > 0.5 && pid < 9.5;
float relief = 1.0;
if (pat) {
  // Linnan palat ovat isossa yksikössä, muut mallit noin metrin kokoisia.
  float unit = vUnit;
  vec3 fnl = normalize(cross(dFdx(vLocal), dFdy(vLocal)));
  vec2 pt = toyPattern(pid, vLocal * unit, fnl);
  relief = pt.x;
  float wear = tn(vLocal * unit * 24.0);
  toy *= mix(0.5, 1.0, pt.x) * (pid > 5.5 ? 0.95 + 0.1 * wear : 0.8 + 0.3 * pt.y + 0.16 * (wear - 0.5));
  if (pid > 2.5 && pid < 4.5) toy *= 0.9 + 0.2 * tn(vLocal * unit * (pid < 3.5 ? vec3(9.0, 90.0, 9.0) : vec3(60.0, 9.0, 60.0)));
  relief += (wear - 0.5) * 0.35;
}
float dis = 0.0;
if (look == 4.0) {
  float d = tn(vLocal * 11.0) * 0.75 + gr * 0.25;
  if (d < amt) discard;
  dis = smoothstep(amt + 0.09, amt, d);
}
if (look == 3.0) toy = mix(toy, vec3(0.45, 0.72, 0.95) * (0.5 + 0.7 * dot(toy, vec3(0.4))), amt);
// Patsas: maalin tummat kohdat jäävät valun uurteiksi.
bool metal = look == 6.0;
bool rough = metal && amt < 0.1;
if (metal) toy = (rough ? vec3(0.085, 0.095, 0.16) : amt < 0.35 ? vec3(0.74, 0.3, 0.11) : amt < 0.7 ? vec3(0.8, 0.87, 0.97) : vec3(1.0, 0.56, 0.09)) * mix(0.32, 1.0, smoothstep(0.0, 0.28, dot(toy, vec3(0.3, 0.55, 0.15))));
diffuseColor.rgb = toy;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = metal ? (rough ? 0.55 : 0.18) + 0.16 * gr : mix(clamp(vProps.x, 0.08, 1.0), 0.15, look == 3.0 ? amt * 0.8 : 0.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal ? (rough ? 0.0 : 1.0) : pat ? 0.0 : vProps.y;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (pat) {
  // Saumojen syvyys kallistaa pinnan normaalia.
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1);
  float scale = length(sx) / max(length(dFdx(vLocal)), 1e-6);
  vec2 dh = vec2(dFdx(relief), dFdy(relief)) * 0.006 / vUnit * scale;
  vec3 g = sign(det) * (dh.x * r1 + dh.y * r2);
  normal = normalize(abs(det) * normal - clamp(g, -abs(det) * 1.4, abs(det) * 1.4));
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  vec3 vd = normalize(vViewPosition);
  float fr = pow(1.0 - clamp(dot(normal, vd), 0.0, 1.0), 3.0);
  float soft = vProps.w;
  // Kankaan nukka ja läpikuultava reuna.
  if (rough) totalEmissiveRadiance += vec3(0.16, 0.24, 0.62) * fr;
  if (!metal) totalEmissiveRadiance += toy * (uRim * fr * (0.12 + 0.75 * soft) * (pat ? 1.0 : 1.0 - vProps.y) + vProps.z * uGlow);
  if (look == 2.0) totalEmissiveRadiance += vec3(1.0, 0.92, 0.8) * amt * 0.9;
  if (look == 3.0) totalEmissiveRadiance += vec3(0.25, 0.5, 0.8) * fr * amt;
  if (look == 4.0) totalEmissiveRadiance += vTint * dis * 3.0;
  if (look == 5.0) {
    float band = 0.5 + 0.5 * sin(vViewPosition.y * 90.0 + uTime * 5.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vTint * 0.6, 0.55);
    totalEmissiveRadiance += vTint * (0.18 + 0.75 * fr + 0.12 * band) * (0.4 + amt);
  }
}`,
      );
  };
  m.customProgramCacheKey = () => (batched ? 'toy-b' : 'toy-s');
  return m;
}

const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const v4 = new THREE.Vector4();

/** Kaikki pelin kappaleet samassa piirtokutsussa. */
export class Toys {
  readonly mesh: THREE.BatchedMesh;
  private readonly geo = new Map<string, number>();
  private readonly tintOf: THREE.Color[] = [];
  private readonly lookOf: number[] = [];
  count = 0;

  constructor(
    readonly data: ToyData,
    max = 1500,
  ) {
    this.mesh = new THREE.BatchedMesh(max, data.head.nv, data.head.ni, toyMaterial());
    this.mesh.perObjectFrustumCulled = false;
    this.mesh.sortObjects = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // Väritaulu syntyy vasta ensimmäisestä väristä, mutta varjostin tarvitsee sen heti ensimmäisellä ruudulla.
    this.remove(this.add(Object.keys(data.head.parts)[0]));
  }

  private geometry(name: string): number {
    let id = this.geo.get(name);
    if (id === undefined) this.geo.set(name, (id = this.mesh.addGeometry(this.data.geometry(name))));
    return id;
  }
  /** Uusi kappale; näkyy vasta kun sille annetaan paikka. */
  add(name: string, tint: THREE.ColorRepresentation = 0xffffff): number {
    const id = this.mesh.addInstance(this.geometry(name));
    this.tintOf[id] = new THREE.Color(tint);
    this.lookOf[id] = Look.Plain;
    this.mesh.setMatrixAt(id, HIDE);
    this.push(id);
    this.count++;
    return id;
  }
  swap(id: number, name: string): void {
    this.mesh.setGeometryIdAt(id, this.geometry(name));
  }
  set(id: number, m: THREE.Matrix4): void {
    this.mesh.setMatrixAt(id, m);
  }
  hide(id: number): void {
    this.mesh.setMatrixAt(id, HIDE);
  }
  tint(id: number, c: THREE.ColorRepresentation): void {
    this.tintOf[id].set(c);
    this.push(id);
  }
  look(id: number, look: Look, amount = 0): void {
    const v = look + Math.min(0.99, Math.max(0, amount));
    if (this.lookOf[id] === v) return;
    this.lookOf[id] = v;
    this.push(id);
  }
  private push(id: number): void {
    const t = this.tintOf[id];
    this.mesh.setColorAt(id, v4.set(t.r, t.g, t.b, this.lookOf[id]) as unknown as THREE.Color);
  }
  remove(id: number): void {
    this.mesh.deleteInstance(id);
    this.count--;
  }
  dispose(): void {
    this.mesh.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Yksittäinen malli omana verkkonaan (esikatseluun ja harvinaisiin isoihin kappaleisiin). */
export function toyMesh(data: ToyData, name: string, tint: THREE.ColorRepresentation = 0xffffff): THREE.Mesh {
  const m = new THREE.Mesh(data.geometry(name), toyMaterial(false, tint));
  m.castShadow = m.receiveShadow = true;
  return m;
}
