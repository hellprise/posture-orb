// Throwaway probe: reads a transferred camera track in a worker, independent of the displayed <video>.
import { hash32x24 } from "./hash";

declare class MediaStreamTrackProcessor {
  constructor(init: { track: MediaStreamTrack });
  readable: ReadableStream<VideoFrame>;
}

const HASH_EVERY_MS = 500;
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ track: MediaStreamTrack }>) => void) | null;
  postMessage(msg: unknown): void;
};

scope.onmessage = async (e) => {
  if (typeof MediaStreamTrackProcessor === "undefined") {
    scope.postMessage({ unsupported: true });
    return;
  }
  try {
    const reader = new MediaStreamTrackProcessor({ track: e.data.track }).readable.getReader();
    let n = 0;
    let lastHashAt = 0;
    for (;;) {
      const { value: frame, done } = await reader.read();
      if (done || !frame) break;
      n++;
      try {
        const now = Date.now();
        if (now - lastHashAt >= HASH_EVERY_MS) {
          lastHashAt = now;
          scope.postMessage({ hash: hash32x24(frame), at: now, n });
        }
      } finally {
        frame.close();
      }
    }
  } catch (err) {
    scope.postMessage({ error: String((err as Error)?.name ?? err) });
  }
};
