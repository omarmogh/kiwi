//! Timers, reminders and tasks. Kept in `agenda.json` next to the settings,
//! checked once a second; when one is due Kiwi pops up and tells you.
//! Anything that came due while the app was closed rings on the next start.

use crate::sys;
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Mutex, OnceLock},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Item {
    pub id: u64,
    /// "timer", "reminder" or "task".
    pub kind: String,
    pub text: String,
    /// When it rings, UTC milliseconds (timers and reminders; optional for tasks).
    pub due: Option<i64>,
    pub created: i64,
    pub done: bool,
    /// A task's due time already rang.
    #[serde(default)]
    pub rang: bool,
    /// A timer's full length, ms (for its progress ring and restart).
    #[serde(default)]
    pub length: Option<i64>,
    /// A paused timer: ms that were left when it was paused.
    #[serde(default)]
    pub paused: Option<i64>,
}

#[derive(Clone, Serialize)]
struct Alarm {
    id: u64,
    kind: String,
    text: String,
    late: bool,
}

static ITEMS: Mutex<Vec<Item>> = Mutex::new(Vec::new());
static PATH: OnceLock<PathBuf> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();

pub fn init(app: &AppHandle) {
    if let Ok(dir) = app.path().app_config_dir() {
        let path = dir.join("agenda.json");
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(items) = serde_json::from_str::<Vec<Item>>(&text) {
                *ITEMS.lock().unwrap() = items;
            }
        }
        let _ = PATH.set(path);
    }
    let _ = APP.set(app.clone());
    thread::spawn(|| loop {
        tick();
        thread::sleep(Duration::from_secs(1));
    });
}

fn save(items: &[Item]) {
    if let Some(p) = PATH.get() {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string_pretty(items) {
            let _ = std::fs::write(p, text);
        }
    }
}

fn changed() {
    if let Some(app) = APP.get() {
        let _ = app.emit("kiwi://agenda", ());
    }
}

/// Rings whatever is due.
fn tick() {
    let now = sys::now_ms();
    let mut due = Vec::new();
    {
        let mut items = ITEMS.lock().unwrap();
        let before = items.len();
        let mut touched = false;
        for it in items.iter_mut() {
            let Some(t) = it.due else { continue };
            if t > now || it.done || it.rang || it.paused.is_some() {
                continue;
            }
            due.push(Alarm { id: it.id, kind: it.kind.clone(), text: it.text.clone(), late: now - t > 90_000 });
            match it.kind.as_str() {
                "task" => it.rang = true,
                _ => it.done = true,
            }
            touched = true;
        }
        // Rung timers go; finished reminders and tasks stay a day for the list.
        items.retain(|it| !(it.kind == "timer" && it.done));
        items.retain(|it| !(it.done && it.kind != "timer" && now - it.due.unwrap_or(it.created) > 86_400_000));
        if touched || items.len() != before {
            save(&items);
        }
    }
    if due.is_empty() {
        return;
    }
    if let Some(app) = APP.get() {
        crate::show(app);
        for a in due {
            eprintln!("agenda: ringing {} '{}'", a.kind, a.text);
            let _ = app.emit_to("main", "kiwi://alarm", a);
        }
    }
    changed();
}

fn next_id(items: &[Item]) -> u64 {
    items.iter().map(|i| i.id).max().unwrap_or(0) + 1
}

pub fn add(kind: &str, text: &str, due: Option<i64>) -> Item {
    let mut items = ITEMS.lock().unwrap();
    let it = Item {
        id: next_id(&items),
        kind: kind.into(),
        text: text.trim().to_string(),
        due,
        created: sys::now_ms(),
        done: false,
        rang: false,
        length: (kind == "timer").then(|| due.map(|d| d - sys::now_ms())).flatten(),
        paused: None,
    };
    items.push(it.clone());
    save(&items);
    drop(items);
    changed();
    it
}

/// Open items (and today's finished tasks), soonest first. `kind` filters.
pub fn list(kind: Option<&str>) -> Vec<Item> {
    let mut v: Vec<Item> = ITEMS
        .lock()
        .unwrap()
        .iter()
        .filter(|i| kind.is_none_or(|k| k.is_empty() || k == "all" || i.kind == k))
        .filter(|i| !i.done || i.kind == "task")
        .cloned()
        .collect();
    v.sort_by_key(|i| (i.done, i.due.unwrap_or(i64::MAX), i.id));
    v
}

pub fn set_done(id: u64, done: bool) -> Option<Item> {
    let mut items = ITEMS.lock().unwrap();
    let it = items.iter_mut().find(|i| i.id == id)?;
    it.done = done;
    let out = it.clone();
    save(&items);
    drop(items);
    changed();
    Some(out)
}

/// Pause, resume, add time to, or restart a timer.
pub fn timer(id: u64, action: &str, secs: i64) -> Option<Item> {
    let now = sys::now_ms();
    let mut items = ITEMS.lock().unwrap();
    let it = items.iter_mut().find(|i| i.id == id && i.kind == "timer")?;
    let left = it.paused.unwrap_or_else(|| it.due.unwrap_or(now) - now).max(0);
    match action {
        "pause" if it.paused.is_none() => it.paused = Some(left),
        "resume" => {
            if let Some(p) = it.paused.take() {
                it.due = Some(now + p);
            }
        }
        "add" => {
            let new_left = (left + secs * 1000).max(1000);
            let grow = new_left - left;
            it.length = Some((it.length.unwrap_or(left) + grow).max(new_left));
            match it.paused.as_mut() {
                Some(p) => *p = new_left,
                None => it.due = Some(now + new_left),
            }
        }
        "restart" => {
            let len = it.length.unwrap_or(left);
            it.paused = None;
            it.due = Some(now + len);
        }
        _ => {}
    }
    let out = it.clone();
    save(&items);
    drop(items);
    changed();
    Some(out)
}

pub fn remove(id: u64) -> Option<Item> {
    let mut items = ITEMS.lock().unwrap();
    let i = items.iter().position(|i| i.id == id)?;
    let it = items.remove(i);
    save(&items);
    drop(items);
    changed();
    Some(it)
}

/// One line for Kiwi to say about an item.
pub fn describe(it: &Item) -> String {
    let left = |t: i64| sys::describe_secs(((t - sys::now_ms()) / 1000).max(0));
    match (it.kind.as_str(), it.due) {
        ("timer", Some(t)) => {
            let name = if it.text.is_empty() || it.text == "Timer" { String::new() } else { format!(" ({})", it.text) };
            match it.paused {
                Some(p) => format!("#{} timer{name}: paused with {} left", it.id, sys::describe_secs((p / 1000).max(0))),
                None => format!("#{} timer{name}: {} left", it.id, left(t)),
            }
        }
        ("reminder", Some(t)) => format!("#{} reminder at {}: {}", it.id, sys::describe_when(t), it.text),
        (_, Some(t)) => format!("#{} task{} due {}: {}", it.id, if it.done { " (done)" } else { "" }, sys::describe_when(t), it.text),
        _ => format!("#{} task{}: {}", it.id, if it.done { " (done)" } else { "" }, it.text),
    }
}

// ---------------------------------------------------------------- time words

const NUMBERS: [(&str, f64); 24] = [
    ("a", 1.0), ("an", 1.0), ("one", 1.0), ("two", 2.0), ("three", 3.0), ("four", 4.0), ("five", 5.0),
    ("six", 6.0), ("seven", 7.0), ("eight", 8.0), ("nine", 9.0), ("ten", 10.0), ("eleven", 11.0),
    ("twelve", 12.0), ("fifteen", 15.0), ("twenty", 20.0), ("thirty", 30.0), ("forty", 40.0),
    ("forty-five", 45.0), ("fifty", 50.0), ("sixty", 60.0), ("ninety", 90.0), ("couple", 2.0), ("few", 3.0),
];

fn number(w: &str) -> Option<f64> {
    w.parse::<f64>().ok().or_else(|| NUMBERS.iter().find(|(n, _)| *n == w).map(|(_, v)| *v))
}

fn unit(w: &str) -> Option<f64> {
    let w = w.trim_end_matches(['.', ',', '!', '?']);
    Some(match w {
        "s" | "sec" | "secs" | "second" | "seconds" => 1.0,
        "m" | "min" | "mins" | "minute" | "minutes" => 60.0,
        "h" | "hr" | "hrs" | "hour" | "hours" => 3600.0,
        _ => return None,
    })
}

/// Splits "10min" / "1h" into ("10", "min").
fn split_glued(w: &str) -> Option<(&str, &str)> {
    let i = w.find(|c: char| !c.is_ascii_digit() && c != '.')?;
    (i > 0).then(|| (&w[..i], &w[i..]))
}

/// A length of time in words ("10 minutes", "an hour and a half",
/// "1 hour 30 min", "90s"): seconds, and the word range it used.
pub fn find_duration(text: &str) -> Option<(i64, usize, usize)> {
    let words: Vec<String> = text.to_lowercase().split_whitespace().map(|w| w.trim_matches([',', '!', '?']).to_string()).collect();
    let mut total = 0.0;
    let (mut start, mut end) = (usize::MAX, 0);
    let mut i = 0;
    while i < words.len() {
        let w = words[i].as_str();
        if w == "half" && words.get(i + 1).map(String::as_str) == Some("an") && words.get(i + 2).is_some_and(|u| unit(u) == Some(3600.0)) {
            total += 1800.0;
            start = start.min(i);
            end = i + 3;
            i += 3;
            continue;
        }
        // "... and a half"
        let half = ["and a half", "and half", "a half"]
            .iter()
            .map(|p| p.split(' ').collect::<Vec<_>>())
            .find(|p| words.len() >= i + p.len() && p.iter().enumerate().all(|(k, x)| words[i + k] == *x));
        if let Some(p) = half.filter(|_| total > 0.0 && end == i) {
            total += if total % 3600.0 == 0.0 { 1800.0 } else { 30.0 };
            end = i + p.len();
            i += p.len();
            continue;
        }
        let (n, u, used) = if let Some((n, u)) = split_glued(w) {
            (number(n), unit(u), 1)
        } else {
            (number(w), words.get(i + 1).and_then(|u| unit(u)), 2)
        };
        if let (Some(n), Some(u)) = (n, u) {
            if start == usize::MAX || end == i || (end + 1 == i && words[end] == "and") {
                total += n * u;
                start = start.min(i);
                end = i + used;
                i += used;
                continue;
            }
            break;
        }
        i += 1;
    }
    (total > 0.0).then_some((total.round() as i64, start, end))
}

/// A clock time: "17:30", "5 pm", "5:30pm", "noon", "midnight". (hour, minute, had am/pm)
fn clock(words: &[&str]) -> Option<(u32, u32, usize)> {
    let w = *words.first()?;
    match w {
        "noon" | "midday" => return Some((12, 0, 1)),
        "midnight" => return Some((0, 0, 1)),
        _ => {}
    }
    let (num, mut suffix) = match w.find(|c: char| c.is_ascii_alphabetic()) {
        Some(i) => (&w[..i], &w[i..]),
        None => (w, ""),
    };
    let mut used = 1;
    if suffix.is_empty() {
        if let Some(n) = words.get(1) {
            let n = n.trim_matches('.');
            if matches!(n, "am" | "pm" | "a.m" | "p.m") {
                suffix = if n.starts_with('a') { "am" } else { "pm" };
                used = 2;
            }
        }
    }
    let suffix = suffix.trim_matches('.').replace('.', "");
    let (h, m) = match num.split_once([':', '.']) {
        Some((h, m)) => (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?),
        None => (num.parse::<u32>().ok()?, 0),
    };
    if m > 59 {
        return None;
    }
    let h = match suffix.as_str() {
        "am" if h <= 12 => h % 12,
        "pm" if h <= 12 => h % 12 + 12,
        "" if h <= 23 && (num.contains(':') || num.contains('.') || used == 1) => h,
        _ => return None,
    };
    if suffix.is_empty() && !num.contains([':', '.']) && h > 23 {
        return None;
    }
    Some((h, m, used))
}

/// When something should happen, from words like "in 20 minutes", "at 5 pm",
/// "tomorrow at 9", "tonight", "2026-12-01 08:00", "17:30". UTC ms.
pub fn parse_when(text: &str) -> Option<i64> {
    let t = text.trim().to_lowercase();
    let t = t.trim_end_matches(['.', '!', '?']);
    let now = sys::now_ms();
    if let Some(rest) = t.strip_prefix("in ") {
        let (secs, _, _) = find_duration(rest)?;
        return Some(now + secs * 1000);
    }
    if let Some((secs, 0, _)) = find_duration(t) {
        if t.split_whitespace().count() <= 4 {
            return Some(now + secs * 1000); // "20 minutes"
        }
    }
    let (y, mo, d, hh, mm, _) = sys::local_parts(now);
    let today = sys::days_from_civil(y, mo, d);

    // ISO date first: "2026-12-01 08:00" or "2026-12-01T08:00".
    let iso = t.replace('t', " ");
    let mut parts = iso.split_whitespace();
    if let Some(first) = parts.next() {
        let ymd: Vec<&str> = first.split('-').collect();
        if ymd.len() == 3 {
            let (Ok(yy), Ok(m2), Ok(d2)) = (ymd[0].parse::<i64>(), ymd[1].parse::<u32>(), ymd[2].parse::<u32>()) else { return None };
            let rest: Vec<&str> = parts.collect();
            let (h, m, _) = if rest.is_empty() { (9, 0, 0) } else { clock(&rest)? };
            return Some(sys::local_to_ms(yy, m2, d2, h, m));
        }
    }

    let words: Vec<&str> = t.split_whitespace().collect();
    let mut day_shift: Option<i64> = None;
    let mut time: Option<(u32, u32)> = None;
    let mut i = 0;
    while i < words.len() {
        match words[i] {
            "today" => day_shift = Some(0),
            "tonight" => {
                day_shift = Some(0);
                time.get_or_insert((20, 0));
            }
            "tomorrow" | "tmrw" | "tmr" => day_shift = Some(1),
            "morning" if time.is_none() => time = Some((9, 0)),
            "afternoon" if time.is_none() => time = Some((15, 0)),
            "evening" if time.is_none() => time = Some((19, 0)),
            "at" | "by" | "around" | "on" | "the" | "in" | "this" => {}
            _ => {
                if let Some((h, m, used)) = clock(&words[i..]) {
                    let mut h = h;
                    // "tonight at 8" means 20:00
                    if words.contains(&"tonight") || words.contains(&"evening") {
                        if h < 12 {
                            h += 12;
                        }
                    }
                    time = Some((h, m));
                    i += used;
                    continue;
                }
                return None;
            }
        }
        i += 1;
    }
    let (h, m) = time?;
    let mut day = today + day_shift.unwrap_or(0);
    let bare_hour = !t.contains(':') && !t.contains("am") && !t.contains("pm");
    let mut h = h;
    if day_shift.is_none() && (h, m) <= (hh, mm) {
        // "at 5" when it's 14:00 means 17:00; otherwise tomorrow.
        if bare_hour && h < 12 && (h + 12, m) > (hh, mm) {
            h += 12;
        } else {
            day += 1;
        }
    }
    let (yy, m2, d2) = civil(day);
    Some(sys::local_to_ms(yy, m2, d2, h, m))
}

fn civil(days: i64) -> (i64, u32, u32) {
    sys::civil_from_days(days)
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub fn agenda_list() -> Vec<Item> {
    list(None)
}

#[tauri::command]
pub fn agenda_done(id: u64, done: bool) {
    set_done(id, done);
}

#[tauri::command]
pub fn agenda_remove(id: u64) {
    remove(id);
}

/// A timer from the island or the toolbox.
#[tauri::command]
pub fn agenda_start_timer(secs: i64, label: Option<String>) -> Item {
    let label = label.filter(|l| !l.trim().is_empty()).unwrap_or_else(|| "Timer".into());
    add("timer", &label, Some(sys::now_ms() + secs.max(1) * 1000))
}

/// pause / resume / add (secs, may be negative) / restart.
#[tauri::command]
pub fn agenda_timer(id: u64, action: String, secs: Option<i64>) -> Option<Item> {
    timer(id, &action, secs.unwrap_or(0))
}

/// A task with an optional due time in words ("tomorrow at 9").
#[tauri::command]
pub fn agenda_add(kind: String, text: String, when: Option<String>) -> Result<Item, String> {
    if text.trim().is_empty() {
        return Err("Write what it is first.".into());
    }
    let due = match when.as_deref().map(str::trim).filter(|w| !w.is_empty()) {
        Some(w) => Some(parse_when(w).ok_or_else(|| format!("I couldn't read \"{w}\" as a time."))?),
        None => None,
    };
    if kind == "reminder" && due.is_none() {
        return Err("A reminder needs a time.".into());
    }
    Ok(add(if kind == "reminder" { "reminder" } else { "task" }, &text, due))
}

#[tauri::command]
pub fn agenda_add_task(text: String) -> Option<Item> {
    (!text.trim().is_empty()).then(|| add("task", &text, None))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_durations() {
        assert_eq!(find_duration("set a timer for 10 minutes").map(|d| d.0), Some(600));
        assert_eq!(find_duration("1 hour 30 min").map(|d| d.0), Some(5400));
        assert_eq!(find_duration("an hour and a half").map(|d| d.0), Some(5400));
        assert_eq!(find_duration("half an hour").map(|d| d.0), Some(1800));
        assert_eq!(find_duration("90s please").map(|d| d.0), Some(90));
        assert_eq!(find_duration("five minute timer").map(|d| d.0), Some(300));
        assert_eq!(find_duration("10min").map(|d| d.0), Some(600));
        assert_eq!(find_duration("open chrome"), None);
    }

    #[test]
    fn reads_times() {
        let now = sys::now_ms();
        let in20 = parse_when("in 20 minutes").unwrap();
        assert!((in20 - now - 1_200_000).abs() < 2000);
        let at = parse_when("tomorrow at 9am").unwrap();
        let (_, _, _, h, m, _) = sys::local_parts(at);
        assert_eq!((h, m), (9, 0));
        assert!(at > now);
        let t = parse_when("17:30").unwrap();
        assert_eq!(sys::local_parts(t).3, 17);
        assert!(t > now);
        let iso = parse_when("2030-01-02 08:15").unwrap();
        assert_eq!(sys::local_parts(iso), (2030, 1, 2, 8, 15, 3));
        let p = parse_when("5 pm").unwrap();
        assert_eq!(sys::local_parts(p).3, 17);
        assert_eq!(parse_when("whenever you like"), None);
    }
}
