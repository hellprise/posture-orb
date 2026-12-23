import { load, type Store } from '@tauri-apps/plugin-store';
import { parseBaseline, parseSettings, type Settings } from '../contracts';
import { PAUSE_MS } from '../engine/core/session';
import { dateKey, pruneOld, type HourBucket, type StatsDb } from '../engine/core/stats';
import type { Baseline } from '../engine/core/types';

export interface Persisted {
  settings: Settings;
  baseline: Baseline | null;
  pausedUntil: number | null;
  stats: StatsDb;
}

export interface KeyValue {
  get(key: string): Promise<unknown>;
  set(key: string, v: unknown): Promise<void>;
  save(): Promise<void>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// Two hours' worth: the same local hour runs twice when the clocks go back.
const isSeconds = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 7200;

const HOUR_KEY = /^(1?[0-9]|2[0-3])$/;

/** Keeps only well-formed days and hours, none later than tomorrow. */
function parseStats(raw: unknown, now: number): StatsDb {
  const today = new Date(now);
  const tomorrow = dateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime());
  const db: StatsDb = {};
  if (!isRecord(raw)) return db;
  for (const [date, day] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > tomorrow || !isRecord(day)) continue;
    const hours: Record<string, HourBucket> = {};
    for (const [hour, b] of Object.entries(day)) {
      if (HOUR_KEY.test(hour) && isRecord(b) && isSeconds(b.u) && isSeconds(b.s)) hours[hour] = { u: b.u, s: b.s };
    }
    if (Object.keys(hours).length > 0) db[date] = hours;
  }
  return db;
}

async function read(kv: KeyValue, key: string): Promise<unknown> {
  try {
    return await kv.get(key);
  } catch (e) {
    console.warn(`could not read "${key}"`, e);
    return undefined;
  }
}

export async function loadPersisted(app: KeyValue, stats: KeyValue, now: number): Promise<Persisted> {
  const [settings, baseline, pausedUntil, db] = await Promise.all([
    read(app, 'settings'),
    read(app, 'baseline'),
    read(app, 'pausedUntil'),
    read(stats, 'db'),
  ]);
  return {
    settings: parseSettings(settings),
    baseline: parseBaseline(baseline),
    pausedUntil:
      typeof pausedUntil === 'number' && pausedUntil > now && pausedUntil <= now + PAUSE_MS ? pausedUntil : null,
    stats: pruneOld(parseStats(db, now), now),
  };
}

export function tauriKeyValue(file: 'settings.json' | 'stats.json'): KeyValue {
  let opened: Promise<Store> | null = null;
  const open = () =>
    (opened ??= load(file, { defaults: {}, autoSave: false }).catch((e: unknown) => {
      opened = null; // try again next time
      throw e;
    }));
  return {
    get: async (key) => (await open()).get(key),
    set: async (key, v) => (await open()).set(key, v),
    save: async () => (await open()).save(),
  };
}
