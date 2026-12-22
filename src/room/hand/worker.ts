import { HandLandmarker } from '@mediapipe/tasks-vision';
// Versio on lukittu 0.10.32:een: uudemmat (1.x) lähettävät käyttötietoja Googlelle, tämä ei.
import loaderUrl from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import wasmUrl from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';

/** Käden tunnistus omassa säikeessään, jotta pelin kuva ei nyi. Kuva ei lähde puhelimesta mihinkään. */
export type ToWorker = { model: string } | { pixels: ArrayBuffer; w: number; h: number; t: number };
export type FromWorker =
  | { kind: 'ready' }
  | { kind: 'error'; message: string }
  /** 21 pistettä kuvassa (0–1) ja metreinä kämmenen suhteen, tai null jos kättä ei näy. */
  | { kind: 'hand'; points: Float32Array | null; metric: Float32Array | null; pixels: ArrayBuffer };

const port = self as unknown as { onmessage: (e: MessageEvent<ToWorker>) => void; postMessage(m: FromWorker, t?: Transferable[]): void };
let hands: HandLandmarker | null = null;

const flat = (a: { x: number; y: number; z: number }[]) => new Float32Array(a.flatMap((p) => [p.x, p.y, p.z]));

port.onmessage = async ({ data }) => {
  try {
    if ('model' in data) {
      // Lataaja on tavallinen skripti, jota moduulisäie ei voi tuoda importilla, joten se ajetaan sellaisenaan.
      const loader = await fetch(new URL(loaderUrl, self.location.href));
      if (!loader.ok) throw new Error(`Lataus epäonnistui (${loader.status})`);
      (0, eval)(await loader.text());
      hands = await HandLandmarker.createFromOptions(
        { wasmLoaderPath: '', wasmBinaryPath: new URL(wasmUrl, self.location.href).href },
        { baseOptions: { modelAssetPath: data.model, delegate: 'CPU' }, runningMode: 'VIDEO', numHands: 1 },
      );
      port.postMessage({ kind: 'ready' });
      return;
    }
    const r = hands!.detectForVideo(new ImageData(new Uint8ClampedArray(data.pixels), data.w, data.h), data.t);
    const lm = r.landmarks[0];
    port.postMessage(
      { kind: 'hand', points: lm ? flat(lm) : null, metric: lm ? flat(r.worldLandmarks[0]) : null, pixels: data.pixels },
      [data.pixels],
    );
  } catch (e) {
    port.postMessage({ kind: 'error', message: (e as Error)?.message ?? String(e) });
  }
};
