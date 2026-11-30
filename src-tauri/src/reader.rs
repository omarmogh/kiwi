//! Kiwi Reader: a light PDF reader on the same Pdfium the library uses.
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
            if self.open.len() > 3 {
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

/// Starts the render worker (idle until the reader is used).
pub fn init(models: PathBuf) {
    let q = QUEUE.get_or_init(|| Queue { tasks: Mutex::new(Vec::new()), ready: Condvar::new() });
    let _ = q;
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
#[derive(Serialize)]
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

#[derive(Serialize)]
pub struct Layer {
    segs: Vec<Seg>,
    links: Vec<Link>,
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
        let text = p.text().map_err(err)?;
        let segs = text
            .segments()
            .iter()
            .filter_map(|s| {
                let t = s.text();
                let r = s.bounds();
                (!t.trim().is_empty()).then(|| Seg { x: r.left().value / pw, y: (ph - r.top().value) / ph, w: r.width().value / pw, h: r.height().value / ph, t })
            })
            .collect();
        Ok(Layer { segs, links })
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

/// The file Kiwi was asked to open (from Explorer, the library...), once.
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
                    .title("Kiwi Reader")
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

/// Whether PDFs open in Kiwi now.
#[tauri::command]
pub fn reader_is_default() -> bool {
    crate::sys::assoc_exe(".pdf").map(|e| e.to_lowercase().contains("kiwi")).unwrap_or(false)
}

/// Offers Kiwi as a PDF app (for this Windows user only), then opens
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
            &["HKCU\\Software\\Kiwi\\Capabilities", "/v", "ApplicationName", "/d", "Kiwi"],
            &["HKCU\\Software\\Kiwi\\Capabilities", "/v", "ApplicationDescription", "/d", "Kiwi Reader, a light PDF reader"],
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
                return Err(format!("Couldn't register Kiwi for PDFs ({})", k[0]));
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

fn markup<'a, A: PdfPageAnnotationCommon>(an: &mut A, a: &Ann, bounds: PdfRect) -> Result<(), String> {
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
pub async fn reader_export(app: AppHandle, path: String, anns: Vec<Ann>) -> Result<Option<String>, String> {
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
