import type { LatLon } from '../core/geo';
import type { OrientationTracker } from '../sensors/orientation';
import type { GameInfo } from './stage';
import './games.css';

export const GAMES: GameInfo[] = [
  {
    id: 'village',
    title: 'Taikakylä',
    tagline: 'Oikeat talot muuttuvat samankokoisiksi linnoiksi ja velhojen taloiksi',
    how: [
      'Mene paikkaan, josta näkyy rakennuksia. Peli hakee niiden paikat ja koot kartalta.',
      'Katso kameralla ympärillesi: jokaisen talon kohdalla seisoo fantasiarakennus.',
      'Jos rakennus on sivussa, paina Kohdista ja vedä sen nurkka oikean talon räystään nurkkaan. Toista toisella nurkalla.',
    ],
    accent: '#ffc56b',
    space: 'Toimii siellä, missä on taloja',
    load: () => import('./village').then((m) => m.default),
  },
  {
    id: 'dragon',
    title: 'Hallan lohikäärme',
    tagline: 'Taistele taivaalla kaartelevaa jäälohikäärmettä vastaan',
    how: [
      'Tähtää puhelimella taivaalle ja ammu tulinuolia. Pää on arka kohta.',
      'Kun maahan syttyy jääkehä, kävele siitä pois ennen kuin se täyttyy.',
      'Nuolet loppuvat: hae lisää kävelemällä oranssin valon luo.',
    ],
    accent: '#8fe6ff',
    space: 'Tilaa noin 60 × 60 m',
    load: () => import('./dragon').then((m) => m.default),
  },
  {
    id: 'stars',
    title: 'Tähtiseppä',
    tagline: 'Piirrä taivaan eläimet ja herätä revontuliketun juoksu',
    how: [
      'Kävele pellolle pudonneen tähden luo ja poimi se.',
      'Piirrä tähtikuva: kuljeta tähtäintä tähdestä seuraavaan puhelinta kääntämällä.',
      'Valmis eläin herää eloon ja lisää revontulia. Viisi eläintä, viimeisenä kettu.',
    ],
    accent: '#ffd98a',
    space: 'Tilaa noin 70 × 70 m',
    load: () => import('./stars').then((m) => m.default),
  },
  {
    id: 'wisps',
    title: 'Virvatulten piiritys',
    tagline: 'Askeleesi piirtävät valomuurin, jolla virvatulet saarretaan',
    how: [
      'Kävele: jälkeesi nousee valomuuri.',
      'Kierrä virvatulten ympäri ja palaa omalle jäljellesi, niin kehä sulkeutuu ja kaikki sisällä olevat jäävät kiinni.',
      'Varo Varjoa: se polttaa muuriasi. Senkin voi piirittää.',
    ],
    accent: '#7dffc0',
    space: 'Tilaa noin 80 × 80 m',
    load: () => import('./wisps').then((m) => m.default),
  },
  {
    id: 'deep',
    title: 'Uponnut pelto',
    tagline: 'Pelto vajoaa meren pohjaan. Kuvaa sen jättiläiset',
    how: [
      'Kävele merenpohjalla, etsi olentoja ja ota niistä valokuvia.',
      'Tehtävä kertoo, mitä kuvassa pitää näkyä. Hyvä rajaus tuo enemmän tähtiä.',
      'Happi hupenee: täydennä sitä kuplalähteillä. Kuvat jäävät albumiin.',
    ],
    accent: '#5fe0d8',
    space: 'Tilaa noin 80 × 80 m',
    load: () => import('./deep').then((m) => m.default),
  },
];

export interface LaunchContext {
  orientation: OrientationTracker;
  getPos: () => LatLon | null;
  getAccuracy: () => number | null;
}

/** Pelaa yhden pelin, kunnes pelaaja palaa valikkoon. */
export async function playGame(info: GameInfo, ctx: LaunchContext, indoor: boolean): Promise<void> {
  const { Stage } = await import('./stage');
  const Game = await info.load();
  for (;;) {
    const origin = ctx.getPos() ?? { lat: 60.4045, lon: 25.1053 };
    const stage = new Stage({ ...ctx, indoor, origin, accent: info.accent });
    if (new URLSearchParams(location.search).has('manual')) Object.assign(window, { stage });
    stage.sound.start();
    const ended = new Promise<import('./hud').Result | null>((res) => stage.onEnd(res));
    let again = false;
    try {
      await stage.start(Game);
      const r = await ended;
      if (r) {
        const key = `ennatys-${info.id}`;
        const best = Math.max(r.score, Number(localStorage.getItem(key) ?? 0));
        localStorage.setItem(key, String(best));
        again = (await stage.hud.results(r, best)) === 'again';
      }
    } finally {
      await stage.dispose();
    }
    if (!again) return;
  }
}
