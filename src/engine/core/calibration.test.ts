import { describe, expect, it } from 'vitest';
import { summarizeCalibration, median } from './calibration';
import type { HeadMetrics } from './types';

const m = (pitchDeg: number): HeadMetrics => ({ pitchDeg, yawDeg: 0, rollDeg: 2, noseY: 0.5, ipd: 0.1 });

describe('calibration', () => {
  it('median handles odd and even counts', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('computes baseline from 20 full samples', () => {
    const samples = Array.from({ length: 20 }, (_, i) => m(i + 1));
    const r = summarizeCalibration(samples, 'cam-1', 1234);
    expect(r).toEqual({
      ok: true,
      baseline: { pitchDeg: 10.5, rollDeg: 2, noseY: 0.5, ipd: 0.1, cameraId: 'cam-1', at: 1234 },
    });
  });

  it('reports no-face when face ratio is 75%', () => {
    const samples: (HeadMetrics | null)[] = Array.from({ length: 20 }, (_, i) => (i < 5 ? null : m(10)));
    expect(summarizeCalibration(samples, 'c', 0)).toEqual({ ok: false, reason: 'no-face' });
  });

  it('reports too-few-samples for 8 samples', () => {
    const samples = Array.from({ length: 8 }, () => m(10));
    expect(summarizeCalibration(samples, 'c', 0)).toEqual({ ok: false, reason: 'too-few-samples' });
  });
});
