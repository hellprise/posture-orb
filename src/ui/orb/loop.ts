// PURE: no Tauri, React or DOM imports. The browser globals are only the default of `env`.
import type { Level, Mode } from '../../engine/core/types';
import type { OrbState } from './renderers';

const FAST_MS = 33;
const SLOW_MS = 100;
const SETTLE_MS = 1500;
/** Longest step of one frame, in seconds. It covers the slow interval and stops a jump after a pause. */
const MAX_DT = 0.1;
/** Display frames are not exact: without this a 100 ms interval would take seven 60 Hz frames instead of six. */
const JITTER_MS = 1;

export const orbStateFor = (mode: Mode, level: Level): OrbState => (mode === 'monitoring' ? level : 'paused');

export function frameInterval({ mode, level, changedMsAgo }: { mode: Mode; level: Level; changedMsAgo: number }): number {
  return changedMsAgo < SETTLE_MS || orbStateFor(mode, level) === 'mild' || orbStateFor(mode, level) === 'severe'
    ? FAST_MS
    : SLOW_MS;
}

/** How often the orb is drawn and whether it may vibrate. Reduced motion overrides the budget and the setting. */
export function motion({
  reducedMotion,
  vibration,
  ...frame
}: Parameters<typeof frameInterval>[0] & { reducedMotion: boolean; vibration: boolean }): { interval: number; vib: boolean } {
  return reducedMotion ? { interval: SLOW_MS, vib: false } : { interval: frameInterval(frame), vib: vibration };
}

interface LoopEnv {
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
  page: {
    readonly hidden: boolean;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
  };
}

const browserEnv = (): LoopEnv => ({
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
  page: document,
});

/**
 * Calls `draw` at most once per `interval()` ms while the page is visible. `dt` is the seconds since the previous call,
 * `T` the frame time in seconds. Returns the function that stops the loop.
 */
export function startLoop({
  interval,
  draw,
  env = browserEnv(),
}: {
  interval(): number;
  draw(dt: number, T: number): void;
  env?: LoopEnv;
}): () => void {
  let frame: number | null = null;
  let last: number | null = null;

  const tick = (now: number) => {
    frame = env.requestFrame(tick);
    if (last !== null && now - last < interval() - JITTER_MS) return;
    const dt = last === null ? 0 : Math.min(MAX_DT, (now - last) / 1000);
    last = now;
    draw(dt, now / 1000);
  };

  const sync = () => {
    if (env.page.hidden) {
      if (frame !== null) env.cancelFrame(frame);
      frame = null;
    } else if (frame === null) {
      frame = env.requestFrame(tick);
    }
  };

  env.page.addEventListener('visibilitychange', sync);
  sync();

  return () => {
    env.page.removeEventListener('visibilitychange', sync);
    if (frame !== null) env.cancelFrame(frame);
    frame = null;
  };
}
