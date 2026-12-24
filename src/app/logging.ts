// PURE: no Tauri, React or DOM imports. The browser globals are only the defaults.

const PER_MINUTE = 20;
const MINUTE_MS = 60_000;
const MAX_CHARS = 500;

function describe(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    // WebKit's stack does not repeat the message.
    if (value instanceof Error) return `${value}\n${value.stack ?? ''}`.trimEnd();
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Copies this window's warnings, errors and uncaught failures into the app log. They still print. A loop of failures
 * must not fill the log, so at most 20 a minute are sent. Returns the function that undoes it.
 */
export function startLogging({
  logLine,
  console: out = globalThis.console,
  target = globalThis,
  now = Date.now,
}: {
  logLine(level: 'info' | 'warn' | 'error', message: string): void;
  console?: Pick<Console, 'warn' | 'error'>;
  target?: EventTarget;
  now?: () => number;
}): () => void {
  let sent: number[] = [];
  let sending = false;

  const send = (level: 'warn' | 'error', parts: () => string) => {
    if (sending) return; // what `logLine` itself reports
    sending = true;
    try {
      const at = now();
      sent = sent.filter((t) => at - t < MINUTE_MS && t <= at);
      if (sent.length >= PER_MINUTE) return;
      sent.push(at);
      logLine(level, parts().slice(0, MAX_CHARS));
    } catch {
      // Nowhere left to report it.
    } finally {
      sending = false;
    }
  };

  const { warn, error } = out;
  const forward = (level: 'warn' | 'error', print: (...args: unknown[]) => void) =>
    (...args: unknown[]) => {
      print.apply(out, args);
      send(level, () => args.map(describe).join(' '));
    };
  out.warn = forward('warn', warn);
  out.error = forward('error', error);

  const onError = (e: Event) => {
    const { message, filename, lineno } = e as Event & { message?: string; filename?: string; lineno?: number };
    send('error', () => `uncaught: ${message ?? 'error'}${filename ? ` (${filename}:${lineno})` : ''}`);
  };
  const onRejection = (e: Event) =>
    send('error', () => `unhandled rejection: ${describe((e as Event & { reason?: unknown }).reason)}`);
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);

  return () => {
    out.warn = warn;
    out.error = error;
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
