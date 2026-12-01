//! Image Studio's side of things: hands a fresh snip to the toolbox's
//! Studio tab, and takes finished pictures back (pin, vault, save as).
//! The editing itself (frames, shadows, cutting out the background) is
//! plain canvas work in the page; nothing here needs a model.

use base64::Engine;
use std::sync::Mutex;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// A snip sent from the snip bar, waiting for the Studio tab to pick it up.
static WAITING: Mutex<Option<Vec<u8>>> = Mutex::new(None);

/// Width and height from a PNG's header.
pub fn png_size(png: &[u8]) -> Option<(usize, usize)> {
    if png.len() < 24 || !png.starts_with(b"\x89PNG") {
        return None;
    }
    let n = |i: usize| u32::from_be_bytes([png[i], png[i + 1], png[i + 2], png[i + 3]]) as usize;
    Some((n(16), n(20)))
}

fn decode(data_url: &str) -> Result<Vec<u8>, String> {
    let b64 = data_url.split_once(',').map_or(data_url, |(_, b)| b);
    let png = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    png_size(&png).ok_or("not a PNG")?;
    Ok(png)
}

/// From the snip bar: open the Studio tab on this picture.
pub fn send(app: &AppHandle, png: Vec<u8>) {
    *WAITING.lock().unwrap() = Some(png);
    crate::open_tools(app, Some("studio"));
    let _ = tauri::Emitter::emit(app, "studio://incoming", ());
}

/// The waiting snip as a data URL, once.
#[tauri::command]
pub fn studio_take() -> Option<String> {
    let png = WAITING.lock().unwrap().take()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
}

/// Async on purpose: making a window inside a sync command deadlocks on Windows.
#[tauri::command]
pub async fn studio_pin(app: AppHandle, png: String) -> Result<(), String> {
    let png = decode(&png)?;
    let (w, h) = png_size(&png).unwrap();
    crate::pin::open(&app, w, h, &png)
}

#[tauri::command]
pub fn studio_vault(app: AppHandle, png: String, tags: Vec<String>) -> Result<(), String> {
    crate::vault::store(&app, &decode(&png)?, &tags)?;
    let _ = tauri::Emitter::emit(&app, "vault://added", ());
    Ok(())
}

/// Save as a PNG file; false when the dialog was cancelled.
#[tauri::command]
pub async fn studio_save(app: AppHandle, png: String, name: String) -> Result<bool, String> {
    let png = decode(&png)?;
    let d = app.dialog().file().set_file_name(format!("{name}.png")).add_filter("PNG image", &["png"]);
    let Some(path) = tauri::async_runtime::spawn_blocking(move || d.blocking_save_file()).await.map_err(|e| e.to_string())? else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, png).map_err(|e| e.to_string())?;
    Ok(true)
}
