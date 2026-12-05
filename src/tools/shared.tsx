import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";

export const inTauri = "__TAURI_INTERNALS__" in window;

export type Item = { id: number; kind: string; text: string; due: number | null; created: number; done: boolean; length?: number | null; paused?: number | null };
export type Pomo = { phase: "focus" | "short" | "long"; ends: number; length: number; paused: number | null; round: number; label: string };
export type Watch = { start: number; paused: number | null; laps: number[] };
export type Prefs = { focus_min: number; short_min: number; long_min: number; rounds: number; auto_start: boolean };
export type FocusView = {
  prefs: Prefs;
  pomo: Pomo | null;
  watch: Watch | null;
  today: { minutes: number; pomodoros: number };
  streak: number;
  week: [string, number][];
  now: number;
  /** This sprint's output so far: [cards answered, pages read]. */
  out?: [number, number];
};

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

/** Re-renders a few times a second (for running clocks). */
export function useTick(ms = 250, on = true) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
}

/** The Pomodoro / stopwatch state, live. */
export function useFocus() {
  const [f, setF] = useState<FocusView | null>(null);
  useEffect(() => {
    let off: (() => void) | undefined;
    call<FocusView>("focus_state").then(setF);
    listen<FocusView>("kiwi://focus", (e) => setF(e.payload)).then((u) => (off = u));
    return () => off?.();
  }, []);
  return [f, setF] as const;
}

/** Timers, reminders and tasks, live. */
export function useAgenda() {
  const [items, set] = useState<Item[]>([]);
  useEffect(() => {
    let off: (() => void) | undefined;
    const load = () => call<Item[]>("agenda_list").then(set);
    load();
    listen("kiwi://agenda", load).then((u) => (off = u));
    return () => off?.();
  }, []);
  return items;
}

/** A value saved to a JSON file in Kiwiti's folder (debounced writes). */
export function useStore<T>(name: string, initial: T) {
  const [v, setV] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  const timer = useRef(0);
  useEffect(() => {
    const load = () =>
      call<T | null>("store_get", { name }).then((x) => {
        if (x != null) setV(x);
        setReady(true);
      });
    load();
    // Kiwiti itself changed the file (a card added with the shortcut).
    let off: (() => void) | undefined;
    listen<string>("store://changed", (e) => e.payload === name && !timer.current && load()).then((u) => (off = u));
    return () => off?.();
  }, [name]);
  const save = (next: T | ((p: T) => T)) => {
    setV((prev) => {
      const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        call("store_set", { name, value: val });
      }, 300);
      return val;
    });
  };
  return [v, save, ready] as const;
}

export function fmt(ms: number, cs = false) {
  ms = Math.max(0, ms);
  const t = cs ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const base = h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  return cs ? `${base}.${String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}` : base;
}

export function minutes(m: number) {
  m = Math.round(m);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function Ring({ frac, size = 180, stroke = 10, cls = "", children }: { frac: number; size?: number; stroke?: number; cls?: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2 - 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={`bigring ${cls}`} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`}>
        <circle className="track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle className="bar" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, frac)))} />
      </svg>
      <div className="mid">{children}</div>
    </div>
  );
}
