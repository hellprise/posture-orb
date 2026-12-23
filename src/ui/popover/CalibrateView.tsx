import { useState } from 'react';
import type { Sensitivity } from '../../engine/core/types';
import { Button } from '../controls/Button';
import { Segmented } from '../controls/Segmented';
import { Select } from '../controls/Select';
import { Switch } from '../controls/Switch';
import { CameraOff } from './CameraOff';
import type { CalibrationUi, PopoverActions, PopoverState } from './model';

const SENSITIVITIES: { value: Sensitivity; label: string }[] = [
  { value: 'gentle', label: 'Gentle' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'strict', label: 'Strict' },
];

function phaseText({ phase, secondsLeft }: CalibrationUi): string {
  if (phase === 'opening') return 'Starting camera…';
  if (phase === 'capturing') return `Sit upright · ${secondsLeft}`;
  if (phase === 'saved') return 'Neutral posture saved';
  return 'Could not see your face. Try again.';
}

function Preview({ state, actions }: { state: PopoverState; actions: PopoverActions }) {
  const { calibration } = state;
  const saved = calibration.phase === 'saved';
  const busy = calibration.phase === 'opening' || calibration.phase === 'capturing';
  // The first function is kept: a new identity would make React detach and re-attach the video on every render.
  const [attachPreview] = useState(() => actions.attachPreview);

  return (
    <div className="relative h-[176px] overflow-hidden rounded-[10px] border border-raised bg-sunken">
      {/* The engine puts its <video> in here; React must render no children into it. */}
      <div
        ref={attachPreview}
        data-preview
        className="absolute inset-0 [&>video]:size-full [&>video]:-scale-x-100 [&>video]:object-cover"
      />
      <svg viewBox="0 0 346 176" role="img" aria-label="Webcam preview with a face guide" className="absolute inset-0 size-full">
        <ellipse
          cx="173"
          cy="78"
          rx="44"
          ry="55"
          fill="none"
          strokeWidth="1.5"
          strokeDasharray={saved ? undefined : '4 5'}
          className={`transition-[stroke] duration-[400ms] ${saved ? 'stroke-accent' : 'stroke-fg'}`}
        />
      </svg>
      <span className="absolute top-2.5 left-2.5 flex items-center gap-1.5 rounded-full bg-[rgba(9,11,15,.6)] px-2 py-0.5 text-[11px] text-muted">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-severe" />
        LIVE
      </span>
      <Button
        size="sm"
        className="absolute top-2 right-2 disabled:cursor-default disabled:opacity-50 disabled:hover:bg-button"
        disabled={busy}
        onClick={() => actions.redoCalibration()}
      >
        Redo
      </Button>
      <div className="absolute inset-x-0 bottom-2.5 flex justify-center">
        <span
          role="status"
          className={`flex h-[26px] items-center gap-[7px] rounded-full border border-line-strong bg-sunken/[.88] px-3 font-num text-[12px] whitespace-nowrap tabular-nums transition-colors duration-[400ms] ${
            saved ? 'text-accent' : 'text-fg'
          }`}
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`flex-none transition-opacity duration-300 ${saved ? 'opacity-100' : 'opacity-0'}`}
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          {phaseText(calibration)}
        </span>
      </div>
    </div>
  );
}

/** By id first, then by label: ids can change between runs. */
const findCamera = (cameras: PopoverState['cameras'], id: string | null, label: string | null) =>
  cameras.find((c) => c.deviceId === id) ?? (label ? cameras.find((c) => c.label === label) : undefined);

export function CalibrateView({ state, actions }: { state: PopoverState; actions: PopoverActions }) {
  const { settings } = state.snapshot;
  const { activeCamera } = state;
  const cameras = state.cameras.map((c, i) => ({ value: c.deviceId, label: c.label || `Camera ${i + 1}` }));
  const shown =
    (activeCamera && findCamera(state.cameras, activeCamera.deviceId, activeCamera.label)) ??
    findCamera(state.cameras, settings.cameraId, settings.cameraLabel);
  // With nothing to show, a real option would claim a camera and swallow the click that picks it.
  const placeholder = { value: '', label: cameras.length ? 'Select a camera' : 'No camera found' };

  return (
    <div className="flex animate-view flex-col gap-3.5 motion-reduce:animate-none">
      <h2 className="text-[13px] font-semibold">Calibrate neutral posture</h2>

      {state.snapshot.mode === 'no-camera' ? <CameraOff actions={actions} /> : <Preview state={state} actions={actions} />}

      <Select
        label="Camera source"
        options={shown ? cameras : [placeholder, ...cameras]}
        value={shown?.deviceId ?? ''}
        disabled={!cameras.length}
        onChange={(cameraId) => {
          const picked = state.cameras.find((c) => c.deviceId === cameraId);
          if (picked) actions.patchSettings({ cameraId, cameraLabel: picked.label || null });
        }}
      />

      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] font-medium text-muted">Sensitivity</span>
        <Segmented
          label="Sensitivity"
          size="md"
          tone="sunken"
          options={SENSITIVITIES}
          value={settings.sensitivity}
          onChange={(sensitivity) => actions.patchSettings({ sensitivity })}
        />
      </div>

      <Switch
        side="trailing"
        className="h-7 text-[12.5px]"
        label="Launch at Login"
        checked={state.launchAtLogin}
        onChange={(on) => actions.setLaunchAtLogin(on)}
      />

      <Button size="lg" onClick={() => actions.openView('main')}>
        Save &amp; Back
      </Button>
    </div>
  );
}
