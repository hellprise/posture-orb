import { describe, expect, it } from 'vitest';
import { computeMetrics, eulerFromMatrix, type Landmark, type MatrixLike } from './metrics';
import { DEFAULT_POSE_CONVENTION } from './poseConvention';

function rotation(axis: 'x' | 'y' | 'z', deg: number, layout: 'row-major' | 'column-major', scale = 1): MatrixLike {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const R =
    axis === 'x'
      ? [[1, 0, 0], [0, c, -s], [0, s, c]]
      : axis === 'y'
        ? [[c, 0, s], [0, 1, 0], [-s, 0, c]]
        : [[c, -s, 0], [s, c, 0], [0, 0, 1]];
  const data = new Array<number>(16).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let col = 0; col < 3; col++) {
      data[layout === 'row-major' ? r * 4 + col : col * 4 + r] = R[r][col] * scale;
    }
  }
  data[15] = 1;
  return { rows: 4, columns: 4, data };
}

function points(n: number): Landmark[] {
  return Array.from({ length: n }, () => ({ x: 0.5, y: 0.5, z: 0 }));
}

const frame = { width: 640, height: 480 };

describe('eulerFromMatrix', () => {
  it('identity gives zero angles', () => {
    const e = eulerFromMatrix(rotation('x', 0, 'row-major'), 'row-major');
    expect(e.pitchDeg).toBeCloseTo(0, 9);
    expect(e.yawDeg).toBeCloseTo(0, 9);
    expect(e.rollDeg).toBeCloseTo(0, 9);
  });
  it('pitch from X rotation, both layouts', () => {
    expect(eulerFromMatrix(rotation('x', 20, 'row-major'), 'row-major').pitchDeg).toBeCloseTo(20, 5);
    expect(eulerFromMatrix(rotation('x', 20, 'column-major'), 'column-major').pitchDeg).toBeCloseTo(20, 5);
  });
  it('yaw from Y rotation', () =>
    expect(eulerFromMatrix(rotation('y', 10, 'row-major'), 'row-major').yawDeg).toBeCloseTo(10, 5));
  it('roll from Z rotation', () =>
    expect(eulerFromMatrix(rotation('z', -15, 'row-major'), 'row-major').rollDeg).toBeCloseTo(-15, 5));
  it('ignores uniform scale', () =>
    expect(eulerFromMatrix(rotation('x', 20, 'row-major', 1.7), 'row-major').pitchDeg).toBeCloseTo(20, 5));
});

describe('computeMetrics', () => {
  it('null with fewer than 478 landmarks', () =>
    expect(computeMetrics(points(477), rotation('x', 0, 'column-major'), frame, DEFAULT_POSE_CONVENTION)).toBeNull());
  it('null without a matrix', () =>
    expect(computeMetrics(points(478), undefined, frame, DEFAULT_POSE_CONVENTION)).toBeNull());
  it('noseY is landmark 168 y', () => {
    const lm = points(478);
    lm[168] = { x: 0.5, y: 0.42, z: 0 };
    const m = computeMetrics(lm, rotation('x', 0, 'column-major'), frame, DEFAULT_POSE_CONVENTION);
    expect(m?.noseY).toBeCloseTo(0.42, 9);
  });
  it('ipd horizontal', () => {
    const lm = points(478);
    lm[468] = { x: 0.4, y: 0.5, z: 0 };
    lm[473] = { x: 0.6, y: 0.5, z: 0 };
    const m = computeMetrics(lm, rotation('x', 0, 'column-major'), frame, DEFAULT_POSE_CONVENTION);
    expect(m?.ipd).toBeCloseTo(0.2, 9);
  });
  it('ipd vertical is aspect-corrected', () => {
    const lm = points(478);
    lm[468] = { x: 0.5, y: 0.4, z: 0 };
    lm[473] = { x: 0.5, y: 0.6, z: 0 };
    const m = computeMetrics(lm, rotation('x', 0, 'column-major'), frame, DEFAULT_POSE_CONVENTION);
    expect(m?.ipd).toBeCloseTo(0.15, 9);
  });
  it('signs flip pitch and roll', () => {
    const conv = { layout: 'column-major' as const, pitchSign: -1 as const, rollSign: -1 as const };
    const p = computeMetrics(points(478), rotation('x', 20, 'column-major'), frame, conv);
    const r = computeMetrics(points(478), rotation('z', 10, 'column-major'), frame, conv);
    expect(p?.pitchDeg).toBeCloseTo(-20, 5);
    expect(r?.rollDeg).toBeCloseTo(-10, 5);
  });
});
