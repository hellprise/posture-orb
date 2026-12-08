import type { Baseline, HeadMetrics } from './types';

export const CALIBRATION_MS = 3000;
export const MIN_SAMPLES = 10;
export const MIN_FACE_RATIO = 0.8;

export type CalibrationResult =
  | { ok: true; baseline: Baseline }
  | { ok: false; reason: 'too-few-samples' | 'no-face' };

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function summarizeCalibration(
  samples: (HeadMetrics | null)[],
  cameraId: string,
  now: number,
): CalibrationResult {
  if (samples.length < MIN_SAMPLES) return { ok: false, reason: 'too-few-samples' };
  const faces = samples.filter((s): s is HeadMetrics => s !== null);
  if (faces.length / samples.length < MIN_FACE_RATIO) return { ok: false, reason: 'no-face' };
  return {
    ok: true,
    baseline: {
      pitchDeg: median(faces.map((f) => f.pitchDeg)),
      rollDeg: median(faces.map((f) => f.rollDeg)),
      noseY: median(faces.map((f) => f.noseY)),
      ipd: median(faces.map((f) => f.ipd)),
      cameraId,
      at: now,
    },
  };
}
