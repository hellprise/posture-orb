#[allow(dead_code)] // used from Wave 2b
mod geometry;
mod power;
mod spike;
mod webkit;

use tauri::Manager;
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![spike::spike_log])
        .setup(|app| {
            power::prevent_app_nap();
            spike::log_proc_start(app.handle());
            spike::log_initial_mode(app.handle());
            if let Some(win) = app.get_webview_window("popover") {
                let handle = app.handle().clone();
                webkit::keep_page_visible(&win, move |line| {
                    let _ = spike::append_line(&handle, &line);
                });
            }
            spike::build_tray(app.handle())?;
            spike::start_tick_thread(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
