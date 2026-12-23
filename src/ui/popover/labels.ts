// PURE: no Tauri, React or DOM imports.
import type { Mode } from '../../engine/core/types';

const PILL: Record<Mode, string> = {
  monitoring: 'Monitoring · 1.5s interval',
  paused: 'Paused',
  calibrating: 'Calibrating…',
  stretching: 'Neck stretch',
  away: 'Away',
  call: 'On a call',
  'no-camera': 'Camera off',
  'needs-calibration': 'Setup needed',
};

export const pillText = (mode: Mode): string => PILL[mode];
