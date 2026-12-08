//! Keeps macOS from App Nap-ing the process while the window is hidden.

/// Opts the process out of App Nap for its whole lifetime. No-op off macOS.
#[cfg(target_os = "macos")]
pub fn prevent_app_nap() {
    use objc2_foundation::{ns_string, NSActivityOptions, NSProcessInfo};

    let token = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
        ns_string!("Posture monitoring"),
    );
    // The activity ends when the token is released; keep it for the process lifetime.
    std::mem::forget(token);
}

#[cfg(not(target_os = "macos"))]
pub fn prevent_app_nap() {}
