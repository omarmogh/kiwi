//! The island: a small pill next to Kiwi that shows what's live (a timer,
//! the Pomodoro, the stopwatch, the song playing) and opens into a widget
//! when clicked. The window has room for the biggest widget and lets clicks
//! through around whatever is drawn; it sits on his desk beside him, on the
//! side facing the middle of the screen, and the widgets grow upward.

use crate::AppState;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize};

/// The page's size, logical pixels (0 = nothing to show).
static SIZE: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));
/// Clickable areas inside it (the pill or the open widget); clicks pass
/// through the rest of the window.
static HIT: Mutex<Vec<[f64; 4]>> = Mutex::new(Vec::new());

/// A preview or widget is out (not just the pill), so a click elsewhere folds it.
pub static OPEN: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn island_open(open: bool) {
    OPEN.store(open, Ordering::SeqCst);
}

pub fn hit() -> Vec<[f64; 4]> {
    HIT.lock().unwrap().clone()
}

#[tauri::command]
pub fn island_hit(rects: Vec<[f64; 4]>) {
    *HIT.lock().unwrap() = rects;
}
/// How far the island tucks in under the edge of Kiwi's window, logical
/// pixels (when the bird's own box isn't known).
const TUCK: f64 = 34.0;
/// Gap above the taskbar, logical pixels.
const LIFT: f64 = 6.0;
/// Transparent margin the page keeps around the island, logical pixels.
const MARGIN: f64 = 10.0;
/// Gap between the bird and the island, logical pixels.
const GAP: f64 = 4.0;

pub fn place(app: &AppHandle) {
    let Some(win) = app.get_webview_window("island") else { return };
    let (w, h) = *SIZE.lock().unwrap();
    let Some(state) = app.try_state::<AppState>() else { return };
    let on = state.settings.lock().unwrap().island;
    let main = crate::main_window(app);
    let shown = state.shown.load(Ordering::SeqCst) && main.as_ref().is_some_and(|m| m.is_visible().unwrap_or(false));
    // While Kiwi is over on the phone, the phone shows all of it.
    if w < 1.0 || h < 1.0 || !on || !shown || crate::phone::away() {
        let _ = win.hide();
        return;
    }
    let Some(main) = main else { return };
    let (Ok(mp), Ok(ms)) = (main.outer_position(), main.outer_size()) else { return };
    let Some(mon) = main.current_monitor().ok().flatten() else { return };
    let sf = mon.scale_factor();
    let scale = state.settings.lock().unwrap().avatar_scale;
    let (pw, ph) = ((w * sf).round() as i32, (h * sf).round() as i32);
    let area = mon.work_area();
    let (ax, ay, aw, ah) = (area.position.x, area.position.y, area.size.width as i32, area.size.height as i32);
    let right_half = mp.x + ms.width as i32 / 2 > ax + aw / 2;
    // Beside the bird himself (his window is wider than he is), feet level.
    let bird = state.hit.lock().unwrap().first().copied();
    let (mut x, mut y) = match bird {
        Some([bx, by, bw, bh]) if bw > 0.0 => {
            let m = MARGIN * sf;
            let left = mp.x as f64 + bx * sf;
            let right = mp.x as f64 + (bx + bw) * sf;
            let feet = mp.y as f64 + (by + bh) * sf;
            let x = if right_half { left - GAP * sf - pw as f64 + m } else { right + GAP * sf - m };
            (x.round() as i32, (feet - ph as f64 + m - 2.0 * sf).round() as i32)
        }
        _ => {
            let tuck = (TUCK * scale * sf) as i32;
            let x = if right_half { mp.x - pw + tuck } else { mp.x + ms.width as i32 - tuck };
            (x, mp.y + ms.height as i32 - ph - (LIFT * sf) as i32)
        }
    };
    x = x.clamp(ax, (ax + aw - pw).max(ax));
    y = y.clamp(ay, (ay + ah - ph).max(ay));
    let _ = win.set_size(PhysicalSize::new(pw as u32, ph as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));
    if !win.is_visible().unwrap_or(false) {
        let _ = win.show();
    }
}

/// Which side of Kiwi the island is on, so the page can grow away from him.
#[tauri::command]
pub fn island_fit(app: AppHandle, w: f64, h: f64) -> &'static str {
    *SIZE.lock().unwrap() = (w.max(0.0), h.max(0.0));
    place(&app);
    side(&app)
}

fn side(app: &AppHandle) -> &'static str {
    let Some(main) = crate::main_window(app) else { return "left" };
    let (Ok(mp), Ok(ms)) = (main.outer_position(), main.outer_size()) else { return "left" };
    let Some(mon) = main.current_monitor().ok().flatten() else { return "left" };
    let a = mon.work_area();
    if mp.x + ms.width as i32 / 2 > a.position.x + a.size.width as i32 / 2 { "left" } else { "right" }
}
