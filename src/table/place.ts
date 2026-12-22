import * as THREE from 'three';
import { clamp, premultMat, rgb, shared } from '../games/fx';
import type { Hud } from '../games/hud';
import type { P2 } from '../room/geom';
import type { GyroView, SeenPlane, XrView } from '../room/view';
import { type Spot, fitBoard, squareYaw, toBoard } from './fit';
import { circle, freeTree } from './kit';
import { DESK_HALF, DESK_SIZE, type DeskView } from './view';

/** Mihin pelilauta tulee: juuren asento sekä pöydän reuna laudan yksiköissä. */
export interface Placement {
  matrix: THREE.Matrix4;
  half: number;
  outline: P2[];
}

/** Näin paljon puhelimen alapuolella oleva pinta on jo lattia, ei pöytä. */
const FLOOR_BELOW = 0.95;
/** Pinta puhelimen alapuolella, jos pöytää ei löydy ja korkeus säädetään käsin. */
const GUESS_BELOW = 0.45;
const GUESS_HALF = 0.3;

const flat = (y: number, s: Spot): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(s.yaw).setPosition(s.x, y, s.z);

function worldPoly(p: SeenPlane): P2[] {
  const v = new THREE.Vector3();
  return p.polygon.map((q) => {
    v.set(q.x, 0, q.z).applyMatrix4(p.matrix);
    return { x: v.x, z: v.z };
  });
}

/** Hohtava pelilaudan paikka ja pöydän tunnistettu reuna. */
class Ghost {
  readonly group = new THREE.Group();
  readonly disc: THREE.Mesh;
  private readonly edge: THREE.Mesh;
  constructor(accent: number) {
    const c = { value: rgb(accent) };
    this.disc = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 2.1).rotateX(-Math.PI / 2),
      premultMat(
        `varying vec2 vL; void main(){ vL=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; uniform vec3 uC; void main(){ float r=length(vL), a=atan(vL.y,vL.x); if(r>1.) discard;
          float i=smoothstep(.03,.0,abs(r-.96))+.5*smoothstep(.015,.0,abs(r-.86));
          i+=.8*step(.87,r)*step(r,.95)*step(.5,fract(a*24./6.2832+uT*.4));
          vec2 g=abs(fract(vL*5.)-.5); i+=.25*smoothstep(.46,.5,max(g.x,g.y))*(1.-r);
          gl_FragColor=vec4(uC*(i+.12+.08*sin(uT*3.-r*8.)),.22); }`,
        { uC: c },
        { depthTest: false },
      ),
    );
    this.disc.renderOrder = 61;
    this.edge = new THREE.Mesh(
      new THREE.BufferGeometry(),
      premultMat(
        `varying vec2 vL; void main(){ vL=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; void main(){ vec2 g=abs(fract(vL*12.)-.5); float l=smoothstep(.42,.5,max(g.x,g.y)); gl_FragColor=vec4(vec3(.5,.9,1.)*(l*.4+.08),.05); }`,
        {},
        { depthTest: false },
      ),
    );
    this.edge.renderOrder = 60;
    this.edge.frustumCulled = false;
    this.group.add(this.disc, this.edge);
  }
  show(m: THREE.Matrix4 | null, half: number, y: number, poly: P2[] | null): void {
    this.disc.visible = !!m;
    if (m) {
      m.decompose(this.disc.position, this.disc.quaternion, this.disc.scale);
      this.disc.scale.setScalar(half);
      this.disc.position.y += 0.003;
    }
    this.edge.visible = !!poly;
    if (!poly) return;
    this.edge.geometry.dispose();
    this.edge.geometry = new THREE.ShapeGeometry(new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, -p.z)))).rotateX(-Math.PI / 2);
    this.edge.position.y = y;
  }
}

/** Mallipöytä: paikka on valmiina. */
export function deskPlacement(_v: DeskView): Placement {
  const { w, d } = DESK_SIZE;
  const k = 1 / DESK_HALF;
  return { matrix: new THREE.Matrix4(), half: DESK_HALF, outline: [{ x: -w * k, z: -d * k }, { x: w * k, z: -d * k }, { x: w * k, z: d * k }, { x: -w * k, z: d * k }] };
}

/**
 * Etsii pöydän ja antaa pelaajan valita paikan osoittamalla. Pöydän reunat tulevat tunnistetusta tasosta.
 * Jos tasoa ei löydy, kelpaa osumatestin piste tai käsin säädetty korkeus.
 */
export function placeBoard(view: XrView | GyroView, hud: Hud, accent: number): Promise<Placement> {
  const ghost = new Ghost(accent);
  view.scene.add(ghost.group);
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
  const o = new THREE.Vector3();
  const d = new THREE.Vector3();
  let zoom = 1;
  let t = 0;
  /** Käsin säädetty pinnan korkeus; kameranäkymässä pintoja ei tunnisteta, joten se on aina käytössä. */
  let manualY: number | null = view.kind === 'gyro' ? view.camera.position.y - GUESS_BELOW : null;
  let found: { y: number; spot: Spot; poly: P2[] | null } | null = null;
  let buzzed = false;

  return new Promise((resolve) => {
    const accept = () => {
      if (!found) return hud.toast('Osoita ensin pöytään.', 2);
      const { y, spot, poly } = found;
      view.onFrame = view.onSelect = null;
      view.scanDone();
      view.scene.remove(ghost.group);
      freeTree(ghost.group);
      bar.remove();
      hud.hint('');
      navigator.vibrate?.(50);
      const matrix = flat(y, spot);
      resolve({ matrix, half: spot.half, outline: poly ? toBoard(poly, spot) : circle(1.3) });
    };
    const lower = btn('Alemmas', 'secondary', () => (manualY = Math.max((manualY ?? 0) - 0.04, view.camera.position.y - 1.5)));
    const higher = btn('Ylemmäs', 'secondary', () => (manualY = Math.min((manualY ?? 0) + 0.04, view.camera.position.y - 0.12)));
    const hand = btn('Aseta käsin', 'secondary', () => (manualY = view.camera.position.y - GUESS_BELOW));
    btn('−', 'secondary g-small', () => (zoom = Math.max(0.5, zoom / 1.15)));
    btn('+', 'secondary g-small', () => (zoom = Math.min(2, zoom * 1.15)));
    const go = btn('Pelaa tässä', '', accept);
    hud.root.append(bar);
    hud.reticle.className = 'g-reticle';
    view.onSelect = accept;

    const search = (): typeof found => {
      const on = (y: number): P2 | null => {
        const k = d.y < -0.05 ? (y - o.y) / d.y : -1;
        return k > 0.05 && k < 5 ? { x: o.x + d.x * k, z: o.z + d.z * k } : null;
      };
      if (manualY !== null) {
        const p = on(manualY);
        return p && { y: manualY, poly: null, spot: { ...p, half: GUESS_HALF * zoom, yaw: squareYaw(0, p, o) } };
      }
      let best: typeof found = null;
      for (const pl of view.planes()) {
        if (pl.info.kind !== 'flat' || pl.info.y > o.y - 0.1) continue;
        const p = on(pl.info.y);
        // Ylin osoitettu pinta voittaa: pöytä on lattian edessä.
        if (!p || (best && best.y > pl.info.y)) continue;
        const poly = worldPoly(pl);
        const spot = fitBoard(poly, p, o);
        if (!spot || Math.hypot(spot.x - p.x, spot.z - p.z) > spot.half + 0.25) continue;
        best = { y: pl.info.y, poly, spot: { ...spot, half: spot.half * zoom } };
      }
      const c = (view as XrView).centre;
      // Osumatestin piste on usein valmis ennen kuin tason reunat ovat; se voittaa myös takana näkyvän lattian.
      if (c && (!best || c.y > best.y + 0.15)) best = { y: c.y, poly: null, spot: { x: c.x, z: c.z, half: GUESS_HALF * zoom, yaw: squareYaw(0, c, o) } };
      return best;
    };

    view.onFrame = (dt) => {
      t += dt;
      shared.uT.value += dt;
      o.setFromMatrixPosition(view.camera.matrixWorld);
      d.set(0, 0, -1).transformDirection(view.camera.matrixWorld);
      const f = view.lost ? null : search();
      if (f && found && found.y === f.y) {
        // Paikka seuraa osoitusta pehmeästi, ettei lauta tärise käden mukana.
        const k = 1 - Math.exp(-dt * 12);
        f.spot.x = found.spot.x + (f.spot.x - found.spot.x) * k;
        f.spot.z = found.spot.z + (f.spot.z - found.spot.z) * k;
        f.spot.half = found.spot.half + (f.spot.half - found.spot.half) * k;
      }
      found = f;
      if (f && !buzzed) navigator.vibrate?.(40);
      buzzed ||= !!f;
      ghost.show(f && flat(f.y, f.spot), f?.spot.half ?? 1, f?.y ?? 0, f?.poly ?? null);
      go.disabled = !f;
      lower.hidden = higher.hidden = manualY === null;
      hand.hidden = manualY !== null || !!f || t < 10;
      const cm = f ? Math.round(clamp(f.spot.half * 2, 0, 9) * 100) : 0;
      hud.hint(
        view.lost
          ? 'Liikuta puhelinta rauhallisesti puolelta toiselle.'
          : manualY !== null
            ? view.kind === 'gyro'
              ? 'Istu paikallasi ja osoita pöydän keskelle. Säädä korkeutta, kunnes kehä näyttää makaavan pöydällä.'
              : 'Osoita pöydän keskelle ja säädä korkeutta. Kiertele hieman: kehän pitää pysyä pöydällä.'
            : !f
              ? t > 10
                ? 'Pöytää ei vielä löydy. Laita sille lehti tai kuviollinen liina ja liikuta puhelinta sivuttain.'
                : 'Osoita pöytää noin puolen metrin päästä ja liikuta puhelinta hitaasti sivuttain.'
              : o.y - f.y > FLOOR_BELOW
                ? 'Tämä taitaa olla lattia. Osoita pöytää, tai pelaa lattialla.'
                : f.poly
                  ? `Pöytä löytyi. Pelilauta on ${cm} cm leveä.`
                  : `Pinta löytyi. Liikuta puhelinta vielä, niin pöydän reunatkin tunnistuvat.`,
      );
      hud.endFrame();
    };
  });
}
