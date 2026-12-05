/** The toolbox's tabs: id, pixel icon id (src/shared/pxicons.ts), name. Shared by the toolbox, Settings and
 *  the favourites that pop up around Kiwiti. */
export const TOOL_TABS = [
  ["focus", "focus", "Focus"],
  ["timer", "timer", "Timers"],
  ["tasks", "tasks", "Tasks"],
  ["cards", "cards", "Cards"],
  ["notes", "notes", "Notes"],
  ["calc", "calc", "Med calc"],
  ["convert", "convert", "Convert"],
  ["countdown", "countdown", "Deadlines"],
  ["sounds", "sounds", "Sounds"],
  ["vault", "vault", "Vault"],
  ["studio", "studio", "Studio"],
  ["pdf", "pdf", "PDF"],
  ["calendar", "calendar", "Calendar"],
  ["scope", "scope", "Scope"],
  ["spaces", "spaces", "Spaces"],
  ["clip", "clip", "Clip"],
  ["shade", "shade", "Night"],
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
  ["prayer", "moon", "Prayers"],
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
  life: "split money habits pass dates wheel convert prayer",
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
  ...TOOL_TABS.slice(TOOL_TABS.findIndex((t) => t[0] === "rename")).map((t) => t[0]).filter((t) => t !== "prayer"),
]);

/** What a fresh toolbox shows; everything else waits behind the + tile. */
export const DEFAULT_TOOLS: readonly ToolId[] = ["focus", "timer", "tasks", "countdown", "sounds", "shade", "zip", "resize", "pdf", "clip"];

/** One worked example per tool, before and after, shown at the top of it. */
export const TOOL_EXAMPLE: Record<ToolId, readonly [before: string, after: string]> = {
  focus: ["Can't get started", "25 minutes of work, then a break"],
  timer: ["Pasta on, 10 minutes", "Kiwiti rings when it's done"],
  tasks: ["Things to do, in your head", "A list Kiwiti reminds you about"],
  countdown: ["Exam on 14 January, 9:00", "\"12 days left\" by your desk"],
  cards: ["Notes to memorise", "Flashcards that repeat what you miss"],
  notes: ["An idea mid-lecture", "A saved note you can search"],
  calc: ["Weight 70 kg, height 175 cm", "BMI 22.9, and other bedside scores"],
  convert: ["Glucose 126 mg/dL", "7.0 mmol/L"],
  sounds: ["Noisy room", "Rain or café sound, mixed your way"],
  vault: ["Snips from your slides", "Tagged, ready to revise before exams"],
  studio: ["A plain screenshot", "Cropped, arrows and labels added"],
  pdf: ["3 PDFs, 40 MB", "One merged PDF, lighter"],
  calendar: ["Exams, tasks and events apart", "One month view with all of them"],
  scope: ["\"What colour is that?\"", "#3F9A36 copied, plus ruler and guides"],
  spaces: ["Book and Anki in a mess", "Book left 60%, Anki right, in one click"],
  clip: ["Link full of ?utm_ trackers", "Clean short link, ready to paste"],
  shade: ["Bright white screen at night", "Warm and dim, on by itself at sunset"],
  rename: ["IMG_2231.jpg, IMG_2232.jpg", "Trip 01.jpg, Trip 02.jpg"],
  scrub: ["Photo with GPS and camera info", "Same photo, nothing hidden inside"],
  tree: ["A folder you can't picture", "Its whole tree as text to copy"],
  data: ["A wall of JSON or YAML", "Folding tree you can read"],
  zip: ["archive.zip", "Look inside, take one file out"],
  hash: ["Downloaded installer", "SHA-256 to check it's genuine"],
  hunt: ["Downloads folder, 8 GB", "Duplicates and empty folders found"],
  mark: ["Your photos or PDFs", "Your name stamped across each"],
  resize: ["photo.jpg, 4000 px, 6 MB", "photo.jpg, 1200 px, 300 KB"],
  palette: ["A picture you like", "Its 6 main colours as codes"],
  contrast: ["Two colours for a slide", "Readable? Pass/fail, colour-blind view"],
  slice: ["One big picture", "A 3 × 3 grid of pieces, or back again"],
  icons: ["logo.png", "Every favicon and app icon size"],
  angle: ["An angle on screen", "Its size in degrees"],
  svg: ["icon.svg, 40 KB", "icon.svg, 6 KB, or a PNG"],
  board: ["Phone photo of a whiteboard", "Flat, bright, easy to read"],
  annot: ["A screenshot", "Arrows, boxes and notes on it"],
  heic: ["IMG_0042.HEIC from an iPhone", "IMG_0042.jpg that opens anywhere"],
  chart: ["A chart picture in a paper", "The numbers behind it as a table"],
  latex: ["\frac{a}{b}", "A crisp formula picture"],
  plot: ["y = sin(x) * x", "Its graph"],
  stitch: ["Three overlapping screenshots", "One long picture"],
  loupe: ["Tiny text on screen", "Magnified under the mouse"],
  prayer: ["\"When is Asr today?\"", "Every prayer time, and a gentle reminder"],
  diff: ["Two versions of an essay", "What changed, highlighted"],
  speech: ["Your talk's text", "\"About 6 minutes to say\""],
  regex: ["A pattern and some text", "Matches highlighted as you type"],
  cite: ["A DOI or a messy reference", "APA, Vancouver or BibTeX"],
  dict: ["\"ubiquitous\"", "Meaning and synonyms, offline"],
  prompter: ["Your script", "Scrolling text while you present"],
  table: ["A table inside a PDF", "Rows and columns to paste in Excel"],
  split: ["Dinner 240 for 5 people", "Who pays whom, and how much"],
  money: ["Subscriptions here and there", "What they cost you a year"],
  habits: ["\"I'll read more\"", "90 days of ticks you can see"],
  pass: ["Need a new password", "Four random words, easy to type"],
  dates: ["1767225600", "1 Jan 2026, 00:00, and days between"],
  wheel: ["Pizza or sushi?", "Spin the wheel, it decides"],
  mixer: ["Spotify too loud on a call", "Volume per app, output switched"],
  mic: ["\"Can you hear me?\"", "Record a line and hear yourself"],
  keys: ["\"How do I snip again?\"", "Windows and Kiwiti shortcuts in one list"],
  audio: ["Muffled lecture recording", "Clearer voice, less hum"],
};
