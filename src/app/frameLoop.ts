// PURE: no Tauri, React or DOM imports. The browser globals are only the default of `env`.

export interface FrameEnv {
  requestFrame(cb: (now: number) => void): number;
  cancelFrame(id: number): void;
}

/** Display frames are not exact: without this a 50 ms interval would take seven 120 Hz frames instead of six. */
const JITTER_MS = 1;

const browserEnv = (): FrameEnv => ({
  requestFrame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
});

/** Calls `cb` on display frames, at most once per `minMs`. Returns the function that stops it. */
export function frameLoop(
  cb: () => void,
  { minMs = 50, env = browserEnv() }: { minMs?: number; env?: FrameEnv } = {},
): () => void {
  let stopped = false;
  let last: number | null = null;
  let frame = 0;

  const tick = (now: number) => {
    if (stopped) return;
    frame = env.requestFrame(tick); // first, so that `cb` can stop the loop
    if (last !== null && now - last < minMs - JITTER_MS) return;
    last = now;
    try {
      cb();
    } catch (e) {
      console.warn('frame callback failed', e);
    }
  };
  frame = env.requestFrame(tick);

  return () => {
    stopped = true;
    env.cancelFrame(frame);
  };
}
