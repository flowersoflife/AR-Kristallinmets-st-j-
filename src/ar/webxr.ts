import * as THREE from 'three';
import { CrystalObject, makeReticle } from './crystal';
import { Overlay } from './overlay';

/** Kuinka monen ruudun ajan maapinta pitää löytyä ennen automaattista sijoitusta. */
const STABLE_FRAMES = 25;
/** Jos maata ei löydy tässä ajassa (esim. tasainen lumi), kristalli sijoitetaan kameran eteen. */
const NO_SURFACE_TIMEOUT_S = 7;

/**
 * WebXR-kohtaaminen (Androidin Chrome + ARCore). Kristalli asettuu tunnistetulle maapinnalle,
 * ja pelaaja kerää sen napauttamalla. Palauttaa true, jos kristalli kerättiin.
 */
export async function runWebXrEncounter(): Promise<boolean> {
  const overlay = new Overlay(document.body);
  const session = await navigator.xr!.requestSession('immersive-ar', {
    requiredFeatures: ['hit-test'],
    optionalFeatures: ['dom-overlay'],
    domOverlay: { root: overlay.root },
  });

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local');
  renderer.domElement.className = 'ar-canvas';
  document.body.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 50);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
  const reticle = makeReticle();
  scene.add(reticle);
  const crystal = new CrystalObject();
  crystal.group.visible = false;
  scene.add(crystal.group);

  await renderer.xr.setSession(session);
  const viewerSpace = await session.requestReferenceSpace('viewer');
  const hitSource = (await session.requestHitTestSource!({ space: viewerSpace }))!;

  overlay.say('Osoita kameralla maahan. Kristalli ilmestyy pian.');
  // Napautukset käyttöliittymän nappeihin eivät saa laukaista AR-valintaa.
  overlay.root.addEventListener('beforexrselect', (e) => e.preventDefault());

  let placed = false;
  let stable = 0;
  let elapsed = 0;
  let collected = false;
  let last = performance.now();
  const raycaster = new THREE.Raycaster();
  const controller = renderer.xr.getController(0);
  scene.add(controller);

  const place = (m: THREE.Matrix4) => {
    crystal.group.position.setFromMatrixPosition(m);
    crystal.group.position.y += 0.45;
    crystal.group.visible = true;
    reticle.visible = false;
    placed = true;
    navigator.vibrate?.(80);
    overlay.say('Napauta kristallia kerätäksesi sen!');
  };

  controller.addEventListener('select', () => {
    if (!placed) {
      if (reticle.visible) place(reticle.matrix);
      return;
    }
    if (crystal.collecting) return;
    const m = controller.matrixWorld;
    raycaster.ray.origin.setFromMatrixPosition(m);
    raycaster.ray.direction.set(0, 0, -1).transformDirection(m);
    if (raycaster.intersectObject(crystal.hitTarget, false).length) {
      crystal.burst();
      navigator.vibrate?.([60, 40, 160]);
      overlay.say('Kristalli kerätty!');
    }
  });

  return new Promise<boolean>((resolve) => {
    const end = () => session.end().catch(() => {});
    overlay.closeBtn.addEventListener('click', end);
    session.addEventListener('end', () => {
      renderer.setAnimationLoop(null);
      hitSource.cancel();
      renderer.dispose();
      renderer.domElement.remove();
      overlay.remove();
      resolve(collected);
    });

    renderer.setAnimationLoop((_t, frame) => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      elapsed += dt;
      if (!placed && frame) {
        const ref = renderer.xr.getReferenceSpace()!;
        const hits = frame.getHitTestResults(hitSource);
        const pose = hits[0]?.getPose(ref);
        if (pose) {
          reticle.matrix.fromArray(pose.transform.matrix);
          reticle.visible = true;
          if (++stable >= STABLE_FRAMES) place(reticle.matrix);
        } else {
          reticle.visible = false;
          stable = 0;
        }
        if (!placed && elapsed > NO_SURFACE_TIMEOUT_S) {
          // Varasijoitus: 1,5 m kameran eteen, hieman alemmas.
          const cam = renderer.xr.getCamera();
          const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
          fwd.y = 0;
          fwd.normalize().multiplyScalar(1.5);
          const p = cam.position.clone().add(fwd);
          p.y -= 0.9;
          place(new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
        }
      }
      if (placed && crystal.update(dt) && !collected) {
        collected = true;
        setTimeout(end, 400);
      }
      renderer.render(scene, camera);
    });
  });
}
