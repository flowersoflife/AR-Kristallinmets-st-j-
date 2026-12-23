import * as THREE from 'three';
import { Avatar, GEAR, HATS, KINDS, type Look, PAINTS, loadLook, randomLook, saveLook } from './avatar';

const make = (tag: string, cls = '', text = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/** Hahmon muokkaus: pyörivä 3D-malli ja valinnat. Tallentuu heti, ja muut näkevät hahmon seuraavassa pelissä. */
export function editAvatar(): Promise<void> {
  const look: Look = loadLook();
  const d = document.createElement('dialog');
  d.className = 'g-sheet g-avatar';
  d.style.setProperty('--accent', '#c79bff');
  const canvas = document.createElement('canvas');
  const rows = make('div', 'g-picks');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(1, 2, 3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x556080, 1.8), sun);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  cam.position.set(0, 0.35, 4.9);
  cam.lookAt(0, 0.12, 0);
  let avatar: Avatar | null = null;
  let turn = 0.35;
  let drag: number | null = null;

  const rebuild = () => {
    if (avatar) {
      scene.remove(avatar.group);
      avatar.dispose();
    }
    avatar = new Avatar(look);
    scene.add(avatar.group);
    saveLook(look);
  };
  const paint = () => {
    rows.replaceChildren();
    const row = (title: string, key: keyof Look, items: string[], swatch = false) => {
      const box = make('div', swatch ? 'g-swatches' : 'g-chips');
      items.forEach((name, i) => {
        const b = make('button', look[key] === i ? 'on' : '', swatch ? '' : name);
        b.setAttribute('aria-pressed', String(look[key] === i));
        if (swatch) {
          b.style.background = name;
          b.setAttribute('aria-label', `${title} ${i + 1}`);
        }
        b.addEventListener('click', () => {
          look[key] = i;
          rebuild();
          paint();
        });
        box.append(b);
      });
      rows.append(make('h3', '', title), box);
    };
    row('Hahmo', 'kind', KINDS);
    row('Pääväri', 'main', PAINTS, true);
    row('Korosteväri', 'trim', PAINTS, true);
    row('Päähine', 'hat', HATS);
    row('Varuste', 'gear', GEAR);
  };

  const dice = make('button', 'secondary', 'Arvo hahmo');
  dice.addEventListener('click', () => {
    Object.assign(look, randomLook());
    rebuild();
    paint();
  });
  const ok = make('button', '', 'Valmis');
  ok.addEventListener('click', () => d.close());
  const buttons = make('div', 'buttons');
  buttons.append(dice, ok);
  d.append(make('h2', '', 'Oma hahmo'), canvas, rows, buttons);
  document.body.append(d);
  rebuild();
  paint();
  d.showModal();

  canvas.addEventListener('pointerdown', (e) => {
    drag = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag === null) return;
    turn += (e.clientX - drag) * 0.012;
    drag = e.clientX;
  });
  for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => (drag = null));
  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    const size = renderer.getSize(new THREE.Vector2());
    if (w && (size.x !== w || size.y !== h)) {
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    }
    if (drag === null) turn += dt * 0.5;
    avatar!.group.rotation.y = turn;
    avatar!.update(dt, now / 1000, 0, 0, false);
    renderer.render(scene, cam);
  });

  return new Promise((res) =>
    d.addEventListener('close', () => {
      renderer.setAnimationLoop(null);
      avatar?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      d.remove();
      res();
    }),
  );
}
