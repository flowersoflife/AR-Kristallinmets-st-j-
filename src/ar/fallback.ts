import * as THREE from 'three';
import { CrystalObject } from './crystal';
import { Overlay } from './overlay';

/**
 * Varatila ilman WebXR:ää: kamerakuva taustalla ja kristalli piirretään sen päälle.
 * Puhelimen asentoanturi kääntää näkymää, joten kristalli pysyy paikallaan maailmassa.
 * Kristalli sijoitetaan 3 m siihen suuntaan, johon puhelin osoittaa kohtaamisen alussa.
 */
export async function runFallbackEncounter(): Promise<boolean> {
  const overlay = new Overlay(document.body);
  overlay.root.classList.add('fallback');

  const video = document.createElement('video');
  video.className = 'ar-video';
  video.playsInline = true;
  video.muted = true;
  document.body.append(video);
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
  } catch {
    video.classList.add('no-camera');
  }

  // iPhone vaatii luvan asentoanturille.
  const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  if (typeof DOE.requestPermission === 'function') {
    try {
      await DOE.requestPermission();
    } catch {
      /* jatketaan ilman anturia */
    }
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.domElement.className = 'ar-canvas';
  document.body.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 50);
  camera.position.set(0, 1.4, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
  const crystal = new CrystalObject();
  scene.add(crystal.group);

  // Asentoanturi → kameran suunta (sama muunnos kuin three.js:n DeviceOrientationControlsissa).
  let orient: { a: number; b: number; g: number } | null = null;
  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    orient = { a: e.alpha, b: e.beta, g: e.gamma };
  };
  window.addEventListener('deviceorientation', onOrient);

  const euler = new THREE.Euler();
  const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
  const q0 = new THREE.Quaternion();
  const zee = new THREE.Vector3(0, 0, 1);
  const deg = THREE.MathUtils.DEG2RAD;
  const applyOrientation = () => {
    if (!orient) return;
    const screenAngle = (screen.orientation?.angle ?? 0) * deg;
    euler.set(orient.b * deg, orient.a * deg, -orient.g * deg, 'YXZ');
    camera.quaternion.setFromEuler(euler).multiply(q1).multiply(q0.setFromAxisAngle(zee, -screenAngle));
  };

  const placeAhead = () => {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    dir.y = 0;
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
    dir.normalize();
    crystal.group.position.set(dir.x * 3, 0.9, dir.z * 3);
  };
  placeAhead();
  overlay.say('Kristalli on edessäsi. Napauta sitä!');

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let collected = false;

  return new Promise<boolean>((resolve) => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      renderer.setAnimationLoop(null);
      window.removeEventListener('deviceorientation', onOrient);
      stream?.getTracks().forEach((t) => t.stop());
      renderer.dispose();
      renderer.domElement.remove();
      video.remove();
      overlay.remove();
      resolve(collected);
    };
    overlay.closeBtn.addEventListener('click', end);

    renderer.domElement.addEventListener('pointerdown', (e) => {
      if (crystal.collecting) return;
      ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.intersectObject(crystal.hitTarget, false).length) {
        crystal.burst();
        navigator.vibrate?.([60, 40, 160]);
        overlay.say('Kristalli kerätty!');
      }
    });

    let last = performance.now();
    let firstOrient = true;
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      applyOrientation();
      if (orient && firstOrient) {
        // Ensimmäinen anturilukema: sijoitetaan kristalli sinne, minne puhelin osoittaa.
        firstOrient = false;
        placeAhead();
      }
      if (crystal.update(dt) && !collected) {
        collected = true;
        setTimeout(end, 400);
      }
      renderer.render(scene, camera);
    });
  });
}
