//! The orb, blur and notch windows. Created on first use, then only shown and hidden; they never
//! take focus and ignore the cursor (the orb while hovered excepted, see `cursor`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::thread;

use serde::Deserialize;
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

use crate::geometry::{self, Corner, DisplaySignature, ORB_H, ORB_W, Rect};
use crate::windows::{self, BLUR, NOTCH, ORB, base_builder, popover};
use crate::{applog, cursor};

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    Orb,
    Blur,
    Notch,
    Toast,
}

/// What `set_overlay` asked for last.
static WANTED: Mutex<(Style, Corner)> = Mutex::new((Style::Toast, Corner::Br));
/// One window is built at a time. Never taken on the main thread, which the holder waits for
/// while it builds.
static ORDER: Mutex<()> = Mutex::new(());
static RETRYING: AtomicBool = AtomicBool::new(false);

fn wanted() -> MutexGuard<'static, (Style, Corner)> {
    WANTED.lock().unwrap_or_else(|e| e.into_inner())
}

/// The window of a style; a toast has none, and only macOS has a notch.
fn label(style: Style, macos: bool) -> Option<&'static str> {
    match style {
        Style::Orb => Some(ORB),
        Style::Blur => Some(BLUR),
        Style::Notch => macos.then_some(NOTCH),
        Style::Toast => None,
    }
}

/// Where the window `label` goes, physical px.
fn frame(label: &str, display: DisplaySignature, corner: Corner, windows: bool) -> Rect {
    let DisplaySignature {
        screen,
        work,
        scale,
    } = display;
    match label {
        ORB => {
            let (x, y) = geometry::orb_window_origin(work, scale, corner);
            Rect {
                x: x.into(),
                y: y.into(),
                w: ORB_W * scale,
                h: ORB_H * scale,
            }
        }
        NOTCH => {
            let logical = |v: f64| v / scale;
            let notch = geometry::notch_frame(Rect {
                x: logical(screen.x),
                y: logical(screen.y),
                w: logical(screen.w),
                h: logical(screen.h),
            });
            Rect {
                x: notch.x * scale,
                y: notch.y * scale,
                w: notch.w * scale,
                h: notch.h * scale,
            }
        }
        // Blur. A window of the exact screen size is a full-screen app to the Windows shell.
        _ => Rect {
            h: screen.h - if windows { 1.0 } else { 0.0 },
            ..screen
        },
    }
}

/// Shows the window of `style` and hides the others. Call off the main thread: building a
/// window on it deadlocks on Windows.
pub fn set(app: &AppHandle, style: Style, corner: Corner) {
    // Before the lock: a call that waits for it must not overwrite a later one.
    *wanted() = (style, corner);
    create_wanted(app);
    windows::on_main(app, "overlays", sync);
}

/// Builds the wanted window if it does not exist and there is a display. Off the main thread.
fn create_wanted(app: &AppHandle) {
    let _order = ORDER.lock().unwrap_or_else(|e| e.into_inner());
    let (style, corner) = *wanted();
    let Some(label) = label(style, cfg!(target_os = "macos")) else {
        return;
    };
    if app.get_webview_window(label).is_some() {
        return;
    }
    let Some(display) = windows::primary(app) else {
        return;
    };
    match create(app, label, display, corner) {
        Ok(win) => windows::on_main(app, label, move |app| {
            prepare(&win);
            popover::raise(app);
        }),
        Err(e) => applog::line(app, "error", &format!("{label} window: {e}")),
    }
}

/// Tries again, on a thread of its own, when the wanted window is missing. Main thread.
pub fn retry(app: &AppHandle) {
    let (style, _) = *wanted();
    let Some(label) = label(style, cfg!(target_os = "macos")) else {
        return;
    };
    if app.get_webview_window(label).is_some()
        || windows::primary(app).is_none()
        || RETRYING.swap(true, Ordering::SeqCst)
    {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        create_wanted(&app);
        windows::on_main(&app, "overlays", sync);
        RETRYING.store(false, Ordering::SeqCst);
    });
}

/// Re-applies the positions after the displays changed.
pub fn place(app: &AppHandle) {
    windows::on_main(app, "overlays", sync);
}

/// The notch of the primary screen, logical px.
pub fn notch_info(app: &AppHandle) -> Option<(f64, f64)> {
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = std::sync::mpsc::channel();
        windows::on_main(app, "notch info", move |_| {
            // The receiver waits below.
            let _ = send.send(super::macos::notch());
        });
        receive.recv().ok().flatten()
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        None
    }
}

fn create(
    app: &AppHandle,
    label: &'static str,
    display: DisplaySignature,
    corner: Corner,
) -> tauri::Result<WebviewWindow> {
    let scale = display.scale;
    // Windows: a window first shown by creating it is not activated (see `set_shown`), but it
    // takes clicks until `prepare` runs, so it starts as a dot; `sync` gives the real frame. Its
    // origin must lie on a monitor, or tao picks the place itself.
    let (at, width, height) = if cfg!(windows) {
        (display.screen, 1.0, 1.0)
    } else {
        let at = frame(label, display, corner, false);
        (at, at.w / scale, at.h / scale)
    };
    let builder = base_builder(app, label)
        .shadow(false)
        .focusable(false)
        .accept_first_mouse(true)
        // Win+M and Win+D leave windows that cannot be minimized.
        .minimizable(!cfg!(windows))
        .maximizable(!cfg!(windows))
        .visible(cfg!(windows))
        .position(at.x / scale, at.y / scale)
        .inner_size(width, height);
    let win = builder.build()?;
    win.on_window_event(|event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
        }
    });
    Ok(win)
}

fn prepare(win: &WebviewWindow) {
    let result = win.set_ignore_cursor_events(true);
    applog::report(win.app_handle(), "overlay cursor events", result);
    // tao drops the taskbar button before the window is visible.
    #[cfg(windows)]
    applog::report(
        win.app_handle(),
        "overlay taskbar",
        win.set_skip_taskbar(true),
    );
    #[cfg(target_os = "macos")]
    {
        let level = if win.label() == NOTCH {
            super::macos::NOTCH_LEVEL
        } else {
            super::macos::FLOATING_LEVEL
        };
        super::macos::set_overlay_behavior(win, level);
    }
}

/// Brings the windows in line with what is wanted and with the primary monitor. Main thread.
fn sync(app: &AppHandle) {
    // Without a monitor nothing moves; the display check calls again.
    let Some(display) = windows::primary(app) else {
        return;
    };
    let (style, corner) = *wanted();
    let shown = label(style, cfg!(target_os = "macos"));
    // Before the orb window is hidden, see `cursor::set_orb`.
    let orb =
        (shown == Some(ORB) && app.get_webview_window(ORB).is_some()).then(|| cursor::Placement {
            origin: geometry::orb_window_origin(display.work, display.scale, corner),
            scale: display.scale,
            corner,
        });
    cursor::set_orb(app, orb);
    for label in [ORB, BLUR, NOTCH] {
        let Some(win) = app.get_webview_window(label) else {
            continue;
        };
        if shown == Some(label) {
            let frame = frame(label, display, corner, cfg!(windows));
            windows::set_frame(app, &win, frame, display.scale);
            if set_shown(&win, true) {
                popover::raise(app);
            }
        } else {
            set_shown(&win, false);
        }
    }
}

/// Shows or hides an overlay without giving it the focus. True when Windows had it hidden and
/// showed it, which can put it above the popover.
#[cfg(target_os = "macos")]
fn set_shown(win: &WebviewWindow, shown: bool) -> bool {
    if shown {
        super::macos::order_front(win);
    } else {
        super::macos::order_out(win);
    }
    false
}

/// `ShowWindow` itself: tao's `show` activates the window, which would close the popover. tao
/// keeps counting the window as visible, so its later flag changes must not hit a hidden one.
#[cfg(windows)]
fn set_shown(win: &WebviewWindow, shown: bool) -> bool {
    if !super::win32::set_visible(win, shown) || !shown {
        return false;
    }
    // Windows gives a window that was hidden its taskbar button back.
    let result = win.set_skip_taskbar(true);
    applog::report(win.app_handle(), "overlay taskbar", result);
    true
}

#[cfg(not(any(windows, target_os = "macos")))]
fn set_shown(win: &WebviewWindow, shown: bool) -> bool {
    let result = if shown { win.show() } else { win.hide() };
    applog::report(win.app_handle(), "overlay show", result);
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    const DISPLAY: DisplaySignature = DisplaySignature {
        screen: Rect {
            x: 0.0,
            y: 0.0,
            w: 2880.0,
            h: 1800.0,
        },
        work: Rect {
            x: 0.0,
            y: 50.0,
            w: 2880.0,
            h: 1750.0,
        },
        scale: 2.0,
    };

    #[test]
    fn only_the_active_style_has_a_window() {
        assert_eq!(label(Style::Orb, false), Some("orb"));
        assert_eq!(label(Style::Blur, false), Some("blur-overlay"));
        assert_eq!(label(Style::Notch, true), Some("notch"));
        assert_eq!(label(Style::Notch, false), None);
        assert_eq!(label(Style::Toast, true), None);
    }

    #[test]
    fn frames_are_physical() {
        let rect = |x, y, w, h| Rect { x, y, w, h };
        let at = |label, windows| frame(label, DISPLAY, Corner::Tl, windows);
        assert_eq!(at(ORB, false), rect(-80.0, -30.0, 600.0, 400.0));
        assert_eq!(at(NOTCH, false), rect(980.0, 0.0, 920.0, 240.0));
        assert_eq!(at(BLUR, false), DISPLAY.screen);
        assert_eq!(at(BLUR, true), rect(0.0, 0.0, 2880.0, 1799.0));
    }
}
