import type { Baseline, HeadMetrics, Level, Sensitivity } from './types';

export const BASE_THRESHOLDS = { pitchDeg: 12, noseY: 0.08, ipdRatio: 0.15 } as const;
export const SENSITIVITY_SCALE: Record<Sensitivity, number> = { gentle: 1.3, balanced: 1, strict: 0.75 };
export const MILD_SCORE = 1;
export const SEVERE_SCORE = 1.8;
export const WORSEN_TICKS = 3;
export const IMPROVE_TICKS = 2;

const EPS = 1e-9;

const term = (v: number): number => (Number.isFinite(v) ? Math.max(0, v) : 0);

export function slouchScore(m: HeadMetrics, b: Baseline, s: Sensitivity): number {
  const k = SENSITIVITY_SCALE[s];
  return Math.max(
    term((m.pitchDeg - b.pitchDeg) / (BASE_THRESHOLDS.pitchDeg * k)),
    term((m.noseY - b.noseY) / (BASE_THRESHOLDS.noseY * k)),
    term((m.ipd / b.ipd - 1) / (BASE_THRESHOLDS.ipdRatio * k)),
  );
}

export function levelForScore(score: number): Level {
  if (score >= SEVERE_SCORE - EPS) return 'severe';
  if (score >= MILD_SCORE - EPS) return 'mild';
  return 'good';
}

export function tiltDeg(m: HeadMetrics, b: Baseline): number {
  return Math.round(Math.max(0, m.pitchDeg - b.pitchDeg) * 10) / 10;
}

export interface LevelTracker { level: Level; since: number; pending: Level | null; streak: number }

export function initTracker(now: number): LevelTracker {
  return { level: 'good', since: now, pending: null, streak: 0 };
}

const RANK: Record<Level, number> = { good: 0, mild: 1, severe: 2 };

/**
 * Every reading worse than the level counts towards one streak, and the level becomes the mildest of them; better
 * readings work the same way and give the worst of them.
 */
export function stepTracker(t: LevelTracker, raw: Level, now: number): LevelTracker {
  if (raw === t.level) return { ...t, pending: null, streak: 0 };
  const worse = RANK[raw] > RANK[t.level];
  const running = t.pending !== null && RANK[t.pending] > RANK[t.level] === worse ? t.pending : null;
  const streak = running ? t.streak + 1 : 1;
  // The one closer to the current level.
  const next = running && Math.abs(RANK[running] - RANK[t.level]) < Math.abs(RANK[raw] - RANK[t.level]) ? running : raw;
  if (streak >= (worse ? WORSEN_TICKS : IMPROVE_TICKS)) return { level: next, since: now, pending: null, streak: 0 };
  return { ...t, pending: next, streak };
}
