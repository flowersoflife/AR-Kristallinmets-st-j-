import * as THREE from 'three';
import { type LatLon, bearingDeg, distanceM, toLocal } from '../core/geo';
import type { OrientationTracker } from '../sensors/orientation';
import { CameraView } from './cameraView';
import { type Obstacle, alignPoints } from '../game/obstacles';
import { CrystalObject } from './crystal';
import { Occluders } from './occluders';
import { Overlay } from './overlay';

export interface FinderTarget {
  id: number;
  pos: LatLon;
  collected: boolean;
}

export interface FinderOptions {
  getPos: () => LatLon | null;
  getTargets: () => FinderTarget[];
  /** Etäisyys, jolla kristallin voi kerätä (nappi tai napautus). */
  encounterM: number;
  /** Kutsutaan, kun pelaaja keräsi kristallin napauttamalla. */
  onCollect?: (id: number) => void;
  /** Suljetaanko näkymä, kun puhelin lasketaan vaakatasoon. */
  closeWhenFlat?: boolean;
  /** Yhteinen asentoseuraaja (sama kuin tutkalla). */
  orientation: OrientationTracker;
  /** Talot ja puut, joiden taakse kristallit piiloutuvat. */
  obstacles?: Obstacle[];
  /** Kompassin korjaus asteina; jaettu objekti, jotta kohdistus säilyy näkymästä toiseen. */
  calibration?: { offsetDeg: number };
  /** Lisäosat (esim. moninpelin avatarit ja loitsut), jotka piirtävät samaan näkymään. */
  extensions?: FinderExtension[];
}

/** Mitä lisäosa saa käyttöönsä kameranäkymästä. */
export interface FinderContext {
  /** Maailman ryhmä: -Z = pohjoinen, +X = itä, origo = pelaaja. */
  world: THREE.Group;
  view: CameraView;
  overlay: Overlay;
  /** Kerros etäisyys- ja nimilapuille. */
  labels: HTMLElement;
  /** Lisää napin Sulje-napin yläpuolelle. */
  addButton: (btn: HTMLElement) => void;
}

export interface FinderFrame {
  pos: LatLon | null;
  /** Todellinen tähtäyssuunta asteina (kompassin korjaus huomioitu). */
  heading: number;
  dt: number;
  now: number;
}

export interface FinderExtension {
  attach(c: FinderContext): void;
  /** Palauttaa halutessaan ohjetekstin, joka näytetään ruudun yläreunassa. */
  update(f: FinderFrame): string | null;
  detach(): void;
}

/** Kohdistuksessa hyväksytään nurkka tai puu, joka on enintään näin kaukana tähtäyssuunnasta. */
const ALIGN_MAX_DEG = 35;
const UP = new THREE.Vector3(0, 1, 0);

export type FinderResult = 'closed' | 'flat';

/** Kuinka kauan puhelimen pitää olla vaakatasossa ennen paluuta tutkaan. */
const FLAT_HOLD_MS = 600;

/** Valopylvään korkeus metreinä (näkyy kaukaa pellon yli). */
const BEAM_HEIGHT_M = 25;

interface Beacon {
  group: THREE.Group;
  crystal: CrystalObject;
  beam: THREE.Mesh;
  label: HTMLDivElement;
  distance: number;
  reported: boolean;
}

/**
 * Etsintänäkymä: kamerakuvaan piirretään pellon kaikki kristallit valopylväinä
 * oikeisiin kompassisuuntiin. Kauempana olevia suurennetaan, jotta ne erottuvat.
 * Palauttaa 'flat', jos näkymä suljettiin laskemalla puhelin vaakatasoon.
 */
export async function runFinder(opts: FinderOptions): Promise<FinderResult> {
  const view = new CameraView(opts.orientation, { far: 600 });
  await view.start();
  const overlay = new Overlay(document.body);
  overlay.root.classList.add('finder', 'fade');
  requestAnimationFrame(() => overlay.root.classList.add('shown'));
  const labels = document.createElement('div');
  labels.className = 'finder-labels';
  overlay.root.prepend(labels);
  const collectBtn = document.createElement('button');
  collectBtn.className = 'encounter ar-encounter';
  collectBtn.textContent = '✦ Kerää kristalli';
  collectBtn.hidden = true;
  overlay.root.insertBefore(collectBtn, overlay.closeBtn);
  overlay.closeBtn.textContent = 'Takaisin tutkaan';
  const obstacles = opts.obstacles ?? [];
  const cal = opts.calibration ?? { offsetDeg: 0 };
  // Kaikki maailman kohteet ovat tämän ryhmän alla; ryhmää kääntämällä korjataan kompassin virhe.
  const world = new THREE.Group();
  world.rotation.y = THREE.MathUtils.degToRad(cal.offsetDeg);
  view.scene.add(world);
  let occluders: Occluders | null = null;
  const alignBtn = document.createElement('button');
  alignBtn.className = 'ar-align';
  alignBtn.textContent = '⌖ Kohdista nurkkaan';
  alignBtn.hidden = obstacles.length === 0;
  const crosshair = document.createElement('div');
  crosshair.className = 'ar-crosshair';
  crosshair.hidden = alignBtn.hidden;
  overlay.root.prepend(crosshair);
  overlay.root.insertBefore(alignBtn, overlay.closeBtn);
  const sensorEl = document.createElement('div');
  sensorEl.className = 'finder-sensor';
  overlay.root.insertBefore(sensorEl, overlay.closeBtn);

  const beamGeo = new THREE.CylinderGeometry(0.25, 0.25, BEAM_HEIGHT_M, 12, 1, true);
  beamGeo.translate(0, BEAM_HEIGHT_M / 2, 0);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0x5ef2ff,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  // Vianetsintä: ilmansuuntakyltit 60 m päässä, riippumatta GPS:stä. Jos nämäkin heiluvat,
  // syy on suunta-anturissa; jos vain kristallit heiluvat, syy on GPS:ssä.
  for (const [txt, deg] of [['P', 0], ['I', 90], ['E', 180], ['L', 270]] as const) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(255,211,77,0.9)';
    g.font = 'bold 100px system-ui';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(txt, 64, 70);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false }));
    const r = THREE.MathUtils.degToRad(deg);
    sprite.position.set(Math.sin(r) * 60, 1.4, -Math.cos(r) * 60);
    sprite.scale.setScalar(6);
    world.add(sprite);
  }
  const extensions = opts.extensions ?? [];
  const finderCtx: FinderContext = {
    world,
    view,
    overlay,
    labels,
    addButton: (btn) => overlay.root.insertBefore(btn, overlay.closeBtn),
  };
  for (const ext of extensions) ext.attach(finderCtx);
  const beacons = new Map<number, Beacon>();
  const beaconFor = (t: FinderTarget): Beacon => {
    let b = beacons.get(t.id);
    if (!b) {
      const group = new THREE.Group();
      group.visible = false;
      const crystal = new CrystalObject(0.5);
      crystal.group.position.y = 1;
      const beam = new THREE.Mesh(beamGeo, beamMat);
      group.add(crystal.group, beam);
      world.add(group);
      const label = document.createElement('div');
      label.className = 'finder-label';
      labels.append(label);
      b = { group, crystal, beam, label, distance: Infinity, reported: false };
      beacons.set(t.id, b);
    }
    return b;
  };

  const v = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  let hint: { text: string; until: number } | null = null;
  const startT = performance.now();

  return new Promise((resolve) => {
    let done = false;
    const end = (r: FinderResult) => {
      if (done) return;
      done = true;
      window.removeEventListener('deviceorientation', onTilt);
      overlay.root.classList.remove('shown');
      for (const ext of extensions) ext.detach();
      void view.dispose().then(() => {
        overlay.remove();
        occluders?.dispose();
        resolve(r);
      });
    };
    overlay.closeBtn.addEventListener('click', () => end('closed'));

    const collect = (b: Beacon) => {
      b.crystal.burst();
      navigator.vibrate?.([60, 40, 160]);
      overlay.say('Kristalli kerätty!');
    };
    // Kohdistus: pelaaja tähtää ristikon talon nurkkaan tai puuhun, ja kompassi korjataan sen mukaan.
    alignBtn.addEventListener('click', () => {
      const pos = opts.getPos();
      if (!pos) return;
      const h = view.headingDeg();
      let best: { diff: number; b: number } | null = null;
      for (const p of alignPoints(obstacles)) {
        if (distanceM(pos, p) < 3) continue;
        const b = bearingDeg(pos, p);
        const diff = Math.abs(((b - (h + cal.offsetDeg) + 540) % 360) - 180);
        if (diff <= ALIGN_MAX_DEG && (!best || diff < best.diff)) best = { diff, b };
      }
      if (!best) {
        hint = { text: 'Tähtäyssuunnassa ei ole merkittyä nurkkaa tai puuta', until: performance.now() + 2500 };
        return;
      }
      cal.offsetDeg = ((best.b - h + 540) % 360) - 180;
      world.rotation.y = THREE.MathUtils.degToRad(cal.offsetDeg);
      occluders?.flashOutlines(4);
      navigator.vibrate?.(40);
      const sign = cal.offsetDeg >= 0 ? '+' : '';
      hint = { text: `Kohdistettu (kompassin korjaus ${sign}${cal.offsetDeg.toFixed(0)}°)`, until: performance.now() + 2500 };
    });

    collectBtn.addEventListener('click', () => {
      let best: Beacon | null = null;
      for (const b of beacons.values()) {
        if (!b.group.visible || b.crystal.collecting || b.distance > opts.encounterM) continue;
        if (!best || b.distance < best.distance) best = b;
      }
      if (best) collect(best);
    });

    // Vaakataso tunnistetaan myös suoraan asentoanturin kallistuksesta (varmistus).
    let rawFlat = false;
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.beta !== null) rawFlat = Math.abs(e.beta) < 30 && Math.abs(e.gamma ?? 0) < 30;
    };
    window.addEventListener('deviceorientation', onTilt);

    // Lähellä olevan kristallin voi kerätä napauttamalla sitä suoraan.
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    view.renderer.domElement.addEventListener('pointerdown', (e) => {
      ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      raycaster.setFromCamera(ndc, view.camera);
      for (const b of beacons.values()) {
        if (!b.group.visible || b.distance > opts.encounterM || b.crystal.collecting) continue;
        if (raycaster.intersectObject(b.crystal.hitTarget, false).length) {
          collect(b);
          return;
        }
      }
    });

    let flatSince = 0;
    const down = new THREE.Vector3();

    let last = performance.now();
    view.renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      // Rauhallinen näkymä: liukuva keskiarvo ja alle 2° nykäykset ohitetaan.
      view.updateOrientation(dt, view.sensorName.startsWith('gyro') ? 0.35 : 0.6, 2);
      const pos = opts.getPos();
      const heading = view.headingDeg() + cal.offsetDeg;
      if (pos && obstacles.length && !occluders) {
        occluders = new Occluders(pos, obstacles);
        occluders.flashOutlines(6);
        world.add(occluders.group);
      }
      if (pos && occluders) {
        // Esteet liukuvat GPS:n mukana samalla tavalla kuin kristallit.
        const l = toLocal(pos, occluders.origin);
        tmp.set(l.x, 0, -l.y);
        if (occluders.group.position.distanceTo(tmp) > 30) occluders.group.position.copy(tmp);
        else occluders.group.position.lerp(tmp, 1 - Math.exp(-dt * 1.5));
        world.updateMatrixWorld(true);
        occluders.update(dt);
      }
      view.camera.getWorldPosition(camPos);
      let nearest: { d: number; b: number } | null = null;

      for (const t of opts.getTargets()) {
        const b = beaconFor(t);
        if (t.collected || !pos) {
          b.group.visible = false;
          b.label.hidden = true;
          continue;
        }
        const d = distanceM(pos, t.pos);
        const l = toLocal(pos, t.pos);
        // GPS päivittyy kerran sekunnissa: liu'utetaan pylväs uuteen kohtaan hyppäämisen sijaan.
        tmp.set(l.x, 0, -l.y);
        if (!b.group.visible || b.group.position.distanceTo(tmp) > 30) b.group.position.copy(tmp);
        else b.group.position.lerp(tmp, 1 - Math.exp(-dt * 1.5));
        b.group.visible = true;
        // Kauempana suurempi, jotta näkyy (noin vakiokokoisena ruudulla yli 12 m päässä).
        const s = Math.max(1, d / 12);
        b.group.scale.setScalar(s);
        // Pylväs pysyy ruudulla ohuena viivana (säde vähintään 0,5 m, kaukana ~0,6 % etäisyydestä).
        const br = Math.max(0.5, d * 0.006) / (0.25 * s);
        b.beam.scale.set(br, 1, br);
        // Lähellä pylväs peittäisi näkymän; kristalli riittää.
        b.beam.visible = d > 15;
        b.distance = d;
        if (b.crystal.update(dt) && !b.reported) {
          b.reported = true;
          opts.onCollect?.(t.id);
          continue;
        }
        if (b.crystal.collecting) continue;
        let behindHouse = false;
        if (occluders) {
          // Kristallin paikka maailmassa: ryhmä kääntyy vain pystyakselin ympäri origon kautta.
          v.copy(b.group.position).setY(s).applyAxisAngle(UP, world.rotation.y);
          b.crystal.setVisibility(1 - occluders.treeCover(camPos, v));
          behindHouse = occluders.behindHouse(camPos, v);
        }
        if (!nearest || d < nearest.d) nearest = { d, b: bearingDeg(pos, t.pos) };

        v.copy(b.group.position).setY(1 + s * 1.2).applyAxisAngle(UP, world.rotation.y).project(view.camera);
        const onScreen = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
        b.label.hidden = !onScreen;
        if (onScreen) {
          b.label.textContent = `${d.toFixed(0)} m`;
          b.label.classList.toggle('behind', behindHouse);
          b.label.style.transform = `translate(${((v.x + 1) / 2) * 100}vw, ${((1 - v.y) / 2) * 100}dvh) translate(-50%, -150%)`;
        }
      }

      let extMsg: string | null = null;
      for (const ext of extensions) extMsg = ext.update({ pos, heading, dt, now }) ?? extMsg;
      const hasTargets = opts.getTargets().length > 0;

      collectBtn.hidden = !nearest || nearest.d > opts.encounterM;
      if (hint && now < hint.until) overlay.say(hint.text);
      else if (!pos) overlay.say('Odotetaan sijaintia…');
      else if (extMsg && (!nearest || collectBtn.hidden)) overlay.say(extMsg);
      else if (!nearest) overlay.say(hasTargets ? 'Kaikki kristallit kerätty!' : '');
      else if (!collectBtn.hidden) overlay.say('Kristalli on lähellä!');
      else {
        const rel = ((nearest.b - heading + 540) % 360) - 180;
        const side = Math.abs(rel) < 25 ? 'edessä' : rel < 0 ? '← vasemmalla' : 'oikealla →';
        const warn =
          !view.absolute && now - startT > 2000 ? ' (kompassi ei käytössä, suunnat arvioita)' : '';
        overlay.say(`Lähin kristalli ${nearest.d.toFixed(0)} m ${side}${warn}`);
        sensorEl.textContent = `Suunta-anturi: ${view.sensorName} · suunta ${heading.toFixed(0)}°`;
      }
      view.renderer.render(view.scene, view.camera);

      // Puhelin vaakatasossa (kamera osoittaa maahan) → takaisin tutkaan.
      if (opts.closeWhenFlat) {
        down.set(0, 0, -1).applyQuaternion(view.camera.quaternion);
        if ((view.hasOrientation && down.y < -0.8) || rawFlat) {
          flatSince ||= now;
          if (now - flatSince > FLAT_HOLD_MS) end('flat');
        } else flatSince = 0;
      }
    });
  });
}
