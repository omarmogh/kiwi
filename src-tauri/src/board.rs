//! Study maps: Kiwi lays a topic out on one screen, a core card in the middle
//! with sections around it (signs & symptoms, management...). The model answers
//! in JSON, the board window draws it, and the student can point at a section
//! ("more detail top right", "make management high-yield") to have it rewritten.

use std::path::PathBuf;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::brain::{self, Online};

const SHAPE: &str = r#"Reply with JSON only, in exactly this shape:
{
  "title": "Topic name",
  "tagline": "One sentence: what it is, in plain words.",
  "center": {
    "summary": "2-3 sentences: the core idea that makes the rest make sense.",
    "keyfacts": ["3-5 must-know facts, each under 12 words"],
    "image": "Wikimedia Commons search words for one picture that shows the idea (e.g. 'chalazion eyelid'), or empty"
  },
  "sections": [
    {
      "id": "s1",
      "title": "Short title",
      "icon": "one emoji",
      "kind": "bullets | table | steps | compare | text | mnemonic",
      "level": "standard | detailed | brief | high-yield",
      "bullets": ["for bullets/mnemonic: short lines"],
      "table": { "head": ["col", "col"], "rows": [["cell", "cell"]] },
      "steps": ["for steps: ordered, first to last"],
      "text": "for text: a short paragraph",
      "image": "Commons search words when a picture really helps this section, else empty",
      "pearl": "one exam pearl, pitfall or 'why' that makes it stick, or empty",
      "links": ["ids of sections this one connects to"]
    }
  ],
  "sources": ["Book title p.12 (only books from the passages you were given)"]
}
Rules:
- 6 to 8 sections (fewer only for a very narrow topic), chosen for this kind of topic. A disease: definition & epidemiology, cause & mechanism, signs & symptoms, diagnosis, differentials (a compare table), management (steps), complications, high-yield pearls. A drug: mechanism, uses, dosing notes, side effects, interactions, contraindications. A process or concept: pick what explains it best.
- Fill only the field that matches "kind" (table and compare use "table"; mnemonic uses "bullets" with the mnemonic first).
- Teach for understanding: say WHY things happen (mechanism -> sign), not just lists. Order bullets from most to least important.
- Bullets under 14 words. No filler, no repeating the same fact in two sections.
- Mark key terms with **bold**. Use ==double equals== sparingly: at most one must-know phrase per section, never whole sentences. Arrows (↑ ↓ →) are fine.
- Images where seeing it helps understanding (the lesion or sign itself, the anatomy, a classic investigation finding): 2 to 4 in total, search words short and specific.
- Accurate and current. If unsure of something, leave it out."#;

/// Shows the board window; with a topic, it starts a new map on it.
pub fn open(app: &AppHandle, topic: Option<&str>) {
    let Some(w) = app.get_webview_window("board") else { return };
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    if let Some(t) = topic.filter(|t| !t.trim().is_empty()) {
        let _ = app.emit_to("board", "board://make", t.trim().to_string());
    }
}

/// Passes a spoken or typed instruction ("go deeper on the top right") to the open board.
pub fn change(app: &AppHandle, instruction: &str) -> bool {
    match app.get_webview_window("board") {
        Some(w) if w.is_visible().unwrap_or(false) => {
            let _ = app.emit_to("board", "board://change", instruction.to_string());
            true
        }
        _ => false,
    }
}

/// Closing the board hides it, so the map is still there next time.
pub fn setup(app: &AppHandle) {
    // Debug builds: KIWI_MAP_TEST=topic prints a map made at startup (checks the model's JSON).
    #[cfg(debug_assertions)]
    if let Ok(topic) = std::env::var("KIWI_MAP_TEST") {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            let t = std::time::Instant::now();
            let r = tauri::async_runtime::block_on(board_make(app, topic, None));
            match r {
                Ok(v) => eprintln!("board test: {:.1}s
{}", t.elapsed().as_secs_f32(), serde_json::to_string_pretty(&v).unwrap_or_default()),
                Err(e) => eprintln!("board test failed: {e}"),
            }
        });
    }
    if let Some(w) = app.get_webview_window("board") {
        let w2 = w.clone();
        w.on_window_event(move |e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                let _ = w2.hide();
            }
        });
    }
}

#[tauri::command]
pub fn open_board(app: AppHandle, topic: Option<String>) {
    open(&app, topic.as_deref());
}

/// Online models, Gemini first (it's the best at long structured answers here).
fn models(app: &AppHandle) -> Vec<Online> {
    let s = app.state::<crate::AppState>().settings.lock().unwrap().clone();
    let mut all = crate::keyed_online(&s);
    all.sort_by_key(|o| match (o.provider.as_str(), o.model.contains("lite")) {
        ("gemini", false) => 0,
        ("gemini", true) => 1,
        _ => 2,
    });
    all
}

/// One JSON answer from the first model that gives a usable one.
fn ask_json(app: &AppHandle, system: &str, user: &str) -> Result<(Value, String), String> {
    ask_with(&models(app), system, user)
}

fn ask_with(cands: &[Online], system: &str, user: &str) -> Result<(Value, String), String> {
    if cands.is_empty() {
        return Err("Study maps need an online model. Add a free Gemini key in Settings → Brain.".into());
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(90))
        .build();
    let mut last = String::from("no model answered");
    for o in cands.iter().take(5) {
        let Some((_, url, _)) = brain::provider(&o.provider) else { continue };
        let mut body = json!({
            "model": o.model,
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
            "response_format": { "type": "json_object" },
            "max_tokens": 8192,
        });
        if o.provider == "gemini" || o.model.contains("gpt-oss") {
            body["reasoning_effort"] = json!("low");
        }
        let resp = agent.post(url).set("Authorization", &format!("Bearer {}", o.key)).send_json(body);
        let text = match resp {
            Ok(r) => match r.into_json::<Value>() {
                Ok(v) => v["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string(),
                Err(e) => {
                    last = format!("{}: {e}", o.model);
                    continue;
                }
            },
            Err(ureq::Error::Status(code, r)) => {
                last = format!("{} {code}: {}", o.model, r.into_string().unwrap_or_default().chars().take(160).collect::<String>());
                eprintln!("board: {last}");
                continue;
            }
            Err(e) => {
                last = format!("{}: {e}", o.model);
                eprintln!("board: {last}");
                continue;
            }
        };
        match parse(&text) {
            Some(v) => return Ok((v, brain::label(&o.provider, &o.model))),
            None => {
                last = format!("{} sent something that wasn't a map", o.model);
                eprintln!("board: {last}");
            }
        }
    }
    Err(format!("Couldn't make the map ({last})."))
}

/// The JSON object in a reply, even when it's wrapped in ``` fences or prose.
fn parse(text: &str) -> Option<Value> {
    let (a, b) = (text.find('{')?, text.rfind('}')?);
    serde_json::from_str::<Value>(text.get(a..=b)?).ok().filter(|v| v.is_object())
}

fn passages(query: &str) -> String {
    let hits = crate::library::search(query, 6);
    if hits.is_empty() {
        return String::new();
    }
    let mut s = String::from("\n\nPassages from the student's own books (prefer these where they apply, and list the ones you used in sources):\n");
    for h in hits {
        let page = if h.page > 0 { format!(" p.{}", h.page) } else { String::new() };
        s.push_str(&format!("\n[{}{}]\n{}\n", h.title, page, h.text.chars().take(1200).collect::<String>()));
    }
    s
}

/// Builds a new map on a topic. `focus` is optional ("for USMLE step 1", "kid-friendly").
#[tauri::command]
pub async fn board_make(app: AppHandle, topic: String, focus: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let system = format!(
            "You are Kiwi, a study companion for a medical student. You build one-screen study maps \
             that teach a topic better than a textbook: the core idea in the middle, and the sections \
             around it, each tight, structured and easy to scan.\n\n{SHAPE}"
        );
        let mut user = format!("Make a study map of: {topic}");
        if let Some(f) = focus.filter(|f| !f.trim().is_empty()) {
            user.push_str(&format!("\nFocus: {f}"));
        }
        user.push_str(&passages(&topic));
        let (mut v, by) = ask_json(&app, &system, &user)?;
        v["by"] = json!(by);
        Ok(v)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Changes the map from an instruction. `layout` says where each section sits on
/// screen ("s3: top right"), so "the top right section" can be resolved;
/// `selected` is the section the student clicked, if any; `quote` is highlighted text.
#[tauri::command]
pub async fn board_change(
    app: AppHandle,
    board: Value,
    instruction: String,
    layout: String,
    selected: Option<String>,
    quote: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let system = format!(
            "You are Kiwi, editing a study map that is on the student's screen. Change only what the \
             instruction asks. Section shapes follow these rules:\n\n{SHAPE}\n\n\
             For this edit, reply with JSON only:\n\
             {{\"say\": \"one short sentence to the student about what you changed (or the answer, if they only asked a question)\",\n \
             \"replace\": [full section objects, keeping their id],\n \"add\": [new section objects with new ids],\n \
             \"remove\": [\"ids\"],\n \"center\": optional new center object, only if asked}}\n\
             Levels: \"detailed\" = more depth, mechanisms and numbers (up to ~12 bullets or a fuller table); \
             \"brief\" = the 3-5 lines that matter; \"high-yield\" = only what exams test, with **bold** and ==marks==, plus a pearl. \
             Keep the same kind unless another kind explains it better."
        );
        let mut user = format!(
            "Where each section is on screen:\n{layout}\n\nThe map:\n{}\n\nInstruction: {instruction}",
            serde_json::to_string(&board).unwrap_or_default()
        );
        if let Some(s) = selected.filter(|s| !s.is_empty()) {
            user.push_str(&format!("\nThe student has section {s} selected (\"this section\" means it)."));
        }
        if let Some(q) = quote.filter(|q| !q.trim().is_empty()) {
            user.push_str(&format!("\nThey highlighted: \"{}\"", q.chars().take(400).collect::<String>()));
        }
        let title = board["title"].as_str().unwrap_or("").to_string();
        user.push_str(&passages(&format!("{title} {instruction}")));
        let (v, _) = ask_json(&app, &system, &user)?;
        Ok(v)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A free picture from Wikimedia Commons for some search words: its image URL and page.
#[tauri::command]
pub async fn board_image(query: String) -> Option<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(12)).user_agent("KiwiStudy/0.2 (desktop study app)").build();
        let r: Value = agent
            .get("https://commons.wikimedia.org/w/api.php")
            .query("action", "query")
            .query("format", "json")
            .query("generator", "search")
            .query("gsrsearch", &format!("{query} filetype:bitmap"))
            .query("gsrnamespace", "6")
            .query("gsrlimit", "6")
            .query("prop", "imageinfo")
            .query("iiprop", "url|mime")
            .query("iiurlwidth", "560")
            .call()
            .ok()?
            .into_json()
            .ok()?;
        let mut pages: Vec<&Value> = r["query"]["pages"].as_object()?.values().collect();
        pages.sort_by_key(|p| p["index"].as_i64().unwrap_or(99));
        pages.into_iter().find_map(|p| {
            let i = &p["imageinfo"][0];
            let mime = i["mime"].as_str().unwrap_or("");
            (mime == "image/jpeg" || mime == "image/png").then(|| {
                json!({
                    "url": i["thumburl"].as_str().or(i["url"].as_str()),
                    "page": i["descriptionurl"],
                    "title": p["title"].as_str().unwrap_or("").trim_start_matches("File:"),
                })
            })
        })
    })
    .await
    .ok()
    .flatten()
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("maps");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn safe(id: &str) -> String {
    id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(40).collect()
}

/// Saves a map (with the student's highlights) under its id.
#[tauri::command]
pub fn board_save(app: AppHandle, id: String, board: Value) -> Result<(), String> {
    let id = safe(&id);
    if id.is_empty() {
        return Err("no id".into());
    }
    std::fs::write(dir(&app)?.join(format!("{id}.json")), serde_json::to_vec(&board).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

/// Saved maps, newest first: id, title and when.
#[tauri::command]
pub fn board_list(app: AppHandle) -> Vec<Value> {
    let Ok(d) = dir(&app) else { return Vec::new() };
    let mut out: Vec<(std::time::SystemTime, Value)> = std::fs::read_dir(d)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension()? != "json" {
                return None;
            }
            let when = e.metadata().ok()?.modified().ok()?;
            let v: Value = serde_json::from_slice(&std::fs::read(&p).ok()?).ok()?;
            Some((when, json!({ "id": p.file_stem()?.to_str()?, "title": v["title"] })))
        })
        .collect();
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().take(30).map(|x| x.1).collect()
}

#[tauri::command]
pub fn board_load(app: AppHandle, id: String) -> Result<Value, String> {
    let p = dir(&app)?.join(format!("{}.json", safe(&id)));
    serde_json::from_slice(&std::fs::read(p).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn board_delete(app: AppHandle, id: String) -> Result<(), String> {
    std::fs::remove_file(dir(&app)?.join(format!("{}.json", safe(&id)))).map_err(|e| e.to_string())
}
