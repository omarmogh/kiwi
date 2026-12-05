/**
 * Kiwiti Spotlight: one box for apps, files, your textbooks and
 * Google suggestions, plus instant answers (maths, units, bedside
 * formulas). Plain DOM, no AI. Each lane answers on its own, so fast ones
 * show at once and a slow one never holds the rest up. Starting with ">"
 * (or "/") lists Kiwiti's own commands instead (see commands.ts).
 */
import "../shared/pixel.css";
import "./spotlight.css";
import { bird, paint, restPose } from "../avatar/sprite";
import { wearSkin } from "../avatar/skins";
import { action, answer, type Action, type Answer } from "./answers";
import { commandQuery, commands } from "./commands";

wearSkin();

const inTauri = "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inTauri) throw new Error("not in Kiwiti");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

type Item = { kind: string; title: string; sub: string; target: string; page: number };
type Row =
  | { type: "item"; item: Item }
  | { type: "answer"; a: Answer }
  | { type: "action"; a: Action }
  | { type: "search"; q: string }
  | { type: "lookup"; word: string }
  | { type: "dict"; e: Entry };
type Lane = "commands" | "answer" | "dict" | "apps" | "web" | "books" | "files";
const LANES: [Lane, string][] = [
  ["commands", "Kiwiti commands"],
  ["answer", "Quick answer"],
  ["apps", "Apps"],
  ["dict", "Definition"],
  ["files", "Files"],
  ["books", "Your books"],
  ["web", "Search the web"],
];

// ---------------------------------------------------------------- DOM

document.body.innerHTML = `
  <div class="sp">
    <form class="bar">
      <canvas class="kiwi" width="24" height="24"></canvas>
      <input class="q" placeholder="Search apps, files, books, the web… or > for commands" spellcheck="false" autocomplete="off" />
      <button type="button" class="clear" title="Clear (Esc)" aria-label="Clear">×</button>
      <span class="kbd">Alt Space</span>
    </form>
    <div class="body">
      <div class="list" role="listbox"></div>
      <div class="pv"></div>
    </div>
    <div class="foot"></div>
  </div>`;
const $ = <T extends Element>(s: string) => document.querySelector(s) as T;
const input = $<HTMLInputElement>(".q");
const list = $<HTMLDivElement>(".list");
const pv = $<HTMLDivElement>(".pv");
const foot = $<HTMLDivElement>(".foot");
const card = $<HTMLDivElement>(".sp");
{
  const c = $<HTMLCanvasElement>(".kiwi");
  paint(c.getContext("2d")!, bird(restPose()), 0, 0);
}

// ---------------------------------------------------------------- state

let gen = 0;
let lanes: Partial<Record<Lane, Row[]>> = {};
let rows: Row[] = [];
let sel = 0;
let webTimer = 0;

function search(q: string) {
  const g = ++gen;
  const t = q.trim();
  lanes = {};
  sel = 0;
  clearTimeout(webTimer);
  if (!t) return render();
  const cq = commandQuery(t);
  if (/^weather$/i.test(cq ?? t)) weather(g);
  if (cq != null && /^(pdf\s?notes?|notes?\s?pdf|pn)\b/.test(cq)) {
    pdfNotes(g, cq.replace(/^\S+\s*(notes?\b\s*)?/, ""));
    return render();
  }
  if (cq != null) {
    const timer = action(cq);
    lanes.commands = [...(timer ? [timer] : []), ...commands(cq)].map((a) => ({ type: "action" as const, a }));
    return render();
  }
  const a = action(t);
  const ans = answer(t);
  lanes.answer = [...(a ? [{ type: "action" as const, a }] : []), ...(ans ? [{ type: "answer" as const, a: ans }] : [])];
  const def = /^(?:define|def|meaning of|dict)\s+(.+)$/i.exec(t);
  if (def) {
    define(g, def[1]);
    return render();
  }
  if (!a && !ans && /^[a-z][a-z'-]{1,30}$/i.test(t)) quickDefine(g, t);
  const pk = /^peek\s+(.+?)\s+(?:p\.?\s*|page\s*)?(\d{1,4})$/i.exec(t);
  if (pk) peek(g, pk[1], +pk[2]);
  lanes.web = [{ type: "search", q: t }];
  render();
  const put = (lane: Lane, items: Item[]) => {
    if (g !== gen) return; // a newer search took over
    lanes[lane] = items.map((item) => ({ type: "item" as const, item }));
    if (lane === "web") lanes.web = [{ type: "search", q: t }, ...lanes.web!.slice(1), ...items.filter((i) => i.title.toLowerCase() !== t.toLowerCase()).map((item) => ({ type: "item" as const, item }))];
    render();
  };
  if (!inTauri) return;
  call<{ apps: Item[]; files: Item[] }>("spotlight_local", { query: t }).then((r) => {
    put("apps", r.apps);
    put("files", r.files);
  }, () => {});
  call<Item[]>("spotlight_books", { query: t }).then((r) => put("books", r), () => {});
  webTimer = window.setTimeout(() => {
    call<Item[]>("spotlight_web", { query: t }).then((r) => {
      if (g !== gen) return;
      lanes.web = [{ type: "search", q: t }, ...r.filter((i) => i.title.toLowerCase() !== t.toLowerCase()).map((item) => ({ type: "item" as const, item }))];
      render();
    }, () => {});
  }, 110);
}

// ---------------------------------------------------------------- reader notes

type PdfNote = { page: number; kind: string; text?: string; quote?: string };
let notesCache: { at: number; v: Record<string, PdfNote[]> } | null = null;

/** "> pdfnote word": your highlights and notes from Kiwiti Reader. */
async function pdfNotes(g: number, q: string) {
  if (!notesCache || Date.now() - notesCache.at > 15000) notesCache = { at: Date.now(), v: (await call<Record<string, PdfNote[]> | null>("store_get", { name: "reader-notes" }).catch(() => null)) ?? {} };
  if (g !== gen) return;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const rows: Row[] = [];
  for (const [path, anns] of Object.entries(notesCache.v))
    for (const a of anns) {
      const body = `${a.text ?? ""} ${a.quote ?? ""}`.trim();
      if (!body || !words.every((w) => body.toLowerCase().includes(w))) continue;
      const file = path.split(/[\\/]/).pop()!.replace(/\.pdf$/i, "");
      rows.push({ type: "action", a: { title: (a.text || `“${a.quote}”`).slice(0, 120), sub: `${a.text && a.quote ? `“${a.quote.slice(0, 60)}” · ` : ""}${file} · p. ${a.page + 1}`, cmd: "open_reader", args: { path, page: a.page + 1 } } });
      if (rows.length >= 40) break;
    }
  lanes.commands = rows.length ? rows : [{ type: "action", a: { title: words.length ? "No notes match" : "No PDF notes yet", sub: "Highlight or add notes in Kiwiti Reader", cmd: "open_reader" } }];
  render();
}

type Weather = { city: string; temp: number; high: number; low: number; icon: string; text: string };

/** "weather": today's weather for the city in Settings, when online. */
async function weather(g: number) {
  if (!inTauri) return;
  const st = await call<{ weatherCity?: string }>("get_settings").catch(() => null);
  const w = await call<Weather | null>("weather_now", { city: st?.weatherCity ?? "" }).catch((e) => String(e));
  if (g !== gen) return;
  const a: Answer =
    w == null
      ? { title: "Set your city first", sub: "Settings → Weather", copy: "" }
      : typeof w === "string"
        ? { title: "No weather right now", sub: w, copy: "" }
        : { title: `${w.icon} ${Math.round(w.temp)}° ${w.text}`, sub: `${w.city} · ${Math.round(w.low)}° to ${Math.round(w.high)}° today`, copy: `${Math.round(w.temp)}°` };
  lanes.answer = [{ type: "answer", a }, ...(lanes.answer ?? [])];
  render();
}

type Def = { def: string; example?: string | null; synonyms: string[] };
type Entry = { word: string; phonetic?: string | null; groups: { pos: string; defs: Def[] }[]; origin?: string | null; source: string; url?: string | null };

/** Words already looked up online this session (word -> entry, or null if unknown there). */
const online = new Map<string, Entry | null>();

/** "define word": Wiktionary when online (cached for offline), else WordNet. */
async function define(g: number, word: string) {
  lanes.answer = [{ type: "answer", a: { title: "Looking it up…", sub: "Wiktionary when you're online, the offline dictionary when you're not", copy: "" } }];
  render();
  const e = await call<Entry | null>("dict_define", { word, full: true }).catch((x) => String(x));
  if (g !== gen) return;
  if (typeof e === "string" || !e || !e.groups.length) {
    const a: Answer = typeof e === "string" ? { title: "Dictionary unavailable", sub: e, copy: "" } : { title: `No entry for “${word}”`, sub: "Check the spelling, or try the base form", copy: "" };
    lanes.answer = [{ type: "answer", a }];
  } else {
    online.set(word.toLowerCase(), e);
    lanes.answer = [];
    lanes.dict = [{ type: "dict", e }];
    sel = 0;
  }
  render();
}

/** As you type a single word: the offline/cached entry, no network. */
async function quickDefine(g: number, word: string) {
  const e = online.get(word.toLowerCase()) ?? (await call<Entry | null>("dict_define", { word, full: false }).catch((x) => String(x)));
  if (g !== gen) return;
  if (e === "not ready") lanes.dict = [{ type: "lookup", word }];
  else if (e && typeof e !== "string" && e.groups.length) lanes.dict = [{ type: "dict", e }];
  else return;
  render();
}

/** The selected offline entry gets swapped for the richer Wiktionary one when online. */
let upgradeTimer = 0;
function upgrade(e: Entry) {
  clearTimeout(upgradeTimer);
  const w = e.word.toLowerCase();
  if (e.source !== "WordNet" || online.has(w)) return;
  const g = gen;
  upgradeTimer = window.setTimeout(async () => {
    const r = await call<Entry | null>("dict_define", { word: w, full: true }).catch(() => null);
    online.set(w, r && r.source !== "WordNet" ? r : null);
    if (g !== gen || !r || r.source === "WordNet") return;
    for (const rs of Object.values(lanes)) rs?.forEach((row, i) => row.type === "dict" && row.e === e && (rs[i] = { type: "dict", e: r }));
    render();
  }, 350);
}

/** Apple-style definition panel. */
function preview(e: Entry) {
  const groups = e.groups
    .map(
      (g) => `<div class="pos">${esc(g.pos)}</div><ol>${g.defs
        .map(
          (d) => `<li>${esc(d.def)}${d.example ? ` <i>${esc(d.example)}</i>` : ""}${
            d.synonyms.length ? `<div class="syn">${d.synonyms.map((x) => `<span data-w="${esc(x)}">${esc(x)}</span>`).join("")}</div>` : ""
          }</li>`,
        )
        .join("")}</ol>`,
    )
    .join("");
  return `<div class="hw"><h2>${esc(e.word)}</h2>${e.phonetic ? `<span class="ph">| ${esc(e.phonetic.replace(/^\/|\/$/g, ""))} |</span>` : ""}<button class="say" title="Say it">${SVG.speaker}</button></div>
    ${groups}
    ${e.origin ? `<div class="og">Origin</div><p class="ogt">${esc(e.origin)}</p>` : ""}
    <div class="src">${e.source === "WordNet" ? "WordNet · offline" : `Wiktionary · CC BY-SA${e.url ? ` · <a data-url="${esc(e.url)}">Open page</a>` : ""}`}</div>`;
}

pv.addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  const r = rows[sel];
  const d = pdfOf(r);
  const fl = el.closest<HTMLElement>("[data-flip]");
  const act = el.closest<HTMLElement>("[data-pdf]");
  if (d && fl) {
    flip = { path: d.path, page: Math.max(1, pdfPage(d) + Number(fl.dataset.flip)) };
    pv.innerHTML = pdfPreview(d);
    loadThumb(d.path, flip.page);
  } else if (d && act) {
    const page = pdfPage(d);
    if (act.dataset.pdf === "page") call("pin_pdf_page", { path: d.path, page }).catch(() => {});
    else call("spotlight_open", { kind: "book", target: d.path, page, reveal: false }).catch(() => {});
    hide();
    return;
  } else if (el.closest(".say") && r?.type === "dict") {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(r.e.word);
    u.lang = "en-GB";
    speechSynthesis.speak(u);
  } else if (el.dataset.w) {
    input.value = `define ${el.dataset.w}`;
    search(input.value);
  } else if (el.closest<HTMLElement>("[data-url]")) {
    const url = el.closest<HTMLElement>("[data-url]")!.dataset.url!;
    call("spotlight_open", { kind: "url", target: url, page: 0, reveal: false }).catch(() => {});
  } else if (el.dataset.url) {
    call("spotlight_open", { kind: "url", target: el.dataset.url, page: 0, reveal: false }).catch(() => {});
  }
  input.focus();
});

/** "peek guyton 143": that page of a library book in a floating window. */
async function peek(g: number, book: string, page: number) {
  const title = await call<string | null>("peek_find", { book }).catch(() => null);
  if (g !== gen || !title) return;
  const a: Action = { title: `Peek at page ${page}`, sub: `${title} · opens in a floating window`, cmd: "peek_page", args: { book, page } };
  lanes.answer = [{ type: "action", a }, ...(lanes.answer ?? [])];
  sel = 0;
  render();
}

// ---------------------------------------------------------------- icons

const EXT: Record<string, [string, string]> = {
  pdf: ["PDF", "#e5484d"], doc: ["DOC", "#2f6fdf"], docx: ["DOC", "#2f6fdf"], xls: ["XLS", "#1f9d55"], xlsx: ["XLS", "#1f9d55"],
  csv: ["CSV", "#1f9d55"], ppt: ["PPT", "#e8743b"], pptx: ["PPT", "#e8743b"], png: ["IMG", "#8e5bd8"], jpg: ["IMG", "#8e5bd8"],
  jpeg: ["IMG", "#8e5bd8"], gif: ["IMG", "#8e5bd8"], webp: ["IMG", "#8e5bd8"], mp4: ["VID", "#d6407a"], mkv: ["VID", "#d6407a"],
  mp3: ["AUD", "#0fa3a3"], zip: ["ZIP", "#8a7a5c"], rar: ["ZIP", "#8a7a5c"], txt: ["TXT", "#6c7568"], md: ["MD", "#6c7568"],
  epub: ["BOOK", "#3f9a36"], html: ["WEB", "#e8743b"], exe: ["EXE", "#55606b"], apkg: ["ANKI", "#3b82c4"],
};
const SVG = {
  search: `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>`,
  folder: `<svg viewBox="0 0 24 24"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>`,
  book: `<svg viewBox="0 0 24 24"><path d="M5 4.5h9.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h9.5"/></svg>`,
  app: `<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>`,
  star: `<svg viewBox="0 0 24 24"><path d="m12 4 2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/></svg>`,
  bolt: `<svg viewBox="0 0 24 24"><path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/></svg>`,
  eq: `<svg viewBox="0 0 24 24"><path d="M6 9.5h12M6 14.5h12"/></svg>`,
  speaker: `<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>`,
};

function hue(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function icon(r: Row): string {
  if (r.type === "answer") return `<i class="ic eq">${SVG.eq}</i>`;
  if (r.type === "action") return `<i class="ic bolt">${SVG.bolt}</i>`;
  if (r.type === "search") return `<i class="ic plain">${SVG.search}</i>`;
  if (r.type === "dict" || r.type === "lookup") return `<i class="ic dict">Aa</i>`;
  const it = r.item;
  switch (it.kind) {
    case "suggest":
      return `<i class="ic plain">${SVG.search}</i>`;
    case "app": {
      const src = appIcons.get(it.target);
      if (src) return `<i class="ic app img"><img src="${src}" alt=""></i>`;
      return `<i class="ic app" style="--h:${hue(it.title)}">${it.title.trim()[0]?.toUpperCase() ?? "?"}</i>`;
    }
    case "folder":
      return `<i class="ic folder">${SVG.folder}</i>`;
    case "book":
      return `<i class="ic book">${SVG.book}</i>`;
    case "bookmark":
      return `<i class="ic site" style="--h:${hue(it.sub)}">${SVG.star}</i>`;
    case "url": {
      const d = it.sub.split(" ")[0] ?? "";
      return `<i class="ic site" style="--h:${hue(d)}">${(d[0] ?? "•").toUpperCase()}</i>`;
    }
    default: {
      const ext = it.title.includes(".") ? it.title.split(".").pop()!.toLowerCase() : "";
      const [label, color] = EXT[ext] ?? [ext.slice(0, 4).toUpperCase() || "FILE", "#7b8576"];
      return `<i class="ic file" style="--c:${color}">${label}</i>`;
    }
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Bolds the parts of `text` that match the query words. */
function mark(text: string) {
  const words = input.value.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const e = esc(text);
  if (!words.length) return e;
  return e.replace(new RegExp(`(${words.join("|")})`, "gi"), "<b>$1</b>");
}

function text(r: Row): [string, string] {
  if (r.type === "answer") return [esc(r.a.title), esc(r.a.sub)];
  if (r.type === "action") return [esc(r.a.title), esc(r.a.sub)];
  if (r.type === "search") return [`Search Google for “${esc(r.q)}”`, ""];
  if (r.type === "lookup") return [`Look up definition of “${esc(r.word)}”`, "Free dictionary · works offline after the first time"];
  if (r.type === "dict") return [esc(r.e.word), esc(r.e.groups[0]?.defs[0]?.def ?? "")];
  return [mark(r.item.title), r.item.kind === "suggest" ? "" : mark(r.item.sub)];
}

// ---------------------------------------------------------------- render

function render() {
  rows = [];
  let html = "";
  for (const [lane, name] of LANES) {
    const rs = lanes[lane];
    if (!rs?.length) continue;
    html += `<div class="sec">${name}</div>`;
    for (const r of rs) {
      const i = rows.push(r) - 1;
      const [t, s] = text(r);
      const big = r.type === "answer" ? " big" : "";
      html += `<div class="row${big}${i === sel ? " on" : ""}" data-i="${i}" role="option">${icon(r)}<div class="tx"><div class="t">${t}</div>${s ? `<div class="s">${s}</div>` : ""}</div><span class="go">${hint(r)}</span></div>`;
    }
  }
  if (input.value.trim() && !rows.length) html = `<div class="none">Nothing yet…</div>`;
  list.innerHTML = html;
  mx = my = -1;
  sel = Math.min(sel, Math.max(0, rows.length - 1));
  card.classList.toggle("open", !!input.value.trim());
  footer();
  side();
  loadIcons();
}

// ---------------------------------------------------------------- app icons

/** AUMID -> PNG data URL ("" = none, keep the letter). Extracted once by Windows' shell. */
const appIcons = new Map<string, string>();
let iconsBusy = false;
async function loadIcons() {
  if (!inTauri || iconsBusy) return;
  const ids = (lanes.apps ?? []).flatMap((r) => (r.type === "item" && !appIcons.has(r.item.target) ? [r.item.target] : []));
  if (!ids.length) return;
  iconsBusy = true;
  const got = await call<Record<string, string>>("app_icons", { ids }).catch(() => ({}) as Record<string, string>);
  iconsBusy = false;
  for (const id of ids) appIcons.set(id, got[id] ?? "");
  list.querySelectorAll<HTMLElement>(".row").forEach((el) => {
    const r = rows[Number(el.dataset.i)];
    if (r?.type === "item" && r.item.kind === "app" && appIcons.get(r.item.target)) el.querySelector(".ic")!.outerHTML = icon(r);
  });
  loadIcons(); // anything that arrived meanwhile
}

// ---------------------------------------------------------------- pdf peek

/** The PDF (and page) a row stands for: a library hit, or a .pdf file. */
function pdfOf(r: Row | undefined): { path: string; page: number; title: string } | null {
  if (r?.type !== "item") return null;
  const it = r.item;
  if (it.kind === "book" && /\.pdf$/i.test(it.target)) return { path: it.target, page: it.page || 1, title: it.title };
  if (it.kind === "file" && /\.pdf$/i.test(it.target)) return { path: it.target, page: 1, title: it.title };
  return null;
}
type Thumb = { url: string; pages: number };
const thumbs = new Map<string, Thumb | string>();
/** Page the preview shows, once you flip with the arrows (per PDF). */
let flip: { path: string; page: number } | null = null;
let thumbTimer = 0;

function pdfPreview(d: { path: string; page: number; title: string }) {
  const page = flip?.path === d.path ? flip.page : d.page;
  const t = thumbs.get(`${d.path}#${page}`);
  const pages = typeof t === "object" ? t.pages : 0;
  const body = t == null ? `<div class="skel"><i></i><i></i><i style="width:70%"></i></div>` : typeof t === "string" ? `<p class="wnone">${esc(t)}</p>` : `<img src="${t.url}" alt="">`;
  const folder = d.path.split(/[\\/]/).slice(-2, -1)[0] ?? "";
  return `<div class="pdfh">${esc(d.title)}</div><div class="pdfs">PDF page ${page}${pages ? ` of ${pages}` : ""}${folder ? ` · ${esc(folder)}` : ""}</div>
    <div class="acts"><button class="main" data-pdf="page">Just this page<small>floats on top of everything</small></button><button data-pdf="full">Open the full PDF<small>at this page</small></button></div>
    <div class="page"><button class="nav l" data-flip="-1" ${page <= 1 ? "disabled" : ""}>‹</button>${body}<button class="nav r" data-flip="1" ${pages && page >= pages ? "disabled" : ""}>›</button></div>`;
}

function loadThumb(path: string, page: number) {
  const k = `${path}#${page}`;
  if (thumbs.has(k)) return;
  clearTimeout(thumbTimer);
  thumbTimer = window.setTimeout(async () => {
    const r = await call<Thumb>("pdf_thumb", { path, page }).catch((e) => String(e));
    thumbs.set(k, r);
    const d = pdfOf(rows[sel]);
    if (d?.path === path) {
      pv.innerHTML = pdfPreview(d);
      fit();
    }
  }, 160);
}

function pdfPage(d: { path: string; page: number }) {
  return flip?.path === d.path ? flip.page : d.page;
}

type Hit = { title: string; url: string; site: string; snippet: string };
type Peek = { query: string; title?: string; extract?: string; description?: string; image?: string; wiki?: string; results: Hit[] };
const peeks = new Map<string, Peek | string>();
let peekTimer = 0;

/** The web query a row stands for (the "Search Google" row and suggestions). */
function webQuery(r: Row | undefined) {
  if (r?.type === "search") return r.q;
  if (r?.type === "item" && r.item.kind === "suggest") return r.item.target;
  return null;
}

function webPreview(q: string) {
  const p = peeks.get(q.toLowerCase());
  if (p == null) return `<div class="wq">${esc(q)}</div><div class="skel"><i></i><i></i><i style="width:70%"></i></div><div class="skel"><i></i><i style="width:85%"></i></div>`;
  if (typeof p === "string") return `<div class="wq">${esc(q)}</div><p class="wnone">${p === "offline" ? "You seem to be offline." : esc(p)}</p>`;
  const ov = p.extract
    ? `<div class="ov">${p.image ? `<img src="${esc(p.image)}" alt="">` : ""}<div class="ovk">Overview · Wikipedia</div><h3>${esc(p.title ?? q)}</h3>${
        p.description ? `<div class="ovd">${esc(p.description)}</div>` : ""
      }<p>${esc(p.extract)}</p>${p.wiki ? `<a data-url="${esc(p.wiki)}">Read on Wikipedia</a>` : ""}</div>`
    : `<div class="wq">${esc(q)}</div>`;
  const res = p.results
    .map((h) => `<div class="hit" data-url="${esc(h.url)}"><div class="site"><img src="https://icons.duckduckgo.com/ip3/${esc(h.site)}.ico" alt="">${esc(h.site)}</div><b data-url="${esc(h.url)}">${esc(h.title)}</b><p>${esc(h.snippet)}</p></div>`)
    .join("");
  return `${ov}${res ? `<div class="og">From the web</div>${res}` : ""}<div class="src">Wikipedia · DuckDuckGo · <a data-url="https://www.google.com/search?q=${encodeURIComponent(q)}">Open in Google</a></div>`;
}

function loadPeek(q: string) {
  const k = q.toLowerCase();
  if (peeks.has(k)) return;
  clearTimeout(peekTimer);
  peekTimer = window.setTimeout(async () => {
    const r = await call<Peek>("web_peek", { query: q }).catch((e) => String(e));
    peeks.set(k, r);
    if (webQuery(rows[sel])?.toLowerCase() === k) {
      pv.innerHTML = webPreview(q);
      fit();
    }
  }, 380);
}

/** "kiwi": our own light results. "google" / "bing": their real page, docked over the panel. */
let engine: "kiwi" | "google" | "bing" = "kiwi";
let docked = "";
let dockTimer = 0;
let sizing: Promise<unknown> = Promise.resolve();

function enginePanel(q: string) {
  const name = engine === "google" ? "Google" : "Bing";
  return `<div class="wq">${esc(q)}</div><div class="docking">Opening ${name}…</div><div class="skel"><i></i><i></i><i style="width:70%"></i></div>`;
}

/** Put the engine's page over the panel (after Spotlight has finished resizing). */
function dock(q: string | null) {
  clearTimeout(dockTimer);
  if (!q) {
    if (docked) {
      docked = "";
      void call("web_panel_hide").catch(() => {});
    }
    return;
  }
  dockTimer = window.setTimeout(async () => {
    await sizing;
    await new Promise(requestAnimationFrame);
    // Keep the page inside the card's rounded frame, never past the window.
    const r = pv.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    const x = Math.max(r.left, c.left + 1);
    const y = Math.max(r.top, c.top + 1);
    const right = Math.min(r.right, c.right - 1, innerWidth);
    const bottom = Math.min(r.bottom, c.bottom - 14, innerHeight);
    docked = q;
    void call("web_panel", { query: q, x, y, w: right - x, h: bottom - y }).catch(() => {});
  }, docked ? 300 : 120);
}

/** The panel beside the list: a definition, or a peek at the web. */
function side() {
  const r = rows[sel];
  const q = webQuery(r);
  const d = inTauri ? pdfOf(r) : null;
  const on = r?.type === "dict" || (!!q && inTauri) || !!d;
  if (flip && flip.path !== d?.path) flip = null;
  if (d) {
    pv.innerHTML = pdfPreview(d);
    pv.scrollTop = 0;
    loadThumb(d.path, pdfPage(d));
  } else if (r?.type === "dict") {
    pv.innerHTML = preview(r.e);
    pv.scrollTop = 0;
    upgrade(r.e);
  } else if (q && inTauri && engine !== "kiwi") {
    pv.innerHTML = enginePanel(q);
    pv.scrollTop = 0;
  } else if (q && inTauri) {
    pv.innerHTML = webPreview(q);
    pv.scrollTop = 0;
    loadPeek(q);
  }
  card.classList.toggle("split", on);
  const engineQ = !d && r?.type !== "dict" && !!q && engine !== "kiwi";
  card.classList.toggle("dock", engineQ);
  fit();
  if (inTauri) dock(!d && r?.type !== "dict" && q && engine !== "kiwi" ? q : null);
}

function hint(r: Row) {
  if (r.type === "answer") return "Copy ↵";
  if (r.type === "action") return "Run ↵";
  if (r.type === "lookup") return "Define ↵";
  if (r.type === "dict") return "Copy ↵";
  if (r.type === "item" && r.item.kind === "book") return `Open p.${r.item.page} ↵`;
  return "↵";
}

function footer() {
  const r = rows[sel];
  const reveal = r?.type === "item" && ["file", "folder"].includes(r.item.kind);
  foot.innerHTML = r
    ? `<span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span>${reveal ? `<span><kbd>Ctrl</kbd><kbd>↵</kbd> show in folder</span>` : ""}<span><kbd>Esc</kbd> close</span>${
        r.type === "item" && ["file", "folder", "url", "bookmark"].includes(r.item.kind) ? `<em>${esc(r.item.target)}</em>` : ""
      }`
    : "";
}

function select(i: number) {
  if (!rows.length) return;
  sel = (i + rows.length) % rows.length;
  list.querySelectorAll(".row").forEach((el) => el.classList.toggle("on", Number((el as HTMLElement).dataset.i) === sel));
  list.querySelector(".row.on")?.scrollIntoView({ block: "nearest" });
  footer();
  side();
}

let lastH = 0;
let lastW = 680;
function fit() {
  requestAnimationFrame(() => {
    const h = Math.ceil(card.getBoundingClientRect().height) + 24;
    const w = card.classList.contains("dock") ? 980 : card.classList.contains("split") ? 940 : 680;
    if ((h !== lastH || w !== lastW) && inTauri) {
      lastH = h;
      lastW = w;
      sizing = call("spotlight_size", { height: h, width: w }).catch(() => {});
    }
  });
}

// ---------------------------------------------------------------- run

async function run(r: Row | undefined, reveal = false) {
  if (!r) return;
  if (r.type === "answer") {
    await navigator.clipboard.writeText(r.a.copy).catch(() => {});
    flash("Copied " + r.a.copy);
    return;
  }
  if (r.type === "lookup") {
    input.value = `define ${r.word}`;
    search(input.value);
    return;
  }
  if (r.type === "dict") {
    const d = r.e.groups[0]?.defs[0]?.def ?? "";
    await navigator.clipboard.writeText(`${r.e.word}: ${d}`).catch(() => {});
    flash(`Copied the meaning of ${r.e.word}`);
    return;
  }
  if (r.type === "action") {
    await call(r.a.cmd, r.a.args).catch(() => {});
    hide();
    return;
  }
  const [kind, target, page] = r.type === "search" ? ["search", r.q, 0] : [r.item.kind, r.item.target, r.item.page];
  await call("spotlight_open", { kind, target, page, reveal }).catch(() => {});
  reset();
}

function flash(msg: string) {
  foot.innerHTML = `<span class="ok">✓ ${esc(msg)}</span>`;
  setTimeout(footer, 1400);
}

function reset() {
  input.value = "";
  search("");
}

function hide() {
  reset();
  call("spotlight_hide").catch(() => {});
}

input.addEventListener("input", () => search(input.value));
input.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) {
    e.preventDefault();
    select(sel + 1);
  } else if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) {
    e.preventDefault();
    select(sel - 1);
  } else if (e.key === "Enter") {
    e.preventDefault();
    run(rows[sel], e.ctrlKey);
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (input.value) reset();
    else hide();
  }
});
$<HTMLFormElement>(".bar").addEventListener("submit", (e) => e.preventDefault());
$<HTMLButtonElement>(".clear").addEventListener("click", () => {
  reset();
  input.focus();
});
let mx = -1, my = -1;
list.addEventListener("mousemove", (e) => {
  // Rows re-render under a still cursor; only a real move should select.
  const still = mx < 0 || (e.screenX === mx && e.screenY === my);
  mx = e.screenX;
  my = e.screenY;
  if (still) return;
  const el = (e.target as HTMLElement).closest(".row") as HTMLElement | null;
  if (el && Number(el.dataset.i) !== sel) select(Number(el.dataset.i));
});
list.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest(".row") as HTMLElement | null;
  if (el) run(rows[Number(el.dataset.i)], e.ctrlKey);
});

async function connect() {
  const { listen } = await import("@tauri-apps/api/event");
  const loadEngine = () =>
    call<{ webEngine?: string }>("get_settings")
      .then((st) => {
        const e = st?.webEngine;
        engine = e === "google" || e === "bing" ? e : "kiwi";
      })
      .catch(() => {});
  await loadEngine();
  await listen("spot://show", () => {
    docked = "";
    void loadEngine();
    reset();
    setTimeout(() => input.focus(), 30);
  });
  const st = await call<{ spotlightHotkey?: string }>("get_settings").catch(() => null);
  const k = st?.spotlightHotkey;
  $<HTMLSpanElement>(".kbd").textContent = k ? k.replace(/\+/g, " ") : "";
}

if (inTauri) connect();
else document.documentElement.classList.add("demo");
input.focus();
render();

// The window can still be growing when the page docks; follow it.
addEventListener("resize", () => {
  if (docked) dock(docked);
});
