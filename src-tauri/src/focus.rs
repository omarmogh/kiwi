//! Pomodoro and the stopwatch (count-up), plus how long you studied each day.
//! Kept in `focus.json`; ticks once a second; when a phase ends Kiwiti tells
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
    /// Last time the clock thread ran (UTC ms). A jump past this means the
    /// computer slept or Kiwiti was closed: running timers skip that gap.
    seen: i64,
    /// Data repairs already applied (1: impossible days from sleep, Dec 2026).
    fixed: u32,
}

/// Longer than this between ticks and the computer was asleep (or Kiwiti closed).
const GAP_MS: i64 = 15_000;
/// Nobody focuses this long in one go: anything above is a clock glitch.
const MAX_CREDIT_MS: i64 = 16 * 3_600_000;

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
    repair(&mut st);
    *STATE.lock().unwrap() = Some(st);
    let _ = APP.set(app.clone());
    thread::spawn(|| loop {
        skip_gap();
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
        // Write a copy, then swap it in: a crash mid-write never loses the file.
        if let Ok(text) = serde_json::to_string_pretty(st) {
            let tmp = p.with_extension("json.tmp");
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, p);
            }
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

/// Adds `ms` of focus that ended now, spread back over the hours (and days)
/// it really happened in, so a session past midnight lands on both days.
fn credit(st: &mut State, ms: i64, pomodoro: bool) {
    let now = sys::now_ms();
    st.heat.resize(168, 0.0);
    let mut left = ms.clamp(0, MAX_CREDIT_MS);
    let mut end = now;
    if pomodoro {
        st.days.entry(day_key(now)).or_default().pomodoros += 1;
    }
    while left > 0 {
        // Start of the hour `end - 1` falls in (time zones are whole or half hours).
        let (.., min, _) = sys::local_parts(end - 1);
        let into = ((end - 1).rem_euclid(60_000) + min as i64 * 60_000 + 1).min(3_600_000);
        let part = left.min(into);
        let at = end - 1;
        st.heat[slot(at)] += part as f64 / 60_000.0;
        st.days.entry(day_key(at)).or_default().minutes += part as f64 / 60_000.0;
        left -= part;
        end -= part;
    }
}

/// Sleep, hibernate or Kiwiti being closed must not count as focus: a running
/// Pomodoro or stopwatch picks up where it was when the computer went quiet.
fn skip_gap() {
    let now = sys::now_ms();
    let moved = with(|st| {
        let gap = if st.seen > 0 { now - st.seen - 1_000 } else { 0 };
        st.seen = now;
        if gap < GAP_MS {
            // While a timer runs, keep `seen` on disk fresh so a crash or
            // shutdown is measured from about when it happened.
            let running = st.pomo.as_ref().is_some_and(|p| p.paused.is_none()) || st.watch.as_ref().is_some_and(|w| w.paused.is_none());
            if running && now.div_euclid(1000) % 20 == 0 {
                save(st);
            }
            return false;
        }
        let mut moved = false;
        if let Some(p) = st.pomo.as_mut().filter(|p| p.paused.is_none()) {
            p.ends += gap;
            moved = true;
        }
        if let Some(w) = st.watch.as_mut().filter(|w| w.paused.is_none()) {
            w.start += gap;
            moved = true;
        }
        save(st);
        moved
    });
    if moved {
        changed();
    }
}

/// One-off fixes for numbers saved by older versions.
fn repair(st: &mut State) {
    if st.fixed < 1 {
        // Before 0.5.1 a stopwatch left running through a night's sleep could
        // credit days of "focus" to one day. Those days can't be true: drop them,
        // and take the same amount back out of the hour they were credited to.
        st.heat.resize(168, 0.0);
        for d in st.days.values_mut() {
            if d.minutes > 16.0 * 60.0 {
                d.minutes = 0.0;
            }
        }
        let mut sorted: Vec<f64> = st.heat.iter().copied().filter(|v| *v > 0.0).collect();
        sorted.sort_by(|a, b| a.total_cmp(b));
        let typical = sorted.get(sorted.len() / 2).copied().unwrap_or(0.0);
        for v in st.heat.iter_mut() {
            if *v > 16.0 * 60.0 {
                *v = typical;
            }
        }
        st.fixed = 1;
        save(st);
    }
    // Time the app was closed doesn't count either.
    if st.seen == 0 {
        st.seen = sys::now_ms();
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
                // A finished focus round: Kiwiti gets a treat on the desk.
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

/// A page read in Kiwiti's reader.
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credit_is_exact_and_capped() {
        let mut st = State::default();
        credit(&mut st, 150 * 60_000, true); // 2.5 h, spread over 3 or 4 hours
        let days: f64 = st.days.values().map(|d| d.minutes).sum();
        let heat: f64 = st.heat.iter().sum();
        assert!((days - 150.0).abs() < 1e-6 && (heat - 150.0).abs() < 1e-6);
        assert!(st.heat.iter().all(|v| *v <= 60.0 + 1e-6));
        let mut st = State::default();
        credit(&mut st, 78 * 3_600_000, false); // a glitch can't add 78 h
        let days: f64 = st.days.values().map(|d| d.minutes).sum();
        assert!((days - 16.0 * 60.0).abs() < 1e-6);
    }

    #[test]
    fn repair_drops_impossible_days() {
        let mut st = State::default();
        st.days.insert("2026-12-02".into(), Day { minutes: 78.0 * 60.0, pomodoros: 0 });
        st.days.insert("2026-12-03".into(), Day { minutes: 90.0, pomodoros: 2 });
        repair(&mut st);
        assert_eq!(st.days["2026-12-02"].minutes, 0.0);
        assert_eq!(st.days["2026-12-03"].minutes, 90.0);
    }
}
