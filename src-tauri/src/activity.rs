//! How you're working, never what: only "has there been input", "did the
//! mouse move" and which app is in front. No keys are read or logged.
//!
//! - `kiwi://scribble` (bool): fast typing in a notes app (Word, Notion,
//!   Anki...) starts or stops, so Kiwiti scribbles along on his notepad.
//! - `kiwi://stretch`: you've worked `break_minutes` without a 5-minute
//!   break. Once per stretch of work, never twice in a row.
//! - `kiwi://welcome` (minutes away): you came back from that break, or
//!   from 30+ minutes away (lunch, a lecture, the night).
//!
//! Plain utility: nothing here touches the AI modules.

use crate::sys;
use std::{
    collections::VecDeque,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

/// Apps where fast typing means writing notes.
const NOTE_APPS: [&str; 7] = ["winword", "notion", "anki", "obsidian", "onenote", "onenoteim", "notepad"];
const TICK: Duration = Duration::from_millis(500);
/// A break: this long without any input.
const BREAK_MS: u64 = 5 * 60 * 1000;
/// Away long enough for a proper hello.
const AWAY_MS: u64 = 30 * 60 * 1000;
/// Samples (500 ms) looked at for typing: 4 s.
const WINDOW: usize = 8;

pub fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || watch(app));
}

fn break_minutes(app: &AppHandle) -> u64 {
    app.try_state::<crate::AppState>()
        .map(|s| s.settings.lock().unwrap().break_minutes as u64)
        .unwrap_or(90)
}

fn watch(app: AppHandle) {
    let mut last_idle = sys::idle_ms();
    let mut last_pos = sys::cursor();
    let mut keyish: VecDeque<bool> = VecDeque::with_capacity(WINDOW);
    let mut typing = false;
    let mut in_app = false;
    let mut app_checked = Instant::now() - Duration::from_secs(10);
    // Work streak: when it started, and whether we've nudged this one.
    let mut since: Option<Instant> = None;
    let mut nudged = false;
    let mut on_break = false;
    // The longest idle seen in this absence.
    let mut away_ms = 0u64;

    loop {
        // Unplugged or out of sight for a fullscreen app: look less often.
        let slow = crate::context::on_battery() || crate::context::quiet();
        thread::sleep(if slow { TICK * 3 } else { TICK });
        let idle = sys::idle_ms();
        let pos = sys::cursor();
        // New input since the last look, and the mouse stayed put: keys.
        let input = idle < last_idle || idle < TICK.as_millis() as u64;
        let moved = pos != last_pos;
        last_idle = idle;
        last_pos = pos;
        if keyish.len() == WINDOW {
            keyish.pop_front();
        }
        keyish.push_back(input && !moved);
        let keys = keyish.iter().filter(|k| **k).count();

        if (keys >= 6 || typing)
            && app_checked.elapsed() > Duration::from_secs(2) {
                app_checked = Instant::now();
                let exe = sys::foreground_exe();
                in_app = NOTE_APPS.contains(&exe.as_str());
            }
        let now_typing = if typing { keys >= 2 && in_app } else { keys >= 6 && in_app };
        if now_typing != typing {
            typing = now_typing;
            let _ = app.emit("kiwi://scribble", typing);
        }

        // Breaks.
        if idle >= BREAK_MS {
            away_ms = away_ms.max(idle);
            since = None;
            if nudged {
                on_break = true;
            }
            continue;
        }
        if (on_break || away_ms >= AWAY_MS) && idle < 2000 {
            on_break = false;
            nudged = false;
            let _ = app.emit("kiwi://welcome", away_ms / 60_000);
        }
        if idle < 2000 {
            away_ms = 0;
        }
        let start = *since.get_or_insert_with(|| Instant::now() - Duration::from_millis(idle));
        let mins = break_minutes(&app);
        if mins > 0 && !nudged && start.elapsed() >= Duration::from_secs(mins * 60) {
            nudged = true;
            let _ = app.emit("kiwi://stretch", ());
        }
    }
}
