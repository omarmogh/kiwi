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
  ["calendar", "🗓️", "Calendar"],
] as const;

/** What can be a favourite: any tool, or the whole toolbox. */
export const FAV_CHOICES = [...TOOL_TABS, ["toolbox", "🧰", "Toolbox"]] as const;

export const MAX_FAVOURITES = 5;
