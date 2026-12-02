/** Shared bits for the toolbox's beta kit: files in and out, pictures, copy buttons. */
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { call, inTauri } from "../shared";

export const pick = (kind: "file" | "files" | "folder", exts: string[] = []) => (inTauri ? call<string[]>("kit_pick", { kind, exts }) : Promise.resolve([]));

export async function readBytes(path: string): Promise<Uint8Array> {
  const b = await invoke<ArrayBuffer>("kit_read", { path });
  return new Uint8Array(b);
}

const h = (v: string) => encodeURIComponent(v);
/** Writes into `dir` without overwriting anything; returns the path used. */
export const writeTo = (dir: string, name: string, bytes: Uint8Array) => invoke<string>("kit_write", bytes, { headers: { dir: h(dir), name: h(name) } });
/** Save dialog; "" when cancelled. */
export const saveAs = (name: string, bytes: Uint8Array) => invoke<string>("kit_save", bytes, { headers: { name: h(name) } });
export const reveal = (path: string) => call("kit_reveal", { path });
export const copy = (text: string) => call("clip_copy", { text });

export const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, "");
export const baseOf = (p: string) => p.replace(/^.*[\\/]/, "");
export const extOf = (p: string) => (/\.([^.\\/]+)$/.exec(p)?.[1] ?? "").toLowerCase();
export const stemOf = (p: string) => baseOf(p).replace(/\.[^.]+$/, "");
export const enc = (s: string) => new TextEncoder().encode(s);

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

export const IMG_EXTS = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "heic", "heif", "tif", "tiff", "ico"];
const NEEDS_WINDOWS = new Set(["heic", "heif", "tif", "tiff"]);

/** Any picture as an ImageBitmap, turned the right way up. */
export async function loadImage(path: string): Promise<ImageBitmap> {
  const ext = extOf(path);
  const bytes = NEEDS_WINDOWS.has(ext) ? new Uint8Array(await invoke<ArrayBuffer>("kit_decode", { path })) : await readBytes(path);
  return createImageBitmap(new Blob([bytes as BlobPart]), { imageOrientation: "from-image" } as ImageBitmapOptions);
}

export function canvasOf(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export async function canvasBytes(c: HTMLCanvasElement, type = "image/png", q?: number): Promise<Uint8Array> {
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));
  if (!b) throw new Error("couldn't encode the picture");
  return new Uint8Array(await b.arrayBuffer());
}

export async function copyImage(c: HTMLCanvasElement) {
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (b) await navigator.clipboard.write([new ClipboardItem({ "image/png": b })]);
}

/** A picture from the clipboard (Ctrl+V), if there is one. */
export async function pastedImage(e: React.ClipboardEvent | ClipboardEvent): Promise<ImageBitmap | null> {
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
  return f ? createImageBitmap(f) : null;
}

export function CopyBtn({ text, label = "Copy" }: { text: string | (() => string); label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn"
      onClick={() => {
        copy(typeof text === "function" ? text() : text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

/** "Pick files" area that shows what's picked. */
export function Picker({ label, kind = "files", exts = [], onPick, hint }: { label: string; kind?: "file" | "files" | "folder"; exts?: string[]; onPick: (paths: string[]) => void; hint?: string }) {
  return (
    <div className="kit-drop" onClick={() => pick(kind, exts).then((p) => p.length && onPick(p))}>
      <b>{label}</b>
      {hint && <div className="small">{hint}</div>}
    </div>
  );
}

/** A status line for long jobs and their results. */
export function useStatus() {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setMsg("Working…");
    try {
      setMsg((await f()) || "Done");
    } catch (e) {
      setMsg(`Couldn't do it: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const view = msg ? <p className="small muted" style={{ userSelect: "text" }}>{msg}</p> : null;
  return { busy, run, view, setMsg };
}

export function Seg<T extends string>({ value, set, opts }: { value: T; set: (v: T) => void; opts: readonly (readonly [T, string])[] }) {
  return (
    <div className="chips">
      {opts.map(([v, l]) => (
        <button key={v} className={`chip ${value === v ? "on" : ""}`} onClick={() => set(v)}>{l}</button>
      ))}
    </div>
  );
}

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
