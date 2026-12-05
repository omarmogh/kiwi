/**
 * Spotlight commands: start the query with ">" (or "/") to drive Kiwiti in a
 * word or two ("> pomo", "> snip", "> pdf", "> next"). Each command is a
 * Tauri call; nothing here needs the network.
 */
import type { Action } from "./answers";

type Command = Action & { words: string };

const tool = (tab: string, title: string, sub: string, words: string): Command => ({ title, sub, cmd: "open_toolbox", args: { tab }, words });
const pomo = (action: string, title: string, words: string): Command => ({ title, sub: "Pomodoro", cmd: "focus_pomo", args: { action }, words: `pomodoro pomo focus ${words}` });
const watch = (action: string, title: string, words: string): Command => ({ title, sub: "Count up", cmd: "focus_watch", args: { action }, words: `count up stopwatch watch ${words}` });
const music = (action: string, title: string, words: string): Command => ({ title, sub: "Music", cmd: "music_control", args: { action }, words: `music song ${words}` });
const kiwi = (id: string, title: string, sub: string, words: string): Command => ({ title, sub, cmd: "kiwi_action", args: { id }, words });

export const COMMANDS: Command[] = [
  pomo("start", "Start a Pomodoro", "start go begin"),
  pomo("pause", "Pause the Pomodoro", "pause hold"),
  pomo("resume", "Resume the Pomodoro", "resume continue"),
  pomo("skip", "Skip to the next phase", "skip next break"),
  pomo("stop", "Stop the Pomodoro", "stop end cancel"),
  watch("start", "Start counting up", "start go"),
  watch("pause", "Pause the count up", "pause"),
  watch("resume", "Resume the count up", "resume continue"),
  watch("lap", "Lap", "lap split"),
  watch("reset", "Reset the count up", "reset stop clear"),
  { title: "Snip the screen", sub: "Copy text, Lens, vault, pin or edit", cmd: "snip_screen", words: "snip screenshot capture" },
  { title: "Snip to vault", sub: "Saved with tags", cmd: "vault_snip", words: "vault snip save" },
  kiwi("unpin", "Close pinned snips", "Every pin on screen", "unpin pins close"),
  { title: "Kiwiti Reader", sub: "Open a PDF, or continue where you stopped", cmd: "open_reader", words: "pdf reader read book open acrobat preview document" },
  { title: "Search my PDF notes", sub: "Type > pdfnote and a word", cmd: "open_reader", words: "pdfnote pdfnotes notes highlights annotations pdf" },
  { title: "Night light on / off", sub: "Warm tint over bright pages", cmd: "night_toggle", words: "night light curtain warm kelvin sepia amber dim dark tint reading eyes" },
  tool("focus", "Productivity", "Pomodoro, count up, stats", "productivity tools toolbox"),
  tool("stats", "Focus stats", "Today, this week, streak", "stats statistics streak today week"),
  tool("garden", "Garden", "Every flower you grew while focusing", "garden flowers plant grow bloom forest"),
  tool("timer", "Timers", "Toolbox", "timers"),
  tool("tasks", "Tasks", "Toolbox", "tasks todo to-do"),
  tool("cards", "Flashcards", "Toolbox", "cards flashcards anki review"),
  tool("notes", "Notes", "Toolbox", "notes"),
  tool("calc", "Med calc", "Toolbox", "calc calculator med dose"),
  tool("convert", "Convert units", "Toolbox", "convert units"),
  tool("countdown", "Exam countdown", "Toolbox", "exams countdown"),
  tool("sounds", "Focus sounds", "Rain, noise, cafe", "sounds rain noise ambient"),
  tool("vault", "Vault", "Your snips", "vault snips"),
  tool("studio", "Image Studio", "Frame a picture or cut its background", "studio beautify frame background cut transparent image"),
  tool("pdf", "PDF tools", "Extract, merge, photos to PDF, shrink", "pdf merge split extract compress shrink rotate unlock"),
  music("toggle", "Play / pause music", "play pause toggle"),
  music("next", "Next song", "next skip"),
  music("prev", "Previous song", "previous prev back"),
  kiwi("toggle", "Show / hide Kiwiti", "The bird on your desktop", "kiwi hide show bird toggle"),
  kiwi("reset", "Bring Kiwiti back", "Reset his spot", "kiwi reset home position"),
  { title: "Kiwiti settings", sub: "Shortcuts, reminders, focus", cmd: "open_settings", words: "settings preferences options" },
];

/** "> query" or "/query": the command it means, or null for a normal search. */
export const commandQuery = (q: string) => (/^[>/]/.test(q.trim()) ? q.trim().slice(1).trim().toLowerCase() : null);

/** Commands whose words cover every word typed, best first. */
export function commands(q: string): Action[] {
  const typed = q.split(/\s+/).filter(Boolean);
  if (!typed.length) return COMMANDS;
  const score = (c: Command) => {
    const words = `${c.title} ${c.words}`.toLowerCase().split(/\s+/);
    let s = 0;
    for (const t of typed) {
      const hit = words.findIndex((w) => w.startsWith(t));
      if (hit < 0) return -1;
      s += hit === 0 ? 3 : words[hit] === t ? 2 : 1;
    }
    return s;
  };
  return COMMANDS.map((c) => [c, score(c)] as const)
    .filter(([, s]) => s >= 0)
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c);
}
