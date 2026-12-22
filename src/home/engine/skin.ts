import * as THREE from 'three';
import type { Home } from '../scan/home';

/** Pinnan laji varjostimessa. */
export const SURFACE = { floor: 0, wall: 1, ceiling: 2, thing: 3 } as const;

/** Huoneen sisäpinta yhtenä verkkona: huonekalut, lattia, seinät ja katto. */
export function roomGeometry(home: Home, lift = 0): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const kind: number[] = [];
  /** Seinillä matka seinää pitkin (juokseva kaikkien seinien yli) ja korkeus. */
  const uv: number[] = [];
  const idx: number[] = [];
  const t = home.data.things;
  for (let i = 0; i < t.position.length; i += 3) {
    pos.push(t.position[i], t.position[i + 1], t.position[i + 2]);
    nor.push(t.normal[i], t.normal[i + 1], t.normal[i + 2]);
    kind.push(SURFACE.thing);
    uv.push(0, 0);
  }
  for (const i of t.index) idx.push(i);
  const shape = home.corners.map((p) => new THREE.Vector2(p.x, p.z));
  const tris = THREE.ShapeUtils.triangulateShape(shape, []);
  for (const [y, k] of [
    [lift, SURFACE.floor],
    [home.height, SURFACE.ceiling],
  ] as const) {
    const b = pos.length / 3;
    for (const p of shape) {
      pos.push(p.x, y, p.y);
      nor.push(0, k === SURFACE.floor ? 1 : -1, 0);
      kind.push(k);
      uv.push(0, 0);
    }
    // Kolmioiden kiertosuunta valitaan niin, että pinta näkyy huoneen sisältä.
    for (const [a, c, d] of tris) {
      const [p, q, r] = [shape[a], shape[c], shape[d]];
      const up = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) < 0;
      if (up === (k === SURFACE.floor)) idx.push(b + a, b + c, b + d);
      else idx.push(b + a, b + d, b + c);
    }
  }
  let run = 0;
  for (let i = 0; i < home.walls; i++) {
    const a = home.corners[i];
    const c = home.corners[(i + 1) % home.walls];
    const n = home.wallNormal(i);
    const l = home.wallLength(i);
    const b = pos.length / 3;
    for (const [p, y, u] of [
      [a, 0, 0],
      [c, 0, l],
      [c, home.height, l],
      [a, home.height, 0],
    ] as const) {
      pos.push(p.x, y, p.z);
      nor.push(n.x, 0, n.z);
      kind.push(SURFACE.wall);
      uv.push(run + u, y);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    run += l;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('kind', new THREE.Float32BufferAttribute(kind, 1));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Pelin oma maalaus huoneen pinnoille: GLSL-funktio paint ja sen uniformit. */
export interface Paint {
  /** `void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark)`: lisää valoa tai peittää kamerakuvan. */
  glsl: string;
  uniforms: Record<string, THREE.IUniform>;
}

export const GLSL_NOISE = /* glsl */ `
float h13(vec3 p){ p = fract(p * 0.3183099 + vec3(.1,.17,.13)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h13(i), h13(i+vec3(1,0,0)), f.x), mix(h13(i+vec3(0,1,0)), h13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h13(i+vec3(0,0,1)), h13(i+vec3(1,0,1)), f.x), mix(h13(i+vec3(0,1,1)), h13(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fbm3(vec3 p){ return 0.55*n3(p) + 0.3*n3(p*2.03+7.1) + 0.15*n3(p*4.1+3.3); }
`;

export const MAX_GLOWS = 10;

/**
 * Näkymätön kerros oikean huoneen päällä. Se peittää kappaleet huonekalujen taakse, varjostaa oikeat pinnat
 * ja himmentää huoneen niin, että pelin valot näyttävät valaisevan oikeaa lattiaa, seiniä ja huonekaluja.
 */
export class RoomSkin {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShadowMaterial>;
  /** Huoneen himmennys 0–1 ja hämärän sävy. */
  readonly uniforms = {
    uDark: { value: 0 },
    uNight: { value: new THREE.Color(0.02, 0.03, 0.09) },
    uShadow: { value: 0.46 },
    /** Hehkut: xyz + säde ja väri + voima. */
    uGlowAt: { value: Array.from({ length: MAX_GLOWS }, () => new THREE.Vector4(0, -99, 0, 1)) },
    uGlowC: { value: Array.from({ length: MAX_GLOWS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uClock: { value: 0 },
  };
  private glows = 0;

  constructor(
    readonly home: Home,
    overlay: boolean,
    paint?: Paint,
  ) {
    const m = new THREE.ShadowMaterial();
    m.transparent = false;
    m.side = THREE.FrontSide;
    m.depthWrite = true;
    m.toneMapped = false;
    if (overlay) {
      m.blending = THREE.CustomBlending;
      m.blendSrc = m.blendSrcAlpha = THREE.OneFactor;
      m.blendDst = m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
      m.polygonOffset = true;
      m.polygonOffsetFactor = m.polygonOffsetUnits = -1;
    } else m.blending = THREE.NoBlending;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, paint?.uniforms ?? {});
      s.vertexShader = s.vertexShader
        .replace('#include <common>', 'attribute float kind;\nvarying vec3 vP;\nvarying vec3 vN;\nvarying float vKind;\nvarying vec2 vWuv;\n#include <common>')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position; vN = normal; vKind = kind; vWuv = uv;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vP;
varying vec3 vN;
varying float vKind;
varying vec2 vWuv;
uniform float uDark;
uniform vec3 uNight;
uniform float uShadow;
uniform float uClock;
uniform vec4 uGlowAt[${MAX_GLOWS}];
uniform vec4 uGlowC[${MAX_GLOWS}];
${GLSL_NOISE}
// Pelin valot ja varjo tässä pisteessä, paint-funktion käytettäväksi.
vec3 gLit;
float gShade;
${paint?.glsl ?? 'void paint(vec3 p, vec3 n, float kind, vec2 wuv, inout vec3 add, inout float dark){}'}`,
        )
        .replace(
          /gl_FragColor = vec4\( color, opacity[^;]*;/,
          `vec3 n = normalize(vN);
vec3 lit = vec3(0.0);
for (int i = 0; i < ${MAX_GLOWS}; i++) {
  vec4 g = uGlowC[i];
  if (g.a <= 0.0) continue;
  vec3 d = uGlowAt[i].xyz - vP;
  float r = length(d) / uGlowAt[i].w;
  float f = max(0.0, 1.0 - r * r);
  f = f * f / (1.0 + 6.0 * r * r);
  lit += g.rgb * g.a * f * (0.35 + 0.65 * max(0.0, dot(n, d / max(length(d), 1e-4))));
}
float sh = 1.0 - getShadowMask();
if (n.y < -0.5) sh = 0.0;
float bright = max(lit.r, max(lit.g, lit.b));
// Valo palauttaa kamerakuvan kirkkauden ja lisää hieman omaa väriään.
float dark = uDark * exp(-2.4 * bright);
dark = 1.0 - (1.0 - dark) * (1.0 - sh * uShadow * (1.0 - 0.45 * uDark) * exp(-1.2 * bright));
vec3 add = lit * (0.10 + 0.10 * uDark) + uNight * dark;
gLit = lit;
gShade = sh;
paint(vP, n, vKind, vWuv, add, dark);
gl_FragColor = vec4(add, clamp(dark, 0.0, 1.0));`,
        )
        .replace('#include <tonemapping_fragment>', '')
        .replace('#include <colorspace_fragment>', '')
        .replace('#include <premultiplied_alpha_fragment>', '');
    };
    m.customProgramCacheKey = () => `skin-${overlay}-${paint ? paint.glsl.length : 0}`;
    this.mesh = new THREE.Mesh(roomGeometry(home, overlay ? 0.004 : 0), m);
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = -10;
    this.mesh.frustumCulled = false;
  }

  /** Ruudun alussa: hehkut kerätään uudestaan. */
  begin(t: number): void {
    for (let i = this.glows; i < MAX_GLOWS; i++) this.uniforms.uGlowC.value[i].w = 0;
    this.glows = 0;
    this.uniforms.uClock.value = t;
  }
  /** Valopilkku huoneen pinnoille tässä ruudussa. */
  glow(p: { x: number; y: number; z: number }, radius: number, c: THREE.Color, power = 1): void {
    if (this.glows >= MAX_GLOWS) return;
    this.uniforms.uGlowAt.value[this.glows].set(p.x, p.y, p.z, radius);
    this.uniforms.uGlowC.value[this.glows].set(c.r, c.g, c.b, power);
    this.glows++;
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
