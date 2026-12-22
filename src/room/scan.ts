import * as THREE from 'three';
import { clamp, premultMat, rgb } from '../games/fx';
import type { Hud } from '../games/hud';
import { type BoxFit, type P2, type Room, type WallSeg, cleanCorners, fitBox, hitRoom, snapToWalls } from './geom';
import type { DepthWalls } from './depth';
import type { RoomView, SeenPlane } from './view';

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

/** Syvyyskuvan näytteet hohtavina pisteinä, jotta näkee puhelimen mittaavan myös tyhjää seinää. */
class DepthDots {
  readonly points: THREE.Points;
  private readonly pos = new THREE.BufferAttribute(new Float32Array(9000 * 3), 3);
  private t = 0;
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos);
    g.setDrawRange(0, 0);
    this.points = new THREE.Points(
      g,
      premultMat(
        `uniform float uPx; void main(){ vec4 mv=viewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(.022*uPx/max(-mv.z,.2),2.,14.); }`,
        `uniform vec3 uC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(uC*(1.-smoothstep(.5,1.,r))*.7,0.); }`,
        { uC: { value: KNOWN } },
      ),
    );
    this.points.frustumCulled = false;
  }
  update(dt: number, d: DepthWalls | null): void {
    this.t -= dt;
    if (!d || this.t > 0) return;
    this.t = 0.25;
    let n = 0;
    for (const p of d.samples) if (n < this.pos.count) this.pos.setXYZ(n++, p.x, p.y, p.z);
    this.pos.needsUpdate = true;
    this.points.geometry.setDrawRange(0, n);
  }
}

/** top = saman nurkan kohta katossa, josta saadaan huoneen korkeus. */
type Mode = 'auto' | 'corners' | 'top' | 'ceiling';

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
  const dots = new DepthDots();
  const cursor = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.1, 32).rotateX(-Math.PI / 2), edgeMat(GUESS));
  cursor.renderOrder = 61;
  const group = new THREE.Group();
  group.add(outline.group, glow.group, dots.points, cursor);
  view.scene.add(group);

  let mode: Mode = view.kind === 'xr' ? 'auto' : 'corners';
  let corners: P2[] = [];
  let done: P2[] | null = null;
  let fit: BoxFit | null = null;
  let fitT = 0;
  let t = 0;
  let startY: number | null = null;
  let height = DEFAULT_H;
  let heightKnown = false;
  let point: P2 | null = null;
  let walls: WallSeg[] = [];
  const o = new THREE.Vector3();
  const d = new THREE.Vector3();

  return new Promise((resolve) => {
    const floorY = () => view.floorY() ?? (startY ?? 0) - PHONE_H;
    const finish = () => {
      view.onFrame = view.onSelect = null;
      view.scanDone();
      const y = floorY();
      view.scene.remove(group);
      group.traverse((x) => (x as THREE.Mesh).geometry?.dispose());
      bar.remove();
      hud.hint('');
      hud.reticle.className = 'g-reticle';
      resolve({ corners: done!, floorY: y, height });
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
      const h = heightKnown ? height : seenHeight();
      if (h !== null) {
        height = h;
        finish();
      } else setMode('ceiling');
    };
    /** Kolmesta kulmasta täydennetään suorakulmio, koska neljäs nurkka on usein piilossa. */
    const fourth = (): P2 | null => {
      if (corners.length !== 3) return null;
      const [p, q, r] = corners;
      return { x: p.x + r.x - q.x, z: p.z + r.z - q.z };
    };
    const addCorner = () => {
      if (!point) return hud.toast(heightKnown ? 'Osoita nurkkaan lattiassa tai katossa.' : 'Osoita lattian nurkkaan.', 2);
      const f = corners[0];
      if (corners.length >= 3 && Math.hypot(point.x - f.x, point.z - f.z) < 0.35) return closeRoom();
      corners.push(point);
      navigator.vibrate?.(40);
      setMode(heightKnown ? 'corners' : 'top');
    };
    const setTop = () => {
      heightKnown = true;
      navigator.vibrate?.(40);
      setMode('corners');
    };
    const closeRoom = () => {
      const extra = fourth();
      const c = cleanCorners(extra ? [...corners, extra] : corners);
      if (!c) {
        hud.toast('Kulmista ei synny huonetta. Kierrä ne järjestyksessä seinää pitkin.', 3.5);
        return;
      }
      accept(c);
    };

    const bManual = btn('Merkitse itse', 'secondary', () => {
      corners = [];
      const h = seenHeight();
      heightKnown = h !== null;
      if (h !== null) height = h;
      setMode('corners');
    });
    const bUse = btn('Muuta huone', '', () => fit && accept(cleanCorners(fit.corners) ?? fit.corners));
    const bUndo = btn('Kumoa', 'secondary', () => {
      corners.pop();
      if (mode === 'top') return setMode('corners');
      if (!corners.length) heightKnown = false;
      refresh();
    });
    const bAdd = btn('Lisää kulma', '', addCorner);
    const bTop = btn('Katto on tässä', '', setTop);
    const bClose = btn('Valmis', '', closeRoom);
    const bCeil = btn('Katto on tässä', '', finish);
    hud.root.append(bar);

    function refresh(): void {
      bManual.hidden = mode !== 'auto';
      bUse.hidden = mode !== 'auto' || !fit;
      bUndo.hidden = (mode !== 'corners' && mode !== 'top') || !corners.length;
      bTop.hidden = mode !== 'top';
      bAdd.hidden = mode !== 'corners';
      bClose.hidden = mode !== 'corners' || corners.length < 3;
      bCeil.hidden = mode !== 'ceiling';
      hud.reticle.className = `g-reticle${mode === 'auto' ? ' none' : ''}`;
    }
    refresh();

    const hint = (): string => {
      if (mode === 'ceiling') return 'Osoita seinän ja katon rajaan ja paina nappia.';
      if (mode === 'top') return 'Nosta puhelinta: osoita saman nurkan yläpäähän, katon rajaan.';
      if (mode === 'corners') {
        if (!corners.length) return `${view.kind === 'gyro' ? 'Seiso paikallasi. ' : ''}Etsi nurkka, jonka lattia näkyy, ja osoita sen alapäähän.`;
        if (corners.length < 3) return `Osoita seuraavaan nurkkaan. Jos sohva on tiellä, osoita nurkkaan katossa. (${corners.length} merkitty)`;
        return corners.length === 3 ? 'Neljäs nurkka (keltainen) on arvio. Paina Valmis tai lisää kulmia.' : 'Kun olet kiertänyt huoneen, paina Valmis.';
      }
      if (view.lost) return 'Liikuta puhelinta rauhallisesti puolelta toiselle.';
      if (view.floorY() === null) return 'Näytä puhelimelle lattiaa ja liikuta sitä hitaasti.';
      if (fit?.known.every(Boolean)) return 'Huone löytyi. Jos viivat osuvat seiniin, paina Muuta huone.';
      if (fit) return 'Kolme seinää löytyi, neljäs (keltainen) on arvio. Näytä sekin tai jatka näin.';
      const n = walls.length;
      if (n) return 'Seinä löytyi. Käänny ja näytä muutkin seinät yksi kerrallaan, noin 1–4 metrin päästä.';
      return t > 25
        ? 'Seinää ei vielä löydy. Astele sivuttain sitä katsoen tai merkitse nurkat itse.'
        : 'Lattia löytyi. Katso seinää silmien korkeudelta ja astele samalla hitaasti sivulle.';
    };

    view.onSelect = () => (mode === 'corners' ? addCorner() : mode === 'top' ? setTop() : undefined);
    view.onFrame = (dt) => {
      t += dt;
      const cam = view.camera;
      if (!view.lost && startY === null) startY = cam.position.y;
      o.setFromMatrixPosition(cam.matrixWorld);
      d.set(0, 0, -1).transformDirection(cam.matrixWorld);
      const y = floorY();
      walls = view.walls();
      glow.update(mode === 'auto' ? view.planes() : []);
      dots.points.visible = mode === 'auto';
      dots.update(dt, view.depth);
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
        const h = seenHeight() ?? DEFAULT_H;
        if (fit) outline.box(fit.corners, y, h, (i) => !fit!.known[i]);
        else
          for (const w of walls) {
            const V = (p: P2, dy: number) => new THREE.Vector3(p.x, y + dy, p.z);
            outline.line(V(w.a, 0), V(w.b, 0));
            outline.line(V(w.a, 0), V(w.a, 2));
            outline.line(V(w.b, 0), V(w.b, 2));
            outline.line(V(w.a, 2), V(w.b, 2));
          }
      } else if (mode === 'top') {
        // Korkeus luetaan siitä, missä katse ohittaa viimeksi merkityn nurkan pystylinjan.
        const c = corners[corners.length - 1];
        const dist = Math.hypot(c.x - o.x, c.z - o.z);
        height = clamp(o.y - y + (dist * d.y) / Math.max(0.05, Math.hypot(d.x, d.z)), 1.9, 6);
        const top = new THREE.Vector3(c.x, y + height, c.z);
        outline.line(new THREE.Vector3(c.x, y, c.z), top);
        cursor.visible = true;
        cursor.position.copy(top);
        cursor.scale.setScalar(clamp(dist * 0.35, 0.8, 3));
      } else if (mode === 'corners') {
        // Alaspäin osoittaessa käytetään lattiaa, ylöspäin kattoa: katon nurkat näkyvät huonekalujen yli.
        const plane = d.y > 0 && heightKnown ? y + height : y;
        const k = Math.abs(d.y) > 0.03 ? (plane - o.y) / d.y : -1;
        const p = k > 0 && k < MAX_REACH ? { x: o.x + d.x * k, z: o.z + d.z * k } : null;
        point = p && snapToWalls(p, walls);
        const h = heightKnown ? height : 0;
        const extra = fourth();
        if (extra) outline.box([...corners, extra], y, h, (i) => i >= 2);
        else outline.box(corners, y, h, () => false, false);
        if (point) {
          const V = (q: P2, dy: number) => new THREE.Vector3(q.x, dy, q.z);
          cursor.visible = true;
          cursor.position.copy(V(point, plane));
          cursor.scale.setScalar(clamp(k * 0.35, 0.8, 3));
          outline.line(V(point, y), V(point, y + (h || 0.5)), true);
          if (corners.length && !extra) outline.line(V(corners[corners.length - 1], plane), V(point, plane), true);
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
