//! Keeping Kiwi current: a quiet check for a new release (GitHub Releases,
//! signed, installed from Settings), and the one-time download of the
//! offline voice models for new installs.

use std::{
    io::{BufRead, BufReader},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};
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

// ---------------------------------------------------------------- voice models

const FETCH: &str = include_str!("../../scripts/fetch-models.ps1");
static FETCHING: AtomicBool = AtomicBool::new(false);

/// Downloads the offline voice models (about 0.72 GB) with the same script
/// as a developer would run, in the background. Waits for unmetered Wi-Fi
/// unless `metered_ok`. Progress lines arrive as `kiwi://models` events;
/// the last one is "done", "metered" or "failed: ...".
#[tauri::command]
pub fn download_models(app: AppHandle, metered_ok: bool) -> Result<(), String> {
    if FETCHING.swap(true, Ordering::SeqCst) {
        return Err("Already downloading.".into());
    }
    let script = std::env::temp_dir().join("kiwi-fetch-models.ps1");
    if let Err(e) = std::fs::write(&script, FETCH) {
        FETCHING.store(false, Ordering::SeqCst);
        return Err(format!("Couldn't prepare the download: {e}"));
    }
    thread::spawn(move || {
        let say = |line: &str| {
            let _ = app.emit("kiwi://models", line.to_string());
        };
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]).arg(&script);
        if metered_ok {
            cmd.arg("-AllowMetered");
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let result = match cmd.spawn() {
            Ok(mut child) => {
                if let Some(out) = child.stdout.take() {
                    for line in BufReader::new(out).lines().map_while(Result::ok) {
                        let l = line.trim();
                        if let Some(url) = l.strip_prefix("downloading ") {
                            say(&format!("Downloading {}…", friendly(url)));
                        } else if let Some(what) = l.strip_prefix("extracting ") {
                            say(&format!("Unpacking {}…", friendly(what)));
                        }
                    }
                }
                match child.wait().map(|s| s.code()) {
                    Ok(Some(0)) => "done".to_string(),
                    Ok(Some(2)) => "metered".to_string(),
                    Ok(c) => format!("failed: the download stopped (code {c:?}). Check the connection and try again."),
                    Err(e) => format!("failed: {e}"),
                }
            }
            Err(e) => format!("failed: {e}"),
        };
        let _ = std::fs::remove_file(&script);
        FETCHING.store(false, Ordering::SeqCst);
        if result == "done" {
            // Load them now, no restart needed.
            crate::reload_voice(&app);
        }
        say(&result);
    });
    Ok(())
}

fn friendly(what: &str) -> &'static str {
    let w = what.to_lowercase();
    if w.contains("parakeet") {
        "speech recognition (630 MB)"
    } else if w.contains("supertonic") {
        "his voice (90 MB)"
    } else if w.contains("kokoro") || w.contains("lexicon") {
        "the extra voice"
    } else if w.contains("pdfium") {
        "the PDF reader (7 MB)"
    } else if w.contains("silero") {
        "voice detection (2 MB)"
    } else {
        "a model"
    }
}
