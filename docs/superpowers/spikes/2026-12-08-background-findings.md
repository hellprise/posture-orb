# Spike findings — background camera tracking (2026-12-08)

Harness: `src/spike/`, `src-tauri/src/{spike,webkit,power}.rs`, `scripts/spike-analyze.mjs` (merged into `wave1`).
Log: `~/Library/Logs/com.postureorb.desktop/spike.log`. Research: `.superpowers/sdd/2026-12-07-postureorb-wave1/research-hidden-frames.md`.

## macOS (macOS 26, Apple Silicon, GPU delegate) — PASS with the WebKit SPI

| Run | Build | What | Result |
|---|---|---|---|
| 1 | 02bb2f7 | first launch | FAIL: `NotAllowedError`, no prompt. Hardened runtime without `com.apple.security.device.camera` denies the camera silently. Fixed by `src-tauri/Entitlements.plist` (b052448). |
| 2 | ebdea9e | 25 min hidden (`hide()`) | Ticks PASS, frames FAIL: whenever the page is hidden (window hidden OR merely covered by other windows) `video.currentTime` freezes and MediaPipe keeps seeing the last frame (stale 777/783 ticks). |
| 3 | ebdea9e | relaunch | Camera prompt not shown again; camera starts by itself. |
| 4 | 49aea76 | 5 min covered, 10 min `Hide (invisible)`, 15 min `Hide (system)` | All sources FRESH (1.00) in every mode, including `hide()` with `visibilityState = hidden` for 100 % of its ticks. stale-hidden 0. |

Run 4 applied, at startup via `with_webview` (`src-tauri/src/webkit.rs`), all of: `-[WKWebView _setWindowOcclusionDetectionEnabled:NO]`
and on `WKPreferences` `_setPageVisibilityBasedProcessSuppressionEnabled:NO`, `_setHiddenPageDOMTimerThrottlingEnabled:NO`,
`_setInvisibleMediaAutoplayNotPermitted:NO`. All four selectors responded; readback confirmed the values. Which of them
unfreezes the frames under `hide()` is not isolated (all were on together); ship all four.

Other measurements:
- Cadence: the Rust-driven tick (`emit` every 1500 ms) is exact while hidden (mean |gap − 1500| 7 ms, max gap 1.6 s over
  25–30 min). JS `setTimeout` was throttled to 2.0 s in run 2 and is accurate (35 ms incl. inference) once
  `_setHiddenPageDOMTimerThrottlingEnabled:NO` is set. Use the Rust tick as the cadence source.
- Inference (FaceLandmarker, GPU): 16–45 ms per frame.
- Frame sources: the `<video>` element itself, `drawImage(video)`, `new VideoFrame(video)` and `MediaStreamTrackProcessor`
  in a worker (~30 fps) all work and stay fresh with the SPI on. The worker path is available if the SPI ever breaks.
- Chime (Web Audio) plays while hidden; `AudioContext` stays `running` (heard in run 2).
- Camera permission persists across relaunches of the same build. Ad-hoc signing changes the code hash on every rebuild,
  so each new build may ask again — expected during the beta.
- Face rate while hidden: 0.95–1.00.

## Windows — pending

Not run yet (S2 cross-build not done). The first Windows build ships the spike v2 harness with
`additionalBrowserArgs` (research §6, in `tauri.conf.json`) and logs `visibilityState` plus the same freshness probes,
so one run answers the same questions.

## Decisions for Wave 2

- **Architecture stays Approach A** (engine in the popover webview). Hide the popover with the normal `hide()`; the
  invisible-window workaround is not needed.
- `webkit.rs::keep_page_visible` is a keeper: call it for the popover at startup (macOS). Log a warning when a selector
  is missing; fall back to the `MediaStreamTrackProcessor` worker if frames go stale (detect via `currentTime` not advancing).
- Cadence: Rust tick thread emits `engine://tick` every 1500 ms (spec §PostureEngine); realtime mode during Calibrate /
  Stretch can use `requestAnimationFrame` in the visible popover.
- Keep `power.rs` (App Nap token) and the camera entitlement.
- Freshness guard in R3: if `currentTime` has not advanced for 3 ticks while the track is live, treat the frame as stale
  (no posture verdict, no stats tick).

## Pose convention

From `eulerFromMatrix` on the `pose` lines:
- Layout **column-major**: data[3], data[7], data[11] = 0, data[15] = 1, translation in data[12..14]. Confirmed.
- **pitchSign = 1**: run 2 "down" − "straight" = 30.1° − 2.3° = +27.8°. Confirmed.
- **rollSign = 1** (left tilt → negative roll): not confirmed by a clean pose — run 2's "left" was a head turn
  (yaw +46.9°), run 4's tilt was too small (Δroll −0.4°). Supported by MediaPipe's metric space (x right, y up, z toward
  the camera: the head's up vector moving toward image-right, i.e. the subject's left shoulder, is a negative rotation
  about z) and by the run-4 poses, where matrix roll (+2.5…+3.1°) mirrors the iris-line tilt in the image (−2.3…−2.8°).
  Confirm with one deliberate tilt using the Wave 2 metrics readout (R6) before tuning the stretch.
- Yaw (unused by the classifier): turning the head to the subject's left gives yaw ≈ +47°.

`DEFAULT_POSE_CONVENTION = { layout: 'column-major', pitchSign: 1, rollSign: 1 }` — unchanged from E1.
