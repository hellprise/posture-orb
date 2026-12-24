// The only thing the popover views know about the app. Types only.
import type { Settings, Snapshot } from '../../contracts';

export type PopoverView = 'main' | 'calibrate' | 'stretch';

export interface CalibrationUi {
  phase: 'opening' | 'capturing' | 'saved' | 'failed';
  secondsLeft: number;
}

export interface StretchUi {
  index: 0 | 1 | 2;
  stepLeftSec: number;
  totalLeftSec: number;
  reached: boolean;
  rollDeg: number;
  tuck: number;
}

export interface PopoverState {
  view: PopoverView;
  now: number;
  snapshot: Snapshot;
  platform: 'macos' | 'windows';
  cameras: { deviceId: string; label: string }[];
  /** The camera in use. */
  activeCamera: { deviceId: string; label: string } | null;
  launchAtLogin: boolean;
  calibration: CalibrationUi;
  stretch: StretchUi | null;
  /** There is a camera and a baseline to measure the stretch against. */
  canStretch: boolean;
  /** Non-null while diagnostics is on. */
  readout: string | null;
}

export interface PopoverActions {
  openView(v: PopoverView): void;
  togglePause(): void;
  patchSettings(p: Partial<Settings>): void;
  redoCalibration(): void;
  setLaunchAtLogin(on: boolean): void;
  openCameraSettings(): void;
  quit(): void;
  /** Must keep a stable identity for the life of the popover: a new one would detach and re-attach the video. */
  attachPreview(el: HTMLDivElement | null): void;
}
