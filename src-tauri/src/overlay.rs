//! Two quiet overlays, both click-through:
//! - the night curtain: a warm sepia / amber / dim tint over the screen (or
//!   just the window you're reading in), so white scanned pages stop glaring
//!   at 2 AM without touching Windows' display settings;
//! - ghost sticky notes: a note pinned to a window or PDF title appears on
//!   that window while it's in front and vanishes as soon as you switch away;
//!   or one stuck to the desktop, which sits behind your windows all the time.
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
    /// On the desktop instead of on a window.
    #[serde(default)]
    pub desk: bool,
}

/// Notes, reread only when the file changes.
static NOTES: Mutex<(Option<SystemTime>, Vec<Note>)> = Mutex::new((None, Vec::new()));
/// What the sticky window is showing now.
/// Note id and the window rectangle it is pinned to.
type Showing = (String, (i32, i32, i32, i32));
static SHOWING: Mutex<Option<Showing>> = Mutex::new(None);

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

// ---------------------------------------------------------------- night light

/// Toggled by hand (menu, Spotlight, shortcut): wins over the schedule until
/// the schedule itself next turns on or off.
static MANUAL: Mutex<Option<bool>> = Mutex::new(None);
/// Was the schedule active at the last check (to spot its edges)?
static SCHEDULED: AtomicBool = AtomicBool::new(false);
/// 0..1: how far in the curtain is (fading in and out with the schedule).
static LEVEL: Mutex<f64> = Mutex::new(0.0);

/// Curtain on or off by hand.
pub fn toggle(app: &AppHandle) {
    let on = !CURTAIN.load(Ordering::SeqCst);
    *MANUAL.lock().unwrap() = Some(on);
    apply(app, if on { 1.0 } else { 0.0 });
}

/// "21:30" -> minutes after midnight.
pub fn hhmm(t: &str) -> Option<u32> {
    let (h, m) = t.trim().split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

/// Sunset and sunrise today in local minutes (NOAA's simple formula). Uses the
/// weather city when set; otherwise guesses the longitude from the time zone.
fn sun_times(s: &crate::Settings) -> (u32, u32) {
    let off = crate::sys::utc_offset_min() as f64;
    let (lat, lon) = crate::weather::coords(&s.weather_city).unwrap_or((30.0, off / 4.0));
    let (y, m, d, ..) = crate::sys::local_parts(crate::sys::now_ms());
    let n = (crate::sys::days_from_civil(y, m, d) - crate::sys::days_from_civil(y, 1, 1) + 1) as f64;
    let tau = std::f64::consts::TAU;
    let decl = (-23.44f64).to_radians() * (tau / 365.0 * (n + 10.0)).cos();
    let b = tau * (n - 81.0) / 364.0;
    let eot = 9.87 * (2.0 * b).sin() - 7.53 * b.cos() - 1.5 * b.sin();
    let phi = lat.to_radians();
    let cos_w = ((-0.833f64).to_radians().sin() - phi.sin() * decl.sin()) / (phi.cos() * decl.cos());
    let w = cos_w.clamp(-1.0, 1.0).acos().to_degrees();
    let noon = 720.0 - 4.0 * lon - eot + off;
    let wrap = |x: f64| (x.round() as i64).rem_euclid(1440) as u32;
    (wrap(noon + 4.0 * w), wrap(noon - 4.0 * w))
}

/// (from, to) of tonight's schedule in local minutes, if there is one.
fn window(s: &crate::Settings) -> Option<(u32, u32)> {
    match s.night_schedule.as_str() {
        "sun" => Some(sun_times(s)),
        "custom" => Some((hhmm(&s.night_from)?, hhmm(&s.night_to)?)),
        _ => None,
    }
}

/// How far in the schedule wants the curtain right now: 0 outside, 1 inside,
/// in between while fading at either end.
fn scheduled_level(s: &crate::Settings) -> f64 {
    let Some((from, to)) = window(s) else { return 0.0 };
    let (.., h, mi, _) = crate::sys::local_parts(crate::sys::now_ms());
    let now = (h * 60 + mi) as f64;
    let len = ((to as i64 - from as i64).rem_euclid(1440)) as f64;
    let into = (now - from as f64).rem_euclid(1440.0);
    if len == 0.0 || into >= len {
        return 0.0;
    }
    let fade = s.night_fade as f64;
    if fade < 1.0 {
        return 1.0;
    }
    (into / fade).min((len - into) / fade).clamp(0.05, 1.0)
}

/// Shows the curtain at `level` (0 hides it).
fn apply(app: &AppHandle, level: f64) {
    let on = level > 0.0;
    CURTAIN.store(on, Ordering::SeqCst);
    *LEVEL.lock().unwrap() = level;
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
        let _ = app.emit_to("curtain", "night://level", level);
        let _ = w.show();
        let _ = app.emit("night://state", true);
        start(&app);
    });
}

/// One look at the schedule: turns the curtain on, off, or a step further in its fade.
fn tick(app: &AppHandle) {
    let s = settings(app);
    let level = scheduled_level(&s);
    let active = level > 0.0;
    if SCHEDULED.swap(active, Ordering::SeqCst) != active {
        *MANUAL.lock().unwrap() = None; // the schedule's own edge ends a manual choice
    }
    let want = match *MANUAL.lock().unwrap() {
        Some(true) => 1.0,
        Some(false) => 0.0,
        None => level,
    };
    let have = *LEVEL.lock().unwrap();
    if (want - have).abs() > 0.01 || (want > 0.0) != CURTAIN.load(Ordering::SeqCst) {
        apply(app, want);
    }
}

#[tauri::command]
pub async fn night_toggle(app: AppHandle) {
    toggle(&app);
}

#[tauri::command]
pub fn night_on() -> bool {
    CURTAIN.load(Ordering::SeqCst)
}

/// Colour, strength, dimming and the current fade level for the curtain page.
#[derive(Serialize)]
pub struct Look {
    kelvin: u32,
    strength: u32,
    dim: u32,
    level: f64,
}

#[tauri::command]
pub fn night_look(app: AppHandle) -> Look {
    let s = settings(&app);
    Look { kelvin: s.night_kelvin, strength: s.night_strength, dim: s.night_dim, level: *LEVEL.lock().unwrap() }
}

/// For Settings: on or not, and tonight's times ("19:12", "06:31").
#[derive(Serialize)]
pub struct Status {
    on: bool,
    manual: Option<bool>,
    from: Option<String>,
    to: Option<String>,
}

#[tauri::command]
pub async fn night_status(app: AppHandle) -> Status {
    let s = settings(&app);
    let win = tauri::async_runtime::spawn_blocking(move || window(&s)).await.ok().flatten();
    let f = |m: u32| format!("{:02}:{:02}", m / 60, m % 60);
    Status { on: CURTAIN.load(Ordering::SeqCst), manual: *MANUAL.lock().unwrap(), from: win.map(|w| f(w.0)), to: win.map(|w| f(w.1)) }
}

/// After the settings change: follow mode, colour or schedule may have changed.
pub fn settings_changed(app: &AppHandle) {
    let a = app.clone();
    thread::spawn(move || {
        tick(&a);
        if CURTAIN.load(Ordering::SeqCst) {
            let level = *LEVEL.lock().unwrap();
            apply(&a, level);
        }
    });
}

/// Checks the schedule every 20 seconds (cheap: a little arithmetic).
fn scheduler(app: AppHandle) {
    thread::spawn(move || loop {
        tick(&app);
        thread::sleep(Duration::from_secs(20));
    });
}

// ---------------------------------------------------------------- notes

#[tauri::command]
pub fn sticky_current() -> Option<String> {
    SHOWING.lock().unwrap().as_ref().map(|(id, _)| id.clone())
}

/// Starts the poller if notes exist (called at start and when notes change).
/// Async: it may close desktop-note windows, and destroying a window inside
/// a sync command deadlocks on Windows.
#[tauri::command]
pub async fn stickies_changed(app: AppHandle) {
    start(&app);
    desk_notes(&app);
}

/// One small window per desktop note, kept behind everything else.
fn desk_notes(app: &AppHandle) {
    let want: Vec<Note> = notes(app).into_iter().filter(|n| n.desk && !n.text.trim().is_empty()).collect();
    let label = |n: &Note| format!("desknote-{}", n.id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect::<String>());
    let keep: Vec<String> = want.iter().map(label).collect();
    for (l, w) in app.webview_windows() {
        if l.starts_with("desknote-") && !keep.contains(&l) {
            let _ = w.destroy();
        }
    }
    for (i, n) in want.iter().enumerate() {
        let l = label(n);
        if app.get_webview_window(&l).is_some() {
            let _ = app.emit_to(l.as_str(), "desknote://show", n);
            continue;
        }
        let Ok(w) = WebviewWindowBuilder::new(app, &l, WebviewUrl::App("index.html#desknote".into()))
            .title("Desktop note")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .always_on_bottom(true)
            .skip_taskbar(true)
            .resizable(false)
            .inner_size(NOTE_W as f64, NOTE_H as f64)
            .visible(false)
            .build()
        else {
            continue;
        };
        // A first spot: down the right side of the main screen. The page moves
        // it to wherever you last dragged it.
        if let Ok(Some(m)) = w.primary_monitor() {
            let (a, sc) = (m.work_area(), m.scale_factor());
            let x = a.position.x + a.size.width as i32 - ((NOTE_W as f64 + 40.0) * sc) as i32;
            let y = a.position.y + ((40.0 + (NOTE_H as f64 + 12.0) * (i % 5) as f64) * sc) as i32;
            let _ = w.set_position(PhysicalPosition::new(x, y));
        }
    }
}

pub fn init(app: &AppHandle) {
    start(app);
    desk_notes(app);
    scheduler(app.clone());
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
            !n.desk && !m.is_empty() && !n.text.trim().is_empty() && (title.contains(&m) || exe.contains(&m))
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
