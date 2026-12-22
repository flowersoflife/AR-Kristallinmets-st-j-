import type { GameDef } from '../kit';
import { LIESI } from './liesi';

const stub = (id: string, title: string, tagline: string, accent: string, hero: string): GameDef => ({
  id, title, tagline, accent, hero, tune: 'hub', how: [{ pic: hero, text: tagline }], levels: ['Ensilumi', 'Toinen yö', 'Kolmas yö', 'Neljäs yö', 'Viides yö'].map((name) => ({ name, goal: 'Puolusta liettä kolmen aallon ajan' })),
  start: (c) => ({ update: () => c.st.lamp({ x: 0, y: 0.3, z: 0 }, '#ff9a3c', 1), dispose() {} }),
});
/** Pelit valikon järjestyksessä. */
export const GAMES: GameDef[] = [
  LIESI,
  stub('hyllyt', 'Hyllyjen herrat', 'Valloita sohva, pöytä ja hyllyt', '#3b7dd8', 'tonttu'),
  stub('kevat', 'Kevät ja Halla', 'Kasvata kukkameri ennen jäätä', '#4fae5b', 'halla'),
  stub('linna', 'Linnasota', 'Katapultit huonekalulta toiselle', '#ef8a2b', 'heitin'),
  stub('valo', 'Valon verkko', 'Piirrä valosta oma valtakuntasi', '#7b5cd6', 'prisma'),
  stub('hiiri', 'Hiirenhiljaa', 'Hiivi kissojen ohi omilla jaloillasi', '#2fa59a', 'kissa'),
];
