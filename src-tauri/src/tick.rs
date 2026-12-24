//! The clock of the engine: timers in a hidden page are throttled, events are not.

use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::applog;
use crate::geometry::{DisplaySignature, Rect};
use crate::windows::{self, overlays, popover};

const TICK: Duration = Duration::from_millis(1500);
const DISPLAY_CHECK: Duration = Duration::from_secs(5);

/// The primary monitor at the last check.
static DISPLAY: Mutex<Option<DisplaySignature>> = Mutex::new(None);
/// All monitors at the last check.
static MONITORS: Mutex<Vec<Screen>> = Mutex::new(Vec::new());

/// Bounds, work area and scale of one monitor.
type Screen = (Rect, Rect, f64);

#[derive(Clone, Serialize)]
struct Tick {
    seq: u64,
}

/// Call on the main thread.
pub fn start(app: AppHandle) {
    remember(windows::primary(&app));
    remember_screens(screens(&app));
    thread::spawn(move || {
        let now = Instant::now();
        let (mut tick_at, mut check_at) = (now + TICK, now + DISPLAY_CHECK);
        let mut seq = 0;
        loop {
            thread::sleep(
                tick_at
                    .min(check_at)
                    .saturating_duration_since(Instant::now()),
            );
            let now = Instant::now();
            if now >= tick_at {
                tick_at = now + TICK;
                seq += 1;
                if let Err(e) = app.emit("engine://tick", Tick { seq }) {
                    applog::line(&app, "warn", &format!("engine://tick: {e}"));
                }
            }
            if now >= check_at {
                check_at = now + DISPLAY_CHECK;
                // Posted, not awaited: a busy main thread must not delay the ticks.
                windows::on_main(&app, "display check", check_display);
            }
        }
    });
}

fn remember(display: Option<DisplaySignature>) -> bool {
    remember_in(
        &mut DISPLAY.lock().unwrap_or_else(|e| e.into_inner()),
        display,
    )
}

/// Keeps `display` in `last`; true when there is one that differs. No display clears `last`, so
/// that the same monitor coming back counts as a change.
fn remember_in(last: &mut Option<DisplaySignature>, display: Option<DisplaySignature>) -> bool {
    let changed = display.is_some() && *last != display;
    *last = display;
    changed
}

fn screens(app: &AppHandle) -> Vec<Screen> {
    let monitors = app.available_monitors().unwrap_or_default();
    monitors
        .iter()
        .map(|m| {
            let (bounds, scale) = windows::bounds(m);
            (bounds, windows::work_area(m), scale)
        })
        .collect()
}

fn remember_screens(now: Vec<Screen>) -> bool {
    changed_in(&mut MONITORS.lock().unwrap_or_else(|e| e.into_inner()), now)
}

/// Keeps `now` in `last`; true when the list differs.
fn changed_in(last: &mut Vec<Screen>, now: Vec<Screen>) -> bool {
    let changed = *last != now;
    *last = now;
    changed
}

fn check_display(app: &AppHandle) {
    let changed = remember(windows::primary(app));
    // Any monitor: the popover can be open on a second one.
    let rearranged = remember_screens(screens(app));
    // Every time: a window can have missed a move, and placing one that is in place shows nothing.
    overlays::place(app);
    overlays::retry(app);
    if changed || rearranged {
        popover::place(app);
    }
    if changed {
        let result = app.emit("display://changed", ());
        applog::report(app, "display://changed", result);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::{Rect, display_signature};

    fn display(w: f64) -> Option<DisplaySignature> {
        let screen = Rect {
            x: 0.0,
            y: 0.0,
            w,
            h: 900.0,
        };
        Some(display_signature(screen, screen, 1.0))
    }

    #[test]
    fn a_monitor_list_counts_as_changed_when_one_comes_goes_or_moves() {
        let screen = |x: f64, work_h: f64, scale: f64| {
            let bounds = Rect {
                x,
                y: 0.0,
                w: 1440.0,
                h: 900.0,
            };
            (
                bounds,
                Rect {
                    h: work_h,
                    ..bounds
                },
                scale,
            )
        };
        let main = screen(0.0, 875.0, 2.0);
        let mut last = vec![main];
        assert!(!changed_in(&mut last, vec![main]), "same");
        let second = screen(1440.0, 900.0, 1.0);
        assert!(changed_in(&mut last, vec![main, second]), "plugged in");
        assert!(
            changed_in(&mut last, vec![main, screen(-1440.0, 900.0, 1.0)]),
            "moved"
        );
        assert!(
            changed_in(&mut last, vec![main, screen(-1440.0, 860.0, 1.0)]),
            "work area"
        );
        assert!(
            changed_in(&mut last, vec![main, screen(-1440.0, 860.0, 1.5)]),
            "scale"
        );
        assert!(changed_in(&mut last, vec![main]), "unplugged");
    }

    #[test]
    fn a_display_counts_as_changed_when_new_different_or_back() {
        let mut last = None;
        assert!(remember_in(&mut last, display(1440.0)), "first");
        assert!(!remember_in(&mut last, display(1440.0)), "same");
        assert!(remember_in(&mut last, display(1920.0)), "changed");
        assert!(!remember_in(&mut last, None), "none");
        assert!(remember_in(&mut last, display(1920.0)), "back");
    }
}
