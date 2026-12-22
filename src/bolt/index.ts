import { DuelNet } from '../duel/net';
import type { LaunchContext } from '../games';
import { Sound } from '../games/audio';
import { Hud } from '../games/hud';
import { GyroView } from '../room/view';
import { BoltGame } from './game';
import { BOLT_INFO } from './info';
import { Match } from './match';

export { loadFinder } from './detect/finder';

/** Pelaa taikapalloja. code = yhteinen pelikoodi, null = harjoittelu yksin. */
export async function playBolt(ctx: LaunchContext, name: string, code: string | null): Promise<void> {
  const params = new URLSearchParams(location.search);
  const hud = new Hud(BOLT_INFO.accent);
  hud.map.hidden = true;
  const sound = new Sound();
  sound.start();
  const snd = hud.soundBtn;
  snd.classList.toggle('off', sound.muted);
  snd.addEventListener('click', () => snd.classList.toggle('off', sound.toggle()));
  let view: GyroView | null = null;
  let game: BoltGame | null = null;
  let net: DuelNet | null = null;
  try {
    const closed = new Promise<null>((res) => hud.closeBtn.addEventListener('click', () => res(null)));
    hud.hint('Avataan kameraa…');
    hud.endFrame();
    view = new GyroView(ctx.orientation, true);
    if ((await Promise.race([view.start(), closed])) === null) return;
    game = new BoltGame({ ...ctx, view, hud, sound, code, frame: null });
    const id = Math.random().toString(36).slice(2, 10);
    if (code) {
      net = new DuelNet(code, id, params.get('broker')?.split(','), 'bolt/v1');
      net.onStatus = (s) => hud.toast(s, 3);
    }
    game.match = new Match(id, name, net ?? { onMessage: () => {}, send: () => {} }, game);
    void net?.connect();
    if (params.has('manual')) Object.assign(window, { boltGame: game });
    await Promise.race([game.play(), closed]);
  } finally {
    net?.close();
    game?.dispose();
    sound.stop();
    await view?.dispose();
    hud.dispose();
  }
}
