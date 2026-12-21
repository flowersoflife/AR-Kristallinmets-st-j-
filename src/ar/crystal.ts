import * as THREE from 'three';

/** Hehkuva taikakristalli: venytetty oktaedri, sisähehku, valo ja leijuvat kipinät. */
export class CrystalObject {
  readonly group = new THREE.Group();
  /** Isompi näkymätön pallo napautuksen osumatarkistukseen. */
  readonly hitTarget: THREE.Mesh;
  private readonly core: THREE.Mesh;
  private readonly shell: THREE.Mesh;
  private readonly sparks: THREE.Points;
  private readonly light: THREE.PointLight;
  private t = 0;
  private burstT = -1;
  private vis = 1;
  private visTarget = 1;

  constructor(size = 0.35) {
    const geo = new THREE.OctahedronGeometry(size, 0);
    geo.scale(0.6, 1.25, 0.6);
    this.core = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color: 0x5ef2ff,
        emissive: 0x1aa8ff,
        emissiveIntensity: 1.2,
        metalness: 0.1,
        roughness: 0.15,
        flatShading: true,
      }),
    );
    this.shell = new THREE.Mesh(
      geo.clone().scale(1.35, 1.2, 1.35),
      new THREE.MeshBasicMaterial({
        color: 0xb9a6ff,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
      }),
    );
    this.light = new THREE.PointLight(0x6fe8ff, 3, 4);

    const n = 60;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = size * (0.8 + Math.random() * 1.6);
      pos.set([Math.cos(a) * r, (Math.random() - 0.3) * size * 3, Math.sin(a) * r], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.sparks = new THREE.Points(
      sg,
      new THREE.PointsMaterial({
        color: 0xcff8ff,
        size: size * 0.08,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );

    this.hitTarget = new THREE.Mesh(
      new THREE.SphereGeometry(size * 2.2, 12, 8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    // Kuori näytetään vain keräysefektissä (läpinäkyvä kuori näytti kamerakuvan päällä harmaalta).
    this.shell.visible = false;
    this.group.add(this.core, this.shell, this.sparks, this.light, this.hitTarget);
  }

  /**
   * Himmentää kristallin (1 = täysin näkyvä, 0 = piilossa), esim. puun latvuksen takana.
   * Muutos liukuu pehmeästi update-kutsuissa.
   */
  setVisibility(k: number): void {
    this.visTarget = Math.max(0, Math.min(1, k));
  }

  get collecting(): boolean {
    return this.burstT >= 0;
  }

  /** Käynnistää keräysefektin. */
  burst(): void {
    if (this.burstT < 0) this.burstT = 0;
  }

  /** Päivittää animaation. Palauttaa true, kun keräysefekti on valmis. */
  update(dt: number): boolean {
    this.t += dt;
    this.core.rotation.y += dt * 0.8;
    this.shell.rotation.y -= dt * 0.5;
    this.sparks.rotation.y += dt * 0.3;
    const bob = Math.sin(this.t * 2) * 0.05;
    this.core.position.y = this.shell.position.y = bob;
    this.vis += (this.visTarget - this.vis) * (1 - Math.exp(-dt * 4));
    const coreMat = this.core.material as THREE.MeshStandardMaterial;
    coreMat.transparent = this.vis < 0.99;
    coreMat.opacity = this.vis;
    this.light.intensity = (2.5 + Math.sin(this.t * 3) * 0.8) * this.vis;
    if (this.burstT < 0) {
      (this.sparks.material as THREE.PointsMaterial).opacity = 0.9 * this.vis;
      return false;
    }
    this.burstT += dt;
    const k = Math.min(this.burstT / 0.9, 1);
    this.core.scale.setScalar(1 + k * 0.6);
    (this.core.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2 + k * 6;
    this.shell.scale.setScalar(1 + k * 1.5);
    (this.shell.material as THREE.MeshBasicMaterial).opacity = 0.18 * (1 - k);
    this.sparks.scale.setScalar(1 + k * 5);
    (this.sparks.material as THREE.PointsMaterial).opacity = 0.9 * (1 - k) * this.vis;
    this.core.visible = k < 0.85;
    return k >= 1;
  }
}
