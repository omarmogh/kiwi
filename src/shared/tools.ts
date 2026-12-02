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
  // Files, data and documents
  ["rename", "feather", "Renamer"],
  ["scrub", "eye", "Scrubber"],
  ["tree", "folder", "Folder tree"],
  ["data", "notes", "Data"],
  ["zip", "clip", "Zip peek"],
  ["hash", "lock", "Hash"],
  ["hunt", "search", "Cleanup"],
  ["mark", "star", "Watermark"],
  // Visual, design and screen
  ["resize", "studio", "Resize"],
  ["palette", "sparkle", "Palette"],
  ["contrast", "shade", "Contrast"],
  ["slice", "scissors", "Slice"],
  ["icons", "star", "Icons"],
  ["angle", "scope", "Protractor"],
  ["svg", "feather", "SVG"],
  ["board", "sparkle", "Whiteboard"],
  ["annot", "feather", "Annotate"],
  ["heic", "studio", "HEIC/WebP"],
  ["chart", "target", "Chart data"],
  ["latex", "book", "LaTeX"],
  ["plot", "wave", "Plotter"],
  ["stitch", "spaces", "Stitch"],
  ["loupe", "search", "Loupe"],
  // Writing
  ["diff", "notes", "Diff"],
  ["speech", "timer", "Speech time"],
  ["regex", "search", "Regex"],
  ["cite", "book", "Citations"],
  ["dict", "book", "Dictionary"],
  ["prompter", "note", "Prompter"],
  ["table", "pdf", "PDF table"],
  // Everyday
  ["split", "calc", "Bill split"],
  ["money", "calc", "Money"],
  ["habits", "check", "Habits"],
  ["pass", "keys", "Passphrase"],
  ["dates", "calendar", "Dates"],
  ["wheel", "target", "Decide"],
  // System and audio
  ["mixer", "sounds", "Mixer"],
  ["mic", "wave", "Mic check"],
  ["keys", "keys", "Shortcuts"],
  ["audio", "wave", "Clarifier"],
] as const;

export type ToolId = (typeof TOOL_TABS)[number][0];

/** Shelves for the toolbox: a chip per shelf filters the tool picker. */
export const CATEGORIES = [
  ["study", "Study"],
  ["time", "Focus & time"],
  ["files", "Files & data"],
  ["visual", "Visual & screen"],
  ["writing", "Writing"],
  ["life", "Everyday"],
  ["system", "Desk & system"],
] as const;
export type CatId = (typeof CATEGORIES)[number][0];

const SHELF: Record<CatId, string> = {
  study: "cards notes calc convert vault pdf latex plot dict cite table",
  time: "focus timer tasks countdown calendar sounds habits",
  files: "rename scrub tree data zip hash hunt mark",
  visual: "studio resize palette contrast slice icons angle svg board annot heic chart stitch loupe",
  writing: "diff speech regex cite dict prompter",
  life: "split money habits pass dates wheel convert",
  system: "scope spaces clip shade mixer mic keys audio loupe",
};
/** Which shelves a tool sits on (a tool can be on more than one). */
export const inCat = (cat: CatId, id: string) => SHELF[cat].split(" ").includes(id);

/** What can be a favourite: any tool, or the whole toolbox. */
export const FAV_CHOICES = [...TOOL_TABS, ["toolbox", "toolbox", "Toolbox"]] as const;

export const MAX_FAVOURITES = 5;

/** Tools that work but are still experimental: shown with a BETA tag. */
export const BETA: ReadonlySet<string> = new Set([
  "notes", "vault", "studio", "pdf", "calendar", "scope", "spaces", "clip", "shade",
  ...TOOL_TABS.slice(TOOL_TABS.findIndex((t) => t[0] === "rename")).map((t) => t[0]),
]);
