//! The tray icon and its menu.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_opener::OpenerExt;

use crate::geometry::Rect;
use crate::{applog, windows::popover};

pub const TRAY_ID: &str = "tray";
const ICON_SIZE: u32 = if cfg!(target_os = "macos") { 36 } else { 32 };
/// macOS draws the image 22 pt high: 44 px keep the 36 px ring at 2 px per point.
const CANVAS_SIZE: u32 = if cfg!(target_os = "macos") { 44 } else { 32 };
/// How long the page gets to save its state after `Quit`.
const QUIT_TIMEOUT: Duration = Duration::from_secs(2);
const PAUSE: &str = "Pause monitoring";
const RESUME: &str = "Resume monitoring";

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrayStatus {
    Good,
    Mild,
    Severe,
    Idle,
}

impl TrayStatus {
    fn colour(self) -> [u8; 3] {
        match self {
            TrayStatus::Good => [0x10, 0xB9, 0x81],
            TrayStatus::Mild => [0xF5, 0x9E, 0x0B],
            TrayStatus::Severe => [0xEF, 0x44, 0x44],
            TrayStatus::Idle => [0x6B, 0x74, 0x82],
        }
    }

    fn icon(self) -> Image<'static> {
        let ring = ring_rgba(ICON_SIZE, self.colour());
        let pixels = pad_rgba(&ring, ICON_SIZE, CANVAS_SIZE);
        Image::new_owned(pixels, CANVAS_SIZE, CANVAS_SIZE)
    }
}

/// `app://command` payload.
#[derive(Clone, Copy, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum AppCommand {
    TogglePause,
    ToggleDiagnostics,
    Quit,
}

#[derive(Clone, Copy)]
struct Shown {
    status: TrayStatus,
    paused: bool,
    diagnostics: bool,
}

#[derive(Clone)]
struct Handles {
    icon: TrayIcon,
    pause: MenuItem<Wry>,
    diagnostics: CheckMenuItem<Wry>,
}

/// Touched on the main thread only; the lock is never held across a tray or menu call.
struct Tray {
    handles: Handles,
    shown: Mutex<Shown>,
}

/// RGBA pixels of a `size`×`size` status ring: diameter 13/18 of the height, stroke 1.5/18.
pub fn ring_rgba(size: u32, colour: [u8; 3]) -> Vec<u8> {
    let unit = f64::from(size) / 18.0;
    let (outer, inner) = (6.5 * unit, 5.0 * unit);
    let centre = f64::from(size) / 2.0;
    let mut pixels = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        for x in 0..size {
            let d = (f64::from(x) + 0.5 - centre).hypot(f64::from(y) + 0.5 - centre);
            // Coverage falls off over one pixel at each edge.
            let cover = (outer - d + 0.5).clamp(0.0, 1.0) * (d - inner + 0.5).clamp(0.0, 1.0);
            pixels.extend_from_slice(&colour);
            pixels.push((cover * 255.0).round() as u8);
        }
    }
    pixels
}

/// `pixels` (`size`×`size` RGBA) in the middle of a transparent `canvas`×`canvas` image.
fn pad_rgba(pixels: &[u8], size: u32, canvas: u32) -> Vec<u8> {
    let (row, wide) = (size as usize * 4, canvas as usize * 4);
    let margin = (canvas - size) as usize / 2;
    let mut padded = vec![0; wide * canvas as usize];
    for (y, line) in pixels.chunks_exact(row).enumerate() {
        let start = (y + margin) * wide + margin * 4;
        padded[start..start + row].copy_from_slice(line);
    }
    padded
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "pause", PAUSE, true, None::<&str>)?;
    let diagnostics = CheckMenuItem::with_id(
        app,
        "diagnostics",
        "Record diagnostics",
        true,
        false,
        None::<&str>,
    )?;
    let logs = MenuItem::with_id(app, "logs", "Show logs", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &pause,
            &PredefinedMenuItem::separator(app)?,
            &diagnostics,
            &logs,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let shown = Shown {
        status: TrayStatus::Idle,
        paused: false,
        diagnostics: false,
    };
    let icon = TrayIconBuilder::with_id(TRAY_ID)
        .icon(shown.status.icon())
        .tooltip("PostureOrb")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, event.id.as_ref()))
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state,
                rect,
                ..
            } = event
            {
                let app = icon.app_handle();
                match button_state {
                    MouseButtonState::Down => popover::press(app),
                    MouseButtonState::Up => popover::toggle(app, physical(rect)),
                }
            }
        })
        .build(app)?;

    app.manage(Tray {
        handles: Handles {
            icon,
            pause,
            diagnostics,
        },
        shown: Mutex::new(shown),
    });
    Ok(())
}

/// A tray rectangle as physical px; Tauri reports it physical already.
pub fn physical(rect: tauri::Rect) -> Rect {
    let position = rect.position.to_physical::<f64>(1.0);
    let size = rect.size.to_physical::<f64>(1.0);
    Rect {
        x: position.x,
        y: position.y,
        w: size.width,
        h: size.height,
    }
}

/// Applies what differs from the last call.
pub fn update(app: &AppHandle, status: TrayStatus, paused: bool, diagnostics: bool) {
    let handle = app.clone();
    let result = app.run_on_main_thread(move || {
        let Some(tray) = handle.try_state::<Tray>() else {
            return;
        };
        let last = {
            let mut shown = tray.shown.lock().unwrap_or_else(|e| e.into_inner());
            std::mem::replace(
                &mut *shown,
                Shown {
                    status,
                    paused,
                    diagnostics,
                },
            )
        };
        let Handles {
            icon,
            pause,
            diagnostics: check,
        } = tray.handles.clone();
        if last.status != status {
            applog::report(&handle, "tray icon", icon.set_icon(Some(status.icon())));
        }
        if last.paused != paused {
            let text = if paused { RESUME } else { PAUSE };
            applog::report(&handle, "tray pause item", pause.set_text(text));
        }
        if last.diagnostics != diagnostics {
            applog::report(&handle, "tray check item", check.set_checked(diagnostics));
        }
    });
    applog::report(app, "tray update", result);
}

fn send(app: &AppHandle, command: AppCommand) {
    applog::report(app, "app://command", app.emit("app://command", command));
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => popover::show(app),
        "pause" => send(app, AppCommand::TogglePause),
        "diagnostics" => {
            // The click has already flipped the check mark; only `set_tray` may change it.
            if let Some(tray) = app.try_state::<Tray>() {
                let on = tray
                    .shown
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .diagnostics;
                applog::report(
                    app,
                    "tray check item",
                    tray.handles.diagnostics.set_checked(on),
                );
            }
            send(app, AppCommand::ToggleDiagnostics);
        }
        "logs" => show_logs(app),
        "quit" => quit(app),
        _ => {}
    }
}

fn show_logs(app: &AppHandle) {
    let result = app
        .path()
        .app_log_dir()
        .map_err(|e| e.to_string())
        .and_then(|dir| {
            app.opener()
                .open_path(dir.to_string_lossy(), None::<&str>)
                .map_err(|e| e.to_string())
        });
    if let Err(e) = result {
        applog::line(app, "warn", &format!("show logs: {e}"));
    }
}

/// Asks the page to quit and exits anyway if it does not.
fn quit(app: &AppHandle) {
    applog::line(app, "info", "quit from the tray");
    send(app, AppCommand::Quit);
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(QUIT_TIMEOUT);
        app.exit(0);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_pixels() {
        let colour = [0x10, 0xB9, 0x81];
        let px = ring_rgba(36, colour);
        assert_eq!(px.len(), 36 * 36 * 4);
        let at = |x: usize, y: usize| &px[(y * 36 + x) * 4..(y * 36 + x) * 4 + 4];
        for (x, y) in [(18, 18), (0, 0), (35, 0), (0, 35), (35, 35)] {
            assert_eq!(at(x, y)[3], 0, "({x},{y})");
        }
        // Outer radius 13, inner 10: the middle of the stroke is 11.5 left of the centre.
        assert_eq!(at(6, 18), [0x10, 0xB9, 0x81, 255]);
        assert!(px.chunks(4).any(|p| p[3] > 0 && p[3] < 255));
    }

    #[test]
    fn padding_centres_the_image_on_a_transparent_canvas() {
        let padded = pad_rgba(&[255; 2 * 2 * 4], 2, 4);
        assert_eq!(padded.len(), 4 * 4 * 4);
        for (i, pixel) in padded.chunks(4).enumerate() {
            let inside = (1..3).contains(&(i % 4)) && (1..3).contains(&(i / 4));
            assert_eq!(pixel, [if inside { 255 } else { 0 }; 4], "pixel {i}");
        }
    }

    #[test]
    fn the_menu_bar_icon_keeps_the_ring_size() {
        let colour = [0x10, 0xB9, 0x81];
        let padded = pad_rgba(&ring_rgba(36, colour), 36, 44);
        assert_eq!(padded.len(), 44 * 44 * 4);
        // Four transparent pixels on every side, then the ring of the 36 px image.
        let at = |x: usize, y: usize| &padded[(y * 44 + x) * 4..(y * 44 + x) * 4 + 4];
        assert_eq!(at(10, 22), [0x10, 0xB9, 0x81, 255]);
        assert_eq!(at(3, 22)[3], 0);
        assert_eq!(at(22, 22)[3], 0);
    }
}
