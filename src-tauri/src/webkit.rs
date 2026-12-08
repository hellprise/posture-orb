//! WKWebView visibility tweaks so a hidden or covered window keeps receiving camera frames.
//! macOS only (private SPI, each call guarded by `respondsToSelector:`); no-ops elsewhere.

/// Disables occlusion detection and visibility-based suppression/throttling, logging one line per setter
/// plus a readback line. `log` receives lines without a timestamp.
#[cfg(target_os = "macos")]
pub fn keep_page_visible(win: &tauri::WebviewWindow, log: impl Fn(String) + Send + 'static) {
    use objc2::runtime::{AnyObject, Sel};
    use objc2::{msg_send, sel};

    // SAFETY: runs on the main thread inside `with_webview`; receivers are live Obj-C objects and every
    // SPI call is guarded by `respondsToSelector:`. Setters take one BOOL and return void.
    unsafe fn responds(obj: *mut AnyObject, sel: Sel) -> bool {
        unsafe { msg_send![obj, respondsToSelector: sel] }
    }

    let log = std::sync::Arc::new(std::sync::Mutex::new(log));
    let err_log = log.clone();
    let res = win.with_webview(move |w| unsafe {
        let wk: *mut AnyObject = w.inner().cast();
        let cfg: *mut AnyObject = msg_send![wk, configuration];
        let prefs: *mut AnyObject = msg_send![cfg, preferences];

        macro_rules! set_no {
            ($obj:expr, $setter:ident, $name:literal) => {{
                let ok = responds($obj, sel!($setter:));
                if ok {
                    let _: () = msg_send![$obj, $setter: false];
                }
                (log.lock().unwrap())(format!("spi name={} ok={}", $name, ok as u8));
            }};
        }
        macro_rules! get {
            ($obj:expr, $getter:ident) => {{
                if responds($obj, sel!($getter)) {
                    let v: bool = msg_send![$obj, $getter];
                    (v as u8).to_string()
                } else {
                    "na".to_string()
                }
            }};
        }

        set_no!(wk, _setWindowOcclusionDetectionEnabled, "_setWindowOcclusionDetectionEnabled");
        set_no!(
            prefs,
            _setPageVisibilityBasedProcessSuppressionEnabled,
            "_setPageVisibilityBasedProcessSuppressionEnabled"
        );
        set_no!(
            prefs,
            _setHiddenPageDOMTimerThrottlingEnabled,
            "_setHiddenPageDOMTimerThrottlingEnabled"
        );
        set_no!(
            prefs,
            _setInvisibleMediaAutoplayNotPermitted,
            "_setInvisibleMediaAutoplayNotPermitted"
        );

        let occlusion = get!(wk, _windowOcclusionDetectionEnabled);
        let suppression = get!(prefs, _pageVisibilityBasedProcessSuppressionEnabled);
        let throttle = get!(prefs, _hiddenPageDOMTimerThrottlingEnabled);
        let blocked = get!(prefs, _invisibleMediaAutoplayNotPermitted);
        (log.lock().unwrap())(format!(
            "spi readback occlusion={occlusion} suppression={suppression} timerThrottle={throttle} invisibleAutoplayBlocked={blocked}"
        ));
    });
    if let Err(e) = res {
        let msg: String = format!("{e}").split_whitespace().collect::<Vec<_>>().join("_");
        (err_log.lock().unwrap())(format!("spi error msg={msg}"));
    }
}

#[cfg(not(target_os = "macos"))]
pub fn keep_page_visible(_win: &tauri::WebviewWindow, _log: impl Fn(String) + Send + 'static) {}

/// macOS "hide (invisible)": window stays ordered in but fully transparent and click-through.
/// `invisible = false` undoes it.
#[cfg(target_os = "macos")]
pub fn set_window_invisible(win: &tauri::WebviewWindow, invisible: bool) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;

    let _ = win.with_webview(move |w| unsafe {
        let nswin: *mut AnyObject = w.ns_window().cast();
        let alpha: f64 = if invisible { 0.0 } else { 1.0 };
        let _: () = msg_send![nswin, setAlphaValue: alpha];
        let _: () = msg_send![nswin, setIgnoresMouseEvents: invisible];
    });
}
