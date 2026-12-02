//! Plumbing for the toolbox's beta kit: pick, read and write files, list a
//! folder, batch rename, recycle, hash, decode HEIC, magnify the screen and
//! per-app volume. The tools themselves run in the page (canvas, WebAudio);
//! these are the few things a page can't do. Everything stays on this computer.

use serde::Serialize;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle,
};
use tauri_plugin_dialog::DialogExt;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

/// %-decoding for header values (the page sends paths with encodeURIComponent).
fn unescape(s: &str) -> String {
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

fn header(r: &Request<'_>, k: &str) -> String {
    r.headers().get(k).and_then(|v| v.to_str().ok()).map(unescape).unwrap_or_default()
}

fn body(r: &Request<'_>) -> Result<Vec<u8>, String> {
    match r.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        _ => Err("expected bytes".into()),
    }
}

/// A file name with nothing that could climb out of its folder.
fn clean_name(n: &str) -> String {
    let n: String = n.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
    let n = n.trim().trim_matches('.').to_string();
    if n.is_empty() { "file".into() } else { n }
}

/// `dir/name`, or `dir/name (2)` and so on if that's taken.
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let p = dir.join(name);
    if !p.exists() {
        return p;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (2..10_000).map(|i| dir.join(format!("{stem} ({i}){ext}"))).find(|p| !p.exists()).unwrap_or(p)
}

// ---------------------------------------------------------------- pick, read, write

/// kind: "files" (several), "file" (one) or "folder". exts: ["png", "jpg"] or [] for anything.
#[tauri::command]
pub async fn kit_pick(app: AppHandle, kind: String, exts: Vec<String>) -> Result<Vec<String>, String> {
    blocking(move || {
        let mut d = app.dialog().file();
        if !exts.is_empty() {
            let e: Vec<&str> = exts.iter().map(String::as_str).collect();
            d = d.add_filter("Files", &e);
        }
        let out = match kind.as_str() {
            "folder" => d.blocking_pick_folder().into_iter().collect::<Vec<_>>(),
            "file" => d.blocking_pick_file().into_iter().collect(),
            _ => d.blocking_pick_files().unwrap_or_default(),
        };
        Ok(out.into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect())
    })
    .await
}

/// A file's bytes, sent as binary (no base64). Up to 1 GB.
#[tauri::command]
pub async fn kit_read(path: String) -> Result<Response, String> {
    blocking(move || {
        let n = fs::metadata(&path).map_err(err)?.len();
        if n > 1 << 30 {
            return Err("that file is over 1 GB".into());
        }
        fs::read(&path).map(Response::new).map_err(err)
    })
    .await
}

/// Bytes in the body, written as `name` inside `dir` (never over another file). Returns the path.
#[tauri::command]
pub async fn kit_write(request: Request<'_>) -> Result<String, String> {
    let dir = PathBuf::from(header(&request, "dir"));
    let name = clean_name(&header(&request, "name"));
    let bytes = body(&request)?;
    if !dir.is_dir() {
        return Err("that folder is gone".into());
    }
    blocking(move || {
        let p = free_path(&dir, &name);
        fs::write(&p, bytes).map_err(err)?;
        Ok(p.to_string_lossy().into_owned())
    })
    .await
}

/// Bytes in the body, saved where you choose. "" if you cancelled.
#[tauri::command]
pub async fn kit_save(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let name = clean_name(&header(&request, "name"));
    let bytes = body(&request)?;
    blocking(move || {
        let ext = name.rsplit_once('.').map(|(_, e)| e.to_string()).unwrap_or_default();
        let mut d = app.dialog().file().set_file_name(&name);
        if !ext.is_empty() {
            d = d.add_filter(ext.to_uppercase(), &[ext.as_str()]);
        }
        let Some(p) = d.blocking_save_file().and_then(|f| f.into_path().ok()) else { return Ok(String::new()) };
        fs::write(&p, bytes).map_err(err)?;
        Ok(p.to_string_lossy().into_owned())
    })
    .await
}

/// Show a file (or folder) in Explorer.
#[tauri::command]
pub fn kit_reveal(path: String) {
    let p = Path::new(&path);
    let dir = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
    crate::sys::shell_open(&dir.to_string_lossy());
}

// ---------------------------------------------------------------- folders

#[derive(Serialize)]
pub struct Entry {
    path: String,
    name: String,
    dir: bool,
    size: u64,
    /// Modified, ms since 1970.
    modified: i64,
    depth: u32,
    /// When the photo was taken (EXIF), "2024:05:01 13:20:11".
    taken: Option<String>,
}

const MAX_ENTRIES: usize = 50_000;

/// What's in a folder (and, if `deep`, everything under it, up to 50 000 entries).
#[tauri::command]
pub async fn kit_list(dir: String, deep: bool, exif: bool) -> Result<Vec<Entry>, String> {
    blocking(move || {
        let mut out = Vec::new();
        walk(Path::new(&dir), 0, deep, exif, &mut out);
        Ok(out)
    })
    .await
}

fn walk(dir: &Path, depth: u32, deep: bool, exif: bool, out: &mut Vec<Entry>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut kids: Vec<_> = rd.flatten().collect();
    kids.sort_by_key(|e| (!e.path().is_dir(), e.file_name().to_ascii_lowercase()));
    for e in kids {
        if out.len() >= MAX_ENTRIES {
            return;
        }
        let Ok(md) = e.metadata() else { continue };
        // Junctions and links: listed, never followed (no loops).
        let link = md.file_type().is_symlink();
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        let modified = md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
        let lower = name.to_lowercase();
        let taken = (exif && !md.is_dir() && [".jpg", ".jpeg", ".heic", ".tif", ".tiff", ".dng"].iter().any(|x| lower.ends_with(x))).then(|| exif_date(&p)).flatten();
        out.push(Entry { path: p.to_string_lossy().into_owned(), name, dir: md.is_dir(), size: if md.is_dir() { 0 } else { md.len() }, modified, depth, taken });
        if deep && md.is_dir() && !link {
            walk(&p, depth + 1, deep, exif, out);
        }
    }
}

/// The earliest "YYYY:MM:DD HH:MM:SS" in the file's first 128 KB: EXIF keeps
/// DateTimeOriginal there, and it's the oldest of the dates it stores.
fn exif_date(p: &Path) -> Option<String> {
    let mut buf = vec![0u8; 128 * 1024];
    let n = fs::File::open(p).ok()?.read(&mut buf).ok()?;
    let b = &buf[..n];
    let mut best: Option<&[u8]> = None;
    for i in 0..n.saturating_sub(19) {
        let s = &b[i..i + 19];
        let ok = s.iter().enumerate().all(|(j, &c)| match j {
            4 | 7 => c == b':',
            10 => c == b' ',
            13 | 16 => c == b':',
            _ => c.is_ascii_digit(),
        });
        if ok && &s[..4] > b"1900".as_slice() && best.is_none_or(|x| s < x) {
            best = Some(s);
        }
    }
    best.map(|s| String::from_utf8_lossy(s).into_owned())
}

/// Renames [from, to] pairs in two passes, so a → b and b → a both work.
/// Any target that already exists (and isn't being renamed away) stops it all.
#[tauri::command]
pub async fn kit_rename(pairs: Vec<(String, String)>) -> Result<usize, String> {
    blocking(move || {
        let froms: Vec<PathBuf> = pairs.iter().map(|p| PathBuf::from(&p.0)).collect();
        for (_, to) in &pairs {
            let t = PathBuf::from(to);
            if t.exists() && !froms.iter().any(|f| f.as_os_str().eq_ignore_ascii_case(t.as_os_str())) {
                return Err(format!("{} already exists", t.file_name().unwrap_or_default().to_string_lossy()));
            }
        }
        let mut tmp = Vec::new();
        for (i, f) in froms.iter().enumerate() {
            let t = f.with_file_name(format!(".kiwi-rename-{i}-{}", std::process::id()));
            if let Err(e) = fs::rename(f, &t) {
                for (f, t) in tmp.iter().rev() {
                    let _ = fs::rename(t, f);
                }
                return Err(err(e));
            }
            tmp.push((f.clone(), t));
        }
        let mut n = 0;
        for ((f, t), (_, to)) in tmp.iter().zip(&pairs) {
            if fs::rename(t, to).is_ok() {
                n += 1;
            } else {
                let _ = fs::rename(t, f);
            }
        }
        Ok(n)
    })
    .await
}

/// Moves files and folders to the Recycle Bin (they can be restored from there).
#[tauri::command]
pub async fn kit_recycle(paths: Vec<String>) -> Result<(), String> {
    blocking(move || imp::recycle(&paths)).await
}

// ---------------------------------------------------------------- hashes

#[derive(Serialize, Default)]
pub struct Hashes {
    sha256: String,
    md5: String,
    blake3: String,
    size: u64,
}

/// SHA-256, MD5 and BLAKE3 of a file, read once in 1 MB pieces.
#[tauri::command]
pub async fn kit_hash(path: String, only: Option<String>) -> Result<Hashes, String> {
    use md5::Digest as _;
    blocking(move || {
        let mut f = fs::File::open(&path).map_err(err)?;
        let want = |k: &str| only.as_deref().is_none_or(|o| o == k);
        let (mut s, mut m, mut b) = (sha2::Sha256::new(), md5::Md5::new(), blake3::Hasher::new());
        let mut buf = vec![0u8; 1 << 20];
        let mut size = 0u64;
        loop {
            let n = f.read(&mut buf).map_err(err)?;
            if n == 0 {
                break;
            }
            size += n as u64;
            if want("sha256") {
                s.update(&buf[..n]);
            }
            if want("md5") {
                m.update(&buf[..n]);
            }
            if want("blake3") {
                b.update(&buf[..n]);
            }
        }
        let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        Ok(Hashes {
            sha256: if want("sha256") { hex(&s.finalize()) } else { String::new() },
            md5: if want("md5") { hex(&m.finalize()) } else { String::new() },
            blake3: if want("blake3") { b.finalize().to_hex().to_string() } else { String::new() },
            size,
        })
    })
    .await
}

// ---------------------------------------------------------------- images

/// Any picture Windows can open (HEIC with the HEIF extension, AVIF, WebP,
/// TIFF, RAW...) as PNG bytes, turned the way the camera meant.
#[tauri::command]
pub async fn kit_decode(path: String) -> Result<Response, String> {
    blocking(move || {
        let bytes = fs::read(&path).map_err(err)?;
        let (w, h, rgba) = imp::decode(&bytes)?;
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().and_then(|mut wr| wr.write_image_data(&rgba)).map_err(err)?;
        Ok(Response::new(out))
    })
    .await
}

/// The screen around the mouse, `w`×`h` screen px, as [w u16 LE, h u16 LE, cursor x i32, cursor y i32, RGBA...].
#[tauri::command]
pub async fn kit_grab(w: u32, h: u32) -> Result<Response, String> {
    let (w, h) = (w.clamp(8, 600), h.clamp(8, 600));
    blocking(move || {
        let (cx, cy) = crate::sys::cursor();
        let px = imp::grab(cx - w as i32 / 2, cy - h as i32 / 2, w, h)?;
        let mut out = Vec::with_capacity(12 + px.len());
        out.extend_from_slice(&(w as u16).to_le_bytes());
        out.extend_from_slice(&(h as u16).to_le_bytes());
        out.extend_from_slice(&cx.to_le_bytes());
        out.extend_from_slice(&cy.to_le_bytes());
        out.extend_from_slice(&px);
        Ok(Response::new(out))
    })
    .await
}

// ---------------------------------------------------------------- audio

#[derive(Serialize)]
pub struct Session {
    pid: u32,
    name: String,
    volume: f32,
    muted: bool,
    active: bool,
}

#[derive(Serialize)]
pub struct Device {
    id: String,
    name: String,
    default: bool,
}

#[derive(Serialize)]
pub struct Mixer {
    sessions: Vec<Session>,
    devices: Vec<Device>,
    master: f32,
}

/// Every app making sound on the default speakers, and every output.
#[tauri::command]
pub async fn kit_mixer() -> Result<Mixer, String> {
    blocking(imp::mixer).await
}

/// One app's volume (0-1) and mute; pid 0 = the speakers themselves.
#[tauri::command]
pub async fn kit_volume(pid: u32, volume: f32, muted: bool) -> Result<(), String> {
    blocking(move || imp::set_volume(pid, volume.clamp(0.0, 1.0), muted)).await
}

/// Makes this output the default for everything.
#[tauri::command]
pub async fn kit_output(id: String) -> Result<(), String> {
    blocking(move || imp::set_output(&id)).await
}

#[cfg(windows)]
mod imp {
    use super::{err, Device, Mixer, Session};
    use std::ffi::c_void;
    use windows::{
        core::{Interface, GUID, PCWSTR, PWSTR},
        Win32::{
            Graphics::Gdi::*,
            Media::Audio::{Endpoints::IAudioEndpointVolume, *},
            System::Com::{StructuredStorage::PropVariantToStringAlloc, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ},
            UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW},
        },
    };

    pub fn recycle(paths: &[String]) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        // A list of paths, each ending in a 0, with one more 0 at the end.
        let mut from: Vec<u16> = Vec::new();
        for p in paths {
            from.extend(p.encode_utf16());
            from.push(0);
        }
        from.push(0);
        let mut op = SHFILEOPSTRUCTW {
            wFunc: FO_DELETE,
            pFrom: PCWSTR(from.as_ptr()),
            fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI).0 as u16,
            ..Default::default()
        };
        let r = unsafe { SHFileOperationW(&mut op) };
        if r != 0 {
            return Err(format!("couldn't move to the Recycle Bin (error {r})"));
        }
        Ok(())
    }

    pub fn decode(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
        use windows::Graphics::Imaging::*;
        use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};
        let stream = InMemoryRandomAccessStream::new().map_err(err)?;
        let w = DataWriter::CreateDataWriter(&stream).map_err(err)?;
        w.WriteBytes(bytes).map_err(err)?;
        w.StoreAsync().map_err(err)?.join().map_err(err)?;
        w.FlushAsync().map_err(err)?.join().map_err(err)?;
        w.DetachStream().map_err(err)?;
        stream.Seek(0).map_err(err)?;
        let dec = BitmapDecoder::CreateAsync(&stream).map_err(|_| "Windows can't open this picture (for HEIC, install the free HEIF Image Extensions from the Microsoft Store)".to_string())?.join().map_err(|_| "Windows can't open this picture (for HEIC, install the free HEIF Image Extensions from the Microsoft Store)".to_string())?;
        let t = BitmapTransform::new().map_err(err)?;
        let px = dec
            .GetPixelDataTransformedAsync(BitmapPixelFormat::Rgba8, BitmapAlphaMode::Straight, &t, ExifOrientationMode::RespectExifOrientation, ColorManagementMode::ColorManageToSRgb)
            .map_err(err)?
            .join()
            .map_err(err)?;
        let data = px.DetachPixelData().map_err(err)?.to_vec();
        let (ww, hh) = (dec.OrientedPixelWidth().map_err(err)?, dec.OrientedPixelHeight().map_err(err)?);
        if data.len() != (ww * hh * 4) as usize {
            return Err("odd picture size".into());
        }
        Ok((ww, hh, data))
    }

    pub fn grab(x: i32, y: i32, w: u32, h: u32) -> Result<Vec<u8>, String> {
        unsafe {
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let bmp = CreateCompatibleBitmap(screen, w as i32, h as i32);
            let old = SelectObject(mem, bmp.into());
            let ok = BitBlt(mem, 0, 0, w as i32, h as i32, Some(screen), x, y, SRCCOPY).is_ok();
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w as i32,
                    biHeight: -(h as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut px = vec![0u8; (w * h * 4) as usize];
            let lines = GetDIBits(mem, bmp, 0, h, Some(px.as_mut_ptr() as *mut c_void), &mut info, DIB_RGB_COLORS);
            SelectObject(mem, old);
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            if !ok || lines == 0 {
                return Err("couldn't read the screen".into());
            }
            // BGRA -> RGBA, fully opaque.
            for p in px.chunks_exact_mut(4) {
                p.swap(0, 2);
                p[3] = 255;
            }
            Ok(px)
        }
    }

    fn enumerator() -> Result<IMMDeviceEnumerator, String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(err)
        }
    }

    fn sessions() -> Result<Vec<(u32, IAudioSessionControl2)>, String> {
        unsafe {
            let dev = enumerator()?.GetDefaultAudioEndpoint(eRender, eMultimedia).map_err(err)?;
            let mgr: IAudioSessionManager2 = dev.Activate(CLSCTX_ALL, None).map_err(err)?;
            let list = mgr.GetSessionEnumerator().map_err(err)?;
            let mut out = Vec::new();
            for i in 0..list.GetCount().map_err(err)? {
                let Ok(c) = list.GetSession(i) else { continue };
                let Ok(c2) = c.cast::<IAudioSessionControl2>() else { continue };
                if c.GetState().map(|s| s == AudioSessionStateExpired).unwrap_or(true) {
                    continue;
                }
                let pid = c2.GetProcessId().unwrap_or(0);
                out.push((pid, c2));
            }
            Ok(out)
        }
    }

    fn master() -> Result<IAudioEndpointVolume, String> {
        unsafe {
            let dev = enumerator()?.GetDefaultAudioEndpoint(eRender, eMultimedia).map_err(err)?;
            dev.Activate(CLSCTX_ALL, None).map_err(err)
        }
    }

    pub fn mixer() -> Result<Mixer, String> {
        let mut by: Vec<Session> = Vec::new();
        for (pid, c) in sessions()? {
            let Ok(v) = c.cast::<ISimpleAudioVolume>() else { continue };
            let (volume, muted) = unsafe { (v.GetMasterVolume().unwrap_or(1.0), v.GetMute().map(|m| m.as_bool()).unwrap_or(false)) };
            let active = unsafe { c.GetState().map(|s| s == AudioSessionStateActive).unwrap_or(false) };
            let name = if pid == 0 { "System sounds".to_string() } else { crate::sys::exe_name(pid) };
            if name.is_empty() {
                continue;
            }
            // One row per app (browsers open several sessions).
            if let Some(s) = by.iter_mut().find(|s| s.name.eq_ignore_ascii_case(&name)) {
                s.active |= active;
                continue;
            }
            by.push(Session { pid, name, volume, muted, active });
        }
        by.sort_by(|a, b| b.active.cmp(&a.active).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        let master = master().and_then(|m| unsafe { m.GetMasterVolumeLevelScalar().map_err(err) }).unwrap_or(1.0);
        Ok(Mixer { sessions: by, devices: devices().unwrap_or_default(), master })
    }

    pub fn set_volume(pid: u32, volume: f32, muted: bool) -> Result<(), String> {
        unsafe {
            if pid == u32::MAX {
                let m = master()?;
                m.SetMasterVolumeLevelScalar(volume, std::ptr::null()).map_err(err)?;
                return m.SetMute(muted, std::ptr::null()).map_err(err);
            }
            let name = crate::sys::exe_name(pid);
            for (p, c) in sessions()? {
                // Every session of the same app follows.
                if p == pid || (!name.is_empty() && p != 0 && crate::sys::exe_name(p).eq_ignore_ascii_case(&name)) {
                    if let Ok(v) = c.cast::<ISimpleAudioVolume>() {
                        v.SetMasterVolume(volume, std::ptr::null()).map_err(err)?;
                        v.SetMute(muted, std::ptr::null()).map_err(err)?;
                    }
                }
            }
            Ok(())
        }
    }

    fn pwstr(p: PWSTR) -> String {
        let s = unsafe { p.to_string().unwrap_or_default() };
        unsafe { CoTaskMemFree(Some(p.0 as *const c_void)) };
        s
    }

    fn devices() -> Result<Vec<Device>, String> {
        // PKEY_Device_FriendlyName
        let key = windows::Win32::Foundation::PROPERTYKEY { fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0), pid: 14 };
        unsafe {
            let en = enumerator()?;
            let def = en.GetDefaultAudioEndpoint(eRender, eMultimedia).and_then(|d| d.GetId()).map(pwstr).unwrap_or_default();
            let list = en.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE).map_err(err)?;
            let mut out = Vec::new();
            for i in 0..list.GetCount().map_err(err)? {
                let Ok(d) = list.Item(i) else { continue };
                let Ok(id) = d.GetId().map(pwstr) else { continue };
                let name = d.OpenPropertyStore(STGM_READ).and_then(|s| s.GetValue(&key)).and_then(|v| PropVariantToStringAlloc(&v)).map(pwstr).unwrap_or_else(|_| "Speakers".into());
                out.push(Device { default: id == def, id, name });
            }
            Ok(out)
        }
    }

    /// Windows has no public call for this; the Sound settings panel uses
    /// IPolicyConfig, which every audio switcher calls the same way.
    pub fn set_output(id: &str) -> Result<(), String> {
        const CLSID: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
        const IID: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);
        type SetDefault = unsafe extern "system" fn(*mut c_void, PCWSTR, u32) -> windows::core::HRESULT;
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let unk: windows::core::IUnknown = CoCreateInstance(&CLSID, None, CLSCTX_ALL).map_err(err)?;
            let mut pc: *mut c_void = std::ptr::null_mut();
            unk.query(&IID, &mut pc).ok().map_err(err)?;
            if pc.is_null() {
                return Err("can't switch outputs on this Windows".into());
            }
            let vtbl = *(pc as *const *const usize);
            let f: SetDefault = std::mem::transmute(*vtbl.add(13));
            let w: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
            let mut res = Ok(());
            for role in 0..3 {
                if let Err(e) = f(pc, PCWSTR(w.as_ptr()), role).ok() {
                    res = Err(err(e));
                }
            }
            // Release (IUnknown slot 2).
            let release: unsafe extern "system" fn(*mut c_void) -> u32 = std::mem::transmute(*vtbl.add(2));
            release(pc);
            res
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Mixer;
    pub fn recycle(_: &[String]) -> Result<(), String> {
        Err("Windows only".into())
    }
    pub fn decode(_: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
        Err("Windows only".into())
    }
    pub fn grab(_: i32, _: i32, _: u32, _: u32) -> Result<Vec<u8>, String> {
        Err("Windows only".into())
    }
    pub fn mixer() -> Result<Mixer, String> {
        Err("Windows only".into())
    }
    pub fn set_volume(_: u32, _: f32, _: bool) -> Result<(), String> {
        Err("Windows only".into())
    }
    pub fn set_output(_: &str) -> Result<(), String> {
        Err("Windows only".into())
    }
}
