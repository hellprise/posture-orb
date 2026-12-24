//! Hover of the orb. The window ignores the cursor, so a thread polls the cursor position while
//! the orb is shown. The hover state changes on the main thread only, so hiding cannot cross a
//! poll.

use std::sync::{Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::applog;
use crate::geometry::{self, Corner};
use crate::windows::{self, ORB};

/// After a failed look at the cursor.
const RETRY: Duration = Duration::from_millis(100);

/// The shown orb window: its origin in physical px.
#[derive(Clone, Copy)]
pub struct Placement {
    pub origin: (i32, i32),
    pub scale: f64,
    pub corner: Corner,
}

struct State {
    orb: Option<Placement>,
    inside: bool,
}

impl State {
    /// Takes the orb's new place; true when that hid it, which also ends the hover.
    fn place(&mut self, orb: Option<Placement>) -> bool {
        let hidden = self.orb.is_some() && orb.is_none();
        self.orb = orb;
        if hidden {
            self.inside = false;
        }
        hidden
    }
}

#[derive(Clone, Serialize)]
struct Hover {
    inside: bool,
}

static STATE: Mutex<State> = Mutex::new(State {
    orb: None,
    inside: false,
});
static SHOWN: Condvar = Condvar::new();

fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Where the orb is now; `None` when it is not shown. Call on the main thread, before hiding
/// the window: on Windows a change of its flags would show it again.
pub fn set_orb(app: &AppHandle, orb: Option<Placement>) {
    let hidden = state().place(orb);
    SHOWN.notify_all();
    if hidden {
        announce(app, false);
    }
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        loop {
            let (orb, was_inside) = {
                let mut s = state();
                loop {
                    if let Some(orb) = s.orb {
                        break (orb, s.inside);
                    }
                    s = SHOWN.wait(s).unwrap_or_else(|e| e.into_inner());
                }
            };
            let Ok(cursor) = app.cursor_position() else {
                thread::sleep(RETRY);
                continue;
            };
            let (inside, next) = geometry::hover_step(
                was_inside,
                (cursor.x, cursor.y),
                orb.origin,
                orb.scale,
                orb.corner,
            );
            if inside != was_inside {
                windows::on_main(&app, "orb hover", move |app| {
                    let changed = {
                        let mut s = state();
                        let changed = s.orb.is_some() && s.inside != inside;
                        if changed {
                            s.inside = inside;
                        }
                        changed
                    };
                    if changed {
                        announce(app, inside);
                    }
                });
            }
            thread::sleep(next);
        }
    });
}

/// The orb takes clicks only while hovered.
fn announce(app: &AppHandle, inside: bool) {
    if let Some(win) = app.get_webview_window(ORB) {
        let result = win.set_ignore_cursor_events(!inside);
        applog::report(app, "orb cursor events", result);
    }
    let result = app.emit("orb://hover", Hover { inside });
    applog::report(app, "orb://hover", result);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn orb(x: i32) -> Option<Placement> {
        Some(Placement {
            origin: (x, 0),
            scale: 1.0,
            corner: Corner::Tl,
        })
    }

    #[test]
    fn hiding_the_orb_ends_the_hover_and_says_so_once() {
        let mut state = State {
            orb: None,
            inside: false,
        };
        assert!(!state.place(None), "was not shown");
        assert!(!state.place(orb(0)), "shown");
        state.inside = true;
        assert!(!state.place(orb(10)), "moved");
        assert!(state.inside, "a move keeps the hover");
        assert_eq!(state.orb.map(|o| o.origin), Some((10, 0)));
        assert!(state.place(None), "hidden");
        assert!(!state.inside);
        assert!(state.orb.is_none());
        assert!(!state.place(None), "still hidden");
    }
}
