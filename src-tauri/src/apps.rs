//! Start menu apps: (display name, AppUserModelID), loaded once at startup.
//! Plain utility shared by Spotlight and the agent; no AI here.

use serde_json::Value;
use std::{sync::Mutex, thread};

static APPS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

pub fn init() {
    thread::spawn(|| {
        let apps = load();
        eprintln!("apps: {} start menu apps", apps.len());
        *APPS.lock().unwrap() = apps;
    });
}

/// A copy of the list (empty until it's loaded, a second or two after start).
pub fn list() -> Vec<(String, String)> {
    APPS.lock().unwrap().clone()
}

/// What `shell_open` takes to launch an app.
pub fn target(aumid: &str) -> String {
    format!("shell:AppsFolder\\{aumid}")
}

fn load() -> Vec<(String, String)> {
    let mut cmd = std::process::Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let Ok(out) = cmd.output() else { return Vec::new() };
    let v: Value = serde_json::from_slice(&out.stdout).unwrap_or(Value::Null);
    let list = match v {
        Value::Array(a) => a,
        o @ Value::Object(_) => vec![o],
        _ => Vec::new(),
    };
    list.iter()
        .filter_map(|a| Some((a["Name"].as_str()?.to_string(), a["AppID"].as_str()?.to_string())))
        .collect()
}
