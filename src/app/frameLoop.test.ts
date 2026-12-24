import { afterEach, describe, expect, it, vi } from 'vitest';
import { frameLoop } from './frameLoop';

/** A display that calls back every `frameMs`. */
function display(frameMs: number) {
  let now = 0;
  let next = 1;
  const queue = new Map<number, (now: number) => void>();
  return {
    env: {
      requestFrame(cb: (now: number) => void) {
        queue.set(next, cb);
        return next++;
      },
      cancelFrame: (id: number) => void queue.delete(id),
    },
    run(ms: number) {
      for (const end = now + ms; now < end; ) {
        now += frameMs;
        const due = [...queue.values()];
        queue.clear();
        for (const cb of due) cb(now);
      }
    },
    now: () => now,
    pending: () => queue.size,
  };
}

describe('frameLoop', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls at most once per 50 ms on a 120 Hz display', () => {
    const d = display(1000 / 120);
    const at: number[] = [];
    frameLoop(() => at.push(d.now()), { minMs: 50, env: d.env });
    d.run(1000);
    expect(at.length).toBeGreaterThanOrEqual(19);
    expect(at.length).toBeLessThanOrEqual(20);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThan(49);
  });

  it('ends when stopped, also from inside the callback', () => {
    const d = display(16);
    const cb = vi.fn();
    const stop = frameLoop(cb, { minMs: 50, env: d.env });
    d.run(16);
    stop();
    d.run(500);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(d.pending()).toBe(0);

    const own = vi.fn(() => stopOwn());
    const stopOwn: () => void = frameLoop(own, { minMs: 50, env: d.env });
    d.run(500);
    expect(own).toHaveBeenCalledTimes(1);
    expect(d.pending()).toBe(0);
  });

  it('goes on after a callback throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = display(16);
    const cb = vi.fn(() => {
      throw new Error('boom');
    });
    frameLoop(cb, { minMs: 50, env: d.env });
    d.run(200);
    expect(cb.mock.calls.length).toBeGreaterThan(1);
    expect(warn).toHaveBeenCalled();
  });
});
