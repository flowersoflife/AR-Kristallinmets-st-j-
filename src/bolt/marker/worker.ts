import { type Tag, findTags } from './tag';

/** Merkkien etsintä omassa säikeessään, jotta kamerakuva ei nyi. */
export type ToWorker = { pixels: ArrayBuffer; w: number; h: number };
export type FromWorker = { tags: Tag[]; pixels: ArrayBuffer };

const port = self as unknown as { onmessage: (e: MessageEvent<ToWorker>) => void; postMessage(m: FromWorker, t?: Transferable[]): void };
port.onmessage = ({ data }) => {
  let tags: Tag[] = [];
  try {
    tags = findTags(data.w, data.h, new Uint8ClampedArray(data.pixels));
  } catch (e) {
    console.warn('Merkin etsintä:', e);
  }
  port.postMessage({ tags, pixels: data.pixels }, [data.pixels]);
};
