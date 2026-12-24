//! The clock of the engine: timers in a hidden page are throttled, events are not.

use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::applog;
use crate::geometry::DisplaySignature;
use crate::windows::{self, overlays, popover};

const TICK: Duration = Duration::from_millis(1500);
const DISPLAY_CHECK: Duration = Duration::from_secs(5);

/// The primary monitor at the last check.
static DISPLAY: Mutex<Option<DisplaySignature>> = Mutex::new(None);

#[derive(Clone, Serialize)]
struct Tick {
    seq: u64,
}

/// Call on the main thread.
pub fn start(app: AppHandle) {
    remember(windows::primary(&app));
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

fn check_display(app: &AppHandle) {
    let changed = remember(windows::primary(app));
    // Every time: a window can have missed a move, and placing one that is in place shows nothing.
    overlays::place(app);
    overlays::retry(app);
    if changed {
        popover::place(app);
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
    fn a_display_counts_as_changed_when_new_different_or_back() {
        let mut last = None;
        assert!(remember_in(&mut last, display(1440.0)), "first");
        assert!(!remember_in(&mut last, display(1440.0)), "same");
        assert!(remember_in(&mut last, display(1920.0)), "changed");
        assert!(!remember_in(&mut last, None), "none");
        assert!(remember_in(&mut last, display(1920.0)), "back");
    }
}
