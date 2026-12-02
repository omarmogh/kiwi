/**
 * Exam countdown maths, shared by the toolbox and the phone.
 * An exam has a date and, optionally, a start time ("HH:MM").
 * Without a time it counts as the whole day, so it rolls over at midnight;
 * with one it rolls over to the next exam the moment it starts.
 */
export type Exam = { id: string; name: string; date: string; time?: string; topics?: string };

const DAY = 86_400_000;

/** When the exam starts (midnight if it has no time). */
export function examStart(e: Exam): number {
  return new Date(`${e.date}T${e.time || "00:00"}`).getTime();
}

/** When the countdown should move on to the next exam. */
export function examOver(e: Exam): number {
  return e.time ? examStart(e) : examStart(e) + DAY;
}

/** Whole calendar days until the exam's date (0 = today). */
export function examDays(e: Exam, now = Date.now()): number {
  const t = new Date(now);
  const today = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const [y, m, d] = e.date.split("-").map(Number);
  return Math.round((new Date(y, m - 1, d).getTime() - today) / DAY);
}

/** Exams still ahead, soonest first. */
export function upcoming<T extends Exam>(list: T[], now = Date.now()): T[] {
  return list.filter((e) => examOver(e) > now).sort((a, b) => examStart(a) - examStart(b));
}

/**
 * The big number and its label. Days when there's more than a day to go;
 * hours and minutes inside the last day for a timed exam.
 */
export function examLeft(e: Exam, now = Date.now()): { big: string; unit: string; today: boolean; short: string } {
  const ms = examStart(e) - now;
  if (e.time && ms < DAY) {
    if (ms <= 0) return { big: "0", unit: "it's starting now", today: true, short: "now" };
    const h = Math.floor(ms / 3_600_000);
    const m = Math.ceil((ms % 3_600_000) / 60_000);
    const hh = m === 60 ? h + 1 : h;
    const mm = m === 60 ? 0 : m;
    if (hh === 0) return { big: String(mm), unit: mm === 1 ? "minute to go" : "minutes to go", today: true, short: `${mm}m` };
    return { big: `${hh}h ${String(mm).padStart(2, "0")}m`, unit: "to go", today: true, short: `${hh}h ${mm}m` };
  }
  const d = e.time ? Math.floor(ms / DAY) : examDays(e, now);
  if (d <= 0) return { big: "0", unit: "it's today", today: true, short: "today" };
  return { big: String(d), unit: d === 1 ? "day to go" : "days to go", today: false, short: `${d}d` };
}

/** "Mon, Mar 3, 2027 · 09:00" */
export function examWhen(e: Exam): string {
  const day = new Date(`${e.date}T00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  return e.time ? `${day} · ${e.time}` : day;
}
