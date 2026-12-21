import * as THREE from 'three';
import { type LatLon, type LocalPoint, toLocal } from '../core/geo';
import { type HouseObstacle, type Obstacle, type TreeObstacle, houseRidgeM, houseSides } from '../game/obstacles';

/**
 * Esteiden 3D-mallit kameranäkymää varten.
 *
 * - Talot piirretään vain syvyyspuskuriin: kamerakuva näkyy läpi, mutta talon taakse jäävät
 *   kristallit ja valopylväät eivät piirry.
 * - Puut ovat näkymättömiä: niiden takana oleva kristalli himmenee (latvus on harva ja GPS:n
 *   virhe tekisi terävästä rajasta levottoman).
 *
 * Koordinaatisto kuten CameraView: -Z = pohjoinen, +X = itä, +Y = ylös, maa y = 0.
 */
export class Occluders {
  readonly group = new THREE.Group();
  private readonly trees: THREE.Object3D[] = [];
  private readonly houses: THREE.Object3D[] = [];
  /** Talojen ääriviivat kohdistuksen tueksi (näkyvät hetken, sitten häipyvät). */
  private readonly outlineMat = new THREE.LineBasicMaterial({
    color: 0xffd34d,
    transparent: true,
    opacity: 0,
    depthTest: false,
  });
  private outlineT = 0;
  private readonly raycaster = new THREE.Raycaster();
  private readonly dir = new THREE.Vector3();

  constructor(
    readonly origin: LatLon,
    obstacles: Obstacle[],
  ) {
    const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    for (const o of obstacles) {
      if (o.kind === 'house') {
        const mesh = new THREE.Mesh(houseGeometry(o, origin), depthOnly);
        // Piirretään ennen kristalleja, jotta syvyys on valmiina.
        mesh.renderOrder = -1;
        this.houses.push(mesh);
        this.group.add(mesh);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 20), this.outlineMat);
        edges.renderOrder = 2;
        this.group.add(edges);
      } else {
        const tree = treeObject(o, origin);
        this.trees.push(tree);
        this.group.add(tree);
      }
    }
  }

  /** Näyttää talojen ääriviivat seconds sekunnin ajan. */
  flashOutlines(seconds = 5): void {
    this.outlineT = seconds;
  }

  update(dt: number): void {
    this.outlineT = Math.max(0, this.outlineT - dt);
    this.outlineMat.opacity = Math.min(1, this.outlineT) * 0.8;
    this.outlineMat.visible = this.outlineT > 0;
  }

  /**
   * Kuinka paljon puut peittävät kohdan target kamerasta katsottuna: 0 = ei lainkaan,
   * 1 = täysin. Kaksi latvusta peittää enemmän kuin yksi.
   */
  treeCover(camera: THREE.Vector3, target: THREE.Vector3): number {
    if (!this.trees.length) return 0;
    const dist = this.dir.subVectors(target, camera).length();
    this.raycaster.set(camera, this.dir.normalize());
    this.raycaster.far = dist;
    const hits = this.raycaster.intersectObjects(this.trees, true);
    // Jokainen latvus läpäistään kahdesti (sisään ja ulos); rungot kerran.
    let cover = 0;
    for (const h of hits) cover += h.object.userData.cover ?? 0;
    return Math.min(1, cover);
  }

  /** Onko kohdan target ja kameran välissä talo. */
  behindHouse(camera: THREE.Vector3, target: THREE.Vector3): boolean {
    if (!this.houses.length) return false;
    const dist = this.dir.subVectors(target, camera).length();
    this.raycaster.set(camera, this.dir.normalize());
    this.raycaster.far = dist;
    return this.raycaster.intersectObjects(this.houses, false).length > 0;
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

const v3 = (p: LocalPoint, y: number) => new THREE.Vector3(p.x, y, -p.y);

/** Talon seinät ja harjakatto yhtenä geometriana. */
export function houseGeometry(h: HouseObstacle, origin: LatLon): THREE.BufferGeometry {
  let c = h.corners.map((x) => toLocal(origin, x));
  const [s01, s12] = houseSides(h);
  // Harja kulkee pitkän sivun suuntaisesti: järjestetään nurkat niin, että 0–1 on pitkä sivu.
  if (s12 > s01) c = [c[1], c[2], c[3], c[0]];
  const e = h.eavesM;
  const r = houseRidgeM(h);
  const mid = (a: LocalPoint, b: LocalPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const r0 = v3(mid(c[0], c[3]), r);
  const r1 = v3(mid(c[1], c[2]), r);
  const g = c.map((p) => v3(p, 0));
  const t = c.map((p) => v3(p, e));
  const tris: THREE.Vector3[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, cc: THREE.Vector3, d: THREE.Vector3) =>
    tris.push(a, b, cc, a, cc, d);
  for (let i = 0; i < 4; i++) quad(g[i], g[(i + 1) % 4], t[(i + 1) % 4], t[i]);
  quad(t[0], t[1], r1, r0); // lappeet
  quad(t[2], t[3], r0, r1);
  tris.push(t[3], t[0], r0, t[1], t[2], r1); // päätykolmiot
  return new THREE.BufferGeometry().setFromPoints(tris);
}

/** Puu: runko ja latvus (kuusi = kartio, koivu = soikio). Näkymätön, vain säteiden osumiin. */
export function treeObject(t: TreeObstacle, origin: LatLon): THREE.Group {
  const g = new THREE.Group();
  const p = toLocal(origin, t.pos);
  g.position.set(p.x, 0, -p.y);
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const crownBase = t.shape === 'spruce' ? 1.5 : t.heightM * 0.35;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, crownBase, 8), mat);
  trunk.position.y = crownBase / 2;
  trunk.userData.cover = 0.6;
  const crownH = t.heightM - crownBase;
  const crown =
    t.shape === 'spruce'
      ? new THREE.Mesh(new THREE.ConeGeometry(t.crownM, crownH, 10), mat)
      : new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8).scale(t.crownM, crownH / 2, t.crownM), mat);
  crown.position.y = crownBase + crownH / 2;
  // Kuusi on tiheä, koivu harva (talvella lähes läpinäkyvä).
  crown.userData.cover = t.shape === 'spruce' ? 0.35 : 0.2;
  g.add(trunk, crown);
  g.visible = false;
  return g;
}
