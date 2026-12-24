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

  it('does not repeat a message that the stack already has', () => {
    start();
    const v8 = Object.assign(new Error('boom'), { stack: 'Error: boom\n    at a (x.js:1)' });
    const renamed = Object.assign(new Error('gone'), { name: 'CameraError', stack: 'Error: gone\n    at b' });
    const webkit = Object.assign(new Error('boom'), { stack: 'a@x.js:1' });
    out.error(v8);
    out.error(renamed);
    out.error(webkit);
    expect(logLine.mock.calls.map((c) => c[1])).toEqual([
      'Error: boom\n    at a (x.js:1)',
      'CameraError\nError: gone\n    at b',
      'Error: boom\na@x.js:1',
    ]);
  });

  it('logs the ordinary messages of MediaPipe once each, as info, outside the limit', () => {
    start();
    for (let i = 0; i < 30; i++) {
      out.error('INFO: Created TensorFlow Lite XNNPACK delegate for CPU.');
      out.warn(`W1224 17:29:${10 + i}.524000 2333264 gl_context.cc:1136] OpenGL error checking is disabled`);
      out.error('I0000 00:00:1766597395.1 1 gl_context.cc:369] GL version: 3.0');
    }
    expect(logLine.mock.calls.map((c) => c[0])).toEqual(['info', 'info', 'info']);
    expect(printed.warn).toHaveLength(30);
    expect(printed.error).toHaveLength(60);
    for (let i = 0; i < 20; i++) out.warn('real');
    expect(logLine).toHaveBeenCalledTimes(23);
  });

  it('takes only those for ordinary messages', () => {
    start();
    out.error('E0000 00:00:1.0 1 a.cc:1] failed');
    out.warn('INFORMATION: no');
    out.warn('W123 short');
    expect(logLine.mock.calls.map((c) => c[0])).toEqual(['error', 'warn', 'warn']);
  });

  it('stops keeping new ordinary messages after 100', () => {
    start();
    for (let i = 0; i < 150; i++) out.error(`INFO: step ${i}`);
    expect(logLine).toHaveBeenCalledTimes(100);
  });

  it('logs what the content security policy refused, within the limit', () => {
    const stop = start();
    const violate = () =>
      target.dispatchEvent(
        Object.assign(new Event('securitypolicyviolation'), { effectiveDirective: 'connect-src', blockedURI: 'https://x.test/a' }),
      );
    violate();
    expect(logLine.mock.calls[0]).toEqual(['error', 'csp: connect-src https://x.test/a']);
    for (let i = 0; i < 30; i++) violate();
    expect(logLine).toHaveBeenCalledTimes(20);
    stop();
    now += 60_000;
    violate();
    expect(logLine).toHaveBeenCalledTimes(20);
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
