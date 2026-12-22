import * as THREE from 'three';

/** Heijastusten ympäristö: lämmin huone, viileä ikkunavalo ja himmeä lattia. Syntyy koodissa. */
export function makeEnvironment(renderer: THREE.WebGLRenderer, night = 0): THREE.Texture {
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(10, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { uNight: { value: night } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 d; uniform float uNight;
void main(){
  vec3 n = normalize(d);
  vec3 top = mix(vec3(0.95, 0.92, 0.88), vec3(0.16, 0.22, 0.42), uNight);
  vec3 mid = mix(vec3(0.62, 0.55, 0.48), vec3(0.14, 0.15, 0.28), uNight);
  vec3 low = mix(vec3(0.26, 0.2, 0.16), vec3(0.07, 0.06, 0.1), uNight);
  vec3 c = n.y > 0.0 ? mix(mid, top, smoothstep(0.0, 0.8, n.y)) : mix(mid, low, smoothstep(0.0, 0.5, -n.y));
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  scene.add(sky);
  const lamp = (w: number, h: number, c: THREE.ColorRepresentation, k: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  // Iso pehmeä valo ylhäältä, ikkuna sivulta ja lämmin lamppu takaa: kiiltävät pinnat saavat selvät heijastukset.
  lamp(5, 5, 0xfff1dd, 6, 1, 8, 2);
  lamp(3, 4, 0xbfdcff, 5, -7, 2.5, 3);
  lamp(2, 2, 0xffc37a, 7, 6, 1.5, -4);
  const gen = new THREE.PMREMGenerator(renderer);
  const rt = gen.fromScene(scene, 0.03);
  gen.dispose();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    (m.material as THREE.Material | undefined)?.dispose();
  });
  return rt.texture;
}
