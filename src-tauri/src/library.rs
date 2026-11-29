//! Reference library: books and notes the student adds are split into short
//! passages (with their page number) and indexed with SQLite FTS5. Before each
//! answer the brain looks up the few passages that match what was said, in a
//! few milliseconds, and answers from them instead of from memory.

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use pdfium_render::prelude::*;
use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

static DB: OnceLock<PathBuf> = OnceLock::new();
static QUEUE: OnceLock<Mutex<mpsc::Sender<i64>>> = OnceLock::new();

/// Words per passage, and words shared with the next one so a fact that
/// straddles a boundary is still found whole.
const PASSAGE_WORDS: usize = 110;
const OVERLAP_WORDS: usize = 25;
/// Pages indexed per database transaction (and per progress update).
const BATCH_PAGES: usize = 40;

pub const FILE_TYPES: [&str; 4] = ["pdf", "epub", "txt", "md"];

#[derive(Serialize, Clone, Debug)]
pub struct Book {
    pub id: i64,
    pub title: String,
    pub path: String,
    pub pages: i64,
    pub passages: i64,
    /// "queued", "indexing 40%", "ready", or an error message.
    pub status: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Hit {
    pub title: String,
    /// 0 when the source has no pages (plain text notes).
    pub page: i64,
    pub text: String,
}

fn open(path: &Path) -> rusqlite::Result<Connection> {
    let c = Connection::open(path)?;
    c.busy_timeout(Duration::from_secs(5))?;
    c.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
         CREATE TABLE IF NOT EXISTS books(
             id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
             pages INTEGER NOT NULL DEFAULT 0, passages INTEGER NOT NULL DEFAULT 0,
             status TEXT NOT NULL);
         CREATE VIRTUAL TABLE IF NOT EXISTS passages USING fts5(
             text, book UNINDEXED, page UNINDEXED,
             tokenize = 'porter unicode61 remove_diacritics 2');",
    )?;
    Ok(c)
}

thread_local! {
    static CONN: RefCell<Option<Connection>> = const { RefCell::new(None) };
}

/// Runs `f` on this thread's connection, opening it on first use.
fn with_conn<T>(f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
    let path = DB.get().ok_or("library not started")?;
    CONN.with(|cell| {
        let mut slot = cell.borrow_mut();
        if slot.is_none() {
            *slot = Some(open(path).map_err(|e| e.to_string())?);
        }
        f(slot.as_ref().unwrap()).map_err(|e| e.to_string())
    })
}

/// Opens the library and starts the background indexer. Files left half
/// indexed when Kiwi last closed are indexed again.
pub fn start(app: AppHandle, db: PathBuf, pdfium_dir: PathBuf) {
    if let Some(dir) = db.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = DB.set(db.clone());
    let (tx, rx) = mpsc::channel::<i64>();
    let unfinished: Vec<i64> = with_conn(|c| {
        let mut st = c.prepare("SELECT id FROM books WHERE status != 'ready' AND status NOT LIKE 'error%' AND status NOT LIKE 'no text%'")?;
        let ids = st.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<Vec<i64>>>()?;
        Ok(ids)
    })
    .unwrap_or_default();
    for id in unfinished {
        let _ = tx.send(id);
    }
    let _ = QUEUE.set(Mutex::new(tx));
    thread::Builder::new()
        .name("library".into())
        .spawn(move || indexer(app, db, pdfium_dir, rx))
        .expect("spawn library thread");
}

pub fn list() -> Result<Vec<Book>, String> {
    with_conn(|c| {
        let mut st = c.prepare("SELECT id, title, path, pages, passages, status FROM books ORDER BY title COLLATE NOCASE")?;
        let books = st
            .query_map([], |r| {
                Ok(Book {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    path: r.get(2)?,
                    pages: r.get(3)?,
                    passages: r.get(4)?,
                    status: r.get(5)?,
                })
            })?
            .collect();
        books
    })
}

/// Queues files for indexing. Files already in the library are skipped.
pub fn add(paths: &[PathBuf]) -> Result<(), String> {
    for path in paths {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        if !FILE_TYPES.contains(&ext.as_str()) {
            continue;
        }
        let title = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Untitled").to_string();
        let p = path.display().to_string();
        let id: Option<i64> = with_conn(|c| {
            let n = c.execute("INSERT OR IGNORE INTO books(path, title, status) VALUES (?1, ?2, 'queued')", params![p, title])?;
            Ok((n > 0).then(|| c.last_insert_rowid()))
        })?;
        if let (Some(id), Some(q)) = (id, QUEUE.get()) {
            let _ = q.lock().unwrap().send(id);
        }
    }
    Ok(())
}

pub fn remove(id: i64) -> Result<(), String> {
    with_conn(|c| {
        c.execute("DELETE FROM passages WHERE book = ?1", [id])?;
        c.execute("DELETE FROM books WHERE id = ?1", [id])?;
        Ok(())
    })
}

fn indexer(app: AppHandle, db: PathBuf, pdfium_dir: PathBuf, rx: mpsc::Receiver<i64>) {
    let conn = match open(&db) {
        Ok(c) => c,
        Err(e) => return eprintln!("library: can't open {} ({e})", db.display()),
    };
    let mut pdfium: Option<Pdfium> = None;
    for id in rx {
        let Ok((path, title)) = conn.query_row("SELECT path, title FROM books WHERE id = ?1", [id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) else {
            continue; // removed while queued
        };
        let _ = conn.execute("DELETE FROM passages WHERE book = ?1", [id]);
        let _ = conn.execute("UPDATE books SET status = 'indexing', passages = 0 WHERE id = ?1", [id]);
        let _ = app.emit("kiwi://library", ());
        let t = std::time::Instant::now();
        let notify = || {
            let _ = app.emit("kiwi://library", ());
        };
        let mut job = Job { conn: &conn, notify: &notify, id, passages: 0 };
        let result = job.index(Path::new(&path), &mut pdfium, &pdfium_dir);
        let status = match result {
            Ok(_) if job.passages == 0 => "no text found (a scanned PDF needs OCR first)".to_string(),
            Ok(_) => "ready".to_string(),
            Err(e) => format!("error: {e}"),
        };
        eprintln!("library: {title}: {status}, {} passages in {:.1}s", job.passages, t.elapsed().as_secs_f32());
        let _ = conn.execute("UPDATE books SET status = ?2, passages = ?3 WHERE id = ?1", params![id, status, job.passages]);
        let _ = app.emit("kiwi://library", ());
    }
}

struct Job<'a> {
    conn: &'a Connection,
    notify: &'a dyn Fn(),
    id: i64,
    passages: i64,
}

impl Job<'_> {
    fn index(&mut self, path: &Path, pdfium: &mut Option<Pdfium>, pdfium_dir: &Path) -> Result<(), String> {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        match ext.as_str() {
            "pdf" => {
                if pdfium.is_none() {
                    let lib = Pdfium::pdfium_platform_library_name_at_path(pdfium_dir);
                    let bindings = Pdfium::bind_to_library(&lib)
                        .map_err(|e| format!("pdfium.dll not loaded ({e}); run scripts/fetch-models.ps1"))?;
                    *pdfium = Some(Pdfium::new(bindings));
                }
                let doc = pdfium
                    .as_ref()
                    .unwrap()
                    .load_pdf_from_file(path, None)
                    .map_err(|e| format!("can't open PDF ({e})"))?;
                let pages = doc.pages();
                let total = pages.len() as usize;
                self.set_pages(total);
                let mut batch = Vec::new();
                for (i, page) in pages.iter().enumerate() {
                    if let Ok(text) = page.text() {
                        batch.push((i as i64 + 1, text.all()));
                    }
                    if batch.len() >= BATCH_PAGES || i + 1 == total {
                        self.store(&batch)?;
                        batch.clear();
                        self.progress(i + 1, total)?;
                    }
                }
                Ok(())
            }
            "epub" => {
                let mut doc = epub::doc::EpubDoc::new(path).map_err(|e| format!("can't open EPUB ({e})"))?;
                if let Some(title) = doc.get_title().filter(|t| !t.trim().is_empty()) {
                    let _ = self.conn.execute("UPDATE books SET title = ?2 WHERE id = ?1", params![self.id, title.trim()]);
                }
                let total = doc.get_num_chapters();
                self.set_pages(total);
                let mut batch = Vec::new();
                let mut i = 0;
                loop {
                    if let Some((html, _)) = doc.get_current_str() {
                        // Sections stand in for pages.
                        batch.push((i as i64 + 1, strip_html(&html)));
                    }
                    i += 1;
                    let more = doc.go_next();
                    if batch.len() >= BATCH_PAGES || !more {
                        self.store(&batch)?;
                        batch.clear();
                        self.progress(i, total.max(i))?;
                    }
                    if !more {
                        return Ok(());
                    }
                }
            }
            "txt" | "md" => {
                let text = std::fs::read_to_string(path).map_err(|e| format!("can't read file ({e})"))?;
                self.set_pages(0);
                self.store(&[(0, text)])
            }
            _ => Err("unsupported file type".into()),
        }
    }

    fn set_pages(&self, n: usize) {
        let _ = self.conn.execute("UPDATE books SET pages = ?2 WHERE id = ?1", params![self.id, n as i64]);
    }

    fn store(&mut self, pages: &[(i64, String)]) -> Result<(), String> {
        let tx = self.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        {
            let mut ins = tx
                .prepare_cached("INSERT INTO passages(text, book, page) VALUES (?1, ?2, ?3)")
                .map_err(|e| e.to_string())?;
            for (page, text) in pages {
                for passage in passages(text) {
                    ins.execute(params![passage, self.id, page]).map_err(|e| e.to_string())?;
                    self.passages += 1;
                }
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }

    /// Updates progress; errors out if the book was removed meanwhile.
    fn progress(&self, done: usize, total: usize) -> Result<(), String> {
        let pct = if total == 0 { 100 } else { done * 100 / total };
        let n = self
            .conn
            .execute(
                "UPDATE books SET status = ?2, passages = ?3 WHERE id = ?1",
                params![self.id, format!("indexing {pct}%"), self.passages],
            )
            .map_err(|e| e.to_string())?;
        if n == 0 {
            let _ = self.conn.execute("DELETE FROM passages WHERE book = ?1", [self.id]);
            return Err("removed".into());
        }
        (self.notify)();
        Ok(())
    }
}

/// Joins words split across lines ("refrac-\ntion") and collapses whitespace.
fn clean(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '-' && i > 0 && chars[i - 1].is_alphabetic() {
            let mut j = i + 1;
            while j < chars.len() && (chars[j] == '\r' || chars[j] == ' ') {
                j += 1;
            }
            if j < chars.len() && chars[j] == '\n' {
                let mut k = j + 1;
                while k < chars.len() && chars[k].is_whitespace() {
                    k += 1;
                }
                if k < chars.len() && chars[k].is_lowercase() {
                    i = k;
                    continue;
                }
            }
        }
        out.push(c);
        i += 1;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Overlapping windows of about `PASSAGE_WORDS` words.
fn passages(text: &str) -> Vec<String> {
    let text = clean(text);
    let words: Vec<&str> = text.split(' ').filter(|w| !w.is_empty()).collect();
    if words.len() < 8 {
        return Vec::new(); // headers, page numbers, blank pages
    }
    let step = PASSAGE_WORDS - OVERLAP_WORDS;
    let mut out = Vec::new();
    let mut start = 0;
    loop {
        let end = (start + PASSAGE_WORDS).min(words.len());
        out.push(words[start..end].join(" "));
        if end == words.len() {
            return out;
        }
        start += step;
    }
}

fn strip_html(html: &str) -> String {
    // Drop <head>, <script> and <style> with their contents.
    let mut doc = html.to_string();
    for tag in ["head", "script", "style"] {
        let (open, close) = (format!("<{tag}"), format!("</{tag}>"));
        let mut out = String::with_capacity(doc.len());
        let mut r = doc.as_str();
        while let Some(a) = r.find(&open) {
            let next = r[a + open.len()..].chars().next();
            if !next.is_some_and(|c| c == '>' || c.is_whitespace()) {
                // <header>, <scripts-x>: not the tag we're skipping.
                out.push_str(&r[..a + open.len()]);
                r = &r[a + open.len()..];
                continue;
            }
            out.push_str(&r[..a]);
            r = match r[a..].find(&close) {
                Some(b) => &r[a + b + close.len()..],
                None => "",
            };
        }
        out.push_str(r);
        doc = out;
    }
    let rest = doc.as_str();
    let mut text = String::with_capacity(rest.len());
    let mut in_tag = false;
    for c in rest.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                text.push(' ');
            }
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    decode_entities(&text)
}

fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find('&') {
        out.push_str(&rest[..a]);
        let tail = &rest[a..];
        let end = tail.find(';').filter(|&e| e <= 10);
        let decoded = end.and_then(|e| {
            let name = &tail[1..e];
            let ch = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                _ if name.starts_with("#x") => u32::from_str_radix(&name[2..], 16).ok().and_then(char::from_u32),
                _ if name.starts_with('#') => name[1..].parse().ok().and_then(char::from_u32),
                _ => None,
            };
            ch.map(|c| (c, e))
        });
        match decoded {
            Some((c, e)) => {
                out.push(c);
                rest = &tail[e + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Words that say nothing about the topic.
const STOP: &[&str] = &[
    "the", "and", "for", "are", "but", "not", "you", "all", "any", "can", "had", "her", "was", "one",
    "our", "out", "has", "him", "his", "how", "its", "may", "new", "now", "old", "see", "two", "way",
    "who", "did", "get", "got", "let", "say", "she", "too", "use", "that", "this", "with", "have",
    "from", "they", "will", "would", "there", "their", "what", "about", "which", "when", "make",
    "like", "time", "just", "know", "take", "into", "your", "some", "could", "them", "than", "then",
    "also", "does", "isn't", "it's", "i'm", "don't", "doesn't", "yeah", "okay", "kiwi", "think",
    "mean", "right", "wrong", "memorized", "tell", "explain", "thing", "things", "really", "very",
    "much", "should", "because", "here", "where", "why", "were", "been", "being", "important",
    "function", "something", "actually", "different", "question", "remember", "basically", "called",
];

/// Topic words of `text`, at most 12, in order.
fn keywords(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for w in text.split(|c: char| !c.is_alphanumeric() && c != '\'') {
        let w = w.trim_matches('\'').to_lowercase();
        if w.chars().count() < 3 || STOP.contains(&w.as_str()) || w.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if !out.contains(&w) {
            out.push(w);
        }
        if out.len() == 12 {
            break;
        }
    }
    out
}

/// The `k` passages that best match `text`. A passage must contain at least
/// two of the topic words, or one long specific term, so loose matches are
/// dropped.
pub fn search(text: &str, k: usize) -> Vec<Hit> {
    let words = keywords(text);
    if words.is_empty() || DB.get().is_none() {
        return Vec::new();
    }
    let query = words.iter().map(|w| format!("\"{}\"", w.replace('"', ""))).collect::<Vec<_>>().join(" OR ");
    let need = words.len().min(2);
    let rows = with_conn(|c| {
        let mut st = c.prepare_cached(
            "SELECT b.title, x.page, x.text FROM
                 (SELECT page, text, book, bm25(passages) AS score FROM passages
                  WHERE passages MATCH ?1 ORDER BY score LIMIT ?2) x
             JOIN books b ON b.id = x.book ORDER BY x.score",
        )?;
        let rows = st
            .query_map(params![query, (k * 4) as i64], |r| {
                Ok(Hit { title: r.get(0)?, page: r.get(1)?, text: r.get(2)? })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
    .unwrap_or_else(|e| {
        eprintln!("library: search failed ({e})");
        Vec::new()
    });
    rows.into_iter()
        .filter(|h| {
            let lower = h.text.to_lowercase();
            // Prefix match stands in for stemming ("refractive" / "refraction").
            let found: Vec<&String> =
                words.iter().filter(|w| lower.contains(&w.chars().take(6).collect::<String>())).collect();
            // A long specific term ("conjunctiva") is enough on its own.
            found.len() >= need || found.iter().any(|w| w.chars().count() >= 8)
        })
        .take(k)
        .collect()
}

/// Passages as a note for the model, or None when nothing matched.
pub fn note(hits: &[Hit]) -> Option<String> {
    if hits.is_empty() {
        return None;
    }
    let mut s = String::from(
        "Passages from the student's own reference books that match what they just said. \
         Base your answer on them when they are relevant, and when you rely on one, mention the book \
         and page the way you would say it aloud (for example: your Guyton says on page 412 that ...), \
         never \"p.\" and never brackets. If the student's claim contradicts a passage, the passage wins. \
         Ignore passages that are off topic.\n",
    );
    let books = list().unwrap_or_default();
    for (i, h) in hits.iter().enumerate() {
        let page = books.iter().find(|b| b.title == h.title).map(|b| printed_page(b.id, h.page)).unwrap_or(h.page);
        let source = if h.page > 0 { format!("{}, page {page}", short_title(&h.title)) } else { short_title(&h.title) };
        s.push_str(&format!("[{}] {source}: {}\n", i + 1, h.text));
    }
    Some(s)
}

// ---------------------------------------------------------------- finding a topic

/// Lowercase words, single-spaced ("Cystic  Fibrosis!" -> "cystic fibrosis").
fn norm(s: &str) -> String {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The book a name refers to ("first aid", "FA", "guyton"), if one matches.
pub fn find_book(name: &str) -> Option<Book> {
    let mut n = norm(name);
    for (short, long) in [("fa", "first aid"), ("bnb", "boards and beyond")] {
        if n == short {
            n = long.to_string();
        }
    }
    let words: Vec<&str> = n.split(' ').filter(|w| !["the", "my", "book", "in", "of", "pdf"].contains(w)).collect();
    if words.is_empty() || words.iter().map(|w| w.len()).sum::<usize>() < 2 {
        return None;
    }
    list().ok()?.into_iter().find(|b| {
        let t = norm(&b.title);
        words.iter().all(|w| t.split(' ').any(|tw| tw == *w))
    })
}

static OFFSETS: Mutex<Vec<(i64, i64)>> = Mutex::new(Vec::new());

/// How far the printed page numbers are from the PDF's pages (front matter:
/// First Aid's printed page 58 is PDF page 80). Learned from the page
/// numbers printed at the start of each page; 0 when they aren't there.
fn page_offset(book: i64) -> i64 {
    if let Some(&(_, o)) = OFFSETS.lock().unwrap().iter().find(|(b, _)| *b == book) {
        return o;
    }
    let mut counts: Vec<(i64, usize)> = Vec::new();
    let mut pages = 0usize;
    let _ = with_conn(|c| {
        let mut st = c.prepare("SELECT page, substr(text, 1, 12) FROM passages WHERE book = ?1")?;
        let mut rows = st.query(params![book])?;
        let mut last = -1i64;
        while let Some(r) = rows.next()? {
            let page: i64 = r.get(0)?;
            if page == last {
                continue;
            }
            last = page;
            pages += 1;
            let head: String = r.get(1)?;
            let digits: String = head.trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(n) = digits.parse::<i64>() {
                if digits.len() <= 4 {
                    let o = page - n;
                    match counts.iter_mut().find(|(x, _)| *x == o) {
                        Some(e) => e.1 += 1,
                        None => counts.push((o, 1)),
                    }
                }
            }
        }
        Ok(())
    });
    let o = match counts.into_iter().max_by_key(|(_, n)| *n) {
        Some((o, n)) if pages > 0 && n * 4 >= pages => o,
        _ => 0,
    };
    OFFSETS.lock().unwrap().push((book, o));
    o
}

/// A book title the way people say it ("First Aid for the USMLE Step 1 2026 -
/// 9781264775781" -> "First Aid for the USMLE Step 1 2026").
pub fn short_title(title: &str) -> String {
    let t = title.trim().trim_end_matches(".pdf").trim_end_matches(".PDF");
    if let Some(i) = t.rfind(" - ") {
        let tail = t[i + 3..].trim();
        if tail.chars().filter(|c| c.is_ascii_digit()).count() >= 8 {
            return t[..i].trim().to_string();
        }
    }
    t.replace('_', " ").to_string()
}

/// PDF page for a page number printed in the book.
pub fn pdf_page(book: i64, printed: i64) -> i64 {
    printed + page_offset(book)
}

/// Page number printed in the book for a PDF page.
pub fn printed_page(book: i64, pdf: i64) -> i64 {
    let o = page_offset(book);
    if o > 0 && pdf > o { pdf - o } else { pdf }
}

/// Where a topic is explained in a book.
#[derive(Debug, Clone)]
pub struct Spot {
    pub book: Book,
    /// PDF page (1-based).
    pub page: i64,
    /// The page number printed in the book, when it differs.
    pub printed: Option<i64>,
    /// A few words from the page around the topic.
    pub text: String,
}

fn digit_share(t: &str) -> f32 {
    let n = t.chars().count().max(1);
    t.chars().filter(|c| c.is_ascii_digit()).count() as f32 / n as f32
}

/// Page numbers listed right after `topic` in a book's index text
/// ("Cystic fibrosis, 58" -> [58]).
fn index_pages(text: &str, topic: &str) -> Vec<i64> {
    let low = text.to_lowercase();
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(i) = low[from..].find(topic) {
        let at = from + i + topic.len();
        from = at;
        let rest = &low[at..];
        let trimmed = rest.trim_start_matches([',', ' ', '\u{a0}']);
        if rest.len() - trimmed.len() > 3 {
            continue;
        }
        let digits: String = trimmed.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = digits.parse::<i64>() {
            if (1..5000).contains(&n) {
                out.push(n);
            }
        }
    }
    out
}

/// The page that explains `topic`: from the book's own index when it has one
/// (most reliable), otherwise the page that talks about it most.
pub fn locate(topic: &str, book: Option<&Book>) -> Option<Spot> {
    let t = norm(topic);
    if t.len() < 2 || DB.get().is_none() {
        return None;
    }
    let books: Vec<Book> = match book {
        Some(b) => vec![b.clone()],
        None => list().ok()?.into_iter().filter(|b| b.passages > 0).collect(),
    };
    let phrase = format!("\"{t}\"");
    let mut best: Option<(i64, Spot)> = None;
    for b in books {
        let rows: Vec<(i64, String)> = with_conn(|c| {
            let mut st = c.prepare_cached(
                "SELECT page, text FROM passages WHERE passages MATCH ?1 AND book = ?2 ORDER BY bm25(passages) LIMIT 400",
            )?;
            let rows = st.query_map(params![phrase, b.id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect();
            rows
        })
        .unwrap_or_default();
        if rows.is_empty() {
            continue;
        }
        let total = b.pages.max(1);
        let is_index = |page: i64, text: &str| page * 10 > total * 8 && digit_share(text) > 0.06;
        let on_page = |page: i64| rows.iter().any(|(p, x)| *p == page && x.to_lowercase().contains(&t));
        let snippet = |page: i64| {
            rows.iter()
                .filter(|(p, _)| *p == page)
                .find_map(|(_, x)| {
                    let low = x.to_lowercase();
                    let i = low.find(&t)?;
                    // Same length in lowercase for these texts; fall back to the start.
                    let start = x.char_indices().map(|(k, _)| k).filter(|k| *k <= i).rev().nth(40).unwrap_or(0);
                    Some(x.get(start..).unwrap_or(x).chars().take(220).collect::<String>())
                })
                .unwrap_or_default()
        };

        // 1. The book's index: the page it lists most often for the topic.
        let mut counts: Vec<(i64, usize)> = Vec::new();
        for (p, x) in &rows {
            if is_index(*p, x) {
                for n in index_pages(x, &t) {
                    match counts.iter_mut().find(|(k, _)| *k == n) {
                        Some(e) => e.1 += 1,
                        None => counts.push((n, 1)),
                    }
                }
            }
        }
        counts.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        let offset = page_offset(b.id);
        let from_index = counts.first().map(|&(printed, _)| {
            let guess = printed + offset;
            // Land on the page that really mentions it, if the guess is a page off.
            let page = [0, 1, -1, 2, -2, 3].iter().map(|d| guess + d).find(|p| on_page(*p)).unwrap_or(guess);
            (1000, page.clamp(1, total))
        });

        // 2. Otherwise: the page that mentions it most, a heading counting extra.
        let found = from_index.or_else(|| {
            let mut score: Vec<(i64, i64)> = Vec::new();
            for (p, x) in &rows {
                if is_index(*p, x) || *p * 100 < total * 3 {
                    continue; // the index and the contents pages
                }
                let low = x.to_lowercase();
                let mut sc = low.matches(&t).count() as i64;
                if low.trim_start_matches(|c: char| c.is_ascii_digit() || c.is_whitespace()).starts_with(&t) {
                    sc += 3;
                }
                match score.iter_mut().find(|(k, _)| *k == *p) {
                    Some(e) => e.1 += sc,
                    None => score.push((*p, sc)),
                }
            }
            score.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))).map(|(p, sc)| (sc, p))
        });
        if let Some((sc, page)) = found {
            if best.as_ref().map_or(true, |(s, _)| sc > *s) {
                let printed = (offset > 0 && page > offset).then_some(page - offset);
                best = Some((sc, Spot { book: b.clone(), page, printed, text: snippet(page) }));
            }
        }
    }
    best.map(|(_, s)| s)
}

/// Test helper: a library holding the given (title, page, text) passages.
// ---------------------------------------------------------------- opening books

fn file_url(path: &str) -> String {
    let mut u = String::from("file:///");
    for c in path.replace('\\', "/").chars() {
        match c {
            ' ' => u.push_str("%20"),
            '#' => u.push_str("%23"),
            '%' => u.push_str("%25"),
            c => u.push(c),
        }
    }
    u
}

/// Opens a PDF at a page in the student's own PDF app when it can be told
/// a page (Acrobat, SumatraPDF, Edge, Chrome, Firefox...). False: opened
/// without the page.
pub fn open_pdf_at(path: &str, page: i64) -> bool {
    let exe = crate::sys::assoc_exe(".pdf").unwrap_or_default();
    let name = std::path::Path::new(&exe).file_name().map(|f| f.to_string_lossy().to_lowercase()).unwrap_or_default();
    let args: Option<Vec<String>> = if name.contains("acrobat") || name.contains("acrord") {
        Some(vec!["/A".into(), format!("page={page}"), path.into()])
    } else if name.contains("sumatra") {
        Some(vec!["-page".into(), page.to_string(), path.into()])
    } else if ["msedge", "chrome", "firefox", "brave", "opera", "vivaldi"].iter().any(|b| name.contains(b)) {
        Some(vec![format!("{}#page={page}", file_url(path))])
    } else {
        None
    };
    if let Some(args) = args {
        if std::process::Command::new(&exe).args(&args).spawn().is_ok() {
            return true;
        }
    }
    crate::sys::shell_open(path);
    false
}

#[cfg(test)]
pub fn test_db(path: &Path, rows: &[(&str, i64, &str)]) {
    let _ = DB.set(path.to_path_buf());
    let c = open(path).unwrap();
    for (i, (title, page, text)) in rows.iter().enumerate() {
        c.execute("INSERT OR IGNORE INTO books(id, path, title, status) VALUES (?1, ?2, ?3, 'ready')", params![i as i64 + 1, format!("t{i}"), title]).unwrap();
        c.execute("INSERT INTO passages(text, book, page) VALUES (?1, ?2, ?3)", params![text, i as i64 + 1, page]).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Indexes the PDF in $KIWI_PDF and times it.
    #[test]
    #[ignore]
    fn indexes_pdf() {
        let pdf = std::path::PathBuf::from(std::env::var("KIWI_PDF").expect("set KIWI_PDF"));
        let models = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.kiwi.companion").join("models");
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE books(id INTEGER PRIMARY KEY, path TEXT, title TEXT, pages INTEGER DEFAULT 0, passages INTEGER DEFAULT 0, status TEXT);
            INSERT INTO books(id, path, title, status) VALUES (1, 'x', 'x', 'indexing');
            CREATE VIRTUAL TABLE passages USING fts5(text, book UNINDEXED, page UNINDEXED, tokenize = 'porter unicode61 remove_diacritics 2');").unwrap();
        let mut pdfium = None;
        let t = std::time::Instant::now();
        let mut job = Job { conn: &conn, notify: &|| {}, id: 1, passages: 0 };
        job.index(&pdf, &mut pdfium, &models).unwrap();
        let pages: i64 = conn.query_row("SELECT pages FROM books", [], |r| r.get(0)).unwrap();
        println!("{pages} pages, {} passages in {:.2}s", job.passages, t.elapsed().as_secs_f32());
        let q = std::time::Instant::now();
        let n: i64 = conn.query_row("SELECT count(*) FROM passages WHERE passages MATCH 'cornea OR refraction'", [], |r| r.get(0)).unwrap();
        println!("query matched {n} in {:.1}ms", q.elapsed().as_secs_f32() * 1000.0);
        let text: String = conn.query_row("SELECT text FROM passages WHERE passages MATCH 'cornea' LIMIT 1", [], |r| r.get(0)).unwrap();
        println!("sample: {}", &text[..text.len().min(300)]);
    }

    #[test]
    fn cleans_pdf_text() {
        assert_eq!(clean("the refrac-\n tion of  light\r\nis"), "the refraction of light is");
        assert_eq!(clean("anti-\nInflammatory"), "anti- Inflammatory");
    }

    #[test]
    fn makes_overlapping_passages() {
        let text = (0..300).map(|i| format!("w{i}")).collect::<Vec<_>>().join(" ");
        let p = passages(&text);
        assert_eq!(p.len(), 4);
        assert!(p[0].starts_with("w0 ") && p[0].ends_with(" w109"));
        assert!(p[1].starts_with("w85 "));
        assert!(p.last().unwrap().ends_with("w299"));
        assert!(passages("Page 12").is_empty());
    }

    #[test]
    fn strips_html() {
        let html = "<html><head><title>x</title></head><body><p>Lens &amp; cornea</p><script>bad()</script>&#233;</body></html>";
        assert_eq!(clean(&strip_html(html)), "Lens & cornea é");
    }

    #[test]
    fn picks_topic_words() {
        assert_eq!(keywords("Isn't that the job of the lens, Kiwi?"), vec!["job", "lens"]);
        assert_eq!(keywords("The conjunctiva is important for refraction"), vec!["conjunctiva", "refraction"]);
    }

    #[test]
    fn finds_matching_passages() {
        let dir = std::env::temp_dir().join(format!("kiwi-lib-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let _ = DB.set(dir.join("library.db"));
        let conn = open(DB.get().unwrap()).unwrap();
        conn.execute("INSERT INTO books(id, path, title, status) VALUES (1, 'eye.pdf', 'Eye Book', 'ready')", []).unwrap();
        let pages = [
            (10, "The cornea provides about two thirds of the refractive power of the eye, while the lens adjusts focus for near objects through accommodation."),
            (11, "The conjunctiva is a thin mucous membrane covering the sclera and lining the eyelids, it keeps the eye moist and protects it."),
            (12, "Insulin is secreted by beta cells of the pancreatic islets in response to raised blood glucose levels."),
        ];
        for (page, text) in pages {
            conn.execute("INSERT INTO passages(text, book, page) VALUES (?1, 1, ?2)", params![text, page]).unwrap();
        }
        let hits = search("the conjunctiva is important for refractive power", 3);
        assert!(!hits.is_empty());
        assert!(hits.iter().all(|h| h.page != 12));
        assert!(hits.iter().any(|h| h.page == 11), "conjunctiva page found on its own");
        let hits = search("which part of the eye does most refraction, the cornea or the lens?", 2);
        assert_eq!(hits[0].page, 10);
        assert!(search("tell me a joke", 3).is_empty());
        let n = note(&hits).unwrap();
        assert!(n.contains("[1] Eye Book, page 10: The cornea"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}