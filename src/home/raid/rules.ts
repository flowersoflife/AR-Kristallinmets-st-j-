import type { RoomPacket } from './room';

/** Kaverin hyökkäyksen säännöt, samat molemmilla puhelimilla. */
export type Mob = 'hiisi' | 'halla' | 'kiipija' | 'peikko';
export const MOB_LIST: Mob[] = ['hiisi', 'halla', 'kiipija', 'peikko'];
export type Kind = 'jousi' | 'tykki' | 'kello' | 'muurari';
export const KIND_LIST: Kind[] = ['jousi', 'tykki', 'kello', 'muurari'];

export const RAID = {
  /** Rakennusaika ja hyökkäyksen kesto (s). */
  prep: 15,
  time: 180,
  /** Hyökkääjän voima: alku, katto, kertymä sekunnissa ja sen kasvu hyökkäyksen aikana. */
  power: 40,
  max: 100,
  regen: 3,
  ramp: 0.036,
  /** Hyökkääjien kestävyys alussa ja sen kasvu loppuun mennessä. */
  hard: 0.9,
  harder: 1.1,
  /** Kaadetusta saatavien kipinöiden osuus: hyökkääjiä tulee paljon enemmän kuin tavallisena yönä. */
  pay: 0.6,
  /** Uusi reikä, muuratun avaaminen ja reikien enimmäismäärä. */
  hole: 18,
  reopen: 10,
  holes: 3,
  /** Koputuksen kesto ennen murtumista (s). */
  knock: 7,
  giant: 80,
  /** Jättiläinen herää, kun hyökkäys on kestänyt näin kauan (s). */
  giantAt: 40,
};

export interface Squad {
  kind: Mob;
  n: number;
  cost: number;
  name: string;
}
export const SQUADS: Squad[] = [
  { kind: 'hiisi', n: 3, cost: 15, name: 'Hiidet' },
  { kind: 'halla', n: 2, cost: 13, name: 'Hallat' },
  { kind: 'kiipija', n: 2, cost: 17, name: 'Kiipijät' },
  { kind: 'peikko', n: 1, cost: 28, name: 'Peikko' },
];

/** Hyökkääjän käskyt; n kasvaa, ja talo kuittaa viimeisen saamansa. */
export type Order = { n: number } & ({ a: 'hole'; e: number } | { a: 'send'; k: number; d: number } | { a: 'giant'; e: number } | { a: 'laugh'; d: number });
/** Käsky ilman numeroa: linkki numeroi sen. */
export type Wish = { a: 'hole'; e: number } | { a: 'send'; k: number; d: number } | { a: 'giant'; e: number } | { a: 'laugh'; d: number };

export type Phase = 'prep' | 'fight' | 'over';
export const DOOR_STATES = ['knock', 'open', 'shut'] as const;

/** Tilannekuva talosta. Paikat senttimetreinä, kulmat asteina. */
export interface Snap {
  t: 'snap';
  /** Ottelun numero: vanhan ottelun kuvat ohitetaan. */
  id: number;
  p: Phase;
  /** Talo on tauolla. */
  z: 0 | 1;
  /** Aikaa jäljellä (sekunnin kymmenyksiä). */
  c: number;
  hp: number;
  pw: number;
  ack: number;
  /** Viholliset: [id, laji, x, y, z, suunta, tila 0 kävely 1 kiipeää 2 lyö 3 kaatuu 4 pökerryksissä 5 jäässä, kestävyys %]. */
  f: number[][];
  /** Puolustajat: [id, laji, taso, x, y, z, suunta, kunto]. */
  w: number[][];
  /** Reiät: [sisääntulo, tila, eteneminen %, jonossa]. */
  d: number[][];
  /** Puolustajan silmät: [x, y, z, suunta]. */
  e: number[];
  /** Jättiläinen: [reikä, silmä %, käsi %, kestävyys %, tila]. */
  b?: number[];
  /** Heitot edellisen kuvan jälkeen: [laji 0 lumipallo 1 nuoli 2 tykki, x0, y0, z0, x1, y1, z1, lentoaika cs]. */
  s?: number[][];
  /** Loppu: 1 = hyökkääjä voitti, 0 = talo kesti. */
  r?: 0 | 1;
  k?: number;
}
/** Huone ja sisääntulot ottelun alussa. */
export interface HouseMsg {
  t: 'house';
  id: number;
  room: RoomPacket;
  /** Kotilieden paikka ja suunta. */
  h: [number, number, number];
  /** Sisääntulot: [seinä, matka cm, korkeus cm]. */
  e: number[][];
}
export type HostMsg = HouseMsg | Snap | { t: 'wait' } | { t: 'full' } | { t: 'bye' };
export type GuestMsg = { t: 'hello'; id: number } | { t: 'here'; id: number; o: Order[] } | { t: 'bye' };
