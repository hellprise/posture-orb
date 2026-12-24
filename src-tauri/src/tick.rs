//! The clock of the engine: timers in a hidden page are throttled, events are not.

use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::applog;

const TICK: Duration = Duration::from_millis(1500);

#[derive(Clone, Serialize)]
struct Tick {
    seq: u64,
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        for seq in 1.. {
            thread::sleep(TICK);
            if let Err(e) = app.emit("engine://tick", Tick { seq }) {
                applog::line(&app, "warn", &format!("engine://tick: {e}"));
            }
        }
    });
}
