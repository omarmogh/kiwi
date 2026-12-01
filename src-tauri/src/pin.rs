//! Pinned snips: a snip floating on top of everything in its own borderless
//! little window, for a diagram or a question you want to keep in view.
//! The page has an opacity slider and a click-through ("ghost") toggle; a
//! ghost pin lets clicks fall through to what's under it, and holding Ctrl
//! over it makes it touchable again so you can switch that off.

use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

static NEXT: AtomicU32 = AtomicU32::new(1);
static WATCHING: AtomicBool = AtomicBool::new(false);

struct Pin {
    url: String,
    /// Picture size in screen pixels.
    w: u32,
    h: u32,
    ghost: bool,
}
static PINS: Mutex<Option<HashMap<String, Pin>>> = Mutex::new(None);

fn with<T>(f: impl FnOnce(&mut HashMap<String, Pin>) -> T) -> T {
    let mut g = PINS.lock().unwrap();
    f(g.get_or_insert_with(HashMap::new))
}

pub fn open(app: &AppHandle, w: usize, h: usize, png: &[u8]) -> Result<(), String> {
    use base64::Engine;
    let label = format!("pin-{}", NEXT.fetch_add(1, Ordering::SeqCst));
    let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png));
    let (w, h) = (w as u32, h as u32);
    with(|p| p.insert(label.clone(), Pin { url, w, h, ghost: false }));

    // Same size as on screen, but never more than 80% of it; starts by the cursor.
    let (cx, cy) = crate::sys::cursor();
    let (mut pw, mut ph, mut x, mut y) = (w as f64, h as f64, cx - w as i32 / 2, cy - h as i32 / 2);
    if let Some(m) = app.monitor_from_point(cx as f64, cy as f64).ok().flatten() {
        let a = m.work_area();
        let f = (a.size.width as f64 * 0.8 / pw).min(a.size.height as f64 * 0.8 / ph).min(1.0);
        pw *= f;
        ph *= f;
        let (l, t) = (a.position.x, a.position.y);
        x = (cx - pw as i32 / 2).clamp(l, l + a.size.width as i32 - pw as i32);
        y = (cy - ph as i32 / 2).clamp(t, t + a.size.height as i32 - ph as i32);
    }
    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html#pin".into()))
        .title("Pinned snip")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .visible(false)
        .build()
        .map_err(|e| format!("Couldn't pin it ({e})"))?;
    let _ = win.set_size(PhysicalSize::new(pw.max(40.0) as u32, ph.max(30.0) as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let _ = win.show();
    Ok(())
}

#[derive(Serialize)]
pub struct Info {
    url: String,
    w: u32,
    h: u32,
}

#[tauri::command]
pub fn pin_image(window: WebviewWindow) -> Option<Info> {
    with(|p| p.get(window.label()).map(|p| Info { url: p.url.clone(), w: p.w, h: p.h }))
}

/// Resizes the pin to `scale` times the picture's size (scroll to zoom).
#[tauri::command]
pub fn pin_zoom(window: WebviewWindow, scale: f64) {
    let Some((w, h)) = with(|p| p.get(window.label()).map(|p| (p.w, p.h))) else { return };
    let s = scale.clamp(0.15, 4.0);
    let _ = window.set_size(PhysicalSize::new(((w as f64 * s) as u32).max(40), ((h as f64 * s) as u32).max(30)));
}

/// Async: destroying a window inside a sync command deadlocks on Windows.
#[tauri::command]
pub async fn pin_close(window: WebviewWindow) {
    with(|p| p.remove(window.label()));
    let _ = window.destroy();
}

/// Click-through on or off.
#[tauri::command]
pub fn pin_ghost(app: AppHandle, window: WebviewWindow, on: bool) {
    with(|p| {
        if let Some(pin) = p.get_mut(window.label()) {
            pin.ghost = on;
        }
    });
    let _ = window.set_ignore_cursor_events(on);
    if on && !WATCHING.swap(true, Ordering::SeqCst) {
        thread::spawn(move || watch(app));
    }
}

pub fn close_all(app: &AppHandle) {
    let labels: Vec<String> = with(|p| p.drain().map(|(k, _)| k).collect());
    for l in labels {
        if let Some(w) = app.get_webview_window(&l) {
            let _ = w.destroy();
        }
    }
}

/// While any pin is a ghost: holding Ctrl over it makes it touchable.
fn watch(app: AppHandle) {
    let mut awake: Option<String> = None;
    loop {
        thread::sleep(Duration::from_millis(120));
        let ghosts: Vec<String> = with(|p| p.iter().filter(|(_, v)| v.ghost).map(|(k, _)| k.clone()).collect());
        if ghosts.is_empty() {
            WATCHING.store(false, Ordering::SeqCst);
            return;
        }
        let ctrl = crate::sys::ctrl_down();
        let (cx, cy) = crate::sys::cursor();
        let under = ghosts.iter().find(|l| {
            app.get_webview_window(l).is_some_and(|w| {
                let (Ok(p), Ok(s)) = (w.outer_position(), w.outer_size()) else { return false };
                cx >= p.x && cy >= p.y && cx < p.x + s.width as i32 && cy < p.y + s.height as i32
            })
        });
        let want = if ctrl { under.cloned() } else { None };
        if want != awake {
            // The one you let go of turns ghost again, unless you switched that off.
            let back = awake.as_ref().filter(|l| ghosts.contains(l));
            for (l, on) in [(back, true), (want.as_ref(), false)] {
                if let Some(w) = l.and_then(|l| app.get_webview_window(l)) {
                    let _ = w.set_ignore_cursor_events(on);
                    let _ = w.emit_to(w.label(), "pin://peek", !on);
                }
            }
            awake = want;
        }
    }
}
