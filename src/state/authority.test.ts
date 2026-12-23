import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Command, type Settings, type Snapshot } from '../contracts';
import type { Baseline, HeadMetrics } from '../engine/core/types';
import { createAuthority } from './authority';
import { memoryBus, serveAuthority } from './bus';
import { startMirror } from './mirror';
import type { KeyValue, Persisted } from './persistence';

const CAM = { deviceId: 'cam-1', label: 'FaceTime HD' };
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

function fakeKv(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const sets: { key: string; value: unknown }[] = [];
  const kv: KeyValue = {
    get: async (key) => data.get(key),
    set: async (key, value) => {
      data.set(key, value);
      sets.push({ key, value });
    },
    save: async () => {},
  };
  return { kv, data, sets };
}

function setup(p = persisted()) {
  const clock = { now: NOON };
  const app = fakeKv();
  const stats = fakeKv();
  const a = createAuthority({ persisted: p, app: app.kv, stats: stats.kv, now: () => clock.now });
  const tick = (metrics = UPRIGHT) => {
    const fire = a.tick({ now: clock.now, fresh: true, metrics });
    clock.now += 1500;
    return fire;
  };
  return { a, app, stats, clock, tick };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('authority', () => {
  it('applies mic events on transitions only', () => {
    const { a, clock } = setup();
    a.dispatch({ type: 'mic', now: clock.now, busy: true });
    expect(a.mode()).toBe('call');
    a.dispatch({ type: 'mic', now: clock.now, busy: false });
    a.dispatch({ type: 'mic', now: clock.now + 5000, busy: false });
    expect(a.getState().session.micFreeAt).toBe(NOON);
  });

  it('toggles pause, persists it and resets the level', async () => {
    const { a, app, tick } = setup();
    tick(SLOUCHED);
    tick(SLOUCHED);
    tick(SLOUCHED);
    expect(a.snapshot().level).toBe('mild');
    a.togglePause();
    expect(a.mode()).toBe('paused');
    expect(a.snapshot().level).toBe('good');
    await a.flush();
    expect(app.data.get('pausedUntil')).toBe(a.getState().session.pausedUntil);
    a.togglePause();
    expect(a.mode()).toBe('monitoring');
    await a.flush();
    expect(app.data.get('pausedUntil')).toBeNull();
  });

  it('forgets a missing face when pause and resume happen between ticks', () => {
    const { a, clock } = setup();
    a.tick({ now: clock.now, fresh: true, metrics: null });
    a.togglePause();
    a.togglePause();
    expect(a.getState().session.noFaceSince).toBeNull();
  });

  it('asks for calibration on another camera and keeps a baseline matched by label', () => {
    const { a } = setup();
    a.setCamera({ deviceId: 'other', label: 'USB cam' });
    expect(a.mode()).toBe('needs-calibration');
    a.setCamera({ deviceId: 'new-id', label: CAM.label });
    expect(a.mode()).toBe('monitoring');
    expect(a.getState().baseline).toEqual(BASELINE);
  });

  it('stores a new baseline', async () => {
    const { a, app } = setup(persisted({ baseline: null }));
    a.setCamera(CAM);
    a.setBaseline(BASELINE);
    expect(a.mode()).toBe('monitoring');
    await a.flush();
    expect(app.data.get('baseline')).toEqual(BASELINE);
  });

  it('persists patched settings', async () => {
    const { a, app } = setup();
    a.patchSettings({ sound: true, autoPause: false });
    expect(a.getState().session.autoPause).toBe(false);
    await a.flush();
    expect(app.data.get('settings')).toMatchObject({ sound: true, autoPause: false, style: 'orb' });
  });

  it('writes stats at most once per 60 s, and on flush', async () => {
    const { a, stats, tick } = setup();
    for (let i = 0; i < 40; i++) tick(); // 0 .. 58.5 s
    await settle();
    expect(stats.sets).toHaveLength(0);
    for (let i = 0; i < 41; i++) tick(); // up to 120 s
    await settle();
    expect(stats.sets).toHaveLength(2);
    tick();
    await a.flush();
    expect(stats.sets).toHaveLength(3);
    expect(stats.data.get('db')).toBe(a.getState().stats);
  });

  it('prunes old days when it writes stats', async () => {
    const hour = { '9': { u: 3, s: 0 } };
    const { a, stats, tick } = setup(persisted({ stats: { '2026-11-23': hour, '2026-11-24': hour } }));
    tick();
    await a.flush();
    expect(Object.keys(stats.data.get('db') as object)).toEqual(['2026-11-24', '2026-12-23']);
    expect(stats.data.get('db')).toBe(a.getState().stats);
  });

  it('survives a failing store and a throwing subscriber', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = { get: async () => undefined, set: () => Promise.reject(new Error('disk')), save: async () => {} };
    const a = createAuthority({ persisted: persisted(), app: bad, stats: bad, now: () => NOON });
    a.subscribe(() => {
      throw new Error('view');
    });
    expect(() => a.tick({ now: NOON, fresh: true, metrics: UPRIGHT })).not.toThrow();
    a.togglePause();
    await expect(a.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('bus', () => {
  it('sends a late mirror a snapshot after its hello, then every change', async () => {
    const { a } = setup();
    const bus = memoryBus();
    const stop = await serveAuthority(a, bus, () => {});
    await settle();
    const mirror = startMirror(bus);
    expect(mirror.store.getState().snapshot).toBeNull();
    await settle();
    expect(mirror.store.getState().snapshot?.mode).toBe('monitoring');
    a.togglePause();
    await settle();
    expect(mirror.store.getState().snapshot?.mode).toBe('paused');
    mirror.stop();
    stop();
    a.togglePause();
    await settle();
    expect(mirror.store.getState().snapshot?.mode).toBe('paused');
  });

  it('coalesces changes made in one turn and broadcasts every tick', async () => {
    const { a, tick } = setup();
    const bus = memoryBus();
    const seen: Snapshot[] = [];
    await bus.listen<Snapshot>('app://snapshot', (s) => seen.push(s));
    await serveAuthority(a, bus, () => {});
    await settle();
    seen.length = 0;
    a.patchSettings({ glow: false });
    a.patchSettings({ sound: true });
    await settle();
    expect(seen).toHaveLength(1);
    tick();
    await settle();
    expect(seen).toHaveLength(2);
  });

  it('passes a command to onCommand', async () => {
    const { a } = setup();
    const bus = memoryBus();
    const got: Command[] = [];
    await serveAuthority(a, bus, (c) => got.push(c));
    await bus.emit('app://command', { type: 'togglePause' });
    expect(got).toEqual([{ type: 'togglePause' }]);
  });
});
