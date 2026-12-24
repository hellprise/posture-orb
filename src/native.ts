// The Rust commands of the popover and notch windows. Each call reports its own failure; none rejects.
import { invoke } from '@tauri-apps/api/core';
import type { NotificationStyle, OrbCorner, TrayStatus } from './contracts';

export interface Native {
  showPopover(): void;
  setPopoverHeight(h: number): void;
  setPopoverPinned(p: boolean): void;
  setOverlay(style: NotificationStyle, corner: OrbCorner): void;
  setTray(t: { status: TrayStatus; paused: boolean; diagnostics: boolean }): void;
  openCameraSettings(): void;
  quitApp(): void;
  logMetrics(line: string): void;
  logLine(level: 'info' | 'warn' | 'error', message: string): void;
  notchInfo(): Promise<{ width: number; height: number } | null>;
  popoverVisible(): Promise<boolean>;
}

/** How long `quitApp` waits for the commands sent before it. */
const QUIT_WAIT_MS = 500;
/** How long a queued command holds up the next one. Creating a window on Windows can take a second or two. */
const ANSWER_WAIT_MS = 5000;

interface Job {
  command: string;
  args?: Record<string, unknown>;
}

export function tauriNative(): Native {
  const call = (command: string, args?: Record<string, unknown>) =>
    invoke(command, args).then(
      () => {},
      (e: unknown) => console.warn(`${command} failed`, e),
    );

  /** Resolves on the answer, or without it after a while: one lost command must not stop the rest. */
  const answered = ({ command, args }: Job) =>
    new Promise<void>((resolve) => {
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        console.warn(`${command} did not answer`);
        resolve();
      }, ANSWER_WAIT_MS);
      const settle = () => {
        clearTimeout(timer);
        resolve();
      };
      invoke(command, args).then(settle, (e: unknown) => {
        if (!late) console.warn(`${command} failed`, e);
        settle();
      });
    });

  // Rust runs async commands on a thread pool: sent together, two can be applied in the wrong order.
  const waiting: Job[] = [];
  let busy = false;
  const next = () => {
    const job = waiting.shift();
    busy = job !== undefined;
    if (job) void answered(job).then(next);
  };
  const queue = (job: Job) => {
    waiting.push(job);
    if (!busy) next();
  };

  const quit = () => {
    const job: Job = { command: 'quit_app' };
    queue(job);
    if (!waiting.includes(job)) return;
    setTimeout(() => {
      if (!waiting.includes(job)) return; // it had its turn
      waiting.length = 0; // nothing matters after quitting
      void call(job.command);
    }, QUIT_WAIT_MS);
  };

  return {
    showPopover: () => queue({ command: 'show_popover' }),
    setPopoverHeight: (height) => {
      const last = waiting[waiting.length - 1];
      // Only the newest of the heights still waiting matters.
      if (last?.command === 'set_popover_height') last.args = { height };
      else queue({ command: 'set_popover_height', args: { height } });
    },
    setPopoverPinned: (pinned) => queue({ command: 'set_popover_pinned', args: { pinned } }),
    setOverlay: (style, corner) => queue({ command: 'set_overlay', args: { style, corner } }),
    setTray: ({ status, paused, diagnostics }) => queue({ command: 'set_tray', args: { status, paused, diagnostics } }),
    openCameraSettings: () => queue({ command: 'open_camera_settings' }),
    quitApp: quit,
    logMetrics: (line) => void call('log_metrics', { line }),
    logLine: (level, message) => {
      // Silent: console warnings are logged through here, so reporting would loop.
      invoke('log_line', { level, message }).catch(() => {});
    },
    notchInfo: () =>
      invoke<{ width: number; height: number } | null>('notch_info').catch((e: unknown) => {
        console.warn('notch_info failed', e);
        return null;
      }),
    popoverVisible: () =>
      invoke<boolean>('popover_visible').catch((e: unknown) => {
        console.warn('popover_visible failed', e);
        return false;
      }),
  };
}
