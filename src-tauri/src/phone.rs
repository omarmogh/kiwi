//! The phone holder: Kiwiti serves a small web app to your iPhone over the home
//! Wi-Fi. It shows widgets (clock, the song playing, Pomodoro, timers,
//! stopwatch) that control the laptop, and Kiwiti's side, where he can visit.
//! Photos taken with the phone's camera go to the Snip Vault, tagged "phone".
//!
//! Off unless turned on in Settings. Only devices on the local network can
//! connect, and only a phone that scanned the pairing code can see or do
//! anything. No dependencies: a plain TCP listener speaking just enough HTTP,
//! with Server-Sent Events for live updates (one cheap thread per phone).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{IpAddr, Shutdown, TcpListener, TcpStream, UdpSocket},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{sync_channel, RecvTimeoutError, SyncSender},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Listener, Manager};

pub const PORT: u16 = 47823;

static APP: OnceLock<AppHandle> = OnceLock::new();
static TOKEN_PATH: OnceLock<PathBuf> = OnceLock::new();
static TOKEN: Mutex<String> = Mutex::new(String::new());
/// Bumped each time the server starts or stops, so an old accept loop knows to quit.
static GEN: AtomicU64 = AtomicU64::new(0);
static RUNNING: AtomicBool = AtomicBool::new(false);
static ERROR: Mutex<Option<String>> = Mutex::new(None);
/// One sender per connected phone (its event stream).
static CLIENTS: Mutex<Vec<(u64, SyncSender<String>)>> = Mutex::new(Vec::new());
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
static LAST: Mutex<String> = Mutex::new(String::new());
/// Where Kiwiti is: "laptop" or "phone".
static WHERE: Mutex<&'static str> = Mutex::new("laptop");
/// When the last phone went away (ms), to call him home if it doesn't come back.
static GONE_SINCE: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

// ---------------------------------------------------------------- setup

pub fn init(app: &AppHandle, enabled: bool) {
    let _ = APP.set(app.clone());
    if let Ok(dir) = app.path().app_config_dir() {
        let p = dir.join("phone.json");
        let saved = std::fs::read_to_string(&p)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v["token"].as_str().map(str::to_string))
            .filter(|t| t.len() >= 32);
        let _ = TOKEN_PATH.set(p);
        *TOKEN.lock().unwrap() = saved.unwrap_or_else(new_token);
        save_token();
    }
    // Anything the widgets show changed: tell the phones.
    for ev in ["kiwi://focus", "kiwi://agenda", "kiwi://nowplaying"] {
        app.listen_any(ev, |_| push());
    }
    app.listen_any("kiwi://alarm", |e| {
        let text = serde_json::from_str::<Value>(e.payload())
            .ok()
            .map(|v| alarm_text(&v))
            .unwrap_or_default();
        send_all(&json!({ "t": "alarm", "text": text }).to_string());
    });
    // A slow heartbeat: brings Kiwiti home if his phone went away.
    thread::spawn(|| loop {
        thread::sleep(Duration::from_secs(15));
        let gone = GONE_SINCE.load(Ordering::SeqCst);
        if *WHERE.lock().unwrap() == "phone" && gone > 0 && now_ms() as u64 - gone > 90_000 {
            hop("laptop");
        }
    });
    set_enabled(enabled);
}

fn alarm_text(v: &Value) -> String {
    let text = v["text"].as_str().unwrap_or("");
    match v["kind"].as_str() {
        Some("timer") => if text.is_empty() || text == "Timer" { "Time's up!".into() } else { format!("{text}: time's up!") },
        Some("focus") => text.to_string(),
        _ => if text.is_empty() { "Reminder".into() } else { text.to_string() },
    }
}

fn new_token() -> String {
    let mut b = [0u8; 18];
    if getrandom::getrandom(&mut b).is_err() {
        // Practically never; still unguessable enough for a home network.
        let t = now_ms() as u128 * 6364136223846793005;
        b.iter_mut().enumerate().for_each(|(i, x)| *x = (t >> (i % 16 * 8)) as u8 ^ i as u8);
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn save_token() {
    if let Some(p) = TOKEN_PATH.get() {
        if let Some(d) = p.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(p, json!({ "token": *TOKEN.lock().unwrap() }).to_string());
    }
}

/// Starts or stops the server (from Settings).
pub fn set_enabled(on: bool) {
    if on == RUNNING.load(Ordering::SeqCst) {
        return;
    }
    let gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    if !on {
        RUNNING.store(false, Ordering::SeqCst);
        CLIENTS.lock().unwrap().clear(); // their streams end
        // Wake the accept loop so it sees it should stop.
        let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], PORT).into(), Duration::from_millis(300));
        if *WHERE.lock().unwrap() == "phone" {
            hop("laptop");
        }
        return;
    }
    match TcpListener::bind(("0.0.0.0", PORT)) {
        Ok(l) => {
            RUNNING.store(true, Ordering::SeqCst);
            *ERROR.lock().unwrap() = None;
            thread::spawn(move || {
                for s in l.incoming() {
                    if GEN.load(Ordering::SeqCst) != gen {
                        break;
                    }
                    if let Ok(s) = s {
                        thread::spawn(move || {
                            let _ = handle(s);
                        });
                    }
                }
            });
        }
        Err(e) => {
            *ERROR.lock().unwrap() = Some(format!("Couldn't open port {PORT}: {e}"));
        }
    }
}

// ---------------------------------------------------------------- state for the phone

fn snapshot() -> String {
    state().to_string()
}

fn state() -> Value {
    let timers: Vec<_> = crate::agenda::agenda_list()
        .into_iter()
        .filter(|i| i.kind == "timer" && !i.done)
        .collect();
    let soon: Vec<_> = crate::agenda::agenda_list()
        .into_iter()
        .filter(|i| i.kind != "timer" && !i.done && i.due.is_some_and(|d| d > now_ms() && d < now_ms() + 86_400_000))
        .take(3)
        .collect();
    let tasks: Vec<_> = crate::agenda::agenda_list()
        .into_iter()
        .filter(|i| i.kind == "task" && (!i.done || i.created > now_ms() - 86_400_000))
        .take(40)
        .collect();
    json!({
        "t": "state",
        "tasks": tasks,
        "now": now_ms(),
        "where": *WHERE.lock().unwrap(),
        "np": crate::music::now(),
        "focus": crate::focus::focus_state(),
        "timers": timers,
        "soon": soon,
    })
}

/// Sends the state to every phone, if it changed.
pub fn push() {
    if !RUNNING.load(Ordering::SeqCst) {
        return;
    }
    let v = state();
    // The clocks always differ; compare the rest.
    let mut k = v.clone();
    k["now"] = Value::Null;
    k["focus"]["now"] = Value::Null;
    let key = k.to_string();
    {
        let mut last = LAST.lock().unwrap();
        if *last == key {
            return;
        }
        *last = key;
    }
    send_all(&v.to_string());
}

fn send_all(msg: &str) {
    CLIENTS.lock().unwrap().retain(|(_, tx)| match tx.try_send(msg.to_string()) {
        Ok(()) => true,
        Err(std::sync::mpsc::TrySendError::Full(_)) => true, // slow phone: skip this one
        Err(_) => false,
    });
}

/// The file last dropped on Kiwiti with "Send to my phone": the phone downloads it once.
static SENT: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);

/// Drop a file on Kiwiti, "Send to my phone": the phone shows a download banner.
/// Home Wi-Fi only, same pairing key as everything else.
#[tauri::command]
pub fn phone_send(path: String) -> Result<String, String> {
    let p = std::path::PathBuf::from(&path);
    let meta = std::fs::metadata(&p).map_err(|_| "I can't read that file.".to_string())?;
    if !meta.is_file() {
        return Err("Files only, not folders.".into());
    }
    if meta.len() > 500 * 1024 * 1024 {
        return Err("That one's too big (500 MB max).".into());
    }
    if clients() == 0 {
        return Err("Open Kiwiti on your phone first.".into());
    }
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    *SENT.lock().unwrap() = Some(p);
    send_all(&json!({ "t": "file", "name": name, "size": meta.len() }).to_string());
    Ok(name)
}

fn clients() -> usize {
    CLIENTS.lock().unwrap().len()
}

/// Moves Kiwiti. To the phone: the laptop flies him off first and calls
/// `phone_arrived`. To the laptop: the phone flew him off already.
/// Kiwiti is on the phone right now.
pub fn away() -> bool {
    *WHERE.lock().unwrap() == "phone"
}

fn hop(to: &str) {
    let Some(app) = APP.get() else { return };
    if to == "phone" {
        if clients() == 0 {
            return;
        }
        let _ = app.emit_to("main", "kiwi://hop", "phone");
    } else {
        *WHERE.lock().unwrap() = "laptop";
        crate::island::place(app);
        let _ = app.emit_to("main", "kiwi://hop", "laptop");
        push();
    }
}

// ---------------------------------------------------------------- http

fn local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_loopback() || v.is_link_local(),
        IpAddr::V6(v) => {
            if let Some(v4) = v.to_ipv4_mapped() {
                return local(IpAddr::V4(v4));
            }
            v.is_loopback() || (v.segments()[0] & 0xfe00) == 0xfc00 || (v.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

fn handle(mut s: TcpStream) -> std::io::Result<()> {
    let peer = s.peer_addr()?.ip();
    if !local(peer) || !RUNNING.load(Ordering::SeqCst) {
        return s.shutdown(Shutdown::Both);
    }
    s.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut r = BufReader::new(s.try_clone()?);
    let mut line = String::new();
    r.read_line(&mut line)?;
    let mut it = line.split_whitespace();
    let (method, target) = (it.next().unwrap_or("").to_string(), it.next().unwrap_or("/").to_string());
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        if r.read_line(&mut h)? == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                len = v.trim().parse().unwrap_or(0);
            }
        }
    }
    let (path, query) = target.split_once('?').unwrap_or((&target, ""));
    let cap = match path {
        "/api/photo" => PHOTO_MAX,
        "/api/pdf" => PDF_MAX,
        _ => 65_536,
    };
    if len > cap {
        return respond(&mut s, "413 Payload Too Large", "application/json", b"{\"error\":\"too big\"}");
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body)?;
    let key = query.split('&').find_map(|p| p.strip_prefix("k=")).unwrap_or("");
    let authed = !key.is_empty() && key == *TOKEN.lock().unwrap();

    match (method.as_str(), path) {
        ("GET", "/api/events") if authed => events(s),
        ("POST", "/api/cmd") if authed => {
            let reply = serde_json::from_slice::<Cmd>(&body).map_err(|e| e.to_string()).and_then(run);
            let (code, v) = match reply {
                Ok(v) => ("200 OK", v),
                Err(e) => ("400 Bad Request", json!({ "error": e })),
            };
            respond(&mut s, code, "application/json", v.to_string().as_bytes())
        }
        ("POST", "/api/photo") if authed => match photo(&body) {
            Ok(()) => respond(&mut s, "200 OK", "application/json", b"{\"ok\":true}"),
            Err(e) => respond(&mut s, "400 Bad Request", "application/json", json!({ "error": e }).to_string().as_bytes()),
        },
        ("POST", "/api/pdf") if authed => {
            let name = query.split('&').find_map(|p| p.strip_prefix("name=")).map(unescape).unwrap_or_default();
            match pdf(&body, &name) {
                Ok(()) => respond(&mut s, "200 OK", "application/json", b"{\"ok\":true}"),
                Err(e) => respond(&mut s, "400 Bad Request", "application/json", json!({ "error": e }).to_string().as_bytes()),
            }
        }
        ("GET", "/api/vault/file") if authed => {
            let id = query.split('&').find_map(|p| p.strip_prefix("id=")).unwrap_or("");
            match APP.get().ok_or("not ready".to_string()).and_then(|a| crate::vault::file(a, id)) {
                Ok((b, mime, name)) => {
                    let name: String = name.chars().filter(|c| c.is_ascii() && *c != '"' && !c.is_control()).collect();
                    write!(
                        s,
                        "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nContent-Disposition: attachment; filename=\"{name}\"\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
                        b.len()
                    )?;
                    s.write_all(&b)?;
                    s.flush()
                }
                Err(_) => respond(&mut s, "404 Not Found", "text/plain", b""),
            }
        }
        ("GET", "/api/sent") if authed => {
            let path = SENT.lock().unwrap().clone();
            match path.and_then(|p| std::fs::File::open(&p).ok().map(|f| (p, f))) {
                Some((p, mut f)) => {
                    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
                    let name: String = p
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default()
                        .chars()
                        .filter(|c| c.is_ascii() && *c != '"' && !c.is_control())
                        .collect();
                    write!(
                        s,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {len}\r\nContent-Disposition: attachment; filename=\"{name}\"\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n"
                    )?;
                    std::io::copy(&mut f, &mut s)?;
                    s.flush()
                }
                None => respond(&mut s, "404 Not Found", "text/plain", b""),
            }
        }
        (_, p) if p.starts_with("/api/") => respond(&mut s, "401 Unauthorized", "application/json", b"{\"error\":\"pair\"}"),
        ("GET", p) => file(&mut s, p),
        _ => respond(&mut s, "405 Method Not Allowed", "text/plain", b""),
    }
}

fn respond(s: &mut TcpStream, code: &str, mime: &str, body: &[u8]) -> std::io::Result<()> {
    write!(
        s,
        "HTTP/1.1 {code}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    s.write_all(body)?;
    s.flush()
}

fn events(mut s: TcpStream) -> std::io::Result<()> {
    s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n")?;
    let (tx, rx) = sync_channel::<String>(8);
    write!(s, "data: {}\n\n", snapshot())?;
    s.flush()?;
    let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
    CLIENTS.lock().unwrap().push((id, tx));
    GONE_SINCE.store(0, Ordering::SeqCst);
    let r = (|| loop {
        match rx.recv_timeout(Duration::from_secs(20)) {
            Ok(m) => write!(s, "data: {m}\n\n")?,
            // Keeps the connection (and Wi-Fi routers) from timing it out.
            Err(RecvTimeoutError::Timeout) => s.write_all(b": .\n\n")?,
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        }
        s.flush()?;
    })();
    // Gone: note when the last phone left.
    CLIENTS.lock().unwrap().retain(|(i, _)| *i != id);
    if clients() == 0 {
        GONE_SINCE.store(now_ms() as u64, Ordering::SeqCst);
    }
    r
}

/// The phone app's files: from the built app, or from Vite while developing.
fn file(s: &mut TcpStream, path: &str) -> std::io::Result<()> {
    let path = if path == "/" { "/phone.html" } else { path };
    let allowed = path == "/phone.html"
        || path == "/phone-icon.png"
        || ["/assets/", "/src/phone/", "/src/avatar/sprite.ts", "/src/tools/fsrs.ts", "/src/shared/pxicons.ts", "/@vite/", "/@id/", "/node_modules/", "/@react-refresh"]
            .iter()
            .any(|p| path.starts_with(p));
    if !allowed || path.contains("..") {
        return respond(s, "404 Not Found", "text/plain", b"");
    }
    if cfg!(debug_assertions) {
        return match ureq::get(&format!("http://localhost:1420{path}")).call() {
            Ok(r) => {
                let mime = r.content_type().to_string();
                let mut b = Vec::new();
                r.into_reader().read_to_end(&mut b)?;
                respond(s, "200 OK", &mime, &b)
            }
            Err(_) => respond(s, "404 Not Found", "text/plain", b""),
        };
    }
    let Some(app) = APP.get() else { return respond(s, "503 Service Unavailable", "text/plain", b"") };
    match app.asset_resolver().get(path.to_string()) {
        Some(a) => respond(s, "200 OK", &a.mime_type, &a.bytes),
        None => respond(s, "404 Not Found", "text/plain", b""),
    }
}

// ---------------------------------------------------------------- photos from the phone

/// The phone shrinks photos to PNGs of a few MB before sending.
const PHOTO_MAX: usize = 24 << 20;

/// PDFs from the phone go straight into the Vault too.
const PDF_MAX: usize = 64 << 20;

fn pdf(b: &[u8], name: &str) -> Result<(), String> {
    let app = APP.get().ok_or("not ready")?;
    crate::vault::store_pdf(app, b, name, &["phone".to_string()])?;
    let _ = app.emit("vault://added", ());
    Ok(())
}

/// %-decoding for a query value (the PDF's name).
fn unescape(v: &str) -> String {
    let b = v.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                match u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or(""), 16) {
                    Ok(x) => {
                        out.push(x);
                        i += 3;
                        continue;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            b'+' => out.push(b' '),
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Keeps a phone photo in the Vault, tagged "phone". The Vault tab refreshes
/// if it's open; nothing pops up on the laptop.
fn photo(png: &[u8]) -> Result<(), String> {
    crate::studio::png_size(png).ok_or("not a PNG")?;
    let app = APP.get().ok_or("not ready")?;
    crate::vault::store(app, png, &["phone".to_string()])?;
    let _ = app.emit("vault://added", ());
    Ok(())
}

// ---------------------------------------------------------------- commands from the phone

#[derive(Deserialize)]
struct Cmd {
    c: String,
    #[serde(default)]
    a: Value,
}

fn run(cmd: Cmd) -> Result<Value, String> {
    let a = &cmd.a;
    let s = |k: &str| a[k].as_str().unwrap_or("").to_string();
    match cmd.c.as_str() {
        "music" => {
            let app = APP.get().ok_or("not ready")?.clone();
            tauri::async_runtime::block_on(crate::music::music_control(app, s("action"), a["value"].as_f64()))?;
        }
        "pomo" => {
            crate::focus::focus_pomo(s("action"), None);
        }
        "watch" => {
            crate::focus::focus_watch(s("action"));
        }
        "timer" => {
            let id = a["id"].as_u64().ok_or("which timer?")?;
            crate::agenda::agenda_timer(id, s("action"), a["secs"].as_i64());
        }
        "timerStart" => {
            let secs = a["secs"].as_i64().filter(|x| *x > 0 && *x <= 86_400).ok_or("how long?")?;
            crate::agenda::agenda_start_timer(secs, a["label"].as_str().map(str::to_string));
        }
        "timerCancel" => crate::agenda::agenda_remove(a["id"].as_u64().ok_or("which timer?")?),
        "hop" => hop(if s("to") == "phone" { "phone" } else { "laptop" }),
        // Tap him on the phone: Spotlight on the laptop; hold him: the toolbox.
        "talk" => crate::spotlight::open(APP.get().ok_or("not ready")?),
        "chat" => crate::open_tools(APP.get().ok_or("not ready")?, None),
        // Flashcards on the phone: the due cards, and a graded card back.
        "cards" => return cards_due(),
        "grade" => return grade_card(&s("deck"), &a["card"]),
        // The Vault: the list (no OCR text), a thumbnail at a time.
        "vault" => {
            let app = APP.get().ok_or("not ready")?.clone();
            let all = crate::vault::vault_list(app)?;
            let list: Vec<Value> = all
                .into_iter()
                .take(300)
                .map(|x| json!({ "id": x.id, "at": x.at, "tags": x.tags, "note": x.note, "kind": x.kind, "name": x.name }))
                .collect();
            return Ok(json!({ "items": list }));
        }
        "vaultThumb" => {
            let app = APP.get().ok_or("not ready")?.clone();
            let url = tauri::async_runtime::block_on(crate::vault::vault_thumb(app, s("id")))?;
            return Ok(json!({ "url": url }));
        }
        // Tasks: tick off and add.
        "taskDone" => crate::agenda::agenda_done(a["id"].as_u64().ok_or("which task?")?, a["done"].as_bool().unwrap_or(true)),
        "taskAdd" => {
            let t = s("text");
            if t.trim().is_empty() {
                return Err("empty".into());
            }
            crate::agenda::agenda_add_task(t.chars().take(300).collect());
        }
        // Exam countdowns (the Countdown tab's list).
        "exams" => {
            let app = APP.get().ok_or("not ready")?.clone();
            return Ok(json!({ "exams": crate::store::store_get(app, "countdowns".into())? }));
        }
        "ping" => {}
        _ => return Err("unknown".into()),
    }
    push();
    Ok(json!({ "ok": true }))
}

/// Cards due now across every deck (at most 40, most overdue first), with
/// each deck's retention so the phone can schedule them itself.
fn cards_due() -> Result<Value, String> {
    let app = APP.get().ok_or("not ready")?;
    let decks = crate::store::store_get(app.clone(), "flashcards".into())?;
    let now = now_ms() as f64;
    let mut due: Vec<(f64, Value)> = Vec::new();
    let mut info = Vec::new();
    for d in decks.as_array().into_iter().flatten() {
        info.push(json!({ "id": d["id"], "name": d["name"], "retention": d["retention"] }));
        for c in d["cards"].as_array().into_iter().flatten() {
            let at = c["due"].as_f64().unwrap_or(0.0);
            if at <= now {
                due.push((at, json!({ "deck": d["id"], "card": c })));
            }
        }
    }
    due.sort_by(|a, b| a.0.total_cmp(&b.0));
    let total = due.len();
    Ok(json!({ "decks": info, "total": total, "due": due.into_iter().take(40).map(|x| x.1).collect::<Vec<_>>() }))
}

/// Saves a card the phone graded (its new schedule) back into its deck.
fn grade_card(deck: &str, card: &Value) -> Result<Value, String> {
    let app = APP.get().ok_or("not ready")?;
    let id = card["id"].as_str().ok_or("which card?")?;
    let mut decks = crate::store::store_get(app.clone(), "flashcards".into())?;
    let c = decks
        .as_array_mut()
        .and_then(|ds| ds.iter_mut().find(|d| d["id"] == deck))
        .and_then(|d| d["cards"].as_array_mut())
        .and_then(|cs| cs.iter_mut().find(|c| c["id"] == id))
        .ok_or("that card is gone")?;
    // Only the schedule changes; the text stays as the laptop has it.
    for k in ["due", "ivl", "reps", "lapses", "s", "d", "last", "state"] {
        if let Some(v) = card.get(k) {
            c[k] = v.clone();
        }
    }
    crate::store::store_set(app.clone(), "flashcards".into(), decks)?;
    let _ = app.emit("store://changed", "flashcards");
    crate::focus::focus_card();
    Ok(json!({ "ok": true }))
}

// ---------------------------------------------------------------- tauri commands

#[derive(Serialize)]
pub struct Info {
    on: bool,
    /// By the laptop name (`name.local`): keeps working when its Wi-Fi address changes.
    url: Option<String>,
    /// By the current address, for networks where `.local` names don't work.
    ip_url: Option<String>,
    error: Option<String>,
    phones: usize,
    #[serde(rename = "where")]
    at: &'static str,
}

fn lan_ip() -> Option<String> {
    // No packet is sent: connecting a UDP socket just picks the outgoing interface.
    let u = UdpSocket::bind("0.0.0.0:0").ok()?;
    u.connect("192.168.1.1:80").or_else(|_| u.connect("8.8.8.8:80")).ok()?;
    let ip = u.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then(|| ip.to_string())
}

/// This computer's name, as phones find it on the local network (Bonjour / mDNS).
fn host_name() -> Option<String> {
    let n = std::env::var("COMPUTERNAME").ok()?.to_lowercase();
    (!n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then_some(n)
}

#[tauri::command]
pub fn phone_info() -> Info {
    let on = RUNNING.load(Ordering::SeqCst);
    Info {
        on,
        url: on.then(host_name).flatten().map(|h| format!("http://{h}.local:{PORT}/#k={}", *TOKEN.lock().unwrap())),
        ip_url: on
            .then(lan_ip)
            .flatten()
            .map(|ip| format!("http://{ip}:{PORT}/#k={}", *TOKEN.lock().unwrap())),
        error: ERROR.lock().unwrap().clone(),
        phones: clients(),
        at: *WHERE.lock().unwrap(),
    }
}

/// Forget every paired phone (they'll need the new code).
#[tauri::command]
pub fn phone_new_code() -> Info {
    *TOKEN.lock().unwrap() = new_token();
    save_token();
    CLIENTS.lock().unwrap().clear();
    phone_info()
}

/// From the laptop: "go to my phone" / "come back".
#[tauri::command]
pub fn phone_hop(to: String) -> Result<(), String> {
    if to == "phone" && clients() == 0 {
        return Err("Your phone isn't connected.".into());
    }
    hop(if to == "phone" { "phone" } else { "laptop" });
    Ok(())
}

/// The laptop finished flying him off-screen: he appears on the phone.
#[tauri::command]
pub fn phone_arrived() {
    *WHERE.lock().unwrap() = "phone";
    if let Some(app) = APP.get() {
        crate::island::place(app);
    }
    push();
    if clients() == 0 {
        hop("laptop");
    }
}
