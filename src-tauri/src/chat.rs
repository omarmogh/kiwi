//! The chat window: a small text chat with Kiwi in a screen corner. He flies
//! over to stand on top of it and taps at his phone while he answers.

use crate::{brain, AppState};
use serde::Serialize;
use std::{
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

/// Bumped by every new message or stop, so an old answer stops streaming.
static GEN: AtomicU64 = AtomicU64::new(0);
/// Gap from the screen edges, logical pixels.
const MARGIN: f64 = 16.0;
/// Room above the box for Kiwi to stand, logical pixels.
const HEADROOM: f64 = 150.0;

#[derive(Clone, Serialize)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

#[derive(Clone, Serialize)]
struct Delta {
    id: u64,
    text: String,
}

#[derive(Clone, Serialize)]
struct Done {
    id: u64,
    model: String,
    error: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct ModelChoice {
    id: String,
    label: String,
    ready: bool,
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("chat")
}

pub fn is_open(app: &AppHandle) -> bool {
    window(app).is_some_and(|w| w.is_visible().unwrap_or(false))
}

pub fn geometry(app: &AppHandle) -> Option<Geometry> {
    let w = window(app)?;
    let p = w.outer_position().ok()?;
    let s = w.outer_size().ok()?;
    Some(Geometry { x: p.x, y: p.y, w: s.width, h: s.height })
}

/// Bottom-right corner of the screen Kiwi is on.
fn place(app: &AppHandle, w: &WebviewWindow) {
    let monitor = crate::main_window(app)
        .and_then(|m| m.current_monitor().ok().flatten())
        .or_else(|| w.primary_monitor().ok().flatten());
    let Some(m) = monitor else { return };
    let sf = m.scale_factor();
    let area = m.work_area();
    let Ok(size) = w.outer_size() else { return };
    let x = area.position.x + area.size.width as i32 - size.width as i32 - (MARGIN * sf) as i32;
    let mut y = area.position.y + area.size.height as i32 - size.height as i32 - (MARGIN * sf) as i32;
    y = y.max(area.position.y + (HEADROOM * sf) as i32);
    let _ = w.set_position(PhysicalPosition::new(x, y));
}

/// Opens the chat (or brings it forward). `snip`: a screen snip is waiting.
pub fn open(app: &AppHandle, snip: bool) {
    let Some(w) = window(app) else { return };
    let was_open = is_open(app);
    if !was_open {
        place(app, &w);
        crate::show(app);
    }
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    if !was_open {
        if let Some(g) = geometry(app) {
            let _ = app.emit_to("main", "kiwi://chat", g);
        }
    }
    let _ = app.emit_to("chat", "chat://opened", snip);
}

pub fn toggle(app: &AppHandle) {
    if is_open(app) {
        close(app);
    } else {
        open(app, false);
    }
}

pub fn close(app: &AppHandle) {
    GEN.fetch_add(1, Ordering::SeqCst);
    if let Some(w) = window(app) {
        let _ = w.hide();
    }
    let _ = app.emit_to("main", "kiwi://texting", false);
    let _ = app.emit_to("main", "kiwi://chat-closed", ());
}

/// The chat window moved: Kiwi follows.
pub fn moved(app: &AppHandle) {
    if is_open(app) {
        if let Some(g) = geometry(app) {
            let _ = app.emit_to("main", "kiwi://chat", g);
        }
    }
}

#[tauri::command]
pub fn chat_close(app: AppHandle) {
    close(&app);
}

#[tauri::command]
pub fn chat_stop(app: AppHandle) {
    GEN.fetch_add(1, Ordering::SeqCst);
    let _ = app.emit_to("main", "kiwi://texting", false);
}

/// A screen snip waiting for the chat window, as a data URL.
#[tauri::command]
pub fn chat_take_snip(app: AppHandle) -> Option<String> {
    app.try_state::<AppState>()?.pending_snip.lock().unwrap().take()
}

#[tauri::command]
pub fn chat_snip(app: AppHandle) {
    crate::snip::start(&app);
}

/// Models offered in the chat window's picker.
#[tauri::command]
pub fn chat_models() -> Vec<ModelChoice> {
    let keys = crate::saved_key_providers();
    let mut out = vec![ModelChoice { id: "auto".into(), label: "Auto (best free model)".into(), ready: true }];
    for (id, name) in [("gemini", "Gemini"), ("groq", "Groq"), ("openrouter", "OpenRouter")] {
        out.push(ModelChoice { id: id.into(), label: name.into(), ready: keys.iter().any(|k| k == id) });
    }
    out.push(ModelChoice { id: "offline".into(), label: "On this laptop".into(), ready: true });
    out
}

/// Sends the conversation; the answer streams back as chat://delta events
/// and ends with chat://done.
#[tauri::command]
pub fn chat_send(app: AppHandle, id: u64, model: String, messages: Vec<brain::ChatMsg>) {
    let gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let all = crate::keyed_online(&s);
    let images = messages.iter().any(|m| !m.images.is_empty());
    let cands = brain::chat_candidates(&all, &model, images);
    let offline = s.brain_model.clone();
    let _ = app.emit_to("main", "kiwi://texting", true);
    let online = !cands.is_empty();
    thread::spawn(move || {
        let cancelled = || GEN.load(Ordering::SeqCst) != gen;
        // Everyday commands ("set a timer for 10 min", "open spotify") need no model.
        let last = messages.last().filter(|m| m.role == "user" && m.images.is_empty());
        if let Some(answer) = last.and_then(|m| crate::agent::quick(&m.text, online)) {
            let _ = app.emit_to("chat", "chat://delta", Delta { id, text: answer });
            let _ = app.emit_to("chat", "chat://done", Done { id, model: "Kiwi · quick command".into(), error: None });
            let _ = app.emit_to("main", "kiwi://texting", false);
            return;
        }
        let mut buf = String::new();
        let mut last = Instant::now();
        let flush = |buf: &mut String| {
            if !buf.is_empty() {
                let _ = app.emit_to("chat", "chat://delta", Delta { id, text: std::mem::take(buf) });
            }
        };
        let app2 = app.clone();
        let mut on_event = move |e: brain::Event| {
            let (event, text) = match e {
                brain::Event::Status(t) => ("chat://status", t),
                brain::Event::Action(t) => ("chat://action", t),
            };
            let _ = app2.emit_to("chat", event, Delta { id, text });
        };
        let r = brain::chat(&cands, &offline, &messages, &cancelled, &mut |p| {
            buf.push_str(p);
            // A few updates a second is smooth and keeps the window light.
            if last.elapsed() > Duration::from_millis(50) {
                flush(&mut buf);
                last = Instant::now();
            }
            !cancelled()
        }, &mut on_event);
        flush(&mut buf);
        let (model, error) = match r {
            Ok(m) => (m, None),
            Err(e) => (String::new(), Some(e)),
        };
        let _ = app.emit_to("chat", "chat://done", Done { id, model, error });
        if !cancelled() {
            let _ = app.emit_to("main", "kiwi://texting", false);
        }
    });
}
