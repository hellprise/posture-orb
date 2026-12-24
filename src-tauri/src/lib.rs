mod applog;
mod calls;
mod commands;
#[allow(dead_code)] // the overlay geometry is used from N2
mod geometry;
mod power;
mod tick;
mod tray;
mod webkit;
mod windows;

use tauri::RunEvent;
use tauri_plugin_autostart::MacosLauncher;

use crate::windows::popover;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First, so that a second start ends before anything else is set up.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            popover::show(app);
        }))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::show_popover,
            commands::set_popover_height,
            commands::set_popover_pinned,
            commands::set_overlay,
            commands::set_tray,
            commands::open_camera_settings,
            commands::quit_app,
            commands::log_metrics,
            commands::log_line,
            commands::notch_info,
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            power::prevent_app_nap();
            let handle = app.handle();
            applog::line(
                handle,
                "info",
                &format!(
                    "start version={} os={} {}",
                    handle.package_info().version,
                    std::env::consts::OS,
                    tauri_plugin_os::version()
                ),
            );
            tray::build(handle)?;
            popover::create(handle)?;
            tick::start(handle.clone());
            calls::start(handle.clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| match event {
            // Only `app.exit` ends the process: it carries a code.
            RunEvent::ExitRequested {
                code: None, api, ..
            } => api.prevent_exit(),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => popover::show(app),
            _ => {
                let _ = app;
            }
        });
}
