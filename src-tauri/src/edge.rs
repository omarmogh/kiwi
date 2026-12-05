//! The progress thread: a 2px glowing line along the very top edge of the
//! main screen showing how far the Pomodoro or the next timer has come.
//! Click-through, never focused, and only built while the setting is on.

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "edge";

/// Builds or closes the thread to match the setting.
pub fn sync(app: &AppHandle) {
    let on = app.state::<crate::AppState>().settings.lock().unwrap().progress_thread;
    let have = app.get_webview_window(LABEL);
    match (on, have) {
        (false, Some(w)) => {
            let _ = w.destroy();
        }
        (true, None) => {
            let a = app.clone();
            // Windows are built off the command thread (building on it can hang).
            tauri::async_runtime::spawn(async move { build(&a) });
        }
        _ => {}
    }
}

fn build(app: &AppHandle) {
    let Ok(Some(m)) = app.primary_monitor() else { return };
    let (p, s) = (m.position(), m.size());
    let h = (6.0 * m.scale_factor()).round().max(4.0) as u32;
    let Ok(w) = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#edge".into()))
        .title("Kiwiti progress thread")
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
    else {
        return;
    };
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
    let _ = w.set_size(PhysicalSize::new(s.width, h));
    let _ = w.show();
}
