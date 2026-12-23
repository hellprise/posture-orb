// PURE: no Tauri, React or DOM imports.
import { baselineMatches, type Settings, type Snapshot } from '../contracts';
import { INITIAL_ALERTS, stepAlerts, type AlertState } from '../engine/core/alerts';
import { initTracker, levelForScore, slouchScore, stepTracker, tiltDeg, type LevelTracker } from '../engine/core/classifier';
import { INITIAL_SESSION, cameraWanted, deriveMode, reduceSession, type SessionEvent, type SessionState } from '../engine/core/session';
import { addTick, todayChart, uprightToday, type StatsDb } from '../engine/core/stats';
import type { Baseline, HeadMetrics } from '../engine/core/types';
import type { Persisted } from './persistence';

export const GAP_RESET_MS = 10_000;

export interface AuthorityState {
  settings: Settings;
  baseline: Baseline | null;
  session: SessionState;
  tracker: LevelTracker;
  alerts: AlertState;
  stats: StatsDb;
  tiltDeg: number;
  lastTickAt: number | null;
  /** Last fresh tick that saw a face. */
  lastFaceAt: number | null;
  camera: { deviceId: string; label: string } | null;
}

export interface TickInput {
  now: number;
  fresh: boolean;
  metrics: HeadMetrics | null;
}

export function initialState(p: Persisted, now: number): AuthorityState {
  return {
    settings: p.settings,
    baseline: p.baseline,
    session: {
      ...INITIAL_SESSION,
      autoPause: p.settings.autoPause,
      pausedUntil: p.pausedUntil,
      hasBaseline: p.baseline !== null,
    },
    tracker: initTracker(now),
    alerts: INITIAL_ALERTS,
    stats: p.stats,
    tiltDeg: 0,
    lastTickAt: null,
    lastFaceAt: null,
    camera: null,
  };
}

export const hasBaselineFor = (baseline: Baseline | null, camera: AuthorityState['camera']): boolean =>
  baseline !== null && (camera === null || baselineMatches(baseline, camera));

/** Tracker and tilt go together: a reset level must not keep showing the old angle. */
const resetPosture = (now: number) => ({ tracker: initTracker(now), tiltDeg: 0 });

const restPosture = (s: AuthorityState, now: number) => (s.tracker.level === 'good' ? s : { ...s, ...resetPosture(now) });

/** A session event between ticks: leaving monitoring takes effect at once, not on the next fresh tick. */
export function applyEvent(s: AuthorityState, e: SessionEvent, now: number): AuthorityState {
  let session = reduceSession(s.session, e);
  const mode = deriveMode(session, now);
  if ((e.type === 'activity' || !cameraWanted(mode)) && session.noFaceSince !== null) {
    session = { ...session, noFaceSince: null };
  }
  if (mode === 'monitoring') return { ...s, session };
  return { ...restPosture(s, now), session, alerts: stepAlerts(s.alerts, 'good', mode, now).state };
}

export function reduceTick(s: AuthorityState, t: TickInput): { state: AuthorityState; fire: 'mild' | 'severe' | null } {
  const { now, metrics } = t;
  let { session, tracker, stats, tiltDeg: tilt, lastFaceAt } = s;
  const previousMode = deriveMode(session, s.lastTickAt ?? now);

  if (s.lastTickAt !== null && now - s.lastTickAt > GAP_RESET_MS) {
    ({ tracker, tiltDeg: tilt } = resetPosture(now));
    session = { ...session, noFaceSince: null };
  }

  session = reduceSession(session, { type: 'clock', now });
  if (!cameraWanted(previousMode)) session = { ...session, noFaceSince: null };

  if (!t.fresh) return { state: { ...s, session, tracker, tiltDeg: tilt, lastTickAt: now }, fire: null };

  session = reduceSession(session, { type: 'observe', now, face: metrics !== null });
  const mode = deriveMode(session, now);

  // A level from before a long blind spell says nothing about how the user sits now.
  if (metrics !== null) {
    if (lastFaceAt !== null && now - lastFaceAt > GAP_RESET_MS) ({ tracker, tiltDeg: tilt } = resetPosture(now));
    lastFaceAt = now;
  }

  if (mode !== 'monitoring') {
    if (tracker.level !== 'good') ({ tracker, tiltDeg: tilt } = resetPosture(now));
  } else if (metrics !== null && s.baseline !== null) {
    const raw = levelForScore(slouchScore(metrics, s.baseline, s.settings.sensitivity));
    tracker = stepTracker(tracker, raw, now);
    tilt = tiltDeg(metrics, s.baseline);
    stats = addTick(stats, now, tracker.level, mode);
  }

  // A missing face must never alert (spec §5.4): while monitoring, alerts only step on ticks that saw one.
  const { state: alerts, fire } =
    mode === 'monitoring' && metrics === null
      ? { state: s.alerts, fire: null }
      : stepAlerts(s.alerts, tracker.level, mode, now);
  return { state: { ...s, session, tracker, alerts, stats, tiltDeg: tilt, lastTickAt: now, lastFaceAt }, fire };
}

export function buildSnapshot(s: AuthorityState, now: number): Snapshot {
  return {
    mode: deriveMode(s.session, now),
    level: s.tracker.level,
    levelSince: s.tracker.since,
    tiltDeg: s.tiltDeg,
    pausedUntil: s.session.pausedUntil,
    settings: s.settings,
    todayHours: todayChart(s.stats, now),
    uprightTodaySec: uprightToday(s.stats, now),
  };
}
