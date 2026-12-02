//! Start menu apps: (display name, AppUserModelID), loaded once at startup.
//! Plain utility shared by Spotlight and the agent; no AI here.

use serde_json::Value;
use std::{sync::Mutex, thread};

static APPS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

pub fn init() {
    thread::spawn(|| {
        let apps = load();
        eprintln!("apps: {} start menu apps", apps.len());
        *APPS.lock().unwrap() = apps;
    });
}

/// A copy of the list (empty until it's loaded, a second or two after start).
pub fn list() -> Vec<(String, String)> {
    APPS.lock().unwrap().clone()
}

/// What `shell_open` takes to launch an app.
pub fn target(aumid: &str) -> String {
    format!("shell:AppsFolder\\{aumid}")
}

fn load() -> Vec<(String, String)> {
    let mut cmd = std::process::Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let Ok(out) = cmd.output() else { return Vec::new() };
    let v: Value = serde_json::from_slice(&out.stdout).unwrap_or(Value::Null);
    let list = match v {
        Value::Array(a) => a,
        o @ Value::Object(_) => vec![o],
        _ => Vec::new(),
    };
    list.iter()
        .filter_map(|a| Some((a["Name"].as_str()?.to_string(), a["AppID"].as_str()?.to_string())))
        .collect()
}

// ---------------------------------------------------------------- icons

use std::collections::HashMap;

/// Icons already looked up, as PNG data URLs (None: the app has none).
static ICONS: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);

/// Real app icons for Spotlight, by AppUserModelID. Asked for a few at a
/// time (the visible results), drawn once through the Windows shell and kept.
#[tauri::command]
pub async fn app_icons(ids: Vec<String>) -> HashMap<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = HashMap::new();
        for id in ids.into_iter().take(12) {
            let hit = ICONS.lock().unwrap().get_or_insert_with(HashMap::new).get(&id).cloned();
            let url = match hit {
                Some(u) => u,
                None => {
                    let u = icon_png(&id, 32).map(|png| {
                        use base64::Engine;
                        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
                    });
                    ICONS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.clone(), u.clone());
                    u
                }
            };
            if let Some(u) = url {
                out.insert(id, u);
            }
        }
        out
    })
    .await
    .unwrap_or_default()
}

#[cfg(not(windows))]
fn icon_png(_aumid: &str, _px: i32) -> Option<Vec<u8>> {
    None
}

/// The shell's own icon for `shell:AppsFolder\<aumid>`, as a PNG.
#[cfg(windows)]
fn icon_png(aumid: &str, px: i32) -> Option<Vec<u8>> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_ICONONLY};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let path = HSTRING::from(target(aumid));
        let f: IShellItemImageFactory = SHCreateItemFromParsingName(&path, None).ok()?;
        let hbm = f.GetImage(SIZE { cx: px, cy: px }, SIIGBF_ICONONLY).ok()?;
        let obj = HGDIOBJ(hbm.0);
        let mut bm = BITMAP::default();
        GetObjectW(obj, std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut _ as *mut _));
        let (w, h) = (bm.bmWidth, bm.bmHeight.abs());
        if w <= 0 || h <= 0 || w > 256 || h > 256 {
            let _ = DeleteObject(obj);
            return None;
        }
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (w * h * 4) as usize];
        let dc = GetDC(None);
        let n = GetDIBits(dc, hbm, 0, h as u32, Some(buf.as_mut_ptr() as *mut _), &mut bmi, DIB_RGB_COLORS);
        ReleaseDC(None, dc);
        let _ = DeleteObject(obj);
        if n == 0 {
            return None;
        }
        // BGRA, premultiplied -> RGBA, straight. No alpha at all: opaque.
        let any_alpha = buf.chunks_exact(4).any(|p| p[3] != 0);
        for p in buf.chunks_exact_mut(4) {
            p.swap(0, 2);
            if !any_alpha {
                p[3] = 255;
            } else if p[3] > 0 && p[3] < 255 {
                let a = p[3] as u32;
                for c in &mut p[..3] {
                    *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8;
                }
            }
        }
        let mut png = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut png, w as u32, h as u32);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut wr = enc.write_header().ok()?;
            wr.write_image_data(&buf).ok()?;
        }
        Some(png)
    }
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn explorer_icon() {
        let png = super::icon_png("Microsoft.Windows.Explorer", 32).expect("icon");
        assert!(png.starts_with(b"\x89PNG"));
        std::fs::write(std::env::temp_dir().join("kiwi-icon-test.png"), png).unwrap();
    }
}
