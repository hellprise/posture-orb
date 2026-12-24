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

/// Keeps `display`; true when it differs from the last one. Without a monitor nothing is
/// remembered, so the next check looks again.
fn remember(display: Option<DisplaySignature>) -> bool {
    let Some(display) = display else { return false };
    let mut last = DISPLAY.lock().unwrap_or_else(|e| e.into_inner());
    last.replace(display) != Some(display)
}

fn check_display(app: &AppHandle) {
    if remember(windows::primary(app)) {
        overlays::place(app);
        popover::place(app);
        let result = app.emit("display://changed", ());
        applog::report(app, "display://changed", result);
    }
}
