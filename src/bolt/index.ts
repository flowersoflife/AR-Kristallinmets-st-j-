import * as THREE from 'three';
import { DuelNet } from '../duel/net';
import type { LaunchContext } from '../games';
import { Sound } from '../games/audio';
import { Hud } from '../games/hud';
import { GyroView, type RoomView, XrView, requestMarkerXr, timeout } from '../room/view';
import { loadLook, packLook } from './avatar';
import { BoltGame, type SharedFrame } from './game';
import { BOLT_INFO } from './info';
import { alignToTags, sharedFrame } from './marker/align';
import { Match } from './match';

export { xrSupported } from '../room/view';
export { loadFinder } from './detect/finder';
export { editAvatar } from './editor';

/**
 * Pelaa taikapalloja. code = yhteinen pelikoodi, null = harjoittelu yksin. tags = montako merkkiä pelaajat
 * kohdistavat (0 = pelkkä kamera). Kutsuttava suoraan napin painalluksesta, koska merkit vaativat AR-istunnon.
 */
export async function playBolt(ctx: LaunchContext, name: string, code: string | null, tags: 0 | 1 | 2 = 0): Promise<void> {
  const params = new URLSearchParams(location.search);
  const hud = new Hud(BOLT_INFO.accent);
  hud.map.hidden = true;
  const sound = new Sound();
  sound.start();
  const snd = hud.soundBtn;
  snd.classList.toggle('off', sound.muted);
  snd.addEventListener('click', () => snd.classList.toggle('off', sound.toggle()));
  let view: RoomView | null = null;
  let game: BoltGame | null = null;
  let net: DuelNet | null = null;
  try {
    const closed = new Promise<null>((res) => hud.closeBtn.addEventListener('click', () => res(null)));
    const session = tags ? requestMarkerXr(hud.root) : null;
    const say = (t: string) => {
      hud.hint(t);
      hud.endFrame(); // ruutusilmukka ei vielä pyöri, joten teksti näytetään heti
    };
    say(session ? 'Avataan AR-kameraa. Jos puhelin kysyy lupaa, salli se.' : 'Avataan kameraa…');
    let quit: Promise<null> = closed;
    let frame: SharedFrame | null = null;
    let realign: ((each: () => void) => Promise<void>) | undefined;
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
      quit = Promise.race([closed, new Promise<null>((res) => (xr.onClosed = () => res(null)))]);
      xr.scanDone();
      if (params.has('manual')) Object.assign(window, { boltView: xr });
      const matrix = new THREE.Matrix4();
      hud.root.classList.add('bolt', 'aligning');
      const align = async (each?: () => void, limitS?: number) => {
        matrix.copy(await alignToTags(xr, hud, tags as 1 | 2, each, limitS));
        xr.pin(matrix);
        return true;
      };
      realign = async (each) => void (await align(each, 25));
      if ((await Promise.race([align(), quit])) === null) return;
      hud.root.classList.remove('aligning');
      hud.toast('Kohdistettu. Nyt kaverin paikka tiedetään myös merkistä.', 3);
      frame = sharedFrame(matrix);
    } else {
      const gyro = new GyroView(ctx.orientation, true);
      view = gyro;
      if ((await Promise.race([gyro.start(), closed])) === null) return;
    }
    game = new BoltGame({ ...ctx, view, hud, sound, code, frame, tags, realign });
    const id = Math.random().toString(36).slice(2, 10);
    if (code) {
      net = new DuelNet(code, id, params.get('broker')?.split(','), 'bolt/v2');
      net.onStatus = (s) => hud.toast(s, 3);
    }
    game.match = new Match(id, name, net ?? { onMessage: () => {}, send: () => {} }, game);
    game.match.avatar = packLook(loadLook());
    void net?.connect();
    if (params.has('manual')) Object.assign(window, { boltGame: game });
    await Promise.race([game.play(), quit]);
  } finally {
    net?.close();
    game?.dispose();
    sound.stop();
    await view?.dispose();
    hud.dispose();
  }
}
