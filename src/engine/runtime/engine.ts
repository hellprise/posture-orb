// PURE: no Tauri, React or DOM imports. Every rule of the runtime lives here; the browser parts are injected.
import type { Authority } from '../../state/authority';
import type { TickInput } from '../../state/reducer';
import type { CalibrationUi, StretchUi } from '../../ui/popover/model';
import { CALIBRATION_MS, summarizeCalibration } from '../core/calibration';
import { cameraWanted, deriveMode } from '../core/session';
import { TUCK_IPD_RATIO, stretchPhase, targetReached } from '../core/stretch';
import type { HeadMetrics } from '../core/types';
import { CameraError, CameraUnwanted, type FrameSource } from './frameSource';

export const STALE_REOPEN_TICKS = 10;
export const RETRY_CAMERA_TICKS = 20;
/** Opening a camera can itself raise `devicechange`, so probes for another one are spaced out. */
export const PROBE_INTERVAL_MS = 10_000;

export interface EngineDeps {
  source: FrameSource;
  authority: Authority;
  now(): number;
  onTick(cb: () => void): () => void;
  realtime(cb: () => void): () => void;
  onDeviceChange(cb: () => void): () => void;
  onFire(level: 'mild' | 'severe'): void;
  /** What a background tick saw, once the authority has it. */
  onSample?(s: TickInput): void;
}

export interface Engine {
  start(): void;
  stop(): void;
  enterCalibrate(): void;
  redoCalibration(): void;
  enterStretch(): void;
  leave(): void;
  ui(): {
    calibration: CalibrationUi;
    stretch: StretchUi | null;
    /** null unless open. */
    camera: { deviceId: string; label: string } | null;
  };
  subscribe(fn: () => void): () => void;
}

const NOT_CALIBRATING: CalibrationUi = { phase: 'opening', secondsLeft: CALIBRATION_MS / 1000 };

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function createEngine(d: EngineDeps): Engine {
  const { source, authority } = d;

  let running = false;
  let camera: 'closed' | 'opening' | 'open' = 'closed';
  let device = { deviceId: '', label: '' };
  let chosenCameraId: string | null = null;
  let staleTicks = 0;
  /**
   * Set when a stale picture makes the camera reopen, until a fresh one arrives: a successful open does not show that
   * the camera works. Meanwhile the camera can be open with the status `missing`.
   */
  let unproven = false;
  let unprovenTicks = 0;
  let retryTicks = 0;
  let deviceChanged = false;
  let probePending = false;
  let lastProbeAt = -Infinity;
  let wasWanted = false;
  /** The last finished capture got no fresh frame. */
  let captureBlind = false;

  let view: 'calibrate' | 'stretch' | null = null;
  let calibration = NOT_CALIBRATING;
  let samples: (HeadMetrics | null)[] = [];
  let captureStart = 0;
  let stretch: StretchUi | null = null;
  let stretchStart = 0;

  let unsubscribe: (() => void)[] = [];
  let stopRealtime: (() => void) | null = null;
  const listeners = new Set<() => void>();
  let depth = 0;
  let dirty = false;

  /** Listeners hear about everything that changed inside `fn` once, after it. */
  function batch(fn: () => void): void {
    depth += 1;
    try {
      fn();
    } finally {
      depth -= 1;
      if (depth === 0 && dirty) {
        dirty = false;
        for (const listener of [...listeners]) listener();
      }
    }
  }

  function setCalibration(next: CalibrationUi): void {
    if (next.phase === calibration.phase && next.secondsLeft === calibration.secondsLeft) return;
    calibration = next;
    dirty = true;
  }

  function setStretch(next: StretchUi | null): void {
    const same =
      next !== null &&
      stretch !== null &&
      (Object.keys(next) as (keyof StretchUi)[]).every((k) => next[k] === stretch![k]);
    if (same || next === stretch) return;
    stretch = next;
    dirty = true;
  }

  /** A camera that is off counts as ok here, or nothing would ever try it again. */
  function wanted(): boolean {
    const { session } = authority.getState();
    return cameraWanted(deriveMode({ ...session, camera: 'ok' }, d.now()));
  }

  /** Not paused and not on a call (or asked for by a view), whatever the camera and baseline say. */
  function allowed(): boolean {
    const { session } = authority.getState();
    return cameraWanted(deriveMode({ ...session, camera: 'ok', hasBaseline: true }, d.now()));
  }

  /** The one gate for every open, during it as well as before. */
  const openable = () => running && allowed() && (wanted() || stranded());

  /** There is a baseline, but the last camera opened was not the one it was taken with. */
  function stranded(): boolean {
    const { baseline, session } = authority.getState();
    return baseline !== null && !session.hasBaseline;
  }

  function setCameraState(next: typeof camera): void {
    if (camera === next) return;
    camera = next;
    dirty = true;
  }

  function close(): void {
    source.close();
    staleTicks = 0;
    setCameraState('closed');
  }

  function open(): void {
    if (!running || camera !== 'closed') return;
    if (!openable()) {
      if (stranded()) probePending = true; // runs when the pause or the call ends
      return;
    }
    const { settings, baseline } = authority.getState();
    const requested = settings.cameraId;
    const want =
      requested !== null
        ? { cameraId: requested, label: settings.cameraLabel }
        : { cameraId: baseline?.cameraId || null, label: baseline?.cameraLabel ?? null };
    retryTicks = 0;
    setCameraState('opening');
    new Promise<{ deviceId: string; label: string }>((resolve) => resolve(source.open(want, openable))).then(
      (opened) => batch(() => onOpened(opened, requested)),
      (e: unknown) => batch(() => onOpenFailed(e, requested)),
    );
  }

  const choiceChanged = (requested: string | null) => authority.getState().settings.cameraId !== requested;

  function onOpened(opened: { deviceId: string; label: string }, requested: string | null): void {
    if (!running || choiceChanged(requested)) {
      close();
      open();
      return;
    }
    device = opened;
    setCameraState('open');
    staleTicks = 0;
    // The device first: until the status is ok, the mode cannot turn to monitoring on the previous camera's verdict.
    authority.setCamera(opened);
    if (!unproven) authority.dispatch({ type: 'camera', status: 'ok' });
    if (view === 'calibrate' && calibration.phase === 'opening' && isOpen()) beginCapture();
    reconcile();
    afterOpen();
  }

  function onOpenFailed(e: unknown, requested: string | null): void {
    setCameraState('closed');
    if (!running) return;
    if (choiceChanged(requested)) {
      open();
      return;
    }
    // Given up on the way: nothing is wrong with the camera. It may be wanted again by now.
    if (e instanceof CameraUnwanted) open();
    else authority.dispatch({ type: 'camera', status: e instanceof CameraError ? e.kind : 'missing' });
    afterOpen();
  }

  /** A device that appeared while an open was in flight may be the one that open was missing. */
  function afterOpen(): void {
    if (!deviceChanged) return;
    deviceChanged = false;
    handleDeviceChange();
  }

  // Read through a function: calls in between change `camera`, which narrowing does not see.
  const isOpen = () => camera === 'open';

  /** The camera is open exactly while the session wants it. */
  function reconcile(): void {
    if (!running) return;
    const { settings, session } = authority.getState();
    const switched = settings.cameraId !== chosenCameraId;
    if (switched) {
      chosenCameraId = settings.cameraId;
      unproven = false;
      if (view === 'calibrate') setCalibration(NOT_CALIBRATING);
      if (camera === 'open') close();
    }
    const now = wanted();
    const rose = now && !wasWanted;
    wasWanted = now;
    if (!now) unproven = false; // whatever is opened next starts afresh
    if (camera === 'open' && !now) close();
    else if (camera === 'closed') {
      // Wanted again (resume, end of a call): open at once, even a camera that was off.
      if ((now && (rose || switched || session.camera === 'ok')) || (switched && stranded())) open();
      else probe();
    }
  }

  const off = () => authority.getState().session.camera !== 'ok';

  /**
   * Looks once whether a camera that is off, or the baseline's, is back. Stays pending until it is allowed and due.
   * `Math.abs`: a clock set back must not hold it for as long as it was moved.
   */
  function probe(): void {
    if (!probePending) return;
    // An open camera that is off has a frozen picture: that is for the stale reopen, not for a probe.
    if (!stranded() && (!off() || camera === 'open')) {
      probePending = false;
      return;
    }
    if (camera !== 'closed' || !allowed() || Math.abs(d.now() - lastProbeAt) < PROBE_INTERVAL_MS) return;
    probePending = false;
    lastProbeAt = d.now();
    open();
  }

  function handleDeviceChange(): void {
    if (!running) return;
    if (camera === 'opening') {
      deviceChanged = true;
      return;
    }
    if (stranded() || (camera === 'closed' && off() && wanted())) {
      probePending = true;
      probe();
    }
  }

  function handleLost(): void {
    if (!running || camera !== 'open') return;
    console.warn('the camera was lost');
    close();
    retryTicks = 0;
    if (view === 'calibrate' && calibration.phase === 'capturing') setCalibration({ phase: 'failed', secondsLeft: 0 });
    authority.dispatch({ type: 'camera', status: 'missing' });
  }

  /** A detector that throws counts as a stale picture, so the camera gets reopened. */
  function grab(): { fresh: boolean; metrics: HeadMetrics | null } {
    try {
      const picture = source.grab();
      if (picture.fresh) prove();
      return picture;
    } catch (e) {
      console.warn('could not read the camera', e);
      return { fresh: false, metrics: null };
    }
  }

  function prove(): void {
    if (!unproven) return;
    unproven = false;
    staleTicks = 0;
    authority.dispatch({ type: 'camera', status: 'ok' });
  }

  function beginCapture(): void {
    samples = [];
    captureStart = d.now();
    setCalibration({ phase: 'capturing', secondsLeft: CALIBRATION_MS / 1000 });
  }

  function advanceCapture(): void {
    if (calibration.phase !== 'capturing') return;
    const now = d.now();
    const elapsed = now - captureStart;
    if (!Number.isFinite(elapsed)) return;
    if (elapsed < CALIBRATION_MS) {
      setCalibration({ phase: 'capturing', secondsLeft: Math.ceil((CALIBRATION_MS - elapsed) / 1000) });
      return;
    }
    captureBlind = samples.length === 0;
    const result = summarizeCalibration(samples, device.deviceId, now);
    if (result.ok) authority.setBaseline({ ...result.baseline, cameraLabel: device.label });
    setCalibration({ phase: result.ok ? 'saved' : 'failed', secondsLeft: 0 });
  }

  /** `metrics` is undefined when there is no new picture: the last pose stays on screen. */
  function advanceStretch(metrics?: HeadMetrics | null): void {
    if (view !== 'stretch' || stretch === null) return;
    const elapsed = (d.now() - stretchStart) / 1000;
    if (!Number.isFinite(elapsed)) return;
    const phase = stretchPhase(elapsed);
    const next: StretchUi = {
      ...stretch,
      index: phase.index,
      stepLeftSec: phase.stepLeftSec,
      totalLeftSec: phase.totalLeftSec,
      reached: phase.index === stretch.index && stretch.reached,
    };
    const { baseline } = authority.getState();
    if (metrics === null) next.reached = false;
    else if (metrics && baseline) {
      next.reached = targetReached(phase.stepId, metrics, baseline);
      next.rollDeg = metrics.rollDeg - baseline.rollDeg;
      next.tuck = clamp01((1 - metrics.ipd / baseline.ipd) / (1 - TUCK_IPD_RATIO));
    }
    if (phase.done) next.reached = false;
    setStretch(next);
    if (phase.done) {
      // The finished values stay until `leave`, so the view does not jump back to the start.
      view = null;
      syncRealtime();
      authority.dispatch({ type: 'activity', activity: 'idle' });
    }
  }

  function onFrame(): void {
    batch(() => {
      if (view === null) return;
      // Calibrate needs pictures only while it captures; the preview runs without inference.
      const needed = view === 'stretch' || calibration.phase === 'capturing';
      const picture = camera === 'open' && needed ? grab() : null;
      if (view === 'calibrate') {
        if (picture?.fresh) samples.push(picture.metrics);
        advanceCapture();
      } else {
        advanceStretch(picture?.fresh ? picture.metrics : undefined);
      }
    });
  }

  function onBackgroundTick(): void {
    batch(() => {
      // Frames stop while the popover is hidden, so both timers also run from here.
      if (view === 'calibrate') advanceCapture();
      advanceStretch();

      if (camera === 'closed' && authority.getState().session.camera !== 'ok' && openable()) {
        retryTicks += 1;
        if (retryTicks >= RETRY_CAMERA_TICKS) open();
      } else retryTicks = 0;
      probe();

      // An unproven camera is also read under a view, whose frames may have stopped or not be read at all.
      const seen = camera === 'open' && (view === null || unproven) ? grab() : null;
      const picture = view === null ? seen : null;
      if (picture) staleTicks = picture.fresh ? 0 : staleTicks + 1;
      if (unproven) {
        unprovenTicks += 1;
        if (unprovenTicks >= STALE_REOPEN_TICKS && !off()) authority.dispatch({ type: 'camera', status: 'missing' });
      }
      const sample = { now: d.now(), fresh: picture?.fresh ?? false, metrics: picture?.metrics ?? null };
      const fire = authority.tick(sample);
      if (fire) d.onFire(fire);
      d.onSample?.(sample);

      const reopenAfter = unproven && off() ? RETRY_CAMERA_TICKS : STALE_REOPEN_TICKS;
      if (staleTicks >= reopenAfter && camera === 'open') {
        console.warn('the camera picture stopped, reopening it');
        if (!unproven) {
          unproven = true;
          unprovenTicks = 0;
        }
        close();
        open();
      }
    });
  }

  function syncRealtime(): void {
    const needed = running && view !== null;
    if (needed && !stopRealtime) stopRealtime = d.realtime(onFrame);
    else if (!needed && stopRealtime) {
      stopRealtime();
      stopRealtime = null;
    }
  }

  function enter(next: 'calibrate' | 'stretch'): void {
    batch(() => {
      view = next;
      captureBlind = false;
      staleTicks = 0;
      samples = [];
      setCalibration(NOT_CALIBRATING);
      if (next === 'stretch') {
        stretchStart = d.now();
        const { index, stepLeftSec, totalLeftSec } = stretchPhase(0);
        setStretch({ index, stepLeftSec, totalLeftSec, reached: false, rollDeg: 0, tuck: 0 });
      } else setStretch(null);
      syncRealtime();
      authority.dispatch({ type: 'activity', activity: next === 'calibrate' ? 'calibrating' : 'stretching' });
      // The user is looking: try a camera that is off now, not on the next retry.
      if (camera === 'closed' && wanted()) open();
      else if (next === 'calibrate' && camera === 'open' && calibration.phase === 'opening') beginCapture();
    });
  }

  function leave(): void {
    batch(() => {
      view = null;
      samples = [];
      setCalibration(NOT_CALIBRATING);
      setStretch(null);
      syncRealtime();
      authority.dispatch({ type: 'activity', activity: 'idle' });
    });
  }

  return {
    start() {
      if (running) return;
      running = true;
      wasWanted = false;
      chosenCameraId = authority.getState().settings.cameraId;
      unsubscribe = [
        authority.subscribe(() => batch(reconcile)),
        source.onLost(() => batch(handleLost)),
        d.onTick(onBackgroundTick),
        d.onDeviceChange(() => batch(handleDeviceChange)),
      ];
      syncRealtime();
      batch(reconcile);
    },
    stop() {
      if (!running) return;
      running = false; // first, so that leaving the view cannot open anything
      leave();
      deviceChanged = false;
      probePending = false;
      unproven = false;
      for (const off of unsubscribe) off();
      unsubscribe = [];
      // An open in flight is closed when it arrives.
      if (camera === 'open') batch(close);
    },
    enterCalibrate: () => enter('calibrate'),
    redoCalibration() {
      batch(() => {
        // A frozen picture does not thaw by itself: take a new stream.
        if (view === 'calibrate' && captureBlind && camera === 'open') close();
        enter('calibrate');
      });
    },
    enterStretch: () => enter('stretch'),
    leave,
    ui: () => ({ calibration, stretch, camera: camera === 'open' ? device : null }),
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
