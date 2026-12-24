//! `user32` calls for what tao does only with activation. Main thread only.

use std::ffi::c_void;

use tauri::{Manager, WebviewWindow};

use crate::applog;

const SW_HIDE: i32 = 0;
const SW_SHOWNA: i32 = 8;
const HWND_TOPMOST: isize = -1;
const SWP_NOSIZE: u32 = 0x0001;
const SWP_NOMOVE: u32 = 0x0002;
const SWP_NOACTIVATE: u32 = 0x0010;

#[link(name = "user32")]
unsafe extern "system" {
    fn IsWindowVisible(window: *mut c_void) -> i32;
    fn ShowWindow(window: *mut c_void, command: i32) -> i32;
    fn SetWindowPos(
        window: *mut c_void,
        after: *mut c_void,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        flags: u32,
    ) -> i32;
}

fn with_hwnd(win: &WebviewWindow, f: impl FnOnce(*mut c_void)) {
    match win.hwnd() {
        Ok(hwnd) => f(hwnd.0),
        Err(e) => applog::report(win.app_handle(), "window handle", Err(e)),
    }
}

/// Shows or hides without activating; true when that changed anything.
pub fn set_visible(win: &WebviewWindow, visible: bool) -> bool {
    let mut changed = false;
    with_hwnd(win, |hwnd| {
        // SAFETY: `hwnd` is the live window of `win`, used on its own thread.
        unsafe {
            if (IsWindowVisible(hwnd) != 0) != visible {
                ShowWindow(hwnd, if visible { SW_SHOWNA } else { SW_HIDE });
                changed = true;
            }
        }
    });
    changed
}

/// To the top of the topmost windows, without the focus.
pub fn raise_topmost(win: &WebviewWindow) {
    with_hwnd(win, |hwnd| {
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
        // SAFETY: `hwnd` is the live window of `win`, used on its own thread.
        unsafe { SetWindowPos(hwnd, HWND_TOPMOST as *mut c_void, 0, 0, 0, 0, flags) };
    });
}
