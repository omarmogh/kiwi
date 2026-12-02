//! Pinned snips: a snip floating on top of everything in its own borderless
//! little window, for a diagram or a question you want to keep in view.
//! The page has an opacity slider and a click-through ("ghost") toggle; a
//! ghost pin lets clicks fall through to what's under it, and holding Ctrl
//! over it makes it touchable again so you can switch that off.
//! A pin can also stick to the desktop: it drops behind your windows, stays
//! where you leave it and comes back after a restart (saved in `pins/`).

use serde::{Deserialize, Serialize};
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
    /// Saved id when it's stuck to the desktop.
    desk: Option<String>,
}

/// A desktop pin on disk: the picture is `pins/<id>.png`.
#[derive(Clone, Deserialize, Serialize)]
struct DeskPin {
    id: String,
    w: u32,
    h: u32,
    x: i32,
    y: i32,
    ww: u32,
    wh: u32,
}
static DESK: Mutex<Option<Vec<DeskPin>>> = Mutex::new(None);
static DIRTY: AtomicBool = AtomicBool::new(false);

fn pins_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("pins"))
}

fn desk<T>(app: &AppHandle, f: impl FnOnce(&mut Vec<DeskPin>) -> T) -> T {
    let mut g = DESK.lock().unwrap();
    let list = g.get_or_insert_with(|| {
        pins_dir(app)
            .and_then(|d| std::fs::read_to_string(d.join("pins.json")).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    });
    f(list)
}

fn save_desk(app: &AppHandle) {
    let Some(dir) = pins_dir(app) else { return };
    let text = desk(app, |l| serde_json::to_string(l).unwrap_or_default());
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(dir.join("pins.json"), text);
}

/// Moves and resizes are frequent while dragging: write at most once a second.
fn save_soon(app: &AppHandle) {
    if !DIRTY.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(1));
            DIRTY.store(false, Ordering::SeqCst);
            save_desk(&app);
        });
    }
}

/// Puts the desktop pins back after a restart.
pub fn restore(app: &AppHandle) {
    let Some(dir) = pins_dir(app) else { return };
    for d in desk(app, |l| l.clone()) {
        if let Ok(png) = std::fs::read(dir.join(format!("{}.png", d.id))) {
            let _ = build(app, d.w, d.h, &png, Some((d.x, d.y, d.ww, d.wh)), Some(d.id.clone()));
        }
    }
}

fn forget_desk(app: &AppHandle, id: &str) {
    desk(app, |l| l.retain(|d| d.id != id));
    if let Some(dir) = pins_dir(app) {
        let _ = std::fs::remove_file(dir.join(format!("{id}.png")));
    }
    save_desk(app);
}
static PINS: Mutex<Option<HashMap<String, Pin>>> = Mutex::new(None);

fn with<T>(f: impl FnOnce(&mut HashMap<String, Pin>) -> T) -> T {
    let mut g = PINS.lock().unwrap();
    f(g.get_or_insert_with(HashMap::new))
}

pub fn open(app: &AppHandle, w: usize, h: usize, png: &[u8]) -> Result<(), String> {
    build(app, w as u32, h as u32, png, None, None)
}

fn build(app: &AppHandle, w: u32, h: u32, png: &[u8], at: Option<(i32, i32, u32, u32)>, desk_id: Option<String>) -> Result<(), String> {
    use base64::Engine;
    let label = format!("pin-{}", NEXT.fetch_add(1, Ordering::SeqCst));
    let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png));
    let on_desk = desk_id.is_some();
    with(|p| p.insert(label.clone(), Pin { url, w, h, ghost: false, desk: desk_id }));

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
        .always_on_top(!on_desk)
        .always_on_bottom(on_desk)
        .skip_taskbar(true)
        .resizable(true)
        .visible(false)
        .build()
        .map_err(|e| format!("Couldn't pin it ({e})"))?;
    match at {
        Some((x, y, ww, wh)) => {
            let _ = win.set_size(PhysicalSize::new(ww.max(40), wh.max(30)));
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
        None => {
            let _ = win.set_size(PhysicalSize::new(pw.max(40.0) as u32, ph.max(30.0) as u32));
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
    // Keep a desktop pin's place and size on disk.
    let (a, l) = (app.clone(), label.clone());
    win.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
            let Some(id) = with(|p| p.get(&l).and_then(|p| p.desk.clone())) else { return };
            let Some(w) = a.get_webview_window(&l) else { return };
            let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) else { return };
            if w.is_minimized().unwrap_or(false) || w.is_maximized().unwrap_or(false) {
                return;
            }
            desk(&a, |list| {
                if let Some(d) = list.iter_mut().find(|d| d.id == id) {
                    (d.x, d.y, d.ww, d.wh) = (pos.x, pos.y, size.width, size.height);
                }
            });
            save_soon(&a);
        }
    });
    let _ = win.show();
    Ok(())
}

#[derive(Serialize)]
pub struct Info {
    url: String,
    w: u32,
    h: u32,
    desk: bool,
}

#[tauri::command]
pub fn pin_image(window: WebviewWindow) -> Option<Info> {
    with(|p| p.get(window.label()).map(|p| Info { url: p.url.clone(), w: p.w, h: p.h, desk: p.desk.is_some() }))
}

/// Stick the pin to the desktop (behind your windows, kept after a restart)
/// or float it on top again.
#[tauri::command]
pub fn pin_desktop(app: AppHandle, window: WebviewWindow, on: bool) -> Result<(), String> {
    use base64::Engine;
    let label = window.label().to_string();
    let Some((url, w, h, old)) = with(|p| p.get(&label).map(|p| (p.url.clone(), p.w, p.h, p.desk.clone()))) else {
        return Err("That pin is gone".into());
    };
    if on == old.is_some() {
        return Ok(());
    }
    let _ = window.set_always_on_top(!on);
    let _ = window.set_always_on_bottom(on);
    if let Some(id) = old {
        forget_desk(&app, &id);
        with(|p| p.get_mut(&label).map(|p| p.desk = None));
        return Ok(());
    }
    let png = base64::engine::general_purpose::STANDARD
        .decode(url.trim_start_matches("data:image/png;base64,"))
        .map_err(|e| e.to_string())?;
    let dir = pins_dir(&app).ok_or("No settings folder")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let id = format!("{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0));
    std::fs::write(dir.join(format!("{id}.png")), png).map_err(|e| e.to_string())?;
    let (pos, size) = (window.outer_position().map_err(|e| e.to_string())?, window.outer_size().map_err(|e| e.to_string())?);
    desk(&app, |l| l.push(DeskPin { id: id.clone(), w, h, x: pos.x, y: pos.y, ww: size.width, wh: size.height }));
    save_desk(&app);
    with(|p| p.get_mut(&label).map(|p| p.desk = Some(id)));
    Ok(())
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
pub async fn pin_close(app: AppHandle, window: WebviewWindow) {
    // Closing a desktop pin unpins it for good.
    if let Some(id) = with(|p| p.remove(window.label())).and_then(|p| p.desk) {
        forget_desk(&app, &id);
    }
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
    let pins: Vec<(String, Option<String>)> = with(|p| p.drain().map(|(k, v)| (k, v.desk)).collect());
    for (l, d) in pins {
        if let Some(id) = d {
            forget_desk(app, &id);
        }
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
