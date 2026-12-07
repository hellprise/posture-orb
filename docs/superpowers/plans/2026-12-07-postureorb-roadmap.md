# PostureOrb — Roadmap

Spec: `docs/superpowers/specs/2026-12-07-postureorb-design.md`

Plans are written just in time: Wave 1 is planned in full now; Wave 2 and 3 are planned after the spike, because its
findings (cadence source, delegate, pose sign convention, Windows workarounds) change their details.

## Waves

```
Wave 1  (plan: 2026-12-07-postureorb-wave1.md)
  T1 Scaffold ──┬── S1 Spike harness ── S2 Windows cross-build ── S3 Spike run on both machines (user) ── findings
                └── E1..E5 Engine core (pure TS, test-first)  ← runs in parallel with S*

Wave 2  (planned after S3; three parallel streams, each in its own git worktree)
  R1 Contracts + settings schema  ──┬── R  Runtime & state
                                    ├── N  Native layer (Rust)
                                    └── U  UI port from the design

Wave 3  I  Integration, smoke test on both OSes, builds for both users
```

## Wave 2 and 3 task outline (detailed later)

**R — runtime & state (TS)**
- R1 `contracts.ts`: Settings (with defaults and a tolerant parser), Snapshot, Command, event names.
- R2 Authority store (popover) + persistence via plugin-store + `app://snapshot` broadcast + mirror store for other windows.
- R3 Engine runtime: scheduler (background 1.5 s vs realtime), camera lifecycle from `cameraWanted`, device loss, sleep/wake, wiring of E1–E5.
- R4 Alerts output: Web Audio chimes, toast dispatch, style filtering.
- R5 `native.ts` typed wrappers; applying style / corner / tray status through Rust commands.
- R6 Beta tuning aid: dev-only metrics readout in the popover + opt-in local JSONL metrics log.

**N — native layer (Rust)**
- N1 Window manager: create popover / orb / blur-overlay / notch with the spec's flags; show only the active style.
- N2 `geometry.rs` (pure, test-first): orb anchors × scale factors, notch frame, hit-tests.
- N3 Orb cursor poller + `orb://hover` + click-through toggling.
- N4 Tray: status icons, right-click menu, positioner, hide on focus loss with the 300 ms tray debounce, pinning.
- N5 macOS: notch window level and collection behaviour, Accessory policy (App Nap token comes from S1).
- N6 `calls.rs`: microphone-in-use detection (CoreAudio / Windows registry), polled every 3 s.
- N7 Autostart, quit and prevent-exit handling.

**U — UI port**
- U1 Tailwind theme tokens from the design + shared controls (Switch, Segmented, Card, ColorDots).
- U2 Popover Main view. U3 Calibrate view. U4 Stretch view.
- U5 Orb: 6 renderers ported from `Desktop.dc.html`, FPS budget, hover controls.
- U6 Blur overlay, notch capsule, first-run / no-camera / status pills.

**I — integration**
- I1 End-to-end wiring. I2 Manual smoke checklist on macOS and Windows. I3 Builds (macOS ad-hoc signed, Windows NSIS cross-compiled), handed to both users.

## How each task runs (model allocation)

| Role | Model | Does |
|---|---|---|
| Controller | Opus (this session) | dispatches tasks, reads reviewer verdicts and diffs, decides; plans Wave 2/3 |
| Implementer | Sonnet | one task at a time, test-first for pure logic, commits |
| Runner | Haiku | `pnpm test`, `cargo test`, builds, log analysis; reports pass/fail with the failing output only |
| Task reviewer | Sonnet | spec + quality review of one task's diff |
| Reviewer for native / architecture tasks and each wave's end | Opus | whole-diff review |
| Escalation | Fable 5.2 | only if a native problem stalls twice |

Things only the user can do: run the spike and the smoke checklist on the real Mac and Windows PC, grant camera
permission, judge whether alerts feel right during the beta week.
