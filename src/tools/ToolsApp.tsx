import { listen } from "@tauri-apps/api/event";
import { BETA, CATEGORIES, inCat, TOOL_TABS, type CatId } from "../shared/tools";
import { Px } from "../shared/Px";
import "../shared/lights.css";
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { bird, paint, restPose } from "../avatar/sprite";
import { call, inTauri, useAgenda, useFocus, useStore } from "./shared";
import { Productivity, type Mode } from "./Productivity";
import { Countdown, Tasks, Timers } from "./Agenda";
import { Cards } from "./Cards";
import { Notes } from "./Notes";
import { Calc } from "./Calc";
import { Convert } from "./Convert";
import { Sounds } from "./Sounds";
import { Vault } from "./Vault";
import { Studio, type Incoming } from "./Studio";
import { Pdf } from "./Pdf";
import { Calendar } from "./Calendar";
import { Clip, Scope, Shade, Spaces } from "./Desk";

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
const ALIAS: Record<string, [Tab, Mode?]> = { watch: ["focus", "watch"], stats: ["focus", "stats"], pomo: ["focus", "pomo"] };

type Layout = { order: string[]; hidden: string[] };
const LAYOUT: Layout = { order: [], hidden: [] };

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
const isMode = (m: string): m is Mode => m === "pomo" || m === "watch" || m === "stats";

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

const I = {
  pop: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="8" width="12" height="12" rx="2" /><path d="M10 4h10v10M20 4l-8 8" /></svg>,
  full: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>,
  small: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>,
  dock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M14 13l-3 3 3 3" /></svg>,
  close: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>,
};

export function ToolsApp() {
  const [tab, setTab] = useState<Tab>(() => SOLO?.tab ?? remembered("kiwi.tools.tab", isTab, "focus"));
  const [full, setFull] = useState(!!SOLO?.full);
  const [mode, setModeState] = useState<Mode>(() => remembered("kiwi.tools.mode", isMode, "pomo"));
  const [layout, setLayout] = useStore<Layout>("toolbox", LAYOUT);
  const [editing, setEditing] = useState(false);
  const [cat, setCatState] = useState<CatId | "all">(() => remembered("kiwi.tools.cat", (c): c is CatId | "all" => c === "all" || CATEGORIES.some((x) => x[0] === c), "all"));
  const setCat = (c: CatId | "all") => {
    setCatState(c);
    remember("kiwi.tools.cat", c);
  };
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [focus, setFocus] = useFocus();
  const items = useAgenda();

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
  const open = (id: string) => {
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
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) closeMe();
    };
    window.addEventListener("keydown", key);
    return () => {
      off?.();
      window.removeEventListener("keydown", key);
    };
  }, []);

  const order = arrange(layout);
  const shown = order.filter((t) => !layout.hidden.includes(t));
  // A hidden tool can still be opened from Spotlight or the snip bar.
  const all = shown.includes(tab) ? shown : [...shown, tab];
  const nav = cat === "all" ? all : all.filter((id) => inCat(cat, id));
  const info = (id: Tab) => TABS.find((t) => t[0] === id)!;

  // Little dots on tabs with something live.
  const live: Partial<Record<Tab, boolean>> = {
    focus: (!!focus?.pomo && focus.pomo.paused == null) || (!!focus?.watch && focus.watch.paused == null),
    timer: items.some((i) => i.kind === "timer" && i.paused == null),
  };

  const pane = (
    <div className="pane" key={tab}>
      {BETA.has(tab) && (
        <div className="betanote">
          <em className="beta" style={{ margin: 0 }}>beta</em>
          <span>Still being worked on. It may change, and feedback helps.</span>
        </div>
      )}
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
            <button className="ic" title="Back into the toolbox" onClick={() => { call("open_toolbox", { tab }); closeMe(); }}>{I.dock}</button>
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
          <b data-tauri-drag-region>Kiwi's toolbox</b>
          <WeatherChip />
          <button className={`ic ${editing ? "on" : ""}`} title="Choose and order tools" onClick={() => setEditing(!editing)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
          </button>
          {!editing && (
            <>
              <button className="ic" title={`Pop ${info(tab)[2]} out into its own window`} onClick={() => pop("pop")}>{I.pop}</button>
              <button className="ic" title={`Open ${info(tab)[2]} full screen`} onClick={() => pop("full")}>{I.full}</button>
            </>
          )}
          <button className="ic" title="Close (Esc)" onClick={() => call("close_toolbox")}>{I.close}</button>
        </header>
        {!editing && (
          <div className="cats">
            <button className={`chip ${cat === "all" ? "on" : ""}`} onClick={() => setCat("all")}>All</button>
            {CATEGORIES.map(([id, name]) => (
              <button key={id} className={`chip ${cat === id ? "on" : ""}`} onClick={() => setCat(id)}>{name}</button>
            ))}
          </div>
        )}
        {!editing && (
          <nav>
            {nav.map((id) => {
              const [, icon, name] = info(id);
              return (
                <button key={id} className={tab === id ? "on" : ""} onClick={() => go(id)} title={name}>
                  <Px id={icon} size={24} />
                  <span className="nm">{name}</span>
                  {BETA.has(id) && <em className="beta">beta</em>}
                  {live[id] && <i />}
                </button>
              );
            })}
          </nav>
        )}
        <main>
          {editing ? (
            <Customize order={order} hidden={layout.hidden} save={setLayout} done={() => setEditing(false)} />
          ) : (
            pane
          )}
        </main>
      </div>
    </div>
  );
}

/** Pick which tools show and in what order. */
function Customize({ order, hidden, save, done }: { order: Tab[]; hidden: string[]; save: (l: Layout) => void; done: () => void }) {
  // Drag a row by its handle. Pointer events rather than HTML5 drag-and-drop,
  // which WebView2 swallows while the window accepts dropped files.
  const [live, setLive] = useState<Tab[] | null>(null);
  const [dragging, setDragging] = useState<Tab | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = live ?? order;
  const grab = (e: React.PointerEvent, id: Tab) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(id);
    setLive(order);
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
    if (live) save({ order: live, hidden });
    setLive(null);
    setDragging(null);
  };
  const toggle = (id: Tab) => save({ order, hidden: hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id] });
  const left = order.length - hidden.length;
  return (
    <div className="pane">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>Your toolbox</h3>
        <button className="btn ghost" onClick={() => save(LAYOUT)}>Reset</button>
        <button className="btn pri" onClick={done}>Done</button>
      </div>
      <p className="ref">Tick the tools you want and drag ⠿ to reorder. Hidden tools still open from Spotlight.</p>
      <div className="custom" ref={list}>
        {shown.map((id) => {
          const [, icon, name] = TABS.find((t) => t[0] === id)!;
          const on = !hidden.includes(id);
          return (
            <div key={id} className={`row ${on ? "" : "off"} ${dragging === id ? "drag" : ""}`}>
              <input type="checkbox" checked={on} disabled={on && left <= 1} onChange={() => toggle(id)} />
              <Px id={icon} size={20} />
              <span className="grow">{name}{BETA.has(id) && <em className="beta">beta</em>}</span>
              <span className="handle" title="Drag to reorder" onPointerDown={(e) => grab(e, id)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}>⠿</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
