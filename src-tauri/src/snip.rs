//! Screen snip: opens the Windows snipping overlay (drag a box, or switch to
//! freeform), waits for the picture to land on the clipboard, and hands it to
//! the chat window as a PNG data URL. Nothing is captured until you snip.

use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

static WAITING: AtomicBool = AtomicBool::new(false);
/// Give up waiting for a snip after this long (you pressed Esc, say).
const WAIT: Duration = Duration::from_secs(90);
/// Longest side sent to a model; bigger snips are scaled down.
const MAX_SIDE: usize = 1600;

pub fn start(app: &AppHandle) {
    start_to(app, false);
}

/// `vault`: keep the snip in the Snip Vault instead of asking about it.
pub fn start_to(app: &AppHandle, vault: bool) {
    if WAITING.swap(true, Ordering::SeqCst) {
        return;
    }
    let before = clipboard::sequence();
    if let Err(e) = std::process::Command::new("explorer.exe").arg("ms-screenclip:").spawn() {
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
            if vault {
                if let Some(png) = clipboard::image().and_then(|(w, h, rgb)| png_bytes(w, h, &rgb)) {
                    crate::vault::add(&app, &png);
                    break;
                }
                continue;
            }
            if let Some(url) = clipboard::image().and_then(|(w, h, rgb)| png_data_url(w, h, &rgb)) {
                if let Some(state) = app.try_state::<crate::AppState>() {
                    *state.pending_snip.lock().unwrap() = Some(url);
                }
                crate::chat::open(&app, true);
                break;
            }
        }
        WAITING.store(false, Ordering::SeqCst);
    });
}

/// Scales down (box filter) so the longest side is at most MAX_SIDE.
fn shrink(w: usize, h: usize, rgb: &[u8]) -> (usize, usize, Vec<u8>) {
    let side = w.max(h);
    if side <= MAX_SIDE {
        return (w, h, rgb.to_vec());
    }
    let f = side as f64 / MAX_SIDE as f64;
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

fn png_data_url(w: usize, h: usize, rgb: &[u8]) -> Option<String> {
    use base64::Engine;
    let bytes = png_bytes(w, h, rgb)?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

pub(crate) fn png_bytes(w: usize, h: usize, rgb: &[u8]) -> Option<Vec<u8>> {
    let (w, h, rgb) = shrink(w, h, rgb);
    let mut bytes = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut bytes, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        let mut wr = enc.write_header().ok()?;
        wr.write_image_data(&rgb).ok()?;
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
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalLock(h: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(h: *mut c_void) -> i32;
        fn GlobalSize(h: *mut c_void) -> usize;
    }
    const CF_DIB: u32 = 8;

    pub fn sequence() -> u32 {
        unsafe { GetClipboardSequenceNumber() }
    }

    /// The bitmap on the clipboard, if there is one.
    pub fn image() -> Option<(usize, usize, Vec<u8>)> {
        unsafe {
            if IsClipboardFormatAvailable(CF_DIB) == 0 {
                return None;
            }
            // Another app may hold the clipboard for a moment.
            let mut open = false;
            for _ in 0..10 {
                if OpenClipboard(std::ptr::null_mut()) != 0 {
                    open = true;
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(30));
            }
            if !open {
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
}

#[cfg(test)]
mod tests {
    use super::*;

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
