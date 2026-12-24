// PURE: no Tauri, React or DOM imports. The browser globals are only the defaults.

const PER_MINUTE = 20;
const MINUTE_MS = 60_000;
const MAX_CHARS = 500;
/** MediaPipe prints its ordinary messages as errors and warnings: `INFO: …`, and glog's `I0000 …` and `W0000 …`. */
const ORDINARY = /^(INFO:|[IW]\d{4} )/;
/** The date, time and thread of a glog line, which would make every repeat look new. */
const GLOG_STAMP = /^([IW])\d{4} [\d:.]+\s+\d+\s+/;
const MAX_ORDINARY = 100;

/** V8's stack starts with the message, WebKit's does not have it. */
function describeError(e: Error): string {
  const stack = e.stack ?? '';
  if (stack.includes(String(e))) return stack;
  // A name set in the constructor comes too late for V8's stack.
  const head = e.message && stack.includes(e.message) ? e.name : String(e);
  return `${head}\n${stack}`.trimEnd();
}

function describe(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    if (value instanceof Error) return describeError(value);
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Copies this window's warnings, errors and uncaught failures into the app log. They still print. A loop of failures
 * must not fill the log, so at most 20 a minute are sent. MediaPipe's ordinary messages are sent once each, as `info`,
 * and do not count. Returns the function that undoes it.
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
  const noted = new Set<string>();

  const guarded = (write: () => void) => {
    if (sending) return; // what `logLine` itself reports
    sending = true;
    try {
      write();
    } catch {
      // Nowhere left to report it.
    } finally {
      sending = false;
    }
  };

  const send = (level: 'warn' | 'error', parts: () => string) =>
    guarded(() => {
      const at = now();
      sent = sent.filter((t) => at - t < MINUTE_MS && t <= at);
      if (sent.length >= PER_MINUTE) return;
      sent.push(at);
      logLine(level, parts().slice(0, MAX_CHARS));
    });

  const note = (message: string) =>
    guarded(() => {
      const key = message.replace(GLOG_STAMP, '$1 ');
      if (noted.has(key) || noted.size >= MAX_ORDINARY) return;
      noted.add(key);
      logLine('info', message.slice(0, MAX_CHARS));
    });

  const { warn, error } = out;
  const forward = (level: 'warn' | 'error', print: (...args: unknown[]) => void) =>
    (...args: unknown[]) => {
      print.apply(out, args);
      const message = () => args.map(describe).join(' ');
      if (typeof args[0] === 'string' && ORDINARY.test(args[0])) note(message());
      else send(level, message);
    };
  out.warn = forward('warn', warn);
  out.error = forward('error', error);

  const onError = (e: Event) => {
    const { message, filename, lineno } = e as Event & { message?: string; filename?: string; lineno?: number };
    send('error', () => `uncaught: ${message ?? 'error'}${filename ? ` (${filename}:${lineno})` : ''}`);
  };
  const onRejection = (e: Event) =>
    send('error', () => `unhandled rejection: ${describe((e as Event & { reason?: unknown }).reason)}`);
  const onViolation = (e: Event) => {
    const { effectiveDirective, blockedURI } = e as Event & { effectiveDirective?: string; blockedURI?: string };
    send('error', () => `csp: ${effectiveDirective} ${blockedURI}`);
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  target.addEventListener('securitypolicyviolation', onViolation);

  return () => {
    out.warn = warn;
    out.error = error;
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
    target.removeEventListener('securitypolicyviolation', onViolation);
  };
}
