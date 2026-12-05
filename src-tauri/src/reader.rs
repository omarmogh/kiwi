//! Kiwiti Reader: a light PDF reader on the same Pdfium the library uses.
//! One worker thread keeps the last few documents open and renders pages
//! on demand (newest request first, so fast scrolling never queues up
//! pages already gone). Pages reach the window as JPEGs over the `kpdf`
//! scheme, so the webview caches and lazy-loads them like any image.

use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{mpsc, Condvar, Mutex, OnceLock},
};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

type Task = Box<dyn FnOnce(&mut Docs) + Send>;

struct Docs {
    dir: PathBuf,
    open: Vec<(String, PdfDocument<'static>)>,
}

impl Docs {
    fn get(&mut self, path: &str) -> Result<&PdfDocument<'static>, String> {
        if let Some(i) = self.open.iter().position(|d| d.0 == path) {
            let d = self.open.remove(i);
            self.open.push(d);
        } else {
            let pdf = crate::pdf::engine(&self.dir)?;
            let doc = pdf.load_pdf_from_file(path, None).map_err(|e| match e {
                PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => "This PDF is locked with a password.".to_string(),
                e => format!("Can't open this PDF ({e})"),
            })?;
            self.open.push((path.to_string(), doc));
            // Room for a few tabs side by side; each open PDF costs little.
            if self.open.len() > 6 {
                self.open.remove(0);
            }
        }
        Ok(&self.open.last().unwrap().1)
    }
}

struct Queue {
    tasks: Mutex<Vec<Task>>,
    ready: Condvar,
}

static QUEUE: OnceLock<Queue> = OnceLock::new();
static PENDING: Mutex<Option<(String, i64)>> = Mutex::new(None);
static OCR_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Starts the render worker (idle until the reader is used).
pub fn init(models: PathBuf) {
    let q = QUEUE.get_or_init(|| Queue { tasks: Mutex::new(Vec::new()), ready: Condvar::new() });
    let _ = q;
    let _ = OCR_DIR.set(models.parent().unwrap_or(&models).join("reader-ocr"));
    std::thread::Builder::new()
        .name("reader".into())
        .spawn(move || {
            let q = QUEUE.get().unwrap();
            let mut docs = Docs { dir: models, open: Vec::new() };
            loop {
                let task = {
                    let mut t = q.tasks.lock().unwrap();
                    while t.is_empty() {
                        t = q.ready.wait(t).unwrap();
                    }
                    t.pop().unwrap() // newest first
                };
                task(&mut docs);
            }
        })
        .expect("spawn reader thread");
}

fn push(t: Task) {
    if let Some(q) = QUEUE.get() {
        q.tasks.lock().unwrap().push(t);
        q.ready.notify_one();
    }
}

/// Runs `f` on the worker and waits for it (call from a blocking thread).
fn on_worker<T: Send + 'static>(f: impl FnOnce(&mut Docs) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    push(Box::new(move |d| {
        let _ = tx.send(f(d));
    }));
    rx.recv().map_err(|_| "reader stopped".to_string())?
}

async fn job<T: Send + 'static>(f: impl FnOnce(&mut Docs) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || on_worker(f)).await.map_err(|e| e.to_string())?
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ---------------------------------------------------------------- pages over kpdf://

fn query(uri: &str) -> std::collections::HashMap<String, String> {
    uri.split_once('?')
        .map(|(_, q)| q)
        .unwrap_or("")
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), crate::web::pct_decode(v)))
        .collect()
}

fn jpeg(doc: &PdfDocument, i: i32, width: i32) -> Result<(Vec<u8>, u32, u32), String> {
    let page = doc.pages().get(i).map_err(err)?;
    let cfg = PdfRenderConfig::new().set_target_width(width.clamp(48, 3200)).render_form_data(true);
    let img = page.render_with_config(&cfg).map_err(err)?.as_image().map_err(err)?.to_rgb8();
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, if width <= 400 { 78 } else { 90 })
        .encode_image(&img)
        .map_err(err)?;
    Ok((out, img.width(), img.height()))
}

/// `kpdf://localhost/p?f=<path>&i=<page index>&w=<pixels>`
pub fn serve(uri: String, responder: tauri::UriSchemeResponder) {
    push(Box::new(move |docs| {
        let q = query(&uri);
        let f = q.get("f").cloned().unwrap_or_default();
        let i: i32 = q.get("i").and_then(|v| v.parse().ok()).unwrap_or(0);
        let w: i32 = q.get("w").and_then(|v| v.parse().ok()).unwrap_or(900);
        let res = docs.get(&f).and_then(|d| jpeg(d, i, w));
        let resp = match res {
            Ok((body, _, _)) => tauri::http::Response::builder()
                .header("Content-Type", "image/jpeg")
                .header("Cache-Control", "max-age=86400")
                .header("Access-Control-Allow-Origin", "*")
                .body(body),
            Err(e) => tauri::http::Response::builder().status(404).body(e.into_bytes()),
        };
        responder.respond(resp.unwrap());
    }));
}

// ---------------------------------------------------------------- commands

#[derive(Serialize)]
pub struct Toc {
    title: String,
    page: i32,
    depth: u8,
}

#[derive(Serialize)]
pub struct Doc {
    path: String,
    title: String,
    pages: i32,
    /// Width / height of each page, in points.
    sizes: Vec<[f32; 2]>,
    outline: Vec<Toc>,
}

fn walk(b: Option<PdfBookmark>, depth: u8, out: &mut Vec<Toc>) {
    let mut cur = b;
    while let Some(bm) = cur {
        if out.len() > 4000 {
            return;
        }
        let page = bm.destination().and_then(|d| d.page_index().ok()).unwrap_or(-1);
        let title = bm.title().unwrap_or_default().trim().to_string();
        if !title.is_empty() {
            out.push(Toc { title, page, depth });
        }
        if depth < 6 {
            walk(bm.first_child(), depth + 1, out);
        }
        cur = bm.next_sibling();
    }
}

#[tauri::command]
pub async fn reader_open(path: String) -> Result<Doc, String> {
    job(move |docs| {
        let d = docs.get(&path)?;
        let sizes = d.pages().page_sizes().map_err(err)?.iter().map(|r| [r.width().value, r.height().value]).collect::<Vec<_>>();
        let mut outline = Vec::new();
        walk(d.bookmarks().root(), 0, &mut outline);
        let title = std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        Ok(Doc { pages: sizes.len() as i32, sizes, outline, title, path })
    })
    .await
}

/// Lines of text on a page, as fractions of the page, for selecting text.
#[derive(Serialize, Deserialize, Clone)]
pub struct Seg {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    t: String,
}

/// A link on a page: to another page, or to a web address.
#[derive(Serialize)]
pub struct Link {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    page: Option<i32>,
    uri: Option<String>,
}

/// A form field you can fill in (text, tick box, radio button).
#[derive(Serialize)]
pub struct Field {
    idx: i32,
    kind: &'static str,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    value: String,
    checked: bool,
    multiline: bool,
}

#[derive(Serialize)]
pub struct Layer {
    segs: Vec<Seg>,
    links: Vec<Link>,
    fields: Vec<Field>,
    /// No text at all: a scan, which OCR can make readable.
    scanned: bool,
}

/// Text (for selecting) and links on a page, as fractions of the page.
#[tauri::command]
pub async fn reader_text(path: String, page: i32) -> Result<Layer, String> {
    job(move |docs| {
        let d = docs.get(&path)?;
        let p = d.pages().get(page).map_err(err)?;
        let (pw, ph) = (p.width().value.max(1.0), p.height().value.max(1.0));
        let mut links = Vec::new();
        for l in p.links().iter() {
            let Ok(r) = l.rect() else { continue };
            let mut to = l.destination().and_then(|d| d.page_index().ok());
            let mut uri = None;
            if to.is_none() {
                match l.action() {
                    Some(PdfAction::Uri(u)) => uri = u.uri().ok(),
                    Some(PdfAction::LocalDestination(a)) => to = a.destination().ok().and_then(|d| d.page_index().ok()),
                    _ => {}
                }
            }
            if to.is_some() || uri.is_some() {
                links.push(Link { x: r.left().value / pw, y: (ph - r.top().value) / ph, w: r.width().value / pw, h: r.height().value / ph, page: to, uri });
            }
        }
        let mut fields = Vec::new();
        for (idx, a) in p.annotations().iter().enumerate() {
            let Some(f) = a.as_form_field() else { continue };
            let Ok(r) = a.bounds() else { continue };
            let (kind, value, checked, multiline) = if let Some(t) = f.as_text_field() {
                ("text", t.value().unwrap_or_default(), false, t.is_multiline())
            } else if let Some(c) = f.as_checkbox_field() {
                ("check", String::new(), c.is_checked().unwrap_or(false), false)
            } else if let Some(c) = f.as_radio_button_field() {
                ("radio", String::new(), c.is_checked().unwrap_or(false), false)
            } else {
                continue;
            };
            fields.push(Field { idx: idx as i32, kind, x: r.left().value / pw, y: (ph - r.top().value) / ph, w: r.width().value / pw, h: r.height().value / ph, value, checked, multiline });
        }
        let text = p.text().map_err(err)?;
        let segs: Vec<Seg> = text
            .segments()
            .iter()
            .filter_map(|s| {
                let t = s.text();
                let r = s.bounds();
                (!t.trim().is_empty()).then(|| Seg { x: r.left().value / pw, y: (ph - r.top().value) / ph, w: r.width().value / pw, h: r.height().value / ph, t })
            })
            .collect();
        let scanned = segs.is_empty();
        Ok(Layer { segs, links, fields, scanned })
    })
    .await
}

/// A page's plain text, for reading mode.
#[tauri::command]
pub async fn reader_page_text(path: String, page: i32) -> Result<String, String> {
    job(move |docs| {
        let d = docs.get(&path)?;
        let p = d.pages().get(page).map_err(err)?;
        let all = p.text().map_err(err)?.all();
        Ok(all)
    })
    .await
}

/// Where a cross-reference in the text points: "p. 412" (a printed page
/// number) or "Figure 4.2" / "Table 3.1" (its caption). Returns the PDF page
/// (0-based), or None. Remembers answers so hovering again is instant.
#[tauri::command]
pub async fn reader_xref(path: String, kind: String, label: String, near: i32) -> Result<Option<i32>, String> {
    static SEEN: Mutex<Vec<(String, i32)>> = Mutex::new(Vec::new());
    let key = format!("{path}|{kind}|{label}");
    if let Some(&(_, p)) = SEEN.lock().unwrap().iter().find(|(k, _)| *k == key) {
        return Ok((p >= 0).then_some(p));
    }
    let found = job(move |docs| {
        let d = docs.get(&path)?;
        let n = d.pages().len();
        let text = |i: i32| d.pages().get(i).ok().and_then(|p| p.text().ok().map(|t| t.all())).unwrap_or_default();
        if kind == "page" {
            // Printed page n sits at PDF page n-1+offset; front matter makes the
            // offset 0..~80. A page "is" n when a line of it is just "n".
            let Ok(want) = label.parse::<i32>() else { return Ok(None) };
            let is = |i: i32| text(i).lines().any(|l| l.trim() == label);
            let tries = (0..80).map(|o| want - 1 + o).chain((1..10).map(|o| want - 1 - o));
            let hit = tries.filter(|&i| i >= 0 && i < n).find(|&i| is(i));
            return Ok(hit.or((want >= 1 && want <= n).then_some(want - 1)));
        }
        // A caption: a line that starts "Figure 4.2" / "Fig. 4.2" / "Table 4.2".
        let words: &[&str] = if kind == "table" { &["table"] } else { &["figure", "fig.", "fig"] };
        let lab = label.to_lowercase();
        let is_caption = |i: i32| {
            text(i).lines().any(|l| {
                let l = l.trim_start().to_lowercase();
                words.iter().any(|w| {
                    l.strip_prefix(w)
                        .and_then(|r| r.trim_start().strip_prefix(lab.as_str()))
                        .is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_digit()))
                })
            })
        };
        // Search outwards from where you're reading; captions sit nearby.
        for k in 0..n.min(400) {
            for i in [near + k, near - k] {
                if (k > 0 || i == near) && i >= 0 && i < n && is_caption(i) {
                    return Ok(Some(i));
                }
            }
        }
        Ok(None)
    })
    .await?;
    let mut seen = SEEN.lock().unwrap();
    if seen.len() > 300 {
        seen.clear();
    }
    seen.push((key, found.unwrap_or(-1)));
    Ok(found)
}

#[derive(Serialize)]
pub struct Found {
    page: i32,
    rects: Vec<[f32; 4]>,
    snippet: String,
}

/// Searches pages `from..from+count` (the window asks in chunks, so a long
/// book stays responsive and the search can stop any time).
#[tauri::command]
pub async fn reader_find(path: String, text: String, from: i32, count: i32) -> Result<Vec<Found>, String> {
    job(move |docs| {
        let d = docs.get(&path)?;
        let n = d.pages().len();
        let needle = text.to_lowercase();
        let mut out = Vec::new();
        for i in from.max(0)..(from + count).min(n) {
            let Ok(p) = d.pages().get(i) else { continue };
            let Ok(t) = p.text() else { continue };
            let all = t.all();
            if all.trim().is_empty() {
                if let Some(f) = ocr_find(&path, i, &needle) {
                    out.push(f);
                }
                continue;
            }
            let lower = all.to_lowercase();
            let Some(at) = lower.find(&needle) else { continue };
            let (pw, ph) = (p.width().value.max(1.0), p.height().value.max(1.0));
            let mut rects = Vec::new();
            if let Ok(search) = t.search(&text, &PdfSearchOptions::new()) {
                for hit in search.iter(PdfSearchDirection::SearchForward).take(200) {
                    for s in hit.iter() {
                        let r = s.bounds();
                        rects.push([r.left().value / pw, (ph - r.top().value) / ph, r.width().value / pw, r.height().value / ph]);
                    }
                }
            }
            let a = lower[..at].char_indices().rev().nth(60).map(|c| c.0).unwrap_or(0);
            let snippet: String = all.get(a..).unwrap_or("").chars().take(160).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
            out.push(Found { page: i, rects, snippet });
        }
        Ok(out)
    })
    .await
}

/// Floats a page in its own pin, to keep a figure in view while reading on.
#[tauri::command]
pub async fn reader_pin(app: AppHandle, path: String, page: i32) -> Result<(), String> {
    let (png, w, h) = job(move |docs| {
        let d = docs.get(&path)?;
        let p = d.pages().get(page).map_err(err)?;
        let img = p.render_with_config(&PdfRenderConfig::new().set_target_width(1100)).map_err(err)?.as_image().map_err(err)?.to_rgb8();
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, img.width(), img.height());
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().and_then(|mut wr| wr.write_image_data(img.as_raw())).map_err(err)?;
        Ok((out, img.width() as usize, img.height() as usize))
    })
    .await?;
    crate::pin::open(&app, w, h, &png)
}

#[tauri::command]
pub async fn reader_pick(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog().file().set_title("Open a PDF").add_filter("PDF", &["pdf"]).blocking_pick_file().and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

/// The file Kiwiti was asked to open (from Explorer, the library...), once.
#[tauri::command]
pub fn reader_pending() -> Option<(String, i64)> {
    PENDING.lock().unwrap().take()
}

/// Opens the reader window, with a file at a page (1-based) if given.
pub fn open(app: &AppHandle, file: Option<(String, i64)>) {
    if file.is_some() {
        *PENDING.lock().unwrap() = file;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let w = match app.get_webview_window("reader") {
            Some(w) => w,
            None => {
                let built = WebviewWindowBuilder::new(&app, "reader", WebviewUrl::App("index.html#reader".into()))
                    .title("Kiwiti Reader")
                    .inner_size(1180.0, 860.0)
                    .min_inner_size(520.0, 420.0)
                    .center()
                    .build();
                match built {
                    Ok(w) => {
                        // Closing frees the open documents too.
                        w.on_window_event(|e| {
                            if let tauri::WindowEvent::Destroyed = e {
                                push(Box::new(|d| d.open.clear()));
                            }
                        });
                        w
                    }
                    Err(e) => return eprintln!("reader: {e}"),
                }
            }
        };
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit_to("reader", "reader://open", ());
    });
}

#[tauri::command]
pub fn open_reader(app: AppHandle, path: Option<String>, page: Option<i64>) {
    open(&app, path.map(|p| (p, page.unwrap_or(1))));
}

/// A PDF named on the command line: `kiwi.exe [--page N] file.pdf`.
pub fn from_args(args: &[String]) -> Option<(String, i64)> {
    let file = args.iter().skip(1).find(|a| a.to_lowercase().ends_with(".pdf"))?.clone();
    let page = args.iter().position(|a| a == "--page").and_then(|i| args.get(i + 1)).and_then(|p| p.parse().ok()).unwrap_or(1);
    Some((file, page))
}

/// Whether PDFs open in Kiwiti now.
#[tauri::command]
pub fn reader_is_default() -> bool {
    crate::sys::assoc_exe(".pdf").map(|e| e.to_lowercase().contains("kiwi")).unwrap_or(false)
}

/// Offers Kiwiti as a PDF app (for this Windows user only), then opens
/// Windows' Default apps page, where the student picks it: Windows lets
/// only the user change the default.
#[tauri::command]
pub fn reader_make_default() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let exe = std::env::current_exe().map_err(err)?.to_string_lossy().into_owned();
        let open_cmd = format!("\"{exe}\" \"%1\"");
        let icon = format!("\"{exe}\",0");
        let keys: [&[&str]; 9] = [
            &["HKCU\\Software\\Classes\\Kiwi.PDF", "/ve", "/d", "PDF document"],
            &["HKCU\\Software\\Classes\\Kiwi.PDF\\DefaultIcon", "/ve", "/d", &icon],
            &["HKCU\\Software\\Classes\\Kiwi.PDF\\shell\\open\\command", "/ve", "/d", &open_cmd],
            &["HKCU\\Software\\Classes\\.pdf\\OpenWithProgids", "/v", "Kiwi.PDF", "/t", "REG_NONE"],
            &["HKCU\\Software\\Classes\\Applications\\kiwi.exe\\SupportedTypes", "/v", ".pdf", "/t", "REG_SZ", "/d", ""],
            &["HKCU\\Software\\Kiwi\\Capabilities", "/v", "ApplicationName", "/d", "Kiwiti"],
            &["HKCU\\Software\\Kiwi\\Capabilities", "/v", "ApplicationDescription", "/d", "Kiwiti Reader, a light PDF reader"],
            &["HKCU\\Software\\Kiwi\\Capabilities\\FileAssociations", "/v", ".pdf", "/d", "Kiwi.PDF"],
            &["HKCU\\Software\\RegisteredApplications", "/v", "Kiwi", "/d", "Software\\Kiwi\\Capabilities"],
        ];
        for k in keys {
            let ok = std::process::Command::new("reg")
                .arg("add")
                .args(k)
                .arg("/f")
                .creation_flags(0x0800_0000)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if !ok {
                return Err(format!("Couldn't register Kiwiti for PDFs ({})", k[0]));
            }
        }
        crate::sys::shell_open("ms-settings:defaultapps?registeredAppUser=Kiwi");
    }
    Ok(())
}

/// Words inside the library's indexed books (for the home page search).
#[tauri::command]
pub async fn reader_search(q: String) -> Vec<crate::library::Hit> {
    tauri::async_runtime::spawn_blocking(move || crate::library::search(&q, 12)).await.unwrap_or_default()
}

// ---------------------------------------------------------------- annotations

/// One of the reader's own marks; boxes are fractions of the page, top-left origin.
#[derive(Deserialize)]
pub struct Ann {
    page: i32,
    kind: String,
    color: String,
    #[serde(default)]
    rects: Vec<[f32; 4]>,
    #[serde(default)]
    at: Option<[f32; 2]>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    paths: Vec<Vec<[f32; 2]>>,
    #[serde(default)]
    width: Option<f32>,
}

fn color(hex: &str, alpha: u8) -> PdfColor {
    let h = hex.trim_start_matches('#');
    let v = |i: usize| u8::from_str_radix(h.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0);
    PdfColor::new(v(0), v(2), v(4), alpha)
}

fn markup<A: PdfPageAnnotationCommon>(an: &mut A, a: &Ann, bounds: PdfRect) -> Result<(), String> {
    an.set_bounds(bounds).map_err(err)?;
    let _ = an.set_stroke_color(color(&a.color, 255));
    if let Some(t) = a.text.as_deref().filter(|t| !t.is_empty()) {
        let _ = an.set_contents(t);
    }
    Ok(())
}

/// Writes the marks into a copy of the PDF as real annotations, so any PDF
/// app shows them. The original file is never changed.
#[tauri::command]
pub async fn reader_export(app: AppHandle, path: String, anns: Vec<Ann>, #[allow(unused)] fields: Option<Vec<FieldVal>>) -> Result<Option<String>, String> {
    let fields = fields.unwrap_or_default();
    use tauri_plugin_dialog::DialogExt;
    let src = std::path::PathBuf::from(&path);
    let stem = src.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut dlg = app.dialog().file().set_title("Save a copy with your notes").add_filter("PDF", &["pdf"]).set_file_name(format!("{stem} (notes).pdf"));
    if let Some(dir) = src.parent() {
        dlg = dlg.set_directory(dir);
    }
    let Some(out) = dlg.blocking_save_file().and_then(|f| f.into_path().ok()) else { return Ok(None) };
    if out == src {
        return Err("Pick a new name: the original stays as it is.".into());
    }
    let out2 = out.clone();
    job(move |docs| {
        let pdf = crate::pdf::engine(&docs.dir)?;
        let doc = pdf.load_pdf_from_file(&path, None).map_err(err)?;
        for a in &anns {
            let Ok(mut page) = doc.pages().get(a.page) else { continue };
            let (pw, ph) = (page.width().value, page.height().value);
            let rect = |r: &[f32; 4]| PdfRect::new_from_values(ph - (r[1] + r[3]) * ph, r[0] * pw, ph - r[1] * ph, (r[0] + r[2]) * pw);
            let pt = |p: &[f32; 2]| (PdfPoints::new(p[0] * pw), PdfPoints::new(ph - p[1] * ph));
            match a.kind.as_str() {
                "highlight" | "underline" | "strike" => {
                    if a.rects.is_empty() {
                        continue;
                    }
                    let rs: Vec<PdfRect> = a.rects.iter().map(rect).collect();
                    let (mut b, mut l, mut t, mut r) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
                    for x in &rs {
                        b = b.min(x.bottom().value);
                        l = l.min(x.left().value);
                        t = t.max(x.top().value);
                        r = r.max(x.right().value);
                    }
                    let bounds = PdfRect::new_from_values(b, l, t, r);
                    let anns = page.annotations_mut();
                    match a.kind.as_str() {
                        "highlight" => {
                            let mut an = anns.create_highlight_annotation().map_err(err)?;
                            markup(&mut an, a, bounds)?;
                            for x in &rs {
                                an.attachment_points_mut().create_attachment_point_at_end(PdfQuadPoints::from_rect(x)).map_err(err)?;
                            }
                        }
                        "underline" => {
                            let mut an = anns.create_underline_annotation().map_err(err)?;
                            markup(&mut an, a, bounds)?;
                            for x in &rs {
                                an.attachment_points_mut().create_attachment_point_at_end(PdfQuadPoints::from_rect(x)).map_err(err)?;
                            }
                        }
                        _ => {
                            let mut an = anns.create_strikeout_annotation().map_err(err)?;
                            markup(&mut an, a, bounds)?;
                            for x in &rs {
                                an.attachment_points_mut().create_attachment_point_at_end(PdfQuadPoints::from_rect(x)).map_err(err)?;
                            }
                        }
                    }
                }
                "note" => {
                    let Some(at) = a.at else { continue };
                    let (x, y) = pt(&at);
                    let mut an = page.annotations_mut().create_text_annotation(a.text.as_deref().unwrap_or("")).map_err(err)?;
                    an.set_bounds(PdfRect::new_from_values(y.value - 20.0, x.value, y.value, x.value + 20.0)).map_err(err)?;
                    let _ = an.set_fill_color(color(&a.color, 255));
                    let _ = an.set_stroke_color(color(&a.color, 255));
                }
                "ink" => {
                    let w = PdfPoints::new(a.width.unwrap_or(0.003) * pw);
                    for path in &a.paths {
                        let Some(first) = path.first() else { continue };
                        let (x, y) = pt(first);
                        let mut obj = PdfPagePathObject::new(&doc, x, y, Some(color(&a.color, 255)), Some(w), None).map_err(err)?;
                        for p in &path[1..] {
                            let (x, y) = pt(p);
                            obj.line_to(x, y).map_err(err)?;
                        }
                        page.objects_mut().add_path_object(obj).map_err(err)?;
                    }
                }
                _ => {}
            }
        }
        for f in &fields {
            let Ok(page) = doc.pages().get(f.page) else { continue };
            let Ok(mut a) = page.annotations().get(f.idx as usize) else { continue };
            let Some(ff) = a.as_form_field_mut() else { continue };
            if let Some(t) = ff.as_text_field_mut() {
                let _ = t.set_value(f.value.as_deref().unwrap_or(""));
            } else if let Some(c) = ff.as_checkbox_field_mut() {
                let _ = c.set_checked(f.checked.unwrap_or(false));
            } else if let Some(c) = ff.as_radio_button_field_mut() {
                if f.checked == Some(true) {
                    let _ = c.set_checked();
                }
            }
        }
        doc.save_to_file(&out2).map_err(err)?;
        Ok(())
    })
    .await?;
    Ok(Some(out.to_string_lossy().into_owned()))
}

/// Opens a web link from a PDF in the browser.
#[tauri::command]
pub fn reader_open_url(url: String) {
    if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
        crate::sys::shell_open(&url);
    }
}

/// A filled-in form field to write into the saved copy.
#[derive(Deserialize)]
pub struct FieldVal {
    page: i32,
    idx: i32,
    #[serde(default)]
    value: Option<String>,
    #[serde(default)]
    checked: Option<bool>,
}

// ---------------------------------------------------------------- OCR for scans

/// Cache file for one page's recognised text; the key changes when the file does.
fn ocr_file(path: &str, page: i32) -> Option<PathBuf> {
    use std::hash::{Hash, Hasher};
    let meta = std::fs::metadata(path).ok()?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut h);
    meta.len().hash(&mut h);
    meta.modified().ok().hash(&mut h);
    Some(OCR_DIR.get()?.join(format!("{:016x}-{page}.json", h.finish())))
}

fn ocr_cached(path: &str, page: i32) -> Option<Vec<Seg>> {
    serde_json::from_slice(&std::fs::read(ocr_file(path, page)?).ok()?).ok()
}

fn ocr_find(path: &str, page: i32, needle: &str) -> Option<Found> {
    let lines = ocr_cached(path, page)?;
    let mut rects = Vec::new();
    let mut snippet = String::new();
    for l in &lines {
        let lower = l.t.to_lowercase();
        let n = lower.chars().count().max(1) as f32;
        for (at, _) in lower.match_indices(needle) {
            let a = lower[..at].chars().count() as f32;
            let k = needle.chars().count() as f32;
            rects.push([l.x + l.w * a / n, l.y, l.w * k / n, l.h]);
            if snippet.is_empty() {
                snippet = l.t.clone();
            }
        }
    }
    (!rects.is_empty()).then_some(Found { page, rects, snippet })
}

/// Reads a scanned page with Windows' own offline OCR, once; later visits
/// (and Find) use the saved result.
#[tauri::command]
pub async fn reader_ocr(path: String, page: i32) -> Result<Vec<Seg>, String> {
    if let Some(s) = ocr_cached(&path, page) {
        return Ok(s);
    }
    let p2 = path.clone();
    let (w, h, rgb) = job(move |docs| {
        let d = docs.get(&p2)?;
        let p = d.pages().get(page).map_err(err)?;
        let img = p.render_with_config(&PdfRenderConfig::new().set_maximum_width(2400).set_maximum_height(2400)).map_err(err)?.as_image().map_err(err)?.to_rgb8();
        Ok((img.width() as usize, img.height() as usize, img.into_raw()))
    })
    .await?;
    let segs = tauri::async_runtime::spawn_blocking(move || ocr::lines(w, h, &rgb)).await.map_err(err)??;
    if let Some(f) = ocr_file(&path, page) {
        if let Some(dir) = f.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(f, serde_json::to_vec(&segs).unwrap_or_default());
    }
    Ok(segs)
}

#[cfg(windows)]
pub(crate) mod ocr {
    use super::Seg;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    /// Lines of text with their boxes, as fractions of the image.
    pub fn lines(w: usize, h: usize, rgb: &[u8]) -> Result<Vec<Seg>, String> {
        let e = |e: windows::core::Error| format!("Couldn't read the page ({})", e.message());
        let mut bgra = Vec::with_capacity(w * h * 4);
        for p in rgb.chunks_exact(3) {
            bgra.extend_from_slice(&[p[2], p[1], p[0], 255]);
        }
        let dw = DataWriter::new().map_err(e)?;
        dw.WriteBytes(&bgra).map_err(e)?;
        let bmp = SoftwareBitmap::CreateCopyFromBuffer(&dw.DetachBuffer().map_err(e)?, BitmapPixelFormat::Bgra8, w as i32, h as i32).map_err(e)?;
        let eng = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| "Windows has no OCR language installed.".to_string())?;
        let res = eng.RecognizeAsync(&bmp).map_err(e)?.join().map_err(e)?;
        let (fw, fh) = (w as f32, h as f32);
        let mut out = Vec::new();
        for line in res.Lines().map_err(e)? {
            let (mut l, mut t, mut r, mut b) = (f32::MAX, f32::MAX, 0f32, 0f32);
            for word in line.Words().map_err(e)? {
                let x = word.BoundingRect().map_err(e)?;
                l = l.min(x.X);
                t = t.min(x.Y);
                r = r.max(x.X + x.Width);
                b = b.max(x.Y + x.Height);
            }
            if r > l {
                out.push(Seg { x: l / fw, y: t / fh, w: (r - l) / fw, h: (b - t) / fh, t: line.Text().map_err(e)?.to_string() });
            }
        }
        Ok(out)
    }
}

#[cfg(not(windows))]
pub(crate) mod ocr {
    pub fn lines(_: usize, _: usize, _: &[u8]) -> Result<Vec<super::Seg>, String> {
        Err("Reading scans needs Windows.".into())
    }
}

// ---------------------------------------------------------------- combine, extract

fn save_as(app: &AppHandle, title: &str, near: &str, name: String) -> Option<PathBuf> {
    use tauri_plugin_dialog::DialogExt;
    let mut d = app.dialog().file().set_title(title).add_filter("PDF", &["pdf"]).set_file_name(name);
    if let Some(dir) = std::path::Path::new(near).parent() {
        d = d.set_directory(dir);
    }
    d.blocking_save_file().and_then(|f| f.into_path().ok())
}

#[tauri::command]
pub async fn reader_pick_many(app: AppHandle) -> Vec<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_title("Pick PDFs")
        .add_filter("PDF", &["pdf"])
        .blocking_pick_files()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// Joins PDFs, in order, into a new file.
#[tauri::command]
pub async fn reader_merge(app: AppHandle, paths: Vec<String>) -> Result<Option<String>, String> {
    let Some(first) = paths.first().cloned() else { return Ok(None) };
    let Some(out) = save_as(&app, "Save the combined PDF", &first, "Combined.pdf".into()) else { return Ok(None) };
    if paths.iter().any(|p| std::path::Path::new(p) == out) {
        return Err("Pick a new name: the originals stay as they are.".into());
    }
    let o = out.clone();
    job(move |docs| {
        let pdf = crate::pdf::engine(&docs.dir)?;
        let mut doc = pdf.create_new_pdf().map_err(err)?;
        for p in &paths {
            let src = pdf.load_pdf_from_file(p, None).map_err(|e| format!("{}: {e}", std::path::Path::new(p).file_name().unwrap_or_default().to_string_lossy()))?;
            doc.pages_mut().append(&src).map_err(err)?;
        }
        doc.save_to_file(&o).map_err(err)
    })
    .await?;
    Ok(Some(out.to_string_lossy().into_owned()))
}

/// Saves some pages ("1-3, 8") as their own PDF.
#[tauri::command]
pub async fn reader_extract(app: AppHandle, path: String, pages: String) -> Result<Option<String>, String> {
    let stem = std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let Some(out) = save_as(&app, "Save these pages", &path, format!("{stem} (pages {}).pdf", pages.replace(' ', ""))) else { return Ok(None) };
    if std::path::Path::new(&path) == out {
        return Err("Pick a new name: the original stays as it is.".into());
    }
    let o = out.clone();
    job(move |docs| {
        let pdf = crate::pdf::engine(&docs.dir)?;
        let src = pdf.load_pdf_from_file(&path, None).map_err(err)?;
        let mut doc = pdf.create_new_pdf().map_err(err)?;
        doc.pages_mut().copy_pages_from_document(&src, &pages.replace(' ', ""), 0).map_err(err)?;
        doc.save_to_file(&o).map_err(err)
    })
    .await?;
    Ok(Some(out.to_string_lossy().into_owned()))
}
