import type { HeadMetrics, PoseConvention } from './types';

export interface Landmark { x: number; y: number; z: number }
export interface MatrixLike { rows: number; columns: number; data: ArrayLike<number> }

export const NOSE_BRIDGE = 168, IRIS_A = 468, IRIS_B = 473;

const RAD2DEG = 180 / Math.PI;

export function eulerFromMatrix(
  m: MatrixLike,
  layout: PoseConvention['layout'],
): { pitchDeg: number; yawDeg: number; rollDeg: number } {
  const at = (r: number, c: number) => m.data[layout === 'row-major' ? r * 4 + c : c * 4 + r];
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let c = 0; c < 3; c++) {
    const len = Math.hypot(at(0, c), at(1, c), at(2, c)) || 1;
    for (let r = 0; r < 3; r++) R[r][c] = at(r, c) / len;
  }
  const pitch = Math.atan2(R[2][1], R[2][2]);
  const yaw = Math.asin(Math.min(1, Math.max(-1, -R[2][0])));
  const roll = Math.atan2(R[1][0], R[0][0]);
  return { pitchDeg: pitch * RAD2DEG, yawDeg: yaw * RAD2DEG, rollDeg: roll * RAD2DEG };
}

export function computeMetrics(
  landmarks: Landmark[] | undefined,
  matrix: MatrixLike | undefined,
  frame: { width: number; height: number },
  conv: PoseConvention,
): HeadMetrics | null {
  if (!landmarks || landmarks.length < 478 || !matrix) return null;
  const e = eulerFromMatrix(matrix, conv.layout);
  const a = landmarks[IRIS_A];
  const b = landmarks[IRIS_B];
  const ipd = Math.hypot((a.x - b.x) * frame.width, (a.y - b.y) * frame.height) / frame.width;
  return {
    pitchDeg: e.pitchDeg * conv.pitchSign,
    yawDeg: e.yawDeg,
    rollDeg: e.rollDeg * conv.rollSign,
    noseY: landmarks[NOSE_BRIDGE].y,
    ipd,
  };
}
