import * as THREE from 'three';
import { premultMat, rgb } from '../games/fx';
import { type CameraFeed, screenQuad, withoutXr } from './feed';

/** Silmien ja kotelon linssien väli metreinä. */
const IPD = 0.063;
/** Etäisyys, jolle kamerakuva asetetaan silmien välistä eroa laskettaessa. */
export const PHOTO_M = 2.2;
/** CSS-pikselin koko metreinä: Androidissa noin 160 pikseliä tuumalla. */
const CSS_PX_M = 0.0254 / 160;

export interface EyeView {
  /** -1 = vasen tai alempi puolisko, 1 = oikea tai ylempi. */
  side: -1 | 1;
  /** Puolisko kuvapisteinä: x, y, leveys, korkeus. */
  rect: [number, number, number, number];
  /** Silmän siirtymä kameran akseleilla. */
  offset: { x: number; y: number };
  proj: THREE.Matrix4;
}

/**
 * Jakaa ruudun kahtia pitkän sivunsa suunnassa. Näin jako on oikein sekä vaaka-asennossa että
 * silloin, kun puhelimen automaattinen kääntö on pois päältä ja kuva on pystyssä: ylempi
 * puolisko on aina sen silmän edessä, jonka puolella puhelimen yläreuna on.
 */
export function eyeViews(w: number, h: number, camProj: ArrayLike<number>, longM: number, near: number, far: number): EyeView[] {
  const wide = w >= h;
  const half = Math.floor(Math.max(w, h) / 2);
  const short = Math.min(w, h);
  // Kamerakuva täyttää puoliskon pitkän sivun suunnassa, reunoilla näkyy hieman jatkettua kuvaa.
  const t = THREE.MathUtils.clamp(1.08 / camProj[wide ? 0 : 5], 0.45, 0.8);
  const kLong = 1 / t;
  const kShort = (kLong * half) / short;
  // Linssin keskikohta on lähempänä puhelimen keskiviivaa kuin puoliskon keskikohta.
  const shift = THREE.MathUtils.clamp(1 - IPD / 2 / (longM / 4), 0, 0.3);
  return ([-1, 1] as const).map((side) => {
    const p = new THREE.Matrix4();
    const e = p.elements;
    e[0] = wide ? kLong : kShort;
    e[5] = wide ? kShort : kLong;
    e[wide ? 8 : 9] = side * shift;
    e[10] = -(far + near) / (far - near);
    e[14] = (-2 * far * near) / (far - near);
    e[11] = -1;
    e[15] = 0;
    const at = side > 0 ? half : 0;
    return {
      side,
      rect: wide ? [at, 0, half, h] : [0, at, w, half],
      offset: { x: wide ? (side * IPD) / 2 : 0, y: wide ? 0 : (side * IPD) / 2 },
      proj: p,
    };
  });
}

/** Lasitila: kamerakuva ja peli piirretään erikseen kummallekin silmälle. */
export class Glasses {
  private readonly eye = new THREE.PerspectiveCamera();
  private readonly photo = screenQuad(
    `varying vec2 vN; uniform sampler2D uTex; uniform vec2 uCrop,uHas; uniform vec3 uOff; uniform mat4 uInv,uCamP;
     vec3 at(vec2 n){ n=abs(mod(n-1.,4.)-2.)-1.; return texture2D(uTex,n*.5*uCrop+.5).rgb; }
     void main(){
       if(uHas.x<.5){ gl_FragColor=vec4(.05,.04,.08,1.); return; }
       vec4 d=uInv*vec4(vN,0.,1.); vec3 p=d.xyz/-d.z*${PHOTO_M.toFixed(1)}+uOff;
       vec4 c=uCamP*vec4(p,1.); vec2 n=c.xy/c.w; vec2 o=max(abs(n)-1.,0.); float out_=max(o.x,o.y);
       if(out_<=0.){ gl_FragColor=vec4(at(n),1.); return; }
       // Kameran näkökentän ulkopuolella on kuvan sumea ja himmeä jatke.
       vec3 s=vec3(0.); float r=min(.22,out_*1.5); for(int i=0;i<10;i++){ float a=float(i)*2.4; s+=at(n+r*sqrt((float(i)+.5)/10.)*vec2(cos(a),sin(a))); }
       gl_FragColor=vec4(s*.1*mix(1.,.45,smoothstep(0.,.35,out_)),1.); }`,
    {
      uTex: { value: null },
      uCrop: { value: new THREE.Vector2(1, 1) },
      uHas: { value: new THREE.Vector2() },
      uOff: { value: new THREE.Vector3() },
      uInv: { value: new THREE.Matrix4() },
      uCamP: { value: new THREE.Matrix4() },
    },
  );
  private readonly size = new THREE.Vector2();

  constructor() {
    this.photo.renderOrder = -1000;
  }

  render(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, feed: CameraFeed | null, onEye: (eye: THREE.PerspectiveCamera, heightPx: number) => void, full?: THREE.Vector4): void {
    const target = r.getRenderTarget();
    // AR-istunnossa kuvan koko on kameran kuva-alassa: selain voi muuttaa sitä kesken kaiken.
    if (full) this.size.set(full.z, full.w);
    else if (target) this.size.set(target.width, target.height);
    else r.getDrawingBufferSize(this.size);
    const { x: w, y: h } = this.size;
    const longM = Math.max(innerWidth, innerHeight) * CSS_PX_M;
    const u = this.photo.material.uniforms;
    u.uTex.value = feed?.texture ?? null;
    u.uHas.value.x = feed ? 1 : 0;
    if (feed) u.uCrop.value.copy(feed.crop);
    u.uCamP.value.copy(cam.projectionMatrix);
    scene.add(this.photo);
    const pr = r.getPixelRatio();
    withoutXr(r, () => {
      for (const v of eyeViews(w, h, cam.projectionMatrix.elements, longM, cam.near, cam.far)) {
        const e = this.eye;
        cam.matrixWorld.decompose(e.position, e.quaternion, e.scale);
        e.position.add(new THREE.Vector3(v.offset.x, v.offset.y, 0).applyQuaternion(e.quaternion));
        e.scale.setScalar(1);
        e.updateMatrixWorld(true);
        e.projectionMatrix.copy(v.proj);
        e.projectionMatrixInverse.copy(v.proj).invert();
        u.uInv.value.copy(e.projectionMatrixInverse);
        u.uOff.value.set(v.offset.x, v.offset.y, 0);
        const [x, y, ew, eh] = v.rect;
        if (target) {
          target.viewport.set(x, y, ew, eh);
          target.scissor.set(x, y, ew, eh);
          target.scissorTest = true;
          r.setRenderTarget(target);
        } else {
          r.setViewport(x / pr, y / pr, ew / pr, eh / pr);
          r.setScissor(x / pr, y / pr, ew / pr, eh / pr);
          r.setScissorTest(true);
        }
        onEye(e, eh);
        r.render(scene, e);
      }
    });
    scene.remove(this.photo);
    if (target) {
      target.viewport.set(0, 0, target.width, target.height);
      target.scissor.set(0, 0, target.width, target.height);
      target.scissorTest = false;
      r.setRenderTarget(target);
    } else {
      r.setScissorTest(false);
      r.setViewport(0, 0, w / pr, h / pr);
    }
  }

  dispose(): void {
    this.photo.geometry.dispose();
    this.photo.material.dispose();
  }
}

/** Lasitilan tekstit ja nuolet: tavallinen käyttöliittymä näkyisi vain ruudun keskellä. */
export class FloatingHud {
  readonly group = new THREE.Group();
  private readonly canvas = document.createElement('canvas');
  private readonly tex: THREE.CanvasTexture;
  private readonly panel: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly arrows: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private shown = '';
  private n = 0;

  constructor() {
    this.canvas.width = 768;
    this.canvas.height = 256;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.NoColorSpace;
    this.panel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.96, 0.32),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    // Piirretään värit sellaisinaan, kuten pelin muutkin varjostimet.
    this.panel.material.onBeforeCompile = (s) => (s.fragmentShader = s.fragmentShader.replace('#include <colorspace_fragment>', ''));
    this.panel.renderOrder = 90;
    this.panel.frustumCulled = false;
    this.group.add(this.panel);
  }

  begin(): void {
    this.n = 0;
  }

  /** Nuoli katseen reunalla kohti pistettä, jos se ei ole edessä. */
  point(to: THREE.Vector3, cam: THREE.Camera, color: string): void {
    const v = to.clone().applyMatrix4(cam.matrixWorldInverse);
    if (Math.atan2(Math.hypot(v.x, v.y), -v.z) < 0.45) return;
    const a = Math.atan2(v.y, v.x);
    let m = this.arrows[this.n];
    if (!m) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([0.04, 0, 0, -0.02, 0.028, 0, -0.008, 0, 0, 0.04, 0, 0, -0.008, 0, 0, -0.02, -0.028, 0], 3));
      m = new THREE.Mesh(
        g,
        premultMat('void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', 'uniform vec3 uC; void main(){ gl_FragColor=vec4(uC,1.)*(.75+.25*sin(uT*5.)); }', { uC: { value: new THREE.Vector3() } }, { depthTest: false }),
      );
      m.frustumCulled = false;
      m.renderOrder = 91;
      this.arrows.push(m);
      this.group.add(m);
    }
    this.n++;
    m.material.uniforms.uC.value.copy(rgb(new THREE.Color(color).getHex()));
    m.position.set(Math.cos(a) * 0.36, Math.sin(a) * 0.36, -1.2).applyMatrix4(cam.matrixWorld);
    m.quaternion.setFromRotationMatrix(cam.matrixWorld).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a));
  }

  /** Teksti leijuu katseen alla ja pysyy suorassa, vaikka puhelin olisi kyljellään. */
  end(cam: THREE.Camera, dt: number, title: string, line: string, stats: string): void {
    this.arrows.forEach((m, i) => (m.visible = i < this.n));
    const eye = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const f = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
    const right = new THREE.Vector3(-f.z, 0, f.x);
    if (right.lengthSq() < 0.02) right.set(1, 0, 0).transformDirection(cam.matrixWorld);
    right.normalize();
    const up = right.clone().cross(f);
    const goal = eye.clone().addScaledVector(f, 1.3).addScaledVector(up, title ? 0.14 : -0.34);
    const p = this.panel.position;
    if (p.distanceTo(goal) > 1) p.copy(goal);
    else p.lerp(goal, 1 - Math.exp(-dt * 7));
    this.panel.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, f.clone().negate()));
    const key = `${title}|${line}|${stats}`;
    if (key === this.shown) return;
    this.shown = key;
    const c = this.canvas.getContext('2d')!;
    const { width: W, height: H } = this.canvas;
    c.clearRect(0, 0, W, H);
    c.textAlign = 'center';
    c.fillStyle = '#fff';
    c.shadowColor = '#000';
    c.shadowBlur = 12;
    const fit = (t: string, y: number, px: number, font: string) => {
      c.font = `${px}px ${font}`;
      const k = Math.min(1, (W - 30) / c.measureText(t).width);
      c.font = `${Math.floor(px * k)}px ${font}`;
      c.fillText(t, W / 2, y);
    };
    if (title) fit(title, 92, 92, "'Grenze Gotisch', serif");
    // Pitkä ohje kahdelle riville, jotta se pysyy luettavana.
    const words = line.split(' ');
    const rows = line.length > 38 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : line ? [line] : [];
    rows.forEach((t, i) => fit(t, 140 + i * 48, 42, 'system-ui, sans-serif'));
    c.fillStyle = '#ffd9b0';
    fit(stats, 236, 40, 'system-ui, sans-serif');
    this.tex.needsUpdate = true;
  }

  dispose(): void {
    this.tex.dispose();
  }
}
