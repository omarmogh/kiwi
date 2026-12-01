//! Snip Vault: screen snips kept as PNGs with tags and a note, for review
//! before exams. Files live in `app_data/vault/`; `vault.json` is the index.
//! Plain utility, no model involved.

use serde::{Deserialize, Serialize};
use std::{fs, path::{Path, PathBuf}, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Serialize, Deserialize)]
pub struct Snip {
    pub id: String,
    pub at: i64,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub note: String,
}

static LOCK: Mutex<()> = Mutex::new(());

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("vault");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn read(d: &Path) -> Vec<Snip> {
    fs::read(d.join("vault.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write(d: &Path, all: &[Snip]) -> Result<(), String> {
    let tmp = d.join("vault.json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(all).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(tmp, d.join("vault.json")).map_err(|e| e.to_string())
}

fn clean_id(id: &str) -> Option<&str> {
    (!id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric())).then_some(id)
}

/// Keeps a PNG in the vault without showing anything; returns its id.
pub fn store(app: &AppHandle, png: &[u8], tags: &[String]) -> Result<String, String> {
    let _g = LOCK.lock().unwrap();
    let d = dir(app)?;
    let mut all = read(&d);
    // Ids are millisecond stamps; bump past any taken one (batch exports are fast).
    let mut at = crate::sys::now_ms();
    while all.iter().any(|s| s.id == at.to_string()) {
        at += 1;
    }
    let id = at.to_string();
    fs::write(d.join(format!("{id}.png")), png).map_err(|e| format!("couldn't save the picture ({e})"))?;
    let tags = tags.iter().map(|t| t.trim().to_lowercase()).filter(|t| !t.is_empty()).collect();
    all.push(Snip { id: id.clone(), at, tags, note: String::new() });
    write(&d, &all)?;
    Ok(id)
}

/// Shows the Vault tab and tells it something new arrived.
pub fn added(app: &AppHandle) {
    crate::open_tools(app, Some("vault"));
    let _ = app.emit("vault://added", ());
}

/// Keeps a snip and shows it in the toolbox's Vault tab.
pub fn add(app: &AppHandle, png: &[u8], tags: &[String]) {
    match store(app, png, tags) {
        Ok(_) => added(app),
        Err(e) => eprintln!("vault: {e}"),
    }
}

/// The stored PNG's bytes.
pub fn png(app: &AppHandle, id: &str) -> Result<Vec<u8>, String> {
    let id = clean_id(id).ok_or("bad id")?;
    fs::read(dir(app)?.join(format!("{id}.png"))).map_err(|e| e.to_string())
}

/// Pins a vault picture to the screen.
#[tauri::command]
pub async fn vault_pin(app: AppHandle, id: String) -> Result<(), String> {
    let png = png(&app, &id)?;
    let (w, h) = crate::studio::png_size(&png).ok_or("not a PNG")?;
    crate::pin::open(&app, w, h, &png)
}

#[tauri::command]
pub fn vault_snip(app: AppHandle) {
    crate::snip::start_to(&app, true);
}

/// Newest first.
#[tauri::command]
pub fn vault_list(app: AppHandle) -> Result<Vec<Snip>, String> {
    let _g = LOCK.lock().unwrap();
    let mut all = read(&dir(&app)?);
    all.sort_by_key(|s| std::cmp::Reverse(s.at));
    Ok(all)
}

/// The picture as a data URL.
#[tauri::command]
pub fn vault_image(app: AppHandle, id: String) -> Result<String, String> {
    use base64::Engine;
    let b = png(&app, &id)?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)))
}

#[tauri::command]
pub fn vault_update(app: AppHandle, id: String, tags: Vec<String>, note: String) -> Result<(), String> {
    let _g = LOCK.lock().unwrap();
    let d = dir(&app)?;
    let mut all = read(&d);
    let s = all.iter_mut().find(|s| s.id == id).ok_or("not found")?;
    let mut t: Vec<String> = tags.iter().map(|t| t.trim().to_lowercase()).filter(|t| !t.is_empty()).collect();
    t.dedup();
    s.tags = t;
    s.note = note.chars().take(2000).collect();
    write(&d, &all)
}

#[tauri::command]
pub fn vault_delete(app: AppHandle, id: String) -> Result<(), String> {
    let _g = LOCK.lock().unwrap();
    let id = clean_id(&id).ok_or("bad id")?.to_string();
    let d = dir(&app)?;
    let mut all = read(&d);
    all.retain(|s| s.id != id);
    write(&d, &all)?;
    let _ = fs::remove_file(d.join(format!("{id}.png")));
    Ok(())
}

/// Opens the vault folder in Explorer.
#[tauri::command]
pub fn vault_folder(app: AppHandle) -> Result<(), String> {
    let d = dir(&app)?;
    crate::sys::shell_open(&d.to_string_lossy());
    Ok(())
}
