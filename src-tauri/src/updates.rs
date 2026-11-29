//! Keeping Kiwi current: a quiet check for a new release (GitHub Releases,
//! signed, installed from Settings).

use std::{thread, time::Duration};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

/// A minute after start, and then once a day, asks GitHub whether there is a
/// newer version. If so, the parrot mentions it once; installing happens in
/// Settings, never by surprise.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(60));
        let mut told = String::new();
        loop {
            if let Some(v) = newer(&app) {
                if v != told {
                    eprintln!("updates: version {v} is available");
                    let _ = app.emit("kiwi://update", v.clone());
                    told = v;
                }
            }
            thread::sleep(Duration::from_secs(24 * 3600));
        }
    });
}

fn newer(app: &AppHandle) -> Option<String> {
    // Kiwi Dev (the private phone build) never updates, so public releases can't replace it.
    if app.config().identifier.ends_with(".dev") {
        return None;
    }
    let updater = app.updater().ok()?;
    match tauri::async_runtime::block_on(updater.check()) {
        Ok(Some(u)) => Some(u.version),
        Ok(None) => None,
        Err(e) => {
            eprintln!("updates: check failed ({e})");
            None
        }
    }
}
