// One bundle for every window: the label says which one this is, and only that window's module is loaded.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { startLogging } from './app/logging';
import './index.css';
import { tauriNative } from './native';
import { installLocalOnlyNetwork } from './net/localOnly';

installLocalOnlyNetwork();
const native = tauriNative();
startLogging({ logLine: native.logLine });
if (import.meta.env.PROD) window.addEventListener('contextmenu', (e) => e.preventDefault());

const { label } = getCurrentWindow();
const started =
  label === 'popover'
    ? import('./app/popover').then((m) => m.startPopover(native))
    : import('./app/overlays').then((m) => m.startOverlay(label, native));
started.catch((e: unknown) => console.error(`could not start the ${label} window`, e));
