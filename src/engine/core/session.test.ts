import { describe, it, expect } from 'vitest';
import { INITIAL_SESSION, reduceSession, deriveMode, cameraWanted, type SessionState } from './session';
import type { Mode } from './types';

const t0 = 1_000_000;
const base: SessionState = { ...INITIAL_SESSION, hasBaseline: true };

describe('deriveMode', () => {
  it('initial is needs-calibration; with baseline is monitoring', () => {
    expect(deriveMode(INITIAL_SESSION, t0)).toBe('needs-calibration');
    expect(deriveMode(base, t0)).toBe('monitoring');
  });

  it('camera denied while calibrating is no-camera', () => {
    let s = reduceSession(base, { type: 'activity', activity: 'calibrating' });
    s = reduceSession(s, { type: 'camera', status: 'denied' });
    expect(deriveMode(s, t0)).toBe('no-camera');
  });

  it('pause lasts exactly one hour', () => {
    const s = reduceSession(base, { type: 'pause', now: t0 });
    expect(deriveMode(s, t0 + 3_599_999)).toBe('paused');
    expect(deriveMode(s, t0 + 3_600_000)).toBe('monitoring');
  });

  it('clock clears pausedUntil once elapsed', () => {
    const s = reduceSession(base, { type: 'pause', now: t0 });
    expect(reduceSession(s, { type: 'clock', now: t0 + 3_599_999 }).pausedUntil).toBe(t0 + 3_600_000);
    expect(reduceSession(s, { type: 'clock', now: t0 + 36_000_000 }).pausedUntil).toBeNull();
  });

  it('calibrating clears pause', () => {
    let s = reduceSession(base, { type: 'pause', now: t0 });
    s = reduceSession(s, { type: 'activity', activity: 'calibrating' });
    expect(s.pausedUntil).toBeNull();
    expect(deriveMode(s, t0)).toBe('calibrating');
  });

  it('resume clears pause', () => {
    const s = reduceSession(reduceSession(base, { type: 'pause', now: t0 }), { type: 'resume' });
    expect(s.pausedUntil).toBeNull();
  });

  it('no face for 10 s is away; autoPause off stays monitoring', () => {
    const s = reduceSession(base, { type: 'observe', now: t0, face: false });
    expect(deriveMode(s, t0 + 9_999)).toBe('monitoring');
    expect(deriveMode(s, t0 + 10_000)).toBe('away');
    const off = reduceSession(s, { type: 'autoPause', on: false });
    expect(deriveMode(off, t0 + 10_000)).toBe('monitoring');
  });

  it('no face keeps the first timestamp; face resets it', () => {
    let s = reduceSession(base, { type: 'observe', now: t0, face: false });
    s = reduceSession(s, { type: 'observe', now: t0 + 5_000, face: false });
    expect(s.noFaceSince).toBe(t0);
    s = reduceSession(s, { type: 'observe', now: t0 + 6_000, face: true });
    expect(s.noFaceSince).toBeNull();
  });

  it('mic busy is call; resumes 10 s after mic frees', () => {
    let s = reduceSession(base, { type: 'mic', now: t0, busy: true });
    expect(s).toMatchObject({ micBusy: true, micFreeAt: null });
    expect(deriveMode(s, t0 + 999_999)).toBe('call');
    s = reduceSession(s, { type: 'mic', now: t0, busy: false });
    expect(s).toMatchObject({ micBusy: false, micFreeAt: t0 });
    expect(deriveMode(s, t0 + 9_999)).toBe('call');
    expect(deriveMode(s, t0 + 10_000)).toBe('monitoring');
  });

  it('stretching beats paused', () => {
    let s = reduceSession(base, { type: 'pause', now: t0 });
    s = reduceSession(s, { type: 'activity', activity: 'stretching' });
    expect(deriveMode(s, t0)).toBe('stretching');
  });
});

describe('cameraWanted', () => {
  it('matches the mode table', () => {
    const yes: Mode[] = ['monitoring', 'away', 'calibrating', 'stretching'];
    const no: Mode[] = ['paused', 'call', 'no-camera', 'needs-calibration'];
    yes.forEach((m) => expect(cameraWanted(m)).toBe(true));
    no.forEach((m) => expect(cameraWanted(m)).toBe(false));
  });
});

describe('deriveMode with a pause', () => {
  const paused = { ...INITIAL_SESSION, hasBaseline: true, pausedUntil: 100 };
  it.each(['denied', 'missing'] as const)('says paused over a %s camera and over a missing baseline', (camera) => {
    expect(deriveMode({ ...paused, camera }, 0)).toBe('paused');
    expect(deriveMode({ ...paused, camera, hasBaseline: false }, 0)).toBe('paused');
  });
  it('lets the camera speak once the pause is over or a view is open', () => {
    expect(deriveMode({ ...paused, camera: 'missing' }, 100)).toBe('no-camera');
    expect(deriveMode({ ...paused, camera: 'missing', activity: 'stretching' }, 0)).toBe('no-camera');
  });
});
