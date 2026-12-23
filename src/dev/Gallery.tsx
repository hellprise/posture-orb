// Dev-only preview of the popover on mock data: `pnpm dev`, then /preview.html.
import { StrictMode, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type { NotificationStyle } from '../contracts';
import type { Level, Mode } from '../engine/core/types';
import '../index.css';
import { Select } from '../ui/controls/Select';
import type { CalibrationUi, PopoverActions, PopoverState, PopoverView, StretchUi } from '../ui/popover/model';
import { Popover } from '../ui/popover/Popover';
import { mockActions, mockState } from './fixtures';
import { OverlayGallery } from './OverlayGallery';

const VIEWS: PopoverView[] = ['main', 'calibrate', 'stretch'];
const MODES: Mode[] = ['monitoring', 'paused', 'away', 'call', 'calibrating', 'stretching', 'no-camera', 'needs-calibration'];
const LEVELS: Level[] = ['good', 'mild', 'severe'];
const PLATFORMS: PopoverState['platform'][] = ['macos', 'windows'];
const STYLES: NotificationStyle[] = ['orb', 'blur', 'notch', 'toast'];
const PHASES: CalibrationUi['phase'][] = ['opening', 'capturing', 'saved', 'failed'];
const STRETCHES: Record<string, StretchUi | null> = {
  none: null,
  left: { index: 0, stepLeftSec: 13, totalLeftSec: 43, reached: false, rollDeg: -8, tuck: 0 },
  right: { index: 1, stepLeftSec: 9, totalLeftSec: 24, reached: true, rollDeg: 21, tuck: 0 },
  tuck: { index: 2, stepLeftSec: 12, totalLeftSec: 12, reached: false, rollDeg: 0, tuck: 0.6 },
};

function Control<T extends string>(props: { label: string; options: T[]; value: T; onChange(value: T): void }) {
  return (
    <Select
      label={props.label}
      options={props.options.map((o) => ({ value: o, label: o }))}
      value={props.value}
      onChange={(v) => props.onChange(v as T)}
    />
  );
}

export function Gallery() {
  const [state, setState] = useState(() => mockState());
  const { snapshot } = state;
  const patchSnapshot = (p: Partial<PopoverState['snapshot']>) =>
    setState((s) => ({ ...s, snapshot: { ...s.snapshot, ...p } }));

  const actions: PopoverActions = {
    ...mockActions,
    openView: (view) => setState((s) => ({ ...s, view })),
    togglePause: () => patchSnapshot({ mode: snapshot.mode === 'paused' ? 'monitoring' : 'paused' }),
    patchSettings: (p) => patchSnapshot({ settings: { ...snapshot.settings, ...p } }),
    redoCalibration: () => setState((s) => ({ ...s, calibration: { phase: 'capturing', secondsLeft: 3 } })),
    setLaunchAtLogin: (launchAtLogin) => setState((s) => ({ ...s, launchAtLogin })),
  };

  return (
    <div className="flex min-h-screen flex-col items-center gap-4 bg-[#06070A] p-6 text-fg">
      <div className="popover flex flex-wrap justify-center gap-3 font-ui">
        <Control label="View" options={VIEWS} value={state.view} onChange={actions.openView} />
        <Control label="Mode" options={MODES} value={snapshot.mode} onChange={(mode) => patchSnapshot({ mode })} />
        <Control label="Level" options={LEVELS} value={snapshot.level} onChange={(level) => patchSnapshot({ level })} />
        <Control
          label="Platform"
          options={PLATFORMS}
          value={state.platform}
          onChange={(platform) => setState((s) => ({ ...s, platform }))}
        />
        <Control
          label="Style"
          options={STYLES}
          value={snapshot.settings.style}
          onChange={(style) => actions.patchSettings({ style })}
        />
        <Control
          label="Calibration"
          options={PHASES}
          value={state.calibration.phase}
          onChange={(phase) => setState((s) => ({ ...s, calibration: { phase, secondsLeft: phase === 'capturing' ? 2 : 0 } }))}
        />
        <Control
          label="Stretch"
          options={Object.keys(STRETCHES)}
          value={Object.keys(STRETCHES).find((k) => STRETCHES[k]?.index === state.stretch?.index) ?? 'none'}
          onChange={(k) => setState((s) => ({ ...s, stretch: STRETCHES[k] }))}
        />
      </div>
      <Popover state={state} actions={actions} />
      <OverlayGallery
        snapshot={snapshot}
        onCommand={(c) => (c.type === 'togglePause' ? actions.togglePause() : actions.openView('calibrate'))}
      />
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
