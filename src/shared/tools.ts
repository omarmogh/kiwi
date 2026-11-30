/** The toolbox's tabs: id, emoji, name. Shared by the toolbox, Settings and
 *  the favourites that pop up around Kiwi. */
export const TOOL_TABS = [
  ["focus", "🍅", "Productivity"],
  ["timer", "⏲️", "Timers"],
  ["tasks", "✅", "Tasks"],
  ["cards", "🃏", "Cards"],
  ["notes", "📝", "Notes"],
  ["calc", "🩺", "Med calc"],
  ["convert", "🔁", "Convert"],
  ["countdown", "📅", "Exams"],
  ["sounds", "🌧️", "Sounds"],
  ["vault", "🗂️", "Vault"],
  ["studio", "🎨", "Studio"],
  ["pdf", "📄", "PDF"],
] as const;

export const MAX_FAVOURITES = 5;
