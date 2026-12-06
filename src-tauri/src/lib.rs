//! Kiwiti desktop shell: tray, global shortcuts, settings, and the parrot window.
//!
//! The parrot lives in a small transparent window on the desktop. Two
//! shortcuts: one shows or hides him, the other starts or ends a
//! conversation ("focus"). Out of focus he just potters about. The window
//! lets clicks through everywhere except on the bird itself.

mod agenda;
mod focus;
mod edge;
mod island;
mod library;
mod music;
mod phone;
mod pin;
mod snip;
mod activity;
mod context;
mod apps;
mod spotlight;
mod vault;
mod store;
mod pdf;
mod studio;
mod weather;
mod anki;
mod web;
mod reader;
mod dict;
mod overlay;
mod sys;
mod updates;
mod traymenu;
mod phoenix;
mod webpanel;
mod desk;
mod lens;
mod kit;
mod supporter;
mod keys;

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Parrot window size at scale 1.0, in logical pixels: his little patch of
/// desk (72x60 art pixels at 3x), with room for a perch and a speech bubble.
const BASE_W: f64 = 216.0;
const BASE_H: f64 = 180.0;
/// Gap from the right screen edge for the default position.
const EDGE_MARGIN: f64 = 16.0;
/// If the window hasn't hidden itself after its fly-away animation, hide it anyway.
const DISMISS_FALLBACK: Duration = Duration::from_millis(1200);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Show / hide Kiwiti on the desktop.
    pub show_hotkey: String,
    /// Potters about (perch, book, apple, naps) while not in a conversation.
    pub desk_life: bool,
    /// Whether he was on the desktop when Kiwiti last closed.
    pub shown: bool,
    pub avatar_scale: f64,
    /// false: he lives in a bottom corner. true: he stays wherever he's dropped
    /// (dropped near the bottom, he lands on the taskbar right there).
    pub spot_free: bool,
    pub launch_at_startup: bool,
    /// Last physical position of the parrot window.
    pub position: Option<(i32, i32)>,
    /// Snip part of the screen (copy text, Google Lens, vault, pin).
    pub snip_hotkey: String,
    /// A little dance when a new song starts.
    pub music_dance: bool,
    /// Key held while clicking him: click = Spotlight, hold = toolbox ("ctrl", "alt", "shift" or "off").
    pub click_modifier: String,
    /// Minutes between water reminders; 0 = off.
    pub water_minutes: u32,
    /// Minutes between posture reminders; 0 = off.
    pub posture_minutes: u32,
    /// Volume of alarms, timers and reminders, 0-100.
    pub alert_volume: u32,
    /// Volume of his little cosmetic sounds (chirps, flaps, pops), 0-100.
    pub fx_volume: u32,
    /// Open / close the toolbox (Pomodoro, flashcards, calculators...).
    pub tools_hotkey: String,
    /// Opens Spotlight: apps, files, books, browser history, web suggestions.
    pub spotlight_hotkey: String,
    /// Google suggestions in Spotlight (sends what you type to Google).
    pub spotlight_web: bool,
    /// The web panel beside Spotlight: "kiwi" (light: Wikipedia + DuckDuckGo
    /// results), or the real "google" / "bing" page docked beside it.
    pub web_engine: String,
    /// The live island next to him (timers, Pomodoro, the song playing).
    pub island: bool,
    /// A 2px glowing progress line along the top edge of the screen.
    pub progress_thread: bool,
    /// Step out of sight (him and the island) during a fullscreen video,
    /// a game, slides or a call; back by himself after.
    pub hide_for_video: bool,
    /// The phone holder: serve Kiwiti's phone app on the home Wi-Fi.
    pub phone: bool,
    /// Minutes of work without a break before a stand-up nudge; 0 = off.
    pub break_minutes: u32,
    /// City for the weather chip; empty hides it (no location lookup).
    pub weather_city: String,
    /// The city picked from Kiwiti's list, with its coordinates (sunset, prayer
    /// times and the weather chip use these instead of looking the name up).
    pub place: Option<Place>,
    /// Prayer-time reminders in his speech bubble.
    pub prayer: bool,
    /// "auto" (the country's own authority) or a method id from prayer.ts.
    pub prayer_method: String,
    /// Asr when a shadow is twice its object's length (Hanafi).
    pub prayer_hanafi: bool,
    /// Toolbox tabs that pop up around him on a click (at most 5).
    pub favourites: Vec<String>,
    /// Night light colour temperature in kelvin (1200 candle .. 6500 daylight).
    pub night_kelvin: u32,
    /// How strong the warm tint is, 5-80 (percent).
    pub night_strength: u32,
    /// Extra dimming, 0-70 (percent).
    pub night_dim: u32,
    /// "off", "sun" (sunset to sunrise) or "custom".
    pub night_schedule: String,
    /// Custom schedule, "HH:MM" local time.
    pub night_from: String,
    pub night_to: String,
    /// Minutes to fade in and out at the ends of the schedule.
    pub night_fade: u32,
    /// Cover only the window in front instead of every screen.
    pub night_follow: bool,
    /// Turns the night curtain on / off ("" = none).
    pub night_hotkey: String,
    /// Copies the selected text into the Cards "Inbox" deck ("" = none).
    pub card_hotkey: String,
    /// "system", "light" or "dark": every Kiwiti window follows it.
    pub theme: String,
    /// Bumped when default shortcuts change, to move old setups over once.
    /// Missing from a settings file means it predates this (0).
    #[serde(default)]
    pub keys_v: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Place {
    pub city: String,
    pub country: String,
    pub lat: f64,
    pub lon: f64,
}

impl Settings {
    /// Where the laptop is: the picked city, else the typed one looked up online.
    pub fn coords(&self) -> Option<(f64, f64)> {
        match &self.place {
            Some(p) => Some((p.lat, p.lon)),
            None => weather::coords(&self.weather_city),
        }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            show_hotkey: "Ctrl+Alt+H".into(),
            desk_life: true,
            shown: true,
            avatar_scale: 1.0,
            spot_free: false,
            launch_at_startup: false,
            position: None,
            snip_hotkey: "PrintScreen".into(),
            music_dance: true,
            click_modifier: "ctrl".into(),
            water_minutes: 45,
            posture_minutes: 30,
            alert_volume: 70,
            fx_volume: 35,
            tools_hotkey: "Ctrl+Alt+T".into(),
            spotlight_hotkey: "Alt+Space".into(),
            spotlight_web: true,
            web_engine: "kiwi".into(),
            island: true,
            progress_thread: false,
            hide_for_video: true,
            phone: false,
            break_minutes: 90,
            weather_city: String::new(),
            place: None,
            prayer: false,
            prayer_method: "auto".into(),
            prayer_hanafi: false,
            favourites: Vec::new(),
            night_kelvin: 3000,
            night_strength: 35,
            night_dim: 0,
            night_schedule: "off".into(),
            night_from: "21:30".into(),
            night_to: "07:00".into(),
            night_fade: 20,
            night_follow: false,
            night_hotkey: "Ctrl+Alt+N".into(),
            card_hotkey: "Ctrl+Shift+C".into(),
            theme: "system".into(),
            keys_v: KEYS_V,
        }
    }
}

struct AppState {
    settings: Mutex<Settings>,
    /// Currently registered shortcuts, in ACTIONS order.
    shortcuts: Mutex<[Option<Shortcut>; KEYS]>,
    path: PathBuf,
    /// Bumped on every summon/dismiss so a stale fallback timer can't hide a
    /// window the user just summoned again.
    dismiss_gen: AtomicU64,
    /// On the desktop (or about to be).
    shown: AtomicBool,
    /// Clickable areas (the bird), logical pixels inside the window: x, y, w, h.
    hit: Mutex<Vec<[f64; 4]>>,
    /// Off on a perch at a screen edge: moves then aren't his new home.
    away: AtomicBool,
}

#[tauri::command]
fn open_spotlight(app: AppHandle) {
    spotlight::open(&app);
}

// ---------------------------------------------------------------- settings file

const KEYS_V: u32 = 2;

fn read_settings(path: &Path) -> Settings {
    let mut s: Settings = fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if s.keys_v < 2 {
        // Snipping moved to one key: Print Screen (unless you'd picked your own).
        if s.snip_hotkey == "Ctrl+Alt+S" {
            s.snip_hotkey = "PrintScreen".into();
        }
        s.keys_v = KEYS_V;
    }
    s
}

fn write_settings(path: &Path, s: &Settings) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Couldn't create settings folder: {e}"))?;
    }
    let json = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| format!("Couldn't save settings: {e}"))
}

fn persist(app: &AppHandle) {
    let state = app.state::<AppState>();
    let s = state.settings.lock().unwrap().clone();
    if let Err(e) = write_settings(&state.path, &s) {
        eprintln!("{e}");
    }
}

// ---------------------------------------------------------------- shortcuts

fn parse_shortcut(label: &str, text: &str) -> Result<Shortcut, String> {
    text.parse::<Shortcut>()
        .map_err(|e| format!("{label} shortcut \"{text}\" isn't valid: {e}"))
}

/// What each shortcut does, in the order they're stored.
const KEYS: usize = 6;
const ACTIONS: [&str; KEYS] = ["Show / hide", "Screen snip", "Toolbox", "Spotlight", "Night curtain", "Selection to Cards"];

fn hotkeys(s: &Settings) -> [&str; KEYS] {
    [&s.show_hotkey, &s.snip_hotkey, &s.tools_hotkey, &s.spotlight_hotkey, &s.night_hotkey, &s.card_hotkey]
}

/// Swap the registered shortcuts for the ones in `s`. All but show / hide
/// may be left empty to turn them off.
/// The state lock is never held while talking to the OS, so the shortcut
/// handler (which also takes the lock) can't deadlock with this.
fn apply_shortcuts(app: &AppHandle, s: &Settings) -> Result<(), String> {
    let mut wanted: [Option<Shortcut>; KEYS] = [None; KEYS];
    for (i, text) in hotkeys(s).into_iter().enumerate() {
        if text.is_empty() && i >= 1 {
            continue;
        }
        let sc = parse_shortcut(ACTIONS[i], text)?;
        if let Some(j) = wanted.iter().position(|w| *w == Some(sc)) {
            return Err(format!("The {} and {} shortcuts must be different.", ACTIONS[j], ACTIONS[i]));
        }
        wanted[i] = Some(sc);
    }

    let state = app.state::<AppState>();
    let old = *state.shortcuts.lock().unwrap();
    let gs = app.global_shortcut();
    for sc in old.into_iter().flatten() {
        let _ = gs.unregister(sc);
    }
    for (i, sc) in wanted.iter().enumerate() {
        let Some(sc) = sc else { continue };
        if let Err(e) = gs.register(*sc) {
            for done in wanted[..i].iter().flatten() {
                let _ = gs.unregister(*done);
            }
            return Err(format!("Couldn't use {} ({e}). Another app may already use it.", hotkeys(s)[i]));
        }
    }
    *state.shortcuts.lock().unwrap() = wanted;
    Ok(())
}

/// Startup: register each independently, so one shortcut that another app
/// holds can't leave Kiwiti without the others. Each tries the saved key, then
/// the default, then a few spares. Returns what actually worked.
fn register_startup_shortcuts(app: &AppHandle, s: &Settings) -> [Option<String>; KEYS] {
    let gs = app.global_shortcut();
    let d = Settings::default();
    let spares: [[&str; 2]; KEYS] = [
        ["Ctrl+Alt+J", "Ctrl+Shift+H"],
        ["Ctrl+Alt+S", "Ctrl+Shift+X"],
        ["Ctrl+Alt+O", "Ctrl+Alt+Y"],
        ["Ctrl+Alt+F", "Ctrl+Alt+G"],
        ["Ctrl+Alt+M", "Ctrl+Shift+N"],
        ["Ctrl+Alt+C", "Ctrl+Shift+K"],
    ];
    let (mine, defaults) = (hotkeys(s), hotkeys(&d));
    let mut taken: [Option<Shortcut>; KEYS] = [None; KEYS];
    let mut names: [Option<String>; KEYS] = Default::default();
    for i in 0..KEYS {
        if mine[i].is_empty() && i >= 1 {
            names[i] = Some(String::new()); // turned off
            continue;
        }
        for text in [mine[i], defaults[i], spares[i][0], spares[i][1]] {
            let Ok(sc) = text.parse::<Shortcut>() else { continue };
            if taken.contains(&Some(sc)) {
                continue;
            }
            match gs.register(sc) {
                Ok(()) => {
                    taken[i] = Some(sc);
                    names[i] = Some(text.to_string());
                    break;
                }
                Err(e) => eprintln!("{}: couldn't use {text} ({e})", ACTIONS[i]),
            }
        }
    }
    *app.state::<AppState>().shortcuts.lock().unwrap() = taken;
    names
}

fn on_shortcut(app: &AppHandle, pressed: &Shortcut) {
    if desk::on_shortcut(app, pressed) {
        return;
    }
    let keys = *app.state::<AppState>().shortcuts.lock().unwrap();
    match keys.iter().position(|k| k.as_ref() == Some(pressed)) {
        Some(0) => toggle_shown(app),
        Some(1) => snip::start(app),
        Some(2) => toggle_tools(app),
        Some(3) => spotlight::toggle(app),
        Some(4) => overlay::toggle(app),
        Some(5) => desk::selection_to_cards(app),
        _ => {}
    }
}

// ---------------------------------------------------------------- parrot window

pub(crate) fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// Puts Kiwiti on the desktop without taking keyboard focus from your work.
pub(crate) fn show(app: &AppHandle) {
    let Some(w) = main_window(app) else { return };
    let state = app.state::<AppState>();
    state.dismiss_gen.fetch_add(1, Ordering::SeqCst);
    let was_shown = state.shown.swap(true, Ordering::SeqCst);
    if !was_shown || !w.is_visible().unwrap_or(false) {
        let _ = w.show();
        let _ = app.emit("kiwi://shown", ());
    }
    island::place(app);
    state.settings.lock().unwrap().shown = true;
    persist(app);
}

fn toggle_shown(app: &AppHandle) {
    // Out of sight for a fullscreen app or a call? Then the key brings him back.
    let visible = main_window(app).is_some_and(|w| w.is_visible().unwrap_or(false));
    if app.state::<AppState>().shown.load(Ordering::SeqCst) && visible {
        hide(app);
    } else {
        show(app);
    }
}

/// He flies off (the page hides the window when the animation ends); a
/// timer hides it anyway in case the page doesn't respond.
fn hide(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.shown.store(false, Ordering::SeqCst);
    let gen = state.dismiss_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = app.emit("kiwi://hide", ());
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(DISMISS_FALLBACK);
        if handle.state::<AppState>().dismiss_gen.load(Ordering::SeqCst) == gen {
            hide_now(&handle);
        }
    });
}

fn hide_now(app: &AppHandle) {
    // Cancels any pending fallback, so the window hides only once.
    let state = app.state::<AppState>();
    state.dismiss_gen.fetch_add(1, Ordering::SeqCst);
    state.shown.store(false, Ordering::SeqCst);
    if let Some(w) = main_window(app) {
        let _ = w.hide();
    }
    island::place(app);
    let _ = app.emit("kiwi://hidden", ());
    state.settings.lock().unwrap().shown = false;
    persist(app);
}

/// Lets clicks fall through the window except over the bird. Windows can't
/// hit-test a transparent web view per pixel, so this checks the cursor a
/// few times a second (only while he's shown) and flips the window's
/// click-through flag when the cursor crosses onto or off him.
fn watch_cursor(app: AppHandle) {
    // The parrot, and the island next to him (its pill or open widget).
    const LABELS: [&str; 2] = ["main", "island"];
    thread::spawn(move || {
        let mut ignoring: [Option<bool>; 2] = [None; 2];
        type Geometry = (f64, f64, f64, f64, f64); // x, y, w, h, scale
        let mut geometry: [Option<Geometry>; 2] = [None; 2];
        let mut tick = 0u32;
        let mut was_down = false;
        let mut menu_was_down = false;
        // The island ghosts (fades, lets clicks through) when the cursor lands on
        // it, unless Ctrl is held or the cursor came straight from him.
        let mut ghost = false;
        let mut solid = false;
        let mut kiwi_at = std::time::Instant::now() - Duration::from_secs(60);
        let mut looked: Option<(i32, i32)> = None;
        // A drag (a file from Explorer, say) that started away from him: his
        // whole window takes the drop, not just the bird.
        let mut drag_was_down = false;
        let mut drag_from_him = false;
        loop {
            let state = app.state::<AppState>();
            if !state.shown.load(Ordering::SeqCst) {
                ignoring = [None; 2];
                geometry = [None; 2];
                thread::sleep(Duration::from_millis(400));
                continue;
            }
            let Ok(c) = app.cursor_position() else {
                thread::sleep(Duration::from_millis(250));
                continue;
            };
            let mut near = false;
            for (i, label) in LABELS.iter().enumerate() {
                let Some(w) = app.get_webview_window(label) else { continue };
                if i > 0 && !w.is_visible().unwrap_or(false) {
                    ignoring[i] = None;
                    geometry[i] = None;
                    continue;
                }
                // Show Desktop (Win+D) or a lock can minimize him; he comes straight back.
                if i == 0 && tick.is_multiple_of(10) && w.is_minimized().unwrap_or(false) {
                    let _ = w.unminimize();
                    geometry[i] = None;
                }
                // The island moves with him, so it's re-read more often.
                if geometry[i].is_none() || tick.is_multiple_of(if i == 0 { 10 } else { 4 }) {
                    if let (Ok(p), Ok(sz), Ok(sf)) = (w.outer_position(), w.outer_size(), w.scale_factor()) {
                        geometry[i] = Some((p.x as f64, p.y as f64, sz.width as f64, sz.height as f64, sf));
                    }
                }
                let Some((wx, wy, ww, wh, sf)) = geometry[i] else { continue };
                let (x, y) = ((c.x - wx) / sf, (c.y - wy) / sf);
                // His eyes follow the mouse only when it's close to him (about
                // his own width around the bird, not his whole window).
                if i == 0 {
                    let bird = state.hit.lock().unwrap().first().copied();
                    let close = bird.is_some_and(|b| {
                        let m = b[2].max(40.0) * 0.9;
                        x > b[0] - m && y > b[1] - m && x < b[0] + b[2] + m && y < b[1] + b[3] + m
                    });
                    let at = close.then_some(((x / 3.0).round() as i32 * 3, (y / 3.0).round() as i32 * 3));
                    if at != looked {
                        looked = at;
                        let _ = w.emit_to(*label, "kiwi://look", at);
                    }
                }
                let inside = c.x >= wx && c.y >= wy && c.x < wx + ww && c.y < wy + wh;
                let rects = if i == 0 { state.hit.lock().unwrap().clone() } else { island::hit() };
                let mut over = inside && rects.iter().any(|r| x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3]);
                if i == 0 {
                    let down = sys::mouse_down();
                    if down && !drag_was_down {
                        drag_from_him = over || MENU_OPEN.load(Ordering::SeqCst);
                    }
                    drag_was_down = down;
                    // A press that started somewhere else (selecting text, moving a
                    // window) passes straight through him, even over the bird: taking
                    // the mouse mid-drag breaks the selection. Only a real file drag
                    // makes his whole window solid, so the file can be dropped on him.
                    if down && !drag_from_him {
                        over = inside && sys::file_drag();
                    }
                }
                if i == 0 && over {
                    kiwi_at = std::time::Instant::now();
                }
                if i == 1 {
                    let was = ghost;
                    if !over || island::OPEN.load(Ordering::SeqCst) {
                        ghost = false;
                        solid = false;
                    } else if sys::ctrl_down() || kiwi_at.elapsed() < Duration::from_millis(1500) {
                        ghost = false;
                        solid = true;
                    } else if !solid {
                        ghost = true;
                    }
                    if was != ghost {
                        let _ = w.emit_to(*label, "island://ghost", ghost);
                    }
                    over &= !ghost;
                }
                if ignoring[i] != Some(!over) && w.set_ignore_cursor_events(!over).is_ok() {
                    ignoring[i] = Some(!over);
                    // He hears when the mouse comes and goes (the favourites' grace period).
                    if i == 0 {
                        let _ = w.emit_to(*label, "kiwi://hover", over);
                    }
                }
                // His right-click menu is out: a fresh click anywhere else closes it.
                if i == 0 && MENU_OPEN.load(Ordering::SeqCst) {
                    near = true;
                    let down = sys::mouse_down();
                    if down && !menu_was_down && !over {
                        let _ = w.emit_to(*label, "kiwi://outside", ());
                    }
                    menu_was_down = down;
                }
                // The island's preview or widget is out: a fresh click outside it folds it up.
                if i == 1 && island::OPEN.load(Ordering::SeqCst) {
                    near = true;
                    let down = sys::mouse_down();
                    if down && !was_down && !over {
                        let _ = w.emit("island://outside", ());
                    }
                    was_down = down;
                }
                // Quick near a window, lazy elsewhere.
                let m = 80.0;
                near |= c.x > wx - m && c.y > wy - m && c.x < wx + ww + m && c.y < wy + wh + m;
            }
            tick = tick.wrapping_add(1);
            thread::sleep(Duration::from_millis(if near { 60 } else { 250 }));
        }
    });
}

fn window_size(scale: f64) -> LogicalSize<f64> {
    LogicalSize::new(BASE_W * scale, BASE_H * scale)
}

fn is_on_a_monitor(w: &WebviewWindow, x: i32, y: i32) -> bool {
    w.available_monitors()
        .unwrap_or_default()
        .iter()
        .any(|m| {
            let p = m.position();
            let s = m.size();
            x >= p.x && y >= p.y && x < p.x + s.width as i32 - 40 && y < p.y + s.height as i32 - 40
        })
}

/// His spot: on the bottom edge of the screen `at` is on, right below where
/// he was. Without `at`: bottom-right of the main screen.
fn corner(w: &WebviewWindow, scale: f64, at: Option<(i32, i32)>) -> Option<(i32, i32)> {
    spot(w, scale, at, false)
}

/// Where he settles after `at`: a bottom corner, or (free) right there, landing
/// on the taskbar when dropped in the bottom fifth of the screen.
fn spot(w: &WebviewWindow, scale: f64, at: Option<(i32, i32)>, free: bool) -> Option<(i32, i32)> {
    let mons = w.available_monitors().ok()?;
    let size_on = |m: &tauri::Monitor| {
        let sf = m.scale_factor();
        ((BASE_W * scale * sf) as i32, (BASE_H * scale * sf) as i32)
    };
    let on = at.and_then(|(x, y)| {
        mons.iter().find(|m| {
            let (ww, wh) = size_on(m);
            let (p, s) = (m.position(), m.size());
            let (cx, cy) = (x + ww / 2, y + wh / 2);
            cx >= p.x && cx < p.x + s.width as i32 && cy >= p.y && cy < p.y + s.height as i32
        })
    });
    let m = match on {
        Some(m) => m.clone(),
        None => w.primary_monitor().ok()??,
    };
    let (ww, wh) = size_on(&m);
    let area = m.work_area();
    let (p, s) = (area.position, area.size);
    let gap = (EDGE_MARGIN * m.scale_factor()) as i32;
    let ground = p.y + s.height as i32 - wh;
    if let (true, Some((x, y))) = (free, at) {
        let x = x.clamp(p.x - ww / 3, p.x + s.width as i32 - ww * 2 / 3);
        let y = if y + wh > p.y + s.height as i32 * 4 / 5 { ground } else { y.clamp(p.y, ground) };
        return Some((x, y));
    }
    // Anywhere along the bottom edge: he stays where he's dropped, on the
    // taskbar if it's showing (the work area ends above it) or the screen edge.
    let x = match at {
        Some((x, _)) => x.clamp(p.x - ww / 4, p.x + s.width as i32 - ww * 3 / 4),
        None => p.x + s.width as i32 - ww - gap,
    };
    Some((x, ground))
}

/// Bottom-right of the primary screen, standing on the taskbar.
fn default_position(w: &WebviewWindow, scale: f64) {
    if let Some((x, y)) = corner(w, scale, None) {
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
}

/// Where he lives now: the bottom corner nearest to where he is.
#[tauri::command]
fn home_corner(app: AppHandle) -> Option<(i32, i32)> {
    let w = main_window(&app)?;
    let (scale, free) = {
        let st = app.state::<AppState>();
        let s = st.settings.lock().unwrap();
        (s.avatar_scale, s.spot_free)
    };
    let p = w.outer_position().ok()?;
    spot(&w, scale, Some((p.x, p.y)), free)
}

fn place_main(app: &AppHandle, s: &Settings) {
    let Some(w) = main_window(app) else { return };
    let _ = w.set_size(window_size(s.avatar_scale));
    // He lives in a bottom corner: the one nearest to where he last was.
    match s.position.filter(|&(x, y)| is_on_a_monitor(&w, x, y)).and_then(|at| spot(&w, s.avatar_scale, Some(at), s.spot_free)) {
        Some((x, y)) => {
            let _ = w.set_position(PhysicalPosition::new(x, y));
        }
        None => default_position(&w, s.avatar_scale),
    }
}

/// After a monitor change: if he's on no screen now, back to his corner on one that is.
pub(crate) fn keep_on_screen(app: &AppHandle) {
    let Some(w) = main_window(app) else { return };
    let Ok(p) = w.outer_position() else { return };
    if is_on_a_monitor(&w, p.x, p.y) {
        return;
    }
    let state = app.state::<AppState>();
    state.away.store(false, Ordering::SeqCst);
    let s = state.settings.lock().unwrap().clone();
    place_main(app, &s);
}

fn reset_position(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.away.store(false, Ordering::SeqCst);
    let scale = {
        let mut s = state.settings.lock().unwrap();
        s.position = None;
        s.avatar_scale
    };
    if let Some(w) = main_window(app) {
        default_position(&w, scale);
    }
    persist(app);
}

/// Opens the toolbox (Pomodoro, flashcards, calculators...), at a tab if given.
pub(crate) fn open_tools(app: &AppHandle, tab: Option<&str>) {
    let Some(w) = app.get_webview_window("tools") else { return };
    if !w.is_visible().unwrap_or(false) {
        // Next to Kiwiti's screen, centred.
        if let Some(m) = main_window(app).and_then(|m| m.current_monitor().ok().flatten()) {
            if let Ok(sz) = w.outer_size() {
                let a = m.work_area();
                let x = a.position.x + (a.size.width as i32 - sz.width as i32) / 2;
                let y = a.position.y + (a.size.height as i32 - sz.height as i32) / 2;
                let _ = w.set_position(PhysicalPosition::new(x, y));
            }
        }
    }
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    let _ = app.emit_to("tools", "tools://open", tab.unwrap_or(""));
}

fn toggle_tools(app: &AppHandle) {
    match app.get_webview_window("tools") {
        Some(w) if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) => {
            let _ = w.hide();
        }
        _ => open_tools(app, None),
    }
}

/// Settings live in the tools window, on their own tab; `page` picks the page.
pub(crate) fn open_settings_window(app: &AppHandle, page: Option<&str>) {
    let tab = match page {
        Some(p) => format!("settings:{p}"),
        None => "settings".into(),
    };
    open_tools(app, Some(&tab));
}

// ---------------------------------------------------------------- tray

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let mut tray = TrayIconBuilder::with_id("kiwi")
        .tooltip("Kiwiti")
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button, button_state: MouseButtonState::Up, position, .. } = event {
                match button {
                    MouseButton::Left => toggle_shown(tray.app_handle()),
                    MouseButton::Right => traymenu::show(tray.app_handle(), position),
                    _ => {}
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

// ---------------------------------------------------------------- commands

#[tauri::command]
async fn get_settings(app: AppHandle) -> Result<Settings, String> {
    // A fast page can ask before setup has finished; wait for it (off the main thread).
    for _ in 0..250 {
        if let Some(state) = app.try_state::<AppState>() {
            return Ok(state.settings.lock().unwrap().clone());
        }
        thread::sleep(Duration::from_millis(20));
    }
    Err("Kiwiti is still starting".into())
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    let state = app.state::<AppState>();
    let old = state.settings.lock().unwrap().clone();

    let mut new = settings;
    new.position = old.position;
    new.avatar_scale = new.avatar_scale.clamp(0.6, 2.0);
    new.show_hotkey = new.show_hotkey.trim().to_string();
    new.snip_hotkey = new.snip_hotkey.trim().to_string();
    new.tools_hotkey = new.tools_hotkey.trim().to_string();
    new.spotlight_hotkey = new.spotlight_hotkey.trim().to_string();
    new.night_hotkey = new.night_hotkey.trim().to_string();
    new.card_hotkey = new.card_hotkey.trim().to_string();
    new.night_strength = new.night_strength.clamp(5, 80);
    new.night_kelvin = new.night_kelvin.clamp(1200, 6500);
    new.night_dim = new.night_dim.min(70);
    new.night_fade = new.night_fade.min(60);
    if !["system", "light", "dark"].contains(&new.theme.as_str()) {
        new.theme = "system".into();
    }
    if !["off", "sun", "custom"].contains(&new.night_schedule.as_str()) {
        new.night_schedule = "off".into();
    }
    for t in [&mut new.night_from, &mut new.night_to] {
        if overlay::hhmm(t).is_none() {
            *t = "00:00".into();
        }
    }
    new.favourites.dedup();
    new.favourites.truncate(5);
    new.water_minutes = new.water_minutes.min(240);
    new.posture_minutes = new.posture_minutes.min(240);
    new.break_minutes = new.break_minutes.min(240);
    new.shown = old.shown;

    if hotkeys(&new) != hotkeys(&old) {
        if let Err(e) = apply_shortcuts(&app, &new) {
            let _ = apply_shortcuts(&app, &old);
            return Err(e);
        }
    }

    if new.launch_at_startup != old.launch_at_startup {
        let al = app.autolaunch();
        let r = if new.launch_at_startup { al.enable() } else { al.disable() };
        r.map_err(|e| format!("Couldn't change the startup setting: {e}"))?;
    }

    if (new.avatar_scale - old.avatar_scale).abs() > f64::EPSILON {
        if let Some(w) = main_window(&app) {
            // Grow from his feet: keep the bottom centre where it was, then
            // settle him back inside the screen so he never sinks below it.
            let old_pos = w.outer_position().ok();
            let old_size = w.outer_size().ok();
            let _ = w.set_size(window_size(new.avatar_scale));
            if let (Some(p), Some(sz), Ok(sf)) = (old_pos, old_size, w.scale_factor()) {
                let (nw, nh) = ((BASE_W * new.avatar_scale * sf) as i32, (BASE_H * new.avatar_scale * sf) as i32);
                let x = p.x + sz.width as i32 / 2 - nw / 2;
                let y = p.y + sz.height as i32 - nh;
                let at = spot(&w, new.avatar_scale, Some((x, y)), new.spot_free).unwrap_or((x, y));
                let _ = w.set_position(PhysicalPosition::new(at.0, at.1));
            }
        }
    }

    *state.settings.lock().unwrap() = new.clone();
    write_settings(&state.path, &new)?;
    if new.theme != old.theme {
        apply_theme(&app, &new.theme);
    }
    let _ = app.emit("kiwi://settings", &new);
    island::place(&app);
    edge::sync(&app);
    phone::set_enabled(new.phone);
    overlay::settings_changed(&app);
    Ok(new)
}

fn theme_of(t: &str) -> Option<tauri::Theme> {
    match t {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    }
}

/// Light, dark or the system's: WebView2 then answers the pages'
/// prefers-color-scheme with it, so every window's own dark CSS follows.
fn apply_theme(app: &AppHandle, t: &str) {
    let theme = theme_of(t);
    app.set_theme(theme);
    for w in app.webview_windows().values() {
        let _ = w.set_theme(theme);
    }
}

/// Called by the parrot page once its fly-away animation has finished.
#[tauri::command]
fn hide_main(app: AppHandle) {
    hide_now(&app);
}

/// On a trip to a perch at the screen edge (window moves aren't his home).
#[tauri::command]
fn set_away(app: AppHandle, on: bool) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let was = state.away.swap(on, Ordering::SeqCst);
    // Back from a trip (or dropped somewhere new): wherever he is now is home.
    if was && !on {
        if let Some(p) = main_window(&app).and_then(|w| w.outer_position().ok()) {
            state.settings.lock().unwrap().position = Some((p.x, p.y));
        }
    }
}

/// The page (re)started: if it was mid-trip, the window is still out at the
/// screen edge, so put him back where he lives.
#[tauri::command]
fn come_home(app: AppHandle) {
    let Some(state) = app.try_state::<AppState>() else { return };
    if state.away.swap(false, Ordering::SeqCst) {
        let s = state.settings.lock().unwrap().clone();
        place_main(&app, &s);
    }
}

/// The tray menu's actions, also run by Spotlight's "> " commands.
fn menu_action(app: &AppHandle, id: &str) {
    match id {
        "spotlight" => spotlight::toggle(app),
        "toggle" => toggle_shown(app),
        "snip" => snip::start(app),
        "unpin" => pin::close_all(app),
        "tools" => open_tools(app, None),
        "settings" => open_settings_window(app, None),
        "reset" => reset_position(app),
        "night" => overlay::toggle(app),
        "quit" => {
            persist(app);
            app.exit(0);
        }
        _ => {}
    }
}

#[tauri::command]
async fn kiwi_action(app: AppHandle, id: String) {
    menu_action(&app, &id);
}

#[tauri::command]
fn hide_kiwi(app: AppHandle) {
    hide(&app);
}

/// Kiwiti's right-click menu is showing (clicks outside it should close it).
static MENU_OPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
fn kiwi_menu_open(on: bool) {
    MENU_OPEN.store(on, Ordering::SeqCst);
}

/// Where the bird is, so clicks land on him and pass through elsewhere.
#[tauri::command]
fn set_hit_rects(app: AppHandle, rects: Vec<[f64; 4]>, avoid: Option<Vec<[f64; 4]>>) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let moved = {
        let mut hit = state.hit.lock().unwrap();
        let moved = match (hit.first(), rects.first()) {
            (Some(a), Some(b)) => (0..4).any(|i| (a[i] - b[i]).abs() > 1.5),
            (a, b) => a.is_some() != b.is_some(),
        };
        *hit = rects;
        moved
    };
    let moved = island::set_avoid(avoid.unwrap_or_default()) || moved;
    // The island follows the bird within his window too.
    if moved {
        island::place(&app);
    }
}

#[tauri::command]
fn open_settings(app: AppHandle) {
    open_settings_window(&app, None);
}

/// Windows 11 opens its own Snipping Tool on Print Screen ("Use the Print
/// screen key to open screen capture"), which beats Kiwiti to the key.
#[tauri::command]
fn prtsc_taken() -> bool {
    windows_owns_prtsc()
}

fn windows_owns_prtsc() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("reg")
            .args(["query", r"HKCU\Control Panel\Keyboard", "/v", "PrintScreenKeyForSnippingEnabled"])
            .creation_flags(0x0800_0000)
            .output();
        match out {
            // Missing: Windows 11's default, which is on.
            Ok(o) if o.status.success() => !String::from_utf8_lossy(&o.stdout).trim_end().ends_with("0x0"),
            _ => true,
        }
    }
    #[cfg(not(windows))]
    false
}

/// Turns that Windows setting off; only ever run from its button in Settings.
#[tauri::command]
fn free_prtsc(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let ok = std::process::Command::new("reg")
            .args(["add", r"HKCU\Control Panel\Keyboard", "/v", "PrintScreenKeyForSnippingEnabled", "/t", "REG_DWORD", "/d", "0", "/f"])
            .creation_flags(0x0800_0000)
            .status()
            .map_err(|e| e.to_string())?
            .success();
        if !ok {
            return Err("Windows didn't accept the change".into());
        }
        // Tell Windows to re-read keyboard settings, as its own Settings app does.
        unsafe {
            use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};
            let area: Vec<u16> = "Keyboard".encode_utf16().chain([0]).collect();
            let _ = SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, windows::Win32::Foundation::WPARAM(0), windows::Win32::Foundation::LPARAM(area.as_ptr() as isize), SMTO_ABORTIFHUNG, 500, None);
        }
    }
    keys::refresh(&app);
    Ok(())
}

#[tauri::command]
fn open_settings_page(app: AppHandle, page: String) {
    open_settings_window(&app, Some(&page));
}

/// Avatar menu: snip the screen.
#[tauri::command]
fn snip_screen(app: AppHandle) {
    snip::start(&app);
}

#[tauri::command]
fn library_list() -> Result<Vec<library::Book>, String> {
    library::list()
}

/// Opens a file picker and queues the chosen files for indexing.
#[tauri::command]
async fn library_add(app: AppHandle) -> Result<Vec<library::Book>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .set_title("Add references to Kiwiti")
        .add_filter("Books and notes", &library::FILE_TYPES)
        .blocking_pick_files()
        .unwrap_or_default();
    let paths: Vec<std::path::PathBuf> = picked.into_iter().filter_map(|f| f.into_path().ok()).collect();
    library::add(&paths)?;
    library::list()
}

#[tauri::command]
fn library_remove(id: i64) -> Result<Vec<library::Book>, String> {
    library::remove(id)?;
    library::list()
}

#[tauri::command]
fn open_toolbox(app: AppHandle, tab: Option<String>) {
    open_tools(&app, tab.as_deref());
}

/// Pops one tool out of the toolbox into its own window: a small floating
/// popup that stays on top ("pop"), or a full-screen workspace ("full").
/// "close" closes it; "dock" closes it and opens that tool in the toolbox.
/// One window per tool, reused if it's already open. Popping a tool out hides
/// the toolbox; closing the last popped tool brings it back.
static TOOLBOX_STEPPED_ASIDE: AtomicBool = AtomicBool::new(false);

fn popouts_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("popouts.json"))
}

/// The last spot (x, y, w, h, physical px) of a popped-out tool.
fn popout_spot(app: &AppHandle, tab: &str) -> Option<[i32; 4]> {
    let all: std::collections::HashMap<String, [i32; 4]> =
        serde_json::from_str(&std::fs::read_to_string(popouts_file(app)?).ok()?).ok()?;
    all.get(tab).copied()
}

/// Saves where a popped-out tool sits, so it opens there next time. Skips
/// full-screen and minimised windows.
fn remember_popout(app: &AppHandle, w: &WebviewWindow) {
    if w.is_maximized().unwrap_or(true) || w.is_minimized().unwrap_or(true) {
        return;
    }
    let (Some(path), Ok(p), Ok(s)) = (popouts_file(app), w.outer_position(), w.inner_size()) else { return };
    let tab = w.label().trim_start_matches("tool-").to_string();
    let mut all: std::collections::HashMap<String, [i32; 4]> =
        std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    all.insert(tab, [p.x, p.y, s.width as i32, s.height as i32]);
    if let Ok(t) = serde_json::to_string(&all) {
        let _ = std::fs::write(path, t);
    }
}

/// Saves once the window has been still for half a second (a drag fires many moves).
fn remember_popout_soon(app: &AppHandle, w: &WebviewWindow) {
    static GEN: AtomicU64 = AtomicU64::new(0);
    let me = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let (a, w) = (app.clone(), w.clone());
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        if GEN.load(Ordering::SeqCst) == me {
            remember_popout(&a, &w);
        }
    });
}

#[tauri::command]
async fn pop_tool(app: AppHandle, tab: String, mode: String) -> Result<(), String> {
    if tab.is_empty() || !tab.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("bad tool".into());
    }
    let label = format!("tool-{tab}");
    let full = mode == "full";
    let w = match app.get_webview_window(&label) {
        Some(w) if mode == "close" || mode == "dock" => {
            remember_popout(&app, &w);
            let _ = w.destroy();
            let others = app.webview_windows().keys().any(|l| l.starts_with("tool-") && *l != label);
            if mode == "dock" {
                TOOLBOX_STEPPED_ASIDE.store(false, Ordering::SeqCst);
                open_tools(&app, Some(&tab));
            } else if !others && TOOLBOX_STEPPED_ASIDE.swap(false, Ordering::SeqCst) {
                open_tools(&app, None);
            }
            return Ok(());
        }
        Some(w) => w,
        None if mode == "dock" => {
            open_tools(&app, Some(&tab));
            return Ok(());
        }
        None if mode == "close" => return Ok(()),
        None => {
            let w = tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App(format!("index.html#{label}:{mode}").into()))
                .title("Kiwiti")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .resizable(true)
                .min_inner_size(300.0, 260.0)
                .inner_size(400.0, 560.0)
                .visible(false)
                .build()
                .map_err(|e| e.to_string())?;
            // Where you left it last time; else next to the toolbox if it's up,
            // else centred on Kiwiti's screen.
            let saved = popout_spot(&app, &tab).filter(|r| is_on_a_monitor(&w, r[0] + 20, r[1] + 20));
            if let Some(r) = saved {
                let _ = w.set_size(tauri::PhysicalSize::new(r[2].max(300) as u32, r[3].max(260) as u32));
                let _ = w.set_position(PhysicalPosition::new(r[0], r[1]));
            }
            let tools = app.get_webview_window("tools").filter(|t| t.is_visible().unwrap_or(false));
            if let Some(t) = tools {
                if saved.is_none() {
                    if let (Ok(p), Ok(s)) = (t.outer_position(), t.outer_size()) {
                        let _ = w.set_position(PhysicalPosition::new(p.x + s.width as i32 / 6, p.y + s.height as i32 / 10));
                    }
                }
                let _ = t.hide();
                TOOLBOX_STEPPED_ASIDE.store(true, Ordering::SeqCst);
            } else if saved.is_some() {
            } else if let Some(m) = main_window(&app).and_then(|m| m.current_monitor().ok().flatten()) {
                if let Ok(sz) = w.outer_size() {
                    let a = m.work_area();
                    let x = a.position.x + (a.size.width as i32 - sz.width as i32) / 2;
                    let y = a.position.y + (a.size.height as i32 - sz.height as i32) / 2;
                    let _ = w.set_position(PhysicalPosition::new(x, y));
                }
            }
            let (a, me) = (app.clone(), w.clone());
            w.on_window_event(move |e| {
                if matches!(e, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
                    remember_popout_soon(&a, &me);
                }
            });
            w
        }
    };
    let _ = w.set_always_on_top(!full);
    if full {
        let _ = w.maximize();
    } else if w.is_maximized().unwrap_or(false) {
        let _ = w.unmaximize();
    }
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    Ok(())
}

#[tauri::command]
fn close_toolbox(app: AppHandle) {
    if let Some(w) = app.get_webview_window("tools") {
        let _ = w.hide();
    }
}

// ---------------------------------------------------------------- entry

pub fn run() {
    tauri::Builder::default()
        // Must come first: a second launch just summons the running parrot.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| match reader::from_args(&args) {
            Some(f) => reader::open(app, Some(f)),
            None => show(app),
        }))
        .register_asynchronous_uri_scheme_protocol("kpdf", |_ctx, req, responder| reader::serve(req.uri().to_string(), responder))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        on_shortcut(app, shortcut);
                    }
                })
                .build(),
        )
        // Windows opened later (pins, popped-out tools, notes) take the theme too.
        .on_page_load(|wv, _| {
            if let Some(st) = wv.app_handle().try_state::<AppState>() {
                let t = st.settings.lock().unwrap().theme.clone();
                if t != "system" {
                    let _ = wv.window().set_theme(theme_of(&t));
                }
            }
        })
        .setup(|app| {
            let path = app.path().app_config_dir()?.join("settings.json");
            let settings = read_settings(&path);
            // Same folder scripts/fetch-models.ps1 downloads Pdfium into.
            let models_dir = app.path().app_local_data_dir()?.join("models");
            reader::init(models_dir.clone());
            let args: Vec<String> = std::env::args().collect();
            if let Some(f) = reader::from_args(&args) {
                reader::open(app.handle(), Some(f));
            }
            library::start(
                app.handle().clone(),
                app.path().app_local_data_dir()?.join("library.db"),
                models_dir,
            );
            app.manage(AppState {
                settings: Mutex::new(settings.clone()),
                shortcuts: Mutex::new([None; KEYS]),
                path,
                dismiss_gen: AtomicU64::new(0),
                shown: AtomicBool::new(false),
                hit: Mutex::new(Vec::new()),
                away: AtomicBool::new(false),
            });
            // The windows are created only now (create: false in tauri.conf.json):
            // their pages call commands that need AppState the moment they load.
            for cfg in app.config().app.windows.clone() {
                tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?.build()?;
            }
            activity::start(app.handle());
            context::start(app.handle());
            supporter::start(app.handle());
            // The startup entry is named after the program, which was renamed from
            // Kiwi to Kiwiti: re-register it so a turned-on setting keeps working.
            if settings.launch_at_startup {
                let al = app.autolaunch();
                if !al.is_enabled().unwrap_or(false) {
                    let _ = al.enable();
                }
            }

            let handle = app.handle().clone();
            let [show_key, snip_key, tools_key, spot_key, night_key, card_key] = register_startup_shortcuts(&handle, &settings);
            {
                let state = handle.state::<AppState>();
                let mut guard = state.settings.lock().unwrap();
                let s = &mut *guard;
                for (slot, got) in [
                    (&mut s.show_hotkey, show_key),
                    (&mut s.snip_hotkey, snip_key),
                    (&mut s.tools_hotkey, tools_key),
                    (&mut s.spotlight_hotkey, spot_key),
                    (&mut s.night_hotkey, night_key),
                    (&mut s.card_hotkey, card_key),
                ] {
                    if let Some(k) = got {
                        *slot = k;
                    }
                }
            }

            place_main(&handle, &settings);
            build_tray(&handle)?;
            watch_cursor(handle.clone());
            edge::sync(&handle);
            music::watch(handle.clone());
            agenda::init(&handle);
            focus::init(&handle);
            apps::init();
            spotlight::setup(&handle);
            overlay::init(&handle);
            let theme = handle.state::<AppState>().settings.lock().unwrap().theme.clone();
            apply_theme(&handle, &theme);
            pin::restore(&handle);
            snip::setup(&handle);
            keys::start(&handle);
            updates::watch(&handle);
            phone::init(&handle, settings.phone);
            if settings.shown {
                show(&handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Moved(pos) if window.label() == "main" => {
                island::place(window.app_handle());
                if let Some(state) = window.try_state::<AppState>() {
                    if !state.away.load(Ordering::SeqCst) {
                        state.settings.lock().unwrap().position = Some((pos.x, pos.y));
                    }
                }
            }
            WindowEvent::Resized(_) if window.label() == "main" => island::place(window.app_handle()),
            // Closing settings or the toolbox just hides it, so reopening is instant.
            WindowEvent::CloseRequested { api, .. } if window.label() == "tools" => {
                api.prevent_close();
                let _ = window.hide();
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            spotlight::spotlight_local,
            spotlight::spotlight_books,
            spotlight::spotlight_web,
            spotlight::spotlight_open,
            spotlight::spotlight_hide,
            spotlight::spotlight_size,
            apps::app_icons,
            vault::vault_snip,
            open_spotlight,
            snip::snip_preview,
            snip::snip_dismiss,
            snip::snip_act,
            snip::paste_take,
            snip::snip_file,
            keys::paste_arm,
            pin::pin_image,
            pin::pin_zoom,
            pin::pin_close,
            pin::pin_ghost,
            pin::pin_desktop,
            vault::vault_list,
            vault::vault_image,
            vault::vault_open,
            kit::kit_pick,
            kit::kit_read,
            kit::kit_write,
            kit::kit_save,
            kit::kit_reveal,
            kit::kit_list,
            kit::kit_rename,
            kit::kit_recycle,
            kit::kit_hash,
            kit::kit_decode,
            kit::kit_grab,
            kit::kit_mixer,
            kit::kit_volume,
            kit::kit_output,
            pdf::pdf_stamp,
            pdf::pdf_words,
            vault::vault_thumb,
            vault::vault_ocr,
            vault::vault_update,
            vault::vault_delete,
            vault::vault_folder,
            vault::vault_pin,
            studio::studio_take,
            studio::studio_pin,
            studio::studio_vault,
            studio::studio_save,
            pdf::pdf_pick,
            pdf::pdf_info,
            pdf::pdf_run,
            weather::weather_now,
            anki::anki,
            web::web_peek,
            reader::reader_open,
            reader::reader_text,
            reader::reader_page_text,
            reader::reader_find,
            reader::reader_xref,
            reader::reader_pin,
            reader::reader_pick,
            reader::reader_pending,
            reader::open_reader,
            reader::reader_is_default,
            reader::reader_make_default,
            reader::reader_search,
            reader::reader_export,
            reader::reader_open_url,
            reader::reader_ocr,
            reader::reader_merge,
            reader::reader_extract,
            reader::reader_pick_many,
            get_settings,
            save_settings,
            hide_main,
            hide_kiwi,
            set_away,
            set_hit_rects,
            come_home,
            home_corner,
            open_settings,
            open_settings_page,
            prtsc_taken,
            free_prtsc,
            snip_screen,
            kiwi_action,
            library_list,
            library_add,
            library_remove,
            agenda::agenda_list,
            agenda::agenda_done,
            agenda::agenda_remove,
            agenda::agenda_add_task,
            agenda::agenda_start_timer,
            agenda::agenda_timer,
            agenda::agenda_add,
            focus::focus_state,
            focus::focus_pomo,
            focus::focus_watch,
            focus::focus_prefs,
            focus::focus_card,
            focus::focus_heat,
            dict::dict_define,
            dict::dict_get,
            pdf::peek_find,
            pdf::peek_page,
            pdf::pdf_thumb,
            pdf::pdf_thumbs,
            kiwi_menu_open,
            phoenix::phoenix_rise,
            focus::focus_page,
            desk::desk_windows,
            desk::desk_snap,
            desk::screen_pixel,
            desk::clip_state,
            desk::clip_watch,
            desk::clip_forget,
            desk::clip_copy,
            desk::clip_read,
            desk::clip_stack,
            lens::lens_open,
            lens::lens_close,
            lens::lens_mode,
            lens::lens_state,
            phoenix::phoenix_done,
            webpanel::web_panel,
            webpanel::web_panel_hide,
            pdf::pin_pdf_page,
            overlay::night_toggle,
            overlay::night_look,
            overlay::night_status,
            overlay::sticky_current,
            overlay::sticky_note,
            overlay::stickies_changed,
            music::music_now,
            music::music_control,
            music::music_open_app,
            island::island_fit,
            island::island_open,
            island::island_hit,
            supporter::supporter_tier,
            supporter::supporter_redeem, supporter::supporter_id, supporter::supporter_claim,
            phone::phone_info,
            phone::phone_new_code,
            phone::phone_hop,
            phone::phone_send,
            phone::phone_arrived,
            phone::phone_api,
            phone::phone_pocket_read,
            phone::phone_link_peers,
            phone::phone_look,
            phone::link_devices,
            phone::link_pair,
            phone::link_seen,
            phone::link_forget,
            phone::link_rename,
            store::store_get,
            store::store_set,
            open_toolbox,
            pop_tool,
            close_toolbox
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kiwiti");
}
