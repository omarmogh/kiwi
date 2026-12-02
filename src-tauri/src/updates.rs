//! Keeping Kiwi current: a quiet check for a new release (GitHub Releases,
//! signed, installed from Settings).
//!
//! A release published with `release.ps1 -Urgent` (its notes start with
//! "URGENT") is treated differently: Kiwi opens Settings on the update and
//! checks for one every hour, so a bad bug can be fixed the same day.

use std::{thread, time::Duration};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

/// A minute after start, and then every hour, asks GitHub whether there is
/// a newer version (one small JSON file). If so, the parrot mentions it once;
/// installing happens in Settings, never by surprise.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(60));
        let mut told = String::new();
        loop {
            if let Some((v, urgent)) = newer(&app) {
                if v != told {
                    eprintln!("updates: version {v} is available{}", if urgent { " (urgent)" } else { "" });
                    if urgent {
                        let _ = app.emit("kiwi://update-urgent", v.clone());
                        let _ = app.emit_to("settings", "settings://page", "about");
                        crate::open_settings_window(&app);
                    } else {
                        let _ = app.emit("kiwi://update", v.clone());
                    }
                    told = v;
                }
            }
            thread::sleep(Duration::from_secs(3600));
        }
    });
}

/// The newer version, and whether it was published as urgent.
fn newer(app: &AppHandle) -> Option<(String, bool)> {
    let updater = app.updater().ok()?;
    match tauri::async_runtime::block_on(updater.check()) {
        Ok(Some(u)) => {
            let urgent = u.body.as_deref().unwrap_or("").trim_start().to_uppercase().starts_with("URGENT");
            Some((u.version, urgent))
        }
        Ok(None) => None,
        Err(e) => {
            eprintln!("updates: check failed ({e})");
            None
        }
    }
}
