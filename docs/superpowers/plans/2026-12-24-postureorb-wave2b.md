# PostureOrb Wave 2b — native shell and wiring

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PostureOrb as a real app: tray icon, popover, overlay windows, call detection and quit in Rust; engine, state and
screens connected in the popover; the spike removed.

**Architecture:** The hidden popover webview is the single authority and hosts the engine (spec §4 A, §5.3). Rust owns
windows, tray, tick, cursor and microphone polling, and holds no app state beyond placement. The two sides meet only in the
"Rust ↔ JS contract" below, so both streams are built in parallel.

**Tech Stack:** Tauri 2.13 (Rust 2024), objc2 0.6 / objc2-app-kit 0.3, React 19, TypeScript, Zustand 5, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-07-postureorb-design.md`. Decisions so far and the checklist this plan closes:
`docs/superpowers/notes/2026-12-23-wave2a-outcome.md`. API facts: `docs/superpowers/notes/2026-12-07-api-facts.md`.

## Facts found while planning (2026-12-24)

- **WebKit holds camera requests of a hidden page.** `MediaDevices::getUserMedia` waits in `document->whenVisible`, an
  already granted request waits in `m_pregrantedRequests` until `isViewVisible()`, and `devicechange` waits too. With
  `hide()` the camera would not open after a login start, a pause or a call until the popover is opened. A window that is
  ordered in with alpha 0 keeps the page `visible` (spike run 4: 768 of 768 ticks) and its frames fresh. So on macOS the
  popover is **concealed, never ordered out**. This replaces the "normal `hide()`" decision in the findings.
- A click on an ordinary window activates its app. `-[NSWindow _setPreventsActivation:]` exists on macOS 26.
- `kAudioHardwarePropertyProcessObjectList` + `kAudioProcessPropertyIsRunningInput` tell which process records, without a
  permission. Checking the device instead would take music on a headset for a call.
- The author's screen: 1512×982 pt, scale 2, notch 185×32 pt. The design's capsule would have its text behind the notch.
- WebView2: windows that share a data directory must have the same browser arguments. `WebviewWindowBuilder::build`
  deadlocks on Windows inside a synchronous command or an event handler.
- `tauri-plugin-positioner` resolves tray positions only after a tray event; the first launch opens the popover before any.

## Not in this plan

Waits for the Windows log (W1): how the popover hides on Windows (`hide()` until then, behind one function), the frame
source there, final browser arguments. Real backdrop blur. Splitting `engine.ts`.

## Global Constraints

- macOS 14+, Windows 10/11 x64. No network at runtime. Nothing measured leaves the device.
- Every private macOS call is guarded by `respondsToSelector:` and logged once when missing; it never panics.
- Every `#[tauri::command]` is `async`. No `unwrap`/`expect` on runtime results outside `lib.rs::run`.
- Overlays never take focus, never activate the app, and ignore the cursor except the orb while it is hovered.
- `src/engine/core/` and every file marked PURE import nothing from Tauri, React or the DOM.
- UI copy is English, as in the design map; the copy added here is verbatim.
- pnpm only. New dependencies allowed: `tauri-plugin-single-instance` 2, `objc2-app-kit` 0.3, `objc2-core-audio` 0.3,
  `windows-registry` 0.6 (Windows only). `tauri-plugin-positioner` goes, both the crate and the npm package.
- Never commit to `wave1` or `master`, never push. Never launch the app: it needs the user's camera permission.
- Commits end with the Co-Authored-By line your own session instructions give you.

## Review Focus

1. The Mac starts, the app starts at login with the popover never opened: monitoring begins by itself. → N1 (conceal), J1
2. The app is started twice (Windows double-click): one tray icon, one camera; the running popover opens. → N1
3. The popover is open on Main and the user clicks the tray icon: it closes, and does not reopen from the same click. → N1
4. Quit from the tray while the popover page is stuck: the app still exits within 2 s. → N1
5. An external monitor is unplugged while the orb is on it or the popover is open: both are back on the screen within
   5 s. → N2

## Rust ↔ JS contract

Commands (JS → Rust; arguments camelCase in JS). "Windows" = who may call it.

| Command | Arguments | Windows |
|---|---|---|
| `show_popover` | – | popover |
| `set_popover_height` | `height: f64` logical px of the whole content | popover |
| `set_popover_pinned` | `pinned: bool` | popover |
| `set_overlay` | `style: "orb"\|"blur"\|"notch"\|"toast"`, `corner: "tl".."br"` | popover |
| `set_tray` | `status: "good"\|"mild"\|"severe"\|"idle"`, `paused: bool`, `diagnostics: bool` | popover |
| `open_camera_settings`, `quit_app` | – | popover |
| `log_metrics` | `line: String` (one JSON object) | popover |
| `log_line` | `level: "info"\|"warn"\|"error"`, `message: String` | all |
| `notch_info` | – → `{ width: f64, height: f64 } \| null`, logical px, null without a notch | notch |

Events (Rust → JS, `app.emit`):

| Event | Payload | When |
|---|---|---|
| `engine://tick` | `{ seq }` | every 1500 ms |
| `popover://visibility` | `{ visible }` | after every show and hide |
| `orb://hover` | `{ inside }` | on change |
| `native://mic-in-use` | `{ busy }` | every 3 s |
| `display://changed` | `null` | primary monitor geometry changed |
| `app://command` | `{ type: "togglePause" \| "toggleDiagnostics" \| "quit" }` | tray menu |

Window labels: `popover`, `orb`, `blur-overlay`, `notch`.

## Order

Two worktrees off `wave2`, in parallel: **native** N1 → N2 → N3 (branch `wave2b-native`), **app** J1 → J2 (branch
`wave2b-app`). Then I1 on `wave2`.

---

### Task N1: Shell — popover window, tray, commands, quit, log

**Files:** Create `src-tauri/src/{commands,tray,tick,applog}.rs`, `src-tauri/src/windows/{mod,popover,macos}.rs`,
`src-tauri/capabilities/{popover,overlays,notch}.json`. Modify `lib.rs`, `geometry.rs`, `webkit.rs`, `build.rs`,
`Cargo.toml`, `tauri.conf.json`. Delete `src-tauri/src/spike.rs`, `capabilities/default.json`.

**Interfaces — Produces:**

```rust
// geometry.rs (PURE) — physical px
pub fn popover_frame(tray: Option<Rect>, work: Rect, w: f64, h: f64, gap: f64, default_bottom: bool) -> Rect;
// windows/mod.rs
pub const POPOVER: &str = "popover"; pub const ORB: &str = "orb"; pub const BLUR: &str = "blur-overlay"; pub const NOTCH: &str = "notch";
/// Shared flags of every window; on Windows the one set of browser arguments (moved here from tauri.conf.json, unchanged).
pub fn base_builder<'a>(app: &'a AppHandle, label: &str) -> WebviewWindowBuilder<'a, Wry, AppHandle>;
// windows/popover.rs
pub fn create(app: &AppHandle) -> tauri::Result<()>;
pub fn show(app: &AppHandle); pub fn hide(app: &AppHandle); pub fn toggle(app: &AppHandle, tray: Rect);
pub fn set_height(app: &AppHandle, logical: f64); pub fn set_pinned(app: &AppHandle, pinned: bool);
pub fn place(app: &AppHandle);            // re-applies height and position; N2 calls it when the display changes
pub fn ignore_tray_click(hidden_by_blur_at: Option<Instant>, now: Instant) -> bool;   // PURE, < 300 ms
// tray.rs
pub fn build(app: &AppHandle) -> tauri::Result<()>;
pub fn update(app: &AppHandle, status: TrayStatus, paused: bool, diagnostics: bool);
pub fn ring_rgba(size: u32, colour: [u8; 3]) -> Vec<u8>;                               // PURE
// applog.rs
pub fn line(app: &AppHandle, level: &str, message: &str);      // app_log_dir()/app.log, max 1 MB
pub fn metrics(app: &AppHandle, line: &str);                   // app_log_dir()/metrics.jsonl, max 10 MB
```

- [ ] **Step 1: Failing tests** (`cargo test`):
  - `popover_frame`, gap 16 at scale 2: work `(0,66,3024,1898)`, tray `(2400,0,60,66)`, 760×1200 → `(2050,82,760,1200)`;
    tray at x 2960 → x 2248. Gap 8: work `(0,0,1920,1032)`, tray `(1700,1040,24,24)`, 380×700 → `(1522,324,380,700)`;
    height 1100 → `(1522,8,380,1016)`. Tray `None`: right edge; bottom when `default_bottom`, else top. A work area that
    starts at x −1920 clamps inside itself.
  - `ignore_tray_click`: `None` → false; 299 ms → true; 300 ms → false.
  - `ring_rgba(36, [0x10,0xB9,0x81])`: 36·36·4 bytes; centre and corners alpha 0; the ring's middle at the left edge
    opaque in the colour; soft edges have some alpha strictly between 0 and 255.
  - log file: appends lines; above the limit the file becomes `<name>.1` and a new one starts; an old `.1` is replaced;
    newlines inside a message become spaces and a message is cut at 2000 characters.
- [ ] **Step 2:** Run, watch them fail, implement the pure parts, watch them pass.
- [ ] **Step 3: Popover window.** Created hidden in `setup` from Rust; `app.windows` in the config becomes `[]`. 380 px
  wide, undecorated, transparent, always on top, skip taskbar, all workspaces, not resizable, throttling disabled. Shadow:
  on for macOS (invalidate it after each size change), off for Windows. macOS collection behaviour: `CanJoinAllSpaces |
  FullScreenAuxiliary | Stationary | IgnoresCycle`.
  - macOS conceal = `orderOut:` (gives the focus back), alpha 0, `ignoresMouseEvents`, `orderFrontRegardless`; reveal is
    the reverse, then show and focus. The window is concealed from the start and never stays ordered out. Windows: `hide()`.
  - Whether it is open is our own flag, not `is_visible()`.
  - Focus loss hides it unless pinned, and stamps the time for `ignore_tray_click`. Unpinning while it is open and not
    focused hides it.
  - Its monitor is the one under the tray icon, else the primary one. The tray rectangle comes from the click, else from
    `tray.rect()`.
- [ ] **Step 4: Tray.** Left click toggles, right click opens the menu: `Open`, `Pause monitoring` / `Resume monitoring`,
  separator, `Record diagnostics` (check item), `Show logs`, separator, `Quit`. Icon: ring 13/18 of the height, stroke
  1.5/18, not a template; 36 px on macOS, 32 px on Windows; good `#10B981`, mild `#F59E0B`, severe `#EF4444`, idle
  `#6B7482`. Tooltip `PostureOrb`. `Show logs` opens the log folder with the opener's Rust API. `update` changes only
  what differs from the last call.
- [ ] **Step 5: App behaviour.** Accessory policy; App Nap token; single instance (registered first; a second start calls
  `show`); macOS `RunEvent::Reopen` calls `show`; `ExitRequested` without a code is prevented. `Quit` emits `quit` and
  exits after 2 s by itself; `quit_app` exits at once. `open_camera_settings` opens
  `x-apple.systempreferences:com.apple.preference.security?Privacy_Camera` or `ms-settings:privacy-webcam` from Rust.
  `webkit.rs`: keep the four setters, add `_setGetUserMediaRequiresFocus:` NO, log through `applog`; move
  `set_window_invisible` into `windows/macos.rs`. `tick.rs` emits `engine://tick`. First log line: version, OS, OS version.
- [ ] **Step 6: Permissions.** `build.rs` lists the commands in an `AppManifest`. `popover.json`: the popover commands,
  `log_line`, `core:event:default`, `store:default`, `notification:default`, `autostart:default`, `os:default`.
  `overlays.json` (orb, blur-overlay, notch): `log_line` and event listen, unlisten, emit. `notch.json`: `notch_info`.
  No `core:default`, no opener from JS. CSP and devCsp: add `form-action 'none'`, `base-uri 'self'`.
  `set_overlay` and `notch_info` are stubs until N2.
- [ ] **Step 7:** `cargo test`, `cargo clippy -- -D warnings`, `pnpm test` clean. Commit
  `feat(native): popover window, tray, commands and quit`.

### Task N2: Overlays, orb hover, display changes

**Files:** Create `src-tauri/src/windows/overlays.rs`, `src-tauri/src/cursor.rs`. Modify `windows/{mod,macos}.rs`,
`geometry.rs`, `commands.rs`, `tick.rs`, `lib.rs`.

**Interfaces — Consumes:** N1's `base_builder`, labels, `popover::place`; geometry's `orb_window_origin`, `hit_orb`,
`notch_frame`. **Produces:** `overlays::set(app, Style, Corner)`, `overlays::place(app)`, `notch_info`.

- [ ] **Step 1: Failing tests.**
  - `NOTCH_H` 90 → 120: `notch_frame((0,0,1440,900))` → `(490,0,460,120)`; update the second case the same way.
  - `notch_size(screen_w, left_aux_w, right_aux_w, safe_top) -> Option<(f64, f64)>` (PURE): `(1512,663,664,32)` →
    `Some((185,32))`; `safe_top` 0 → `None`; a width that is not positive → `None`.
  - `hover_step(was_inside, cursor, origin, scale, corner) -> (bool, Duration)` (PURE; physical cursor and origin): uses
    `hit_orb` with `controls_shown = was_inside`; next poll after 33 ms within 300 logical px of the window centre, else
    100 ms. Cases: on the orb, on the strip with and without `was_inside`, far away, scale 2, corner `Tr`.
  - `display_signature` equality: position, size, scale and work area each make a difference.
- [ ] **Step 2:** Run, fail, implement, pass.
- [ ] **Step 3: Windows.** Created on first use, then only shown and hidden; exactly the active style's window is visible;
  `toast`, or `notch` off macOS, shows none. All: `base_builder` + no shadow, not focusable, `accept_first_mouse`, ignore
  the cursor. Orb 300×200 at `orb_window_origin`; blur the whole primary monitor, on Windows 1 px less in height so that
  the shell does not take it for a full-screen app; notch at `notch_frame`, top edge of the screen.
  macOS: behaviour as the popover's; level floating for orb and blur, `NSMainMenuWindowLevel + 3` for the notch;
  `_setPreventsActivation:` YES; shown with `orderFrontRegardless`. `set` calls run one after another; the last wins.
- [ ] **Step 4: Cursor thread.** Sleeps without polling while the orb is not shown. On enter: stop ignoring the cursor,
  emit `inside: true`; on leave the reverse. Hiding the orb resets both and emits `inside: false`.
- [ ] **Step 5: Display check** every 5 s from the tick thread: when the signature changed, `overlays::place`,
  `popover::place`, emit `display://changed`. No primary monitor → do nothing, look again next time.
- [ ] **Step 6:** Tests and clippy clean; commit `feat(native): overlay windows, orb hover, display changes`.

### Task N3: Microphone in use

**Files:** Create `src-tauri/src/calls.rs`. Modify `lib.rs`, `Cargo.toml`.

**Interfaces — Produces:** `calls::start(app: AppHandle)`: every 3 s emits `native://mic-in-use { busy }`.

- [ ] **Step 1: Failing tests** for two pure functions:
  - `mac_busy(processes: &[(i32, String, bool)], own_pid) -> bool` (pid, bundle id, recording): false for an empty list,
    for our own pid, and for `com.apple.CoreSpeech` ("Hey Siri"); true for any other recording process.
  - `win_busy(entries: &[(String, Option<u64>)]) -> bool` (key name, `LastUsedTimeStop`): true when a value is 0; a
    missing value is false; a name ending in `posture-orb.exe` (any case) is ignored.
- [ ] **Step 2:** Run, fail, implement, pass.
- [ ] **Step 3: macOS** reads the process list through CoreAudio. **Windows** reads
  `HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone`: its sub-keys and those
  of `NonPackaged`. A failed read counts as "not in use", is logged once, and is tried again next time.
- [ ] **Step 4:** An `#[ignore]` test prints the real result on this Mac; run it once and put the output in the report.
- [ ] **Step 5:** Tests and clippy clean; commit `feat(native): microphone-in-use detection`.

### Task J1: The popover host

**Files:** Create `src/native.ts`, `src/app/host.ts` (PURE), `src/app/diagnostics.ts` (PURE), tests for both. Modify
`src/contracts.ts`, `src/ui/popover/model.ts`, `src/engine/runtime/engine.ts`, `src/ui/popover/MainView.tsx`,
`src/dev/fixtures.ts`, and their tests.

**Interfaces — Consumes:** `Authority`, `Engine`, `Bus`, `FrameSource.preview`, the contract above. **Produces:**

```ts
// contracts.ts
Settings.diagnostics: boolean            // default false
Command = { type: 'togglePause' | 'openCalibrate' | 'toggleDiagnostics' | 'quit' }
EVENTS                                   // drop trayClick
export type TrayStatus = Level | 'idle';
export const trayStatus: (mode: Mode, level: Level) => TrayStatus;   // idle in every mode but monitoring
// model.ts — PopoverState gains
canStretch: boolean;                     // session.camera === 'ok' && session.hasBaseline
readout: string | null;                  // non-null while diagnostics is on
// engine.ts
Engine.ui().camera: { deviceId: string; label: string } | null;      // null unless open
EngineDeps.onSample?(s: TickInput): void;                            // after authority.tick, background ticks only
// native.ts — each call catches its own failure
export interface Native {
  showPopover(): void; setPopoverHeight(h: number): void; setPopoverPinned(p: boolean): void;
  setOverlay(style: NotificationStyle, corner: OrbCorner): void;
  setTray(t: { status: TrayStatus; paused: boolean; diagnostics: boolean }): void;
  openCameraSettings(): void; quitApp(): void; logMetrics(line: string): void;
  logLine(level: 'info' | 'warn' | 'error', message: string): void;
  notchInfo(): Promise<{ width: number; height: number } | null>;
}
export function tauriNative(): Native;
// diagnostics.ts
export function describeTick(t: TickInput, s: AuthorityState, mode: Mode): { json: string; readout: string };
// host.ts
export interface HostDeps {
  authority: Authority; engine: Engine; bus: Bus; native: Native; platform: 'macos' | 'windows';
  preview(): HTMLVideoElement | null;
  cameras: { list(): Promise<{ deviceId: string; label: string }[]>; onChange(cb: () => void): () => void };
  autostart: { isEnabled(): Promise<boolean>; set(on: boolean): Promise<void> };
  chime(level: 'mild' | 'severe'): void; askToastPermission(): void; now(): number;
}
export interface Host {
  getState(): PopoverState; subscribe(fn: () => void): () => void; actions: PopoverActions;
  sample(t: TickInput): void; stop(): void;
}
export async function startHost(d: HostDeps): Promise<Host>;
```

- [ ] **Step 1: Failing tests**, in Node with a real authority, `memoryBus` and fakes for the rest:
  - `getState()` returns the same object until something changed. While hidden, subscribers hear nothing; becoming
    visible publishes the current state once.
  - `openView('calibrate')` / `('stretch')` enters the engine and pins; `openView('main')` leaves and unpins.
  - Hiding: engine left, view `main`, unpinned — before the next show.
  - Stretch with `totalLeftSec` 0 → view `main`, unpinned, once.
  - Command `openCalibrate` shows the popover and opens Calibrate. `togglePause` from a view leaves the view first, then
    pauses. `toggleDiagnostics` flips the setting. `quit`: `engine.stop()`, then `authority.flush()`, then `quitApp()`;
    a flush that hangs is given 1 s; a second `quit` does nothing.
  - No baseline at start → popover shown, view `calibrate`. With a baseline → neither.
  - `setOverlay` once at start and only when style or corner changes; `setTray` the same for its three values.
  - A stored `notch` style on Windows becomes `orb` before the first `setOverlay`.
  - `patchSettings({ sound: true })` from off plays the mild chime; `{ style: 'toast' }` from another asks for the
    notification permission; repeating either value does nothing.
  - `mic-in-use` reaches the session. Cameras are listed at start, on a device change, and when the open camera changes;
    a failed listing keeps the old list. A rejected autostart change shows the real state again.
  - `attachPreview(el)`: the engine's video is placed in `el`, also when the camera opens later or the video is replaced;
    after `attachPreview(null)` nothing is touched.
  - `activeCamera` is `engine.ui().camera`; `canStretch` false without a camera or a baseline, also while paused.
  - `sample()`: off → no `logMetrics`, readout null; on → one line per call.
  - `describeTick`: JSON has `t, mode, fresh, level, score, pitch, yaw, roll, noseY, ipd, dPitch`, numbers rounded to 3
    decimals, metrics null without a face; readout `pitch +3.2° · roll -1.0° · sink +0.010 · lean +2% · score 0.42`, or
    `no face` / `no picture`.
  - `parseSettings`: `diagnostics` falls back to false.
- [ ] **Step 2:** Run, fail, implement, pass. `MainView`'s stretch button uses `state.canStretch`.
- [ ] **Step 3:** Full suite and typecheck clean; commit `feat(app): popover host`.

### Task J2: Windows of the app

**Files:** Create `src/app/{popover,overlays}.tsx`, `src/app/{heightSync,frameLoop,logging}.ts` with tests for the three
`.ts` files. Modify `src/main.tsx`, `index.html`, `src/index.css`, `src/ui/popover/Popover.tsx`, `src/ui/notch/Notch.tsx`
and its test, `src/dev/OverlayGallery.tsx`. Delete `src/spike/`, `scripts/spike-analyze.mjs`; drop
`@tauri-apps/plugin-positioner` and `-opener` from `package.json`.

**Interfaces — Consumes:** J1's `startHost`, `tauriNative`; `startMirror`, `serveAuthority`, `createEngine`,
`createVideoFrameSource`, `deliverAlert`, `tauriToast`, `createChime`.

- [ ] **Step 1: Failing tests.**
  - `heightSync({ apply, delayMs: 150, timers })`: growth is applied at once; a smaller height after 150 ms without a
    change; equal heights are not repeated; the first height is applied at once.
  - `frameLoop(cb, { minMs: 50, env })`: at most one call per 50 ms on a 120 Hz display; stopping ends it; a throwing
    callback does not end it.
  - `logging`: `console.warn`, `console.error`, `error` and `unhandledrejection` reach `logLine`, still print, at most 20
    a minute, each cut at 500 characters; a failing `logLine` does not log itself.
  - `Notch` with `notch={{ width: 185, height: 32 }}`: good and other calm modes: 289 px wide, 32 px high, bars in the
    left ear, elapsed time (monitoring only) in the right ear, no words. Mild 330×72, severe 370×76: the design's row,
    40 / 44 px high, below the notch. Without a notch unchanged. The box is 460×120 in both cases.
- [ ] **Step 2:** Run, fail, implement, pass.
- [ ] **Step 3: `main.tsx`** starts logging, then loads only its own window's module by label. `popover.tsx` is the
  composition root: persisted state → authority → source → engine (`onFire` → `deliverAlert`, `realtime` → `frameLoop`,
  `onDeviceChange` → `devicechange`) → host → `serveAuthority` → React → `engine.start()`. If this fails: log it and show
  `PostureOrb could not start. Quit it from the tray and open it again.` in the popover.
- [ ] **Step 4: Popover.** Height = header + `main.scrollHeight` + footer + 2 px, observed with a `ResizeObserver` on the
  view inside `main` too, through `heightSync` to `setPopoverHeight`. The readout, when present, is one line under the
  header: `font-num`, 10 px, muted. Page: transparent, no text selection, no context menu in production, title `PostureOrb`.
- [ ] **Step 5: Overlays.** Each keeps a mirror and renders nothing unless its style is the active one. Orb: hover from
  `orb://hover`, commands over the bus. Notch: `notchInfo()` at start and on `display://changed`; the clock runs at 1 Hz
  only while its style is active.
- [ ] **Step 6:** Suite, typecheck and build clean; no MediaPipe code in the overlays' chunks; `/preview.html` still works.
  Commit `feat(app): windows wired by label, spike removed`.

### Task I1: Together

- [ ] Merge `wave2b-native` and `wave2b-app` into `wave2`. Compare every command, argument and event name on both sides.
- [ ] Version 0.2.0 in `package.json`, `Cargo.toml`, `tauri.conf.json`; `wave2` added to the workflow's branches.
- [ ] All tests, clippy, typecheck; build `PostureOrb.app`; check entitlements and that the bundle has no spike strings.
- [ ] Final whole-branch review, one fix wave.
- [ ] `docs/superpowers/notes/2026-12-24-smoke-checklist.md`: the manual run on both machines (spec §7 + "Check on real
      machines" of the 2a outcome).
