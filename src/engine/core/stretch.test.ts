import { describe, expect, it } from 'vitest';
import { stretchPhase, targetReached, STRETCH_STEPS } from './stretch';
import type { Baseline, HeadMetrics } from './types';

const base = (rollDeg = 0): Baseline => ({ pitchDeg: 0, rollDeg, noseY: 0.5, ipd: 0.1, cameraId: 'c', at: 0 });
const hm = (o: Partial<HeadMetrics>): HeadMetrics => ({ pitchDeg: 0, yawDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1, ...o });

describe('stretchPhase', () => {
  it('steps are defined', () => {
    expect(STRETCH_STEPS.map((s) => s.title)).toEqual(['Tilt head left', 'Tilt head right', 'Chin tuck']);
  });
  it('start', () => {
    expect(stretchPhase(0)).toEqual({ index: 0, stepId: 'left', stepLeftSec: 15, totalLeftSec: 45, done: false });
  });
  it('second step', () => {
    expect(stretchPhase(15)).toMatchObject({ index: 1, stepId: 'right', stepLeftSec: 15, totalLeftSec: 30 });
  });
  it('last step', () => {
    expect(stretchPhase(44.5)).toMatchObject({ index: 2, stepId: 'tuck', stepLeftSec: 0.5, totalLeftSec: 0.5, done: false });
  });
  it('done', () => {
    expect(stretchPhase(45)).toMatchObject({ index: 2, stepLeftSec: 0, totalLeftSec: 0, done: true });
  });
});

describe('targetReached', () => {
  it('left', () => {
    expect(targetReached('left', hm({ rollDeg: -18 }), base())).toBe(true);
    expect(targetReached('left', hm({ rollDeg: -17 }), base())).toBe(false);
    expect(targetReached('left', hm({ rollDeg: -15 }), base(3))).toBe(true);
  });
  it('right', () => {
    expect(targetReached('right', hm({ rollDeg: 18 }), base())).toBe(true);
    expect(targetReached('right', hm({ rollDeg: 17 }), base())).toBe(false);
  });
  it('tuck', () => {
    expect(targetReached('tuck', hm({ ipd: 0.095, pitchDeg: 5 }), base())).toBe(true);
    expect(targetReached('tuck', hm({ ipd: 0.095, pitchDeg: 10 }), base())).toBe(false);
    expect(targetReached('tuck', hm({ ipd: 0.097, pitchDeg: 5 }), base())).toBe(false);
  });
});
