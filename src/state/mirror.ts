import { createStore, type StoreApi } from 'zustand/vanilla';
import { EVENTS, type Snapshot } from '../contracts';
import type { Bus } from './bus';

/** Read-only copy of the authority's snapshot for the other windows. */
export function startMirror(bus: Bus): { store: StoreApi<{ snapshot: Snapshot | null }>; stop: () => void } {
  const store = createStore<{ snapshot: Snapshot | null }>(() => ({ snapshot: null }));
  let off: (() => void) | null = null;
  let stopped = false;
  bus
    .listen<Snapshot>(EVENTS.snapshot, (snapshot) => store.setState({ snapshot }))
    .then((unlisten) => {
      if (stopped) return unlisten();
      off = unlisten;
      return bus.emit(EVENTS.hello);
    })
    .catch((e: unknown) => console.warn('mirror could not start', e));
  return {
    store,
    stop: () => {
      stopped = true;
      off?.();
    },
  };
}
