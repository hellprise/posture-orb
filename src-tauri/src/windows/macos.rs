//! AppKit calls that Tauri does not offer. All of them run on the main thread only.

use std::cell::RefCell;

use objc2::MainThreadMarker;
use objc2::rc::Retained;
use objc2_app_kit::{
    NSApplication, NSApplicationActivationOptions, NSRunningApplication, NSWindow,
    NSWindowCollectionBehavior, NSWorkspace,
};
use tauri::{Manager, WebviewWindow};

use crate::applog;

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

/// Call before the popover takes the focus.
pub fn remember_frontmost() {
    let Some(front) = NSWorkspace::sharedWorkspace().frontmostApplication() else {
        return;
    };
    if front != NSRunningApplication::currentApplication() {
        PREVIOUS.set(Some(front));
    }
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
