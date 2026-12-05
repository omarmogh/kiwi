//! Desk helpers for the toolbox: the list of open windows (Spaces, Stickies),
//! snapping a window to a part of its screen, clipboard history with a paste
//! stack (Clip), the colour under a point (Scope's eyedropper), and
//! "selection to Cards".
//!
//! Nothing here runs in the background unless you ask: the clipboard is
//! watched only while Clip's history is switched on (one cheap counter check
//! twice a second), and the paste-stack shortcut exists only while the stack
//! has something in it.

use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

#[derive(Clone, Serialize)]
pub struct Win {
    pub id: i64,
    pub title: String,
    pub exe: String,
}

/// Where a window can go, as fractions of the screen's work area: x, y, w, h.
fn zone(name: &str) -> Option<(f64, f64, f64, f64)> {
    let t = 1.0 / 3.0;
    Some(match name {
        "left" => (0.0, 0.0, 0.5, 1.0),
        "right" => (0.5, 0.0, 0.5, 1.0),
        "top" => (0.0, 0.0, 1.0, 0.5),
        "bottom" => (0.0, 0.5, 1.0, 0.5),
        "left3" => (0.0, 0.0, t, 1.0),
        "mid3" => (t, 0.0, t, 1.0),
        "right3" => (2.0 * t, 0.0, t, 1.0),
        "left23" => (0.0, 0.0, 2.0 * t, 1.0),
        "right23" => (t, 0.0, 2.0 * t, 1.0),
        "left60" => (0.0, 0.0, 0.6, 1.0),
        "right40" => (0.6, 0.0, 0.4, 1.0),
        "tl" => (0.0, 0.0, 0.5, 0.5),
        "tr" => (0.5, 0.0, 0.5, 0.5),
        "bl" => (0.0, 0.5, 0.5, 0.5),
        "br" => (0.5, 0.5, 0.5, 0.5),
        "center" => (0.15, 0.08, 0.7, 0.84),
        "full" => (0.0, 0.0, 1.0, 1.0),
        _ => return None,
    })
}

// ---------------------------------------------------------------- windows

#[tauri::command]
pub async fn desk_windows() -> Vec<Win> {
    imp::windows()
}

/// Moves a window (from `desk_windows`) into a zone of the screen it's on.
#[tauri::command]
pub async fn desk_snap(id: i64, zone: String) -> Result<(), String> {
    let z = self::zone(&zone).ok_or("Unknown zone")?;
    imp::snap(id as isize, z)
}

// ---------------------------------------------------------------- eyedropper

/// "#rrggbb" of the screen pixel at physical (x, y).
#[tauri::command]
pub async fn screen_pixel(x: i32, y: i32) -> Option<String> {
    imp::pixel(x, y).map(|(r, g, b)| format!("#{r:02x}{g:02x}{b:02x}"))
}

// ---------------------------------------------------------------- clipboard

const HISTORY: usize = 30;
static WATCH: AtomicBool = AtomicBool::new(false);
static RUNNING: AtomicBool = AtomicBool::new(false);
/// Kept in memory only: copied passwords never reach the disk.
static CLIPS: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
static STACK: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
static STACK_KEY: Mutex<Option<Shortcut>> = Mutex::new(None);
const STACK_HOTKEY: &str = "Ctrl+Alt+V";

#[derive(Serialize, Clone)]
pub struct ClipState {
    on: bool,
    history: Vec<String>,
    stack: Vec<String>,
    key: &'static str,
}

fn state() -> ClipState {
    ClipState {
        on: WATCH.load(Ordering::SeqCst),
        history: CLIPS.lock().unwrap().iter().cloned().collect(),
        stack: STACK.lock().unwrap().iter().cloned().collect(),
        key: STACK_HOTKEY,
    }
}

fn changed(app: &AppHandle) {
    let _ = app.emit("clip://state", state());
}

fn remember(text: String) {
    if text.trim().is_empty() || text.len() > 100_000 {
        return;
    }
    let mut h = CLIPS.lock().unwrap();
    h.retain(|t| *t != text);
    h.push_front(text);
    h.truncate(HISTORY);
}

#[tauri::command]
pub fn clip_state() -> ClipState {
    state()
}

/// History on or off. Off also forgets it.
#[tauri::command]
pub fn clip_watch(app: AppHandle, on: bool) {
    WATCH.store(on, Ordering::SeqCst);
    if !on {
        CLIPS.lock().unwrap().clear();
    } else if !RUNNING.swap(true, Ordering::SeqCst) {
        let a = app.clone();
        thread::spawn(move || {
            let mut seq = imp::clip_seq();
            while WATCH.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(500));
                let now = imp::clip_seq();
                if now == seq {
                    continue;
                }
                seq = now;
                // Password managers mark their copies as private.
                if imp::clip_private() {
                    continue;
                }
                if let Some(t) = imp::clip_get() {
                    remember(t);
                    changed(&a);
                }
            }
            RUNNING.store(false, Ordering::SeqCst);
        });
    }
    changed(&app);
}

#[tauri::command]
pub fn clip_forget(app: AppHandle, text: Option<String>) {
    match text {
        Some(t) => CLIPS.lock().unwrap().retain(|x| *x != t),
        None => CLIPS.lock().unwrap().clear(),
    }
    changed(&app);
}

/// The text on the clipboard now.
#[tauri::command]
pub async fn clip_read() -> Option<String> {
    imp::clip_get()
}

#[tauri::command]
pub async fn clip_copy(text: String) -> Result<(), String> {
    imp::clip_set(&text)
}

/// The paste stack: each press of Ctrl+Alt+V pastes the next item.
#[tauri::command]
pub fn clip_stack(app: AppHandle, items: Vec<String>) -> Result<(), String> {
    *STACK.lock().unwrap() = items.into_iter().filter(|t| !t.is_empty()).collect();
    arm_stack(&app)?;
    changed(&app);
    Ok(())
}

/// The stack's shortcut is registered only while there's something to paste.
fn arm_stack(app: &AppHandle) -> Result<(), String> {
    let want = !STACK.lock().unwrap().is_empty();
    let mut key = STACK_KEY.lock().unwrap();
    let gs = app.global_shortcut();
    match (want, *key) {
        (true, None) => {
            let sc: Shortcut = STACK_HOTKEY.parse().map_err(|e| format!("{e}"))?;
            gs.register(sc).map_err(|e| format!("Couldn't use {STACK_HOTKEY} ({e})."))?;
            *key = Some(sc);
        }
        (false, Some(sc)) => {
            let _ = gs.unregister(sc);
            *key = None;
        }
        _ => {}
    }
    Ok(())
}

/// Called by the shortcut handler: true when it was the paste-stack key.
pub fn on_shortcut(app: &AppHandle, sc: &Shortcut) -> bool {
    if STACK_KEY.lock().unwrap().as_ref() != Some(sc) {
        return false;
    }
    let Some(next) = STACK.lock().unwrap().pop_front() else { return true };
    let a = app.clone();
    thread::spawn(move || {
        imp::wait_keys_up();
        if imp::clip_set(&next).is_ok() {
            thread::sleep(Duration::from_millis(40));
            imp::chord(0x56); // V
        }
        let _ = arm_stack(&a);
        changed(&a);
    });
    true
}

// ---------------------------------------------------------------- selection to cards

/// Copies whatever is selected in the app you're in and adds it to the
/// "Inbox" deck: "term: meaning" (or " - ", " = ", a tab) splits into the
/// two sides; anything else becomes the front for you to finish.
pub fn selection_to_cards(app: &AppHandle) {
    let a = app.clone();
    thread::spawn(move || {
        imp::wait_keys_up();
        let before = imp::clip_seq();
        let old = imp::clip_get();
        imp::chord(0x43); // C
        let mut text = None;
        for _ in 0..20 {
            thread::sleep(Duration::from_millis(25));
            if imp::clip_seq() != before {
                text = imp::clip_get();
                break;
            }
        }
        if let Some(o) = old {
            let _ = imp::clip_set(&o);
        }
        let Some(text) = text.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) else {
            let _ = a.emit_to("main", "kiwi://say", "Select some text first, then press it again.");
            return;
        };
        let msg = match add_card(&a, &text) {
            Ok(true) => "Added to your Inbox deck!",
            Ok(false) => "Added to Inbox. Give it an answer in Cards.",
            Err(_) => "Couldn't save that card.",
        };
        let _ = a.emit_to("main", "kiwi://say", msg);
    });
}

fn split_card(t: &str) -> (String, String) {
    let one = t.split_whitespace().collect::<Vec<_>>().join(" ");
    for sep in ["\t", " = ", " - ", " – ", ": "] {
        if let Some((f, b)) = t.split_once(sep) {
            let (f, b) = (f.trim(), b.trim());
            if !f.is_empty() && !b.is_empty() && f.len() <= 200 {
                return (f.split_whitespace().collect::<Vec<_>>().join(" "), b.to_string());
            }
        }
    }
    (one, String::new())
}

fn add_card(app: &AppHandle, text: &str) -> Result<bool, String> {
    use serde_json::{json, Value};
    let mut decks = crate::store::store_get(app.clone(), "flashcards".into())?;
    if !decks.is_array() {
        decks = json!([]);
    }
    let list = decks.as_array_mut().unwrap();
    let pos = list.iter().position(|d| d["name"] == "Inbox");
    let i = match pos {
        Some(i) => i,
        None => {
            list.push(json!({ "id": format!("inbox{}", crate::sys::now_ms()), "name": "Inbox", "cards": [] }));
            list.len() - 1
        }
    };
    let (f, b) = split_card(text);
    let has_back = !b.is_empty();
    let card = json!({ "id": format!("q{:x}", crate::sys::now_ms()), "f": f, "b": b, "due": 0, "ivl": 0, "reps": 0, "lapses": 0, "state": "new" });
    match list[i].get_mut("cards").and_then(Value::as_array_mut) {
        Some(c) => c.push(card),
        None => list[i]["cards"] = json!([card]),
    }
    crate::store::store_set(app.clone(), "flashcards".into(), decks)?;
    let _ = app.emit("store://changed", "flashcards");
    Ok(has_back)
}

// ---------------------------------------------------------------- Win32

#[cfg(windows)]
mod imp {
    use super::Win;
    use std::ffi::c_void;

    #[repr(C)]
    struct MonitorInfo {
        size: u32,
        monitor: [i32; 4],
        work: [i32; 4],
        flags: u32,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct KeyInput {
        kind: u32,
        _pad: u32,
        vk: u16,
        scan: u16,
        flags: u32,
        time: u32,
        extra: usize,
        _pad2: [u8; 8],
    }

    type EnumProc = unsafe extern "system" fn(isize, isize) -> i32;
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(f: EnumProc, l: isize) -> i32;
        fn IsWindowVisible(h: isize) -> i32;
        fn GetWindowTextW(h: isize, buf: *mut u16, n: i32) -> i32;
        fn GetWindowThreadProcessId(h: isize, pid: *mut u32) -> u32;
        fn GetWindowLongW(h: isize, i: i32) -> i32;
        fn GetWindow(h: isize, cmd: u32) -> isize;
        fn IsWindow(h: isize) -> i32;
        fn IsZoomed(h: isize) -> i32;
        fn IsIconic(h: isize) -> i32;
        fn ShowWindow(h: isize, cmd: i32) -> i32;
        fn SetWindowPos(h: isize, after: isize, x: i32, y: i32, w: i32, hh: i32, flags: u32) -> i32;
        fn GetWindowRect(h: isize, r: *mut [i32; 4]) -> i32;
        fn MonitorFromWindow(h: isize, flags: u32) -> isize;
        fn GetMonitorInfoW(m: isize, info: *mut MonitorInfo) -> i32;
        fn SetForegroundWindow(h: isize) -> i32;
        fn GetDC(h: isize) -> isize;
        fn ReleaseDC(h: isize, dc: isize) -> i32;
        fn GetClipboardSequenceNumber() -> u32;
        fn OpenClipboard(h: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn GetClipboardData(fmt: u32) -> *mut c_void;
        fn SetClipboardData(fmt: u32, h: *mut c_void) -> *mut c_void;
        fn IsClipboardFormatAvailable(fmt: u32) -> i32;
        fn RegisterClipboardFormatW(name: *const u16) -> u32;
        fn SendInput(n: u32, inputs: *const KeyInput, size: i32) -> u32;
        fn GetAsyncKeyState(vk: i32) -> i16;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn GetPixel(dc: isize, x: i32, y: i32) -> u32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, n: usize) -> *mut c_void;
        fn GlobalLock(h: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(h: *mut c_void) -> i32;
        fn GlobalSize(h: *mut c_void) -> usize;
        fn GlobalFree(h: *mut c_void) -> *mut c_void;
        fn GetCurrentProcessId() -> u32;
    }
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmGetWindowAttribute(h: isize, attr: u32, out: *mut c_void, size: u32) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn title(h: isize) -> String {
        let mut buf = [0u16; 512];
        let n = unsafe { GetWindowTextW(h, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn cloaked(h: isize) -> bool {
        let mut c = 0u32;
        unsafe { DwmGetWindowAttribute(h, 14, &mut c as *mut u32 as *mut c_void, 4) == 0 && c != 0 }
    }

    unsafe extern "system" fn each(h: isize, out: isize) -> i32 {
        let out = &mut *(out as *mut Vec<isize>);
        out.push(h);
        1
    }

    /// Top-level app windows, front to back (the first is the one you were
    /// last in, other than Kiwiti).
    pub fn windows() -> Vec<Win> {
        let mut all: Vec<isize> = Vec::new();
        unsafe { EnumWindows(each, &mut all as *mut Vec<isize> as isize) };
        let me = unsafe { GetCurrentProcessId() };
        let mut out = Vec::new();
        for h in all {
            unsafe {
                // Visible, unowned, not a tool window, not a hidden UWP shell.
                if IsWindowVisible(h) == 0 || GetWindow(h, 4) != 0 || GetWindowLongW(h, -20) as u32 & 0x80 != 0 || cloaked(h) {
                    continue;
                }
                let mut pid = 0;
                GetWindowThreadProcessId(h, &mut pid);
                if pid == me {
                    continue;
                }
                let t = title(h);
                if t.trim().is_empty() || t == "Program Manager" {
                    continue;
                }
                let exe = crate::sys::exe_name(pid);
                out.push(Win { id: h as i64, title: t, exe });
            }
        }
        out
    }

    pub fn snap(h: isize, (fx, fy, fw, fh): (f64, f64, f64, f64)) -> Result<(), String> {
        unsafe {
            if IsWindow(h) == 0 {
                return Err("That window has closed.".into());
            }
            if IsZoomed(h) != 0 || IsIconic(h) != 0 {
                ShowWindow(h, 9); // SW_RESTORE
            }
            let m = MonitorFromWindow(h, 2);
            let mut mi = MonitorInfo { size: std::mem::size_of::<MonitorInfo>() as u32, monitor: [0; 4], work: [0; 4], flags: 0 };
            if GetMonitorInfoW(m, &mut mi) == 0 {
                return Err("No screen found.".into());
            }
            let [l, t, r, b] = mi.work;
            let (ww, wh) = ((r - l) as f64, (b - t) as f64);
            let x = l + (fx * ww).round() as i32;
            let y = t + (fy * wh).round() as i32;
            let w = (fw * ww).round() as i32;
            let hh = (fh * wh).round() as i32;
            // Windows 10/11 frames have invisible resize borders: grow by them
            // so the visible edges meet the zone exactly.
            let mut wr = [0i32; 4];
            let mut fr = [0i32; 4];
            GetWindowRect(h, &mut wr);
            let ok = DwmGetWindowAttribute(h, 9, fr.as_mut_ptr() as *mut c_void, 16) == 0;
            let (dl, dt, dr, db) = if ok { (fr[0] - wr[0], fr[1] - wr[1], wr[2] - fr[2], wr[3] - fr[3]) } else { (0, 0, 0, 0) };
            SetWindowPos(h, 0, x - dl, y - dt, w + dl + dr, hh + dt + db, 0x0004 | 0x0010 | 0x0040);
            SetForegroundWindow(h);
        }
        Ok(())
    }

    pub fn pixel(x: i32, y: i32) -> Option<(u8, u8, u8)> {
        unsafe {
            let dc = GetDC(0);
            if dc == 0 {
                return None;
            }
            let c = GetPixel(dc, x, y);
            ReleaseDC(0, dc);
            (c != 0xFFFF_FFFF).then_some(((c & 0xff) as u8, ((c >> 8) & 0xff) as u8, ((c >> 16) & 0xff) as u8))
        }
    }

    pub fn clip_seq() -> u32 {
        unsafe { GetClipboardSequenceNumber() }
    }

    fn open() -> bool {
        for _ in 0..10 {
            if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        false
    }

    pub fn clip_private() -> bool {
        ["ExcludeClipboardContentFromMonitorProcessing", "Clipboard Viewer Ignore"].iter().any(|n| {
            let w = wide(n);
            unsafe { IsClipboardFormatAvailable(RegisterClipboardFormatW(w.as_ptr())) != 0 }
        })
    }

    pub fn clip_get() -> Option<String> {
        unsafe {
            if IsClipboardFormatAvailable(13) == 0 || !open() {
                return None;
            }
            let h = GetClipboardData(13); // CF_UNICODETEXT
            let mut out = None;
            if !h.is_null() {
                let p = GlobalLock(h) as *const u16;
                if !p.is_null() {
                    let max = GlobalSize(h) / 2;
                    let n = (0..max).take_while(|&i| *p.add(i) != 0).count();
                    out = Some(String::from_utf16_lossy(std::slice::from_raw_parts(p, n)));
                    GlobalUnlock(h);
                }
            }
            CloseClipboard();
            out
        }
    }

    pub fn clip_set(text: &str) -> Result<(), String> {
        let w = wide(text);
        unsafe {
            if !open() {
                return Err("The clipboard is busy.".into());
            }
            EmptyClipboard();
            let h = GlobalAlloc(0x0002, w.len() * 2); // GMEM_MOVEABLE
            if h.is_null() {
                CloseClipboard();
                return Err("Out of memory".into());
            }
            let p = GlobalLock(h) as *mut u16;
            std::ptr::copy_nonoverlapping(w.as_ptr(), p, w.len());
            GlobalUnlock(h);
            if SetClipboardData(13, h).is_null() {
                GlobalFree(h);
                CloseClipboard();
                return Err("Couldn't copy.".into());
            }
            CloseClipboard();
        }
        Ok(())
    }

    fn down(vk: i32) -> bool {
        (unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000) != 0
    }

    /// Waits (up to 1.5 s) for Ctrl, Alt, Shift and Win to be let go, so a
    /// sent Ctrl+V isn't read as Ctrl+Alt+V.
    pub fn wait_keys_up() {
        for _ in 0..75 {
            if ![0x10, 0x11, 0x12, 0x5B, 0x5C].iter().any(|&k| down(k)) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    /// Presses Ctrl + `vk` in the app in front.
    pub fn chord(vk: u16) {
        let key = |vk: u16, up: bool| KeyInput { kind: 1, _pad: 0, vk, scan: 0, flags: if up { 2 } else { 0 }, time: 0, extra: 0, _pad2: [0; 8] };
        let seq = [key(0x11, false), key(vk, false), key(vk, true), key(0x11, true)];
        unsafe { SendInput(seq.len() as u32, seq.as_ptr(), std::mem::size_of::<KeyInput>() as i32) };
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Win;
    pub fn windows() -> Vec<Win> {
        vec![]
    }
    pub fn snap(_: isize, _: (f64, f64, f64, f64)) -> Result<(), String> {
        Err("Windows only".into())
    }
    pub fn pixel(_: i32, _: i32) -> Option<(u8, u8, u8)> {
        None
    }
    pub fn clip_seq() -> u32 {
        0
    }
    pub fn clip_private() -> bool {
        false
    }
    pub fn clip_get() -> Option<String> {
        None
    }
    pub fn clip_set(_: &str) -> Result<(), String> {
        Err("Windows only".into())
    }
    pub fn wait_keys_up() {}
    pub fn chord(_: u16) {}
}
