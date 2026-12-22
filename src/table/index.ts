import * as THREE from 'three';
import { Sound } from '../games/audio';
import { shared } from '../games/fx';
import { Hud, type Result } from '../games/hud';
import { GyroView, XrView, requestTableXr, timeout } from '../room/view';
import type { OrientationTracker } from '../sensors/orientation';
import { Board, type TableGame } from './game';
import type { TableInfo } from './info';
import { deskPlacement, placeBoard } from './place';
import { DeskView, type TableView } from './view';

export { xrSupported } from '../room/view';

const manual = () => new URLSearchParams(location.search).has('manual');

/**
 * Pelaa pöytäpelin alusta loppuun. Kutsuttava suoraan napin painalluksesta, koska AR-istunto pyydetään
 * ennen ensimmäistä odotusta. Heittää virheen, jos AR ei käynnisty; kaikki siivotaan silti.
 */
export async function playTable(info: TableInfo, orientation: OrientationTracker, mode: 'xr' | 'gyro'): Promise<void> {
  const hud = new Hud(info.accent);
  hud.map.hidden = true;
  hud.root.classList.add('table');
  hud.reticle.className = 'g-reticle none';
  const sound = new Sound();
  sound.start();
  const snd = hud.soundBtn;
  snd.classList.toggle('off', sound.muted);
  snd.addEventListener('click', () => snd.classList.toggle('off', sound.toggle()));
  for (const b of [hud.closeBtn, snd]) b.addEventListener('beforexrselect', (e) => e.preventDefault());
  const pad = document.createElement('div');
  pad.className = 'g-pad';
  pad.hidden = true;
  pad.addEventListener('beforexrselect', (e) => e.preventDefault());
  hud.root.prepend(pad);

  let view: TableView | null = null;
  let board: Board | null = null;
  let game: TableGame | null = null;
  try {
    const session = mode === 'xr' ? requestTableXr(hud.root) : null;
    const closed = new Promise<null>((res) => hud.closeBtn.addEventListener('click', () => res(null)));
    const say = (t: string) => {
      hud.hint(t);
      hud.endFrame();
    };
    say(session ? 'Avataan AR-kameraa. Jos puhelin kysyy lupaa, salli se.' : 'Avataan kameraa…');
    const loading = info.load();
    loading.catch(() => {});
    let real: XrView | GyroView | null = null;
    if (session) {
      // Jos istunto valmistuu vasta luovuttamisen jälkeen, se suljetaan heti.
      let gaveUp = false;
      session.then((x) => gaveUp && void x.end().catch(() => {})).catch(() => {});
      const opened = await Promise.race([timeout(session, 25000, 'AR-kamera'), closed]).catch((e) => {
        gaveUp = true;
        throw e;
      });
      if (!opened) {
        gaveUp = true;
        return;
      }
      const xr = new XrView(opened);
      view = real = xr;
      say('Kamera avautui. Osoita pöytää ja liikuta puhelinta hitaasti sivuttain.');
      if ((await Promise.race([xr.start(), closed])) === null) return;
    } else {
      const gyro = new GyroView(orientation);
      view = real = gyro;
      if ((await Promise.race([gyro.start(), closed])) === null) return;
      if (gyro.hasCamera) gyro.scene.children.filter((c) => c instanceof THREE.Light).forEach((c) => gyro.scene.remove(c));
      else {
        await gyro.dispose();
        const desk = new DeskView();
        view = desk;
        real = null;
        desk.start();
      }
    }
    const v = view;
    v.renderer.shadowMap.enabled = true;
    const quit = Promise.race([closed, new Promise<null>((res) => (v.onClosed = () => res(null)))]);
    if (manual()) Object.assign(window, { tableView: v });

    const place = real ? await Promise.race([placeBoard(real, hud, parseInt(info.accent.slice(1), 16)), quit]) : deskPlacement(v as DeskView);
    if (!place) return;
    if (v instanceof XrView) v.pin(place.matrix);
    hud.reticle.className = 'g-reticle none';
    hud.hint('');
    const Game = await Promise.race([timeout(loading, 20000, 'Pelin lataus'), quit]);
    if (!Game) return;

    // Vain ensimmäinen sormi ohjaa.
    let finger: number | null = null;
    pad.hidden = false;
    pad.addEventListener('pointerdown', (e) => {
      if (finger !== null || e.button || !board || v.lost) return;
      finger = e.pointerId;
      game?.down?.(board.touch(e.clientX, e.clientY));
    });
    pad.addEventListener('pointermove', (e) => e.pointerId === finger && board && game?.move?.(board.touch(e.clientX, e.clientY)));
    const lift = (e: PointerEvent) => {
      if (e.pointerId !== finger) return;
      finger = null;
      game?.up?.();
    };
    pad.addEventListener('pointerup', lift);
    pad.addEventListener('pointercancel', lift);

    const key = `ennatys-${info.id}`;
    for (;;) {
      const b = (board = new Board(v, hud, sound, place.half, place.outline, Game.lightReach));
      const pose = () => {
        place.matrix.decompose(b.root.position, b.root.quaternion, new THREE.Vector3());
        b.root.updateMatrixWorld();
      };
      pose();
      const ended = new Promise<Result>((res) => (game = new Game(b, res)));
      if (manual()) Object.assign(window, { tableGame: game, tableBoard: b });
      v.renderer.compile(v.scene, v.camera);
      v.onFrame = (dt) => {
        shared.uT.value += dt;
        pose();
        // Paikannuksen hukkuessa peli odottaa, ettei mitään tapahdu näkymättömissä.
        if (v.lost) hud.toast('Paikannus hukassa. Osoita pöytää ja odota hetki.', 0.3);
        else {
          b.t += dt;
          game!.update(dt);
        }
        if (v instanceof DeskView) v.lookY = (game!.lookY ?? 0) * place.half;
        hud.endFrame();
      };
      const r = await Promise.race([ended, quit]);
      if (!r) return;
      const best = Math.max(r.score, Number(localStorage.getItem(key) ?? 0));
      localStorage.setItem(key, String(best));
      if ((await Promise.race([hud.results(r, best), quit])) !== 'again') return;
      v.onFrame = null;
      (game as TableGame | null)?.dispose?.();
      game = null;
      board.dispose();
      hud.reset();
    }
  } finally {
    (game as TableGame | null)?.dispose?.();
    sound.stop();
    board?.dispose();
    await view?.dispose();
    hud.dispose();
  }
}
