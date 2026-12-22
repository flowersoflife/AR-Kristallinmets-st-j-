import * as THREE from 'three';
import { clamp } from '../games/fx';
import type { Sound } from '../games/audio';
import type { Hud, Result } from '../games/hud';
import type { P2 } from '../room/geom';
import { BoardFx, Lights, freeTree } from './kit';
import type { TableView } from './view';

/** Kosketus pelilaudalla. */
export interface Touch {
  /** Kosketuksen säde pelilaudan yksiköissä. */
  ray: THREE.Ray;
  /** Kohta korkeudella y, tai null jos säde ei osu sinne. */
  at(y: number): THREE.Vector3 | null;
}

/** Kaikki, mitä pöytäpeli tarvitsee: 1 yksikkö = pelilaudan säde, y = 0 on pöydän pinta. */
export class Board {
  readonly root = new THREE.Group();
  readonly lights: Lights;
  readonly fx: BoardFx;
  t = 0;

  constructor(
    readonly view: TableView,
    readonly hud: Hud,
    readonly sound: Sound,
    readonly half: number,
    readonly outline: P2[],
    lightReach: number,
  ) {
    this.root.scale.setScalar(half);
    this.lights = new Lights(half, lightReach);
    this.root.add(this.lights.group);
    this.fx = new BoardFx(this.root);
    view.scene.add(this.root, this.fx.p.points);
  }
  /** Pelilaudan yksiköissä oleva piste maailmassa. */
  world(p: THREE.Vector3): THREE.Vector3 {
    return this.root.localToWorld(p.clone());
  }
  /** Maailman mitta hehkuille, joiden kokoa juuren skaalaus ei muuta. */
  size(s: number): number {
    return s * this.half;
  }
  touch(clientX: number, clientY: number): Touch {
    const cam = this.view.camera;
    const from = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const to = new THREE.Vector3((clientX / innerWidth) * 2 - 1, 1 - (clientY / innerHeight) * 2, 0.5).applyMatrix4(cam.projectionMatrixInverse).applyMatrix4(cam.matrixWorld);
    this.root.updateMatrixWorld();
    this.root.worldToLocal(from);
    this.root.worldToLocal(to);
    const ray = new THREE.Ray(from, to.sub(from).normalize());
    return {
      ray,
      at: (y) => {
        const k = (y - ray.origin.y) / ray.direction.y;
        return k > 0 && Number.isFinite(k) ? ray.at(k, new THREE.Vector3()) : null;
      },
    };
  }
  dispose(): void {
    this.view.scene.remove(this.root, this.fx.p.points);
    freeTree(this.root);
    freeTree(this.fx.p.points);
  }
}

export interface TableGame {
  update(dt: number): void;
  down?(t: Touch): void;
  move?(t: Touch): void;
  up?(): void;
  /** Korkeus (laudan yksiköissä), jota tietokoneen kamera katsoo. */
  lookY?: number;
  /** Poistaa pelin omat napit. Grafiikan vapauttaa Board. */
  dispose?(): void;
}
export type TableGameClass = {
  new (b: Board, end: (r: Result) => void): TableGame;
  /** Kuinka laajalle varjot ulottuvat, laudan säteinä. */
  lightReach: number;
};

/** Yhtäkkisten arvojen pehmennys ruudunpäivityksestä riippumatta. */
export const ease = (v: number, to: number, rate: number, dt: number) => v + (to - v) * clamp(1 - Math.exp(-rate * dt), 0, 1);
