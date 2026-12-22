import * as THREE from 'three';
import { premultMat, rgb } from '../games/fx';

/** Käden luut pistepareina. */
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
const PER = 7;

/** Tähtäin seinän pinnassa ja valosta punottu käsi, josta näkee, että peli tunnistaa käden. */
export class Pointer {
  readonly group = new THREE.Group();
  private readonly ring: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly hand: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly smooth = Array.from({ length: 21 }, () => new THREE.Vector3());
  private fade = 0;

  constructor() {
    this.ring = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      premultMat(
        `uniform float uSize; varying vec2 vU; void main(){ vU=position.xy; vec4 c=viewMatrix*modelMatrix*vec4(0.,0.,0.,1.);
          c.xy+=position.xy*uSize*-c.z; gl_Position=projectionMatrix*c; }`,
        `uniform float uLock,uLoad; varying vec2 vU; void main(){ float r=length(vU); float R=mix(.74,.5,uLock);
          float i=smoothstep(.10,.03,abs(r-R))+exp(-r*r*160.)*1.2; vec3 c=mix(vec3(1.,.93,.82),vec3(1.,.58,.22),uLock);
          float a=atan(vU.x,vU.y)/6.2832+.5; float l=smoothstep(.07,.03,abs(r-.92))*step(a,uLoad);
          gl_FragColor=vec4(c*i+vec3(1.,.85,.5)*l,max(i,l)*.35); }`,
        { uSize: { value: 0.045 }, uLock: { value: 0 }, uLoad: { value: 0 } },
        { depthTest: false },
      ),
    );
    this.ring.frustumCulled = false;
    this.ring.renderOrder = 80;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BONES.length * PER * 3), 3));
    this.hand = new THREE.Points(
      g,
      premultMat(
        'uniform float uPx,uFar; void main(){ vec4 p=viewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; gl_PointSize=clamp(.011*uFar*uPx/-p.z,3.,60.); }',
        `uniform vec3 uC; uniform float uA; void main(){ float r=length(gl_PointCoord-.5)*2.; float i=exp(-r*r*4.)*(1.-smoothstep(.8,1.,r))*uA; gl_FragColor=vec4(uC*i,i*.2); }`,
        { uC: { value: rgb(0xffd9a0) }, uA: { value: 0 }, uFar: { value: 1 } },
        { depthTest: false },
      ),
    );
    this.hand.frustumCulled = false;
    this.hand.renderOrder = 79;
    this.group.add(this.ring, this.hand);
  }

  /** load: katseella ampumisen latautuminen 0–1. far: käsi siirretään silmästä katsoen näin moninkertaiselle etäisyydelle. */
  update(dt: number, at: THREE.Vector3, locked: boolean, load: number, joints: THREE.Vector3[] | null, pinch: boolean, eye: THREE.Vector3, far = 1): void {
    const u = this.ring.material.uniforms;
    this.ring.position.copy(at);
    u.uLock.value += ((locked || pinch ? 1 : 0) - u.uLock.value) * Math.min(1, dt * 14);
    u.uLoad.value = load;
    if (joints && this.fade < 0.02) this.smooth.forEach((p, i) => p.copy(joints[i]));
    this.fade += ((joints ? 1 : 0) - this.fade) * Math.min(1, dt * 9);
    this.hand.visible = this.fade > 0.01;
    this.hand.material.uniforms.uA.value = this.fade * (pinch ? 1.5 : 0.8);
    this.hand.material.uniforms.uFar.value = far;
    if (!joints) return;
    const k = 1 - Math.exp(-dt * 22);
    this.smooth.forEach((p, i) => p.lerp(joints[i], k));
    const pos = this.hand.geometry.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    BONES.forEach(([a, b], i) => {
      for (let j = 0; j < PER; j++) {
        v.lerpVectors(this.smooth[a], this.smooth[b], j / (PER - 1)).sub(eye).multiplyScalar(far).add(eye);
        pos.setXYZ(i * PER + j, v.x, v.y, v.z);
      }
    });
    pos.needsUpdate = true;
  }
}
