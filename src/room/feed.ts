import * as THREE from 'three';

/**
 * Kamerakuva tekstuurina. Näkymän piste (-1…1) löytyy kuvasta kohdasta piste / 2 * crop + 0,5:
 * AR-tilassa kuva vastaa näkymää sellaisenaan, videosta on reunoja rajattu pois.
 */
export interface CameraFeed {
  texture: THREE.Texture;
  crop: THREE.Vector2;
}

/** Ruudun peittävä suorakulmio omalla varjostimellaan. */
export function screenQuad(frag: string, uniforms: Record<string, THREE.IUniform>): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vN; void main(){ vN=position.xy; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: frag,
      uniforms,
      depthTest: false,
      depthWrite: false,
    }),
  );
  m.frustumCulled = false;
  return m;
}

/** Piirto XR-istunnon aikana tavalliseen kohteeseen: three.js käyttäisi muuten AR-kameraa. */
export function withoutXr(r: THREE.WebGLRenderer, f: () => void): void {
  const xr = r.xr.enabled;
  const target = r.getRenderTarget();
  r.xr.enabled = false;
  try {
    f();
  } finally {
    r.xr.enabled = xr;
    r.setRenderTarget(target);
  }
}

/** Pienentää kamerakuvan ja lukee sen muistiin ylin rivi ensin, pysäyttämättä piirtoa. */
export class FeedPass {
  readonly target: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.Camera();
  private readonly quad;

  constructor(w: number, h: number) {
    this.target = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    this.quad = screenQuad(
      `varying vec2 vN; uniform sampler2D uTex; uniform vec2 uCrop,uPix;
       vec3 at(vec2 o){ return texture2D(uTex,(vec2(vN.x,-vN.y)+o*uPix)*.5*uCrop+.5).rgb; }
       void main(){ gl_FragColor=vec4((at(vec2(-.5))+at(vec2(.5,-.5))+at(vec2(-.5,.5))+at(vec2(.5)))*.25,1.); }`,
      { uTex: { value: null }, uCrop: { value: new THREE.Vector2(1, 1) }, uPix: { value: new THREE.Vector2(1 / w, 1 / h) } },
    );
    this.scene.add(this.quad);
  }

  read(r: THREE.WebGLRenderer, feed: CameraFeed, out: Uint8Array): Promise<Uint8Array> {
    const u = this.quad.material.uniforms;
    u.uTex.value = feed.texture;
    u.uCrop.value.copy(feed.crop);
    let p!: Promise<unknown>;
    withoutXr(r, () => {
      r.setRenderTarget(this.target);
      r.render(this.scene, this.cam);
      p = r.readRenderTargetPixelsAsync(this.target, 0, 0, this.target.width, this.target.height, out);
    });
    return p.then(() => out);
  }

  dispose(): void {
    this.target.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
