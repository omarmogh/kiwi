//! Supporter codes: someone donates, gets a code (made with
//! `scripts/supporter-code.mjs`), pastes it into Settings, and their reward
//! unlocks: 1 the thank-you flower, 2 silver Kiwiti, 3 golden Kiwiti.
//!
//! The code carries its own proof (an Ed25519 signature), checked here offline
//! against the public key below, and it's bound to the donor's email (a hash
//! of it is inside what's signed): it only works with that email, which
//! Settings shows (masked). No account or server: email + code work after a
//! reinstall or on another computer. Both are kept in the config folder.
//!
//! One computer at a time: when online, Kiwiti asks the seat service
//! (server/supporter, a free Cloudflare Worker) whether this computer holds
//! the code's seat. A seat can move to a new computer once every 30 days (a
//! new or lost PC); the computer it left loses the code at its next check.
//! Only the code and a hash of this computer's id are sent. Offline, the code
//! keeps working until the next time it can check.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{
    digest::{digest, SHA256},
    signature::{UnparsedPublicKey, ED25519},
};
use std::{
    fs,
    sync::Mutex,
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

/// The supporter service (server/supporter): seats, and codes from Ko-fi.
const SERVICE: &str = "https://kiwi-supporter.kiwi-pet.workers.dev";
/// How often a held seat is re-checked while Kiwiti runs.
const RECHECK: Duration = Duration::from_secs(6 * 3600);

/// Set when this computer's seat was taken: days until it can move back.
static LOST: Mutex<Option<u32>> = Mutex::new(None);

/// Public half of ~/.kiwi-release/supporter.key.
const PUBLIC: [u8; 32] = [
    0x9f, 0x94, 0xcf, 0x18, 0x4e, 0x19, 0x40, 0xe5, 0xf8, 0xb5, 0xf8, 0xe7, 0x8b, 0x31, 0xa8, 0xea, 0xbc, 0x27, 0xbf, 0x9a, 0x2a, 0xa2, 0x9f, 0x00, 0xff, 0xf8, 0xa3, 0xe0, 0xfa, 0x4d, 0x27, 0x7e,
];

/// The tier a code unlocks for this email (1..=3), or None if it isn't a real one.
fn tier_of(email: &str, code: &str) -> Option<u8> {
    let c = code.trim();
    let body = c.strip_prefix("KIWITI-").or_else(|| c.strip_prefix("KIWI-")).unwrap_or(c);
    let bytes = URL_SAFE_NO_PAD.decode(body.chars().filter(|c| !c.is_whitespace()).collect::<String>()).ok()?;
    if bytes.len() != 12 + 64 || bytes[0] != 2 || !(1..=4).contains(&bytes[1]) {
        return None;
    }
    let mail = digest(&SHA256, email.trim().to_lowercase().as_bytes());
    if bytes[4..12] != mail.as_ref()[..8] {
        return None;
    }
    let (payload, sig) = bytes.split_at(12);
    UnparsedPublicKey::new(&ED25519, PUBLIC).verify(payload, sig).ok()?;
    Some(bytes[1])
}

fn file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("supporter.txt"))
}

/// Saved as "email\ncode".
fn saved(app: &AppHandle) -> Option<(String, String)> {
    let t = fs::read_to_string(file(app)?).ok()?;
    let (e, c) = t.split_once('\n')?;
    Some((e.trim().to_string(), c.trim().to_string()))
}

/// "o•••@gmail.com"
fn masked(email: &str) -> String {
    match email.split_once('@') {
        Some((name, host)) => format!("{}\u{2022}\u{2022}\u{2022}@{host}", name.chars().next().unwrap_or('?')),
        None => String::new(),
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Supporter {
    tier: u8,
    email: String,
    /// The full code, to copy for a new computer.
    code: String,
    /// The code moved to another computer: days until it can come back here.
    lost_days: Option<u32>,
}

enum Seat {
    Mine,
    Taken(u32),
    /// Refunded: the code no longer works anywhere.
    Revoked,
    /// Offline, or the service is down: keep going, check later.
    Unknown,
}

/// This computer, as a hash (Windows' install id, else one made up once and kept).
fn device(app: &AppHandle) -> String {
    let raw = machine_guid().or_else(|| {
        let f = app.path().app_config_dir().ok()?.join("device.txt");
        fs::read_to_string(&f).ok().or_else(|| {
            let id = format!("{:x}{:x}", SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_nanos(), std::process::id());
            fs::write(&f, &id).ok()?;
            Some(id)
        })
    });
    let d = digest(&SHA256, format!("kiwi-seat:{}", raw.unwrap_or_default()).as_bytes());
    d.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

fn seat(app: &AppHandle, code: &str) -> Seat {
    let Some(v) = ask("check", serde_json::json!({ "code": code.trim(), "device": device(app) })) else { return Seat::Unknown };
    match v["ok"].as_bool() {
        Some(true) => Seat::Mine,
        Some(false) if v["revoked"].as_bool() == Some(true) => Seat::Revoked,
        Some(false) => {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0);
            Seat::Taken(((v["until"].as_f64().unwrap_or(now) - now) / 86_400_000.0).ceil().max(1.0) as u32)
        }
        None => Seat::Unknown,
    }
}

fn ask(path: &str, body: serde_json::Value) -> Option<serde_json::Value> {
    let res = ureq::AgentBuilder::new().timeout(Duration::from_secs(8)).build().post(&format!("{SERVICE}/{path}")).send_json(body);
    res.ok().and_then(|r| r.into_json().ok())
}

/// This computer's Kiwiti ID (XXXX-XXXX): donors put it in their Ko-fi message so
/// their code finds its way here. Same sum as the service's kiwiId().
fn kiwi_id(device: &str) -> String {
    const ABC: &[u8] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    let d = digest(&SHA256, format!("kiwi-id:{device}").as_bytes());
    let n = d.as_ref()[..5].iter().fold(0u64, |n, b| n << 8 | *b as u64);
    let s: String = (0..8).rev().map(|i| ABC[(n >> (i * 5) & 31) as usize] as char).collect();
    format!("{}-{}", &s[..4], &s[4..])
}

/// A code waiting from a Ko-fi donation, saved if it beats what's here. Some(new tier) when it does.
fn pick_up(app: &AppHandle) -> Option<u8> {
    let v = ask("claim", serde_json::json!({ "device": device(app) }))?;
    // The service hands out the IDs (never the same one twice); keep ours.
    if let (Some(id), Some(f)) = (v["id"].as_str().filter(|i| i.len() == 8), id_file(app)) {
        let _ = fs::write(f, format!("{}-{}", &id[..4], &id[4..]));
    }
    let (code, email) = (v["code"].as_str()?, v["email"].as_str()?);
    let before = supporter_tier(app.clone()).tier;
    let after = supporter_redeem(app.clone(), email.into(), code.into()).ok()?.tier;
    (after > before).then_some(after)
}

/// Re-checks the seat now and then; if another computer has it, the code leaves
/// this one. Also picks up a code from a Ko-fi donation.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(30));
        loop {
            if let Some(t) = pick_up(&app) {
                let _ = app.emit("kiwi://thanks", t);
            }
            if let Some((_, code)) = saved(&app) {
                let lost = match seat(&app, &code) {
                    Seat::Taken(days) => Some(Some(days)),
                    Seat::Revoked => Some(None),
                    _ => None,
                };
                if let Some(days) = lost {
                    if let Some(f) = file(&app) {
                        let _ = fs::remove_file(f);
                    }
                    *LOST.lock().unwrap() = days;
                    let _ = app.emit("kiwi://supporter", 0u8);
                }
            }
            thread::sleep(RECHECK);
        }
    });
}

#[cfg(windows)]
fn machine_guid() -> Option<String> {
    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(key: isize, sub: *const u16, val: *const u16, flags: u32, ty: *mut u32, data: *mut u16, len: *mut u32) -> i32;
    }
    const HKLM: isize = 0x8000_0002_u32 as i32 as isize;
    // RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY
    const FLAGS: u32 = 0x0000_0002 | 0x0001_0000;
    let w = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let mut buf = [0u16; 128];
    let mut len = (buf.len() * 2) as u32;
    let ok = unsafe { RegGetValueW(HKLM, w(r"SOFTWARE\Microsoft\Cryptography").as_ptr(), w("MachineGuid").as_ptr(), FLAGS, std::ptr::null_mut(), buf.as_mut_ptr(), &mut len) } == 0;
    let n = (len as usize / 2).saturating_sub(1);
    (ok && n > 0).then(|| String::from_utf16_lossy(&buf[..n]))
}

#[cfg(not(windows))]
fn machine_guid() -> Option<String> {
    None
}

/// The saved supporter (tier 0 if none) and their masked email.
#[tauri::command]
pub fn supporter_tier(app: AppHandle) -> Supporter {
    let lost_days = *LOST.lock().unwrap();
    match saved(&app).and_then(|(e, c)| Some((tier_of(&e, &c)?, e, c))) {
        Some((tier, e, code)) => Supporter { tier, email: masked(&e), code, lost_days: None },
        None => Supporter { tier: 0, email: String::new(), code: String::new(), lost_days },
    }
}

/// This computer's Kiwiti ID, for the Ko-fi message.
#[tauri::command]
pub fn supporter_id(app: AppHandle) -> String {
    id_file(&app).and_then(|f| fs::read_to_string(f).ok()).filter(|s| s.len() == 9).unwrap_or_else(|| kiwi_id(&device(&app)))
}

fn id_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("kiwi-id.txt"))
}

/// Looks for a code from a Ko-fi donation now (Settings polls while open).
#[tauri::command(async)]
pub fn supporter_claim(app: AppHandle) -> Supporter {
    let _ = pick_up(&app);
    supporter_tier(app)
}

/// Checks and saves an email + code. Keeps the better one if a lower code comes later.
#[tauri::command(async)]
pub fn supporter_redeem(app: AppHandle, email: String, code: String) -> Result<Supporter, String> {
    let tier = tier_of(&email, &code).ok_or("That code doesn't match this email. Use the email you donated with, and copy the whole code (it starts with KIWI-).")?;
    let seat = seat(&app, &code);
    if let Seat::Revoked = seat {
        return Err("This code was refunded, so it no longer works.".into());
    }
    if let Seat::Taken(days) = seat {
        return Err(format!(
            "This code is in use on another computer. Each code works on one computer at a time; it can move here in {days} day{}.",
            if days == 1 { "" } else { "s" }
        ));
    }
    *LOST.lock().unwrap() = None;
    if tier >= supporter_tier(app.clone()).tier {
        let f = file(&app).ok_or("No config folder")?;
        if let Some(d) = f.parent() {
            let _ = fs::create_dir_all(d);
        }
        fs::write(f, format!("{}\n{}", email.trim().to_lowercase(), code.trim())).map_err(|e| e.to_string())?;
    }
    Ok(supporter_tier(app))
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn reads_machine_id() {
        assert!(super::machine_guid().is_some_and(|g| g.len() >= 32));
    }

    #[test]
    fn kiwi_id_matches_service() {
        // Same as server/supporter kiwiId() for a device of 64 "a"s.
        assert_eq!(super::kiwi_id(&"a".repeat(64)), "GF4V-WJYP");
    }

    #[test]
    fn rejects_junk() {
        assert_eq!(super::tier_of("a@b.c", "KIWI-abc"), None);
        assert_eq!(super::tier_of("a@b.c", ""), None);
    }

    /// `KIWI_CODE=<code for a@b.c from the script> cargo test supporter` (skipped without one).
    #[test]
    fn accepts_a_real_code() {
        let Ok(code) = std::env::var("KIWI_CODE") else { return };
        let email = std::env::var("KIWI_EMAIL").unwrap_or("a@b.c".into());
        let tier = super::tier_of(&format!(" {} ", email.to_uppercase()), &code).expect("valid");
        assert!((1..=4).contains(&tier));
        assert_eq!(super::tier_of("x@b.c", &code), None, "other email");
        let mut bad = code.clone().into_bytes();
        let i = bad.len() - 3;
        bad[i] = if bad[i] == b'A' { b'B' } else { b'A' };
        assert_eq!(super::tier_of(&email, &String::from_utf8(bad).unwrap()), None);
    }
}
