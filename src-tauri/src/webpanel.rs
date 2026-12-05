//! The real Google / Bing results page, docked over the panel beside
//! Spotlight (Settings → Spotlight → Web results). It's a plain browser
//! window with no access to Kiwiti's commands; clicking a result opens it in
//! your normal browser. Made when needed and closed with Spotlight, so it
//! costs nothing the rest of the time.

use std::{thread, time::Duration};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const LABEL: &str = "webpanel";

fn search_url(engine: &str, q: &str) -> Option<Url> {
    let base = match engine {
        "google" => "https://www.google.com/search",
        "bing" => "https://www.bing.com/search",
        _ => return None,
    };
    Url::parse_with_params(base, &[("q", q)]).ok()
}

/// Stays on the search engine's own pages; anything else goes to the browser.
fn engine_page(u: &Url) -> bool {
    let h = u.host_str().unwrap_or("");
    u.scheme() == "about" || h.contains("google.") || h.ends_with("gstatic.com") || h.ends_with("bing.com") || h.ends_with("microsoft.com")
}

fn focused(app: &AppHandle, label: &str) -> bool {
    app.get_webview_window(label).and_then(|w| w.is_focused().ok()).unwrap_or(false)
}

/// Spotlight or the panel lost focus: if focus didn't just move between the
/// two, close both.
pub fn on_blur(app: &AppHandle) {
    let a = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(150));
        if focused(&a, "spotlight") || focused(&a, LABEL) {
            return;
        }
        crate::spotlight::spotlight_hide(a);
    });
}

pub fn close(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

/// Show `query` on the chosen engine over the given rectangle of the
/// Spotlight window (CSS px). Async: building a window in a sync command
/// deadlocks on Windows.
#[tauri::command]
pub async fn web_panel(app: AppHandle, query: String, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let engine = app.state::<crate::AppState>().settings.lock().unwrap().web_engine.clone();
    let Some(url) = search_url(&engine, query.trim()) else {
        close(&app);
        return Ok(());
    };
    let spot = app.get_webview_window("spotlight").ok_or("no spotlight")?;
    if !spot.is_visible().unwrap_or(false) {
        return Ok(());
    }
    let s = spot.scale_factor().unwrap_or(1.0);
    let p = spot.inner_position().map_err(|e| e.to_string())?;
    let pos = PhysicalPosition::new(p.x + (x * s).round() as i32, p.y + (y * s).round() as i32);
    let size = PhysicalSize::new((w * s).round().max(50.0) as u32, (h * s).round().max(50.0) as u32);
    let win = match app.get_webview_window(LABEL) {
        Some(win) => {
            if win.url().map(|u| u != url).unwrap_or(true) {
                let _ = win.navigate(url);
            }
            win
        }
        None => {
            let a = app.clone();
            let win = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(url))
                .title("Web results")
                .decorations(false)
                .shadow(false)
                .resizable(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .focused(false)
                .visible(false)
                .on_navigation(move |u| {
                    if engine_page(u) {
                        return true;
                    }
                    // Open it in the real browser; close up afterwards, not
                    // from inside this webview's own navigation callback.
                    let (a, link) = (a.clone(), u.to_string());
                    thread::spawn(move || {
                        crate::sys::shell_open(&link);
                        crate::spotlight::spotlight_hide(a);
                    });
                    false
                })
                .build()
                .map_err(|e| e.to_string())?;
            let a = app.clone();
            win.on_window_event(move |e| {
                if let WindowEvent::Focused(false) = e {
                    on_blur(&a);
                }
            });
            win
        }
    };
    let _ = win.set_position(pos);
    let _ = win.set_size(size);
    let _ = win.show();
    Ok(())
}

#[tauri::command]
pub async fn web_panel_hide(app: AppHandle) {
    close(&app);
}
