//! The orb, blur and notch windows. Created on first use, then only shown and hidden; they never
//! take focus and ignore the cursor (the orb while hovered excepted, see `cursor`).

use std::sync::{Mutex, MutexGuard};

use serde::Deserialize;
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

use crate::geometry::{self, Corner, DisplaySignature, ORB_H, ORB_W, Rect};
use crate::windows::{self, BLUR, NOTCH, ORB, base_builder};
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
/// Puts the calls of `set` one after another. Never taken on the main thread, which `set` waits
/// for while it builds a window.
static ORDER: Mutex<()> = Mutex::new(());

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
    let _order = ORDER.lock().unwrap_or_else(|e| e.into_inner());
    *wanted() = (style, corner);
    if let Some(label) = label(style, cfg!(target_os = "macos"))
        && app.get_webview_window(label).is_none()
    {
        match create(app, label, corner) {
            Ok(win) => windows::on_main(app, label, move |_| prepare(&win)),
            Err(e) => applog::line(app, "error", &format!("{label} window: {e}")),
        }
    }
    windows::on_main(app, "overlays", sync);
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

fn create(app: &AppHandle, label: &'static str, corner: Corner) -> tauri::Result<WebviewWindow> {
    let mut builder = base_builder(app, label)
        .shadow(false)
        .focusable(false)
        .accept_first_mouse(true)
        // Windows: a window first shown by creating it is not activated; see `set_shown`.
        .visible(cfg!(windows));
    // Without a monitor the next `sync` that finds one places the window.
    if let Some(display) = windows::primary(app) {
        let frame = frame(label, display, corner, cfg!(windows));
        let scale = display.scale;
        builder = builder
            .position(frame.x / scale, frame.y / scale)
            .inner_size(frame.w / scale, frame.h / scale);
    }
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
            set_shown(&win, true);
        } else {
            set_shown(&win, false);
        }
    }
}

#[cfg(target_os = "macos")]
fn set_shown(win: &WebviewWindow, shown: bool) {
    if shown {
        super::macos::order_front(win);
    } else {
        super::macos::order_out(win);
    }
}

/// `ShowWindow` itself: tao's `show` activates the window, which would close the popover. tao
/// keeps counting the window as visible, so its later flag changes must not hit a hidden one.
#[cfg(windows)]
fn set_shown(win: &WebviewWindow, shown: bool) {
    const SW_HIDE: i32 = 0;
    const SW_SHOWNA: i32 = 8;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn ShowWindow(window: *mut core::ffi::c_void, command: i32) -> i32;
    }
    match win.hwnd() {
        Ok(hwnd) => {
            let command = if shown { SW_SHOWNA } else { SW_HIDE };
            // SAFETY: `hwnd` is the live window of `win`, used on its own thread.
            unsafe { ShowWindow(hwnd.0, command) };
        }
        Err(e) => applog::report(win.app_handle(), "overlay show", Err(e)),
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn set_shown(win: &WebviewWindow, shown: bool) {
    let result = if shown { win.show() } else { win.hide() };
    applog::report(win.app_handle(), "overlay show", result);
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
