import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings, type Snapshot } from '../contracts';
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
