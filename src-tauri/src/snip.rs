//! Screen snip: opens the Windows snipping overlay (drag a box, or switch to
//! freeform), waits for the picture to land on the clipboard, then shows a
//! small action bar by it: copy the text (Windows OCR, offline), search it
//! with Google Lens, keep it in the Snip Vault, or pin it on top.
//! Nothing is captured until you snip.

use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WindowEvent};

static WAITING: AtomicBool = AtomicBool::new(false);
/// Give up waiting for a snip after this long (you pressed Esc, say).
const WAIT: Duration = Duration::from_secs(90);
/// Longest side kept in the vault or sent to Lens; bigger snips are scaled down.
const MAX_SIDE: usize = 1600;
const BAR: (f64, f64) = (316.0, 84.0);

/// The last snip, waiting for you to pick what to do with it.
struct Pending {
    w: usize,
    h: usize,
    rgb: Vec<u8>,
    /// The app you snipped from: the vault's default tag.
    app: String,
}
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

pub fn setup(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("snipbar") {
        let w2 = w.clone();
        w.on_window_event(move |e| {
            if let WindowEvent::Focused(false) = e {
                let _ = w2.hide();
            }
        });
    }
}

pub fn start(app: &AppHandle) {
    start_to(app, false);
}

/// Windows' own Print Screen overlay is open (it owns the key): wait for its
/// snip like ours and show the bar for it.
pub fn follow(app: &AppHandle) {
    begin(app, false, false);
}

/// Friendly tag for the app you were in.
fn app_tag(exe: &str) -> String {
    let t = match exe {
        "" | "kiwi" | "kiwi dev" | "explorer" | "screenclippinghost" | "snippingtool" | "searchhost"
        | "shellexperiencehost" | "applicationframehost" => "",
        "msedge" => "edge",
        "winword" => "word",
        "powerpnt" => "powerpoint",
        "acrord32" => "acrobat",
        e => e,
    };
    t.to_string()
}

/// `vault`: skip the bar and keep the snip straight away.
pub fn start_to(app: &AppHandle, vault: bool) {
    begin(app, vault, true);
}

fn begin(app: &AppHandle, vault: bool, open_overlay: bool) {
    if WAITING.swap(true, Ordering::SeqCst) {
        return;
    }
    let from = app_tag(&crate::sys::foreground_exe());
    let before = clipboard::sequence();
    if let Some(w) = app.get_webview_window("snipbar") {
        let _ = w.hide();
    }
    let opened = if open_overlay { std::process::Command::new("explorer.exe").arg("ms-screenclip:").spawn().map(drop) } else { Ok(()) };
    if let Err(e) = opened {
        eprintln!("snip: couldn't open the snipping overlay ({e})");
        WAITING.store(false, Ordering::SeqCst);
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        let t = Instant::now();
        let mut seen = before;
        while t.elapsed() < WAIT {
            thread::sleep(Duration::from_millis(150));
            let now = clipboard::sequence();
            if now == seen {
                continue;
            }
            seen = now;
            // The clipboard changed: a snip, or something else you copied.
            let Some((w, h, rgb)) = clipboard::image() else { continue };
            if vault {
                if let Some(png) = png_bytes(w, h, &rgb) {
                    let tags: Vec<String> = [from.clone()].into_iter().filter(|t| !t.is_empty()).collect();
                    crate::vault::add(&app, &png, &tags);
                }
            } else {
                *PENDING.lock().unwrap() = Some(Pending { w, h, rgb, app: from.clone() });
                show_bar(&app);
            }
            break;
        }
        WAITING.store(false, Ordering::SeqCst);
    });
}

/// The bar appears just past where your drag ended.
fn show_bar(app: &AppHandle) {
    let Some(win) = app.get_webview_window("snipbar") else { return };
    let (cx, cy) = crate::sys::cursor();
    let mon = app.monitor_from_point(cx as f64, cy as f64).ok().flatten().or_else(|| win.primary_monitor().ok().flatten());
    let (mut x, mut y) = (cx + 10, cy + 10);
    if let Some(m) = mon {
        let a = m.work_area();
        let s = m.scale_factor();
        let (bw, bh) = ((BAR.0 * s) as i32, (BAR.1 * s) as i32);
        let (l, t) = (a.position.x, a.position.y);
        let (r, b) = (l + a.size.width as i32, t + a.size.height as i32);
        if x + bw > r {
            x = (cx - bw - 10).max(l);
        }
        if y + bh > b {
            y = (cy - bh - 10).max(t);
        }
    }
    let _ = win.set_size(LogicalSize::new(BAR.0, BAR.1));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let _ = tauri::Emitter::emit_to(app, "snipbar", "snip://ready", ());
    let _ = win.show();
    let _ = win.set_focus();
}

/// Something pasted onto Kiwiti (Ctrl+V right after clicking him). A picture
/// opens the snip bar (copy its text, Lens, vault, pin) and gives back "";
/// copied files give back the first one's path; text is saved as a small
/// file (a link as a .url) and its path given back. None: nothing to paste.
#[tauri::command]
pub fn paste_take(app: AppHandle) -> Option<String> {
    let (kind, path) = pasted(&app)?;
    eprintln!("paste: {kind}");
    Some(path)
}

/// What's on the clipboard, as a file Kiwiti treats exactly like one dropped on
/// him (so a PDF gets the reader whether it was dragged or pasted).
fn pasted(app: &AppHandle) -> Option<(&'static str, String)> {
    if let Some(p) = clipboard::files().into_iter().next() {
        return Some(("files", p));
    }
    if let Some(p) = clipboard::file_name().filter(|p| std::path::Path::new(p).exists()) {
        return Some(("file name", p));
    }
    let dir = app.path().app_cache_dir().ok()?.join("pasted");
    std::fs::create_dir_all(&dir).ok()?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    if let Some((w, h, rgb)) = clipboard::image() {
        let f = dir.join(format!("pasted-{stamp}.png"));
        image::RgbImage::from_raw(w as u32, h as u32, rgb)?.save(&f).ok()?;
        return Some(("picture", f.to_string_lossy().into_owned()));
    }
    let text = clipboard::text()?;
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    // "Copy as path", or an app that copies a file as its path.
    if let Some(p) = file_path(t) {
        return Some(("path", p));
    }
    let link = (t.starts_with("http://") || t.starts_with("https://")) && !t.contains(char::is_whitespace);
    let f = dir.join(format!("pasted-{stamp}.{}", if link { "url" } else { "txt" }));
    let body = if link { format!("[InternetShortcut]\r\nURL={t}\r\n") } else { t.to_string() };
    std::fs::write(&f, body).ok()?;
    Some((if link { "link" } else { "text" }, f.to_string_lossy().into_owned()))
}

/// A file's full path (quotes allowed, first line only), if that file is there.
fn file_path(t: &str) -> Option<String> {
    let first = t.lines().next()?.trim().trim_matches('"').trim();
    let p = std::path::Path::new(first);
    (p.is_absolute() && p.is_file()).then(|| first.to_string())
}

/// A picture file dropped or pasted on Kiwiti, into the snip bar (copy its text, Lens, vault, pin).
#[tauri::command]
pub fn snip_file(app: AppHandle, path: String) -> Result<(), String> {
    let img = image::open(&path).map_err(|_| "Couldn't open that picture.".to_string())?.to_rgb8();
    let (w, h) = (img.width() as usize, img.height() as usize);
    *PENDING.lock().unwrap() = Some(Pending { w, h, rgb: img.into_raw(), app: String::new() });
    show_bar(&app);
    Ok(())
}

#[derive(Serialize)]
pub struct Preview {
    url: String,
    app: String,
}

#[tauri::command]
pub fn snip_preview() -> Option<Preview> {
    use base64::Engine;
    let p = PENDING.lock().unwrap();
    let p = p.as_ref()?;
    // A small thumbnail is plenty for the bar.
    let (w, h, rgb) = shrink_to(p.w, p.h, &p.rgb, 200);
    let png = png_rgb(w, h, &rgb)?;
    Some(Preview { url: format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)), app: p.app.clone() })
}

#[tauri::command]
pub fn snip_dismiss(app: AppHandle) {
    if let Some(w) = app.get_webview_window("snipbar") {
        let _ = w.hide();
    }
}

/// "text" (copies what it reads), "lens", "vault" or "pin". Returns a short
/// line for the bar to show.
#[tauri::command]
pub async fn snip_act(app: AppHandle, action: String, tags: Option<Vec<String>>) -> Result<String, String> {
    let (w, h, rgb, from) = {
        let p = PENDING.lock().unwrap();
        let p = p.as_ref().ok_or("That snip is gone. Snip again.")?;
        (p.w, p.h, p.rgb.clone(), p.app.clone())
    };
    let a = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        match action.as_str() {
            "text" => {
                let text = ocr::read(w, h, &rgb)?;
                if text.trim().is_empty() {
                    return Err("No text in that snip.".into());
                }
                if !clipboard::set_text(&text) {
                    return Err("Couldn't reach the clipboard.".into());
                }
                let words = text.split_whitespace().count();
                Ok(format!("Copied {words} word{}", if words == 1 { "" } else { "s" }))
            }
            "lens" => {
                let png = png_bytes(w, h, &rgb).ok_or("Couldn't encode the snip.")?;
                match lens_upload(&png) {
                    Some(url) => {
                        crate::sys::shell_open(&url);
                        Ok("Opened in Google Lens".into())
                    }
                    None => {
                        // The snip is still on the clipboard: paste it there.
                        crate::sys::shell_open("https://lens.google.com/");
                        Ok("Lens is open: press Ctrl+V".into())
                    }
                }
            }
            "vault" => {
                let png = png_bytes(w, h, &rgb).ok_or("Couldn't encode the snip.")?;
                let tags: Vec<String> = tags.unwrap_or_else(|| vec![from]).into_iter().filter(|t| !t.trim().is_empty()).collect();
                crate::vault::add(&a, &png, &tags);
                Ok("Saved to the vault".into())
            }
            "pin" => {
                let png = png_rgb(w, h, &rgb).ok_or("Couldn't encode the snip.")?;
                crate::pin::open(&a, w, h, &png)?;
                Ok("Pinned".into())
            }
            "edit" => {
                let png = png_rgb(w, h, &rgb).ok_or("Couldn't encode the snip.")?;
                crate::studio::send(&a, png);
                Ok("Opened in Studio".into())
            }
            _ => Err("Unknown action.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------- Google Lens

/// Uploads the picture the way lens.google.com's own page does and returns
/// the results page it redirects to.
fn lens_upload(png: &[u8]) -> Option<String> {
    const B: &str = "----KiwiSnipBoundary7f3a9c";
    let mut body = format!(
        "--{B}\r\nContent-Disposition: form-data; name=\"encoded_image\"; filename=\"snip.png\"\r\nContent-Type: image/png\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(png);
    body.extend_from_slice(format!("\r\n--{B}--\r\n").as_bytes());
    let agent = ureq::AgentBuilder::new().redirects(0).timeout(Duration::from_secs(20)).build();
    let url = format!("https://lens.google.com/v3/upload?ep=ccm&re=dcsp&s=4&st={}", crate::sys::now_ms());
    let r = agent
        .post(&url)
        .set("Content-Type", &format!("multipart/form-data; boundary={B}"))
        .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .send_bytes(&body);
    let r = match r {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r,
        Err(e) => {
            eprintln!("snip: Lens upload failed ({e})");
            return None;
        }
    };
    let abs = |l: &str| if l.starts_with('/') { format!("https://lens.google.com{l}") } else { l.to_string() };
    if let Some(l) = r.header("location") {
        return Some(abs(l));
    }
    let text = r.into_string().ok()?;
    let i = text.find("https://lens.google.com/search?")?;
    let end = text[i..].find(['"', '\'', '<', ' ']).map(|e| i + e)?;
    Some(text[i..end].replace("&amp;", "&"))
}

// ---------------------------------------------------------------- OCR

#[cfg(windows)]
mod ocr {
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    /// Windows' own offline OCR, in the languages you have installed.
    pub fn read(w: usize, h: usize, rgb: &[u8]) -> Result<String, String> {
        let e = |e: windows::core::Error| format!("Couldn't read the text ({})", e.message());
        let max = OcrEngine::MaxImageDimension().map_err(e)? as usize;
        let (w, h, rgb) = super::shrink_to(w, h, rgb, max);
        let mut bgra = Vec::with_capacity(w * h * 4);
        for p in rgb.chunks_exact(3) {
            bgra.extend_from_slice(&[p[2], p[1], p[0], 255]);
        }
        let dw = DataWriter::new().map_err(e)?;
        dw.WriteBytes(&bgra).map_err(e)?;
        let buf = dw.DetachBuffer().map_err(e)?;
        let bmp = SoftwareBitmap::CreateCopyFromBuffer(&buf, BitmapPixelFormat::Bgra8, w as i32, h as i32).map_err(e)?;
        let eng = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| "Windows has no OCR language installed.".to_string())?;
        let res = eng.RecognizeAsync(&bmp).map_err(e)?.join().map_err(e)?;
        let mut out = Vec::new();
        for line in res.Lines().map_err(e)? {
            out.push(line.Text().map_err(e)?.to_string());
        }
        Ok(out.join("\n"))
    }
}

#[cfg(not(windows))]
mod ocr {
    pub fn read(_: usize, _: usize, _: &[u8]) -> Result<String, String> {
        Err("Text reading needs Windows.".into())
    }
}

// ---------------------------------------------------------------- images

fn shrink(w: usize, h: usize, rgb: &[u8]) -> (usize, usize, Vec<u8>) {
    shrink_to(w, h, rgb, MAX_SIDE)
}

/// Scales down (box filter) so the longest side is at most `max`.
fn shrink_to(w: usize, h: usize, rgb: &[u8], max: usize) -> (usize, usize, Vec<u8>) {
    let side = w.max(h);
    if side <= max {
        return (w, h, rgb.to_vec());
    }
    let f = side as f64 / max as f64;
    let (nw, nh) = (((w as f64 / f).round() as usize).max(1), ((h as f64 / f).round() as usize).max(1));
    let mut out = vec![0u8; nw * nh * 3];
    for y in 0..nh {
        let (y0, y1) = ((y as f64 * f) as usize, (((y + 1) as f64 * f) as usize).clamp(1, h));
        for x in 0..nw {
            let (x0, x1) = ((x as f64 * f) as usize, (((x + 1) as f64 * f) as usize).clamp(1, w));
            let mut sum = [0u32; 3];
            let mut n = 0u32;
            for sy in y0.min(h - 1)..y1.max(y0 + 1).min(h) {
                for sx in x0.min(w - 1)..x1.max(x0 + 1).min(w) {
                    let i = (sy * w + sx) * 3;
                    sum[0] += rgb[i] as u32;
                    sum[1] += rgb[i + 1] as u32;
                    sum[2] += rgb[i + 2] as u32;
                    n += 1;
                }
            }
            let o = (y * nw + x) * 3;
            for c in 0..3 {
                out[o + c] = (sum[c] / n.max(1)) as u8;
            }
        }
    }
    (nw, nh, out)
}

#[cfg(test)]
fn png_data_url(w: usize, h: usize, rgb: &[u8]) -> Option<String> {
    use base64::Engine;
    let bytes = png_bytes(w, h, rgb)?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

pub(crate) fn png_bytes(w: usize, h: usize, rgb: &[u8]) -> Option<Vec<u8>> {
    let (w, h, rgb) = shrink(w, h, rgb);
    png_rgb(w, h, &rgb)
}

/// PNG at full size.
pub(crate) fn png_rgb(w: usize, h: usize, rgb: &[u8]) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut bytes, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        let mut wr = enc.write_header().ok()?;
        wr.write_image_data(rgb).ok()?;
    }
    Some(bytes)
}

/// Reads a device-independent bitmap (CF_DIB): header, optional masks or
/// palette, then rows (bottom-up unless the height is negative). Returns RGB.
fn parse_dib(b: &[u8]) -> Option<(usize, usize, Vec<u8>)> {
    let u32_at = |i: usize| b.get(i..i + 4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]]));
    let i32_at = |i: usize| u32_at(i).map(|v| v as i32);
    let u16_at = |i: usize| b.get(i..i + 2).map(|x| u16::from_le_bytes([x[0], x[1]]));
    let hdr = u32_at(0)? as usize;
    let w = i32_at(4)?;
    let h = i32_at(8)?;
    let bpp = u16_at(14)? as usize;
    let compression = u32_at(16)?;
    let colors = u32_at(32).unwrap_or(0) as usize;
    if w <= 0 || h == 0 || !(bpp == 24 || bpp == 32) || !(compression == 0 || compression == 3) {
        return None;
    }
    let (w, top_down, h) = (w as usize, h < 0, h.unsigned_abs() as usize);
    let mut off = hdr + colors * 4;
    if compression == 3 && hdr == 40 {
        off += 12; // the three colour masks follow a plain header
    }
    let stride = (w * bpp).div_ceil(32) * 4;
    if b.len() < off + stride * h {
        return None;
    }
    let px = bpp / 8;
    let mut rgb = vec![0u8; w * h * 3];
    for y in 0..h {
        let src_row = if top_down { y } else { h - 1 - y };
        let row = &b[off + src_row * stride..];
        for x in 0..w {
            let s = x * px;
            let d = (y * w + x) * 3;
            rgb[d] = row[s + 2];
            rgb[d + 1] = row[s + 1];
            rgb[d + 2] = row[s];
        }
    }
    Some((w, h, rgb))
}

#[cfg(windows)]
mod clipboard {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn GetClipboardSequenceNumber() -> u32;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
        fn OpenClipboard(hwnd: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn GetClipboardData(format: u32) -> *mut c_void;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, h: *mut c_void) -> *mut c_void;
        fn RegisterClipboardFormatW(name: *const u16) -> u32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalLock(h: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(h: *mut c_void) -> i32;
        fn GlobalSize(h: *mut c_void) -> usize;
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalFree(h: *mut c_void) -> *mut c_void;
    }
    const CF_DIB: u32 = 8;
    const CF_HDROP: u32 = 15;
    const CF_UNICODETEXT: u32 = 13;

    #[link(name = "shell32")]
    extern "system" {
        fn DragQueryFileW(drop: *mut c_void, i: u32, buf: *mut u16, len: u32) -> u32;
    }

    /// Files copied in Explorer.
    pub fn files() -> Vec<String> {
        let mut out = Vec::new();
        unsafe {
            if IsClipboardFormatAvailable(CF_HDROP) == 0 || !open() {
                return out;
            }
            let h = GetClipboardData(CF_HDROP);
            if !h.is_null() {
                let n = DragQueryFileW(h, u32::MAX, std::ptr::null_mut(), 0);
                for i in 0..n.min(32) {
                    let len = DragQueryFileW(h, i, std::ptr::null_mut(), 0);
                    let mut buf = vec![0u16; len as usize + 1];
                    DragQueryFileW(h, i, buf.as_mut_ptr(), len + 1);
                    out.push(String::from_utf16_lossy(&buf[..len as usize]));
                }
            }
            CloseClipboard();
        }
        out
    }

    /// Plain text on the clipboard.
    pub fn text() -> Option<String> {
        utf16(CF_UNICODETEXT)
    }

    /// The file some apps put up under "FileNameW" instead of a file list.
    pub fn file_name() -> Option<String> {
        let name: Vec<u16> = "FileNameW".encode_utf16().chain(Some(0)).collect();
        utf16(unsafe { RegisterClipboardFormatW(name.as_ptr()) })
    }

    fn utf16(format: u32) -> Option<String> {
        unsafe {
            if format == 0 || IsClipboardFormatAvailable(format) == 0 || !open() {
                return None;
            }
            let mut out = None;
            let h = GetClipboardData(format);
            if !h.is_null() {
                let p = GlobalLock(h) as *const u16;
                if !p.is_null() {
                    let n = GlobalSize(h) / 2;
                    let s = std::slice::from_raw_parts(p, n);
                    let end = s.iter().position(|&c| c == 0).unwrap_or(n);
                    out = Some(String::from_utf16_lossy(&s[..end]));
                    GlobalUnlock(h);
                }
            }
            CloseClipboard();
            out
        }
    }

    pub fn sequence() -> u32 {
        unsafe { GetClipboardSequenceNumber() }
    }

    unsafe fn open() -> bool {
        // Another app may hold the clipboard for a moment.
        for _ in 0..10 {
            if OpenClipboard(std::ptr::null_mut()) != 0 {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        false
    }

    /// Puts plain text on the clipboard.
    pub fn set_text(text: &str) -> bool {
        let w: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            if !open() {
                return false;
            }
            EmptyClipboard();
            let h = GlobalAlloc(0x0002, w.len() * 2); // GMEM_MOVEABLE
            let mut ok = false;
            if !h.is_null() {
                let p = GlobalLock(h) as *mut u16;
                if !p.is_null() {
                    std::ptr::copy_nonoverlapping(w.as_ptr(), p, w.len());
                    GlobalUnlock(h);
                    ok = !SetClipboardData(13, h).is_null(); // CF_UNICODETEXT
                }
                if !ok {
                    GlobalFree(h);
                }
            }
            CloseClipboard();
            ok
        }
    }

    /// The bitmap on the clipboard, if there is one.
    pub fn image() -> Option<(usize, usize, Vec<u8>)> {
        unsafe {
            if IsClipboardFormatAvailable(CF_DIB) == 0 {
                return None;
            }
            if !open() {
                return None;
            }
            let mut out = None;
            let h = GetClipboardData(CF_DIB);
            if !h.is_null() {
                let p = GlobalLock(h) as *const u8;
                if !p.is_null() {
                    let bytes = std::slice::from_raw_parts(p, GlobalSize(h)).to_vec();
                    GlobalUnlock(h);
                    out = super::parse_dib(&bytes);
                }
            }
            CloseClipboard();
            out
        }
    }
}

#[cfg(not(windows))]
mod clipboard {
    pub fn sequence() -> u32 {
        0
    }
    pub fn image() -> Option<(usize, usize, Vec<u8>)> {
        None
    }
    pub fn files() -> Vec<String> {
        Vec::new()
    }
    pub fn text() -> Option<String> {
        None
    }
    pub fn file_name() -> Option<String> {
        None
    }
    pub fn set_text(_: &str) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copied_path_is_the_file() {
        let me = std::env::current_exe().unwrap();
        let s = me.to_string_lossy();
        assert_eq!(file_path(&format!("\"{s}\"\r\n")).as_deref(), Some(&*s));
        assert_eq!(file_path(&s), Some(s.to_string()));
        assert_eq!(file_path("hello world"), None);
        assert_eq!(file_path(r"C:\nope\missing.pdf"), None);
    }

    #[test]
    fn reads_bottom_up_dib() {
        // 2x2, 24 bpp: rows padded to 8 bytes, bottom row first.
        let mut b = vec![0u8; 40];
        b[0] = 40;
        b[4] = 2;
        b[8] = 2;
        b[12] = 1;
        b[14] = 24;
        let bottom = [0, 0, 255, 0, 255, 0, 0, 0]; // red, green (BGR)
        let top = [255, 0, 0, 255, 255, 255, 0, 0]; // blue, white
        b.extend(bottom);
        b.extend(top);
        let (w, h, rgb) = parse_dib(&b).unwrap();
        assert_eq!((w, h), (2, 2));
        assert_eq!(rgb, vec![0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 0]);
        assert!(png_data_url(w, h, &rgb).unwrap().starts_with("data:image/png;base64,"));
    }

    #[test]
    fn shrinks_big_snips() {
        let (w, h, rgb) = shrink(3200, 10, &vec![100u8; 3200 * 10 * 3]);
        assert_eq!((w, h), (1600, 5));
        assert!(rgb.iter().all(|&v| v == 100));
    }
}

#[cfg(all(test, windows))]
mod probe {
    /// `cargo test probe_clipboard -- --ignored --nocapture` with something copied.
    #[test]
    #[ignore]
    fn probe_clipboard() {
        println!("files={:?}", super::clipboard::files());
        println!("text={:?}", super::clipboard::text());
        println!("file_name={:?}", super::clipboard::file_name());
    }
}
