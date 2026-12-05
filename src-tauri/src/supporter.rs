//! Supporter codes: someone donates, gets a code (made with
//! `scripts/supporter-code.mjs`), pastes it into Settings, and their reward
//! unlocks: 1 the thank-you flower, 2 silver Kiwi, 3 golden Kiwi.
//!
//! The code carries its own proof (an Ed25519 signature), checked here offline
//! against the public key below, and it's bound to the donor's email (a hash
//! of it is inside what's signed): it only works with that email, which
//! Settings shows (masked). No account or server: email + code work after a
//! reinstall or on another computer. Both are kept in the config folder.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{
    digest::{digest, SHA256},
    signature::{UnparsedPublicKey, ED25519},
};
use std::fs;
use tauri::{AppHandle, Manager};

/// Public half of ~/.kiwi-release/supporter.key.
const PUBLIC: [u8; 32] = [
    0x9f, 0x94, 0xcf, 0x18, 0x4e, 0x19, 0x40, 0xe5, 0xf8, 0xb5, 0xf8, 0xe7, 0x8b, 0x31, 0xa8, 0xea, 0xbc, 0x27, 0xbf, 0x9a, 0x2a, 0xa2, 0x9f, 0x00, 0xff, 0xf8, 0xa3, 0xe0, 0xfa, 0x4d, 0x27, 0x7e,
];

/// The tier a code unlocks for this email (1..=3), or None if it isn't a real one.
fn tier_of(email: &str, code: &str) -> Option<u8> {
    let body = code.trim().strip_prefix("KIWI-").unwrap_or(code.trim());
    let bytes = URL_SAFE_NO_PAD.decode(body.chars().filter(|c| !c.is_whitespace()).collect::<String>()).ok()?;
    if bytes.len() != 12 + 64 || bytes[0] != 2 || !(1..=3).contains(&bytes[1]) {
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
pub struct Supporter {
    tier: u8,
    email: String,
}

/// The saved supporter (tier 0 if none) and their masked email.
#[tauri::command]
pub fn supporter_tier(app: AppHandle) -> Supporter {
    match saved(&app).and_then(|(e, c)| Some((tier_of(&e, &c)?, e))) {
        Some((tier, e)) => Supporter { tier, email: masked(&e) },
        None => Supporter { tier: 0, email: String::new() },
    }
}

/// Checks and saves an email + code. Keeps the better one if a lower code comes later.
#[tauri::command]
pub fn supporter_redeem(app: AppHandle, email: String, code: String) -> Result<Supporter, String> {
    let tier = tier_of(&email, &code).ok_or("That code doesn't match this email. Use the email you donated with, and copy the whole code (it starts with KIWI-).")?;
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
    #[test]
    fn rejects_junk() {
        assert_eq!(super::tier_of("a@b.c", "KIWI-abc"), None);
        assert_eq!(super::tier_of("a@b.c", ""), None);
    }

    /// `KIWI_CODE=<code for a@b.c from the script> cargo test supporter` (skipped without one).
    #[test]
    fn accepts_a_real_code() {
        let Ok(code) = std::env::var("KIWI_CODE") else { return };
        let tier = super::tier_of(" A@b.c", &code).expect("valid");
        assert!((1..=3).contains(&tier));
        assert_eq!(super::tier_of("x@b.c", &code), None, "other email");
        let mut bad = code.clone().into_bytes();
        let i = bad.len() - 3;
        bad[i] = if bad[i] == b'A' { b'B' } else { b'A' };
        assert_eq!(super::tier_of("a@b.c", &String::from_utf8(bad).unwrap()), None);
    }
}
