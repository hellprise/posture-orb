import type { Baseline, HeadMetrics } from './types';

export type StretchStepId = 'left' | 'right' | 'tuck';

export const STRETCH_STEPS: readonly { id: StretchStepId; title: string }[] = [
  { id: 'left', title: 'Tilt head left' },
  { id: 'right', title: 'Tilt head right' },
  { id: 'tuck', title: 'Chin tuck' },
];

export const STEP_SEC = 15;
export const ROLL_TARGET_DEG = 18;
export const TUCK_IPD_RATIO = 0.96;
export const TUCK_PITCH_TOL_DEG = 8;

const TOTAL_SEC = STEP_SEC * STRETCH_STEPS.length;

export function stretchPhase(elapsedSec: number): {
  index: 0 | 1 | 2;
  stepId: StretchStepId;
  stepLeftSec: number;
  totalLeftSec: number;
  done: boolean;
} {
  const index = Math.min(2, Math.max(0, Math.floor(elapsedSec / STEP_SEC))) as 0 | 1 | 2;
  return {
    index,
    stepId: STRETCH_STEPS[index].id,
    stepLeftSec: Math.max(0, STEP_SEC - (elapsedSec - index * STEP_SEC)),
    totalLeftSec: Math.max(0, TOTAL_SEC - elapsedSec),
    done: elapsedSec >= TOTAL_SEC,
  };
}

export function targetReached(step: StretchStepId, m: HeadMetrics, b: Baseline): boolean {
  const dRoll = m.rollDeg - b.rollDeg;
  if (step === 'left') return dRoll <= -ROLL_TARGET_DEG;
  if (step === 'right') return dRoll >= ROLL_TARGET_DEG;
  return m.ipd / b.ipd <= TUCK_IPD_RATIO && Math.abs(m.pitchDeg - b.pitchDeg) <= TUCK_PITCH_TOL_DEG;
}
