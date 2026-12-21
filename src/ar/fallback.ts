import * as THREE from 'three';
import { CameraView } from './cameraView';
import { CrystalObject } from './crystal';
import { Overlay } from './overlay';

/**
 * Varatila ilman WebXR:ää: kamerakuva taustalla ja kristalli piirretään sen päälle.
 * Asentoanturi pitää kristallin paikallaan maailmassa. Kristalli sijoitetaan 3 m siihen
 * suuntaan, johon puhelin osoittaa kohtaamisen alussa.
 */
export async function runFallbackEncounter(): Promise<boolean> {
  const view = new CameraView({ wantAbsolute: false });
  await view.start();
  const overlay = new Overlay(document.body);
  overlay.root.classList.add('fallback');
  const crystal = new CrystalObject();
  view.scene.add(crystal.group);

  const placeAhead = () => {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(view.camera.quaternion);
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
      view.dispose();
      overlay.remove();
      resolve(collected);
    };
    overlay.closeBtn.addEventListener('click', end);

    view.renderer.domElement.addEventListener('pointerdown', (e) => {
      if (crystal.collecting) return;
      ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      raycaster.setFromCamera(ndc, view.camera);
      if (raycaster.intersectObject(crystal.hitTarget, false).length) {
        crystal.burst();
        navigator.vibrate?.([60, 40, 160]);
        overlay.say('Kristalli kerätty!');
      }
    });

    let last = performance.now();
    let placedWithSensor = false;
    view.renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      view.updateOrientation(dt, 0.12, 0.8);
      if (view.hasOrientation && !placedWithSensor) {
        // Ensimmäinen anturilukema: kristalli sinne, minne puhelin osoittaa.
        placedWithSensor = true;
        placeAhead();
      }
      if (crystal.update(dt) && !collected) {
        collected = true;
        setTimeout(end, 400);
      }
      view.renderer.render(view.scene, view.camera);
    });
  });
}
