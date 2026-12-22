import * as THREE from 'three';
import type { Hud } from '../../games/hud';
import { FeedPass } from '../../room/feed';
import type { RoomView } from '../../room/view';
import type { SharedFrame } from '../game';
import type { SharedPose } from '../match';
import { type Spot, TagSurvey, flatTag } from './solve';
import type { FromWorker, ToWorker } from './worker';

/** Pelaajan vartalo on puhelimen takana ja alapuolella. */
const BODY_BACK_M = 0.35;
const BODY_DOWN_M = 0.55;
const LONG_PX = 1280;
/** Näin kauan odotetaan, että selain antaa kamerakuvan AR-tilassa. */
const FEED_WAIT_S = 6;

export function sharedFrame(matrix: THREE.Matrix4): SharedFrame {
  const inv = new THREE.Matrix4();
  const v = new THREE.Vector3();
  return {
    mine(camera): SharedPose {
      inv.copy(matrix).invert();
      const p = v.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv).toArray();
      v.set(0, 0, -1).transformDirection(camera.matrixWorld).transformDirection(inv);
      return [p[0], p[1], p[2], Math.atan2(v.x, -v.z)];
    },
    body: (p, out) => out.set(p[0] - Math.sin(p[3]) * BODY_BACK_M, p[1] - BODY_DOWN_M, p[2] + Math.cos(p[3]) * BODY_BACK_M).applyMatrix4(matrix),
  };
}

/**
 * Etsii lattialla olevat merkit ja palauttaa yhteisen koordinaatiston. Ottaa näkymän ruutusilmukan haltuunsa
 * siksi aikaa; each kutsutaan joka ruudulla, jotta yhteys muihin pysyy auki. Heittää virheen, jos kamerakuvaa ei saada
 * tai merkkejä ei löydy ajassa limitS.
 */
export function alignToTags(view: RoomView, hud: Hud, count: 1 | 2, each: () => void = () => {}, limitS = Infinity): Promise<THREE.Matrix4> {
  const survey = new TagSurvey(count);
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const before = view.onFrame;
  let pass: FeedPass | null = null;
  let pixels: Uint8Array | null = null;
  let busy = false;
  let t = 0;
  let noFeed = 0;
  let wrong = 0;
  const projInv = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const dots = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.13, 0.15, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x7bff8a, depthTest: false }));
    m.visible = false;
    view.scene.add(m);
    return m;
  });
  const stop = () => {
    view.onFrame = before;
    worker.terminate();
    pass?.dispose();
    for (const d of dots) {
      view.scene.remove(d);
      d.geometry.dispose();
      d.material.dispose();
    }
  };
  return new Promise<THREE.Matrix4>((res, rej) => {
    const fail = (e: Error) => {
      stop();
      rej(e);
    };
    worker.onerror = () => fail(new Error('Merkin tunnistus ei käynnistynyt'));
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      busy = false;
      pixels = new Uint8Array(data.pixels);
      const { width: w, height: h } = pass!.target;
      const eye = new THREE.Vector3().setFromMatrixPosition(world);
      for (const tag of data.tags) {
        const rays = tag.corners.map((p) => new THREE.Vector3((p.x / w) * 2 - 1, 1 - (p.y / h) * 2, 0.5).applyMatrix4(projInv).transformDirection(world));
        const spot: Spot | null = flatTag(eye, rays);
        if (!spot) {
          wrong = t;
          continue;
        }
        survey.add(tag.id, spot);
        dots[tag.id].position.copy(spot.at);
        dots[tag.id].visible = tag.id < count;
      }
      const f = survey.frame();
      if (!f) return;
      stop();
      res(f.matrix);
    };
    view.onFrame = (dt) => {
      t += dt;
      each();
      const feed = view.feed();
      noFeed = feed ? 0 : noFeed + dt;
      if (noFeed > FEED_WAIT_S) return fail(new Error('selain ei antanut kamerakuvaa AR-tilassa'));
      if (t > limitS) return fail(new Error('merkkiä ei löytynyt'));
      const part = [0, 1].slice(0, count).map((i) => `${'AB'[i]} ${Math.round(survey.progress(i) * 100)} %`).join('   ');
      const near = survey.gap !== null && survey.gap < 0.5;
      hud.hint(
        view.lost ? 'Liikuta puhelinta hitaasti, jotta se löytää paikkansa.'
        : near ? 'Merkit ovat liian lähellä toisiaan. Siirrä ne 1–2 metrin päähän.'
        : t - wrong < 1 && wrong ? 'Laita merkki vaakatasoon ja suoraksi, ja katso sitä ylempää.'
        : `Katso ${count === 2 ? 'merkkejä A ja B' : 'merkkiä A'} ylhäältä noin metrin päästä.   ${part}`,
      );
      hud.endFrame();
      if (!feed || busy || view.lost) return;
      const p = view.camera.projectionMatrix.elements;
      const aspect = p[5] / p[0];
      const long = Math.min(LONG_PX, aspect < 1 ? (feed.rows ?? LONG_PX) : LONG_PX);
      const w = Math.round(aspect >= 1 ? long : long * aspect);
      const h = Math.round(aspect >= 1 ? long / aspect : long);
      if (pass && (pass.target.width !== w || pass.target.height !== h)) {
        pass.dispose();
        pass = pixels = null;
      }
      pass ??= new FeedPass(w, h);
      if (pixels?.byteLength !== w * h * 4) pixels = new Uint8Array(w * h * 4);
      busy = true;
      projInv.copy(view.camera.projectionMatrix).invert();
      world.copy(view.camera.matrixWorld);
      pass.read(view.renderer, feed, pixels).then((px) => {
        const buf = px.buffer as ArrayBuffer;
        worker.postMessage({ pixels: buf, w, h } satisfies ToWorker, [buf]);
      }, fail);
    };
  });
}
