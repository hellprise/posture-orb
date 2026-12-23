// PURE: no Tauri, React or DOM imports. The seam between the engine and the camera.
import type { HeadMetrics } from '../core/types';

export class CameraError extends Error {
  constructor(readonly kind: 'denied' | 'missing') {
    super(`camera ${kind}`);
    this.name = 'CameraError';
  }
}

export interface CameraWant {
  cameraId: string | null;
  label: string | null;
}

export interface FrameSource {
  /** Tries the exact id, then a device with the same label, then the default camera. Throws CameraError. */
  open(want: CameraWant): Promise<{ deviceId: string; label: string }>;
  close(): void;
  /** fresh=false when the picture has not advanced for 3 consecutive grabs. */
  grab(): { fresh: boolean; metrics: HeadMetrics | null };
  onLost(cb: () => void): () => void;
  preview(): HTMLVideoElement | null;
}

export const STALE_GRABS = 3;

/** Takes the video's `currentTime` at each grab. */
export function createFreshness(): (time: number) => boolean {
  let last: number | null = null;
  let unchanged = 0;
  return (time) => {
    unchanged = time === last ? unchanged + 1 : 0;
    last = time;
    return unchanged < STALE_GRABS;
  };
}

export function toCameraError(e: unknown): CameraError {
  if (e instanceof CameraError) return e;
  const name = (e as { name?: unknown } | null | undefined)?.name;
  return new CameraError(name === 'NotAllowedError' ? 'denied' : 'missing');
}

export interface CameraDevices<H extends { deviceId: string }> {
  open(deviceId?: string): Promise<H>;
  list(): Promise<{ deviceId: string; label: string }[]>;
  close(h: H): void;
}

export async function openWithFallback<H extends { deviceId: string }>(
  want: CameraWant,
  devices: CameraDevices<H>,
): Promise<H> {
  // null: that camera is not there, so the next candidate gets a turn. A refusal ends the search.
  const attempt = async (deviceId: string): Promise<H | null> => {
    try {
      return await devices.open(deviceId);
    } catch (e) {
      if (toCameraError(e).kind === 'denied') throw toCameraError(e);
      return null;
    }
  };
  const byLabel = async () =>
    want.label ? (await devices.list()).find((d) => d.label === want.label) : undefined;

  try {
    if (want.cameraId) {
      const exact = await attempt(want.cameraId);
      if (exact) return exact;
    }
    const known = await byLabel();
    if (known) {
      const labelled = await attempt(known.deviceId);
      if (labelled) return labelled;
    }
    const fallback = await devices.open();
    // WebKit hides labels until a camera has been opened, so look once more.
    const late = known ? undefined : await byLabel();
    if (late && late.deviceId !== fallback.deviceId) {
      const labelled = await attempt(late.deviceId);
      if (labelled) {
        devices.close(fallback);
        return labelled;
      }
    }
    return fallback;
  } catch (e) {
    throw toCameraError(e);
  }
}
