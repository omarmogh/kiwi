/**
 * The chat box: a small text chat in the corner of the screen. Kiwi stands on
 * top of it (his own window) and taps at his phone while answers stream in.
 *
 * Plain DOM, no framework: one list of messages, one composer. Answers arrive
 * as a few `chat://delta` events a second and are re-rendered at most once a
 * frame, so it stays light on the laptop.
 */
import "@fontsource/pixelify-sans/latin-500.css";
import "./chat.css";
import { bird, paint, restPose } from "../avatar/sprite";

const inTauri = "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  if (!inTauri) return undefined;
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    console.error(cmd, e);
    return undefined;
  }
}

type Msg = {
  role: "user" | "kiwi";
  text: string;
  images: string[];
  model?: string;
  error?: string;
  /** What he's doing right now ("Searching the web…"), while replying. */
  status?: string;
  /** Things he did ("Timer set · 10 minutes"). */
  actions?: string[];
  el?: HTMLElement;
};
type Item = { id: number; kind: "timer" | "reminder" | "task"; text: string; due: number | null; done: boolean };
type ModelChoice = { id: string; label: string; ready: boolean };

/** Messages sent along with a question (older ones drop off). */
const HISTORY = 12;
/** Pictures kept on this many of the latest picture messages. */
const IMAGE_TURNS = 2;
const MAX_IMAGES = 4;

const msgs: Msg[] = [];
let attachments: string[] = [];
let replying: Msg | null = null;
let replyId = 0;
let model = "auto";
let snipHotkey = "Ctrl+Alt+S";

// ---------------------------------------------------------------- layout

const app = document.getElementById("root")!;
app.className = "chat";
app.innerHTML = `
  <div class="card">
    <header data-tauri-drag-region>
      <canvas class="icon" width="24" height="24" data-tauri-drag-region></canvas>
      <b data-tauri-drag-region>Kiwi</b>
      <select class="model" title="Model"></select>
      <button class="ic agenda-btn" title="Toolbox (Pomodoro, timers, tasks...)">${icon("tools")}<span class="badge"></span></button>
      <button class="ic snip" title="Snip part of the screen">${icon("snip")}</button>
      <button class="ic new" title="New chat">${icon("new")}</button>
      <button class="ic close" title="Close (Esc)">${icon("close")}</button>
    </header>
    <section class="agenda" hidden>
      <div class="agenda-list"></div>
      <form class="agenda-add"><input placeholder="Add a task..." maxlength="200" /></form>
    </section>
    <main class="log"></main>
    <footer>
      <div class="atts"></div>
      <div class="composer">
        <button class="ic attach" title="Add a picture">${icon("attach")}</button>
        <textarea rows="1" placeholder="Ask Kiwi..." spellcheck="true"></textarea>
        <button class="send" title="Send (Enter)">${icon("send")}</button>
      </div>
      <input type="file" accept="image/*" multiple hidden />
    </footer>
  </div>`;

const $ = <T extends HTMLElement>(sel: string) => app.querySelector(sel) as T;
const log = $<HTMLElement>(".log");
const input = $<HTMLTextAreaElement>("textarea");
const sendBtn = $<HTMLButtonElement>(".send");
const atts = $<HTMLElement>(".atts");
const picker = $<HTMLSelectElement>(".model");
const file = $<HTMLInputElement>("input[type=file]");

function icon(name: string): string {
  const p: Record<string, string> = {
    snip: '<path d="M6 4v16M18 4v16M4 6h16M4 18h16" stroke-dasharray="2.5 2.5"/>',
    new: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    attach: '<path d="M4 16l4.5-4.5 3 3L15 11l5 5"/><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="9" r="1.6"/>',
    send: '<path d="M5 12h13M13 6l6 6-6 6"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/>',
    tools: '<rect x="3.5" y="8" width="17" height="11.5" rx="2"/><path d="M9 8V5.5h6V8M3.5 13h17"/>',
    agenda: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 2M9.5 3h5"/>',
    timer: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 2M9.5 3h5"/>',
    reminder: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    done: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p[name]}</svg>`;
}

// His little face in the header.
{
  const c = $<HTMLCanvasElement>(".icon");
  const g = c.getContext("2d")!;
  paint(g, bird({ ...restPose(), eyes: "happy" }), 0, 0, false);
}

// ---------------------------------------------------------------- text

function esc(t: string) {
  return t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function inline(t: string) {
  return t
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<i>$2</i>")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<i>$2</i>");
}

/** A safe little markdown: everything is escaped first, then a few marks. */
function render(md: string): string {
  const out: string[] = [];
  const parts = md.split(/```[^\n]*\n?/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      out.push(`<pre><code>${esc(part.replace(/\n$/, ""))}</code></pre>`);
      return;
    }
    let list: "ul" | "ol" | null = null;
    const close = () => {
      if (list) out.push(`</${list}>`);
      list = null;
    };
    let para: string[] = [];
    const flush = () => {
      if (para.length) out.push(`<p>${para.map((l) => inline(esc(l))).join("<br>")}</p>`);
      para = [];
    };
    for (const raw of part.split("\n")) {
      const line = raw.trimEnd();
      const h = line.match(/^#{1,4}\s+(.*)/);
      const ul = line.match(/^\s*[-*•]\s+(.*)/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
      if (!line.trim()) {
        flush();
        close();
      } else if (h) {
        flush();
        close();
        out.push(`<h4>${inline(esc(h[1]))}</h4>`);
      } else if (ul || ol) {
        flush();
        const want = ul ? "ul" : "ol";
        if (list !== want) {
          close();
          out.push(`<${want}>`);
          list = want;
        }
        out.push(`<li>${inline(esc((ul ?? ol)![1]))}</li>`);
      } else {
        close();
        para.push(line);
      }
    }
    flush();
    close();
  });
  return out.join("");
}

// ---------------------------------------------------------------- messages

function nearBottom() {
  return log.scrollHeight - log.scrollTop - log.clientHeight < 60;
}
function toBottom() {
  log.scrollTop = log.scrollHeight;
}

function emptyState() {
  if (msgs.length) return;
  log.innerHTML = `
    <div class="empty">
      <p>Hi! Ask me anything.</p>
      <p class="hint">Try "set a timer for 25 minutes", "remind me at 6 to call mom",
      "open Spotify" or "what's the latest on GLP-1 drugs?".</p>
      <p class="hint">Snip part of your screen with <kbd>${esc(snipHotkey || "the snip button")}</kbd>
      and ask about it, or paste or drop a picture here.</p>
    </div>`;
}

function draw(m: Msg) {
  if (!m.el) {
    log.querySelector(".empty")?.remove();
    m.el = document.createElement("div");
    m.el.className = `msg ${m.role}`;
    log.append(m.el);
  }
  const stick = nearBottom();
  const imgs = m.images.map((src) => `<img src="${src}" alt="">`).join("");
  let body: string;
  const chips = (m.actions ?? []).map((a) => `<span class="chip${a.startsWith("Couldn't") || a.startsWith("Held") ? " bad" : ""}">${esc(a)}</span>`).join("");
  const chipRow = chips ? `<div class="chips">${chips}</div>` : "";
  const status = m === replying && m.status ? `<div class="status">${esc(m.status)}</div>` : "";
  if (m.role === "user") body = `${imgs ? `<div class="imgs">${imgs}</div>` : ""}${m.text ? `<div class="text">${esc(m.text)}</div>` : ""}`;
  else if (!m.text && !m.error) body = `${chipRow}<div class="text typing"><i></i><i></i><i></i></div>${status}`;
  else {
    body = `${chipRow}<div class="text">${render(m.text)}${m.error ? `<p class="err">${esc(m.error)}</p>` : ""}</div>`;
    if (m.model || (m.text && m !== replying))
      body += status + `<div class="meta">${m.model ? `<span>${esc(m.model)}</span>` : ""}${m.text ? `<button class="copy">Copy</button>` : ""}</div>`;
  }
  m.el.innerHTML = body;
  m.el.querySelector(".copy")?.addEventListener("click", (e) => {
    void navigator.clipboard.writeText(m.text);
    (e.target as HTMLElement).textContent = "Copied";
  });
  for (const img of m.el.querySelectorAll("img")) img.addEventListener("load", () => stick && toBottom());
  if (stick || m.role === "user") toBottom();
}

let drawFrame = 0;
function drawSoon(m: Msg) {
  if (drawFrame) return;
  drawFrame = requestAnimationFrame(() => {
    drawFrame = 0;
    draw(m);
  });
}

function setBusy(on: boolean) {
  sendBtn.innerHTML = icon(on ? "stop" : "send");
  sendBtn.title = on ? "Stop" : "Send (Enter)";
  sendBtn.classList.toggle("stop", on);
  updateSend();
}

function updateSend() {
  sendBtn.disabled = !replying && !input.value.trim() && !attachments.length;
}

/** What goes to the model: recent turns, pictures only on the latest ones. */
function outgoing() {
  const recent = msgs.filter((m) => m !== replying && (m.text || m.images.length)).slice(-HISTORY);
  let keep = IMAGE_TURNS;
  const out = [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i];
    let images: string[] = [];
    if (m.images.length && keep > 0) {
      images = m.images;
      keep--;
    }
    const text = m.text || (m.images.length ? "What is this? Explain it simply." : "");
    out.unshift({ role: m.role === "user" ? "user" : "assistant", text, images });
  }
  return out;
}

async function send() {
  if (replying) return stop();
  const text = input.value.trim();
  if (!text && !attachments.length) return;
  msgs.push({ role: "user", text, images: attachments });
  draw(msgs[msgs.length - 1]);
  input.value = "";
  attachments = [];
  drawAtts();
  autosize();
  const reply: Msg = { role: "kiwi", text: "", images: [] };
  replying = reply;
  replyId++;
  msgs.push(reply);
  draw(reply);
  setBusy(true);
  if (!inTauri) return demoReply(reply);
  await invoke("chat_send", { id: replyId, model, messages: outgoing() });
}

function stop() {
  if (!replying) return;
  void invoke("chat_stop");
  finish(replying, "", replying.text ? undefined : "Stopped.");
}

function finish(m: Msg, label: string, error?: string) {
  if (replying !== m) return;
  replying = null;
  m.model = label;
  m.error = error;
  if (!m.text && !error) m.error = "No answer came back. Try again?";
  cancelAnimationFrame(drawFrame);
  drawFrame = 0;
  draw(m);
  setBusy(false);
  input.focus();
}

function newChat() {
  if (replying) stop();
  msgs.length = 0;
  log.innerHTML = "";
  emptyState();
  input.focus();
}

// ---------------------------------------------------------------- pictures

async function shrinkImage(blob: Blob): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return c.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}

function attach(url: string) {
  if (attachments.length >= MAX_IMAGES) attachments.shift();
  attachments.push(url);
  drawAtts();
}

async function attachFiles(files: Iterable<File>) {
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    const url = await shrinkImage(f);
    if (url) attach(url);
  }
  input.focus();
}

function drawAtts() {
  atts.replaceChildren(
    ...attachments.map((src, i) => {
      const d = document.createElement("div");
      d.className = "att";
      d.innerHTML = `<img src="${src}" alt=""><button title="Remove">${icon("close")}</button>`;
      d.querySelector("button")!.addEventListener("click", () => {
        attachments.splice(i, 1);
        drawAtts();
      });
      return d;
    }),
  );
  atts.classList.toggle("on", attachments.length > 0);
  updateSend();
}

// ---------------------------------------------------------------- composer

function autosize() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  updateSend();
}

input.addEventListener("input", autosize);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void send();
  }
});
input.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (files.length) {
    e.preventDefault();
    void attachFiles(files);
  }
});
app.addEventListener("dragover", (e) => {
  e.preventDefault();
  app.classList.add("drop");
});
app.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) app.classList.remove("drop");
});
app.addEventListener("drop", (e) => {
  e.preventDefault();
  app.classList.remove("drop");
  if (e.dataTransfer?.files.length) void attachFiles(e.dataTransfer.files);
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (replying) stop();
    else void invoke("chat_close");
  }
});

sendBtn.addEventListener("click", () => void send());
$<HTMLButtonElement>(".attach").addEventListener("click", () => file.click());
file.addEventListener("change", () => {
  if (file.files) void attachFiles(file.files);
  file.value = "";
});
$<HTMLButtonElement>(".snip").addEventListener("click", () => void invoke("chat_snip"));
$<HTMLButtonElement>(".new").addEventListener("click", newChat);
$<HTMLButtonElement>(".close").addEventListener("click", () => void invoke("chat_close"));
picker.addEventListener("change", () => {
  model = picker.value;
  try {
    localStorage.setItem("kiwi.chatModel", model);
  } catch {
    /* fine without it */
  }
});

async function loadModels(fallback: string) {
  const list = (await invoke<ModelChoice[]>("chat_models")) ?? [
    { id: "auto", label: "Auto (best free model)", ready: true },
    { id: "offline", label: "On this laptop", ready: true },
  ];
  let saved: string | null = null;
  try {
    saved = localStorage.getItem("kiwi.chatModel");
  } catch {
    /* fine without it */
  }
  picker.replaceChildren(
    ...list.map((m) => {
      const o = document.createElement("option");
      o.value = m.id;
      const label = m.id === "auto" ? "Auto" : m.label;
      o.textContent = m.ready ? label : `${label} (no key)`;
      o.title = m.label;
      o.disabled = !m.ready;
      return o;
    }),
  );
  const ok = (id: string | null) => !!id && list.some((m) => m.id === id && m.ready);
  model = ok(saved) ? saved! : ok(fallback) ? fallback : "auto";
  picker.value = model;
}

// ---------------------------------------------------------------- agenda

const agendaEl = $<HTMLElement>(".agenda");
const agendaList = $<HTMLElement>(".agenda-list");
const agendaBtn = $<HTMLButtonElement>(".agenda-btn");
const agendaInput = $<HTMLInputElement>(".agenda-add input");
let items: Item[] = [];
let agendaTick = 0;

function left(due: number) {
  const s = Math.max(0, Math.round((due - Date.now()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}

function when(due: number) {
  const d = new Date(due);
  const now = new Date();
  const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return t;
  if (days === 1) return `tomorrow ${t}`;
  return `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} ${t}`;
}

function drawAgenda() {
  const open = items.filter((i) => !i.done).length;
  const badge = agendaBtn.querySelector(".badge") as HTMLElement;
  badge.textContent = open ? String(open) : "";
  if (agendaEl.hidden) return;
  if (!items.length) {
    agendaList.innerHTML = `<p class="none">No timers, reminders or tasks. Try "set a timer for 25 minutes" or "remind me at 6 to call mom".</p>`;
    return;
  }
  agendaList.innerHTML = items
    .map((i) => {
      const lead =
        i.kind === "task"
          ? `<button class="tick${i.done ? " on" : ""}" data-tick="${i.id}" title="${i.done ? "Not done" : "Done"}">${i.done ? icon("check") : ""}</button>`
          : `<span class="kind">${icon(i.kind)}</span>`;
      const sub =
        i.kind === "timer" && i.due ? `<span class="due live" data-due="${i.due}">${left(i.due)}</span>` : i.due ? `<span class="due">${esc(when(i.due))}</span>` : "";
      const text = i.kind === "timer" && (i.text === "Timer" || !i.text) ? "Timer" : esc(i.text);
      return `<div class="item${i.done ? " done" : ""}">${lead}<span class="what">${text}</span>${sub}<button class="ic x" data-x="${i.id}" title="Remove">${icon("close")}</button></div>`;
    })
    .join("");
}

async function loadAgenda() {
  items = (await invoke<Item[]>("agenda_list")) ?? [];
  drawAgenda();
}

// The old in-chat agenda list (kept for its badge; the button opens the toolbox now).
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function toggleAgenda(show = agendaEl.hidden) {
  agendaEl.hidden = !show;
  agendaBtn.classList.toggle("on", show);
  clearInterval(agendaTick);
  if (show) {
    void loadAgenda();
    agendaTick = window.setInterval(() => {
      for (const el of agendaList.querySelectorAll<HTMLElement>(".live")) el.textContent = left(Number(el.dataset.due));
    }, 1000);
  }
}

agendaBtn.addEventListener("click", () => void invoke("open_toolbox"));
agendaList.addEventListener("click", (e) => {
  const t = (e.target as HTMLElement).closest("button");
  if (!t) return;
  if (t.dataset.tick) {
    const it = items.find((i) => i.id === Number(t.dataset.tick));
    if (it) void invoke("agenda_done", { id: it.id, done: !it.done });
  } else if (t.dataset.x) void invoke("agenda_remove", { id: Number(t.dataset.x) });
});
$<HTMLFormElement>(".agenda-add").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = agendaInput.value.trim();
  if (!text) return;
  agendaInput.value = "";
  void invoke("agenda_add_task", { text });
});

// ---------------------------------------------------------------- wiring

async function connect() {
  const { listen } = await import("@tauri-apps/api/event");
  const st = await invoke<{ chatModel?: string; snipHotkey?: string }>("get_settings");
  snipHotkey = st?.snipHotkey ?? snipHotkey;
  await loadModels(st?.chatModel ?? "auto");
  emptyState();
  await listen<{ id: number; text: string }>("chat://delta", (e) => {
    const m = replying;
    if (!m || e.payload.id !== replyId) return;
    m.text += e.payload.text;
    if (e.payload.text.trim()) m.status = undefined;
    drawSoon(m);
  });
  await listen<{ id: number; text: string }>("chat://status", (e) => {
    const m = replying;
    if (!m || e.payload.id !== replyId) return;
    m.status = e.payload.text;
    drawSoon(m);
  });
  await listen<{ id: number; text: string }>("chat://action", (e) => {
    const m = replying;
    if (!m || e.payload.id !== replyId) return;
    (m.actions ??= []).push(e.payload.text);
    m.status = undefined;
    drawSoon(m);
  });
  await listen("kiwi://agenda", () => void loadAgenda());
  void loadAgenda();
  await listen<{ id: number; model: string; error: string | null }>("chat://done", (e) => {
    const m = replying;
    if (!m || e.payload.id !== replyId) return;
    finish(m, e.payload.model, e.payload.error ?? undefined);
  });
  await listen<boolean>("chat://opened", async (e) => {
    const st = await invoke<{ chatModel?: string; snipHotkey?: string }>("get_settings");
    snipHotkey = st?.snipHotkey ?? snipHotkey;
    await loadModels(st?.chatModel ?? "auto"); // a key may have been added since
    emptyState();
    if (e.payload) {
      const url = await invoke<string | null>("chat_take_snip");
      if (url) attach(url);
    }
    input.focus();
  });
  input.focus();
}

function demoReply(m: Msg) {
  const text =
    "Cardiac output is **heart rate × stroke volume**.\n\n- Rate goes up with sympathetic drive\n- Stroke volume follows preload, afterload and contractility\n\nSo both matter here.";
  let i = 0;
  const t = window.setInterval(() => {
    if (replying !== m) return clearInterval(t);
    m.text = text.slice(0, (i += 6));
    drawSoon(m);
    if (i >= text.length) {
      clearInterval(t);
      finish(m, "Demo · no model");
    }
  }, 50);
}

if (inTauri) void connect();
else {
  document.body.style.background = "#5a6b7a";
  void loadModels("auto").then(emptyState);
}
