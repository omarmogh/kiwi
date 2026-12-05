//! One see-through layer over every screen for Scope and Shade:
//! - Shade: tunnel vision, dimming everything but the window you're in;
//! - Scope's reading strip: a clear band that follows the mouse;
//! - Scope's guides: thin lines that stay put over your work;
//! - Scope's measure mode: the layer takes the mouse for a moment to measure
//!   a box, drop a guide or pick a colour, then lets go (Esc).
//!
//! The layer exists only while one of these is on. A small thread follows the
//! active window (5 times a second) and, only for the reading strip, the
//! mouse (30 times a second), sending a message only when something moved.

use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "lens";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Lens {
    /// Tunnel vision on, and how dark the rest gets (0-90 %).
    pub shade: bool,
    pub dim: u32,
    /// Reading strip on, and its height in screen px.
    pub strip: bool,
    pub strip_h: u32,
    /// Guides: (vertical?, position in screen px).
    pub guides: Vec<(bool, i32)>,
    /// Measure mode: "", "ruler", "guide" or "color".
    pub measure: String,
}

static LENS: Mutex<Option<Lens>> = Mutex::new(None);
static POLLING: AtomicBool = AtomicBool::new(false);

fn get() -> Lens {
    LENS.lock().unwrap().clone().unwrap_or(Lens { dim: 55, strip_h: 90, ..Default::default() })
}

fn active(l: &Lens) -> bool {
    l.shade || l.strip || !l.guides.is_empty() || !l.measure.is_empty()
}

/// Every monitor at once, as one rectangle (physical px).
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

fn ours() -> bool {
    let me = std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()));
    let fg = crate::sys::foreground_exe().to_lowercase();
    me.is_some_and(|m| fg.ends_with(&m))
}

#[tauri::command]
pub fn lens_state() -> Lens {
    get()
}

/// Turns parts of the layer on or off; the layer appears or goes as needed.
#[tauri::command]
pub async fn lens_mode(app: AppHandle, lens: Lens) -> Result<Lens, String> {
    let mut l = lens;
    l.dim = l.dim.min(90);
    l.strip_h = l.strip_h.clamp(24, 400);
    l.guides.truncate(40);
    *LENS.lock().unwrap() = Some(l.clone());
    let _ = app.emit("lens://state", &l);
    if !active(&l) {
        close(&app);
        return Ok(l);
    }
    let win = match app.get_webview_window(LABEL) {
        Some(w) => w,
        None => {
            let (x, y, w, h) = screens(&app).ok_or("no screen")?;
            let url = format!("index.html#lens?x={x}&y={y}");
            let win = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App(url.into()))
                .title("Kiwiti lens")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .focused(false)
                .visible(false)
                .build()
                .map_err(|e| e.to_string())?;
            let _ = win.set_position(PhysicalPosition::new(x, y));
            let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
            win
        }
    };
    let measuring = !l.measure.is_empty();
    let _ = win.set_ignore_cursor_events(!measuring);
    let _ = win.show();
    if measuring {
        let _ = win.set_focus();
    }
    if (l.shade || l.strip) && !POLLING.swap(true, Ordering::SeqCst) {
        let a = app.clone();
        thread::spawn(move || follow(a));
    }
    Ok(l)
}

#[tauri::command]
pub async fn lens_open(app: AppHandle, measure: String) -> Result<Lens, String> {
    let mut l = get();
    l.measure = measure;
    lens_mode(app, l).await
}

#[tauri::command]
pub async fn lens_close(app: AppHandle) {
    let mut l = get();
    l.measure.clear();
    l.shade = false;
    l.strip = false;
    l.guides.clear();
    *LENS.lock().unwrap() = Some(l.clone());
    let _ = app.emit("lens://state", &l);
    close(&app);
}

fn close(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

#[derive(Clone, Serialize, PartialEq)]
struct Track {
    /// Active window (x, y, w, h), screen px; None = nothing to keep clear.
    win: Option<(i32, i32, i32, i32)>,
    /// Mouse y, screen px (reading strip only).
    y: Option<i32>,
}

fn follow(app: AppHandle) {
    let mut last: Option<Track> = None;
    let mut win = None;
    let mut tick = 0u32;
    loop {
        let l = get();
        if !(l.shade || l.strip) || app.get_webview_window(LABEL).is_none() {
            POLLING.store(false, Ordering::SeqCst);
            return;
        }
        // The window: 5 times a second. Clicking Kiwiti keeps the last one.
        if l.shade && (!l.strip || tick.is_multiple_of(6)) && !ours() {
            let exe = crate::sys::foreground_exe();
            let title = crate::sys::foreground_title();
            // The desktop or taskbar in front: nothing to dim around.
            win = if exe == "explorer" && (title.is_empty() || title == "Program Manager") { None } else { crate::sys::foreground_rect() };
        }
        let t = Track { win: if l.shade { win } else { None }, y: l.strip.then(|| crate::sys::cursor().1) };
        if last.as_ref() != Some(&t) {
            let _ = app.emit_to(LABEL, "lens://track", &t);
            last = Some(t);
        }
        tick = tick.wrapping_add(1);
        // Shade alone doesn't need to wake 30 times a second.
        thread::sleep(Duration::from_millis(if l.strip { 33 } else { 200 }));
    }
}
