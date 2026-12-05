//! Small Windows calls Kiwiti's agent uses: open things, close app windows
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

pub use imp::{assoc_exe, ctrl_down, cursor, file_drag, foreground_exe, foreground_rect, foreground_title, idle_ms, mouse_down, shell_open};
#[cfg(windows)]
pub use imp::exe_name;

#[cfg(windows)]
mod imp {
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
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTimeZoneInformation(tz: *mut TimeZoneInformation) -> u32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn QueryFullProcessImageNameW(h: *mut c_void, flags: u32, buf: *mut u16, size: *mut u32) -> i32;
        fn CloseHandle(h: *mut c_void) -> i32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetWindowTextW(h: isize, buf: *mut u16, n: i32) -> i32;
        fn GetWindowThreadProcessId(h: isize, pid: *mut u32) -> u32;
        fn GetLastInputInfo(info: *mut LastInput) -> i32;
        fn GetCursorPos(p: *mut [i32; 2]) -> i32;
        fn GetForegroundWindow() -> isize;
        fn GetAsyncKeyState(vk: i32) -> i16;
        fn GetWindowRect(h: isize, r: *mut [i32; 4]) -> i32;
        fn IsIconic(h: isize) -> i32;
        fn GetCursorInfo(info: *mut CursorInfo) -> i32;
        fn LoadCursorW(inst: isize, name: usize) -> isize;
    }
    #[repr(C)]
    struct CursorInfo {
        size: u32,
        flags: u32,
        cursor: isize,
        pos: [i32; 2],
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

    /// A drag-and-drop (a file from Explorer, say) is under way, not a text
    /// selection or a window move: drag-and-drop shows its own copy/move/no-drop
    /// cursors, while selecting text shows the I-beam and moving windows the
    /// arrow or a resize cursor (all standard system cursors).
    pub fn file_drag() -> bool {
        let mut ci = CursorInfo { size: std::mem::size_of::<CursorInfo>() as u32, flags: 0, cursor: 0, pos: [0; 2] };
        if unsafe { GetCursorInfo(&mut ci) } == 0 || ci.flags & 1 == 0 || ci.cursor == 0 {
            return false;
        }
        // Arrow, I-beam, wait, cross, up arrow, the four resizes, size-all, no, hand, app-starting, help, pen.
        const STANDARD: [usize; 16] = [32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651, 32631, 32640];
        !STANDARD.iter().any(|&id| unsafe { LoadCursorW(0, id) } == ci.cursor)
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

    fn text(f: impl Fn(*mut u16, i32) -> i32) -> String {
        let mut buf = [0u16; 512];
        let n = f(buf.as_mut_ptr(), buf.len() as i32);
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    pub fn exe_name(pid: u32) -> String {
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
}

#[cfg(not(windows))]
mod imp {
    pub fn utc_offset_min() -> i64 {
        0
    }
    pub fn shell_open(_: &str) -> bool {
        false
    }
    pub fn assoc_exe(_: &str) -> Option<String> {
        None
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
    pub fn file_drag() -> bool {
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

}
