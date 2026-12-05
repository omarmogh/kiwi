//! The tray icon's right-click menu, drawn as a little webview in the same
//! pixel-notebook style as the toolbox instead of the plain native menu.
//! Built the first time it's needed (off the event loop, which building a
//! window from a tray handler would block on Windows), then just shown.

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const W: f64 = 230.0;
const H: f64 = 372.0;

pub fn show(app: &AppHandle, at: PhysicalPosition<f64>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let w = match app.get_webview_window("traymenu") {
            Some(w) => w,
            None => match WebviewWindowBuilder::new(&app, "traymenu", WebviewUrl::App("index.html#traymenu".into()))
                .title("Kiwiti menu")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .inner_size(W, H)
                .visible(false)
                .build()
            {
                Ok(w) => w,
                Err(_) => return,
            },
        };
        // "Close pinned snips" only shows while something is pinned; the menu shrinks to fit.
        let pins = app.webview_windows().keys().any(|l| l.starts_with("pin-"));
        let _ = w.set_size(tauri::LogicalSize::new(W, if pins { H } else { H - 28.0 }));
        let Ok(sz) = w.outer_size() else { return };
        let (sw, sh) = (sz.width as i32, sz.height as i32);
        // Bottom-right corner at the cursor (the tray is usually bottom-right),
        // kept inside the work area of that screen.
        let (mut x, mut y) = (at.x as i32 - sw, at.y as i32 - sh);
        if let Ok(Some(m)) = app.monitor_from_point(at.x, at.y) {
            let a = m.work_area();
            let (ax, ay) = (a.position.x, a.position.y);
            let (aw, ah) = (a.size.width as i32, a.size.height as i32);
            x = x.clamp(ax, (ax + aw - sw).max(ax));
            y = y.clamp(ay, (ay + ah - sh).max(ay));
        }
        let _ = w.set_position(PhysicalPosition::new(x, y));
        let _ = app.emit_to("traymenu", "traymenu://open", pins);
        let _ = w.show();
        let _ = w.set_focus();
    });
}
