//! Kiwiti Spotlight: one search box for apps, files, your textbooks, browser
//! history and bookmarks, and Google suggestions. No AI: every lane is a
//! plain lookup, so it's instant and free.
//!
//! - Files: our own in-memory index of your user folders (Desktop,
//!   Documents, Downloads, OneDrive...), rebuilt in the background at most
//!   every 15 minutes, boosted by Windows' Recent list.
//! - Web: Google's free suggest endpoint, only when turned on in Settings.

use crate::{apps, library, sys};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WindowEvent};

const WIDTH: f64 = 680.0;

#[derive(Serialize, Clone)]
pub struct Item {
    /// app, file, folder, book, url, bookmark, suggest
    kind: &'static str,
    title: String,
    sub: String,
    target: String,
    page: i64,
}

// ---------------------------------------------------------------- window

pub fn setup(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("spotlight") {
        let a = app.clone();
        w.on_window_event(move |e| {
            if let WindowEvent::Focused(false) = e {
                // Clicking into the docked web page isn't leaving Spotlight.
                crate::webpanel::on_blur(&a);
            }
        });
    }
    // Build the file index a little after startup, off the main thread.
    thread::spawn(|| {
        thread::sleep(Duration::from_secs(20));
        refresh();
    });
}

/// Opens Spotlight (Ctrl+click on Kiwiti). It's usually a quick search, so he stays put.
pub fn open(app: &AppHandle) {
    let Some(w) = app.get_webview_window("spotlight") else { return };
    if !w.is_visible().unwrap_or(false) {
        toggle(app);
    }
}

pub fn toggle(app: &AppHandle) {
    let Some(w) = app.get_webview_window("spotlight") else { return };
    if w.is_visible().unwrap_or(false) {
        let _ = w.hide();
        crate::webpanel::close(app);
        return;
    }
    // Upper third of the screen the mouse is on.
    let mon = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| w.primary_monitor().ok().flatten());
    if let Some(m) = mon {
        let a = m.work_area();
        let wpx = (WIDTH * m.scale_factor()) as i32;
        let x = a.position.x + (a.size.width as i32 - wpx) / 2;
        let y = a.position.y + (a.size.height as f64 * 0.2) as i32;
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    let _ = app.emit_to("spotlight", "spot://show", ());
    let _ = w.show();
    let _ = w.set_focus();
    thread::spawn(refresh);
}

#[tauri::command]
pub fn spotlight_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window("spotlight") {
        let _ = w.hide();
    }
    crate::webpanel::close(&app);
}

/// The page fits the window to its content, so the empty area never blocks clicks.
/// A wider window (the dictionary panel) grows from the middle, so it stays centred.
#[tauri::command]
pub fn spotlight_size(app: AppHandle, height: f64, width: Option<f64>) {
    if let Some(w) = app.get_webview_window("spotlight") {
        let width = width.unwrap_or(WIDTH).clamp(WIDTH, 980.0);
        let scale = w.scale_factor().unwrap_or(1.0);
        if let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) {
            let grow = (width * scale) as i32 - size.width as i32;
            if grow.abs() > 2 {
                let _ = w.set_position(PhysicalPosition::new(pos.x - grow / 2, pos.y));
            }
        }
        let _ = w.set_size(LogicalSize::new(width, height.clamp(60.0, 640.0)));
    }
}

// ---------------------------------------------------------------- matching

fn tokens(q: &str) -> Vec<String> {
    q.to_lowercase().split_whitespace().map(str::to_string).collect()
}

/// 0 = no match. Every word must appear; starts of the name and of its words score higher.
fn score(name: &str, q: &str, toks: &[String]) -> i32 {
    if toks.is_empty() || !toks.iter().all(|t| name.contains(t.as_str())) {
        return 0;
    }
    let word_start = |t: &str| {
        name.match_indices(t).any(|(i, _)| i == 0 || !name.as_bytes()[i - 1].is_ascii_alphanumeric())
    };
    let base = if name.starts_with(q) {
        100
    } else if toks.iter().all(|t| word_start(t)) {
        70
    } else {
        35
    };
    base - (name.len() as i32 / 6).min(20)
}

// ---------------------------------------------------------------- file index

struct Entry {
    lower: String,
    name: String,
    path: String,
    dir: bool,
    modified: i64,
}

struct Index {
    built: Instant,
    files: Arc<Vec<Entry>>,
    recent: Arc<HashSet<String>>,
}

static INDEX: Mutex<Option<Index>> = Mutex::new(None);
static BUILDING: AtomicBool = AtomicBool::new(false);
const SKIP: [&str; 12] = [
    "node_modules", "target", "appdata", "__pycache__", "venv", ".venv", "site-packages", "dist", "build", "obj", "bin", "packages",
];
const MAX_FILES: usize = 200_000;

fn roots() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    if let Ok(home) = std::env::var("USERPROFILE") {
        for d in ["Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music"] {
            out.push(Path::new(&home).join(d));
        }
    }
    for var in ["OneDrive", "OneDriveConsumer"] {
        if let Ok(p) = std::env::var(var) {
            out.push(PathBuf::from(p));
        }
    }
    out.retain(|p| p.is_dir());
    // Drop roots inside other roots (OneDrive\Desktop and so on).
    let all = out.clone();
    out.retain(|p| !all.iter().any(|o| o != p && p.starts_with(o)));
    out.dedup();
    out
}

fn mtime(m: &fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn build_files() -> Vec<Entry> {
    let mut out = Vec::new();
    let mut stack: Vec<(PathBuf, u32)> = roots().into_iter().map(|p| (p, 0)).collect();
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let lower = name.to_lowercase();
            if name.starts_with('.') || name.starts_with('$') || name.starts_with('~') || lower == "desktop.ini" {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            let dir = meta.is_dir();
            if dir && (SKIP.contains(&lower.as_str()) || depth >= 8) {
                continue;
            }
            let path = e.path();
            if dir {
                stack.push((path.clone(), depth + 1));
            }
            out.push(Entry { lower, name, path: path.to_string_lossy().into_owned(), dir, modified: mtime(&meta) });
            if out.len() >= MAX_FILES {
                return out;
            }
        }
    }
    out
}

/// Names of files Windows lists as recently opened.
fn build_recent() -> HashSet<String> {
    let mut set = HashSet::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        if let Ok(rd) = fs::read_dir(Path::new(&appdata).join("Microsoft\\Windows\\Recent")) {
            for e in rd.flatten() {
                let n = e.file_name().to_string_lossy().to_lowercase();
                if let Some(n) = n.strip_suffix(".lnk") {
                    set.insert(n.to_string());
                }
            }
        }
    }
    set
}

/// Rebuilds the file index in the background when it is over 15 minutes old.
fn refresh() {
    let stale = INDEX.lock().unwrap().as_ref().is_none_or(|i| i.built.elapsed() > Duration::from_secs(15 * 60));
    if stale && !BUILDING.swap(true, Ordering::SeqCst) {
        let t = Instant::now();
        let files = build_files();
        let recent = build_recent();
        eprintln!("spotlight: indexed {} files in {:.1}s", files.len(), t.elapsed().as_secs_f32());
        *INDEX.lock().unwrap() = Some(Index { built: Instant::now(), files: Arc::new(files), recent: Arc::new(recent) });
        BUILDING.store(false, Ordering::SeqCst);
    }
}

#[derive(Serialize)]
pub struct Local {
    apps: Vec<Item>,
    files: Vec<Item>,
}

fn search_local(q: &str) -> Local {
    let ql = q.trim().to_lowercase();
    let toks = tokens(&ql);
    // Apps.
    let mut apps: Vec<(i32, Item)> = apps::list()
        .into_iter()
        .filter_map(|(name, id)| {
            let l = name.to_lowercase();
            let junk = l.contains("uninstall") || l.contains("readme") || l.contains("documentation");
            let s = score(&l, &ql, &toks) / if junk { 4 } else { 1 };
            (s > 0).then(|| (s, Item { kind: "app", title: name, sub: "App".into(), target: id, page: 0 }))
        })
        .collect();
    apps.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.title.len().cmp(&b.1.title.len())));
    apps.truncate(4);

    // Files.
    let (files, recent) = match INDEX.lock().unwrap().as_ref() {
        Some(i) => (i.files.clone(), i.recent.clone()),
        None => (Arc::new(Vec::new()), Arc::new(HashSet::new())),
    };
    let now = sys::now_ms() / 1000;
    let mut hits: Vec<(i32, &Entry)> = files
        .iter()
        .filter_map(|e| {
            let mut s = score(&e.lower, &ql, &toks);
            if s == 0 {
                return None;
            }
            if recent.contains(&e.lower) {
                s += 40;
            }
            let age = now - e.modified;
            s += if age < 7 * 86400 { 15 } else if age < 30 * 86400 { 8 } else { 0 };
            if e.dir {
                s -= 5;
            }
            Some((s, e))
        })
        .collect();
    hits.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.modified.cmp(&a.1.modified)));
    let home = std::env::var("USERPROFILE").unwrap_or_default();
    let files = hits
        .into_iter()
        .take(7)
        .map(|(_, e)| {
            let parent = Path::new(&e.path).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
            let parent = if !home.is_empty() && parent.starts_with(&home) { format!("~{}", &parent[home.len()..]) } else { parent };
            Item { kind: if e.dir { "folder" } else { "file" }, title: e.name.clone(), sub: parent, target: e.path.clone(), page: 0 }
        })
        .collect();
    Local { apps: apps.into_iter().map(|(_, i)| i).collect(), files }
}

// ---------------------------------------------------------------- books

fn snippet(text: &str, toks: &[String]) -> String {
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = flat.to_lowercase();
    let at = toks.iter().filter_map(|t| lower.find(t.as_str())).min().unwrap_or(0);
    let chars: Vec<char> = flat.chars().collect();
    let ci = flat[..at.min(flat.len())].chars().count();
    let start = ci.saturating_sub(40);
    let end = (start + 140).min(chars.len());
    let mut s: String = chars[start..end].iter().collect();
    if start > 0 {
        s = format!("…{}", s.trim_start());
    }
    if end < chars.len() {
        s.push('…');
    }
    s
}

fn search_books(q: &str) -> Vec<Item> {
    let toks = tokens(q);
    let mut seen = HashSet::new();
    library::search(q, 6)
        .into_iter()
        .filter_map(|h| {
            let b = library::find_book(&h.title)?;
            if !seen.insert((b.id, h.page)) {
                return None;
            }
            let printed = if h.page > 0 { library::printed_page(b.id, h.page) } else { 0 };
            let at = if printed > 0 { format!("p. {printed} · ") } else { String::new() };
            Some(Item {
                kind: "book",
                title: library::short_title(&b.title),
                sub: format!("{at}{}", snippet(&h.text, &toks)),
                target: b.path,
                page: h.page.max(1),
            })
        })
        .take(4)
        .collect()
}

// ---------------------------------------------------------------- web

fn enc(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => o.push(b as char),
            b' ' => o.push('+'),
            _ => o.push_str(&format!("%{b:02X}")),
        }
    }
    o
}

fn suggest(q: &str) -> Vec<Item> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_millis(1500)).build();
    let url = format!("https://suggestqueries.google.com/complete/search?client=firefox&q={}", enc(q));
    let Ok(r) = agent.get(&url).call() else { return Vec::new() };
    let Ok(text) = r.into_string() else { return Vec::new() };
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    v[1].as_array()
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .take(5)
                .map(|s| Item { kind: "suggest", title: s.to_string(), sub: String::new(), target: s.to_string(), page: 0 })
                .collect()
        })
        .unwrap_or_default()
}

// ---------------------------------------------------------------- commands

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static, empty: T) -> T {
    tauri::async_runtime::spawn_blocking(f).await.unwrap_or(empty)
}

#[tauri::command]
pub async fn spotlight_local(query: String) -> Local {
    blocking(move || search_local(&query), Local { apps: Vec::new(), files: Vec::new() }).await
}

#[tauri::command]
pub async fn spotlight_books(query: String) -> Vec<Item> {
    blocking(move || search_books(&query), Vec::new()).await
}

#[tauri::command]
pub async fn spotlight_web(app: AppHandle, query: String) -> Vec<Item> {
    let on = app.try_state::<crate::AppState>().map(|s| s.settings.lock().unwrap().spotlight_web).unwrap_or(false);
    if !on || query.trim().is_empty() {
        return Vec::new();
    }
    blocking(move || suggest(query.trim()), Vec::new()).await
}

/// Opens a result. `reveal`: show a file in Explorer instead.
#[tauri::command]
pub fn spotlight_open(app: AppHandle, kind: String, target: String, page: i64, reveal: bool) {
    spotlight_hide(app);
    match kind.as_str() {
        "file" | "folder" if reveal => {
            let _ = std::process::Command::new("explorer.exe").arg(format!("/select,{target}")).spawn();
        }
        "app" => {
            sys::shell_open(&apps::target(&target));
        }
        "book" if target.to_lowercase().ends_with(".pdf") => {
            library::open_pdf_at(&target, page);
        }
        "suggest" | "search" => {
            sys::shell_open(&format!("https://www.google.com/search?q={}", enc(&target)));
        }
        "file" | "folder" | "book" | "url" | "bookmark" => {
            sys::shell_open(&target);
        }
        _ => {}
    }
}
