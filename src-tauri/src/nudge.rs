//! Distraction nudge: during a Pomodoro focus sprint, a look at the window
//! you're in every few seconds. On Steam, Discord, Reddit and friends Kiwi
//! flies over, flashes "!" and stares at you until you switch back.
//! Only the window's app name and title are read; nothing is kept.

use std::{thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager};

const POLL: Duration = Duration::from_secs(3);

fn distracted(words: &[String]) -> bool {
    let exe = crate::sys::foreground_exe();
    if exe.is_empty() || exe.starts_with("kiwi") {
        return false;
    }
    let title = crate::sys::foreground_title().to_lowercase();
    words.iter().any(|w| {
        exe.contains(w.as_str())
            || title.match_indices(w.as_str()).any(|(i, _)| {
                // Whole words only, so "Steam tables.pdf" is still studying... mostly.
                let b = title.as_bytes();
                let before = i == 0 || !b[i - 1].is_ascii_alphanumeric();
                let after = b.get(i + w.len()).is_none_or(|c| !c.is_ascii_alphanumeric());
                before && after && !(w == "steam" && title.contains(".pdf"))
            })
    })
}

pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        let mut staring = false;
        loop {
            thread::sleep(POLL);
            let (on, words) = match app.try_state::<crate::AppState>() {
                Some(s) => {
                    let st = s.settings.lock().unwrap();
                    (st.distraction_nudge && st.shown, st.distractions.clone())
                }
                None => continue,
            };
            let now = on && crate::focus::in_focus() && distracted(&words);
            if now && !staring {
                if let Some((x, y, w, h)) = crate::sys::foreground_rect() {
                    let _ = app.emit_to("main", "kiwi://perch", crate::Perch { x, y, w, h, why: "stare" });
                    staring = true;
                }
            } else if !now && staring {
                let _ = app.emit_to("main", "kiwi://perch-off", "stare");
                staring = false;
            }
        }
    });
}
