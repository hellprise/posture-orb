//! The app's windows. Rust creates and places them; their pages only draw.

#[cfg(target_os = "macos")]
pub mod macos;
pub mod overlays;
pub mod popover;
#[cfg(windows)]
mod win32;

use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Monitor, PhysicalPosition, PhysicalSize, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, Wry,
};

use crate::applog;
use crate::geometry::{DisplaySignature, Rect, display_signature};

pub const POPOVER: &str = "popover";
pub const ORB: &str = "orb";
pub const BLUR: &str = "blur-overlay";
pub const NOTCH: &str = "notch";

/// WebView2 wants the same arguments from every window that shares a data directory.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion,IntensiveWakeUpThrottling --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-background-media-suspend";

/// Shared flags of every window; on Windows the one set of browser arguments.
pub fn base_builder<'a>(
    app: &'a AppHandle,
    label: &str,
) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .title("PostureOrb")
        .visible(false)
        .focused(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .resizable(false)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .additional_browser_args(BROWSER_ARGS)
}

/// Every window change runs on the main thread, through here.
pub fn on_main(app: &AppHandle, what: &str, f: impl FnOnce(&AppHandle) + Send + 'static) {
    let handle = app.clone();
    let result = app.run_on_main_thread(move || f(&handle));
    applog::report(app, what, result);
}

/// The monitor's rectangle, physical px, and its scale factor.
pub fn bounds(monitor: &Monitor) -> (Rect, f64) {
    let (position, size) = (monitor.position(), monitor.size());
    let rect = Rect {
        x: position.x.into(),
        y: position.y.into(),
        w: size.width.into(),
        h: size.height.into(),
    };
    (rect, monitor.scale_factor())
}

/// The monitor without menu bar, Dock or taskbar, physical px.
pub fn work_area(monitor: &Monitor) -> Rect {
    let area = monitor.work_area();
    Rect {
        x: area.position.x.into(),
        y: area.position.y.into(),
        w: area.size.width.into(),
        h: area.size.height.into(),
    }
}

/// The primary monitor, when there is one. Without a display tao reports one of size zero.
pub fn primary(app: &AppHandle) -> Option<DisplaySignature> {
    let monitor = app.primary_monitor().ok().flatten()?;
    let (screen, scale) = bounds(&monitor);
    if screen.w == 0.0 || screen.h == 0.0 {
        return None;
    }
    Some(display_signature(screen, work_area(&monitor), scale))
}

/// Sizes and positions a window; `frame` is physical px on a monitor of `scale`.
pub fn set_frame(app: &AppHandle, win: &WebviewWindow, frame: Rect, scale: f64) {
    let label = win.label();
    let size_error = |e| applog::report(app, &format!("{label} size"), e);
    let position_error = |e| applog::report(app, &format!("{label} position"), e);
    if cfg!(target_os = "macos") {
        // Points: tao would convert physical px with the scale of the screen the window is on.
        let size = LogicalSize::new(frame.w / scale, frame.h / scale);
        let position = LogicalPosition::new(frame.x / scale, frame.y / scale);
        size_error(win.set_size(size));
        position_error(win.set_position(position));
    } else {
        // Move first: arriving on a monitor with another DPI rescales the window.
        let position = PhysicalPosition::new(frame.x.round() as i32, frame.y.round() as i32);
        let size = PhysicalSize::new(frame.w.round() as u32, frame.h.round() as u32);
        position_error(win.set_position(position));
        size_error(win.set_size(size));
    }
}
