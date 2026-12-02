/** Visual, design and screen tools. Everything runs on a canvas on this laptop. */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { call } from "../shared";
import { baseOf, canvasBytes, canvasOf, clamp, copy, copyImage, CopyBtn, dirOf, enc, extOf, fmtBytes, IMG_EXTS, loadImage, pastedImage, Picker, readBytes, saveAs, Seg, stemOf, useStatus, writeTo } from "./util";

type Fmt = "same" | "jpg" | "png" | "webp" | "ico";
const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** ICO file holding PNG images (Windows Vista+ and every browser read these). */
async function icoOf(src: CanvasImageSource & { width: number; height: number }, sizes: number[]) {
  const pngs: Uint8Array[] = [];
  for (const s of sizes) pngs.push(await canvasBytes(drawSquare(src, s)));
  const head = new Uint8Array(6 + 16 * sizes.length);
  const dv = new DataView(head.buffer);
  dv.setUint16(2, 1, true);
  dv.setUint16(4, sizes.length, true);
  let off = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    head[e] = s >= 256 ? 0 : s;
    head[e + 1] = s >= 256 ? 0 : s;
    dv.setUint16(e + 4, 1, true);
    dv.setUint16(e + 6, 32, true);
    dv.setUint32(e + 8, pngs[i].length, true);
    dv.setUint32(e + 12, off, true);
    off += pngs[i].length;
  });
  const out = new Uint8Array(off);
  out.set(head);
  let o = head.length;
  for (const p of pngs) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Centre-cropped square at `s` px, smoothed. */
function drawSquare(src: CanvasImageSource & { width: number; height: number }, s: number) {
  const c = canvasOf(s, s);
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  const m = Math.min(src.width, src.height);
  g.drawImage(src, (src.width - m) / 2, (src.height - m) / 2, m, m, 0, 0, s, s);
  return c;
}

/** Halves the picture step by step for a sharp, unblurry shrink. */
function scaled(img: ImageBitmap | HTMLCanvasElement, w: number, h: number) {
  let cur: HTMLCanvasElement | ImageBitmap = img;
  let cw = img.width, ch = img.height;
  while (cw / 2 > w && ch / 2 > h) {
    cw = Math.round(cw / 2);
    ch = Math.round(ch / 2);
    const c = canvasOf(cw, ch);
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(cur, 0, 0, cw, ch);
    cur = c;
  }
  const c = canvasOf(w, h);
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(cur, 0, 0, w, h);
  return c;
}

// ================================================================ 9. Batch resize / convert

export function Resizer() {
  const [mode, setMode] = useState<"max" | "pct" | "none">("max");
  const [max, setMax] = useState(1920);
  const [pct, setPct] = useState(50);
  const [fmt, setFmt] = useState<Fmt>("same");
  const [q, setQ] = useState(0.85);
  const [kb, setKb] = useState(0);
  const st = useStatus();
  const go = (paths: string[]) =>
    st.run(async () => {
      const lines: string[] = [];
      let i = 0;
      for (const p of paths) {
        st.setMsg(`Working… ${++i} of ${paths.length}`);
        try {
          const img = await loadImage(p);
          let w = img.width, h = img.height;
          if (mode === "max" && Math.max(w, h) > max) {
            const k = max / Math.max(w, h);
            w = Math.round(w * k);
            h = Math.round(h * k);
          } else if (mode === "pct") {
            w = Math.max(1, Math.round((w * pct) / 100));
            h = Math.max(1, Math.round((h * pct) / 100));
          }
          const c = scaled(img, w, h);
          const src = extOf(p);
          const f = fmt === "same" ? (MIME[src] ? src.replace("jpeg", "jpg") : "png") : fmt;
          let bytes: Uint8Array;
          if (f === "ico") bytes = await icoOf(c, [16, 32, 48, 64, 128, 256].filter((s) => s <= Math.max(w, h) * 2));
          else if (kb > 0 && f !== "png") {
            // Smallest loss of quality that still fits under the target size.
            let lo = 0.05, hi = 0.98;
            bytes = await canvasBytes(c, MIME[f], hi);
            if (bytes.length > kb * 1024) {
              for (let k = 0; k < 7; k++) {
                const mid = (lo + hi) / 2;
                const b = await canvasBytes(c, MIME[f], mid);
                if (b.length > kb * 1024) hi = mid;
                else {
                  lo = mid;
                  bytes = b;
                }
              }
              if (bytes.length > kb * 1024) bytes = await canvasBytes(c, MIME[f], lo);
            }
          } else bytes = await canvasBytes(c, MIME[f] ?? "image/png", q);
          const out = await writeTo(dirOf(p), `${stemOf(p)}-${w}x${h}.${f}`, bytes);
          lines.push(`${baseOf(out)} · ${fmtBytes(bytes.length)}`);
        } catch (e) {
          lines.push(`${baseOf(p)}: ${(e as Error).message}`);
        }
      }
      return lines.join("\n");
    });
  return (
    <>
      <div className="row wrap">
        <Seg value={mode} set={setMode} opts={[["max", "Longest side"], ["pct", "Percent"], ["none", "Keep size"]]} />
        {mode === "max" && <label className="small"><input type="number" style={{ width: 70 }} value={max} onChange={(e) => setMax(+e.target.value)} /> px</label>}
        {mode === "pct" && <label className="small"><input type="number" style={{ width: 60 }} value={pct} onChange={(e) => setPct(+e.target.value)} /> %</label>}
      </div>
      <div className="row wrap">
        <Seg value={fmt} set={setFmt} opts={[["same", "Same type"], ["jpg", "JPG"], ["png", "PNG"], ["webp", "WebP"], ["ico", "ICO"]]} />
      </div>
      <div className="row wrap">
        <label className="small">Quality <input type="range" min={0.3} max={1} step={0.01} value={q} onChange={(e) => setQ(+e.target.value)} /> {Math.round(q * 100)}</label>
        <label className="small">or under <input type="number" style={{ width: 60 }} value={kb || ""} placeholder="—" onChange={(e) => setKb(+e.target.value)} /> KB</label>
      </div>
      <p className="small muted">Copies are saved beside the originals (name-WxH). HEIC needs Windows' HEIF extension.</p>
      <Picker label="Pick pictures" exts={IMG_EXTS} onPick={go} />
      {st.view && <div style={{ whiteSpace: "pre-wrap" }}>{st.view}</div>}
    </>
  );
}

// ================================================================ 10. Palette extractor

const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

/** Median cut on a small copy of the picture. */
function medianCut(px: Uint8ClampedArray, k: number): { c: [number, number, number]; n: number }[] {
  const pts: [number, number, number][] = [];
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) pts.push([px[i], px[i + 1], px[i + 2]]);
  let boxes = [pts];
  while (boxes.length < k) {
    let bi = -1, best = -1, ch = 0;
    boxes.forEach((b, i) => {
      if (b.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let lo = 255, hi = 0;
        for (const p of b) (lo = Math.min(lo, p[c])), (hi = Math.max(hi, p[c]));
        if ((hi - lo) * Math.sqrt(b.length) > best) (best = (hi - lo) * Math.sqrt(b.length)), (bi = i), (ch = c);
      }
    });
    if (bi < 0) break;
    const b = boxes[bi].sort((x, y) => x[ch] - y[ch]);
    const m = b.length >> 1;
    boxes = [...boxes.slice(0, bi), b.slice(0, m), b.slice(m), ...boxes.slice(bi + 1)];
  }
  return boxes
    .filter((b) => b.length)
    .map((b) => ({ c: [0, 1, 2].map((c) => b.reduce((s, p) => s + p[c], 0) / b.length) as [number, number, number], n: b.length }))
    .sort((a, b) => b.n - a.n);
}

export function Palette() {
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [k, setK] = useState(6);
  const view = useRef<HTMLCanvasElement>(null);
  const cols = useMemo(() => {
    if (!img) return [];
    const s = Math.min(1, 120 / Math.max(img.width, img.height));
    const c = scaled(img, Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s)));
    return medianCut(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data, k);
  }, [img, k]);
  useEffect(() => {
    if (!img || !view.current) return;
    const s = Math.min(1, 520 / img.width);
    view.current.width = img.width * s;
    view.current.height = img.height * s;
    view.current.getContext("2d")!.drawImage(img, 0, 0, view.current.width, view.current.height);
  }, [img]);
  const total = cols.reduce((s, c) => s + c.n, 0);
  const hexes = cols.map((c) => hex(...c.c));
  return (
    <div onPaste={async (e) => { const i = await pastedImage(e); if (i) setImg(i); }} tabIndex={0}>
      <Picker label="Pick a picture (or paste one with Ctrl+V)" kind="file" exts={IMG_EXTS} onPick={async (p) => setImg(await loadImage(p[0]))} />
      {img && (
        <>
          <div className="row">
            <label className="small grow">Colours <input type="range" min={2} max={12} value={k} onChange={(e) => setK(+e.target.value)} /> {k}</label>
            <CopyBtn label="Copy as CSS" text={() => `:root {\n${hexes.map((h, i) => `  --c${i + 1}: ${h};`).join("\n")}\n}`} />
            <CopyBtn label="Copy hex" text={() => hexes.join(" ")} />
          </div>
          <div style={{ display: "flex", height: 64, borderRadius: 8, overflow: "hidden", border: "2px solid var(--ink)" }}>
            {cols.map((c, i) => (
              <button key={i} title={`${hexes[i]} · ${Math.round((c.n / total) * 100)}% · click to copy`} onClick={() => copy(hexes[i])}
                style={{ flex: c.n, background: hexes[i], border: 0, color: luminance(c.c) > 0.4 ? "#000" : "#fff", font: "600 11px ui-monospace, monospace" }}>{hexes[i]}</button>
            ))}
          </div>
          <div className="sp" />
          <canvas ref={view} className="kit-canvas" />
        </>
      )}
    </div>
  );
}

// ================================================================ 11. Contrast and colour blindness

function luminance([r, g, b]: number[]) {
  const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const rgbOf = (h: string) => {
  const s = h.replace("#", "");
  const f = s.length === 3 ? s.split("").map((c) => c + c).join("") : s.padEnd(6, "0");
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0);
};
// Machado et al. (2009) at full strength, applied in linear light.
const CVD: Record<string, number[]> = {
  protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritan: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
  achro: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
};
const toLin = new Float32Array(256).map((_, v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const toSrgb = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
function simulate(px: Uint8ClampedArray, m: number[]) {
  for (let i = 0; i < px.length; i += 4) {
    const r = toLin[px[i]], g = toLin[px[i + 1]], b = toLin[px[i + 2]];
    px[i] = toSrgb(clamp(m[0] * r + m[1] * g + m[2] * b, 0, 1));
    px[i + 1] = toSrgb(clamp(m[3] * r + m[4] * g + m[5] * b, 0, 1));
    px[i + 2] = toSrgb(clamp(m[6] * r + m[7] * g + m[8] * b, 0, 1));
  }
}
const simHex = (h: string, m: number[]) => {
  const p = new Uint8ClampedArray([...rgbOf(h), 255]);
  simulate(p, m);
  return hex(p[0], p[1], p[2]);
};

export function Contrast() {
  const [fg, setFg] = useState("#2b2140");
  const [bg, setBg] = useState("#fff7e8");
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [cvd, setCvd] = useState<"none" | "protan" | "deutan" | "tritan" | "achro">("deutan");
  const view = useRef<HTMLCanvasElement>(null);
  const L1 = luminance(rgbOf(fg)), L2 = luminance(rgbOf(bg));
  const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  const pass = (n: number) => (ratio >= n ? "Pass" : "Fail");
  useEffect(() => {
    if (!img || !view.current) return;
    const s = Math.min(1, 560 / img.width);
    const c = view.current;
    c.width = img.width * s;
    c.height = img.height * s;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, c.width, c.height);
    if (cvd !== "none") {
      const d = g.getImageData(0, 0, c.width, c.height);
      simulate(d.data, CVD[cvd]);
      g.putImageData(d, 0, 0);
    }
  }, [img, cvd]);
  const NAMES = [["none", "Normal"], ["protan", "Protan (red)"], ["deutan", "Deutan (green)"], ["tritan", "Tritan (blue)"], ["achro", "No colour"]] as const;
  return (
    <div onPaste={async (e) => { const i = await pastedImage(e); if (i) setImg(i); }} tabIndex={0}>
      <div className="row wrap">
        <label className="small">Text <input type="color" value={fg} onChange={(e) => setFg(e.target.value)} /> <input style={{ width: 80 }} value={fg} onChange={(e) => setFg(e.target.value)} /></label>
        <label className="small">Background <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} /> <input style={{ width: 80 }} value={bg} onChange={(e) => setBg(e.target.value)} /></label>
        <button className="btn ghost" onClick={() => { setFg(bg); setBg(fg); }}>Swap</button>
      </div>
      <div className="kit-big">{ratio.toFixed(2)} : 1</div>
      <table className="kit-table">
        <tbody>
          <tr><td>Body text AA (4.5)</td><td><b>{pass(4.5)}</b></td><td>AAA (7)</td><td><b>{pass(7)}</b></td></tr>
          <tr><td>Large text AA (3)</td><td><b>{pass(3)}</b></td><td>AAA (4.5)</td><td><b>{pass(4.5)}</b></td></tr>
          <tr><td>Icons and borders (3)</td><td><b>{pass(3)}</b></td><td /><td /></tr>
        </tbody>
      </table>
      <div className="sp" />
      <div className="row wrap">
        {NAMES.map(([k, n]) => {
          const f = k === "none" ? fg : simHex(fg, CVD[k]), b = k === "none" ? bg : simHex(bg, CVD[k]);
          return (
            <div key={k} style={{ background: b, color: f, padding: "8px 10px", borderRadius: 6, border: "2px solid var(--line)", flex: "1 1 110px" }}>
              <b>Aa</b> <span className="small">{n}</span>
            </div>
          );
        })}
      </div>
      <div className="sp" />
      <h3>See a picture as others do</h3>
      <Picker label="Pick a screenshot or slide (or paste)" kind="file" exts={IMG_EXTS} onPick={async (p) => setImg(await loadImage(p[0]))} />
      {img && (
        <>
          <Seg value={cvd} set={setCvd} opts={NAMES} />
          <canvas ref={view} className="kit-canvas" />
        </>
      )}
    </div>
  );
}

// ================================================================ 12. Grid slicer and stitcher

export function Slicer() {
  const [mode, setMode] = useState<"slice" | "join">("slice");
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [gap, setGap] = useState(0);
  const [bgc, setBgc] = useState("#ffffff");
  const [img, setImg] = useState<{ bmp: ImageBitmap; path: string } | null>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const st = useStatus();
  useEffect(() => {
    const c = view.current;
    if (!img || !c) return;
    const s = Math.min(1, 520 / img.bmp.width);
    c.width = img.bmp.width * s;
    c.height = img.bmp.height * s;
    const g = c.getContext("2d")!;
    g.drawImage(img.bmp, 0, 0, c.width, c.height);
    g.strokeStyle = "#ff5a4e";
    g.lineWidth = 2;
    for (let i = 1; i < cols; i++) g.strokeRect((c.width * i) / cols, -2, 0, c.height + 4);
    for (let i = 1; i < rows; i++) g.strokeRect(-2, (c.height * i) / rows, c.width + 4, 0);
  }, [img, rows, cols]);
  const slice = () =>
    st.run(async () => {
      const { bmp, path } = img!;
      const w = bmp.width / cols, h = bmp.height / rows;
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const cv = canvasOf(w, h);
          cv.getContext("2d")!.drawImage(bmp, c * w, r * h, w, h, 0, 0, cv.width, cv.height);
          await writeTo(dirOf(path), `${stemOf(path)}-${r + 1}-${c + 1}.png`, await canvasBytes(cv));
        }
      return `Saved ${rows * cols} pieces beside ${baseOf(path)}.`;
    });
  const join = (paths: string[]) =>
    st.run(async () => {
      const imgs = await Promise.all(paths.map(loadImage));
      const n = imgs.length, c = Math.min(cols, n), r = Math.ceil(n / c);
      const cw = Math.max(...imgs.map((i) => i.width)), ch = Math.max(...imgs.map((i) => i.height));
      const cv = canvasOf(c * cw + (c + 1) * gap, r * ch + (r + 1) * gap);
      const g = cv.getContext("2d")!;
      g.fillStyle = bgc;
      g.fillRect(0, 0, cv.width, cv.height);
      imgs.forEach((im, i) => {
        const x = gap + (i % c) * (cw + gap), y = gap + Math.floor(i / c) * (ch + gap);
        const k = Math.min(cw / im.width, ch / im.height);
        g.drawImage(im, x + (cw - im.width * k) / 2, y + (ch - im.height * k) / 2, im.width * k, im.height * k);
      });
      const out = await writeTo(dirOf(paths[0]), `grid-${n}.png`, await canvasBytes(cv));
      return `Saved ${baseOf(out)} (${cv.width}×${cv.height}).`;
    });
  return (
    <>
      <Seg value={mode} set={setMode} opts={[["slice", "Cut into a grid"], ["join", "Join into a grid"]]} />
      <div className="row wrap">
        {mode === "slice" && <label className="small">Rows <input type="number" min={1} max={20} style={{ width: 50 }} value={rows} onChange={(e) => setRows(clamp(+e.target.value, 1, 20))} /></label>}
        <label className="small">Columns <input type="number" min={1} max={20} style={{ width: 50 }} value={cols} onChange={(e) => setCols(clamp(+e.target.value, 1, 20))} /></label>
        {mode === "join" && <><label className="small">Gap <input type="number" min={0} style={{ width: 50 }} value={gap} onChange={(e) => setGap(+e.target.value)} /></label><input type="color" value={bgc} onChange={(e) => setBgc(e.target.value)} /></>}
      </div>
      {mode === "slice" ? (
        <>
          <Picker label={img ? baseOf(img.path) : "Pick a picture"} kind="file" exts={IMG_EXTS} onPick={async (p) => setImg({ bmp: await loadImage(p[0]), path: p[0] })} />
          {img && <><button className="btn pri" disabled={st.busy} onClick={slice}>Save {rows * cols} pieces</button><canvas ref={view} className="kit-canvas" /></>}
        </>
      ) : <Picker label="Pick the pictures, in order" exts={IMG_EXTS} onPick={join} />}
      {st.view}
    </>
  );
}

// ================================================================ 13. Icon / favicon set

export function Icons() {
  const [src, setSrc] = useState<{ img: ImageBitmap | HTMLImageElement; path: string } | null>(null);
  const [pad, setPad] = useState(0);
  const [round, setRound] = useState(0);
  const [bgc, setBgc] = useState("");
  const st = useStatus();
  const base = useMemo(() => {
    if (!src) return null;
    const S = 1024;
    const c = canvasOf(S, S);
    const g = c.getContext("2d")!;
    if (bgc) {
      g.fillStyle = bgc;
      const r = (round / 100) * S;
      g.beginPath();
      g.roundRect(0, 0, S, S, r);
      g.fill();
      g.clip();
    }
    const inset = (pad / 100) * S;
    g.imageSmoothingQuality = "high";
    const m = Math.min(src.img.width, src.img.height);
    g.drawImage(src.img, (src.img.width - m) / 2, (src.img.height - m) / 2, m, m, inset, inset, S - inset * 2, S - inset * 2);
    return c;
  }, [src, pad, round, bgc]);
  const load = async (p: string) => {
    if (extOf(p) === "svg") {
      const url = URL.createObjectURL(new Blob([(await readBytes(p)) as BlobPart], { type: "image/svg+xml" }));
      const im = new Image(1024, 1024);
      im.src = url;
      await im.decode();
      setSrc({ img: im, path: p });
    } else setSrc({ img: await loadImage(p), path: p });
  };
  const make = () =>
    st.run(async () => {
      const dir = dirOf(src!.path);
      await writeTo(dir, "favicon.ico", await icoOf(base!, [16, 32, 48, 256]));
      for (const s of [16, 32, 48, 64, 128, 192, 256, 512]) await writeTo(dir, `icon-${s}.png`, await canvasBytes(scaled(base!, s, s)));
      await writeTo(dir, "apple-touch-icon.png", await canvasBytes(scaled(base!, 180, 180)));
      return `Saved favicon.ico, icon-16…512.png and apple-touch-icon.png in ${dir}`;
    });
  const html = `<link rel="icon" href="/favicon.ico" sizes="any">\n<link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">`;
  return (
    <>
      <Picker label={src ? baseOf(src.path) : "Pick a square-ish picture or SVG"} kind="file" exts={[...IMG_EXTS, "svg"]} onPick={(p) => load(p[0])} />
      {base && (
        <>
          <div className="row wrap">
            <label className="small">Padding <input type="range" min={0} max={30} value={pad} onChange={(e) => setPad(+e.target.value)} /></label>
            <label className="small"><input type="checkbox" checked={!!bgc} onChange={(e) => setBgc(e.target.checked ? "#ffffff" : "")} /> background</label>
            {bgc && <><input type="color" value={bgc} onChange={(e) => setBgc(e.target.value)} /><label className="small">Round <input type="range" min={0} max={50} value={round} onChange={(e) => setRound(+e.target.value)} /></label></>}
          </div>
          <div className="row" style={{ alignItems: "end" }}>
            {[16, 32, 48, 96, 180].map((s) => <img key={s} src={scaled(base, s, s).toDataURL()} width={Math.min(s, 96)} height={Math.min(s, 96)} style={{ imageRendering: s < 64 ? "pixelated" : "auto" }} title={`${s}px`} alt="" />)}
          </div>
          <div className="row">
            <button className="btn pri" disabled={st.busy} onClick={make}>Save the whole set</button>
            <CopyBtn label="Copy HTML" text={html} />
          </div>
          {st.view}
        </>
      )}
    </>
  );
}

// ================================================================ 14. Screen protractor and ratio scope

export function Protractor() {
  const [w, setW] = useState(1920);
  const [h, setH] = useState(1080);
  const [nw, setNw] = useState(1280);
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(Math.round(w), Math.round(h)) || 1;
  return (
    <>
      <p className="small muted">Measure anything on screen: lines, angles, boxes and their ratios. Esc lets go of the mouse.</p>
      <div className="row wrap">
        <button className="btn pri" onClick={() => call("lens_open", { measure: "angle" })}>Angle</button>
        <button className="btn" onClick={() => call("lens_open", { measure: "ruler" })}>Ruler and ratio</button>
        <button className="btn" onClick={() => call("lens_open", { measure: "guide" })}>Guides</button>
      </div>
      <p className="small muted">Angle: click one end, the corner, then the other end. Two clicks show a line's length and tilt.</p>
      <h3>Ratio calculator</h3>
      <div className="row wrap">
        <input type="number" style={{ width: 80 }} value={w} onChange={(e) => setW(+e.target.value)} /> ×
        <input type="number" style={{ width: 80 }} value={h} onChange={(e) => setH(+e.target.value)} />
        <b>= {w / d}:{h / d}</b> <span className="muted small">({(w / h || 0).toFixed(3)})</span>
      </div>
      <div className="row wrap">
        <span className="small">Same shape at width</span>
        <input type="number" style={{ width: 80 }} value={nw} onChange={(e) => setNw(+e.target.value)} />
        <b>→ height {w ? Math.round((nw * h) / w) : 0}</b>
      </div>
    </>
  );
}

// ================================================================ 15. SVG optimizer and PNG export

function optimizeSvg(s: string, digits: number) {
  let o = s
    .replace(/<\?xml[^>]*>/g, "")
    .replace(/<!DOCTYPE[^>]*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, "")
    .replace(/<(sodipodi|inkscape):[^>]*?(\/>|>[\s\S]*?<\/\1:[^>]*>)/g, "")
    .replace(/\s(sodipodi|inkscape|sketch|serif|data-name)(:[\w-]+)?="[^"]*"/g, "")
    .replace(/\sxmlns:(sodipodi|inkscape|sketch|serif|dc|cc|rdf)="[^"]*"/g, "")
    .replace(/\sxml:space="preserve"/g, "")
    .replace(/\sid="[^"]*"/g, (m) => (/(url\(#|href="#)/.test(s) ? m : ""))
    .replace(/<g>\s*<\/g>/g, "")
    .replace(/>\s+</g, "><")
    .replace(/\s{2,}/g, " ")
    .trim();
  const re = new RegExp(`(-?\\d*\\.\\d{${digits + 1},})`, "g");
  o = o.replace(/\s(d|points|transform|viewBox|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|stroke-width)="([^"]*)"/g, (_, a, v) => ` ${a}="${v.replace(re, (n: string) => String(+(+n).toFixed(digits)))}"`);
  return o;
}

export function SvgTool() {
  const [src, setSrc] = useState("");
  const [digits, setDigits] = useState(2);
  const [scale, setScale] = useState(2);
  const [name, setName] = useState("drawing");
  const st = useStatus();
  const out = useMemo(() => (src.includes("<svg") ? optimizeSvg(src, digits) : ""), [src, digits]);
  const url = useMemo(() => (out ? URL.createObjectURL(new Blob([out], { type: "image/svg+xml" })) : ""), [out]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const png = async () => {
    const im = new Image();
    im.src = url;
    await im.decode();
    const vb = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(out);
    const w = im.naturalWidth || (vb ? +vb[1] : 300), h = im.naturalHeight || (vb ? +vb[2] : 150);
    const c = canvasOf(w * scale, h * scale);
    c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
    return c;
  };
  return (
    <>
      <div className="row">
        <span className="small muted grow">Paste SVG code or open a file</span>
        <button className="btn ghost" onClick={async () => { const { pick } = await import("./util"); const [p] = await pick("file", ["svg"]); if (p) { setSrc(new TextDecoder().decode(await readBytes(p))); setName(stemOf(p)); } }}>Open SVG</button>
      </div>
      <textarea className="kit-out" style={{ minHeight: 110 }} value={src} onChange={(e) => setSrc(e.target.value)} placeholder="<svg …>" />
      {out && (
        <>
          <div className="row wrap">
            <span className="small"><b>{fmtBytes(enc(src).length)}</b> → <b>{fmtBytes(enc(out).length)}</b> ({Math.round((1 - out.length / src.length) * 100)}% smaller)</span>
            <label className="small">Decimals <input type="number" min={0} max={5} style={{ width: 44 }} value={digits} onChange={(e) => setDigits(+e.target.value)} /></label>
          </div>
          <img src={url} alt="" className="kit-canvas" style={{ maxHeight: 220 }} />
          <div className="row wrap">
            <CopyBtn label="Copy SVG" text={out} />
            <button className="btn" onClick={() => saveAs(`${name}.min.svg`, enc(out))}>Save SVG</button>
            <label className="small">PNG at <input type="number" min={1} max={16} style={{ width: 44 }} value={scale} onChange={(e) => setScale(+e.target.value)} />×</label>
            <button className="btn" onClick={() => st.run(async () => { await copyImage(await png()); return "PNG copied."; })}>Copy PNG</button>
            <button className="btn" onClick={() => st.run(async () => { const p = await saveAs(`${name}.png`, await canvasBytes(await png())); return p ? `Saved ${p}` : "Cancelled"; })}>Save PNG</button>
          </div>
          {st.view}
        </>
      )}
    </>
  );
}

// ================================================================ 31. Whiteboard / document cleaner

/** Solves the 8 numbers of a perspective map from 4 point pairs. */
function homography(src: number[][], dst: number[][]) {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [...A.map((r, i) => r[8] / r[i]), 1];
}

function warp(img: ImageBitmap, quad: number[][], W: number, H: number) {
  const s = canvasOf(img.width, img.height);
  const sg = s.getContext("2d")!;
  sg.drawImage(img, 0, 0);
  const sp = sg.getImageData(0, 0, s.width, s.height).data;
  // Map output pixels back to the photo.
  const m = homography([[0, 0], [W, 0], [W, H], [0, H]], quad);
  const out = canvasOf(W, H);
  const og = out.getContext("2d")!;
  const d = og.createImageData(W, H);
  const sw = s.width, sh = s.height;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const z = m[6] * x + m[7] * y + 1;
      const u = (m[0] * x + m[1] * y + m[2]) / z, v = (m[3] * x + m[4] * y + m[5]) / z;
      const x0 = Math.floor(u), y0 = Math.floor(v);
      if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) continue;
      const fx = u - x0, fy = v - y0, o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = sp[(y0 * sw + x0) * 4 + c], b = sp[(y0 * sw + x0 + 1) * 4 + c], e = sp[((y0 + 1) * sw + x0) * 4 + c], f = sp[((y0 + 1) * sw + x0 + 1) * 4 + c];
        d.data[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy;
      }
      d.data[o + 3] = 255;
    }
  og.putImageData(d, 0, 0);
  return out;
}

/** Divides out the uneven light, then stretches the ink. */
function clean(c: HTMLCanvasElement, mode: "color" | "gray" | "bw", strength: number) {
  const g = c.getContext("2d")!;
  const W = c.width, H = c.height;
  // Background = a heavily blurred copy (shrink and grow back).
  const small = canvasOf(Math.max(4, W / 24), Math.max(4, H / 24));
  const smg = small.getContext("2d")!;
  smg.filter = "blur(3px)";
  smg.drawImage(c, 0, 0, small.width, small.height);
  const bgc = canvasOf(W, H);
  const bgg = bgc.getContext("2d")!;
  bgg.imageSmoothingQuality = "high";
  bgg.drawImage(small, 0, 0, W, H);
  const bg = bgg.getImageData(0, 0, W, H).data;
  const d = g.getImageData(0, 0, W, H);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    let r = Math.min(255, (p[i] / Math.max(1, bg[i])) * 255), gg = Math.min(255, (p[i + 1] / Math.max(1, bg[i + 1])) * 255), b = Math.min(255, (p[i + 2] / Math.max(1, bg[i + 2])) * 255);
    // Push near-white to white and darken the ink.
    const k = strength;
    const f = (v: number) => clamp(255 - (255 - v) * k, 0, 255);
    r = f(r);
    gg = f(gg);
    b = f(b);
    if (mode !== "color") {
      const l = 0.299 * r + 0.587 * gg + 0.114 * b;
      r = gg = b = mode === "bw" ? (l > 200 ? 255 : 0) : l;
    } else {
      // Keep marker colours vivid.
      const l = (r + gg + b) / 3;
      r = clamp(l + (r - l) * 1.4, 0, 255);
      gg = clamp(l + (gg - l) * 1.4, 0, 255);
      b = clamp(l + (b - l) * 1.4, 0, 255);
    }
    p[i] = r;
    p[i + 1] = gg;
    p[i + 2] = b;
  }
  g.putImageData(d, 0, 0);
}

export function Whiteboard() {
  const [img, setImg] = useState<{ bmp: ImageBitmap; path: string } | null>(null);
  const [quad, setQuad] = useState<number[][]>([]);
  const [mode, setMode] = useState<"color" | "gray" | "bw">("color");
  const [strength, setStrength] = useState(1.6);
  const [out, setOut] = useState<HTMLCanvasElement | null>(null);
  const pickRef = useRef<HTMLCanvasElement>(null);
  const outRef = useRef<HTMLDivElement>(null);
  const st = useStatus();
  const scale = img ? Math.min(1, 520 / img.bmp.width) : 1;
  useEffect(() => {
    const c = pickRef.current;
    if (!img || !c) return;
    c.width = img.bmp.width * scale;
    c.height = img.bmp.height * scale;
    const g = c.getContext("2d")!;
    g.drawImage(img.bmp, 0, 0, c.width, c.height);
    g.strokeStyle = "#ff5a4e";
    g.fillStyle = "#ff5a4e";
    g.lineWidth = 2;
    g.beginPath();
    quad.forEach(([x, y], i) => (i ? g.lineTo(x * scale, y * scale) : g.moveTo(x * scale, y * scale)));
    if (quad.length === 4) g.closePath();
    g.stroke();
    quad.forEach(([x, y]) => g.fillRect(x * scale - 4, y * scale - 4, 8, 8));
  }, [img, quad, scale]);
  useEffect(() => {
    if (out && outRef.current) {
      outRef.current.replaceChildren(out);
      out.className = "kit-canvas";
    }
  }, [out]);
  const run = () =>
    st.run(async () => {
      const { bmp } = img!;
      let c: HTMLCanvasElement;
      if (quad.length === 4) {
        // Order the corners: top-left, top-right, bottom-right, bottom-left.
        const cx = quad.reduce((s, p) => s + p[0], 0) / 4, cy = quad.reduce((s, p) => s + p[1], 0) / 4;
        const q = [...quad].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
        const tl = q.reduce((b, p, i) => (p[0] + p[1] < q[b][0] + q[b][1] ? i : b), 0);
        const ord = [0, 1, 2, 3].map((k) => q[(tl + k) % 4]);
        const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
        let W = Math.max(dist(ord[0], ord[1]), dist(ord[3], ord[2])), H = Math.max(dist(ord[0], ord[3]), dist(ord[1], ord[2]));
        const k = Math.min(1, 2400 / Math.max(W, H));
        W = Math.round(W * k);
        H = Math.round(H * k);
        c = warp(bmp, ord, W, H);
      } else {
        const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
        c = scaled(bmp, Math.round(bmp.width * k), Math.round(bmp.height * k));
      }
      clean(c, mode, strength);
      setOut(c);
      return quad.length === 4 ? "Straightened and cleaned." : "Cleaned. Click the 4 corners first to straighten it too.";
    });
  return (
    <>
      <Picker label={img ? baseOf(img.path) : "Pick a photo of a whiteboard, page or slide"} kind="file" exts={IMG_EXTS} onPick={async (p) => { setImg({ bmp: await loadImage(p[0]), path: p[0] }); setQuad([]); setOut(null); }} />
      {img && (
        <>
          <p className="small muted">Optional: click the 4 corners of the board or page to straighten it. {quad.length > 0 && <button className="btn ghost" onClick={() => setQuad([])}>Reset corners</button>}</p>
          <canvas ref={pickRef} className="kit-canvas" style={{ cursor: "crosshair" }} onClick={(e) => {
            if (quad.length >= 4) return;
            const r = e.currentTarget.getBoundingClientRect();
            const k = e.currentTarget.width / r.width;
            setQuad([...quad, [((e.clientX - r.left) * k) / scale, ((e.clientY - r.top) * k) / scale]]);
          }} />
          <div className="row wrap">
            <Seg value={mode} set={setMode} opts={[["color", "Colour"], ["gray", "Grey"], ["bw", "Black & white"]]} />
            <label className="small">Ink <input type="range" min={1} max={3} step={0.1} value={strength} onChange={(e) => setStrength(+e.target.value)} /></label>
            <button className="btn pri" disabled={st.busy} onClick={run}>Clean</button>
          </div>
          {st.view}
          <div ref={outRef} />
          {out && (
            <div className="row">
              <button className="btn" onClick={() => copyImage(out)}>Copy</button>
              <button className="btn" onClick={() => st.run(async () => `Saved ${baseOf(await writeTo(dirOf(img.path), `${stemOf(img.path)}-clean.png`, await canvasBytes(out)))} beside the photo.`)}>Save beside photo</button>
            </div>
          )}
        </>
      )}
    </>
  );
}

// ================================================================ 32. Annotator

type Shape =
  | { t: "arrow" | "box" | "hl" | "blur" | "line"; a: number[]; b: number[]; c: string }
  | { t: "text"; a: number[]; s: string; c: string }
  | { t: "num"; a: number[]; n: number; c: string };

function drawShapes(g: CanvasRenderingContext2D, img: CanvasImageSource, shapes: Shape[], W: number) {
  const lw = Math.max(2, W / 300);
  g.drawImage(img, 0, 0);
  for (const s of shapes) {
    g.strokeStyle = g.fillStyle = s.c;
    g.lineWidth = lw;
    g.lineCap = "round";
    if (s.t === "box") g.strokeRect(s.a[0], s.a[1], s.b[0] - s.a[0], s.b[1] - s.a[1]);
    else if (s.t === "hl") {
      g.globalAlpha = 0.35;
      g.fillRect(s.a[0], s.a[1], s.b[0] - s.a[0], s.b[1] - s.a[1]);
      g.globalAlpha = 1;
    } else if (s.t === "blur") {
      const x = Math.min(s.a[0], s.b[0]), y = Math.min(s.a[1], s.b[1]), w = Math.abs(s.b[0] - s.a[0]), h = Math.abs(s.b[1] - s.a[1]);
      if (w < 2 || h < 2) continue;
      const block = Math.max(6, W / 80);
      const t = canvasOf(Math.max(1, w / block), Math.max(1, h / block));
      t.getContext("2d")!.drawImage(g.canvas, x, y, w, h, 0, 0, t.width, t.height);
      g.imageSmoothingEnabled = false;
      g.drawImage(t, 0, 0, t.width, t.height, x, y, w, h);
      g.imageSmoothingEnabled = true;
    } else if (s.t === "arrow" || s.t === "line") {
      g.beginPath();
      g.moveTo(s.a[0], s.a[1]);
      g.lineTo(s.b[0], s.b[1]);
      g.stroke();
      if (s.t === "arrow") {
        const ang = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]), L = lw * 5;
        g.beginPath();
        g.moveTo(s.b[0], s.b[1]);
        g.lineTo(s.b[0] - L * Math.cos(ang - 0.45), s.b[1] - L * Math.sin(ang - 0.45));
        g.lineTo(s.b[0] - L * Math.cos(ang + 0.45), s.b[1] - L * Math.sin(ang + 0.45));
        g.closePath();
        g.fill();
      }
    } else if (s.t === "text") {
      g.font = `700 ${lw * 9}px "Segoe UI", sans-serif`;
      g.textBaseline = "top";
      g.lineWidth = lw * 1.5;
      g.strokeStyle = "#fff";
      g.strokeText(s.s, s.a[0], s.a[1]);
      g.fillText(s.s, s.a[0], s.a[1]);
    } else if (s.t === "num") {
      const r = lw * 6;
      g.beginPath();
      g.arc(s.a[0], s.a[1], r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#fff";
      g.font = `700 ${r * 1.2}px "Segoe UI", sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(s.n), s.a[0], s.a[1] + 1);
      g.textAlign = "start";
    }
  }
}

export function Annotate() {
  const [img, setImg] = useState<{ bmp: ImageBitmap; path: string } | null>(null);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [tool, setTool] = useState<"arrow" | "box" | "hl" | "text" | "num" | "blur" | "line">("arrow");
  const [color, setColor] = useState("#ff3b30");
  const [live, setLive] = useState<Shape | null>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const st = useStatus();
  useEffect(() => {
    const c = cv.current;
    if (!img || !c) return;
    c.width = img.bmp.width;
    c.height = img.bmp.height;
    drawShapes(c.getContext("2d")!, img.bmp, live ? [...shapes, live] : shapes, c.width);
  }, [img, shapes, live]);
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height];
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const a = at(e);
    if (tool === "text") {
      const s = prompt("Text");
      if (s) setShapes([...shapes, { t: "text", a, s, c: color }]);
    } else if (tool === "num") setShapes([...shapes, { t: "num", a, n: shapes.filter((x) => x.t === "num").length + 1, c: color }]);
    else {
      e.currentTarget.setPointerCapture(e.pointerId);
      setLive({ t: tool, a, b: a, c: color });
    }
  };
  const final = () => {
    const c = canvasOf(img!.bmp.width, img!.bmp.height);
    drawShapes(c.getContext("2d")!, img!.bmp, shapes, c.width);
    return c;
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "z") setShapes((s) => s.slice(0, -1));
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  return (
    <div onPaste={async (e) => { const i = await pastedImage(e); if (i) { setImg({ bmp: i, path: "" }); setShapes([]); } }} tabIndex={0}>
      <Picker label={img ? baseOf(img.path) || "Pasted picture" : "Pick a screenshot (or paste with Ctrl+V)"} kind="file" exts={IMG_EXTS} onPick={async (p) => { setImg({ bmp: await loadImage(p[0]), path: p[0] }); setShapes([]); }} />
      {img && (
        <>
          <div className="row wrap">
            <Seg value={tool} set={setTool} opts={[["arrow", "Arrow"], ["box", "Box"], ["hl", "Highlight"], ["line", "Line"], ["text", "Text"], ["num", "1 2 3"], ["blur", "Hide"]]} />
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </div>
          <canvas ref={cv} className="kit-canvas" style={{ cursor: "crosshair", touchAction: "none" }} onPointerDown={down}
            onPointerMove={(e) => live && "b" in live && setLive({ ...live, b: at(e) })}
            onPointerUp={() => { if (live) setShapes([...shapes, live]); setLive(null); }} />
          <div className="row wrap">
            <button className="btn ghost" disabled={!shapes.length} onClick={() => setShapes(shapes.slice(0, -1))}>Undo</button>
            <button className="btn ghost" disabled={!shapes.length} onClick={() => setShapes([])}>Clear</button>
            <button className="btn pri" onClick={() => st.run(async () => { await copyImage(final()); return "Copied."; })}>Copy</button>
            <button className="btn" onClick={() => st.run(async () => {
              const b = await canvasBytes(final());
              const p = img.path ? await writeTo(dirOf(img.path), `${stemOf(img.path)}-marked.png`, b) : await saveAs("marked.png", b);
              return p ? `Saved ${p}` : "Cancelled";
            })}>Save</button>
          </div>
          {st.view}
        </>
      )}
    </div>
  );
}

// ================================================================ 34. HEIC / WebP / AVIF converter

export function Heic() {
  const [to, setTo] = useState<"jpg" | "png" | "webp">("jpg");
  const [q, setQ] = useState(0.9);
  const st = useStatus();
  const go = (paths: string[]) =>
    st.run(async () => {
      const lines: string[] = [];
      let i = 0;
      for (const p of paths) {
        st.setMsg(`Converting… ${++i} of ${paths.length}`);
        try {
          const img = await loadImage(p);
          const c = canvasOf(img.width, img.height);
          const g = c.getContext("2d")!;
          if (to === "jpg") {
            g.fillStyle = "#fff";
            g.fillRect(0, 0, c.width, c.height);
          }
          g.drawImage(img, 0, 0);
          const out = await writeTo(dirOf(p), `${stemOf(p)}.${to}`, await canvasBytes(c, MIME[to], q));
          lines.push(baseOf(out));
        } catch (e) {
          lines.push(`${baseOf(p)}: ${(e as Error).message}`);
        }
      }
      return `Saved beside the originals:\n${lines.join("\n")}`;
    });
  return (
    <>
      <p className="small muted">iPhone HEIC, WebP, AVIF, TIFF, BMP… to something everything opens. HEIC needs Windows' free “HEIF Image Extensions” (Microsoft Store).</p>
      <div className="row wrap">
        <Seg value={to} set={setTo} opts={[["jpg", "JPG"], ["png", "PNG"], ["webp", "WebP"]]} />
        {to !== "png" && <label className="small">Quality <input type="range" min={0.4} max={1} step={0.01} value={q} onChange={(e) => setQ(+e.target.value)} /> {Math.round(q * 100)}</label>}
      </div>
      <Picker label="Pick pictures" exts={["heic", "heif", "webp", "avif", "tif", "tiff", "bmp", "png", "jpg", "jpeg", "gif"]} onPick={go} />
      {st.view && <div style={{ whiteSpace: "pre-wrap" }}>{st.view}</div>}
    </>
  );
}

// ================================================================ 35. Chart data extractor

export function ChartData() {
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [cal, setCal] = useState<{ px: number[]; v: number }[]>([]);
  const [pts, setPts] = useState<number[][]>([]);
  const [logX, setLogX] = useState(false);
  const [logY, setLogY] = useState(false);
  const cv = useRef<HTMLCanvasElement>(null);
  const need = ["x1 (a known point on the x axis)", "x2 (another x point)", "y1 (a known point on the y axis)", "y2 (another y point)"];
  useEffect(() => {
    const c = cv.current;
    if (!img || !c) return;
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const r = Math.max(3, img.width / 200);
    cal.forEach(({ px }, i) => {
      g.fillStyle = i < 2 ? "#2f80ed" : "#7ed957";
      g.fillRect(px[0] - r, px[1] - r, r * 2, r * 2);
    });
    g.fillStyle = "#ff3b30";
    pts.forEach(([x, y]) => {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    });
  }, [img, cal, pts]);
  const tf = (v: number, log: boolean) => (log ? Math.log10(v) : v);
  const value = ([x, y]: number[]) => {
    const [x1, x2, y1, y2] = cal;
    const fx = (x - x1.px[0]) / (x2.px[0] - x1.px[0]), fy = (y - y1.px[1]) / (y2.px[1] - y1.px[1]);
    const vx = tf(x1.v, logX) + fx * (tf(x2.v, logX) - tf(x1.v, logX)), vy = tf(y1.v, logY) + fy * (tf(y2.v, logY) - tf(y1.v, logY));
    return [logX ? 10 ** vx : vx, logY ? 10 ** vy : vy];
  };
  const rows = cal.length === 4 ? pts.map(value) : [];
  const tsv = "x\ty\n" + rows.map(([x, y]) => `${+x.toPrecision(6)}\t${+y.toPrecision(6)}`).join("\n");
  return (
    <div onPaste={async (e) => { const i = await pastedImage(e); if (i) { setImg(i); setCal([]); setPts([]); } }} tabIndex={0}>
      <Picker label="Pick a chart picture (or paste)" kind="file" exts={IMG_EXTS} onPick={async (p) => { setImg(await loadImage(p[0])); setCal([]); setPts([]); }} />
      {img && (
        <>
          <p className="small">{cal.length < 4 ? <>Click <b>{need[cal.length]}</b>, then type its value.</> : "Now click the data points. Right-click removes the last one."}</p>
          <div className="row wrap">
            <label className="small"><input type="checkbox" checked={logX} onChange={(e) => setLogX(e.target.checked)} /> log x</label>
            <label className="small"><input type="checkbox" checked={logY} onChange={(e) => setLogY(e.target.checked)} /> log y</label>
            <button className="btn ghost" onClick={() => { setCal([]); setPts([]); }}>Start over</button>
          </div>
          <canvas ref={cv} className="kit-canvas" style={{ cursor: "crosshair" }}
            onContextMenu={(e) => { e.preventDefault(); setPts(pts.slice(0, -1)); }}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const p = [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height];
              if (cal.length < 4) {
                const v = prompt(`Value at ${need[cal.length].split(" ")[0]}?`);
                if (v != null && v.trim() !== "" && !isNaN(+v)) setCal([...cal, { px: p, v: +v }]);
              } else setPts([...pts, p]);
            }} />
          {rows.length > 0 && (
            <>
              <div className="row"><CopyBtn label="Copy for Excel" text={tsv} /><span className="small muted">{rows.length} points</span></div>
              <textarea className="kit-out" readOnly value={tsv} />
            </>
          )}
        </>
      )}
    </div>
  );
}

// ================================================================ 36. LaTeX to PNG

let mj: ((tex: string, display: boolean) => string) | null = null;
async function mathjax() {
  if (mj) return mj;
  const [{ mathjax: MJ }, { TeX }, { SVG }, { liteAdaptor }, { RegisterHTMLHandler }, { AllPackages }] = await Promise.all([
    import("mathjax-full/js/mathjax.js"),
    import("mathjax-full/js/input/tex.js"),
    import("mathjax-full/js/output/svg.js"),
    import("mathjax-full/js/adaptors/liteAdaptor.js"),
    import("mathjax-full/js/handlers/html.js"),
    import("mathjax-full/js/input/tex/AllPackages.js"),
  ]);
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const doc = MJ.document("", { InputJax: new TeX({ packages: AllPackages }), OutputJax: new SVG({ fontCache: "none" }) });
  mj = (tex, display) => adaptor.innerHTML(doc.convert(tex, { display }));
  return mj;
}

export function Latex() {
  const [tex, setTex] = useState("\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}");
  const [svg, setSvg] = useState("");
  const [err, setErr] = useState("");
  const [color, setColor] = useState("#000000");
  const [size, setSize] = useState(48);
  const [inline, setInline] = useState(false);
  const st = useStatus();
  useEffect(() => {
    let dead = false;
    const t = setTimeout(async () => {
      try {
        const f = await mathjax();
        const s = f(tex, !inline);
        const bad = /data-mjx-error="([^"]*)"/.exec(s);
        if (dead) return;
        setErr(bad ? bad[1] : "");
        setSvg(s);
      } catch (e) {
        if (!dead) setErr((e as Error).message);
      }
    }, 200);
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [tex, inline]);
  const sized = useMemo(() => {
    if (!svg) return "";
    const exPx = size / 2; // 1ex is about half the font size
    return svg
      .replace(/width="([\d.]+)ex"/, (_, w) => `width="${(+w * exPx).toFixed(1)}"`)
      .replace(/height="([\d.]+)ex"/, (_, h) => `height="${(+h * exPx).toFixed(1)}"`)
      .replace("<svg", `<svg color="${color}" style="color:${color}"`)
      .replace(/currentColor/g, color);
  }, [svg, size, color]);
  const png = async () => {
    const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
    try {
      const im = new Image();
      im.src = url;
      await im.decode();
      const pad = Math.round(size / 6);
      const c = canvasOf(im.naturalWidth * 2 + pad * 4, im.naturalHeight * 2 + pad * 4);
      c.getContext("2d")!.drawImage(im, pad * 2, pad * 2, im.naturalWidth * 2, im.naturalHeight * 2);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  return (
    <>
      <textarea className="kit-out" style={{ minHeight: 80, whiteSpace: "pre-wrap" }} value={tex} onChange={(e) => setTex(e.target.value)} spellCheck={false} />
      <div className="row wrap">
        <label className="small"><input type="checkbox" checked={inline} onChange={(e) => setInline(e.target.checked)} /> inline</label>
        <label className="small">Size <input type="range" min={16} max={120} value={size} onChange={(e) => setSize(+e.target.value)} /></label>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      </div>
      {err && <p className="small" style={{ color: "var(--tomato)" }}>{err}</p>}
      <div className="kit-canvas" style={{ padding: 12, overflowX: "auto", textAlign: "center" }} dangerouslySetInnerHTML={{ __html: sized || "<span class='small muted'>Loading the maths engine…</span>" }} />
      <div className="row wrap">
        <button className="btn pri" disabled={!sized} onClick={() => st.run(async () => { await copyImage(await png()); return "Copied: paste it into Word, Slides or a chat."; })}>Copy PNG</button>
        <button className="btn" disabled={!sized} onClick={() => st.run(async () => { const p = await saveAs("equation.png", await canvasBytes(await png())); return p ? `Saved ${p}` : "Cancelled"; })}>Save PNG</button>
        <CopyBtn label="Copy SVG" text={sized} />
      </div>
      {st.view}
      <p className="small muted">Transparent background. Everything renders on this laptop.</p>
    </>
  );
}

// ================================================================ 37. Function plotter

type Fn = (x: number) => number;
/** A small, safe maths parser: numbers, x, + - * / ^, brackets, and common functions. */
function compile(src: string): Fn {
  const toks = src.toLowerCase().replace(/\s+/g, "").match(/\d*\.?\d+(e[-+]?\d+)?|[a-z]+|\*\*|[-+*/^(),|]/g) ?? [];
  let i = 0;
  const F: Record<string, (v: number) => number> = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign };
  const peek = () => toks[i];
  const expr = (): Fn => {
    let a = term();
    while (peek() === "+" || peek() === "-") {
      const op = toks[i++], l = a, r = term();
      a = op === "+" ? (x) => l(x) + r(x) : (x) => l(x) - r(x);
    }
    return a;
  };
  const term = (): Fn => {
    let a = unary();
    for (;;) {
      const p = peek();
      if (p === "*" || p === "/") {
        i++;
        const l = a, r = unary();
        a = p === "*" ? (x) => l(x) * r(x) : (x) => l(x) / r(x);
      } else if (p && (/^[\d.a-z(|]/.test(p))) {
        const l = a, r = unary(); // 2x, 3sin(x), (x+1)(x-1)
        a = (x) => l(x) * r(x);
      } else return a;
    }
  };
  const unary = (): Fn => {
    if (peek() === "-") {
      i++;
      const a = unary();
      return (x) => -a(x);
    }
    if (peek() === "+") i++;
    return power();
  };
  const power = (): Fn => {
    const a = atom();
    if (peek() === "^" || peek() === "**") {
      i++;
      const b = unary();
      return (x) => a(x) ** b(x);
    }
    return a;
  };
  const atom = (): Fn => {
    const t = toks[i++];
    if (t == null) throw new Error("unfinished");
    if (/^\d|^\./.test(t)) {
      const v = +t;
      return () => v;
    }
    if (t === "(") {
      const a = expr();
      if (toks[i++] !== ")") throw new Error("missing )");
      return a;
    }
    if (t === "|") {
      const a = expr();
      if (toks[i++] !== "|") throw new Error("missing |");
      return (x) => Math.abs(a(x));
    }
    if (t === "x") return (x) => x;
    if (t === "pi") return () => Math.PI;
    if (t === "e") return () => Math.E;
    if (F[t]) {
      const f = F[t], a = atom();
      return (x) => f(a(x));
    }
    throw new Error(`don't know "${t}"`);
  };
  const f = expr();
  if (i < toks.length) throw new Error(`unexpected "${toks[i]}"`);
  return f;
}

const PLOT_COLORS = ["#ff5a4e", "#2f80ed", "#27ae60", "#9b51e0", "#f2994a"];

export function Plotter() {
  const [fns, setFns] = useState(["sin(x)", "x^2/4"]);
  const [view, setView] = useState({ cx: 0, cy: 0, s: 40 }); // s = px per unit
  const [hover, setHover] = useState<number[] | null>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const drag = useRef<number[] | null>(null);
  const compiled = fns.map((f) => {
    try {
      return { f: f.trim() ? compile(f.replace(/^y\s*=/, "")) : null, err: "" };
    } catch (e) {
      return { f: null, err: (e as Error).message };
    }
  });
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const W = (c.width = c.clientWidth * devicePixelRatio), H = (c.height = 340 * devicePixelRatio);
    const g = c.getContext("2d")!;
    const k = devicePixelRatio, s = view.s * k;
    const X = (x: number) => W / 2 + (x - view.cx) * s, Y = (y: number) => H / 2 - (y - view.cy) * s;
    const css = getComputedStyle(c);
    g.fillStyle = css.getPropertyValue("--card") || "#fff";
    g.fillRect(0, 0, W, H);
    // Grid at a tidy step.
    const raw = 80 / view.s, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw)!;
    g.lineWidth = 1;
    g.font = `${11 * k}px ui-monospace, monospace`;
    g.fillStyle = "#888";
    const x0 = view.cx - W / 2 / s, x1 = view.cx + W / 2 / s, y0 = view.cy - H / 2 / s, y1 = view.cy + H / 2 / s;
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
      g.strokeStyle = Math.abs(x) < step / 2 ? "#888" : "#8883";
      g.beginPath();
      g.moveTo(X(x), 0);
      g.lineTo(X(x), H);
      g.stroke();
      if (Math.abs(x) > step / 2) g.fillText(String(+x.toPrecision(4)), X(x) + 3, clamp(Y(0) + 12 * k, 12 * k, H - 4));
    }
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
      g.strokeStyle = Math.abs(y) < step / 2 ? "#888" : "#8883";
      g.beginPath();
      g.moveTo(0, Y(y));
      g.lineTo(W, Y(y));
      g.stroke();
      if (Math.abs(y) > step / 2) g.fillText(String(+y.toPrecision(4)), clamp(X(0) + 3, 2, W - 40 * k), Y(y) - 3);
    }
    g.lineWidth = 2 * k;
    compiled.forEach(({ f }, n) => {
      if (!f) return;
      g.strokeStyle = PLOT_COLORS[n % PLOT_COLORS.length];
      g.beginPath();
      let pen = false, prev = NaN;
      for (let px = 0; px <= W; px += 1) {
        const x = view.cx + (px - W / 2) / s, y = f(x);
        const jump = Math.abs(Y(y) - Y(prev)) > H; // asymptotes like tan(x)
        if (!isFinite(y) || jump) pen = false;
        else if (!pen) (g.moveTo(px, Y(y)), (pen = true));
        else g.lineTo(px, Y(y));
        prev = y;
      }
      g.stroke();
    });
    if (hover) {
      g.fillStyle = "#000";
      g.fillText(`(${hover[0].toFixed(3)}, ${hover[1].toFixed(3)})`, 8 * k, 16 * k);
    }
  }, [fns, view, hover]);
  return (
    <>
      {fns.map((f, n) => (
        <div key={n} className="row">
          <i style={{ width: 12, height: 12, background: PLOT_COLORS[n % PLOT_COLORS.length], borderRadius: 3 }} />
          <span className="small">y =</span>
          <input className="grow" value={f} onChange={(e) => setFns(fns.map((x, j) => (j === n ? e.target.value : x)))} spellCheck={false} />
          <button className="btn ghost" onClick={() => setFns(fns.filter((_, j) => j !== n))}>×</button>
          {compiled[n].err && <span className="small" style={{ color: "var(--tomato)" }}>{compiled[n].err}</span>}
        </div>
      ))}
      <div className="row">
        <button className="btn ghost" disabled={fns.length >= 5} onClick={() => setFns([...fns, ""])}>+ Add</button>
        <button className="btn ghost" onClick={() => setView({ cx: 0, cy: 0, s: 40 })}>Reset view</button>
        <span className="small muted">Drag to move, scroll to zoom. sin cos tan sqrt abs ln log exp pi e, |x|</span>
      </div>
      <canvas ref={cv} className="kit-canvas" style={{ width: "100%", height: 340, cursor: "grab", touchAction: "none" }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = [e.clientX, e.clientY]; }}
        onPointerUp={() => (drag.current = null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = view.cx + (e.clientX - r.left - r.width / 2) / view.s, y = view.cy - (e.clientY - r.top - r.height / 2) / view.s;
          const f = compiled.find((c) => c.f)?.f;
          setHover(f ? [x, f(x)] : [x, y]);
          if (drag.current) {
            const [dx, dy] = [e.clientX - drag.current[0], e.clientY - drag.current[1]];
            drag.current = [e.clientX, e.clientY];
            setView((v) => ({ ...v, cx: v.cx - dx / v.s, cy: v.cy + dy / v.s }));
          }
        }}
        onWheel={(e) => setView((v) => ({ ...v, s: clamp(v.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 0.5, 5000) }))} />
      <div className="row">
        <button className="btn" onClick={() => cv.current && copyImage(cv.current)}>Copy picture</button>
      </div>
    </>
  );
}

// ================================================================ 38. Screenshot stitcher

/** Rows of A's bottom that line up with B's top, found by comparing row fingerprints. */
function overlap(a: ImageData, b: ImageData) {
  const sig = (d: ImageData) => {
    const out = new Float32Array(d.height);
    const step = Math.max(1, Math.floor(d.width / 64)) * 4;
    for (let y = 0; y < d.height; y++) {
      let s = 0;
      for (let x = 0, o = y * d.width * 4; x < d.width * 4; x += step) s += d.data[o + x] * 3 + d.data[o + x + 1] * 5 + d.data[o + x + 2] * 7;
      out[y] = s;
    }
    return out;
  };
  const sa = sig(a), sb = sig(b);
  const max = Math.min(a.height, b.height) - 1;
  for (let k = max; k >= 24; k--) {
    let ok = true, flat = 0;
    for (let j = 0; j < k && ok; j++) {
      if (Math.abs(sa[a.height - k + j] - sb[j]) > 40) ok = false;
      if (j && sb[j] === sb[j - 1]) flat++;
    }
    if (ok && flat < k * 0.9) return k; // ignore matches that are just blank rows
  }
  return 0;
}

export function Stitch() {
  const [dir, setDir] = useState<"v" | "h">("v");
  const [auto, setAuto] = useState(true);
  const [out, setOut] = useState<{ c: HTMLCanvasElement; path: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const st = useStatus();
  useEffect(() => {
    if (out && box.current) {
      out.c.className = "kit-canvas";
      out.c.style.maxHeight = "360px";
      box.current.replaceChildren(out.c);
    }
  }, [out]);
  const go = (paths: string[]) =>
    st.run(async () => {
      const imgs = await Promise.all(paths.map(loadImage));
      const v = dir === "v";
      const across = v ? Math.max(...imgs.map((i) => i.width)) : Math.max(...imgs.map((i) => i.height));
      const datas = imgs.map((im) => {
        const c = canvasOf(v ? across : im.width, v ? im.height : across);
        c.getContext("2d")!.drawImage(im, 0, 0);
        return c;
      });
      const cuts = [0];
      for (let i = 1; i < datas.length; i++) {
        if (!auto || !v || datas[i].width !== datas[i - 1].width) {
          cuts.push(0);
          continue;
        }
        const a = datas[i - 1].getContext("2d")!.getImageData(0, 0, datas[i - 1].width, datas[i - 1].height);
        const b = datas[i].getContext("2d")!.getImageData(0, 0, datas[i].width, datas[i].height);
        cuts.push(overlap(a, b));
      }
      const along = datas.reduce((s, c, i) => s + (v ? c.height : c.width) - cuts[i], 0);
      const c = canvasOf(v ? across : along, v ? along : across);
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, c.width, c.height);
      let at = 0;
      datas.forEach((d, i) => {
        const skip = cuts[i];
        if (v) g.drawImage(d, 0, skip, d.width, d.height - skip, 0, at, d.width, d.height - skip);
        else g.drawImage(d, at, 0);
        at += (v ? d.height : d.width) - skip;
      });
      setOut({ c, path: paths[0] });
      const shared = cuts.filter((x) => x > 0).length;
      return `${c.width}×${c.height}${auto && v ? ` · ${shared} overlap${shared === 1 ? "" : "s"} removed` : ""}`;
    });
  return (
    <>
      <div className="row wrap">
        <Seg value={dir} set={setDir} opts={[["v", "Top to bottom"], ["h", "Side by side"]]} />
        {dir === "v" && <label className="small"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> remove the overlap between scrolled screenshots</label>}
      </div>
      <Picker label="Pick screenshots, in order" exts={IMG_EXTS} onPick={(p) => go([...p].sort())} hint="Sorted by name, which is usually the order they were taken" />
      {st.view}
      <div ref={box} />
      {out && (
        <div className="row">
          <button className="btn" onClick={() => copyImage(out.c)}>Copy</button>
          <button className="btn pri" onClick={() => st.run(async () => `Saved ${baseOf(await writeTo(dirOf(out.path), "stitched.png", await canvasBytes(out.c)))}`)}>Save beside them</button>
        </div>
      )}
    </>
  );
}

// ================================================================ 40. Screen loupe

export function Loupe() {
  const [zoom, setZoom] = useState(4);
  const [on, setOn] = useState(true);
  const [info, setInfo] = useState({ x: 0, y: 0, hex: "#000000" });
  const [grid, setGrid] = useState(true);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!on) return;
    let dead = false;
    const SIZE = 320;
    const tick = async () => {
      if (dead) return;
      const n = Math.round(SIZE / zoom);
      try {
        const b = new Uint8Array(await invoke<ArrayBuffer>("kit_grab", { w: n, h: n }));
        const dv = new DataView(b.buffer);
        const w = dv.getUint16(0, true), h = dv.getUint16(2, true), x = dv.getInt32(4, true), y = dv.getInt32(8, true);
        const px = new Uint8ClampedArray(b.buffer, 12, w * h * 4);
        const c = cv.current;
        if (c && !document.hidden) {
          const tmp = canvasOf(w, h);
          tmp.getContext("2d")!.putImageData(new ImageData(px, w, h), 0, 0);
          c.width = c.height = SIZE;
          const g = c.getContext("2d")!;
          g.imageSmoothingEnabled = false;
          g.drawImage(tmp, 0, 0, SIZE, SIZE);
          const k = SIZE / w;
          if (grid && k >= 6) {
            g.strokeStyle = "#0002";
            g.lineWidth = 1;
            for (let i = 0; i <= w; i++) g.strokeRect(i * k, 0, 0, SIZE), g.strokeRect(0, i * k, SIZE, 0);
          }
          const m = Math.floor(w / 2);
          g.strokeStyle = "#ff3b30";
          g.lineWidth = 2;
          g.strokeRect(m * k, m * k, k, k);
          const o = (m * w + m) * 4;
          setInfo({ x, y, hex: hex(px[o], px[o + 1], px[o + 2]) });
        }
      } catch {}
      setTimeout(tick, document.hidden ? 600 : 80);
    };
    tick();
    return () => void (dead = true);
  }, [on, zoom, grid]);
  return (
    <>
      <div className="row wrap">
        <button className={`btn ${on ? "pri" : ""}`} onClick={() => setOn(!on)}>{on ? "Pause" : "Resume"}</button>
        <Seg value={String(zoom)} set={(v) => setZoom(+v)} opts={[["2", "2×"], ["4", "4×"], ["8", "8×"], ["16", "16×"]]} />
        <label className="small"><input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> pixel grid</label>
      </div>
      <canvas ref={cv} className="kit-canvas" width={320} height={320} style={{ width: 320, height: 320, imageRendering: "pixelated" }} />
      <div className="row">
        <i style={{ width: 22, height: 22, background: info.hex, border: "2px solid var(--ink)", borderRadius: 4 }} />
        <code className="grow">{info.hex} · {info.x}, {info.y}</code>
        <button className="btn" onClick={() => copy(info.hex)}>Copy colour</button>
      </div>
      <p className="small muted">Follows your mouse anywhere on screen. Pop the tool out to keep it beside your work. Pauses itself when hidden.</p>
    </>
  );
}
