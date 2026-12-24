import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startLogging } from './logging';

describe('startLogging', () => {
  let logLine: ReturnType<typeof vi.fn<(level: 'info' | 'warn' | 'error', message: string) => void>>;
  let printed: { warn: unknown[][]; error: unknown[][] };
  let out: Pick<Console, 'warn' | 'error'>;
  let target: EventTarget;
  let now: number;

  beforeEach(() => {
    logLine = vi.fn();
    printed = { warn: [], error: [] };
    out = { warn: (...a) => void printed.warn.push(a), error: (...a) => void printed.error.push(a) };
    target = new EventTarget();
    now = 1_000_000;
  });

  const start = () => startLogging({ logLine, console: out, target, now: () => now });

  it('forwards warnings and errors and still prints them', () => {
    start();
    out.warn('set_tray failed', { code: 7 });
    out.error(new Error('boom'));
    expect(logLine.mock.calls[0]).toEqual(['warn', 'set_tray failed {"code":7}']);
    expect(logLine.mock.calls[1][0]).toBe('error');
    expect(logLine.mock.calls[1][1]).toContain('Error: boom');
    expect(printed.warn).toEqual([['set_tray failed', { code: 7 }]]);
    expect(printed.error).toHaveLength(1);
  });

  it('forwards uncaught errors and rejections', () => {
    start();
    target.dispatchEvent(Object.assign(new Event('error'), { message: 'kaput', filename: 'app.js', lineno: 3 }));
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('nobody caught') }));
    expect(logLine.mock.calls[0]).toEqual(['error', 'uncaught: kaput (app.js:3)']);
    expect(logLine.mock.calls[1][0]).toBe('error');
    expect(logLine.mock.calls[1][1]).toContain('unhandled rejection: Error: nobody caught');
  });

  it('sends at most 20 a minute', () => {
    start();
    for (let i = 0; i < 30; i++) out.warn('again');
    expect(logLine).toHaveBeenCalledTimes(20);
    expect(printed.warn).toHaveLength(30);
    now += 59_999;
    out.warn('too soon');
    expect(logLine).toHaveBeenCalledTimes(20);
    now += 1;
    out.warn('a minute later');
    expect(logLine).toHaveBeenCalledTimes(21);
  });

  it('cuts each message at 500 characters', () => {
    start();
    out.error('x'.repeat(900));
    expect(logLine.mock.calls[0][1]).toHaveLength(500);
  });

  it('survives values that cannot be serialised', () => {
    start();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    out.warn(loop, undefined);
    expect(logLine.mock.calls[0][1]).toBe('[object Object] undefined');
  });

  it('does not log the failure of logLine', () => {
    logLine.mockImplementation(() => {
      out.warn('log_line failed');
      throw new Error('no backend');
    });
    start();
    expect(() => out.error('boom')).not.toThrow();
    expect(logLine).toHaveBeenCalledTimes(1);
  });

  it('can be stopped', () => {
    const stop = start();
    stop();
    out.warn('quiet');
    target.dispatchEvent(Object.assign(new Event('error'), { message: 'kaput' }));
    expect(logLine).not.toHaveBeenCalled();
    expect(printed.warn).toHaveLength(1);
  });
});
