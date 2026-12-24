# Wave 2b — outcome and decisions

Plan: `docs/superpowers/plans/2026-12-24-postureorb-wave2b.md`. On `wave2`: 536 Vitest and 48 cargo tests, clippy and
typecheck clean, `PostureOrb.app` 0.2.0 builds. **The app has never been launched**; the first run follows
`docs/superpowers/notes/2026-12-24-smoke-checklist.md`. The Windows-only code has never been compiled.

## Decisions, and what each costs if wrong

**Behaviour**
- macOS: the closed popover stays ordered in, transparent and click-through, instead of hidden: WebKit holds the camera
  requests of a hidden page, so after a login start, a pause or a call the camera would not open — one function.
- A picture that stays frozen after one reopen shows "Camera off", and the camera is reopened every 30 s — a false
  "Camera off" for up to 30 s after two stalls.
- "Pause" from Calibrate or the stretch is always a full hour — one line.
- A tray click is decided when the button goes down — nothing visible.
- Windows: a "recording" older than 12 h counts as left behind by a killed app — a longer call is not noticed.
- The focus returns to the previous app when the popover closes, except when a click elsewhere closed it.

**Look, where we differ from the design**
- Notch capsule on a Mac with a notch: calm = bars and time beside the notch; slouching = the design's row below it. The
  design's text would sit behind the notch. Without a notch as designed — one component.
- Popover above the overlays, below the system's permission prompts — one constant.

**Structure**
- `tauri-plugin-positioner` dropped (no position before the first tray event), `tauri-plugin-single-instance` added
  (Windows starts a second copy on a double click), default macOS menu off (Cmd+Q would exit without saving).
- `Record diagnostics` in the tray menu, off by default: a readout in the popover and `metrics.jsonl`, on this computer only.
- Commands to Rust go through one queue in `src/native.ts`, because async commands may overtake each other.
- Started without a separate plan approval, as in 2a; small fix rounds were re-read by the controller, not by a new reviewer.

## Open

**Needs the Windows log (W1):** whether camera frames stay fresh behind `hide()`; the final browser arguments
(`--disable-background-networking` is a candidate).

**Needs a push:** the Windows build (`windows-build.yml` now covers `wave2` and runs the native tests).

**Can wait:** the old state shows for a frame or two when the popover opens; nothing opens if the page fails on a first
launch; `store:default` and `notification:default` allow more than is used; no tests for `overlays.tsx`; splitting
`engine.ts`; a DOM-level test of the error boundary.
