import type { Level, Mode } from './types';

export type HourBucket = { u: number; s: number };
export type StatsDb = Record<string, Record<string, HourBucket>>;

export const TICK_SEC = 1.5;
export const KEEP_DAYS = 30;
export const CHART_FROM_HOUR = 9;
export const CHART_TO_HOUR = 20;

const pad = (n: number): string => String(n).padStart(2, '0');

export function dateKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addTick(
  db: StatsDb, ts: number, level: Level, mode: Mode, sec: number = TICK_SEC,
): StatsDb {
  if (mode !== 'monitoring') return db;
  const key = dateKey(ts);
  const hour = String(new Date(ts).getHours());
  const day = db[key] ?? {};
  const b = day[hour] ?? { u: 0, s: 0 };
  const nb: HourBucket = level === 'good' ? { u: b.u + sec, s: b.s } : { u: b.u, s: b.s + sec };
  return { ...db, [key]: { ...day, [hour]: nb } };
}

export function pruneOld(db: StatsDb, ts: number, keep: number = KEEP_DAYS): StatsDb {
  const d = new Date(ts);
  const cutoff = dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (keep - 1)).getTime());
  const out: StatsDb = {};
  for (const k of Object.keys(db)) if (k >= cutoff) out[k] = db[k];
  return out;
}

export function todayChart(
  db: StatsDb, ts: number,
): { hour: number; uprightSec: number; slouchSec: number }[] {
  const day = db[dateKey(ts)] ?? {};
  const out: { hour: number; uprightSec: number; slouchSec: number }[] = [];
  for (let h = CHART_FROM_HOUR; h <= CHART_TO_HOUR; h++) {
    const b = day[String(h)];
    out.push({ hour: h, uprightSec: b?.u ?? 0, slouchSec: b?.s ?? 0 });
  }
  return out;
}

export function uprightToday(db: StatsDb, ts: number): number {
  const day = db[dateKey(ts)] ?? {};
  return Object.values(day).reduce((a, b) => a + b.u, 0);
}

export function formatHm(sec: number): string {
  const total = Math.floor(sec / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
