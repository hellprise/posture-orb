import { describe, expect, it } from 'vitest';
import {
  initTracker, levelForScore, slouchScore, stepTracker, tiltDeg,
  type LevelTracker,
} from './classifier';
import type { Baseline, HeadMetrics, Level } from './types';

const base: HeadMetrics = { pitchDeg: 5, yawDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.2 };
const baseline: Baseline = { pitchDeg: 5, rollDeg: 0, noseY: 0.5, ipd: 0.2, cameraId: 'cam', at: 0 };
const m = (o: Partial<HeadMetrics>): HeadMetrics => ({ ...base, ...o });

describe('slouchScore', () => {
  it('is 0 and good at baseline', () => {
    const s = slouchScore(base, baseline, 'balanced');
    expect(s).toBe(0);
    expect(levelForScore(s)).toBe('good');
  });
  it('scores pitch deltas on balanced', () => {
    const mild = slouchScore(m({ pitchDeg: 17 }), baseline, 'balanced');
    expect(mild).toBeCloseTo(1);
    expect(levelForScore(mild)).toBe('mild');
    const severe = slouchScore(m({ pitchDeg: 26.6 }), baseline, 'balanced');
    expect(severe).toBeCloseTo(1.8);
    expect(levelForScore(severe)).toBe('severe');
  });
  it('applies sensitivity scale', () => {
    const gentle = slouchScore(m({ pitchDeg: 17 }), baseline, 'gentle');
    expect(gentle).toBeCloseTo(0.769, 3);
    expect(levelForScore(gentle)).toBe('good');
    const strict = slouchScore(m({ pitchDeg: 14 }), baseline, 'strict');
    expect(strict).toBeCloseTo(1);
    expect(levelForScore(strict)).toBe('mild');
  });
  it('scores noseY and ipd', () => {
    expect(slouchScore(m({ noseY: 0.58 }), baseline, 'balanced')).toBeCloseTo(1);
    expect(slouchScore(m({ ipd: 0.23 }), baseline, 'balanced')).toBeCloseTo(1);
  });
  it('clamps negative terms to 0', () => {
    expect(slouchScore(m({ pitchDeg: -5, ipd: 0.15 }), baseline, 'balanced')).toBe(0);
  });
  it('takes the max term', () => {
    expect(slouchScore(m({ pitchDeg: 11, ipd: 0.26 }), baseline, 'balanced')).toBeCloseTo(2);
  });
  it('treats non-finite terms as 0', () => {
    const s = slouchScore(base, { ...baseline, ipd: 0 }, 'balanced');
    expect(Number.isFinite(s)).toBe(true);
    expect(s).toBe(0);
  });
});

describe('tiltDeg', () => {
  it('rounds to 1 decimal', () => {
    expect(tiltDeg(m({ pitchDeg: 18.64 }), baseline)).toBe(13.6);
  });
  it('is 0 when head up', () => {
    expect(tiltDeg(m({ pitchDeg: -3 }), baseline)).toBe(0);
  });
});

describe('stepTracker', () => {
  const run = (start: LevelTracker, raws: Level[], t0 = 1): LevelTracker =>
    raws.reduce((t, r, i) => stepTracker(t, r, t0 + i), start);

  it('init', () => {
    expect(initTracker(7)).toEqual({ level: 'good', since: 7, pending: null, streak: 0 });
  });
  it('switches to worse after 3 ticks with since = third tick', () => {
    const t2 = run(initTracker(0), ['mild', 'mild']);
    expect(t2.level).toBe('good');
    const t3 = stepTracker(t2, 'mild', 3);
    expect(t3.level).toBe('mild');
    expect(t3.since).toBe(3);
  });
  it('improves after 2 ticks only', () => {
    const mild = run(initTracker(0), ['mild', 'mild', 'mild']);
    expect(run(mild, ['good']).level).toBe('mild');
    expect(run(mild, ['good', 'good']).level).toBe('good');
  });
  it('resets the streak on interruption', () => {
    expect(run(initTracker(0), ['mild', 'mild', 'good', 'mild']).level).toBe('good');
  });
  it('counts every worse reading and takes the mildest of them', () => {
    const t = initTracker(0);
    expect(run(t, ['mild', 'severe']).level).toBe('good');
    expect(run(t, ['mild', 'severe', 'mild']).level).toBe('mild');
    expect(run(t, ['severe', 'mild', 'severe']).level).toBe('mild');
    expect(run(t, ['mild', 'severe', 'severe']).level).toBe('mild');
    expect(run(t, ['mild', 'severe', 'severe', 'severe', 'severe', 'severe']).level).toBe('severe');
  });
  it('counts every better reading and takes the worst of them', () => {
    const sev = run(initTracker(0), ['severe', 'severe', 'severe']);
    expect(run(sev, ['good', 'mild']).level).toBe('mild');
    expect(run(sev, ['mild', 'good']).level).toBe('mild');
    expect(run(sev, ['good', 'good']).level).toBe('good');
  });
  it('starts over when the readings turn the other way', () => {
    const mild = run(initTracker(0), ['mild', 'mild', 'mild']);
    expect(run(mild, ['severe', 'severe', 'good']).level).toBe('mild');
    expect(run(mild, ['severe', 'severe', 'good', 'severe']).level).toBe('mild');
    expect(run(mild, ['good', 'severe', 'good']).level).toBe('mild');
  });
  it('improves from severe to mild after 2 ticks', () => {
    const sev = run(initTracker(0), ['severe', 'severe', 'severe']);
    expect(sev.level).toBe('severe');
    expect(run(sev, ['mild', 'mild']).level).toBe('mild');
  });
});
