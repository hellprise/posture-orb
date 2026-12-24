// Mock popover data for tests and the preview page.
import { DEFAULT_SETTINGS } from '../contracts';
import type { PopoverActions, PopoverState } from '../ui/popover/model';

export type DeepPartial<T> = T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;

/** Upright and slouching pixels of the design's 48px chart, hours 09–20. */
const DAY = [[38, 6], [40, 4], [30, 12], [20, 8], [39, 5], [26, 14], [34, 9], [40, 3], [32, 11], [38, 6], [28, 10], [12, 4]];

const BASE: PopoverState = {
  view: 'main',
  now: new Date(2026, 11, 7, 20, 20).getTime(),
  platform: 'macos',
  snapshot: {
    mode: 'monitoring',
    level: 'good',
    levelSince: 0,
    tiltDeg: 3.2,
    pausedUntil: null,
    settings: DEFAULT_SETTINGS,
    todayHours: DAY.map(([up, slouch], i) => ({ hour: 9 + i, uprightSec: up * 75, slouchSec: slouch * 75 })),
    uprightTodaySec: 6 * 3600 + 42 * 60,
  },
  cameras: [
    { deviceId: 'facetime', label: 'FaceTime HD Camera' },
    { deviceId: 'studio', label: 'Studio Display Camera' },
    { deviceId: 'brio', label: 'Logitech Brio' },
  ],
  activeCamera: null,
  launchAtLogin: false,
  calibration: { phase: 'saved', secondsLeft: 0 },
  stretch: null,
  canStretch: true,
  readout: null,
};

/** Objects merge key by key; arrays and scalars replace. */
function merge<T>(base: T, over: DeepPartial<T> | undefined): T {
  if (over === undefined) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base) || over === null) return over as T;
  const out = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(over as Record<string, unknown>)) {
    out[key] = merge(out[key], value as DeepPartial<unknown>);
  }
  return out as T;
}

export const mockState = (over?: DeepPartial<PopoverState>): PopoverState => merge<PopoverState>(BASE, over);

const noop = () => {};

export const mockActions: PopoverActions = {
  openView: noop,
  togglePause: noop,
  patchSettings: noop,
  redoCalibration: noop,
  setLaunchAtLogin: noop,
  openCameraSettings: noop,
  quit: noop,
  attachPreview: noop,
};
