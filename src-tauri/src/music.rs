//! What's playing (Spotify, the Media Player, a music site in the browser...)
//! through the Windows media controls: the island shows it with the album
//! art and controls, and Kiwi has a little dance when a new song starts.
//! Only songs count: lecture videos and podcasts don't.
//!
//! Lecture pause (Settings): when a video starts playing while music plays,
//! the music pauses; a few seconds after the video stops, it plays again.

use serde::Serialize;
use std::{
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Serialize)]
pub struct Song {
    pub title: String,
    pub artist: String,
}

/// Everything the island needs about the song playing (or paused) now.
#[derive(Clone, Serialize, PartialEq, Default)]
pub struct NowPlaying {
    pub key: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Which app plays it ("spotify", "chrome", ...).
    pub app: String,
    pub playing: bool,
    /// Position when sampled, and when that was (UTC ms), so the page can
    /// run the progress bar on its own between polls.
    pub position: i64,
    pub duration: i64,
    pub sampled: i64,
    pub shuffle: Option<bool>,
    /// "none", "track" or "list".
    pub repeat: Option<String>,
    pub can_seek: bool,
    pub can_next: bool,
    pub can_prev: bool,
    /// Album art as a data URL.
    pub art: Option<String>,
}

/// How often to look (a cheap call: no audio is read, just the now-playing info).
const POLL_ACTIVE: Duration = Duration::from_millis(1500);
const POLL_IDLE: Duration = Duration::from_secs(3);

/// Apps whose media is music even when they don't say so.
const MUSIC_APPS: [&str; 10] =
    ["spotify", "music", "zune", "itunes", "deezer", "tidal", "aimp", "foobar", "musicbee", "soundcloud"];

static NOW: Mutex<Option<NowPlaying>> = Mutex::new(None);

/// The song playing or paused now, if any.
pub fn now() -> Option<NowPlaying> {
    NOW.lock().unwrap().clone()
}

pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        // A song already playing when Kiwi starts isn't "starting".
        let mut last_key: Option<String> = None;
        let mut first = true;
        let mut art_tries = 0;
        let mut lecture = Lecture::default();
        loop {
            let pause_on = app
                .try_state::<crate::AppState>()
                .map(|s| s.settings.lock().unwrap().lecture_pause)
                .unwrap_or(false);
            if pause_on || !lecture.paused.is_empty() {
                lecture.step(pause_on);
            }
            let mut np = sample();
            let prev = NOW.lock().unwrap().clone();
            if let Some(n) = np.as_mut() {
                let same = prev.as_ref().is_some_and(|p| p.key == n.key);
                // Art is read once per song (Spotify sends it a moment after the title).
                if same {
                    n.art = prev.as_ref().and_then(|p| p.art.clone());
                } else {
                    art_tries = 0;
                }
                if n.art.is_none() && art_tries < 4 {
                    art_tries += 1;
                    n.art = art(&n.app, &n.key);
                }
                if n.playing && last_key.as_deref() != Some(&n.key) {
                    if !first {
                        let dance = app
                            .try_state::<crate::AppState>()
                            .map(|s| s.settings.lock().unwrap().music_dance)
                            .unwrap_or(false);
                        if dance {
                            let _ = app.emit("kiwi://music", Song { title: n.title.clone(), artist: n.artist.clone() });
                        }
                        let _ = app.emit_to("island", "island://peek", "music");
                    }
                    last_key = Some(n.key.clone());
                }
            }
            first = false;
            if worth_telling(prev.as_ref(), np.as_ref()) {
                let _ = app.emit_to("island", "kiwi://nowplaying", np.clone());
            }
            let active = np.is_some();
            *NOW.lock().unwrap() = np;
            thread::sleep(if active { POLL_ACTIVE } else { POLL_IDLE });
        }
    });
}

/// Music we paused for a video, to play again when it stops.
#[derive(Default)]
struct Lecture {
    on: bool,
    quiet: Option<Instant>,
    paused: Vec<String>,
}

impl Lecture {
    fn step(&mut self, enabled: bool) {
        let (music, video) = scan();
        if enabled && video {
            self.quiet = None;
            if !self.on {
                self.on = true;
                // Only once per video: play the music again yourself and it stays on.
                for id in music {
                    if set_playing(&id, false) {
                        self.paused.push(id);
                    }
                }
            }
        } else if self.on || !self.paused.is_empty() {
            // A short gap (seeking, buffering, the next video) doesn't count.
            let q = *self.quiet.get_or_insert_with(Instant::now);
            if !enabled || q.elapsed() > Duration::from_secs(4) {
                self.on = false;
                self.quiet = None;
                for id in self.paused.drain(..) {
                    set_playing(&id, true);
                }
            }
        }
    }
}

/// Something the page can't work out itself: a new song, play/pause,
/// shuffle/repeat, new art, or a seek (the position jumped).
fn worth_telling(a: Option<&NowPlaying>, b: Option<&NowPlaying>) -> bool {
    match (a, b) {
        (None, None) => false,
        (Some(a), Some(b)) => {
            if a.key != b.key || a.playing != b.playing || a.shuffle != b.shuffle || a.repeat != b.repeat
                || a.art.is_some() != b.art.is_some() || a.duration != b.duration
            {
                return true;
            }
            let expect = a.position + if a.playing { b.sampled - a.sampled } else { 0 };
            (expect - b.position).abs() > 2500
        }
        _ => true,
    }
}

// ---------------------------------------------------------------- Windows

#[cfg(windows)]
mod win {
    use super::*;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Media::{MediaPlaybackAutoRepeatMode as Repeat, MediaPlaybackType};

    fn sessions() -> Option<(Manager, Vec<Session>)> {
        let mgr = Manager::RequestAsync().ok()?.join().ok()?;
        let list = mgr.GetSessions().ok()?.into_iter().collect();
        Some((mgr, list))
    }

    fn app_id(s: &Session) -> String {
        s.SourceAppUserModelId().map(|h| h.to_string().to_lowercase()).unwrap_or_default()
    }

    /// A short name for the app ("spotify.exe" / "Spotify AB.SpotifyMusic_..." -> "spotify").
    fn app_name(id: &str) -> String {
        for k in ["spotify", "chrome", "msedge", "firefox", "opera", "brave", "zune", "itunes", "deezer", "tidal", "music", "vlc", "foobar", "aimp", "musicbee", "soundcloud"] {
            if id.contains(k) {
                return k.into();
            }
        }
        id.split(['\\', '!', '.']).next().unwrap_or("").to_string()
    }

    struct Found {
        s: Session,
        np: NowPlaying,
    }

    fn read(s: &Session) -> Option<Found> {
        let info = s.GetPlaybackInfo().ok()?;
        let status = info.PlaybackStatus().ok()?;
        if !matches!(status, Status::Playing | Status::Paused) {
            return None;
        }
        let props = s.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
        let title = props.Title().map(|h| h.to_string()).unwrap_or_default();
        if title.trim().is_empty() {
            return None;
        }
        let artist = props.Artist().map(|h| h.to_string()).unwrap_or_default();
        let album = props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();
        let id = app_id(s);
        let kind = info.PlaybackType().ok().and_then(|r| r.Value().ok());
        let music = kind == Some(MediaPlaybackType::Music)
            || MUSIC_APPS.iter().any(|a| id.contains(a))
            || (!album.trim().is_empty() && !artist.trim().is_empty());
        if !music {
            return None;
        }
        let now = crate::sys::now_ms();
        let (mut position, mut duration, mut sampled) = (0, 0, now);
        if let Ok(t) = s.GetTimelineProperties() {
            let ms = |ts: windows::Foundation::TimeSpan| ts.Duration / 10_000;
            let start = t.StartTime().map(ms).unwrap_or(0);
            let end = t.EndTime().map(ms).unwrap_or(0);
            duration = (end - start).max(0);
            position = (t.Position().map(ms).unwrap_or(0) - start).max(0);
            // When the app last said where it was (FILETIME, 100 ns since 1601).
            if let Ok(d) = t.LastUpdatedTime() {
                let at = (d.UniversalTime - 116_444_736_000_000_000) / 10_000;
                if at > 0 && at <= now && now - at < 6 * 3_600_000 {
                    sampled = at;
                }
            }
        }
        let playing = status == Status::Playing;
        // Where it is now, so every sample is comparable.
        if playing && sampled < now {
            position += now - sampled;
        }
        if duration > 0 {
            position = position.min(duration);
        }
        let c = info.Controls().ok();
        let flag = |f: &dyn Fn(&windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackControls) -> windows::core::Result<bool>| {
            c.as_ref().and_then(|c| f(c).ok()).unwrap_or(false)
        };
        let shuffle = flag(&|c| c.IsShuffleEnabled())
            .then(|| info.IsShuffleActive().ok().and_then(|r| r.Value().ok()))
            .flatten();
        let repeat = flag(&|c| c.IsRepeatEnabled())
            .then(|| info.AutoRepeatMode().ok().and_then(|r| r.Value().ok()))
            .flatten()
            .map(|r| match r {
                Repeat::Track => "track",
                Repeat::List => "list",
                _ => "none",
            }.to_string());
        Some(Found {
            np: NowPlaying {
                key: format!("{title}|{artist}"),
                title,
                artist,
                album,
                app: app_name(&id),
                playing,
                position,
                duration,
                sampled: now,
                shuffle,
                repeat,
                can_seek: flag(&|c| c.IsPlaybackPositionEnabled()) && duration > 0,
                can_next: flag(&|c| c.IsNextEnabled()),
                can_prev: flag(&|c| c.IsPreviousEnabled()),
                art: None,
            },
            s: s.clone(),
        })
    }

    /// The song to show: one that's playing, else the system's current one if paused.
    fn pick() -> Option<Found> {
        let (mgr, list) = sessions()?;
        let found: Vec<Found> = list.iter().filter_map(read).collect();
        if let Some(i) = found.iter().position(|f| f.np.playing) {
            return found.into_iter().nth(i);
        }
        let current = mgr.GetCurrentSession().ok().map(|s| app_id(&s));
        let i = found.iter().position(|f| Some(app_id(&f.s)) == current).unwrap_or(0);
        found.into_iter().nth(i)
    }

    /// (app ids playing music, whether a video or lecture is playing).
    pub fn scan() -> (Vec<String>, bool) {
        let Some((_, list)) = sessions() else { return (Vec::new(), false) };
        let (mut music, mut video) = (Vec::new(), false);
        for s in &list {
            let Ok(info) = s.GetPlaybackInfo() else { continue };
            if info.PlaybackStatus().ok() != Some(Status::Playing) {
                continue;
            }
            let id = app_id(s);
            let kind = info.PlaybackType().ok().and_then(|r| r.Value().ok());
            let props = s.TryGetMediaPropertiesAsync().ok().and_then(|p| p.join().ok());
            let get = |f: &dyn Fn(&windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties) -> windows::core::Result<windows::core::HSTRING>| {
                props.as_ref().and_then(|p| f(p).ok()).map(|h| h.to_string()).unwrap_or_default()
            };
            let (title, artist, album) = (get(&|p| p.Title()), get(&|p| p.Artist()), get(&|p| p.AlbumTitle()));
            let is_music = kind == Some(MediaPlaybackType::Music)
                || MUSIC_APPS.iter().any(|a| id.contains(a))
                || (!album.trim().is_empty() && !artist.trim().is_empty());
            if is_music {
                music.push(id);
            } else if kind == Some(MediaPlaybackType::Video) || !title.trim().is_empty() {
                video = true;
            }
        }
        (music, video)
    }

    /// Plays or pauses one app's session. True if it did.
    pub fn set_playing(id: &str, play: bool) -> bool {
        let Some((_, list)) = sessions() else { return false };
        let Some(s) = list.into_iter().find(|s| app_id(s) == id) else { return false };
        let r = if play { s.TryPlayAsync() } else { s.TryPauseAsync() };
        r.and_then(|a| a.join()).unwrap_or(false)
    }

    pub fn sample() -> Option<NowPlaying> {
        pick().map(|f| f.np)
    }

    /// The session showing `key` (or the one we'd show).
    fn session_for(app: &str) -> Option<Session> {
        let f = pick()?;
        if f.np.app == app || app.is_empty() {
            return Some(f.s);
        }
        let (_, list) = sessions()?;
        list.into_iter().find(|s| app_name(&app_id(s)) == app).or(Some(f.s))
    }

    pub fn art(app: &str, key: &str) -> Option<String> {
        use base64::Engine;
        use windows::Storage::Streams::DataReader;
        let s = session_for(app)?;
        let props = s.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
        let title = props.Title().map(|h| h.to_string()).unwrap_or_default();
        let artist = props.Artist().map(|h| h.to_string()).unwrap_or_default();
        if format!("{title}|{artist}") != key {
            return None;
        }
        let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
        let size = stream.Size().ok()? as u32;
        if size == 0 || size > 8_000_000 {
            return None;
        }
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        let got = reader.LoadAsync(size).ok()?.join().ok()?;
        let mut buf = vec![0u8; got as usize];
        reader.ReadBytes(&mut buf).ok()?;
        let mime = if buf.starts_with(&[0x89, b'P']) { "image/png" } else { "image/jpeg" };
        Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&buf)))
    }

    pub fn control(app: &str, action: &str, value: f64) -> Result<(), String> {
        let s = session_for(app).ok_or("Nothing is playing.")?;
        let ok = match action {
            "toggle" => s.TryTogglePlayPauseAsync().and_then(|a| a.join()),
            "next" => s.TrySkipNextAsync().and_then(|a| a.join()),
            "prev" => s.TrySkipPreviousAsync().and_then(|a| a.join()),
            "seek" => {
                let start = s.GetTimelineProperties().and_then(|t| t.StartTime()).map(|t| t.Duration).unwrap_or(0);
                s.TryChangePlaybackPositionAsync(start + (value.max(0.0) * 10_000.0) as i64).and_then(|a| a.join())
            }
            "shuffle" => s.TryChangeShuffleActiveAsync(value > 0.5).and_then(|a| a.join()),
            "repeat" => {
                let mode = match value as i32 {
                    1 => Repeat::Track,
                    2 => Repeat::List,
                    _ => Repeat::None,
                };
                s.TryChangeAutoRepeatModeAsync(mode).and_then(|a| a.join())
            }
            _ => return Err(format!("Unknown action {action}")),
        };
        match ok {
            Ok(true) => Ok(()),
            Ok(false) => Err("The app said no.".into()),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[cfg(windows)]
use win::{art, control, sample, scan, set_playing};

#[cfg(not(windows))]
fn sample() -> Option<NowPlaying> {
    None
}
#[cfg(not(windows))]
fn scan() -> (Vec<String>, bool) {
    (Vec::new(), false)
}
#[cfg(not(windows))]
fn set_playing(_: &str, _: bool) -> bool {
    false
}
#[cfg(not(windows))]
fn art(_: &str, _: &str) -> Option<String> {
    None
}
#[cfg(not(windows))]
fn control(_: &str, _: &str, _: f64) -> Result<(), String> {
    Err("Not on this system.".into())
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub fn music_now() -> Option<NowPlaying> {
    now()
}

/// Play/pause, next, prev, seek (ms), shuffle (1/0), repeat (0 none, 1 track, 2 list).
/// Runs off the UI thread (the media calls wait on the player app).
#[tauri::command]
pub async fn music_control(app: AppHandle, action: String, value: Option<f64>) -> Result<(), String> {
    let which = now().map(|n| n.app).unwrap_or_default();
    let r = tauri::async_runtime::spawn_blocking(move || control(&which, &action, value.unwrap_or(0.0)))
        .await
        .map_err(|e| e.to_string())?;
    // Tell the page soon, not at the next poll.
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(350));
        if let Some(mut n) = sample() {
            n.art = now().filter(|p| p.key == n.key).and_then(|p| p.art);
            *NOW.lock().unwrap() = Some(n.clone());
            let _ = handle.emit_to("island", "kiwi://nowplaying", Some(n));
        }
    });
    r
}

/// Brings the player app forward (Spotify etc.); browsers are left alone.
#[tauri::command]
pub fn music_open_app() -> Result<(), String> {
    let app = now().map(|n| n.app).unwrap_or_default();
    let target = match app.as_str() {
        "spotify" => "spotify:",
        "zune" | "music" => "mswindowsmusic:",
        _ => return Err("That one plays in a browser tab.".into()),
    };
    crate::sys::shell_open(target).then_some(()).ok_or_else(|| "Couldn't open it.".into())
}
