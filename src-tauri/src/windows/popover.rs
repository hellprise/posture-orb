//! The popover window. On macOS it is concealed, never hidden: WebKit holds the camera
//! requests of a hidden page. Every change runs on the main thread, and no lock is held across
//! a window call, because those can re-enter the focus handler.

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Monitor, PhysicalPosition,
    PhysicalSize, Webview, WebviewWindow, WindowEvent,
};

use crate::geometry::{self, Rect};
use crate::windows::{POPOVER, base_builder};
use crate::{applog, tray, webkit};

const WIDTH: f64 = 380.0;
/// Until the page reports the height of its content.
const INITIAL_HEIGHT: f64 = 600.0;
const GAP: f64 = 8.0;
const TRAY_CLICK_DEBOUNCE: Duration = Duration::from_millis(300);

struct State {
    open: bool,
    /// From `WindowEvent::Focused`: on Windows `is_focused()` is false once WebView2 has the focus.
    focused: bool,
    pinned: bool,
    /// Set by a press on the tray icon, taken when the button comes up.
    pressed: Option<Press>,
    hidden_by_blur_at: Option<Instant>,
    height: f64,
    /// From the click that opened it; `None` asks the tray icon.
    clicked: Option<Rect>,
}

static STATE: Mutex<State> = Mutex::new(State {
    open: false,
    focused: false,
    pinned: false,
    pressed: None,
    hidden_by_blur_at: None,
    height: INITIAL_HEIGHT,
    clicked: None,
});

#[derive(Clone, Serialize)]
struct Visibility {
    visible: bool,
}

fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

/// A tray click that follows the focus loss it caused must not reopen the popover.
pub fn ignore_tray_click(hidden_by_blur_at: Option<Instant>, now: Instant) -> bool {
    hidden_by_blur_at.is_some_and(|at| now.saturating_duration_since(at) < TRAY_CLICK_DEBOUNCE)
}

/// What a press on the tray icon will do when the button comes up.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Press {
    Open,
    Close,
    Ignore,
}

/// Decided at button down: a slow press must not outlast the debounce and reopen the popover.
pub fn tray_press(open: bool, hidden_by_blur_at: Option<Instant>, now: Instant) -> Press {
    if open {
        Press::Close
    } else if ignore_tray_click(hidden_by_blur_at, now) {
        Press::Ignore
    } else {
        Press::Open
    }
}

/// Creates the window concealed. Call from `setup` only: on Windows building a window inside a
/// command or an event handler deadlocks.
pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let win = base_builder(app, POPOVER)
        .inner_size(WIDTH, INITIAL_HEIGHT)
        .shadow(cfg!(target_os = "macos"))
        .build()?;

    let handle = app.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Focused(focused) => {
            state().focused = *focused;
            if !focused {
                on_blur(&handle);
            }
        }
        // Cmd+W and Alt+F4: destroying the window would end the engine.
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(&handle);
        }
        _ => {}
    });

    webkit::keep_page_visible(&win);
    #[cfg(target_os = "macos")]
    {
        super::macos::set_collection_behavior(&win);
        super::macos::conceal(&win);
    }
    apply(app);
    Ok(())
}

pub fn show(app: &AppHandle) {
    on_main(app, |app| {
        state().clicked = None;
        open(app);
    });
}

pub fn hide(app: &AppHandle) {
    on_main(app, close);
}

/// Whether the popover is open, by our own flag: a concealed window counts as visible to the OS.
pub fn is_open() -> bool {
    state().open
}

/// The tray icon was pressed.
pub fn press(app: &AppHandle) {
    on_main(app, |_| {
        let mut s = state();
        s.pressed = Some(tray_press(s.open, s.hidden_by_blur_at, Instant::now()));
    });
}

/// The click on the tray icon is complete; `tray` is its rectangle.
pub fn toggle(app: &AppHandle, tray: Rect) {
    on_main(app, move |app| {
        let press = {
            let mut s = state();
            let pressed = s.pressed.take();
            pressed.unwrap_or_else(|| tray_press(s.open, s.hidden_by_blur_at, Instant::now()))
        };
        match press {
            Press::Open => {
                state().clicked = Some(tray);
                open(app);
            }
            Press::Close => close(app),
            Press::Ignore => {}
        }
    });
}

/// `logical` is the height of the whole content.
pub fn set_height(app: &AppHandle, logical: f64) {
    if !(logical.is_finite() && logical >= 1.0) {
        return;
    }
    on_main(app, move |app| {
        state().height = logical;
        apply(app);
    });
}

pub fn set_pinned(app: &AppHandle, pinned: bool) {
    on_main(app, move |app| {
        let abandoned = {
            let mut s = state();
            s.pinned = pinned;
            !pinned && s.open && !s.focused
        };
        if abandoned {
            close(app);
        }
    });
}

/// Re-applies height and position after the displays changed.
#[allow(dead_code)] // called from N2
pub fn place(app: &AppHandle) {
    on_main(app, |app| {
        state().clicked = None;
        apply(app);
    });
}

fn on_main(app: &AppHandle, f: impl FnOnce(&AppHandle) + Send + 'static) {
    let handle = app.clone();
    let result = app.run_on_main_thread(move || f(&handle));
    applog::report(app, "popover", result);
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(POPOVER)
}

fn open(app: &AppHandle) {
    let Some(win) = window(app) else { return };
    state().open = true;
    #[cfg(target_os = "macos")]
    super::macos::remember_frontmost();
    apply(app);
    #[cfg(target_os = "macos")]
    super::macos::reveal(&win);
    applog::report(app, "popover show", win.show());
    applog::report(app, "popover focus", win.set_focus());
    // The webview itself too, so that Tab and Space work before the first click.
    let webview: &Webview = win.as_ref();
    applog::report(app, "popover webview focus", webview.set_focus());
    // Windows: showing on a monitor with another scale can resize a window placed while hidden.
    if cfg!(windows) {
        apply(app);
    }
    announce(app, true);
}

/// Idempotent. `open` drops first, so the focus loss that concealing causes is not a blur.
fn close(app: &AppHandle) {
    if !std::mem::take(&mut state().open) {
        return;
    }
    let Some(win) = window(app) else { return };
    #[cfg(target_os = "macos")]
    {
        super::macos::conceal(&win);
        super::macos::return_focus();
    }
    #[cfg(not(target_os = "macos"))]
    applog::report(app, "popover hide", win.hide());
    announce(app, false);
}

fn on_blur(app: &AppHandle) {
    {
        let mut s = state();
        if !s.open || s.pinned {
            return;
        }
        s.hidden_by_blur_at = Some(Instant::now());
    }
    close(app);
}

fn announce(app: &AppHandle, visible: bool) {
    let result = app.emit("popover://visibility", Visibility { visible });
    applog::report(app, "popover visibility event", result);
}

fn bounds(monitor: &Monitor) -> (Rect, f64) {
    let (position, size) = (monitor.position(), monitor.size());
    let rect = Rect {
        x: position.x.into(),
        y: position.y.into(),
        w: size.width.into(),
        h: size.height.into(),
    };
    (rect, monitor.scale_factor())
}

/// Sizes and positions the window on the monitor of the tray icon, else the primary one.
fn apply(app: &AppHandle) {
    let Some(win) = window(app) else { return };
    let (height, clicked) = {
        let s = state();
        (s.height, s.clicked)
    };
    let tray_rect = clicked.or_else(|| {
        let icon = app.tray_by_id(tray::TRAY_ID)?;
        icon.rect().ok().flatten().map(tray::physical)
    });

    let monitors = app.available_monitors().unwrap_or_default();
    let all: Vec<_> = monitors.iter().map(bounds).collect();
    let under = tray_rect.and_then(|t| geometry::monitor_under(t, &all, cfg!(target_os = "macos")));
    let monitor = match under {
        Some(i) => monitors.get(i).cloned(),
        None => app.primary_monitor().ok().flatten(),
    };
    let Some(monitor) = monitor else { return };

    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let work = Rect {
        x: area.position.x.into(),
        y: area.position.y.into(),
        w: area.size.width.into(),
        h: area.size.height.into(),
    };
    let frame = geometry::popover_frame(
        under.and(tray_rect),
        work,
        WIDTH * scale,
        height * scale,
        GAP * scale,
        cfg!(windows),
    );

    if cfg!(target_os = "macos") {
        // Points: tao would convert physical px with the scale of the screen the window is on.
        let size = LogicalSize::new(frame.w / scale, frame.h / scale);
        let position = LogicalPosition::new(frame.x / scale, frame.y / scale);
        applog::report(app, "popover size", win.set_size(size));
        applog::report(app, "popover position", win.set_position(position));
    } else {
        // Move first: arriving on a monitor with another DPI rescales the window.
        let position = PhysicalPosition::new(frame.x.round() as i32, frame.y.round() as i32);
        let size = PhysicalSize::new(frame.w.round() as u32, frame.h.round() as u32);
        applog::report(app, "popover position", win.set_position(position));
        applog::report(app, "popover size", win.set_size(size));
    }
    #[cfg(target_os = "macos")]
    super::macos::invalidate_shadow(&win);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn tray_click_right_after_a_blur_is_ignored() {
        let now = Instant::now();
        let ago = |ms| now.checked_sub(Duration::from_millis(ms));
        assert!(!ignore_tray_click(None, now));
        assert!(ignore_tray_click(ago(299), now));
        assert!(!ignore_tray_click(ago(300), now));
    }

    #[test]
    fn a_tray_press_is_decided_at_button_down() {
        let now = Instant::now();
        let ago = |ms| now.checked_sub(Duration::from_millis(ms));
        assert_eq!(tray_press(true, None, now), Press::Close);
        assert_eq!(tray_press(true, ago(10), now), Press::Close);
        assert_eq!(tray_press(false, None, now), Press::Open);
        assert_eq!(tray_press(false, ago(10), now), Press::Ignore);
        assert_eq!(tray_press(false, ago(300), now), Press::Open);
    }
}
