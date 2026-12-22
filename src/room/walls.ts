import * as THREE from 'three';
import { NOISE, creatureMat, premultMat, rand } from '../games/fx';
import type { P2 } from './geom';

const BRICK_W = 0.36;
const BRICK_H = 0.17;
/** Lattian laatat ovat isompia kuin seinän tiilet. */
const SLAB_W = 0.58;
const SLAB_H = 0.42;
/** Seinän paksuus: reiän reunoissa näkyvät tiilten kyljet. */
const THICK = 0.2;
/** Tätä alemmat tiilet eivät murru, jotta huonekalut ja lattian raja pysyvät näkyvissä. */
export const PARAPET_M = 0.85;
export const MAX_SPOTS = 3;

const SURFACE_FRAG = /* glsl */ `
  varying vec3 vL; uniform vec3 uEye; uniform vec2 uB,uN,uSize; uniform sampler2D uCells;
  uniform float uReveal,uOpen,uFake,uFloor; uniform vec3 uSpots[${MAX_SPOTS}];
  ${NOISE}
  vec2 cellOf(vec2 p){ float r=floor(p.y/uB.y); return vec2(floor(p.x/uB.x+mod(r,2.)*.5),r); }
  vec4 cell(vec2 c){ return texelFetch(uCells,ivec2(clamp(c,vec2(0.),uN-1.)),0); }
  bool solid(vec2 p){ if(p.x<0.||p.y<0.||p.x>uSize.x||p.y>uSize.y) return uOpen<.5; return cell(cellOf(p)).r<.5; }
  vec3 stone(vec2 p,vec2 c){ float h=hash(c+3.1); float n=fbm(p*9.+h*20.);
    vec3 s=mix(vec3(.30,.33,.42),vec3(.52,.50,.55),h*.7+n*.4); return s*(.62+.6*n); }
  void main(){
    vec2 p=vL.xy; vec2 c=cellOf(p); vec4 k=cell(c);
    if(k.r<.5){
      vec2 f=vec2(fract(p.x/uB.x+mod(c.y,2.)*.5),fract(p.y/uB.y))*uB; vec2 e=min(f,uB-f);
      float edge=min(e.x,e.y)+.006*(vnoise(p*40.)-.5);
      float seam=1.-smoothstep(.004,.013,edge);
      // Muutos leviää seinissä alhaalta ylös ja lattiassa keskeltä reunoille loistavana rintamana.
      float far=mix(p.y/uSize.y,length(p-uSize*.5)/length(uSize*.5),uFloor);
      float w=uReveal*1.5-far+.22*(vnoise(p*3.)-.5);
      float on=smoothstep(0.,.12,w); float front=exp(-abs(w-.04)*22.);
      vec3 st=stone(p,c)*(1.-.62*seam); st+=vec3(.22,.20,.26)*smoothstep(.03,.010,f.y>uB.y*.5?uB.y-f.y:1.);
      float moss=smoothstep(.56,.74,fbm(p*2.1+7.)); st=mix(st,vec3(.20,.34,.25)*(.6+seam),moss*.65);
      vec3 base=vec3(.62,.60,.56)*(.86+.14*vnoise(p*2.));
      vec2 wd=vec2(floor(p.y/.14),p.x); vec3 wood=vec3(.42,.30,.21)*(.7+.25*hash(vec2(wd.x,floor(p.x/1.4+hash(vec2(wd.x,2.)))))+.2*vnoise(vec2(p.y*30.,p.x*2.)))*(.6+.4*smoothstep(0.,.05,abs(fract(p.y/.14)-.5)));
      base=mix(base,wood,uFloor);
      // Lattiat ovat usein seiniä tummempia ja kirjavampia: hieman peittävämpi kivi näkyy silti, ja oikeat esineet erottuvat läpi.
      float a=on*(mix(.46,.52,uFloor)+.30*seam+.14*moss);
      vec3 col=st*a; col=mix(col,base*(1.-a)+col,uFake); a=mix(a,1.,uFake);
      float glow=0.; for(int i=0;i<${MAX_SPOTS};i++){ vec2 q=p-uSpots[i].xy; glow+=uSpots[i].z*exp(-dot(q,q)*9.); }
      col+=vec3(1.,.80,.42)*glow*(seam*1.5+.22)*(.75+.25*sin(uT*4.));
      col+=vec3(.78,.30,1.)*k.g*(seam*1.8+.18)*(.6+.4*sin(uT*21.+p.x*8.));
      col+=vec3(.55,.80,1.)*front*(seam+.25);
      gl_FragColor=vec4(col,a); return;
    }
    vec3 d=vL-uEye; if(d.z>-.001) discard;
    vec2 step_=d.xy/-d.z*${THICK.toFixed(2)}/16.; vec2 q=p;
    for(int i=0;i<16;i++){ q+=step_; if(solid(q)){
      float z=float(i+1)/16.; vec2 qc=cellOf(q);
      gl_FragColor=vec4(mix(stone(q*1.3,qc)*.75,vec3(1.,.66,.52),z*z*.6),1.); return; } }
    discard;
  }`;

/** Yksi murrettava pinta (seinä tai katto): tiilien tila on tekstuurissa, yksi kuvapiste per tiili. */
export class Surface {
  readonly mesh: THREE.Mesh;
  readonly cols: number;
  readonly rows: number;
  readonly normal: THREE.Vector3;
  readonly spots = Array.from({ length: MAX_SPOTS }, () => new THREE.Vector3());
  private readonly data: Uint8Array;
  private readonly tex: THREE.DataTexture;
  private readonly inv = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  private readonly bw: number;
  private readonly bh: number;
  private hot = false;

  constructor(
    readonly origin: THREE.Vector3,
    readonly ax: THREE.Vector3,
    readonly ay: THREE.Vector3,
    readonly width: number,
    readonly height: number,
    shape: P2[] | null,
    private readonly minV: number,
    common: Record<string, THREE.IUniform>,
    floor = false,
  ) {
    this.normal = ax.clone().cross(ay);
    const nx = Math.max(1, Math.round(width / (floor ? SLAB_W : BRICK_W)));
    this.rows = Math.max(1, Math.round(height / (floor ? SLAB_H : BRICK_H)));
    this.cols = nx + 1;
    this.bw = width / nx;
    this.bh = height / this.rows;
    this.data = new Uint8Array(this.cols * this.rows * 4);
    this.tex = new THREE.DataTexture(this.data, this.cols, this.rows);
    this.tex.needsUpdate = true;
    const g = shape
      ? new THREE.ShapeGeometry(new THREE.Shape(shape.map((p) => new THREE.Vector2(p.x, p.z))))
      : new THREE.PlaneGeometry(width, height).translate(width / 2, height / 2, 0);
    const m = premultMat(
      `varying vec3 vL; void main(){ vL=position; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }`,
      SURFACE_FRAG,
      {
        ...common,
        uFloor: { value: floor ? 1 : 0 },
        uEye: { value: this.eye },
        uB: { value: new THREE.Vector2(this.bw, this.bh) },
        uN: { value: new THREE.Vector2(this.cols, this.rows) },
        uSize: { value: new THREE.Vector2(width, height) },
        uCells: { value: this.tex },
        uSpots: { value: this.spots },
      },
      { transparent: false, depthWrite: true, blending: THREE.NoBlending },
    );
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.matrix.makeBasis(ax, ay, this.normal).setPosition(origin);
    this.inv.copy(this.mesh.matrix).invert();
    // Ehjä pinta piirretään ensin ja kirjoittaa syvyyden, joten toinen maailma näkyy vain rei'istä.
    this.mesh.renderOrder = -200;
    this.mesh.frustumCulled = false;
    // Reiän reunat piirretään sen silmän kohdalta, jolle kuva on menossa.
    this.mesh.onBeforeRender = (_r, _s, cam) => void this.eye.setFromMatrixPosition(cam.matrixWorld).applyMatrix4(this.inv);
  }

  update(dt: number): void {
    if (!this.hot) return;
    this.hot = false;
    for (let i = 1; i < this.data.length; i += 4) {
      if (!this.data[i]) continue;
      this.data[i] = Math.max(0, this.data[i] - dt * 200);
      this.hot ||= this.data[i] > 0;
    }
    this.tex.needsUpdate = true;
  }

  dispose(): void {
    this.tex.dispose();
  }

  local(p: THREE.Vector3): THREE.Vector2 {
    const q = p.clone().applyMatrix4(this.inv);
    return new THREE.Vector2(q.x, q.y);
  }
  world(u: number, v: number, inward = 0): THREE.Vector3 {
    return this.origin.clone().addScaledVector(this.ax, u).addScaledVector(this.ay, v).addScaledVector(this.normal, inward);
  }

  private index(u: number, v: number): number {
    const r = Math.min(this.rows - 1, Math.max(0, Math.floor(v / this.bh)));
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor(u / this.bw + (r % 2) * 0.5)));
    return (r * this.cols + c) * 4;
  }
  isOpen(u: number, v: number): boolean {
    return this.data[this.index(u, v)] > 0;
  }

  private *near(u: number, v: number, radius: number): Generator<{ i: number; u: number; v: number; d: number }> {
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const cu = (c + 0.5 - (r % 2) * 0.5) * this.bw;
        const cv = (r + 0.5) * this.bh;
        const d = Math.hypot(cu - u, cv - v);
        if (d <= radius) yield { i: (r * this.cols + c) * 4, u: cu, v: cv, d };
      }
  }

  /** Lämmittää tiilten saumat: varoitus siitä, että jokin on tulossa läpi. */
  heat(u: number, v: number, radius: number, power: number): void {
    for (const n of this.near(u, v, radius)) {
      this.data[n.i + 1] = Math.max(this.data[n.i + 1], power * 255 * (1 - (n.d / radius) ** 2));
    }
    this.hot = true;
  }

  /** Murtaa osuman kohdalla olevan tiilen ja muut säteen sisältä, ja palauttaa niiden paikat maailmassa. */
  smash(u: number, v: number, radius: number): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    // Ison laatan keskikohta voi jäädä säteen ulkopuolelle, vaikka osuma on laatassa.
    const own = this.index(u, v);
    for (const n of this.near(u, v, Math.max(radius, Math.hypot(this.bw, this.bh)))) {
      if ((n.d > radius && n.i !== own) || this.data[n.i] || n.v < this.minV) continue;
      this.data[n.i] = 255;
      out.push(this.world(n.u, n.v, -0.05));
    }
    if (out.length) {
      this.heat(u, v, radius + 0.45, 0.8);
      this.tex.needsUpdate = true;
    }
    return out;
  }
}

/** Huoneen kuori: seinät, katto ja lattia. */
export class Shell {
  readonly group = new THREE.Group();
  readonly walls: Surface[];
  readonly ceiling: Surface;
  readonly floor: Surface;
  readonly reveal = { value: 0 };
  readonly open = { value: 0 };
  private readonly fake: { value: number };

  constructor(corners: P2[], height: number, fake: boolean) {
    this.fake = { value: fake ? 1 : 0 };
    const common = { uReveal: this.reveal, uOpen: this.open, uFake: this.fake };
    const up = new THREE.Vector3(0, 1, 0);
    this.walls = corners.map((a, i) => {
      const b = corners[(i + 1) % corners.length];
      const ax = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
      const len = ax.length();
      return new Surface(new THREE.Vector3(a.x, 0, a.z), ax.divideScalar(len), up, len, height, null, PARAPET_M, common);
    });
    // Katon akselit ensimmäisen seinän suuntaan, jotta tiilirivit ovat linjassa huoneen kanssa.
    const X = this.walls[0].ax;
    const Y = this.walls[0].normal;
    // Vaakapinnan monikulmio omissa akseleissaan; akselien ristitulo osoittaa huoneeseen päin.
    const flat = (A: THREE.Vector3, B: THREE.Vector3, y: number, floor: boolean) => {
      const uv = corners.map((p) => ({ x: p.x * A.x + p.z * A.z, z: p.x * B.x + p.z * B.z }));
      const u0 = Math.min(...uv.map((p) => p.x));
      const v0 = Math.min(...uv.map((p) => p.z));
      const local = uv.map((p) => ({ x: p.x - u0, z: p.z - v0 }));
      const o = A.clone().multiplyScalar(u0).addScaledVector(B, v0).setY(y);
      return new Surface(o, A.clone(), B.clone(), Math.max(...local.map((p) => p.x)), Math.max(...local.map((p) => p.z)), local, 0, common, floor);
    };
    this.ceiling = flat(X, Y, height, false);
    this.floor = flat(X, Y.clone().negate(), 0, true);
    for (const s of this.surfaces) this.group.add(s.mesh);
  }

  /** Lasitilassa kamerakuva on samassa kuvassa muurin alla; muuten selain yhdistää ne. */
  overPhoto(on: boolean): void {
    for (const s of this.surfaces) (s.mesh.material as THREE.ShaderMaterial).blending = on ? THREE.CustomBlending : THREE.NoBlending;
  }

  get surfaces(): Surface[] {
    return [...this.walls, this.ceiling, this.floor];
  }
  /** Pinta osuman numerolla: -1 = katto, -2 = lattia. */
  surface(i: number): Surface | null {
    return i === -1 ? this.ceiling : i === -2 ? this.floor : (this.walls[i] ?? null);
  }
  update(dt: number): void {
    for (const s of this.surfaces) s.update(dt);
  }
  dispose(): void {
    for (const s of this.surfaces) s.dispose();
  }
}

/** Irronneet tiilet: lentävät, pomppaavat lattiasta ja häviävät. */
export class Rubble {
  readonly mesh: THREE.InstancedMesh;
  private readonly items: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; life: number }[] = [];
  private next = 0;
  private readonly o = new THREE.Object3D();

  constructor(private readonly max = 140) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(BRICK_W * 0.92, BRICK_H * 0.9, THICK * 0.8),
      creatureMat({
        surf: `float n=fbm(vP.xy*14.+vI*30.+vP.z*9.); col=mix(vec3(.30,.33,.42),vec3(.52,.50,.55),n)*(.55+.55*clamp(N.y*.6+.5,0.,1.))*(.7+.5*n); col+=vec3(1.,.6,.4)*rim*.25;`,
      }),
      max,
    );
    this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) {
      this.items.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), life: 0 });
    }
    this.update(0, () => false);
  }

  add(p: THREE.Vector3, push: THREE.Vector3, facing: number): void {
    const it = this.items[this.next];
    this.next = (this.next + 1) % this.max;
    it.p.copy(p);
    it.v.copy(push).multiplyScalar(rand(0.6, 1.4)).add(new THREE.Vector3(rand(-0.4, 0.4), rand(0, 1.2), rand(-0.4, 0.4)));
    it.r.set(0, facing, 0);
    it.w.set(rand(-4, 4), rand(-4, 4), rand(-4, 4));
    it.life = 4;
  }

  /** onFloor kertoo, onko piste huoneen lattian yllä (muuten tiili putoaa pilviin). */
  update(dt: number, onFloor: (p: THREE.Vector3) => boolean): void {
    this.items.forEach((it, i) => {
      it.life = Math.max(0, it.life - dt);
      if (it.life) {
        it.v.y -= 7 * dt;
        it.p.addScaledVector(it.v, dt);
        if (it.p.y < 0.08 && it.v.y < 0 && it.p.y > -0.4 && onFloor(it.p)) {
          it.p.y = 0.08;
          it.v.set(it.v.x * 0.5, -it.v.y * 0.3, it.v.z * 0.5);
          it.w.multiplyScalar(0.4);
        }
        it.r.x += it.w.x * dt;
        it.r.y += it.w.y * dt;
        it.r.z += it.w.z * dt;
      }
      this.o.position.copy(it.p);
      this.o.rotation.copy(it.r);
      this.o.scale.setScalar(Math.min(1, it.life));
      this.o.updateMatrix();
      this.mesh.setMatrixAt(i, this.o.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
