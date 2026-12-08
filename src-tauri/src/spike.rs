//! Throwaway spike code: log file command, Rust-side tick thread, tray menu.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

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

pub fn append_line(app: &AppHandle, line: &str) -> Result<(), String> {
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

#[derive(Clone, Copy, PartialEq)]
enum HideKind {
    None,
    System,
    /// Non-macOS invisible hide: remembers the position to restore.
    Invisible(Option<(i32, i32)>),
}

static HIDE: Mutex<HideKind> = Mutex::new(HideKind::None);

/// Logs the initial `mode=visible` line (right after `proc-start`).
pub fn log_initial_mode(app: &AppHandle) {
    let _ = append_line(app, "mode=visible");
}

fn undo_hide(w: &WebviewWindow) {
    let prev = std::mem::replace(&mut *HIDE.lock().unwrap(), HideKind::None);
    match prev {
        HideKind::Invisible(_pos) => {
            #[cfg(target_os = "macos")]
            crate::webkit::set_window_invisible(w, false);
            #[cfg(not(target_os = "macos"))]
            {
                if let Some((x, y)) = _pos {
                    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
                }
                let _ = w.set_ignore_cursor_events(false);
            }
        }
        HideKind::System | HideKind::None => {}
    }
}

fn hide_invisible(w: &WebviewWindow) {
    undo_hide(w);
    #[cfg(target_os = "macos")]
    {
        crate::webkit::set_window_invisible(w, true);
        *HIDE.lock().unwrap() = HideKind::Invisible(None);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let pos = w.outer_position().ok().map(|p| (p.x, p.y));
        let _ = w.set_position(tauri::PhysicalPosition::new(-32000, -32000));
        let _ = w.set_ignore_cursor_events(true);
        *HIDE.lock().unwrap() = HideKind::Invisible(pos);
    }
    // Ordered in (also when it was system-hidden), but transparent/off-screen; no focus steal.
    let _ = w.show();
}

/// Tray with Show / Hide (system) / Hide (invisible) / Quit acting on the `popover` window.
pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
    let hide_sys = MenuItem::with_id(app, "hide-system", "Hide (system)", true, None::<&str>)?;
    let hide_inv = MenuItem::with_id(app, "hide-invisible", "Hide (invisible)", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide_sys, &hide_inv, &quit])?;

    let mut builder = TrayIconBuilder::new().menu(&menu).on_menu_event(|app, event| {
        let window = app.get_webview_window("popover");
        match event.id.as_ref() {
            "show" => {
                if let Some(w) = window {
                    undo_hide(&w);
                    let _ = w.show();
                    let _ = w.set_focus();
                }
                let _ = append_line(app, "mode=visible");
            }
            "hide-system" => {
                if let Some(w) = window {
                    undo_hide(&w);
                    let _ = w.hide();
                    *HIDE.lock().unwrap() = HideKind::System;
                }
                let _ = append_line(app, "mode=hidden-system");
            }
            "hide-invisible" => {
                if let Some(w) = window {
                    hide_invisible(&w);
                }
                let _ = append_line(app, "mode=hidden-invisible");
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
