// The building blocks of Kiwiti's settings, shared by the Settings tab and the
// tools that carry a setting of their own (Shade has the night light). They
// are styled by settings.css under `.cfg`.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../shared/settings";
import { Px } from "../shared/Px";
import { bird, paint, restPose, type Pose } from "../avatar/sprite";
import { wearSkin } from "../avatar/skins";

wearSkin();

export const inTauri = "__TAURI_INTERNALS__" in window;

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export type SetSetting = <K extends keyof Settings>(k: K, v: Settings[K], now?: boolean) => void;
export type Toast = { kind: "ok" | "error"; text: string };
export type Say = (kind: Toast["kind"], text: string) => void;

/**
 * The settings, live. Every change saves on its own; text fields wait for a
 * pause in typing. If the app refuses a change (a shortcut another app holds,
 * say) it snaps back and `toast` says why. Changes made elsewhere show up here.
 */
export function useSettings() {
  const [st, setSt] = useState<Settings>(DEFAULT_SETTINGS);
  const saved = useRef<Settings>(DEFAULT_SETTINGS);
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef(0);
  const toastTimer = useRef(0);

  useEffect(() => {
    if (!inTauri) return;
    const take = (s: Settings) => {
      saved.current = s;
      setSt(s);
    };
    call<Settings>("get_settings").then(take);
    let off: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) => listen<Settings>("kiwi://settings", (e) => take(e.payload)).then((u) => (off = u)));
    return () => off?.();
  }, []);

  const say: Say = (kind, text) => {
    setToast({ kind, text });
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === "error" ? 6000 : 1600);
  };

  const save = async (next: Settings) => {
    if (!inTauri) return;
    try {
      saved.current = await call<Settings>("save_settings", { settings: next });
      say("ok", "Saved");
    } catch (e) {
      setSt(saved.current);
      say("error", String(e));
    }
  };

  const set: SetSetting = (k, v, now = true) => {
    setSt((cur) => {
      const next = { ...cur, [k]: v };
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => save(next), now ? 0 : 600);
      return next;
    });
  };

  /** Several settings at once (a preset), saved together. */
  const setMany = (p: Partial<Settings>) => {
    setSt((cur) => {
      const next = { ...cur, ...p };
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => save(next), 0);
      return next;
    });
  };

  return { st, set, setMany, toast, say };
}

export function ToastView({ toast }: { toast: Toast | null }) {
  if (!toast) return null;
  return <div className={`toast ${toast.kind}`}><Px id={toast.kind === "ok" ? "check" : "bell"} size={16} /> {toast.text}</div>;
}

export function Row({ title, desc, children, wide }: { title: ReactNode; desc?: ReactNode; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={`srow${wide ? " wide" : ""}`}>
      <div className="lbl">
        <div className="t">{title}</div>
        {desc && <div className="d">{desc}</div>}
      </div>
      {children && <div className="ctl">{children}</div>}
    </div>
  );
}

export function Switch({ on, set, disabled }: { on: boolean; set: (v: boolean) => void; disabled?: boolean }) {
  return <button role="switch" aria-checked={on} disabled={disabled} className={`switch${on ? " on" : ""}`} onClick={() => set(!on)}><i /></button>;
}

export function Slider({ value, min, max, step, set, fmt }: { value: number; min: number; max: number; step: number; set: (v: number) => void; fmt: (v: number) => string }) {
  return (
    <span className="slider">
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} style={{ ["--p" as string]: `${((value - min) / (max - min)) * 100}%` }} />
      <output>{fmt(value)}</output>
    </span>
  );
}

export function Minutes({ value, options, set, every = true }: { value: number; options: number[]; set: (v: number) => void; every?: boolean }) {
  return (
    <select value={value} onChange={(e) => set(Number(e.target.value))}>
      {options.map((m) => (
        <option key={m} value={m}>{m ? (every ? `Every ${m} min` : `${m} min`) : "Off"}</option>
      ))}
    </select>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="scard">
      {title && <h3>{title}</h3>}
      {children}
    </section>
  );
}

export function Avatar({ pose, className = "me" }: { pose?: Partial<Pose>; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(pose ?? {});
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, 24, 24);
    paint(g, bird({ ...restPose(), ...pose }), 0, 0);
  }, [key]);
  return <canvas ref={ref} width={24} height={24} className={className} />;
}
