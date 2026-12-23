/** Palkintohylly: jokaisella pelillä on oma patsaansa, jonka metalli vaihtuu kerättyjen tähtien mukana. */
export interface Prize {
  /** Pelin tunnus; CROWN = palkinto siitä, että kaikki muut ovat kultaa. */
  id: string;
  name: string;
}
export const CROWN = 'talo';
/** Järjestys hyllyllä vasemmalta oikealle. */
export const PRIZES: readonly Prize[] = [
  { id: 'liesi', name: 'jousimies' },
  { id: 'hyllyt', name: 'mylly' },
  { id: 'kevat', name: 'kukka' },
  { id: CROWN, name: 'talon kruunu' },
  { id: 'linna', name: 'katapultti' },
  { id: 'valo', name: 'prisma' },
  { id: 'hiiri', name: 'kissa' },
];
/** Tähtiä pronssiin, hopeaan ja kultaan. Kullasta saa puuttua pari tähteä: jokin taso voi olla juuri tässä huoneessa hankala. */
export const STEPS = [4, 10, 16] as const;
const METAL = ['', 'pronssi', 'hopea', 'kulta'];
const cap = (s: string): string => s[0].toUpperCase() + s.slice(1);

/** 0 = ei vielä, 1 = pronssi, 2 = hopea, 3 = kulta. */
export const tierOf = (stars: number): number => STEPS.filter((n) => stars >= n).length;
export const prizeOf = (id: string): Prize | undefined => PRIZES.find((p) => p.id === id);

/** ”Hopeinen mylly”; ilman metallia pelkkä nimi. */
export function prizeName(id: string, tier: number): string {
  const n = prizeOf(id)?.name ?? '';
  return id === CROWN || !tier ? cap(n) : `${['', 'Pronssinen', 'Hopeinen', 'Kultainen'][tier]} ${n}`;
}
/** Montako tähteä puuttuu seuraavasta metallista; 0 = patsas on jo kultaa. */
export const missing = (stars: number): number => (STEPS[tierOf(stars)] ?? stars) - stars;
/** Seuraava tavoite: ”hopea 3 tähden päässä”. Tyhjä, kun patsas on jo kultaa. */
export const nextGoal = (stars: number): string => (missing(stars) ? `${METAL[tierOf(stars) + 1]} ${missing(stars)} tähden päässä` : '');
