// PURE: no Tauri, React or DOM imports.

/** `m:ss`; a started second counts, as in a countdown. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
