//! Two keys Kiwiti listens for without owning them:
//! - Print Screen, when Windows' own snipping has the key ("Use the Print
//!   screen key to open screen capture"): Windows opens its overlay as usual
//!   and Kiwiti shows his snip bar for the result, so it just works either way.
//! - Ctrl+V for a few seconds after you click him (his window never takes the
//!   keyboard): whatever you copied lands on him, as if dropped.
//!
//! Only those two keys are looked at; nothing is recorded.

use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        OnceLock,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();
/// Windows' snipping owns Print Screen, and Kiwiti's snip key is Print Screen.
static FOLLOW_PRTSC: AtomicBool = AtomicBool::new(false);
/// Ctrl+V goes to Kiwiti until this time (ms since 1970).
static PASTE_UNTIL: AtomicU64 = AtomicU64::new(0);
/// How long after a click on him Ctrl+V is his.
const PASTE_FOR: u64 = 8_000;

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// You clicked Kiwiti: the next Ctrl+V (within a few seconds) is for him.
#[tauri::command]
pub fn paste_arm() {
    PASTE_UNTIL.store(now_ms() + PASTE_FOR, Ordering::SeqCst);
}

/// Re-reads who owns Print Screen (Settings can change it, or Windows itself).
pub fn refresh(app: &AppHandle) {
    let mine = app.state::<crate::AppState>().settings.lock().unwrap().snip_hotkey == "PrintScreen";
    FOLLOW_PRTSC.store(mine && crate::windows_owns_prtsc(), Ordering::SeqCst);
}

#[cfg(windows)]
pub fn start(app: &AppHandle) {
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        fn SetWindowsHookExW(id: i32, proc_: unsafe extern "system" fn(i32, usize, isize) -> isize, module: *mut c_void, thread: u32) -> *mut c_void;
        fn CallNextHookEx(hook: *mut c_void, code: i32, wp: usize, lp: isize) -> isize;
        fn GetMessageW(msg: *mut [u64; 8], hwnd: *mut c_void, min: u32, max: u32) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(name: *const u16) -> *mut c_void;
    }

    unsafe extern "system" fn hook(code: i32, wp: usize, lp: isize) -> isize {
        // WM_KEYDOWN or WM_SYSKEYDOWN; the key code is the first field.
        if code == 0 && (wp == 0x100 || wp == 0x104) {
            let vk = unsafe { *(lp as *const u32) };
            if vk == 0x2C && FOLLOW_PRTSC.load(Ordering::SeqCst) {
                if let Some(a) = APP.get() {
                    crate::snip::follow(a);
                }
            } else if vk == 0x56 && crate::sys::ctrl_down() && now_ms() < PASTE_UNTIL.load(Ordering::SeqCst) {
                PASTE_UNTIL.store(0, Ordering::SeqCst);
                if let Some(a) = APP.get() {
                    let _ = a.emit_to("main", "kiwi://paste", ());
                }
                return 1; // his, not the app behind him
            }
        }
        unsafe { CallNextHookEx(std::ptr::null_mut(), code, wp, lp) }
    }

    let _ = APP.set(app.clone());
    refresh(app);
    let a = app.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(20));
        refresh(&a);
    });
    thread::spawn(|| unsafe {
        // WH_KEYBOARD_LL; the hook runs on this thread's message loop.
        if SetWindowsHookExW(13, hook, GetModuleHandleW(std::ptr::null()), 0).is_null() {
            eprintln!("keys: couldn't listen for Print Screen and paste");
            return;
        }
        let mut msg = [0u64; 8];
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
    });
}

#[cfg(not(windows))]
pub fn start(_: &AppHandle) {}
