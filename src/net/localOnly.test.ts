import { describe, expect, it, vi } from 'vitest';
import { installLocalOnlyNetwork } from './localOnly';

const ORIGIN = 'tauri://localhost';

function fakeScope(href: string = `${ORIGIN}/index.html`) {
  const fetch = vi.fn(async (_input: unknown, _init?: unknown) => new Response('ok'));
  const open = vi.fn((_method: string, _url: string | URL) => {});
  const beacon = vi.fn((_url: string | URL, _data?: unknown) => true);
  class Xhr {
    open(method: string, url: string | URL) {
      open(method, url);
    }
  }
  const scope = {
    location: { href },
    fetch: fetch as unknown as typeof globalThis.fetch,
    XMLHttpRequest: Xhr,
    navigator: { sendBeacon: beacon as (url: string | URL, data?: unknown) => boolean },
  };
  return { scope, fetch, open, beacon };
}

const ALLOWED = [
  '/mediapipe/face_landmarker.task',
  'mediapipe/wasm/x.wasm',
  `${ORIGIN}/assets/a.js`,
  'blob:tauri://localhost/1234',
  'data:text/plain,hi',
  'ipc://localhost/plugin%3Astore%7Cget',
  'http://ipc.localhost/plugin%3Astore%7Cget',
];

const REFUSED = [
  'https://odml.pa.googleapis.com/v1/log',
  'http://example.com/',
  '//example.com/x',
  'https://ipc.localhost/x',
  'http://ipc.localhost.example.com/x',
  'tauri://elsewhere/x',
  'ws://localhost:9/x',
  'http://[broken',
];

describe('installLocalOnlyNetwork', () => {
  it.each(ALLOWED)('lets %s through', async (url) => {
    const f = fakeScope();
    installLocalOnlyNetwork(f.scope);
    await f.scope.fetch(url);
    new f.scope.XMLHttpRequest().open('GET', url);
    expect(f.scope.navigator.sendBeacon(url)).toBe(true);
    expect([f.fetch.mock.calls.length, f.open.mock.calls.length, f.beacon.mock.calls.length]).toEqual([1, 1, 1]);
  });

  it.each(REFUSED)('refuses %s without touching the network', async (url) => {
    const f = fakeScope();
    installLocalOnlyNetwork(f.scope);
    await expect(f.scope.fetch(url)).rejects.toThrow('refused');
    expect(() => new f.scope.XMLHttpRequest().open('POST', url)).toThrow('refused');
    expect(f.scope.navigator.sendBeacon(url, 'x')).toBe(false);
    expect([f.fetch.mock.calls.length, f.open.mock.calls.length, f.beacon.mock.calls.length]).toEqual([0, 0, 0]);
  });

  it('judges a URL or a Request by its address', async () => {
    const f = fakeScope('http://localhost:1420/');
    installLocalOnlyNetwork(f.scope);
    await f.scope.fetch(new URL('http://localhost:1420/a'));
    await f.scope.fetch(new Request('http://localhost:1420/a'));
    await expect(f.scope.fetch(new URL('http://localhost:1421/a'))).rejects.toThrow('refused');
    await expect(f.scope.fetch(new Request('https://example.com/'))).rejects.toThrow('refused');
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });

  it('passes the init through', async () => {
    const f = fakeScope();
    installLocalOnlyNetwork(f.scope);
    const init = { method: 'POST' };
    await f.scope.fetch('/a', init);
    expect(f.fetch).toHaveBeenCalledWith('/a', init);
  });

  it('wraps once however often it is installed', async () => {
    const f = fakeScope();
    installLocalOnlyNetwork(f.scope);
    const { fetch } = f.scope;
    const { open } = f.scope.XMLHttpRequest.prototype;
    installLocalOnlyNetwork(f.scope);
    expect(f.scope.fetch).toBe(fetch);
    expect(f.scope.XMLHttpRequest.prototype.open).toBe(open);
  });

  it('copes with a scope without XHR, beacon or location', async () => {
    const fetch = vi.fn(async () => new Response('ok'));
    const scope: { fetch: typeof globalThis.fetch } = { fetch };
    installLocalOnlyNetwork(scope);
    await scope.fetch('/relative');
    await expect(scope.fetch('https://example.com/')).rejects.toThrow('refused');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
