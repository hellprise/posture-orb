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

export function tauriNative(): Native {
  const call = (command: string, args?: Record<string, unknown>) => {
    invoke(command, args).catch((e: unknown) => console.warn(`${command} failed`, e));
  };
  return {
    showPopover: () => call('show_popover'),
    setPopoverHeight: (height) => call('set_popover_height', { height }),
    setPopoverPinned: (pinned) => call('set_popover_pinned', { pinned }),
    setOverlay: (style, corner) => call('set_overlay', { style, corner }),
    setTray: ({ status, paused, diagnostics }) => call('set_tray', { status, paused, diagnostics }),
    openCameraSettings: () => call('open_camera_settings'),
    quitApp: () => call('quit_app'),
    logMetrics: (line) => call('log_metrics', { line }),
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
