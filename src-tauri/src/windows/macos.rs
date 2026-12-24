//! AppKit calls that Tauri does not offer. All of them run on the main thread only.

use std::cell::RefCell;
use std::sync::Once;

use objc2::rc::Retained;
use objc2::runtime::NSObjectProtocol;
use objc2::{MainThreadMarker, msg_send, sel};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationOptions, NSFloatingWindowLevel, NSMainMenuWindowLevel,
    NSRunningApplication, NSScreen, NSWindow, NSWindowCollectionBehavior, NSWindowLevel,
    NSWorkspace,
};
use tauri::{Manager, WebviewWindow};

use crate::{applog, geometry};

/// Orb and blur float over ordinary windows.
pub const FLOATING_LEVEL: NSWindowLevel = NSFloatingWindowLevel;
/// The popover stays above them, and below the permission prompts at level 8.
const POPOVER_LEVEL: NSWindowLevel = NSFloatingWindowLevel + 1;
/// The notch window covers the menu bar and its items.
pub const NOTCH_LEVEL: NSWindowLevel = NSMainMenuWindowLevel + 3;

thread_local! {
    /// The application to give the focus back to; touched on the main thread only.
    static PREVIOUS: RefCell<Option<Retained<NSRunningApplication>>> = const { RefCell::new(None) };
}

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

pub fn set_popover_level(win: &WebviewWindow) {
    with_ns_window(win, |window| window.setLevel(POPOVER_LEVEL));
}

/// Invisible and click-through but ordered in, so that the page stays `visible` to WebKit.
/// Ordering out first gives up the key window, which it must not become again while concealed.
pub fn conceal(win: &WebviewWindow) {
    with_ns_window(win, |window| {
        window.orderOut(None);
        set_focusable(win, false);
        window.setAlphaValue(0.0);
        window.setIgnoresMouseEvents(true);
        window.orderFrontRegardless();
    });
}

/// Undoes `conceal`; showing and focusing is left to the caller.
pub fn reveal(win: &WebviewWindow) {
    with_ns_window(win, |window| {
        set_focusable(win, true);
        window.setAlphaValue(1.0);
        window.setIgnoresMouseEvents(false);
    });
}

fn set_focusable(win: &WebviewWindow, focusable: bool) {
    let result = win.set_focusable(focusable);
    applog::report(win.app_handle(), "popover focusable", result);
}

/// The popover's Spaces behaviour at `level`, and a click that does not activate the app.
pub fn set_overlay_behavior(win: &WebviewWindow, level: NSWindowLevel) {
    static MISSING: Once = Once::new();
    set_collection_behavior(win);
    with_ns_window(win, |window| {
        window.setLevel(level);
        if window.respondsToSelector(sel!(_setPreventsActivation:)) {
            // SAFETY: the window answers the selector; it takes one BOOL and returns void.
            let _: () = unsafe { msg_send![window, _setPreventsActivation: true] };
        } else {
            MISSING.call_once(|| {
                let message = "appkit: no _setPreventsActivation";
                applog::line(win.app_handle(), "warn", message);
            });
        }
    });
}

/// Shows a window without making it key or activating the app; one already shown stays where it
/// is in the window order.
pub fn order_front(win: &WebviewWindow) {
    with_ns_window(win, |window| {
        if !window.isVisible() {
            window.orderFrontRegardless();
        }
    });
}

pub fn order_out(win: &WebviewWindow) {
    with_ns_window(win, |window| window.orderOut(None));
}

/// The notch of the primary screen, in points. `None` without one or off the main thread.
pub fn notch() -> Option<(f64, f64)> {
    let mtm = MainThreadMarker::new()?;
    // The first screen is the one with the menu bar; `mainScreen` follows the key window.
    let screen = NSScreen::screens(mtm).firstObject()?;
    geometry::notch_size(
        screen.frame().size.width,
        screen.auxiliaryTopLeftArea().size.width,
        screen.auxiliaryTopRightArea().size.width,
        screen.safeAreaInsets().top,
    )
}

/// Call before the popover takes the focus.
pub fn remember_frontmost() {
    let Some(front) = NSWorkspace::sharedWorkspace().frontmostApplication() else {
        return;
    };
    if front != NSRunningApplication::currentApplication() {
        PREVIOUS.set(Some(front));
    }
}

/// For a popover that closes because the focus went elsewhere: activating the remembered
/// application would take the focus from the one just clicked.
pub fn forget_focus() {
    PREVIOUS.take();
}

/// Activates the remembered application if ours is still active; a click elsewhere has already
/// moved the focus.
pub fn return_focus() {
    let previous = PREVIOUS.take();
    let (Some(previous), Some(mtm)) = (previous, MainThreadMarker::new()) else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    if app.isActive() {
        app.yieldActivationToApplication(&previous);
        previous.activateWithOptions(NSApplicationActivationOptions::empty());
    }
}

/// The shadow of a transparent window is cached from its old outline.
pub fn invalidate_shadow(win: &WebviewWindow) {
    with_ns_window(win, |window| window.invalidateShadow());
}
