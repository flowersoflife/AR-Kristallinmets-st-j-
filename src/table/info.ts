import type { TableGameClass } from './game';

export interface TableInfo {
  id: string;
  title: string;
  tagline: string;
  how: string[];
  accent: string;
  load: () => Promise<TableGameClass>;
}

/** Pöydällä pelattavat pelit valikkoon. */
export const TABLE_GAMES: TableInfo[] = [
  {
    id: 'siege',
    title: 'Reunan yli',
    tagline: 'Hiidet kiipeävät pöytäsi reunan yli. Puolusta linnaa torneilla ja salamalla',
    how: [
      'Valitse alhaalta torni ja napauta hohtavaa paikkaa linnan ympärillä. Toinen napautus parantaa tornia.',
      'Napauta vihollisia, kun salama on latautunut.',
      'Katso pöydän reunoja joka puolelta: nuoli näyttää, mistä seuraavat nousevat.',
    ],
    accent: '#ffb25e',
    load: () => import('./siege').then((m) => m.SiegeGame),
  },
  {
    id: 'marble',
    title: 'Kuilun kuula',
    tagline: 'Pöytääsi aukeaa kuilu, jonka päällä keinuu kuulalabyrintti',
    how: [
      'Pidä sormea ruudulla: lauta kallistuu ja kuula vierii sormeasi kohti.',
      'Kerää kristallit, niin portti aukeaa. Varo reikiä.',
      'Katso kuiluun ylhäältä ja kumarru lähemmäs, jos kuula jää seinän taakse.',
    ],
    accent: '#5ff0d0',
    load: () => import('./marble').then((m) => m.MarbleGame),
  },
  {
    id: 'tower',
    title: 'Torni kattoon',
    tagline: 'Pinoa torni pöydältä niin korkealle kuin huonetta riittää',
    how: [
      'Kerros liukuu edestakaisin. Napauta, kun se on tornin kohdalla.',
      'Yli jäävä osa putoaa pöydälle ja torni kapenee. Tarkka osuma säilyttää koon.',
      'Kun torni kasvaa, nouse seisomaan ja nosta puhelinta mukana.',
    ],
    accent: '#ffd76a',
    load: () => import('./tower').then((m) => m.TowerGame),
  },
];
