import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Native } from '../native';
import { ProblemBoundary, startPopover } from './popover';

const { host, engine, render, serve } = vi.hoisted(() => ({
  host: { stop: vi.fn(), sample: vi.fn(), subscribe: vi.fn(), getState: vi.fn(), actions: {} },
  engine: { start: vi.fn() },
  render: vi.fn(),
  serve: vi.fn(),
}));

vi.mock('react-dom/client', () => ({ default: { createRoot: () => ({ render }) } }));
vi.mock('@tauri-apps/plugin-autostart', () => ({ enable: vi.fn(), disable: vi.fn(), isEnabled: vi.fn() }));
vi.mock('@tauri-apps/plugin-notification', () => ({ isPermissionGranted: vi.fn(), requestPermission: vi.fn() }));
vi.mock('@tauri-apps/plugin-os', () => ({ platform: () => 'macos' }));
vi.mock('../state/bus', () => ({ tauriBus: () => ({ listen: async () => () => {} }), serveAuthority: serve }));
vi.mock('../state/persistence', () => ({ tauriKeyValue: () => ({}), loadPersisted: async () => ({}) }));
vi.mock('../state/authority', () => ({ createAuthority: () => ({}) }));
vi.mock('../engine/runtime/engine', () => ({ createEngine: () => engine }));
vi.mock('../engine/runtime/videoFrameSource', () => ({ createVideoFrameSource: () => ({}) }));
vi.mock('./host', () => ({ startHost: async () => host }));

const PROBLEM = 'PostureOrb ran into a problem. Quit it from the tray and open it again.';
const COULD_NOT_START = 'PostureOrb could not start. Quit it from the tray and open it again.';
const lastRender = () => renderToStaticMarkup(render.mock.lastCall![0]);

describe('startPopover', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('document', { getElementById: () => ({}) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const start = () => startPopover({ setPopoverHeight: vi.fn() } as unknown as Native);

  it('starts the engine and keeps the host', async () => {
    await start();
    expect(engine.start).toHaveBeenCalledOnce();
    expect(host.stop).not.toHaveBeenCalled();
  });

  it.each([
    ['serving the other windows', () => serve.mockRejectedValueOnce(new Error('no events'))],
    [
      'starting the engine',
      () =>
        engine.start.mockImplementationOnce(() => {
          throw new Error('no engine');
        }),
    ],
  ])('stops the host and says so when %s fails', async (_, fail) => {
    fail();
    await start();
    expect(host.stop).toHaveBeenCalledOnce();
    expect(lastRender()).toContain(COULD_NOT_START);
  });
});

describe('ProblemBoundary', () => {
  it('shows its children until one of them throws, then the panel, and logs the error', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boundary = new ProblemBoundary({ children: 'the popover' });
    expect(boundary.render()).toBe('the popover');
    boundary.state = ProblemBoundary.getDerivedStateFromError();
    expect(renderToStaticMarkup(<>{boundary.render()}</>)).toContain(PROBLEM);
    const boom = new Error('boom');
    boundary.componentDidCatch(boom);
    expect(error).toHaveBeenCalledWith('the popover failed', boom);
  });
});
