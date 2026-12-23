# Wave 2a — outcome, decisions, and what Wave 2b must close

Plan: `docs/superpowers/plans/2026-12-23-postureorb-wave2a.md`. Merged into `wave2`: 417 Vitest and 13 cargo tests pass.
UI preview without Tauri: `pnpm dev`, then `http://localhost:1420/preview.html`.

## Decisions made during the wave (and what each costs if wrong)

**Privacy**
- `@mediapipe/tasks-vision` 1.3.0 POSTs usage metrics to Google every 60 s (its README, "Privacy Notice"). We block it
  (`src/net/localOnly.ts`, a CSP, an exact version pin, a test) instead of asking users for consent — nothing functional.
- The CSP came forward from 2b — MediaPipe loading must be re-checked in WKWebView and WebView2.

**Behaviour**
- A missing face never fires an alert; after an absence over 10 s the posture level starts from good — a returning
  sloucher is alerted ~4.5 s later.
- A pause outranks "camera off" and "setup needed" — one condition.
- A mix of mild and severe readings settles on the milder one — severe is reached slightly later.
- A busy or failing camera shows "Camera off" and is retried every 30 s; the app never switches to another camera because
  of it — a camera that is broken for good needs another one picked by hand.
- Cameras are recognised by id, then by name; another camera is probed at most every 10 s — two cameras with the same
  name are interchangeable.
- The stretch button is off without a camera or a baseline — one condition.

**Look and copy, where we differ from the design**
- Toast: no "for 0:00" in the first 10 s; without a head tilt only "Roll your shoulders back." — one string.
- Our own copy: `Away`, `On a call`, `Camera off`, `Setup needed`, "Camera is off / Open camera settings", "No camera
  found", "Select a camera", "Could not see your face. Try again.", "Starting camera…" — strings.
- The popover body scrolls when the screen is low; header and footer stay visible — CSS.
- Stretch figure 14 px higher (the hint overlapped the shoulders); live head follows in 100 ms instead of 1 s — two values.
- Notch: bars are still while posture is good; no black box when the style is off; window 460×90 so the glow is not cut.
- Orb: play icon while paused; vignette crossfades two fixed-colour layers.

**Process**
- Planned and started without a separate plan approval, at the user's request; logic and UI built in parallel worktrees;
  U5 and U6 delivered together; the Wave 1 final review folded into this one; commits name the model that wrote them.

## Wave 2b checklist

Waits for the Windows log (W1): how the popover hides on Windows, the frame source there, final browser args.

**Wiring**
- [ ] Build `PopoverState` from authority and engine. `activeCamera` is null while no camera is open. Cache the snapshot
      before `useSyncExternalStore` (a new object on every call).
- [ ] Inject `onTick` (Rust event), `realtime`, `onDeviceChange`; re-attach `source.preview()` on engine notifications.
- [ ] Opening Calibrate starts the capture; `engine.leave()` when the popover hides and before a tray pause.
- [ ] End of the stretch (`totalLeftSec` 0): back to Main, unpin.
- [ ] Stretch button also off while paused without a camera or baseline.
- [ ] Turning on Ambient Sound plays the mild chime; `toast: c => void tauriToast(c)`.
- [ ] A stored `notch` style on Windows maps to `orb`. First launch opens Calibrate.

**Native**
- [ ] Popover height = min(header + `main.scrollHeight` + footer + 2 px, work area); observe the view div inside `main`.
- [ ] Orb, notch and vignette windows stop drawing when hidden or when another style is active; check `document.hidden`.
- [ ] 5 s display check and `display://changed`; camera settings links need an opener scope for
      `x-apple.systempreferences:` and `ms-settings:`.
- [ ] Quit: `authority.flush()`, `engine.stop()`.
- [ ] Per-window capabilities; add `form-action 'none'` and `base-uri 'self'` to the CSP. A network-loaded worker would
      have neither CSP nor guard: keep inference on the main thread or guard the worker too.
- [ ] A test that `tauri.conf.json` has a CSP and that it names no remote host.
- [ ] Remove the spike before any real build (its log grows without limit and records head-pose data).

**Check on real machines**
- [ ] First run: MediaPipe loads under the CSP in WKWebView and WebView2, IPC works, nothing goes to the network.
- [ ] Sleep and wake: `currentTime` must freeze when the camera stalls; detector recovery.
- [ ] Chime from a hidden window after the audio context was suspended.
- [ ] One deliberate head tilt confirms `rollSign`; otherwise stretch steps 1 and 2 are swapped.
- [ ] Preview fills and mirrors; `LIVE` readable; scrollbar width on Windows; CPU of the idle orb.

**Can wait:** splitting `engine.ts`; retrying failed settings writes; DOM-level interaction tests; two Redos after the
detector dies mid-capture.
