import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Ring, creatureMat, loft, premultMat, rgb, shared } from './fx';

/** Veden väri, johon kaukaiset kohteet häipyvät. Sama kuin taivaan horisontissa. */
export const WATER = new THREE.Vector3(0.02, 0.2, 0.29);

/** Valaistus ja etäisyyssumu; sumun väri vaihdetaan, kun olento lentää taivaalla eikä meressä. */
const lit = (fog: string) => /* glsl */ `
  float up=N.y*.5+.5; vec3 lit=mix(vec3(.26,.46,.54),vec3(.90,1.08,1.02),up*up);
  float cs=caustic(vW.xz*.55+vW.y*.2,uT*1.3)*smoothstep(.0,.7,N.y);
  col=col*lit+vec3(.65,1.,.9)*cs*.55*(.3+col); col+=vec3(.25,.75,.85)*rim*.55;
  col=mix(col,${fog},1.-exp(-dist*.021)); `;
const SEA_FOG = 'vec3(.02,.20,.29)';

const swim = (deform: string, surf: string, side: THREE.Side = THREE.FrontSide, fog = SEA_FOG) =>
  creatureMat({ deform, surf: surf + lit(fog), side });

/** Evä sivulle: renkaat [etäisyys tyvestä, puolijänne, paksuus, taaksepäin siirtymä, nousu]. */
function finPair(rings: Ring[], at: [number, number, number]): THREE.BufferGeometry[] {
  return [1, -1].map((s) => {
    const g = loft(rings.map(([z, c, t, back = 0, y = 0]): Ring => [z, c, t, back * s, y]), 8, 3);
    g.rotateY((s * Math.PI) / 2);
    g.translate(at[0] * s, at[1], at[2]);
    return g;
  });
}

/** Pystyevä. */
function dorsal(h: number, chord: number, back: number, y: number, z: number): THREE.BufferGeometry {
  const g = loft([[0, 0.05, chord / 2, 0, 0], [h * 0.6, 0.035, chord * 0.3, 0, -back * 0.6], [h, 0.01, chord * 0.06, 0, -back]], 8, 3);
  g.rotateX(-Math.PI / 2);
  g.scale(1, 1, -1);
  // Peilaus kääntää kolmiot; palautetaan suunta.
  const i = g.index!;
  for (let k = 0; k < i.count; k += 3) {
    const a = i.getX(k);
    i.setX(k, i.getX(k + 1));
    i.setX(k + 1, a);
  }
  g.computeVertexNormals();
  g.translate(0, y, z);
  return g;
}

function mesh(parts: THREE.BufferGeometry[], mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(mergeGeometries(parts), mat);
  m.frustumCulled = false;
  return m;
}

export function whale(fog = SEA_FOG): THREE.Mesh {
  return mesh(
    [
      loft([[-8, 0.1, 0.22, 0, 0.05], [-6.4, 0.32, 0.5, 0, 0.1], [-4.2, 0.72, 0.92, 0, 0.12], [-1.6, 1.25, 1.32, 0, 0.05], [1.4, 1.55, 1.5], [4, 1.5, 1.36, 0, -0.08], [6.1, 1.2, 1.0, 0, -0.1], [7.6, 0.72, 0.52, 0, -0.06], [8.2, 0.05, 0.05, 0, -0.05]], 22, 4),
      ...finPair([[0, 0.75, 0.16], [1.6, 0.62, 0.13, 0.5, -0.25], [3.4, 0.42, 0.08, 1.5, -0.5], [4.5, 0.06, 0.02, 2.3, -0.55]], [1.1, -0.55, 2.6]),
      ...finPair([[0, 0.55, 0.1], [1.1, 0.62, 0.08, 0.35], [2.2, 0.32, 0.04, 1.0], [2.8, 0.03, 0.01, 1.5]], [0.05, 0.05, -7.6]),
      dorsal(0.75, 1.0, 0.7, 1.15, -3.2),
    ],
    swim(
      `float k=smoothstep(3.,-8.,p.z); p.y+=k*k*1.5*sin(uT*1.15+p.z*.22); float f=max(abs(p.x)-1.4,0.)*step(-2.,p.z); p.y+=f*.32*sin(uT*.9); p.x+=.25*sin(uT*.6+p.z*.2)*k;`,
      `float belly=smoothstep(.05,-.75,vP.y+.12*sin(vP.z*.9)); float gro=smoothstep(.25,.0,abs(fract(vP.x*3.2)-.5))*belly*step(.5,vP.z)*step(abs(vP.x),1.6);
       float sp=smoothstep(.62,.75,vnoise(vP.xz*2.2+vP.y*3.))*.35+smoothstep(.7,.8,vnoise(vP.zx*7.))*.25;
       col=mix(vec3(.09,.22,.36)+sp*.35,vec3(.78,.86,.86),belly*.85); col*=1.-gro*.45;
       float eye=smoothstep(.17,.12,length(vec2(vP.z-5.5,(vP.y+.42)))); col=mix(col,vec3(.01),eye*step(.7,abs(vP.x)));
       float mouth=smoothstep(.05,.0,abs(vP.y+.30-.05*vP.z*.4))*step(4.6,vP.z); col*=1.-mouth*.6;`,
      THREE.FrontSide,
      fog,
    ),
  );
}

export function turtle(): THREE.Mesh {
  return mesh(
    [
      loft([[-1.25, 0.05, 0.03], [-0.9, 0.62, 0.3, 0, 0.05], [-0.2, 0.98, 0.5, 0, 0.1], [0.5, 0.95, 0.46, 0, 0.1], [0.95, 0.6, 0.26, 0, 0.05], [1.1, 0.25, 0.12]], 18, 4),
      loft([[0.9, 0.2, 0.16, 0, 0.02], [1.25, 0.2, 0.17, 0, 0.08], [1.55, 0.25, 0.21, 0, 0.12], [1.85, 0.17, 0.14, 0, 0.08], [1.98, 0.02, 0.02, 0, 0.05]], 12, 3),
      ...finPair([[0, 0.24, 0.07], [0.6, 0.3, 0.06, 0.05], [1.3, 0.24, 0.04, 0.5], [1.9, 0.04, 0.01, 1.05]], [0.7, -0.05, 0.62]),
      ...finPair([[0, 0.17, 0.06], [0.45, 0.2, 0.04, 0.2], [0.8, 0.04, 0.01, 0.45]], [0.55, -0.05, -0.8]),
    ],
    swim(
      `float f=max(abs(p.x)-.75,0.); p.y+=f*.75*sin(uT*1.7-f*.9+(p.z<-.4?1.6:0.)); p.z+=f*.25*cos(uT*1.7);`,
      `float shell=step(abs(vP.x),1.0)*step(-1.3,vP.z)*step(vP.z,1.12)*step(.02,vP.y);
       vec2 q=vP.xz*2.3, sz=vec2(1.,1.732); vec2 a1=mod(q,sz)-sz*.5,b1=mod(q-sz*.5,sz)-sz*.5; vec2 g=dot(a1,a1)<dot(b1,b1)?a1:b1; vec2 ab=abs(g); float hx=max(dot(ab,vec2(.5,.866)),ab.x);
       vec3 sh=mix(vec3(.62,.36,.13),vec3(.20,.10,.04),smoothstep(.30,.48,hx)); sh+=vec3(.35,.25,.08)*pow(max(0.,1.-hx*2.2),2.)*vnoise(vP.xz*18.);
       vec3 sk=mix(vec3(.72,.76,.50),vec3(.20,.38,.24),smoothstep(.45,.6,vnoise(vP.xz*8.+vP.y*4.))); sk=mix(sk,vec3(.85,.82,.62),smoothstep(0.,-.2,vP.y)*.7);
       col=mix(sk,sh,shell); float eye=smoothstep(.055,.04,length(vP.zy-vec2(1.66,.17))); col*=1.-eye*.95;`,
    ),
  );
}

export function manta(fog = SEA_FOG): THREE.Mesh {
  // Siipi parametripintana: s = kärkiväli, t = etureunasta takareunaan.
  const S = 36;
  const T = 10;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const side of [1, -1]) {
    const o = pos.length / 3;
    for (let i = 0; i <= S; i++)
      for (let j = 0; j <= T; j++) {
        const s = (i / S) * 2 - 1;
        const t = j / T;
        const a = Math.abs(s);
        const front = 1.25 - 1.5 * a ** 1.5;
        const back = -1.15 + 0.5 * a + 0.38 * Math.sin(a * Math.PI * 0.9);
        const thick = 0.42 * (1 - a) ** 1.4 * Math.sin(Math.PI * t ** 0.75);
        pos.push(s * 3.2, side * thick * (side < 0 ? 0.6 : 1), front + (Math.min(back, front - 0.02) - front) * t);
        uv.push(i / S, side > 0 ? 1 : 0);
        if (i < S && j < T) {
          const q = o + i * (T + 1) + j;
          if (side > 0) idx.push(q, q + T + 1, q + 1, q + 1, q + T + 1, q + T + 2);
          else idx.push(q, q + 1, q + T + 1, q + 1, q + T + 2, q + T + 1);
        }
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const horns = [1, -1].map((s) => loft([[0.9, 0.07, 0.16, 0.5 * s, 0], [1.4, 0.06, 0.17, 0.52 * s, -0.04], [1.8, 0.03, 0.1, 0.44 * s, -0.1]], 8, 3));
  const tail = loft([[-4, 0.005, 0.005], [-2.4, 0.02, 0.02], [-0.9, 0.07, 0.07]], 6, 4);
  for (const x of [g, ...horns, tail]) if (!x.index) throw new Error('indeksi puuttuu');
  return mesh(
    [g, ...horns, tail],
    swim(
      `float sp=abs(p.x)/3.2; p.y+=sp*sp*1.75*sin(uT*1.6-sp*1.1); p.x*=1.-sp*sp*.16*(.5+.5*sin(uT*1.6-sp*1.1)); if(p.z<-1.2){ p.x+=sin(uT*1.4+p.z)*.12*(-p.z-1.2); }`,
      `float top=step(.5,vU.y); float sp=smoothstep(.62,.68,vnoise(vP.xz*4.2)); float sh=smoothstep(.5,.0,abs(abs(vP.x)-.95+vP.z*.5))*smoothstep(-.3,.6,vP.z);
       vec3 t=vec3(.05,.09,.16)+vec3(.55,.62,.66)*sh*.75; vec3 b=mix(vec3(.88,.93,.93),vec3(.12,.15,.2),sp*.8); b=mix(b,vec3(.2,.25,.3),smoothstep(.72,1.,abs(vP.x)/3.2));
       col=mix(b,t,top);`,
      THREE.DoubleSide,
      fog,
    ),
  );
}

/** Kalaparvi: 130 kalaa yhdellä piirrolla. */
export class FishSchool {
  readonly mesh: THREE.InstancedMesh;
  readonly center = new THREE.Vector3();
  private readonly m = new THREE.Object3D();
  private readonly seeds: [number, number, number, number][];
  constructor(n = 130) {
    const tail = finPair([[0, 0.05, 0.012], [0.12, 0.05, 0.01, 0.07], [0.22, 0.02, 0.005, 0.15]], [0, 0, 0]);
    for (const t of tail) {
      t.rotateZ(Math.PI / 2);
      t.translate(0, 0, -0.42);
    }
    const g = mergeGeometries([loft([[-0.45, 0.012, 0.03], [-0.25, 0.04, 0.09], [0.05, 0.075, 0.16], [0.28, 0.06, 0.12], [0.45, 0.01, 0.02]], 8, 2), ...tail]);
    this.mesh = new THREE.InstancedMesh(
      g,
      swim(
        `p.x+=.16*sin(uT*9.+vI*40.-p.z*5.)*smoothstep(.3,-.5,p.z);`,
        `float st=smoothstep(.03,.0,abs(vP.y-.02)); col=mix(vec3(1.,.62,.22),vec3(1.,.93,.72),smoothstep(.02,-.1,vP.y)); col=mix(col,vec3(.25,.55,1.),st*.9); col*=1.15; float e=smoothstep(.03,.02,length(vP.zy-vec2(.33,.03))); col*=1.-e;`,
      ),
      n,
    );
    this.mesh.frustumCulled = false;
    this.seeds = Array.from({ length: n }, () => [Math.random() * 6.283, 1.1 + Math.random() * 2.1, (Math.random() - 0.5) * 2.6, 0.75 + Math.random() * 0.5]);
  }
  update(): void {
    const t = shared.uT.value;
    this.seeds.forEach(([a, r, y, v], i) => {
      const pulse = 1 + 0.25 * Math.sin(t * 0.7 + y);
      const th = a + t * 0.55 * v;
      const { m } = this;
      m.position.set(this.center.x + Math.cos(th) * r * pulse, this.center.y + y + 0.35 * Math.sin(t * 1.1 + a * 3), this.center.z + Math.sin(th) * r * pulse);
      m.rotation.set(0.15 * Math.sin(t + a), -th, 0, 'YXZ');
      m.scale.setScalar(1.25);
      m.updateMatrix();
      this.mesh.setMatrixAt(i, m.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Hehkuvat meduusat: läpikuultava kupu, joka supistuu, ja aaltoilevat lonkerot. */
export class Jellies {
  readonly group = new THREE.Group();
  readonly pos: THREE.Vector3[] = [];
  private readonly bells: THREE.InstancedMesh;
  private readonly arms: THREE.InstancedMesh;
  private readonly m = new THREE.Object3D();
  private readonly seeds: { a: number; r: number; y: number; s: number }[];
  constructor(readonly center: THREE.Vector3, n = 7) {
    const prof: THREE.Vector2[] = [];
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * 1.75;
      prof.push(new THREE.Vector2(Math.sin(a) * (1 + 0.08 * Math.sin(a * 2)), Math.cos(a) * 0.8));
    }
    const bell = new THREE.LatheGeometry(prof, 28);
    const pulse = `float ph=uT*1.9+vI*20.; float sq=.5+.5*sin(ph); float dn=smoothstep(.7,-.2,p.y);`;
    const hue = `vec3 hue=mix(vec3(1.,.42,.78),vec3(.45,.75,1.),vI); `;
    const bm = creatureMat({
      deform: `${pulse} p.xz*=1.-dn*.24*sq; p.y+=.10*sq*(1.-dn);`,
      surf: `${hue} float rr=pow(1.-abs(dot(N,V)),1.6); float rib=pow(.5+.5*cos(vU.x*6.2832*16.),6.); float gl=.75+.35*sin(uT*1.9+vI*20.);
        col=hue*(rr*.95+rib*.22*smoothstep(.2,1.,vU.y)+.10)*gl; col+=vec3(1.)*pow(rr,4.)*.35; col+=hue*exp(-dot(vP,vP)*3.)*.5; float fg=exp(-dist*.016); col*=fg; a=(.16+.3*rr)*fg;`,
      transparent: true,
    });
    const strips: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      const inner = k % 3 === 0;
      const g = new THREE.PlaneGeometry(inner ? 0.26 : 0.07, inner ? 2.1 : 3.4, 1, 14);
      g.translate(0, inner ? -1.05 : -1.7, 0);
      g.rotateY(a + Math.PI / 2);
      g.translate(Math.cos(a) * (inner ? 0.28 : 0.82), 0, Math.sin(a) * (inner ? 0.28 : 0.82));
      strips.push(g);
    }
    const am = creatureMat({
      deform: `${pulse} float l=max(-p.y,0.); float an=atan(p.z,p.x); p.x+=sin(l*2.1-ph*.8+an*2.)*.16*l; p.z+=cos(l*1.8-ph*.7+an*3.)*.16*l; p.xz*=1.-.2*sq*exp(-l); p.y*=.92+.12*sq;`,
      surf: `${hue} float f=(1.-vU.y); float e=smoothstep(0.,.35,.5-abs(vU.x-.5)); col=hue*(.75*pow(1.-f,1.1)+.12)*e*exp(-dist*.016); col+=vec3(.9,1.,1.)*pow(.5+.5*sin(f*22.+uT*3.+vI*9.),16.)*.5*e*exp(-dist*.016); a=0.;`,
      transparent: true,
    });
    this.bells = new THREE.InstancedMesh(bell, bm, n);
    this.arms = new THREE.InstancedMesh(mergeGeometries(strips), am, n);
    for (const x of [this.arms, this.bells]) {
      x.frustumCulled = false;
      x.renderOrder = 26;
      this.group.add(x);
    }
    this.seeds = Array.from({ length: n }, (_, i) => ({ a: (i / n) * 6.283, r: i === 0 ? 0 : 2.6 + Math.random() * 3, y: 2.6 + Math.random() * 4.2, s: 0.7 + Math.random() * 0.8 }));
    this.pos = this.seeds.map(() => new THREE.Vector3());
  }
  update(): void {
    const t = shared.uT.value;
    this.seeds.forEach((s, i) => {
      const a = s.a + t * 0.04;
      this.pos[i].set(this.center.x + Math.cos(a) * s.r, s.y + 0.6 * Math.sin(t * 0.5 + s.a * 2), this.center.z + Math.sin(a) * s.r);
      this.m.position.copy(this.pos[i]);
      this.m.rotation.set(0.18 * Math.sin(t * 0.4 + i), i, 0.18 * Math.cos(t * 0.35 + i));
      this.m.scale.setScalar(s.s);
      this.m.updateMatrix();
      this.bells.setMatrixAt(i, this.m.matrix);
      this.arms.setMatrixAt(i, this.m.matrix);
    });
    this.bells.instanceMatrix.needsUpdate = this.arms.instanceMatrix.needsUpdate = true;
  }
}

/** Huojuva rakkolevämetsä pelialueen ympärillä. */
export function kelpForest(n: number, spots: (i: number) => { x: number; z: number; h: number }): THREE.InstancedMesh {
  const a = new THREE.PlaneGeometry(1, 1, 2, 16);
  a.translate(0, 0.5, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const mat = creatureMat({
    deform: `float y=p.y; p.x+=y*y*.9*sin(uT*.8+vI*6.28+y*2.4)+.12*sin(y*9.+uT*1.1+vI*20.); p.z+=y*y*.7*cos(uT*.65+vI*9.+y*2.);`,
    surf: `float x=vU.x-.5; float y=vU.y; float lf=abs(fract(y*11.+step(0.,x)*.5)-.5)*2.; float w=.035+(.42*(1.-lf*lf))*(1.-y*.55);
      if(abs(x)>w) discard; col=mix(vec3(.06,.26,.12),vec3(.50,.58,.16),y*.8+.3*vnoise(vec2(x*8.,y*30.))); col*=.75+.5*smoothstep(.0,.03,abs(x));
      N=normalize(vec3(N.x,.9,N.z)); ${lit(SEA_FOG)}`,
  });
  const m = new THREE.InstancedMesh(mergeGeometries([a, b]), mat, n);
  const o = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const s = spots(i);
    o.position.set(s.x, 0, s.z);
    o.rotation.y = i * 1.7;
    o.scale.set(0.9, s.h, 0.9);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  }
  m.frustumCulled = false;
  return m;
}

/** Nousevia kuplia: rengasmainen reuna ja kiiltopiste. */
export function bubbles(n: number, radius: number, height: number, size: number): THREE.Points {
  const p = new Float32Array(n * 3);
  for (let i = 0; i < p.length; i++) p[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(
    g,
    premultMat(
      `uniform float uPx,uR,uH,uS; varying float vA; void main(){ float k=fract(position.y+uT*(.10+.12*position.x)); float a=position.z*6.283;
        float r=uR*(.15+.85*k)*sqrt(position.x); vec3 w=(modelMatrix*vec4(0.,0.,0.,1.)).xyz+vec3(cos(a)*r+.18*sin(uT*3.+a*9.),k*uH,sin(a)*r+.18*cos(uT*2.6+a*7.));
        vec4 mv=viewMatrix*vec4(w,1.); gl_Position=projectionMatrix*mv; vA=smoothstep(0.,.05,k)*smoothstep(1.,.75,k)*smoothstep(.3,1.2,-mv.z);
        gl_PointSize=min(uS*(.35+position.z)*(.6+.8*k)*uPx/max(-mv.z,.1),uPx*.12); }`,
      `varying float vA; void main(){ vec2 p=gl_PointCoord*2.-1.; float r=length(p); float ring=smoothstep(.62,.84,r)*smoothstep(.98,.88,r); float hi=exp(-dot(p-vec2(-.35,-.4),p-vec2(-.35,-.4))*22.);
        float i=(ring*.75+hi*1.1+.07*(1.-smoothstep(.85,.95,r)))*vA; gl_FragColor=vec4(vec3(.72,1.,1.)*i,.05*vA*(1.-smoothstep(.85,.95,r))); }`,
      { uR: { value: radius }, uH: { value: height }, uS: { value: size } },
    ),
  );
  pts.frustumCulled = false;
  pts.renderOrder = 42;
  return pts;
}

export const SEA_GLOW = rgb(0x7ff5ee);
