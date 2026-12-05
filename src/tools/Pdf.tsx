/**
 * PDF tools: extract, merge, photos to PDF, PDF to images, organise pages,
 * shrink scans and make clean copies. The work happens in Rust (pdf.rs)
 * with Pdfium; this page only gathers files and options.
 */
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useRef, useState } from "react";
import { call, inTauri } from "./shared";
import { Px } from "../shared/Px";

type Op = "extract" | "merge" | "images" | "toImages" | "organize" | "shrink" | "clean";
const OPS: [Op, string, string][] = [
  ["extract", "Extract", "Pull some pages out into a new PDF."],
  ["merge", "Merge", "Join PDFs in this order."],
  ["images", "Photos → PDF", "One page per photo (JPEG or PNG), turned upright."],
  ["toImages", "To images", "Pages as PNG/JPEG files, or into the vault."],
  ["organize", "Organize", "Reorder, delete or rotate pages."],
  ["shrink", "Shrink", "Redraws scanned pages as lighter JPEGs. Text stops being selectable."],
  ["clean", "Unlock", "A copy without print/copy limits or metadata."],
];
const MANY: Op[] = ["merge", "images"];

type Info = { path: string; name: string; pages: number; bytes: number };
const mb = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const isImg = (p: string) => /\.(jpe?g|png)$/i.test(p);

export function Pdf() {
  const [op, setOp] = useState<Op>("extract");
  const [files, setFiles] = useState<Info[]>([]);
  const [pages, setPages] = useState("");
  const [del, setDel] = useState("");
  const [rotate, setRotate] = useState("");
  const [angle, setAngle] = useState(90);
  const [dpi, setDpi] = useState(150);
  const [jpg, setJpg] = useState(false);
  const [quality, setQuality] = useState(70);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [over, setOver] = useState(false);

  const many = MANY.includes(op);
  const wantImages = op === "images";

  const add = async (paths: string[]) => {
    paths = paths.filter((p) => (wantImages ? isImg(p) : /\.pdf$/i.test(p)));
    if (!paths.length) return;
    setMsg("");
    try {
      const info = await call<Info[]>("pdf_info", { paths });
      setFiles((f) => (many ? [...f, ...info.filter((i) => !f.some((x) => x.path === i.path))] : info.slice(0, 1)));
    } catch (e) {
      setMsg(String(e));
    }
  };

  // Drop files on the window.
  useEffect(() => {
    if (!inTauri) return;
    const un = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "over" || e.payload.type === "enter") setOver(true);
      else if (e.payload.type === "drop") {
        setOver(false);
        add(e.payload.paths);
      } else setOver(false);
    });
    return () => void un.then((f) => f());
  }, [op, many]);

  const pick = async () => add(await call<string[]>("pdf_pick", { images: wantImages }));
  const choose = (o: Op) => {
    setOp(o);
    setMsg("");
    // Keep the file when it still makes sense for the new tool.
    setFiles((f) => (o === "images" ? f.filter((x) => isImg(x.path)) : f.filter((x) => !isImg(x.path)).slice(0, MANY.includes(o) ? 99 : 1)));
  };
  const move = (i: number, d: number) =>
    setFiles((f) => {
      const n = [...f];
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });

  const job = () => {
    const src = files[0]?.path;
    const srcs = files.map((f) => f.path);
    switch (op) {
      case "extract": return { op, src, pages };
      case "merge": return { op, srcs };
      case "images": return { op, srcs };
      case "toImages": return { op, src, pages, dpi, jpg, vault: false };
      case "organize": return { op, src, order: pages, delete: del, rotate, angle };
      case "shrink": return { op, src, dpi, quality };
      case "clean": return { op, src, password: password || null };
    }
  };
  const run = async (extra: Record<string, unknown> = {}) => {
    setBusy(true);
    setMsg("Working…");
    try {
      setMsg((await call<string>("pdf_run", { job: { ...job(), ...extra } })) || "");
    } catch (e) {
      setMsg(String(e));
    }
    setBusy(false);
  };

  const ready = files.length >= (op === "merge" ? 2 : 1) && (op !== "extract" || pages.trim());
  const total = files[0]?.pages ?? 0;

  return (
    <div className={over ? "pdf drop" : "pdf"}>
      <button className="btn pri" style={{ width: "100%", marginBottom: 8 }} onClick={() => call("open_reader")}><Px id="book" size={18} /> Open Kiwiti Reader</button>
      <div className="chips">
        {OPS.map(([id, name]) => (
          <button key={id} className={`chip ${op === id ? "on" : ""}`} onClick={() => choose(id)}>{name}</button>
        ))}
      </div>
      <p className="ref">{OPS.find((o) => o[0] === op)![2]}</p>

      <div className="files">
        {files.map((f, i) => (
          <div key={f.path} className="row">
            <span className="grow" title={f.path}>{f.name}</span>
            <span className="small muted">{f.pages ? `${f.pages} p · ` : ""}{mb(f.bytes)}</span>
            {many && <button className="btn ghost" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>}
            {many && <button className="btn ghost" disabled={i === files.length - 1} onClick={() => move(i, 1)}>↓</button>}
            <button className="btn ghost" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        {(many || !files.length) && (
          <button className="drop-zone" onClick={pick}>
            {wantImages ? "Drop photos here or click to pick" : many ? "Drop PDFs here or click to pick" : "Drop a PDF here or click to pick"}
          </button>
        )}
      </div>

      {files[0] && total > 0 && ["organize", "extract", "toImages"].includes(op) && (
        <Strip key={op} path={files[0].path} total={total} mode={op === "organize" ? "organize" : "pick"} angle={angle}
          onSpec={(s) => {
            if (op === "organize") { setPages(s.order); setDel(s.del); setRotate(s.rotate); }
            else if (s.pages) setPages(s.pages);
          }}
          onExtract={(p) => run({ op: "extract", src: files[0].path, pages: p })} />
      )}
      {(op === "extract" || op === "toImages") && (
        <Field label="Pages">
          <input value={pages} onChange={(e) => setPages(e.target.value)} placeholder={op === "extract" ? `120-145, 200-${total || "end"}` : "all"} />
        </Field>
      )}
      {op === "organize" && (
        <>
          <Field label="New order"><input value={pages} onChange={(e) => setPages(e.target.value)} placeholder="keep as is (or 3, 1-2, 5-)" /></Field>
          <Field label="Delete"><input value={del} onChange={(e) => setDel(e.target.value)} placeholder="e.g. 1, 12" /></Field>
          <Field label="Rotate">
            <input value={rotate} onChange={(e) => setRotate(e.target.value)} placeholder="e.g. 4-6" />
            <select value={angle} onChange={(e) => setAngle(+e.target.value)}>
              <option value={90}>↻ 90°</option>
              <option value={180}>180°</option>
              <option value={270}>↺ 90°</option>
            </select>
          </Field>
        </>
      )}
      {(op === "toImages" || op === "shrink") && (
        <Field label={`Sharpness ${dpi} dpi`}>
          <input type="range" min={72} max={op === "shrink" ? 220 : 300} step={6} value={dpi} onChange={(e) => setDpi(+e.target.value)} />
        </Field>
      )}
      {op === "toImages" && (
        <Field label="Format">
          <select value={jpg ? "jpg" : "png"} onChange={(e) => setJpg(e.target.value === "jpg")}>
            <option value="png">PNG (sharp)</option>
            <option value="jpg">JPEG (smaller)</option>
          </select>
        </Field>
      )}
      {op === "shrink" && (
        <Field label={`Quality ${quality}`}>
          <input type="range" min={30} max={95} value={quality} onChange={(e) => setQuality(+e.target.value)} />
        </Field>
      )}
      {op === "clean" && (
        <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="only if it needs one to open" /></Field>
      )}

      <div className="sp" />
      <div className="row">
        <button className="btn pri" disabled={!ready || busy} onClick={() => run()}>{op === "toImages" ? "Save images…" : "Save PDF…"}</button>
        {op === "toImages" && <button className="btn" disabled={!ready || busy} onClick={() => run({ vault: true })}>To vault</button>}
        <span className="grow small muted">{msg}</span>
      </div>
    </div>
  );
}

/** 1-based page numbers as a short spec: [1,2,3,5] -> "1-3, 5". */
export function toSpec(ps: number[]) {
  const out: string[] = [];
  for (let i = 0; i < ps.length; ) {
    let j = i;
    while (j + 1 < ps.length && ps[j + 1] === ps[j] + 1) j++;
    out.push(j > i ? `${ps[i]}-${ps[j]}` : `${ps[i]}`);
    i = j + 1;
  }
  return out.join(", ");
}

const BATCH = 12;

/**
 * Every page as a small picture. Pictures load a dozen at a time as they
 * scroll into view, so a 900-page book costs nothing until you look.
 * Organize: drag to reorder, select to delete / rotate / extract.
 * Extract / To images: select the pages you want.
 */
function Strip({ path, total, mode, angle, onSpec, onExtract }: {
  path: string; total: number; mode: "organize" | "pick"; angle: number;
  onSpec: (s: { order: string; del: string; rotate: string; pages: string }) => void;
  onExtract: (pages: string) => void;
}) {
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [order, setOrder] = useState<number[]>(() => Array.from({ length: total }, (_, i) => i + 1));
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [gone, setGone] = useState<Set<number>>(new Set());
  const [turned, setTurned] = useState<Set<number>>(new Set());
  const [drag, setDrag] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const asked = useRef(new Set<number>());
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setThumbs({});
    asked.current.clear();
    setOrder(Array.from({ length: total }, (_, i) => i + 1));
    setSel(new Set());
    setGone(new Set());
    setTurned(new Set());
  }, [path, total]);

  // Load the batch a page belongs to when it scrolls into view.
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        const p = Number((e.target as HTMLElement).dataset.p);
        const from = Math.floor((p - 1) / BATCH) * BATCH + 1;
        if (asked.current.has(from)) continue;
        asked.current.add(from);
        call<string[]>("pdf_thumbs", { path, from, count: BATCH })
          .then((urls) => setThumbs((t) => { const n = { ...t }; urls.forEach((u, k) => (n[from + k] = u)); return n; }))
          .catch(() => asked.current.delete(from));
      }
    }, { root, rootMargin: "200px" });
    root.querySelectorAll("[data-p]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [path, order]);

  // Tell the form what the strip now says.
  useEffect(() => {
    const moved = order.some((p, i) => p !== i + 1);
    const picked = order.filter((p) => sel.has(p));
    onSpec({ order: moved ? toSpec(order) : "", del: toSpec([...gone].sort((a, b) => a - b)), rotate: toSpec([...turned].sort((a, b) => a - b)), pages: toSpec(picked) });
  }, [order, sel, gone, turned]);

  const click = (p: number, e: React.MouseEvent) => {
    setSel((s) => {
      const n = new Set(s);
      if (e.shiftKey && last.current != null) {
        const a = order.indexOf(last.current), b = order.indexOf(p);
        for (const q of order.slice(Math.min(a, b), Math.max(a, b) + 1)) n.add(q);
      } else if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
    last.current = p;
  };
  const toggleAll = (set: Set<number>, put: (s: Set<number>) => void) => {
    const n = new Set(set);
    const all = [...sel].every((p) => n.has(p));
    for (const p of sel) all ? n.delete(p) : n.add(p);
    put(n);
  };
  const drop = (onto: number) => {
    if (drag == null || drag === onto) return;
    // Move the dragged page (or the whole selection, if it's in it).
    const moving = sel.has(drag) ? order.filter((p) => sel.has(p)) : [drag];
    const rest = order.filter((p) => !moving.includes(p));
    const at = rest.indexOf(onto);
    const i = at < 0 ? rest.length : order.indexOf(drag) < order.indexOf(onto) ? at + 1 : at;
    setOrder([...rest.slice(0, i), ...moving, ...rest.slice(i)]);
    setDrag(null);
  };

  return (
    <>
      <div className="row wrap strip-bar">
        <span className="small muted grow">{sel.size ? `${sel.size} selected` : mode === "organize" ? "Drag pages to reorder. Click to select, Shift+click for a run." : "Click the pages you want (Shift+click for a run)."}</span>
        {sel.size > 0 && mode === "organize" && (
          <>
            <button className="btn ghost sm" onClick={() => toggleAll(gone, setGone)}>Delete</button>
            <button className="btn ghost sm" onClick={() => toggleAll(turned, setTurned)}>Rotate</button>
            <button className="btn ghost sm" onClick={() => onExtract(toSpec(order.filter((p) => sel.has(p))))}>Extract…</button>
          </>
        )}
        {sel.size > 0 && <button className="btn ghost sm" onClick={() => setSel(new Set())}>Clear</button>}
        {mode === "organize" && order.some((p, i) => p !== i + 1) && <button className="btn ghost sm" onClick={() => setOrder(Array.from({ length: total }, (_, i) => i + 1))}>Undo order</button>}
      </div>
      <div className="strip" ref={box}>
        {order.map((p) => (
          <div key={p} data-p={p}
            className={`pg${sel.has(p) ? " on" : ""}${gone.has(p) ? " gone" : ""}${drag === p ? " drag" : ""}`}
            draggable={mode === "organize"}
            onDragStart={() => setDrag(p)} onDragEnd={() => setDrag(null)}
            onDragOver={(e) => e.preventDefault()} onDrop={() => drop(p)}
            onClick={(e) => click(p, e)} title={`Page ${p}`}>
            {thumbs[p] ? <img src={thumbs[p]} alt="" draggable={false} style={turned.has(p) ? { transform: `rotate(${angle}deg)` } : undefined} /> : <span className="ph" />}
            <small>{p}</small>
          </div>
        ))}
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="stepper">
      <span>{label}</span>
      <div className="row">{children}</div>
    </label>
  );
}
