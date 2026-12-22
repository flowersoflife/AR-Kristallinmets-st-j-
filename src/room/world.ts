import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Ring, SkyDome, creatureMat, loft, rand } from '../games/fx';
import { manta, whale } from '../games/sealife';

const HAZE = 'vec3(.86,.56,.60)';
const SUN = 'normalize(vec3(.55,.20,-.80))';

const SKY = /* glsl */ `
vec4 sky(vec3 d){
  float h=d.y; vec3 sd=${SUN}; float s=max(dot(d,sd),0.);
  vec3 col=mix(vec3(1.,.66,.46),vec3(.66,.34,.62),smoothstep(0.,.26,h));
  col=mix(col,vec3(.13,.13,.42),smoothstep(.16,.8,h));
  // Tähdet lakialueella.
  vec2 sp=d.xz/(1.+max(h,0.))*46.; vec2 si=floor(sp); float sh=hash(si); vec2 sf=fract(sp)-.5-(vec2(hash(si+7.),hash(si+3.))-.5)*.7;
  col+=vec3(.9,.95,1.)*smoothstep(.09,.0,length(sf))*step(.80,sh)*smoothstep(.22,.6,h)*(.6+.4*sin(uT*2.+sh*90.));
  // Rengasplaneetta.
  vec3 pd=normalize(vec3(-.62,.46,-.55)); vec3 px=normalize(cross(vec3(.25,1.,.1),pd)); vec3 py=cross(pd,px);
  vec2 q=vec2(dot(d,px),dot(d,py))/.17; float r=length(q); float front=step(0.,dot(d,pd));
  vec2 rq=vec2(q.x*.94+q.y*.34,(q.y*.94-q.x*.34)*4.2); float rr=length(rq);
  float ring=smoothstep(1.28,1.34,rr)*smoothstep(2.15,2.05,rr)*(.55+.45*sin(rr*34.))*front;
  float disc=smoothstep(1.,.985,r)*front;
  if(disc>0.){ vec3 n=vec3(q,sqrt(max(0.,1.-r*r))); float li=clamp(dot(n,normalize(vec3(.75,-.1,.55))),0.,1.);
    vec3 pc=mix(vec3(.42,.30,.62),vec3(.98,.74,.70),fbm(vec2(q.x*1.2,q.y*7.+fbm(q*3.)*1.6)));
    col=mix(col,pc*(.12+1.1*li)+vec3(.5,.3,.6)*pow(1.-n.z,3.)*.5,disc); }
  col=mix(col,vec3(1.,.84,.74),ring*.75*(1.-disc*step(rq.y,0.)));
  // Aurinko ja hehku.
  col+=vec3(1.,.72,.42)*(pow(s,10.)*.38+pow(s,120.)*.8)+vec3(1.,.95,.8)*smoothstep(.9988,.9993,s);
  if(h>0.){ vec2 p=d.xz/(h+.16); float c=fbm(p*.8+vec2(uT*.012,0.)); c=smoothstep(.42,.75,c+.25*vnoise(p*3.));
    col=mix(col,vec3(1.,.74,.66)+vec3(.25,.16,.05)*pow(s,4.),c*.55*smoothstep(.02,.2,h)); }
  else { // Pilvimeri alhaalla.
    float t=1./max(-h,.012); vec2 p=d.xz*t*.55+uCam.xz*.02+vec2(uT*.02,0.);
    float c=fbm(p+fbm(p*1.7)*1.3); float c2=fbm(p+vec2(.10,-.14)+fbm(p*1.7)*1.3);
    float li=clamp((c-c2)*3.5+.5,0.,1.);
    vec3 cl=mix(vec3(.36,.24,.50),vec3(1.,.76,.68),li*.75+c*.35);
    col=mix(col,cl,smoothstep(0.,-.10,h)); col+=vec3(1.,.6,.35)*pow(s,8.)*.3; }
  return vec4(col,1.);
}`;

/** Leijuva saari: ruohoinen laki, kallioinen alapuoli ja kuusia. */
function islandGeometry(): THREE.BufferGeometry {
  const rock: Ring[] = [[-1.5, 0.03, 0.03], [-1.1, 0.22, 0.2, 0.05, 0], [-0.65, 0.5, 0.42, 0.02, 0.05], [-0.25, 0.86, 0.72], [-0.04, 1, 0.86], [0.05, 0.93, 0.8], [0.12, 0.6, 0.5], [0.15, 0.02, 0.02]];
  const parts = [loft(rock, 18, 3).rotateX(-Math.PI / 2)];
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4;
    const r = 0.12 + 0.62 * Math.sqrt(i / 16);
    const s = 0.7 + 0.6 * Math.abs(Math.sin(i * 7.3));
    parts.push(new THREE.ConeGeometry(0.07 * s, 0.34 * s, 6).translate(Math.cos(a) * r, 0.1 + 0.17 * s, Math.sin(a) * r * 0.85));
  }
  return mergeGeometries(parts);
}

const ISLAND_SURF = /* glsl */ `
  float li=clamp(dot(N,${SUN})*.6+.45,0.,1.); float up=smoothstep(.3,.7,N.y); float n=fbm(vP.xz*6.+vP.y*4.+vI*9.);
  vec3 rock=mix(vec3(.26,.18,.32),vec3(.62,.46,.50),n+.25*sin(vP.y*26.+n*7.)); vec3 grass=mix(vec3(.20,.42,.34),vec3(.62,.70,.36),n);
  float tree=step(.165,vP.y); col=mix(mix(rock,grass,up*step(-.12,vP.y)),vec3(.10,.27,.28)+n*.12,tree);
  col*=mix(vec3(.42,.36,.66),vec3(1.35,1.08,.88),li); col+=vec3(1.,.62,.45)*rim*.5;
  col=mix(col,${HAZE},1.-exp(-dist*.011)); `;

/** Linna omalla saarellaan: tornit, kartiokatot ja valaistut ikkunat. */
function castleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.42, 0.46, 0.4, 16).translate(0, 0.3, 0)];
  const tower = (x: number, z: number, r: number, h: number) => {
    parts.push(new THREE.CylinderGeometry(r, r * 1.08, h, 12).translate(x, 0.1 + h / 2, z));
    parts.push(new THREE.CylinderGeometry(r * 1.2, r, r * 0.4, 12).translate(x, 0.1 + h, z));
    parts.push(new THREE.ConeGeometry(r * 1.35, r * 3.4, 12).translate(x, 2.0 + 0.1 + h + r * 1.9, z).translate(0, -2, 0));
  };
  tower(0, 0, 0.17, 1.15);
  tower(0.36, 0.1, 0.11, 0.78);
  tower(-0.34, 0.16, 0.1, 0.66);
  tower(-0.12, -0.36, 0.12, 0.92);
  tower(0.2, 0.38, 0.09, 0.56);
  return mergeGeometries(parts);
}

/** Seinien takana avautuva maailma. Huoneen lattia on korkeudella 0 ja keskipiste origossa. */
export class SkyWorld {
  readonly group = new THREE.Group();
  readonly whale: THREE.Mesh;
  private readonly sky = new SkyDome(SKY);
  private readonly mantas: THREE.Mesh[] = [];
  private readonly islands: THREE.InstancedMesh;
  private readonly spots: { p: THREE.Vector3; s: number; yaw: number; ph: number }[] = [];
  private readonly o = new THREE.Object3D();
  private t = 0;
  /** Valaan ohilento: 0 = kaukana, 1 = ikkunan takana. */
  whaleNear = 0;

  constructor() {
    const m = this.sky.mesh.material as THREE.ShaderMaterial;
    // Taivas on aina taaimmaisena, mutta ehjät seinät peittävät sen syvyyspuskurin avulla.
    m.depthTest = true;
    this.sky.uniforms.uIn.value = 1;
    this.group.add(this.sky.mesh);

    const N = 13;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + rand(-0.15, 0.15);
      const d = [19, 48, 32, 75][i % 4] * rand(0.9, 1.15);
      this.spots.push({ p: new THREE.Vector3(Math.sin(a) * d, d * rand(-0.16, 0.16) - 1, -Math.cos(a) * d), s: d * rand(0.12, 0.2), yaw: rand(0, 6), ph: rand(0, 6) });
    }
    this.islands = new THREE.InstancedMesh(islandGeometry(), creatureMat({ surf: ISLAND_SURF, side: THREE.FrontSide }), N);
    this.islands.frustumCulled = false;
    this.group.add(this.islands);

    const home = this.spots[2];
    const castle = new THREE.Mesh(
      castleGeometry(),
      creatureMat({
        surf: `float li=clamp(dot(N,${SUN})*.6+.45,0.,1.); float roof=step(.05,N.y)*step(N.y,.8); float n=vnoise(vP.xy*40.);
          col=mix(vec3(.80,.72,.78)*(.8+.3*n),vec3(.32,.20,.52),roof); col*=mix(vec3(.45,.38,.70),vec3(1.3,1.05,.9),li);
          vec2 w=fract(vec2(vU.x*9.,vP.y*7.))-.5; float win=step(abs(w.x),.12)*step(abs(w.y),.22)*(1.-roof)*step(.35,hash(floor(vec2(vU.x*9.,vP.y*7.))));
          col=mix(col,vec3(1.,.86,.5),win); col+=vec3(1.,.62,.45)*rim*.4; col=mix(col,${HAZE},1.-exp(-dist*.009));`,
      }),
    );
    castle.scale.setScalar(home.s * 1.15);
    this.castle = castle;
    this.group.add(castle);

    for (let i = 0; i < 2; i++) {
      const r = manta(HAZE);
      r.scale.setScalar(0.75);
      this.mantas.push(r);
      this.group.add(r);
    }
    this.whale = whale(HAZE);
    this.group.add(this.whale);
    this.update(0);
  }
  private readonly castle: THREE.Mesh;

  update(dt: number): void {
    this.t += dt;
    const t = this.t;
    this.spots.forEach((s, i) => {
      this.o.position.copy(s.p);
      this.o.position.y += Math.sin(t * 0.25 + s.ph) * 0.5;
      this.o.rotation.set(0, s.yaw + t * 0.006, 0);
      this.o.scale.setScalar(s.s);
      this.o.updateMatrix();
      this.islands.setMatrixAt(i, this.o.matrix);
      if (i === 2) {
        this.castle.position.copy(this.o.position);
        this.castle.rotation.copy(this.o.rotation);
      }
    });
    this.islands.instanceMatrix.needsUpdate = true;
    this.mantas.forEach((m, i) => {
      const a = t * 0.16 + i * 2.6;
      const R = 9 + i * 4;
      m.position.set(Math.sin(a) * R, 1.8 + i * 1.5 + Math.sin(t * 0.4 + i) * 1.2, -Math.cos(a) * R);
      m.rotation.set(0, Math.PI / 2 - a, 0);
      m.rotateZ(-0.35);
    });
    const a = 2.2 + t * 0.07;
    const R = 46 - 27 * this.whaleNear;
    this.whale.position.set(Math.sin(a) * R, 7 - 4 * this.whaleNear + Math.sin(t * 0.3) * 1.5, -Math.cos(a) * R);
    this.whale.rotation.set(0, Math.PI / 2 - a, 0);
  }
}
