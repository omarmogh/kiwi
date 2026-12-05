/// <reference types="vite/client" />
import "../shared/pixel.css";
import "./phone.css";
import NoSleep from "nosleep.js";
import { Scene } from "./scene";
import { label, preview, type Grade, type Memory } from "../tools/fsrs";
import { pxHtml } from "../shared/pxicons";
import { examLeft, upcoming, type Exam } from "../shared/exams";

/**
 * Kiwiti's phone holder: widgets that drive the laptop (clock, music, Pomodoro,
 * timers, stopwatch) and Kiwiti's side, where he plays and naps. The camera
 * button sends a photo to the laptop's Snip Vault, tagged "phone".
 *
 * Battery first: nothing animates for its own sake. Times are recomputed
 * from timestamps once a second (ten times a second only for a running,
 * visible stopwatch); the laptop pushes changes over one Server-Sent Events
 * stream, so the phone never polls.
 */

// ---------------------------------------------------------------- types

type Pomo = { phase: string; ends: number; length: number; paused: number | null; round: number; label: string };
type Watch = { start: number; paused: number | null; laps: number[] };
type Focus = {
  prefs: { focus_min: number; short_min: number; long_min: number; rounds: number };
  pomo: Pomo | null;
  watch: Watch | null;
  today: { minutes: number; pomodoros: number };
  now: number;
};
type Item = { done?: boolean; id: number; kind: string; text: string; due: number | null; length: number | null; paused: number | null };
type Now = {
  key: string; title: string; artist: string; album: string; app: string; playing: boolean;
  position: number; duration: number; sampled: number; can_seek: boolean; can_next: boolean; can_prev: boolean; art: string | null;
};
type State = { now: number; where: "laptop" | "phone"; np: Now | null; focus: Focus; timers: Item[]; soon: Item[]; tasks?: Item[] };

// ---------------------------------------------------------------- pairing + connection

const KEY = "kiwi.phone.k";
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} },
};
const fromHash = new URLSearchParams(location.hash.slice(1)).get("k");
if (fromHash) store.set(KEY, fromHash);
const key = fromHash || store.get(KEY) || "";
// Keep the code in the address: iOS gives a home-screen app its own storage,
// so the saved link itself has to carry the pairing.
if (key && !fromHash) history.replaceState(null, "", `${location.pathname}#k=${key}`);

let st: State | null = null;
let skew = 0; // laptop clock minus phone clock
const now = () => Date.now() + skew;

async function cmd(c: string, a: Record<string, unknown> = {}) {
  touch();
  try {
    const r = await fetch(`/api/cmd?k=${encodeURIComponent(key)}`, { method: "POST", body: JSON.stringify({ c, a }) });
    if (r.status === 401) return showPair();
  } catch {
    setOnline(false);
  }
}

/** A command whose answer we need (the cards). */
async function ask<T>(c: string, a: Record<string, unknown> = {}): Promise<T | null> {
  touch();
  try {
    const r = await fetch(`/api/cmd?k=${encodeURIComponent(key)}`, { method: "POST", body: JSON.stringify({ c, a }) });
    if (r.status === 401) return showPair(), null;
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    setOnline(false);
    return null;
  }
}

let es: EventSource | null = null;
let retry = 0;
function connect() {
  if (!key) return showPair();
  es?.close();
  es = new EventSource(`/api/events?k=${encodeURIComponent(key)}`);
  es.onmessage = (e) => {
    if (!e.data) return;
    retry = 0;
    setOnline(true);
    const m = JSON.parse(e.data);
    if (m.t === "state") onState(m as State);
    else if (m.t === "alarm") onAlarm(m.text);
    else if (m.t === "file") onFile(m.name, m.size);
  };
  es.onerror = () => {
    setOnline(false);
    if (es?.readyState === EventSource.CLOSED) {
      // Closed for good: wrong code, or the laptop went away. Find out which.
      fetch(`/api/cmd?k=${encodeURIComponent(key)}`, { method: "POST", body: '{"c":"ping"}' })
        .then((r) => (r.status === 401 ? showPair() : later()))
        .catch(later);
    }
  };
}
function later() {
  retry = Math.min(retry + 1, 6);
  setTimeout(connect, 1500 * retry);
}
document.addEventListener("visibilitychange", () => {
  // iOS freezes the page when the screen locks; reconnect on return.
  if (document.visibilityState === "visible") {
    if (!es || es.readyState === EventSource.CLOSED) connect();
    wake.reacquire();
    tick();
  }
});

// ---------------------------------------------------------------- helpers

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function fmt(ms: number, cs = false) {
  ms = Math.max(0, ms);
  const t = cs ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const base = h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  return cs ? `${base}<small>.${String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}</small>` : base;
}
const timerLeft = (t: Item) => (t.paused != null ? t.paused : (t.due ?? now()) - now());
const timerFrac = (t: Item) => Math.min(1, Math.max(0, timerLeft(t) / (t.length || Math.max(timerLeft(t), 1))));
const pomoLeft = (p: Pomo) => (p.paused != null ? p.paused : p.ends - now());
const watchMs = (w: Watch) => (w.paused != null ? w.paused : now() - w.start);
const musicPos = (n: Now) => {
  const p = n.position + (n.playing ? now() - n.sampled : 0);
  return n.duration ? Math.min(p, n.duration) : p;
};
const phaseName = (p: Pomo) => (p.phase === "focus" ? "Focus" : p.phase === "long" ? "Long break" : "Break");

const ICON = {
  play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="5.5" y="4" width="4.5" height="16" rx="1.4"/><rect x="14" y="4" width="4.5" height="16" rx="1.4"/></svg>`,
  next: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 5.6v12.8a1 1 0 0 0 1.55.83L15 12.83a1 1 0 0 0 0-1.66L5.55 4.77A1 1 0 0 0 4 5.6z"/><rect x="16.5" y="4.5" width="3.5" height="15" rx="1.2"/></svg>`,
  prev: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20 5.6v12.8a1 1 0 0 1-1.55.83L9 12.83a1 1 0 0 1 0-1.66l9.45-6.4A1 1 0 0 1 20 5.6z"/><rect x="4" y="4.5" width="3.5" height="15" rx="1.2"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="5.5" y="5.5" width="13" height="13" rx="2.5"/></svg>`,
  skip: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5l7 7-7 7M13 5l7 7-7 7"/></svg>`,
  x: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  flag: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>`,
  reset: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5"/></svg>`,
};

function dial(frac: number, cls: string, time: string, sub: string, id: string) {
  const r = 58, c = 2 * Math.PI * r;
  return `<div class="dial ${cls}"><svg viewBox="0 0 132 132"><circle class="track" cx="66" cy="66" r="${r}"/><circle class="bar" data-dial="${id}" data-c="${c}" cx="66" cy="66" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}"/></svg>
    <div class="mid"><b class="num" data-t="${id}">${time}</b><span>${esc(sub)}</span></div></div>`;
}

// ---------------------------------------------------------------- layout

type PageId = "clock" | "music" | "focus" | "timer" | "watch" | "cards" | "tasks" | "exams" | "vault";
const ALL: [PageId, string][] = [
  ["clock", "Clock"], ["music", "Music"], ["focus", "Pomodoro"], ["timer", "Timer"], ["watch", "Stopwatch"],
  ["cards", "Flashcards"], ["tasks", "Tasks"], ["exams", "Exam countdown"], ["vault", "Vault"],
];
/** Which widgets show, in order (saved on this phone). */
let order: PageId[] = (() => {
  try {
    const v = JSON.parse(store.get("kiwi.phone.widgets") || "null") as PageId[] | null;
    const ok = v?.filter((x) => ALL.some(([id]) => id === x));
    if (ok?.length) return ok;
  } catch {}
  return ALL.map(([id]) => id);
})();

document.body.innerHTML = `
  <canvas id="scene"></canvas>
  <div id="app">
    <section id="widgets">
      <div id="toast"></div>
      <div id="pager">
        ${ALL.map(([id]) => `<div class="page ${id}" data-page="${id}"></div>`).join("")}
      </div>
      <div class="dotrow"><div class="dots"></div><button id="editw" title="Edit widgets">${pxHtml("gear", 16)}</button></div>
    </section>
    <section id="nest">
      <div id="status"><i></i><span>Looking for your laptop…</span></div>
      <div id="toys">
        <button data-toy="photo" title="Photo to Vault">${pxHtml("studio", 22)}</button>
        <button data-toy="gallery" title="Gallery to Vault">${pxHtml("folder", 22)}</button>
        <button data-toy="feed" title="Feed him">${pxHtml("leaf", 22)}</button>
        <button data-toy="ball" title="Ball">${pxHtml("star", 22)}</button>
        <button data-toy="sleep" title="Bedtime">${pxHtml("moon", 22)}</button>
        <button data-toy="send" title="Send to laptop">${pxHtml("home", 22)}</button>
      </div>
      <input id="cam" type="file" accept="image/*" capture="environment" hidden />
      <input id="gal" type="file" accept="image/*" multiple hidden />
      <div id="away"><p class="px">Kiwiti's on your laptop</p><button class="btn wide go" data-call>Call Kiwiti</button></div>
    </section>
  </div>`;

const pager = $("#pager");
const P = Object.fromEntries([...pager.querySelectorAll<HTMLElement>(".page")].map((p) => [p.dataset.page!, p])) as Record<PageId, HTMLElement>;
const dots = $(".dots");
/** Puts the chosen widgets in the pager, in order; the rest wait off-page. */
function layoutPages() {
  for (const [id] of ALL) if (!order.includes(id)) P[id].remove();
  for (const id of order) pager.append(P[id]);
  dots.innerHTML = order.map(() => "<i></i>").join("");
}
layoutPages();
let pageIx = Math.min(order.length - 1, Number(store.get("kiwi.phone.page") || 0));
const curId = () => order[pageIx];
requestAnimationFrame(() => pager.scrollTo({ left: pageIx * pager.clientWidth }));
pager.addEventListener("scroll", () => {
  const i = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
  if (i !== pageIx) {
    pageIx = i;
    store.set("kiwi.phone.page", String(i));
    syncDots();
    tick();
    scheduleFast();
    if (curId() === "vault") loadVault(); // fresh every time you swipe to it
    if (curId() === "exams") loadExams();
  }
}, { passive: true });
dots.addEventListener("click", (e) => {
  const i = [...dots.children].indexOf(e.target as Element);
  if (i >= 0) goPage(i);
});
function goPage(i: number) {
  pager.scrollTo({ left: i * pager.clientWidth, behavior: "smooth" });
}
addEventListener("resize", () => {
  pager.scrollTo({ left: pageIx * pager.clientWidth });
  scene.resize();
});

function syncDots() {
  const live: Partial<Record<PageId, boolean>> = {
    music: !!st?.np?.playing, focus: !!st?.focus.pomo, timer: !!st?.timers.length, watch: !!st?.focus.watch,
    cards: !!cards.total, tasks: !!st?.tasks?.some((t) => !t.done),
  };
  [...dots.children].forEach((d, i) => {
    d.classList.toggle("on", i === pageIx);
    d.classList.toggle("live", !!live[order[i]]);
  });
}

// ---------------------------------------------------------------- widgets

let selTimer: number | null = null;

function renderClock() {
  P.clock.innerHTML = `<div class="k px">Kiwiti</div><div class="time num" data-t="clock"></div><div class="date" data-t="date"></div><div class="next"></div>`;
  renderNext();
}
function renderNext() {
  const box = P.clock.querySelector(".next");
  if (!box || !st) return;
  const out: string[] = [];
  const p = st.focus.pomo;
  if (p) out.push(`<span class="chip"><i style="background:var(--${p.phase === "focus" ? "tomato" : "break"})"></i>${phaseName(p)} <b class="num" data-t="pomo">${fmt(pomoLeft(p))}</b></span>`);
  const t = soonest();
  if (t) out.push(`<span class="chip"><i></i>${esc(t.text && t.text !== "Timer" ? t.text : "Timer")} <b class="num" data-t="timer-${t.id}">${fmt(timerLeft(t))}</b></span>`);
  if (st.np?.playing) out.push(`<span class="chip"><i style="background:rgb(var(--tint))"></i>${esc(st.np.title)}</span>`);
  for (const r of st.soon.slice(0, out.length ? 1 : 2))
    out.push(`<span class="chip muted">${new Date(r.due! - skew).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · ${esc(r.text)}</span>`);
  box.innerHTML = out.join("");
}
const soonest = () => (st ? [...st.timers].sort((a, b) => timerLeft(a) - timerLeft(b))[0] : undefined);

function renderMusic() {
  const n = st?.np;
  if (!n) {
    P.music.classList.add("stopped");
    P.music.innerHTML = `<div class="empty"><div style="font-size:40px">♪</div><div>Nothing playing on your laptop</div></div>`;
    return;
  }
  P.music.classList.toggle("stopped", !n.playing);
  const art = n.art ? `background-image:url('${n.art}')` : "";
  P.music.innerHTML = `<div class="bg" style="${art}"></div><div class="shade"></div><div class="in">
    <div class="art" style="${art}"></div>
    <div class="meta"><div class="k">${n.playing ? "Now playing" : "Paused"} · ${esc(n.app)}</div>
      <div class="t">${esc(n.title)}</div><div class="a">${esc(n.artist || n.album)}</div>
      ${n.duration ? `<div class="bar" data-seek><div><i data-t="prog"></i></div></div><div class="times num"><span data-t="pos"></span><span>${fmt(n.duration)}</span></div>` : ""}
      <div class="ctl"><button class="btn" data-m="prev" ${n.can_prev ? "" : "disabled style=opacity:.3"}>${ICON.prev}</button>
        <button class="btn big" data-m="play_pause">${n.playing ? ICON.pause : ICON.play}</button>
        <button class="btn" data-m="next" ${n.can_next ? "" : "disabled style=opacity:.3"}>${ICON.next}</button></div></div></div>`;
}

function renderFocus() {
  const f = st?.focus;
  if (!f) return;
  const p = f.pomo;
  const today = `${Math.round(f.today.minutes)} min focused today · ${f.today.pomodoros} 🍅`;
  if (!p) {
    P.focus.classList.remove("paused");
    P.focus.innerHTML = `<div class="k">Pomodoro</div>${dial(1, "focus", fmt(f.prefs.focus_min * 60000), "ready", "pomo")}
      <div class="ctl"><button class="btn wide go" data-p="start">${ICON.play} Focus</button></div><div class="muted" style="margin-top:10px;font-size:13px">${today}</div>`;
    return;
  }
  const paused = p.paused != null;
  P.focus.classList.toggle("paused", paused);
  const rounds = Array.from({ length: f.prefs.rounds }, (_, i) => `<i class="${i + 1 < p.round || (i + 1 === p.round && p.phase !== "focus") ? "done" : i + 1 === p.round ? "now" : ""}"></i>`).join("");
  P.focus.innerHTML = `<div class="k" style="color:var(--${p.phase === "focus" ? "tomato" : "break"})">${phaseName(p)}${paused ? " · paused" : ""}</div>
    ${dial(Math.max(0, pomoLeft(p)) / p.length, p.phase === "focus" ? "focus" : "break", fmt(pomoLeft(p)), p.label || `Round ${p.round}`, "pomo")}
    <div class="rounds">${rounds}</div>
    <div class="ctl"><button class="btn red" data-p="stop">${ICON.stop}</button>
      <button class="btn big" data-p="${paused ? "resume" : "pause"}">${paused ? ICON.play : ICON.pause}</button>
      <button class="btn" data-p="skip">${ICON.skip}</button></div>`;
}

function renderTimer() {
  const ts = st ? [...st.timers].sort((a, b) => timerLeft(a) - timerLeft(b)) : [];
  const t = ts.find((x) => x.id === selTimer) ?? ts[0];
  const quick = `<div class="chips">${[1, 3, 5, 10, 15, 25, 45, 60].map((m) => `<button data-start="${m}">${m}m</button>`).join("")}</div>`;
  if (!t) {
    P.timer.classList.remove("paused");
    P.timer.innerHTML = `<div class="k">Timer</div>${dial(0, "", "0:00", "pick one", "none")}${quick}`;
    return;
  }
  const paused = t.paused != null;
  P.timer.classList.toggle("paused", paused);
  const others = ts.length > 1
    ? `<div class="list">${ts.map((x) => `<button class="${x.id === t.id ? "on" : ""}" data-sel="${x.id}"><span>${esc(x.text && x.text !== "Timer" ? x.text : "Timer")}</span><b class="num" data-t="timer-${x.id}">${fmt(timerLeft(x))}</b></button>`).join("")}</div>`
    : "";
  P.timer.innerHTML = `<div class="k">${esc(t.text && t.text !== "Timer" ? t.text : "Timer")}${paused ? " · paused" : ""}</div>
    ${dial(timerFrac(t), "", fmt(timerLeft(t)), t.length ? `of ${fmt(t.length)}` : "", `timer-${t.id}`)}
    <div class="ctl"><button class="btn red" data-t-act="cancel" data-id="${t.id}">${ICON.x}</button>
      <button class="btn big" data-t-act="${paused ? "resume" : "pause"}" data-id="${t.id}">${paused ? ICON.play : ICON.pause}</button>
      <button class="btn" data-t-act="add" data-id="${t.id}" style="font-weight:700;font-size:14px">+1m</button></div>${others || ""}`;
  selTimer = t.id;
}

function renderWatch() {
  const w = st?.focus.watch;
  const run = w && w.paused == null;
  const laps = w?.laps ?? [];
  P.watch.innerHTML = `<div class="k" style="color:var(--gold)">Stopwatch</div>
    <div class="big num" data-t="watch">${fmt(w ? watchMs(w) : 0, true)}</div>
    <div class="laps num">${laps.slice(-3).reverse().map((l, i) => `<span>Lap ${laps.length - i} · ${fmt(l - (laps[laps.length - i - 2] ?? 0), true).replace(/<\/?small>/g, "")}</span>`).join("")}</div>
    <div class="ctl">${w ? `<button class="btn" data-w="${run ? "lap" : "reset"}">${run ? ICON.flag : ICON.reset}</button>` : ""}
      <button class="btn big ${run ? "" : "go"}" data-w="${!w ? "start" : run ? "pause" : "resume"}">${run ? ICON.pause : ICON.play}</button></div>`;
}

// ---------------------------------------------------------------- flashcards

/** Review due flashcards on the phone; grades go straight back to the laptop's decks. */
type PCard = Memory & { id: string; f: string; b: string; cl?: number; fi?: string; bi?: string };
type DueCard = { deck: string; card: PCard };
const cards = { loaded: false, total: 0, queue: [] as DueCard[], ret: {} as Record<string, number>, flipped: false, done: 0 };

async function loadCards() {
  const r = await ask<{ decks: { id: string; retention?: number }[]; total: number; due: DueCard[] }>("cards");
  if (!r) return;
  cards.loaded = true;
  cards.total = r.total;
  cards.queue = r.due;
  cards.ret = Object.fromEntries(r.decks.map((d) => [d.id, d.retention ?? 0.9]));
  cards.flipped = false;
  renderCards();
  syncDots();
}

const CLOZE = /\{\{(?:c(\d+)::)?([^}]*?)(?:::([^}]*))?\}\}/g;
function face(c: PCard, back: boolean) {
  const img = back ? c.bi : c.fi;
  let text: string;
  if (/\{\{[^}]+\}\}/.test(c.f)) {
    const n = c.cl ?? 0;
    text = esc(c.f).replace(CLOZE, (_m, k, a, hint) =>
      n === 0 || (k ? +k : 0) === n ? (back ? `<mark>${a}</mark>` : `<span class="cz">[${hint || "…"}]</span>`) : a);
    if (back && c.b) text += `<small>${esc(c.b)}</small>`;
  } else text = esc(back ? c.b : c.f);
  return `<div class="txt">${text}</div>${img && img.startsWith("data:image/") ? `<img src="${img}" alt="" />` : ""}`;
}

function renderCards() {
  const head = `<div class="k" style="color:var(--kiwi)">${pxHtml("cards", 16)} Flashcards</div>`;
  if (!cards.loaded) {
    P.cards.innerHTML = `${head}<div class="mid-msg"><p>Review your due cards here.</p><button class="btn wide go" data-c="load">Load due cards</button></div>`;
    return;
  }
  const it = cards.queue[0];
  if (!it) {
    P.cards.innerHTML = `${head}<div class="mid-msg"><p class="px">${cards.done ? `Done! ${cards.done} reviewed.` : "Nothing due. Nice work."}</p><button class="btn wide" data-c="load">Check again</button></div>`;
    return;
  }
  const c = it.card;
  const out = preview(c, cards.ret[it.deck] ?? 0.9, now());
  P.cards.innerHTML = `${head}<div class="left small">${cards.total - cards.done} due</div>
    <div class="fc ${cards.flipped ? "flip" : ""}" data-c="flip">
      <div class="q">${face(c, false)}</div>
      ${cards.flipped ? `<div class="a">${face(c, true)}</div>` : `<div class="hint">Tap to show the answer</div>`}
    </div>
    <div class="grades">${cards.flipped
      ? (["Again", "Hard", "Good", "Easy"] as const).map((l, i) => `<button class="g g${i}" data-c="g${i + 1}">${l}<small>${label(out[(i + 1) as Grade], now())}</small></button>`).join("")
      : ""}</div>`;
}

async function gradeCard(g: Grade) {
  const it = cards.queue.shift();
  if (!it) return;
  const next = preview(it.card, cards.ret[it.deck] ?? 0.9, now())[g];
  cards.flipped = false;
  cards.done++;
  // A miss comes back at the end of this session.
  if (g === 1) cards.queue.push({ deck: it.deck, card: next }), cards.done--;
  renderCards();
  syncDots();
  await ask("grade", { deck: it.deck, card: next });
  if (!cards.queue.length && cards.total > cards.done) loadCards();
}

function renderAll() {
  renderClock();
  renderMusic();
  renderFocus();
  renderTimer();
  renderWatch();
  renderCards();
  renderTasks();
  renderExams();
  renderVault();
  syncDots();
  tick();
}

/** Text and rings that change with time. Cheap: only touches what's on screen. */
function tick() {
  const set = (sel: string, html: string) =>
    document.querySelectorAll<HTMLElement>(`[data-t="${sel}"]`).forEach((e) => e.innerHTML !== html && (e.innerHTML = html));
  const d = new Date();
  set("clock", d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M/i, ""));
  set("date", d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" }));
  if (!st) return;
  const p = st.focus.pomo;
  if (p) {
    set("pomo", fmt(pomoLeft(p)));
    ring("pomo", Math.max(0, pomoLeft(p)) / p.length);
  }
  for (const t of st.timers) {
    set(`timer-${t.id}`, fmt(timerLeft(t)));
    ring(`timer-${t.id}`, timerFrac(t));
  }
  const w = st.focus.watch;
  if (w) set("watch", fmt(watchMs(w), true));
  const n = st.np;
  if (n && n.duration && !seeking) {
    set("pos", fmt(musicPos(n)));
    const bar = document.querySelector<HTMLElement>('[data-t="prog"]');
    if (bar) bar.style.width = `${(musicPos(n) / n.duration) * 100}%`;
  }
}
function ring(id: string, frac: number) {
  document.querySelectorAll<SVGCircleElement>(`[data-dial="${id}"]`).forEach((c) => {
    c.style.strokeDashoffset = String(Number(c.dataset.c) * (1 - frac));
  });
}

// Once a second, aligned to the clock; ten times a second while a visible stopwatch runs.
let fast = 0;
function second() {
  tick();
  setTimeout(second, 1000 - (Date.now() % 1000) + 5);
}
second();
function scheduleFast() {
  clearInterval(fast);
  const w = st?.focus.watch;
  if (curId() === "watch" && w && w.paused == null && !document.body.classList.contains("dim")) fast = window.setInterval(tick, 100);
}

// ---------------------------------------------------------------- state from the laptop

let lastKey = "";
let lastTimers = 0;
let lastPomo = "";
function onState(s: State) {
  const prev = st;
  skew = s.now - Date.now();
  st = s;
  // A peek, like the laptop's island: a new song, a timer or a Pomodoro starting.
  if (prev) {
    if (s.np?.playing && s.np.key !== lastKey && lastKey !== "") toastSong(s.np);
    if (s.timers.length > lastTimers) {
      const t = s.timers[s.timers.length - 1];
      toast("⏲️", t.text && t.text !== "Timer" ? t.text : "Timer started", fmt(timerLeft(t)), "timer");
    }
    const pk = s.focus.pomo ? s.focus.pomo.phase + s.focus.pomo.round : "";
    if (pk && pk !== lastPomo) toast("🍅", `${phaseName(s.focus.pomo!)} started`, fmt(pomoLeft(s.focus.pomo!)), "focus");
  }
  if (s.np?.key) lastKey = s.np.key;
  else if (!prev) lastKey = "-";
  lastTimers = s.timers.length;
  lastPomo = s.focus.pomo ? s.focus.pomo.phase + s.focus.pomo.round : "";
  if (s.np?.art && s.np.key !== tintFor) setTint(s.np.art, s.np.key);
  renderAll();
  scheduleFast();
  document.body.classList.toggle("away", s.where !== "phone");
  scene.setHere(s.where === "phone");
  scene.setLive(!!(s.timers.length || s.focus.pomo));
  if (prev && s.np?.playing && s.np.key !== prev.np?.key) scene.dance();
}

function setOnline(ok: boolean) {
  const el = $("#status");
  el.classList.toggle("ok", ok);
}

// ---------------------------------------------------------------- toast

let toastTimer = 0;
function toast(icon: string, title: string, sub: string, page: PageId, art?: string) {
  const el = $("#toast");
  el.innerHTML = `<div class="art" style="${art ? `background-image:url('${art}')` : ""}">${art ? "" : icon}</div><div class="txt"><b>${esc(title)}</b><span>${esc(sub)}</span></div>`;
  el.dataset.page = page;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("on"), 4200);
}
function toastSong(n: Now) {
  toast("♪", n.title, n.artist || n.app, "music", n.art ?? undefined);
}
$("#toast").addEventListener("click", (e) => {
  const el = e.currentTarget as HTMLElement;
  el.classList.remove("on");
  const i = order.indexOf(el.dataset.page as PageId);
  if (i >= 0) goPage(i);
});

// Average colour of the album art, for the glow behind the music card.
let tintFor = "";
function setTint(url: string, k: string) {
  tintFor = k;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = c.height = 8;
    const x = c.getContext("2d")!;
    x.drawImage(img, 0, 0, 8, 8);
    const d = x.getImageData(0, 0, 8, 8).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    const max = Math.max(r, g, b) / n || 1;
    const k2 = Math.min(2.2, 200 / max);
    document.documentElement.style.setProperty("--tint", `${Math.round((r / n) * k2)}, ${Math.round((g / n) * k2)}, ${Math.round((b / n) * k2)}`);
  };
  img.src = url;
}

// ---------------------------------------------------------------- taps

let seeking = false;
document.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-m],[data-p],[data-w],[data-t-act],[data-start],[data-sel],[data-toy],[data-call],[data-c],[data-task],[data-v]");
  if (!el) return;
  const d = el.dataset;
  if (d.task) {
    const t = st?.tasks?.find((x) => x.id === Number(d.task));
    if (t) {
      t.done = !t.done;
      renderTasks();
      cmd("taskDone", { id: t.id, done: t.done });
    }
  } else if (d.c === "taskAdd") addTask();
  else if (d.v) vaultTap(d.v, el);
  else if (d.c === "load") loadCards();
  else if (d.c === "flip") {
    cards.flipped = !cards.flipped;
    renderCards();
  } else if (d.c?.startsWith("g")) gradeCard(Number(d.c.slice(1)) as Grade);
  else if (d.m) {
    cmd("music", { action: d.m });
    if (d.m === "play_pause" && st?.np) {
      st.np.position = musicPos(st.np);
      st.np.sampled = now();
      st.np.playing = !st.np.playing;
      renderMusic();
      tick();
    }
  } else if (d.p) cmd("pomo", { action: d.p });
  else if (d.w) cmd("watch", { action: d.w });
  else if (d.tAct === "cancel") cmd("timerCancel", { id: Number(d.id) });
  else if (d.tAct) cmd("timer", { id: Number(d.id), action: d.tAct, secs: d.tAct === "add" ? 60 : undefined });
  else if (d.start) cmd("timerStart", { secs: Number(d.start) * 60 });
  else if (d.sel) {
    selTimer = Number(d.sel);
    renderTimer();
  } else if (d.toy === "feed") scene.feed();
  else if (d.toy === "ball") el.classList.toggle("on", scene.ball());
  else if (d.toy === "sleep") el.classList.toggle("on", scene.bedtime());
  else if (d.toy === "photo") $<HTMLInputElement>("#cam").click();
  else if (d.toy === "gallery") $<HTMLInputElement>("#gal").click();
  else if (d.toy === "send") scene.leave(() => cmd("hop", { to: "laptop" }));
  else if (d.call !== undefined) cmd("hop", { to: "phone" });
});

// ---------------------------------------------------------------- photo to the Vault

/** Longest side sent to the laptop: sharp enough to read notes, a few MB as PNG. */
const PHOTO_SIDE = 2048;

async function sendPhotos(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])].slice(0, 20);
  input.value = "";
  if (!files.length) return;
  touch();
  let ok = 0;
  for (const [i, file] of files.entries()) {
    toast("📷", files.length > 1 ? `Sending ${i + 1} of ${files.length}…` : "Sending to your laptop…", "Snip Vault · #phone", curId());
    try {
      const png = await toPng(file);
      const r = await fetch(`/api/photo?k=${encodeURIComponent(key)}`, { method: "POST", body: png });
      if (r.status === 401) return showPair();
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
      ok++;
    } catch (err) {
      toast("⚠️", "Couldn't send the photo", String((err as Error)?.message || err), curId());
    }
  }
  if (ok) {
    toast("✅", ok > 1 ? `${ok} photos saved to Vault` : "Saved to Vault", "Tagged #phone", curId());
    scene.cheer();
    if (vault.loaded) loadVault();
  }
}
$<HTMLInputElement>("#cam").addEventListener("change", sendPhotos);
$<HTMLInputElement>("#gal").addEventListener("change", sendPhotos);

/** The photo as a PNG, upright and at most PHOTO_SIDE on its longest side. */
async function toPng(file: File): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const k = Math.min(1, PHOTO_SIDE / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("couldn't read the photo"))), "image/png"));
}

// Seek by dragging along the progress bar.
document.addEventListener("pointerdown", (e) => {
  const bar = (e.target as HTMLElement).closest<HTMLElement>("[data-seek]");
  const n = st?.np;
  if (!bar || !n?.duration || !n.can_seek) return;
  seeking = true;
  const fill = bar.querySelector<HTMLElement>("i")!;
  const at = (x: number) => {
    const r = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - r.left) / r.width));
  };
  const move = (ev: PointerEvent) => (fill.style.width = `${at(ev.clientX) * 100}%`);
  const up = (ev: PointerEvent) => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    const ms = Math.round(at(ev.clientX) * n.duration);
    n.position = ms;
    n.sampled = now();
    seeking = false;
    cmd("music", { action: "seek", value: ms });
  };
  move(e);
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
});

// ---------------------------------------------------------------- always-on: dim when idle

let idleAt = Date.now();
function touch() {
  idleAt = Date.now();
  if (document.body.classList.contains("dim")) {
    document.body.classList.remove("dim", "deep");
    $("#app").style.transform = "";
    scheduleFast();
  }
}
// The first tap on a dimmed screen only wakes it (no accidental pauses).
document.addEventListener("pointerdown", (e) => {
  if (document.body.classList.contains("dim")) {
    e.stopPropagation();
    e.preventDefault();
    touch();
    swallowClick = true;
  } else touch();
}, true);
let swallowClick = false;
document.addEventListener("click", (e) => {
  if (swallowClick) {
    swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  }
}, true);

setInterval(() => {
  const idle = Date.now() - idleAt;
  const h = new Date().getHours();
  const night = h >= 23 || h < 7;
  const b = document.body.classList;
  if (idle > 40_000 && !b.contains("dim")) {
    b.add("dim");
    clearInterval(fast);
  }
  if ((idle > 5 * 60_000 || (night && idle > 60_000)) && !b.contains("deep")) b.add("deep");
  // Shift everything a few pixels now and then, so nothing burns in.
  if (b.contains("dim")) $("#app").style.transform = `translate(${Math.round(Math.random() * 8 - 4)}px, ${Math.round(Math.random() * 8 - 4)}px)`;
}, 20_000);

// ---------------------------------------------------------------- keep the screen on

const wake = (() => {
  const ns = new NoSleep();
  let on = false;
  return {
    enable() {
      ns.enable().then(() => (on = true)).catch(() => {});
    },
    reacquire() {
      if (on) ns.enable().catch(() => {});
    },
  };
})();

// ---------------------------------------------------------------- sounds (tiny, made on the spot)

let ac: AudioContext | null = null;
function audio() {
  if (!ac) ac = new AudioContext();
  if (ac.state === "suspended") ac.resume();
  return ac;
}
export function chirp(vol = 0.05) {
  if (!ac) return;
  const t = ac.currentTime;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(1900, t);
  o.frequency.exponentialRampToValueAtTime(3100, t + 0.07);
  o.frequency.exponentialRampToValueAtTime(2300, t + 0.13);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + 0.18);
}
function beep() {
  if (!ac) return;
  const t = ac.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = 1320;
    g.gain.setValueAtTime(0, t + i * 0.22);
    g.gain.linearRampToValueAtTime(0.18, t + i * 0.22 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.22 + 0.15);
    o.connect(g).connect(ac.destination);
    o.start(t + i * 0.22);
    o.stop(t + i * 0.22 + 0.17);
  }
}

// ---------------------------------------------------------------- alarm

let alarmLoop = 0;
function onAlarm(text: string) {
  touch();
  document.getElementById("alarm")?.remove();
  const o = document.createElement("div");
  o.className = "over";
  o.id = "alarm";
  o.innerHTML = `<h1>⏰</h1><h1 style="font-size:26px;animation:none">${esc(text || "Time's up!")}</h1><button class="btn wide go">OK</button>`;
  document.body.append(o);
  scene.alarm();
  let n = 0;
  beep();
  clearInterval(alarmLoop);
  alarmLoop = window.setInterval(() => (++n > 15 ? stopAlarm() : beep()), 2000);
  o.addEventListener("click", stopAlarm);
}
function stopAlarm() {
  clearInterval(alarmLoop);
  document.getElementById("alarm")?.remove();
}

// ---------------------------------------------------------------- first run / pairing

function showPair() {
  setOnline(false);
  if (document.getElementById("pair")) return;
  const o = document.createElement("div");
  o.className = "over";
  o.id = "pair";
  o.innerHTML = `<h1 class="px">Pair with Kiwiti</h1><p>On your laptop open Kiwiti's Settings → Phone holder, then scan the QR code with this phone's camera.</p>`;
  document.body.append(o);
}

function showStart() {
  const o = document.createElement("div");
  o.className = "over";
  o.innerHTML = `<h1 class="px">Kiwiti</h1><p>Tap to start. The screen stays on while Kiwiti's open, so pop your phone on its stand (charging is best).</p>
    <button class="btn wide go">Start</button>
    <small>${(navigator as any).standalone ? "" : "Tip: Share → Add to Home Screen opens Kiwiti full screen. "}If the screen still turns off by itself, set Settings → Display &amp; Brightness → Auto-Lock → Never while it's on the stand.</small>`;
  document.body.append(o);
  o.addEventListener("click", () => {
    wake.enable();
    audio();
    chirp();
    o.remove();
    touch();
  }, { once: true });
}

// ---------------------------------------------------------------- go

const scene = new Scene($<HTMLCanvasElement>("#scene"), {
  card: () => pager.getBoundingClientRect(),
  nest: () => $("#nest").getBoundingClientRect(),
  chirp,
  arrived: () => {},
  bed: (on) => $('[data-toy="sleep"]').classList.toggle("on", on),
});
if (import.meta.env.DEV) (window as any).__scene = scene;

// ---------------------------------------------------------------- tasks

function renderTasks() {
  const el = P.tasks;
  if (!el.querySelector(".tadd")) {
    el.innerHTML = `<div class="k">Tasks</div><div class="tl"></div>
      <div class="tadd"><input placeholder="Add a task…" enterkeyhint="done" /><button class="btn" data-c="taskAdd">+</button></div>`;
    el.querySelector("input")!.addEventListener("keydown", (e) => e.key === "Enter" && addTask());
  }
  const ts = [...(st?.tasks ?? [])].sort((a, b) => Number(a.done) - Number(b.done) || (a.due ?? 9e15) - (b.due ?? 9e15));
  const html = ts.length
    ? ts.map((t) => `<button class="task ${t.done ? "done" : ""}" data-task="${t.id}"><i></i><span>${esc(t.text)}</span>${t.due ? `<small>${new Date(t.due - skew).toLocaleDateString([], { month: "short", day: "numeric" })}</small>` : ""}</button>`).join("")
    : `<div class="muted">Nothing to do. Nice.</div>`;
  const tl = el.querySelector(".tl")!;
  if (tl.innerHTML !== html) tl.innerHTML = html;
}
function addTask() {
  const i = P.tasks.querySelector("input");
  const t = i?.value.trim();
  if (!i || !t) return;
  i.value = "";
  cmd("taskAdd", { text: t });
}

// ---------------------------------------------------------------- exam countdown

let exams: Exam[] = [];
let examsAt = 0;
async function loadExams() {
  if (Date.now() - examsAt < 60_000) return renderExams();
  examsAt = Date.now();
  const r = await ask<{ exams: Exam[] | null }>("exams");
  exams = Array.isArray(r?.exams) ? r!.exams : [];
  renderExams();
}
function renderExams() {
  // Exams that have started drop off; the next one takes the big number.
  const up = upcoming(exams);
  let html: string;
  if (!up.length) html = `<div class="k">Deadlines</div><div class="muted" style="margin-top:12px">Nothing coming up.<br>Add one in Deadlines on your laptop.</div>`;
  else {
    const l = examLeft(up[0]);
    html = `<div class="k">Next exam</div><div class="ex-big num${l.big.length > 3 ? " long" : ""}">${esc(l.big)}</div><div class="ex-unit">${esc(l.unit)}: <b>${esc(up[0].name)}</b>${up[0].time ? ` at ${esc(up[0].time)}` : ""}</div>
      <div class="ex-list">${up.slice(1, 5).map((e) => `<div><span>${esc(e.name)}</span><b class="num">${esc(examLeft(e).short)}</b></div>`).join("")}</div>`;
  }
  if (P.exams.innerHTML !== html) P.exams.innerHTML = html;
}
// Keep the countdown live while the page is showing.
setInterval(() => curId() === "exams" && renderExams(), 15_000);

// ---------------------------------------------------------------- vault

type VItem = { id: string; at: number; tags: string[]; note: string; kind?: string | null; name?: string | null };
const vault = { loaded: false, items: [] as VItem[], open: null as VItem | null };
const vthumbs = new Map<string, string>();
async function loadVault() {
  const r = await ask<{ items: VItem[] }>("vault");
  if (!r) return;
  vault.loaded = true;
  vault.items = r.items;
  renderVault();
}
const fileUrl = (id: string) => `/api/vault/file?k=${encodeURIComponent(key)}&id=${id}`;
function renderVault() {
  const el = P.vault;
  const head = `<div class="vhead"><div class="k">Vault</div><button class="btn sm ic" data-v="load" title="Refresh">↻</button></div><div class="vbtns"><button class="btn sm" data-v="photo" title="Take a photo">${pxHtml("studio", 16)} Camera</button><button class="btn sm" data-v="gallery" title="Pick from your gallery">${pxHtml("folder", 16)} Gallery</button><button class="btn sm" data-v="pdf">${pxHtml("pdf", 16)} PDF</button></div>`;
  let html: string;
  if (vault.open) {
    const v = vault.open;
    const pdf = v.kind === "pdf";
    html = `${head}<div class="vview">${pdf ? `<img data-th="${v.id}" alt=""/><div class="vname">${esc(v.name ?? "PDF")}</div>` : `<img src="${fileUrl(v.id)}" alt=""/>`}</div>
      <div class="vtags muted">${v.tags.map((t) => `#${esc(t)}`).join(" ")}${v.note ? ` · ${esc(v.note)}` : ""}</div>
      <div class="ctl"><button class="btn" data-v="back">‹</button><a class="btn wide go" href="${fileUrl(v.id)}" download="${esc(pdf ? v.name ?? "file.pdf" : `snip-${v.id}.png`)}">Download</a></div>`;
  } else if (!vault.loaded) html = `${head}<div class="mid-msg"><button class="btn wide" data-v="load">Show the Vault</button></div>`;
  else if (!vault.items.length) html = `${head}<div class="mid-msg muted">Nothing in the Vault yet.</div>`;
  else html = `${head}<div class="vgrid">${vault.items.map((v) => `<button data-v="o${v.id}" class="${v.kind === "pdf" ? "pdf" : ""}"><img data-th="${v.id}" alt=""/>${v.kind === "pdf" ? `<span>${esc(v.name ?? "PDF")}</span>` : ""}</button>`).join("")}</div>`;
  if (el.dataset.h === html) return;
  el.dataset.h = html;
  el.innerHTML = html;
  thumbsIn(el);
}
/** Thumbnails load as they scroll into view, one request each. */
let vio: IntersectionObserver | null = null;
function thumbsIn(el: HTMLElement) {
  vio?.disconnect();
  vio = new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      const img = e.target as HTMLImageElement;
      vio!.unobserve(img);
      const id = img.dataset.th!;
      const have = vthumbs.get(id);
      if (have) img.src = have;
      else ask<{ url: string }>("vaultThumb", { id }).then((r) => {
        if (!r) return;
        vthumbs.set(id, r.url);
        img.src = r.url;
      });
    }
  }, { root: el });
  el.querySelectorAll<HTMLImageElement>("img[data-th]").forEach((i) => vio!.observe(i));
}
function vaultTap(v: string, _el: HTMLElement) {
  if (v === "load") loadVault();
  else if (v === "back") { vault.open = null; renderVault(); }
  else if (v === "photo") $<HTMLInputElement>("#cam").click();
  else if (v === "gallery") $<HTMLInputElement>("#gal").click();
  else if (v === "pdf") $<HTMLInputElement>("#pdfin").click();
  else if (v.startsWith("o")) { vault.open = vault.items.find((x) => x.id === v.slice(1)) ?? null; renderVault(); }
}
const pdfIn = document.createElement("input");
pdfIn.type = "file";
pdfIn.accept = "application/pdf,.pdf";
pdfIn.id = "pdfin";
pdfIn.hidden = true;
document.body.append(pdfIn);
pdfIn.addEventListener("change", async () => {
  const f = pdfIn.files?.[0];
  pdfIn.value = "";
  if (!f) return;
  if (f.size > 64 << 20) return toast("⚠️", "That PDF is too big", "64 MB at most", curId());
  toast("📄", "Sending to your laptop…", f.name, curId());
  try {
    const r = await fetch(`/api/pdf?k=${encodeURIComponent(key)}&name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
    if (r.status === 401) return showPair();
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    toast("✅", "PDF saved to Vault", "Tagged #phone", curId());
    loadVault();
  } catch (err) {
    toast("⚠️", "Couldn't send the PDF", String((err as Error)?.message || err), curId());
  }
});

// ---------------------------------------------------------------- widget editor

$("#editw").addEventListener("click", () => {
  const o = document.createElement("div");
  o.className = "over";
  o.id = "wedit";
  let draft = [...order];
  const draw = () => {
    const rows = [...draft, ...ALL.map(([id]) => id).filter((id) => !draft.includes(id))];
    o.innerHTML = `<h1 class="px">Widgets</h1><div class="wl">${rows.map((id) => {
      const on = draft.includes(id);
      const name = ALL.find(([x]) => x === id)![1];
      return `<div class="wr ${on ? "on" : ""}"><button data-w-t="${id}" class="wt">${on ? pxHtml("check", 16) : ""}</button><span>${name}</span>
        ${on ? `<button data-w-u="${id}">▲</button><button data-w-d="${id}">▼</button>` : ""}</div>`;
    }).join("")}</div><button class="btn wide go" data-w-save>Save</button>`;
  };
  draw();
  o.addEventListener("click", (e) => {
    e.stopPropagation();
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    const d = b.dataset;
    if (d.wT) {
      const id = d.wT as PageId;
      draft = draft.includes(id) ? draft.filter((x) => x !== id) : [...draft, id];
      if (!draft.length) draft = ["clock"];
    } else if (d.wU || d.wD) {
      const id = (d.wU || d.wD) as PageId;
      const i = draft.indexOf(id), j = i + (d.wU ? -1 : 1);
      if (j >= 0 && j < draft.length) [draft[i], draft[j]] = [draft[j], draft[i]];
    } else if (d.wSave !== undefined) {
      order = draft;
      store.set("kiwi.phone.widgets", JSON.stringify(order));
      layoutPages();
      pageIx = 0;
      store.set("kiwi.phone.page", "0");
      pager.scrollTo({ left: 0 });
      renderAll();
      o.remove();
      return;
    }
    draw();
  });
  document.body.append(o);
});

renderAll();
showStart();
connect();

/** A file dropped on Kiwiti on the laptop: one tap to download it here. */
function onFile(name: string, size: number) {
  document.querySelector(".sent")?.remove();
  const a = document.createElement("a");
  a.className = "sent";
  a.href = `/api/sent?k=${encodeURIComponent(key)}`;
  a.download = name;
  const mb = size / 1048576;
  a.innerHTML = `<b>Kiwiti brought you a file</b><span></span><small>${mb >= 1 ? mb.toFixed(1) + " MB" : Math.max(1, Math.round(size / 1024)) + " KB"} · tap to save</small>`;
  a.querySelector("span")!.textContent = name;
  a.addEventListener("click", () => setTimeout(() => a.remove(), 400));
  document.body.append(a);
  navigator.vibrate?.(40);
}
