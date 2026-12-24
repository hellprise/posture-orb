fn main() {
    let commands = &[
        "show_popover",
        "set_popover_height",
        "set_popover_pinned",
        "set_overlay",
        "set_tray",
        "open_camera_settings",
        "quit_app",
        "log_metrics",
        "log_line",
        "notch_info",
        "popover_visible",
    ];
    let attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(commands));
    if let Err(e) = tauri_build::try_build(attributes) {
        panic!("tauri build script: {e:#}");
    }
}
