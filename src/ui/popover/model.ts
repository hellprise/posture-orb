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
  launchAtLogin: boolean;
  calibration: CalibrationUi;
  stretch: StretchUi | null;
}

export interface PopoverActions {
  openView(v: PopoverView): void;
  togglePause(): void;
  patchSettings(p: Partial<Settings>): void;
  redoCalibration(): void;
  setLaunchAtLogin(on: boolean): void;
  openCameraSettings(): void;
  quit(): void;
  attachPreview(el: HTMLDivElement | null): void;
}
