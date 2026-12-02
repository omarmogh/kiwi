//! PDF tools: extract, merge, images to PDF, PDF to images, organise
//! (delete / rotate / reorder), shrink scans and clean copies. All of it
//! runs on this computer with Pdfium (the same `pdfium.dll` the library
//! indexer uses), so nothing is uploaded and nothing is downloaded.

use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Cursor,
    path::{Path, PathBuf},
    sync::OnceLock,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

static ENGINE: OnceLock<Pdfium> = OnceLock::new();

/// Pdfium, bound once for the whole app (it can only be bound once).
pub fn engine(dir: &Path) -> Result<&'static Pdfium, String> {
    if let Some(p) = ENGINE.get() {
        return Ok(p);
    }
    let lib = Pdfium::pdfium_platform_library_name_at_path(dir);
    let bindings = Pdfium::bind_to_library(&lib).map_err(|e| format!("pdfium.dll not loaded ({e}); run scripts/fetch-models.ps1"))?;
    Ok(ENGINE.get_or_init(|| Pdfium::new(bindings)))
}

fn pdfium(app: &AppHandle) -> Result<&'static Pdfium, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("models");
    engine(&dir)
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ---------------------------------------------------------------- page ranges

/// "1-3, 5, 9-" (or "9-end") as 0-based page indices, in the order written.
/// Empty means every page.
pub fn parse_pages(spec: &str, total: usize) -> Result<Vec<usize>, String> {
    if spec.trim().is_empty() {
        return Ok((0..total).collect());
    }
    let num = |s: &str| -> Result<usize, String> {
        let s = s.trim().to_lowercase();
        if s.is_empty() || s == "end" || s == "last" {
            return Ok(total);
        }
        s.parse::<usize>().map_err(|_| format!("\"{s}\" isn't a page number"))
    };
    let mut out = Vec::new();
    for part in spec.split([',', ';']).map(str::trim).filter(|p| !p.is_empty()) {
        let (a, b) = match part.split_once('-') {
            Some((a, b)) => (if a.trim().is_empty() { 1 } else { num(a)? }, num(b)?),
            None => (num(part)?, num(part)?),
        };
        if a == 0 || b == 0 || a > total || b > total {
            return Err(format!("page {} is outside 1-{total}", if a == 0 || a > total { a } else { b }));
        }
        if a <= b {
            out.extend(a - 1..b);
        } else {
            out.extend((b - 1..a).rev());
        }
    }
    if out.is_empty() {
        return Err("no pages chosen".into());
    }
    Ok(out)
}

// ---------------------------------------------------------------- dialogs

fn stem(p: &Path) -> String {
    p.file_stem().and_then(|s| s.to_str()).unwrap_or("document").to_string()
}

fn ask_save(app: &AppHandle, near: &Path, name: &str) -> Option<PathBuf> {
    let mut d = app.dialog().file().set_file_name(name).add_filter("PDF", &["pdf"]);
    if let Some(dir) = near.parent() {
        d = d.set_directory(dir);
    }
    d.blocking_save_file()?.into_path().ok()
}

fn ask_folder(app: &AppHandle, near: &Path) -> Option<PathBuf> {
    let mut d = app.dialog().file().set_title("Where should the pages go?");
    if let Some(dir) = near.parent() {
        d = d.set_directory(dir);
    }
    d.blocking_pick_folder()?.into_path().ok()
}

#[tauri::command]
pub async fn pdf_pick(app: AppHandle, images: bool) -> Vec<String> {
    let d = app.dialog().file();
    let d = if images {
        d.set_title("Pick photos or scans").add_filter("Images", &["jpg", "jpeg", "png"])
    } else {
        d.set_title("Pick PDFs").add_filter("PDF", &["pdf"])
    };
    tauri::async_runtime::spawn_blocking(move || d.blocking_pick_files().unwrap_or_default())
        .await
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

// ---------------------------------------------------------------- info

#[derive(Serialize)]
pub struct Info {
    path: String,
    name: String,
    pages: usize,
    bytes: u64,
}

#[tauri::command]
pub async fn pdf_info(app: AppHandle, paths: Vec<String>) -> Result<Vec<Info>, String> {
    blocking(move || {
        let pdf = pdfium(&app)?;
        paths
            .into_iter()
            .map(|p| {
                let path = PathBuf::from(&p);
                let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let pages = if is_pdf(&path) { open(pdf, &path, None)?.pages().len() as usize } else { 0 };
                Ok(Info { path: p, name, pages, bytes })
            })
            .collect()
    })
    .await
}

fn is_pdf(p: &Path) -> bool {
    p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
}

fn open<'a>(pdf: &'a Pdfium, path: &Path, password: Option<&str>) -> Result<PdfDocument<'a>, String> {
    pdf.load_pdf_from_file(path, password).map_err(|e| match e {
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => "this PDF needs its password".to_string(),
        e => format!("can't open {} ({e})", path.display()),
    })
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

// ---------------------------------------------------------------- peek

/// The library book whose title best matches what was typed ("guyton").
fn find_book(q: &str) -> Option<crate::library::Book> {
    let words: Vec<String> = q.to_lowercase().split_whitespace().map(str::to_string).collect();
    if words.is_empty() {
        return None;
    }
    let books = crate::library::list().ok()?;
    let score = |b: &crate::library::Book| {
        let t = b.title.to_lowercase();
        words.iter().filter(|w| t.contains(w.as_str())).count()
    };
    let best = books.into_iter().filter(|b| b.path.to_lowercase().ends_with(".pdf")).max_by_key(|b| (score(b), -(b.title.len() as i64)))?;
    (score(&best) > 0).then_some(best)
}

/// Title of the book "peek <book> <page>" would open.
#[tauri::command]
pub fn peek_find(book: String) -> Option<String> {
    find_book(&book).map(|b| b.title)
}

/// Renders one page (as numbered in the book) into a floating pin, so a
/// diagram on p. 143 can stay in view while reading p. 612.
#[tauri::command]
pub async fn peek_page(app: AppHandle, book: String, page: i64) -> Result<(), String> {
    let a = app.clone();
    let png = blocking(move || {
        let b = find_book(&book).ok_or("no book in your library matches that")?;
        page_png(&a, &b.path, crate::library::pdf_page(b.id, page), 1100).map(|(png, _)| png)
    })
    .await?;
    let (w, h) = crate::studio::png_size(&png).ok_or("render failed")?;
    crate::pin::open(&app, w, h, &png)
}

/// PDF page `page` (1-based, as stored in the file) as a PNG `width` wide,
/// plus the PDF's page count.
fn page_png(app: &AppHandle, path: &str, page: i64, width: i32) -> Result<(Vec<u8>, i64), String> {
    let pdf = pdfium(app)?;
    let doc = open(pdf, Path::new(path), None)?;
    let n = doc.pages().len() as i64;
    let i = page.clamp(1, n.max(1)) - 1;
    let p = doc.pages().get(i as i32).map_err(err)?;
    let cfg = PdfRenderConfig::new().set_target_width(width);
    let img = p.render_with_config(&cfg).map_err(err)?.as_image().map_err(err)?.to_rgb8();
    let (w, h) = (img.width(), img.height());
    let mut out = Vec::new();
    let mut enc = png::Encoder::new(&mut out, w, h);
    enc.set_color(png::ColorType::Rgb);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header().and_then(|mut wr| wr.write_image_data(img.as_raw())).map_err(err)?;
    Ok((out, n))
}

#[derive(serde::Serialize)]
pub struct Thumb {
    url: String,
    pages: i64,
}

/// A small render of one page for Spotlight's side panel.
#[tauri::command]
pub async fn pdf_thumb(app: AppHandle, path: String, page: i64) -> Result<Thumb, String> {
    use base64::Engine;
    let (png, pages) = blocking(move || page_png(&app, &path, page, 460)).await?;
    Ok(Thumb { url: format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)), pages })
}

/// Small JPEG renders of pages `from..from+count` (1-based) for the page
/// strip; the strip asks for a dozen at a time as you scroll.
#[tauri::command]
pub async fn pdf_thumbs(app: AppHandle, path: String, from: i64, count: i64) -> Result<Vec<String>, String> {
    use base64::Engine;
    blocking(move || {
        let pdf = pdfium(&app)?;
        let doc = open(pdf, Path::new(&path), None)?;
        let n = doc.pages().len() as i64;
        let cfg = PdfRenderConfig::new().set_target_width(120);
        let mut out = Vec::new();
        for i in (from.max(1) - 1)..(from.max(1) - 1 + count.clamp(1, 24)).min(n) {
            let p = doc.pages().get(i as PdfPageIndex).map_err(err)?;
            let img = p.render_with_config(&cfg).map_err(err)?.as_image().map_err(err)?;
            out.push(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpeg(&img, 70)?)));
        }
        Ok(out)
    })
    .await
}

/// Just that one page, in a floating pin.
#[tauri::command]
pub async fn pin_pdf_page(app: AppHandle, path: String, page: i64) -> Result<(), String> {
    let a = app.clone();
    let (png, _) = blocking(move || page_png(&a, &path, page, 1100)).await?;
    let (w, h) = crate::studio::png_size(&png).ok_or("render failed")?;
    crate::pin::open(&app, w, h, &png)
}

// ---------------------------------------------------------------- jobs

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Job {
    /// Pages (in the order written) into a new PDF.
    Extract { src: String, pages: String },
    Merge { srcs: Vec<String> },
    /// JPEG / PNG photos, one per page.
    Images { srcs: Vec<String> },
    /// Pages as PNG or JPEG files, or straight into the vault.
    ToImages { src: String, pages: String, dpi: f32, jpg: bool, vault: bool },
    /// Keep `order` (empty = all), delete `delete`, rotate `rotate` by `angle`.
    Organize { src: String, order: String, delete: String, rotate: String, angle: i32 },
    /// Re-draws every page as a JPEG at `dpi`: for scanned handouts.
    Shrink { src: String, dpi: f32, quality: u8 },
    /// A fresh copy: no print / copy restrictions, no metadata.
    Clean { src: String, password: Option<String> },
}

/// Runs a job; returns a short line for the page, or "" when cancelled.
#[tauri::command]
pub async fn pdf_run(app: AppHandle, job: Job) -> Result<String, String> {
    blocking(move || run(&app, job)).await
}

fn run(app: &AppHandle, job: Job) -> Result<String, String> {
    let pdf = pdfium(app)?;
    match job {
        Job::Extract { src, pages } => {
            let src = PathBuf::from(src);
            let doc = open(pdf, &src, None)?;
            let pick = parse_pages(&pages, doc.pages().len() as usize)?;
            let label = pages.trim().replace([',', ' '], "_");
            let Some(out) = ask_save(app, &src, &format!("{} (pages {label}).pdf", stem(&src))) else { return Ok(String::new()) };
            let mut new = pdf.create_new_pdf().map_err(err)?;
            copy_pages(&mut new, &doc, &pick)?;
            save(&new, &out)?;
            Ok(format!("Saved {} pages to {}", pick.len(), name(&out)))
        }
        Job::Merge { srcs } => {
            let first = PathBuf::from(srcs.first().ok_or("add some PDFs first")?);
            let Some(out) = ask_save(app, &first, &format!("{} (merged).pdf", stem(&first))) else { return Ok(String::new()) };
            let mut new = pdf.create_new_pdf().map_err(err)?;
            for s in &srcs {
                let doc = open(pdf, Path::new(s), None)?;
                new.pages_mut().append(&doc).map_err(err)?;
            }
            save(&new, &out)?;
            Ok(format!("Merged {} PDFs ({} pages) into {}", srcs.len(), new.pages().len(), name(&out)))
        }
        Job::Images { srcs } => {
            let first = PathBuf::from(srcs.first().ok_or("add some photos first")?);
            let Some(out) = ask_save(app, &first, &format!("{}.pdf", stem(&first))) else { return Ok(String::new()) };
            let mut new = pdf.create_new_pdf().map_err(err)?;
            for s in &srcs {
                let (w, h, jpeg) = photo_jpeg(Path::new(s))?;
                add_jpeg_page(&mut new, w, h, jpeg, A4_WIDTH / w as f32)?;
            }
            save(&new, &out)?;
            Ok(format!("Made a {}-page PDF: {}", srcs.len(), name(&out)))
        }
        Job::ToImages { src, pages, dpi, jpg, vault } => {
            let src = PathBuf::from(src);
            let doc = open(pdf, &src, None)?;
            let pick = parse_pages(&pages, doc.pages().len() as usize)?;
            let folder = if vault { None } else { Some(ask_folder(app, &src).ok_or("")?) };
            let tag = vec![stem(&src).to_lowercase()];
            let cfg = PdfRenderConfig::new().scale_page_by_factor(dpi.clamp(50.0, 600.0) / 72.0);
            for &i in &pick {
                let page = doc.pages().get(i as PdfPageIndex).map_err(err)?;
                let img = page.render_with_config(&cfg).map_err(err)?.as_image().map_err(err)?.to_rgb8();
                let (w, h) = (img.width() as usize, img.height() as usize);
                if vault {
                    let png = crate::snip::png_rgb(w, h, img.as_raw()).ok_or("couldn't encode the page")?;
                    crate::vault::store(app, &png, &tag)?;
                    continue;
                }
                let (bytes, ext) = if jpg { (jpeg(&image::DynamicImage::ImageRgb8(img), 90)?, "jpg") } else { (crate::snip::png_rgb(w, h, img.as_raw()).ok_or("couldn't encode the page")?, "png") };
                let file = folder.as_ref().unwrap().join(format!("{} p{}.{ext}", stem(&src), i + 1));
                fs::write(&file, bytes).map_err(err)?;
            }
            if vault {
                crate::vault::added(app);
                return Ok(format!("Added {} pages to the vault", pick.len()));
            }
            Ok(format!("Saved {} pages as {}", pick.len(), if jpg { "JPEGs" } else { "PNGs" }))
        }
        Job::Organize { src, order, delete, rotate, angle } => {
            let src = PathBuf::from(src);
            let doc = open(pdf, &src, None)?;
            let total = doc.pages().len() as usize;
            let mut keep = parse_pages(&order, total)?;
            if !delete.trim().is_empty() {
                let gone = parse_pages(&delete, total)?;
                keep.retain(|i| !gone.contains(i));
            }
            if keep.is_empty() {
                return Err("that would delete every page".into());
            }
            let turn = if rotate.trim().is_empty() { Vec::new() } else { parse_pages(&rotate, total)? };
            let Some(out) = ask_save(app, &src, &format!("{} (edited).pdf", stem(&src))) else { return Ok(String::new()) };
            let mut new = pdf.create_new_pdf().map_err(err)?;
            copy_pages(&mut new, &doc, &keep)?;
            for (at, from) in keep.iter().enumerate() {
                if turn.contains(from) {
                    let mut page = new.pages().get(at as PdfPageIndex).map_err(err)?;
                    let now = degrees(page.rotation().unwrap_or(PdfPageRenderRotation::None));
                    page.set_rotation(rotation(now + angle));
                }
            }
            save(&new, &out)?;
            Ok(format!("Saved {} pages to {}", keep.len(), name(&out)))
        }
        Job::Shrink { src, dpi, quality } => {
            let src = PathBuf::from(src);
            let doc = open(pdf, &src, None)?;
            let Some(out) = ask_save(app, &src, &format!("{} (small).pdf", stem(&src))) else { return Ok(String::new()) };
            let cfg = PdfRenderConfig::new().scale_page_by_factor(dpi.clamp(60.0, 300.0) / 72.0);
            let mut new = pdf.create_new_pdf().map_err(err)?;
            for page in doc.pages().iter() {
                let img = page.render_with_config(&cfg).map_err(err)?.as_image().map_err(err)?;
                let (w, h) = (img.width(), img.height());
                let bytes = jpeg(&img, quality.clamp(30, 95))?;
                add_jpeg_page(&mut new, w, h, bytes, page.width().value / w as f32)?;
            }
            save(&new, &out)?;
            let (before, after) = (size(&src), size(&out));
            if after >= before {
                let _ = fs::remove_file(&out);
                return Err(format!("it's already small ({}); shrinking wouldn't help", mb(before)));
            }
            Ok(format!("{} → {} ({})", mb(before), mb(after), name(&out)))
        }
        Job::Clean { src, password } => {
            let src = PathBuf::from(src);
            let doc = open(pdf, &src, password.as_deref().filter(|p| !p.is_empty()))?;
            let Some(out) = ask_save(app, &src, &format!("{} (clean).pdf", stem(&src))) else { return Ok(String::new()) };
            let mut new = pdf.create_new_pdf().map_err(err)?;
            new.pages_mut().append(&doc).map_err(err)?;
            save(&new, &out)?;
            Ok(format!("Saved an unlocked copy without metadata: {}", name(&out)))
        }
    }
}

/// A4 width in points; photos become A4-wide pages.
const A4_WIDTH: f32 = 595.0;

fn copy_pages(new: &mut PdfDocument, doc: &PdfDocument, pick: &[usize]) -> Result<(), String> {
    for &i in pick {
        let at = new.pages().len();
        new.pages_mut().copy_page_range_from_document(doc, i as PdfPageIndex..=i as PdfPageIndex, at).map_err(err)?;
    }
    Ok(())
}

/// A page exactly the picture's shape, `pt_per_px` points per pixel.
fn add_jpeg_page(doc: &mut PdfDocument, w: u32, h: u32, jpeg: Vec<u8>, pt_per_px: f32) -> Result<(), String> {
    let (pw, ph) = (w as f32 * pt_per_px, h as f32 * pt_per_px);
    let mut page = doc.pages_mut().create_page_at_end(PdfPagePaperSize::from_points(PdfPoints::new(pw), PdfPoints::new(ph))).map_err(err)?;
    let mut obj = PdfPageImageObject::new_from_jpeg_reader(doc, Cursor::new(jpeg)).map_err(err)?;
    obj.scale(pw, ph).map_err(err)?;
    page.objects_mut().add_image_object(obj).map_err(err)?;
    Ok(())
}

/// A photo as JPEG bytes, upright (phone photos store their turn in EXIF).
/// Straight JPEGs pass through untouched; anything else is re-encoded.
fn photo_jpeg(path: &Path) -> Result<(u32, u32, Vec<u8>), String> {
    use image::ImageDecoder;
    let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let is_jpeg = bytes.starts_with(&[0xFF, 0xD8]);
    if is_jpeg {
        let mut dec = image::codecs::jpeg::JpegDecoder::new(Cursor::new(&bytes)).map_err(err)?;
        let turn = dec.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
        if turn == image::metadata::Orientation::NoTransforms {
            let (w, h) = dec.dimensions();
            return Ok((w, h, bytes));
        }
        let mut img = image::DynamicImage::from_decoder(dec).map_err(err)?;
        img.apply_orientation(turn);
        return Ok((img.width(), img.height(), jpeg(&img, 92)?));
    }
    if bytes.starts_with(b"\x89PNG") {
        let img = decode_png(&bytes)?;
        return Ok((img.width(), img.height(), jpeg(&img, 92)?));
    }
    Err(format!("{} isn't a JPEG or PNG", name(path)))
}

/// PNG (any colour type) onto white, as RGB.
pub(crate) fn decode_png(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    let mut dec = png::Decoder::new(Cursor::new(bytes));
    dec.set_transformations(png::Transformations::normalize_to_color8());
    let mut r = dec.read_info().map_err(err)?;
    let mut buf = vec![0; r.output_buffer_size().ok_or("PNG too large")?];
    let info = r.next_frame(&mut buf).map_err(err)?;
    let (w, h) = (info.width, info.height);
    let px = &buf[..info.buffer_size()];
    let rgb: Vec<u8> = match info.color_type {
        png::ColorType::Rgb => px.to_vec(),
        png::ColorType::Rgba => px.chunks(4).flat_map(|p| over_white(p[0], p[1], p[2], p[3])).collect(),
        png::ColorType::Grayscale => px.iter().flat_map(|&g| [g, g, g]).collect(),
        png::ColorType::GrayscaleAlpha => px.chunks(2).flat_map(|p| over_white(p[0], p[0], p[0], p[1])).collect(),
        png::ColorType::Indexed => return Err("unexpected indexed PNG".into()),
    };
    image::RgbImage::from_raw(w, h, rgb).map(image::DynamicImage::ImageRgb8).ok_or("bad PNG".into())
}

fn over_white(r: u8, g: u8, b: u8, a: u8) -> [u8; 3] {
    let mix = |c: u8| ((c as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8;
    [mix(r), mix(g), mix(b)]
}

pub(crate) fn jpeg(img: &image::DynamicImage, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality).encode_image(&img.to_rgb8()).map_err(err)?;
    Ok(out)
}

fn degrees(r: PdfPageRenderRotation) -> i32 {
    match r {
        PdfPageRenderRotation::None => 0,
        PdfPageRenderRotation::Degrees90 => 90,
        PdfPageRenderRotation::Degrees180 => 180,
        PdfPageRenderRotation::Degrees270 => 270,
    }
}

fn rotation(deg: i32) -> PdfPageRenderRotation {
    match deg.rem_euclid(360) {
        90 => PdfPageRenderRotation::Degrees90,
        180 => PdfPageRenderRotation::Degrees180,
        270 => PdfPageRenderRotation::Degrees270,
        _ => PdfPageRenderRotation::None,
    }
}

fn save(doc: &PdfDocument, out: &Path) -> Result<(), String> {
    doc.save_to_file(out).map_err(|e| format!("couldn't save {} ({e})", out.display()))
}

fn name(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn size(p: &Path) -> u64 {
    fs::metadata(p).map(|m| m.len()).unwrap_or(0)
}

fn mb(b: u64) -> String {
    format!("{:.1} MB", b as f64 / 1_048_576.0)
}

#[cfg(test)]
mod tests {
    use super::parse_pages;

    #[test]
    fn parses_page_ranges() {
        assert_eq!(parse_pages("", 3).unwrap(), vec![0, 1, 2]);
        assert_eq!(parse_pages("1-3, 5", 9).unwrap(), vec![0, 1, 2, 4]);
        assert_eq!(parse_pages("8-", 9).unwrap(), vec![7, 8]);
        assert_eq!(parse_pages("3-1", 9).unwrap(), vec![2, 1, 0]);
        assert_eq!(parse_pages("2-end", 3).unwrap(), vec![1, 2]);
        assert!(parse_pages("10", 9).is_err());
        assert!(parse_pages("x", 9).is_err());
    }
}

// ---------------------------------------------------------------- toolbox kit

/// Writes `text` diagonally across every page of each PDF, saved beside it as
/// "name-watermarked.pdf". Returns the new files.
#[tauri::command]
pub async fn pdf_stamp(app: AppHandle, paths: Vec<String>, text: String, size: f32, opacity: f32, color: (u8, u8, u8)) -> Result<Vec<String>, String> {
    blocking(move || {
        let pdf = pdfium(&app)?;
        let mut out = Vec::new();
        for p in paths {
            let path = PathBuf::from(&p);
            let mut doc = open(pdf, &path, None)?;
            let font = doc.fonts_mut().helvetica_bold();
            let alpha = (opacity.clamp(0.02, 1.0) * 255.0) as u8;
            for mut page in doc.pages().iter() {
                let (w, h) = (page.width().value, page.height().value);
                let fs = size.clamp(8.0, 200.0);
                // Roughly centred: Helvetica Bold is about 0.6 em per letter.
                let tw = text.chars().count() as f32 * fs * 0.6;
                let mut obj = page.objects_mut().create_text_object(PdfPoints::new(0.0), PdfPoints::new(0.0), &text, font, PdfPoints::new(fs)).map_err(err)?;
                obj.set_fill_color(PdfColor::new(color.0, color.1, color.2, alpha)).map_err(err)?;
                obj.translate(PdfPoints::new(-tw / 2.0), PdfPoints::new(-fs / 3.0)).map_err(err)?;
                obj.rotate_counter_clockwise_degrees((h / w).atan().to_degrees()).map_err(err)?;
                obj.translate(PdfPoints::new(w / 2.0), PdfPoints::new(h / 2.0)).map_err(err)?;
            }
            let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            let dest = path.with_file_name(format!("{stem}-watermarked.pdf"));
            doc.save_to_file(&dest).map_err(err)?;
            out.push(dest.to_string_lossy().into_owned());
        }
        Ok(out)
    })
    .await
}

#[derive(Serialize)]
pub struct Word {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    t: String,
}

#[derive(Serialize)]
pub struct Words {
    width: f32,
    height: f32,
    pages: i64,
    words: Vec<Word>,
}

/// The words on one page (1-based) with their boxes, top-left origin, in points.
#[tauri::command]
pub async fn pdf_words(app: AppHandle, path: String, page: i64) -> Result<Words, String> {
    blocking(move || {
        let pdf = pdfium(&app)?;
        let doc = open(pdf, Path::new(&path), None)?;
        let pages = doc.pages().len() as i64;
        let p = doc.pages().get((page.clamp(1, pages.max(1)) - 1) as i32).map_err(err)?;
        let (width, height) = (p.width().value, p.height().value);
        let text = p.text().map_err(err)?;
        let mut words = Vec::new();
        let mut cur: Option<(String, f32, f32, f32, f32)> = None;
        let flush = |cur: &mut Option<(String, f32, f32, f32, f32)>, words: &mut Vec<Word>| {
            if let Some((t, l, b, r, tp)) = cur.take() {
                if !t.trim().is_empty() {
                    words.push(Word { x: l, y: height - tp, w: r - l, h: tp - b, t });
                }
            }
        };
        for ch in text.chars().iter() {
            let Some(c) = ch.unicode_char() else { continue };
            if c.is_whitespace() {
                flush(&mut cur, &mut words);
                continue;
            }
            let Ok(r) = ch.loose_bounds() else { continue };
            let (l, b, rr, t) = (r.left().value, r.bottom().value, r.right().value, r.top().value);
            match &mut cur {
                // A big gap or a new line ends the word too.
                Some((s, _, cb, cr, ct)) if (l - *cr) < (t - b) * 0.6 && (b - *cb).abs() < (t - b) * 0.5 => {
                    s.push(c);
                    *cr = rr;
                    *ct = ct.max(t);
                }
                _ => {
                    flush(&mut cur, &mut words);
                    cur = Some((c.to_string(), l, b, rr, t));
                }
            }
        }
        flush(&mut cur, &mut words);
        Ok(Words { width, height, pages, words })
    })
    .await
}
