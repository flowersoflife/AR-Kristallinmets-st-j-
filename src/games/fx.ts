import * as THREE from 'three';

/**
 * Yhteiset visuaaliset rakennuspalikat uusille peleille.
 *
 * Kaikki varjostimet tuottavat esikerrotun värin (rgb jo kerrottu alfalla). Kun alfa on 0,
 * väri lisätään kamerakuvan päälle puhtaana valona; kun alfa on 1, pinta peittää kuvan.
 * Näin hehku toimii kameran päällä ilman raskasta jälkikäsittelyä (bloom).
 */

/** Uniformit, jotka kaikki materiaalit jakavat; Stage päivittää ne kerran ruudussa. */
export const shared = {
  uT: { value: 0 },
  uCam: { value: new THREE.Vector3() },
  /** Montako pikseliä metrin kokoinen kohde on metrin päässä. */
  uPx: { value: 800 },
};

type Uniforms = Record<string, THREE.IUniform>;

/** Heksaväri sellaisenaan varjostimelle (ilman three.js:n lineaarimuunnosta). */
export function rgb(hex: number): THREE.Vector3 {
  return new THREE.Vector3((hex >> 16) & 255, (hex >> 8) & 255, hex & 255).divideScalar(255);
}

export const NOISE = /* glsl */ `
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=.5*vnoise(p); p=p*2.03+17.1; s+=.27*vnoise(p); p=p*2.01+9.7; return s+.14*vnoise(p); }
float caustic(vec2 p,float t){ vec2 q=p+vec2(vnoise(p*.7+t*.3),vnoise(p*.7-t*.27+8.))*1.6;
  float a=abs(vnoise(q*1.1+t*.2)-.5), b=abs(vnoise(q*1.7-t*.24+5.)-.5);
  return pow(clamp(1.-3.2*min(a,b),0.,1.),5.); }
`;

const HEAD = /* glsl */ `precision highp float; uniform float uT; uniform vec3 uCam;`;

export function premultMat(
  vert: string,
  frag: string,
  uniforms: Uniforms,
  opts: THREE.ShaderMaterialParameters = {},
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: `${HEAD}\n${vert}`,
    fragmentShader: `${HEAD}\n${frag}`,
    uniforms: { uT: shared.uT, uCam: shared.uCam, uPx: shared.uPx, ...uniforms },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    ...opts,
  });
}

// --- Taivas ---

/**
 * Taustat merkitään läpinäkymättömiksi, jotta three.js piirtää ne ennen hahmoja (renderOrder
 * ratkaisee järjestyksen). Sekoitus toimii silti, koska se on CustomBlending.
 */
const BACKDROP = { depthTest: false, transparent: false } as const;

/** Kuvitteellinen hämärä lumipelto, joka korvaa kamerakuvan, jos kameraa ei ole. */
const LANDSCAPE = /* glsl */ `
vec3 landscape(vec3 d){
  float az=atan(d.x,-d.z);
  vec3 sky=mix(vec3(.50,.53,.62),vec3(.20,.27,.42),smoothstep(0.,.5,d.y));
  sky+=vec3(.25,.12,.04)*exp(-12.*max(d.y,0.))*(.5+.5*cos(az-3.6));
  float far=.012+.018*vnoise(vec2(az*7.,3.))+.01*vnoise(vec2(az*60.,1.));
  float near=.02+.055*vnoise(vec2(az*4.,9.))*vnoise(vec2(az*2.+4.,2.))+.028*pow(abs(fract(az*38.+vnoise(vec2(az*20.,0.)))-.5)*2.,1.4)*vnoise(vec2(az*9.,5.));
  vec3 c=mix(vec3(.20,.25,.34),sky,smoothstep(0.,.003,d.y-far));
  c=mix(vec3(.05,.075,.10),c,smoothstep(0.,.003,d.y-near));
  if(d.y<0.){ vec2 p=uCam.xz+d.xz/max(-d.y,.004)*uCam.y; float f=exp(d.y*14.);
    float n=fbm(p*.22)+.35*vnoise(p*1.7)*(1.-f);
    c=mix(mix(vec3(.40,.47,.60),vec3(.62,.67,.76),n),vec3(.47,.52,.62),f); }
  return c; }
`;

/**
 * Taivaskupu, joka muuttaa oikean taivaan ja maan. `body` määrittelee funktion
 * `vec4 sky(vec3 d)`, joka palauttaa esikerrotun värin suuntaan d.
 */
export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Uniforms;
  constructor(body: string, uniforms: Uniforms = {}) {
    this.uniforms = { uNoCam: { value: 0 }, uIn: { value: 0 }, ...uniforms };
    const decl = Object.entries(uniforms)
      .map(([k, u]) => `uniform ${u.value instanceof THREE.Vector3 ? 'vec3' : 'float'} ${k};`)
      .join('\n');
    const mat = premultMat(
      `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }`,
      `varying vec3 vD; uniform float uNoCam,uIn; ${decl}\n${NOISE}\n${LANDSCAPE}\n${body}
      void main(){ vec3 d=normalize(vD);
        vec4 s=sky(d);
        // Muodonmuutos leviää pelin alussa horisontista kohti lakea.
        float w=smoothstep(0.,.25,uIn*1.4-abs(d.y)); s*=w;
        s.rgb+=vec3(.5,.8,1.)*.5*w*(1.-w)*4.*step(uIn,.99);
        if(uNoCam>.5) s=vec4(s.rgb+landscape(d)*(1.-s.a),1.);
        // Hienoinen kohina poistaa liukuvärien raidat.
        s.rgb+=(hash(gl_FragCoord.xy)-.5)/200.;
        gl_FragColor=s; }`,
      this.uniforms,
      { ...BACKDROP, side: THREE.BackSide },
    );
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }
}

/** Tuikkivat tähdet yhdellä piirtokutsulla. */
export function starField(n: number, radius = 480, minY = 0.03): THREE.Points {
  const pos = new Float32Array(n * 3);
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const y = minY + (1 - minY) * Math.random();
    const az = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    pos.set([Math.cos(az) * r * radius, y * radius, Math.sin(az) * r * radius], i * 3);
    a.set([Math.random() ** 5, Math.random() * 6.28, Math.random()], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(a, 3));
  const m = premultMat(
    `attribute vec3 aS; uniform float uPx,uFade; varying vec3 vC; void main(){
      gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.);
      float tw=.65+.35*sin(uT*(1.+aS.z*3.)+aS.y);
      vC=mix(vec3(.65,.8,1.),vec3(1.,.86,.7),aS.z*aS.z)*tw*(.45+aS.x*1.3)*uFade;
      gl_PointSize=uPx*(.0035+.011*aS.x); }`,
    `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; float i=exp(-r*r*7.)*(1.-smoothstep(.8,1.,r)); gl_FragColor=vec4(vC*i*1.6,0.); }`,
    { uFade: { value: 1 } },
    BACKDROP,
  );
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  p.renderOrder = -90;
  return p;
}

/** Revontuliverhoja: aaltoilevia nauhoja, joiden sävy ja voima säädetään pelistä. */
export class Aurora {
  readonly group = new THREE.Group();
  readonly power = { value: 0 };
  readonly hue = { value: new THREE.Vector3(0.2, 1, 0.6) };
  readonly hue2 = { value: new THREE.Vector3(0.7, 0.25, 1) };
  constructor(curtains = 5) {
    const seg = 90;
    for (let c = 0; c < curtains; c++) {
      const g = new THREE.PlaneGeometry(1, 1, seg, 1);
      const m = premultMat(
        `uniform float uSeed; varying vec2 vU; varying float vW; void main(){ vU=uv;
          float s=uv.x*2.-1.; float a=uSeed*2.4+s*(1.1+.25*sin(uSeed*5.));
          a+=.10*sin(s*7.+uT*.13+uSeed)+.05*sin(s*17.-uT*.21+uSeed*3.);
          float r=300.+60.*sin(s*3.1+uT*.09+uSeed*2.);
          float h=95.+30.*sin(uSeed*7.)+26.*sin(s*4.+uT*.11)+10.*sin(s*13.-uT*.17+uSeed);
          vec3 p=vec3(sin(a)*r,h+uv.y*(150.+50.*sin(s*5.+uT*.2+uSeed)),-cos(a)*r);
          p.xz*=1.-uv.y*.25; vW=s;
          gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(p,1.); }`,
        `uniform float uSeed,uPow; uniform vec3 uA,uB; varying vec2 vU; varying float vW; ${NOISE}
        void main(){ float x=vU.x*34.; float y=vU.y;
          float ray=vnoise(vec2(x+uT*.35,uSeed*9.))*.6+.55*vnoise(vec2(x*4.3-uT*.6,uSeed*3.+y*.7));
          float band=.35+.65*vnoise(vec2(vU.x*5.-uT*.07,uSeed));
          float v=smoothstep(.0,.30,y+.10*ray-.05)*pow(1.-y,1.5)*1.25;
          float i=ray*ray*band*v*smoothstep(1.,.65,abs(vW))*uPow*2.1;
          vec3 c=mix(uA,uB,smoothstep(.12,.75,y+.2*ray));
          gl_FragColor=vec4(c*i,0.); }`,
        { uSeed: { value: c + 0.37 }, uPow: this.power, uA: this.hue, uB: this.hue2 },
        BACKDROP,
      );
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = -80;
      this.group.add(mesh);
    }
  }
}

// --- Hiukkaset ---

export interface Emit {
  pos: THREE.Vector3;
  vel?: THREE.Vector3;
  /** Satunnainen lisänopeus kaikkiin suuntiin (m/s). */
  spread?: number;
  /** Satunnainen lähtöpaikan säde (m). */
  jitter?: number;
  life?: number;
  size?: number;
  color: THREE.Vector3;
  gravity?: number;
  count?: number;
  /** 0 = puhdas valo, 1 = peittävä (savu, kuplat). */
  solid?: number;
}

/** Hiukkasallas: liike lasketaan näytönohjaimella, joten tuhansia hiukkasia maksaa yhden piirron. */
export class Particles {
  readonly points: THREE.Points;
  private i = 0;
  private readonly a: THREE.BufferAttribute[];
  /** near = etäisyys (m), jota lähempänä hiukkaset himmenevät; pöytäpeleissä pienempi. */
  constructor(private readonly max = 2000, near = 1.2) {
    const g = new THREE.BufferGeometry();
    const mk = (name: string, size: number) => {
      const b = new THREE.BufferAttribute(new Float32Array(max * size), size);
      b.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, b);
      return b;
    };
    this.a = [mk('position', 3), mk('aV', 4), mk('aM', 4), mk('aC', 3)];
    (this.a[2].array as Float32Array).fill(-100);
    const m = premultMat(
      `attribute vec4 aV,aM; attribute vec3 aC; uniform float uPx,uNear; varying vec4 vC; void main(){
        float age=uT-aM.x, k=age/max(aM.y,.001);
        if(age<0.||k>1.||aM.y<=0.){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; return; }
        vec3 p=position+aV.xyz*(1.-exp(-1.8*age))/1.8; p.y-=.5*aM.w*age*age;
        vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv;
        float f=smoothstep(0.,.08,k)*(1.-k)*(1.-k*.3);
        vC=vec4(aC*f*smoothstep(uNear*.17,uNear,-mv.z),aV.w*f);
        gl_PointSize=min(aM.z*(1.-.4*k)*uPx/max(-mv.z,.1),uPx*.5); }`,
      `varying vec4 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; float i=exp(-r*r*5.)*(1.-smoothstep(.75,1.,r)); gl_FragColor=vec4(vC.rgb*i*1.5,vC.a*i); }`,
      { uNear: { value: near } },
    );
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 50;
  }

  emit(o: Emit): void {
    const [P, V, M, C] = this.a;
    const n = o.count ?? 1;
    const s = o.spread ?? 0;
    const j = o.jitter ?? 0;
    for (let c = 0; c < n; c++) {
      const i = this.i;
      this.i = (this.i + 1) % this.max;
      const y = Math.random() * 2 - 1;
      const az = Math.random() * 6.283;
      const r = Math.sqrt(1 - y * y);
      const q = Math.cbrt(Math.random());
      const [dx, dy, dz] = [Math.cos(az) * r * q, y * q, Math.sin(az) * r * q];
      P.setXYZ(i, o.pos.x + dx * j, o.pos.y + dy * j, o.pos.z + dz * j);
      V.setXYZW(i, (o.vel?.x ?? 0) + dx * s, (o.vel?.y ?? 0) + dy * s, (o.vel?.z ?? 0) + dz * s, o.solid ?? 0);
      M.setXYZW(i, shared.uT.value, (o.life ?? 1) * (0.6 + Math.random() * 0.6), (o.size ?? 0.2) * (0.6 + Math.random() * 0.8), o.gravity ?? 0);
      C.setXYZ(i, o.color.x, o.color.y, o.color.z);
    }
    for (const b of this.a) b.needsUpdate = true;
  }
}

/** Pelaajan ympärillä loputtomiin jatkuva leijuva kenttä: lumi, plankton, tulikärpäset, kipinät. */
export function ambientField(o: {
  n: number;
  box: number;
  color: THREE.Vector3;
  size: number;
  drift: THREE.Vector3;
  wobble?: number;
  twinkle?: number;
  height?: number;
}): THREE.Points {
  const p = new Float32Array(o.n * 3);
  for (let i = 0; i < p.length; i++) p[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const m = premultMat(
    `uniform float uPx,uL,uH,uS,uW,uTw; uniform vec3 uDr,uC; varying vec3 vC; void main(){
      vec3 L=vec3(uL,uH,uL); vec3 c=vec3(uCam.x,uH*.5-.3,uCam.z);
      vec3 w=position*L+uDr*uT+uW*vec3(sin(uT*.7+position.z*40.),.6*sin(uT*.9+position.x*50.),cos(uT*.6+position.y*30.));
      w=mod(w-c+L*.5,L)-L*.5+c; vec4 mv=viewMatrix*vec4(w,1.); gl_Position=projectionMatrix*mv;
      float d=length(w.xz-uCam.xz); float tw=mix(1.,pow(.5+.5*sin(uT*(1.+position.x*2.)+position.y*60.),3.),uTw);
      vC=uC*tw*smoothstep(uL*.5,uL*.3,d)*smoothstep(.3,1.4,-mv.z);
      gl_PointSize=min(uS*(.5+position.x)*uPx/max(-mv.z,.1),uPx*.06); }`,
    `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; float i=exp(-r*r*4.)*(1.-smoothstep(.75,1.,r)); gl_FragColor=vec4(vC*i,0.); }`,
    {
      uL: { value: o.box },
      uH: { value: o.height ?? 14 },
      uS: { value: o.size },
      uW: { value: o.wobble ?? 0.4 },
      uTw: { value: o.twinkle ?? 0 },
      uDr: { value: o.drift },
      uC: { value: o.color },
    },
  );
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 40;
  return pts;
}

// --- Valot ja maakuviot ---

const quad = new THREE.PlaneGeometry(2, 2);

/** Aina kameraan päin kääntyvä hehku. */
export class Glow extends THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  constructor(color: THREE.Vector3, size = 1, power = 1, depthTest = true) {
    super(
      quad,
      premultMat(
        `uniform float uSize; varying vec2 vU; void main(){ vU=position.xy;
          vec4 c=viewMatrix*modelMatrix*vec4(0.,0.,0.,1.); c.xy+=position.xy*uSize; gl_Position=projectionMatrix*c; }`,
        `uniform vec3 uC; uniform float uP; varying vec2 vU; void main(){ float r=length(vU);
          float i=(exp(-r*r*5.)*.55+exp(-r*r*60.)*1.4)*(1.-smoothstep(.7,1.,r));
          gl_FragColor=vec4((uC*i+vec3(exp(-r*r*140.)))*uP,0.); }`,
        { uSize: { value: size }, uC: { value: color }, uP: { value: power } },
        { depthTest },
      ),
    );
    this.frustumCulled = false;
    this.renderOrder = 45;
  }
  set size(v: number) {
    this.material.uniforms.uSize.value = v;
  }
  set power(v: number) {
    this.material.uniforms.uP.value = v;
    this.visible = v > 0.001;
  }
}

/** Taivaalle kohoava valopylväs, joka merkitsee paikan pellolla kaukaakin. */
export function lightBeam(color: THREE.Vector3, height = 30, width = 1.2): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const g = new THREE.PlaneGeometry(2, 1);
  g.translate(0, 0.5, 0);
  const m = new THREE.Mesh(
    g,
    premultMat(
      `uniform float uH,uW; varying vec2 vU; varying float vF; void main(){ vU=position.xy;
        vec3 b=(modelMatrix*vec4(0.,0.,0.,1.)).xyz; vec2 to=uCam.xz-b.xz; float d=length(to);
        vec3 s=vec3(to.y,0.,-to.x)/max(d,.01); float w=max(uW,d*.012);
        vec3 p=b+s*position.x*w+vec3(0.,position.y*uH,0.); vF=smoothstep(1.,6.,d);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      `uniform vec3 uC; uniform float uP; varying vec2 vU; varying float vF; ${NOISE} void main(){
        float x=abs(vU.x); float n=.65+.5*vnoise(vec2(vU.x*3.,vU.y*9.-uT*1.4));
        float i=(exp(-x*x*9.)*.5+exp(-x*x*90.))*n*pow(1.-vU.y,1.6)*(1.-smoothstep(.8,1.,x));
        gl_FragColor=vec4(uC*i*uP*vF,0.); }`,
      { uC: { value: color }, uH: { value: height }, uW: { value: width }, uP: { value: 1 } },
    ),
  );
  m.frustumCulled = false;
  m.renderOrder = 30;
  return m;
}

/**
 * Taikaympyrä maassa. uK = eteneminen 0–1 (täyttyvä reuna), uP = kirkkaus.
 * Riimut ja säteet piirretään varjostimessa, joten kuvio on terävä läheltäkin.
 */
export function runeCircle(color: THREE.Vector3, radius: number): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(
    quad.clone().rotateX(-Math.PI / 2),
    premultMat(
      `uniform float uR; varying vec2 vU; void main(){ vU=position.xz;
        gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position*vec3(uR,1.,uR),1.); }`,
      `uniform vec3 uC; uniform float uK,uP,uR; varying vec2 vU; ${NOISE}
      float ln(float d,float w){ float e=fwidth(d)*1.2; return smoothstep(w+e,w,abs(d))+.35*exp(-abs(d)/w*.45); }
      void main(){ float r=length(vU), a=atan(vU.y,vU.x); if(r>1.) discard;
        float w=.008; float i=ln(r-.95,w)+ln(r-.80,w*.7)+.6*ln(r-.42,w*.6);
        float s=a/6.2832+.5; float ra=fract(s+uT*.012)*28.; float id=floor(ra); vec2 c=vec2(fract(ra)-.5,(r-.875)/.10);
        float h=hash(vec2(id,3.)), h2=hash(vec2(id,7.));
        float ru=smoothstep(.07,.03,abs(c.x))*step(abs(c.y),.45);
        ru=max(ru,smoothstep(.08,.03,abs(c.y-(h-.5)*.6-c.x*(h2-.5)*3.))*step(abs(c.x),.3));
        i+=ru*.9;
        for(int k=0;k<2;k++){ float o=float(k)*.5236+uT*.05*(k==0?1.:-1.); float q=1.0472; float an=mod(a+o,q)-q*.5; i+=.55*ln(r*cos(an)-.69*.8660*.92,w*.6)*step(r,.8); }
        float fill=.10+.10*vnoise(vU*6.+uT*.4); i+=fill*(1.-r);
        float done=step(s,uK); i+=done*1.4*smoothstep(.035,.0,abs(r-.95));
        gl_FragColor=vec4(uC*i*uP*smoothstep(1.,.97,r),.25*uP*(1.-r)); }`,
      { uC: { value: color }, uK: { value: 0 }, uP: { value: 1 }, uR: { value: radius } },
    ),
  );
  m.position.y = 0.03;
  m.renderOrder = 5;
  m.frustumCulled = false;
  return m;
}

// --- Hahmot ---

/**
 * Hahmomateriaali: `deform` muokkaa pistettä p (vec3, mallin koordinaatit) ja `surf` asettaa
 * värin col. Käytössä ovat N (normaali), V (katsesuunta), rim (reunavalo), vP, vU ja W.
 */
export function creatureMat(o: {
  deform?: string;
  surf: string;
  uniforms?: Uniforms;
  decl?: string;
  transparent?: boolean;
  side?: THREE.Side;
}): THREE.ShaderMaterial {
  const decl = o.decl ?? '';
  const m = premultMat(
    `varying vec3 vN,vP,vW; varying vec2 vU; varying float vI; ${decl} ${NOISE}
    void main(){ vec3 p=position; vU=uv; vP=p; mat4 mm=modelMatrix; vI=0.;
      #ifdef USE_INSTANCING
      mm=modelMatrix*instanceMatrix; vI=fract(dot(instanceMatrix[3].xyz,vec3(.731,.37,.519)));
      #endif
      ${o.deform ?? ''}
      vec4 w=mm*vec4(p,1.); vW=w.xyz; vN=mat3(mm)*normal; gl_Position=projectionMatrix*viewMatrix*w; }`,
    `varying vec3 vN,vP,vW; varying vec2 vU; varying float vI; ${decl} ${NOISE}
    void main(){ vec3 N=normalize(vN); vec3 V=normalize(uCam-vW); if(!gl_FrontFacing) N=-N;
      float rim=pow(1.-clamp(dot(N,V),0.,1.),3.); float dist=length(uCam-vW); vec3 col=vec3(0.); float a=1.;
      ${o.surf}
      gl_FragColor=vec4(col,a); }`,
    o.uniforms ?? {},
    { side: o.side ?? THREE.DoubleSide },
  );
  if (!o.transparent) {
    m.transparent = false;
    m.depthWrite = true;
  }
  return m;
}

/** Rengas muotoa: [z, puolileveys, puolikorkeus, x-siirto, y-siirto]. */
export type Ring = [number, number, number, number?, number?];

/** Rakentaa sileän kappaleen z-akselin suuntaisista poikkileikkauksista. */
export function loft(rings: Ring[], seg = 12, sub = 4): THREE.BufferGeometry {
  const col = (k: number) => rings.map((r) => r[k] ?? 0);
  const cr = (v: number[], t: number) => {
    const i = Math.min(Math.floor(t), v.length - 2);
    const f = t - i;
    const [a, b, c, d] = [v[Math.max(0, i - 1)], v[i], v[i + 1], v[Math.min(v.length - 1, i + 2)]];
    return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3);
  };
  const cols = [0, 1, 2, 3, 4].map(col);
  const n = (rings.length - 1) * sub + 1;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / sub;
    const [z, rx, ry, cx, cy] = cols.map((v) => cr(v, t));
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2 - Math.PI / 2;
      pos.push(cx + Math.cos(a) * Math.max(rx, 0.001), cy + Math.sin(a) * Math.max(ry, 0.001), z);
      uv.push(j / seg, i / (n - 1));
    }
  }
  const w = seg + 1;
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < seg; j++) {
      const a = i * w + j;
      idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
