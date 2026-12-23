import { emit, listen } from '@tauri-apps/api/event';
import { EVENTS, type Command } from '../contracts';
import type { Authority } from './authority';

export interface Bus {
  emit(event: string, payload?: unknown): Promise<void>;
  listen<T>(event: string, cb: (p: T) => void): Promise<() => void>;
}

export function tauriBus(): Bus {
  return {
    emit: (event, payload) => emit(event, payload),
    listen: <T>(event: string, cb: (p: T) => void) => listen<T>(event, (e) => cb(e.payload)),
  };
}

/** In-process bus; delivery is asynchronous, as with Tauri events. */
export function memoryBus(): Bus {
  const topics = new Map<string, Set<(p: unknown) => void>>();
  return {
    async emit(event, payload) {
      await Promise.resolve();
      for (const cb of [...(topics.get(event) ?? [])]) cb(payload);
    },
    async listen<T>(event: string, cb: (p: T) => void) {
      const set = topics.get(event) ?? new Set();
      topics.set(event, set);
      const entry = (p: unknown) => cb(p as T);
      set.add(entry);
      return () => {
        set.delete(entry);
      };
    },
  };
}

/** Broadcasts snapshots (once per microtask) and forwards commands from the other windows. */
export async function serveAuthority(a: Authority, bus: Bus, onCommand: (c: Command) => void): Promise<() => void> {
  let queued = false;
  let stopped = false;
  const broadcast = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (stopped) return;
      bus.emit(EVENTS.snapshot, a.snapshot()).catch((e: unknown) => console.warn('snapshot broadcast failed', e));
    });
  };
  const offs = await Promise.all([
    bus.listen(EVENTS.hello, broadcast),
    bus.listen<Command>(EVENTS.command, onCommand),
  ]);
  offs.push(a.subscribe(broadcast));
  broadcast(); // for mirrors that said hello before this window was listening
  return () => {
    stopped = true;
    for (const off of offs) off();
  };
}
