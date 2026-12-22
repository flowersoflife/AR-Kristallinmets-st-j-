import { Sound } from '../games/audio';
import { Hud, type Result } from '../games/hud';
import type { OrientationTracker } from '../sensors/orientation';
import { RoomGame } from './game';
import { ROOM_INFO } from './info';
import type { Room } from './geom';
import { scanRoom } from './scan';
import { GyroView, type RoomView, XrView, requestXr, timeout } from './view';

export { xrSupported } from './view';

const BEST_KEY = 'ennatys-room';

/** Huone tietokoneelle, jossa ei ole kameraa: peliä voi kokeilla hiirellä. */
const DEMO_ROOM: Room = {
  corners: [{ x: -2.7, z: -2.1 }, { x: 2.7, z: -2.1 }, { x: 2.7, z: 2.1 }, { x: -2.7, z: 2.1 }],
  floorY: 0,
  height: 2.5,
};

/**
 * Pelaa huonepelin alusta loppuun. Kutsuttava suoraan napin painalluksesta: AR-istunto pyydetään
 * ennen ensimmäistä odotusta. Heittää virheen, jos AR ei käynnisty; kaikki siivotaan silti.
 */
export async function playRoom(orientation: OrientationTracker, mode: 'xr' | 'gyro'): Promise<void> {
  const hud = new Hud(ROOM_INFO.accent);
  hud.map.hidden = true;
  const sound = new Sound();
  sound.start();
  const snd = hud.soundBtn;
  snd.classList.toggle('off', sound.muted);
  snd.addEventListener('click', () => snd.classList.toggle('off', sound.toggle()));
  // Nappien painallukset eivät saa samalla ampua.
  for (const b of [hud.closeBtn, snd]) b.addEventListener('beforexrselect', (e) => e.preventDefault());

  let view: RoomView | null = null;
  let game: RoomGame | null = null;
  try {
    const session = mode === 'xr' ? requestXr(hud.root) : null;
    const closed = new Promise<null>((res) => hud.closeBtn.addEventListener('click', () => res(null)));
    const say = (t: string) => {
      hud.hint(t);
      hud.endFrame(); // ruutusilmukka ei vielä pyöri, joten teksti näytetään heti
    };
    say(session ? 'Avataan AR-kameraa. Jos puhelin kysyy lupaa, salli se.' : 'Avataan kameraa…');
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
      view = xr;
      say('Kamera avautui. Liikuta puhelinta rauhallisesti puolelta toiselle.');
      if ((await Promise.race([xr.start(), closed])) === null) return;
    } else {
      const gyro = new GyroView(orientation);
      view = gyro;
      if ((await Promise.race([gyro.start(), closed])) === null) return;
    }
    const v = view;
    const quit = Promise.race([closed, new Promise<null>((res) => (v.onClosed = () => res(null)))]);
    if (new URLSearchParams(location.search).has('manual')) Object.assign(window, { roomView: v });

    const demo = !v.hasCamera && !new URLSearchParams(location.search).has('skannaa');
    const room = demo ? DEMO_ROOM : await Promise.race([scanRoom(v, hud), quit]);
    if (!room) return;
    // Siirretään origo huoneen keskelle lattian tasoon, niin peli ei välitä siitä, mistä aloitettiin.
    const n = room.corners.length;
    const cx = room.corners.reduce((s, p) => s + p.x, 0) / n;
    const cz = room.corners.reduce((s, p) => s + p.z, 0) / n;
    v.recenter(cx, room.floorY, cz);
    const local: Room = { corners: room.corners.map((p) => ({ x: p.x - cx, z: p.z - cz })), floorY: 0, height: room.height };

    for (;;) {
      game = new RoomGame(v, hud, sound, local);
      if (new URLSearchParams(location.search).has('manual')) Object.assign(window, { roomGame: game });
      const r: Result | null = await Promise.race([game.play(), quit]);
      if (!r) return;
      const best = Math.max(r.score, Number(localStorage.getItem(BEST_KEY) ?? 0));
      localStorage.setItem(BEST_KEY, String(best));
      const next = await Promise.race([hud.results(r, best), quit]);
      if (next !== 'again') return;
      // Sama huone uudestaan ilman uutta mittausta.
      game.dispose();
      game = null;
      hud.reset();
    }
  } finally {
    game?.dispose();
    sound.stop();
    await view?.dispose();
    hud.dispose();
  }
}
