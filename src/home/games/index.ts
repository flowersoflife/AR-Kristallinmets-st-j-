import type { GameDef } from '../kit';
import { HIIRI } from './hiiri';
import { HYLLYT } from './hyllyt';
import { KEVAT } from './kevat';
import { LIESI } from './liesi';
import { LINNA } from './linna';
import { VALO } from './valo';

/** Pelit valikon järjestyksessä. */
export const GAMES: GameDef[] = [LIESI, HYLLYT, KEVAT, LINNA, VALO, HIIRI];
