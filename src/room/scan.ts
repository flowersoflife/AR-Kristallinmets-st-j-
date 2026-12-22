import * as THREE from 'three';
import { clamp, premultMat, rgb } from '../games/fx';
import type { Hud } from '../games/hud';
import { type BoxFit, type P2, type Room, cleanCorners, fitBox, hitRoom, snapToWalls } from './geom';
import { type RoomView, type SeenPlane, wallsOf } from './view';

const DEFAULT_H = 2.5;
/** Oletettu puhelimen korkeus, jos lattiaa ei löydy lainkaan. */
const PHONE_H = 1.4;
const MAX_REACH = 12;

const KNOWN = rgb(0x7fe9ff);
const GUESS = rgb(0xffd27a);
const FLOOR = rgb(0x9a7bff);

const edgeMat = (c: THREE.Vector3) =>
  premultMat(
    `void main(){ gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }`,
    `uniform vec3 uC; void main(){ gl_FragColor=vec4(uC*(.8+.2*sin(uT*4.)),.35); }`,
    { uC: { value: c } },
    { depthTest: false },
  );

/** Huoneen ääriviivat ohuina palkkeina, koska WebGL-viivat ovat puhelimella liian ohuita. */
class Outline {
  readonly group = new THREE.Group();
  private readonly geo = new THREE.BoxGeometry(1, 1, 1);
  private readonly mats = [edgeMat(KNOWN), edgeMat(GUESS)];
  private used = 0;
  begin(): void {
    this.used = 0;
  }
  line(a: THREE.Vector3, b: THREE.Vector3, guess = false, w = 0.022): void {
    let m = this.group.children[this.used] as THREE.Mesh | undefined;
    if (!m) {
      m = new THREE.Mesh(this.geo, this.mats[0]);
      m.frustumCulled = false;
      m.renderOrder = 60;
      this.group.add(m);
    }
    this.used++;
    m.visible = true;
    m.material = this.mats[guess ? 1 : 0];
    m.position.copy(a).lerp(b, 0.5);
    m.scale.set(w, w, Math.max(0.001, a.distanceTo(b)));
    m.lookAt(b);
  }
  end(): void {
    this.group.children.forEach((c, i) => (c.visible = i < this.used));
  }
  /** Lattian kulmista kattoon; h = 0 piirtää vain lattian. */
  box(c: P2[], y: number, h: number, guess: (i: number) => boolean, closed = true): void {
    const V = (p: P2, dy: number) => new THREE.Vector3(p.x, y + dy, p.z);
    c.forEach((p, i) => {
      const q = c[(i + 1) % c.length];
      if (closed || i < c.length - 1) {
        this.line(V(p, 0), V(q, 0), guess(i));
        if (h) this.line(V(p, h), V(q, h), guess(i));
      }
      if (h) this.line(V(p, 0), V(p, h), guess(i) || guess((i + c.length - 1) % c.length));
    });
  }
}

/** Tunnistetut tasot hohtavana ruudukkona, jotta pelaaja näkee, mitä puhelin on jo nähnyt. */
class PlaneGlow {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<object, { mesh: THREE.Mesh; changed: number }>();
  update(planes: SeenPlane[]): void {
    const alive = new Set<object>();
    for (const p of planes) {
      alive.add(p.id);
      let e = this.meshes.get(p.id);
      if (!e) {
        const mesh = new THREE.Mesh(
          new THREE.BufferGeometry(),
          premultMat(
            `varying vec2 vL; void main(){ vL=position.xz; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }`,
            `varying vec2 vL; uniform vec3 uC; uniform float uAge; void main(){ vec2 g=abs(fract(vL*4.)-.5); float l=smoothstep(.45,.49,max(g.x,g.y));
              float pulse=.6+.4*sin(uT*2.5-length(vL)*4.); gl_FragColor=vec4(uC*(l*.75*pulse+.13),.06); }`,
            { uC: { value: p.info.kind === 'wall' ? KNOWN : FLOOR } },
          ),
        );
        mesh.matrixAutoUpdate = false;
        mesh.frustumCulled = false;
        this.group.add(mesh);
        this.meshes.set(p.id, (e = { mesh, changed: -1 }));
      }
      e.mesh.matrix.copy(p.matrix);
      if (e.changed !== p.changed) {
        e.changed = p.changed;
        const flat = new THREE.ShapeGeometry(new THREE.Shape(p.polygon.map((q) => new THREE.Vector2(q.x, q.z))));
        flat.rotateX(Math.PI / 2); // (x, y) → (x, 0, y)
        e.mesh.geometry.dispose();
        e.mesh.geometry = flat;
      }
    }
    for (const [id, e] of this.meshes) {
      if (alive.has(id)) continue;
      e.mesh.geometry.dispose();
      this.group.remove(e.mesh);
      this.meshes.delete(id);
    }
  }
}

type Mode = 'auto' | 'corners' | 'ceiling';

/**
 * Huoneen mittaus. Ensin yritetään tunnistaa seinät itsestään; pelaaja voi milloin tahansa
 * merkitä kulmat käsin osoittamalla lattian ja seinän rajaan.
 */
export function scanRoom(view: RoomView, hud: Hud): Promise<Room> {
  const bar = document.createElement('div');
  bar.className = 'g-scan';
  const btn = (text: string, cls: string, f: () => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.className = cls;
    b.addEventListener('beforexrselect', (e) => e.preventDefault());
    b.addEventListener('click', f);
    bar.append(b);
    return b;
  };
  const outline = new Outline();
  const glow = new PlaneGlow();
  const cursor = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.1, 32).rotateX(-Math.PI / 2), edgeMat(GUESS));
  cursor.renderOrder = 61;
  const group = new THREE.Group();
  group.add(outline.group, glow.group, cursor);
  view.scene.add(group);

  let mode: Mode = view.kind === 'xr' ? 'auto' : 'corners';
  let corners: P2[] = [];
  let done: P2[] | null = null;
  let fit: BoxFit | null = null;
  let fitT = 0;
  let t = 0;
  let startY: number | null = null;
  let height = DEFAULT_H;
  let point: P2 | null = null;
  const o = new THREE.Vector3();
  const d = new THREE.Vector3();

  return new Promise((resolve) => {
    const floorY = () => view.floorY() ?? (startY ?? 0) - PHONE_H;
    const finish = () => {
      view.onFrame = view.onSelect = null;
      view.scene.remove(group);
      group.traverse((x) => (x as THREE.Mesh).geometry?.dispose());
      bar.remove();
      hud.hint('');
      hud.reticle.className = 'g-reticle';
      resolve({ corners: done!, floorY: floorY(), height });
    };
    const setMode = (m: Mode) => {
      mode = m;
      refresh();
    };
    /** Katon korkeus tunnistetuista pinnoista; null, jos sitä ei ole nähty. */
    const seenHeight = (): number | null => {
      const y = floorY();
      const planes = view.planes();
      const ceil = planes.flatMap((p) => (p.info.kind === 'flat' && p.info.area > 0.4 && p.info.y - y > 2 && p.info.y - y < 4.5 ? [p.info.y - y] : []));
      return ceil.length ? Math.max(...ceil) : null;
    };
    const accept = (c: P2[]) => {
      done = c;
      const h = seenHeight();
      if (h !== null) {
        height = h;
        finish();
      } else setMode('ceiling');
    };
    const addCorner = () => {
      if (!point) return hud.toast('Osoita lattiaa, kohtaan jossa kaksi seinää kohtaa.', 2);
      const f = corners[0];
      if (corners.length >= 3 && Math.hypot(point.x - f.x, point.z - f.z) < 0.35) return closeRoom();
      corners.push(point);
      navigator.vibrate?.(40);
      refresh();
    };
    const closeRoom = () => {
      const c = cleanCorners(corners);
      if (!c) {
        hud.toast('Kulmista ei synny huonetta. Kierrä ne järjestyksessä seinää pitkin.', 3.5);
        return;
      }
      accept(c);
    };

    const bManual = btn('Merkitse itse', 'secondary', () => {
      corners = [];
      setMode('corners');
    });
    const bUse = btn('Muuta huone', '', () => fit && accept(cleanCorners(fit.corners) ?? fit.corners));
    const bUndo = btn('Kumoa', 'secondary', () => {
      corners.pop();
      refresh();
    });
    const bAdd = btn('Lisää kulma', '', addCorner);
    const bClose = btn('Valmis', '', closeRoom);
    const bCeil = btn('Katto on tässä', '', finish);
    hud.root.append(bar);

    function refresh(): void {
      bManual.hidden = mode !== 'auto';
      bUse.hidden = mode !== 'auto' || !fit;
      bUndo.hidden = mode !== 'corners' || !corners.length;
      bAdd.hidden = mode !== 'corners';
      bClose.hidden = mode !== 'corners' || corners.length < 3;
      bCeil.hidden = mode !== 'ceiling';
      hud.reticle.className = `g-reticle${mode === 'auto' ? ' none' : ''}`;
    }
    refresh();

    const hint = (): string => {
      if (mode === 'ceiling') return 'Osoita seinän ja katon rajaan ja paina nappia.';
      if (mode === 'corners')
        return corners.length < 3
          ? `${view.kind === 'gyro' && !corners.length ? 'Seiso paikallasi. ' : ''}Osoita lattian nurkkaan ja lisää kulma. Kierrä huone järjestyksessä. (${corners.length} merkitty)`
          : 'Lisää loput kulmat. Kun olet kiertänyt huoneen, paina Valmis.';
      if (view.lost) return 'Liikuta puhelinta rauhallisesti puolelta toiselle.';
      if (view.floorY() === null) return 'Näytä puhelimelle lattiaa ja liikuta sitä hitaasti.';
      if (fit?.known.every(Boolean)) return 'Huone löytyi. Jos viivat osuvat seiniin, paina Muuta huone.';
      if (fit) return 'Kolme seinää löytyi, neljäs (keltainen) on arvio. Näytä sekin tai jatka näin.';
      const n = wallsOf(view.planes()).length;
      if (n) return 'Seinä löytyi. Käänny ja näytä muutkin seinät yksi kerrallaan.';
      return t > 18
        ? 'Tyhjää seinää on vaikea tunnistaa. Voit merkitä kulmat itse.'
        : 'Lattia löytyi. Näytä nyt seinää: ovi, taulu tai nurkka auttaa.';
    };

    view.onSelect = () => mode === 'corners' && addCorner();
    view.onFrame = (dt) => {
      t += dt;
      const cam = view.camera;
      if (!view.lost && startY === null) startY = cam.position.y;
      o.setFromMatrixPosition(cam.matrixWorld);
      d.set(0, 0, -1).transformDirection(cam.matrixWorld);
      const y = floorY();
      const walls = wallsOf(view.planes());
      glow.update(mode === 'ceiling' ? [] : view.planes());
      outline.begin();
      cursor.visible = false;
      if (mode === 'auto') {
        fitT -= dt;
        if (fitT <= 0 && !view.lost) {
          fitT = 0.4;
          const next = fitBox(walls, o);
          if (!!next !== !!fit) navigator.vibrate?.(60);
          fit = next;
          refresh();
        }
        if (fit) outline.box(fit.corners, y, seenHeight() ?? DEFAULT_H, (i) => !fit!.known[i]);
      } else if (mode === 'corners') {
        const k = d.y < -0.03 ? (y - o.y) / d.y : Infinity;
        const p = k < MAX_REACH ? { x: o.x + d.x * k, z: o.z + d.z * k } : null;
        point = p && snapToWalls(p, walls);
        const pts = point ? [...corners, point] : corners;
        outline.box(pts, y, 0, () => false, false);
        for (const c of corners) outline.line(new THREE.Vector3(c.x, y, c.z), new THREE.Vector3(c.x, y + 1.2, c.z));
        if (point) {
          cursor.visible = true;
          cursor.position.set(point.x, y + 0.01, point.z);
          cursor.scale.setScalar(clamp(k * 0.35, 0.8, 3));
          outline.line(new THREE.Vector3(point.x, y, point.z), new THREE.Vector3(point.x, y + 0.5, point.z), true);
        }
      } else if (done) {
        const local = { x: o.x, y: o.y - y, z: o.z };
        const h = hitRoom(done, 9, local, d);
        if (h && h.surface >= 0) height = clamp(h.point.y, 1.9, 4.5);
        outline.box(done, y, height, () => false);
      }
      outline.end();
      hud.hint(hint());
      hud.endFrame();
    };
  });
}
