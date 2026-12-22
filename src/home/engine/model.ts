import * as THREE from 'three';
import type { MeshData } from '../scan/nets';
import type { ModelBox, RoomModel } from '../scan/rooms';
import { BRICK_GLSL, holeUniforms } from './breach';
import { GLSL_NOISE } from './skin';

const LOOKS: Record<ModelBox['look'], [number, string]> = {
  wood: [1, '#b9865a'],
  dark: [1, '#6d4a37'],
  white: [2, '#efebe4'],
  fabric: [3, '#7e8fa3'],
  cushion: [3, '#d9a14a'],
  rug: [4, '#b5533f'],
  books: [5, '#ffffff'],
  plant: [6, '#4d8a4a'],
  screen: [7, '#14181f'],
  metal: [8, '#c9ced3'],
};

/** Huonekaluja enintään varjojen laskennassa. */
const MAX_BOXES = 24;

/** Mallihuoneen huonekalut tarkkoina laatikoina: pelin varjot ja valot osuvat niiden pintoihin. */
export function modelThings(m: RoomModel): MeshData {
  const geos = m.boxes.filter((b) => b.look !== 'rug').map((b) => new THREE.BoxGeometry(b.w + 0.008, b.y1 - b.y0 + 0.008, b.d + 0.008).applyMatrix4(new THREE.Matrix4().makeRotationY(b.yaw ?? 0).setPosition(b.x, (b.y0 + b.y1) / 2, b.z)));
  const n = geos.length * 24;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const index = new Uint32Array(geos.length * 36);
  geos.forEach((g, i) => {
    position.set(g.getAttribute('position').array as Float32Array, i * 72);
    normal.set(g.getAttribute('normal').array as Float32Array, i * 72);
    const ix = g.getIndex()!.array;
    for (let k = 0; k < 36; k++) index[i * 36 + k] = ix[k] + i * 24;
    g.dispose();
  });
  return { position, normal, index };
}

/** Näkyvä mallihuone laitteille, joissa ei ole AR:ää. Valaistus lasketaan varjostimessa, joten se ei riipu pelin valoista. */
export function buildModelRoom(m: RoomModel): THREE.Group {
  const g = new THREE.Group();
  const near = Array.from({ length: MAX_BOXES }, (_, i) => m.boxes[i]);
  const mat = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    uniforms: {
      uBox: { value: near.map((b) => (b ? new THREE.Vector4(b.x, b.z, Math.max(b.w, 0.02), Math.max(b.d, 0.02)) : new THREE.Vector4())) },
      uBoxY: { value: near.map((b) => (b ? new THREE.Vector3(b.y0, b.y1, b.yaw ?? 0) : new THREE.Vector3())) },
      uH: { value: m.height },
      ...holeUniforms,
    },
    vertexShader: /* glsl */ `
attribute vec3 tone; attribute float look; attribute vec3 local; attribute vec2 wuv;
varying vec3 vP; varying vec3 vN; varying vec3 vT; varying float vL; varying vec3 vQ; varying vec2 vW;
void main(){ vW = wuv; vP = position; vN = normal; vT = tone; vL = look; vQ = local; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
varying vec3 vP; varying vec3 vN; varying vec3 vT; varying float vL; varying vec3 vQ; varying vec2 vW;
uniform vec4 uBox[${MAX_BOXES}]; uniform vec3 uBoxY[${MAX_BOXES}]; uniform float uH;
${GLSL_NOISE}
${BRICK_GLSL}
// Pehmeä varjo huonekalun alla ja vieressä.
float contact(vec3 p, vec3 n){
  float o = 1.0;
  for (int i = 0; i < ${Math.min(MAX_BOXES, m.boxes.length)}; i++) {
    vec3 y = uBoxY[i];
    if (y.y - y.x < 0.04 && y.x < 0.1) continue;
    float c = cos(y.z), s = sin(y.z);
    vec2 d = p.xz - uBox[i].xy;
    vec2 q = abs(vec2(d.x*c - d.y*s, d.x*s + d.y*c)) - uBox[i].zw * 0.5;
    float h = max(y.x - p.y, p.y - y.y);
    vec3 e = vec3(max(q.x, 0.0), max(h, 0.0), max(q.y, 0.0));
    float dist = length(e);
    vec2 to = -d;
    float face = n.y > 0.5 ? step(p.y, y.y - 0.005) : 0.5 + 0.5 * dot(n.xz, normalize(to + 1e-4));
    o *= 1.0 - 0.42 * face * exp(-dist * 5.5);
  }
  return o;
}
void main(){
  vec3 n = normalize(vN);
  vec3 c = vT;
  if (vL < 0.5) { // lattialaudat
    float b = floor(vP.z / 0.14);
    float x = vP.x + b * 0.73;
    float e = min(fract(vP.z / 0.14), 1.0 - fract(vP.z / 0.14)) * 0.14;
    float k = floor(x / 1.4);
    float s = min(fract(x / 1.4), 1.0 - fract(x / 1.4)) * 1.4;
    float gr = n3(vec3(vP.x * 5.0, b * 3.1, vP.z * 70.0));
    c = mix(vec3(.62,.43,.28), vec3(.74,.55,.37), h13(vec3(b, k, 1.0))) * (0.86 + 0.2 * gr);
    c *= 0.6 + 0.4 * smoothstep(0.0, 0.004, min(e, s));
  } else if (vL < 1.5) c *= 0.82 + 0.28 * n3(vec3(vQ.x * 6.0, vQ.y * 60.0, vQ.z * 60.0)) ;
  else if (vL < 2.5) c *= 0.97 + 0.05 * n3(vQ * 30.0);
  else if (vL < 3.5) c *= 0.84 + 0.2 * n3(vQ * 120.0) + 0.1 * n3(vQ * 9.0);
  else if (vL < 4.5) { // matto
    vec2 r = abs(vQ.xz);
    float border = smoothstep(0.0, 0.01, 0.12 - min(vQ.y, 1.0));
    vec2 t = abs(fract(vQ.xz * 3.2) - 0.5);
    float dia = smoothstep(0.02, 0.0, abs(t.x + t.y - 0.36) - 0.03);
    c = mix(c, vec3(.93,.84,.66), dia * 0.85);
    c *= 0.82 + 0.25 * n3(vQ * 160.0);
  } else if (vL < 5.5) { // kirjat
    float u = abs(n.x) > 0.5 ? vQ.z : vQ.x;
    float b = floor(u / 0.034);
    float q = h13(vec3(b, 2.0, 5.0));
    c = q < .25 ? vec3(.62,.2,.17) : q < .5 ? vec3(.17,.33,.5) : q < .75 ? vec3(.83,.66,.32) : vec3(.22,.42,.33);
    c *= 0.55 + 0.45 * smoothstep(0.0, 0.05, min(fract(u / 0.034), 1.0 - fract(u / 0.034)));
  } else if (vL < 6.5) c *= 0.55 + 0.8 * n3(vQ * 22.0);
  else if (vL < 7.5) c = vec3(.05,.06,.08) + vec3(.1,.12,.16) * smoothstep(-0.4, 0.6, vQ.x + vQ.y);
  else if (vL < 8.5) c *= 0.9 + 0.12 * n3(vec3(vQ.x * 2.0, vQ.y * 90.0, vQ.z * 2.0));
  else if (vL < 9.5) { // seinä: paneeli ja maali
    if (isHole(vW)) discard;
    float pan = 0.92;
    c = vP.y < pan ? vec3(.86,.85,.80) : vec3(.80,.73,.60);
    if (vP.y < pan) { float u = abs(n.x) > 0.5 ? vP.z : vP.x; c *= 0.8 + 0.2 * smoothstep(0.0, 0.006, min(fract(u / 0.12), 1.0 - fract(u / 0.12)) * 0.12); }
    c *= 0.72 + 0.28 * smoothstep(0.0, 0.012, abs(vP.y - pan));
    c = mix(c, vec3(.94,.93,.9), step(vP.y, 0.09));
    c *= 0.72 + 0.28 * smoothstep(0.0, 0.01, abs(vP.y - 0.09));
    c *= 0.975 + 0.05 * n3(vP * 9.0);
  } else c = vec3(.95,.94,.91);
  // Ikkunavalo sivulta, lamppu katosta ja hämärtyvät nurkat.
  vec3 win = normalize(vec3(-0.55, 0.62, 0.45));
  float l = 0.5 + 0.34 * max(0.0, dot(n, win)) + 0.2 * max(0.0, n.y) + 0.1 * (0.5 + 0.5 * dot(n, vec3(0.2, 0.0, -0.9)));
  l *= contact(vP, n);
  l *= 1.0 - 0.22 * exp(-vP.y * 5.0) * step(8.5, vL) - 0.12 * smoothstep(uH - 0.5, uH, vP.y);
  vec3 warm = mix(vec3(0.93, 0.97, 1.06), vec3(1.08, 1.0, 0.88), smoothstep(-2.5, 2.5, vP.x));
  gl_FragColor = vec4(pow(clamp(c * l * warm, 0.0, 1.0), vec3(1.02)), 1.0);
}`,
  });
  const geos: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, look: number, tone: THREE.Color, m4?: THREE.Matrix4, run = -1, len = 0) => {
    const n = geo.getAttribute('position').count;
    // Seinän oma koordinaatisto reikiä varten: juokseva matka ja korkeus.
    const w = new Float32Array(n * 2);
    const q = geo.getAttribute('position');
    if (run >= 0) for (let i = 0; i < n; i++) w.set([run + len / 2 + q.getX(i), q.getY(i) + m.height / 2], i * 2);
    geo.setAttribute('wuv', new THREE.BufferAttribute(w, 2));
    geo.setAttribute('local', geo.getAttribute('position').clone());
    if (m4) geo.applyMatrix4(m4);
    geo.setAttribute('look', new THREE.BufferAttribute(new Float32Array(n).fill(look), 1));
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) tone.toArray(c, i * 3);
    geo.setAttribute('tone', new THREE.BufferAttribute(c, 3));
    geo.deleteAttribute('uv');
    geos.push(geo.toNonIndexed());
  };
  const shape = new THREE.Shape(m.corners.map((p) => new THREE.Vector2(p.x, p.z)));
  const flat = new THREE.ShapeGeometry(shape);
  const floor = flat.clone().rotateX(Math.PI / 2);
  const flip = (geo: THREE.BufferGeometry) => {
    const ix = geo.getIndex()!;
    for (let i = 0; i < ix.count; i += 3) {
      const a = ix.getX(i);
      ix.setX(i, ix.getX(i + 1));
      ix.setX(i + 1, a);
    }
    const no = geo.getAttribute('normal');
    for (let i = 0; i < no.count; i++) no.setY(i, -no.getY(i));
    return geo;
  };
  const raw = (hex: string) => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);
  add(flip(floor.clone()), 0, raw('#ffffff'));
  add(floor.clone().translate(0, m.height, 0), 10, raw('#ffffff'));
  let run = 0;
  m.corners.forEach((a, i) => {
    const b = m.corners[(i + 1) % m.corners.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const w = new THREE.PlaneGeometry(l, m.height);
    const nx = -(b.z - a.z) / l;
    const nz = (b.x - a.x) / l;
    const mt = new THREE.Matrix4().makeRotationY(Math.atan2(nx, nz)).setPosition((a.x + b.x) / 2, m.height / 2, (a.z + b.z) / 2);
    add(w, 9, raw('#ffffff'), mt, run, l);
    run += l;
  });
  for (const b of m.boxes) {
    const [look, hex] = LOOKS[b.look];
    // Matto litistetään lattian tasoon, jotta pelin varjot ja valot osuvat siihen.
    const y1 = b.look === 'rug' ? 0.002 : b.y1;
    const geo = new THREE.BoxGeometry(b.w, y1 - b.y0, b.d);
    add(geo, look, raw(hex), new THREE.Matrix4().makeRotationY(b.yaw ?? 0).setPosition(b.x, (b.y0 + y1) / 2, b.z));
  }
  // Yhteen verkkoon.
  const total = geos.reduce((n, x) => n + x.getAttribute('position').count, 0);
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'local', 'tone', 'look', 'wuv']) {
    const size = geos[0].getAttribute(name).itemSize;
    const arr = new Float32Array(total * size);
    let o = 0;
    for (const x of geos) {
      arr.set(x.getAttribute(name).array as Float32Array, o);
      o += x.getAttribute(name).array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const mesh = new THREE.Mesh(out, mat);
  mesh.renderOrder = -20;
  mesh.frustumCulled = false;
  g.add(mesh);
  return g;
}
