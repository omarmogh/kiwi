//! What's going on around Kiwiti, checked every 2 s, so he behaves:
//!
//! - Fullscreen: a game, a video, or a presentation →
//!   Kiwiti and the island step out of sight, then come back when it ends.
//! - Meetings: another app is using the microphone (a call, which is also
//!   when screens get shared) → the same, so he never pops up mid-call.
//! - Monitors: one unplugged or the resolution changed → if he's now off
//!   every screen, he goes back to his corner on one that's there.
//! - Battery: unplugged → `kiwi://battery` (true) so the page idles slower,
//!   and `on_battery()` lets background loops poll less often.
//!
//! Plain utility: reads system state only, never what's on screen.

use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

const TICK: Duration = Duration::from_secs(2);

static BATTERY: AtomicBool = AtomicBool::new(false);
/// Kiwiti stepped out for a fullscreen app (he was showing before).
static QUIET: AtomicBool = AtomicBool::new(false);

/// Running on battery right now.
pub fn on_battery() -> bool {
    BATTERY.load(Ordering::Relaxed)
}

/// Stepped out of the way of a fullscreen app.
pub fn quiet() -> bool {
    QUIET.load(Ordering::Relaxed)
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let mut screens = screens_of(&app);
        loop {
            thread::sleep(TICK);
            fullscreen(&app);
            let now = screens_of(&app);
            if now != screens {
                screens = now;
                // Give Windows a moment to settle the new layout.
                thread::sleep(Duration::from_millis(800));
                crate::keep_on_screen(&app);
            }
            let bat = win::on_battery();
            if bat != BATTERY.swap(bat, Ordering::Relaxed) {
                let _ = app.emit("kiwi://battery", bat);
            }
        }
    });
}

/// Every monitor's place and size: changes when one is plugged, unplugged or rescaled.
fn screens_of(app: &AppHandle) -> Vec<(i32, i32, u32, u32)> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
        .collect()
}

fn fullscreen(app: &AppHandle) {
    // Fullscreen alone isn't enough (a maximised editor, a fullscreen browser):
    // only a game, a slideshow, a video playing fullscreen, or a call.
    let wanted = app.try_state::<crate::AppState>().is_none_or(|s| s.settings.lock().unwrap().hide_for_video);
    let busy = wanted && (win::mic_in_use() || win::game_or_slides() || (win::fullscreen_busy() && crate::music::video_playing()));
    let Some(main) = crate::main_window(app) else { return };
    if busy && !QUIET.load(Ordering::Relaxed) {
        if !main.is_visible().unwrap_or(false) {
            return; // already out of sight: nothing to bring back later
        }
        QUIET.store(true, Ordering::Relaxed);
        let _ = main.hide();
        crate::island::place(app);
        let _ = app.emit("kiwi://quiet", true);
    } else if !busy && QUIET.swap(false, Ordering::Relaxed) {
        // Hidden on purpose meanwhile (tray, menu)? Then he stays hidden.
        let shown = app.try_state::<crate::AppState>().is_some_and(|s| s.shown.load(Ordering::SeqCst));
        if shown {
            let _ = main.show();
            crate::island::place(app);
        }
        let _ = app.emit("kiwi://quiet", false);
    }
}

#[cfg(windows)]
mod win {
    #[repr(C)]
    struct PowerStatus {
        ac: u8,
        flag: u8,
        percent: u8,
        saver: u8,
        life: u32,
        full: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(s: *mut PowerStatus) -> i32;
    }
    #[link(name = "shell32")]
    extern "system" {
        fn SHQueryUserNotificationState(state: *mut i32) -> i32;
    }

    /// Unplugged (a desktop without a battery reports "online").
    pub fn on_battery() -> bool {
        let mut s = PowerStatus { ac: 1, flag: 0, percent: 0, saver: 0, life: 0, full: 0 };
        unsafe { GetSystemPowerStatus(&mut s) != 0 && s.ac == 0 }
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(key: isize, sub: *const u16, opts: u32, sam: u32, out: *mut isize) -> i32;
        fn RegEnumKeyExW(key: isize, i: u32, name: *mut u16, len: *mut u32, r: *mut u32, c: *mut u16, cl: *mut u32, t: *mut u64) -> i32;
        fn RegQueryValueExW(key: isize, name: *const u16, r: *mut u32, ty: *mut u32, data: *mut u8, len: *mut u32) -> i32;
        fn RegCloseKey(key: isize) -> i32;
    }
    const HKCU: isize = 0x8000_0001_u32 as i32 as isize;
    const KEY_READ: u32 = 0x20019;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    /// Some other app has the microphone open right now. Windows keeps, per app,
    /// when it last started and stopped using it; "stopped" is 0 while in use.
    pub fn mic_in_use() -> bool {
        in_use(HKCU, r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone", 0)
    }

    fn in_use(root: isize, path: &str, depth: u8) -> bool {
        let mut key = 0isize;
        if unsafe { RegOpenKeyExW(root, wide(path).as_ptr(), 0, KEY_READ, &mut key) } != 0 {
            return false;
        }
        let mut found = false;
        let mut i = 0;
        loop {
            let mut name = [0u16; 512];
            let mut len = name.len() as u32;
            let r = unsafe { RegEnumKeyExW(key, i, name.as_mut_ptr(), &mut len, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) };
            if r != 0 {
                break;
            }
            i += 1;
            let sub = String::from_utf16_lossy(&name[..len as usize]);
            if sub.to_lowercase().contains("kiwi") {
                continue; // his own voice features don't count
            }
            if sub == "NonPackaged" && depth == 0 {
                found = in_use(key, &sub, 1);
            } else {
                let mut k = 0isize;
                if unsafe { RegOpenKeyExW(key, wide(&sub).as_ptr(), 0, KEY_READ, &mut k) } == 0 {
                    let q = |n: &str| {
                        let mut v = 0u64;
                        let mut l = 8u32;
                        let ok = unsafe { RegQueryValueExW(k, wide(n).as_ptr(), std::ptr::null_mut(), std::ptr::null_mut(), &mut v as *mut u64 as *mut u8, &mut l) } == 0;
                        ok.then_some(v)
                    };
                    found = matches!((q("LastUsedTimeStart"), q("LastUsedTimeStop")), (Some(a), Some(0)) if a > 0);
                    unsafe { RegCloseKey(k) };
                }
            }
            if found {
                break;
            }
        }
        unsafe { RegCloseKey(key) };
        found
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowRect(h: isize, r: *mut [i32; 4]) -> i32;
        fn MonitorFromWindow(h: isize, flags: u32) -> isize;
        fn GetMonitorInfoW(m: isize, info: *mut MonitorInfo) -> i32;
        fn GetClassNameW(h: isize, buf: *mut u16, n: i32) -> i32;
        fn GetWindowThreadProcessId(h: isize, pid: *mut u32) -> u32;
    }
    #[repr(C)]
    struct MonitorInfo {
        size: u32,
        monitor: [i32; 4],
        work: [i32; 4],
        flags: u32,
    }

    /// A Direct3D game or presentation mode.
    pub fn game_or_slides() -> bool {
        // QUNS_RUNNING_D3D_FULL_SCREEN = 3, QUNS_PRESENTATION_MODE = 4.
        let mut st = 0;
        unsafe { SHQueryUserNotificationState(&mut st) == 0 && (3..=4).contains(&st) }
    }

    /// A window really fills the screen. Not Windows'
    /// "busy" flag alone: Do Not Disturb and Focus sessions set that too, and
    /// he shouldn't vanish just because you're focusing.
    pub fn fullscreen_busy() -> bool {
        unsafe {
            let h = GetForegroundWindow();
            if h == 0 {
                return false;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            if pid == std::process::id() {
                return false;
            }
            let mut cls = [0u16; 64];
            let n = GetClassNameW(h, cls.as_mut_ptr(), 64).max(0) as usize;
            let cls = String::from_utf16_lossy(&cls[..n]);
            if matches!(cls.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Windows.UI.Core.CoreWindow") {
                return false; // the desktop, taskbar, Start or lock screen
            }
            let mut r = [0i32; 4];
            let mut mi = MonitorInfo { size: std::mem::size_of::<MonitorInfo>() as u32, monitor: [0; 4], work: [0; 4], flags: 0 };
            GetWindowRect(h, &mut r) != 0
                && GetMonitorInfoW(MonitorFromWindow(h, 2), &mut mi) != 0
                && r[0] <= mi.monitor[0]
                && r[1] <= mi.monitor[1]
                && r[2] >= mi.monitor[2]
                && r[3] >= mi.monitor[3]
        }
    }
}

#[cfg(not(windows))]
mod win {
    pub fn on_battery() -> bool {
        false
    }
    pub fn fullscreen_busy() -> bool {
        false
    }
    pub fn game_or_slides() -> bool {
        false
    }
    pub fn mic_in_use() -> bool {
        false
    }
}
