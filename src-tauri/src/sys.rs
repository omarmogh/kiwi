//! Small Windows calls Kiwi's agent uses: open things, close app windows
//! politely, media and volume keys, battery, lock, local time. Plain user32 /
//! kernel32 / shell32 calls, nothing that needs admin rights.

use std::time::{SystemTime, UNIX_EPOCH};

/// Milliseconds since 1970 (UTC).
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Minutes to add to UTC for local time (e.g. +180 in Jordan).
pub fn utc_offset_min() -> i64 {
    imp::utc_offset_min()
}

/// Local calendar time for a UTC instant: (year, month, day, hour, minute, weekday 0 = Sunday).
pub fn local_parts(ms: i64) -> (i64, u32, u32, u32, u32, u32) {
    let secs = ms.div_euclid(1000) + utc_offset_min() * 60;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    let wd = (days + 4).rem_euclid(7) as u32; // 1970-01-01 was a Thursday
    (y, m, d, (rem / 3600) as u32, ((rem % 3600) / 60) as u32, wd)
}

/// UTC milliseconds for a local date and time.
pub fn local_to_ms(y: i64, m: u32, d: u32, hh: u32, mm: u32) -> i64 {
    let days = days_from_civil(y, m, d);
    (days * 86400 + hh as i64 * 3600 + mm as i64 * 60 - utc_offset_min() * 60) * 1000
}

const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/// "Friday 2026-11-27 16:05".
pub fn describe_now() -> String {
    let (y, m, d, hh, mm, wd) = local_parts(now_ms());
    format!("{} {y}-{m:02}-{d:02} {hh:02}:{mm:02}", DAYS[wd as usize])
}

/// "16:05" today, "tomorrow 09:00", "Mon 1 Dec 09:00".
pub fn describe_when(ms: i64) -> String {
    let (y, m, d, hh, mm, wd) = local_parts(ms);
    let (ty, tm, td, ..) = local_parts(now_ms());
    let today = days_from_civil(ty, tm, td);
    let that = days_from_civil(y, m, d);
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    match that - today {
        0 => format!("{hh:02}:{mm:02}"),
        1 => format!("tomorrow {hh:02}:{mm:02}"),
        _ => format!("{} {d} {} {hh:02}:{mm:02}", &DAYS[wd as usize][..3], MONTHS[(m - 1) as usize]),
    }
}

/// "10 minutes", "1 hour 30 minutes", "45 seconds".
pub fn describe_secs(secs: i64) -> String {
    let (h, m, s) = (secs / 3600, (secs % 3600) / 60, secs % 60);
    let unit = |n: i64, w: &str| format!("{n} {w}{}", if n == 1 { "" } else { "s" });
    let mut parts = Vec::new();
    if h > 0 {
        parts.push(unit(h, "hour"));
    }
    if m > 0 {
        parts.push(unit(m, "minute"));
    }
    if s > 0 && h == 0 {
        parts.push(unit(s, "second"));
    }
    if parts.is_empty() {
        parts.push(unit(0, "second"));
    }
    parts.join(" ")
}

pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

pub use imp::{assoc_exe, battery, close_windows, ctrl_down, mouse_down, cursor, foreground_exe, foreground_rect, foreground_title, idle_ms, key, lock, shell_open, windows_list};

/// Virtual keys for media and volume.
pub mod vk {
    pub const VOLUME_MUTE: u8 = 0xAD;
    pub const VOLUME_DOWN: u8 = 0xAE;
    pub const VOLUME_UP: u8 = 0xAF;
    pub const NEXT: u8 = 0xB0;
    pub const PREV: u8 = 0xB1;
    pub const STOP: u8 = 0xB2;
    pub const PLAY_PAUSE: u8 = 0xB3;
}

/// A visible top-level window: process id, exe name (lowercase, no .exe), title.
#[derive(Clone, Debug)]
pub struct Win {
    pub hwnd: isize,
    #[allow(dead_code)]
    pub pid: u32,
    pub exe: String,
    pub title: String,
}

#[cfg(windows)]
mod imp {
    use super::Win;
    use std::ffi::c_void;

    #[repr(C)]
    struct SystemTime16 {
        w: [u16; 8],
    }
    #[repr(C)]
    struct TimeZoneInformation {
        bias: i32,
        standard_name: [u16; 32],
        standard_date: SystemTime16,
        standard_bias: i32,
        daylight_name: [u16; 32],
        daylight_date: SystemTime16,
        daylight_bias: i32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct PowerStatus {
        ac: u8,
        flag: u8,
        percent: u8,
        saver: u8,
        life: u32,
        full: u32,
    }

    type EnumProc = unsafe extern "system" fn(isize, isize) -> i32;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetTimeZoneInformation(tz: *mut TimeZoneInformation) -> u32;
        fn GetSystemPowerStatus(s: *mut PowerStatus) -> i32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn QueryFullProcessImageNameW(h: *mut c_void, flags: u32, buf: *mut u16, size: *mut u32) -> i32;
        fn CloseHandle(h: *mut c_void) -> i32;
        fn GetCurrentProcessId() -> u32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn keybd_event(vk: u8, scan: u8, flags: u32, extra: usize);
        fn LockWorkStation() -> i32;
        fn EnumWindows(f: EnumProc, l: isize) -> i32;
        fn IsWindowVisible(h: isize) -> i32;
        fn GetWindow(h: isize, cmd: u32) -> isize;
        fn GetWindowTextW(h: isize, buf: *mut u16, n: i32) -> i32;
        fn GetClassNameW(h: isize, buf: *mut u16, n: i32) -> i32;
        fn GetWindowThreadProcessId(h: isize, pid: *mut u32) -> u32;
        fn PostMessageW(h: isize, msg: u32, w: usize, l: isize) -> i32;
        fn GetLastInputInfo(info: *mut LastInput) -> i32;
        fn GetCursorPos(p: *mut [i32; 2]) -> i32;
        fn GetForegroundWindow() -> isize;
        fn GetAsyncKeyState(vk: i32) -> i16;
        fn GetWindowRect(h: isize, r: *mut [i32; 4]) -> i32;
        fn IsIconic(h: isize) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    #[repr(C)]
    struct LastInput {
        size: u32,
        time: u32,
    }

    /// Milliseconds since the last key press or mouse move (any app).
    pub fn idle_ms() -> u64 {
        let mut li = LastInput { size: 8, time: 0 };
        if unsafe { GetLastInputInfo(&mut li) } == 0 {
            return 0;
        }
        unsafe { GetTickCount() }.wrapping_sub(li.time) as u64
    }

    /// Mouse position (screen px).
    pub fn cursor() -> (i32, i32) {
        let mut p = [0i32; 2];
        unsafe { GetCursorPos(&mut p) };
        (p[0], p[1])
    }

    /// Exe name of the window you're working in (lowercase, no .exe).
    pub fn foreground_exe() -> String {
        let h = unsafe { GetForegroundWindow() };
        if h == 0 {
            return String::new();
        }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(h, &mut pid) };
        exe_name(pid)
    }
    /// Title of the window you're working in.
    pub fn foreground_title() -> String {
        let h = unsafe { GetForegroundWindow() };
        if h == 0 {
            return String::new();
        }
        text(|b, n| unsafe { GetWindowTextW(h, b, n) })
    }

    /// Screen rectangle (x, y, w, h) of the window you're working in.
    pub fn foreground_rect() -> Option<(i32, i32, i32, i32)> {
        let h = unsafe { GetForegroundWindow() };
        let mut r = [0i32; 4];
        if h == 0 || unsafe { IsIconic(h) } != 0 || unsafe { GetWindowRect(h, &mut r) } == 0 {
            return None;
        }
        Some((r[0], r[1], r[2] - r[0], r[3] - r[1]))
    }

    /// Either Ctrl key held right now.
    pub fn ctrl_down() -> bool {
        (unsafe { GetAsyncKeyState(0x11) } as u16 & 0x8000) != 0
    }

    /// Left or right mouse button held.
    pub fn mouse_down() -> bool {
        [0x01, 0x02].iter().any(|&k| (unsafe { GetAsyncKeyState(k) } as u16 & 0x8000) != 0)
    }

    #[link(name = "shlwapi")]
    extern "system" {
        fn AssocQueryStringW(flags: u32, what: u32, assoc: *const u16, extra: *const u16, out: *mut u16, len: *mut u32) -> i32;
    }

    /// The program that opens files of this type (".pdf"), if any.
    pub fn assoc_exe(ext: &str) -> Option<String> {
        let e = wide(ext);
        let mut buf = vec![0u16; 1024];
        let mut len = buf.len() as u32;
        // ASSOCSTR_EXECUTABLE = 2
        let hr = unsafe { AssocQueryStringW(0, 2, e.as_ptr(), std::ptr::null(), buf.as_mut_ptr(), &mut len) };
        if hr != 0 {
            return None;
        }
        let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..n])).filter(|s| !s.is_empty())
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            op: *const u16,
            file: *const u16,
            params: *const u16,
            dir: *const u16,
            show: i32,
        ) -> isize;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn utc_offset_min() -> i64 {
        unsafe {
            let mut tz: TimeZoneInformation = std::mem::zeroed();
            let r = GetTimeZoneInformation(&mut tz);
            let extra = if r == 2 { tz.daylight_bias } else { tz.standard_bias };
            -(tz.bias as i64 + if r == 0xFFFF_FFFF { 0 } else { extra as i64 })
        }
    }

    /// Opens a file, folder, URL or shell target with its default handler.
    pub fn shell_open(target: &str) -> bool {
        let op = wide("open");
        let file = wide(target);
        unsafe { ShellExecuteW(0, op.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), 1) > 32 }
    }

    pub fn key(vk: u8, times: u32) {
        for _ in 0..times {
            unsafe {
                keybd_event(vk, 0, 1, 0); // KEYEVENTF_EXTENDEDKEY
                keybd_event(vk, 0, 1 | 2, 0); // ... | KEYEVENTF_KEYUP
            }
        }
    }

    pub fn lock() -> bool {
        unsafe { LockWorkStation() != 0 }
    }

    /// (percent, plugged in), if there is a battery.
    pub fn battery() -> Option<(u8, bool)> {
        let mut s = PowerStatus::default();
        if unsafe { GetSystemPowerStatus(&mut s) } == 0 || s.flag == 128 || s.percent > 100 {
            return None;
        }
        Some((s.percent, s.ac == 1))
    }

    fn text(f: impl Fn(*mut u16, i32) -> i32) -> String {
        let mut buf = [0u16; 512];
        let n = f(buf.as_mut_ptr(), buf.len() as i32);
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn exe_name(pid: u32) -> String {
        unsafe {
            let h = OpenProcess(0x1000, 0, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if h.is_null() {
                return String::new();
            }
            let mut buf = [0u16; 520];
            let mut n = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut n) != 0;
            CloseHandle(h);
            if !ok {
                return String::new();
            }
            let path = String::from_utf16_lossy(&buf[..n as usize]);
            let file = path.rsplit(['\\', '/']).next().unwrap_or("").to_lowercase();
            file.strip_suffix(".exe").unwrap_or(&file).to_string()
        }
    }

    /// Shell parts that must never get a close message.
    const SHELL: [&str; 5] = ["Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Progman", "WorkerW", "Windows.UI.Core.CoreWindow"];

    unsafe extern "system" fn collect(h: isize, l: isize) -> i32 {
        let out = &mut *(l as *mut Vec<isize>);
        if IsWindowVisible(h) != 0 && GetWindow(h, 4) == 0 {
            out.push(h); // visible, no owner: a real app window
        }
        1
    }

    /// Visible app windows (not Kiwi's own, not the taskbar or desktop).
    pub fn windows_list() -> Vec<Win> {
        let mut hs: Vec<isize> = Vec::new();
        unsafe { EnumWindows(collect, &mut hs as *mut Vec<isize> as isize) };
        let me = unsafe { GetCurrentProcessId() };
        let mut out = Vec::new();
        for h in hs {
            let title = text(|b, n| unsafe { GetWindowTextW(h, b, n) });
            let class = text(|b, n| unsafe { GetClassNameW(h, b, n) });
            if title.trim().is_empty() || SHELL.contains(&class.as_str()) {
                continue;
            }
            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(h, &mut pid) };
            if pid == me {
                continue;
            }
            out.push(Win { hwnd: h, pid, exe: exe_name(pid), title });
        }
        out
    }

    /// Asks windows to close, as if you clicked their X: apps still get to
    /// ask about unsaved work.
    pub fn close_windows(ws: &[Win]) -> usize {
        let mut n = 0;
        for w in ws {
            if unsafe { PostMessageW(w.hwnd, 0x0010, 0, 0) } != 0 {
                n += 1; // WM_CLOSE
            }
        }
        n
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Win;
    pub fn utc_offset_min() -> i64 {
        0
    }
    pub fn shell_open(_: &str) -> bool {
        false
    }
    pub fn assoc_exe(_: &str) -> Option<String> {
        None
    }
    pub fn key(_: u8, _: u32) {}
    pub fn lock() -> bool {
        false
    }
    pub fn battery() -> Option<(u8, bool)> {
        None
    }
    pub fn windows_list() -> Vec<Win> {
        Vec::new()
    }
    pub fn close_windows(_: &[Win]) -> usize {
        0
    }
    pub fn idle_ms() -> u64 {
        0
    }
    pub fn cursor() -> (i32, i32) {
        (0, 0)
    }
    pub fn foreground_exe() -> String {
        String::new()
    }
    pub fn foreground_title() -> String {
        String::new()
    }
    pub fn ctrl_down() -> bool {
        false
    }
    pub fn mouse_down() -> bool {
        false
    }
    pub fn foreground_rect() -> Option<(i32, i32, i32, i32)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_round_trip() {
        for (y, m, d) in [(1970, 1, 1), (2000, 2, 29), (2026, 11, 27), (2027, 1, 1)] {
            assert_eq!(civil_from_days(days_from_civil(y, m, d)), (y, m, d));
        }
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        let ms = local_to_ms(2026, 11, 27, 16, 5);
        let (y, m, d, hh, mm, wd) = local_parts(ms);
        assert_eq!((y, m, d, hh, mm, wd), (2026, 11, 27, 16, 5, 5)); // a Friday
    }

    #[test]
    fn durations_read_well() {
        assert_eq!(describe_secs(600), "10 minutes");
        assert_eq!(describe_secs(5400), "1 hour 30 minutes");
        assert_eq!(describe_secs(45), "45 seconds");
    }
}
