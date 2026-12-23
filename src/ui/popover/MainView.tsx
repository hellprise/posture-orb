import { useId } from 'react';
import type { NotificationStyle, OrbCorner, OrbLook } from '../../contracts';
import { Button } from '../controls/Button';
import { Card } from '../controls/Card';
import { ColorDots } from '../controls/ColorDots';
import { Segmented } from '../controls/Segmented';
import { Switch } from '../controls/Switch';
import { CameraOff } from './CameraOff';
import type { PopoverActions, PopoverState } from './model';
import { UprightChart } from './UprightChart';

const LOOKS: { value: OrbLook; label: string }[] = [
  { value: 'dots', label: 'Particles' },
  { value: 'lines', label: 'Lines' },
  { value: 'liquid', label: 'Liquid' },
  { value: 'wave', label: 'Level' },
  { value: 'blob', label: 'Morph' },
  { value: 'quiet', label: 'Quiet' },
];

const CORNERS: { value: OrbCorner; label: string }[] = [
  { value: 'tl', label: 'Top-Left' },
  { value: 'tc', label: 'Top-Center' },
  { value: 'tr', label: 'Top-Right' },
  { value: 'bl', label: 'Bottom-Left' },
  { value: 'bc', label: 'Bottom-Center' },
  { value: 'br', label: 'Bottom-Right' },
];

const ORB_TOGGLES = [
  { key: 'glow', label: 'Wave Glow' },
  { key: 'vibration', label: 'Micro-Vibration' },
  { key: 'sound', label: 'Ambient Sound' },
] as const;

const MILD_TINTS = [
  { name: 'Amber', hex: '#F59E0B' },
  { name: 'Ochre', hex: '#D2983E' },
  { name: 'Blue', hex: '#0096FF' },
  { name: 'Violet', hex: '#8B5CF6' },
  { name: 'Neutral', hex: '#9C9D98' },
];

const SEVERE_TINTS = [
  { name: 'Crimson', hex: '#EF4444' },
  { name: 'Terracotta', hex: '#CC5C54' },
  { name: 'Pink', hex: '#EC4899' },
  { name: 'Violet', hex: '#8B5CF6' },
  { name: 'Neutral', hex: '#9C9D98' },
];

interface MainViewProps {
  state: PopoverState;
  actions: PopoverActions;
  /** Whether the accordion of the selected style card is open. */
  expanded: boolean;
  onExpandedChange(expanded: boolean): void;
}

export function MainView({ state, actions, expanded, onExpandedChange }: MainViewProps) {
  const { snapshot, platform } = state;
  const { settings } = snapshot;
  const styleHeading = useId();

  const card = (style: NotificationStyle) => ({
    id: style,
    selected: settings.style === style,
    onSelect: () => {
      if (settings.style === style) return onExpandedChange(!expanded);
      actions.patchSettings({ style });
      onExpandedChange(true);
    },
  });

  return (
    <div className="flex animate-view flex-col gap-3.5 motion-reduce:animate-none">
      <div>
        <div className="flex items-center justify-between">
          <Switch className="h-8" label="Pause monitoring" checked={snapshot.mode === 'paused'} onChange={() => actions.togglePause()} />
          <Button size="sm" onClick={() => actions.openView('calibrate')}>
            Recalibrate
          </Button>
        </div>
        <Switch
          className="h-[30px]"
          label="Auto-pause on calls / AFK"
          checked={settings.autoPause}
          onChange={(autoPause) => actions.patchSettings({ autoPause })}
        />
      </div>

      {snapshot.mode === 'no-camera' && <CameraOff compact actions={actions} />}

      <div role="group" aria-labelledby={styleHeading} className="flex flex-col gap-2">
        <h2 id={styleHeading} className="text-[12px] font-medium text-muted">
          Notification Style
        </h2>

        <Card
          {...card('orb')}
          title="Floating Orb"
          description="corner widget"
          expanded={expanded}
          body={
            <div className="flex flex-col gap-2 px-3 pt-0.5 pb-2.5">
              <div className="flex flex-col gap-[5px]">
                <span className="text-[11px] text-muted">Orb look</span>
                <Segmented label="Orb look" options={LOOKS} value={settings.orbLook} onChange={(orbLook) => actions.patchSettings({ orbLook })} />
              </div>
              <div className="flex flex-col gap-[5px]">
                <span className="text-[11px] text-muted">Position</span>
                <Segmented
                  label="Orb position"
                  options={CORNERS}
                  value={settings.orbCorner}
                  onChange={(orbCorner) => actions.patchSettings({ orbCorner })}
                />
              </div>
              <div className="flex flex-col">
                {ORB_TOGGLES.map((t) => (
                  <Switch
                    key={t.key}
                    side="trailing"
                    className="h-7 text-[12.5px]"
                    label={t.label}
                    checked={settings[t.key]}
                    onChange={(on) => actions.patchSettings({ [t.key]: on })}
                  />
                ))}
              </div>
            </div>
          }
        />

        <Card
          {...card('blur')}
          title="Screen Edge Blur"
          description="soft vignette"
          expanded={expanded}
          body={
            <div className="flex flex-col gap-1 px-3 pt-0.5 pb-2.5">
              <div className="flex h-8 items-center justify-between">
                <span className="text-[12.5px]">Mild slouch tint</span>
                <ColorDots
                  label="Mild slouch tint"
                  options={MILD_TINTS}
                  value={settings.blurMild}
                  onChange={(blurMild) => actions.patchSettings({ blurMild })}
                />
              </div>
              <div className="flex h-8 items-center justify-between">
                <span className="text-[12.5px]">Severe slouch tint</span>
                <ColorDots
                  label="Severe slouch tint"
                  options={SEVERE_TINTS}
                  value={settings.blurSevere}
                  onChange={(blurSevere) => actions.patchSettings({ blurSevere })}
                />
              </div>
            </div>
          }
        />

        {platform === 'macos' && <Card {...card('notch')} title="macOS Notch Capsule" description="pill from the notch" />}
        <Card {...card('toast')} title="System Toast" description="native OS banner" />
      </div>

      <UprightChart hours={snapshot.todayHours} uprightTodaySec={snapshot.uprightTodaySec} />

      <Button
        size="lg"
        className="disabled:cursor-default disabled:opacity-50 disabled:hover:bg-button"
        disabled={snapshot.mode === 'needs-calibration' || snapshot.mode === 'no-camera'}
        onClick={() => actions.openView('stretch')}
      >
        45s Guided Neck Stretch
      </Button>
    </div>
  );
}
