import './home.css';
import { timeout } from '../room/view';
import { calibrate } from './calibrate';
import { Orchestra } from './engine/audio';
import { Away, keepAwake } from './engine/awake';
import { FreeDriver } from './engine/free';
import { modelThings } from './engine/model';
import { type Driver, MOODS, Stage } from './engine/stage';
import { ToyData } from './engine/toys';
import { Ui, icon } from './engine/ui';
import { XrDriver, requestHomeXr } from './engine/xr';
import { GAMES } from './games';
import { HubScene, wavePaint } from './hub';
import { Shell } from './kit';
import { playRaid as raid } from './raid/attack';
import { RaidHost } from './raid/host';
import { myCode } from './raid/secret';
import { homeFromBoxes } from './scan/build';
import { freshPrizes } from './trophies';
import { type HomeData, Home } from './scan/home';
import { rememberRoom, savedRooms } from './scan/memory';
import { MODELS, type ModelName } from './scan/rooms';

export { xrSupported } from '../room/view';
export { CODE_LENGTH, cleanCode, inviteUrl, myCode } from './raid/secret';

let toys: Promise<ToyData> | null = null;
/** Lataa mallit etukäteen, jotta AR voi alkaa heti painalluksesta. */
export function preloadHome(): Promise<ToyData> {
  toys ??= ToyData.load(`${import.meta.env.BASE_URL}home/toys.bin`).catch((e) => {
    toys = null;
    throw e;
  });
  return toys;
}

const ROOM_KEY = 'koti-huone';

/** Hyökkäys kaverin taloon koodilla. Kutsuttava napin painalluksesta. */
export const playRaid = (code: string): Promise<void> => raid(code, preloadHome());

/**
 * Sisäpelit alusta loppuun: kalibrointi, valikko ja pelit samassa istunnossa. Kutsuttava suoraan napin
 * painalluksesta, koska AR-istunto pyydetään ennen ensimmäistä odotusta. start = suoraan tämän pelin tasovalikkoon,
 * net = suoraan aulaan odottamaan hyökkäävää kaveria.
 */
export async function playHome(mode: 'xr' | 'free', start?: string, net = false): Promise<void> {
  const ui = new Ui();
  const snd = new Orchestra();
  snd.start();
  const paintSound = () => ui.soundBtn.replaceChildren(icon(snd.muted ? 'mute' : 'sound'));
  paintSound();
  ui.soundBtn.addEventListener('click', () => {
    snd.toggle();
    paintSound();
  });
  const q = new URLSearchParams(location.search);
  const manual = q.has('manual');
  let driver: Driver | null = null;
  let st: Stage | null = null;
  const rest = keepAwake();
  // Puhelun tai toisen sovelluksen ajaksi peli jää tauolle ja soitto hiljenee.
  let shell: Shell | null = null;
  const away = new Away(
    () => driver?.last ?? 0,
    (gone) => {
      snd.hush(gone);
      if (gone) shell?.halt?.();
    },
  );
  try {
    const session = mode === 'xr' ? requestHomeXr(ui.root) : null;
    let quit!: (v: null) => void;
    const closed = new Promise<null>((res) => (quit = res));
    const early = () => quit(null);
    ui.closeBtn.addEventListener('click', early);
    ui.say(session ? 'Avataan AR-kameraa. Jos puhelin kysyy lupaa, salli se.' : 'Ladataan huonetta…', 0);
    const data = preloadHome();
    data.catch(() => {});
    const memory = session ? savedRooms().catch((): HomeData[] => []) : Promise.resolve<HomeData[]>([]);
    let home: Home;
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
      const xr = new XrDriver(opened);
      driver = xr;
      xr.onClosed = () => quit(null);
      xr.onAway = (gone) => away.check(gone);
      ui.say('Kamera avautui. Liikuta puhelinta rauhallisesti puolelta toiselle.', 0);
      if ((await Promise.race([xr.start(), closed])) === null) return;
      const toy = await Promise.race([data, closed]);
      if (!toy) return;
      st = new Stage(xr, toy, ui.root);
      if (manual) Object.assign(window, { koti: { st, ui, snd, xr } });
      const rooms = await Promise.race([memory, new Promise<HomeData[]>((r) => setTimeout(r, 1500, []))]);
      const h = await Promise.race([calibrate(st, xr, ui, snd, rooms), closed]);
      if (!h) return;
      home = h;
      if (!rooms.includes(h.data)) void rememberRoom(h.data).catch(() => {});
    } else {
      const toy = await Promise.race([data, closed]);
      if (!toy) return;
      const pick = (q.get('huone') ?? localStorage.getItem(ROOM_KEY) ?? 'living') as ModelName;
      const model = MODELS[pick] ?? MODELS.living;
      const free = new FreeDriver(model, ui.root, manual);
      driver = free;
      st = new Stage(free, toy, ui.root);
      free.start(st.scene);
      home = new Home({ ...homeFromBoxes(model.corners, model.height, model.boxes), things: modelThings(model) });
      if (manual) Object.assign(window, { koti: { st, ui, snd, free } });
    }
    ui.closeBtn.removeEventListener('click', early);
    const stage = st;
    if (manual) Object.assign((window as unknown as { koti: object }).koti, { home });
    const kit = (shell = new Shell(stage, ui, snd, closed));
    ui.say('');
    let first = true;
    for (;;) {
      const wave = wavePaint();
      stage.setHome(home, wave);
      stage.setMood(MOODS.dusk, first && mode === 'free');
      const scene = new HubScene(stage, home, wave, first);
      stage.onFrame = (dt) => {
        scene.update(dt);
        ui.frame(stage, dt);
      };
      if (first) {
        ui.title('Koti herää!', 'Kaikki pinnat ovat nyt pelissä');
        snd.sfx('field');
        await Promise.race([new Promise((r) => setTimeout(r, manual || start ? 400 : 3600)), closed]);
        first = false;
      }
      ui.corner('close', () => quit(null));
      const extra = mode === 'free' ? [{ id: ':huone', label: 'Vaihda huone', icon: 'room' }] : [{ id: ':mittaa', label: 'Uusi mittaus', icon: 'room' }];
      let id: string | null | undefined = start;
      start = undefined;
      while (id === undefined) {
        ui.corner('close', () => quit(null));
        id = await kit.hub(GAMES, [{ id: ':palkinnot', label: 'Palkinnot', icon: 'cup', hot: freshPrizes() }, ...extra]);
        if (id === ':palkinnot') id = (await kit.shelf(scene.prizes, GAMES)) ? undefined : null;
      }
      if (!id) {
        scene.dispose();
        return;
      }
      if (id === ':huone') {
        const names = Object.keys(MODELS) as ModelName[];
        const now = (localStorage.getItem(ROOM_KEY) ?? 'living') as ModelName;
        localStorage.setItem(ROOM_KEY, names[(names.indexOf(now) + 1) % names.length]);
        scene.dispose();
        ui.hide();
        await closeAll(ui, snd, stage, driver);
        return playHome(mode);
      }
      if (id === ':mittaa' && driver instanceof XrDriver) {
        scene.dispose();
        ui.hide();
        ui.clear();
        ui.corner('close', () => quit(null));
        if (stage.skin) stage.skin.mesh.visible = false;
        try {
          driver.session.resumeDepthSensing?.();
        } catch {
          /* syvyyskuvaa ei ollut käytössä */
        }
        const h = await Promise.race([calibrate(stage, driver, ui, snd), closed]);
        if (!h) return;
        home = h;
        void rememberRoom(h.data).catch(() => {});
        first = true;
        continue;
      }
      const g = GAMES.find((x) => x.id === id);
      if (!g) {
        scene.dispose();
        continue;
      }
      let pick = net && g.net ? { level: 0, duo: true, net: true } : await kit.levels(g);
      net = false;
      if (!pick) {
        scene.dispose();
        return;
      }
      if (pick.level < 0) {
        scene.dispose();
        continue;
      }
      let host: RaidHost | undefined;
      try {
        for (;;) {
          if (pick.net) {
            if (!host) {
              host = new RaidHost(myCode());
              if (manual) Object.assign(window, { kotiHost: host });
              void host.open(home.data).catch(() => {});
            }
            const ok: 'go' | 'back' | 'new' | null = await kit.lobby(g, host);
            if (ok === null) return;
            if (ok === 'new') {
              host.close();
              host = undefined;
              myCode(true);
              continue;
            }
            if (ok === 'back') {
              start = g.id;
              break;
            }
          }
          scene.dispose();
          const r = await kit.play(g, pick.level, pick.duo, home, host);
          if (r === null) return;
          // 'dare' = kaveri yrittää samaa tasoa samalla puhelimella.
          if (r === 'next') pick = { ...pick, level: pick.level + 1 };
          else if (r === 'menu') {
            start = g.id;
            break;
          }
        }
      } finally {
        host?.close();
        scene.dispose();
      }
    }
  } finally {
    rest();
    away.close();
    if (document.body.contains(ui.root)) await closeAll(ui, snd, st, driver);
  }
}

async function closeAll(ui: Ui, snd: Orchestra, st: Stage | null, driver: Driver | null): Promise<void> {
  snd.stop();
  st?.dispose();
  await driver?.dispose();
  ui.dispose();
}
