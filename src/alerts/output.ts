import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import type { Snapshot } from '../contracts';
import { toastCopy } from './copy';

export interface AlertOutputs {
  chime(level: 'mild' | 'severe'): void;
  toast(c: { title: string; body: string }): void;
}

/** Orb, blur and notch draw themselves from the snapshot; only toast and chime are delivered here. */
export function deliverAlert(level: 'mild' | 'severe', snap: Snapshot, now: number, out: AlertOutputs): void {
  const { style, sound } = snap.settings;
  try {
    if (style === 'toast') out.toast(toastCopy(level, snap.tiltDeg, now - snap.levelSince));
    else if (style === 'orb' && sound) out.chime(level);
  } catch (e) {
    console.warn('alert delivery failed', e);
  }
}

export async function tauriToast(c: { title: string; body: string }): Promise<void> {
  try {
    const granted = (await isPermissionGranted()) || (await requestPermission()) === 'granted';
    if (granted) sendNotification(c);
  } catch (e) {
    console.warn('notification failed', e);
  }
}
