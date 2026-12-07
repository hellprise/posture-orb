# PostureOrb Wave 1 Implementation Plan — scaffold, background spike, engine core

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A runnable Tauri v2 + React skeleton, a go/no-go answer on background camera sampling for macOS and Windows,
and the pure, fully tested posture logic (metrics, classifier, session, alerts, stats, calibration, stretch).

**Architecture:** Approach A from the spec — the engine runs in the `popover` webview. Wave 1 builds the scaffold (T1),
then two streams run in parallel: the spike (S1–S3) on branch `spike/background`, and the engine core (E1–E5) on branch
`feat/engine-core`. Engine core is pure TypeScript with no Tauri or DOM imports, test-first with Vitest.

**Tech Stack:** Tauri 2.13, Rust 1.95, React 19, TypeScript, Vite, Tailwind CSS v4, Zustand, Vitest,
@mediapipe/tasks-vision 1.3.0, objc2-foundation (macOS).

**Spec:** `docs/superpowers/specs/2026-12-07-postureorb-design.md` · API facts: `docs/superpowers/notes/2026-12-07-api-facts.md`
· Roadmap: `docs/superpowers/plans/2026-12-07-postureorb-roadmap.md`

## Global Constraints

- Platforms: macOS 14+ and Windows 10/11 x64 (WebView2). Rust ≥ 1.94.
- No runtime network requests: MediaPipe wasm and model are served from `public/mediapipe/`.
- Bundle identifier `com.postureorb.desktop`, product name `PostureOrb`, version `0.1.0`.
- Window labels: `popover`, `orb`, `blur-overlay`, `notch` (exact strings).
- Cadence: background tick every 1500 ms.
- Engine core files (`src/engine/core/*`) import nothing from `@tauri-apps/*`, React or the DOM.
- Package manager pnpm. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- UI copy is English.

## Review Focus

1. Laptop sleeps for hours, then wakes: the first tick after wake adds exactly one tick (1.5 s) to stats, and an expired
   pause is cleared on the first clock event — tests in E4 and E3.
2. The app runs past midnight: the new day starts with an empty chart, yesterday's data is kept — test in E4.
3. The landmarker finds no face, or returns fewer than 478 points: metrics are `null` and count as "no face", never as a
   level — tests in E1 and E3.
4. A degenerate baseline (ipd 0, NaN metrics): the score stays finite and the level stays `good` rather than flipping
   to severe — test in E2.
5. The camera disappears or the OS kills the stream after sleep: owned by Wave 2 task R3 (runtime), not covered here.

---

### Task T1: Scaffold the app

**Files:**
- Create (from template): `package.json`, `vite.config.ts`, `tsconfig*.json`, `index.html`, `src/main.tsx`,
  `src/index.css`, `src-tauri/**` (Cargo.toml, build.rs, tauri.conf.json, src/main.rs, src/lib.rs, icons/)
- Create: `src-tauri/Info.plist`, `src-tauri/capabilities/default.json`, `src/engine/core/types.ts`,
  `scripts/fetch-assets.mjs`, `vitest.config.ts`
- Modify: `.gitignore`

**Interfaces:**
- Produces: `src/engine/core/types.ts` exactly:

```ts
export type Level = 'good' | 'mild' | 'severe';
export type Sensitivity = 'gentle' | 'balanced' | 'strict';
export type Mode =
  | 'monitoring' | 'paused' | 'away' | 'call'
  | 'calibrating' | 'stretching' | 'no-camera' | 'needs-calibration';
export interface HeadMetrics { pitchDeg: number; yawDeg: number; rollDeg: number; noseY: number; ipd: number }
export interface Baseline { pitchDeg: number; rollDeg: number; noseY: number; ipd: number; cameraId: string; at: number }
export interface PoseConvention { layout: 'row-major' | 'column-major'; pitchSign: 1 | -1; rollSign: 1 | -1 }
```

- Produces: scripts `pnpm dev` (vite), `pnpm tauri`, `pnpm test` (`vitest run --passWithNoTests`),
  `pnpm typecheck` (`tsc --noEmit`), `pnpm assets` (`node scripts/fetch-assets.mjs`), `predev`/`prebuild` run `assets`.

- [ ] **Step 1: Scaffold into a temp dir and copy in**

```bash
cd "$TMPDIR" && rm -rf postureorb-scaffold && pnpm create tauri-app postureorb-scaffold --template react-ts --manager pnpm --identifier com.postureorb.desktop --yes
rsync -a --exclude .gitignore "$TMPDIR/postureorb-scaffold/" /Users/maksimleoha/web/my/posture-orb/
```

Merge the template's `.gitignore` lines into ours; add `public/mediapipe/`. Then `pnpm install`.

- [ ] **Step 2: Add dependencies**

```bash
pnpm add zustand @mediapipe/tasks-vision @tauri-apps/plugin-store @tauri-apps/plugin-notification @tauri-apps/plugin-autostart @tauri-apps/plugin-positioner @tauri-apps/plugin-os @tauri-apps/plugin-opener
pnpm add -D vitest tailwindcss @tailwindcss/vite
cd src-tauri && cargo add tauri-plugin-store tauri-plugin-notification tauri-plugin-autostart tauri-plugin-os tauri-plugin-opener && cargo add tauri-plugin-positioner --features tray-icon && cargo add tauri --features tray-icon,image-png
```

Tailwind v4: `@tailwindcss/vite` in `vite.config.ts`, `@import "tailwindcss";` in `src/index.css` (check Context7 if the
setup differs). `vitest.config.ts`: `environment: 'node'`, `include: ['src/**/*.test.ts']`.

- [ ] **Step 3: Configure Tauri**

`tauri.conf.json`: productName `PostureOrb`, version `0.1.0`, identifier `com.postureorb.desktop`,
`bundle.macOS.signingIdentity: "-"`, `bundle.macOS.minimumSystemVersion: "14.0"`. One window for now:
`{ "label": "popover", "width": 380, "height": 600, "resizable": false, "visible": true, "backgroundThrottling": "disabled" }`.
`src-tauri/Info.plist`: `NSCameraUsageDescription` = `PostureOrb uses your camera on this computer to check your posture. Video never leaves your device.`
`capabilities/default.json`: windows `["popover", "orb", "blur-overlay", "notch"]`; permissions `core:default`,
`core:event:default`, `core:window:allow-show`, `core:window:allow-hide`, `core:window:allow-set-size`,
`core:window:allow-set-position`, `core:window:allow-set-focus`, `core:window:allow-set-ignore-cursor-events`,
`store:default`, `notification:default`, `autostart:default`, `positioner:default`, `os:default`, `opener:default`.
`lib.rs`: register store, notification, autostart (`MacosLauncher::LaunchAgent, None`), positioner, os, opener plugins;
remove the template's `greet` command.

- [ ] **Step 4: Asset script and app entry**

`scripts/fetch-assets.mjs`: if missing, copy `node_modules/@mediapipe/tasks-vision/wasm/*` → `public/mediapipe/wasm/`,
download the float16 `face_landmarker.task` (URL in API facts) → `public/mediapipe/face_landmarker.task`; idempotent.
`src/main.tsx`: render `<div className="p-4 text-sm">{getCurrentWindow().label}</div>`. Create `types.ts` as above.

- [ ] **Step 5: Verify**

Run: `pnpm assets && pnpm typecheck && pnpm test && pnpm build && (cd src-tauri && cargo check)`
Expected: all exit 0; `public/mediapipe/wasm/` has 4 files; `public/mediapipe/face_landmarker.task` exists.
Then `pnpm tauri dev`: a 380×600 window shows `popover`. Close it.

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "chore: scaffold Tauri v2 + React + Tailwind + Vitest"
```

---

## Stream S — background spike (branch `spike/background`, starts after T1)

Kept after the spike: `src/engine/runtime/camera.ts`, `src/engine/runtime/landmarker.ts`, `src-tauri/src/power.rs`,
`scripts/spike-analyze.mjs`. Throwaway (removed in Wave 2): `src/spike/`, `src-tauri/src/spike.rs`.

### Task S1: Spike harness

**Files:**
- Create: `src/engine/runtime/camera.ts`, `src/engine/runtime/landmarker.ts`, `src/spike/SpikeApp.tsx`,
  `src-tauri/src/power.rs`, `src-tauri/src/spike.rs`, `scripts/spike-analyze.mjs`
- Modify: `src/main.tsx` (render `SpikeApp`), `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`

**Interfaces:**
- Produces (kept):
  - `listCameras(): Promise<{ deviceId: string; label: string }[]>`
  - `openCamera(deviceId?: string): Promise<CameraHandle>` where
    `CameraHandle = { stream: MediaStream; video: HTMLVideoElement; deviceId: string }`
    (muted, `playsInline`, detached `<video>`, ideal 640×480; resolves after `loadeddata`)
  - `closeCamera(h: CameraHandle): void` (stops all tracks)
  - `createLandmarker(prefer: 'GPU' | 'CPU'): Promise<{ landmarker: FaceLandmarker; delegate: 'GPU' | 'CPU' }>`
    (tries `prefer`, falls back to CPU; options from API facts; wasm `/mediapipe/wasm`, model `/mediapipe/face_landmarker.task`)
  - `detectFrame(lm: FaceLandmarker, video: HTMLVideoElement): { landmarks: { x: number; y: number; z: number }[]; matrix: { rows: number; columns: number; data: number[] } } | null`
    (uses `performance.now()`; `null` when no face)
  - Rust `power::prevent_app_nap()` — macOS: `NSProcessInfo::processInfo().beginActivityWithOptions_reason(NSActivityOptions::UserInitiatedAllowingIdleSystemSleep, ns_string!("Posture monitoring"))`, token leaked with `std::mem::forget`; no-op elsewhere. Dependency: `objc2-foundation` (macOS target only, features for NSProcessInfo/NSString), `objc2`.
- Produces (throwaway): Rust command `spike_log(line: String)` appends `<unix_ms> <line>\n` to `app_log_dir()/spike.log`;
  a thread emitting `spike://rust-tick` `{ seq: u64 }` every 1500 ms and `spike://chime` once at seq 80; tray with menu
  `Show`, `Hide`, `Quit` acting on the `popover` window.

- [ ] **Step 1: Rust side** — `power.rs`, `spike.rs`, wire both in `lib.rs` `setup` (call `prevent_app_nap()` first).
  Run: `cd src-tauri && cargo check` → exit 0.
- [ ] **Step 2: camera.ts and landmarker.ts** as in Interfaces. Run: `pnpm typecheck` → exit 0.
- [ ] **Step 3: SpikeApp** — on mount: `AudioContext` created (no gesture), camera opened, landmarker created; logs
  `start ua=<UA> delegate=<GPU|CPU> audio=<ac.state> matrix=<16 numbers of the first detection>`. Two samplers, both
  calling `detectFrame` and logging `<kind> seq=<n> vis=<document.visibilityState> face=<0|1> ms=<inference ms>`:
  `js-tick` (a `setTimeout` chain of 1500 ms) and `rust-tick` (listener of `spike://rust-tick`). Checkbox
  "Hold Web Lock" stored in `localStorage`, applied on load via `navigator.locks.request('postureorb-keepalive', () => new Promise(() => {}))`,
  logged as `lock=<0|1>` in `start`. Three buttons log a pose sample `pose name=<straight|down|left> matrix=<16> nose=<x,y> irisL=<x,y> irisR=<x,y>`:
  "Look straight", "Look down", "Tilt head to your left". On `spike://chime` play the design's chime (sine 659.25 Hz,
  gain 0.0001→0.12 in 30 ms → 0.0001 at 0.9 s) and log `chime audio=<ac.state>`. Show the live video when visible.
- [ ] **Step 4: Analyzer** — `scripts/spike-analyze.mjs <log>`: for `js-tick` and `rust-tick` separately print count,
  max gap (ms), mean |gap − 1500| (ms), gaps > 5000 ms, face rate; then `PASS`/`FAIL` per kind with the spec's criteria:
  no gap > 5000 ms, mean jitter < 500 ms, face rate > 0.
- [ ] **Step 5: Verify on the Mac** — `pnpm tauri dev`, grant the camera, watch both tick kinds appear in the log, hide
  via the tray for 2 min, run the analyzer → both kinds listed. Bundle: `pnpm tauri build --bundles app` → exit 0.
- [ ] **Step 6: Commit** — `git commit -m "spike: background sampling harness"`

### Task S2: Windows cross-build

**Files:** none (tooling); notes go into the findings doc in S3.

- [ ] **Step 1: Toolchain** — `rustup target add x86_64-pc-windows-msvc`; `brew install nsis llvm`;
  `cargo install --locked cargo-xwin`.
- [ ] **Step 2: Build** — `export PATH="$(brew --prefix llvm)/bin:$PATH" && pnpm tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc`
  Expected: `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/PostureOrb_0.1.0_x64-setup.exe` exists.
  Any `#[cfg(target_os = "macos")]` gaps found here are fixed in the same task.
- [ ] **Step 3: Commit** any build fixes — `git commit -m "build: windows cross-compile fixes"`

### Task S3: Spike run (user) and findings

**Files:**
- Create: `docs/superpowers/spikes/2026-12-xx-background-findings.md`
- Modify: `src/engine/core/poseConvention.ts` (from E1)

Depends on S1, S2 and E1.

- [ ] **Step 1 (user, Mac):** open the bundled `PostureOrb.app`, allow the camera, press the three pose buttons, hide via
  the tray, work normally for 20+ min, show, Quit. Relaunch once: note whether the camera prompt appears again.
- [ ] **Step 2 (user, Windows):** install the setup exe ("More info → Run anyway"), same protocol with the Web Lock off;
  if FAIL, a second 20-min run with the Web Lock on. Note whether a chime was heard ~2 min after hiding.
- [ ] **Step 3 (Haiku):** `node scripts/spike-analyze.mjs <log>` for each run (macOS log:
  `~/Library/Logs/com.postureorb.desktop/spike.log`; Windows: `%LOCALAPPDATA%\com.postureorb.desktop\logs\spike.log`).
- [ ] **Step 4 (Opus, on main):** merge `spike/background` and `feat/engine-core` (E1 at least) into main, then write
  the findings doc: PASS/FAIL per OS and tick kind, delegate and inference ms, chime
  and permission behaviour, chosen fallback (spec §4) if any. Derive the pose convention from the `pose` lines with
  `eulerFromMatrix` (E1): layout = `column-major` if data[3], data[7], data[11] ≈ 0 and data[15] = 1, else `row-major`;
  `pitchSign` so that "down" − "straight" pitch is positive; `rollSign` so that "left" roll is negative. Write the values
  into `DEFAULT_POSE_CONVENTION`.
- [ ] **Step 5: Commit** — `git commit -m "spike: findings and pose convention"`

---

## Stream E — engine core (branch `feat/engine-core`, starts after T1, parallel to S)

All files in `src/engine/core/`, tests next to them. Run a single file with `pnpm vitest run src/engine/core/<name>.test.ts`.

### Task E1: Head metrics

**Files:** Create `metrics.ts`, `metrics.test.ts`, `poseConvention.ts`

**Interfaces:**
- Consumes: `HeadMetrics`, `PoseConvention` from `types.ts`
- Produces:
  - `poseConvention.ts`: `export const DEFAULT_POSE_CONVENTION: PoseConvention = { layout: 'column-major', pitchSign: 1, rollSign: 1 }`
  - `export interface Landmark { x: number; y: number; z: number }`
  - `export interface MatrixLike { rows: number; columns: number; data: ArrayLike<number> }`
  - `export const NOSE_BRIDGE = 168, IRIS_A = 468, IRIS_B = 473`
  - `export function eulerFromMatrix(m: MatrixLike, layout: PoseConvention['layout']): { pitchDeg: number; yawDeg: number; rollDeg: number }`
  - `export function computeMetrics(landmarks: Landmark[] | undefined, matrix: MatrixLike | undefined, frame: { width: number; height: number }, conv: PoseConvention): HeadMetrics | null`

- [ ] **Step 1: Write the failing tests** (`metrics.test.ts`; helper `rotation(axis: 'x'|'y'|'z', deg, layout, scale = 1): MatrixLike`
  builds a 4×4 with zero translation; helper `points(n)` returns `n` landmarks at `{ x: 0.5, y: 0.5, z: 0 }`)

```ts
it('identity gives zero angles', () => {
  const e = eulerFromMatrix(rotation('x', 0, 'row-major'), 'row-major');
  expect(e.pitchDeg).toBeCloseTo(0, 9); expect(e.yawDeg).toBeCloseTo(0, 9); expect(e.rollDeg).toBeCloseTo(0, 9);
});
it('pitch from X rotation, both layouts', () => {
  expect(eulerFromMatrix(rotation('x', 20, 'row-major'), 'row-major').pitchDeg).toBeCloseTo(20, 5);
  expect(eulerFromMatrix(rotation('x', 20, 'column-major'), 'column-major').pitchDeg).toBeCloseTo(20, 5);
});
it('yaw from Y rotation', () => expect(eulerFromMatrix(rotation('y', 10, 'row-major'), 'row-major').yawDeg).toBeCloseTo(10, 5));
it('roll from Z rotation', () => expect(eulerFromMatrix(rotation('z', -15, 'row-major'), 'row-major').rollDeg).toBeCloseTo(-15, 5));
it('ignores uniform scale', () => expect(eulerFromMatrix(rotation('x', 20, 'row-major', 1.7), 'row-major').pitchDeg).toBeCloseTo(20, 5));
it('null with fewer than 478 landmarks', () => expect(computeMetrics(points(477), rotation('x', 0, 'column-major'), { width: 640, height: 480 }, DEFAULT_POSE_CONVENTION)).toBeNull());
it('null without a matrix', () => expect(computeMetrics(points(478), undefined, { width: 640, height: 480 }, DEFAULT_POSE_CONVENTION)).toBeNull());
it('noseY is landmark 168 y', ...);            // points(478) with [168].y = 0.42 → noseY 0.42
it('ipd horizontal', ...);                      // irises (0.4,0.5),(0.6,0.5), 640×480 → ipd 0.2
it('ipd vertical is aspect-corrected', ...);    // irises (0.5,0.4),(0.5,0.6), 640×480 → ipd 0.15
it('signs flip pitch and roll', ...);           // pitchSign -1, rollSign -1 on rotation x 20 / z 10 → -20 / -10
```

- [ ] **Step 2: Run** `pnpm vitest run src/engine/core/metrics.test.ts` → FAIL (module not found)
- [ ] **Step 3: Implement.** Read element (r,c) as `data[r*4+c]` (row-major) or `data[c*4+r]` (column-major). Divide
  each of the first three columns by its length, then (ZYX):

```ts
pitch = atan2(R[2][1], R[2][2]); yaw = asin(clamp(-R[2][0], -1, 1)); roll = atan2(R[1][0], R[0][0]); // → degrees
```

  `ipd = hypot((a.x - b.x) * width, (a.y - b.y) * height) / width`. Apply `pitchSign`/`rollSign` to pitch/roll.
- [ ] **Step 4: Run** the same command → PASS
- [ ] **Step 5: Commit** — `git commit -m "feat(engine): head metrics from landmarks and pose matrix"`

### Task E2: Slouch score and level tracker

**Files:** Create `classifier.ts`, `classifier.test.ts`

**Interfaces:**
- Consumes: `HeadMetrics`, `Baseline`, `Level`, `Sensitivity`
- Produces:
  - `export const BASE_THRESHOLDS = { pitchDeg: 12, noseY: 0.08, ipdRatio: 0.15 } as const`
  - `export const SENSITIVITY_SCALE: Record<Sensitivity, number> = { gentle: 1.3, balanced: 1, strict: 0.75 }`
  - `export const MILD_SCORE = 1, SEVERE_SCORE = 1.8, WORSEN_TICKS = 3, IMPROVE_TICKS = 2`
  - `export function slouchScore(m: HeadMetrics, b: Baseline, s: Sensitivity): number` —
    `max(Δpitch/(12k), ΔnoseY/(0.08k), (m.ipd/b.ipd − 1)/(0.15k))`, each term clamped at ≥ 0; a non-finite term
    (e.g. `b.ipd` ≤ 0) counts as 0
  - `export function levelForScore(score: number): Level`
  - `export function tiltDeg(m: HeadMetrics, b: Baseline): number` — `max(0, m.pitchDeg − b.pitchDeg)`, 1 decimal
  - `export interface LevelTracker { level: Level; since: number; pending: Level | null; streak: number }`
  - `export function initTracker(now: number): LevelTracker` — `{ level: 'good', since: now, pending: null, streak: 0 }`
  - `export function stepTracker(t: LevelTracker, raw: Level, now: number): LevelTracker` — `raw === level` clears
    pending; otherwise count consecutive ticks of the same `raw`; switch when the streak reaches `WORSEN_TICKS` (raw
    worse than level) or `IMPROVE_TICKS` (raw better); `since = now` on switch

- [ ] **Step 1: Write the failing tests** — base metrics `{ pitchDeg: 5, yawDeg: 0, rollDeg: 0, noseY: 0.5, ipd: 0.2 }`,
  baseline the same values:
  - equal to baseline → score 0, level `good`
  - Δpitch 12, balanced → score `toBeCloseTo(1)` → `mild`; Δpitch 21.6 → 1.8 → `severe`
  - Δpitch 12, gentle → `toBeCloseTo(0.769, 3)` → `good`; Δpitch 9, strict → `toBeCloseTo(1)` → `mild`
  - ΔnoseY 0.08 → 1; ipd 0.23 (ratio 1.15) → 1
  - head up (Δpitch −10) and farther (ipd 0.15) → 0
  - Δpitch 6 with ipd 0.26 → `toBeCloseTo(2)` (max wins)
  - baseline ipd 0 → score finite; with no other deviation → 0 (Review Focus 4)
  - `tiltDeg` with Δpitch 13.64 → 13.6; head up → 0
  - tracker from good: mild, mild → still good; third mild → mild with `since` = third tick's time
  - from mild: good once → mild; good twice → good
  - from good: mild, mild, good, mild → good (streak reset)
  - from good: mild, severe, severe, severe → severe after the 4th tick
  - from severe: mild, mild → mild
- [ ] **Step 2: Run** `pnpm vitest run src/engine/core/classifier.test.ts` → FAIL
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** — `git commit -m "feat(engine): slouch score and hysteresis tracker"`

### Task E3: Session state machine and alert rate limiting

**Files:** Create `session.ts`, `session.test.ts`, `alerts.ts`, `alerts.test.ts`

**Interfaces:**
- Consumes: `Mode`, `Level`
- Produces (`session.ts`):
  - `export const PAUSE_MS = 3_600_000, AWAY_AFTER_MS = 10_000, CALL_RESUME_MS = 10_000`
  - `export interface SessionState { pausedUntil: number | null; autoPause: boolean; noFaceSince: number | null; micBusy: boolean; micFreeAt: number | null; activity: 'idle' | 'calibrating' | 'stretching'; camera: 'ok' | 'denied' | 'missing'; hasBaseline: boolean }`
  - `export const INITIAL_SESSION: SessionState` — `{ pausedUntil: null, autoPause: true, noFaceSince: null, micBusy: false, micFreeAt: null, activity: 'idle', camera: 'ok', hasBaseline: false }`
  - `export type SessionEvent = { type: 'observe'; now: number; face: boolean } | { type: 'clock'; now: number } | { type: 'pause'; now: number } | { type: 'resume' } | { type: 'mic'; now: number; busy: boolean } | { type: 'autoPause'; on: boolean } | { type: 'activity'; activity: SessionState['activity'] } | { type: 'camera'; status: SessionState['camera'] } | { type: 'baseline'; has: boolean }`
  - `export function reduceSession(s: SessionState, e: SessionEvent): SessionState` — `observe` face → `noFaceSince = null`,
    no face → keep or set `now`; `clock` clears `pausedUntil` when `now ≥ pausedUntil`; `pause` → `now + PAUSE_MS`;
    `activity: 'calibrating'` also clears `pausedUntil`; `mic` busy → `micBusy true, micFreeAt null`, free →
    `micBusy false, micFreeAt now`
  - `export function deriveMode(s: SessionState, now: number): Mode` — first match wins: camera ≠ ok → `no-camera`;
    calibrating → `calibrating`; !hasBaseline → `needs-calibration`; stretching → `stretching`; pausedUntil > now →
    `paused`; autoPause and (micBusy or now − micFreeAt < CALL_RESUME_MS) → `call`; autoPause and noFaceSince and
    now − noFaceSince ≥ AWAY_AFTER_MS → `away`; else `monitoring`
  - `export function cameraWanted(mode: Mode): boolean` — true for monitoring, away, calibrating, stretching
- Produces (`alerts.ts`):
  - `export const REPEAT_GAP_MS = 180_000, SEVERE_REPEAT_MS = 300_000`
  - `export interface AlertState { lastFireAt: number | null; lastLevel: Level }`, `export const INITIAL_ALERTS: AlertState = { lastFireAt: null, lastLevel: 'good' }`
  - `export function stepAlerts(a: AlertState, level: Level, mode: Mode, now: number): { state: AlertState; fire: 'mild' | 'severe' | null }` —
    not monitoring → no fire, `lastLevel` reset to `good`; level worse than `lastLevel` and (no previous fire or
    ≥ REPEAT_GAP_MS since it) → fire `level`; level and lastLevel both severe and ≥ SEVERE_REPEAT_MS since last fire →
    fire `severe`; always store `lastLevel = level`

- [ ] **Step 1: Write the failing tests** (t0 = 1_000_000)
  - session: initial → `needs-calibration`; with baseline → `monitoring`
  - camera `denied` while calibrating → `no-camera`
  - pause at t0 → `paused` at t0+3_599_999, `monitoring` at t0+3_600_000; `clock` at t0+10h clears `pausedUntil` (Review Focus 1)
  - pause, then activity calibrating → `pausedUntil` null, mode `calibrating`
  - observe no face at t0 → `monitoring` at t0+9_999, `away` at t0+10_000; autoPause off → `monitoring`
  - observe face after no face → `noFaceSince` null
  - mic busy → `call`; mic free at t0 → `call` at t0+9_999, `monitoring` at t0+10_000
  - `cameraWanted`: paused/call/no-camera/needs-calibration false; monitoring/away/calibrating/stretching true
  - alerts: good→mild fires `mild`; mild again → null; mild→severe 60 s after last fire → null, at 180 s → `severe`;
    severe steady → null at +299_999, `severe` at +300_000; mode `away` → null and `lastLevel` `good`, then severe
    while monitoring (gap ok) → `severe`
- [ ] **Step 2: Run** `pnpm vitest run src/engine/core/session.test.ts src/engine/core/alerts.test.ts` → FAIL
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** — `git commit -m "feat(engine): session modes and alert rate limiting"`

### Task E4: Daily stats

**Files:** Create `stats.ts`, `stats.test.ts`

**Interfaces:**
- Consumes: `Level`, `Mode`
- Produces:
  - `export type HourBucket = { u: number; s: number }` (seconds upright / slouched)
  - `export type StatsDb = Record<string, Record<string, HourBucket>>` (local `YYYY-MM-DD` → hour `"0".."23"`)
  - `export const TICK_SEC = 1.5, KEEP_DAYS = 30, CHART_FROM_HOUR = 9, CHART_TO_HOUR = 20`
  - `export function dateKey(ts: number): string` (local time)
  - `export function addTick(db: StatsDb, ts: number, level: Level, mode: Mode, sec?: number): StatsDb` — returns a new
    object; counts only `mode === 'monitoring'`; good → `u`, mild/severe → `s`
  - `export function pruneOld(db: StatsDb, ts: number, keep?: number): StatsDb` — keeps today and the previous `keep − 1` days
  - `export function todayChart(db: StatsDb, ts: number): { hour: number; uprightSec: number; slouchSec: number }[]` — 12 entries, hours 9..20
  - `export function uprightToday(db: StatsDb, ts: number): number`
  - `export function formatHm(sec: number): string` — `24120 → "6h 42m"`, `3600 → "1h 0m"`, `59 → "0m"`

- [ ] **Step 1: Write the failing tests** (build timestamps with `new Date(2026, 11, 7, h, m).getTime()` so they are local)
  - good tick at 10:30 → `db['2026-12-07']['10'].u === 1.5`; mild and severe → `s`
  - mode `paused` → db unchanged (same content)
  - ticks at 23:59 and 00:00 next day → separate date keys; `todayChart` at 00:00 is all zeros (Review Focus 2)
  - two ticks 8 hours apart add exactly 3 s in total (Review Focus 1)
  - `todayChart` → length 12, first hour 9, last 20; ticks at 07:00 are excluded from the chart but counted in `uprightToday`
  - `pruneOld` with 40 days of data → 30 date keys remain, the newest is today
  - `formatHm` cases above
- [ ] **Step 2: Run** `pnpm vitest run src/engine/core/stats.test.ts` → FAIL
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** — `git commit -m "feat(engine): daily upright stats"`

### Task E5: Calibration and neck-stretch logic

**Files:** Create `calibration.ts`, `calibration.test.ts`, `stretch.ts`, `stretch.test.ts`

**Interfaces:**
- Consumes: `HeadMetrics`, `Baseline`
- Produces (`calibration.ts`):
  - `export const CALIBRATION_MS = 3000, MIN_SAMPLES = 10, MIN_FACE_RATIO = 0.8`
  - `export type CalibrationResult = { ok: true; baseline: Baseline } | { ok: false; reason: 'too-few-samples' | 'no-face' }`
  - `export function median(xs: number[]): number`
  - `export function summarizeCalibration(samples: (HeadMetrics | null)[], cameraId: string, now: number): CalibrationResult` —
    fewer than MIN_SAMPLES → too-few-samples; face ratio < MIN_FACE_RATIO → no-face; else median of pitchDeg,
    rollDeg, noseY, ipd over non-null samples
- Produces (`stretch.ts`):
  - `export type StretchStepId = 'left' | 'right' | 'tuck'`
  - `export const STRETCH_STEPS: readonly { id: StretchStepId; title: string }[]` = left "Tilt head left", right
    "Tilt head right", tuck "Chin tuck"
  - `export const STEP_SEC = 15, ROLL_TARGET_DEG = 18, TUCK_IPD_RATIO = 0.96, TUCK_PITCH_TOL_DEG = 8`
  - `export function stretchPhase(elapsedSec: number): { index: 0 | 1 | 2; stepId: StretchStepId; stepLeftSec: number; totalLeftSec: number; done: boolean }`
  - `export function targetReached(step: StretchStepId, m: HeadMetrics, b: Baseline): boolean` — left:
    `m.rollDeg − b.rollDeg ≤ −18`; right: `≥ 18`; tuck: `m.ipd / b.ipd ≤ 0.96` and `|m.pitchDeg − b.pitchDeg| ≤ 8`

- [ ] **Step 1: Write the failing tests**
  - 20 full samples with pitch 1..20 → baseline pitch 10.5 (even-count median), `cameraId` and `at` carried through
  - 20 samples with 5 null (75 %) → `{ ok: false, reason: 'no-face' }`; 8 samples → `too-few-samples`
  - `stretchPhase(0)` → index 0, stepLeft 15, totalLeft 45, done false; `(15)` → index 1; `(44.5)` → index 2,
    stepLeft 0.5; `(45)` → done true
  - left: roll −18 vs baseline 0 → true, −17 → false; baseline roll 3 and roll −15 → true; right 18 → true
  - tuck: ipd ratio 0.95 with Δpitch 5 → true; Δpitch 10 → false; ratio 0.97 → false
- [ ] **Step 2: Run** `pnpm vitest run src/engine/core/calibration.test.ts src/engine/core/stretch.test.ts` → FAIL
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `pnpm test && pnpm typecheck` → PASS, exit 0
- [ ] **Step 5: Commit** — `git commit -m "feat(engine): calibration and neck-stretch logic"`, then merge `feat/engine-core` into main.

---

## After Wave 1

Opus reviews the merged result, reads the spike findings, and writes the Wave 2 plan (R, N, U streams) per the roadmap.
