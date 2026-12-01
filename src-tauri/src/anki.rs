//! A read-only bridge to the AnkiConnect add-on (Anki on this computer, port 8765).
//! Only looking actions (plus opening a deck or the browser in Anki) are let through,
//! so nothing here can change a collection.

use serde_json::{json, Value};
use std::time::Duration;

const ALLOWED: &[&str] = &[
    "version",
    "deckNames",
    "getDeckStats",
    "findCards",
    "getNumCardsReviewedByDay",
    "getNumCardsReviewedToday",
    "guiDeckReview",
    "guiBrowse",
];

fn ask(action: &str, params: Value) -> Result<Value, String> {
    if !ALLOWED.contains(&action) {
        return Err(format!("{action} isn't allowed"));
    }
    let res: Value = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(800))
        .timeout(Duration::from_secs(20))
        .build()
        .post("http://127.0.0.1:8765")
        .send_json(json!({ "action": action, "version": 6, "params": params }))
        .map_err(|_| "offline".to_string())?
        .into_json()
        .map_err(|e| e.to_string())?;
    match res.get("error") {
        Some(Value::String(e)) => Err(e.clone()),
        _ => Ok(res.get("result").cloned().unwrap_or(Value::Null)),
    }
}

#[tauri::command]
pub async fn anki(action: String, params: Option<Value>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || ask(&action, params.unwrap_or_else(|| json!({}))))
        .await
        .map_err(|e| e.to_string())?
}
