import { describe, it, expect } from 'vitest';
import {
  addTick, dateKey, formatHm, pruneOld, todayChart, uprightToday,
  TICK_SEC, KEEP_DAYS, CHART_FROM_HOUR, CHART_TO_HOUR, type StatsDb,
} from './stats';

const at = (d: number, h: number, m = 0, mo = 11) => new Date(2026, mo, d, h, m).getTime();

describe('constants', () => {
  it('has spec values', () => {
    expect([TICK_SEC, KEEP_DAYS, CHART_FROM_HOUR, CHART_TO_HOUR]).toEqual([1.5, 30, 9, 20]);
  });
});

describe('addTick', () => {
  it('good tick goes to u', () => {
    const db = addTick({}, at(7, 10, 30), 'good', 'monitoring');
    expect(db['2026-12-07']['10'].u).toBe(1.5);
    expect(db['2026-12-07']['10'].s).toBe(0);
  });
  it('mild and severe go to s', () => {
    let db = addTick({}, at(7, 10, 30), 'mild', 'monitoring');
    db = addTick(db, at(7, 10, 31), 'severe', 'monitoring');
    expect(db['2026-12-07']['10']).toEqual({ u: 0, s: 3 });
  });
  it('ignores non-monitoring modes', () => {
    const db = addTick({}, at(7, 10), 'good', 'paused');
    expect(db).toEqual({});
  });
  it('rollover at midnight uses separate date keys', () => {
    let db = addTick({}, at(7, 23, 59), 'good', 'monitoring');
    db = addTick(db, at(8, 0, 0), 'good', 'monitoring');
    expect(Object.keys(db).sort()).toEqual(['2026-12-07', '2026-12-08']);
    expect(db['2026-12-07']['23'].u).toBe(1.5);
    expect(db['2026-12-08']['0'].u).toBe(1.5);
    expect(todayChart(db, at(8, 0, 0)).every((e) => e.uprightSec === 0 && e.slouchSec === 0)).toBe(true);
  });
  it('8-hour gap adds exactly 3 s', () => {
    let db = addTick({}, at(7, 9), 'good', 'monitoring');
    db = addTick(db, at(7, 17), 'good', 'monitoring');
    expect(uprightToday(db, at(7, 18))).toBe(3);
  });
  it('custom sec', () => {
    expect(addTick({}, at(7, 10), 'good', 'monitoring', 5)['2026-12-07']['10'].u).toBe(5);
  });
  it('does not mutate input', () => {
    const db: StatsDb = { '2026-12-07': { '10': { u: 1.5, s: 0 } } };
    const snap = JSON.stringify(db);
    const out = addTick(db, at(7, 10), 'good', 'monitoring');
    expect(JSON.stringify(db)).toBe(snap);
    expect(out).not.toBe(db);
    expect(out['2026-12-07']['10'].u).toBe(3);
  });
});

describe('dateKey', () => {
  it('zero-pads local date', () => {
    expect(dateKey(at(5, 3, 0, 0))).toBe('2026-01-05');
  });
});

describe('todayChart / uprightToday', () => {
  it('has 12 entries 9..20 and excludes outside hours from chart only', () => {
    let db = addTick({}, at(7, 7), 'good', 'monitoring');
    db = addTick(db, at(7, 9), 'good', 'monitoring');
    db = addTick(db, at(7, 20), 'mild', 'monitoring');
    const c = todayChart(db, at(7, 12));
    expect(c).toHaveLength(12);
    expect(c[0].hour).toBe(9);
    expect(c[11].hour).toBe(20);
    expect(c[0].uprightSec).toBe(1.5);
    expect(c[11].slouchSec).toBe(1.5);
    expect(c.reduce((a, e) => a + e.uprightSec, 0)).toBe(1.5);
    expect(uprightToday(db, at(7, 12))).toBe(3);
  });
});

describe('pruneOld', () => {
  it('keeps 30 days with newest today', () => {
    const db: StatsDb = {};
    for (let i = 0; i < 40; i++) {
      const ts = new Date(2026, 11, 7 - i, 10).getTime();
      db[dateKey(ts)] = { '10': { u: 1, s: 0 } };
    }
    const snap = JSON.stringify(db);
    const out = pruneOld(db, at(7, 12));
    const keys = Object.keys(out).sort();
    expect(keys).toHaveLength(30);
    expect(keys[keys.length - 1]).toBe('2026-12-07');
    expect(keys[0]).toBe('2026-11-08');
    expect(JSON.stringify(db)).toBe(snap);
  });
});

describe('formatHm', () => {
  it('formats', () => {
    expect(formatHm(24120)).toBe('6h 42m');
    expect(formatHm(3600)).toBe('1h 0m');
    expect(formatHm(59)).toBe('0m');
  });
});
