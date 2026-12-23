import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../contracts';
import type { Baseline } from '../engine/core/types';
import { loadPersisted, type KeyValue } from './persistence';

const BASELINE: Baseline = {
  pitchDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1, cameraId: 'cam-1', cameraLabel: 'FaceTime HD', at: 0,
};
const NOON = new Date(2026, 11, 23, 12, 0, 0).getTime();

function fakeKv(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const kv: KeyValue = {
    get: async (key) => data.get(key),
    set: async (key, value) => {
      data.set(key, value);
    },
    save: async () => {},
  };
  return { kv };
}

const EMPTY = { settings: DEFAULT_SETTINGS, baseline: null, pausedUntil: null, stats: {} };

describe('loadPersisted', () => {
  it('falls back to defaults on garbage in every key', async () => {
    for (const junk of [undefined, null, 'x', 42, [], { a: 1 }]) {
      const app = fakeKv({ settings: junk, baseline: junk, pausedUntil: junk === 42 ? 'soon' : junk });
      expect(await loadPersisted(app.kv, fakeKv({ db: junk }).kv, NOON)).toEqual(EMPTY);
    }
  });

  it('keeps valid values', async () => {
    const app = fakeKv({ settings: { sound: true }, baseline: BASELINE, pausedUntil: NOON + 5000 });
    const db = { '2026-12-23': { '9': { u: 3, s: 1.5 } } };
    expect(await loadPersisted(app.kv, fakeKv({ db }).kv, NOON)).toEqual({
      settings: { ...DEFAULT_SETTINGS, sound: true },
      baseline: BASELINE,
      pausedUntil: NOON + 5000,
      stats: db,
    });
  });

  it('drops an expired pause, old days and broken stats entries', async () => {
    const hour = { '9': { u: 3, s: 0 } };
    const db = {
      '2026-11-23': hour, // 31st day back
      '2026-11-24': hour, // 30th day back
      '2026-12-22': { '9': { u: 'x', s: 1 }, '10': null, '11': { u: 1, s: 0 } },
      '2026-12-23': 7,
    };
    const p = await loadPersisted(fakeKv({ pausedUntil: NOON }).kv, fakeKv({ db }).kv, NOON);
    expect(p.pausedUntil).toBeNull();
    expect(p.stats).toEqual({ '2026-11-24': hour, '2026-12-22': { '11': { u: 1, s: 0 } } });
  });

  it('uses defaults when get rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = { get: () => Promise.reject(new Error('io')), set: async () => {}, save: async () => {} };
    expect(await loadPersisted(bad, bad, NOON)).toEqual(EMPTY);
    warn.mockRestore();
  });
});
