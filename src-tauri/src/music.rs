//! Notices when a new song starts (Spotify, the Media Player, a music site in
//! the browser...) through the Windows media controls, so Kiwi can have a
//! little dance. Only songs count: lecture videos and podcasts don't.

use serde::Serialize;
use std::{thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Serialize)]
pub struct Song {
    pub title: String,
    pub artist: String,
}

/// How often to look (a cheap call: no audio is read, just the now-playing info).
const POLL: Duration = Duration::from_secs(3);

/// Apps whose media is music even when they don't say so.
const MUSIC_APPS: [&str; 10] =
    ["spotify", "music", "zune", "itunes", "deezer", "tidal", "aimp", "foobar", "musicbee", "soundcloud"];

pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        // A song already playing when Kiwi starts isn't "starting".
        let mut last: Option<String> = playing().map(|(k, _)| k);
        let mut was_playing = last.is_some();
        loop {
            thread::sleep(POLL);
            let on = app
                .try_state::<crate::AppState>()
                .map(|s| s.settings.lock().unwrap().music_dance)
                .unwrap_or(false);
            if !on {
                continue;
            }
            match playing() {
                Some((key, song)) => {
                    // A new song, or the same one started again after a pause.
                    if last.as_deref() != Some(&key) || !was_playing {
                        if last.as_deref() != Some(&key) {
                            let _ = app.emit("kiwi://music", song);
                        }
                        last = Some(key);
                    }
                    was_playing = true;
                }
                None => was_playing = false,
            }
        }
    });
}

/// (title|artist key, song) of the music playing now, if any.
#[cfg(windows)]
fn playing() -> Option<(String, Song)> {
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Media::MediaPlaybackType;

    let mgr = Manager::RequestAsync().ok()?.join().ok()?;
    let sessions = mgr.GetSessions().ok()?;
    for s in sessions {
        let Ok(info) = s.GetPlaybackInfo() else { continue };
        if info.PlaybackStatus().ok() != Some(Status::Playing) {
            continue;
        }
        let Ok(props) = s.TryGetMediaPropertiesAsync().and_then(|a| a.join()) else { continue };
        let title = props.Title().map(|h| h.to_string()).unwrap_or_default();
        if title.trim().is_empty() {
            continue;
        }
        let artist = props.Artist().map(|h| h.to_string()).unwrap_or_default();
        let album = props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();
        let app_id = s.SourceAppUserModelId().map(|h| h.to_string().to_lowercase()).unwrap_or_default();
        let kind = info.PlaybackType().ok().and_then(|r| r.Value().ok());
        let music = kind == Some(MediaPlaybackType::Music)
            || MUSIC_APPS.iter().any(|a| app_id.contains(a))
            || (!album.trim().is_empty() && !artist.trim().is_empty());
        if music {
            return Some((format!("{title}|{artist}"), Song { title, artist }));
        }
    }
    None
}

#[cfg(not(windows))]
fn playing() -> Option<(String, Song)> {
    None
}
