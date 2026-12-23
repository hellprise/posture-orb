import type { Settings, Snapshot } from '../contracts';
import { initTracker } from '../engine/core/classifier';
import { deriveMode, type SessionEvent, type SessionState } from '../engine/core/session';
import { pruneOld } from '../engine/core/stats';
import type { Baseline, Mode } from '../engine/core/types';
import type { KeyValue, Persisted } from './persistence';
import {
  applyEvent, buildSnapshot, hasBaselineFor, initialState, reduceTick, type AuthorityState, type TickInput,
} from './reducer';

const STATS_WRITE_MS = 60_000;

export interface Authority {
  getState(): AuthorityState;
  mode(): Mode;
  snapshot(): Snapshot;
  subscribe(fn: () => void): () => void;
  tick(t: TickInput): 'mild' | 'severe' | null;
  dispatch(e: SessionEvent): void;
  patchSettings(p: Partial<Settings>): void;
  setBaseline(b: Baseline): void;
  setCamera(cam: { deviceId: string; label: string }): void;
  togglePause(): void;
  flush(): Promise<void>;
}

const sameSession = (a: SessionState, b: SessionState): boolean =>
  (Object.keys(a) as (keyof SessionState)[]).every((k) => a[k] === b[k]);

export function createAuthority(d: { persisted: Persisted; app: KeyValue; stats: KeyValue; now: () => number }): Authority {
  let state = initialState(d.persisted, d.now());
  let savedPausedUntil = d.persisted.pausedUntil;
  let savedStats = state.stats;
  let lastStatsWrite = d.now();
  let writes: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  // One chain keeps writes in order; a failed write is logged and never reaches the caller.
  const write = (kv: KeyValue, key: string, value: unknown, onError?: () => void) => {
    writes = writes
      .then(async () => {
        await kv.set(key, value);
        await kv.save();
      })
      .catch((e: unknown) => {
        console.warn(`could not save "${key}"`, e);
        onError?.();
      });
  };

  const writeStats = (now: number) => {
    if (state.stats === savedStats) return;
    const stats = pruneOld(state.stats, now);
    state = { ...state, stats };
    savedStats = stats;
    lastStatsWrite = now;
    write(d.stats, 'db', stats, () => {
      savedStats = {}; // still dirty
    });
  };

  const changed = () => {
    const { pausedUntil } = state.session;
    if (pausedUntil !== savedPausedUntil) {
      savedPausedUntil = pausedUntil;
      write(d.app, 'pausedUntil', pausedUntil);
    }
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch (e) {
        console.warn('authority subscriber failed', e);
      }
    }
  };

  const dispatch = (e: SessionEvent) => {
    // A repeated "mic free" would push the end of the call further away.
    if (e.type === 'mic' && e.busy === state.session.micBusy) return;
    const next = applyEvent(state, e, d.now());
    if (sameSession(state.session, next.session)) return;
    state = next;
    changed();
  };

  return {
    getState: () => state,
    mode: () => deriveMode(state.session, d.now()),
    snapshot: () => buildSnapshot(state, d.now()),
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    tick(t) {
      const result = reduceTick(state, t);
      state = result.state;
      if (Math.abs(t.now - lastStatsWrite) >= STATS_WRITE_MS) writeStats(t.now);
      changed();
      return result.fire;
    },
    dispatch,
    patchSettings(p) {
      const settings = { ...state.settings, ...p };
      state = applyEvent({ ...state, settings }, { type: 'autoPause', on: settings.autoPause }, d.now());
      write(d.app, 'settings', settings);
      changed();
    },
    setBaseline(baseline) {
      const now = d.now();
      const has = hasBaselineFor(baseline, state.camera);
      state = applyEvent({ ...state, baseline, tracker: initTracker(now), tiltDeg: 0 }, { type: 'baseline', has }, now);
      write(d.app, 'baseline', baseline);
      changed();
    },
    setCamera(camera) {
      const has = hasBaselineFor(state.baseline, camera);
      state = applyEvent({ ...state, camera }, { type: 'baseline', has }, d.now());
      changed();
    },
    togglePause() {
      const now = d.now();
      const { pausedUntil } = state.session;
      dispatch(pausedUntil !== null && pausedUntil > now ? { type: 'resume' } : { type: 'pause', now });
    },
    flush() {
      writeStats(d.now());
      return writes;
    },
  };
}
