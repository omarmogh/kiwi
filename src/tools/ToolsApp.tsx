import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { bird, paint, restPose } from "../avatar/sprite";
import { call, useAgenda, useFocus } from "./shared";
import { Focus, Stopwatch } from "./Focus";
import { Countdown, Tasks, Timers } from "./Agenda";
import { Cards } from "./Cards";
import { Notes } from "./Notes";
import { Calc } from "./Calc";
import { Convert } from "./Convert";
import { Sounds } from "./Sounds";
import { Vault } from "./Vault";

const TABS = [
  ["focus", "🍅", "Focus"],
  ["watch", "⏱️", "Stopwatch"],
  ["timer", "⏲️", "Timers"],
  ["tasks", "✅", "Tasks"],
  ["cards", "🃏", "Cards"],
  ["notes", "📝", "Notes"],
  ["calc", "🩺", "Med calc"],
  ["convert", "🔁", "Convert"],
  ["countdown", "📅", "Exams"],
  ["sounds", "🌧️", "Sounds"],
  ["vault", "🗂️", "Vault"],
] as const;
type Tab = (typeof TABS)[number][0];
const isTab = (t: string): t is Tab => TABS.some((x) => x[0] === t);

function initialTab(): Tab {
  try {
    const t = localStorage.getItem("kiwi.tools.tab") ?? "";
    if (isTab(t)) return t;
  } catch {}
  return "focus";
}

function Face() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (g) paint(g, bird({ ...restPose(), eyes: "happy" }), 0, 0, false);
  }, []);
  return <canvas ref={ref} width={24} height={24} />;
}

export function ToolsApp() {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [focus, setFocus] = useFocus();
  const items = useAgenda();

  const go = (t: Tab) => {
    setTab(t);
    try {
      localStorage.setItem("kiwi.tools.tab", t);
    } catch {}
  };

  useEffect(() => {
    let off: (() => void) | undefined;
    listen<string>("tools://open", (e) => isTab(e.payload) && go(e.payload)).then((u) => (off = u));
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) call("close_toolbox");
    };
    window.addEventListener("keydown", key);
    return () => {
      off?.();
      window.removeEventListener("keydown", key);
    };
  }, []);

  // Little dots on tabs with something live.
  const live: Partial<Record<Tab, boolean>> = {
    focus: !!focus?.pomo && focus.pomo.paused == null,
    watch: !!focus?.watch && focus.watch.paused == null,
    timer: items.some((i) => i.kind === "timer" && i.paused == null),
  };

  return (
    <div className="tb">
      <div className="card">
        <header data-tauri-drag-region>
          <Face />
          <b data-tauri-drag-region>Kiwi's toolbox</b>
          <button className="ic" title="Close (Esc)" onClick={() => call("close_toolbox")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>
        <nav>
          {TABS.map(([id, emoji, name]) => (
            <button key={id} className={tab === id ? "on" : ""} onClick={() => go(id)} title={name}>
              <span>{emoji}</span>
              {name}
              {live[id] && <i />}
            </button>
          ))}
        </nav>
        <main>
          <div className="pane" key={tab}>
            {tab === "focus" && <Focus f={focus} set={setFocus} />}
            {tab === "watch" && <Stopwatch f={focus} set={setFocus} />}
            {tab === "timer" && <Timers items={items} />}
            {tab === "tasks" && <Tasks items={items} />}
            {tab === "cards" && <Cards />}
            {tab === "notes" && <Notes />}
            {tab === "calc" && <Calc />}
            {tab === "convert" && <Convert />}
            {tab === "countdown" && <Countdown />}
            {tab === "sounds" && <Sounds />}
            {tab === "vault" && <Vault />}
          </div>
        </main>
      </div>
    </div>
  );
}
