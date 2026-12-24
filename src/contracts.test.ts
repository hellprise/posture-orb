import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  EVENTS,
  ORB_WINDOW,
  baselineMatches,
  orbLayout,
  trayStatus,
  parseBaseline,
  parseSettings,
} from './contracts';
import type { Baseline } from './engine/core/types';

const baseline: Baseline = {
  pitchDeg: 5, rollDeg: -1, noseY: 0.5, ipd: 0.2, cameraId: 'cam', cameraLabel: 'FaceTime HD', at: 1700000000000,
};

describe('constants', () => {
  it('has the agreed default settings', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      style: 'orb', orbLook: 'quiet', orbCorner: 'tl', glow: true, vibration: true, sound: false,
      autoPause: true, sensitivity: 'balanced', cameraId: null, cameraLabel: null, blurMild: '#F59E0B', blurSevere: '#EF4444',
      diagnostics: false,
    });
  });

  it('has the agreed event names', () => {
    expect(EVENTS).toEqual({
      snapshot: 'app://snapshot', hello: 'app://hello', command: 'app://command', engineTick: 'engine://tick',
      orbHover: 'orb://hover', micInUse: 'native://mic-in-use', displayChanged: 'display://changed',
      popoverVisibility: 'popover://visibility',
    });
  });

  it('shows a level in the tray only while monitoring', () => {
    expect(trayStatus('monitoring', 'severe')).toBe('severe');
    expect(trayStatus('monitoring', 'good')).toBe('good');
    for (const mode of ['paused', 'away', 'call', 'calibrating', 'stretching', 'no-camera', 'needs-calibration'] as const) {
      expect(trayStatus(mode, 'mild')).toBe('idle');
    }
  });

  it('has the agreed orb window metrics', () => {
    expect(ORB_WINDOW).toEqual({ width: 300, height: 200, orbDiameter: 72, margin: 24 });
  });
});

describe('parseSettings', () => {
  it('keeps diagnostics off unless it is a boolean true', () => {
    expect(parseSettings({ diagnostics: true }).diagnostics).toBe(true);
    expect(parseSettings({ diagnostics: 'yes' }).diagnostics).toBe(false);
  });

  it.each([undefined, null, 'x', []])('returns fresh defaults for %j', (raw) => {
    const parsed = parseSettings(raw);
    expect(parsed).toEqual(DEFAULT_SETTINGS);
    expect(parsed).not.toBe(DEFAULT_SETTINGS);
    expect(parsed).not.toBe(parseSettings(raw));
  });

  it('keeps every valid field', () => {
    const custom = {
      style: 'notch', orbLook: 'liquid', orbCorner: 'bc', glow: false, vibration: false, sound: true,
      autoPause: false, sensitivity: 'strict', cameraId: 'abc', cameraLabel: 'Brio', blurMild: '#00ff00', blurSevere: '#0000FF',
      diagnostics: true,
    };
    expect(parseSettings(custom)).toEqual(custom);
  });

  it('replaces only the bad fields', () => {
    const parsed = parseSettings({ ...DEFAULT_SETTINGS, style: 'laser', orbCorner: 'br', glow: 'yes' });
    expect(parsed).toEqual({ ...DEFAULT_SETTINGS, orbCorner: 'br' });
  });

  it('rejects names inherited from Object.prototype', () => {
    expect(parseSettings({ style: 'toString', sensitivity: 'constructor' })).toEqual(DEFAULT_SETTINGS);
  });

  it.each(['red', '#fff', '#12345G', '#1234567', 7])('rejects the tint colour %j', (colour) => {
    const parsed = parseSettings({ blurMild: colour, blurSevere: colour });
    expect(parsed.blurMild).toBe('#F59E0B');
    expect(parsed.blurSevere).toBe('#EF4444');
  });

  it('drops unknown keys', () => {
    expect(parseSettings({ extra: 1 })).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps a non-empty cameraLabel only next to a chosen camera', () => {
    expect(parseSettings({ cameraId: 'usb-1', cameraLabel: 'Brio' }).cameraLabel).toBe('Brio');
    expect(parseSettings({ cameraId: 'usb-1', cameraLabel: '' }).cameraLabel).toBeNull();
    expect(parseSettings({ cameraId: 'usb-1', cameraLabel: 7 }).cameraLabel).toBeNull();
    expect(parseSettings({ cameraLabel: 'Brio' }).cameraLabel).toBeNull();
    expect(parseSettings({ cameraId: '', cameraLabel: 'Brio' }).cameraLabel).toBeNull();
  });

  it('turns an empty cameraId into null and keeps a non-empty one', () => {
    expect(parseSettings({ cameraId: '' }).cameraId).toBeNull();
    expect(parseSettings({ cameraId: 'usb-1' }).cameraId).toBe('usb-1');
  });
});

describe('parseBaseline', () => {
  it('round-trips a valid baseline', () => {
    expect(parseBaseline(JSON.parse(JSON.stringify(baseline)))).toEqual(baseline);
  });

  it.each([undefined, null, 'x', []])('returns null for %j', (raw) => {
    expect(parseBaseline(raw)).toBeNull();
  });

  describe.each(['pitchDeg', 'rollDeg', 'noseY', 'ipd'] as const)('%s', (key) => {
    it.each([undefined, NaN, Infinity, -Infinity, '1'])('rejects %s', (bad) => {
      expect(parseBaseline({ ...baseline, [key]: bad })).toBeNull();
    });
  });

  it('rejects an ipd of 0.01 or less', () => {
    expect(parseBaseline({ ...baseline, ipd: 0.01 })).toBeNull();
    expect(parseBaseline({ ...baseline, ipd: 0.011 })).not.toBeNull();
  });

  it('rejects a cameraId that is not a string', () => {
    expect(parseBaseline({ ...baseline, cameraId: 3 })).toBeNull();
    expect(parseBaseline({ ...baseline, cameraId: undefined })).toBeNull();
  });

  it('keeps cameraLabel only when it is a string', () => {
    expect(parseBaseline({ ...baseline, cameraLabel: 3 })).not.toHaveProperty('cameraLabel');
  });

  it.each([undefined, NaN, Infinity, 'now'])('falls back to at = 0 for %s', (at) => {
    expect(parseBaseline({ ...baseline, at })).toEqual({ ...baseline, at: 0 });
  });
});

describe('baselineMatches', () => {
  it('matches the same device id', () => {
    expect(baselineMatches(baseline, { deviceId: 'cam', label: 'other' })).toBe(true);
  });

  it('matches a new id with the same non-empty label', () => {
    expect(baselineMatches(baseline, { deviceId: 'new', label: 'FaceTime HD' })).toBe(true);
  });

  it.each(['', undefined])('does not match on a stored label of %j', (cameraLabel) => {
    expect(baselineMatches({ ...baseline, cameraLabel }, { deviceId: 'new', label: '' })).toBe(false);
  });

  it('does not match two empty camera ids', () => {
    expect(baselineMatches({ ...baseline, cameraId: '' }, { deviceId: '', label: 'USB Cam' })).toBe(false);
  });

  it('does not match a different id and label', () => {
    expect(baselineMatches(baseline, { deviceId: 'new', label: 'USB Cam' })).toBe(false);
  });
});

describe('orbLayout', () => {
  it.each(['tl', 'bl', 'tc', 'bc'] as const)('puts the strip to the right for %s', (c) => {
    expect(orbLayout(c)).toEqual({ cx: 100, cy: 100, strip: { x: 136, y: 82, w: 92, h: 36 } });
  });

  it.each(['tr', 'br'] as const)('puts the strip to the left for %s', (c) => {
    expect(orbLayout(c)).toEqual({ cx: 200, cy: 100, strip: { x: 72, y: 82, w: 92, h: 36 } });
  });
});
