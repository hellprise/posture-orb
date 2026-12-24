// The popover window: the composition root of the app. Everything that lives as long as the app is made here, once,
// outside React. The window starts hidden, so nothing here may wait for a paint.
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { isPermissionGranted, requestPermission } from '@tauri-apps/plugin-notification';
import { platform } from '@tauri-apps/plugin-os';
import { Component, StrictMode, useSyncExternalStore, type ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import { createChime } from '../alerts/chime';
import { deliverAlert, tauriToast, type AlertOutputs } from '../alerts/output';
import { EVENTS } from '../contracts';
import { listCameras } from '../engine/runtime/camera';
import { createEngine, type Engine } from '../engine/runtime/engine';
import { createVideoFrameSource } from '../engine/runtime/videoFrameSource';
import type { Native } from '../native';
import { createAuthority } from '../state/authority';
import { serveAuthority, tauriBus } from '../state/bus';
import { loadPersisted, tauriKeyValue } from '../state/persistence';
import { Popover } from '../ui/popover/Popover';
import { frameLoop } from './frameLoop';
import { heightSync } from './heightSync';
import { startHost, type Host } from './host';

async function askToastPermission(): Promise<void> {
  try {
    if (!(await isPermissionGranted())) await requestPermission();
  } catch (e) {
    console.warn('could not ask for the notification permission', e);
  }
}

/** `onHost` hears of the host as soon as there is one, so that a later failure can stop it. */
async function compose(native: Native, onHost: (h: Host) => void): Promise<{ host: Host; engine: Engine }> {
  const now = () => Date.now();
  const bus = tauriBus();
  const app = tauriKeyValue('settings.json');
  const stats = tauriKeyValue('stats.json');
  const persisted = await loadPersisted(app, stats, now());
  const authority = createAuthority({ persisted, app, stats, now });
  const source = createVideoFrameSource();
  const chime = createChime();
  const outputs: AlertOutputs = { chime: chime.play, toast: (c) => void tauriToast(c) };
  const onDeviceChange = (cb: () => void) => {
    navigator.mediaDevices.addEventListener('devicechange', cb);
    return () => navigator.mediaDevices.removeEventListener('devicechange', cb);
  };

  // The engine listens synchronously, the bus does not: one listener, made before the engine, feeds it.
  let tick: (() => void) | null = null;
  await bus.listen(EVENTS.engineTick, () => tick?.());

  let host: Host | null = null;
  const engine = createEngine({
    source,
    authority,
    now,
    onTick(cb) {
      tick = cb;
      return () => {
        tick = null;
      };
    },
    realtime: (cb) => frameLoop(cb, { minMs: 50 }),
    onDeviceChange,
    onFire: (level) => deliverAlert(level, authority.snapshot(), now(), outputs),
    onSample: (s) => host?.sample(s),
  });

  host = await startHost({
    authority,
    engine,
    bus,
    native,
    platform: platform() === 'windows' ? 'windows' : 'macos',
    preview: source.preview,
    cameras: { list: listCameras, onChange: onDeviceChange },
    autostart: { isEnabled, set: (on) => (on ? enable() : disable()) },
    chime: chime.play,
    askToastPermission: () => void askToastPermission(),
    now,
  });
  onHost(host);
  await serveAuthority(authority, bus);
  return { host, engine };
}

function App({ host, onHeight }: { host: Host; onHeight(height: number): void }) {
  const state = useSyncExternalStore(host.subscribe, host.getState);
  return <Popover state={state} actions={host.actions} onHeight={onHeight} />;
}

function Panel({ text }: { text: string }) {
  return (
    <div className="flex w-[380px] rounded-[14px] border border-raised bg-panel p-4 font-ui text-[13px] text-fg">{text}</div>
  );
}

/** A view that throws must not leave an empty window. The engine is outside React and goes on. */
export class ProblemBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('the popover failed', error);
  }

  render() {
    return this.state.failed ? (
      <Panel text="PostureOrb ran into a problem. Quit it from the tray and open it again." />
    ) : (
      this.props.children
    );
  }
}

export async function startPopover(native: Native): Promise<void> {
  const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
  let started: Host | null = null;
  try {
    const { host, engine } = await compose(native, (h) => (started = h));
    const onHeight = heightSync({ apply: native.setPopoverHeight });
    root.render(
      <StrictMode>
        <ProblemBoundary>
          <App host={host} onHeight={onHeight} />
        </ProblemBoundary>
      </StrictMode>,
    );
    engine.start();
  } catch (e) {
    console.error('PostureOrb could not start', e);
    (started as Host | null)?.stop();
    root.render(<Panel text="PostureOrb could not start. Quit it from the tray and open it again." />);
  }
}
