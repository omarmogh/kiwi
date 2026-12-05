// Little wins (a task ticked, a card reviewed, a focus round done) mark the
// day as active. Active days grow the plant on Kiwiti's desk: a leaf per day,
// a gentle droop after two quiet days, never taken away. Shared by every
// window through localStorage; the avatar repaints on kiwi://grow.
import { emitTo } from "@tauri-apps/api/event";
import * as sfx from "../avatar/sfx";

export type Win = "task" | "card" | "sprint";
type Grow = { days: string[]; best: number };

const KEY = "kiwi.grow";
const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n: number) => dayKey(new Date(Date.now() - n * 86_400_000));

function load(): Grow {
  try {
    const g = JSON.parse(localStorage.getItem(KEY) ?? "");
    if (Array.isArray(g?.days)) return { days: g.days.filter((d: unknown) => typeof d === "string"), best: Number(g.best) || 0 };
  } catch {}
  return { days: [], best: 0 };
}

/** Days in a row with a win, ending today (or yesterday, so the morning isn't a loss). */
function streakOf(days: Set<string>) {
  let n = 0;
  let i = days.has(daysAgo(0)) ? 0 : 1;
  while (days.has(daysAgo(i)) && n < 3650) n++, i++;
  return n;
}

export function growth() {
  const g = load();
  const days = new Set(g.days);
  const recent = Array.from({ length: 14 }, (_, i) => daysAgo(i)).filter((d) => days.has(d)).length;
  return {
    /** Leaves on the plant (0..8): active days in the last two weeks. */
    leaves: Math.min(8, recent),
    /** Two quiet days in a row: it droops a little until the next win. */
    droop: g.days.length > 0 && !days.has(daysAgo(0)) && !days.has(daysAgo(1)) && !days.has(daysAgo(2)),
    streak: streakOf(days),
    best: g.best,
  };
}

/** Count a win. Plays the tap (tasks), and the record chirp on a new best streak. */
export function earned(kind: Win) {
  const g = load();
  const today = dayKey();
  const first = !g.days.includes(today);
  if (first) g.days = [...g.days, today].slice(-60);
  const streak = streakOf(new Set(g.days));
  const record = first && streak > 1 && streak > g.best;
  if (streak > g.best) g.best = streak;
  try {
    localStorage.setItem(KEY, JSON.stringify(g));
  } catch {}
  if (kind === "task") sfx.tap();
  if (record) setTimeout(sfx.record, 120);
  try {
    void emitTo("main", "kiwi://grow", { kind, first, record, streak }).catch(() => {});
  } catch {
    /* browser demo: no Tauri */
  }
}

/** Three or more tasks still open: Kiwiti's room catches fire and he's fine with it.
 * On opening the list it shows at most every 20 minutes; adding the third task always does. */
export function tasksOnFire(open: number, why: "view" | "add") {
  if (open < 3) return;
  const key = "kiwi.fireAt";
  const last = Number(localStorage.getItem(key) ?? 0);
  if (why === "view" && Date.now() - last < 20 * 60000) return;
  localStorage.setItem(key, String(Date.now()));
  try {
    void emitTo("main", "kiwi://fire", open).catch(() => {});
  } catch {}
}
