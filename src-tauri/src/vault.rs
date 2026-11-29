//! Snip Vault: screen snips kept as PNGs with tags and a note, for review
//! before exams. Files live in `app_data/vault/`; `vault.json` is the index.
//! Plain utility, no model involved.

use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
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

fn read(d: &PathBuf) -> Vec<Snip> {
    fs::read(d.join("vault.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write(d: &PathBuf, all: &[Snip]) -> Result<(), String> {
    let tmp = d.join("vault.json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(all).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(tmp, d.join("vault.json")).map_err(|e| e.to_string())
}

fn clean_id(id: &str) -> Option<&str> {
    (!id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric())).then_some(id)
}

/// Keeps a snip and shows it in the toolbox's Vault tab.
pub fn add(app: &AppHandle, png: &[u8], tags: &[String]) {
    let _g = LOCK.lock().unwrap();
    let Ok(d) = dir(app) else { return };
    let at = crate::sys::now_ms();
    let id = format!("{at}");
    if let Err(e) = fs::write(d.join(format!("{id}.png")), png) {
        eprintln!("vault: couldn't save the snip ({e})");
        return;
    }
    let mut all = read(&d);
    let tags = tags.iter().map(|t| t.trim().to_lowercase()).filter(|t| !t.is_empty()).collect();
    all.push(Snip { id: id.clone(), at, tags, note: String::new() });
    let _ = write(&d, &all);
    crate::open_tools(app, Some("vault"));
    let _ = app.emit("vault://added", id);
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
    all.sort_by(|a, b| b.at.cmp(&a.at));
    Ok(all)
}

/// The picture as a data URL.
#[tauri::command]
pub fn vault_image(app: AppHandle, id: String) -> Result<String, String> {
    use base64::Engine;
    let id = clean_id(&id).ok_or("bad id")?;
    let b = fs::read(dir(&app)?.join(format!("{id}.png"))).map_err(|e| e.to_string())?;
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
