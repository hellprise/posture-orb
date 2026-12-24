// PURE: no Tauri, React or DOM imports. Connects the authority and the engine to the popover view and to Rust.
import { EVENTS, trayStatus, type Command } from '../contracts';
import type { Engine } from '../engine/runtime/engine';
import type { Native } from '../native';
import type { Authority } from '../state/authority';
import type { Bus } from '../state/bus';
import type { TickInput } from '../state/reducer';
import type { PopoverActions, PopoverState, PopoverView } from '../ui/popover/model';
import { describeTick } from './diagnostics';

const QUIT_FLUSH_MS = 1000;

export interface HostDeps {
  authority: Authority;
  engine: Engine;
  bus: Bus;
  native: Native;
  platform: 'macos' | 'windows';
  preview(): HTMLVideoElement | null;
  cameras: { list(): Promise<{ deviceId: string; label: string }[]>; onChange(cb: () => void): () => void };
  autostart: { isEnabled(): Promise<boolean>; set(on: boolean): Promise<void> };
  chime(level: 'mild' | 'severe'): void;
  askToastPermission(): void;
  now(): number;
}

export interface Host {
  getState(): PopoverState;
  subscribe(fn: () => void): () => void;
  actions: PopoverActions;
  sample(t: TickInput): void;
  stop(): void;
}

export async function startHost(d: HostDeps): Promise<Host> {
  const { authority, engine, native } = d;

  let view: PopoverView = 'main';
  let visible = false;
  let cameras: PopoverState['cameras'] = [];
  let launchAtLogin = false;
  let readout: string | null = null;
  let preview: HTMLDivElement | null = null;
  let openCamera = '';
  let listing = 0;
  let loginChange = 0;
  let visibilityEvents = 0;
  let overlaySent = '';
  let traySent = '';
  let quitting = false;
  let stopped = false;

  let cached: PopoverState | null = null;
  let unpublished = false;
  let depth = 0;
  const listeners = new Set<() => void>();

  function compose(): PopoverState {
    const { settings, session } = authority.getState();
    const { calibration, stretch, camera } = engine.ui();
    return {
      view,
      now: d.now(),
      snapshot: authority.snapshot(),
      platform: d.platform,
      cameras,
      activeCamera: camera,
      launchAtLogin,
      calibration,
      stretch,
      canStretch: session.camera === 'ok' && session.hasBaseline,
      readout: settings.diagnostics ? (readout ?? 'no picture') : null,
    };
  }

  /** While hidden nobody is told; becoming visible publishes. */
  function publish(): void {
    if (depth > 0 || !unpublished) return;
    unpublished = false;
    if (!visible) return;
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch (e) {
        console.warn('popover subscriber failed', e);
      }
    }
  }

  function changed(): void {
    cached = null;
    unpublished = true;
    publish();
  }

  /** The view hears about everything that changed inside `fn` once, after it. */
  function batch(fn: () => void): void {
    depth += 1;
    try {
      fn();
    } finally {
      depth -= 1;
      publish();
    }
  }

  /** Window, overlay and tray follow the authority, visible or not. */
  function push(): void {
    const { settings, tracker } = authority.getState();
    const mode = authority.mode();

    const overlay = `${settings.style} ${settings.orbCorner}`;
    if (overlay !== overlaySent) {
      overlaySent = overlay;
      native.setOverlay(settings.style, settings.orbCorner);
    }

    const tray = { status: trayStatus(mode, tracker.level), paused: mode === 'paused', diagnostics: settings.diagnostics };
    const key = `${tray.status} ${tray.paused} ${tray.diagnostics}`;
    if (key !== traySent) {
      traySent = key;
      native.setTray(tray);
    }
  }

  function syncPreview(): void {
    if (!preview) return;
    const video = d.preview();
    if (video && video.parentElement !== preview) preview.replaceChildren(video);
  }

  function listCameras(): void {
    const mine = ++listing;
    d.cameras.list().then(
      (list) => {
        if (stopped || mine !== listing) return;
        cameras = list;
        changed();
      },
      (e: unknown) => console.warn('could not list cameras', e),
    );
  }

  function openView(next: PopoverView): void {
    if (next === view) return;
    batch(() => {
      view = next; // first: the engine's notifications must find the new view
      if (next === 'main') engine.leave();
      else if (next === 'calibrate') engine.enterCalibrate();
      else engine.enterStretch();
      native.setPopoverPinned(next !== 'main');
      changed();
    });
  }

  function togglePause(): void {
    batch(() => {
      if (view === 'main') return authority.togglePause();
      openView('main');
      // From a view the command always means "pause", for a full hour from now.
      authority.dispatch({ type: 'pause', now: d.now() });
    });
  }

  function quit(): void {
    if (quitting) return;
    quitting = true;
    try {
      engine.stop();
    } catch (e) {
      console.warn('could not stop the engine', e);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, QUIT_FLUSH_MS)));
    Promise.race([authority.flush(), late])
      .catch((e: unknown) => console.warn('could not save before quitting', e))
      .finally(() => {
        clearTimeout(timer);
        native.quitApp();
      });
  }

  function setLaunchAtLogin(on: boolean): void {
    const before = launchAtLogin;
    const mine = ++loginChange;
    const show = (value: boolean) => {
      launchAtLogin = value;
      changed();
    };
    show(on);
    d.autostart
      .set(on)
      .catch((e: unknown) => console.warn('could not change launch at login', e))
      .then(() => d.autostart.isEnabled())
      .then(
        (value) => {
          if (mine === loginChange) show(value);
        },
        (e: unknown) => {
          console.warn('could not read launch at login', e);
          if (mine === loginChange) show(before);
        },
      );
  }

  const actions: PopoverActions = {
    openView,
    togglePause,
    patchSettings(p) {
      const before = authority.getState().settings;
      authority.patchSettings(p);
      const after = authority.getState().settings;
      if (after.sound && !before.sound) d.chime('mild');
      if (after.style === 'toast' && before.style !== 'toast') d.askToastPermission();
    },
    redoCalibration: () => engine.redoCalibration(),
    setLaunchAtLogin,
    openCameraSettings: () => native.openCameraSettings(),
    quit,
    attachPreview(el) {
      preview = el;
      syncPreview();
    },
  };

  function onCommand(c: Command): void {
    if (c.type === 'togglePause') togglePause();
    else if (c.type === 'openCalibrate') {
      openView('calibrate'); // pins before the popover is shown
      native.showPopover();
    } else if (c.type === 'toggleDiagnostics') {
      authority.patchSettings({ diagnostics: !authority.getState().settings.diagnostics });
    } else if (c.type === 'quit') quit();
  }

  function onVisibility(next: boolean): void {
    if (next) {
      if (visible) return;
      visible = true;
      syncPreview();
      changed();
    } else {
      // Even when the show was never heard of. Published first, so that the next show does not start on the old view.
      openView('main');
      visible = false;
    }
  }

  function onAuthority(): void {
    batch(() => {
      if (!authority.getState().settings.diagnostics) readout = null;
      push();
      syncPreview();
      changed();
    });
  }

  function onEngine(): void {
    batch(() => {
      const { camera, stretch } = engine.ui();
      const id = camera ? `${camera.deviceId} ${camera.label}` : '';
      if (id !== openCamera) {
        openCamera = id;
        // Labels are hidden until a camera has been opened.
        if (camera) listCameras();
      }
      syncPreview();
      if (view === 'stretch' && stretch && stretch.totalLeftSec <= 0) openView('main');
      changed();
    });
  }

  // A style synced from another machine or edited by hand: there is no notch capsule on Windows.
  if (d.platform === 'windows' && authority.getState().settings.style === 'notch') {
    authority.patchSettings({ style: 'orb' });
  }

  const offs = [
    authority.subscribe(onAuthority),
    engine.subscribe(onEngine),
    d.cameras.onChange(listCameras),
    ...(await Promise.all([
      d.bus.listen<Command>(EVENTS.command, onCommand),
      d.bus.listen<{ visible: boolean }>(EVENTS.popoverVisibility, (p) => {
        visibilityEvents += 1;
        onVisibility(p.visible);
      }),
      d.bus.listen<{ busy: boolean }>(EVENTS.micInUse, ({ busy }) =>
        authority.dispatch({ type: 'mic', now: d.now(), busy }),
      ),
    ])),
  ];

  // A show from before the listener was there is asked about. Any event since then is newer than the answer.
  const heard = visibilityEvents;
  native.popoverVisible().then(
    (shown) => {
      if (shown && !stopped && heard === visibilityEvents) onVisibility(true);
    },
    (e: unknown) => console.warn('could not ask whether the popover is visible', e),
  );

  listCameras();
  d.autostart.isEnabled().then(
    (on) => {
      if (loginChange > 0) return; // the user was quicker
      launchAtLogin = on;
      changed();
    },
    (e: unknown) => console.warn('could not read launch at login', e),
  );
  push();
  if (authority.getState().baseline === null) {
    openView('calibrate');
    native.showPopover();
  }

  return {
    getState: () => (cached ??= compose()),
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    actions,
    sample(t) {
      if (!authority.getState().settings.diagnostics) return;
      const line = describeTick(t, authority.getState(), authority.mode());
      native.logMetrics(line.json);
      readout = line.readout;
      changed();
    },
    stop() {
      stopped = true;
      for (const off of offs) off();
      listeners.clear();
    },
  };
}
