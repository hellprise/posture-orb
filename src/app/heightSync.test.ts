import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heightSync } from './heightSync';

describe('heightSync', () => {
  let applied: number[];
  let sync: (height: number) => void;

  beforeEach(() => {
    vi.useFakeTimers();
    applied = [];
    sync = heightSync({ apply: (h) => applied.push(h), delayMs: 150, timers: { setTimeout, clearTimeout } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies the first height and every growth at once', () => {
    sync(300);
    sync(420);
    expect(applied).toEqual([300, 420]);
  });

  it('applies a smaller height only after 150 ms', () => {
    sync(420);
    sync(300);
    vi.advanceTimersByTime(149);
    expect(applied).toEqual([420]);
    vi.advanceTimersByTime(1);
    expect(applied).toEqual([420, 300]);
  });

  it('waits again when the smaller height changes', () => {
    sync(420);
    sync(300);
    vi.advanceTimersByTime(100);
    sync(350);
    vi.advanceTimersByTime(149);
    expect(applied).toEqual([420]);
    vi.advanceTimersByTime(1);
    expect(applied).toEqual([420, 350]);
  });

  it('does not wait longer for a repeated smaller height', () => {
    sync(420);
    sync(300);
    vi.advanceTimersByTime(100);
    sync(300);
    vi.advanceTimersByTime(50);
    expect(applied).toEqual([420, 300]);
  });

  it('never repeats a height', () => {
    sync(300);
    sync(300);
    vi.advanceTimersByTime(500);
    expect(applied).toEqual([300]);
  });

  it('drops a pending shrink when the height comes back or grows', () => {
    sync(420);
    sync(300);
    sync(420);
    vi.advanceTimersByTime(500);
    expect(applied).toEqual([420]);
    sync(300);
    sync(500);
    vi.advanceTimersByTime(500);
    expect(applied).toEqual([420, 500]);
  });
});
