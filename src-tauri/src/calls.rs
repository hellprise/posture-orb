//! Whether another app records from the microphone: the popover pauses monitoring during calls.

use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::applog;

const POLL: Duration = Duration::from_secs(3);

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
            let busy = platform::busy().unwrap_or_else(|e| {
                if !logged {
                    logged = true;
                    applog::line(&app, "warn", &format!("microphone state: {e}"));
                }
                false
            });
            if let Err(e) = app.emit("native://mic-in-use", MicInUse { busy }) {
                applog::line(&app, "warn", &format!("native://mic-in-use: {e}"));
            }
        }
    });
}

/// Of `(pid, bundle id, recording)`: does anyone else record?
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn mac_busy(processes: &[(i32, String, bool)], own_pid: i32) -> bool {
    // CoreSpeech listens for "Hey Siri" all the time.
    processes.iter().any(|(pid, bundle, recording)| {
        *recording && *pid != own_pid && bundle != "com.apple.CoreSpeech"
    })
}

/// Of `(key name, LastUsedTimeStop)`: a stop time of 0 means the app is still recording.
#[cfg_attr(not(windows), allow(dead_code))]
fn win_busy(entries: &[(String, Option<u64>)]) -> bool {
    entries.iter().any(|(name, stop)| {
        *stop == Some(0) && !name.to_ascii_lowercase().ends_with("posture-orb.exe")
    })
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::{self, NonNull};

    use objc2::rc::Retained;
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
        Ok(objects.into_iter().filter_map(process).collect())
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
    use windows_registry::{CURRENT_USER, Key, Result};

    const STORE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
    /// The sub-key that holds the desktop apps.
    const NON_PACKAGED: &str = "NonPackaged";
    /// `HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)`: no desktop app has asked for the microphone yet.
    const NOT_FOUND: i32 = 0x8007_0002_u32 as i32;

    pub fn busy() -> std::result::Result<bool, String> {
        entries()
            .map(|entries| super::win_busy(&entries))
            .map_err(|e| e.to_string())
    }

    /// `(key name, LastUsedTimeStop)` of every app in the consent store.
    pub fn entries() -> Result<Vec<(String, Option<u64>)>> {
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

    fn collect(key: &Key, entries: &mut Vec<(String, Option<u64>)>) -> Result<()> {
        for name in key.keys()? {
            if name == NON_PACKAGED {
                continue;
            }
            // A key that is gone or has no such value is not recording.
            let stop = key
                .open(&name)
                .and_then(|app| app.get_u64("LastUsedTimeStop"));
            entries.push((name, stop.ok()));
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

    fn entry(name: &str, stop: Option<u64>) -> (String, Option<u64>) {
        (name.to_string(), stop)
    }

    #[test]
    fn windows_is_busy_while_a_stop_time_is_zero() {
        assert!(!win_busy(&[]));
        assert!(!win_busy(&[entry("Zoom", Some(133_000_000))]));
        assert!(!win_busy(&[entry("Zoom", None)]));
        assert!(win_busy(&[entry("Zoom", Some(5)), entry("Teams", Some(0))]));
    }

    #[test]
    fn windows_ignores_our_own_recording() {
        let own = r"C:#Program Files#PostureOrb#Posture-Orb.EXE";
        assert!(!win_busy(&[entry(own, Some(0))]));
        assert!(win_busy(&[entry(own, Some(0)), entry("Teams", Some(0))]));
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
