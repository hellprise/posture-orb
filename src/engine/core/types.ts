export type Level = 'good' | 'mild' | 'severe';
export type Sensitivity = 'gentle' | 'balanced' | 'strict';
export type Mode =
  | 'monitoring' | 'paused' | 'away' | 'call'
  | 'calibrating' | 'stretching' | 'no-camera' | 'needs-calibration';
export interface HeadMetrics { pitchDeg: number; yawDeg: number; rollDeg: number; noseY: number; ipd: number }
export interface Baseline { pitchDeg: number; rollDeg: number; noseY: number; ipd: number; cameraId: string; cameraLabel?: string; at: number }
export interface PoseConvention { layout: 'row-major' | 'column-major'; pitchSign: 1 | -1; rollSign: 1 | -1 }
