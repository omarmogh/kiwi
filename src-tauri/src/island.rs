//! The island: a small pill next to Kiwiti that shows what's live (a timer,
//! the Pomodoro, the stopwatch, the song playing) and opens into a widget
//! when clicked. The window has room for the biggest widget and lets clicks
//! through around whatever is drawn; it sits on his desk beside him, on the
//! side facing the middle of the screen unless his things are there (see
//! `spot`), and the widgets grow upward.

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
/// How far the island tucks in under the edge of Kiwiti's window, logical
/// pixels (when the bird's own box isn't known).
const TUCK: f64 = 34.0;
/// Gap above the taskbar, logical pixels.
const LIFT: f64 = 6.0;
/// Transparent margin the page keeps around the island, logical pixels.
const MARGIN: f64 = 10.0;
/// Gap between the bird and the island, logical pixels.
const GAP: f64 = 4.0;

/// His desk things the island must not cover (the focus pot, the lamp), in
/// his window's logical pixels; the bird himself comes from the hit rects.
static AVOID: Mutex<Vec<[f64; 4]>> = Mutex::new(Vec::new());

/// Returns true when it changed.
pub fn set_avoid(rects: Vec<[f64; 4]>) -> bool {
    let mut a = AVOID.lock().unwrap();
    let changed = a.len() != rects.len() || a.iter().zip(&rects).any(|(p, q)| (0..4).any(|i| (p[i] - q[i]).abs() > 1.5));
    *a = rects;
    changed
}

/// Where the pill goes, feet level: beside him on the side facing the middle
/// of the screen; if that would cover him or his things (or the screen edge
/// pushes it onto them), the other side; then just past all of his things on
/// either side. Never on top of him unless there's truly no room anywhere.
fn spot(b: [f64; 4], avoid: &[[f64; 4]], (wx, wy): (f64, f64), sf: f64, (pw, ph): (f64, f64), (ax, ay, aw, ah): (i32, i32, i32, i32), right_half: bool) -> (i32, i32) {
    let m = MARGIN * sf;
    let g = GAP * sf;
    let phys = |r: &[f64; 4]| [wx + r[0] * sf, wy + r[1] * sf, wx + (r[0] + r[2]) * sf, wy + (r[1] + r[3]) * sf];
    let bird = phys(&b);
    let mut keep = vec![bird];
    keep.extend(avoid.iter().filter(|r| r[2] > 0.0 && r[3] > 0.0).map(phys));
    // Everything of his on the desk, as one block.
    let all = keep.iter().fold(bird, |a, r| [a[0].min(r[0]), a[1].min(r[1]), a[2].max(r[2]), a[3].max(r[3])]);
    let y = (bird[3] - ph + m - 2.0 * sf).round() as i32;
    let y = y.clamp(ay, (ay + ah - ph as i32).max(ay));
    let left_of = |edge: f64| edge - g - pw + m;
    let right_of = |edge: f64| edge + g - m;
    let (near, far) = if right_half { (left_of(bird[0]), right_of(bird[2])) } else { (right_of(bird[2]), left_of(bird[0])) };
    let (near_all, far_all) = if right_half { (left_of(all[0]), right_of(all[2])) } else { (right_of(all[2]), left_of(all[0])) };
    let fit = |x: f64| (x.round() as i32).clamp(ax, (ax + aw - pw as i32).max(ax));
    // The pill itself, inside the page's transparent margin.
    let clear = |x: i32| {
        let p = [x as f64 + m, y as f64 + m, x as f64 + pw - m, y as f64 + ph - m];
        keep.iter().all(|r| p[2] <= r[0] || p[0] >= r[2] || p[3] <= r[1] || p[1] >= r[3])
    };
    let tries = [near, far, near_all, far_all].map(fit);
    (tries.into_iter().find(|&x| clear(x)).unwrap_or(tries[0]), y)
}

pub fn place(app: &AppHandle) {
    let Some(win) = app.get_webview_window("island") else { return };
    let (w, h) = *SIZE.lock().unwrap();
    let Some(state) = app.try_state::<AppState>() else { return };
    let on = state.settings.lock().unwrap().island;
    let main = crate::main_window(app);
    let shown = state.shown.load(Ordering::SeqCst) && main.as_ref().is_some_and(|m| m.is_visible().unwrap_or(false));
    // While Kiwiti is over on the phone, the phone shows all of it.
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
    let bird = state.hit.lock().unwrap().first().copied();
    let (mut x, mut y) = match bird {
        Some(b) if b[2] > 0.0 => spot(b, &AVOID.lock().unwrap(), (mp.x as f64, mp.y as f64), sf, (pw as f64, ph as f64), (ax, ay, aw, ah), right_half),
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

/// Which side of Kiwiti the island is on, so the page can grow away from him.
#[tauri::command]
pub fn island_fit(app: AppHandle, w: f64, h: f64) -> &'static str {
    *SIZE.lock().unwrap() = (w.max(0.0), h.max(0.0));
    place(&app);
    side(&app)
}

fn side(app: &AppHandle) -> &'static str {
    let Some(main) = crate::main_window(app) else { return "left" };
    let Some(isl) = app.get_webview_window("island") else { return "left" };
    let (Ok(mp), Ok(ms), Ok(ip), Ok(is)) = (main.outer_position(), main.outer_size(), isl.outer_position(), isl.outer_size()) else { return "left" };
    let sf = main.scale_factor().unwrap_or(1.0);
    // The bird's middle (or his window's), against the island's.
    let bird = app.try_state::<AppState>().and_then(|s| s.hit.lock().unwrap().first().copied());
    let him = match bird {
        Some(b) if b[2] > 0.0 => mp.x as f64 + (b[0] + b[2] / 2.0) * sf,
        _ => mp.x as f64 + ms.width as f64 / 2.0,
    };
    if ip.x as f64 + is.width as f64 / 2.0 < him { "left" } else { "right" }
}
