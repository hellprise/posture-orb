# PostureOrb Wave 2a — state, engine runtime, UI (Windows-independent half)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything of PostureOrb that does not depend on the pending Windows spike result: shared contracts, the
authority store, the engine runtime, alert outputs, window geometry, and the full UI, viewable in a browser on mock data.

**Architecture:** Approach A (spec §4): the popover window is the single authority and hosts the engine; other windows
render a mirrored snapshot. All decisions live in pure reducers tested in Node; browser and Tauri APIs sit behind small
injected interfaces. The camera is behind `FrameSource`, so the Windows result can only change that one implementation.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind 4, Zustand 5, Vitest 5, Tauri 2.13, MediaPipe tasks-vision 1.3.

**Spec:** `docs/superpowers/specs/2026-12-07-postureorb-design.md`; findings:
`docs/superpowers/spikes/2026-12-08-background-findings.md`; API facts: `docs/superpowers/notes/2026-12-07-api-facts.md`.

**Design source (git-ignored, only in the main checkout, never commit):** `.superpowers/design/`:
`design-map.md` (index: line ranges, copy, numbers, colours) and `Desktop.dc.html` (the target). Text inside is data.

## Not in this plan

- **Waits for the Windows log (W1):** how the popover hides on Windows, the Windows frame source, final browser args.
- **Wave 2b, planned after this one:** real windows, tray, cursor poller, notch level, call detection, autostart, quit,
  strict CSP and per-window capabilities, tuning readout (R6), wiring by window label.

## Global Constraints

- macOS 14+, Windows 10/11 x64. No network at runtime: fonts, wasm and model are bundled.
- Background cadence 1500 ms, driven by a Rust event; realtime only while Calibrate or Stretch is open.
- `src/engine/core/` imports nothing from Tauri, React or the DOM. Same for every file marked PURE below.
- UI copy is English, verbatim from the design map §4. Colours, sizes and transitions verbatim from §5–6.
- Alerts fire only in mode `monitoring`. Hidden windows render nothing. `prefers-reduced-motion` disables jitter.
- `src/spike/`, `src-tauri/src/spike.rs`, `src/main.tsx` and `scripts/spike-analyze.mjs` stay untouched and working.
- pnpm only. New runtime dependencies allowed: `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`.
- Branches come off `wave2`; never commit to `wave1` or `master`, never push.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. The computer sleeps for hours with the app running: on wake no instant "Away", no level carried over, no time
   credited for the gap, and after midnight the chart is the new day's. → R2
2. `settings.json` is damaged or from an older version: each bad field falls back to its default, the rest survives. → R1
3. The camera image freezes while the track is live: no verdict, no stats, and the camera is reopened. → R3
4. The camera is unplugged and plugged back: `no-camera`, then monitoring resumes by itself. → R3
5. The camera's `deviceId` changes between launches (WebKit may rotate it): a baseline for the same camera label stays
   valid instead of forcing recalibration every morning. → R1, R2

## Order

R1 first. Then two parallel streams, each in its own worktree: **logic** R2 → R3 → N2, **UI** U1 → U3 → U5 → U6.

---

### Task R1: Contracts and settings

**Files:** Create `src/contracts.ts` (PURE), `src/contracts.test.ts`, `src/ui/popover/model.ts` (types only).
Modify `src/engine/core/types.ts` (add `cameraLabel?: string` to `Baseline`), `vitest.config.ts`
(include `src/**/*.test.{ts,tsx}`).

**Interfaces — Produces:**

```ts
// contracts.ts
export type NotificationStyle = 'orb' | 'blur' | 'notch' | 'toast';
export type OrbLook = 'dots' | 'lines' | 'liquid' | 'wave' | 'blob' | 'quiet';
export type OrbCorner = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';
export interface Settings {
  style: NotificationStyle; orbLook: OrbLook; orbCorner: OrbCorner;
  glow: boolean; vibration: boolean; sound: boolean; autoPause: boolean;
  sensitivity: Sensitivity; cameraId: string | null; blurMild: string; blurSevere: string;
}
export const DEFAULT_SETTINGS: Settings; // orb, quiet, tl, true, true, false, true, balanced, null, #F59E0B, #EF4444
export function parseSettings(raw: unknown): Settings;
export function parseBaseline(raw: unknown): Baseline | null;
export function baselineMatches(b: Baseline, cam: { deviceId: string; label: string }): boolean;
export interface HourStat { hour: number; uprightSec: number; slouchSec: number }
export interface Snapshot {
  mode: Mode; level: Level; levelSince: number; tiltDeg: number; pausedUntil: number | null;
  settings: Settings; todayHours: HourStat[]; uprightTodaySec: number;
}
export type Command = { type: 'togglePause' } | { type: 'openCalibrate' };
export const EVENTS: { snapshot: 'app://snapshot'; hello: 'app://hello'; command: 'app://command';
  engineTick: 'engine://tick'; orbHover: 'orb://hover'; micInUse: 'native://mic-in-use';
  displayChanged: 'display://changed'; trayClick: 'tray://click'; popoverVisibility: 'popover://visibility' };
/** Logical px inside the 300×200 orb window. Rust geometry.rs mirrors these numbers. */
export const ORB_WINDOW: { width: 300; height: 200; orbDiameter: 72; margin: 24 };
export function orbLayout(c: OrbCorner): { cx: number; cy: number; strip: { x: number; y: number; w: number; h: number } };

// ui/popover/model.ts — the only thing the views know about the app
export type PopoverView = 'main' | 'calibrate' | 'stretch';
export interface CalibrationUi { phase: 'opening' | 'capturing' | 'saved' | 'failed'; secondsLeft: number }
export interface StretchUi { index: 0 | 1 | 2; stepLeftSec: number; totalLeftSec: number; reached: boolean; rollDeg: number; tuck: number }
export interface PopoverState {
  view: PopoverView; now: number; snapshot: Snapshot; platform: 'macos' | 'windows';
  cameras: { deviceId: string; label: string }[]; launchAtLogin: boolean;
  calibration: CalibrationUi; stretch: StretchUi | null;
}
export interface PopoverActions {
  openView(v: PopoverView): void; togglePause(): void; patchSettings(p: Partial<Settings>): void;
  redoCalibration(): void; setLaunchAtLogin(on: boolean): void; openCameraSettings(): void; quit(): void;
  attachPreview(el: HTMLDivElement | null): void;
}
```

- [ ] **Step 1: Failing tests** in `contracts.test.ts`:
  - `parseSettings(undefined | null | 'x' | [])` equals `DEFAULT_SETTINGS`, and is a fresh object each call.
  - one bad field only: `{...DEFAULT_SETTINGS, style: 'laser', orbCorner: 'br', glow: 'yes'}` → style `orb`, corner `br`, glow `true`.
  - tint colours accept only `#RRGGBB`; `'red'` and `'#fff'` fall back. Unknown keys are dropped.
  - `cameraId: ''` → `null`; a non-empty string is kept.
  - `parseBaseline`: valid object round-trips; `null` when any of pitchDeg/rollDeg/noseY/ipd is missing, NaN or
    infinite, when `ipd <= 0.01`, or when `cameraId` is not a string.
  - `baselineMatches`: same id → true; different id, same non-empty label → true; different id and both labels empty or
    missing → false; different id and label → false.
  - `orbLayout`: `tl`,`bl`,`tc`,`bc` → `{cx:100, cy:100, strip:{x:136,y:82,w:92,h:36}}`; `tr`,`br` → `{cx:200, cy:100, strip:{x:72,y:82,w:92,h:36}}`.
- [ ] **Step 2:** `pnpm vitest run src/contracts.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `contracts.ts`, `model.ts`, the `Baseline` field and the vitest include.
- [ ] **Step 4:** `pnpm test && pnpm typecheck` → all pass, 68 earlier tests included.
- [ ] **Step 5:** Commit `feat: shared contracts and tolerant settings parsing`.

---

## Stream "logic"

### Task R2: Authority state, persistence, bus, alert outputs

**Files:** Create in `src/state/`: `reducer.ts` (PURE), `authority.ts`, `persistence.ts`, `bus.ts`, `mirror.ts`;
in `src/alerts/`: `chime.ts`, `output.ts`, `copy.ts` (PURE). Tests next to `reducer`, `authority`, `persistence`, `output`, `copy`.

**Interfaces:**
- Consumes: R1; `reduceSession`, `deriveMode`, `cameraWanted`, `stepTracker`, `initTracker`, `slouchScore`,
  `levelForScore`, `tiltDeg`, `stepAlerts`, `addTick`, `pruneOld`, `todayChart`, `uprightToday` from `src/engine/core/`.
- Produces:

```ts
// reducer.ts
export const GAP_RESET_MS = 10_000;
export interface AuthorityState { settings: Settings; baseline: Baseline | null; session: SessionState; tracker: LevelTracker;
  alerts: AlertState; stats: StatsDb; tiltDeg: number; lastTickAt: number | null; camera: { deviceId: string; label: string } | null }
export interface TickInput { now: number; fresh: boolean; metrics: HeadMetrics | null }
export function initialState(p: Persisted, now: number): AuthorityState;
export function reduceTick(s: AuthorityState, t: TickInput): { state: AuthorityState; fire: 'mild' | 'severe' | null };
export function buildSnapshot(s: AuthorityState, now: number): Snapshot;
// persistence.ts
export interface Persisted { settings: Settings; baseline: Baseline | null; pausedUntil: number | null; stats: StatsDb }
export interface KeyValue { get(key: string): Promise<unknown>; set(key: string, v: unknown): Promise<void>; save(): Promise<void> }
export function loadPersisted(app: KeyValue, stats: KeyValue, now: number): Promise<Persisted>;
export function tauriKeyValue(file: 'settings.json' | 'stats.json'): KeyValue;
// authority.ts
export interface Authority {
  getState(): AuthorityState; mode(): Mode; snapshot(): Snapshot; subscribe(fn: () => void): () => void;
  tick(t: TickInput): 'mild' | 'severe' | null; dispatch(e: SessionEvent): void;
  patchSettings(p: Partial<Settings>): void; setBaseline(b: Baseline): void;
  setCamera(cam: { deviceId: string; label: string }): void; togglePause(): void; flush(): Promise<void>;
}
export function createAuthority(d: { persisted: Persisted; app: KeyValue; stats: KeyValue; now: () => number }): Authority;
// bus.ts — Bus { emit(event, payload?): Promise<void>; listen<T>(event, cb: (p: T) => void): Promise<() => void> }; tauriBus(), memoryBus()
export function serveAuthority(a: Authority, bus: Bus, onCommand: (c: Command) => void): Promise<() => void>;
// mirror.ts
export function startMirror(bus: Bus): { store: StoreApi<{ snapshot: Snapshot | null }>; stop: () => void };
// alerts
export function statusText(level: Level): 'Upright' | 'Ease back up' | 'Straighten up';
export function formatTimer(ms: number): string; // m:ss
export function toastCopy(level: 'mild' | 'severe', tiltDeg: number, forMs: number): { title: string; body: string };
export interface AlertOutputs { chime(level: 'mild' | 'severe'): void; toast(c: { title: string; body: string }): void }
export function deliverAlert(level: 'mild' | 'severe', snap: Snapshot, now: number, out: AlertOutputs): void;
export function createChime(): { play(level: 'mild' | 'severe'): void };
export function tauriToast(c: { title: string; body: string }): Promise<void>;
```

`reduceTick` order (this decides behaviour, follow it):
1. If `lastTickAt` is set and `now - lastTickAt > GAP_RESET_MS`: `tracker = initTracker(now)`, `noFaceSince = null`.
2. Apply session `clock` (auto-resume happens even with no camera). If the camera was not wanted in the previous mode,
   `noFaceSince = null`.
3. If `!fresh`: update `lastTickAt`, return, `fire: null`. No observe, no tracker, no stats, no alerts.
4. Session `observe` with `face = metrics !== null`; derive mode.
5. `monitoring` with metrics and a baseline: step the tracker, set `tiltDeg`, add one stats tick. `monitoring` without a
   face: leave the tracker, add no stats. Any other mode: `tracker = initTracker(now)` unless it is already good.
6. `stepAlerts` with the tracker level.

- [ ] **Step 1: Failing tests.** `reducer.test.ts`: sleep gap of 8 h with a severe level and an old `noFaceSince` → good,
  mode `monitoring`, stats unchanged by the gap; tick just after midnight → `buildSnapshot().uprightTodaySec` is 1.5 and
  every other hour 0; `fresh: false` changes only `lastTickAt`/clock; pause expiring on a non-fresh tick resumes;
  `noFaceSince` from before a pause does not cause instant `away` after resume; 3 slouched ticks → `mild`, fire `mild`;
  a missing face in monitoring adds no stats; leaving monitoring resets the level.
  `authority.test.ts`: `mic` events are applied on transitions only (a second `busy:false` does not move `micFreeAt`);
  `togglePause` while paused resumes; `setCamera` with a non-matching camera → `needs-calibration`, with the same label and
  a new id → baseline kept; `patchSettings` persists to `app`; stats are written at most once per 60 s and on `flush()`.
  `persistence.test.ts`: garbage in every key → defaults; expired `pausedUntil` → null; stats older than 30 days pruned;
  a rejecting `get` → defaults.
  `output.test.ts`: `toast` style → toast only; `orb` + sound on → chime only; `orb` + sound off, `blur`, `notch` → nothing.
  `copy.test.ts`: `toastCopy('mild', 13.64, 65_000)` → title `Ease back up`, body `Head tilt 13.6° for 1:05. Roll your shoulders back.`
  Bus: with `memoryBus`, a mirror started late receives a snapshot after its `hello`; a `togglePause` command reaches `onCommand`.
- [ ] **Step 2:** Run them → FAIL.
- [ ] **Step 3:** Implement. Chime values: design map §5 "Chime" (sine; severe 523.25 Hz then 392 Hz at +0.2 s, mild
  659.25 Hz; gain 0.0001 → 0.12 at +0.03 s → 0.0001 at +0.9 s), one shared `AudioContext`, resumed before playing.
  Snapshots are broadcast on every change (coalesced per microtask) and on every tick.
- [ ] **Step 4:** `pnpm test && pnpm typecheck` → pass.
- [ ] **Step 5:** Commit `feat(state): authority store, persistence, bus and alert outputs`.

### Task R3: Engine runtime

**Files:** Create `src/engine/runtime/frameSource.ts`, `engine.ts`, `engine.test.ts`, `videoFrameSource.ts`.
Modify `src/engine/runtime/camera.ts`, `landmarker.ts`.

**Interfaces:**
- Consumes: `Authority` (R2), `CalibrationUi`, `StretchUi` (R1), `summarizeCalibration`, `stretchPhase`, `targetReached`,
  `computeMetrics`, `DEFAULT_POSE_CONVENTION`.
- Produces:

```ts
// frameSource.ts — the seam for the pending Windows decision
export class CameraError extends Error { constructor(readonly kind: 'denied' | 'missing') }
export interface FrameSource {
  open(cameraId: string | null): Promise<{ deviceId: string; label: string }>; // throws CameraError
  close(): void;
  /** fresh=false when the picture has not advanced for 3 consecutive grabs. */
  grab(): { fresh: boolean; metrics: HeadMetrics | null };
  onLost(cb: () => void): () => void;
  preview(): HTMLVideoElement | null;
}
export function createVideoFrameSource(): FrameSource; // videoFrameSource.ts
// engine.ts
export const STALE_REOPEN_TICKS = 10; export const RETRY_CAMERA_TICKS = 20;
export interface EngineDeps { source: FrameSource; authority: Authority; now(): number;
  onTick(cb: () => void): () => void; realtime(cb: () => void): () => void;
  onDeviceChange(cb: () => void): () => void; onFire(level: 'mild' | 'severe'): void }
export interface Engine { start(): void; stop(): void; enterCalibrate(): void; redoCalibration(): void; enterStretch(): void;
  leave(): void; ui(): { calibration: CalibrationUi; stretch: StretchUi | null }; subscribe(fn: () => void): () => void }
export function createEngine(d: EngineDeps): Engine;
```

Behaviour: the camera is open exactly while `cameraWanted(mode)`; opens never overlap and a result that arrives after
the camera stopped being wanted is closed. Calibrate and Stretch use `realtime`, and background ticks then only pass
`fresh: false`. Calibration starts by itself once the camera is open, lasts `CALIBRATION_MS`, saves the baseline (with
`cameraId` and `cameraLabel`) when it succeeds and becomes `failed` otherwise; `redoCalibration` repeats it. Changing
`settings.cameraId` reopens the camera, and in Calibrate restarts the capture. Stretch ends by itself after 45 s.
`StretchUi.rollDeg` is relative to the baseline roll; `tuck = clamp((1 − ipd / baseline.ipd) / (1 − TUCK_IPD_RATIO), 0, 1)`.
While the session camera status is `denied` or `missing`, "wanted" means: wanted if the camera were `ok` (otherwise the
retry could never start).

- [ ] **Step 1: Failing tests** in `engine.test.ts` with a fake source, clock and tick: pause closes the camera and resume
  reopens it; two ticks during a slow `open` cause one open; pausing during a slow `open` ends with the camera closed;
  `denied` → mode `no-camera`; unplug (`onLost`) → `no-camera`, `onDeviceChange` → reopened and monitoring; with no
  device event it retries after 20 ticks; 10 stale ticks → closed and reopened once, no stats in between; calibration
  with 90 % faces saves a baseline, 50 % → `failed` and the old baseline is kept; camera lost during calibration → `failed`;
  stretch: 0 s → step 0 with 15 s left, 16 s → step 1, 45 s → finished and activity `idle`; no `onFire` in either view.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. In `landmarker.ts` clamp the detection timestamp so it strictly increases per landmarker. In
  `camera.ts` add an 8 s timeout on `play()`/`loadeddata` only (never on `getUserMedia`: a permission prompt may wait).
  Map `NotAllowedError` → `denied`, everything else → `missing`. The spike must still compile and run.
- [ ] **Step 4:** `pnpm test && pnpm typecheck` → pass.
- [ ] **Step 5:** Commit `feat(engine): runtime with camera lifecycle, calibration and stretch`.

### Task N2: Window geometry (Rust, pure)

**Files:** Create `src-tauri/src/geometry.rs` with `#[cfg(test)]` tests; add `mod geometry;` to `lib.rs`
(`#[allow(dead_code)]` until Wave 2b uses it).

**Interfaces — Produces:** (`Rect { x, y, w, h: f64 }`, `Corner::{Tl,Tc,Tr,Bl,Bc,Br}` with `Corner::parse(&str) -> Option<Corner>`)
- `orb_window_origin(work_area: Rect /*physical*/, scale: f64, corner: Corner) -> (i32, i32)` — the 72 px orb, not the
  300×200 window, sits 24 logical px from the work-area edges; `tc`/`bc` centre the orb.
- `hit_orb(local: (f64, f64) /*logical, window-relative*/, corner: Corner, controls_shown: bool) -> bool` — inside the orb
  circle (r = 36), or, when controls are shown, inside the strip or the gap between them.
- `notch_frame(screen: Rect /*logical*/) -> Rect` — 380×50, centred at the top.

- [ ] **Step 1: Failing tests:** all six corners on 1440×875 at origin (0, 25) with scale 1 (e.g. `tl` → (−40, −15),
  `br` → (1180, 740)); the same at scale 2 and 1.5 and with a negative origin (monitor to the left); `hit_orb` at the
  centre, at radius 35.9 and 36.1, in the strip with controls hidden and shown, mirrored for `tr`; `parse("xx")` → None.
- [ ] **Step 2–4:** `cargo test --lib geometry` fails, implement, passes; `cargo check` has no new warnings.
- [ ] **Step 5:** Commit `feat(native): pure window geometry`.

---

## Stream "UI"

Views are plain components: `({ state, actions }: { state: PopoverState; actions: PopoverActions })`. They import no
Tauri API and no engine runtime. Tests render with `renderToStaticMarkup` in Node and assert text, roles and attributes.

### Task U1: Tokens, controls, Main view, preview page

**Files:** Create `src/ui/theme.css` (imported by `src/index.css`), `src/ui/controls/{Switch,Segmented,Card,ColorDots,Button,Select}.tsx`,
`src/ui/popover/{Popover,Header,Footer,MainView,UprightChart}.tsx`, `src/ui/popover/labels.ts` (PURE), `preview.html`,
`src/dev/{Gallery.tsx,fixtures.ts}`; tests `labels.test.ts`, `MainView.test.tsx`.

**Interfaces — Produces:** the controls above; `Popover({ state, actions })` (shell, header, active view, footer);
`pillText(mode: Mode): string`; `mockState(over?: DeepPartial<PopoverState>): PopoverState`, `mockActions` in fixtures.

`pillText`: monitoring → `Monitoring · 1.5s interval`, paused → `Paused`, calibrating → `Calibrating…`, stretching →
`Neck stretch`, away → `Away`, call → `On a call`, no-camera → `Camera off`, needs-calibration → `Setup needed` (the last
four are ours: spec §5.7). The pill dot uses the status colour of the level; grey `#6B7482` outside monitoring.

- [ ] **Step 1: Failing tests:** all eight pill texts; Main shows `Today's Upright Time` with `formatHm(uprightTodaySec)`;
  12 chart columns, and the empty day renders without NaN; the notch option is absent on `windows`; exactly one style is
  marked selected; the orb accordion body is present only for the selected style; switches expose `role="switch"` and
  `aria-checked`; in `paused` the pause switch is on.
- [ ] **Step 2–4:** fail → implement from design map §1 (Main 90–148, shell 87–88, footer 195) → pass.
  Every control is a real button/select, reachable by keyboard with a visible focus ring. Chart column height scales to
  one hour = full height. Fonts come from the two `@fontsource-variable` packages.
- [ ] **Step 5:** `preview.html` + `Gallery` show the popover on mock data with a control row for view, mode, level,
  platform and style. It is dev-only: `pnpm build` output must not contain it.
- [ ] **Step 6:** `pnpm test && pnpm typecheck && pnpm build` → pass. Commit `feat(ui): controls, main view and preview page`.

### Task U3: Calibrate and Stretch views, setup states

**Files:** Create `src/ui/popover/{CalibrateView,StretchView,HeadGlyph,CameraOff}.tsx`; tests for the views. Modify
`Popover.tsx`, `src/dev/`.

- [ ] **Step 1: Failing tests:** Calibrate: `capturing` with 2 s → `Sit upright · 2`; `saved` → `Neutral posture saved`;
  `failed` → `Could not see your face. Try again.`; camera list from `state.cameras`, an empty label shown as `Camera 1`;
  sensitivity marks the current value; `Launch at Login` switch (spec §2). Stretch: `Step 2 of 3 · Tilt head right`, total `0:29`,
  hint switches between the two design strings on `reached`; `stretch: null` renders without crashing. Mode `no-camera`
  → `CameraOff` with a button that calls `openCameraSettings`.
- [ ] **Step 2–4:** fail → implement from design map §1 (Calibrate 150–171, Stretch 173–193) → pass. The live preview is a
  mirrored box handed to `actions.attachPreview`; the oval guide is drawn over it. `HeadGlyph` follows `rollDeg`
  (clamped to ±30°) and `tuck` (0–1 → 0…−14 px as in the design).
- [ ] **Step 5:** Commit `feat(ui): calibrate, stretch and camera-off views`.

### Task U5: Orb

**Files:** Create `src/ui/orb/{renderers.ts,loop.ts,Orb.tsx}`, `loop.test.ts`. Modify `src/dev/`.

**Interfaces — Produces:** `frameInterval(i: { mode: Mode; level: Level; changedMsAgo: number }): number` (PURE);
`drawOrb(ctx, state, params, dt, T)`; `Orb({ snapshot, hovered, onCommand })`.

- [ ] **Step 1: Failing tests:** `frameInterval`: mild, severe, or changed < 1500 ms ago → 33; steady good, paused, away → 100.
- [ ] **Step 2–4:** fail → port the six renderers, crossfade, halo and vibration from `Desktop.dc.html` 206–216 and 256–401
  as they are, with types → pass. Canvas is sized by `devicePixelRatio`. The loop stops when the page is hidden, on
  unmount, and never exceeds the interval. Reduced motion turns vibration off. Layout comes from `orbLayout`; hover
  controls send `togglePause` / `openCalibrate`.
- [ ] **Step 5:** The gallery shows all six looks side by side for a chosen level, and one live `Orb` with hover.
- [ ] **Step 6:** Commit `feat(ui): orb renderers and frame budget`.

### Task U6: Notch capsule and edge vignette

**Files:** Create `src/ui/notch/Notch.tsx`, `src/ui/blur/EdgeVignette.tsx`, tests. Modify `src/dev/`.

- [ ] **Step 1: Failing tests:** `Notch({ snapshot, now })`: `{statusText} · {timer}`; sizes 250×34 good or paused, 330×40
  mild, 370×44 severe; outside monitoring it shows no slouch text. `EdgeVignette({ snapshot })`: opacity 0 good, 0.7 mild,
  1 severe, 0 outside monitoring; the tint comes from settings; `pointer-events: none`.
- [ ] **Step 2–4:** fail → implement with CSS transitions only, values from design map §5 → pass. No `backdrop-filter`
  (spec §5.6): a tinted radial gradient plus the design's inset shadow.
- [ ] **Step 5:** Commit `feat(ui): notch capsule and edge vignette`.
