import { ObjectDetector } from '@mediapipe/tasks-vision';
import { loadVision } from '../../room/hand/vision';

/** Ihmisten tunnistus omassa säikeessään. Kuva ei lähde puhelimesta mihinkään. */
export type ToWorker = { model: string } | { pixels: ArrayBuffer; w: number; h: number; t: number };
export interface Box {
  /** Vasen yläkulma ja koko kuvapisteinä. */
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
}
export type FromWorker =
  | { kind: 'ready' }
  | { kind: 'error'; message: string }
  | { kind: 'people'; boxes: Box[]; ms: number; pixels: ArrayBuffer };

const port = self as unknown as { onmessage: (e: MessageEvent<ToWorker>) => void; postMessage(m: FromWorker, t?: Transferable[]): void };
let detector: ObjectDetector | null = null;

port.onmessage = async ({ data }) => {
  try {
    if ('model' in data) {
      detector = await ObjectDetector.createFromOptions(
        await loadVision(),
        // Kuva kerrallaan: kuvasta leikataan joka kerta eri kohta, joten videotilan oma seuranta sekoaisi.
        { baseOptions: { modelAssetPath: data.model, delegate: 'CPU' }, runningMode: 'IMAGE', scoreThreshold: 0.2, maxResults: 8, categoryAllowlist: ['person'] },
      );
      port.postMessage({ kind: 'ready' });
      return;
    }
    const t = performance.now();
    const r = detector!.detect(new ImageData(new Uint8ClampedArray(data.pixels), data.w, data.h));
    const boxes = r.detections.flatMap((d) => {
      const b = d.boundingBox;
      return b ? [{ x: b.originX, y: b.originY, w: b.width, h: b.height, score: d.categories[0].score }] : [];
    });
    port.postMessage({ kind: 'people', boxes, ms: performance.now() - t, pixels: data.pixels }, [data.pixels]);
  } catch (e) {
    port.postMessage({ kind: 'error', message: (e as Error)?.message ?? String(e) });
  }
};
