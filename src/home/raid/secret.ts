/**
 * Kaverikoodi ja salaus. Huoneen muoto kulkee julkisen viestipalvelimen kautta, joten kaikki viestit salataan
 * koodista johdetulla avaimella. Koodi ei näy palvelimelle: aiheenkin nimi johdetaan siitä.
 */
const ABC = 'ABCDEFGHJKLMNPRSTUVXYZ';
export const CODE_LENGTH = 6;
const CODE_KEY = 'koti-koodi';

export function newCode(): string {
  const r = crypto.getRandomValues(new Uint32Array(CODE_LENGTH));
  return [...r].map((x) => ABC[x % ABC.length]).join('');
}
/** Oman kodin koodi pysyy samana, jotta vanha kutsulinkki toimii seuraavallakin kerralla. */
export function myCode(fresh = false): string {
  const old = localStorage.getItem(CODE_KEY);
  if (!fresh && old && cleanCode(old) === old && old.length === CODE_LENGTH) return old;
  const c = newCode();
  localStorage.setItem(CODE_KEY, c);
  return c;
}
/** Käsin kirjoitettu koodi: välit ja pienet kirjaimet sallitaan. */
export const cleanCode = (s: string): string => s.toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);
export const inviteUrl = (code: string): string => `${location.origin}${location.pathname}?hyokkaa=${code}`;

export interface Secret {
  /** Viestiaiheen nimi. */
  topic: string;
  key: CryptoKey;
}
const enc = new TextEncoder();
const dec = new TextDecoder();

export async function secretOf(code: string): Promise<Secret> {
  const base = await crypto.subtle.importKey('raw', enc.encode(cleanCode(code)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('kristalli/koti/1'), iterations: 200_000 }, base, 384));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { topic: [...bits.slice(32)].map((b) => b.toString(16).padStart(2, '0')).join(''), key };
}
export async function seal(key: CryptoKey, m: unknown): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(m))));
  const out = new Uint8Array(12 + body.length);
  out.set(iv);
  out.set(body, 12);
  return out;
}
/** Palauttaa null, jos viesti on rikki tai toisella avaimella tehty. */
export async function unseal(key: CryptoKey, b: Uint8Array): Promise<unknown> {
  if (b.length < 29) return null;
  try {
    // Kopio, koska viestikirjasto voi käyttää puskuriaan uudelleen.
    const c = new Uint8Array(b);
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: c.subarray(0, 12) }, key, c.subarray(12))));
  } catch {
    return null;
  }
}
