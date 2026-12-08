//! Throwaway spike code: log file command, Rust-side tick thread, tray menu.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager};

const TICK_MS: u64 = 1500;
const CHIME_SEQ: u64 = 80;

#[derive(Clone, Serialize)]
struct Tick {
    seq: u64,
}

fn unix_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn log_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("spike.log"))
}

/// Appends `<unix_ms> <line>` to `app_log_dir()/spike.log`.
#[tauri::command]
pub fn spike_log(app: AppHandle, line: String) -> Result<(), String> {
    append_line(&app, &line)
}

fn append_line(app: &AppHandle, line: &str) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path(app)?)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{} {}", unix_ms(), line).map_err(|e| e.to_string())
}

/// Marks the beginning of a process run; the analyzer splits runs here.
pub fn log_proc_start(app: &AppHandle) {
    let _ = append_line(
        app,
        &format!(
            "proc-start version={} os={}",
            app.package_info().version,
            std::env::consts::OS
        ),
    );
}

/// Emits `spike://rust-tick` every 1500 ms and `spike://chime` once at seq 80.
pub fn start_tick_thread(app: AppHandle) {
    std::thread::spawn(move || {
        let mut seq: u64 = 0;
        loop {
            std::thread::sleep(Duration::from_millis(TICK_MS));
            seq += 1;
            // Ground truth that the process was alive, independent of the webview.
            let _ = append_line(&app, &format!("rust-emit seq={seq}"));
            let _ = app.emit("spike://rust-tick", Tick { seq });
            if seq == CHIME_SEQ {
                let _ = app.emit("spike://chime", Tick { seq });
            }
        }
    });
}

/// Tray with Show / Hide / Quit acting on the `popover` window.
pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "Hide", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide, &quit])?;

    let mut builder = TrayIconBuilder::new().menu(&menu).on_menu_event(|app, event| {
        let window = app.get_webview_window("popover");
        match event.id.as_ref() {
            "show" => {
                if let Some(w) = window {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "hide" => {
                if let Some(w) = window {
                    let _ = w.hide();
                }
            }
            "quit" => {
                let _ = append_line(app, "quit");
                app.exit(0);
            }
            _ => {}
        }
    });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
