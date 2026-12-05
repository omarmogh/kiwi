//! The phoenix easter egg's big moment: a click-through window over Kiwiti's
//! whole monitor where he rises, burns, and becomes the phoenix. It lives for
//! a few seconds, then closes itself and tells the parrot window to land.

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "phoenix";

/// `x`, `y`: Kiwiti's position on screen (physical px).
/// Async on purpose: building a window inside a sync command deadlocks the
/// UI thread on Windows.
#[tauri::command]
pub async fn phoenix_rise(app: AppHandle, x: i32, y: i32) -> Result<(), String> {
    if app.get_webview_window(LABEL).is_some() {
        return Ok(());
    }
    let mons = app.available_monitors().map_err(|e| e.to_string())?;
    let hit = |m: &tauri::Monitor| {
        let (p, s) = (m.position(), m.size());
        x >= p.x && y >= p.y && x < p.x + s.width as i32 && y < p.y + s.height as i32
    };
    let m = match mons.iter().find(|m| hit(m)) {
        Some(m) => m.clone(),
        None => app.primary_monitor().ok().flatten().ok_or("no monitor")?,
    };
    let (p, s) = (*m.position(), *m.size());
    let url = format!("index.html#phoenix?x={}&y={}", x - p.x, y - p.y);
    let w = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App(url.into()))
        .title("Phoenix")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .focusable(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
    let _ = w.set_size(PhysicalSize::new(s.width, s.height));
    let _ = w.show();
    Ok(())
}

/// The show is over: close the stage and let the parrot land.
#[tauri::command]
pub async fn phoenix_done(app: AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
    let _ = app.emit_to("main", "phoenix://done", ());
}
