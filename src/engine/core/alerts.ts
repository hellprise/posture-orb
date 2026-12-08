import type { Level, Mode } from './types';

export const REPEAT_GAP_MS = 180_000;
export const SEVERE_REPEAT_MS = 300_000;

export interface AlertState {
  lastFireAt: number | null;
  lastLevel: Level;
}

export const INITIAL_ALERTS: AlertState = { lastFireAt: null, lastLevel: 'good' };

const RANK: Record<Level, number> = { good: 0, mild: 1, severe: 2 };

export function stepAlerts(
  a: AlertState,
  level: Level,
  mode: Mode,
  now: number,
): { state: AlertState; fire: 'mild' | 'severe' | null } {
  if (mode !== 'monitoring') {
    return { state: { ...a, lastLevel: 'good' }, fire: null };
  }
  const since = a.lastFireAt === null ? Infinity : now - a.lastFireAt;
  let fire: 'mild' | 'severe' | null = null;
  if (level !== 'good') {
    if (RANK[level] > RANK[a.lastLevel] && since >= REPEAT_GAP_MS) fire = level;
    else if (level === 'severe' && a.lastLevel === 'severe' && since >= SEVERE_REPEAT_MS) fire = 'severe';
  }
  return {
    state: {
      lastFireAt: fire ? now : a.lastFireAt,
      // A worse level suppressed by the repeat gap must stay "pending": keep the old level.
      lastLevel: !fire && RANK[level] > RANK[a.lastLevel] ? a.lastLevel : level,
    },
    fire,
  };
}
