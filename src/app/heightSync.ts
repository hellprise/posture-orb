// PURE: no Tauri, React or DOM imports.

export interface Timers {
  setTimeout(cb: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

/**
 * Passes the popover's height on: the first one and every growth at once, a smaller one only once it has stood for
 * `delayMs`, so that a view fading out does not make the window jump.
 */
export function heightSync({
  apply,
  delayMs = 150,
  timers = { setTimeout: (cb, ms) => setTimeout(cb, ms), clearTimeout: (id) => clearTimeout(id) },
}: {
  apply(height: number): void;
  delayMs?: number;
  timers?: Timers;
}): (height: number) => void {
  let applied: number | null = null;
  let waiting: { height: number; timer: ReturnType<typeof setTimeout> } | null = null;

  const cancel = () => {
    if (waiting) timers.clearTimeout(waiting.timer);
    waiting = null;
  };
  const send = (height: number) => {
    applied = height;
    apply(height);
  };

  return (height) => {
    if (waiting?.height === height) return;
    cancel();
    if (applied === null || height > applied) send(height);
    else if (height < applied) {
      const timer = timers.setTimeout(() => {
        waiting = null;
        send(height);
      }, delayMs);
      waiting = { height, timer };
    }
  };
}
