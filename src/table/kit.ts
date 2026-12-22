import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Emit, Particles } from '../games/fx';
import type { P2 } from '../room/geom';

/** Pöytäpelien yhteiset rakennuspalikat: värjätyt muodot, valot, varjot ja pöydän peitto. */

const tmp = new THREE.Color();

/** Värjää muodon ja poistaa siitä turhat tiedot, jotta muotoja voi yhdistää yhdeksi piirtokutsuksi. */
export function paint(g: THREE.BufferGeometry, hex: number, vary = 0): THREE.BufferGeometry {
  const f = g.index ? g.toNonIndexed() : g;
  f.deleteAttribute('uv');
  const n = f.attributes.position.count;
  const c = new Float32Array(n * 3);
  tmp.setHex(hex);
  for (let i = 0; i < n; i += 3) {
    const k = 1 + (Math.random() - 0.5) * vary;
    for (let j = 0; j < 3; j++) c.set([tmp.r * k, tmp.g * k, tmp.b * k], (i + j) * 3);
  }
  f.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return f;
}
type V3 = [number, number, number];
const put = (g: THREE.BufferGeometry, p: V3, r?: V3) => {
  if (r) g.rotateX(r[0]).rotateY(r[1]).rotateZ(r[2]);
  return g.translate(...p);
};
export const box = (s: V3, p: V3, hex: number, r?: V3, vary = 0) => paint(put(new THREE.BoxGeometry(...s), p, r), hex, vary);
/** Lieriö tai katkaistu kartio, jonka pohja on korkeudella p.y. */
export const tube = (r0: number, r1: number, h: number, p: V3, hex: number, seg = 10, vary = 0) =>
  paint(new THREE.CylinderGeometry(r1, r0, h, seg).translate(p[0], p[1] + h / 2, p[2]), hex, vary);
export const ball = (r: number, p: V3, hex: number, s: V3 = [1, 1, 1], detail = 1) =>
  paint(new THREE.IcosahedronGeometry(r, detail).scale(...s).translate(...p), hex);
export const merge = (list: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x)))!;
  list.forEach((x) => x.dispose());
  return g;
};

/** Särmikäs maalattu pinta. */
export const matte = (o: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...o });

export function mesh(g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], shadow = true): THREE.Mesh {
  const x = new THREE.Mesh(g, m);
  x.castShadow = x.receiveShadow = shadow;
  return x;
}

/** Aurinko ja taivaan valo. Varjo lankeaa oikealle pöydälle, mikä saa pelin näyttämään olevan siinä. */
export class Lights {
  readonly group = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xfff0d8, 2.9);
  constructor(half: number, reach = 1.5) {
    const s = this.sun;
    s.castShadow = true;
    s.shadow.mapSize.set(1024, 1024);
    const c = s.shadow.camera;
    c.left = c.bottom = -reach * half;
    c.right = c.top = reach * half;
    c.near = 0.1 * half;
    c.far = 7 * half;
    s.shadow.normalBias = 0.012 * half;
    s.shadow.radius = 3;
    this.group.add(new THREE.HemisphereLight(0xe6eeff, 0x8d7a68, 1.7), s, s.target);
    this.focus(0);
  }
  /** Siirtää valon ja varjon alueen annetulle korkeudelle. */
  focus(y: number): void {
    this.sun.position.set(-0.8, y + 3, 0.55);
    this.sun.target.position.set(0, y, 0);
  }
}

const shapeOf = (poly: P2[]) => new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, -p.z)));

/** Pinta, johon näkyy vain varjo. */
export function shadowCatcher(poly: P2[], hole?: P2[]): THREE.Mesh {
  const s = shapeOf(poly);
  if (hole) s.holes.push(new THREE.Path(hole.map((p) => new THREE.Vector2(p.x, -p.z))));
  const m = new THREE.Mesh(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.42, depthWrite: false }));
  m.position.y = 0.002;
  m.receiveShadow = true;
  m.renderOrder = -40;
  return m;
}

/**
 * Näkymätön pöytä: kirjoittaa vain syvyyden, joten pöydän alla ja takana olevat asiat jäävät piiloon.
 * hole = aukko, josta pöydän sisään näkee.
 */
export function tableOccluder(poly: P2[], depth: number, hole?: P2[]): THREE.Mesh {
  const s = shapeOf(poly);
  if (hole) s.holes.push(new THREE.Path(hole.map((p) => new THREE.Vector2(p.x, -p.z))));
  const g = hole
    ? mergeGeometries([new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2).toNonIndexed(), skirt(poly, depth)])!
    : new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -depth, 0);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
  m.renderOrder = -50;
  return m;
}

/** Pöydän pystyreunat: ilman niitä kuilu näkyisi sivusta katsottuna pöydän alla. */
function skirt(poly: P2[], depth: number): THREE.BufferGeometry {
  const pos: number[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    pos.push(a.x, 0, a.z, b.x, 0, b.z, b.x, -depth, b.z, a.x, 0, a.z, b.x, -depth, b.z, a.x, -depth, a.z);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
  return g;
}

/** Hiukkaset pelilaudan yksiköissä: muunnetaan maailmaan pelin juuren kautta. */
export class BoardFx {
  readonly p = new Particles(1400, 0.35);
  constructor(private readonly root: THREE.Object3D) {}
  emit(o: Emit): void {
    const k = this.root.scale.x;
    this.p.emit({
      ...o,
      pos: o.pos.clone().applyMatrix4(this.root.matrixWorld),
      vel: o.vel?.clone().multiplyScalar(k).applyQuaternion(this.root.quaternion),
      spread: (o.spread ?? 0) * k,
      jitter: (o.jitter ?? 0) * k,
      size: (o.size ?? 0.1) * k,
      gravity: (o.gravity ?? 0) * k,
    });
  }
}

/** Piirtää tekstuurin kerran. */
export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Vapauttaa kaiken, mitä puussa on. */
export function freeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of [m.material].flat().filter(Boolean)) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
    if (x instanceof THREE.InstancedMesh) x.dispose();
    if (x instanceof THREE.DirectionalLight) x.dispose();
  });
}

export const UNIT_SQUARE = (r: number): P2[] => [{ x: -r, z: -r }, { x: r, z: -r }, { x: r, z: r }, { x: -r, z: r }];
export const circle = (r: number, n = 40): P2[] => Array.from({ length: n }, (_, i) => ({ x: Math.cos((i / n) * Math.PI * 2) * r, z: Math.sin((i / n) * Math.PI * 2) * r }));
