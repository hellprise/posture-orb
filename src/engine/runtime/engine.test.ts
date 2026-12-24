import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../../contracts';
import { createAuthority } from '../../state/authority';
import type { KeyValue } from '../../state/persistence';
import type { TickInput } from '../../state/reducer';
import { CALL_RESUME_MS, cameraWanted, deriveMode } from '../core/session';
import type { Baseline, HeadMetrics } from '../core/types';
import { createEngine, PROBE_INTERVAL_MS, RETRY_CAMERA_TICKS, STALE_REOPEN_TICKS } from './engine';
import {
  CameraError, CameraUnwanted, createDetector, createFreshness, openWithFallback, toCameraError,
  type CameraDevices, type CameraWant, type FrameSource,
} from './frameSource';

const CAM = { deviceId: 'cam-1', label: 'FaceTime HD' };
const OTHER = { deviceId: 'cam-2', label: 'USB Cam' };
const BASELINE: Baseline = {
  pitchDeg: 0, rollDeg: 2, noseY: 0.5, ipd: 0.1, cameraId: 'cam-1', cameraLabel: 'FaceTime HD', at: 0,
};
const UPRIGHT: HeadMetrics = { pitchDeg: 0, yawDeg: 0, rollDeg: 2, noseY: 0.5, ipd: 0.1 };
const SLOUCHED: HeadMetrics = { ...UPRIGHT, pitchDeg: 30 };
const NOON = new Date(2026, 11, 23, 12, 0, 0).getTime();

// Not a timer: the shortest one takes 15 ms on Windows, and some tests wait thousands of turns.
const settle = () => new Promise((r) => setImmediate(r));

function fakeSource() {
  const lost = new Set<() => void>();
  const s = {
    wants: [] as CameraWant[],
    stillWanted: (() => true) as () => boolean,
    /** When set, opens go through the real candidate chain. */
    devices: null as CameraDevices<{ deviceId: string; label: string }> | null,
    closes: 0,
    isOpen: false,
    /** What the next open resolves to. */
    device: CAM as { deviceId: string; label: string },
    error: null as CameraError | null,
    /** When true, opens wait for `release()`. */
    hold: false,
    release: () => {},
    fresh: true,
    metrics: (() => UPRIGHT) as () => HeadMetrics | null,
    lose: () => [...lost].forEach((cb) => cb()),
    source: null as unknown as FrameSource,
  };
  s.source = {
    async open(want, stillWanted) {
      s.wants.push(want);
      s.stillWanted = stillWanted;
      if (s.devices) {
        const found = await openWithFallback(want, s.devices, stillWanted);
        s.isOpen = true;
        return found;
      }
      if (s.hold) await new Promise<void>((r) => (s.release = r));
      if (s.error) throw s.error;
      s.isOpen = true;
      return s.device;
    },
    close() {
      s.closes += 1;
      s.isOpen = false;
    },
    grab: () => (s.isOpen && s.fresh ? { fresh: true, metrics: s.metrics() } : { fresh: false, metrics: null }),
    onLost(cb) {
      lost.add(cb);
      return () => lost.delete(cb);
    },
    preview: () => null,
  };
  return s;
}

const kv = (): KeyValue => ({ get: async () => undefined, set: async () => {}, save: async () => {} });

function listeners() {
  const set = new Set<() => void>();
  return {
    set,
    on: (cb: () => void) => {
      set.add(cb);
      return () => {
        set.delete(cb);
      };
    },
    fire: () => [...set].forEach((cb) => cb()),
  };
}

async function setup(over: { baseline?: Baseline | null; settings?: Partial<Settings>; start?: boolean; hold?: boolean; device?: typeof CAM } = {}) {
  const samples: TickInput[] = [];
  const clock = { now: NOON };
  const src = fakeSource();
  src.hold = over.hold ?? false;
  src.device = over.device ?? CAM;
  const authority = createAuthority({
    persisted: {
      settings: { ...DEFAULT_SETTINGS, ...over.settings },
      baseline: over.baseline === undefined ? BASELINE : over.baseline,
      pausedUntil: null,
      stats: {},
    },
    app: kv(),
    stats: kv(),
    now: () => clock.now,
  });
  const ticks = listeners();
  const frames = listeners();
  const devices = listeners();
  const fires: string[] = [];
  const engine = createEngine({
    source: src.source,
    authority,
    now: () => clock.now,
    onTick: ticks.on,
    realtime: frames.on,
    onDeviceChange: devices.on,
    onFire: (l) => fires.push(l),
    onSample: (s) => samples.push(s),
  });
  const tick = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock.now += 1500;
      ticks.fire();
      await settle();
    }
  };
  /** Advances the clock, then delivers one frame. */
  const frame = async (ms = 100) => {
    clock.now += ms;
    frames.fire();
    await settle();
  };
  const deviceChange = async () => {
    devices.fire();
    await settle();
  };
  if (over.start !== false) {
    engine.start();
    await settle();
  }
  const upright = () => Object.values(authority.getState().stats).flatMap((d) => Object.values(d)).reduce((a, b) => a + b.u + b.s, 0);
  return { engine, authority, src, clock, tick, frame, deviceChange, fires, frames, ticks, devices, upright, samples };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('what the host is told', () => {
  it('names the camera only while it is open', async () => {
    const t = await setup({ hold: true });
    expect(t.engine.ui().camera).toBeNull();
    t.src.release();
    await settle();
    expect(t.engine.ui().camera).toEqual(CAM);
    t.authority.togglePause();
    expect(t.engine.ui().camera).toBeNull();
  });

  it('samples background ticks only, after the authority has seen them', async () => {
    const t = await setup();
    await t.tick();
    expect(t.samples).toEqual([{ now: t.clock.now, fresh: true, metrics: UPRIGHT }]);
    expect(t.authority.getState().lastTickAt).toBe(t.clock.now);
    t.engine.enterStretch();
    await t.frame();
    expect(t.samples).toHaveLength(1);
    await t.tick();
    expect(t.samples[1]).toEqual({ now: t.clock.now, fresh: false, metrics: null });
  });
});

describe('camera lifecycle', () => {
  it('opens on start and feeds ticks to the authority', async () => {
    const t = await setup();
    expect(t.src.wants).toEqual([{ cameraId: 'cam-1', label: 'FaceTime HD' }]);
    await t.tick(3);
    expect(t.authority.mode()).toBe('monitoring');
    expect(t.upright()).toBeGreaterThan(0);
  });

  it('delivers the alert level of a tick to onFire', async () => {
    const t = await setup();
    t.src.metrics = () => SLOUCHED;
    await t.tick(40);
    expect(t.fires.length).toBeGreaterThan(0);
  });

  it('closes on pause and reopens on resume', async () => {
    const t = await setup();
    t.authority.togglePause();
    expect(t.src.isOpen).toBe(false);
    t.authority.togglePause();
    await settle();
    expect(t.src.isOpen).toBe(true);
    expect(t.src.wants).toHaveLength(2);
  });

  it('reopens when the pause runs out on a background tick', async () => {
    const t = await setup();
    t.authority.togglePause();
    t.clock.now += 3_600_000;
    await t.tick();
    expect(t.src.isOpen).toBe(true);
  });

  it('does not overlap opens', async () => {
    const t = await setup({ hold: true });
    await t.tick(2);
    expect(t.src.wants).toHaveLength(1);
  });

  it('closes a camera that arrives after a pause', async () => {
    const t = await setup({ hold: true });
    t.authority.togglePause();
    t.src.release();
    await settle();
    expect(t.src.isOpen).toBe(false);
    expect(t.src.wants).toHaveLength(1);
  });

  it('closes a camera that arrives after stop, and unsubscribes', async () => {
    const t = await setup({ hold: true });
    t.engine.stop();
    t.src.release();
    await settle();
    expect(t.src.isOpen).toBe(false);
    expect(t.ticks.set.size + t.devices.set.size + t.frames.set.size).toBe(0);
  });

  it('reports a denied camera as no-camera', async () => {
    const t = await setup({ start: false });
    t.src.error = new CameraError('denied');
    t.engine.start();
    await settle();
    expect(t.authority.mode()).toBe('no-camera');
    expect(t.authority.getState().session.camera).toBe('denied');
  });

  it('reopens an unplugged camera on a device change', async () => {
    const t = await setup();
    t.src.lose();
    expect(t.authority.mode()).toBe('no-camera');
    await t.deviceChange();
    expect(t.src.isOpen).toBe(true);
    expect(t.authority.mode()).toBe('monitoring');
  });

  it('retries after RETRY_CAMERA_TICKS without a device event', async () => {
    const t = await setup();
    t.src.lose();
    await t.tick(RETRY_CAMERA_TICKS - 1);
    expect(t.src.wants).toHaveLength(1);
    await t.tick();
    expect(t.src.wants).toHaveLength(2);
    expect(t.authority.mode()).toBe('monitoring');
  });

  it('reopens once after STALE_REOPEN_TICKS stale ticks, without stats', async () => {
    const t = await setup();
    t.src.fresh = false;
    await t.tick(STALE_REOPEN_TICKS - 1);
    expect(t.src.wants).toHaveLength(1);
    await t.tick();
    expect(t.src.closes).toBe(1);
    expect(t.src.wants).toHaveLength(2);
    await t.tick();
    expect(t.src.wants).toHaveLength(2);
    expect(t.upright()).toBe(0);
  });

  it('survives a grab that throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = await setup();
    t.src.metrics = () => {
      throw new Error('gpu lost');
    };
    await t.tick(STALE_REOPEN_TICKS);
    expect(t.src.wants).toHaveLength(2);
    expect(warn).toHaveBeenCalled();
  });
});

describe('which camera is asked for', () => {
  it('uses the chosen camera with its own label', async () => {
    const t = await setup({ settings: { cameraId: 'cam-1', cameraLabel: 'FaceTime HD' } });
    expect(t.src.wants[0]).toEqual({ cameraId: 'cam-1', label: 'FaceTime HD' });
  });

  it('never lends the baseline label to a chosen camera that has none', async () => {
    const t = await setup({ settings: { cameraId: 'cam-1' } });
    expect(t.src.wants[0]).toEqual({ cameraId: 'cam-1', label: null });
  });

  it('asks for the default without a baseline', async () => {
    const t = await setup({ baseline: null, start: false });
    t.engine.start();
    t.engine.enterCalibrate();
    expect(t.src.wants[0]).toEqual({ cameraId: null, label: null });
  });

  it('reopens when the chosen camera changes, and never rewrites it', async () => {
    const t = await setup();
    t.authority.patchSettings({ cameraId: 'cam-9' });
    await settle();
    expect(t.src.closes).toBe(1);
    expect(t.src.wants[1]).toEqual({ cameraId: 'cam-9', label: null });
    expect(t.authority.getState().settings.cameraId).toBe('cam-9');
  });

  it('reopens when the choice changed during a slow open', async () => {
    const t = await setup({ hold: true });
    t.authority.patchSettings({ cameraId: 'cam-9' });
    t.src.hold = false;
    t.src.release();
    await settle();
    expect(t.src.wants.map((w) => w.cameraId)).toEqual(['cam-1', 'cam-9']);
    expect(t.src.isOpen).toBe(true);
  });
});

describe('a chosen camera whose id changes between launches', () => {
  it('stays recognised through launch, recalibration and pause', async () => {
    const t = await setup({
      start: false,
      settings: { cameraId: 'brio-old', cameraLabel: 'Brio' },
      baseline: { ...BASELINE, cameraId: 'brio-old', cameraLabel: 'Brio' },
    });
    const ids = ['facetime', 'brio-new'];
    t.src.devices = {
      open: async (id = 'facetime') => {
        if (!ids.includes(id)) throw Object.assign(new Error(), { name: 'OverconstrainedError' });
        return { deviceId: id, label: id === 'facetime' ? 'FaceTime' : 'Brio' };
      },
      list: async () => [{ deviceId: 'facetime', label: 'FaceTime' }, { deviceId: 'brio-new', label: 'Brio' }],
      close: () => {},
    };
    // The fake's grab works once the chain has opened something.
    t.engine.start();
    await settle();
    expect(t.authority.mode()).toBe('monitoring');

    t.engine.enterCalibrate();
    for (let i = 0; i < 31; i++) await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('saved');
    t.engine.leave();
    await settle();
    expect(t.authority.mode()).toBe('monitoring');

    t.authority.togglePause();
    t.authority.togglePause();
    await settle();
    expect(t.authority.getState().camera).toEqual({ deviceId: 'brio-new', label: 'Brio' });
    expect(t.authority.mode()).toBe('monitoring');
  });
});

describe('a pause over an unplugged camera', () => {
  it('stays paused through the replug and monitors at once on resume', async () => {
    const t = await setup();
    t.src.lose();
    t.authority.togglePause();
    expect(t.authority.mode()).toBe('paused');
    await t.deviceChange();
    await t.tick(RETRY_CAMERA_TICKS * 2);
    expect(t.authority.mode()).toBe('paused');
    t.authority.togglePause();
    await settle();
    expect(t.authority.mode()).toBe('monitoring');
  });
});

describe('another camera', () => {
  it('keeps the old baseline through undock and redock', async () => {
    const t = await setup();
    t.src.device = OTHER;
    t.src.lose();
    await t.deviceChange();
    expect(t.authority.mode()).toBe('needs-calibration');
    expect(t.src.isOpen).toBe(false);

    t.clock.now += PROBE_INTERVAL_MS;
    await t.deviceChange();
    expect(t.authority.mode()).toBe('needs-calibration');
    expect(t.src.isOpen).toBe(false);
    expect(t.src.wants).toHaveLength(3);

    t.src.device = CAM;
    t.clock.now += PROBE_INTERVAL_MS;
    await t.deviceChange();
    expect(t.authority.mode()).toBe('monitoring');
    expect(t.src.isOpen).toBe(true);
    expect(t.authority.getState().baseline).toEqual(BASELINE);
  });

  it('probes again when the device changes during an open', async () => {
    const t = await setup({ hold: true, device: OTHER });
    await t.deviceChange();
    t.src.hold = false;
    t.src.release();
    await settle();
    expect(t.src.wants).toHaveLength(2);
    expect(t.src.isOpen).toBe(false);
  });

  it('retries a failed probe', async () => {
    const t = await setup({ device: OTHER });
    t.src.error = new CameraError('missing');
    await t.deviceChange();
    expect(t.authority.mode()).toBe('no-camera');
    t.src.error = null;
    t.src.device = CAM;
    await t.tick(RETRY_CAMERA_TICKS);
    expect(t.authority.mode()).toBe('monitoring');
  });
});

describe('calibration', () => {
  /** Every `miss`-th sample has no face. */
  const faces = (miss: number) => {
    let n = 0;
    return () => (++n % miss === 0 ? null : UPRIGHT);
  };

  it('captures for three seconds and saves the baseline with the camera', async () => {
    const t = await setup({ baseline: null });
    t.src.metrics = faces(10);
    t.engine.enterCalibrate();
    await settle();
    expect(t.engine.ui().calibration).toEqual({ phase: 'capturing', secondsLeft: 3 });
    for (let i = 0; i < 29; i++) await t.frame();
    expect(t.engine.ui().calibration).toEqual({ phase: 'capturing', secondsLeft: 1 });
    await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('saved');
    expect(t.authority.getState().baseline).toMatchObject({ cameraId: 'cam-1', cameraLabel: 'FaceTime HD', rollDeg: 2 });
    t.engine.leave();
    expect(t.authority.mode()).toBe('monitoring');
    expect(t.frames.set.size).toBe(0);
  });

  it('keeps the old baseline when half the frames have no face, and can be redone', async () => {
    const t = await setup();
    t.src.metrics = faces(2);
    t.engine.enterCalibrate();
    for (let i = 0; i < 30; i++) await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('failed');
    expect(t.authority.getState().baseline).toEqual(BASELINE);
    t.src.metrics = () => UPRIGHT;
    t.engine.redoCalibration();
    expect(t.engine.ui().calibration.phase).toBe('capturing');
    for (let i = 0; i < 30; i++) await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('saved');
  });

  it('starts only once the camera is open', async () => {
    const t = await setup({ baseline: null, hold: true });
    t.engine.enterCalibrate();
    await t.frame(5000);
    expect(t.engine.ui().calibration.phase).toBe('opening');
    t.src.release();
    await settle();
    expect(t.engine.ui().calibration.phase).toBe('capturing');
  });

  it('fails when the camera is lost', async () => {
    const t = await setup();
    t.engine.enterCalibrate();
    await t.frame();
    t.src.lose();
    expect(t.engine.ui().calibration.phase).toBe('failed');
  });

  it('restarts the capture when the chosen camera changes', async () => {
    const t = await setup();
    t.engine.enterCalibrate();
    for (let i = 0; i < 20; i++) await t.frame();
    t.src.device = OTHER;
    t.authority.patchSettings({ cameraId: 'cam-2' });
    await settle();
    expect(t.engine.ui().calibration).toEqual({ phase: 'capturing', secondsLeft: 3 });
    for (let i = 0; i < 30; i++) await t.frame();
    expect(t.authority.getState().baseline?.cameraId).toBe('cam-2');
  });

  it('retries a camera that is off as soon as the view opens', async () => {
    const t = await setup();
    t.src.lose();
    t.engine.enterCalibrate();
    await settle();
    expect(t.engine.ui().calibration.phase).toBe('capturing');
  });

  it('only passes stale ticks to the authority and never fires', async () => {
    const t = await setup();
    t.src.metrics = () => SLOUCHED;
    t.engine.enterCalibrate();
    const spy = vi.spyOn(t.authority, 'tick');
    await t.tick(40);
    expect(spy.mock.calls.every(([i]) => !i.fresh && i.metrics === null)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(40);
    expect(t.fires).toEqual([]);
    expect(t.upright()).toBe(0);
  });

  it('notifies at most once per frame', async () => {
    const t = await setup();
    t.engine.enterCalibrate();
    for (let i = 0; i < 29; i++) await t.frame();
    const fn = vi.fn();
    t.engine.subscribe(fn);
    await t.frame();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('stretch', () => {
  it('runs three steps and ends by itself', async () => {
    const t = await setup();
    t.engine.enterStretch();
    expect(t.authority.mode()).toBe('stretching');
    expect(t.engine.ui().stretch).toMatchObject({ index: 0, stepLeftSec: 15, totalLeftSec: 45 });
    await t.frame(0);
    expect(t.engine.ui().stretch).toMatchObject({ index: 0, stepLeftSec: 15, reached: false, rollDeg: 0, tuck: 0 });
    t.src.metrics = () => ({ ...UPRIGHT, rollDeg: 22, ipd: 0.098 });
    await t.frame(16_000);
    expect(t.engine.ui().stretch).toMatchObject({ index: 1, stepLeftSec: 14, totalLeftSec: 29, reached: true, rollDeg: 20 });
    expect(t.engine.ui().stretch?.tuck).toBeCloseTo(0.5);
    await t.frame(29_000);
    expect(t.engine.ui().stretch).toMatchObject({ index: 2, stepLeftSec: 0, totalLeftSec: 0 });
    expect(t.authority.getState().session.activity).toBe('idle');
    expect(t.frames.set.size).toBe(0);
    expect(t.fires).toEqual([]);
    t.engine.leave();
    expect(t.engine.ui().stretch).toBeNull();
  });

  it('ends on a background tick when no frames arrive', async () => {
    const t = await setup();
    t.src.metrics = () => SLOUCHED;
    t.engine.enterStretch();
    await t.tick(29);
    expect(t.authority.mode()).toBe('stretching');
    await t.tick();
    expect(t.authority.mode()).toBe('monitoring');
    expect(t.fires).toEqual([]);
  });

  it('keeps the last values when the clock is not a number', async () => {
    const t = await setup();
    t.engine.enterStretch();
    const before = t.engine.ui().stretch;
    t.clock.now = NaN;
    await t.frame();
    expect(t.engine.ui().stretch).toEqual(before);
  });
});

describe('freshness', () => {
  it('turns stale after 3 grabs without a new picture', () => {
    const fresh = createFreshness();
    expect([0, 1, 1, 1, 1, 1, 2].map(fresh)).toEqual([false, true, true, true, false, false, true]);
  });

  it('never calls a picture fresh that has not moved since the open', () => {
    const fresh = createFreshness();
    expect([5, 5, 5, 5].map(fresh)).toEqual([false, false, false, false]);
  });
});

describe('toCameraError', () => {
  it('maps NotAllowedError to denied and the rest to missing', () => {
    expect(toCameraError(Object.assign(new Error(), { name: 'NotAllowedError' })).kind).toBe('denied');
    expect(toCameraError(new Error('timeout')).kind).toBe('missing');
  });
});

const always = () => true;
const named = (name: string) => Object.assign(new Error(name), { name });

describe('openWithFallback', () => {
  function devices(list: { deviceId: string; label: string }[], labelsAfterOpen = false) {
    const log: (string | undefined)[] = [];
    const closed: string[] = [];
    let granted = !labelsAfterOpen;
    return {
      log,
      closed,
      api: {
        async open(id?: string) {
          log.push(id);
          const d = id === undefined ? list[0] : list.find((x) => x.deviceId === id);
          if (!d) throw Object.assign(new Error(), { name: 'OverconstrainedError' });
          granted = true;
          return d;
        },
        list: async () => list.map((d) => ({ ...d, label: granted ? d.label : '' })),
        close: (d: { deviceId: string }) => void closed.push(d.deviceId),
      },
    };
  }

  it('takes the exact id', async () => {
    const d = devices([CAM, OTHER]);
    await expect(openWithFallback({ cameraId: 'cam-2', label: null }, d.api, always)).resolves.toEqual(OTHER);
  });

  it('falls back to the label', async () => {
    const d = devices([CAM, OTHER]);
    await expect(openWithFallback({ cameraId: 'old', label: 'USB Cam' }, d.api, always)).resolves.toEqual(OTHER);
    expect(d.log).toEqual(['old', 'cam-2']);
  });

  it('finds the label when labels appear only after a first open', async () => {
    const d = devices([CAM, OTHER], true);
    await expect(openWithFallback({ cameraId: 'old', label: 'USB Cam' }, d.api, always)).resolves.toEqual(OTHER);
    expect(d.closed).toEqual(['cam-1']);
  });

  it('ends on the default camera', async () => {
    const d = devices([CAM]);
    await expect(openWithFallback({ cameraId: 'old', label: 'Gone' }, d.api, always)).resolves.toEqual(CAM);
  });

  it('stops at a refused permission', async () => {
    const d = devices([CAM]);
    d.api.open = async () => {
      throw Object.assign(new Error(), { name: 'NotAllowedError' });
    };
    await expect(openWithFallback({ cameraId: 'cam-1', label: null }, d.api, always)).rejects.toMatchObject({ kind: 'denied' });
  });
});

describe('openWithFallback failures', () => {
  /** The WebKit path: labels show only after the default camera is open. */
  function late(over: { listFails?: boolean; lateError?: string }) {
    let granted = false;
    const closed: string[] = [];
    const api = {
      async open(id?: string) {
        if (id === 'old') throw named('OverconstrainedError');
        if (id === 'cam-2' && over.lateError) throw named(over.lateError);
        granted = true;
        return id === 'cam-2' ? OTHER : CAM;
      },
      async list() {
        if (!granted) return [{ deviceId: 'cam-1', label: '' }];
        if (over.listFails) throw named('InvalidStateError');
        return [CAM, OTHER];
      },
      close: (h: { deviceId: string }) => void closed.push(h.deviceId),
    };
    return { closed, run: () => openWithFallback({ cameraId: 'old', label: 'USB Cam' }, api, always) };
  }

  it('returns the default camera when the list fails', async () => {
    const d = late({ listFails: true });
    await expect(d.run()).resolves.toEqual(CAM);
    expect(d.closed).toEqual([]);
  });

  it('returns the default camera when the late device is not there', async () => {
    const d = late({ lateError: 'NotFoundError' });
    await expect(d.run()).resolves.toEqual(CAM);
    expect(d.closed).toEqual([]);
  });

  it.each([['NotReadableError', 'missing'], ['NotAllowedError', 'denied']])(
    'closes the default camera when the late device fails with %s',
    async (lateError, kind) => {
      const d = late({ lateError });
      await expect(d.run()).rejects.toMatchObject({ kind });
      expect(d.closed).toEqual(['cam-1']);
    },
  );

  it('does not move on from a busy camera', async () => {
    const tried: (string | undefined)[] = [];
    const api = {
      async open(id?: string): Promise<typeof CAM> {
        tried.push(id);
        throw named('NotReadableError');
      },
      list: async () => [CAM, OTHER],
      close() {},
    };
    await expect(openWithFallback({ cameraId: 'cam-1', label: 'USB Cam' }, api, always)).rejects.toMatchObject({ kind: 'missing' });
    expect(tried).toEqual(['cam-1']);
  });

  it('does not try the same device twice', async () => {
    const tried: (string | undefined)[] = [];
    const api = {
      async open(id?: string) {
        tried.push(id);
        if (id !== undefined) throw named('OverconstrainedError');
        return CAM;
      },
      list: async () => [CAM, OTHER],
      close() {},
    };
    await openWithFallback({ cameraId: 'cam-2', label: 'USB Cam' }, api, always);
    expect(tried).toEqual(['cam-2', undefined]);
  });

  it('stops the chain once the camera is not wanted', async () => {
    let wanted = true;
    const tried: (string | undefined)[] = [];
    const api = {
      async open(id?: string): Promise<typeof CAM> {
        tried.push(id);
        wanted = false;
        throw named('OverconstrainedError');
      },
      list: async () => [CAM, OTHER],
      close() {},
    };
    await expect(openWithFallback({ cameraId: 'old', label: 'USB Cam' }, api, () => wanted)).rejects.toBeInstanceOf(CameraUnwanted);
    expect(tried).toEqual(['old']);
  });

  it('closes a stream that arrives too late', async () => {
    let wanted = true;
    const closed: string[] = [];
    const api = {
      async open() {
        wanted = false;
        return CAM;
      },
      list: async () => [CAM],
      close: (h: { deviceId: string }) => void closed.push(h.deviceId),
    };
    await expect(openWithFallback({ cameraId: null, label: null }, api, () => wanted)).rejects.toBeInstanceOf(CameraUnwanted);
    expect(closed).toEqual(['cam-1']);
  });
});

describe('nothing opens while it is not wanted', () => {
  it('holds a probe during a pause and runs it once after resume', async () => {
    const t = await setup({ device: OTHER });
    t.authority.togglePause();
    await t.deviceChange();
    await t.deviceChange();
    await t.tick(30);
    expect(t.src.wants).toHaveLength(1);
    t.authority.togglePause();
    await settle();
    await t.tick(30);
    expect(t.src.wants).toHaveLength(2);
    expect(t.src.isOpen).toBe(false);
  });

  it('holds a probe during a call', async () => {
    const t = await setup({ device: OTHER });
    t.authority.dispatch({ type: 'mic', now: t.clock.now, busy: true });
    await t.deviceChange();
    await t.tick(30);
    expect(t.src.wants).toHaveLength(1);
    t.authority.dispatch({ type: 'mic', now: t.clock.now, busy: false });
    await t.tick(30);
    expect(t.src.wants).toHaveLength(2);
  });

  it('opens no second camera when a slow open fails during a pause', async () => {
    const t = await setup({ hold: true });
    t.authority.patchSettings({ cameraId: 'cam-9' });
    t.authority.togglePause();
    t.src.error = new CameraError('missing');
    t.src.release();
    await settle();
    await t.tick(30);
    expect(t.src.wants).toHaveLength(1);
  });

  it('tells the source when the camera stopped being wanted', async () => {
    const t = await setup({ hold: true });
    expect(t.src.stillWanted()).toBe(true);
    t.authority.togglePause();
    expect(t.src.stillWanted()).toBe(false);
  });

  it('reopens after an abandoned open once it is wanted again', async () => {
    const t = await setup({ hold: true });
    t.src.error = new CameraUnwanted() as unknown as CameraError;
    t.src.release();
    await Promise.resolve();
    t.src.error = null;
    t.src.hold = false;
    await settle();
    expect(t.src.isOpen).toBe(true);
    expect(t.authority.getState().session.camera).toBe('ok');
  });

  it('opens at once on resume, whatever the camera status was', async () => {
    const t = await setup();
    t.src.lose();
    t.authority.togglePause();
    await t.deviceChange();
    expect(t.src.wants).toHaveLength(1);
    t.authority.togglePause();
    await settle();
    expect(t.src.isOpen).toBe(true);
  });
});

describe('probe rate', () => {
  it('stays bounded when the opens themselves fire devicechange', async () => {
    const t = await setup({ device: OTHER });
    const open = t.src.source.open;
    let events = 0;
    t.src.source.open = (...args) => {
      for (let i = 0; i < 2 && events < 200; i++, events++) queueMicrotask(() => t.devices.fire());
      return open(...args);
    };
    await t.deviceChange();
    for (let i = 0; i < 50; i++) await settle();
    expect(t.src.wants).toHaveLength(2);
  });

  it('handles a devicechange from inside the window on a later tick', async () => {
    const t = await setup({ device: OTHER });
    await t.deviceChange();
    t.src.device = CAM;
    await t.deviceChange();
    expect(t.src.wants).toHaveLength(2);
    await t.tick(Math.ceil(PROBE_INTERVAL_MS / 1500));
    expect(t.src.wants).toHaveLength(3);
    expect(t.authority.mode()).toBe('monitoring');
  });
});

describe('devicechange while the camera cannot be opened', () => {
  it('opens a bounded number of times when every failure raises devicechange', async () => {
    const t = await setup({ start: false });
    t.src.error = new CameraError('missing');
    const open = t.src.source.open;
    t.src.source.open = async (...args) => {
      if (t.src.wants.length < 500) t.devices.fire();
      return open(...args);
    };
    t.engine.start();
    for (let i = 0; i < 20; i++) await settle();
    expect(t.src.wants.length).toBeLessThanOrEqual(3);
  });

  it('keeps a change from inside the window for a later tick', async () => {
    const t = await setup();
    t.src.lose();
    t.src.error = new CameraError('missing');
    await t.deviceChange();
    t.src.error = null;
    await t.deviceChange();
    expect(t.authority.mode()).toBe('no-camera');
    await t.tick(Math.ceil(PROBE_INTERVAL_MS / 1500));
    expect(t.authority.mode()).toBe('monitoring');
  });

  it('recovers when the clock was set back after a probe', async () => {
    const t = await setup({ device: OTHER });
    await t.deviceChange();
    t.clock.now -= 3_600_000;
    t.src.device = CAM;
    await t.deviceChange();
    expect(t.authority.mode()).toBe('monitoring');
  });
});

describe('inference during calibration', () => {
  it('runs only while capturing', async () => {
    const t = await setup({ start: false, hold: true });
    let grabs = 0;
    const grab = t.src.source.grab;
    t.src.source.grab = () => {
      grabs += 1;
      return grab();
    };
    t.engine.start();
    t.engine.enterCalibrate();
    await t.frame();
    expect(grabs).toBe(0);
    t.src.release();
    await settle();
    await t.frame();
    expect(grabs).toBe(1);
    for (let i = 0; i < 30; i++) await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('saved');
    const saved = grabs;
    for (let i = 0; i < 20; i++) await t.frame();
    expect(grabs).toBe(saved);
  });
});

describe('a camera that is busy for a moment', () => {
  it('comes back by itself with the old baseline', async () => {
    let busy = true;
    const t = await setup({ start: false });
    t.src.devices = {
      async open(id?: string) {
        if (id === 'cam-1' && busy) throw named('NotReadableError');
        return id === 'cam-1' ? CAM : OTHER;
      },
      list: async () => [OTHER, CAM],
      close() {},
    };
    t.engine.start();
    await settle();
    expect(t.authority.mode()).toBe('no-camera');
    busy = false;
    await t.tick(RETRY_CAMERA_TICKS);
    expect(t.authority.mode()).toBe('monitoring');
    expect(t.authority.getState().baseline).toEqual(BASELINE);
  });
});

describe('redo with a frozen camera', () => {
  it('reopens the camera when the last capture got no fresh frame', async () => {
    const t = await setup();
    t.src.fresh = false;
    t.engine.enterCalibrate();
    for (let i = 0; i < 30; i++) await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('failed');
    t.engine.redoCalibration();
    await settle();
    expect(t.src.closes).toBe(1);
    expect(t.src.wants).toHaveLength(2);
    t.src.fresh = true;
    for (let i = 0; i < 30; i++) await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('saved');
    t.engine.redoCalibration();
    expect(t.src.wants).toHaveLength(2);
  });
});

describe('a detector that throws', () => {
  function factory() {
    const made: { closed: boolean }[] = [];
    const state = { broken: false };
    const create = async () => {
      const lm = {
        closed: false,
        close() {
          lm.closed = true;
        },
        detect: () => {
          if (state.broken) throw new Error('context lost');
          return UPRIGHT;
        },
      };
      made.push(lm);
      return lm;
    };
    return { made, state, detector: createDetector(create) };
  }

  it('is closed and replaced on the next load', async () => {
    const f = factory();
    await f.detector.load();
    f.state.broken = true;
    expect(() => f.detector.run((l) => l.detect())).toThrow('context lost');
    expect(f.made[0].closed).toBe(true);
    expect(f.detector.run((l) => l.detect())).toBeNull();
    f.state.broken = false;
    await f.detector.load();
    f.detector.verify((l) => l.detect());
    expect(f.made).toHaveLength(2);
    expect(f.detector.run((l) => l.detect())).toEqual({ value: UPRIGHT });
  });

  it('turns the camera missing when the replacement throws too, until one works', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = factory();
    const t = await setup({ start: false });
    const open = t.src.source.open;
    t.src.source.open = async (...args) => {
      await f.detector.load();
      const found = await open(...args);
      try {
        f.detector.verify((l) => l.detect());
      } catch {
        t.src.source.close();
        throw new CameraError('missing');
      }
      return found;
    };
    t.src.source.grab = () => {
      const found = f.detector.run((l) => l.detect());
      return found ? { fresh: true, metrics: found.value } : { fresh: false, metrics: null };
    };
    t.engine.start();
    await settle();
    f.state.broken = true;
    await t.tick(STALE_REOPEN_TICKS + 1);
    expect(t.authority.mode()).toBe('no-camera');
    await t.tick(RETRY_CAMERA_TICKS * 3);
    expect(t.authority.mode()).toBe('no-camera');
    f.state.broken = false;
    await t.tick(RETRY_CAMERA_TICKS + 1); // one more: the reopened camera has to show a fresh picture
    expect(t.authority.mode()).toBe('monitoring');
  });
});

/** Seeded, so that a failure can be run again. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

describe('a frozen picture', () => {
  async function frozen(n = STALE_REOPEN_TICKS * 2) {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = await setup();
    const dispatched = vi.spyOn(t.authority, 'dispatch');
    const reported = () => dispatched.mock.calls.filter(([e]) => e.type === 'camera' && e.status === 'missing').length;
    t.src.fresh = false;
    await t.tick(n);
    return { ...t, reported };
  }
  const status = (t: { authority: ReturnType<typeof createAuthority> }) => t.authority.getState().session.camera;

  it('is reported after a reopen that brings no picture either, and only once', async () => {
    const t = await frozen(STALE_REOPEN_TICKS * 2 - 1);
    expect(t.src.wants).toHaveLength(2);
    expect(status(t)).toBe('ok');
    await t.tick();
    expect(status(t)).toBe('missing');
    expect(t.authority.mode()).toBe('no-camera');
    await t.tick(100);
    expect(t.reported()).toBe(1);
    expect(t.authority.mode()).toBe('no-camera');
  });

  it('is reopened every RETRY_CAMERA_TICKS once reported', async () => {
    const t = await frozen();
    const opens = t.src.wants.length;
    await t.tick(RETRY_CAMERA_TICKS * 3);
    expect(t.src.wants).toHaveLength(opens + 3);
    expect(t.src.closes).toBe(t.src.wants.length - 1);
    expect(t.src.isOpen).toBe(true);
    expect(status(t)).toBe('missing');
  });

  it('ends with the first fresh picture, and can freeze again', async () => {
    const t = await frozen();
    t.src.fresh = true;
    await t.tick();
    expect(t.authority.mode()).toBe('monitoring');
    t.src.fresh = false;
    await t.tick(STALE_REOPEN_TICKS * 2 - 1);
    expect(status(t)).toBe('ok');
    await t.tick();
    expect(status(t)).toBe('missing');
  });

  it('never shows for a stall that heals on the first reopen', async () => {
    const t = await frozen(STALE_REOPEN_TICKS);
    await t.tick(); // the new stream needs one picture to prove it moves
    t.src.fresh = true;
    await t.tick(RETRY_CAMERA_TICKS * 2);
    expect(t.reported()).toBe(0);
    expect(t.authority.mode()).toBe('monitoring');
  });

  it.each(['enterStretch', 'enterCalibrate'] as const)('is not reopened by %s, whose frames end it', async (enter) => {
    const t = await frozen();
    const opens = t.src.wants.length;
    t.engine[enter]();
    await settle();
    expect(t.src.wants).toHaveLength(opens);
    t.src.fresh = true;
    await t.frame();
    expect(status(t)).toBe('ok');
  });

  it('is ended by a background tick while a view grabs nothing', async () => {
    const t = await frozen();
    t.engine.enterCalibrate();
    for (let i = 0; i < 30; i++) await t.frame();
    expect(t.engine.ui().calibration.phase).toBe('failed');
    t.src.fresh = true;
    await t.tick();
    expect(status(t)).toBe('ok');
    expect(t.authority.mode()).toBe('calibrating');
  });

  it('is not reopened by a device change', async () => {
    const t = await frozen();
    const opens = t.src.wants.length;
    t.clock.now += PROBE_INTERVAL_MS;
    await t.deviceChange();
    await t.tick(Math.ceil(PROBE_INTERVAL_MS / 1500) + 1);
    expect(t.src.wants).toHaveLength(opens);
  });

  it('is forgotten when the camera is closed for a pause', async () => {
    const t = await frozen();
    t.authority.togglePause();
    t.authority.togglePause();
    await settle();
    expect(status(t)).toBe('ok');
  });

  it('is forgotten when the camera is closed for a call', async () => {
    const t = await frozen();
    t.authority.dispatch({ type: 'mic', now: t.clock.now, busy: true });
    expect(t.src.isOpen).toBe(false);
    t.authority.dispatch({ type: 'mic', now: t.clock.now, busy: false });
    await t.tick(10);
    expect(status(t)).toBe('ok');
  });

  it('is forgotten when the user chooses a camera', async () => {
    const t = await frozen();
    t.authority.patchSettings({ cameraId: 'cam-1' });
    await settle();
    expect(status(t)).toBe('ok');
  });

  it('is forgotten on stop', async () => {
    const t = await frozen();
    t.engine.stop();
    t.engine.start();
    await settle();
    expect(status(t)).toBe('ok');
  });

  it('closes once when the camera is lost, and needs a fresh picture after the replug', async () => {
    const t = await frozen();
    const closes = t.src.closes;
    t.src.lose();
    expect(t.src.closes).toBe(closes + 1);
    await t.deviceChange();
    expect(t.src.isOpen).toBe(true);
    expect(status(t)).toBe('missing');
    t.src.fresh = true;
    await t.tick();
    expect(t.authority.mode()).toBe('monitoring');
  });

  it('keeps the invariants through any order of events', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed);
      const t = await setup();
      let gotFresh = false;
      const grab = t.src.source.grab;
      t.src.source.grab = () => {
        const picture = grab();
        gotFresh ||= picture.fresh;
        return picture;
      };
      const mic = (busy: boolean) => t.authority.dispatch({ type: 'mic', now: t.clock.now, busy });
      const ticks = async (fresh: boolean, n: number) => {
        t.src.fresh = fresh;
        await t.tick(n);
      };
      const steps: Record<string, () => unknown> = {
        fresh: () => ticks(true, 1),
        frozen: () => ticks(false, 1 + Math.floor(next() * 25)),
        freshFrame: () => ((t.src.fresh = true), t.frame()),
        frozenFrame: () => ((t.src.fresh = false), t.frame()),
        pause: () => t.authority.togglePause(),
        micBusy: () => mic(true),
        micFree: () => mic(false),
        calibrate: () => t.engine.enterCalibrate(),
        redo: () => t.engine.redoCalibration(),
        stretch: () => t.engine.enterStretch(),
        leave: () => t.engine.leave(),
        deviceChange: () => t.deviceChange(),
        lose: () => t.src.lose(),
        failingOpens: () => (t.src.error = t.src.error ? null : new CameraError('missing')),
        chooseCamera: () =>
          t.authority.patchSettings({ cameraId: t.authority.getState().settings.cameraId ? null : 'cam-1' }),
      };
      const names = Object.keys(steps);
      const history: string[] = [];
      const wanted = () =>
        cameraWanted(deriveMode({ ...t.authority.getState().session, camera: 'ok' }, t.clock.now));
      const check = () => {
        const where = `seed ${seed}: ${history.join(' ')}`;
        if (t.src.isOpen) expect(wanted(), where).toBe(true);
        if (gotFresh) expect(t.authority.getState().session.camera, where).not.toBe('missing');
      };
      for (let i = 0; i < 80; i++) {
        const name = names[Math.floor(next() * names.length)];
        history.push(name);
        gotFresh = false;
        await steps[name]();
        await settle();
        check();
      }
      // Only frozen pictures from here on, with nothing in the way of the camera.
      t.src.error = null;
      t.engine.leave();
      if (t.authority.mode() === 'paused') t.authority.togglePause();
      mic(false);
      t.src.fresh = false;
      t.clock.now += CALL_RESUME_MS;
      await settle();
      let healthy = 0;
      let longest = 0;
      for (let i = 0; i < STALE_REOPEN_TICKS * 6; i++) {
        await t.tick();
        healthy = t.authority.mode() === 'no-camera' ? 0 : healthy + 1;
        longest = Math.max(longest, healthy);
      }
      const where = `seed ${seed}: ${history.join(' ')}`;
      expect(longest, where).toBeLessThanOrEqual(STALE_REOPEN_TICKS * 2 + 1);
      expect(t.authority.mode(), where).toBe('no-camera');
      t.engine.stop();
    }
  }, 30_000); // every tick waits a turn of the event loop
});

describe('what the log is told about the camera', () => {
  it('warns when a stale picture reopens it, and when it is lost', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = await setup();
    t.src.fresh = false;
    await t.tick(STALE_REOPEN_TICKS);
    expect(warn).toHaveBeenCalledTimes(1);
    t.src.lose();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
