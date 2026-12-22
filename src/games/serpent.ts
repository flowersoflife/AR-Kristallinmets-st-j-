import * as THREE from 'three';
import { creatureMat, loft, rgb, shared } from './fx';

export interface SerpentStyle {
  joints: number;
  /** Nivelten väli metreinä. */
  seg: number;
  /** Säde nivelessä k (0 = pää, 1 = hännänpää). */
  radius: (k: number) => number;
  /** Selkäharjan korkeus nivelessä k. */
  ridge: (k: number) => number;
  base: number;
  belly: number;
  rim: number;
  /** Hehkun väri suomujen välissä. */
  glow: number;
  wings?: { span: number; joint: number };
  headScale: number;
}

const SEG = 12;
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const SURF = /* glsl */ `
  // Suomut: limittyvä kuvio ruumiin pituus- ja kehäsuunnassa.
  vec2 s=vec2(vU.x*18.,vU.y*uLen); s.x+=.5*mod(floor(s.y),2.); vec2 f=fract(s)-vec2(.5,0.);
  float sc=length(vec2(f.x*1.1,f.y*.75)); float edge=smoothstep(.42,.62,sc);
  float under=smoothstep(.30,.12,min(vU.x,1.-vU.x));
  float plates=smoothstep(.12,.0,abs(fract(vU.y*uLen*.8)-.5));
  float moon=clamp(dot(N,normalize(vec3(-.4,.75,-.3))),0.,1.);
  col=mix(uBase,uBelly,under*.75)*(.42+1.15*moon)*(1.-.45*edge);
  col+=uBase*(1.-edge)*pow(clamp(dot(reflect(-V,N),normalize(vec3(-.4,.75,-.3))),0.,1.),14.)*2.5;
  float vein=edge*(1.-under)+plates*under;
  float pulse=.35+.65*pow(.5+.5*sin(vU.y*22.+uT*3.2),3.);
  col+=uGlow*vein*pulse*(.35+uCharge*2.2)*(.6+.4*vnoise(s*.4));
  col+=uRim*rim*1.25;
  col+=uHit*vec3(1.,.55,.25)*(.35+rim);
  col=mix(col,uFog.rgb,uFog.a*(1.-exp(-dist*.016)));
  a=1.-uDie*smoothstep(uDie*1.4-.35,uDie*1.4,vnoise(vP.xz*1.4+vP.y));
  if(a<.5) discard; a=1.;
`;
const DECL = `uniform vec3 uBase,uBelly,uRim,uGlow; uniform vec4 uFog; uniform float uLen,uCharge,uHit,uDie;`;

/**
 * Käärmemäinen olento (lohikäärme, merihirviö): ruumis seuraa päätä nivel kerrallaan, joten
 * liike näyttää elävältä ilman animaatiotiedostoja. Muodot lasketaan ruudussa suorittimella
 * (alle tuhat kärkeä), ulkonäkö varjostimessa.
 */
export class Serpent {
  readonly group = new THREE.Group();
  readonly joints: THREE.Vector3[] = [];
  readonly head = new THREE.Group();
  /** Pään suunta. */
  readonly dir = new THREE.Vector3(0, 0, 1);
  readonly mouth = new THREE.Vector3();
  readonly u = {
    uCharge: { value: 0 },
    uHit: { value: 0 },
    uDie: { value: 0 },
    uFog: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  /** Leuan avautuminen 0–1. */
  jaw = 0;
  /** Siiveniskujen nopeus. */
  flapSpeed = 3.4;
  private flap = 0;
  private readonly jawMesh: THREE.Mesh;
  private readonly body: THREE.BufferGeometry;
  private readonly ridge: THREE.BufferGeometry;
  private readonly wings: THREE.BufferGeometry | null = null;
  private readonly bones: THREE.BufferGeometry | null = null;

  constructor(readonly st: SerpentStyle, start: THREE.Vector3) {
    for (let i = 0; i < st.joints; i++) this.joints.push(start.clone().add(new THREE.Vector3(0, 0, -i * st.seg)));
    const uni = {
      uBase: { value: rgb(st.base) },
      uBelly: { value: rgb(st.belly) },
      uRim: { value: rgb(st.rim) },
      uGlow: { value: rgb(st.glow) },
      ...this.u,
    };
    const skin = creatureMat({ surf: SURF, decl: DECL, uniforms: { ...uni, uLen: { value: st.joints * 1.5 } }, side: THREE.FrontSide });
    const headSkin = creatureMat({ surf: SURF, decl: DECL, uniforms: { ...uni, uLen: { value: 9 } } });

    // Ruumis: jokaisessa nivelessä rengas.
    const w = SEG + 1;
    this.body = dyn(st.joints * w, true);
    const uv = this.body.attributes.uv as THREE.BufferAttribute;
    const idx: number[] = [];
    for (let i = 0; i < st.joints; i++)
      for (let j = 0; j <= SEG; j++) {
        uv.setXY(i * w + j, j / SEG, i / (st.joints - 1));
        if (i < st.joints - 1 && j < SEG) {
          const a = i * w + j;
          idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
        }
      }
    this.body.setIndex(idx);
    this.add(this.body, skin);

    // Selkäharja: taaksepäin kaartuvat piikit.
    this.ridge = dyn((st.joints - 2) * 3, false);
    const ridgeMat = creatureMat({
      decl: DECL,
      uniforms: uni,
      surf: `col=mix(uBase*.6,uRim,vU.y*.8)+uGlow*vU.y*(.3+uCharge)+uHit*vec3(.8,.4,.2); col=mix(col,uFog.rgb,uFog.a*(1.-exp(-dist*.016))); if(uDie>.5) discard;`,
    });
    const ruv = this.ridge.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < ruv.count; i++) ruv.setXY(i, 0, i % 3 === 2 ? 1 : 0);
    this.add(this.ridge, ridgeMat);

    if (st.wings) {
      const { geo, bones } = wingGeometry();
      this.wings = geo;
      this.bones = bones;
      const wm = creatureMat({
        decl: DECL,
        uniforms: uni,
        surf: `float rib=smoothstep(.09,.0,min(vU.y,1.-vU.y)); float tipk=vU.x;
          float vein=smoothstep(.10,.02,abs(vnoise(vec2(vU.x*7.,vU.y*5.+floor(vP.x)))-.5));
          float back=pow(clamp(dot(V,vec3(.35,-.75,.3)),0.,1.),2.);
          col=mix(uBase*.55,uGlow*.42,.25+.55*tipk)+uGlow*back*.35+uGlow*vein*.25*(.6+uCharge)+uRim*rib*.25;
          col+=uRim*smoothstep(.95,1.,tipk)*.5; col+=uHit*vec3(.7,.35,.15);
          a=.86; float dn=vnoise(vU*9.); if(dn<uDie*1.3-.1) discard; col*=a;`,
        transparent: true,
      });
      const wing = this.add(this.wings, wm);
      wing.renderOrder = 3;
      wm.depthWrite = true;
      this.add(this.bones, skin);
    }

    // Pää rakennetaan +Z-suuntaan.
    const H = (g: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(g, headSkin);
      m.frustumCulled = false;
      this.head.add(m);
      return m;
    };
    H(loft([[-0.9, 0.42, 0.42, 0, 0.02], [-0.45, 0.6, 0.52, 0, 0.1], [0, 0.62, 0.5, 0, 0.16], [0.45, 0.42, 0.33, 0, 0.13], [0.95, 0.33, 0.24, 0, 0.08], [1.4, 0.31, 0.24, 0, 0.1], [1.72, 0.2, 0.15, 0, 0.06], [1.8, 0.01, 0.01, 0, 0.04]], 14, 3));
    const jawG = loft([[0, 0.45, 0.2, 0, -0.1], [0.5, 0.34, 0.15, 0, -0.1], [1.1, 0.26, 0.1, 0, -0.06], [1.6, 0.16, 0.08, 0, 0], [1.68, 0.01, 0.01, 0, 0]], 10, 3);
    this.jawMesh = H(jawG);
    this.jawMesh.position.set(0, -0.12, -0.05);
    for (const s of [-1, 1]) {
      // Sarvet, poskipiikit ja kulmaluut.
      H(horn([[0.3 * s, 0.45, -0.25], [0.5 * s, 0.95, -0.9], [0.62 * s, 1.15, -1.7], [0.5 * s, 1.5, -2.35]], 0.17));
      H(horn([[0.45 * s, 0.1, -0.4], [0.85 * s, 0.15, -0.9], [1.0 * s, 0.35, -1.45]], 0.12));
      H(horn([[0.42 * s, -0.1, -0.3], [0.7 * s, -0.25, -0.75], [0.72 * s, -0.2, -1.15]], 0.09));
      H(horn([[0.2 * s, 0.5, 0.35], [0.38 * s, 0.56, 0.05], [0.5 * s, 0.7, -0.45]], 0.12));
      for (let t = 0; t < 4; t++) H(horn([[0.27 * s, -0.02, 0.65 + t * 0.27], [0.28 * s, -0.14, 0.68 + t * 0.27], [0.25 * s, -0.26 + t * 0.02, 0.66 + t * 0.27]], 0.045));
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 10, 8),
        creatureMat({ surf: `float sl=smoothstep(.05,.02,abs(vP.z*.7+vP.y*.2)); col=uGlow*1.5*(1.-sl)+vec3(.6)*(1.-sl); if(uDie>.6) discard;`, decl: DECL, uniforms: uni }),
      );
      eye.position.set(0.44 * s, 0.33, 0.33);
      this.head.add(eye);
    }
    this.head.scale.setScalar(st.headScale);
    this.group.add(this.head);
  }

  private add(g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  /** Siirtää pään pisteeseen ja vetää ruumiin perässä. */
  update(dt: number, headPos: THREE.Vector3): void {
    const { st, joints: J } = this;
    v1.subVectors(headPos, J[0]);
    if (v1.lengthSq() > 1e-8) this.dir.lerp(v1.normalize(), 1 - Math.exp(-dt * 6)).normalize();
    J[0].copy(headPos);
    const T = shared.uT.value;
    for (let i = 1; i < J.length; i++) {
      v1.subVectors(J[i], J[i - 1]);
      const l = v1.length() || 1;
      J[i].copy(J[i - 1]).addScaledVector(v1, st.seg / l);
      // Pieni aaltoilu pitää ruumiin elossa hitaassakin liikkeessä.
      J[i].y += Math.sin(T * 2.1 - i * 0.42) * dt * 0.55;
    }
    this.flap += dt * this.flapSpeed;

    const P = this.body.attributes.position as THREE.BufferAttribute;
    const N = this.body.attributes.normal as THREE.BufferAttribute;
    const RP = this.ridge.attributes.position as THREE.BufferAttribute;
    const w = SEG + 1;
    for (let i = 0; i < J.length; i++) {
      const { t, r, u } = this.frame(i);
      const k = i / (J.length - 1);
      const rad = st.radius(k);
      for (let j = 0; j <= SEG; j++) {
        // j = 0 on vatsa, puolivälissä selkä.
        const a = (j / SEG) * Math.PI * 2 - Math.PI / 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const nx = r.x * c + u.x * s;
        const ny = r.y * c + u.y * s;
        const nz = r.z * c + u.z * s;
        P.setXYZ(i * w + j, J[i].x + nx * rad, J[i].y + ny * rad, J[i].z + nz * rad);
        N.setXYZ(i * w + j, nx, ny, nz);
      }
      if (i > 0 && i < J.length - 1) {
        const o = (i - 1) * 3;
        const h = st.ridge(k);
        const b = J[i];
        const n = J[i + 1];
        const rr = rad * 0.92;
        RP.setXYZ(o, b.x + u.x * rr, b.y + u.y * rr, b.z + u.z * rr);
        RP.setXYZ(o + 1, n.x + u.x * rr * 0.95, n.y + u.y * rr * 0.95, n.z + u.z * rr * 0.95);
        RP.setXYZ(o + 2, n.x + u.x * (rr + h) - t.x * h * 0.5, n.y + u.y * (rr + h) - t.y * h * 0.5, n.z + u.z * (rr + h) - t.z * h * 0.5);
      }
    }
    P.needsUpdate = N.needsUpdate = RP.needsUpdate = true;
    if (this.wings) this.updateWings();

    this.head.position.copy(J[0]);
    m4.lookAt(v2.copy(J[0]).add(this.dir), J[0], UP);
    this.head.quaternion.setFromRotationMatrix(m4);
    this.jawMesh.rotation.x = 0.05 + this.jaw * 0.6;
    this.head.updateMatrixWorld(true);
    this.mouth.set(0, -0.05, 1.5).applyMatrix4(this.head.matrixWorld);
  }

  /** Nivelen koordinaatisto: t = eteenpäin, r = sivulle, u = selän suuntaan. */
  private frame(i: number): { t: THREE.Vector3; r: THREE.Vector3; u: THREE.Vector3 } {
    const J = this.joints;
    fT.subVectors(J[Math.max(0, i - 1)], J[Math.min(J.length - 1, i + 1)]).normalize();
    fR.crossVectors(UP, fT).normalize();
    fU.crossVectors(fT, fR);
    return { t: fT, r: fR, u: fU };
  }

  private updateWings(): void {
    const { span, joint } = this.st.wings!;
    const P = this.wings!.attributes.position as THREE.BufferAttribute;
    const B = this.bones!.attributes.position as THREE.BufferAttribute;
    const J = this.joints;
    let o = 0;
    let bo = 0;
    const { t, r, u } = this.frame(joint);
    const T = t.clone();
    const R = r.clone();
    const U = u.clone();
    const rad = this.st.radius(joint / (J.length - 1));
    const at = (from: THREE.Vector3, side: number, ang: number, fwd: number, len: number) =>
      from
        .clone()
        .addScaledVector(R, side * Math.cos(ang) * len * Math.sqrt(1 - fwd * fwd))
        .addScaledVector(U, Math.sin(ang) * len * Math.sqrt(1 - fwd * fwd))
        .addScaledVector(T, fwd * len);
    for (const s of [-1, 1]) {
      const f = this.flap;
      const a1 = 0.25 + 0.62 * Math.sin(f);
      const a2 = -0.05 + 0.75 * Math.sin(f - 0.55);
      const a3 = -0.15 + 0.85 * Math.sin(f - 1.0);
      const sh = J[joint].clone().addScaledVector(R, s * rad * 0.7).addScaledVector(U, rad * 0.55);
      const el = at(sh, s, a1 + 0.25, 0.1, span * 0.24);
      const wr = at(el, s, a2 + 0.1, 0.42, span * 0.24);
      const tips = [
        at(wr, s, a3, 0.12, span * 0.56),
        at(wr, s, a3 - 0.05, -0.38, span * 0.53),
        at(wr, s, a3 - 0.12, -0.72, span * 0.47),
        at(wr, s, a2 - 0.2, -0.93, span * 0.42),
      ];
      const hip = J[Math.min(J.length - 1, joint + 7)].clone().addScaledVector(R, s * rad * 0.5);
      // Kalvon säteet: [lähtöpiste, kärki].
      const rays: [THREE.Vector3, THREE.Vector3][] = [...tips.map((p): [THREE.Vector3, THREE.Vector3] => [wr, p]), [sh, hip]];
      for (let p = 0; p < 4; p++) {
        const [a0, a1p] = rays[p];
        const [b0, b1] = rays[p + 1];
        for (let i = 0; i <= WU; i++)
          for (let j = 0; j <= WV; j++) {
            const x = i / WU;
            const y = j / WV;
            const dip = 1 - 0.2 * Math.sin(Math.PI * y) * x * x;
            v1.lerpVectors(a0, a1p, x * dip);
            v2.lerpVectors(b0, b1, x * dip);
            v1.lerp(v2, y).addScaledVector(U, -Math.sin(Math.PI * y) * x * span * 0.035);
            P.setXYZ(o++, v1.x, v1.y, v1.z);
          }
      }
      const tube = (a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number) => {
        for (const [c, q] of [[a, ra], [b, rb]] as const)
          for (let j = 0; j < 4; j++) {
            const an = (j / 4) * Math.PI * 2;
            v1.copy(c).addScaledVector(U, Math.sin(an) * q).addScaledVector(T, Math.cos(an) * q);
            B.setXYZ(bo++, v1.x, v1.y, v1.z);
          }
      };
      const q = span * 0.028;
      tube(sh, el, q * 1.7, q * 1.2);
      tube(el, wr, q * 1.2, q);
      for (const p of tips) tube(wr, p, q * 0.6, q * 0.1);
    }
    P.needsUpdate = B.needsUpdate = true;
    this.wings!.computeVertexNormals();
    this.bones!.computeVertexNormals();
  }
}

const fT = new THREE.Vector3();
const fR = new THREE.Vector3();
const fU = new THREE.Vector3();
const m4 = new THREE.Matrix4();
const WU = 6;
const WV = 4;

function dyn(n: number, normals: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const mk = (s: number) => new THREE.BufferAttribute(new Float32Array(n * s), s);
  const p = mk(3);
  p.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', p);
  g.setAttribute('uv', mk(2));
  const nn = mk(3);
  if (!normals) for (let i = 0; i < n; i++) nn.setXYZ(i, 0, 1, 0);
  g.setAttribute('normal', nn);
  return g;
}

function wingGeometry(): { geo: THREE.BufferGeometry; bones: THREE.BufferGeometry } {
  const per = (WU + 1) * (WV + 1);
  const geo = dyn(per * 8, true);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const idx: number[] = [];
  for (let p = 0; p < 8; p++)
    for (let i = 0; i <= WU; i++)
      for (let j = 0; j <= WV; j++) {
        const a = p * per + i * (WV + 1) + j;
        uv.setXY(a, i / WU, j / WV);
        if (i < WU && j < WV) idx.push(a, a + 1, a + WV + 1, a + 1, a + WV + 2, a + WV + 1);
      }
  geo.setIndex(idx);
  const bones = dyn(12 * 8, true);
  const bi: number[] = [];
  for (let b = 0; b < 12; b++)
    for (let j = 0; j < 4; j++) {
      const a = b * 8 + j;
      const n = b * 8 + ((j + 1) % 4);
      bi.push(a, n, a + 4, n, n + 4, a + 4, a, a + 4, n, n, a + 4, n + 4);
    }
  bones.setIndex(bi);
  // Luut saavat selän värin (kehäkoordinaatti 0,5).
  const buv = bones.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < buv.count; i++) buv.setXY(i, 0.5, 0.31);
  return { geo, bones };
}

/** Kaareva, kärkeä kohti oheneva sarvi. */
function horn(pts: [number, number, number][], r: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, 8, 1, 6);
  const p = g.attributes.position as THREE.BufferAttribute;
  const c = new THREE.Vector3();
  for (let i = 0; i <= 8; i++) {
    curve.getPointAt(i / 8, c);
    const k = r * (1 - (i / 8) ** 1.3) + 0.004;
    for (let j = 0; j <= 6; j++) {
      const q = i * 7 + j;
      p.setXYZ(q, c.x + (p.getX(q) - c.x) * k, c.y + (p.getY(q) - c.y) * k, c.z + (p.getZ(q) - c.z) * k);
    }
  }
  return g;
}
