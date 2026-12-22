// Versio on lukittu 0.10.32:een: uudemmat (1.x) lähettävät käyttötietoja Googlelle, tämä ei.
import loaderUrl from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import wasmUrl from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';

/** Käynnistää MediaPipen säikeessä. Kuva ei lähde puhelimesta mihinkään. */
export async function loadVision(): Promise<{ wasmLoaderPath: string; wasmBinaryPath: string }> {
  // Lataaja on tavallinen skripti, jota moduulisäie ei voi tuoda importilla, joten se ajetaan sellaisenaan.
  const loader = await fetch(new URL(loaderUrl, self.location.href));
  if (!loader.ok) throw new Error(`Lataus epäonnistui (${loader.status})`);
  (0, eval)(await loader.text());
  return { wasmLoaderPath: '', wasmBinaryPath: new URL(wasmUrl, self.location.href).href };
}
