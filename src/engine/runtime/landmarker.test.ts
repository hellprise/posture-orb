/// <reference types="node" />
// The real MediaPipe bundle and wasm, with the browser faked: the telemetry it posts must not reach the network.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { afterAll, describe, expect, it, vi } from 'vitest';

const root = new URL('../../../', import.meta.url);
const WASM = fileURLToPath(new URL('node_modules/@mediapipe/tasks-vision/wasm', root));
const MODEL = fileURLToPath(new URL('public/mediapipe/face_landmarker.task', root));
const onDisk = (address: string) => address.replace(/^\/mediapipe\/wasm/, WASM).replace('/mediapipe/face_landmarker.task', MODEL);

// Under Node the wasm loader reads from the file system, so it is given the real folder instead of the URL path.
vi.mock('@mediapipe/tasks-vision', async (original) => {
  const real = await original<typeof import('@mediapipe/tasks-vision')>();
  return { ...real, FilesetResolver: { forVisionTasks: () => real.FilesetResolver.forVisionTasks(WASM) } };
});

afterAll(() => {
  vi.unstubAllGlobals();
});

// The model is downloaded by `pnpm assets` and is not in git.
describe.skipIf(!existsSync(MODEL))('FaceLandmarker', () => {
  it('sends nothing off the device, on its 60 s timer or on close', { timeout: 30_000 }, async () => {
    const network: string[] = [];
    const timers: (() => void)[] = [];
    const setRealInterval = setInterval;
    vi.stubGlobal('setInterval', (run: () => void, ms: number) => {
      if (ms !== 60_000) return setRealInterval(run, ms);
      timers.push(run);
      return 0;
    });
    vi.stubGlobal('fetch', async (input: unknown) => {
      const address = String(input);
      if (/^[a-z]+:/.test(address)) {
        network.push(address);
        return new Response('');
      }
      const type = address.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
      return new Response(readFileSync(onDisk(address)), { headers: { 'content-type': type } });
    });
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('location', { href: 'http://app.localhost/', pathname: '/' });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }), addEventListener() {} });
    vi.stubGlobal('WebGLRenderingContext', class {});
    vi.stubGlobal('WebGL2RenderingContext', class {});
    vi.stubGlobal('require', createRequire(import.meta.url));
    vi.stubGlobal('__dirname', WASM);
    vi.stubGlobal('__filename', `${WASM}/loader.js`);
    vi.stubGlobal('importScripts', (address: string) => vm.runInThisContext(readFileSync(onDisk(String(address)), 'utf8')));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { createLandmarker } = await import('./landmarker');
    const { landmarker } = await createLandmarker('CPU');
    expect(timers.length).toBeGreaterThan(0);
    for (const run of timers) run();
    await landmarker.close();
    await new Promise((r) => setTimeout(r, 200));

    expect(network).toEqual([]);
  });
});
