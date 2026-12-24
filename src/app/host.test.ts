import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, EVENTS, type Command, type Settings } from '../contracts';
import type { Baseline, HeadMetrics } from '../engine/core/types';
import type { Engine } from '../engine/runtime/engine';
import type { Native } from '../native';
import { createAuthority } from '../state/authority';
import { memoryBus } from '../state/bus';
import type { KeyValue } from '../state/persistence';
import { startHost, type HostDeps } from './host';

const CAM = { deviceId: 'cam-1', label: 'FaceTime HD' };
const BASELINE: Baseline = {
  pitchDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1, cameraId: 'cam-1', cameraLabel: 'FaceTime HD', at: 0,
};
const UPRIGHT: HeadMetrics = { pitchDeg: 0, yawDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.1 };
const NOON = new Date(2026, 11, 23, 12, 0, 0).getTime();

const settle = () => new Promise((r) => setTimeout(r, 0));

/** Every call to Rust and to the engine, in order. */
type Log = unknown[][];

function fakeEngine(log: Log) {
  const listeners = new Set<() => void>();
  let ui: ReturnType<Engine['ui']> = { calibration: { phase: 'opening', secondsLeft: 3 }, stretch: null, camera: null };
  const set = (p: Partial<typeof ui>) => {
    ui = { ...ui, ...p };
    for (const fn of [...listeners]) fn();
  };
  const stretch = { index: 0, stepLeftSec: 15, totalLeftSec: 45, reached: false, rollDeg: 0, tuck: 0 } as const;
  const engine: Engine = {
    start: () => {},
    stop: () => void log.push(['engine.stop']),
    enterCalibrate: () => {
      log.push(['engine.enterCalibrate']);
      set({ stretch: null });
    },
    redoCalibration: () => void log.push(['engine.redoCalibration']),
    enterStretch: () => {
      log.push(['engine.enterStretch']);
      set({ stretch });
    },
    leave: () => {
      log.push(['engine.leave']);
      set({ stretch: null });
    },
    ui: () => ui,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
  return { engine, set, stretch };
}

function fakeNative(log: Log): Native {
  const call = (name: string) => (...args: unknown[]) => void log.push([name, ...args]);
  return {
    showPopover: call('showPopover'),
    setPopoverHeight: call('setPopoverHeight'),
    setPopoverPinned: call('setPopoverPinned'),
    setOverlay: call('setOverlay'),
    setTray: call('setTray'),
    openCameraSettings: call('openCameraSettings'),
    quitApp: call('quitApp'),
    logMetrics: call('logMetrics'),
    logLine: call('logLine'),
    notchInfo: async () => null,
  };
}

const fakeElement = () => {
  const el = {
    children: [] as { parentElement: unknown }[],
    replaceChildren: vi.fn((...next: { parentElement: unknown }[]) => {
      for (const c of el.children) c.parentElement = null;
      el.children = next;
      for (const c of next) c.parentElement = el;
    }),
  };
  return el;
};
const asDiv = (el: ReturnType<typeof fakeElement>) => el as unknown as HTMLDivElement;
const video = () => ({ parentElement: null }) as unknown as HTMLVideoElement;

interface Over {
  settings?: Partial<Settings>;
  baseline?: Baseline | null;
  platform?: 'macos' | 'windows';
  deps?: Partial<HostDeps>;
  flush?: () => Promise<void>;
}

async function setup(over: Over = {}) {
  const log: Log = [];
  const clock = { now: NOON };
  const kv: KeyValue = { get: async () => undefined, set: async () => {}, save: async () => {} };
  const authority = createAuthority({
    persisted: {
      settings: { ...DEFAULT_SETTINGS, ...over.settings },
      baseline: over.baseline === undefined ? BASELINE : over.baseline,
      pausedUntil: null,
      stats: {},
    },
    app: kv,
    stats: kv,
    now: () => clock.now,
  });
  const flush = authority.flush;
  authority.flush = () => {
    log.push(['flush']);
    return over.flush ? over.flush() : flush();
  };
  const fake = fakeEngine(log);
  const bus = memoryBus();
  const devices = new Set<() => void>();
  const env = {
    video: null as HTMLVideoElement | null,
    cameraList: [CAM] as { deviceId: string; label: string }[],
    listFails: false,
    login: false,
    loginFails: false,
  };
  const list = vi.fn(async () => {
    if (env.listFails) throw new Error('no devices');
    return env.cameraList;
  });
  const chime = vi.fn();
  const askToastPermission = vi.fn();
  const host = await startHost({
    authority,
    engine: fake.engine,
    bus,
    native: fakeNative(log),
    platform: over.platform ?? 'macos',
    preview: () => env.video,
    cameras: {
      list,
      onChange: (cb) => {
        devices.add(cb);
        return () => void devices.delete(cb);
      },
    },
    autostart: {
      isEnabled: async () => env.login,
      set: async (on) => {
        if (env.loginFails) throw new Error('denied');
        env.login = on;
      },
    },
    chime,
    askToastPermission,
    now: () => clock.now,
    ...over.deps,
  });
  await settle();
  const emit = async (event: string, payload: unknown) => {
    await bus.emit(event, payload);
    await settle();
  };
  const show = (visible: boolean) => emit(EVENTS.popoverVisibility, { visible });
  const command = (type: Command['type']) => emit(EVENTS.command, { type });
  const calls = (name: string) => log.filter((c) => c[0] === name).map((c) => c.slice(1));
  const names = () => log.map((c) => c[0]);
  const tick = (metrics: HeadMetrics | null = UPRIGHT) => {
    clock.now += 1500;
    const input = { now: clock.now, fresh: true, metrics };
    authority.tick(input);
    host.sample(input);
  };
  const deviceChange = async () => {
    for (const cb of devices) cb();
    await settle();
  };
  return {
    host, authority, log, calls, names, clock, emit, show, command, tick, env, list, chime, askToastPermission,
    devices, deviceChange, ...fake,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('state for the view', () => {
  it('is the same object until something changed', async () => {
    const t = await setup();
    const first = t.host.getState();
    expect(t.host.getState()).toBe(first);
    t.tick();
    expect(t.host.getState()).not.toBe(first);
    expect(t.host.getState()).toBe(t.host.getState());
  });

  it('says nothing while hidden and publishes once on becoming visible', async () => {
    const t = await setup();
    const fn = vi.fn();
    t.host.subscribe(fn);
    t.tick();
    t.authority.patchSettings({ glow: false });
    expect(fn).not.toHaveBeenCalled();
    await t.show(true);
    expect(fn).toHaveBeenCalledTimes(1);
    await t.show(true);
    expect(fn).toHaveBeenCalledTimes(1);
    t.tick();
    expect(fn.mock.calls.length).toBeGreaterThan(1);
    await t.show(false);
    fn.mockClear();
    t.tick();
    expect(fn).not.toHaveBeenCalled();
  });

  it('stops publishing after unsubscribe and after stop', async () => {
    const t = await setup();
    await t.show(true);
    const off = t.host.subscribe(vi.fn());
    off();
    const fn = vi.fn();
    t.host.subscribe(fn);
    t.host.stop();
    t.tick();
    await t.command('toggleDiagnostics');
    expect(fn).not.toHaveBeenCalled();
    expect(t.authority.getState().settings.diagnostics).toBe(false);
    expect(t.devices.size).toBe(0);
  });

  it('takes the camera in use from the engine', async () => {
    const t = await setup();
    expect(t.host.getState().activeCamera).toBeNull();
    t.set({ camera: CAM });
    expect(t.host.getState().activeCamera).toEqual(CAM);
  });

  it('can stretch with a camera and a baseline, also while paused', async () => {
    const t = await setup();
    expect(t.host.getState().canStretch).toBe(true);
    t.host.actions.togglePause();
    expect(t.host.getState().snapshot.mode).toBe('paused');
    expect(t.host.getState().canStretch).toBe(true);
    t.authority.dispatch({ type: 'camera', status: 'denied' });
    expect(t.host.getState().canStretch).toBe(false);
  });

  it('cannot stretch without a baseline', async () => {
    const t = await setup({ baseline: null });
    expect(t.host.getState().canStretch).toBe(false);
  });
});

describe('views', () => {
  it.each([
    ['calibrate', 'engine.enterCalibrate'],
    ['stretch', 'engine.enterStretch'],
  ] as const)('enters %s pinned and leaves unpinned', async (view, entered) => {
    const t = await setup();
    t.log.length = 0;
    t.host.actions.openView(view);
    expect(t.host.getState().view).toBe(view);
    expect(t.names()).toContain(entered);
    expect(t.calls('setPopoverPinned')).toEqual([[true]]);
    t.host.actions.openView('main');
    expect(t.host.getState().view).toBe('main');
    expect(t.names()).toContain('engine.leave');
    expect(t.calls('setPopoverPinned')).toEqual([[true], [false]]);
  });

  it('leaves the view when hidden, before the next show', async () => {
    const t = await setup();
    await t.show(true);
    const seen: string[] = [];
    t.host.subscribe(() => seen.push(t.host.getState().view));
    t.host.actions.openView('calibrate');
    t.log.length = 0;
    await t.show(false);
    expect(t.names()).toContain('engine.leave');
    expect(t.calls('setPopoverPinned')).toEqual([[false]]);
    expect(t.host.getState().view).toBe('main');
    // The DOM is reset too, so the next show does not flash the old view.
    expect(seen[seen.length - 1]).toBe('main');
  });

  it('does not leave the engine when hidden on the main view', async () => {
    const t = await setup();
    await t.show(true);
    t.log.length = 0;
    await t.show(false);
    expect(t.names()).not.toContain('engine.leave');
  });

  it('returns to main, unpinned, once when the stretch ends', async () => {
    const t = await setup();
    await t.show(true);
    // A listener that causes more engine notifications, as a view might.
    let again = true;
    t.host.subscribe(() => {
      if (!again) return;
      again = false;
      t.set({});
      again = true;
    });
    t.host.actions.openView('stretch');
    t.log.length = 0;
    t.set({ stretch: { ...t.stretch, index: 2, stepLeftSec: 0, totalLeftSec: 0 } });
    t.set({});
    expect(t.host.getState().view).toBe('main');
    expect(t.calls('setPopoverPinned')).toEqual([[false]]);
    expect(t.calls('engine.leave')).toHaveLength(1);
  });

  it('redoes a calibration through the engine', async () => {
    const t = await setup();
    t.host.actions.openView('calibrate');
    t.host.actions.redoCalibration();
    expect(t.names()).toContain('engine.redoCalibration');
  });

  it('opens calibrate in a shown popover without a baseline, pinning first', async () => {
    const t = await setup({ baseline: null });
    expect(t.host.getState().view).toBe('calibrate');
    expect(t.names().indexOf('setPopoverPinned')).toBeLessThan(t.names().indexOf('showPopover'));
    expect(t.calls('showPopover')).toHaveLength(1);
    expect(t.names()).toContain('engine.enterCalibrate');
  });

  it('does neither with a baseline', async () => {
    const t = await setup();
    expect(t.host.getState().view).toBe('main');
    expect(t.names()).not.toContain('showPopover');
    expect(t.names()).not.toContain('engine.enterCalibrate');
  });
});

describe('commands', () => {
  it('shows the popover on Calibrate', async () => {
    const t = await setup();
    await t.command('openCalibrate');
    expect(t.host.getState().view).toBe('calibrate');
    expect(t.calls('showPopover')).toHaveLength(1);
    expect(t.names().indexOf('setPopoverPinned')).toBeLessThan(t.names().indexOf('showPopover'));
  });

  it('toggles the pause', async () => {
    const t = await setup();
    await t.command('togglePause');
    expect(t.authority.mode()).toBe('paused');
    await t.command('togglePause');
    expect(t.authority.mode()).toBe('monitoring');
  });

  it.each(['calibrate', 'stretch'] as const)('leaves %s first, then pauses', async (view) => {
    const t = await setup();
    t.host.actions.openView(view);
    t.log.length = 0;
    let atLeave: number | null | undefined;
    const leave = t.engine.leave;
    t.engine.leave = () => {
      atLeave = t.authority.getState().session.pausedUntil;
      leave();
    };
    await t.command('togglePause');
    expect(atLeave).toBeNull();
    expect(t.host.getState().view).toBe('main');
    expect(t.authority.getState().session.pausedUntil).not.toBeNull();
  });

  it('keeps a pause when told to pause from a stretch during it', async () => {
    const t = await setup();
    t.authority.togglePause();
    t.host.actions.openView('stretch');
    await t.command('togglePause');
    expect(t.authority.getState().session.pausedUntil).not.toBeNull();
  });

  it('flips the diagnostics setting', async () => {
    const t = await setup();
    await t.command('toggleDiagnostics');
    expect(t.authority.getState().settings.diagnostics).toBe(true);
    await t.command('toggleDiagnostics');
    expect(t.authority.getState().settings.diagnostics).toBe(false);
  });

  it('stops the engine, flushes, then quits, once', async () => {
    const t = await setup();
    t.log.length = 0;
    await t.command('quit');
    t.host.actions.quit();
    await settle();
    expect(t.names().filter((n) => ['engine.stop', 'flush', 'quitApp'].includes(n as string))).toEqual([
      'engine.stop', 'flush', 'quitApp',
    ]);
  });

  it('gives a hanging flush one second', async () => {
    const t = await setup({ flush: () => new Promise(() => {}) });
    vi.useFakeTimers();
    t.host.actions.quit();
    await vi.advanceTimersByTimeAsync(999);
    expect(t.names()).not.toContain('quitApp');
    await vi.advanceTimersByTimeAsync(1);
    expect(t.names()).toContain('quitApp');
  });
});

describe('overlay and tray', () => {
  it('sets the overlay at start and only when style or corner changes', async () => {
    const t = await setup();
    t.tick();
    t.authority.patchSettings({ glow: false });
    expect(t.calls('setOverlay')).toEqual([['orb', 'tl']]);
    t.authority.patchSettings({ orbCorner: 'br' });
    t.authority.patchSettings({ style: 'blur' });
    expect(t.calls('setOverlay')).toEqual([['orb', 'tl'], ['orb', 'br'], ['blur', 'br']]);
  });

  it('sets the tray at start and only when one of its values changes', async () => {
    const t = await setup();
    t.tick();
    t.tick();
    expect(t.calls('setTray')).toEqual([[{ status: 'good', paused: false, diagnostics: false }]]);
    for (let i = 0; i < 3; i++) t.tick({ ...UPRIGHT, pitchDeg: 13.6 });
    t.authority.togglePause();
    t.authority.patchSettings({ diagnostics: true });
    expect(t.calls('setTray').slice(1)).toEqual([
      [{ status: 'mild', paused: false, diagnostics: false }],
      [{ status: 'idle', paused: true, diagnostics: false }],
      [{ status: 'idle', paused: true, diagnostics: true }],
    ]);
  });

  it('turns a stored notch style into the orb on Windows before the first overlay', async () => {
    const t = await setup({ platform: 'windows', settings: { style: 'notch' } });
    expect(t.authority.getState().settings.style).toBe('orb');
    expect(t.calls('setOverlay')).toEqual([['orb', 'tl']]);
  });

  it('keeps the notch style on macOS', async () => {
    const t = await setup({ settings: { style: 'notch' } });
    expect(t.calls('setOverlay')).toEqual([['notch', 'tl']]);
  });
});

describe('settings and the system', () => {
  it('plays the mild chime when sound is turned on', async () => {
    const t = await setup();
    t.host.actions.patchSettings({ sound: true });
    t.host.actions.patchSettings({ sound: true });
    t.host.actions.patchSettings({ sound: false });
    expect(t.chime.mock.calls).toEqual([['mild']]);
  });

  it('asks for the notification permission when the toast is chosen', async () => {
    const t = await setup();
    t.host.actions.patchSettings({ style: 'toast' });
    t.host.actions.patchSettings({ style: 'toast' });
    t.host.actions.patchSettings({ glow: false });
    expect(t.askToastPermission).toHaveBeenCalledTimes(1);
  });

  it('passes the microphone to the session', async () => {
    const t = await setup();
    await t.emit(EVENTS.micInUse, { busy: true });
    expect(t.authority.mode()).toBe('call');
  });

  it('lists cameras at start, on a device change and when the open camera changes', async () => {
    const t = await setup();
    expect(t.list).toHaveBeenCalledTimes(1);
    expect(t.host.getState().cameras).toEqual([CAM]);
    await t.deviceChange();
    expect(t.list).toHaveBeenCalledTimes(2);
    t.set({ camera: CAM });
    t.set({});
    expect(t.list).toHaveBeenCalledTimes(3);
    t.set({ camera: { deviceId: 'cam-2', label: 'USB Cam' } });
    expect(t.list).toHaveBeenCalledTimes(4);
  });

  it('keeps the old list when listing fails', async () => {
    const t = await setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    t.env.listFails = true;
    await t.deviceChange();
    expect(t.host.getState().cameras).toEqual([CAM]);
  });

  it('shows and changes launch at login', async () => {
    const t = await setup();
    expect(t.host.getState().launchAtLogin).toBe(false);
    t.host.actions.setLaunchAtLogin(true);
    await settle();
    expect(t.env.login).toBe(true);
    expect(t.host.getState().launchAtLogin).toBe(true);
  });

  it('shows the real state again after a rejected autostart change', async () => {
    const t = await setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    t.env.loginFails = true;
    t.host.actions.setLaunchAtLogin(true);
    await settle();
    expect(t.host.getState().launchAtLogin).toBe(false);
  });

  it('opens the camera settings', async () => {
    const t = await setup();
    t.host.actions.openCameraSettings();
    expect(t.calls('openCameraSettings')).toHaveLength(1);
  });
});

describe('preview', () => {
  it('holds the engine video, also one that comes later or replaces it', async () => {
    const t = await setup();
    const el = fakeElement();
    t.host.actions.attachPreview(asDiv(el));
    expect(el.replaceChildren).not.toHaveBeenCalled();
    t.env.video = video();
    t.set({ camera: CAM });
    expect(el.children).toEqual([t.env.video]);
    t.set({});
    expect(el.replaceChildren).toHaveBeenCalledTimes(1);
    t.env.video = video();
    t.set({});
    expect(el.children).toEqual([t.env.video]);
  });

  it('takes a video that is already there and lets go after detaching', async () => {
    const t = await setup();
    const { attachPreview } = t.host.actions;
    t.env.video = video();
    const el = fakeElement();
    attachPreview(asDiv(el));
    expect(el.children).toEqual([t.env.video]);
    attachPreview(null);
    el.replaceChildren.mockClear();
    t.env.video = video();
    t.set({});
    expect(el.replaceChildren).not.toHaveBeenCalled();
    expect(t.host.actions.attachPreview).toBe(attachPreview);
  });
});

describe('diagnostics', () => {
  it('logs nothing and reads out nothing while off', async () => {
    const t = await setup();
    t.tick();
    expect(t.calls('logMetrics')).toHaveLength(0);
    expect(t.host.getState().readout).toBeNull();
  });

  it('logs one line per sample while on', async () => {
    const t = await setup({ settings: { diagnostics: true } });
    expect(t.host.getState().readout).toBe('no picture');
    t.tick();
    t.tick(null);
    expect(t.calls('logMetrics')).toHaveLength(2);
    expect(t.host.getState().readout).toBe('no face');
    t.authority.patchSettings({ diagnostics: false });
    expect(t.host.getState().readout).toBeNull();
  });
});
