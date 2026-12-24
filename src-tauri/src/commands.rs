//! Every command of the app; `build.rs` lists them and `capabilities/` says who may call each.

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::applog;
use crate::geometry::Corner;
use crate::tray::{self, TrayStatus};
use crate::windows::overlays::{self, Style};
use crate::windows::popover;

const CAMERA_SETTINGS: &str = if cfg!(windows) {
    "ms-settings:privacy-webcam"
} else {
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"
};

#[derive(Serialize)]
pub struct NotchSize {
    width: f64,
    height: f64,
}

#[tauri::command]
pub async fn show_popover(app: AppHandle) {
    popover::show(&app);
}

#[tauri::command]
pub async fn set_popover_height(app: AppHandle, height: f64) {
    popover::set_height(&app, height);
}

#[tauri::command]
pub async fn set_popover_pinned(app: AppHandle, pinned: bool) {
    popover::set_pinned(&app, pinned);
}

#[tauri::command]
pub async fn popover_visible() -> bool {
    popover::is_open()
}

/// Async: building a window inside a synchronous command deadlocks on Windows.
#[tauri::command]
pub async fn set_overlay(app: AppHandle, style: Style, corner: String) {
    let Some(corner) = Corner::parse(&corner) else {
        applog::line(&app, "warn", &format!("set_overlay: no corner {corner}"));
        return;
    };
    overlays::set(&app, style, corner);
}

#[tauri::command]
pub async fn set_tray(app: AppHandle, status: TrayStatus, paused: bool, diagnostics: bool) {
    tray::update(&app, status, paused, diagnostics);
}

#[tauri::command]
pub async fn open_camera_settings(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url(CAMERA_SETTINGS, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn log_metrics(app: AppHandle, line: String) {
    applog::metrics(&app, &line);
}

#[tauri::command]
pub async fn log_line(app: AppHandle, level: String, message: String) {
    let level = match level.as_str() {
        "warn" => "warn",
        "error" => "error",
        _ => "info",
    };
    applog::line(&app, level, &message);
}

#[tauri::command]
pub async fn notch_info(app: AppHandle) -> Option<NotchSize> {
    let (width, height) = overlays::notch_info(&app)?;
    Some(NotchSize { width, height })
}
