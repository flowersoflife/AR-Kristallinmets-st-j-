import { HandLandmarker } from '@mediapipe/tasks-vision';
import { loadVision } from './vision';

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
      hands = await HandLandmarker.createFromOptions(
        await loadVision(),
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
