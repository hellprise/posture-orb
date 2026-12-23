// PURE: no Tauri or React imports. The app promises that nothing leaves the device, and a dependency may think
// otherwise: MediaPipe posts usage metrics every 60 s. The production CSP is the second line of defence.

interface Scope {
  location?: { href: string };
  fetch?: typeof globalThis.fetch;
  XMLHttpRequest?: { prototype: object };
  navigator?: object;
}

type Open = (this: unknown, method: string, url: string | URL, ...rest: unknown[]) => void;
type Beacon = (url: string | URL, data?: unknown) => boolean;

/** Resolves relative URLs where there is no `location`. */
const NOWHERE = 'http://local.invalid/';
const INSTALLED = Symbol.for('postureorb.localOnly');

/** Installs once per scope: refuses every request that is not for the app itself. */
export function installLocalOnlyNetwork(scope: Scope = globalThis): void {
  const marked = scope as Scope & { [INSTALLED]?: true };
  if (marked[INSTALLED]) return;
  marked[INSTALLED] = true;

  const addressOf = (input: unknown): string =>
    typeof input === 'object' && input !== null && 'url' in input ? String(input.url) : String(input);

  const allowed = (address: string): boolean => {
    try {
      const here = new URL(scope.location?.href ?? NOWHERE);
      const url = new URL(address, here);
      if (url.protocol === 'blob:' || url.protocol === 'data:' || url.protocol === 'ipc:') return true;
      if (url.protocol === 'http:' && url.host === 'ipc.localhost') return true; // Tauri IPC on Windows
      // Not `origin`: that is "null" for custom schemes such as tauri://.
      return url.protocol === here.protocol && url.host === here.host;
    } catch {
      return false;
    }
  };

  const refusal = (address: string) => new TypeError(`refused: the app is local only (${address})`);

  const { fetch } = scope;
  if (fetch) {
    scope.fetch = (input, init) => {
      const address = addressOf(input);
      return allowed(address) ? fetch.call(scope, input, init) : Promise.reject(refusal(address));
    };
  }

  const xhr = scope.XMLHttpRequest?.prototype as { open: Open } | undefined;
  if (xhr) {
    const { open } = xhr;
    xhr.open = function (method, url, ...rest) {
      const address = addressOf(url);
      if (!allowed(address)) throw refusal(address);
      open.call(this, method, url, ...rest);
    };
  }

  const navigator = scope.navigator as { sendBeacon?: Beacon } | undefined;
  const beacon = navigator?.sendBeacon;
  if (navigator && beacon) {
    navigator.sendBeacon = (url, data) => allowed(addressOf(url)) && beacon.call(navigator, url, data);
  }
}
