import cvSource from 'js-aruco2/src/cv.js?raw';
import arucoSource from 'js-aruco2/src/aruco.js?raw';

/** Se osa js-aruco2-kirjastosta, jota merkkien etsintä käyttää. */
interface ArucoLib {
  Dictionary: new (name: string) => { codeList: string[] };
  Detector: new (o: { dictionaryName: string; maxHammingDistance?: number }) => {
    detectImage(w: number, h: number, data: ArrayLike<number>): { id: number; corners: { x: number; y: number }[] }[];
    grey: { data: ArrayLike<number> };
  };
}

// Kirjasto on vanhanmallinen skripti, joka asettaa tuloksensa this-olioon. Paketoija ei osaa muuntaa sitä
// moduuliksi, joten kumpikin tiedosto ajetaan sellaisenaan yhteisen olion kanssa.
const box: { AR?: ArucoLib } = {};
for (const source of [cvSource, arucoSource]) new Function(source).call(box);

export const AR = box.AR!;
