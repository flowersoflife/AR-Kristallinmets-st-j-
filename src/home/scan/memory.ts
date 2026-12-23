import type { HomeData } from './home';

/**
 * Mitatut huoneet talteen tähän puhelimeen. Muoto pysyy vain selaimen omassa tietokannassa, eikä sitä lähetetä
 * minnekään. Jos tietokanta ei ole käytössä (esimerkiksi yksityinen selaus), huone vain mitataan joka kerta.
 */
const KEEP = 4;

interface Row {
  id: number;
  home: HomeData;
}

function open(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const q = indexedDB.open('koti', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('huoneet', { keyPath: 'id' });
    q.onsuccess = () => ok(q.result);
    q.onerror = () => no(q.error);
    q.onblocked = () => no(new Error('tietokanta on varattu'));
  });
}
const done = <T>(q: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    q.onsuccess = () => ok(q.result);
    q.onerror = () => no(q.error);
  });
async function rows(db: IDBDatabase): Promise<Row[]> {
  const all = await done(db.transaction('huoneet').objectStore('huoneet').getAll() as IDBRequest<Row[]>);
  return all.sort((a, b) => b.id - a.id);
}

const size = (h: HomeData) => {
  const xs = h.corners.map((p) => p.x);
  const zs = h.corners.map((p) => p.z);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)];
};
/** Saman kokoinen huone on todennäköisesti sama huone uudelleen mitattuna. */
export function sameRoom(a: HomeData, b: HomeData): boolean {
  const [p, q] = [size(a), size(b)];
  const near = (x: number, y: number) => Math.abs(x - y) < 0.3;
  return a.corners.length === b.corners.length && ((near(p[0], q[0]) && near(p[1], q[1])) || (near(p[0], q[1]) && near(p[1], q[0])));
}

/** Tallennetut huoneet uusin ensin. */
export async function savedRooms(): Promise<HomeData[]> {
  const db = await open();
  try {
    return (await rows(db)).map((r) => r.home);
  } finally {
    db.close();
  }
}

/** Tallentaa mitatun huoneen; sama huone korvataan ja vanhimmat unohdetaan. */
export async function rememberRoom(home: HomeData): Promise<void> {
  const db = await open();
  try {
    const old = await rows(db);
    const s = db.transaction('huoneet', 'readwrite').objectStore('huoneet');
    old.forEach((r, i) => (i >= KEEP - 1 || sameRoom(r.home, home)) && s.delete(r.id));
    await done(s.put({ id: Date.now(), home } satisfies Row));
  } finally {
    db.close();
  }
}
