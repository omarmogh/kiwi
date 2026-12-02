// The island: a small black pill next to Kiwi showing what's live (timers,
// the Pomodoro, the stopwatch, the song playing). It peeks open for a few
// seconds when something starts, and opens into a widget with controls
// when clicked. Clicks pass through the window except over the island.
import "./island.css";
import "@fontsource/pixelify-sans/latin-500.css";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { pxHtml } from "../shared/pxicons";

// ---------------------------------------------------------------- types

type Item = { id: number; kind: string; text: string; due: number | null; done: boolean; length?: number | null; paused?: number | null };
type Pomo = { phase: "focus" | "short" | "long"; ends: number; length: number; paused: number | null; round: number; label: string };
type Watch = { start: number; paused: number | null; laps: number[] };
type FocusView = {
  prefs: { focus_min: number; short_min: number; long_min: number; rounds: number; auto_start: boolean };
  pomo: Pomo | null;
  watch: Watch | null;
  today: { minutes: number; pomodoros: number };
  streak: number;
  now: number;
};
type Now = {
  key: string; title: string; artist: string; album: string; app: string; playing: boolean;
  position: number; duration: number; sampled: number; shuffle: boolean | null; repeat: string | null;
  can_seek: boolean; can_next: boolean; can_prev: boolean; art: string | null;
};
type What = "music" | "timer" | "focus" | "watch";
type View = { kind: "pill" } | { kind: "peek"; what: What; id?: number } | { kind: "open"; what: What; id?: number };

// ---------------------------------------------------------------- state

const W = 340, H = 344, M = 10; // window (logical px), margin around the island
const PILL_H = 34;
let side: "left" | "right" = "left";
let timers: Item[] = [];
let focus: FocusView | null = null;
let np: Now | null = null;
let pausedSince = 0; // when the music paused (it stays a couple of minutes)
let view: View = { kind: "pill" };
let peekTimer = 0;
let leaveTimer = 0;
let hovering = false;
let dragging = false;
let tint = "123, 214, 95";
let tintFor = "";
let knownTimers = new Set<number>();
let builtKey = "";
let shownW = 0, shownH = 0;
let booted = false;
let fastOn = false;

const isl = document.createElement("div");
isl.id = "isl";
const measure = document.createElement("div");
measure.id = "measure";
document.body.append(isl, measure);

// ---------------------------------------------------------------- helpers

const now = () => Date.now();
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function fmt(ms: number, cs = false) {
  ms = Math.max(0, ms);
  const t = cs ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const base = h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  return cs ? `${base}.${String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}` : base;
}

/** The pill's version: past an hour the seconds stop mattering ("1h 05m"). */
function short(ms: number) {
  if (ms < 3_600_000) return fmt(ms);
  const m = Math.floor(ms / 60_000);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

const timerLeft = (t: Item) => (t.paused != null ? t.paused : (t.due ?? now()) - now());
const timerFrac = (t: Item) => {
  const len = t.length || Math.max(timerLeft(t), 1);
  return Math.min(1, Math.max(0, timerLeft(t) / len));
};
const pomoLeft = (p: Pomo) => (p.paused != null ? p.paused : p.ends - now());
const watchMs = (w: Watch) => (w.paused != null ? w.paused : now() - w.start);
const musicPos = (n: Now) => {
  const p = n.position + (n.playing ? now() - n.sampled : 0);
  return n.duration ? Math.min(p, n.duration) : p;
};
const phaseName = (p: Pomo) => (p.phase === "focus" ? "Focus" : p.phase === "long" ? "Long break" : "Break");
const phaseCls = (p: Pomo) => (p.phase === "focus" ? "focus" : "break");
/** Kiwi dances to the song while this is on (the avatar says when he stops). */
let dancing = false;
listen<boolean>("kiwi://dancing", (e) => {
  if (dancing === e.payload) return;
  dancing = e.payload;
  if (view.kind === "open" && view.what === "music") render();
});
const showMusic = () => !!np && (np.playing || now() - pausedSince < 120_000);

const I = {
  play: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24"><rect fill="currentColor" x="6" y="5" width="4.2" height="14" rx="1.3"/><rect fill="currentColor" x="13.8" y="5" width="4.2" height="14" rx="1.3"/></svg>`,
  next: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M5 6.2v11.6a.8.8 0 0 0 1.25.66L14.5 12.7a.8.8 0 0 0 0-1.4L6.25 5.54A.8.8 0 0 0 5 6.2z"/><rect fill="currentColor" x="16" y="5.5" width="3" height="13" rx="1"/></svg>`,
  prev: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M19 6.2v11.6a.8.8 0 0 1-1.25.66L9.5 12.7a.8.8 0 0 1 0-1.4l8.25-5.76A.8.8 0 0 1 19 6.2z"/><rect fill="currentColor" x="5" y="5.5" width="3" height="13" rx="1"/></svg>`,
  shuffle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/></svg>`,
  repeat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>`,
  repeat1: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4" /></svg>`,
  x: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  down: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`,
  restart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`,
  skip: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5l8 7-8 7zM17 5v14"/></svg>`,
  stop: `<svg viewBox="0 0 24 24"><rect fill="currentColor" x="6" y="6" width="12" height="12" rx="2.5"/></svg>`,
  flag: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>`,
  box: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 12h18"/></svg>`,
  tomato: `<svg class="ico" viewBox="0 0 24 24"><path fill="#ff6b5a" d="M12 7c5 0 8.5 3 8.5 7S17 21 12 21s-8.5-3-8.5-7S7 7 12 7z"/><path fill="#7bd65f" d="M12 8.5 9 5.5l2.2.6L12 3l.8 3.1 2.2-.6z"/></svg>`,
  cup: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="#59c9e8" stroke-width="2" stroke-linecap="round"><path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3"/></svg>`,
  chev: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>`,
  watch: `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="#f2c14e" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V10M10 2.5h4M18.5 6.5l1.5-1.5"/></svg>`,
};

function ring(frac: number, cls = "", r = 8.5, size = 22) {
  const c = 2 * Math.PI * r;
  return `<svg class="ring ${cls}" viewBox="0 0 ${size} ${size}"><circle class="track" cx="${size / 2}" cy="${size / 2}" r="${r}"/><circle class="bar" data-ring="${c}" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}"/></svg>`;
}

function dial(frac: number, cls: string, time: string, sub: string) {
  const r = 58, c = 2 * Math.PI * r;
  return `<div class="dial ${cls}"><svg viewBox="0 0 132 132"><circle class="track" cx="66" cy="66" r="${r}"/><circle class="bar" data-dial cx="66" cy="66" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}"/></svg>
    <div class="mid"><b class="num" data-t="big">${time}</b><span>${esc(sub)}</span></div></div>`;
}

const eq = (still: boolean) => `<span class="eq ${still ? "still" : ""}"><i></i><i></i><i></i><i></i></span>`;
const marq = (text: string, cls: string) => `<div class="marq ${cls}"><span>${esc(text)}</span></div>`;

/** Start the marquee on titles that don't fit. */
function fitMarquees() {
  isl.querySelectorAll<HTMLElement>(".marq").forEach((m) => {
    const span = m.firstElementChild as HTMLElement;
    m.classList.remove("go");
    const over = span.scrollWidth - m.clientWidth;
    if (over > 4) {
      m.style.setProperty("--marq-d", `${-over - 8}px`);
      m.style.setProperty("--marq-t", `${Math.max(6, over / 18 + 4)}s`);
      m.classList.add("go");
    }
  });
}

// ---------------------------------------------------------------- album colour

async function readTint(url: string) {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 24;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data;
    let r = 0, gg = 0, b = 0, wsum = 0, ar = 0, ag = 0, ab = 0;
    for (let i = 0; i < d.length; i += 4) {
      const R = d[i], G = d[i + 1], B = d[i + 2];
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      const l = (mx + mn) / 510, sat = mx === mn ? 0 : (mx - mn) / (255 - Math.abs(mx + mn - 255) || 1);
      const w = sat * sat * (l > 0.18 && l < 0.85 ? 1 : 0.15) + 0.001;
      r += R * w; gg += G * w; b += B * w; wsum += w;
      ar += R; ag += G; ab += B;
    }
    let [R, G, B] = wsum > 0.5 ? [r / wsum, gg / wsum, b / wsum] : [ar / 576, ag / 576, ab / 576];
    // Bright enough to glow on black.
    const l = (Math.max(R, G, B) + Math.min(R, G, B)) / 510;
    if (l < 0.45) {
      const k = 0.45 / Math.max(l, 0.05);
      [R, G, B] = [R, G, B].map((v) => Math.min(255, v * k + 20));
    }
    return [R, G, B].map(Math.round).join(", ");
  } catch {
    return "123, 214, 95";
  }
}

async function updateTint() {
  const url = np?.art ?? "";
  if (url === tintFor) return;
  tintFor = url;
  tint = url ? await readTint(url) : "123, 214, 95";
  document.documentElement.style.setProperty("--tint", tint);
}

// ---------------------------------------------------------------- what's live

type Seg = { what: What; id?: number };

function segments(): Seg[] {
  const out: Seg[] = [];
  if (showMusic()) out.push({ what: "music" });
  if (focus?.pomo) out.push({ what: "focus" });
  // One segment for all timers: the one ringing soonest (its widget switches between them).
  const soon = [...timers].sort((a, b) => timerLeft(a) - timerLeft(b))[0];
  if (soon) out.push({ what: "timer", id: soon.id });
  if (focus?.watch) out.push({ what: "watch" });
  return out;
}

function segHTML(s: Seg, alone: boolean) {
  const click = `data-open="${s.what}" ${s.id != null ? `data-id="${s.id}"` : ""}`;
  if (s.what === "music" && np) {
    const art = np.art ? `style="background-image:url('${np.art}')"` : "";
    return `<div class="seg" ${click}><span class="disc ${np.playing ? "" : "still"}" ${art}></span>${
      alone ? `<small>${esc(np.title)}</small>` : ""
    }${eq(!np.playing)}</div>`;
  }
  if (s.what === "focus" && focus?.pomo) {
    const p = focus.pomo;
    const paused = p.paused != null;
    return `<div class="seg big ${paused ? "paused" : ""} ${phaseCls(p)}" ${click}>${p.phase === "focus" ? I.tomato : I.cup}<span class="st"><b class="num" data-short data-t="pomo">${short(pomoLeft(p))}</b><small>${phaseName(p)}</small></span><i class="pf" data-pf="pomo"></i></div>`;
  }
  if (s.what === "watch" && focus?.watch) {
    return `<div class="seg big watch ${focus.watch.paused != null ? "paused" : ""}" ${click}>${I.watch}<span class="st"><b class="num" data-short data-t="watch">${short(watchMs(focus.watch))}</b><small>Stopwatch</small></span><i class="pf" data-pf="watch"></i></div>`;
  }
  const t = timers.find((x) => x.id === s.id);
  if (!t) return "";
  const label = `<small>${esc(t.text && t.text !== "Timer" ? t.text : "Timer")}</small>`;
  return `<div class="seg big ${t.paused != null ? "paused" : ""}" ${click}>${ring(timerFrac(t))}<span class="st"><b class="num" data-short data-t="timer-${t.id}">${short(timerLeft(t))}</b>${label}</span>${timers.length > 1 ? `<sup>+${timers.length - 1}</sup>` : ""}<i class="pf" data-pf="timer-${t.id}"></i></div>`;
}

// At most two things show at once; the rest scroll sideways (wheel, touchpad, or the arrow).
const PILL_MAX = 2;
const NAV_W = 24;

function pillHTML() {
  const segs = segments();
  const more = segs.length > PILL_MAX;
  return `<div class="pill ${more ? "more" : ""}"><div class="lane">${segs.map((s) => segHTML(s, segs.length === 1)).join("")}</div>${
    more ? `<button class="nav" data-nav title="More">${I.chev}</button>` : ""
  }</div>`;
}

/** Width of the pill: the widest two neighbouring segments, plus the arrow when there are more. */
function pillWidth(pill: HTMLElement) {
  const segs = [...pill.querySelectorAll<HTMLElement>(".seg")].map((e) => e.getBoundingClientRect().width);
  if (segs.length <= PILL_MAX) return Math.ceil(pill.scrollWidth) + 2;
  let best = 0;
  for (let i = 0; i + PILL_MAX <= segs.length; i++) best = Math.max(best, segs.slice(i, i + PILL_MAX).reduce((a, b) => a + b + 2, 0));
  return Math.ceil(best) + 12 + NAV_W;
}

function lane() {
  return isl.querySelector<HTMLElement>(".lane");
}

/** Keep the arrow pointing the way there is more to see. */
function syncNav(e?: Event) {
  const l = lane();
  const nav = isl.querySelector<HTMLElement>(".nav");
  if (!l || !nav) return;
  const atEnd = l.scrollLeft + l.clientWidth >= l.scrollWidth - 4;
  nav.classList.toggle("back", atEnd);
  isl.querySelector(".pill")?.classList.toggle("scrolled", l.scrollLeft > 4);
  if (e) laneAt = l.scrollLeft;
}
let laneAt = 0;

function stepLane() {
  const l = lane();
  if (!l) return;
  const atEnd = l.scrollLeft + l.clientWidth >= l.scrollWidth - 4;
  if (atEnd) return l.scrollTo({ left: 0, behavior: "smooth" });
  // Jump to the first segment that isn't fully in view.
  const next = [...l.querySelectorAll<HTMLElement>(".seg")].find((e) => e.offsetLeft + e.offsetWidth > l.scrollLeft + l.clientWidth + 2);
  l.scrollTo({ left: next ? next.offsetLeft : l.scrollWidth, behavior: "smooth" });
}

// ---------------------------------------------------------------- views

function peekHTML(v: { what: What; id?: number }) {
  if (v.what === "music" && np) {
    const art = np.art ? `style="background-image:url('${np.art}')"` : "";
    return `<div class="peek" data-open="music"><div class="art" ${art}></div><div class="txt">
      <div class="k">${np.playing ? "Now playing" : "Paused"}</div>${marq(np.title, "t")}<div class="a">${esc(np.artist || np.album || np.app)}</div></div>${eq(!np.playing)}</div>`;
  }
  if (v.what === "focus" && focus?.pomo) {
    const p = focus.pomo;
    const k = p.paused != null && p.paused === p.length ? `${phaseName(p)} is ready` : p.phase === "focus" ? `Focus · round ${p.round}` : phaseName(p);
    return `<div class="peek" data-open="focus"><div class="round">${p.phase === "focus" ? I.tomato : I.cup}</div><div class="txt">
      <div class="k" style="color:var(--${p.phase === "focus" ? "tomato" : "break"})">${k}</div><div class="big num" data-t="pomo">${fmt(pomoLeft(p))}</div></div></div>`;
  }
  if (v.what === "watch" && focus?.watch) {
    return `<div class="peek" data-open="watch"><div class="round">${I.watch}</div><div class="txt">
      <div class="k" style="color:#f2c14e">Stopwatch</div><div class="big num" data-t="watch">${fmt(watchMs(focus.watch))}</div></div></div>`;
  }
  const t = timers.find((x) => x.id === v.id) ?? timers[0];
  if (!t) return pillHTML();
  return `<div class="peek" data-open="timer" data-id="${t.id}"><div class="round">${ring(timerFrac(t), "", 15, 36).replace('class="ring ', 'style="width:36px;height:36px" class="ring ')}</div><div class="txt">
    <div class="k" style="color:var(--kiwi)">${esc(t.text && t.text !== "Timer" ? t.text : "Timer")}</div><div class="big num" data-t="timer-${t.id}">${fmt(timerLeft(t))}</div></div></div>`;
}

function topHTML(k: string) {
  return `<div class="top"><span class="k">${k}</span><button class="x" data-act="tools" title="Open the toolbox">${I.box}</button><button class="x" data-act="close" title="Close">${I.down}</button></div>`;
}

function timerHTML(id?: number) {
  const t = timers.find((x) => x.id === id) ?? timers[0];
  if (!t) return "";
  const paused = t.paused != null;
  const chips = timers.length > 1
    ? `<div class="chips">${timers.map((x) => `<button class="chip ${x.id === t.id ? "on" : ""}" data-pick="${x.id}">${esc(x.text === "Timer" ? fmt(timerLeft(x)) : x.text).slice(0, 14)}</button>`).join("")}</div>`
    : "";
  return `<div class="w">${topHTML("Timer")}
    ${dial(timerFrac(t), paused ? "paused" : "", fmt(timerLeft(t)), t.text && t.text !== "Timer" ? t.text : `of ${fmt(t.length ?? 0)}`)}
    <div class="row">
      <button class="btn" data-t-act="add" data-secs="-60" data-id="${t.id}">−1m</button>
      <button class="btn main" data-t-act="${paused ? "resume" : "pause"}" data-id="${t.id}">${paused ? I.play : I.pause}</button>
      <button class="btn" data-t-act="add" data-secs="60" data-id="${t.id}">+1m</button>
    </div>
    <div class="row" style="margin-top:8px">
      <button class="btn" data-t-act="add" data-secs="300" data-id="${t.id}">+5m</button>
      <button class="btn" data-t-act="restart" data-id="${t.id}" title="Restart">${I.restart}</button>
      <button class="btn danger" data-t-act="cancel" data-id="${t.id}" title="Cancel">${I.x}</button>
    </div>${chips}</div>`;
}

function focusHTML() {
  const f = focus;
  if (!f?.pomo) return "";
  const p = f.pomo;
  const paused = p.paused != null;
  const frac = Math.min(1, Math.max(0, pomoLeft(p) / p.length));
  const sub = p.phase === "focus" ? `Round ${p.round} of ${f.prefs.rounds}` : phaseName(p);
  return `<div class="w">${topHTML(p.phase === "focus" ? "Focus" : "Break")}
    ${dial(frac, `${phaseCls(p)} ${paused ? "paused" : ""}`, fmt(pomoLeft(p)), sub)}
    <div class="row">
      <button class="btn danger" data-p-act="stop" title="Stop">${I.stop}</button>
      <button class="btn main" data-p-act="${paused ? "resume" : "pause"}">${paused ? I.play : I.pause}</button>
      <button class="btn" data-p-act="skip" title="Skip to the next phase">${I.skip}</button>
    </div>
    <div class="foot" style="margin-top:12px"><span data-t="today">${todayLine()}</span></div></div>`;
}

function todayLine() {
  if (!focus) return "";
  const m = Math.round(focus.today.minutes);
  const pom = focus.today.pomodoros;
  return `Today: ${m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`} · ${pom} 🍅${focus.streak > 1 ? ` · ${focus.streak}-day streak` : ""}`;
}

function watchHTML() {
  const w = focus?.watch;
  if (!w) return "";
  const paused = w.paused != null;
  const laps = w.laps.slice(-3).reverse();
  const lapRows = laps
    .map((l, i) => {
      const n = w.laps.length - i;
      const prev = w.laps[n - 2] ?? 0;
      return `<div><span>Lap ${n}</span><span class="num">+${fmt(l - prev, true)}</span><b class="num">${fmt(l, true)}</b></div>`;
    })
    .join("");
  return `<div class="w">${topHTML("Stopwatch")}
    <div class="big-time num" data-t="watch-cs">${watchBig(w)}</div>
    <div class="laps">${lapRows || `<div style="justify-content:center;border:0">Tap the flag for laps</div>`}</div>
    <div class="row">
      <button class="btn danger" data-w-act="reset" title="Stop and reset">${I.stop}</button>
      <button class="btn main" data-w-act="${paused ? "resume" : "pause"}">${paused ? I.play : I.pause}</button>
      <button class="btn" data-w-act="lap" title="Lap">${I.flag}</button>
    </div></div>`;
}

function watchBig(w: Watch) {
  const s = fmt(watchMs(w), true);
  const [a, b] = s.split(".");
  return `${a}<small>.${b}</small>`;
}

/**
 * The blurred backdrop, made once per cover: the art squeezed into a 10 px
 * image and stretched back up (the browser's smoothing does the blur). A live
 * CSS blur behind moving parts was the popup's biggest cost on slow laptops.
 */
const soft = new Map<string, string>();
function softArt(url: string) {
  const got = soft.get(url);
  if (got != null) return got;
  soft.set(url, "");
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = c.height = 10;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, 10, 10);
    g.fillStyle = "rgba(0,0,0,.42)";
    g.fillRect(0, 0, 10, 10);
    const out = c.toDataURL();
    if (soft.size > 30) soft.clear();
    soft.set(url, out);
    if (np?.art === url) isl.querySelector<HTMLElement>(".mus .blur")?.style.setProperty("background-image", `url('${out}')`);
  };
  img.src = url;
  return "";
}

function musicHTML() {
  const n = np;
  if (!n) return "";
  const art = n.art ? `style="background-image:url('${n.art}')"` : "";
  const blurArt = n.art && softArt(n.art) ? `style="background-image:url('${softArt(n.art)}')"` : "";
  const rep = n.repeat;
  const appName = { spotify: "Spotify", chrome: "Chrome", msedge: "Edge", firefox: "Firefox", zune: "Media Player", music: "Media Player" }[n.app] ?? n.app;
  const openable = ["spotify", "zune", "music"].includes(n.app);
  return `<div class="mus ${n.playing ? "playing" : ""}"><div class="blur" ${blurArt}></div><div class="shade"></div><div class="in">
    <div class="top" style="margin:-4px -6px 6px 0"><span class="k" style="color:rgba(255,255,255,.7)">${n.playing ? "Now playing" : "Paused"}</span>${eq(!n.playing)}<button class="dance ${dancing ? "on" : ""}" data-act="dance" title="${dancing ? "Stop dancing" : "Make Kiwi dance"}">${pxHtml("sparkle", 14)}<span>${dancing ? "Dancing!" : "Dance"}</span></button><button class="x" data-act="close" title="Close">${I.down}</button></div>
    <div class="head"><div class="cover"><div class="vinyl ${n.playing ? "spin" : ""}"></div><div class="sq" ${art}></div></div>
      <div class="meta">${marq(n.title, "t")}<div class="a">${esc(n.artist)}${n.album && n.album !== n.title ? ` · ${esc(n.album)}` : ""}</div>
      <div class="app">${esc(appName)}${openable ? ` · <button data-act="app">Open</button>` : ""}</div></div></div>
    <div class="seek ${n.can_seek ? "" : "off"}" data-seek><div class="rail"><div class="fill" data-fill></div></div><div class="knob" data-knob></div></div>
    <div class="times num"><span data-t="pos">${fmt(musicPos(n), false)}</span><span data-t="left">${n.duration ? "−" + fmt(n.duration - musicPos(n)) : ""}</span></div>
    <div class="ctl">
      <button class="b sm ${n.shuffle ? "on" : ""}" data-m="shuffle" ${n.shuffle == null ? "disabled" : ""} title="Shuffle">${I.shuffle}</button>
      <button class="b" data-m="prev" ${n.can_prev ? "" : "disabled"} title="Previous">${I.prev}</button>
      <button class="b pp" data-m="toggle" title="${n.playing ? "Pause" : "Play"}">${n.playing ? I.pause : I.play}</button>
      <button class="b" data-m="next" ${n.can_next ? "" : "disabled"} title="Next">${I.next}</button>
      <button class="b sm ${rep && rep !== "none" ? "on" : ""}" data-m="repeat" ${rep == null ? "disabled" : ""} title="Repeat">${rep === "track" ? I.repeat1 : I.repeat}</button>
    </div></div></div>`;
}

const SIZES: Record<What, [number, number]> = { music: [320, 250], timer: [262, 288], focus: [262, 290], watch: [262, 270] };
const PEEK: [number, number] = [292, 72];

// ---------------------------------------------------------------- render

function valid(v: View): View {
  if (v.kind === "pill") return v;
  const ok =
    v.what === "music" ? showMusic() : v.what === "focus" ? !!focus?.pomo : v.what === "watch" ? !!focus?.watch : timers.length > 0;
  // Whatever it showed has ended: back to the pill (which hides itself when empty).
  return ok ? v : { kind: "pill" };
}

function structureKey() {
  const segs = segments();
  const vid = view.kind !== "pill" ? view.id : undefined;
  const t = view.kind !== "pill" && view.what === "timer" ? timers.find((x) => x.id === vid) ?? timers[0] : null;
  return JSON.stringify([
    view,
    segs,
    np && [np.key, np.playing, np.art?.length, np.shuffle, np.repeat, np.can_next, np.can_prev, np.can_seek],
    focus?.pomo && [focus.pomo.phase, focus.pomo.paused != null, focus.pomo.round, focus.pomo.length],
    focus?.watch && [focus.watch.paused != null, focus.watch.laps.length],
    focus?.today,
    timers.map((x) => [x.id, x.paused != null, x.length, x.text]),
    t?.id,
    dancing,
  ]);
}

function render() {
  view = valid(view);
  const segs = segments();
  const empty = segs.length === 0 && view.kind === "pill";
  if (empty) {
    isl.classList.remove("on");
    sendHit(null);
    if (shownW) {
      shownW = shownH = 0;
      setTimeout(() => {
        if (segments().length === 0) invoke("island_fit", { w: 0, h: 0 });
      }, 300);
    }
    builtKey = "";
    return;
  }
  const key = structureKey();
  if (key !== builtKey) {
    builtKey = key;
    let html: string, w: number, h: number;
    if (view.kind === "pill") {
      html = pillHTML();
      measure.innerHTML = html;
      w = pillWidth(measure.firstElementChild as HTMLElement);
      h = PILL_H;
    } else if (view.kind === "peek") {
      html = peekHTML(view);
      [w, h] = PEEK;
    } else {
      html = view.what === "music" ? musicHTML() : view.what === "timer" ? timerHTML(view.id) : view.what === "focus" ? focusHTML() : watchHTML();
      [w, h] = SIZES[view.what];
      // Room for the chips that switch between several timers.
      if (view.what === "timer" && timers.length > 1) h += 40;
    }
    const morph = shownW !== w || shownH !== h;
    if (morph || !isl.firstElementChild) isl.innerHTML = `<div class="v">${html}</div>`;
    else (isl.firstElementChild as HTMLElement).innerHTML = html;
    isl.style.width = `${w}px`;
    isl.style.height = `${h}px`;
    isl.className = `on ${view.kind === "open" ? "open" : ""} ${view.kind !== "pill" && view.what === "music" ? "music" : ""}`;
    if (!shownW) invoke<"left" | "right">("island_fit", { w: W, h: H }).then(setSide);
    shownW = w;
    shownH = h;
    sendHit([w, h]);
    requestAnimationFrame(fitMarquees);
    const l = lane();
    if (l) {
      // Keep where you'd scrolled to across rebuilds (again once the resize settles).
      const at = laneAt;
      l.scrollLeft = at;
      setTimeout(() => lane() === l && ((l.scrollLeft = at), syncNav()), 450);
      l.addEventListener("scroll", syncNav, { passive: true });
      // A mouse wheel scrolls up/down; turn that into sideways.
      l.addEventListener("wheel", (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          l.scrollBy({ left: e.deltaY, behavior: "smooth" });
        }
      }, { passive: false });
      syncNav();
    } else laneAt = 0;
    if (view.kind === "open" && view.what === "watch") fastClock();
  }
  tickText();
}

let sentHit = "";
function sendHit(size: [number, number] | null) {
  const r = size ? [[side === "left" ? W - M - size[0] : M, H - M - size[1], size[0], size[1]]] : [];
  const k = JSON.stringify(r);
  if (k === sentHit) return;
  sentHit = k;
  invoke("island_hit", { rects: r });
}

function setSide(s: "left" | "right") {
  if (s === side && document.body.classList.contains(s)) return;
  side = s;
  document.body.classList.remove("left", "right");
  document.body.classList.add(s);
  sentHit = "";
  if (shownW) sendHit([shownW, shownH]);
}

/** Times and rings that change every tick, without rebuilding anything. */
function tickText() {
  const set = (sel: string, v: number | string) =>
    isl.querySelectorAll<HTMLElement>(`[data-t="${sel}"]`).forEach((e) => {
      const text = typeof v === "string" ? v : e.hasAttribute("data-short") ? short(v) : fmt(v);
      if (e.textContent !== text) e.textContent = text;
    });
  for (const t of timers) set(`timer-${t.id}`, timerLeft(t));
  if (focus?.pomo) set("pomo", pomoLeft(focus.pomo));
  if (focus?.watch) {
    set("watch", watchMs(focus.watch));
    const big = isl.querySelector<HTMLElement>('[data-t="watch-cs"]');
    if (big) big.innerHTML = watchBig(focus.watch);
  }
  // the progress fill along the bottom of each pill segment (how much is done)
  isl.querySelectorAll<HTMLElement>("[data-pf]").forEach((e) => {
    const k = e.dataset.pf!;
    let done = 0;
    if (k === "pomo" && focus?.pomo) done = 1 - Math.min(1, pomoLeft(focus.pomo) / focus.pomo.length);
    else if (k === "watch" && focus?.watch) done = (watchMs(focus.watch) % 3_600_000) / 3_600_000;
    else {
      const t = timers.find((x) => `timer-${x.id}` === k);
      if (t) done = 1 - timerFrac(t);
    }
    const w = `${(done * 100).toFixed(2)}%`;
    if (e.style.width !== w) e.style.width = w;
  });
  // rings in the pill and peek
  isl.querySelectorAll<SVGCircleElement>("[data-ring]").forEach((c) => {
    const seg = c.closest<HTMLElement>("[data-id]");
    const t = timers.find((x) => x.id === Number(seg?.dataset.id));
    if (t) c.style.strokeDashoffset = String(Number(c.dataset.ring) * (1 - timerFrac(t)));
  });
  // the big dial
  const d = isl.querySelector<SVGCircleElement>("[data-dial]");
  if (d && view.kind === "open") {
    const c = 2 * Math.PI * 58;
    let frac = 0, big = "";
    if (view.what === "timer") {
      const vid = view.id;
      const t = timers.find((x) => x.id === vid) ?? timers[0];
      if (t) [frac, big] = [timerFrac(t), fmt(timerLeft(t))];
    } else if (view.what === "focus" && focus?.pomo) {
      [frac, big] = [Math.min(1, pomoLeft(focus.pomo) / focus.pomo.length), fmt(pomoLeft(focus.pomo))];
    }
    d.style.strokeDashoffset = String(c * (1 - frac));
    set("big", big);
  }
  if (np && !dragging) {
    const pos = musicPos(np);
    set("pos", fmt(pos, false));
    set("left", np.duration ? "−" + fmt(np.duration - pos) : "");
    const f = isl.querySelector<HTMLElement>("[data-fill]");
    const k = isl.querySelector<HTMLElement>("[data-knob]");
    const frac = np.duration ? Math.min(1, pos / np.duration) : 0;
    if (f) f.style.width = `${frac * 100}%`;
    if (k) k.style.left = `${frac * 100}%`;
  }
}

// ---------------------------------------------------------------- view changes

let toldOpen = false;
function go(v: View) {
  clearTimeout(peekTimer);
  view = v;
  builtKey = "";
  render();
  const open = view.kind !== "pill";
  if (open !== toldOpen) {
    toldOpen = open;
    void invoke("island_open", { open });
  }
}
// The cursor landed on it: it fades nearly away and lets clicks through
// (hold Ctrl, or come from Kiwi, to keep it solid).
void listen<boolean>("island://ghost", (e) => document.body.classList.toggle("ghost", e.payload));

// A click anywhere outside the island folds a preview or widget back to the pill.
void listen("island://outside", () => {
  if (view.kind !== "pill" && !dragging) go({ kind: "pill" });
});

function peek(what: What, id?: number, secs = 5) {
  if (view.kind === "open") return; // don't yank a widget you're using
  go({ kind: "peek", what, id });
  peekTimer = window.setTimeout(function back() {
    if (hovering) {
      peekTimer = window.setTimeout(back, 1200);
      return;
    }
    if (view.kind === "peek") go({ kind: "pill" });
  }, secs * 1000);
}

isl.addEventListener("mouseenter", () => {
  hovering = true;
  clearTimeout(leaveTimer);
});
isl.addEventListener("mouseleave", () => {
  hovering = false;
  clearTimeout(leaveTimer);
  if (view.kind === "open")
    leaveTimer = window.setTimeout(() => {
      if (!hovering && !dragging && view.kind === "open") go({ kind: "pill" });
    }, 2600);
});

// ---------------------------------------------------------------- clicks

isl.addEventListener("click", async (e) => {
  if ((e.target as HTMLElement).closest("[data-nav]")) return stepLane();
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-open],[data-act],[data-t-act],[data-p-act],[data-w-act],[data-m],[data-pick]");
  if (!el) return;
  e.stopPropagation();
  const d = el.dataset;
  if (d.open) return go({ kind: "open", what: d.open as What, id: d.id ? Number(d.id) : undefined });
  if (d.pick) return go({ kind: "open", what: "timer", id: Number(d.pick) });
  if (d.act === "close") return go({ kind: "pill" });
  if (d.act === "tools") return invoke("open_toolbox", { tab: view.kind === "open" && view.what !== "music" ? view.what : null });
  if (d.act === "app") return invoke("music_open_app").catch(() => {});
  if (d.act === "dance") {
    dancing = !dancing;
    emit("kiwi://dance", dancing);
    return render();
  }
  if (d.tAct) {
    const id = Number(d.id);
    if (d.tAct === "cancel") {
      await invoke("agenda_remove", { id });
      return;
    }
    const it = await invoke<Item | null>("agenda_timer", { id, action: d.tAct, secs: d.secs ? Number(d.secs) : null });
    if (it) timers = timers.map((x) => (x.id === it.id ? it : x));
    return render();
  }
  if (d.pAct) {
    focus = await invoke<FocusView>("focus_pomo", { action: d.pAct, label: null });
    return render();
  }
  if (d.wAct) {
    focus = await invoke<FocusView>("focus_watch", { action: d.wAct });
    return render();
  }
  if (d.m && np) {
    const action = d.m;
    let value: number | null = null;
    // Show it at once; the player confirms a moment later.
    if (action === "toggle") {
      np = { ...np, playing: !np.playing, position: musicPos(np), sampled: now() };
      if (!np.playing) pausedSince = now();
    }
    if (action === "shuffle") {
      value = np.shuffle ? 0 : 1;
      np = { ...np, shuffle: !np.shuffle };
    }
    if (action === "repeat") {
      const order = ["none", "list", "track"];
      const next = order[(order.indexOf(np.repeat ?? "none") + 1) % 3];
      value = { none: 0, track: 1, list: 2 }[next as "none"];
      np = { ...np, repeat: next };
    }
    render();
    invoke("music_control", { action, value }).catch(() => {});
  }
});

// Seeking: drag along the bar.
isl.addEventListener("pointerdown", (e) => {
  const bar = (e.target as HTMLElement).closest<HTMLElement>("[data-seek]");
  if (!bar || !np?.can_seek || !np.duration) return;
  e.preventDefault();
  dragging = true;
  bar.classList.add("drag");
  bar.setPointerCapture(e.pointerId);
  const at = (ev: PointerEvent) => {
    const r = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
  };
  const show = (frac: number) => {
    const f = isl.querySelector<HTMLElement>("[data-fill]");
    const k = isl.querySelector<HTMLElement>("[data-knob]");
    if (f) f.style.width = `${frac * 100}%`;
    if (k) k.style.left = `${frac * 100}%`;
    const p = isl.querySelector<HTMLElement>('[data-t="pos"]');
    if (p && np) p.textContent = fmt(frac * np.duration, false);
  };
  show(at(e));
  const move = (ev: PointerEvent) => show(at(ev));
  const up = (ev: PointerEvent) => {
    bar.removeEventListener("pointermove", move);
    bar.removeEventListener("pointerup", up);
    bar.classList.remove("drag");
    dragging = false;
    if (!np) return;
    const ms = Math.round(at(ev) * np.duration);
    np = { ...np, position: ms, sampled: now() };
    invoke("music_control", { action: "seek", value: ms }).catch(() => {});
    tickText();
  };
  bar.addEventListener("pointermove", move);
  bar.addEventListener("pointerup", up);
});

// ---------------------------------------------------------------- data

async function loadTimers() {
  const items = await invoke<Item[]>("agenda_list");
  timers = items.filter((i) => i.kind === "timer" && !i.done);
  const fresh = timers.find((t) => !knownTimers.has(t.id));
  knownTimers = new Set(timers.map((t) => t.id));
  if (fresh && booted) peek("timer", fresh.id, 3.5);
  else render();
}

function setNow(n: Now | null) {
  if (np?.playing && !n?.playing) pausedSince = now();
  np = n;
  updateTint().then(() => render());
  render();
}

async function boot() {
  document.body.classList.add(side);
  await listen("kiwi://agenda", () => loadTimers());
  await listen<FocusView>("kiwi://focus", (e) => {
    focus = e.payload;
    render();
  });
  await listen<Now | null>("kiwi://nowplaying", (e) => setNow(e.payload));
  await listen<What>("island://peek", (e) => {
    const w = e.payload;
    if (w === "music" && !np) return;
    // Let the data land first.
    setTimeout(() => peek(w, undefined, w === "music" ? 6 : 4.5), 150);
  });
  await listen("kiwi://shown", () => {
    shownW = 0;
    builtKey = "";
    render();
  });
  focus = await invoke<FocusView>("focus_state");
  setNow(await invoke<Now | null>("music_now"));
  await loadTimers();
  booted = true;
  // Which side of Kiwi to sit on (he may have moved to the other corner).
  setInterval(() => {
    if (shownW) invoke<"left" | "right">("island_fit", { w: W, h: H }).then(setSide);
  }, 2500);
  // Clocks: 4 times a second (render only rebuilds when something changed,
  // e.g. a paused song dropping off).
  setInterval(() => {
    if (shownW || segments().length) render();
  }, 250);
}

/** The open stopwatch shows hundredths, so it redraws every frame. */
function fastClock() {
  if (fastOn) return;
  fastOn = true;
  const loop = () => {
    if (!(view.kind === "open" && view.what === "watch" && focus?.watch?.paused == null)) {
      fastOn = false;
      return;
    }
    tickText();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

boot();
