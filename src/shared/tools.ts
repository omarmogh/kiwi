/** The toolbox's tabs: id, pixel icon id (src/shared/pxicons.ts), name. Shared by the toolbox, Settings and
 *  the favourites that pop up around Kiwi. */
export const TOOL_TABS = [
  ["focus", "focus", "Focus"],
  ["timer", "timer", "Timers"],
  ["tasks", "tasks", "Tasks"],
  ["cards", "cards", "Cards"],
  ["notes", "notes", "Notes"],
  ["calc", "calc", "Med calc"],
  ["convert", "convert", "Convert"],
  ["countdown", "countdown", "Exams"],
  ["sounds", "sounds", "Sounds"],
  ["vault", "vault", "Vault"],
  ["studio", "studio", "Studio"],
  ["pdf", "pdf", "PDF"],
  ["calendar", "calendar", "Calendar"],
  ["scope", "scope", "Scope"],
  ["spaces", "spaces", "Spaces"],
  ["clip", "clip", "Clip"],
  ["shade", "shade", "Shade"],
] as const;

/** What can be a favourite: any tool, or the whole toolbox. */
export const FAV_CHOICES = [...TOOL_TABS, ["toolbox", "toolbox", "Toolbox"]] as const;

export const MAX_FAVOURITES = 5;

/** Tools that work but are still experimental: shown with a BETA tag. */
export const BETA: ReadonlySet<string> = new Set(["notes", "vault", "studio", "pdf", "calendar", "scope", "spaces", "clip", "shade"]);
