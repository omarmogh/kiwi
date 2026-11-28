//! Small JSON files for the toolbox (flashcards, notes, countdowns...),
//! in a `tools` folder next to the settings.

use serde_json::Value;
use tauri::{AppHandle, Manager};

fn path(app: &AppHandle, name: &str) -> Result<std::path::PathBuf, String> {
    if name.is_empty() || name.len() > 40 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Bad store name.".into());
    }
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?.join("tools");
    Ok(dir.join(format!("{name}.json")))
}

#[tauri::command]
pub fn store_get(app: AppHandle, name: String) -> Result<Value, String> {
    let p = path(&app, &name)?;
    Ok(std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null))
}

/// Written to a temp file first, so a crash mid-write can't wipe your cards.
#[tauri::command]
pub fn store_set(app: AppHandle, name: String, value: Value) -> Result<(), String> {
    let p = path(&app, &name)?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string(&value).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}
