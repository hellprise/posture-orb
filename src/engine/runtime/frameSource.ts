// PURE: no Tauri, React or DOM imports. The seam between the engine and the camera.
import type { HeadMetrics } from '../core/types';

export class CameraError extends Error {
  constructor(
    readonly kind: 'denied' | 'missing',
    /** What the browser threw. */
    readonly cause?: unknown,
  ) {
    super(`camera ${kind}`);
    this.name = 'CameraError';
  }
}

/** The open was given up because the camera stopped being wanted. Not a camera fault. */
export class CameraUnwanted extends Error {
  constructor() {
    super('camera no longer wanted');
    this.name = 'CameraUnwanted';
  }
}

export interface CameraWant {
  cameraId: string | null;
  label: string | null;
}

export interface FrameSource {
  /**
   * Tries the exact id, then a device with the same label, then the default camera. Throws CameraError, or
   * CameraUnwanted once `stillWanted` says no.
   */
  open(want: CameraWant, stillWanted: () => boolean): Promise<{ deviceId: string; label: string }>;
  close(): void;
  /** fresh=false until the picture has advanced once, and when it has not for 3 consecutive grabs. */
  grab(): { fresh: boolean; metrics: HeadMetrics | null };
  onLost(cb: () => void): () => void;
  preview(): HTMLVideoElement | null;
}

export const STALE_GRABS = 3;

/** Takes the video's `currentTime` at each grab. */
export function createFreshness(): (time: number) => boolean {
  let last: number | null = null;
  let unchanged = 0;
  let moved = false;
  return (time) => {
    moved ||= last !== null && time !== last;
    unchanged = time === last ? unchanged + 1 : 0;
    last = time;
    return moved && unchanged < STALE_GRABS;
  };
}

export function toCameraError(e: unknown): CameraError {
  if (e instanceof CameraError) return e;
  const name = (e as { name?: unknown } | null | undefined)?.name;
  return new CameraError(name === 'NotAllowedError' ? 'denied' : 'missing', e);
}

export interface CameraDevices<H extends { deviceId: string }> {
  open(deviceId?: string): Promise<H>;
  list(): Promise<{ deviceId: string; label: string }[]>;
  close(h: H): void;
}

export async function openWithFallback<H extends { deviceId: string }>(
  want: CameraWant,
  devices: CameraDevices<H>,
  stillWanted: () => boolean,
): Promise<H> {
  const failed = new Set<string>();

  // Checked before each candidate and after each await; a stream that came too late is closed.
  const check = (held?: H) => {
    if (stillWanted()) return;
    if (held) devices.close(held);
    throw new CameraUnwanted();
  };
  // null: that camera is not there, so the next candidate gets a turn. Anything else ends the search: a camera that is
  // only busy must not be swapped for another one.
  const attempt = async (deviceId?: string): Promise<H | null> => {
    check();
    let opened: H;
    try {
      opened = await devices.open(deviceId);
    } catch (e) {
      check();
      const name = (e as { name?: unknown } | null | undefined)?.name;
      if (deviceId === undefined || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) throw toCameraError(e);
      failed.add(deviceId);
      return null;
    }
    check(opened);
    return opened;
  };
  const byLabel = async () => {
    if (!want.label) return undefined;
    try {
      return (await devices.list()).find((d) => d.label === want.label && !failed.has(d.deviceId));
    } catch (e) {
      console.warn('could not list cameras', e);
      return undefined;
    }
  };

  if (want.cameraId) {
    const exact = await attempt(want.cameraId);
    if (exact) return exact;
  }
  const known = await byLabel();
  if (known) {
    const labelled = await attempt(known.deviceId);
    if (labelled) return labelled;
  }
  const fallback = (await attempt())!; // the default camera has no next candidate, so it opens or throws
  check(fallback);
  // WebKit hides labels until a camera has been opened, so look once more.
  const late = known ? undefined : await byLabel();
  check(fallback);
  if (!late || late.deviceId === fallback.deviceId) return fallback;
  let labelled: H | null;
  try {
    labelled = await attempt(late.deviceId);
  } catch (e) {
    devices.close(fallback);
    throw e;
  }
  if (!labelled) return fallback;
  devices.close(fallback);
  return labelled;
}

/**
 * Keeps one detector and drops it when it throws (a lost GPU context does not heal), so the next `load` makes a new one.
 * The replacement is suspect until it has detected once. A GPU detector that never detects at all is replaced by a CPU
 * one: creating it can succeed where running it cannot.
 */
export function createDetector<L extends { close(): void }>(create: (prefer: 'GPU' | 'CPU') => Promise<L>) {
  let current: L | null = null;
  let prefer: 'GPU' | 'CPU' = 'GPU';
  /** The current detector has detected at least once. */
  let proven = false;
  let loading: Promise<void> | null = null;
  let suspect = false;

  /** null when there is no detector. */
  function run<T>(detect: (detector: L) => T): { value: T } | null {
    if (!current) return null;
    try {
      const value = detect(current);
      suspect = false;
      proven = true;
      return { value };
    } catch (e) {
      const broken = current;
      current = null;
      loading = null;
      suspect = true;
      if (!proven) prefer = 'CPU';
      try {
        broken.close();
      } catch (closing) {
        console.warn('could not close the detector', closing);
      }
      throw e;
    }
  }

  return {
    run,
    load: (): Promise<void> =>
      (loading ??= create(prefer).then(
        (created) => {
          current = created;
          proven = false;
        },
        (e: unknown) => {
          loading = null; // try again next time
          throw e;
        },
      )),
    /** Tries a suspect detector once, throwing if it is no better than the last. */
    verify(detect: (detector: L) => unknown): void {
      if (suspect) run(detect);
    },
  };
}
