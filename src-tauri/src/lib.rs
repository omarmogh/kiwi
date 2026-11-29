//! Kiwi desktop shell: tray, global shortcuts, settings, and the parrot window.
//!
//! The parrot lives in a small transparent window on the desktop. Two
//! shortcuts: one shows or hides him, the other starts or ends a
//! conversation ("focus"). Out of focus he just potters about. The window
//! lets clicks through everywhere except on the bird itself.

mod agenda;
mod agent;
mod board;
mod brain;
mod chat;
mod focus;
mod island;
mod library;
mod music;
mod phone;
mod snip;
mod activity;
mod apps;
mod spotlight;
mod vault;
mod store;
mod sys;
mod updates;
mod voice;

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
    menu::{Menu, MenuItem, PredefinedMenuItem},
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

const MODES: [&str; 4] = ["eco", "balanced", "beast", "auto"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Start / end a conversation.
    pub summon_hotkey: String,
    /// Show / hide Kiwi on the desktop.
    pub show_hotkey: String,
    /// Transcript bubble over his head while he talks.
    pub speech_bubble: bool,
    /// Potters about (perch, book, apple, naps) while not in a conversation.
    pub desk_life: bool,
    /// Whether he was on the desktop when Kiwi last closed.
    pub shown: bool,
    /// eco | balanced | beast | auto
    pub mode: String,
    pub avatar_scale: f64,
    pub launch_at_startup: bool,
    /// Last physical position of the parrot window.
    pub position: Option<(i32, i32)>,
    /// "supertonic" (fast, default) or "kokoro" (optional download).
    pub voice_engine: String,
    /// Speaker id within the engine.
    pub voice: i32,
    /// Speech speed, 0.7 to 1.4.
    pub speech_rate: f32,
    /// Groq Orpheus voice used while online, or "off".
    pub online_voice: String,
    /// Microphone name; None means the Windows default.
    pub input_device: Option<String>,
    /// Local model served by Ollama, used offline.
    pub brain_model: String,
    /// "off" or a free online provider (see brain::PROVIDERS), used when reachable.
    pub online_provider: String,
    /// Online model id; empty means the provider's default.
    pub online_model: String,
    /// When a free limit runs out, carry on with the next free model
    /// (another model, then another provider with a saved key, then offline).
    pub auto_switch: bool,
    /// Open / close the chat window.
    pub chat_hotkey: String,
    /// Snip part of the screen and ask about it.
    pub snip_hotkey: String,
    /// Chat window model: "auto", a provider id, or "offline".
    pub chat_model: String,
    /// A little dance when a new song starts.
    pub music_dance: bool,
    /// Saying "Kiwi" while he talks stops him.
    pub wake_interrupt: bool,
    /// Key held while clicking him: click = talk, hold = chat ("ctrl", "alt", "shift" or "off").
    pub click_modifier: String,
    /// Minutes between water reminders; 0 = off.
    pub water_minutes: u32,
    /// Minutes between posture reminders; 0 = off.
    pub posture_minutes: u32,
    /// Volume of alarms, timers and reminders, 0-100.
    pub alert_volume: u32,
    /// Volume of his little cosmetic sounds (chirps, flaps, pops), 0-100.
    pub fx_volume: u32,
    /// Volume of his voice (online or on-device), 0-100.
    pub voice_volume: u32,
    /// Open / close the toolbox (Pomodoro, flashcards, calculators...).
    pub tools_hotkey: String,
    /// Opens Spotlight: apps, files, books, browser history, web suggestions.
    pub spotlight_hotkey: String,
    /// Google suggestions in Spotlight (sends what you type to Google).
    pub spotlight_web: bool,
    /// The live island next to him (timers, Pomodoro, the song playing).
    pub island: bool,
    /// The phone holder: serve Kiwi's phone app on the home Wi-Fi.
    pub phone: bool,
    /// Minutes of work without a break before a stand-up nudge; 0 = off.
    pub break_minutes: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            // Ctrl+Alt+Space is taken by the Claude desktop app's quick entry.
            summon_hotkey: "Ctrl+Alt+K".into(),
            show_hotkey: "Ctrl+Alt+H".into(),
            speech_bubble: true,
            desk_life: true,
            shown: true,
            mode: "auto".into(),
            avatar_scale: 1.0,
            launch_at_startup: false,
            position: None,
            voice_engine: "supertonic".into(),
            voice: 0,
            speech_rate: 1.0,
            online_voice: default_online_voice(),
            input_device: None,
            brain_model: "medgemma1.5".into(),
            online_provider: "off".into(),
            online_model: String::new(),
            auto_switch: true,
            chat_hotkey: "Ctrl+Alt+C".into(),
            snip_hotkey: "Ctrl+Alt+S".into(),
            chat_model: "auto".into(),
            music_dance: true,
            wake_interrupt: true,
            click_modifier: "ctrl".into(),
            water_minutes: 45,
            posture_minutes: 30,
            alert_volume: 70,
            fx_volume: 35,
            voice_volume: 100,
            tools_hotkey: "Ctrl+Alt+T".into(),
            spotlight_hotkey: "Alt+Space".into(),
            spotlight_web: true,
            island: true,
            phone: false,
            break_minutes: 90,
        }
    }
}

struct AppState {
    settings: Mutex<Settings>,
    /// Currently registered shortcuts, in ACTIONS order.
    shortcuts: Mutex<[Option<Shortcut>; 6]>,
    path: PathBuf,
    /// Bumped on every summon/dismiss so a stale fallback timer can't hide a
    /// window the user just summoned again.
    dismiss_gen: AtomicU64,
    voice: voice::Voice,
    /// On the desktop (or about to be).
    shown: AtomicBool,
    /// In a conversation.
    focused: AtomicBool,
    /// Clickable areas (the bird), logical pixels inside the window: x, y, w, h.
    hit: Mutex<Vec<[f64; 4]>>,
    /// Off on a perch at a screen edge: moves then aren't his new home.
    away: AtomicBool,
    /// A screen snip waiting for the chat window (PNG data URL).
    pending_snip: Mutex<Option<String>>,
}

fn default_online_voice() -> String {
    "hannah".into()
}

fn voice_config(s: &Settings) -> voice::VoiceConfig {
    voice::set_volume(s.voice_volume.min(100) as f32 / 100.0);
    voice::VoiceConfig {
        engine: s.voice_engine.clone(),
        voice: s.voice,
        rate: s.speech_rate,
        online_voice: s.online_voice.clone(),
        wake_interrupt: s.wake_interrupt,
        input_device: s.input_device.clone(),
        brain: brain::BrainConfig {
            offline_model: s.brain_model.clone(),
            online: online_config(s),
            threads: None,
        },
        // CPU threads for the on-device speech engines.
        threads: match s.mode.as_str() {
            "eco" => 2,
            "beast" => 6,
            _ => 4,
        },
    }
}

/// Online models for talking, best first: the chosen one, then (with
/// automatic switching) its spare models and every other provider with a
/// saved key. Empty when online is off.
fn online_config(s: &Settings) -> Vec<brain::Online> {
    if brain::provider(&s.online_provider).is_none() {
        return Vec::new();
    }
    let all = keyed_online(s);
    if s.auto_switch {
        all
    } else {
        all.into_iter().take(1).filter(|o| o.provider == s.online_provider).collect()
    }
}

/// Every online model with a saved key: the default provider's first.
pub(crate) fn keyed_online(s: &Settings) -> Vec<brain::Online> {
    let mut ids: Vec<&str> = brain::provider(&s.online_provider).map(|p| p.0).into_iter().collect();
    ids.extend(brain::PROVIDERS.iter().map(|p| p.0).filter(|p| *p != s.online_provider));
    let mut out = Vec::new();
    for id in ids {
        let Some(key) = api_key_entry(id).ok().and_then(|e| e.get_password().ok()) else { continue };
        let chosen = if id == s.online_provider { s.online_model.as_str() } else { "" };
        for model in brain::models_for(id, chosen) {
            out.push(brain::Online { provider: id.into(), model, key: key.clone() });
        }
    }
    out
}

pub(crate) fn saved_key_providers() -> Vec<String> {
    brain::PROVIDERS
        .iter()
        .filter(|p| api_key_entry(p.0).is_ok_and(|e| e.get_password().is_ok()))
        .map(|p| p.0.to_string())
        .collect()
}

fn api_key_entry(provider: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new("com.kiwi.companion", &format!("{provider}-api-key"))
}

// ---------------------------------------------------------------- settings file

fn read_settings(path: &Path) -> Settings {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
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
const ACTIONS: [&str; 6] = ["Talk", "Show / hide", "Chat", "Screen snip", "Toolbox", "Spotlight"];

fn hotkeys(s: &Settings) -> [&str; 6] {
    [&s.summon_hotkey, &s.show_hotkey, &s.chat_hotkey, &s.snip_hotkey, &s.tools_hotkey, &s.spotlight_hotkey]
}

/// Swap the registered shortcuts for the ones in `s`. The chat and snip
/// shortcuts may be left empty to turn them off.
/// The state lock is never held while talking to the OS, so the shortcut
/// handler (which also takes the lock) can't deadlock with this.
fn apply_shortcuts(app: &AppHandle, s: &Settings) -> Result<(), String> {
    let mut wanted: [Option<Shortcut>; 6] = [None; 6];
    for (i, text) in hotkeys(s).into_iter().enumerate() {
        if text.is_empty() && i >= 2 {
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
/// holds can't leave Kiwi without the others. Each tries the saved key, then
/// the default, then a few spares. Returns what actually worked.
fn register_startup_shortcuts(app: &AppHandle, s: &Settings) -> [Option<String>; 6] {
    let gs = app.global_shortcut();
    let d = Settings::default();
    let spares: [[&str; 2]; 6] = [
        ["Ctrl+Alt+P", "Ctrl+Shift+Space"],
        ["Ctrl+Alt+J", "Ctrl+Shift+H"],
        ["Ctrl+Alt+M", "Ctrl+Shift+K"],
        ["Ctrl+Alt+X", "Ctrl+Shift+X"],
        ["Ctrl+Alt+O", "Ctrl+Alt+Y"],
        ["Ctrl+Alt+F", "Ctrl+Alt+G"],
    ];
    let (mine, defaults) = (hotkeys(s), hotkeys(&d));
    let mut taken: [Option<Shortcut>; 6] = [None; 6];
    let mut names: [Option<String>; 6] = Default::default();
    for i in 0..6 {
        if mine[i].is_empty() && i >= 2 {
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
    let keys = *app.state::<AppState>().shortcuts.lock().unwrap();
    match keys.iter().position(|k| k.as_ref() == Some(pressed)) {
        Some(0) => toggle_talk(app),
        Some(1) => toggle_shown(app),
        Some(2) => chat::toggle(app),
        Some(3) => snip::start(app),
        Some(4) => toggle_tools(app),
        Some(5) => spotlight::toggle(app),
        _ => {}
    }
}

// ---------------------------------------------------------------- parrot window

pub(crate) fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// Puts Kiwi on the desktop without taking keyboard focus from your work.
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

/// Starts a conversation: he turns to you and listens.
fn focus(app: &AppHandle) {
    show(app);
    let state = app.state::<AppState>();
    state.focused.store(true, Ordering::SeqCst);
    let _ = app.emit("kiwi://summon", ());
    state.voice.start();
}

/// Ends the conversation (shortcut, or nothing said for a while); he goes
/// back to whatever he was doing.
pub(crate) fn unfocus(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.voice.stop();
    if state.focused.swap(false, Ordering::SeqCst) {
        let _ = app.emit("kiwi://unfocus", ());
    }
}

fn toggle_talk(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !state.focused.load(Ordering::SeqCst) {
        return focus(app);
    }
    // While he talks or thinks, the shortcut interrupts instead of ending.
    if matches!(state.voice.phase(), voice::Phase::Thinking | voice::Phase::Speaking) {
        state.voice.interrupt();
    } else {
        unfocus(app);
    }
}

fn toggle_shown(app: &AppHandle) {
    if app.state::<AppState>().shown.load(Ordering::SeqCst) {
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
    unfocus(app);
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
    unfocus(app); // closes the microphone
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
        let mut geometry: [Option<(f64, f64, f64, f64, f64)>; 2] = [None; 2]; // x, y, w, h, scale
        let mut tick = 0u32;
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
                // The island moves with him, so it's re-read more often.
                if geometry[i].is_none() || tick % if i == 0 { 10 } else { 4 } == 0 {
                    if let (Ok(p), Ok(sz), Ok(sf)) = (w.outer_position(), w.outer_size(), w.scale_factor()) {
                        geometry[i] = Some((p.x as f64, p.y as f64, sz.width as f64, sz.height as f64, sf));
                    }
                }
                let Some((wx, wy, ww, wh, sf)) = geometry[i] else { continue };
                let (x, y) = ((c.x - wx) / sf, (c.y - wy) / sf);
                let inside = c.x >= wx && c.y >= wy && c.x < wx + ww && c.y < wy + wh;
                let rects = if i == 0 { state.hit.lock().unwrap().clone() } else { island::hit() };
                let over = inside && rects.iter().any(|r| x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3]);
                if ignoring[i] != Some(!over) && w.set_ignore_cursor_events(!over).is_ok() {
                    ignoring[i] = Some(!over);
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

/// His spot: the bottom-left or bottom-right corner (whichever is nearer to
/// `at`, the window's top-left) of the screen `at` is on, standing on the
/// taskbar. Without `at`: bottom-right of the main screen.
fn corner(w: &WebviewWindow, scale: f64, at: Option<(i32, i32)>) -> Option<(i32, i32)> {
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
    let left = at.is_some_and(|(x, _)| x + ww / 2 < p.x + s.width as i32 / 2);
    let x = if left { p.x + gap } else { p.x + s.width as i32 - ww - gap };
    Some((x, p.y + s.height as i32 - wh))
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
    let scale = app.state::<AppState>().settings.lock().unwrap().avatar_scale;
    let p = w.outer_position().ok()?;
    corner(&w, scale, Some((p.x, p.y)))
}

fn place_main(app: &AppHandle, s: &Settings) {
    let Some(w) = main_window(app) else { return };
    let _ = w.set_size(window_size(s.avatar_scale));
    // He lives in a bottom corner: the one nearest to where he last was.
    match s.position.filter(|&(x, y)| is_on_a_monitor(&w, x, y)).and_then(|at| corner(&w, s.avatar_scale, Some(at))) {
        Some((x, y)) => {
            let _ = w.set_position(PhysicalPosition::new(x, y));
        }
        None => default_position(&w, s.avatar_scale),
    }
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
        // Next to Kiwi's screen, centred.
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

fn open_settings_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

// ---------------------------------------------------------------- tray

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let talk = MenuItem::with_id(app, "talk", "Talk to Kiwi", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Show / hide Kiwi", true, None::<&str>)?;
    let chat = MenuItem::with_id(app, "chat", "Chat with Kiwi", true, None::<&str>)?;
    let snip = MenuItem::with_id(app, "snip", "Snip the screen and ask", true, None::<&str>)?;
    let vault = MenuItem::with_id(app, "vault", "Snip to vault", true, None::<&str>)?;
    let tools = MenuItem::with_id(app, "tools", "Toolbox", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
    let reset = MenuItem::with_id(app, "reset", "Reset position", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Kiwi", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&talk, &chat, &snip, &vault, &tools, &toggle, &settings, &reset, &sep, &quit])?;

    let mut tray = TrayIconBuilder::with_id("kiwi")
        .tooltip("Kiwi")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "talk" => toggle_talk(app),
            "toggle" => toggle_shown(app),
            "chat" => chat::open(app, false),
            "snip" => snip::start(app),
            "vault" => snip::start_to(app, true),
            "tools" => open_tools(app, None),
            "settings" => open_settings_window(app),
            "reset" => reset_position(app),
            "quit" => {
                persist(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_shown(tray.app_handle());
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
    Err("Kiwi is still starting".into())
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    let state = app.state::<AppState>();
    let old = state.settings.lock().unwrap().clone();

    let mut new = settings;
    new.position = old.position;
    new.avatar_scale = new.avatar_scale.clamp(0.6, 2.0);
    new.summon_hotkey = new.summon_hotkey.trim().to_string();
    new.show_hotkey = new.show_hotkey.trim().to_string();
    new.chat_hotkey = new.chat_hotkey.trim().to_string();
    new.snip_hotkey = new.snip_hotkey.trim().to_string();
    new.tools_hotkey = new.tools_hotkey.trim().to_string();
    new.spotlight_hotkey = new.spotlight_hotkey.trim().to_string();
    new.water_minutes = new.water_minutes.min(240);
    new.posture_minutes = new.posture_minutes.min(240);
    new.break_minutes = new.break_minutes.min(240);
    if !["auto", "offline"].contains(&new.chat_model.as_str()) && brain::provider(&new.chat_model).is_none() {
        new.chat_model = "auto".into();
    }
    new.shown = old.shown;
    new.speech_rate = new.speech_rate.clamp(0.7, 1.4);
    if new.online_voice != "off" && !brain::ORPHEUS_VOICES.contains(&new.online_voice.as_str()) {
        return Err(format!("Unknown online voice \"{}\".", new.online_voice));
    }
    new.voice = new.voice.clamp(0, 10);
    if !voice::ENGINES.contains(&new.voice_engine.as_str()) {
        return Err(format!("Unknown voice engine \"{}\".", new.voice_engine));
    }
    if new.voice_engine != old.voice_engine && !state.voice.engine_installed(&new.voice_engine) {
        let flag = if new.voice_engine == "kokoro" { "-Kokoro" } else { "" };
        return Err(format!(
            "That voice isn't downloaded yet. Run scripts/fetch-models.ps1 {flag} on unmetered Wi-Fi."
        ));
    }
    new.brain_model = new.brain_model.trim().to_string();
    if new.brain_model.is_empty() {
        new.brain_model = Settings::default().brain_model;
    }
    if new.online_provider != "off" && brain::provider(&new.online_provider).is_none() {
        return Err(format!("Unknown online provider \"{}\".", new.online_provider));
    }
    new.online_model = new.online_model.trim().to_string();
    if !MODES.contains(&new.mode.as_str()) {
        return Err(format!("Unknown mode \"{}\".", new.mode));
    }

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
            let _ = w.set_size(window_size(new.avatar_scale));
        }
    }

    *state.settings.lock().unwrap() = new.clone();
    brain::wake_all();
    state.voice.configure(voice_config(&new));
    write_settings(&state.path, &new)?;
    let _ = app.emit("kiwi://settings", &new);
    island::place(&app);
    phone::set_enabled(new.phone);
    Ok(new)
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

#[tauri::command]
fn hide_kiwi(app: AppHandle) {
    hide(&app);
}

#[tauri::command]
fn talk(app: AppHandle) {
    toggle_talk(&app);
}

/// Where the bird is, so clicks land on him and pass through elsewhere.
#[tauri::command]
fn set_hit_rects(app: AppHandle, rects: Vec<[f64; 4]>) {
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
    // The island follows the bird within his window too.
    if moved {
        island::place(&app);
    }
}

/// Speech bubble on/off from the parrot's menu.
#[tauri::command]
fn set_speech_bubble(app: AppHandle, on: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let s = {
        let mut s = state.settings.lock().unwrap();
        s.speech_bubble = on;
        s.clone()
    };
    write_settings(&state.path, &s)?;
    let _ = app.emit("kiwi://settings", &s);
    Ok(())
}

#[tauri::command]
fn open_settings(app: AppHandle) {
    open_settings_window(&app);
}

/// Settings window "preview" buttons: show the parrot in a given state.
#[tauri::command]
fn preview_state(app: AppHandle, state: String) {
    show(&app);
    let _ = app.emit("kiwi://preview", state);
}

#[tauri::command]
fn list_input_devices() -> Vec<String> {
    voice::input_device_names()
}

#[tauri::command]
fn voice_status(app: AppHandle) -> voice::VoiceStatus {
    app.state::<AppState>().voice.status()
}

/// Loads newly downloaded voice models without a restart.
pub(crate) fn reload_voice(app: &AppHandle) {
    let state = app.state::<AppState>();
    let s = state.settings.lock().unwrap().clone();
    state.voice.configure(voice_config(&s));
}

#[tauri::command]
fn test_voice(app: AppHandle) {
    app.state::<AppState>().voice.say("Hi, I'm Kiwi. Ready when you are.".into());
}

/// Saves (or, when `key` is empty, removes) a free-tier API key in Windows
/// Credential Manager. The key never goes back to the settings page.
#[tauri::command]
fn set_api_key(app: AppHandle, provider: String, key: String) -> Result<(), String> {
    let (id, _, _) = brain::provider(&provider).ok_or("Unknown online provider.")?;
    let entry = api_key_entry(id).map_err(|e| e.to_string())?;
    let key = key.trim();
    if key.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(format!("Couldn't remove the key: {e}")),
        }
    } else {
        entry.set_password(key).map_err(|e| format!("Couldn't save the key: {e}"))?;
    }
    brain::wake_all();
    let state = app.state::<AppState>();
    let s = state.settings.lock().unwrap().clone();
    state.voice.configure(voice_config(&s));
    Ok(())
}

/// Which providers have a saved key.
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
        .set_title("Add references to Kiwi")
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
fn api_keys_saved() -> Vec<String> {
    saved_key_providers()
}

#[tauri::command]
fn open_toolbox(app: AppHandle, tab: Option<String>) {
    open_tools(&app, tab.as_deref());
}

#[tauri::command]
fn close_toolbox(app: AppHandle) {
    if let Some(w) = app.get_webview_window("tools") {
        let _ = w.hide();
    }
}

#[tauri::command]
fn open_chat(app: AppHandle) {
    chat::open(&app, false);
}

/// Where the chat window is, if open (the parrot page asks after a reload).
#[tauri::command]
fn chat_geometry(app: AppHandle) -> Option<chat::Geometry> {
    chat::is_open(&app).then(|| chat::geometry(&app)).flatten()
}

// ---------------------------------------------------------------- entry

pub fn run() {
    tauri::Builder::default()
        // Must come first: a second launch just summons the running parrot.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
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
        .setup(|app| {
            let path = app.path().app_config_dir()?.join("settings.json");
            let settings = read_settings(&path);
            // Same folder scripts/fetch-models.ps1 downloads into.
            let models_dir = app.path().app_local_data_dir()?.join("models");
            library::start(
                app.handle().clone(),
                app.path().app_local_data_dir()?.join("library.db"),
                models_dir.clone(),
            );
            let voice = voice::Voice::spawn(app.handle().clone(), models_dir, voice_config(&settings));
            app.manage(AppState {
                settings: Mutex::new(settings.clone()),
                shortcuts: Mutex::new([None; 6]),
                path,
                dismiss_gen: AtomicU64::new(0),
                voice,
                shown: AtomicBool::new(false),
                focused: AtomicBool::new(false),
                hit: Mutex::new(Vec::new()),
                away: AtomicBool::new(false),
                pending_snip: Mutex::new(None),
            });
            // The windows are created only now (create: false in tauri.conf.json):
            // their pages call commands that need AppState the moment they load.
            for cfg in app.config().app.windows.clone() {
                tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?.build()?;
            }
            board::setup(app.handle());
            activity::start(app.handle());

            let handle = app.handle().clone();
            let [talk, show_key, chat_key, snip_key, tools_key, spot_key] = register_startup_shortcuts(&handle, &settings);
            {
                let state = handle.state::<AppState>();
                let mut guard = state.settings.lock().unwrap();
                let s = &mut *guard;
                for (slot, got) in [
                    (&mut s.summon_hotkey, talk),
                    (&mut s.show_hotkey, show_key),
                    (&mut s.chat_hotkey, chat_key),
                    (&mut s.snip_hotkey, snip_key),
                    (&mut s.tools_hotkey, tools_key),
                    (&mut s.spotlight_hotkey, spot_key),
                ] {
                    if let Some(k) = got {
                        *slot = k;
                    }
                }
            }

            place_main(&handle, &settings);
            build_tray(&handle)?;
            watch_cursor(handle.clone());
            music::watch(handle.clone());
            agenda::init(&handle);
            focus::init(&handle);
            apps::init();
            agent::init(&handle);
            spotlight::setup(&handle);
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
            WindowEvent::Moved(_) if window.label() == "chat" => chat::moved(window.app_handle()),
            WindowEvent::CloseRequested { api, .. } if window.label() == "chat" => {
                api.prevent_close();
                chat::close(window.app_handle());
            }
            // Closing settings or the toolbox just hides it, so reopening is instant.
            WindowEvent::CloseRequested { api, .. } if matches!(window.label(), "settings" | "tools") => {
                api.prevent_close();
                let _ = window.hide();
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            spotlight::spotlight_local,
            spotlight::spotlight_books,
            spotlight::spotlight_browser,
            spotlight::spotlight_web,
            spotlight::spotlight_open,
            spotlight::spotlight_hide,
            spotlight::spotlight_size,
            board::open_board,
            vault::vault_snip,
            vault::vault_list,
            vault::vault_image,
            vault::vault_update,
            vault::vault_delete,
            vault::vault_folder,
            board::board_make,
            board::board_change,
            board::board_image,
            board::board_save,
            board::board_list,
            board::board_load,
            board::board_delete,
            get_settings,
            save_settings,
            hide_main,
            hide_kiwi,
            set_away,
            talk,
            set_hit_rects,
            come_home,
            home_corner,
            set_speech_bubble,
            open_settings,
            preview_state,
            list_input_devices,
            voice_status,
            test_voice,
            updates::download_models,
            set_api_key,
            api_keys_saved,
            library_list,
            library_add,
            library_remove,
            open_chat,
            chat_geometry,
            chat::chat_send,
            chat::chat_stop,
            chat::chat_close,
            chat::chat_take_snip,
            chat::chat_snip,
            agenda::agenda_list,
            agenda::agenda_done,
            agenda::agenda_remove,
            agenda::agenda_add_task,
            chat::chat_models,
            agenda::agenda_start_timer,
            agenda::agenda_timer,
            agenda::agenda_add,
            focus::focus_state,
            focus::focus_pomo,
            focus::focus_watch,
            focus::focus_prefs,
            music::music_now,
            music::music_control,
            music::music_open_app,
            island::island_fit,
            island::island_hit,
            phone::phone_info,
            phone::phone_new_code,
            phone::phone_hop,
            phone::phone_arrived,
            store::store_get,
            store::store_set,
            open_toolbox,
            close_toolbox
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kiwi");
}
