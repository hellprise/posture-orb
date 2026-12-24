//! Whether another app records from the microphone: the popover pauses monitoring during calls.

use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::applog;

const POLL: Duration = Duration::from_secs(3);
/// 12 hours in FILETIME units of 100 ns. A longer "recording" is a leftover of a killed app.
const LONGEST_CALL: u64 = 12 * 60 * 60 * 10_000_000;

#[derive(Clone, Serialize)]
struct MicInUse {
    busy: bool,
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let mut logged = false;
        loop {
            thread::sleep(POLL);
            // A failed read counts as "not in use"; the next poll tries again.
            let (busy, failure) = settle(platform::busy(), &mut logged);
            if let Some(e) = failure {
                applog::line(&app, "warn", &format!("microphone state: {e}"));
            }
            if let Err(e) = app.emit("native://mic-in-use", MicInUse { busy }) {
                applog::line(&app, "warn", &format!("native://mic-in-use: {e}"));
            }
        }
    });
}

/// The state to emit and the error to log: the first one of each outage.
fn settle(read: Result<bool, String>, logged: &mut bool) -> (bool, Option<String>) {
    match read {
        Ok(busy) => {
            *logged = false;
            (busy, None)
        }
        Err(e) => (false, (!std::mem::replace(logged, true)).then_some(e)),
    }
}

/// `read` of `listed` processes: some may have ended meanwhile, but not all of them.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn readable(
    listed: usize,
    read: Vec<(i32, String, bool)>,
) -> Result<Vec<(i32, String, bool)>, String> {
    if listed > 0 && read.is_empty() {
        Err(format!("none of {listed} audio processes can be read"))
    } else {
        Ok(read)
    }
}

/// Of `(pid, bundle id, recording)`: does anyone else record?
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn mac_busy(processes: &[(i32, String, bool)], own_pid: i32) -> bool {
    // CoreSpeech listens for "Hey Siri" all the time.
    processes.iter().any(|(pid, bundle, recording)| {
        *recording && *pid != own_pid && bundle != "com.apple.CoreSpeech"
    })
}

/// Of `(key name, LastUsedTimeStart, LastUsedTimeStop)`: a stop time of 0 means the app is still
/// recording, unless it started over `LONGEST_CALL` before `now`. Times are FILETIME.
#[cfg_attr(not(windows), allow(dead_code))]
fn win_busy(entries: &[(String, Option<u64>, Option<u64>)], now: u64) -> bool {
    entries.iter().any(|(name, start, stop)| {
        *stop == Some(0)
            && start.is_none_or(|start| now.saturating_sub(start) <= LONGEST_CALL)
            && !name.to_ascii_lowercase().ends_with("posture-orb.exe")
    })
}

/// `time` as FILETIME: 100 ns since 1601-01-01 UTC.
#[cfg_attr(not(windows), allow(dead_code))]
fn filetime(time: SystemTime) -> u64 {
    const UNIX_EPOCH_SINCE_1601: Duration = Duration::from_secs(11_644_473_600);
    let since_1970 = time.duration_since(UNIX_EPOCH).unwrap_or_default();
    ((UNIX_EPOCH_SINCE_1601 + since_1970).as_nanos() / 100) as u64
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::{self, NonNull};

    use objc2::rc::{Retained, autoreleasepool};
    use objc2_core_audio::{
        AudioObjectGetPropertyData, AudioObjectGetPropertyDataSize, AudioObjectID,
        AudioObjectPropertyAddress, AudioObjectPropertySelector,
        kAudioHardwarePropertyProcessObjectList, kAudioObjectPropertyElementMain,
        kAudioObjectPropertyScopeGlobal, kAudioObjectSystemObject, kAudioProcessPropertyBundleID,
        kAudioProcessPropertyIsRunningInput, kAudioProcessPropertyPID,
    };
    use objc2_foundation::NSString;

    const SYSTEM: AudioObjectID = kAudioObjectSystemObject as AudioObjectID;

    pub fn busy() -> Result<bool, String> {
        Ok(super::mac_busy(&processes()?, std::process::id() as i32))
    }

    /// `(pid, bundle id, recording)` of every process known to CoreAudio.
    pub fn processes() -> Result<Vec<(i32, String, bool)>, String> {
        // The polling thread has no pool of its own.
        autoreleasepool(|_| read_processes())
    }

    fn read_processes() -> Result<Vec<(i32, String, bool)>, String> {
        let address = address(kAudioHardwarePropertyProcessObjectList);
        let mut size = 0u32;
        // SAFETY: the address and the size outlive the call, there is no qualifier.
        let status = unsafe {
            AudioObjectGetPropertyDataSize(
                SYSTEM,
                NonNull::from(&address),
                0,
                ptr::null(),
                NonNull::from(&mut size),
            )
        };
        check(status)?;
        let mut objects = vec![0 as AudioObjectID; size as usize / size_of::<AudioObjectID>()];
        // SAFETY: `objects` holds `size` bytes.
        unsafe { get(SYSTEM, address.mSelector, objects.as_mut_ptr(), &mut size) }?;
        objects.truncate(size as usize / size_of::<AudioObjectID>());
        // A process may be gone by now: it is skipped.
        let read = objects.iter().copied().filter_map(process).collect();
        super::readable(objects.len(), read)
    }

    fn process(object: AudioObjectID) -> Option<(i32, String, bool)> {
        let pid: i32 = value(object, kAudioProcessPropertyPID, 0)?;
        let input: u32 = value(object, kAudioProcessPropertyIsRunningInput, 0)?;
        Some((pid, bundle_id(object), input != 0))
    }

    /// Empty for a process without a bundle.
    fn bundle_id(object: AudioObjectID) -> String {
        let string: *mut NSString = value(object, kAudioProcessPropertyBundleID, ptr::null_mut())
            .unwrap_or(ptr::null_mut());
        // SAFETY: the property is a CFString, toll-free bridged to NSString, that the caller
        // releases: `Retained` takes that reference over.
        unsafe { Retained::from_raw(string) }.map_or_else(String::new, |s| s.to_string())
    }

    /// One fixed-size property; `T` is the type that CoreAudio documents for it.
    fn value<T>(
        object: AudioObjectID,
        selector: AudioObjectPropertySelector,
        mut out: T,
    ) -> Option<T> {
        let mut size = size_of::<T>() as u32;
        // SAFETY: `out` holds `size` bytes.
        unsafe { get(object, selector, &mut out, &mut size) }.ok()?;
        Some(out)
    }

    /// # Safety
    /// `out` must be valid for writes of `*size` bytes.
    unsafe fn get<T>(
        object: AudioObjectID,
        selector: AudioObjectPropertySelector,
        out: *mut T,
        size: &mut u32,
    ) -> Result<(), String> {
        let address = address(selector);
        let out = NonNull::new(out.cast::<c_void>()).ok_or("null buffer")?;
        // SAFETY: the caller vouches for `out`, the rest outlives the call.
        let status = unsafe {
            AudioObjectGetPropertyData(
                object,
                NonNull::from(&address),
                0,
                ptr::null(),
                NonNull::from(size),
                out,
            )
        };
        check(status)
    }

    fn address(selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress {
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain,
        }
    }

    fn check(status: i32) -> Result<(), String> {
        if status == 0 {
            Ok(())
        } else {
            Err(format!("CoreAudio status {status}"))
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::time::SystemTime;

    use windows_registry::{CURRENT_USER, Key, Result};

    const STORE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
    /// The sub-key that holds the desktop apps.
    const NON_PACKAGED: &str = "NonPackaged";
    /// `HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)`: no desktop app has asked for the microphone yet.
    const NOT_FOUND: i32 = 0x8007_0002_u32 as i32;

    pub fn busy() -> std::result::Result<bool, String> {
        entries()
            .map(|entries| super::win_busy(&entries, super::filetime(SystemTime::now())))
            .map_err(|e| e.to_string())
    }

    /// `(key name, LastUsedTimeStart, LastUsedTimeStop)` of every app in the consent store.
    pub fn entries() -> Result<Vec<(String, Option<u64>, Option<u64>)>> {
        let store = CURRENT_USER.open(STORE)?;
        let mut entries = Vec::new();
        collect(&store, &mut entries)?;
        match store.open(NON_PACKAGED) {
            Ok(desktop) => collect(&desktop, &mut entries)?,
            Err(e) if e.code().0 == NOT_FOUND => {}
            Err(e) => return Err(e),
        }
        Ok(entries)
    }

    fn collect(key: &Key, entries: &mut Vec<(String, Option<u64>, Option<u64>)>) -> Result<()> {
        for name in key.keys()? {
            if name == NON_PACKAGED {
                continue;
            }
            // A key that is gone or has no stop time is not recording.
            let app = key.open(&name);
            let value = |value: &str| app.as_ref().ok().and_then(|app| app.get_u64(value).ok());
            let (start, stop) = (value("LastUsedTimeStart"), value("LastUsedTimeStop"));
            entries.push((name, start, stop));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(pid: i32, bundle: &str, recording: bool) -> (i32, String, bool) {
        (pid, bundle.to_string(), recording)
    }

    #[test]
    fn mac_is_free_when_nobody_else_records() {
        assert!(!mac_busy(&[], 1));
        assert!(!mac_busy(&[process(2, "us.zoom.xos", false)], 1));
        assert!(!mac_busy(&[process(1, "com.example.self", true)], 1));
        assert!(!mac_busy(&[process(2, "com.apple.CoreSpeech", true)], 1));
    }

    #[test]
    fn mac_is_busy_when_any_other_process_records() {
        let processes = [
            process(2, "com.apple.CoreSpeech", true),
            process(3, "us.zoom.xos", true),
        ];
        assert!(mac_busy(&processes, 1));
        assert!(mac_busy(&[process(2, "", true)], 1));
    }

    const NOW: u64 = 134_000_000_000_000_000;
    const MINUTE: u64 = 60 * 10_000_000;

    fn entry(name: &str, stop: Option<u64>) -> (String, Option<u64>, Option<u64>) {
        (name.to_string(), Some(NOW - MINUTE), stop)
    }

    fn recording_since(start: Option<u64>) -> [(String, Option<u64>, Option<u64>); 1] {
        [("Zoom".to_string(), start, Some(0))]
    }

    #[test]
    fn windows_is_busy_while_a_stop_time_is_zero() {
        assert!(!win_busy(&[], NOW));
        assert!(!win_busy(&[entry("Zoom", Some(133_000_000))], NOW));
        assert!(!win_busy(&[entry("Zoom", None)], NOW));
        let entries = [entry("Zoom", Some(5)), entry("Teams", Some(0))];
        assert!(win_busy(&entries, NOW));
    }

    #[test]
    fn windows_ignores_a_recording_that_started_over_12_hours_ago() {
        let ago = |minutes: u64| recording_since(Some(NOW - minutes * MINUTE));
        assert!(win_busy(&ago(11 * 60 + 59), NOW));
        assert!(win_busy(&ago(12 * 60), NOW));
        assert!(!win_busy(&ago(12 * 60 + 1), NOW));
    }

    #[test]
    fn windows_counts_a_missing_or_future_start_as_recording() {
        assert!(win_busy(&recording_since(None), NOW));
        assert!(win_busy(&recording_since(Some(NOW + 60 * MINUTE)), NOW));
    }

    #[test]
    fn filetime_counts_from_1601() {
        assert_eq!(filetime(UNIX_EPOCH), 116_444_736_000_000_000);
        let later = UNIX_EPOCH + Duration::from_secs(1);
        assert_eq!(filetime(later), 116_444_736_010_000_000);
    }

    #[test]
    fn windows_ignores_our_own_recording() {
        let own = r"C:#Program Files#PostureOrb#Posture-Orb.EXE";
        assert!(!win_busy(&[entry(own, Some(0))], NOW));
        let entries = [entry(own, Some(0)), entry("Teams", Some(0))];
        assert!(win_busy(&entries, NOW));
    }

    #[test]
    fn a_failure_is_reported_once_per_outage() {
        let mut logged = false;
        let failed = || Err("boom".to_string());
        assert_eq!(settle(failed(), &mut logged), (false, Some("boom".into())));
        assert_eq!(settle(failed(), &mut logged), (false, None));
        assert_eq!(settle(Ok(true), &mut logged), (true, None));
        assert_eq!(settle(failed(), &mut logged), (false, Some("boom".into())));
    }

    #[test]
    fn mac_fails_when_no_listed_process_can_be_read() {
        assert_eq!(readable(0, vec![]), Ok(vec![]));
        assert!(readable(2, vec![]).is_err());
        let one = vec![process(2, "", false)];
        assert_eq!(readable(2, one.clone()), Ok(one));
    }

    #[test]
    #[ignore = "reads the real microphone state of this machine"]
    fn prints_the_real_state() {
        #[cfg(target_os = "macos")]
        let read = platform::processes();
        #[cfg(windows)]
        let read = platform::entries();
        println!("{read:#?}");
        println!("busy: {:?}", platform::busy());
    }
}
