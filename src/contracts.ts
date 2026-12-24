// PURE: no Tauri, React or DOM imports.
import type { Baseline, Level, Mode, Sensitivity } from './engine/core/types';

export type NotificationStyle = 'orb' | 'blur' | 'notch' | 'toast';
export type OrbLook = 'dots' | 'lines' | 'liquid' | 'wave' | 'blob' | 'quiet';
export type OrbCorner = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';

export interface Settings {
  style: NotificationStyle;
  orbLook: OrbLook;
  orbCorner: OrbCorner;
  glow: boolean;
  vibration: boolean;
  sound: boolean;
  autoPause: boolean;
  sensitivity: Sensitivity;
  cameraId: string | null;
  /** Ids can change between runs; the label finds the chosen camera again. */
  cameraLabel: string | null;
  blurMild: string;
  blurSevere: string;
  /** Metrics are logged and read out in the popover. */
  diagnostics: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  style: 'orb',
  orbLook: 'quiet',
  orbCorner: 'tl',
  glow: true,
  vibration: true,
  sound: false,
  autoPause: true,
  sensitivity: 'balanced',
  cameraId: null,
  cameraLabel: null,
  blurMild: '#F59E0B',
  blurSevere: '#EF4444',
  diagnostics: false,
};

const STYLES: readonly NotificationStyle[] = ['orb', 'blur', 'notch', 'toast'];
const LOOKS: readonly OrbLook[] = ['dots', 'lines', 'liquid', 'wave', 'blob', 'quiet'];
const CORNERS: readonly OrbCorner[] = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
const SENSITIVITIES: readonly Sensitivity[] = ['gentle', 'balanced', 'strict'];
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;
const MIN_IPD = 0.01;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.find((a) => a === v) ?? fallback;

const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

const colour = (v: unknown, fallback: string): string =>
  typeof v === 'string' && HEX_COLOUR.test(v) ? v : fallback;

/** Each field falls back to its default on its own; unknown keys are dropped. */
export function parseSettings(raw: unknown): Settings {
  const r = isRecord(raw) ? raw : {};
  const d = DEFAULT_SETTINGS;
  const cameraId = typeof r.cameraId === 'string' && r.cameraId !== '' ? r.cameraId : d.cameraId;
  return {
    style: oneOf(r.style, STYLES, d.style),
    orbLook: oneOf(r.orbLook, LOOKS, d.orbLook),
    orbCorner: oneOf(r.orbCorner, CORNERS, d.orbCorner),
    glow: flag(r.glow, d.glow),
    vibration: flag(r.vibration, d.vibration),
    sound: flag(r.sound, d.sound),
    autoPause: flag(r.autoPause, d.autoPause),
    sensitivity: oneOf(r.sensitivity, SENSITIVITIES, d.sensitivity),
    cameraId,
    cameraLabel: cameraId !== null && typeof r.cameraLabel === 'string' && r.cameraLabel !== '' ? r.cameraLabel : null,
    blurMild: colour(r.blurMild, d.blurMild),
    blurSevere: colour(r.blurSevere, d.blurSevere),
    diagnostics: flag(r.diagnostics, d.diagnostics),
  };
}

export function parseBaseline(raw: unknown): Baseline | null {
  if (!isRecord(raw)) return null;
  const { pitchDeg, rollDeg, noseY, ipd, cameraId, cameraLabel, at } = raw;
  if (!isFiniteNumber(pitchDeg) || !isFiniteNumber(rollDeg) || !isFiniteNumber(noseY)) return null;
  if (!isFiniteNumber(ipd) || ipd <= MIN_IPD || typeof cameraId !== 'string') return null;
  return {
    pitchDeg,
    rollDeg,
    noseY,
    ipd,
    cameraId,
    ...(typeof cameraLabel === 'string' ? { cameraLabel } : {}),
    at: isFiniteNumber(at) ? at : 0,
  };
}

/** Device ids can change between runs, so a non-empty label also identifies the camera. */
export function baselineMatches(b: Baseline, cam: { deviceId: string; label: string }): boolean {
  return (b.cameraId !== '' && b.cameraId === cam.deviceId) || (!!b.cameraLabel && b.cameraLabel === cam.label);
}

export interface HourStat {
  hour: number;
  uprightSec: number;
  slouchSec: number;
}

export interface Snapshot {
  mode: Mode;
  level: Level;
  levelSince: number;
  tiltDeg: number;
  pausedUntil: number | null;
  settings: Settings;
  todayHours: HourStat[];
  uprightTodaySec: number;
}

export type Command = { type: 'togglePause' | 'openCalibrate' | 'toggleDiagnostics' | 'quit' };

export type TrayStatus = Level | 'idle';

/** A level means something only while monitoring. */
export const trayStatus = (mode: Mode, level: Level): TrayStatus => (mode === 'monitoring' ? level : 'idle');

export const EVENTS = {
  snapshot: 'app://snapshot',
  hello: 'app://hello',
  command: 'app://command',
  engineTick: 'engine://tick',
  orbHover: 'orb://hover',
  micInUse: 'native://mic-in-use',
  displayChanged: 'display://changed',
  popoverVisibility: 'popover://visibility',
} as const;

/** Logical px inside the 300×200 orb window. Rust geometry.rs mirrors these numbers. */
export const ORB_WINDOW = { width: 300, height: 200, orbDiameter: 72, margin: 24 } as const;

/** Orb centre and the strip beside it; the strip opens towards the middle of the screen. */
export function orbLayout(c: OrbCorner): {
  cx: number;
  cy: number;
  strip: { x: number; y: number; w: number; h: number };
} {
  const onRight = c === 'tr' || c === 'br';
  return {
    cx: onRight ? 200 : 100,
    cy: 100,
    strip: { x: onRight ? 72 : 136, y: 82, w: 92, h: 36 },
  };
}
