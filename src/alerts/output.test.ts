import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings, type Snapshot } from '../contracts';
import { buildSnapshot, initialState, reduceTick } from '../state/reducer';
import { deliverAlert } from './output';

const snap = (s: Partial<Settings>): Snapshot => ({
  mode: 'monitoring', level: 'mild', levelSince: 1000, tiltDeg: 13.6, pausedUntil: null,
  settings: { ...DEFAULT_SETTINGS, ...s }, todayHours: [], uprightTodaySec: 0,
});

function deliver(s: Partial<Settings>) {
  const out = { chime: vi.fn(), toast: vi.fn() };
  deliverAlert('mild', snap(s), 66_000, out);
  return out;
}

describe('deliverAlert', () => {
  it('toast style shows only a toast', () => {
    const out = deliver({ style: 'toast', sound: true });
    expect(out.chime).not.toHaveBeenCalled();
    expect(out.toast).toHaveBeenCalledWith({
      title: 'Ease back up',
      body: 'Head tilt 13.6° for 1:05. Roll your shoulders back.',
    });
  });

  it('orb with sound only chimes', () => {
    const out = deliver({ style: 'orb', sound: true });
    expect(out.chime).toHaveBeenCalledWith('mild');
    expect(out.toast).not.toHaveBeenCalled();
  });

  it.each([{ style: 'orb', sound: false }, { style: 'blur', sound: true }, { style: 'notch', sound: true }] as const)(
    '$style with sound $sound does nothing', (s) => {
      const out = deliver(s);
      expect(out.chime).not.toHaveBeenCalled();
      expect(out.toast).not.toHaveBeenCalled();
    });

  it('does not claim a duration on entering a level', () => {
    const now = new Date(2026, 11, 23, 12).getTime();
    let state = initialState({
      settings: { ...DEFAULT_SETTINGS, style: 'toast' },
      baseline: { pitchDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1, cameraId: 'cam-1', at: 0 },
      pausedUntil: null,
      stats: {},
    }, now);
    const out = { chime: vi.fn(), toast: vi.fn() };
    for (let i = 0; i < 3; i++) {
      const at = now + i * 1500;
      const metrics = { pitchDeg: 13.6, yawDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1 };
      const r = reduceTick(state, { now: at, fresh: true, metrics });
      state = r.state;
      if (r.fire) deliverAlert(r.fire, buildSnapshot(state, at), at, out);
    }
    expect(out.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Ease back up',
      body: 'Head tilt 13.6°. Roll your shoulders back.',
    });
  });

  it('never throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const boom = () => {
      throw new Error('boom');
    };
    for (const style of ['orb', 'toast'] as const) {
      expect(() => deliverAlert('mild', snap({ style, sound: true }), 0, { chime: boom, toast: boom })).not.toThrow();
    }
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
