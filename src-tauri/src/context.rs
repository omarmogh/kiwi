//! What's going on around Kiwi, checked every 2 s, so he behaves:
//!
//! - Fullscreen: a game, a video, a presentation or Focus Assist "busy" →
//!   Kiwi and the island step out of sight, then come back when it ends.
//! - Monitors: one unplugged or the resolution changed → if he's now off
//!   every screen, he goes back to his corner on one that's there.
//! - Battery: unplugged → `kiwi://battery` (true) so the page idles slower,
//!   and `on_battery()` lets background loops poll less often.
//!
//! Plain utility: reads system state only, never what's on screen.

use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

const TICK: Duration = Duration::from_secs(2);

static BATTERY: AtomicBool = AtomicBool::new(false);
/// Kiwi stepped out for a fullscreen app (he was showing before).
static QUIET: AtomicBool = AtomicBool::new(false);

/// Running on battery right now.
pub fn on_battery() -> bool {
    BATTERY.load(Ordering::Relaxed)
}

/// Stepped out of the way of a fullscreen app.
pub fn quiet() -> bool {
    QUIET.load(Ordering::Relaxed)
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let mut screens = screens_of(&app);
        loop {
            thread::sleep(TICK);
            fullscreen(&app);
            let now = screens_of(&app);
            if now != screens {
                screens = now;
                // Give Windows a moment to settle the new layout.
                thread::sleep(Duration::from_millis(800));
                crate::keep_on_screen(&app);
            }
            let bat = win::on_battery();
            if bat != BATTERY.swap(bat, Ordering::Relaxed) {
                let _ = app.emit("kiwi://battery", bat);
            }
        }
    });
}

/// Every monitor's place and size: changes when one is plugged, unplugged or rescaled.
fn screens_of(app: &AppHandle) -> Vec<(i32, i32, u32, u32)> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
        .collect()
}

fn fullscreen(app: &AppHandle) {
    let busy = win::fullscreen_busy();
    let Some(main) = crate::main_window(app) else { return };
    if busy && !QUIET.load(Ordering::Relaxed) {
        if !main.is_visible().unwrap_or(false) {
            return; // already out of sight: nothing to bring back later
        }
        QUIET.store(true, Ordering::Relaxed);
        let _ = main.hide();
        crate::island::place(app);
        let _ = app.emit("kiwi://quiet", true);
    } else if !busy && QUIET.swap(false, Ordering::Relaxed) {
        // Hidden on purpose meanwhile (tray, menu)? Then he stays hidden.
        let shown = app.try_state::<crate::AppState>().is_some_and(|s| s.shown.load(Ordering::SeqCst));
        if shown {
            let _ = main.show();
            crate::island::place(app);
        }
        let _ = app.emit("kiwi://quiet", false);
    }
}

#[cfg(windows)]
mod win {
    #[repr(C)]
    struct PowerStatus {
        ac: u8,
        flag: u8,
        percent: u8,
        saver: u8,
        life: u32,
        full: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(s: *mut PowerStatus) -> i32;
    }
    #[link(name = "shell32")]
    extern "system" {
        fn SHQueryUserNotificationState(state: *mut i32) -> i32;
    }

    /// Unplugged (a desktop without a battery reports "online").
    pub fn on_battery() -> bool {
        let mut s = PowerStatus { ac: 1, flag: 0, percent: 0, saver: 0, life: 0, full: 0 };
        unsafe { GetSystemPowerStatus(&mut s) != 0 && s.ac == 0 }
    }

    /// A fullscreen app, a Direct3D game or presentation mode is up.
    pub fn fullscreen_busy() -> bool {
        // QUNS_BUSY = 2, QUNS_RUNNING_D3D_FULL_SCREEN = 3, QUNS_PRESENTATION_MODE = 4.
        let mut st = 0;
        unsafe { SHQueryUserNotificationState(&mut st) == 0 && (2..=4).contains(&st) }
    }
}

#[cfg(not(windows))]
mod win {
    pub fn on_battery() -> bool {
        false
    }
    pub fn fullscreen_busy() -> bool {
        false
    }
}
