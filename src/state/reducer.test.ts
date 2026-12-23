import { describe, expect, it } from 'vitest';
import { deriveMode, reduceSession } from '../engine/core/session';
import { dateKey } from '../engine/core/stats';
import { buildSnapshot, initialState, reduceTick, type AuthorityState, type TickInput } from './reducer';
import type { Persisted } from './persistence';
import type { Baseline, HeadMetrics } from '../engine/core/types';
import { DEFAULT_SETTINGS, type Settings } from '../contracts';

const BASELINE: Baseline = {
  pitchDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1, cameraId: 'cam-1', cameraLabel: 'FaceTime HD', at: 0,
};
const UPRIGHT: HeadMetrics = { pitchDeg: 0, yawDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1 };
const SLOUCHED: HeadMetrics = { ...UPRIGHT, pitchDeg: 13.6 }; // mild at balanced
const NOON = new Date(2026, 11, 23, 12, 0, 0).getTime();
const persisted = (over: Partial<Persisted> = {}, settings: Partial<Settings> = {}): Persisted => ({
  settings: { ...DEFAULT_SETTINGS, ...settings },
  baseline: BASELINE,
  pausedUntil: null,
  stats: {},
  ...over,
});

const tick = (now: number, over: Partial<TickInput> = {}): TickInput => ({ now, fresh: true, metrics: UPRIGHT, ...over });

function run(s: AuthorityState, ticks: TickInput[]) {
  const fires: (string | null)[] = [];
  for (const t of ticks) {
    const r = reduceTick(s, t);
    s = r.state;
    fires.push(r.fire);
  }
  return { state: s, fires };
}

const slouch = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => tick(from + i * 1500, { metrics: SLOUCHED }));

const mode = (s: AuthorityState, now: number) => deriveMode(s.session, now);

describe('initialState', () => {
  it('takes the baseline, pause and auto-pause from what was persisted', () => {
    const s = initialState(persisted({ pausedUntil: NOON + 1000 }, { autoPause: false }), NOON);
    expect(s.session).toMatchObject({ hasBaseline: true, pausedUntil: NOON + 1000, autoPause: false });
    expect(s.tracker.level).toBe('good');
    expect(initialState(persisted({ baseline: null }), NOON).session.hasBaseline).toBe(false);
  });
});

describe('reduceTick', () => {
  it('turns 3 slouched ticks into mild and fires once', () => {
    const { state, fires } = run(initialState(persisted(), NOON), slouch(NOON, 3));
    expect(state.tracker.level).toBe('mild');
    expect(state.tiltDeg).toBe(13.6);
    expect(fires).toEqual([null, null, 'mild']);
    expect(state.stats[dateKey(NOON)]['12']).toEqual({ u: 3, s: 1.5 });
  });

  it('starts clean after an 8 h sleep gap', () => {
    const start = initialState(persisted(), NOON);
    const before: AuthorityState = {
      ...start,
      tracker: { level: 'severe', since: NOON, pending: null, streak: 0 },
      session: { ...start.session, noFaceSince: NOON - 60_000 },
      lastTickAt: NOON,
    };
    const later = NOON + 8 * 3_600_000;
    const { state } = reduceTick(before, tick(later, { metrics: null }));
    expect(state.tracker.level).toBe('good');
    expect(mode(state, later)).toBe('monitoring');
    expect(state.stats).toEqual({});
    expect(state.session.noFaceSince).toBe(later);
  });

  it('counts a tick just after midnight into the new day only', () => {
    const night = new Date(2026, 11, 23, 0, 0, 1).getTime();
    const yesterday = { '2026-12-22': { '23': { u: 900, s: 0 } } };
    const { state } = reduceTick(initialState(persisted({ stats: yesterday }), night), tick(night));
    const snap = buildSnapshot(state, night);
    expect(snap.uprightTodaySec).toBe(1.5);
    expect(snap.todayHours.every((h) => h.uprightSec === 0 && h.slouchSec === 0)).toBe(true);
  });

  it('changes only lastTickAt on a stale frame', () => {
    const { state } = run(initialState(persisted(), NOON), slouch(NOON, 2));
    const r = reduceTick(state, tick(NOON + 3000, { fresh: false, metrics: null }));
    expect(r.fire).toBeNull();
    expect(r.state).toEqual({ ...state, lastTickAt: NOON + 3000 });
  });

  it('resumes when the pause expires on a stale tick', () => {
    const s = initialState(persisted({ pausedUntil: NOON + 1000 }), NOON);
    const { state } = reduceTick(s, tick(NOON + 1500, { fresh: false, metrics: null }));
    expect(state.session.pausedUntil).toBeNull();
    expect(mode(state, NOON + 1500)).toBe('monitoring');
  });

  it('does not go away instantly on a noFaceSince from before the pause', () => {
    let s = initialState(persisted(), NOON);
    s = reduceTick(s, tick(NOON, { metrics: null })).state;
    s = { ...s, session: reduceSession(s.session, { type: 'pause', now: NOON }) };
    s = reduceTick(s, tick(NOON + 1500, { fresh: false, metrics: null })).state;
    s = { ...s, lastTickAt: NOON + 3_599_000 };
    const resumed = NOON + 3_600_500;
    s = reduceTick(s, tick(resumed, { metrics: null })).state;
    expect(mode(s, resumed)).toBe('monitoring');
    expect(s.session.noFaceSince).toBe(resumed);
  });

  it('keeps the level and adds no stats while the face is missing', () => {
    const { state } = run(initialState(persisted(), NOON), slouch(NOON, 3));
    const r = reduceTick(state, tick(NOON + 4500, { metrics: null }));
    expect(r.state.tracker).toEqual(state.tracker);
    expect(r.state.stats).toBe(state.stats);
  });

  it('never alerts while the face is missing, then repeats once when it returns', () => {
    const start = initialState(persisted({}, { autoPause: false }), NOON);
    const before: AuthorityState = {
      ...start,
      tracker: { level: 'severe', since: NOON, pending: null, streak: 0 },
      alerts: { lastFireAt: NOON - 3_600_000, lastLevel: 'severe' },
    };
    const away = Array.from({ length: 400 }, (_, i) => tick(NOON + i * 1500, { metrics: null })); // 10 min
    const gone = run(before, away);
    expect(gone.fires.every((f) => f === null)).toBe(true);
    expect(gone.state.alerts).toEqual(before.alerts);
    expect(gone.state.tracker.level).toBe('severe');

    const back = Array.from({ length: 4 }, (_, i) =>
      tick(NOON + 600_000 + i * 1500, { metrics: { ...UPRIGHT, pitchDeg: 25 } }));
    expect(run(gone.state, back).fires).toEqual(['severe', null, null, null]);
  });

  it('resets the level when monitoring is left', () => {
    let { state } = run(initialState(persisted(), NOON), slouch(NOON, 3));
    for (let i = 3; i < 11; i++) state = reduceTick(state, tick(NOON + i * 1500, { metrics: null })).state;
    expect(mode(state, NOON + 15_000)).toBe('away');
    expect(state.tracker.level).toBe('good');
    expect(state.alerts.lastLevel).toBe('good');
  });
});
