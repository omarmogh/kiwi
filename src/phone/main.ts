/// <reference types="vite/client" />
import "../shared/pixel.css";
import "./phone.css";
import NoSleep from "nosleep.js";
import { Scene } from "./scene";
import { label, preview, type Grade, type Memory } from "../tools/fsrs";
import { pxHtml } from "../shared/pxicons";
import { examLeft, upcoming, type Exam } from "../shared/exams";
import { bird, paint, restPose, useInk, type Eyes } from "../avatar/sprite";
import { isSkin, skinPalette } from "../avatar/skins";
import * as net from "./net";

/**
 * Kiwiti on your phone. Four tabs:
 * - Home: widgets that live-mirror the laptop (music, Pomodoro, timers, tasks…)
 *   and open into the full tool with a tap.
 * - Pocket: files dropped on Kiwiti on the laptop land here by themselves;
 *   photos and PDFs go the other way, into the laptop's Vault.
 * - Kiwiti: his room. He visits, plays and naps; also a stand / StandBy mode
 *   (screen stays on, dims when idle).
 * - Tools: everything, one tap away.
 *
 * It opens instantly with what it last knew and connects by itself (net.ts).
 * Battery first: times are recomputed from timestamps once a second; nothing
 * animates for its own sake.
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
type Parcel = { id: number; name: string; size: number; at: number };
type Look = { skin?: string; tier?: number; flower?: string };
type State = {
  now: number; where: "laptop" | "phone"; np: Now | null; focus: Focus; timers: Item[]; soon: Item[]; tasks?: Item[];
  look?: Look | null; pocket?: Parcel[]; place?: { city: string; lat: number; lon: number } | null;
};

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} },
};

let st: State | null = null;
let skew = 0; // laptop clock minus phone clock
const now = () => Date.now() + skew;

function cmd(c: string, a: Record<string, unknown> = {}) {
  touch();
  if (!net.status.live) toast("phone", "Your laptop isn't reachable", "It'll work again when it's back", "home");
  return net.cmd(c, a);
}
const ask = <T>(c: string, a: Record<string, unknown> = {}) => net.cmd<T>(c, a);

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
const size = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const when = (ms: number) => {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
};
const liveTimers = () => (st ? st.timers.filter((t) => t.paused != null || timerLeft(t) > 0) : []);
const timerLeft = (t: Item) => (t.paused != null ? t.paused : (t.due ?? now()) - now());
const timerFrac = (t: Item) => Math.min(1, Math.max(0, timerLeft(t) / (t.length || Math.max(timerLeft(t), 1))));
const pomoLeft = (p: Pomo) => (p.paused != null ? p.paused : p.ends - now());
const watchMs = (w: Watch) => (w.paused != null ? w.paused : now() - w.start);
const musicPos = (n: Now) => {
  const p = n.position + (n.playing ? now() - n.sampled : 0);
  return n.duration ? Math.min(p, n.duration) : p;
};
const phaseName = (p: Pomo) => (p.phase === "focus" ? "Focus" : p.phase === "long" ? "Long break" : "Break");
const timerName = (t: Item) => (t.text && t.text !== "Timer" ? t.text : "Timer");

const svg = (d: string, fill = false) =>
  `<svg viewBox="0 0 24 24" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'}>${d}</svg>`;
const ICON = {
  play: svg('<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/>', true),
  pause: svg('<rect x="5.5" y="4" width="4.5" height="16" rx="1.4"/><rect x="14" y="4" width="4.5" height="16" rx="1.4"/>', true),
  next: svg('<path d="M4 5.6v12.8a1 1 0 0 0 1.55.83L15 12.83a1 1 0 0 0 0-1.66L5.55 4.77A1 1 0 0 0 4 5.6z"/><rect x="16.5" y="4.5" width="3.5" height="15" rx="1.2"/>', true),
  prev: svg('<path d="M20 5.6v12.8a1 1 0 0 1-1.55.83L9 12.83a1 1 0 0 1 0-1.66l9.45-6.4A1 1 0 0 1 20 5.6z"/><rect x="4" y="4.5" width="3.5" height="15" rx="1.2"/>', true),
  stop: svg('<rect x="5.5" y="5.5" width="13" height="13" rx="2.5"/>', true),
  skip: svg('<path d="M5 5l7 7-7 7M13 5l7 7-7 7"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  flag: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  chev: svg('<path d="M9 6l6 6-6 6"/>'),
  back: svg('<path d="M15 6l-6 6 6 6"/>'),
  share: svg('<path d="M12 15V3M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>'),
  down: svg('<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
  refresh: svg('<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5"/>'),
  home: svg('<path d="M4 11l8-7 8 7v8a2 2 0 0 1-2 2h-3v-6H9v6H6a2 2 0 0 1-2-2z"/>'),
  pocket: svg('<path d="M4 5h16v6a8 8 0 0 1-16 0z"/><path d="M8 10l4 4 4-4"/>'),
  bird: svg('<path d="M7 13c0-4 2.5-7 6-7s5 2.4 5 5.2c0 1 .2 1.6 2 2.3-1.4.8-2.6.8-3.4.5C15.4 17 13 18 10.5 18 8.2 18 7 16 7 13z"/><circle cx="14.6" cy="10" r=".9" fill="currentColor"/><path d="M9 18l-1 3M12 18l.5 3"/>'),
  grid: svg('<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>'),
  laptop: svg('<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/>'),
  phone: svg('<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>'),
  cam: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  image: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9.5" cy="9.5" r="1.5"/><path d="M20 16l-5-5-8 9"/>'),
  doc: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  pin: svg('<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>'),
};
/** Weather, drawn like the rest of the icons (WMO weather codes). */
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
const MOON = '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>';
const CLOUD = '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11 3.5 3.5 0 0 0 7 18z"/>';
function wxIcon(code: number, day = true) {
  if (code <= 1) return svg(day ? SUN : MOON);
  if (code <= 3) return svg(`${day ? '<path d="M8 4.5V3M3.5 8.5H2M4.6 5.1l-1-1M12.4 5.1l1-1"/><path d="M5.2 10.4A4 4 0 0 1 12 6.5"/>' : ""}${CLOUD}`);
  if (code <= 48) return svg('<path d="M4 9h16M2 13h20M5 17h14M8 21h8"/>');
  if (code >= 95) return svg(`${CLOUD.replace("18h10", "16h10").replace("7 18z", "7 16z")}<path d="M13 16l-3 4h4l-3 4"/>`);
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return svg(`${CLOUD.replace("18h10", "15h10").replace("7 18z", "7 15z")}<path d="M8 19h.01M12 21h.01M16 19h.01M10 22.5h.01M14 23h.01"/>`);
  return svg(`${CLOUD.replace("18h10", "15h10").replace("7 18z", "7 15z")}<path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>`);
}
const wxName = (c: number) =>
  c === 0 ? "Clear" : c <= 2 ? "Mostly clear" : c === 3 ? "Cloudy" : c <= 48 ? "Foggy" : c <= 57 ? "Drizzle" : c <= 67 ? "Rain" : c <= 77 ? "Snow" : c <= 82 ? "Showers" : c <= 86 ? "Snow showers" : "Thunderstorm";

function dial(frac: number, cls: string, time: string, sub: string, id: string) {
  const r = 58, c = 2 * Math.PI * r;
  return `<div class="dial ${cls}"><svg viewBox="0 0 132 132"><circle class="track" cx="66" cy="66" r="${r}"/><circle class="bar" data-dial="${id}" data-c="${c}" cx="66" cy="66" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}"/></svg>
    <div class="mid"><b class="num" data-t="${id}">${time}</b><span>${esc(sub)}</span></div></div>`;
}
function ringSm(frac: number, id: string, cls = "") {
  const r = 20, c = 2 * Math.PI * r;
  return `<svg class="ring ${cls}" viewBox="0 0 48 48"><circle class="track" cx="24" cy="24" r="${r}"/><circle class="bar" data-dial="${id}" data-c="${c}" cx="24" cy="24" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}"/></svg>`;
}

// ---------------------------------------------------------------- haptics

/** A light tap: vibrate on Android; on iPhone, a switch control's built-in tick (Safari 18+). */
const hapticEl = (() => {
  const l = document.createElement("label");
  l.setAttribute("aria-hidden", "true");
  l.style.cssText = "position:fixed;left:-99px;top:0;opacity:0;pointer-events:none";
  const i = document.createElement("input");
  i.type = "checkbox";
  i.setAttribute("switch", "");
  l.append(i);
  return l;
})();
function haptic(ms = 8) {
  if ((navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive === false) return;
  if ("vibrate" in navigator) navigator.vibrate(ms);
  else hapticEl.click();
}

// ---------------------------------------------------------------- his look (in sync with the laptop)

let look: Look = {};
function applyLook(l?: Look | null) {
  if (!l || JSON.stringify(l) === JSON.stringify(look)) return;
  look = l;
  if (isSkin(l.skin)) useInk(skinPalette(l.skin));
  scene.setSkin(isSkin(l.skin) ? l.skin : "");
  store.set("kiwi.phone.look", JSON.stringify(l));
  drawMinis();
  scene.resize();
}
/** Kiwiti, small and still (widgets, the pill, empty pockets). */
function mini(eyes: Eyes = "open", px = 3) {
  return `<canvas class="mini" data-eyes="${eyes}" width="24" height="24" style="width:${24 * px}px;height:${24 * px}px"></canvas>`;
}
function drawMinis(root: ParentNode = document) {
  root.querySelectorAll<HTMLCanvasElement>("canvas.mini").forEach((c) => {
    const x = c.getContext("2d")!;
    x.clearRect(0, 0, 24, 24);
    const eyes = c.dataset.eyes as Eyes;
    paint(x, bird({ ...restPose(), eyes, fluff: eyes === "closed" }), 0, 0);
  });
}

/** The little Kiwitis on the widgets blink now and then, so they feel alive. */
setInterval(() => {
  if (document.hidden || document.body.classList.contains("dim")) return;
  const open = [...document.querySelectorAll<HTMLCanvasElement>('canvas.mini[data-eyes="open"]')].filter((c) => c.offsetParent);
  if (!open.length) return;
  const c = open[Math.floor(Math.random() * open.length)];
  c.dataset.eyes = "closed";
  drawMinis(c.parentElement!);
  setTimeout(() => {
    c.dataset.eyes = "open";
    drawMinis(c.parentElement!);
  }, 160);
}, 3_200);

// ---------------------------------------------------------------- the frame

type Tab = "home" | "pocket" | "kiwi" | "tools";
type Tool = "weather" | "clock" | "music" | "focus" | "timer" | "watch" | "cards" | "tasks" | "exams" | "vault";
const TOOLS: [Tool, string, string][] = [
  ["focus", "Pomodoro", "focus"], ["timer", "Timer", "timer"], ["watch", "Stopwatch", "countdown"], ["music", "Music", "sounds"],
  ["cards", "Flashcards", "cards"], ["tasks", "Tasks", "tasks"], ["exams", "Deadlines", "calendar"], ["vault", "Vault", "vault"],
  ["weather", "Weather", "sun"], ["clock", "Clock", "moon"],
];

document.body.innerHTML = `
  <canvas id="scene"></canvas>
  <div id="app">
    <header id="top">
      <div class="hello"><small data-t="date"></small><h1 id="greet">Hello</h1></div>
      <button id="pill" class="pill"><i></i><span>Connecting…</span></button>
    </header>
    <main id="views">
      <section class="view" data-view="home"><div id="grid" class="grid"></div>
        <div class="foot"><button class="soft" id="editw">${ICON.grid} Edit widgets</button></div></section>
      <section class="view" data-view="pocket"></section>
      <section class="view" data-view="kiwi">
        <div id="stand"><div class="time num" data-t="clock"></div><div class="date" data-t="date"></div><div class="next"></div></div>
        <div id="nest"></div>
        <div id="away"><div class="awaybird">${mini("closed", 4)}<div class="zz"><i>z</i><i>z</i><i>z</i></div></div><p>Kiwiti's on your laptop</p><button class="btn go" data-call>Call him over</button></div>
        <div id="toys">
          <button data-toy="feed">${pxHtml("leaf", 22)}<span>Feed</span></button>
          <button data-toy="ball">${pxHtml("star", 22)}<span>Ball</span></button>
          <button data-toy="sleep">${pxHtml("moon", 22)}<span>Bedtime</span></button>
          <button data-toy="send">${pxHtml("home", 22)}<span>Send home</span></button>
        </div>
      </section>
      <section class="view" data-view="tools"></section>
    </main>
    <nav id="tabs"><b class="blob"></b>
      <button data-tab="home">${ICON.home}<span>Home</span></button>
      <button data-tab="pocket">${ICON.pocket}<span>Pocket</span><em class="badge"></em></button>
      <button data-tab="kiwi">${ICON.bird}<span>Kiwiti</span></button>
      <button data-tab="tools">${ICON.grid}<span>Tools</span></button>
    </nav>
  </div>
  <div id="sheet" aria-hidden="true"><div class="scrim"></div><div class="card"><div class="grab"></div>
    <header><button class="ic" data-close>${ICON.back}</button><b></b><span class="act"></span></header><div class="body"></div></div></div>
  <div id="toast"></div>
  <input id="cam" type="file" accept="image/*" capture="environment" hidden />
  <input id="gal" type="file" accept="image/*" multiple hidden />
  <input id="pdfin" type="file" accept="application/pdf,.pdf" hidden />`;
document.body.append(hapticEl);

// ---------------------------------------------------------------- tabs

let tab: Tab = (store.get("kiwi.phone.tab") as Tab) || "home";
if (!["home", "pocket", "kiwi", "tools"].includes(tab)) tab = "home";
function go(t: Tab, quiet = false) {
  const was = tab;
  tab = t;
  store.set("kiwi.phone.tab", t);
  const order: Tab[] = ["home", "pocket", "kiwi", "tools"];
  const dir = order.indexOf(t) - order.indexOf(was);
  document.querySelectorAll<HTMLElement>(".view").forEach((v) => {
    const on = v.dataset.view === t;
    if (on && !v.classList.contains("on") && !quiet) {
      v.animate([{ opacity: 0, transform: `translateX(${dir >= 0 ? 24 : -24}px)` }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.9,.25,1)" });
    }
    v.classList.toggle("on", on);
  });
  document.querySelectorAll<HTMLElement>("#tabs [data-tab]").forEach((b, i) => {
    b.classList.toggle("on", b.dataset.tab === t);
    if (b.dataset.tab === t) $("#tabs .blob").style.transform = `translateX(${i * 100}%)`;
  });
  document.body.dataset.tab = t;
  if (t === "kiwi") {
    wake.enable();
    requestAnimationFrame(() => scene.resize());
  } else document.body.classList.remove("dim", "deep");
  if (t === "pocket") renderPocket();
  if (t === "tools") renderTools();
  if (!quiet) haptic(6);
}
$("#tabs").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
  if (b) go(b.dataset.tab as Tab);
});

// ---------------------------------------------------------------- status pill (the link, as a feeling)

function renderPill() {
  const s = net.status;
  const el = $("#pill");
  let text: string, cls: string;
  if (!s.paired) (text = "Not paired"), (cls = "off");
  else if (s.live)
    (text = s.path === "lan" ? "Same Wi-Fi" : s.path === "direct" ? "Linked" : s.path === "wifi" ? "Home Wi-Fi" : "Linked"), (cls = "live");
  else if (s.laptopAsleep) (text = "Laptop asleep"), (cls = "sleep");
  else (text = navigator.onLine ? "Connecting…" : "Offline"), (cls = "wait");
  const span = el.querySelector("span")!;
  if (span.textContent !== text) {
    span.textContent = text;
    el.animate([{ transform: "scale(.92)" }, { transform: "scale(1.04)" }, { transform: "scale(1)" }], { duration: 420, easing: "ease-out" });
  }
  const was = el.className;
  el.className = `pill ${cls}`;
  if (was.includes("wait") && cls === "live") haptic(12);
  document.body.classList.toggle("asleep", !s.live);
  renderKiwiWidget();
  placeKiwi();
}
/**
 * Where he is when there's no live link. Never paired: he lives on the phone.
 * Paired but the laptop can't be reached for a few seconds: if he was on the
 * phone he stays; otherwise his room says honestly where he is (asleep with
 * the laptop, or being looked for) instead of showing an empty perch.
 */
let offT = 0;
let sceneReady = false;
function placeKiwi() {
  if (!sceneReady) return;
  const s = net.status;
  clearTimeout(offT);
  const say = (t: string) => ($("#away p").textContent = t);
  if (s.live) {
    document.body.classList.remove("nolink");
    say("Kiwiti's on your laptop");
    return;
  }
  if (!s.paired) {
    document.body.classList.remove("away", "nolink");
    scene.setHere(true);
    return;
  }
  offT = window.setTimeout(() => {
    if (net.status.live || st?.where === "phone") return;
    document.body.classList.add("away", "nolink");
    scene.setHere(false);
    say(net.status.laptopAsleep ? "Kiwiti's asleep with your laptop" : navigator.onLine ? "Looking for your laptop…" : "You're offline. He'll be back when you are.");
  }, 3000);
}
net.onStatus(() => {
  renderPill();
  if (net.status.live) void pullPocket();
});
addEventListener("online", renderPill);
addEventListener("offline", renderPill);
$("#pill").addEventListener("click", (e) => openSheet("link", e.currentTarget as HTMLElement));

function greet() {
  const h = new Date().getHours();
  const g = h < 5 ? "Up late?" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : h < 22 ? "Good evening" : "Good night";
  const el = $("#greet");
  if (el.textContent !== g) el.textContent = g;
}

// ---------------------------------------------------------------- widgets (Home)

type WId = "kiwi" | "weather" | "clock" | "music" | "focus" | "timer" | "tasks" | "cards" | "exams" | "pocket";
const WIDGETS: Record<WId, { name: string; size: "s" | "m"; tool?: Tool | "pocket" | "kiwi" }> = {
  kiwi: { name: "Kiwiti", size: "s", tool: "kiwi" },
  clock: { name: "Clock", size: "s", tool: "clock" },
  music: { name: "Now playing", size: "m", tool: "music" },
  focus: { name: "Pomodoro", size: "s", tool: "focus" },
  timer: { name: "Timer", size: "s", tool: "timer" },
  pocket: { name: "Pocket", size: "s", tool: "pocket" },
  tasks: { name: "Tasks", size: "m", tool: "tasks" },
  cards: { name: "Flashcards", size: "s", tool: "cards" },
  exams: { name: "Next deadline", size: "s", tool: "exams" },
  weather: { name: "Weather", size: "s", tool: "weather" },
};
let widgets: WId[] = (() => {
  try {
    const v = JSON.parse(store.get("kiwi.phone.w2") || "null") as WId[] | null;
    const ok = v?.filter((x) => x in WIDGETS);
    if (ok?.length) return ok;
  } catch {}
  return ["kiwi", "clock", "music", "focus", "timer", "pocket", "tasks", "cards", "exams", "weather"];
})();

/**
 * Rows are always full: widgets pack into the first row with room for them, and
 * the last one in a row that still has room grows to fill it (so a small one
 * never sits alone next to an empty half).
 */
let gridCols = 0;
function layoutGrid() {
  const g = $("#grid");
  gridCols = innerWidth >= 700 ? 4 : 2;
  const rows: { id: WId; span: number }[][] = [];
  const room = (r: { span: number }[]) => gridCols - r.reduce((a, x) => a + x.span, 0);
  for (const id of widgets) {
    const span = Math.min(gridCols, WIDGETS[id].size === "m" ? 2 : 1);
    let row = rows.find((r) => room(r) >= span);
    if (!row) rows.push((row = []));
    row.push({ id, span });
  }
  for (const r of rows) r[r.length - 1].span += room(r);
  g.innerHTML = rows.flat().map(({ id, span }) => {
    const grown = span > (WIDGETS[id].size === "m" ? 2 : 1);
    return `<button class="w ${span > 1 ? "m" : "s"} ${grown ? "grown" : ""} w-${id}" style="grid-column:span ${span}" data-w="${id}"></button>`;
  }).join("");
  renderWidgets();
}
addEventListener("resize", () => {
  if ((innerWidth >= 700 ? 4 : 2) !== gridCols) layoutGrid();
});

function wHead(icon: string, title: string, color = "") {
  return `<div class="wh" ${color ? `style="color:${color}"` : ""}>${pxHtml(icon, 14)}<span>${title}</span></div>`;
}

function renderKiwiWidget() {
  const el = document.querySelector<HTMLElement>(".w-kiwi");
  if (!el) return;
  const s = net.status;
  const here = st?.where === "phone";
  const msg = !s.paired ? "Pair me" : s.live ? (here ? "Here with you" : "On your laptop") : s.laptopAsleep ? "Napping" : "Waking up…";
  const html = `<div class="kbird ${s.live ? "" : "z"}">${mini(s.live ? "open" : "closed", 3)}<div class="zz"><i>z</i><i>z</i><i>z</i></div></div>
    <div class="wfoot"><b>Kiwiti</b><span>${msg}</span></div>`;
  if (el.dataset.h !== html) {
    el.dataset.h = html;
    el.innerHTML = html;
    drawMinis(el);
  }
}

function renderWidgets() {
  if (!document.querySelector("#grid .w")) return;
  const W = (id: WId) => document.querySelector<HTMLElement>(`.w-${id}`);
  const put = (id: WId, html: string) => {
    const el = W(id);
    if (el && el.dataset.h !== html) (el.dataset.h = html), (el.innerHTML = html);
  };
  renderKiwiWidget();
  put("clock", `<div class="wclock"><b class="num" data-t="clock"></b><span data-t="dayname"></span></div><div class="wfoot"><span data-t="dateshort"></span></div>`);

  // Last known song: only "playing" while the laptop can actually say so.
  const n = st?.np && !net.status.live ? { ...st.np, playing: false } : st?.np;
  const m = W("music");
  if (m) {
    m.classList.toggle("playing", !!n?.playing);
    m.style.setProperty("--art", n?.art ? `url('${n.art}')` : "none");
  }
  put("music", n
    ? `<div class="wart" style="${n.art ? `background-image:url('${n.art}')` : ""}">${n.art ? "" : pxHtml("sounds", 22)}</div>
      <div class="wmeta"><small>${n.playing ? "Now playing" : "Paused"} · ${esc(n.app)}</small><b>${esc(n.title)}</b><span>${esc(n.artist || n.album)}</span>
      ${n.duration ? `<div class="wbar"><i data-t="prog"></i></div>` : ""}</div>
      <span class="wctl"><span class="wsk" data-m="prev">${ICON.prev}</span><span class="wplay" data-m="toggle">${n.playing ? ICON.pause : ICON.play}</span><span class="wsk" data-m="next">${ICON.next}</span></span>`
    : `<div class="wart">${pxHtml("sounds", 22)}</div><div class="wmeta"><small>Music</small><b>Nothing playing</b><span>Play something on your laptop</span></div>`);

  const p = st?.focus.pomo;
  put("focus", p
    ? `${wHead("focus", phaseName(p), p.phase === "focus" ? "var(--tomato)" : "var(--break)")}<div class="wring">${ringSm(Math.max(0, pomoLeft(p)) / p.length, "pomo", p.phase === "focus" ? "focus" : "break")}</div>
       <div class="wfoot"><b class="num" data-t="pomo">${fmt(pomoLeft(p))}</b><span>${p.paused != null ? "Paused" : `Round ${p.round}`}</span></div>`
    : `${wHead("focus", "Pomodoro")}<div class="wbig num">${st?.focus.prefs.focus_min ?? 25}<small>min</small></div>
       <div class="wfoot"><span>${Math.round(st?.focus.today.minutes ?? 0)} min today</span><span class="wgo" data-p="start">${ICON.play}</span></div>`);

  const ts = liveTimers().sort((a, b) => timerLeft(a) - timerLeft(b));
  const t = ts[0];
  put("timer", t
    ? `${wHead("timer", esc(timerName(t)), "var(--gold)")}<div class="wring">${ringSm(timerFrac(t), `timer-${t.id}`, "gold")}</div>
       <div class="wfoot"><b class="num" data-t="timer-${t.id}">${fmt(timerLeft(t))}</b><span>${ts.length > 1 ? `+${ts.length - 1} more` : t.paused != null ? "Paused" : "Running"}</span></div>`
    : `${wHead("timer", "Timer")}<div class="wchips">${[5, 10, 25].map((x) => `<span data-start="${x}">${x}m</span>`).join("")}</div><div class="wfoot"><span>Tap for more</span></div>`);

  const parcels = pocketItems();
  const last = parcels[0];
  put("pocket", last
    ? `${wHead("folder", "Pocket", "var(--kiwi)")}<div class="wfile">${fileIcon(last.name)}</div><div class="wfoot"><b>${esc(last.name)}</b><span>${last.blob ? when(last.at) : "Arriving…"}</span></div>`
    : `${wHead("folder", "Pocket")}<div class="wfile empty">${ICON.pocket}</div><div class="wfoot"><span>Drop a file on Kiwiti</span></div>`);

  const tasks = [...(st?.tasks ?? [])].filter((x) => !x.done).sort((a, b) => (a.due ?? 9e15) - (b.due ?? 9e15));
  put("tasks", `${wHead("tasks", "Tasks")}<div class="wtasks">${
    tasks.length
      ? tasks.slice(0, 3).map((x) => `<span class="wt" data-task="${x.id}"><i></i>${esc(x.text)}</span>`).join("") + (tasks.length > 3 ? `<small>+${tasks.length - 3} more</small>` : "")
      : `<small>All done. Nice.</small>`
  }</div>`);

  put("cards", `${wHead("cards", "Flashcards", "var(--kiwi)")}${cards.loaded ? `<div class="wbig num">${Math.max(0, cards.total - cards.done)}<small>due</small></div>` : `<div class="wfile empty">${pxHtml("cards", 28)}</div>`}<div class="wfoot"><span>${cards.loaded ? (cards.total - cards.done > 0 ? "Tap to review" : "All caught up") : "Tap to load"}</span></div>`);

  const up = upcoming(exams);
  put("exams", up.length
    ? `${wHead("calendar", "Next deadline", "var(--tomato)")}<div class="wbig num">${esc(examLeft(up[0]).big)}<small>${esc(examLeft(up[0]).unit)}</small></div><div class="wfoot"><b>${esc(up[0].name)}</b></div>`
    : `${wHead("calendar", "Deadlines")}<div class="wfile empty">${pxHtml("calendar", 28)}</div><div class="wfoot"><span>Nothing coming up</span></div>`);

  put("weather", wx
    ? `<div class="wh">${ICON.pin}<span>${esc(wx.city || "Here")}</span></div><div class="wxi">${wxIcon(wx.code, wx.day)}</div>
       <div class="wfoot"><b class="num wtemp">${Math.round(wx.temp)}°</b><span>${wxName(wx.code)} · ${Math.round(wx.hi)}° / ${Math.round(wx.lo)}°</span></div>`
    : `<div class="wh">${ICON.pin}<span>Weather</span></div><div class="wxi empty">${wxIcon(1)}</div><div class="wfoot"><span>${wxBusy ? "Looking outside…" : "Tap to see your weather"}</span></div>`);
  const we = W("weather");
  if (we) we.dataset.sky = wx ? (wx.code <= 1 ? (wx.day ? "sun" : "night") : wx.code <= 3 ? "cloud" : "wet") : "";
}

$("#grid").addEventListener("click", (e) => {
  const inner = (e.target as HTMLElement).closest<HTMLElement>("[data-m],[data-p],[data-start],[data-task]");
  if (inner) return; // handled by the global tap handler (quick actions right on the widget)
  const w = (e.target as HTMLElement).closest<HTMLElement>("[data-w]");
  if (!w) return;
  const tool = WIDGETS[w.dataset.w as WId].tool!;
  haptic();
  if (tool === "weather" && !wx) return void loadWeather(true, true);
  if (tool === "kiwi") go("kiwi");
  else if (tool === "pocket") go("pocket");
  else openSheet(tool, w);
});

// Press feel: widgets sink a little under the finger.
document.addEventListener("pointerdown", (e) => {
  const w = (e.target as HTMLElement).closest<HTMLElement>(".w, .row, .btn, .soft, .pitem");
  if (!w) return;
  w.classList.add("press");
  const up = () => (w.classList.remove("press"), removeEventListener("pointerup", up), removeEventListener("pointercancel", up));
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
});

// ---------------------------------------------------------------- sheets (a tool opens out of its widget)

const sheet = $("#sheet");
const sheetCard = $(".card", sheet);
const sheetBody = $(".body", sheet);
let sheetFor: string | null = null;
let sheetFrom: HTMLElement | null = null;

const P = Object.fromEntries(TOOLS.map(([id]) => [id, Object.assign(document.createElement("div"), { className: `page ${id}` })])) as unknown as Record<Tool, HTMLElement>;

function openSheet(what: Tool | "link" | "widgets" | "file", from?: HTMLElement | null, title?: string) {
  touch();
  sheetFor = what;
  sheetFrom = from ?? null;
  $("header b", sheet).textContent = title ?? (what === "link" ? "Kiwi Link" : what === "widgets" ? "Widgets" : TOOLS.find(([id]) => id === what)?.[1] ?? "");
  $("header .act", sheet).innerHTML = what === "vault" ? `<button class="ic" data-v="load">${ICON.refresh}</button>` : "";
  sheetBody.innerHTML = "";
  if (what in P) {
    sheetBody.append(P[what as Tool]);
    renderTool(what as Tool);
    if (what === "vault" && !vault.loaded) loadVault();
    if (what === "cards" && !cards.loaded) loadCards();
    if (what === "exams") loadExams();
    if (what === "weather") void loadWeather(true);
  } else if (what === "link") renderLinkSheet();
  else if (what === "widgets") renderWidgetEditor();
  sheet.classList.add("on");
  sheet.setAttribute("aria-hidden", "false");
  document.body.classList.add("sheeted");
  // Grow out of the widget that was tapped (or rise from the bottom).
  const to = sheetCard.getBoundingClientRect();
  const r = from?.getBoundingClientRect();
  const frames: Keyframe[] = r
    ? [
        { transform: `translate(${r.left - to.left}px, ${r.top - to.top}px) scale(${r.width / to.width}, ${r.height / to.height})`, borderRadius: "40px", opacity: 0.6 },
        { transform: "none", borderRadius: "", opacity: 1 },
      ]
    : [{ transform: `translateY(${innerHeight - to.top}px)` }, { transform: "none" }];
  sheetCard.style.transformOrigin = "0 0";
  sheetCard.animate(frames, { duration: 460, easing: "cubic-bezier(.2,1,.25,1)" });
  sheetBody.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], { duration: 420 });
  $(".scrim", sheet).animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
  tick();
  scheduleFast();
}

function closeSheet() {
  if (!sheet.classList.contains("on")) return;
  const to = sheetCard.getBoundingClientRect();
  const r = sheetFrom?.isConnected ? sheetFrom.getBoundingClientRect() : null;
  const frames: Keyframe[] = r
    ? [{ transform: "none", opacity: 1 }, { transform: `translate(${r.left - to.left}px, ${r.top - to.top}px) scale(${r.width / to.width}, ${r.height / to.height})`, borderRadius: "40px", opacity: 0 }]
    : [{ transform: sheetCard.style.transform || "none" }, { transform: `translateY(${innerHeight}px)` }];
  sheetBody.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: "forwards" });
  $(".scrim", sheet).animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" });
  const a = sheetCard.animate(frames, { duration: 340, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" });
  a.onfinish = () => {
    sheet.classList.remove("on");
    sheet.setAttribute("aria-hidden", "true");
    document.body.classList.remove("sheeted");
    sheetCard.style.transform = "";
    a.cancel();
    sheet.getAnimations({ subtree: true }).forEach((x) => x.cancel());
    sheetFor = null;
    sheetBody.innerHTML = "";
    renderWidgets();
  };
}
sheet.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("[data-close], .scrim")) closeSheet();
});

// Pull the sheet down to close it.
(() => {
  let y0 = 0, dy = 0, dragging = false;
  const head = sheetCard;
  head.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest(".grab, header") || t.closest("button")) return;
    dragging = true;
    y0 = e.clientY;
    dy = 0;
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    dy = Math.max(0, e.clientY - y0);
    sheetCard.style.transform = `translateY(${dy}px)`;
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    if (dy > 110) {
      sheetFrom = null;
      closeSheet();
    } else sheetCard.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(.2,1.3,.4,1)" }), (sheetCard.style.transform = "");
  };
  head.addEventListener("pointerup", end);
  head.addEventListener("pointercancel", end);
})();

function renderTool(id: Tool) {
  ({ weather: renderWeather, clock: renderClock, music: renderMusic, focus: renderFocus, timer: renderTimer, watch: renderWatch, cards: renderCards, tasks: renderTasks, exams: renderExams, vault: renderVault })[id]();
}

// ---------------------------------------------------------------- Kiwi Link sheet

function renderLinkSheet() {
  const s = net.status;
  const how = !s.paired
    ? ["Not paired yet", "On your laptop open Kiwiti → Settings → Phone and scan the code with this phone's camera."]
    : s.live
      ? s.path === "lan"
        ? ["Linked, same Wi-Fi", "Your phone talks straight to your laptop across the room, at full Wi-Fi speed."]
        : s.path === "direct"
          ? ["Linked, direct", "Your phone and laptop found a straight line to each other over the internet."]
          : s.path === "wifi"
            ? ["Home Wi-Fi page", "Connected over your home Wi-Fi. For anywhere else, scan the Kiwi Link code in Settings → Phone."]
            : ["Linked, over the internet", "Going through Kiwi's relay, end-to-end encrypted. On the same Wi-Fi it goes direct by itself."]
      : s.laptopAsleep
        ? ["Your laptop is asleep", "Open it (or Kiwiti) and this reconnects by itself. Things you send now go when it wakes."]
        : ["Looking for your laptop…", "No internet on this phone right now. It reconnects on its own as soon as there is."];
  sheetBody.innerHTML = `<div class="linkart ${s.live ? "live" : s.laptopAsleep ? "sleep" : "wait"} ${s.path}">
      <div class="end">${ICON.phone}<small>This phone</small></div>
      <div class="wire"><i></i><i></i><i></i><i></i><i></i></div>
      <div class="end">${ICON.laptop}<small>Laptop</small></div></div>
    <h2>${how[0]}</h2><p class="muted">${how[1]}</p>
    <div class="rows">
      <div class="row static"><span>Encryption</span><b>End to end</b></div>
      <div class="row static"><span>Pairing</span><b>${s.paired ? "Saved on this phone" : "None"}</b></div>
    </div>
    ${s.paired ? `<button class="btn ghost wide" data-unpair>Unpair this phone</button>` : ""}
    ${installHint()}`;
}

function installHint() {
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone;
  if (standalone || net.mode !== "link") return "";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  return `<div class="hint">${pxHtml("phone", 18)}<div><b>Put Kiwiti on your home screen</b><span>${
    ios ? "Tap Share, then Add to Home Screen. He opens full screen, one tap away." : "Tap Install below, or your browser's menu → Install app."
  }</span>${installEvt ? `<button class="btn go sm" data-install>Install</button>` : ""}</div></div>`;
}
let installEvt: any = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvt = e;
});

// ---------------------------------------------------------------- tools

function renderTools() {
  const v = $('[data-view="tools"]');
  const out = net.outboxLeft;
  v.innerHTML = `<h2 class="vt">Tools</h2>
    <div class="tgrid">${TOOLS.filter(([id]) => id !== "clock").map(([id, name, icon]) => `<button class="tile" data-tool="${id}"><span class="ti t-${id}">${pxHtml(icon, 22)}</span><b>${name}</b><small>${toolSub(id)}</small></button>`).join("")}</div>
    <h3 class="sub">Send to your laptop</h3>
    <div class="rows">
      <button class="row" data-v="photo"><span class="ri">${ICON.cam}</span><span>Take a photo<small>Goes to the Vault, tagged #phone</small></span>${ICON.chev}</button>
      <button class="row" data-v="gallery"><span class="ri">${ICON.image}</span><span>Photos from your gallery</span>${ICON.chev}</button>
      <button class="row" data-v="pdf"><span class="ri">${ICON.doc}</span><span>A PDF</span>${ICON.chev}</button>
    </div>
    ${out ? `<p class="muted center">${out} waiting to go when your laptop's reachable</p>` : ""}
    <h3 class="sub">This phone</h3>
    <div class="rows">
      <button class="row" data-sheet="widgets"><span class="ri">${ICON.grid}</span><span>Home widgets</span>${ICON.chev}</button>
      <button class="row" data-sheet="link"><span class="ri">${ICON.laptop}</span><span>Kiwi Link<small>${esc($("#pill span").textContent ?? "")}</small></span>${ICON.chev}</button>
      <button class="row" data-goto="kiwi"><span class="ri">${ICON.bird}</span><span>Stand mode<small>Screen stays on beside your laptop</small></span>${ICON.chev}</button>
    </div>`;
}
function toolSub(id: Tool) {
  if (!st) return "";
  if (id === "focus") return st.focus.pomo ? `${phaseName(st.focus.pomo)} · <span class="num" data-t="pomo">${fmt(pomoLeft(st.focus.pomo))}</span>` : `${Math.round(st.focus.today.minutes)} min today`;
  if (id === "timer") return liveTimers().length ? `${liveTimers().length} running` : "Quick timers";
  if (id === "watch") return st.focus.watch ? (st.focus.watch.paused != null ? "Paused" : "Running") : "Laps";
  if (id === "music") return st.np ? esc(st.np.title) : "Nothing playing";
  if (id === "cards") return cards.loaded ? `${Math.max(0, cards.total - cards.done)} due` : "Review";
  if (id === "tasks") return `${st.tasks?.filter((t) => !t.done).length ?? 0} to do`;
  if (id === "exams") return upcoming(exams).length ? esc(upcoming(exams)[0].name) : "Countdowns";
  if (id === "vault") return "Snips and photos";
  if (id === "weather") return wx ? `${Math.round(wx.temp)}° · ${wxName(wx.code)}` : "Here and now";
  return "";
}

// ---------------------------------------------------------------- weather (free, no account: Open-Meteo)

type Wx = { temp: number; code: number; day: boolean; hi: number; lo: number; city: string; at: number; lat: number; lon: number; hours: { t: number; temp: number; code: number }[] };
let wx: Wx | null = (() => {
  try {
    return JSON.parse(store.get("kiwi.phone.wx") || "null");
  } catch {
    return null;
  }
})();
let wxBusy = false;
/** The laptop's city if it has one set, else where this phone is (asked once, only after a tap). */
function wxWhere(): { lat: number; lon: number; city: string } | null {
  if (st?.place) return { lat: st.place.lat, lon: st.place.lon, city: st.place.city };
  try {
    return JSON.parse(store.get("kiwi.phone.geo") || "null");
  } catch {
    return null;
  }
}
async function loadWeather(force = false, ask = false) {
  let at = wxWhere();
  if (!at && ask && "geolocation" in navigator) {
    wxBusy = true;
    renderWidgets();
    at = await new Promise((ok) =>
      navigator.geolocation.getCurrentPosition(
        (p) => ok({ lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2), city: "" }),
        () => ok(null),
        { maximumAge: 3_600_000, timeout: 15_000 },
      ),
    );
    if (at) store.set("kiwi.phone.geo", JSON.stringify(at));
  }
  if (!at) {
    wxBusy = false;
    renderWidgets();
    return;
  }
  const same = wx && Math.abs(wx.lat - at.lat) < 0.05 && Math.abs(wx.lon - at.lon) < 0.05;
  if (same && !force && Date.now() - wx!.at < 30 * 60_000) return;
  if (same && Date.now() - wx!.at < 5 * 60_000) return;
  wxBusy = true;
  try {
    const f = /^en-(US|LR|MM)|^(my|lr)\b/i.test(navigator.language) ? "&temperature_unit=fahrenheit" : "";
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${at.lat}&longitude=${at.lon}&current=temperature_2m,weather_code,is_day&hourly=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&forecast_hours=12&forecast_days=1&timezone=auto&timeformat=unixtime${f}`);
    const j = await r.json();
    wx = {
      temp: j.current.temperature_2m, code: j.current.weather_code, day: !!j.current.is_day,
      hi: j.daily.temperature_2m_max[0], lo: j.daily.temperature_2m_min[0], city: at.city, at: Date.now(), lat: at.lat, lon: at.lon,
      hours: (j.hourly.time as number[]).map((t, i) => ({ t: t * 1000, temp: j.hourly.temperature_2m[i], code: j.hourly.weather_code[i] })),
    };
    store.set("kiwi.phone.wx", JSON.stringify(wx));
  } catch {}
  wxBusy = false;
  renderWidgets();
  if (sheetFor === "weather") renderWeather();
}
setInterval(() => document.visibilityState === "visible" && void loadWeather(), 10 * 60_000);

function renderWeather() {
  if (!wx) {
    P.weather.innerHTML = `<div class="empty">${wxIcon(1)}<b>${wxBusy ? "Looking outside…" : "Your weather"}</b><span>Uses the city set in Kiwiti on your laptop, or this phone's location if you allow it. Nothing else is shared.</span>${wxBusy ? "" : `<button class="btn go" data-wx>Show my weather</button>`}</div>`;
    return;
  }
  P.weather.innerHTML = `<div class="k">${esc(wx.city || "Where you are")}</div><div class="wxbig">${wxIcon(wx.code, wx.day)}</div>
    <div class="ex-big num wxt">${Math.round(wx.temp)}°</div><div class="ex-unit">${wxName(wx.code)} · high ${Math.round(wx.hi)}° · low ${Math.round(wx.lo)}°</div>
    <div class="hours">${wx.hours.map((h, i) => `<span style="animation-delay:${i * 0.03}s"><small>${i ? new Date(h.t).toLocaleTimeString([], { hour: "numeric" }) : "Now"}</small>${wxIcon(h.code, new Date(h.t).getHours() >= 6 && new Date(h.t).getHours() < 19)}<b class="num">${Math.round(h.temp)}°</b></span>`).join("")}</div>
    <p class="muted small center">Updated ${when(wx.at)} · Open-Meteo</p>`;
}

// ---------------------------------------------------------------- the tools themselves

let selTimer: number | null = null;

function renderClock() {
  P.clock.innerHTML = `<div class="time num" data-t="clock"></div><div class="date" data-t="date"></div><div class="next"></div>`;
  renderNext();
}
function renderNext() {
  if (!st) return;
  const out: string[] = [];
  const p = st.focus.pomo;
  if (p && (p.paused != null || pomoLeft(p) > 0)) out.push(`<span class="chip"><i style="background:var(--${p.phase === "focus" ? "tomato" : "break"})"></i>${phaseName(p)} <b class="num" data-t="pomo">${fmt(pomoLeft(p))}</b></span>`);
  const t = soonest();
  if (t) out.push(`<span class="chip"><i style="background:var(--gold)"></i>${esc(timerName(t))} <b class="num" data-t="timer-${t.id}">${fmt(timerLeft(t))}</b></span>`);
  if (st.np?.playing && net.status.live) out.push(`<span class="chip"><i style="background:rgb(var(--tint))"></i>${esc(st.np.title)}</span>`);
  for (const r of st.soon.slice(0, out.length ? 1 : 2))
    out.push(`<span class="chip muted">${new Date(r.due! - skew).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · ${esc(r.text)}</span>`);
  const html = out.join("");
  document.querySelectorAll<HTMLElement>(".next").forEach((b) => b.innerHTML !== html && (b.innerHTML = html));
}
const soonest = () => liveTimers().sort((a, b) => timerLeft(a) - timerLeft(b))[0];

function renderMusic() {
  const n = st?.np;
  if (!n) {
    P.music.innerHTML = `<div class="empty">${pxHtml("sounds", 40)}<b>Nothing playing</b><span>Start a song on your laptop and it shows up here.</span></div>`;
    return;
  }
  const art = n.art ? `background-image:url('${n.art}')` : "";
  P.music.innerHTML = `<div class="mbg" style="${art}"></div><div class="in">
    <div class="art" style="${art}">${n.art ? "" : pxHtml("sounds", 48)}</div>
    <div class="meta"><div class="k">${n.playing ? "Now playing" : "Paused"} · ${esc(n.app)}</div>
      <div class="t">${esc(n.title)}</div><div class="a">${esc(n.artist || n.album)}</div>
      ${n.duration ? `<div class="bar" data-seek><div><i data-t="prog"></i></div></div><div class="times num"><span data-t="pos"></span><span>${fmt(n.duration)}</span></div>` : ""}
      <div class="ctl"><button class="btn" data-m="prev" ${n.can_prev ? "" : "disabled"}>${ICON.prev}</button>
        <button class="btn big" data-m="toggle">${n.playing ? ICON.pause : ICON.play}</button>
        <button class="btn" data-m="next" ${n.can_next ? "" : "disabled"}>${ICON.next}</button></div></div></div>`;
}

function renderFocus() {
  const f = st?.focus;
  if (!f) return void (P.focus.innerHTML = waiting());
  const p = f.pomo;
  const today = `<div class="stat"><span><b class="num">${Math.round(f.today.minutes)}</b> min focused today</span><span><b class="num">${f.today.pomodoros}</b> sessions</span></div>`;
  if (!p) {
    P.focus.innerHTML = `${dial(1, "focus", fmt(f.prefs.focus_min * 60000), "ready", "pomo")}
      <div class="ctl"><button class="btn wide go" data-p="start">${ICON.play} Start focus</button></div>${today}`;
    return;
  }
  const paused = p.paused != null;
  const rounds = Array.from({ length: f.prefs.rounds }, (_, i) => `<i class="${i + 1 < p.round || (i + 1 === p.round && p.phase !== "focus") ? "done" : i + 1 === p.round ? "now" : ""}"></i>`).join("");
  P.focus.innerHTML = `<div class="k" style="color:var(--${p.phase === "focus" ? "tomato" : "break"})">${phaseName(p)}${paused ? " · paused" : ""}</div>
    ${dial(Math.max(0, pomoLeft(p)) / p.length, p.phase === "focus" ? "focus" : "break", fmt(pomoLeft(p)), p.label || `Round ${p.round}`, "pomo")}
    <div class="rounds">${rounds}</div>
    <div class="ctl"><button class="btn red" data-p="stop">${ICON.stop}</button>
      <button class="btn big" data-p="${paused ? "resume" : "pause"}">${paused ? ICON.play : ICON.pause}</button>
      <button class="btn" data-p="skip">${ICON.skip}</button></div>${today}`;
}

function renderTimer() {
  const ts = liveTimers().sort((a, b) => timerLeft(a) - timerLeft(b));
  const t = ts.find((x) => x.id === selTimer) ?? ts[0];
  const quick = `<div class="chips">${[1, 3, 5, 10, 15, 25, 45, 60].map((m) => `<button data-start="${m}">${m}m</button>`).join("")}</div>`;
  if (!t) {
    P.timer.innerHTML = `${dial(0, "gold", "0:00", "pick one", "none")}${quick}`;
    return;
  }
  const paused = t.paused != null;
  const others = ts.length > 1
    ? `<div class="list">${ts.map((x) => `<button class="${x.id === t.id ? "on" : ""}" data-sel="${x.id}"><span>${esc(timerName(x))}</span><b class="num" data-t="timer-${x.id}">${fmt(timerLeft(x))}</b></button>`).join("")}</div>`
    : "";
  P.timer.innerHTML = `<div class="k">${esc(timerName(t))}${paused ? " · paused" : ""}</div>
    ${dial(timerFrac(t), "gold", fmt(timerLeft(t)), t.length ? `of ${fmt(t.length)}` : "", `timer-${t.id}`)}
    <div class="ctl"><button class="btn red" data-t-act="cancel" data-id="${t.id}">${ICON.x}</button>
      <button class="btn big" data-t-act="${paused ? "resume" : "pause"}" data-id="${t.id}">${paused ? ICON.play : ICON.pause}</button>
      <button class="btn txt" data-t-act="add" data-id="${t.id}">+1m</button></div>${others}${quick}`;
  selTimer = t.id;
}

function renderWatch() {
  const w = st?.focus.watch;
  const run = w && w.paused == null;
  const laps = w?.laps ?? [];
  P.watch.innerHTML = `<div class="big num" data-t="watch">${fmt(w ? watchMs(w) : 0, true)}</div>
    <div class="laps num">${laps.slice(-5).reverse().map((l, i) => `<span><em>Lap ${laps.length - i}</em>${fmt(l - (laps[laps.length - i - 2] ?? 0), true).replace(/<\/?small>/g, "")}</span>`).join("")}</div>
    <div class="ctl">${w ? `<button class="btn" data-w="${run ? "lap" : "reset"}">${run ? ICON.flag : ICON.reset}</button>` : ""}
      <button class="btn big ${run ? "" : "go"}" data-w="${!w ? "start" : run ? "pause" : "resume"}">${run ? ICON.pause : ICON.play}</button></div>`;
}

const waiting = () => `<div class="empty">${mini("closed", 3)}<b>Waiting for your laptop</b><span>This fills in as soon as it's reachable.</span></div>`;

// ---------------------------------------------------------------- flashcards

type PCard = Memory & { id: string; f: string; b: string; cl?: number; fi?: string; bi?: string };
type DueCard = { deck: string; card: PCard };
const cards = { loaded: false, total: 0, queue: [] as DueCard[], ret: {} as Record<string, number>, flipped: false, done: 0 };

async function loadCards() {
  const r = await ask<{ decks: { id: string; retention?: number }[]; total: number; due: DueCard[] }>("cards");
  if (!r) return;
  cards.loaded = true;
  cards.total = r.total;
  cards.done = 0;
  cards.queue = r.due;
  cards.ret = Object.fromEntries(r.decks.map((d) => [d.id, d.retention ?? 0.9]));
  cards.flipped = false;
  renderCards();
  renderWidgets();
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
  if (!cards.loaded) {
    P.cards.innerHTML = `<div class="empty">${pxHtml("cards", 40)}<b>Your due cards</b><span>Grades go straight back to your decks on the laptop.</span><button class="btn go" data-c="load">Load cards</button></div>`;
    return;
  }
  const it = cards.queue[0];
  if (!it) {
    P.cards.innerHTML = `<div class="empty">${pxHtml("check", 40)}<b>${cards.done ? `Done! ${cards.done} reviewed.` : "Nothing due. Nice work."}</b><button class="btn" data-c="load">Check again</button></div>`;
    return;
  }
  const c = it.card;
  const out = preview(c, cards.ret[it.deck] ?? 0.9, now());
  const left = Math.max(0, cards.total - cards.done);
  P.cards.innerHTML = `<div class="fcbar"><i style="width:${cards.total ? (cards.done / cards.total) * 100 : 0}%"></i></div><div class="muted small">${left} left</div>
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
  if (g === 1) cards.queue.push({ deck: it.deck, card: next }), cards.done--;
  haptic(g === 1 ? 20 : 8);
  renderCards();
  await ask("grade", { deck: it.deck, card: next });
  if (!cards.queue.length && cards.total > cards.done) loadCards();
}

// ---------------------------------------------------------------- tasks

function renderTasks() {
  const el = P.tasks;
  if (!el.querySelector(".tadd")) {
    el.innerHTML = `<div class="tadd"><input placeholder="Add a task…" enterkeyhint="done" /><button class="btn go sm" data-c="taskAdd">${ICON.plus}</button></div><div class="tl"></div>`;
    el.querySelector("input")!.addEventListener("keydown", (e) => e.key === "Enter" && addTask());
  }
  const ts = [...(st?.tasks ?? [])].sort((a, b) => Number(a.done) - Number(b.done) || (a.due ?? 9e15) - (b.due ?? 9e15));
  const html = ts.length
    ? ts.map((t) => `<button class="task ${t.done ? "done" : ""}" data-task="${t.id}"><i>${pxHtml("check", 12)}</i><span>${esc(t.text)}</span>${t.due ? `<small>${new Date(t.due - skew).toLocaleDateString([], { month: "short", day: "numeric" })}</small>` : ""}</button>`).join("")
    : `<div class="empty">${pxHtml("tasks", 36)}<b>Nothing to do</b><span>Enjoy it.</span></div>`;
  const tl = el.querySelector(".tl")!;
  if (tl.innerHTML !== html) tl.innerHTML = html;
}
function addTask() {
  const i = P.tasks.querySelector("input");
  const t = i?.value.trim();
  if (!i || !t) return;
  i.value = "";
  haptic();
  cmd("taskAdd", { text: t });
}

// ---------------------------------------------------------------- deadlines

let exams: Exam[] = (() => {
  try {
    return JSON.parse(store.get("kiwi.phone.exams") || "[]");
  } catch {
    return [];
  }
})();
let examsAt = 0;
async function loadExams() {
  if (Date.now() - examsAt < 60_000) return renderExams();
  const r = await ask<{ exams: Exam[] | null }>("exams");
  if (!r) return renderExams();
  examsAt = Date.now();
  exams = Array.isArray(r.exams) ? r.exams : [];
  store.set("kiwi.phone.exams", JSON.stringify(exams));
  renderExams();
  renderWidgets();
}
function renderExams() {
  const up = upcoming(exams);
  let html: string;
  if (!up.length) html = `<div class="empty">${pxHtml("calendar", 40)}<b>Nothing coming up</b><span>Add one in Deadlines on your laptop.</span></div>`;
  else {
    const l = examLeft(up[0]);
    html = `<div class="k">Next up</div><div class="ex-big num${l.big.length > 3 ? " long" : ""}">${esc(l.big)}</div><div class="ex-unit">${esc(l.unit)} · <b>${esc(up[0].name)}</b>${up[0].time ? ` at ${esc(up[0].time)}` : ""}</div>
      <div class="rows">${up.slice(1, 8).map((e) => `<div class="row static"><span>${esc(e.name)}</span><b class="num">${esc(examLeft(e).short)}</b></div>`).join("")}</div>`;
  }
  if (P.exams.innerHTML !== html) P.exams.innerHTML = html;
}
setInterval(() => sheetFor === "exams" && renderExams(), 15_000);

// ---------------------------------------------------------------- vault

type VItem = { id: string; at: number; tags: string[]; note: string; kind?: string | null; name?: string | null };
const vault = { loaded: false, items: [] as VItem[], open: null as VItem | null, url: "" };
const vthumbs = new Map<string, string>();
async function loadVault() {
  const r = await ask<{ items: VItem[] }>("vault");
  if (!r) return;
  vault.loaded = true;
  vault.items = r.items;
  renderVault();
}
function renderVault() {
  const el = P.vault;
  const btns = `<div class="vbtns"><button class="btn sm" data-v="photo">${ICON.cam} Camera</button><button class="btn sm" data-v="gallery">${ICON.image} Gallery</button><button class="btn sm" data-v="pdf">${ICON.doc} PDF</button></div>`;
  let html: string;
  if (vault.open) {
    const v = vault.open;
    const pdf = v.kind === "pdf";
    html = `<div class="vview">${pdf ? `<img data-th="${v.id}" alt=""/><div class="vname">${esc(v.name ?? "PDF")}</div>` : `<img data-full="${v.id}" alt=""/>`}</div>
      <div class="vtags muted">${v.tags.map((t) => `#${esc(t)}`).join(" ")}${v.note ? ` · ${esc(v.note)}` : ""}</div>
      <div class="ctl"><button class="btn" data-v="back">${ICON.back}</button><button class="btn wide go" data-v="save">${ICON.share} Save or share</button></div>`;
  } else if (!vault.loaded) html = `${btns}<div class="empty">${pxHtml("vault", 40)}<b>Loading your Vault…</b></div>`;
  else if (!vault.items.length) html = `${btns}<div class="empty">${pxHtml("vault", 40)}<b>Nothing in the Vault yet</b><span>Snips from your laptop and photos from here land in it.</span></div>`;
  else html = `${btns}<div class="vgrid">${vault.items.map((v) => `<button data-v="o${v.id}" class="${v.kind === "pdf" ? "pdf" : ""}"><img data-th="${v.id}" alt=""/>${v.kind === "pdf" ? `<span>${esc(v.name ?? "PDF")}</span>` : ""}</button>`).join("")}</div>`;
  if (el.dataset.h === html) return;
  el.dataset.h = html;
  el.innerHTML = html;
  thumbsIn(el);
  const full = el.querySelector<HTMLImageElement>("img[data-full]");
  if (full) void net.vaultFile(full.dataset.full!).then((r) => r && ((vault.url = r.url), (full.src = r.url)));
}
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
  }, { root: sheetBody });
  el.querySelectorAll<HTMLImageElement>("img[data-th]").forEach((i) => vio!.observe(i));
}
async function vaultTap(v: string) {
  if (v === "load") loadVault();
  else if (v === "back") (vault.open = null), renderVault();
  else if (v === "photo") $<HTMLInputElement>("#cam").click();
  else if (v === "gallery") $<HTMLInputElement>("#gal").click();
  else if (v === "pdf") $<HTMLInputElement>("#pdfin").click();
  else if (v === "save" && vault.open) {
    const it = vault.open;
    toast("vault", "Getting it from your laptop…", it.name ?? "Snip", "home");
    const r = await net.vaultFile(it.id);
    if (!r) return toast("info", "Couldn't get that one", "Is your laptop awake?", "home");
    const name = it.kind === "pdf" ? (it.name ?? "file.pdf") : `snip-${it.id}.png`;
    await saveBlob(r.blob, name);
  } else if (v.startsWith("o")) (vault.open = vault.items.find((x) => x.id === v.slice(1)) ?? null), renderVault();
}

// ---------------------------------------------------------------- pocket (laptop → phone)

type Got = Parcel & { blob?: Blob; type?: string };
let got: Got[] = [];
const inFlight = new Map<number, number>(); // id → progress 0..1
/** Bigger than this, it waits for a tap (no surprise data use). */
const AUTO_MAX = 150 << 20;

async function loadGot() {
  try {
    got = (await net.idb<Got[]>("pocket", (s) => s.getAll())).sort((a, b) => b.at - a.at);
  } catch {
    got = [];
  }
}
/** Everything in the pocket: arrived here, plus waiting on the laptop. */
function pocketItems(): Got[] {
  const have = new Set(got.map((g) => g.id));
  const pending = (st?.pocket ?? []).filter((p) => !have.has(p.id) && !dismissed.has(p.id));
  return [...pending, ...got].sort((a, b) => b.at - a.at);
}
const dismissed = new Set<number>(JSON.parse(store.get("kiwi.phone.dismissed") || "[]"));

async function pullPocket(only?: number) {
  if (!net.status.live || !st?.pocket) return;
  const have = new Set(got.map((g) => g.id));
  for (const p of st.pocket) {
    if (have.has(p.id) || inFlight.has(p.id) || dismissed.has(p.id)) continue;
    if (only !== undefined ? p.id !== only : p.size > AUTO_MAX) continue;
    inFlight.set(p.id, 0);
    flyIn(p);
    renderPocket();
    try {
      const blob = await net.pocketFile(p.id, p.size, (f) => {
        inFlight.set(p.id, f);
        progressTo(p.id, f);
      });
      const g: Got = { ...p, blob, type: mimeOf(p.name) };
      await net.idb("pocket", (s) => s.put(g), true);
      got.unshift(g);
      landed(p);
    } catch {
      toast("info", `Couldn't bring ${p.name}`, "It'll try again next time", "pocket");
    } finally {
      inFlight.delete(p.id);
      renderPocket();
      renderWidgets();
    }
  }
}

function mimeOf(name: string) {
  const e = name.split(".").pop()?.toLowerCase() ?? "";
  return ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic", pdf: "application/pdf", mp4: "video/mp4", mov: "video/quicktime", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", txt: "text/plain", zip: "application/zip" } as Record<string, string>)[e] ?? "application/octet-stream";
}
function fileIcon(name: string) {
  const t = mimeOf(name);
  return t.startsWith("image/") ? ICON.image : t === "application/pdf" ? ICON.doc : t.startsWith("video/") ? ICON.cam : ICON.file;
}

const thumbUrls = new Map<number, string>();
function renderPocket() {
  const v = $('[data-view="pocket"]');
  const items = pocketItems();
  const badge = $("#tabs .badge");
  const fresh = got.filter((g) => !g.blob || g.at > Number(store.get("kiwi.phone.pocketSeen") || 0)).length + (st?.pocket ?? []).filter((p) => !got.some((g) => g.id === p.id) && !dismissed.has(p.id)).length;
  badge.textContent = tab === "pocket" || !fresh ? "" : String(fresh);
  if (tab !== "pocket") return;
  store.set("kiwi.phone.pocketSeen", String(Date.now()));
  const list = items.length
    ? `<div class="plist">${items.map((p) => {
        const f = inFlight.get(p.id);
        const ready = !!(p as Got).blob;
        const img = ready && (p as Got).type?.startsWith("image/");
        if (img && !thumbUrls.has(p.id)) thumbUrls.set(p.id, URL.createObjectURL((p as Got).blob!));
        return `<button class="pitem ${ready ? "ready" : f !== undefined ? "coming" : "waiting"}" data-pk="${p.id}">
          <span class="pthumb" ${img ? `style="background-image:url('${thumbUrls.get(p.id)}')"` : ""}>${img ? "" : fileIcon(p.name)}${f !== undefined ? ringSm(f, `pk-${p.id}`, "kiwi") : ""}</span>
          <span class="pname"><b>${esc(p.name)}</b><small>${size(p.size)} · ${ready ? when(p.at) : f !== undefined ? `<span data-pkt="${p.id}">${Math.round(f * 100)}%</span>` : "Tap to bring it over"}</small></span>
          ${ready ? ICON.chev : f === undefined ? ICON.down : ""}</button>`;
      }).join("")}</div>`
    : `<div class="empty pempty">${mini("happy", 4)}<b>Nothing in your pocket</b><span>Drag a file onto Kiwiti on your laptop and pick <i>Send to my phone</i>. It's here the next time you open this, even if your phone was off.</span></div>`;
  v.innerHTML = `<h2 class="vt">Pocket</h2><div id="lane"></div>${list}
    <h3 class="sub">Send to your laptop</h3>
    <div class="qa"><button class="soft" data-v="photo">${ICON.cam}<span>Camera</span></button><button class="soft" data-v="gallery">${ICON.image}<span>Photos</span></button><button class="soft" data-v="pdf">${ICON.doc}<span>PDF</span></button></div>
    ${net.outboxLeft ? `<p class="muted center">${net.outboxLeft} waiting for your laptop · they go by themselves</p>` : ""}`;
  drawMinis(v);
}
function progressTo(id: number, f: number) {
  const r = document.querySelector<SVGCircleElement>(`[data-dial="pk-${id}"]`);
  if (r) r.style.strokeDashoffset = String(Number(r.dataset.c) * (1 - f));
  const t = document.querySelector(`[data-pkt="${id}"]`);
  if (t) t.textContent = `${Math.round(f * 100)}%`;
  const p = document.querySelector<HTMLElement>(".parcel");
  if (p) p.style.setProperty("--f", String(f));
}

/** A parcel flies in from the laptop's side along a dotted path. */
function flyIn(p: Parcel) {
  document.querySelector(".parcel")?.remove();
  const el = document.createElement("div");
  el.className = "parcel";
  el.innerHTML = `<svg class="path" viewBox="0 0 300 200" preserveAspectRatio="none"><path d="M300 0 C 210 10, 120 60, 40 190"/></svg><div class="box">${pxHtml("folder", 20)}<span>${esc(p.name)}</span></div>`;
  document.body.append(el);
  el.querySelector(".box")!.animate(
    [{ offsetDistance: "0%", opacity: 0, transform: "scale(.6)" }, { offsetDistance: "20%", opacity: 1, transform: "scale(1)" }, { offsetDistance: "70%" }],
    { duration: 1400, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
  );
  haptic(10);
}
function landed(p: Parcel) {
  const el = document.querySelector<HTMLElement>(".parcel");
  if (el) {
    const box = el.querySelector<HTMLElement>(".box")!;
    const target = (tab === "pocket" ? document.querySelector(`[data-pk="${p.id}"]`) : document.querySelector('[data-tab="pocket"]'))?.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    box.getAnimations().forEach((a) => a.commitStyles?.());
    box.getAnimations().forEach((a) => a.cancel());
    const dx = target ? target.left + target.width / 2 - (b.left + b.width / 2) : 0;
    const dy = target ? target.top + target.height / 2 - (b.top + b.height / 2) : 80;
    const a = box.animate([{ translate: "0 0", scale: 1 }, { translate: `${dx}px ${dy}px`, scale: 0.2, opacity: 0.2 }], { duration: 520, easing: "cubic-bezier(.5,0,.75,0)", fill: "forwards" });
    el.querySelector(".path")!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" });
    a.onfinish = () => el.remove();
  }
  setTimeout(() => {
    const t = document.querySelector<HTMLElement>('[data-tab="pocket"]');
    t?.animate([{ transform: "scale(1)" }, { transform: "scale(1.25)" }, { transform: "scale(.95)" }, { transform: "scale(1)" }], { duration: 480, easing: "ease-out" });
    haptic(18);
    chirp(0.04);
  }, 480);
  toast("folder", "Kiwiti brought you a file", p.name, "pocket");
}

async function openParcel(id: number) {
  const g = got.find((x) => x.id === id);
  if (!g?.blob) {
    if (!net.status.live) return toast("info", "Your laptop isn't reachable", "It comes over when it is", "pocket");
    return void pullPocket(id);
  }
  openSheet("file" as any, document.querySelector<HTMLElement>(`[data-pk="${id}"]`), g.name);
  const url = URL.createObjectURL(g.blob);
  const t = g.type ?? "";
  const view = t.startsWith("image/")
    ? `<img src="${url}" alt="" />`
    : t.startsWith("video/")
      ? `<video src="${url}" controls playsinline></video>`
      : t.startsWith("audio/")
        ? `<div class="empty">${pxHtml("sounds", 40)}<b>${esc(g.name)}</b></div><audio src="${url}" controls></audio>`
        : t === "application/pdf"
          ? `<iframe src="${url}" title="${esc(g.name)}"></iframe>`
          : `<div class="empty">${fileIcon(g.name)}<b>${esc(g.name)}</b><span>${size(g.size)}</span></div>`;
  sheetBody.innerHTML = `<div class="fview">${view}</div><div class="muted center small">${size(g.size)} · from your laptop ${when(g.at)}</div>
    <div class="ctl"><button class="btn red" data-pkdel="${id}">${ICON.trash}</button><button class="btn wide go" data-pksave="${id}">${ICON.share} Save or share</button></div>`;
}

/** iPhone: the share sheet (Save to Photos / Files). Elsewhere: a download. */
async function saveBlob(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type || mimeOf(name) });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

async function removeParcel(id: number) {
  await net.idb("pocket", (s) => s.delete(id), true);
  got = got.filter((g) => g.id !== id);
  dismissed.add(id);
  store.set("kiwi.phone.dismissed", JSON.stringify([...dismissed].slice(-200)));
  closeSheet();
  renderPocket();
  renderWidgets();
}

// ---------------------------------------------------------------- phone → laptop

$<HTMLInputElement>("#cam").addEventListener("change", sendPhotos);
$<HTMLInputElement>("#gal").addEventListener("change", sendPhotos);
async function sendPhotos(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])].slice(0, 20);
  input.value = "";
  if (!files.length) return;
  touch();
  let now = 0, kept = 0;
  for (const [i, file] of files.entries()) {
    toast("studio", files.length > 1 ? `Sending ${i + 1} of ${files.length}…` : "Sending to your laptop…", "Vault · #phone", tab);
    try {
      const png = await net.toPng(file);
      (await net.deliverOrKeep("/api/photo", png, "Photo")) ? now++ : kept++;
    } catch (err) {
      toast("info", "Couldn't send the photo", String((err as Error)?.message || err), tab);
    }
  }
  if (now) toast("check", now > 1 ? `${now} photos in your Vault` : "Saved to your Vault", "Tagged #phone", tab), scene.cheer(), vault.loaded && loadVault();
  if (kept) toast("moon", "Your laptop's away", `${kept > 1 ? `${kept} photos go` : "It goes"} as soon as it's back`, tab);
  renderPocket();
}
$<HTMLInputElement>("#pdfin").addEventListener("change", async () => {
  const pdfIn = $<HTMLInputElement>("#pdfin");
  const f = pdfIn.files?.[0];
  pdfIn.value = "";
  if (!f) return;
  if (f.size > 64 << 20) return toast("info", "That PDF is too big", "64 MB at most", tab);
  toast("pdf", "Sending to your laptop…", f.name, tab);
  try {
    if (await net.deliverOrKeep(`/api/pdf?name=${encodeURIComponent(f.name)}`, f, f.name)) {
      toast("check", "PDF saved to your Vault", "Tagged #phone", tab);
      if (vault.loaded) loadVault();
    } else toast("moon", "Your laptop's away", "It goes as soon as it's back", tab);
  } catch (err) {
    toast("info", "Couldn't send the PDF", String((err as Error)?.message || err), tab);
  }
  renderPocket();
});
net.onOutbox((left, sent) => {
  if (sent) toast("check", `${sent} is on your laptop`, left ? `${left} more on the way` : "All delivered", tab);
  renderPocket();
});

// ---------------------------------------------------------------- render + tick

function renderAll() {
  greet();
  renderWidgets();
  renderNext();
  if (sheetFor && sheetFor in P) renderTool(sheetFor as Tool);
  if (tab === "tools") renderTools();
  renderPocket();
  tick();
}

function tick() {
  const set = (sel: string, html: string) =>
    document.querySelectorAll<HTMLElement>(`[data-t="${sel}"]`).forEach((e) => e.innerHTML !== html && (e.innerHTML = html));
  const d = new Date();
  set("clock", d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M/i, ""));
  set("date", d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" }));
  set("dayname", d.toLocaleDateString([], { weekday: "long" }));
  set("dateshort", d.toLocaleDateString([], { month: "long", day: "numeric" }));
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
    document.querySelectorAll<HTMLElement>('[data-t="prog"]').forEach((b) => (b.style.width = `${(musicPos(n) / n.duration) * 100}%`));
  }
}
function ring(id: string, frac: number) {
  document.querySelectorAll<SVGCircleElement>(`[data-dial="${id}"]`).forEach((c) => {
    c.style.strokeDashoffset = String(Number(c.dataset.c) * (1 - frac));
  });
}

let fast = 0;
function second() {
  tick();
  if (new Date().getSeconds() === 0) greet();
  setTimeout(second, 1000 - (Date.now() % 1000) + 5);
}
function scheduleFast() {
  clearInterval(fast);
  const w = st?.focus.watch;
  if (sheetFor === "watch" && w && w.paused == null) fast = window.setInterval(tick, 100);
}

// ---------------------------------------------------------------- state from the laptop

let lastKey = "";
let lastTimers = -1;
let lastPomo = "";
function onState(s: State, cached = false) {
  const prev = st;
  if (!cached) skew = s.now - Date.now();
  st = s;
  applyLook(s.look);
  if (prev && !cached) {
    if (s.np?.playing && s.np.key !== lastKey && lastKey !== "") toastSong(s.np);
    if (lastTimers >= 0 && s.timers.length > lastTimers) {
      const t = s.timers[s.timers.length - 1];
      toast("timer", t.text && t.text !== "Timer" ? t.text : "Timer started", fmt(timerLeft(t)), "home");
    }
    const pk = s.focus.pomo ? s.focus.pomo.phase + s.focus.pomo.round : "";
    if (pk && pk !== lastPomo) toast("focus", `${phaseName(s.focus.pomo!)} started`, fmt(pomoLeft(s.focus.pomo!)), "home");
  }
  if (s.np?.key) lastKey = s.np.key;
  else if (!prev) lastKey = "-";
  lastTimers = s.timers.length;
  lastPomo = s.focus.pomo ? s.focus.pomo.phase + s.focus.pomo.round : "";
  if (s.np?.art && s.np.key !== tintFor) setTint(s.np.art, s.np.key);
  renderAll();
  scheduleFast();
  if (!cached) {
    document.body.classList.toggle("away", s.where !== "phone");
    scene.setHere(s.where === "phone");
    scene.setLive(!!(s.timers.length || s.focus.pomo));
    if (prev && s.np?.playing && s.np.key !== prev.np?.key) scene.dance();
    void pullPocket();
  }
}

net.onMsg((m) => {
  if (m.t === "state") onState(m as State);
  else if (m.t === "alarm") onAlarm(m.text);
  else if (m.t === "file") setTimeout(() => void pullPocket(), 50);
});

// ---------------------------------------------------------------- toast

let toastTimer = 0;
function toast(icon: string, title: string, sub: string, to: Tab | Tool, art?: string) {
  const el = $("#toast");
  el.innerHTML = `<div class="art" style="${art ? `background-image:url('${art}')` : ""}">${art ? "" : pxHtml(icon as any, 20)}</div><div class="txt"><b>${esc(title)}</b><span>${esc(sub)}</span></div>`;
  el.dataset.to = to;
  el.classList.remove("on");
  void el.offsetWidth;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("on"), 4200);
}
function toastSong(n: Now) {
  toast("sounds", n.title, n.artist || n.app, "music", n.art ?? undefined);
}
$("#toast").addEventListener("click", (e) => {
  const el = e.currentTarget as HTMLElement;
  el.classList.remove("on");
  const to = el.dataset.to as Tab | Tool;
  if (["home", "pocket", "kiwi", "tools"].includes(to)) go(to as Tab);
  else openSheet(to as Tool);
});

let tintFor = "";
function setTint(url: string, k: string) {
  tintFor = k;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 8;
      const x = c.getContext("2d")!;
      x.drawImage(img, 0, 0, 8, 8);
      const d = x.getImageData(0, 0, 8, 8).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) (r += d[i]), (g += d[i + 1]), (b += d[i + 2]);
      const n = d.length / 4;
      const max = Math.max(r, g, b) / n || 1;
      const k2 = Math.min(2.2, 200 / max);
      document.documentElement.style.setProperty("--tint", `${Math.round((r / n) * k2)}, ${Math.round((g / n) * k2)}, ${Math.round((b / n) * k2)}`);
    } catch {}
  };
  img.src = url;
}

// ---------------------------------------------------------------- taps

let seeking = false;
document.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>(
    "[data-wx],[data-m],[data-p],[data-w-act],[data-t-act],[data-start],[data-sel],[data-toy],[data-call],[data-c],[data-task],[data-v],[data-tool],[data-sheet],[data-goto],[data-pk],[data-pksave],[data-pkdel],[data-unpair],[data-install],[data-wch]",
  );
  if (!el) return;
  const d = el.dataset;
  if (el.closest("#grid") && !d.m && !d.p && !d.start && !d.task) return;
  if (d.task) {
    const t = st?.tasks?.find((x) => x.id === Number(d.task));
    if (t) {
      t.done = !t.done;
      haptic(t.done ? 14 : 6);
      renderTasks();
      renderWidgets();
      cmd("taskDone", { id: t.id, done: t.done });
    }
  } else if (d.c === "taskAdd") addTask();
  else if (d.v) void vaultTap(d.v);
  else if (d.c === "load") loadCards();
  else if (d.c === "flip") (cards.flipped = !cards.flipped), renderCards(), haptic(5);
  else if (d.c?.startsWith("g")) gradeCard(Number(d.c.slice(1)) as Grade);
  else if (d.m) {
    haptic();
    cmd("music", { action: d.m });
    if (d.m === "toggle" && st?.np) {
      st.np.position = musicPos(st.np);
      st.np.sampled = now();
      st.np.playing = !st.np.playing;
      renderMusic();
      renderWidgets();
      tick();
    }
  } else if (d.p) haptic(), cmd("pomo", { action: d.p });
  else if (d.wAct) haptic(), cmd("watch", { action: d.wAct });
  else if (d.tAct === "cancel") haptic(), cmd("timerCancel", { id: Number(d.id) });
  else if (d.tAct) haptic(), cmd("timer", { id: Number(d.id), action: d.tAct, secs: d.tAct === "add" ? 60 : undefined });
  else if (d.start) haptic(), cmd("timerStart", { secs: Number(d.start) * 60 });
  else if (d.sel) (selTimer = Number(d.sel)), renderTimer();
  else if (d.toy === "feed") scene.feed();
  else if (d.toy === "ball") el.classList.toggle("on", scene.ball());
  else if (d.toy === "sleep") el.classList.toggle("on", scene.bedtime());
  else if (d.toy === "send") scene.leave(() => cmd("hop", { to: "laptop" }));
  else if (d.call !== undefined) haptic(), cmd("hop", { to: "phone" });
  else if (d.tool) openSheet(d.tool as Tool, el);
  else if (d.sheet) openSheet(d.sheet as "link" | "widgets", el);
  else if (d.goto) go(d.goto as Tab);
  else if (d.pksave) {
    const g = got.find((x) => x.id === Number(d.pksave));
    if (g?.blob) void saveBlob(g.blob, g.name);
  } else if (d.pkdel) void removeParcel(Number(d.pkdel));
  else if (d.pk) void openParcel(Number(d.pk));
  else if (d.unpair !== undefined) confirm("Unpair this phone from your laptop?") && net.unpair();
  else if (d.install !== undefined) installEvt?.prompt();
  else if (d.wch) toggleWidget(d.wch as WId, el);
  else if (d.wx !== undefined) void loadWeather(true, true);
});
// The stopwatch uses data-w-act (data-w names widgets).
const fixWatch = new MutationObserver(() => P.watch.querySelectorAll<HTMLElement>("[data-w]").forEach((b) => ((b.dataset.wAct = b.dataset.w), delete b.dataset.w)));
fixWatch.observe(P.watch, { childList: true, subtree: true });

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

// ---------------------------------------------------------------- widget editor

function renderWidgetEditor() {
  const all = [...widgets, ...(Object.keys(WIDGETS) as WId[]).filter((x) => !widgets.includes(x))];
  sheetBody.innerHTML = `<p class="muted">Tap to show or hide. Hold and drag to reorder.</p><div class="wl">${all.map((id) => {
    const on = widgets.includes(id);
    return `<div class="wr ${on ? "on" : ""}" data-id="${id}"><button class="wt" data-wch="${id}">${on ? pxHtml("check", 14) : ""}</button><span>${WIDGETS[id].name}</span><small>${WIDGETS[id].size === "m" ? "Wide" : "Small"}</small><i class="hdl">${svg('<path d="M5 9h14M5 15h14"/>')}</i></div>`;
  }).join("")}</div>`;
  const wl = $(".wl", sheetBody);
  // Drag by the handle to reorder.
  wl.addEventListener("pointerdown", (e) => {
    const h = (e.target as HTMLElement).closest(".hdl");
    const row = h?.closest<HTMLElement>(".wr");
    if (!row) return;
    e.preventDefault();
    row.classList.add("drag");
    const move = (ev: PointerEvent) => {
      const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>(".wr");
      if (!over || over === row) return;
      const r = over.getBoundingClientRect();
      over.parentElement!.insertBefore(row, ev.clientY < r.top + r.height / 2 ? over : over.nextSibling);
      haptic(4);
    };
    const up = () => {
      row.classList.remove("drag");
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      const ids = [...wl.querySelectorAll<HTMLElement>(".wr")].map((r) => r.dataset.id as WId);
      widgets = ids.filter((id) => widgets.includes(id));
      saveWidgets();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  });
}
function toggleWidget(id: WId, el: HTMLElement) {
  widgets = widgets.includes(id) ? widgets.filter((x) => x !== id) : [...widgets, id];
  if (!widgets.length) widgets = ["clock"];
  const row = el.closest<HTMLElement>(".wr")!;
  row.classList.toggle("on", widgets.includes(id));
  el.innerHTML = widgets.includes(id) ? pxHtml("check", 14) : "";
  haptic();
  saveWidgets();
}
function saveWidgets() {
  store.set("kiwi.phone.w2", JSON.stringify(widgets));
  layoutGrid();
}
$("#editw").addEventListener("click", (e) => openSheet("widgets", e.currentTarget as HTMLElement));

// ---------------------------------------------------------------- stand mode: dim when idle

let idleAt = Date.now();
function touch() {
  idleAt = Date.now();
  if (document.body.classList.contains("dim")) {
    document.body.classList.remove("dim", "deep");
    $("#app").style.transform = "";
  }
}
let swallowClick = false;
document.addEventListener("pointerdown", (e) => {
  if (document.body.classList.contains("dim")) {
    e.stopPropagation();
    e.preventDefault();
    touch();
    swallowClick = true;
  } else touch();
}, true);
document.addEventListener("click", (e) => {
  if (swallowClick) {
    swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  }
}, true);
/**
 * Twelve seconds without a touch on his tab and the phone becomes a bedside
 * stand: true black (OLED pixels off), everything but the time and Kiwiti
 * fades away, animations stop and he draws about once a second, so screens
 * with a variable refresh rate drop to their lowest. A touch wakes it (and
 * that touch does nothing else). Every minute the picture shifts a few pixels
 * so nothing burns in.
 */
let shiftAt = 0;
setInterval(() => {
  const b = document.body.classList;
  if (tab !== "kiwi" || sheetFor || document.visibilityState !== "visible") {
    if (b.contains("dim")) touch();
    return;
  }
  const idle = Date.now() - idleAt;
  const h = new Date().getHours();
  const night = h >= 23 || h < 7;
  if (idle > 12_000 && !b.contains("dim")) b.add("dim");
  if ((idle > 5 * 60_000 || (night && idle > 60_000)) && !b.contains("deep")) b.add("deep");
  if (b.contains("dim") && Date.now() - shiftAt > 60_000) {
    shiftAt = Date.now();
    $("#app").style.transform = `translate(${Math.round(Math.random() * 10 - 5)}px, ${Math.round(Math.random() * 10 - 5)}px)`;
  }
}, 2_000);
addEventListener("keydown", touch);
addEventListener("wheel", touch, { passive: true });

const wake = (() => {
  const ns = new NoSleep();
  let on = false;
  return {
    enable() {
      if (!on) ns.enable().then(() => (on = true)).catch(() => {});
    },
    reacquire() {
      if (on && tab === "kiwi") ns.enable().catch(() => {});
    },
  };
})();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    wake.reacquire();
    tick();
    greet();
  }
});

// ---------------------------------------------------------------- sounds (tiny, made on the spot)

let ac: AudioContext | null = null;
function audio() {
  if (!ac) ac = new AudioContext();
  if (ac.state === "suspended") void ac.resume();
  return ac;
}
addEventListener("pointerdown", () => audio(), { once: true });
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
  o.className = "over alarm";
  o.id = "alarm";
  o.innerHTML = `<div class="bell">${pxHtml("bell", 56)}</div><h1>${esc(text || "Time's up!")}</h1><button class="btn go wide">OK</button>`;
  document.body.append(o);
  scene.alarm();
  haptic(300);
  let n = 0;
  beep();
  clearInterval(alarmLoop);
  alarmLoop = window.setInterval(() => (++n > 15 ? stopAlarm() : (beep(), haptic(200))), 2000);
  o.addEventListener("click", stopAlarm);
}
function stopAlarm() {
  clearInterval(alarmLoop);
  document.getElementById("alarm")?.remove();
}

// ---------------------------------------------------------------- first run

function showPair() {
  const o = document.createElement("div");
  o.className = "over welcome";
  o.innerHTML = `<div class="wbird">${mini("happy", 6)}</div><h1 class="px">Hi, I'm Kiwiti</h1>
    <p>Let's link this phone to your laptop. You only do this once.</p>
    <ol><li>On your laptop, open <b>Kiwiti → Settings → Phone</b>.</li><li>Scan the code with this phone's camera.</li></ol>`;
  document.body.append(o);
  drawMinis(o);
}

/** Just paired: a little celebration, and how to keep him one tap away. */
function showLinked() {
  const o = document.createElement("div");
  o.className = "over welcome";
  o.innerHTML = `<div class="wbird pop">${mini("happy", 6)}<div class="confetti">${Array.from({ length: 14 }, (_, i) => `<i style="--a:${i * 26}deg;--d:${60 + (i % 3) * 22}px"></i>`).join("")}</div></div>
    <h1 class="px">You're linked!</h1>
    <p>That's it, for good. No more scanning: at home, at school, anywhere. Things you drop on Kiwiti on your laptop will be waiting here.</p>
    ${installHint()}<button class="btn go wide">Let's go</button>`;
  document.body.append(o);
  drawMinis(o);
  haptic(20);
  o.querySelector(".btn.go")!.addEventListener("click", () => {
    audio();
    chirp();
    o.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(1.04)" }], { duration: 260 }).onfinish = () => o.remove();
  });
}

// ---------------------------------------------------------------- go

const scene = new Scene($<HTMLCanvasElement>("#scene"), {
  card: () => $("#stand").getBoundingClientRect(),
  nest: () => $("#nest").getBoundingClientRect(),
  chirp,
  arrived: () => {},
  bed: (on) => $('[data-toy="sleep"]').classList.toggle("on", on),
  tap: () => void cmd("talk"),
  hold: () => void cmd("chat"),
});
if (import.meta.env.DEV) (window as any).__scene = scene;
addEventListener("resize", () => scene.resize());

try {
  const saved = JSON.parse(store.get("kiwi.phone.look") || "null");
  if (saved) applyLook(saved);
} catch {}
layoutGrid();
go(tab, true);
sceneReady = true;
renderPill();
second();
void loadGot().then(() => {
  renderPocket();
  renderWidgets();
});
const cached = net.cachedState();
if (cached) onState(cached, true);

if (net.mode === "none") showPair();
else {
  if (new URLSearchParams(location.hash.slice(1)).has("p") && !store.get("kiwi.phone.welcomed")) {
    store.set("kiwi.phone.welcomed", "1");
    showLinked();
  }
  net.start();
}

// Shared from another app (Android share sheet) lands in the outbox; send it.
if (location.hash.includes("shared")) toast("check", "Got it", "Sending to your laptop's Vault", "pocket");

// The installed app updates itself in the background.
if ("serviceWorker" in navigator && location.protocol === "https:") void navigator.serviceWorker.register("sw.js").catch(() => {});
