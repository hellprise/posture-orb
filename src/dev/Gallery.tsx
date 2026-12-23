// Dev-only preview of the popover on mock data: `pnpm dev`, then /preview.html.
import { StrictMode, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type { NotificationStyle } from '../contracts';
import type { Level, Mode } from '../engine/core/types';
import '../index.css';
import { Select } from '../ui/controls/Select';
import type { PopoverActions, PopoverState, PopoverView } from '../ui/popover/model';
import { Popover } from '../ui/popover/Popover';
import { mockActions, mockState } from './fixtures';

const VIEWS: PopoverView[] = ['main', 'calibrate', 'stretch'];
const MODES: Mode[] = ['monitoring', 'paused', 'away', 'call', 'calibrating', 'stretching', 'no-camera', 'needs-calibration'];
const LEVELS: Level[] = ['good', 'mild', 'severe'];
const PLATFORMS: PopoverState['platform'][] = ['macos', 'windows'];
const STYLES: NotificationStyle[] = ['orb', 'blur', 'notch', 'toast'];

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
      </div>
      <Popover state={state} actions={actions} />
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
