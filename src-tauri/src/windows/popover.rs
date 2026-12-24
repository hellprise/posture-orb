//! The popover window. On macOS it is concealed, never hidden: WebKit holds the camera
//! requests of a hidden page. Every change runs on the main thread, and no lock is held across
//! a window call, because those can re-enter the focus handler.

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Webview, WebviewWindow, WindowEvent};

use crate::geometry::{self, Rect};
use crate::windows::{self, POPOVER, base_builder};
use crate::{applog, tray, webkit};

const WIDTH: f64 = 380.0;
/// Until the page reports the height of its content.
const INITIAL_HEIGHT: f64 = 600.0;
const GAP: f64 = 8.0;
const TRAY_CLICK_DEBOUNCE: Duration = Duration::from_millis(300);
/// By now the page has drawn at its new size.
#[cfg(target_os = "macos")]
const SHADOW_REDRAW: Duration = Duration::from_millis(100);

struct State {
    open: bool,
    /// From `WindowEvent::Focused`: on Windows `is_focused()` is false once WebView2 has the focus.
    focused: bool,
    pinned: bool,
    /// Set by a press on the tray icon, taken when the button comes up.
    pressed: Option<Press>,
    hidden_by_blur_at: Option<Instant>,
    height: f64,
    /// The size last applied, physical px.
    size: (f64, f64),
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
    size: (0.0, 0.0),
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
        // The first click on an unfocused, pinned popover presses what it hits.
        .accept_first_mouse(true)
        // Win+M and Win+D leave windows that cannot be minimized.
        .minimizable(!cfg!(windows))
        .maximizable(!cfg!(windows))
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
        super::macos::set_popover_level(&win);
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
    on_main(app, |app| close(app, Focus::Return));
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
            Press::Close => close(app, Focus::Return),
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
            close(app, Focus::Return);
        }
    });
}

/// Re-applies height and position after the displays changed.
pub fn place(app: &AppHandle) {
    on_main(app, |app| {
        state().clicked = None;
        apply(app);
    });
}

/// Windows: puts the open popover back above an overlay that was just shown. Main thread.
/// On macOS its window level keeps it there.
pub fn raise(app: &AppHandle) {
    #[cfg(windows)]
    if is_open()
        && let Some(win) = window(app)
    {
        super::win32::raise_topmost(&win);
    }
    #[cfg(not(windows))]
    let _ = app;
}

fn on_main(app: &AppHandle, f: impl FnOnce(&AppHandle) + Send + 'static) {
    windows::on_main(app, "popover", f);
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
    // Windows gives a window that was hidden its taskbar button back.
    let was_hidden = cfg!(windows) && !win.is_visible().unwrap_or(false);
    applog::report(app, "popover show", win.show());
    if was_hidden {
        applog::report(app, "popover taskbar", win.set_skip_taskbar(true));
    }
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

/// Where the focus goes when the popover closes.
#[derive(Clone, Copy)]
enum Focus {
    /// Back to the application that had it before.
    Return,
    /// It has gone elsewhere already.
    Gone,
}

/// Idempotent. `open` drops first, so the focus loss that concealing causes is not a blur.
fn close(app: &AppHandle, focus: Focus) {
    {
        let mut s = state();
        if !std::mem::take(&mut s.open) {
            return;
        }
        s.pinned = false;
    }
    let Some(win) = window(app) else { return };
    #[cfg(target_os = "macos")]
    {
        super::macos::conceal(&win);
        match focus {
            Focus::Return => super::macos::return_focus(),
            Focus::Gone => super::macos::forget_focus(),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = focus;
        applog::report(app, "popover hide", win.hide());
    }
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
    close(app, Focus::Gone);
}

fn announce(app: &AppHandle, visible: bool) {
    let result = app.emit("popover://visibility", Visibility { visible });
    applog::report(app, "popover visibility event", result);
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
    let all: Vec<_> = monitors.iter().map(windows::bounds).collect();
    let under = tray_rect.and_then(|t| geometry::monitor_under(t, &all, cfg!(target_os = "macos")));
    let monitor = match under {
        Some(i) => monitors.get(i).cloned(),
        None => app.primary_monitor().ok().flatten(),
    };
    let Some(monitor) = monitor else { return };

    let scale = monitor.scale_factor();
    let work = windows::work_area(&monitor);
    let frame = geometry::popover_frame(
        under.and(tray_rect),
        work,
        WIDTH * scale,
        height * scale,
        GAP * scale,
        cfg!(windows),
    );

    windows::set_frame(app, &win, frame, scale);
    #[cfg(target_os = "macos")]
    {
        super::macos::invalidate_shadow(&win);
        let size = (frame.w, frame.h);
        if std::mem::replace(&mut state().size, size) != size {
            invalidate_shadow_later(app);
        }
    }
}

/// The shadow follows what is drawn, and right after a size change that is still the old page.
#[cfg(target_os = "macos")]
fn invalidate_shadow_later(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(SHADOW_REDRAW);
        on_main(&app, |app| {
            if let Some(win) = window(app) {
                super::macos::invalidate_shadow(&win);
            }
        });
    });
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
