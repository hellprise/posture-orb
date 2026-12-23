// PURE: no Tauri, React or DOM imports.
import type { Level } from '../engine/core/types';

const STATUS = { good: 'Upright', mild: 'Ease back up', severe: 'Straighten up' } as const;

export function statusText(level: Level): 'Upright' | 'Ease back up' | 'Straighten up' {
  return STATUS[level];
}

/** m:ss */
export function formatTimer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const MIN_SHOWN_MS = 10_000;
const MIN_SHOWN_TILT_DEG = 3;

/** A duration or tilt too small to mean anything is left out. */
export function toastCopy(level: 'mild' | 'severe', tiltDeg: number, forMs: number): { title: string; body: string } {
  const advice = 'Roll your shoulders back.';
  const held = forMs < MIN_SHOWN_MS ? '' : ` for ${formatTimer(forMs)}`;
  const body = tiltDeg < MIN_SHOWN_TILT_DEG ? advice : `Head tilt ${tiltDeg.toFixed(1)}°${held}. ${advice}`;
  return { title: statusText(level), body };
}
