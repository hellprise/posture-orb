//! The app's windows. Rust creates and places them; their pages only draw.

#[cfg(target_os = "macos")]
pub mod macos;
pub mod popover;

use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder, Wry};

pub const POPOVER: &str = "popover";
#[allow(dead_code)] // overlay windows come with N2
pub const ORB: &str = "orb";
#[allow(dead_code)] // overlay windows come with N2
pub const BLUR: &str = "blur-overlay";
#[allow(dead_code)] // overlay windows come with N2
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
