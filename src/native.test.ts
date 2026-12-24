import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tauriNative } from './native';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('tauriNative', () => {
  let calls: { command: string; args: unknown; done(): void; fail(): void }[];
  const sent = () => calls.map((c) => c.command);
  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
    vi.mocked(invoke).mockImplementation(
      (command, args) =>
        new Promise((resolve, reject) => {
          calls.push({ command, args, done: () => resolve(null), fail: () => reject(new Error('no')) });
        }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts each window and tray command when the one before has settled', async () => {
    const native = tauriNative();
    native.setPopoverPinned(true);
    native.showPopover();
    native.setOverlay('orb', 'tl');
    native.setTray({ status: 'good', paused: false, diagnostics: false });
    native.openCameraSettings();
    expect(sent()).toEqual(['set_popover_pinned']);
    for (let i = 0; i < 4; i++) {
      calls[i].done();
      await settle();
      expect(calls).toHaveLength(i + 2);
    }
    expect(sent()).toEqual(['set_popover_pinned', 'show_popover', 'set_overlay', 'set_tray', 'open_camera_settings']);
  });

  it('warns about a failure and goes on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const native = tauriNative();
    native.showPopover();
    native.setPopoverPinned(false);
    calls[0].fail();
    await settle();
    expect(warn).toHaveBeenCalledWith('show_popover failed', expect.any(Error));
    expect(sent()).toEqual(['show_popover', 'set_popover_pinned']);
  });

  it('keeps only the last of consecutive waiting heights', async () => {
    const native = tauriNative();
    native.setPopoverHeight(100); // in flight
    native.setPopoverHeight(200);
    native.setPopoverHeight(300);
    native.showPopover();
    native.setPopoverHeight(400);
    for (let i = 0; i < 3; i++) {
      calls[i].done();
      await settle();
    }
    expect(calls.map((c) => [c.command, c.args])).toEqual([
      ['set_popover_height', { height: 100 }],
      ['set_popover_height', { height: 300 }],
      ['show_popover', undefined],
      ['set_popover_height', { height: 400 }],
    ]);
  });

  it('quits after the calls before it', async () => {
    const native = tauriNative();
    native.setPopoverPinned(false);
    native.quitApp();
    calls[0].done();
    await settle();
    expect(sent()).toEqual(['set_popover_pinned', 'quit_app']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(2);
  });

  it('does not let the calls before it hold up quitting for more than 500 ms', async () => {
    const native = tauriNative();
    native.showPopover(); // never settles
    native.setPopoverPinned(true);
    native.quitApp();
    await vi.advanceTimersByTimeAsync(499);
    expect(sent()).toEqual(['show_popover']);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent()).toEqual(['show_popover', 'quit_app']);
    calls[0].done();
    await settle();
    expect(calls).toHaveLength(2);
  });

  it('goes on after 5 s without an answer, and ignores a late one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const native = tauriNative();
    native.showPopover();
    native.setPopoverPinned(true);
    native.openCameraSettings();
    await vi.advanceTimersByTimeAsync(4999);
    expect(sent()).toEqual(['show_popover']);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent()).toEqual(['show_popover', 'set_popover_pinned']);
    expect(warn.mock.calls).toEqual([['show_popover did not answer']]);

    calls[0].fail();
    await settle();
    expect(calls).toHaveLength(2); // the late answer does not start the third
    expect(warn).toHaveBeenCalledTimes(1);
    calls[1].done();
    await settle();
    expect(sent()).toEqual(['show_popover', 'set_popover_pinned', 'open_camera_settings']);
  });

  it('keeps no timer for an answered command', async () => {
    const native = tauriNative();
    native.showPopover();
    calls[0].done();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps logging and questions out of the queue', () => {
    const native = tauriNative();
    native.showPopover();
    native.logLine('warn', 'x');
    native.logMetrics('{}');
    void native.notchInfo();
    void native.popoverVisible();
    expect(sent()).toEqual(['show_popover', 'log_line', 'log_metrics', 'notch_info', 'popover_visible']);
  });
});
