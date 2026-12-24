import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../contracts';
import type { Baseline, HeadMetrics } from '../engine/core/types';
import { initialState } from '../state/reducer';
import { describeTick } from './diagnostics';

const BASELINE: Baseline = { pitchDeg: 2, rollDeg: 2, noseY: 0.5, ipd: 0.1, cameraId: 'cam-1', at: 0 };
const FACE: HeadMetrics = { pitchDeg: 5.2, yawDeg: 1.23456, rollDeg: 1, noseY: 0.51, ipd: 0.102 };
const state = (baseline: Baseline | null = BASELINE) =>
  initialState({ settings: DEFAULT_SETTINGS, baseline, pausedUntil: null, stats: {} }, 1000);

describe('describeTick', () => {
  it('logs every field, rounded to 3 decimals, and reads out the deltas', () => {
    const { json, readout } = describeTick({ now: 1500, fresh: true, metrics: FACE }, state(), 'monitoring');
    expect(JSON.parse(json)).toEqual({
      t: 1500, mode: 'monitoring', fresh: true, level: 'good', score: 0.267, pitch: 5.2, yaw: 1.235, roll: 1,
      noseY: 0.51, ipd: 0.102, dPitch: 3.2,
    });
    expect(json).not.toContain('\n');
    expect(readout).toBe('pitch +3.2° · roll -1.0° · sink +0.010 · lean +2% · score 0.27');
  });

  it('writes a value that rounds to zero with a plus', () => {
    const metrics = { ...FACE, pitchDeg: 1.99, rollDeg: 2, noseY: 0.4999, ipd: 0.0999 };
    const { readout } = describeTick({ now: 0, fresh: true, metrics }, state(), 'monitoring');
    expect(readout).toBe('pitch +0.0° · roll +0.0° · sink +0.000 · lean +0% · score 0.00');
  });

  it.each([
    [true, 'no face'],
    [false, 'no picture'],
  ])('has null metrics without a face (fresh %s)', (fresh, text) => {
    const { json, readout } = describeTick({ now: 0, fresh, metrics: null }, state(), 'away');
    expect(JSON.parse(json)).toEqual({
      t: 0, mode: 'away', fresh, level: 'good', score: null, pitch: null, yaw: null, roll: null, noseY: null,
      ipd: null, dPitch: null,
    });
    expect(readout).toBe(text);
  });

  it('shows the raw angles without a baseline', () => {
    const { json, readout } = describeTick({ now: 0, fresh: true, metrics: FACE }, state(null), 'needs-calibration');
    expect(JSON.parse(json)).toMatchObject({ score: null, dPitch: null, pitch: 5.2 });
    expect(readout).toBe('pitch +5.2° · roll +1.0°');
  });
});
