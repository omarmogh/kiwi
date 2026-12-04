//! Pomodoro and the stopwatch (count-up), plus how long you studied each day.
//! Kept in `focus.json`; ticks once a second; when a phase ends Kiwi tells
//! you and the next one starts (or waits, if auto-start is off).

use crate::sys;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Mutex, OnceLock},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Prefs {
    pub focus_min: u32,
    pub short_min: u32,
    pub long_min: u32,
    /// Focus rounds before a long break.
    pub rounds: u32,
    /// Start the next phase on its own.
    pub auto_start: bool,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { focus_min: 25, short_min: 5, long_min: 15, rounds: 4, auto_start: true }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Pomo {
    /// "focus", "short" or "long".
    pub phase: String,
    /// When this phase ends, UTC ms (ignored while paused).
    pub ends: i64,
    pub length: i64,
    /// ms left, while paused.
    pub paused: Option<i64>,
    /// Which focus round (1..=rounds).
    pub round: u32,
    pub label: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Watch {
    /// When it would have started had it never paused, UTC ms.
    pub start: i64,
    /// Elapsed ms, while paused.
    pub paused: Option<i64>,
    /// Elapsed ms at each lap.
    pub laps: Vec<i64>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Day {
    pub minutes: f64,
    pub pomodoros: u32,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct State {
    prefs: Prefs,
    pomo: Option<Pomo>,
    watch: Option<Watch>,
    /// "YYYY-MM-DD" -> what you did that day.
    days: BTreeMap<String, Day>,
    /// Focus minutes by weekday x hour (7 x 24, Sunday first), credited
    /// at the hour a sprint or count-up session ends.
    heat: Vec<f64>,
    /// Flashcards answered by weekday x hour.
    cards: Vec<u32>,
}

/// When in the week you actually get work done.
#[derive(Clone, Serialize)]
pub struct Heat {
    pub focus: Vec<f64>,
    pub cards: Vec<u32>,
}

/// Index into a 7 x 24 heat grid for this moment.
fn slot(ms: i64) -> usize {
    let (.., h, _, wd) = sys::local_parts(ms);
    (wd * 24 + h) as usize
}

/// What the pages show.
#[derive(Clone, Serialize)]
pub struct View {
    pub prefs: Prefs,
    pub pomo: Option<Pomo>,
    pub watch: Option<Watch>,
    pub today: Day,
    /// Days in a row with some focus, up to today (or yesterday).
    pub streak: u32,
    /// The last 7 days, oldest first: (weekday letter, minutes).
    pub week: Vec<(String, f64)>,
    pub now: i64,
    /// This focus sprint's output so far: [cards answered, pages read].
    pub out: [u32; 2],
}

#[derive(Clone, Serialize)]
struct Alarm {
    id: u64,
    kind: String,
    text: String,
    late: bool,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);
/// Output counted during the current focus sprint (memory only).
static OUT: Mutex<[u32; 2]> = Mutex::new([0, 0]);
static PATH: OnceLock<PathBuf> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();

/// A Pomodoro focus phase is running (not paused, not a break).
pub fn in_focus() -> bool {
    STATE.lock().unwrap().as_ref().and_then(|s| s.pomo.as_ref()).is_some_and(|p| p.phase == "focus" && p.paused.is_none())
}

pub fn init(app: &AppHandle) {
    let mut st = State::default();
    if let Ok(dir) = app.path().app_config_dir() {
        let path = dir.join("focus.json");
        if let Some(s) = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()) {
            st = s;
        }
        let _ = PATH.set(path);
    }
    *STATE.lock().unwrap() = Some(st);
    let _ = APP.set(app.clone());
    thread::spawn(|| loop {
        tick();
        thread::sleep(Duration::from_secs(1));
    });
}

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    let mut g = STATE.lock().unwrap();
    let st = g.get_or_insert_with(State::default);
    f(st)
}

fn save(st: &State) {
    if let Some(p) = PATH.get() {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string_pretty(st) {
            let _ = std::fs::write(p, text);
        }
    }
}

fn changed() {
    if let Some(app) = APP.get() {
        let _ = app.emit("kiwi://focus", view());
    }
}

fn day_key(ms: i64) -> String {
    let (y, m, d, ..) = sys::local_parts(ms);
    format!("{y:04}-{m:02}-{d:02}")
}

fn credit(st: &mut State, ms: i64, pomodoro: bool) {
    let now = sys::now_ms();
    st.heat.resize(168, 0.0);
    st.heat[slot(now)] += ms as f64 / 60_000.0;
    let d = st.days.entry(day_key(now)).or_default();
    d.minutes += ms as f64 / 60_000.0;
    if pomodoro {
        d.pomodoros += 1;
    }
}

fn phase_len(p: &Prefs, phase: &str) -> i64 {
    let min = match phase {
        "short" => p.short_min,
        "long" => p.long_min,
        _ => p.focus_min,
    };
    min.clamp(1, 240) as i64 * 60_000
}

fn phase_name(phase: &str, min: i64) -> String {
    match phase {
        "short" => format!("a {min}-minute break"),
        "long" => format!("a long {min}-minute break"),
        _ => format!("{min} minutes of focus"),
    }
}

/// Ends a phase that's due and starts (or readies) the next.
fn tick() {
    let now = sys::now_ms();
    let line = with(|st| {
        let p = st.pomo.as_ref()?;
        if p.paused.is_some() || p.ends > now {
            return None;
        }
        let p = p.clone();
        let late = now - p.ends > 90_000;
        let (next, round) = if p.phase == "focus" {
            credit(st, p.length, true);
            (if p.round >= st.prefs.rounds.max(1) { "long" } else { "short" }, p.round)
        } else {
            *OUT.lock().unwrap() = [0, 0];
            ("focus", if p.phase == "long" { 1 } else { p.round + 1 })
        };
        let len = phase_len(&st.prefs, next);
        let auto = st.prefs.auto_start;
        st.pomo = Some(Pomo {
            phase: next.into(),
            ends: now + len,
            length: len,
            paused: (!auto).then_some(len),
            round,
            label: p.label.clone(),
        });
        save(st);
        let what = phase_name(next, len / 60_000);
        let text = match (p.phase.as_str(), auto) {
            ("focus", true) => format!("Focus round done! Time for {what}."),
            ("focus", false) => format!("Focus round done! Start {what} when you're ready."),
            (_, true) => format!("Break's over. Here come {what}."),
            (_, false) => format!("Break's over. Start {what} when you're ready."),
        };
        Some((text, late, p.phase == "focus"))
    });
    if let Some((text, late, sprint)) = line {
        if let Some(app) = APP.get() {
            crate::show(app);
            if sprint {
                // A finished focus round: Kiwi gets a treat on the desk.
                let _ = app.emit_to("main", "kiwi://sprint", ());
            }
            let _ = app.emit_to("main", "kiwi://alarm", Alarm { id: 0, kind: "focus".into(), text, late });
            let _ = app.emit_to("island", "island://peek", "focus");
        }
        changed();
    }
}

pub fn view() -> View {
    let now = sys::now_ms();
    with(|st| {
        let today = st.days.get(&day_key(now)).cloned().unwrap_or_default();
        let mut week = Vec::new();
        for back in (0..7).rev() {
            let t = now - back * 86_400_000;
            let (y, m, d, ..) = sys::local_parts(t);
            let wd = (sys::days_from_civil(y, m, d) + 4).rem_euclid(7); // 1970-01-01 was a Thursday
            let letter = ["S", "M", "T", "W", "T", "F", "S"][wd as usize].to_string();
            week.push((letter, st.days.get(&day_key(t)).map(|d| d.minutes).unwrap_or(0.0)));
        }
        let mut streak = 0;
        let mut back = if today.minutes >= 1.0 { 0 } else { 1 };
        while st.days.get(&day_key(now - back * 86_400_000)).is_some_and(|d| d.minutes >= 1.0) {
            streak += 1;
            back += 1;
        }
        View { prefs: st.prefs.clone(), pomo: st.pomo.clone(), watch: st.watch.clone(), today, streak, week, now, out: *OUT.lock().unwrap() }
    })
}

/// start (label) / pause / resume / skip / stop.
pub fn pomo(action: &str, label: Option<String>) -> View {
    let now = sys::now_ms();
    with(|st| {
        match action {
            "start" => {
                *OUT.lock().unwrap() = [0, 0];
                let len = phase_len(&st.prefs, "focus");
                st.pomo = Some(Pomo {
                    phase: "focus".into(),
                    ends: now + len,
                    length: len,
                    paused: None,
                    round: 1,
                    label: label.unwrap_or_default(),
                });
            }
            "pause" => {
                if let Some(p) = st.pomo.as_mut().filter(|p| p.paused.is_none()) {
                    p.paused = Some((p.ends - now).max(0));
                }
            }
            "resume" => {
                if let Some(p) = st.pomo.as_mut() {
                    if let Some(left) = p.paused.take() {
                        p.ends = now + left;
                    }
                }
            }
            // Ends this phase now (the tick moves on to the next one).
            "skip" => {
                if let Some(p) = st.pomo.as_mut() {
                    if p.phase == "focus" {
                        // Count what was done, not the whole round.
                        let done = p.length - p.paused.unwrap_or(p.ends - now).max(0);
                        p.length = done.max(0);
                    }
                    p.paused = None;
                    p.ends = now;
                }
            }
            "stop" => {
                if let Some(p) = st.pomo.take() {
                    if p.phase == "focus" {
                        let done = p.length - p.paused.unwrap_or(p.ends - now).max(0);
                        if done >= 60_000 {
                            credit(st, done, false);
                        }
                    }
                }
            }
            _ => {}
        }
        save(st);
    });
    if action == "skip" {
        tick();
    }
    changed();
    view()
}

/// start / pause / resume / lap / reset. Stopwatch time counts as study time.
pub fn watch(action: &str) -> View {
    let now = sys::now_ms();
    with(|st| {
        let elapsed = |w: &Watch| w.paused.unwrap_or(now - w.start);
        match action {
            "start"
                if st.watch.is_none() => {
                    st.watch = Some(Watch { start: now, paused: None, laps: Vec::new() });
                }
            "pause" => {
                if let Some(w) = st.watch.as_mut().filter(|w| w.paused.is_none()) {
                    w.paused = Some(now - w.start);
                }
            }
            "resume" => {
                if let Some(w) = st.watch.as_mut() {
                    if let Some(e) = w.paused.take() {
                        w.start = now - e;
                    }
                }
            }
            "lap" => {
                if let Some(w) = st.watch.as_mut() {
                    let e = elapsed(w);
                    w.laps.push(e);
                }
            }
            "reset" => {
                if let Some(w) = st.watch.take() {
                    let e = elapsed(&w);
                    if e >= 60_000 {
                        credit(st, e, false);
                    }
                }
            }
            _ => {}
        }
        save(st);
    });
    changed();
    view()
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub fn focus_state() -> View {
    view()
}

#[tauri::command]
pub fn focus_pomo(action: String, label: Option<String>) -> View {
    pomo(&action, label)
}

#[tauri::command]
pub fn focus_watch(action: String) -> View {
    watch(&action)
}

#[tauri::command]
pub fn focus_prefs(prefs: Prefs) -> View {
    with(|st| {
        st.prefs = Prefs {
            focus_min: prefs.focus_min.clamp(1, 240),
            short_min: prefs.short_min.clamp(1, 120),
            long_min: prefs.long_min.clamp(1, 120),
            rounds: prefs.rounds.clamp(1, 12),
            auto_start: prefs.auto_start,
        };
        save(st);
    });
    changed();
    view()
}

/// One flashcard answered (for the heatmap).
#[tauri::command]
pub fn focus_card() {
    count(0);
    with(|st| {
        st.cards.resize(168, 0);
        st.cards[slot(sys::now_ms())] += 1;
        save(st);
    });
}

/// Counts toward the running sprint's output (only while focusing).
fn count(i: usize) {
    if in_focus() {
        OUT.lock().unwrap()[i] += 1;
        changed();
    }
}

/// A page read in Kiwi's reader.
#[tauri::command]
pub fn focus_page() {
    count(1);
}

#[tauri::command]
pub fn focus_heat() -> Heat {
    with(|st| {
        let mut focus = st.heat.clone();
        let mut cards = st.cards.clone();
        focus.resize(168, 0.0);
        cards.resize(168, 0);
        Heat { focus, cards }
    })
}
