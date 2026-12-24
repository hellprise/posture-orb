//! AppKit calls that Tauri does not offer. All of them run on the main thread only.

use objc2::MainThreadMarker;
use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};
use tauri::WebviewWindow;

/// Runs `f` with the `NSWindow`; does nothing off the main thread.
fn with_ns_window(win: &WebviewWindow, f: impl FnOnce(&NSWindow)) {
    if MainThreadMarker::new().is_none() {
        return;
    }
    let Ok(ptr) = win.ns_window() else { return };
    // SAFETY: Tauri hands out the live NSWindow of `win`, and this is the main thread.
    if let Some(window) = unsafe { ptr.cast::<NSWindow>().as_ref() } {
        f(window);
    }
}

/// Every Space and full-screen app, kept out of Mission Control movement and window cycling.
pub fn set_collection_behavior(win: &WebviewWindow) {
    with_ns_window(win, |window| {
        window.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
    });
}

/// Invisible and click-through but ordered in, so that the page stays `visible` to WebKit.
/// Ordering out first gives the keyboard focus back.
pub fn conceal(win: &WebviewWindow) {
    with_ns_window(win, |window| {
        window.orderOut(None);
        window.setAlphaValue(0.0);
        window.setIgnoresMouseEvents(true);
        window.orderFrontRegardless();
    });
}

/// Undoes `conceal`; showing and focusing is left to the caller.
pub fn reveal(win: &WebviewWindow) {
    with_ns_window(win, |window| {
        window.setAlphaValue(1.0);
        window.setIgnoresMouseEvents(false);
    });
}

/// The shadow of a transparent window is cached from its old outline.
pub fn invalidate_shadow(win: &WebviewWindow) {
    with_ns_window(win, |window| window.invalidateShadow());
}
