/**
 * Study map: one screen per topic. The core idea sits in the middle and the
 * sections sit around it, joined by thin lines. Click a section and tell Kiwi
 * what to do with it ("go deeper", "high-yield"), or just say where it is
 * ("the top right one"): he knows the layout because we tell him.
 * Highlights are kept with the map; PDF goes through the print dialog.
 */
import "@fontsource/pixelify-sans/latin-500.css";
import "./board.css";
import { bird, paint, restPose } from "../avatar/sprite";

const inTauri = "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inTauri) throw new Error("Open this inside Kiwi.");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

type Table = { head?: string[]; rows?: string[][] };
type Section = {
  id: string;
  title: string;
  icon?: string;
  kind?: string;
  level?: string;
  bullets?: string[];
  table?: Table;
  steps?: string[];
  text?: string;
  image?: string;
  pearl?: string;
  links?: string[];
};
type Img = { url: string; page?: string; title?: string } | null;
type Board = {
  title: string;
  tagline?: string;
  center?: { summary?: string; keyfacts?: string[]; image?: string };
  sections: Section[];
  sources?: string[];
  by?: string;
  /** The student's highlighted copies of section bodies, by section id ("center" too). */
  html?: Record<string, string>;
  /** Pictures already looked up, by search words. */
  imgs?: Record<string, Img>;
};
type Change = { say?: string; replace?: Section[]; add?: Section[]; remove?: string[]; center?: Board["center"] };

const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector(s) as T;
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** **bold**, ==must-know==, *italic*; everything else is plain text. */
const fmt = (s: unknown) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/==(.+?)==/g, '<mark class="hy">$1</mark>')
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<i>$2</i>");

const ICONS: Record<string, string> = {
  pdf: '<path d="M6 9V3h12v6"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  send: '<path d="M4 12l16-8-6 16-3-7z"/>',
  more: '<path d="M12 5v14M5 12h14"/>',
  less: '<path d="M5 12h14"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
};
const icon = (n: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</svg>`;

document.body.innerHTML = `
<div class="bd">
  <header>
    <canvas class="kiwi" width="24" height="24"></canvas>
    <b>Study map</b>
    <form class="topic"><input name="t" placeholder="Map a topic… (e.g. chalazion, beta blockers, nephrotic syndrome)" autocomplete="off" /><button class="primary">Map it</button></form>
    <select class="recent" title="Your saved maps"><option value="">Saved maps</option></select>
    <button class="ic pdf" title="Save as PDF (choose “Microsoft Print to PDF” or “Save as PDF”)">${icon("pdf")}</button>
  </header>
  <main class="scroll"><div class="stage"></div></main>
  <footer>
    <span class="target" hidden></span>
    <form class="ask"><input name="q" placeholder="Tell Kiwi what to change: “more detail top right”, “make management high-yield”, “add differentials”…" autocomplete="off" /><button class="ic" title="Send">${icon("send")}</button></form>
    <div class="say" hidden></div>
  </footer>
  <div class="pop" hidden>
    <button data-hl="y" title="Yellow"></button><button data-hl="g" title="Green"></button><button data-hl="p" title="Pink"></button>
    <button data-act="explain" class="txt">Explain</button><button data-act="clear" class="txt">Clear</button>
  </div>
</div>`;

paint($<HTMLCanvasElement>(".kiwi").getContext("2d")!, bird({ ...restPose(), eyes: "happy" }), 0, 0, false);

const stage = $(".stage");
const scroll = $(".scroll");
let board: Board | null = null;
let id = "";
let selected = "";
let busy = false;
let quote = "";

// ---------------------------------------------------------------- layout

type Spot = { r: string; c: string; label: string };
const RING: [number, number, string][] = [
  [1, 1, "top left"], [1, 2, "top middle"], [1, 3, "top right"], [2, 3, "middle right"],
  [3, 3, "bottom right"], [3, 2, "bottom middle"], [3, 1, "bottom left"], [2, 1, "middle left"],
];

/** Where each section goes, and where the centre card goes. */
function layout(n: number): { spots: Spot[]; center: { r: string; c: string } } {
  const spots: Spot[] = [];
  if (n <= 6) {
    // Two columns either side of the centre.
    const rows = Math.ceil(n / 2);
    const name = (i: number) => (rows === 1 ? "middle" : rows === 2 ? ["top", "bottom"][i] : ["top", "middle", "bottom"][i]);
    for (let i = 0; i < n; i++) {
      const left = i < rows;
      const row = left ? i : i - rows;
      spots.push({ r: `${row + 1}`, c: left ? "1" : "3", label: `${name(row)} ${left ? "left" : "right"}` });
    }
    return { spots, center: { r: `1 / ${rows + 1}`, c: "2" } };
  }
  const ring = n === 7 ? RING.filter((_, i) => i !== 5) : RING;
  ring.slice(0, Math.min(n, 8)).forEach(([r, c, label]) => spots.push({ r: `${r}`, c: `${c}`, label }));
  for (let i = 8; i < n; i++) spots.push({ r: `${4 + Math.floor((i - 8) / 3)}`, c: `${((i - 8) % 3) + 1}`, label: `below the map, #${i - 7}` });
  return { spots, center: { r: n === 7 ? "2 / 4" : "2", c: "2" } };
}

function layoutText(): string {
  if (!board) return "";
  const { spots } = layout(board.sections.length);
  return ["center: the core card in the middle", ...board.sections.map((s, i) => `${s.id} "${s.title}": ${spots[i].label}`)].join("\n");
}

// ---------------------------------------------------------------- render

function body(s: Section): string {
  const kind = s.kind ?? "bullets";
  if ((kind === "table" || kind === "compare") && s.table?.rows?.length) {
    const head = s.table.head?.length ? `<thead><tr>${s.table.head.map((h) => `<th>${fmt(h)}</th>`).join("")}</tr></thead>` : "";
    return `<table>${head}<tbody>${s.table.rows.map((r) => `<tr>${r.map((c) => `<td>${fmt(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }
  if (kind === "steps" && s.steps?.length) return `<ol class="steps">${s.steps.map((x) => `<li>${fmt(x)}</li>`).join("")}</ol>`;
  if (kind === "text" && s.text) return `<p>${fmt(s.text)}</p>`;
  const list = s.bullets?.length ? s.bullets : s.steps?.length ? s.steps : [];
  if (kind === "mnemonic" && list.length) return `<p class="mn">${fmt(list[0])}</p><ul>${list.slice(1).map((x) => `<li>${fmt(x)}</li>`).join("")}</ul>`;
  if (list.length) return `<ul>${list.map((x) => `<li>${fmt(x)}</li>`).join("")}</ul>`;
  return s.text ? `<p>${fmt(s.text)}</p>` : "";
}

function figure(q?: string): string {
  if (!q) return "";
  const im = board?.imgs?.[q];
  if (im === null) return "";
  if (!im) return `<figure class="wait" data-q="${esc(q)}"><div class="ph"></div></figure>`;
  return `<figure data-q="${esc(q)}"><img src="${esc(im.url)}" alt="${esc(q)}" loading="lazy" /><figcaption>${esc(im.title || q)} · Wikimedia Commons</figcaption></figure>`;
}

const LEVEL: Record<string, string> = { detailed: "Detailed", brief: "Brief", "high-yield": "High-yield" };

function render() {
  if (!board) return;
  const b = board;
  const { spots, center } = layout(b.sections.length);
  const titleOf = (sid: string) => b.sections.find((s) => s.id === sid)?.title;
  const c = b.center ?? {};
  const centerBody =
    b.html?.center ??
    `<p class="sum">${fmt(c.summary)}</p>${c.keyfacts?.length ? `<ul class="facts">${c.keyfacts.map((f) => `<li>${fmt(f)}</li>`).join("")}</ul>` : ""}`;
  stage.innerHTML =
    `<svg class="wires"></svg>` +
    `<section class="card core${selected === "center" ? " sel" : ""}" data-id="center" style="--r:${center.r};--c:${center.c}">
       <div class="hd"><h1>${esc(b.title)}</h1></div>
       ${b.tagline ? `<p class="tag">${fmt(b.tagline)}</p>` : ""}
       <div class="body">${centerBody}</div>
       ${figure(c.image)}
       ${b.sources?.length ? `<p class="src">From: ${b.sources.map(esc).join(" · ")}</p>` : ""}
       ${b.by ? `<p class="by">Made with ${esc(b.by)}</p>` : ""}
     </section>` +
    b.sections
      .map((s, i) => {
        const links = (s.links ?? []).filter(titleOf);
        return `<section class="card${selected === s.id ? " sel" : ""}" data-id="${esc(s.id)}" style="--r:${spots[i].r};--c:${spots[i].c}">
          <div class="hd">
            <span class="em">${esc(s.icon || "•")}</span><h2>${esc(s.title)}</h2>
            ${s.level && LEVEL[s.level] ? `<span class="lv ${esc(s.level)}">${LEVEL[s.level]}</span>` : ""}
            <span class="tools">
              <button data-do="detailed" title="More detail">${icon("more")}</button>
              <button data-do="brief" title="Shorter">${icon("less")}</button>
              <button data-do="high-yield" title="High-yield version">${icon("star")}</button>
              <button data-do="remove" title="Remove this section">${icon("trash")}</button>
            </span>
          </div>
          <div class="body">${b.html?.[s.id] ?? body(s)}</div>
          ${figure(s.image)}
          ${s.pearl ? `<p class="pearl"><span>💡</span>${fmt(s.pearl)}</p>` : ""}
          ${links.length ? `<p class="links">${links.map((l) => `<button data-go="${esc(l)}">↔ ${esc(titleOf(l))}</button>`).join("")}</p>` : ""}
        </section>`;
      })
      .join("");
  requestAnimationFrame(wires);
  loadImages();
  target();
}

/** Thin curved lines from the core card to each section. */
function wires() {
  const svg = $<SVGSVGElement>(".wires", stage);
  const core = $(".core", stage);
  if (!svg || !core) return;
  const box = stage.getBoundingClientRect();
  svg.setAttribute("width", `${stage.scrollWidth}`);
  svg.setAttribute("height", `${stage.scrollHeight}`);
  const k = core.getBoundingClientRect();
  const cx = k.left + k.width / 2 - box.left;
  const cy = k.top + k.height / 2 - box.top;
  let d = "";
  let dots = "";
  stage.querySelectorAll<HTMLElement>(".card:not(.core)").forEach((el) => {
    const r = el.getBoundingClientRect();
    // Nearest point on the section's edge, and the core's edge towards it.
    const tx = Math.max(r.left, Math.min(cx + box.left, r.right)) - box.left;
    const ty = Math.max(r.top, Math.min(cy + box.top, r.bottom)) - box.top;
    const sx = Math.max(k.left, Math.min(tx + box.left, k.right)) - box.left;
    const sy = Math.max(k.top, Math.min(ty + box.top, k.bottom)) - box.top;
    const mx = (sx + tx) / 2;
    d += `M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty} `;
    dots += `<circle cx="${tx}" cy="${ty}" r="3.5"/><circle cx="${sx}" cy="${sy}" r="2.5"/>`;
  });
  svg.innerHTML = `<path d="${d}"/>${dots}`;
}
new ResizeObserver(() => requestAnimationFrame(wires)).observe(stage);

async function loadImages() {
  if (!board) return;
  const b = board;
  b.imgs ??= {};
  for (const f of stage.querySelectorAll<HTMLElement>("figure.wait")) {
    const q = f.dataset.q!;
    if (q in b.imgs) continue;
    b.imgs[q] = undefined as unknown as Img; // asking
    const im = await call<Img>("board_image", { query: q }).catch(() => null);
    if (board !== b) return;
    b.imgs[q] = im ?? null;
    stage.querySelectorAll<HTMLElement>("figure.wait").forEach((el) => {
      if (el.dataset.q === q) el.outerHTML = figure(q);
    });
    requestAnimationFrame(wires);
    save();
  }
}

function target() {
  const t = $(".target");
  const name = selected === "center" ? board?.title : board?.sections.find((s) => s.id === selected)?.title;
  t.hidden = !name;
  t.innerHTML = name ? `${esc(name)} <button title="Unselect">×</button>` : "";
}

function say(text: string, warn = false) {
  const s = $(".say");
  s.hidden = !text;
  s.textContent = text;
  s.classList.toggle("warn", warn);
}

function loading(topic: string) {
  stage.innerHTML =
    `<section class="card core ghost" style="--r:1 / 4;--c:2"><div class="hd"><h1>${esc(topic)}</h1></div><p class="tag">Kiwi is laying it out…</p><div class="bar"></div><div class="bar s"></div><div class="bar"></div></section>` +
    [0, 1, 2, 3, 4, 5]
      .map((i) => `<section class="card ghost" style="--r:${(i % 3) + 1};--c:${i < 3 ? 1 : 3}"><div class="bar t"></div><div class="bar"></div><div class="bar s"></div></section>`)
      .join("");
}

function empty() {
  stage.innerHTML = `<div class="empty">
    <p class="px">What do you want to understand?</p>
    <p>Kiwi puts the core idea in the middle and everything that matters around it. Click a section, then ask for more detail, a shorter or high-yield version, or say where it is (“the top right one”).</p>
    <p class="ex">${["Chalazion", "Nephrotic vs nephritic syndrome", "Beta blockers", "Diabetic ketoacidosis"].map((t) => `<button data-topic="${t}">${t}</button>`).join("")}</p>
  </div>`;
}

// ---------------------------------------------------------------- actions

async function make(topic: string) {
  topic = topic.trim();
  if (!topic || busy) return;
  busy = true;
  selected = "";
  say("");
  loading(topic);
  document.body.classList.add("busy");
  try {
    const b = await call<Board>("board_make", { topic });
    b.sections = (b.sections ?? []).filter((s) => s && s.title).map((s, i) => ({ ...s, id: s.id || `s${i + 1}` }));
    board = b;
    id = `${(b.title || topic).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28)}-${Date.now().toString(36)}`;
    render();
    scroll.scrollTo({ top: 0 });
    save();
    void recent();
  } catch (e) {
    board ? render() : empty();
    say(String(e), true);
  } finally {
    busy = false;
    document.body.classList.remove("busy");
  }
}

async function change(instruction: string, only?: string) {
  instruction = instruction.trim();
  if (!board || !instruction || busy) return;
  busy = true;
  const sel = only ?? selected;
  stage.querySelectorAll(`.card[data-id="${CSS.escape(sel)}"]`).forEach((el) => el.classList.add("working"));
  if (!sel) stage.classList.add("working");
  document.body.classList.add("busy");
  say("Kiwi is on it…");
  try {
    const c = await call<Change>("board_change", {
      board: { ...board, html: undefined, imgs: undefined },
      instruction,
      layout: layoutText(),
      selected: sel || null,
      quote: quote || null,
    });
    apply(c);
    say(c.say ?? "Done.");
  } catch (e) {
    say(String(e), true);
  } finally {
    busy = false;
    quote = "";
    stage.classList.remove("working");
    document.body.classList.remove("busy");
    stage.querySelectorAll(".working").forEach((el) => el.classList.remove("working"));
  }
}

function apply(c: Change) {
  if (!board) return;
  const b = board;
  b.html ??= {};
  for (const s of c.replace ?? []) {
    const i = b.sections.findIndex((x) => x.id === s.id);
    if (i >= 0) {
      b.sections[i] = { ...b.sections[i], ...s };
      delete b.html[s.id];
    }
  }
  for (const s of c.add ?? []) {
    if (!s?.title) continue;
    let nid = s.id || "s";
    while (b.sections.some((x) => x.id === nid)) nid = `s${b.sections.length + 1 + Math.floor(Math.random() * 90)}`;
    b.sections.push({ ...s, id: nid });
  }
  if (c.remove?.length) {
    b.sections = b.sections.filter((s) => !c.remove!.includes(s.id));
    if (c.remove.includes(selected)) selected = "";
  }
  if (c.center) {
    b.center = { ...b.center, ...c.center };
    delete b.html.center;
  }
  render();
  save();
}

let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = window.setTimeout(() => {
    if (board && id) call("board_save", { id, board }).catch(() => {});
  }, 400);
}

async function recent() {
  const sel = $<HTMLSelectElement>(".recent");
  const list = await call<{ id: string; title: string }[]>("board_list").catch(() => []);
  sel.innerHTML = `<option value="">Saved maps</option>` + list.map((m) => `<option value="${esc(m.id)}"${m.id === id ? " selected" : ""}>${esc(m.title || m.id)}</option>`).join("");
}

// ---------------------------------------------------------------- highlighting

const pop = $(".pop");

function selRange(): Range | null {
  const s = getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  const r = s.getRangeAt(0);
  return stage.contains(r.commonAncestorContainer) ? r : null;
}

function cardsIn(r: Range): HTMLElement[] {
  return [...stage.querySelectorAll<HTMLElement>(".card")].filter((c) => r.intersectsNode(c));
}

/** Wraps each piece of text in the selection in a <mark>, inside section bodies only. */
function highlight(color: string) {
  const r = selRange();
  if (!r || !board) return;
  const texts: Text[] = [];
  const root = r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode! : r.commonAncestorContainer;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (r.intersectsNode(n) && (n as Text).data.trim() && (n.parentElement?.closest(".card .body"))) texts.push(n as Text);
  }
  for (const t of texts) {
    let node = t;
    const start = node === r.startContainer ? r.startOffset : 0;
    const end = node === r.endContainer ? r.endOffset : node.data.length;
    if (end <= start) continue;
    if (start > 0) node = node.splitText(start);
    if (end - start < node.data.length) node.splitText(end - start);
    const m = document.createElement("mark");
    m.className = `hl ${color}`;
    node.parentNode!.insertBefore(m, node);
    m.appendChild(node);
  }
  keep(cardsIn(r));
  getSelection()?.removeAllRanges();
  pop.hidden = true;
}

function clearMarks() {
  const r = selRange();
  if (!r) return;
  const cards = cardsIn(r);
  cards.forEach((c) =>
    c.querySelectorAll("mark.hl").forEach((m) => {
      if (r.intersectsNode(m)) m.replaceWith(...m.childNodes);
    }),
  );
  keep(cards);
  getSelection()?.removeAllRanges();
  pop.hidden = true;
}

/** Remembers the highlighted bodies so they survive reloads and PDF export. */
function keep(cards: HTMLElement[]) {
  if (!board) return;
  board.html ??= {};
  for (const c of cards) {
    const b = $(".body", c);
    if (b) board.html[c.dataset.id!] = b.innerHTML;
  }
  save();
}

document.addEventListener("mouseup", () =>
  setTimeout(() => {
    const r = selRange();
    if (!r) return void (pop.hidden = true);
    const b = r.getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, b.left + b.width / 2 - pop.offsetWidth / 2))}px`;
    pop.style.top = `${Math.max(8, b.top - pop.offsetHeight - 8)}px`;
  }, 0),
);
pop.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
pop.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest("button");
  if (!btn) return;
  if (btn.dataset.hl) return highlight(btn.dataset.hl);
  if (btn.dataset.act === "clear") return clearMarks();
  if (btn.dataset.act === "explain") {
    const r = selRange();
    quote = r?.toString() ?? "";
    const card = r && cardsIn(r)[0];
    pop.hidden = true;
    getSelection()?.removeAllRanges();
    void change("Explain the highlighted part more clearly (the why behind it), and work it into the section where it fits.", card?.dataset.id);
  }
});

// ---------------------------------------------------------------- events

stage.addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  const topic = el.closest<HTMLElement>("[data-topic]")?.dataset.topic;
  if (topic) return void make(topic);
  const go = el.closest<HTMLElement>("[data-go]")?.dataset.go;
  if (go) {
    const t = stage.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(go)}"]`);
    t?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    t?.classList.add("flash");
    setTimeout(() => t?.classList.remove("flash"), 900);
    return;
  }
  const card = el.closest<HTMLElement>(".card");
  const act = el.closest<HTMLElement>("[data-do]")?.dataset.do;
  if (card && act && board) {
    const s = board.sections.find((x) => x.id === card.dataset.id);
    if (!s) return;
    if (act === "remove") return apply({ remove: [s.id] });
    const how = { detailed: "Rewrite this section in more detail", brief: "Make this section shorter: only what matters", "high-yield": "Make this section a high-yield version" }[act];
    return void change(`${how}. Set its level to "${act}".`, s.id);
  }
  if (card && !getSelection()?.toString()) {
    selected = selected === card.dataset.id ? "" : card.dataset.id!;
    stage.querySelectorAll(".card").forEach((c) => c.classList.toggle("sel", (c as HTMLElement).dataset.id === selected));
    target();
    if (selected) $<HTMLInputElement>(".ask input").focus();
  }
});

$(".target").addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button")) {
    selected = "";
    stage.querySelectorAll(".card.sel").forEach((c) => c.classList.remove("sel"));
    target();
  }
});

$<HTMLFormElement>(".topic").addEventListener("submit", (e) => {
  e.preventDefault();
  const i = $<HTMLInputElement>(".topic input");
  void make(i.value);
  i.value = "";
  i.blur();
});

$<HTMLFormElement>(".ask").addEventListener("submit", (e) => {
  e.preventDefault();
  const i = $<HTMLInputElement>(".ask input");
  if (!board) {
    void make(i.value);
  } else {
    const r = selRange();
    if (r) quote = r.toString();
    void change(i.value);
  }
  i.value = "";
});

$<HTMLSelectElement>(".recent").addEventListener("change", async (e) => {
  const v = (e.target as HTMLSelectElement).value;
  if (!v) return;
  try {
    board = await call<Board>("board_load", { id: v });
    id = v;
    selected = "";
    say("");
    render();
  } catch (err) {
    say(String(err), true);
  }
});

$(".pdf").addEventListener("click", () => {
  if (!board) return say("Make a map first.", true);
  pop.hidden = true;
  document.title = board.title;
  window.print();
  document.title = "Kiwi Study Map";
});

addEventListener("keydown", async (e) => {
  if (e.key === "Escape") {
    if (!pop.hidden) return void (pop.hidden = true);
    if (selected) {
      selected = "";
      return render();
    }
    if (inTauri) (await import("@tauri-apps/api/window")).getCurrentWindow().hide();
  }
});

empty();
if (inTauri) {
  void recent();
  import("@tauri-apps/api/event").then(({ listen }) => {
    listen<string>("board://make", (e) => void make(e.payload));
    listen<string>("board://change", (e) => void change(e.payload));
  });
} else {
  // Browser preview (npm run dev → /#board): a sample map, no model needed.
  (window as unknown as { __board: (b: Board) => void }).__board = (b) => {
    board = b;
    render();
  };
}
