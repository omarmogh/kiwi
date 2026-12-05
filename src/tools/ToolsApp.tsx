import { listen } from "@tauri-apps/api/event";
import { BETA, CATEGORIES, DEFAULT_TOOLS, inCat, MAX_FAVOURITES, TOOL_EXAMPLE, TOOL_TABS, type CatId } from "../shared/tools";
import { isPage, Prayers, SettingsPanel, type Page } from "../settings/SettingsApp";
import { Px } from "../shared/Px";
import "../shared/lights.css";
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { bird, paint, restPose } from "../avatar/sprite";
import { wearSkin } from "../avatar/skins";
import { growth } from "../shared/reward";
import { call, inTauri, useAgenda, useFocus, useStore } from "./shared";
import { Productivity, type Mode } from "./Productivity";
import { Countdown, Tasks, Timers } from "./Agenda";
import { Cards } from "./Cards";
import { Notes } from "./Notes";
import { Calc } from "./Calc";
import { Convert } from "./Convert";
import { Sounds, stopAll as stopSounds } from "./Sounds";
import { Vault } from "./Vault";
import { Studio, type Incoming } from "./Studio";
import { Pdf } from "./Pdf";
import { Calendar } from "./Calendar";
import { Clip, Scope, Shade, Spaces } from "./Desk";

wearSkin();

/** The beta kit tools load only when opened, so the toolbox stays light. */
const kit = <M extends Record<string, unknown>>(load: () => Promise<M>, name: keyof M) =>
  lazy(() => load().then((m) => ({ default: m[name] as ComponentType })));
const files = () => import("./kit/files");
const visual = () => import("./kit/visual");
const writing = () => import("./kit/writing");
const life = () => import("./kit/life");
const system = () => import("./kit/system");
const KIT: Record<string, ComponentType> = {
  rename: kit(files, "Renamer"), scrub: kit(files, "Scrubber"), tree: kit(files, "FolderTree"), data: kit(files, "DataTool"),
  zip: kit(files, "ZipPeek"), hash: kit(files, "Hasher"), hunt: kit(files, "Cleanup"), mark: kit(files, "Watermark"),
  resize: kit(visual, "Resizer"), palette: kit(visual, "Palette"), contrast: kit(visual, "Contrast"), slice: kit(visual, "Slicer"),
  icons: kit(visual, "Icons"), angle: kit(visual, "Protractor"), svg: kit(visual, "SvgTool"), board: kit(visual, "Whiteboard"),
  annot: kit(visual, "Annotate"), heic: kit(visual, "Heic"), chart: kit(visual, "ChartData"), latex: kit(visual, "Latex"),
  plot: kit(visual, "Plotter"), stitch: kit(visual, "Stitch"), loupe: kit(visual, "Loupe"),
  diff: kit(writing, "Diff"), speech: kit(writing, "Speech"), regex: kit(writing, "RegexLab"), cite: kit(writing, "Cite"),
  dict: kit(writing, "Dictionary"), prompter: kit(writing, "Prompter"), table: kit(writing, "PdfTable"),
  split: kit(life, "BillSplit"), money: kit(life, "Money"), habits: kit(life, "Habits"), pass: kit(life, "Passphrase"),
  dates: kit(life, "Dates"), wheel: kit(life, "Wheel"),
  mixer: kit(system, "Mixer"), mic: kit(system, "MicCheck"), keys: kit(system, "Shortcuts"), audio: kit(system, "Clarifier"),
};

/** Every tool, in the default order. New tools go at the end. */
const TABS = TOOL_TABS;
type Tab = (typeof TABS)[number][0];
const isTab = (t: string): t is Tab => TABS.some((x) => x[0] === t);
/** Old tab ids that now live inside another tool. */
const ALIAS: Record<string, [Tab, Mode?]> = { watch: ["focus", "watch"], stats: ["focus", "stats"], garden: ["focus", "garden"], pomo: ["focus", "pomo"] };

/** `v` 3: the short starter set (DEFAULT_TOOLS) shows, the rest waits behind +. */
type Layout = { order: string[]; hidden: string[]; cats?: string[]; v?: number };
const starter = (cats: string[] = []): Layout => ({
  order: [...DEFAULT_TOOLS, ...TOOL_TABS.map((t) => t[0]).filter((t) => !DEFAULT_TOOLS.includes(t))],
  hidden: TOOL_TABS.map((t) => t[0]).filter((t) => !DEFAULT_TOOLS.includes(t)),
  cats,
  v: 3,
});
const LAYOUT = starter();
/** With this many tools or fewer the shelf chips just add clutter. */
const CHIPS_FROM = 13;
const CAT_IDS = CATEGORIES.map((c) => c[0]);
const isCat = (c: string): c is CatId => (CAT_IDS as string[]).includes(c);

/** The saved shelf order, plus any shelf added since. */
function arrangeCats(l: Layout): CatId[] {
  const known = (l.cats ?? []).filter(isCat);
  return [...known, ...CAT_IDS.filter((c) => !known.includes(c))];
}

/** Move `id` to where `over` sits. */
function moveTo<T>(list: T[], id: T, over: T): T[] {
  const to = list.indexOf(over);
  const n = list.filter((x) => x !== id);
  n.splice(to, 0, id);
  return n;
}

/**
 * Press and drag a tile (or chip) to move it. A plain click still clicks.
 * Pointer events rather than HTML5 drag-and-drop, which WebView2 swallows
 * while the window accepts dropped files.
 */
function useDragOrder<T extends string>(attr: string, save: (list: T[]) => void) {
  const [live, setLive] = useState<T[] | null>(null);
  const st = useRef<{ id: T; x: number; y: number; on: boolean; list: T[]; box: HTMLElement | null } | null>(null);
  const swallow = useRef(false);
  const down = (e: React.PointerEvent, id: T, list: T[]) => {
    if (e.button !== 0) return;
    st.current = { id, x: e.clientX, y: e.clientY, on: false, list, box: (e.currentTarget as HTMLElement).parentElement };
  };
  const move = (e: React.PointerEvent) => {
    const s = st.current;
    if (!s) return;
    if (!s.on) {
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
      s.on = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setLive(s.list);
    }
    // Scroll the shelf when dragging near its edge.
    const b = s.box?.getBoundingClientRect();
    if (s.box && b) {
      if (e.clientY > b.bottom - 14) s.box.scrollTop += 6;
      else if (e.clientY < b.top + 14) s.box.scrollTop -= 6;
      if (e.clientX > b.right - 18) s.box.scrollLeft += 6;
      else if (e.clientX < b.left + 18) s.box.scrollLeft -= 6;
    }
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(`[${attr}]`)?.getAttribute(attr) as T | undefined;
    if (!over || over === s.id || !s.list.includes(over)) return;
    s.list = moveTo(s.list, s.id, over);
    setLive(s.list);
  };
  const up = () => {
    const s = st.current;
    st.current = null;
    if (!s?.on) return;
    swallow.current = true;
    setTimeout(() => (swallow.current = false), 0);
    save(s.list);
    setLive(null);
  };
  /** True right after a drag, so the drop doesn't also count as a click. */
  const dragged = () => swallow.current;
  const dragging = live ? st.current?.id ?? null : null;
  return { live, down, move, up, dragged, dragging };
}

/** The saved order, plus any tool added since it was saved. */
function arrange(l: Layout): Tab[] {
  const known = l.order.filter(isTab);
  return [...known, ...TABS.map((t) => t[0]).filter((t) => !known.includes(t))];
}

function remembered<T extends string>(key: string, ok: (v: string) => v is T, fallback: T): T {
  try {
    const v = localStorage.getItem(key) ?? "";
    if (ok(v)) return v;
  } catch {}
  return fallback;
}
const remember = (key: string, v: string) => {
  try {
    localStorage.setItem(key, v);
  } catch {}
};
const isMode = (m: string): m is Mode => m === "pomo" || m === "watch" || m === "garden" || m === "stats";
type View = "tools" | "settings";
const isView = (v: string): v is View => v === "tools" || v === "settings";

function Face() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (g) paint(g, bird({ ...restPose(), eyes: "happy" }), 0, 0, false);
  }, []);
  return <canvas ref={ref} width={24} height={24} />;
}

type Weather = { city: string; temp: number; high: number; low: number; icon: string; text: string };

/** Today's weather for the city in Settings; nothing when offline or unset. */
function WeatherChip() {
  const [w, setW] = useState<Weather | null>(null);
  useEffect(() => {
    if (!inTauri) return;
    const load = async () => {
      const st = await call<{ weatherCity?: string }>("get_settings").catch(() => null);
      setW(await call<Weather | null>("weather_now", { city: st?.weatherCity ?? "" }).catch(() => null));
    };
    load();
    const t = setInterval(load, 20 * 60_000);
    return () => clearInterval(t);
  }, []);
  if (!w) return null;
  return (
    <span className="weather" title={`${w.city}: ${w.text}, ${Math.round(w.low)}° to ${Math.round(w.high)}°`}>
      {w.icon} {Math.round(w.temp)}°
    </span>
  );
}

/** A popped-out window shows one tool: `#tool-cards:pop` or `#tool-cards:full`. */
const SOLO = (() => {
  const m = /^#tool-([a-z]+):?(pop|full)?/.exec(location.hash);
  return m && isTab(m[1]) ? { tab: m[1] as Tab, full: m[2] === "full" } : null;
})();

type CardLite = { due: number; state?: string; reps: number; lapses: number };

/** The morning check-in: once a day, weather, streak, today's load and one button. */
function CheckIn({ focus, items, start, close }: { focus: ReturnType<typeof useFocus>[0]; items: ReturnType<typeof useAgenda>; start: () => void; close: () => void }) {
  const [decks] = useStore<{ cards: CardLite[] }[]>("flashcards", []);
  const now = Date.now();
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  const open = items.filter((i) => i.kind === "task" && !i.done);
  const today = open.filter((i) => i.due != null && i.due <= end.getTime()).length;
  const due = decks.reduce((n, d) => n + d.cards.filter((c) => !(c.state ? c.state === "new" : c.reps === 0 && c.lapses === 0) && c.due <= now).length, 0);
  const streak = Math.max(focus?.streak ?? 0, growth().streak);
  const h = new Date().getHours();
  const hi = h < 12 ? "Good morning!" : h < 18 ? "Good afternoon!" : "Good evening!";
  const bits = [
    streak > 0 ? `${streak}-day streak` : "Fresh start today",
    today ? `${today} task${today === 1 ? "" : "s"} today` : open.length ? `${open.length} open task${open.length === 1 ? "" : "s"}` : "No tasks yet",
    due ? `${due} card${due === 1 ? "" : "s"} due` : "",
  ].filter(Boolean);
  return (
    <div className="checkin" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="ci-card">
        <div className="ci-top">
          <Face />
          <b>{hi}</b>
          <i className="grow" />
          <WeatherChip />
        </div>
        <p>{bits.join(" · ")}</p>
        <div className="ci-row">
          <button className="btn ghost" onClick={close}>Later</button>
          <button className="btn pri" autoFocus onClick={start}>Start {focus?.prefs.focus_min ?? 25}m focus</button>
        </div>
      </div>
    </div>
  );
}

const I = {
  pop: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="8" width="12" height="12" rx="2" /><path d="M10 4h10v10M20 4l-8 8" /></svg>,
  full: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>,
  small: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>,
  dock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M14 13l-3 3 3 3" /></svg>,
  close: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>,
};

/** Does tool `id` match the filter? Name, id, shelf and worked example all count. */
function matches(id: Tab, q: string) {
  const [, , name] = TABS.find((t) => t[0] === id)!;
  const shelves = CATEGORIES.filter(([c]) => inCat(c, id)).map((c) => c[1]).join(" ");
  const hay = `${name} ${id} ${shelves} ${TOOL_EXAMPLE[id].join(" ")}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** The favourites (Settings), starred straight from the toolbox filter. */
function useFavourites() {
  const [fav, setFav] = useState<string[]>([]);
  useEffect(() => {
    if (!inTauri) return;
    call<{ favourites: string[] }>("get_settings").then((s) => setFav(s.favourites ?? []), () => {});
    let off: (() => void) | undefined;
    listen<{ favourites: string[] }>("kiwi://settings", (e) => setFav(e.payload.favourites ?? [])).then((u) => (off = u));
    return () => off?.();
  }, []);
  const flip = async (id: string) => {
    const cur = fav.includes(id) ? fav.filter((f) => f !== id) : fav.length >= MAX_FAVOURITES ? null : [...fav, id];
    if (!cur) return false;
    setFav(cur);
    if (inTauri) {
      const st = await call<Record<string, unknown>>("get_settings");
      await call("save_settings", { settings: { ...st, favourites: cur } }).catch(() => {});
    }
    return true;
  };
  return [fav, flip] as const;
}

const STAR = (on: boolean) => (
  <svg viewBox="0 0 24 24" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>
);

export function ToolsApp() {
  const [tab, setTab] = useState<Tab>(() => SOLO?.tab ?? remembered("kiwi.tools.tab", isTab, "focus"));
  const [full, setFull] = useState(!!SOLO?.full);
  const [mode, setModeState] = useState<Mode>(() => remembered("kiwi.tools.mode", isMode, "pomo"));
  const [layout, setLayout, layoutReady] = useStore<Layout>("toolbox", LAYOUT);
  const [view, setViewState] = useState<View>(() => (SOLO ? "tools" : remembered("kiwi.view", isView, "tools")));
  const [page, setPageState] = useState<Page>(() => remembered("kiwi.settings.page", isPage, "kiwi"));
  const setView = (v: View) => {
    setViewState(v);
    remember("kiwi.view", v);
  };
  const setPage = (p: Page) => {
    setPageState(p);
    remember("kiwi.settings.page", p);
  };
  // A toolbox saved before the starter set: trim it down to the starter set once.
  // One from v2 just gains Night, which joined the starter set.
  useEffect(() => {
    if (!layoutReady || layout.v === 3) return;
    if (layout.v === 2) setLayout({ ...layout, hidden: layout.hidden.filter((h) => h !== "shade"), v: 3 });
    else setLayout(starter(layout.cats));
  }, [layoutReady]);
  const [editing, setEditing] = useState(false);
  const [cat, setCatState] = useState<CatId | "all">(() => remembered("kiwi.tools.cat", (c): c is CatId | "all" => c === "all" || CATEGORIES.some((x) => x[0] === c), "all"));
  const setCat = (c: CatId | "all") => {
    setCatState(c);
    remember("kiwi.tools.cat", c);
  };
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [focus, setFocus] = useFocus();
  const items = useAgenda();
  const [fav, flipFav] = useFavourites();
  const favRef = useRef(fav);
  favRef.current = fav;
  /** The quick filter: null when closed. Opened with / or Ctrl+F. */
  const [q, setQ] = useState<string | null>(null);
  const [full5, setFull5] = useState(false);
  const [checkin, setCheckin] = useState(false);

  const go = (t: Tab) => {
    if (SOLO) return;
    setTab(t);
    setEditing(false);
    remember("kiwi.tools.tab", t);
  };
  const setMode = (m: Mode) => {
    setModeState(m);
    remember("kiwi.tools.mode", m);
  };
  /** `tools://open`: a tool id, "settings" or "settings:<page>", or "" to just show the window. */
  const open = (id: string) => {
    if (id.startsWith("settings")) {
      setView("settings");
      const p = id.split(":")[1] ?? "";
      if (isPage(p)) setPage(p);
      return;
    }
    if (!id) return;
    setView("tools");
    if (id === "checkin") return setCheckin(true);
    const [t, m] = ALIAS[id] ?? (isTab(id) ? [id] : []);
    if (!t) return;
    go(t);
    if (m) setMode(m);
  };

  const closeMe = () => (SOLO ? call("pop_tool", { tab: SOLO.tab, mode: "close" }) : call("close_toolbox"));
  const pop = (mode: "pop" | "full") => call("pop_tool", { tab, mode });
  const resize = (e: React.PointerEvent) => {
    if (e.button !== 0 || full) return;
    e.preventDefault();
    import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().startResizeDragging("SouthEast"));
  };

  useEffect(() => {
    if (SOLO) document.title = `Kiwi · ${TABS.find((t) => t[0] === SOLO.tab)![2]}`;
    let off: (() => void) | undefined;
    if (!SOLO) listen<string>("tools://open", (e) => open(e.payload)).then((u) => (off = u));
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement)?.isContentEditable;
      if (e.key === "Escape" && !typing) closeMe();
      if (SOLO) return;
      if ((e.key === "/" && !typing) || (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "f")) {
        e.preventDefault();
        setView("tools");
        setEditing(false);
        setQ((v) => v ?? "");
      }
      // Ctrl+1..5: straight to that favourite.
      const n = e.ctrlKey && !e.altKey ? Number(e.key) : 0;
      if (n >= 1 && n <= MAX_FAVOURITES) {
        const id = favRef.current[n - 1];
        if (id && isTab(id)) {
          e.preventDefault();
          setView("tools");
          setQ(null);
          go(id);
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      off?.();
      window.removeEventListener("keydown", key);
    };
  }, []);

  const tools = useDragOrder<Tab>("data-tool", (o) => setLayout({ ...layout, order: o }));
  const shelves = useDragOrder<CatId>("data-cat", (c) => setLayout({ ...layout, cats: c }));
  const order = tools.live ?? arrange(layout);
  const cats = shelves.live ?? arrangeCats(layout);
  const shown = order.filter((t) => !layout.hidden.includes(t));
  // A hidden tool can still be opened from Spotlight or the snip bar.
  const all = shown.includes(tab) ? shown : [...shown, tab];
  const nav = cat === "all" || shown.length < CHIPS_FROM ? all : all.filter((id) => inCat(cat, id));
  const info = (id: Tab) => TABS.find((t) => t[0] === id)!;

  // Little dots on tabs with something live.
  const live: Partial<Record<Tab, boolean>> = {
    focus: (!!focus?.pomo && focus.pomo.paused == null) || (!!focus?.watch && focus.watch.paused == null),
    timer: items.some((i) => i.kind === "timer" && i.paused == null),
  };

  const pane = (
    <div className="pane" key={tab}>
      <div className="example" title="What it does">
        <span>{TOOL_EXAMPLE[tab][0]}</span>
        <b>→</b>
        <span className="after">{TOOL_EXAMPLE[tab][1]}</span>
        {BETA.has(tab) && <em className="beta" title="Still being worked on. It may change, and feedback helps.">beta</em>}
      </div>
      {tab === "focus" && <Productivity f={focus} set={setFocus} mode={mode} setMode={setMode} />}
      {tab === "timer" && <Timers items={items} />}
      {tab === "tasks" && <Tasks items={items} />}
      {tab === "cards" && <Cards />}
      {tab === "notes" && <Notes />}
      {tab === "calc" && <Calc />}
      {tab === "convert" && <Convert />}
      {tab === "countdown" && <Countdown />}
      {tab === "sounds" && <Sounds />}
      {tab === "vault" && <Vault onEdit={(i) => { setIncoming(i); if (!SOLO) go("studio"); }} />}
      {tab === "studio" && <Studio incoming={incoming} />}
      {tab === "pdf" && <Pdf />}
      {tab === "calendar" && <Calendar />}
      {tab === "scope" && <Scope />}
      {tab === "spaces" && <Spaces />}
      {tab === "clip" && <Clip />}
      {tab === "shade" && <Shade />}
      {tab === "prayer" && <Prayers />}
      {KIT[tab] && (() => {
        const K = KIT[tab];
        return <Suspense fallback={<div className="empty"><b>Opening…</b></div>}><K /></Suspense>;
      })()}
    </div>
  );

  if (SOLO) {
    const [, icon, name] = info(tab);
    const mode2 = (f: boolean) => {
      setFull(f);
      pop(f ? "full" : "pop");
    };
    return (
      <div className={`tb solo ${full ? "full" : ""}`}>
        <div className="card">
          <header data-tauri-drag-region onDoubleClick={(e) => e.target === e.currentTarget && mode2(!full)}>
            <span className={`lights ${full ? "maxed" : ""}`}>
              <button className="r" title="Close (Esc)" onClick={closeMe} />
              <button className="y" title="Minimize" onClick={() => void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().minimize())} />
              <button className="g" title={full ? "Shrink to a popup" : "Full screen"} onClick={() => mode2(!full)} />
            </span>
            <Px id={icon} size={24} />
            <b data-tauri-drag-region>{name}</b>
            {live[tab] && <i className="livedot" title="Running" />}
            <button className="ic" title="Back into the toolbox" onClick={() => call("pop_tool", { tab, mode: "dock" })}>{I.dock}</button>
          </header>
          <main className={full ? "wide" : ""}>{pane}</main>
          {!full && <span className="grip" onPointerDown={resize} title="Drag to resize" />}
        </div>
      </div>
    );
  }

  return (
    <div className="tb">
      <div className="card">
        <header data-tauri-drag-region>
          <Face />
          <span className="views">
            <button className={view === "tools" ? "on" : ""} onClick={() => setView("tools")}>Tools</button>
            <button className={view === "settings" ? "on" : ""} onClick={() => setView("settings")}>Settings</button>
          </span>
          <i className="grow" data-tauri-drag-region />
          <WeatherChip />
          {view === "tools" && !editing && (
            <button className={`ic ${q !== null ? "on" : ""}`} title="Find a tool (/ or Ctrl+F)" onClick={() => setQ(q === null ? "" : null)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /></svg>
            </button>
          )}
          {view === "tools" && (
            <button className={`ic ${editing ? "on" : ""}`} title="Choose and order tools" onClick={() => setEditing(!editing)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
            </button>
          )}
          {view === "tools" && !editing && (
            <>
              <button className="ic" title={`Pop ${info(tab)[2]} out into its own window`} onClick={() => pop("pop")}>{I.pop}</button>
              <button className="ic" title={`Open ${info(tab)[2]} full screen`} onClick={() => pop("full")}>{I.full}</button>
            </>
          )}
          <button className="ic" title="Close (Esc)" onClick={() => call("close_toolbox")}>{I.close}</button>
        </header>
        {view === "settings" && <SettingsPanel page={page} go={setPage} />}
        {checkin && (
          <CheckIn
            focus={focus}
            items={items}
            close={() => setCheckin(false)}
            start={() => {
              setCheckin(false);
              setMode("pomo");
              go("focus");
              void call<NonNullable<typeof focus>>("focus_pomo", { action: "start" }).then(setFocus, () => {});
            }}
          />
        )}
        {view === "tools" && !editing && q !== null && (
          <div className="filter">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /></svg>
            <input
              autoFocus
              value={q}
              placeholder={`Find a tool (all ${TABS.length})`}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") { e.stopPropagation(); setQ(null); }
                if (e.key === "Enter") {
                  const hit = TABS.map((t) => t[0]).find((id) => matches(id, q));
                  if (hit) { go(hit); setQ(null); }
                }
              }}
            />
            <small>{fav.length}/{MAX_FAVOURITES} starred · Ctrl+1–{MAX_FAVOURITES}</small>
            <button className="ic" title="Close (Esc)" onClick={() => setQ(null)}>{I.close}</button>
          </div>
        )}
        {view === "tools" && !editing && q !== null && (
          <nav className="found">
            {TABS.map((t) => t[0]).filter((id) => matches(id, q)).map((id) => {
              const [, icon, name] = info(id);
              const starred = fav.includes(id);
              return (
                <button key={id} className={`${tab === id ? "on" : ""} ${layout.hidden.includes(id) ? "hid" : ""}`} onClick={() => { go(id); setQ(null); }} title={TOOL_EXAMPLE[id].join(" → ")}>
                  <Px id={icon} size={24} />
                  <span className="nm">{name}</span>
                  <span
                    className={`star ${starred ? "on" : ""}`}
                    title={starred ? `Unstar (slot ${fav.indexOf(id) + 1})` : "Star: a favourite around Kiwi, and Ctrl+number here"}
                    onClick={(e) => {
                      e.stopPropagation();
                      void flipFav(id).then((ok) => { if (!ok) { setFull5(true); setTimeout(() => setFull5(false), 1800); } });
                    }}
                  >
                    {STAR(starred)}
                  </span>
                </button>
              );
            })}
            {full5 && <p className="ref">Five stars at most: unstar one first.</p>}
          </nav>
        )}
        {view === "tools" && !editing && q === null && shown.length >= CHIPS_FROM && (
          <div className="cats" onWheel={(e) => { if (e.deltaY) e.currentTarget.scrollLeft += e.deltaY; }}>
            <button className={`chip ${cat === "all" ? "on" : ""}`} onClick={() => setCat("all")}>All</button>
            {cats.map((id) => (
              <button
                key={id}
                data-cat={id}
                className={`chip ${cat === id ? "on" : ""} ${shelves.dragging === id ? "drag" : ""}`}
                title="Drag to move"
                onPointerDown={(e) => shelves.down(e, id, cats)}
                onPointerMove={shelves.move}
                onPointerUp={shelves.up}
                onPointerCancel={shelves.up}
                onClick={() => !shelves.dragged() && setCat(id)}
              >
                {CATEGORIES.find((c) => c[0] === id)![1]}
              </button>
            ))}
          </div>
        )}
        {view === "tools" && !editing && q === null && (
          <nav>
            {nav.map((id) => {
              const [, icon, name] = info(id);
              return (
                <button
                  key={id}
                  data-tool={id}
                  className={`${tab === id ? "on" : ""} ${tools.dragging === id ? "drag" : ""}`}
                  onPointerDown={(e) => tools.down(e, id, order)}
                  onPointerMove={tools.move}
                  onPointerUp={tools.up}
                  onPointerCancel={tools.up}
                  onClick={() => !tools.dragged() && go(id)}
                  title={BETA.has(id) ? `${name} (beta). Drag to move.` : `${name}. Drag to move.`}
                >
                  <Px id={icon} size={24} />
                  <span className="nm">{name}</span>
                  {BETA.has(id) && <em className="bdot" />}
                  {live[id] && <i />}
                </button>
              );
            })}
            <button className="more" title="Add or hide tools" onClick={() => setEditing(true)}>
              <span className="plus">+</span>
              <span className="nm">More</span>
            </button>
          </nav>
        )}
        {view === "tools" && <main>
          {editing ? (
            <Customize
              order={order}
              hidden={layout.hidden}
              save={(l) => {
                l.hidden.filter((h) => !layout.hidden.includes(h)).forEach((h) => stopTool(h, items));
                setLayout({ ...layout, ...l });
              }}
              done={() => setEditing(false)}
            />
          ) : (
            pane
          )}
        </main>}
      </div>
    </div>
  );
}

/** Pick which tools show and in what order. */
/** Taking a tool out of the toolbox also stops whatever it had running. */
function stopTool(id: string, items: ReturnType<typeof useAgenda>) {
  if (!inTauri) return;
  const quiet = (p: Promise<unknown>) => void p.catch(() => {});
  if (id === "focus") {
    quiet(call("focus_pomo", { action: "stop" }));
    quiet(call("focus_watch", { action: "reset" }));
  }
  if (id === "timer") items.filter((i) => i.kind === "timer").forEach((i) => quiet(call("agenda_remove", { id: i.id })));
  if (id === "sounds") stopSounds();
  if (id === "clip") quiet(call("clip_watch", { on: false }));
  if (id === "shade") quiet(call<Record<string, unknown>>("lens_state").then((l) => call("lens_mode", { lens: { ...l, shade: false } })));
}

function Customize({ order, hidden, save, done }: { order: Tab[]; hidden: string[]; save: (l: Layout) => void; done: () => void }) {
  // Ticked tools on top, in your order (drag ⠿ to reorder them). The rest
  // underneath, grouped by shelf. Pointer events rather than HTML5
  // drag-and-drop, which WebView2 swallows while the window accepts dropped files.
  const ticked = order.filter((id) => !hidden.includes(id));
  const rest = order.filter((id) => hidden.includes(id));
  const [live, setLive] = useState<Tab[] | null>(null);
  const [dragging, setDragging] = useState<Tab | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = live ?? ticked;
  const grab = (e: React.PointerEvent, id: Tab) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(id);
    setLive(ticked);
  };
  const drag = (e: React.PointerEvent) => {
    if (!dragging || !live || !list.current) return;
    const rows = [...list.current.children] as HTMLElement[];
    let to = rows.findIndex((r) => e.clientY < r.getBoundingClientRect().top + r.offsetHeight / 2);
    if (to < 0) to = rows.length - 1;
    const from = live.indexOf(dragging);
    if (to === from) return;
    const n = live.filter((x) => x !== dragging);
    n.splice(to, 0, dragging);
    setLive(n);
  };
  const drop = () => {
    if (live) save({ order: [...live, ...rest], hidden });
    setLive(null);
    setDragging(null);
  };
  // Ticking a tool puts it at the end of your list; unticking drops it to its shelf.
  const toggle = (id: Tab) =>
    hidden.includes(id)
      ? save({ order: [...ticked, id, ...rest.filter((x) => x !== id)], hidden: hidden.filter((h) => h !== id) })
      : save({ order, hidden: [...hidden, id] });
  // Each hidden tool under the first shelf it sits on.
  const shelves = CATEGORIES.map(([c, name]) => [name, rest.filter((id) => CATEGORIES.find(([k]) => inCat(k, id))?.[0] === c)] as const);
  const loose = rest.filter((id) => !CATEGORIES.some(([k]) => inCat(k, id)));
  const row = (id: Tab, on: boolean) => {
    const [, icon, name] = TABS.find((t) => t[0] === id)!;
    return (
      <div key={id} className={`row ${on ? "" : "off"} ${dragging === id ? "drag" : ""}`}>
        <input type="checkbox" checked={on} disabled={on && ticked.length <= 1} onChange={() => toggle(id)} />
        <Px id={icon} size={20} />
        <span className="grow">{name}{BETA.has(id) && <em className="beta">beta</em>}</span>
        {on && <span className="handle" title="Drag to reorder" onPointerDown={(e) => grab(e, id)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}>⠿</span>}
      </div>
    );
  };
  return (
    <div className="pane">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>Your toolbox</h3>
        <button className="btn ghost" onClick={() => save(LAYOUT)}>Reset</button>
        <button className="btn pri" onClick={done}>Done</button>
      </div>
      <p className="ref">Tick the tools you want and drag ⠿ to reorder. You can also drag tiles and shelf chips straight in the toolbox. Hidden tools still open from Spotlight.</p>
      <div className="custom" ref={list}>
        {shown.map((id) => row(id, true))}
      </div>
      <div className="custom rest">
        {shelves.map(([name, ids]) => ids.length > 0 && (
          <Fragment key={name}>
            <span className="grp">{name}</span>
            {ids.map((id) => row(id, false))}
          </Fragment>
        ))}
        {loose.length > 0 && <span className="grp">Other</span>}
        {loose.map((id) => row(id, false))}
      </div>
    </div>
  );
}
