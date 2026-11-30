//! Two quiet overlays, both click-through:
//! - the night curtain: a warm sepia / amber / dim tint over the screen (or
//!   just the window you're reading in), so white scanned pages stop glaring
//!   at 2 AM without touching Windows' display settings;
//! - ghost sticky notes: a note pinned to a window or PDF title appears on
//!   that window while it's in front and vanishes as soon as you switch away.
//!
//! One small thread polls the foreground window twice a second, and only
//! while there's something to do (curtain following a window, or notes saved).

use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

static CURTAIN: AtomicBool = AtomicBool::new(false);
static POLLING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Deserialize, Serialize)]
pub struct Note {
    pub id: String,
    /// Words in the window title or app name ("guyton.pdf").
    pub r#match: String,
    pub text: String,
}

/// Notes, reread only when the file changes.
static NOTES: Mutex<(Option<SystemTime>, Vec<Note>)> = Mutex::new((None, Vec::new()));
/// What the sticky window is showing now.
static SHOWING: Mutex<Option<(String, (i32, i32, i32, i32))>> = Mutex::new(None);

fn settings(app: &AppHandle) -> crate::Settings {
    app.state::<crate::AppState>().settings.lock().unwrap().clone()
}

fn notes(app: &AppHandle) -> Vec<Note> {
    let Ok(p) = app.path().app_config_dir().map(|d| d.join("tools").join("stickies.json")) else { return vec![] };
    let mtime = std::fs::metadata(&p).and_then(|m| m.modified()).ok();
    let mut cache = NOTES.lock().unwrap();
    if cache.0 != mtime {
        cache.1 = std::fs::read_to_string(&p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        cache.0 = mtime;
    }
    cache.1.clone()
}

fn overlay(app: &AppHandle, label: &str) -> Option<WebviewWindow> {
    if let Some(w) = app.get_webview_window(label) {
        return Some(w);
    }
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("index.html#{label}").into()))
        .title(if label == "curtain" { "Night curtain" } else { "Sticky note" })
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .focusable(false)
        .visible(false)
        .build()
        .ok()?;
    let _ = w.set_ignore_cursor_events(true);
    Some(w)
}

fn place(w: &WebviewWindow, (x, y, cw, ch): (i32, i32, i32, i32)) {
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.set_size(PhysicalSize::new(cw.max(1) as u32, ch.max(1) as u32));
}

/// Every monitor at once, as one rectangle.
fn screens(app: &AppHandle) -> Option<(i32, i32, i32, i32)> {
    let ms = app.available_monitors().ok()?;
    let (mut l, mut t, mut r, mut b) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
    for m in ms {
        let (p, s) = (m.position(), m.size());
        l = l.min(p.x);
        t = t.min(p.y);
        r = r.max(p.x + s.width as i32);
        b = b.max(p.y + s.height as i32);
    }
    (l < r).then_some((l, t, r - l, b - t))
}

/// One of Kiwi's own windows is in front (the parrot, toolbox, a pin...).
fn ours() -> bool {
    let me = std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()));
    let fg = crate::sys::foreground_exe().to_lowercase();
    me.is_some_and(|m| fg.ends_with(&m))
}

// ---------------------------------------------------------------- curtain

/// Curtain on or off (menu, Spotlight, shortcut).
pub fn toggle(app: &AppHandle) {
    let on = !CURTAIN.load(Ordering::SeqCst);
    set_curtain(app, on);
}

fn set_curtain(app: &AppHandle, on: bool) {
    CURTAIN.store(on, Ordering::SeqCst);
    let app2 = app.clone();
    // Windows are made off the command thread (sync commands deadlock on it).
    tauri::async_runtime::spawn(async move {
        let app = app2;
        if !on {
            if let Some(w) = app.get_webview_window("curtain") {
                let _ = w.hide();
            }
            let _ = app.emit("night://state", false);
            return;
        }
        let Some(w) = overlay(&app, "curtain") else { return };
        let s = settings(&app);
        let rect = if s.night_follow { crate::sys::foreground_rect().filter(|_| !ours()) } else { None }.or_else(|| screens(&app));
        if let Some(r) = rect {
            place(&w, r);
        }
        let _ = w.show();
        let _ = app.emit("night://state", true);
        start(&app);
    });
}

#[tauri::command]
pub async fn night_toggle(app: AppHandle) {
    toggle(&app);
}

#[tauri::command]
pub fn night_on() -> bool {
    CURTAIN.load(Ordering::SeqCst)
}

/// Tint and strength for the curtain page.
#[derive(Serialize)]
pub struct Look {
    tint: String,
    strength: u32,
}

#[tauri::command]
pub fn night_look(app: AppHandle) -> Look {
    let s = settings(&app);
    Look { tint: s.night_tint, strength: s.night_strength }
}

/// After the settings change: follow mode may have flipped.
pub fn settings_changed(app: &AppHandle) {
    if CURTAIN.load(Ordering::SeqCst) {
        set_curtain(app, true);
    }
}

// ---------------------------------------------------------------- notes

#[tauri::command]
pub fn sticky_current() -> Option<String> {
    SHOWING.lock().unwrap().as_ref().map(|(id, _)| id.clone())
}

/// Starts the poller if notes exist (called at start and when notes change).
#[tauri::command]
pub fn stickies_changed(app: AppHandle) {
    start(&app);
}

pub fn init(app: &AppHandle) {
    start(app);
}

fn start(app: &AppHandle) {
    let wanted = CURTAIN.load(Ordering::SeqCst) || !notes(app).is_empty();
    if wanted && !POLLING.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        thread::spawn(move || poll(app));
    }
}

fn poll(app: AppHandle) {
    let mut last_rect = None;
    loop {
        thread::sleep(Duration::from_millis(450));
        let curtain = CURTAIN.load(Ordering::SeqCst);
        let notes = notes(&app);
        if !curtain && notes.is_empty() {
            hide_note(&app);
            POLLING.store(false, Ordering::SeqCst);
            return;
        }
        if ours() {
            continue; // clicking Kiwi shouldn't make the note blink away
        }
        let rect = crate::sys::foreground_rect();

        if curtain && settings(&app).night_follow && rect != last_rect {
            if let (Some(w), Some(r)) = (app.get_webview_window("curtain"), rect) {
                place(&w, r);
            }
        }
        last_rect = rect;

        let title = crate::sys::foreground_title().to_lowercase();
        let exe = crate::sys::foreground_exe().to_lowercase();
        let hit = notes.iter().find(|n| {
            let m = n.r#match.trim().to_lowercase();
            !m.is_empty() && !n.text.trim().is_empty() && (title.contains(&m) || exe.contains(&m))
        });
        match (hit, rect) {
            (Some(n), Some(r)) => show_note(&app, n, r),
            _ => hide_note(&app),
        }
    }
}

const NOTE_W: i32 = 240;
const NOTE_H: i32 = 150;

fn show_note(app: &AppHandle, n: &Note, (x, y, w, _): (i32, i32, i32, i32)) {
    let mut showing = SHOWING.lock().unwrap();
    let r = (x, y, w, 0);
    if showing.as_ref().is_some_and(|(id, at)| *id == n.id && *at == r) {
        return;
    }
    let Some(win) = overlay(app, "sticky") else { return };
    let scale = win.scale_factor().unwrap_or(1.0);
    let (nw, nh) = ((NOTE_W as f64 * scale) as i32, (NOTE_H as f64 * scale) as i32);
    // Top-right corner of the window, under its title bar.
    place(&win, (x + w - nw - (24.0 * scale) as i32, y + (64.0 * scale) as i32, nw, nh));
    let _ = app.emit_to("sticky", "sticky://show", n);
    if showing.is_none() {
        let _ = win.show();
    }
    *showing = Some((n.id.clone(), r));
}

fn hide_note(app: &AppHandle) {
    if SHOWING.lock().unwrap().take().is_some() {
        if let Some(w) = app.get_webview_window("sticky") {
            let _ = w.hide();
        }
    }
}

#[tauri::command]
pub fn sticky_note(id: String, app: AppHandle) -> Option<Note> {
    notes(&app).into_iter().find(|n| n.id == id)
}
