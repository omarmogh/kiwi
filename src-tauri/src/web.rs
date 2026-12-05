//! Web peek for Spotlight: a short overview from Wikipedia plus the top web
//! results (DuckDuckGo's plain HTML page). Free, no keys, no AI; only the
//! query is sent, and only when Spotlight's web search is on.

use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, sync::Mutex, time::Duration};

#[derive(Serialize, Clone, Default)]
pub struct Hit {
    title: String,
    url: String,
    site: String,
    snippet: String,
}

#[derive(Serialize, Clone, Default)]
pub struct Peek {
    query: String,
    /// Wikipedia overview (title, text, picture, page).
    title: Option<String>,
    extract: Option<String>,
    description: Option<String>,
    image: Option<String>,
    wiki: Option<String>,
    results: Vec<Hit>,
}

static CACHE: Mutex<Option<HashMap<String, Peek>>> = Mutex::new(None);

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(6))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Kiwiti/1.0")
        .build()
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

fn get_json(url: &str) -> Option<Value> {
    agent().get(url).call().ok()?.into_json().ok()
}

/// The best Wikipedia article for the query, summarised.
fn wikipedia(q: &str, p: &mut Peek) {
    let Some(s) = get_json(&format!("https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=1&format=json&srsearch={}", enc(q))) else { return };
    let Some(title) = s["query"]["search"][0]["title"].as_str() else { return };
    let Some(v) = get_json(&format!("https://en.wikipedia.org/api/rest_v1/page/summary/{}", enc(&title.replace(' ', "_")))) else { return };
    if v["type"].as_str() == Some("disambiguation") {
        return;
    }
    let text = |k: &str| v[k].as_str().map(str::to_string).filter(|s| !s.is_empty());
    p.title = text("title");
    p.extract = text("extract");
    p.description = text("description");
    p.image = v["thumbnail"]["source"].as_str().map(str::to_string);
    p.wiki = v["content_urls"]["desktop"]["page"].as_str().map(str::to_string);
}

fn unescape(s: &str) -> String {
    let mut out = s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ");
    // Strip any tags left (<b> around matches).
    while let (Some(a), Some(b)) = (out.find('<'), out.find('>')) {
        if b < a {
            break;
        }
        out.replace_range(a..=b, "");
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Text between `start` (after it) and the next `end`.
fn between<'a>(s: &'a str, start: &str, end: &str) -> Option<(&'a str, usize)> {
    let a = s.find(start)? + start.len();
    let b = s[a..].find(end)? + a;
    Some((&s[a..b], b))
}

/// Top results from DuckDuckGo's no-JavaScript page.
fn results(q: &str) -> Vec<Hit> {
    let Ok(r) = agent().get(&format!("https://html.duckduckgo.com/html/?q={}", enc(q))).call() else { return vec![] };
    let Ok(html) = r.into_string() else { return vec![] };
    let mut out = Vec::new();
    for block in html.split("class=\"result__a\"").skip(1) {
        let Some((href, _)) = between(block, "href=\"", "\"") else { continue };
        // Links go through a redirect: //duckduckgo.com/l/?uddg=<real url>&...
        let url = match href.find("uddg=") {
            Some(i) => pct_decode(href[i + 5..].split('&').next().unwrap_or("")),
            None => href.to_string(),
        };
        if !url.starts_with("http") || url.contains("duckduckgo.com/y.js") {
            continue; // ads
        }
        let title = between(block, ">", "</a>").map(|t| unescape(t.0)).unwrap_or_default();
        let snippet = between(block, "class=\"result__snippet\"", "</a>").and_then(|(t, _)| t.split_once('>').map(|x| unescape(x.1))).unwrap_or_default();
        let site = url.split('/').nth(2).unwrap_or("").trim_start_matches("www.").to_string();
        if !title.is_empty() {
            out.push(Hit { title, url, site, snippet });
        }
        if out.len() >= 6 {
            break;
        }
    }
    out
}

#[tauri::command]
pub async fn web_peek(app: tauri::AppHandle, query: String) -> Result<Peek, String> {
    use tauri::Manager;
    let on = app.try_state::<crate::AppState>().map(|s| s.settings.lock().unwrap().spotlight_web).unwrap_or(false);
    if !on {
        return Err("Web search is off in Settings → Spotlight".into());
    }
    let q = query.trim().to_string();
    let key = q.to_lowercase();
    if let Some(p) = CACHE.lock().unwrap().get_or_insert_with(HashMap::new).get(&key) {
        return Ok(p.clone());
    }
    let p = tauri::async_runtime::spawn_blocking(move || {
        let mut p = Peek { query: q.clone(), ..Default::default() };
        let q2 = q.clone();
        let web = std::thread::spawn(move || results(&q2));
        wikipedia(&q, &mut p);
        p.results = web.join().unwrap_or_default();
        p
    })
    .await
    .map_err(|e| e.to_string())?;
    if p.extract.is_none() && p.results.is_empty() {
        return Err("offline".into());
    }
    let mut c = CACHE.lock().unwrap();
    let c = c.get_or_insert_with(HashMap::new);
    if c.len() > 60 {
        c.clear();
    }
    c.insert(key, p.clone());
    Ok(p)
}
