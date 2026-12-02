/**
 * Image Studio: frame a snip (gradient, padding, rounded corners, shadow)
 * and/or cut its background out. Pure canvas work, no model: the cut-out
 * flood-fills from the picture's edges, so it suits diagrams, logos and
 * signatures on a plain background rather than busy photos.
 */
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { call, inTauri, useStore } from "./shared";
import { Px } from "../shared/Px";

export const GRADIENTS: [string, string, string][] = [
  ["Kiwi", "#a8e063", "#56ab2f"],
  ["Sky", "#89f7fe", "#66a6ff"],
  ["Peach", "#ffd3a5", "#fd6585"],
  ["Lilac", "#e0c3fc", "#8ec5fc"],
  ["Night", "#434343", "#000000"],
  ["Paper", "#fdfbfb", "#ebedee"],
];

type Look = { frame: boolean; bg: number; pad: number; radius: number; shadow: number; cut: boolean; tol: number; feather: number };
const LOOK: Look = { frame: true, bg: 0, pad: 8, radius: 14, shadow: 40, cut: false, tol: 18, feather: 1 };

/** A picture handed over by the vault or the snip bar. */
export type Incoming = { url: string; cut?: boolean; name?: string };

const load = (url: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = no;
    i.src = url;
  });

/** Makes the plain background around the subject transparent. */
function cutOut(img: HTMLImageElement, tol: number, feather: number) {
  const { naturalWidth: w, naturalHeight: h } = img;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, w, h);
  const px = data.data;
  // The background colour: the average of the four corners.
  const corners = [0, w - 1, (h - 1) * w, h * w - 1];
  const bg = [0, 1, 2].map((k) => corners.reduce((a, i) => a + px[i * 4 + k], 0) / 4);
  const limit = (tol / 100) * 442; // 442 ≈ the longest RGB distance
  const near = (i: number) => {
    const r = px[i * 4] - bg[0], gg = px[i * 4 + 1] - bg[1], b = px[i * 4 + 2] - bg[2];
    return px[i * 4 + 3] < 16 || r * r + gg * gg + b * b <= limit * limit;
  };
  // Flood from every edge pixel that looks like background.
  const gone = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  const seed = (i: number) => {
    if (!gone[i] && near(i)) {
      gone[i] = 1;
      stack[top++] = i;
    }
  };
  for (let x = 0; x < w; x++) seed(x), seed((h - 1) * w + x);
  for (let y = 0; y < h; y++) seed(y * w), seed(y * w + w - 1);
  while (top) {
    const i = stack[--top], x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < w * (h - 1)) seed(i + w);
  }
  // Soft edge: blur the mask and fade the subject's rim by it.
  const mask = feather ? blur(gone, w, h, feather) : null;
  for (let i = 0; i < w * h; i++) {
    if (gone[i]) px[i * 4 + 3] = 0;
    else if (mask) px[i * 4 + 3] = Math.round(px[i * 4 + 3] * (1 - mask[i]));
  }
  g.putImageData(data, 0, 0);
  return c;
}

/** Box blur of a 0/1 mask, radius r, as 0..1. */
function blur(m: Uint8Array, w: number, h: number, r: number) {
  const a = new Float32Array(w * h), b = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += m[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      a[y * w + x] = s / n;
      s += m[y * w + Math.min(w - 1, x + r + 1)] - m[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += a[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      b[y * w + x] = s / n;
      s += a[Math.min(h - 1, y + r + 1) * w + x] - a[Math.max(0, y - r) * w + x];
    }
  }
  return b;
}

function rounded(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

/** The finished picture as a PNG data URL. */
function render(img: HTMLImageElement, look: Look) {
  const pic: CanvasImageSource = look.cut ? cutOut(img, look.tol, look.feather) : img;
  const { naturalWidth: w, naturalHeight: h } = img;
  const scale = Math.max(w, h) / 800; // sliders feel the same on small and big snips
  const pad = look.frame ? Math.round((look.pad / 100) * Math.max(w, h)) : 0;
  const r = look.radius * scale;
  const c = document.createElement("canvas");
  c.width = w + pad * 2;
  c.height = h + pad * 2;
  const g = c.getContext("2d")!;
  if (look.frame) {
    const [, a, b] = GRADIENTS[look.bg];
    const grad = g.createLinearGradient(0, 0, c.width, c.height);
    grad.addColorStop(0, a);
    grad.addColorStop(1, b);
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);
    if (look.shadow && !look.cut) {
      g.save();
      g.shadowColor = `rgba(0,0,0,${0.15 + look.shadow / 250})`;
      g.shadowBlur = look.shadow * scale;
      g.shadowOffsetY = look.shadow * scale * 0.35;
      rounded(g, pad, pad, w, h, r);
      g.fillStyle = "#fff";
      g.fill();
      g.restore();
    }
    if (look.shadow && look.cut) {
      // Shadow the subject's own outline instead of a box.
      g.shadowColor = `rgba(0,0,0,${0.15 + look.shadow / 250})`;
      g.shadowBlur = look.shadow * scale * 0.6;
      g.shadowOffsetY = look.shadow * scale * 0.2;
    }
  }
  g.save();
  if (look.frame && !look.cut && r > 0) {
    rounded(g, pad, pad, w, h, r);
    g.clip();
  }
  g.drawImage(pic, pad, pad);
  g.restore();
  return c.toDataURL("image/png");
}

export function Studio({ incoming }: { incoming: Incoming | null }) {
  const [src, setSrc] = useState<Incoming | null>(incoming);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [saved, setLook] = useStore<Look>("studio", LOOK);
  const look = { ...LOOK, ...saved }; // older saves may miss newer fields
  const [out, setOut] = useState("");
  const [msg, setMsg] = useState("");
  const file = useRef<HTMLInputElement>(null);

  // Snips sent from the snip bar's Edit button.
  useEffect(() => {
    if (!inTauri) return;
    const take = () => call<string | null>("studio_take").then((url) => url && setSrc({ url }));
    take();
    let off: (() => void) | undefined;
    listen("studio://incoming", take).then((u) => (off = u));
    return () => off?.();
  }, []);
  useEffect(() => {
    if (incoming) {
      setSrc(incoming);
      if (incoming.cut != null) setLook((l) => ({ ...l, cut: !!incoming.cut, frame: !incoming.cut }));
    }
  }, [incoming]);

  // Ctrl+V a picture straight in.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (f) openFile(f);
    };
    addEventListener("paste", paste);
    return () => removeEventListener("paste", paste);
  }, []);

  useEffect(() => {
    if (src) load(src.url).then(setImg, () => setMsg("That picture didn't load."));
  }, [src]);

  // Re-render after the sliders settle for a frame.
  useEffect(() => {
    if (!img) return;
    const t = requestAnimationFrame(() => setOut(render(img, look)));
    return () => cancelAnimationFrame(t);
  }, [img, look]);

  const openFile = (f: File) => {
    const r = new FileReader();
    r.onload = () => setSrc({ url: String(r.result), name: f.name.replace(/\.[^.]+$/, "") });
    r.readAsDataURL(f);
  };
  const set = (p: Partial<Look>) => setLook((l) => ({ ...l, ...p }));
  const done = (p: Promise<unknown>, ok: string) => p.then(() => setMsg(ok), (e) => setMsg(String(e)));
  const name = src?.name ?? `kiwi ${new Date().toISOString().slice(0, 10)}`;

  const copy = async () => {
    const blob = await (await fetch(out)).blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  };

  if (!src) {
    return (
      <div className="empty">
        <b>Studio</b>
        Snip something and press Edit, open a vault snip, paste a picture (Ctrl+V), or
        <div className="sp" />
        <button className="btn pri" onClick={() => file.current?.click()}>Open a picture…</button>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0])} />
      </div>
    );
  }

  return (
    <>
      <div className="studio-view">{out ? <img src={out} alt="" /> : <div className="ph" />}</div>
      <div className="sp" />
      <div className="row wrap">
        <button className="btn pri" onClick={() => done(copy(), "Copied")}>Copy</button>
        <button className="btn" onClick={() => done(call("studio_vault", { png: out, tags: ["studio"] }), "Saved to the vault")}>Vault</button>
        <button className="btn" onClick={() => done(call("studio_pin", { png: out }), "Pinned")}>Pin</button>
        <button className="btn" onClick={() => done(call<boolean>("studio_save", { png: out, name }).then((ok) => ok || Promise.reject("")), "Saved")}>Save as…</button>
        <span className="grow small muted">{msg}</span>
        <button className="btn ghost" title="Another picture" onClick={() => file.current?.click()}><Px id="folder" size={18} /></button>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0])} />
      </div>

      <h4>
        <label className="row"><input type="checkbox" checked={look.frame} onChange={(e) => set({ frame: e.target.checked })} /> Frame</label>
      </h4>
      {look.frame && (
        <>
          <div className="chips">
            {GRADIENTS.map(([n, a, b], i) => (
              <button key={n} title={n} className={`swatch ${look.bg === i ? "on" : ""}`} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} onClick={() => set({ bg: i })} />
            ))}
          </div>
          <Slider label="Padding" value={look.pad} max={25} on={(pad) => set({ pad })} />
          <Slider label="Corners" value={look.radius} max={60} on={(radius) => set({ radius })} />
          <Slider label="Shadow" value={look.shadow} max={100} on={(shadow) => set({ shadow })} />
        </>
      )}

      <h4>
        <label className="row"><input type="checkbox" checked={look.cut} onChange={(e) => set({ cut: e.target.checked })} /> Remove background</label>
      </h4>
      {look.cut && (
        <>
          <Slider label="Tolerance" value={look.tol} max={60} on={(tol) => set({ tol })} />
          <Slider label="Soft edge" value={look.feather} max={6} on={(feather) => set({ feather })} />
          <p className="ref">Best on diagrams, logos and signatures on a plain background: it clears whatever touches the edges and matches the corner colour.</p>
        </>
      )}
    </>
  );
}

function Slider({ label, value, max, on }: { label: string; value: number; max: number; on: (v: number) => void }) {
  return (
    <label className="stepper">
      <span>{label}</span>
      <input type="range" min={0} max={max} value={value} onChange={(e) => on(+e.target.value)} />
    </label>
  );
}
