//! WKWebView settings so that a hidden or covered page keeps receiving camera frames.
//! macOS only (private SPI, each call guarded by `respondsToSelector:`); no-op elsewhere.

/// Disables occlusion detection, visibility-based suppression and throttling, and the focus
/// requirement of `getUserMedia`. A missing setter is logged.
#[cfg(target_os = "macos")]
pub fn keep_page_visible(win: &tauri::WebviewWindow) {
    use objc2::runtime::{AnyObject, Sel};
    use objc2::{msg_send, sel};
    use tauri::Manager;

    // SAFETY: the receiver must be a live Obj-C object.
    unsafe fn responds(obj: *mut AnyObject, sel: Sel) -> bool {
        unsafe { msg_send![obj, respondsToSelector: sel] }
    }

    let app = win.app_handle().clone();
    // SAFETY: runs on the main thread inside `with_webview`; receivers are live Obj-C objects and
    // every SPI call is guarded by `respondsToSelector:`. Setters take one BOOL and return void.
    let result = win.with_webview(move |w| unsafe {
        let wk: *mut AnyObject = w.inner().cast();
        let cfg: *mut AnyObject = msg_send![wk, configuration];
        let prefs: *mut AnyObject = msg_send![cfg, preferences];

        macro_rules! set_no {
            ($obj:expr, $setter:ident) => {
                if responds($obj, sel!($setter:)) {
                    let _: () = msg_send![$obj, $setter: false];
                } else {
                    let message = concat!("webkit: no ", stringify!($setter));
                    crate::applog::line(&app, "warn", message);
                }
            };
        }

        set_no!(wk, _setWindowOcclusionDetectionEnabled);
        set_no!(prefs, _setPageVisibilityBasedProcessSuppressionEnabled);
        set_no!(prefs, _setHiddenPageDOMTimerThrottlingEnabled);
        set_no!(prefs, _setInvisibleMediaAutoplayNotPermitted);
        set_no!(prefs, _setGetUserMediaRequiresFocus);
    });
    if let Err(e) = result {
        let app = win.app_handle();
        crate::applog::line(app, "warn", &format!("webkit: {e}"));
    }
}

#[cfg(not(target_os = "macos"))]
pub fn keep_page_visible(_win: &tauri::WebviewWindow) {}
