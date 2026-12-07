# PostureOrb — Design (v1, private beta)

Date: 2026-12-07 · Status: draft for approval · Approach: **A — engine lives in the popover webview**

UI source of truth: Claude Design canvas "PostureOrb Prototype", artboard `project/Desktop.dc.html`
(slug `4ac9d92c-ae8b-44bf-89bd-76c6083c8128`). The other artboards: `DesignSystem.dc.html` (tokens, controls) is a reference;
`Main.dc.html` (web dashboard + PiP) is out of scope.

---

## 1. Intent

PostureOrb is a background posture tracker for macOS and Windows. The webcam is sampled locally every 1.5 s, a face
model estimates head position against a calibrated neutral pose, and the app nudges the user gently (orb colour, edge
vignette, notch capsule, OS toast, soft chime) when they slouch.

Who and why now: the author (macOS 26, MacBook) and their spouse (Windows 10/11) use it daily for a ~1-week beta, then a
public release is likely. Delivery speed matters most; quality must be good enough that neither user switches it off
during the beta.

Success for the beta:
- runs all day without the user noticing CPU, fan or battery impact;
- alerts are right often enough that they are trusted (few false alarms, no alert spam);
- the 1.5 s cadence keeps running while the popover is hidden, on both OSes.

## 2. Goals, non-goals, anti-goals

**Goals (v1)**
- Tray/menu-bar icon whose ring colour shows the live status; click opens the popover under/over it.
- Popover (380 px wide) with three views from the design: Main, Calibrate, Guided Neck Stretch.
- Four notification styles, one active at a time: Floating Orb, Screen Edge Blur (vignette, see §5.6), macOS Notch
  Capsule (macOS only, hidden on Windows), System Toast. Ambient Sound is an orb option, as in the design.
- Floating Orb: 6 looks (Particles, Lines, Liquid, Level, Morph, Quiet), 6 positions, Wave Glow, Micro-Vibration,
  Ambient Sound, hover controls (Pause, Recalibrate).
- Calibration (3 s), sensitivity (Gentle / Balanced / Strict), camera selection, Launch at Login.
- Pause with auto-resume after 60 min; auto-pause when away (no face) or on a call (microphone in use).
- Today's Upright Time chart (hours 09–20) from locally stored stats.
- Quit fully from the popover footer (and from the tray menu).

**Non-goals (v1)**
- Code signing, notarization, auto-update, store distribution, CI (repo comes later).
- The web version and PiP window (`Main.dc.html`).
- Real backdrop blur of other apps' windows (v1 is a tinted vignette; native blur on macOS is a later task).
- Localization (UI copy stays English, as in the design), history UI beyond today, multi-monitor placement (v1 uses the
  primary display), dragging the orb freely, telemetry.

**Anti-goals (a failure even if it "works")**
- Any frame, landmark or metric leaving the device. No runtime network requests at all: wasm and model are bundled.
- Steady 60 FPS rendering or a busy CPU while the user is sitting fine.
- Overlay windows stealing focus or eating clicks meant for other apps.
- Alert spam: repeated toasts/chimes for the same slouch.
- The camera staying on while the user explicitly paused.

## 3. Constraints

- Stack (fixed by the user): Tauri v2 (Rust), React 19, TypeScript, Vite, Tailwind CSS, Zustand,
  `@tauri-apps/api/event`, `@mediapipe/tasks-vision` `FaceLandmarker` with `outputFacialTransformationMatrixes: true`,
  Web Audio API (synthesized, no audio files).
- Plugins: `tauri-plugin-positioner`, `-notification`, `-store`, `-autostart`, `-os`; plus `-opener` (open OS privacy
  settings when camera permission is denied) — builder's call to add.
- Platforms: macOS 14+ (Tauri's `backgroundThrottling` works from 14.0; author is on 26), Windows 10/11 x64 with
  WebView2.
- Builds: macOS locally; Windows cross-compiled on the Mac with `cargo-xwin` + NSIS
  (`cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc`, per Tauri docs). Unsigned; SmartScreen
  "Run anyway" is acceptable for the beta.
- Test hardware: the author's Mac and the spouse's Windows PC. Native behaviour is verified manually there.
- Team workflow: Opus plans/reviews, Sonnet implements, Haiku runs builds/tests. Pure logic is test-driven.

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | **Engine inside the popover webview** (popover created at startup, only ever hidden). Orb/blur/notch windows are thin renderers. | One camera stream serves background sampling *and* the calibration/stretch previews; fewest webviews; matches the brief. All throttling risk sits on one hidden window. | **Chosen** |
| B | Dedicated invisible engine window | Cleaner separation, but +1 webview (memory), a second camera consumer or frame relay for previews, and the same hidden-window throttling. | Rejected |
| C | Native CV in Rust (`nokhwa` + ONNX face-landmark model) | No webview throttling, lowest CPU; but no official MediaPipe for Rust, head-pose math by hand, 2–3× the effort, changes the stack. | Fallback only |

Fallback ladder if the Phase 0 spike shows the hidden popover sleeping on Windows:
1. Rust drives the cadence (emits a tick event every 1.5 s) and the page holds a pending Web Lock (the workaround Tauri's
   docs mention).
2. Instead of hiding, the popover becomes a transparent 1×1 window that is technically visible.
3. Move inference to approach C.

## 5. Design

### 5.1 Windows

| Label | Purpose | Size (logical) | Key flags |
|---|---|---|---|
| `popover` | UI + **PostureEngine host** | 380 × content height | no decorations, transparent (CSS draws the rounded 14 px panel), always on top, skip taskbar, all workspaces, `backgroundThrottling: "disabled"`, hidden at start (except first run). Hides on focus loss **unless pinned** (pinned while Calibrate or Stretch is open). Height follows content (ResizeObserver → `setSize`). |
| `orb` | Floating orb + hover controls | ~300 × 200 (design: 72 px orb drawn on a 200 × 200 canvas for glow/vibration; 92 px control strip beside it, flipped to the side facing screen centre) | transparent, no decorations, `shadow: false`, always on top, skip taskbar, all workspaces, non-focusable, **ignores cursor events by default**. |
| `blur-overlay` | Edge vignette | full primary monitor | transparent, always ignores cursor events, above normal windows, all spaces + full-screen auxiliary (macOS), non-focusable. Created lazily. |
| `notch` (macOS) | Capsule from the notch | fixed ~380 × 50; content animates from 190×28 to 370×44 as in the design | borderless, level above the menu bar, `CanJoinAllSpaces | FullScreenAuxiliary | Stationary`, ignores cursor events. On displays without a notch it hangs from the top edge as a pill. |
| — | System Toast | — | `tauri-plugin-notification`, rate-limited (§5.5). |

Only the window for the active style is visible; the others are hidden (the design hides the orb when another style is
selected). Hidden windows render nothing.

**Orb click-through.** Because the orb window ignores the cursor, the webview cannot see hover. A Rust poller (~30 Hz,
only while the orb is shown) reads the global cursor position, hit-tests it against the orb circle and, when the controls
are shown, the control strip (pure function, unit-tested). On enter: `set_ignore_cursor_events(false)` + emit
`orb://hover {inside:true}`; on leave: the reverse. The webview shows/hides the controls from that event.

**Orb placement.** 6 anchors (TL default, TC, TR, BL, BC, BR) computed in Rust from the primary monitor's work area,
its `scale_factor`, the window size and a margin (pure function, unit-tested). Recomputed when the corner changes, when
the orb is shown, and on a 5 s display check (monitor plugged/unplugged, scale change).

**Tray.** 4 status icons (ring: green good, amber mild, red severe, grey paused/away/call/off), non-template on macOS.
Left click toggles the popover positioned at the tray (positioner tray positions; exact position per OS is the
builder's call). Clicking the tray while the popover is open first blurs it (hide on focus loss), so a tray click
arriving within ~300 ms of a focus-loss hide is ignored instead of reopening it. Right click: small menu — Open, Pause/Resume, Quit. macOS uses `ActivationPolicy::Accessory`
(no Dock icon). Closing windows never quits; only Quit does.

**macOS specifics.** `NSProcessInfo beginActivityWithOptions` (user-initiated, allowing idle system sleep) at startup,
token held for the app's lifetime, so App Nap does not slow timers. Window levels and collection behaviours via
`objc2`/`objc2-app-kit` on the raw `NSWindow`. Notch geometry from `NSScreen` (safe-area insets / auxiliary top areas).
`NSCameraUsageDescription` in Info.plist.

**Windows specifics.** Notch option hidden in the UI (`tauri-plugin-os`). Tray is bottom-right, so the popover opens
above it. Hidden-webview throttling and audio autoplay are verified in the spike.

### 5.2 Code layout

```
src-tauri/src/
  lib.rs            builder, plugins, setup, run-event handling (prevent exit unless Quit)
  commands.rs       IPC commands (thin; delegate to modules)
  windows/          create/show/hide/position each window; macos.rs, windows.rs for platform calls
  geometry.rs       PURE: orb anchors, notch frame, hit-tests            (cargo test)
  tray.rs           tray icon, status icons, menu, popover toggle
  cursor.rs         orb hover poller
  power.rs          macOS App Nap activity token
  calls.rs          mic-in-use detection, polled every 3 s → event (macOS: CoreAudio
                    kAudioDevicePropertyDeviceIsRunningSomewhere on input devices; Windows: CapabilityAccessManager
                    ConsentStore\microphone registry, an entry with LastUsedTimeStop = 0 means in use)
src/
  main.tsx          picks the app by window label: Popover | Orb | Blur | Notch (lazy chunks)
  contracts.ts      shared types: Settings, Snapshot, Command, event names
  state/            authority store (popover), mirror store (other windows), bus (emit/listen)
  engine/           camera, landmarker, metrics*, classifier*, session*, stats*, stretch*, calibration*, scheduler, audio
  native.ts         typed invoke wrappers
  ui/popover/       Main, Calibrate, Stretch views + shared controls (Switch, Segmented, Card)
  ui/orb/           6 Canvas 2D renderers ported from the design + render loop with FPS budget
  ui/blur/, ui/notch/
  (* = pure, test-first with Vitest)
public/mediapipe/   tasks-vision wasm files + face_landmarker.task (bundled, offline)
```

### 5.3 State and IPC

- **Single authority:** the popover window's Zustand store holds `settings`, `baseline`, `live` and `ui`. It is the
  only writer of `settings.json` and `stats.json` (`tauri-plugin-store`).
- **Broadcast:** the authority emits `app://snapshot` (full, small JSON) on every change (coalesced per frame) and on
  every tick, so late-starting windows catch up within 1.5 s; a window that starts emits `app://hello` and gets an
  immediate snapshot. Other windows keep a read-only mirror store.
- **Commands from other windows:** `app://command` (`togglePause`, `openCalibrate`, …) handled by the authority.
- **Why not store change events for sync:** the plugin documents that change callbacks fire only for changes made to
  the same store instance, so they are not a reliable cross-window channel.
- **JS → Rust (invoke):** `set_notification_style`, `set_orb_corner`, `set_tray_status`, `set_popover_pinned`,
  `show_popover(view?)`, `quit_app`. Autostart via the plugin's JS API.
- **Rust → JS (events):** `tray://click`, `popover://visibility`, `orb://hover`, `native://mic-in-use`,
  `display://changed`.

Snapshot sketch (exact shape is the plan's job):

```ts
type Level = 'good' | 'mild' | 'severe';
type Mode = 'monitoring' | 'paused' | 'away' | 'call' | 'calibrating' | 'stretching' | 'no-camera' | 'needs-calibration';
interface Snapshot {
  mode: Mode; level: Level; levelSince: number; tiltDeg: number; pausedUntil?: number;
  settings: Settings; todayHours: { hour: number; uprightSec: number; slouchSec: number }[]; uprightTodaySec: number;
}
```

### 5.4 PostureEngine

**Camera.** One `getUserMedia` stream for the selected `deviceId`, open while monitoring (camera LED on — expected for
this kind of app). Released when paused, on a call, on camera error, and on quit; kept while away (needed to see the
user return).

**Model.** `FaceLandmarker`, `runningMode: 'VIDEO'`, `numFaces: 1`, transformation matrices on, blendshapes off.
GPU delegate with CPU fallback (the spike confirms which works in each webview). Assets from `public/mediapipe/`.

**Cadence.** Background: one frame per 1.5 s tick. Realtime (`requestVideoFrameCallback`, ~15–30 Hz) only while
Calibrate or Stretch is visible.

**Metrics (pure).** From each result: pitch / yaw / roll (degrees, from the 4×4 matrix), nose-bridge Y (landmark 168,
normalized), inter-pupil distance (iris centres 468 / 473, normalized). Landmark indices to be confirmed by the builder.

**Calibration (pure core).** 3 s realtime capture; baseline = median of each metric; requires a face in ≥ 80 % of
samples, otherwise "try again". Saved with `cameraId` and timestamp. Switching camera invalidates the baseline →
`needs-calibration`.

**Classification (pure).** Per tick, deviation from baseline:
`score = max(Δpitch / Tp, ΔnoseY / Ty, (ipdRatio − 1) / Ti)` (head dropping, sinking, leaning in).
`score ≥ 1` → mild, `score ≥ 1.8` → severe. Starting thresholds (Balanced): Tp = 12°, Ty = 0.08, Ti = 0.15;
Gentle ×1.3, Strict ×0.75. These are starting values to tune during the beta.
Hysteresis: a worse level needs 3 consecutive ticks (~4.5 s); returning to good needs 2. The displayed "head tilt" is
Δpitch; the timer is time in the current level.

**Session (pure state machine).** Modes in §5.3. Alerts fire only in `monitoring`.
- Pause: `pausedUntil = now + 60 min`, persisted (survives restart); auto-resume when it passes.
- Auto-pause toggle on → `away` after no face for ≥ 10 s (camera stays on), `call` while the microphone is in use
  (camera released, resumes 10 s after the mic frees up). Toggle off → neither; a missing face never causes alerts.
- Calibrating and stretching suppress all slouch alerts (orb, blur, notch, toast, sound).

**Alerts.** Orb, blur and notch follow the live level continuously (as in the design). Toast: on entering mild or severe,
at most one per 3 min; while severe, repeat every 5 min. Sound (Ambient Sound on): the design's chimes (one tone for
mild, two for severe) under the same rate limit. Sound belongs to the Floating Orb style, where the design puts the
toggle; other styles are silent (my call: the toggle is only reachable in the orb card). Micro-Vibration is the orb's visual jitter (no haptics); Wave Glow is the
orb's glow halo.

**Stats (pure).** Each background tick adds 1.5 s to the current local hour's bucket: upright (good) or slouch
(mild + severe); paused/away/call/calibrating/stretching are not counted. Keyed by local date, 30 days kept, written every
60 s and on quit. The chart shows today 09–20; the header shows today's upright total.

**Beta tuning aid.** A dev-only readout in the popover (raw metrics, score, level) and an opt-in local JSONL log of
metrics, so thresholds can be tuned with both users during the week. Never leaves the device.

### 5.5 Guided Neck Stretch

Three steps × 15 s, time-based as in the design: tilt head left (roll ≤ −18°), tilt head right (roll ≥ +18°), chin tuck
(inter-pupil distance drops vs baseline with pitch near neutral — exact rule is the builder's, test-first). While the
target is held the hint reads "Angle reached · hold"; the live head glyph follows real roll/pitch. Stop returns to Main.
The popover is pinned and alerts are suppressed for the duration.

### 5.6 Rendering budget and Edge Blur

- Orb: the 6 Canvas 2D renderers are ported from the design almost verbatim. Frame budget: ≤ 30 FPS while changing
  level or in mild/severe, ~10 FPS when steady good/paused; the loop stops while the orb window is hidden.
  `prefers-reduced-motion` disables jitter.
- Blur overlay and notch: CSS transitions only, no animation loop.
- Edge Blur v1 is a tinted vignette (radial gradient with the user's mild/severe tint, opacity by level). CSS
  `backdrop-filter` in a transparent window cannot blur other apps, so real blur needs native APIs (macOS
  `NSVisualEffectView` with a mask) — a later task.

### 5.7 First run and failure states

- No baseline → the popover opens in Calibrate on launch; the camera permission prompt happens there.
- Permission denied / no camera → `no-camera` state in the popover with a button to the OS privacy settings
  (macOS Privacy & Security › Camera; Windows `ms-settings:privacy-webcam`).
- These screens and the extra status pills (Away, On a call, Camera off) are drawn in the existing design language;
  they are not in the design file.

### 5.8 Defaults (from the design's prototype state)

style Floating Orb · look Quiet · position Top-Left · Wave Glow on · Micro-Vibration on · Ambient Sound off ·
Auto-pause on · sensitivity Balanced · blur tints Amber `#F59E0B` / Crimson `#EF4444` · Launch at Login off
(my call: the user turns it on during calibration).

## 6. Delivery shape

- **Phase 0 — spike (go/no-go).** Minimal Tauri app: hidden window with camera + FaceLandmarker on a 1.5 s cadence,
  logging each tick to a file, 20+ min hidden on the Mac and on the Windows PC. Also checks: chime plays from the hidden
  window without a click, the camera permission persists across launches, GPU vs CPU delegate. Pass: no gap > 5 s, jitter
  < 0.5 s, detections present. Fail → fallback ladder (§4).
- **Phase 1 — skeleton + contracts.** Project scaffold, config/capabilities, `contracts.ts`, window creation, tray.
- **Phase 2 — three parallel streams.** Rust native layer · PostureEngine (test-first) · UI port from the design.
- **Phase 3 — integration** and manual smoke test on both machines.
- **Phase 4 — builds** for macOS and Windows (cross-compiled), handed to both users.

## 7. Testing

- Vitest, test-first: metrics, classifier, session, stats, stretch, calibration, snapshot reducers.
- `cargo test`: geometry (anchors × scale factors, notch frame, hit-tests).
- Manual smoke checklist per OS: tray + popover placement, focus-loss hide/pin, 6 orb positions, click-through,
  hover controls, each style, toast rate limit, sound, calibration, stretch, away, call, pause auto-resume, autostart,
  quit, display change.
- No automated end-to-end tests in v1.

## 8. Risks

1. Hidden-webview throttling on Windows (Tauri's setting is macOS-only) — Phase 0.
2. Camera permission behaviour in WKWebView / WebView2 across launches — Phase 0.
3. Notch window above the menu bar on the author's Mac — verified early in Phase 2.
4. Mic-in-use detection on Windows (registry-based) may miss some apps — acceptable for the beta.
5. Cross-compiled Windows build quirks — first Windows build happens in Phase 0, not at the end.

## 9. Left to the builder

Exact positioner positions per OS; landmark indices; chin-tuck rule; status icon generation; objc2 call details;
popover resize mechanics; snapshot coalescing; threshold tuning during the beta.
