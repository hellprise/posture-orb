import type { Mode } from './types';

export const PAUSE_MS = 3_600_000;
export const AWAY_AFTER_MS = 10_000;
export const CALL_RESUME_MS = 10_000;

export interface SessionState {
  pausedUntil: number | null;
  autoPause: boolean;
  noFaceSince: number | null;
  micBusy: boolean;
  micFreeAt: number | null;
  activity: 'idle' | 'calibrating' | 'stretching';
  camera: 'ok' | 'denied' | 'missing';
  hasBaseline: boolean;
}

export const INITIAL_SESSION: SessionState = {
  pausedUntil: null,
  autoPause: true,
  noFaceSince: null,
  micBusy: false,
  micFreeAt: null,
  activity: 'idle',
  camera: 'ok',
  hasBaseline: false,
};

export type SessionEvent =
  | { type: 'observe'; now: number; face: boolean }
  | { type: 'clock'; now: number }
  | { type: 'pause'; now: number }
  | { type: 'resume' }
  | { type: 'mic'; now: number; busy: boolean }
  | { type: 'autoPause'; on: boolean }
  | { type: 'activity'; activity: SessionState['activity'] }
  | { type: 'camera'; status: SessionState['camera'] }
  | { type: 'baseline'; has: boolean };

export function reduceSession(s: SessionState, e: SessionEvent): SessionState {
  switch (e.type) {
    case 'observe':
      return { ...s, noFaceSince: e.face ? null : (s.noFaceSince ?? e.now) };
    case 'clock':
      return s.pausedUntil !== null && e.now >= s.pausedUntil ? { ...s, pausedUntil: null } : s;
    case 'pause':
      return { ...s, pausedUntil: e.now + PAUSE_MS };
    case 'resume':
      return { ...s, pausedUntil: null };
    case 'mic':
      return e.busy
        ? { ...s, micBusy: true, micFreeAt: null }
        : { ...s, micBusy: false, micFreeAt: e.now };
    case 'autoPause':
      return { ...s, autoPause: e.on };
    case 'activity':
      return {
        ...s,
        activity: e.activity,
        pausedUntil: e.activity === 'calibrating' ? null : s.pausedUntil,
      };
    case 'camera':
      return { ...s, camera: e.status };
    case 'baseline':
      return { ...s, hasBaseline: e.has };
  }
}

export function deriveMode(s: SessionState, now: number): Mode {
  const paused = s.pausedUntil !== null && s.pausedUntil > now;
  // With no view open a pause says the most: nobody expects a camera or an alert during it.
  if (paused && s.activity === 'idle') return 'paused';
  if (s.camera !== 'ok') return 'no-camera';
  if (s.activity === 'calibrating') return 'calibrating';
  if (!s.hasBaseline) return 'needs-calibration';
  if (s.activity === 'stretching') return 'stretching';
  if (paused) return 'paused';
  if (s.autoPause && (s.micBusy || (s.micFreeAt !== null && now - s.micFreeAt < CALL_RESUME_MS))) {
    return 'call';
  }
  if (s.autoPause && s.noFaceSince !== null && now - s.noFaceSince >= AWAY_AFTER_MS) return 'away';
  return 'monitoring';
}

export function cameraWanted(mode: Mode): boolean {
  return mode === 'monitoring' || mode === 'away' || mode === 'calibrating' || mode === 'stretching';
}
