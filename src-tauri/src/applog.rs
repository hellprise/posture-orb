//! Local log files under `app_log_dir()`: `app.log` and `metrics.jsonl`, one rotation each.

use std::fmt::Display;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

const LOG_MAX: u64 = 1024 * 1024;
const METRICS_MAX: u64 = 10 * 1024 * 1024;
const MESSAGE_MAX: usize = 2000;

/// Serialises writers, so that a rotation never runs twice.
static WRITE: Mutex<()> = Mutex::new(());

/// Writes `<unix_ms> <level> <message>` to `app.log`.
pub fn line(app: &AppHandle, level: &str, message: &str) {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    write(
        app,
        "app.log",
        &format!("{ms} {level} {}", clean(message)),
        LOG_MAX,
    );
}

/// Logs a failed call as a warning.
pub fn report<E: Display>(app: &AppHandle, what: &str, result: Result<(), E>) {
    if let Err(e) = result {
        line(app, "warn", &format!("{what}: {e}"));
    }
}

/// Writes one JSON object to `metrics.jsonl`.
pub fn metrics(app: &AppHandle, line: &str) {
    write(app, "metrics.jsonl", &one_line(line), METRICS_MAX);
}

/// A log that cannot be written has nowhere to report it but stderr.
fn write(app: &AppHandle, name: &str, line: &str, max: u64) {
    let result = app
        .path()
        .app_log_dir()
        .map_err(io::Error::other)
        .and_then(|dir| append(&dir.join(name), line, max));
    if let Err(e) = result {
        eprintln!("{name}: {e}");
    }
}

/// Appends `line`; a file that would grow past `max` bytes first becomes `<name>.1`.
fn append(path: &Path, line: &str, max: u64) -> io::Result<()> {
    let _guard = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let size = fs::metadata(path).map_or(0, |m| m.len());
    if size > 0 && size + line.len() as u64 + 1 > max {
        let mut old = path.as_os_str().to_owned();
        old.push(".1");
        fs::rename(path, old)?;
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(format!("{line}\n").as_bytes())
}

fn one_line(text: &str) -> String {
    text.replace(['\n', '\r'], " ")
}

/// One line of at most `MESSAGE_MAX` characters.
fn clean(message: &str) -> String {
    one_line(message).chars().take(MESSAGE_MAX).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("posture-orb-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn appends_lines_and_creates_the_folder() {
        let dir = scratch("append");
        let path = dir.join("app.log");
        append(&path, "one", 100).unwrap();
        append(&path, "two", 100).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "one\ntwo\n");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rotates_above_the_limit_and_replaces_the_old_file() {
        let dir = scratch("rotate");
        let path = dir.join("app.log");
        let old = dir.join("app.log.1");
        append(&path, "aaaa", 10).unwrap();
        append(&path, "bbbb", 10).unwrap();
        assert!(!old.exists(), "exactly at the limit stays in one file");
        append(&path, "cccc", 10).unwrap();
        assert_eq!(fs::read_to_string(&old).unwrap(), "aaaa\nbbbb\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "cccc\n");
        append(&path, "dddd", 10).unwrap();
        append(&path, "eeee", 10).unwrap();
        assert_eq!(fs::read_to_string(&old).unwrap(), "cccc\ndddd\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "eeee\n");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_message_is_one_line_of_at_most_2000_characters() {
        assert_eq!(clean("a\nb\r\nc"), "a b  c");
        assert_eq!(clean(&"é".repeat(2500)).chars().count(), 2000);
    }
}
