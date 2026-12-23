import { describe, expect, it } from 'vitest';
import type { Level, Mode } from '../../engine/core/types';
import { frameInterval, motion, orbStateFor, startLoop } from './loop';

describe('frameInterval', () => {
  it.each<[Mode, Level, number, number]>([
    ['monitoring', 'mild', 60_000, 33],
    ['monitoring', 'severe', 60_000, 33],
    ['monitoring', 'good', 0, 33],
    ['monitoring', 'good', 1499, 33],
    ['paused', 'good', 200, 33],
    ['monitoring', 'good', 1500, 100],
    ['paused', 'good', 60_000, 100],
    ['paused', 'severe', 60_000, 100],
    ['away', 'mild', 60_000, 100],
  ])('%s / %s, changed %s ms ago → %s ms', (mode, level, changedMsAgo, ms) => {
    expect(frameInterval({ mode, level, changedMsAgo })).toBe(ms);
  });
});

describe('motion', () => {
  const SEVERE = { mode: 'monitoring', level: 'severe', changedMsAgo: 0, vibration: true } as const;

  it('slows to 100 ms and never vibrates under reduced motion', () => {
    expect(motion({ ...SEVERE, reducedMotion: true })).toEqual({ interval: 100, vib: false });
  });

  it.each([true, false])('otherwise follows the frame budget and the vibration setting (%s)', (vibration) => {
    expect(motion({ ...SEVERE, vibration, reducedMotion: false })).toEqual({ interval: 33, vib: vibration });
    expect(motion({ ...SEVERE, level: 'good', changedMsAgo: 5000, vibration, reducedMotion: false }).interval).toBe(100);
  });
});

describe('orbStateFor', () => {
  it('follows the level only while monitoring', () => {
    expect(orbStateFor('monitoring', 'severe')).toBe('severe');
    expect(orbStateFor('monitoring', 'good')).toBe('good');
    for (const mode of ['paused', 'away', 'call', 'calibrating', 'stretching', 'no-camera', 'needs-calibration'] as const) {
      expect(orbStateFor(mode, 'severe')).toBe('paused');
    }
  });
});

/** A 60 Hz display and a page whose visibility can be switched. */
function fakeEnv() {
  let now = 0;
  let pending: ((t: number) => void) | null = null;
  const listeners = new Set<() => void>();
  const page = {
    hidden: false,
    addEventListener: (_: string, f: () => void) => void listeners.add(f),
    removeEventListener: (_: string, f: () => void) => void listeners.delete(f),
  };
  return {
    env: {
      requestFrame: (f: (t: number) => void) => ((pending = f), 1),
      cancelFrame: () => void (pending = null),
      page,
    },
    run(ms: number) {
      for (const end = now + ms; now < end; ) {
        now += 1000 / 60;
        const f = pending;
        pending = null;
        f?.(now);
      }
    },
    setHidden(hidden: boolean) {
      page.hidden = hidden;
      listeners.forEach((f) => f());
    },
    scheduled: () => pending !== null,
    listening: () => listeners.size,
  };
}

function start(interval: number, hidden = false) {
  const fake = fakeEnv();
  fake.env.page.hidden = hidden;
  const frames: { dt: number; T: number }[] = [];
  const stop = startLoop({ interval: () => interval, draw: (dt, T) => void frames.push({ dt, T }), env: fake.env });
  return { fake, frames, stop };
}

describe('startLoop', () => {
  it.each([33, 100])('never draws more often than every %s ms', (interval) => {
    const { fake, frames } = start(interval);
    fake.run(3000);
    const gaps = frames.slice(1).map((f, i) => (f.T - frames[i].T) * 1000);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(interval - 1);
    expect(Math.max(...gaps)).toBeLessThan(interval + 17);
  });

  it('passes the elapsed seconds, at most 0.1', () => {
    const { fake, frames } = start(33);
    fake.run(200);
    expect(frames[1].dt).toBeCloseTo(1 / 30, 3);
    fake.setHidden(true);
    fake.run(5000);
    fake.setHidden(false);
    fake.run(20);
    expect(frames[frames.length - 1].dt).toBeLessThanOrEqual(0.1);
  });

  it('stops while the page is hidden and resumes', () => {
    const { fake, frames } = start(33);
    fake.run(200);
    fake.setHidden(true);
    expect(fake.scheduled()).toBe(false);
    const n = frames.length;
    fake.run(1000);
    expect(frames).toHaveLength(n);
    fake.setHidden(false);
    fake.run(100);
    expect(frames.length).toBeGreaterThan(n);
  });

  it('does not start on a hidden page', () => {
    const { fake, frames } = start(33, true);
    fake.run(500);
    expect(frames).toHaveLength(0);
    expect(fake.scheduled()).toBe(false);
  });

  it('leaves nothing behind when stopped', () => {
    const { fake, stop } = start(33);
    fake.run(100);
    stop();
    expect(fake.scheduled()).toBe(false);
    expect(fake.listening()).toBe(0);
  });
});
