/** Files, data and documents: renamer, metadata scrubber, folder tree, data formatter, zip peek, hashes, cleanup, watermark. */
import { Fragment, useMemo, useState } from "react";
import { call } from "../shared";
import { baseOf, canvasBytes, canvasOf, copy, CopyBtn, dirOf, enc, extOf, fmtBytes, loadImage, Picker, readBytes, reveal, saveAs, Seg, stemOf, useStatus, writeTo } from "./util";

type Entry = { path: string; name: string; dir: boolean; size: number; modified: number; depth: number; taken: string | null };

// ================================================================ 1. Batch renamer

export function Renamer() {
  const [dir, setDir] = useState("");
  const [files, setFiles] = useState<Entry[]>([]);
  const [find, setFind] = useState("");
  const [repl, setRepl] = useState("");
  const [pattern, setPattern] = useState("{name}");
  const [start, setStart] = useState(1);
  const [pad, setPad] = useState(2);
  const [kase, setKase] = useState<"keep" | "lower" | "upper" | "title">("keep");
  const [filter, setFilter] = useState("");
  const [undo, setUndo] = useState<[string, string][] | null>(null);
  const st = useStatus();

  const load = async (d: string) => {
    setDir(d);
    const all = await call<Entry[]>("kit_list", { dir: d, deep: false, exif: true });
    setFiles(all.filter((e) => !e.dir));
  };

  let re: RegExp | null = null;
  let bad = "";
  try {
    re = find ? new RegExp(find, "g") : null;
  } catch (e) {
    bad = String((e as Error).message);
  }
  const shown = files.filter((f) => !filter || f.name.toLowerCase().includes(filter.toLowerCase()));
  const plan = shown.map((f, i) => {
    const ext = extOf(f.name);
    let name = stemOf(f.name);
    if (re) name = name.replace(re, repl);
    const date = (f.taken ?? new Date(f.modified).toISOString().slice(0, 19).replace("T", " ").replace(/-/g, ":")).slice(0, 19);
    const [d, t] = date.split(" ");
    let out = pattern
      .replace(/\{name\}/g, name)
      .replace(/\{n\}/g, String(start + i).padStart(pad, "0"))
      .replace(/\{date\}/g, d.replace(/:/g, "-"))
      .replace(/\{time\}/g, (t ?? "").replace(/:/g, "-"))
      .replace(/\{ext\}/g, ext);
    if (kase === "lower") out = out.toLowerCase();
    else if (kase === "upper") out = out.toUpperCase();
    else if (kase === "title") out = out.toLowerCase().replace(/(^|[\s_-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
    out = out.replace(/[\\/:*?"<>|]/g, "_").trim();
    return { from: f, to: ext && !pattern.includes("{ext}") ? `${out}.${ext}` : out };
  });
  const names = plan.map((p) => p.to.toLowerCase());
  const clash = new Set(names.filter((n, i) => names.indexOf(n) !== i));
  const changed = plan.filter((p) => p.to !== p.from.name);

  const apply = () =>
    st.run(async () => {
      if (clash.size) throw new Error("two files would get the same name");
      const pairs = changed.map((p) => [p.from.path, `${dir}\\${p.to}`] as [string, string]);
      const n = await call<number>("kit_rename", { pairs });
      setUndo(pairs.map(([a, b]) => [b, a]));
      await load(dir);
      return `Renamed ${n} file${n === 1 ? "" : "s"}.`;
    });

  return (
    <>
      <Picker label={dir ? baseOf(dir) || dir : "Pick a folder"} kind="folder" hint={dir ? `${files.length} files · click to change` : "Rename everything in it at once"} onPick={(p) => load(p[0])} />
      {dir && (
        <>
          <div className="sp" />
          <div className="kit-row2">
            <input placeholder="Find (regex), e.g. IMG_" value={find} onChange={(e) => setFind(e.target.value)} />
            <input placeholder="Replace with ($1 for groups)" value={repl} onChange={(e) => setRepl(e.target.value)} />
          </div>
          {bad && <p className="small" style={{ color: "var(--tomato)" }}>{bad}</p>}
          <div className="sp" />
          <div className="row">
            <input className="grow" value={pattern} onChange={(e) => setPattern(e.target.value)} title="{name} {n} {date} {time} {ext}" />
            <label className="small muted">from <input type="number" style={{ width: 56 }} value={start} onChange={(e) => setStart(+e.target.value)} /></label>
            <label className="small muted">digits <input type="number" style={{ width: 44 }} min={1} max={6} value={pad} onChange={(e) => setPad(+e.target.value)} /></label>
          </div>
          <p className="small muted">Pattern: {"{name}"} {"{n}"} number · {"{date}"} {"{time}"} when the photo was taken (or modified) · {"{ext}"}</p>
          <div className="row">
            <Seg value={kase} set={setKase} opts={[["keep", "As is"], ["lower", "lower"], ["upper", "UPPER"], ["title", "Title"]]} />
            <input className="grow" placeholder="Only files containing…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <div className="sp" />
          <div className="row">
            <button className="btn pri" disabled={!changed.length || st.busy || clash.size > 0} onClick={apply}>Rename {changed.length}</button>
            {undo && <button className="btn ghost" onClick={() => st.run(async () => { const n = await call<number>("kit_rename", { pairs: undo }); setUndo(null); await load(dir); return `Put back ${n}.`; })}>Undo</button>}
          </div>
          {st.view}
          <table className="kit-table">
            <tbody>
              {plan.slice(0, 300).map((p) => (
                <tr key={p.from.path} style={{ color: clash.has(p.to.toLowerCase()) ? "var(--tomato)" : undefined }}>
                  <td className="muted">{p.from.name}</td>
                  <td>{p.to === p.from.name ? "" : `→ ${p.to}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

// ================================================================ 2. Metadata scrubber

/** JPEG without EXIF/XMP/comments (keeps the colour profile). Returns null when it must be redrawn (rotated photos). */
function scrubJpeg(b: Uint8Array): { out: Uint8Array; removed: string[] } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error("not a JPEG");
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  const removed: string[] = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) break;
    const m = b[i + 1];
    if (m === 0xda) break; // image data from here on
    const len = (b[i + 2] << 8) | b[i + 3];
    const seg = b.subarray(i, i + 2 + len);
    const id = String.fromCharCode(...seg.subarray(4, 16));
    if (m === 0xe1 && id.startsWith("Exif")) {
      // Orientation tag 0x0112: if the photo is turned, drop to a redraw.
      const t = seg.subarray(10);
      const le = t[0] === 0x49;
      const u16 = (o: number) => (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]);
      const u32 = (o: number) => (le ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16)) + t[o + 3] * 2 ** 24 : t[o] * 2 ** 24 + ((t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3]));
      try {
        const ifd = u32(4);
        const n = u16(ifd);
        for (let k = 0; k < n; k++) {
          const e = ifd + 2 + k * 12;
          if (u16(e) === 0x0112 && u16(e + 8) > 1) return null;
        }
      } catch {}
      removed.push("EXIF (camera, GPS, dates)");
    } else if (m === 0xe1) removed.push("XMP");
    else if (m === 0xfe) removed.push("comment");
    else if (m >= 0xe3 && m <= 0xef) removed.push(`APP${m - 0xe0}`);
    else keep.push(seg); // APP0 JFIF, APP2 ICC profile, tables, frame
    i += 2 + len;
  }
  keep.push(b.subarray(i));
  const out = new Uint8Array(keep.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const k of keep) {
    out.set(k, o);
    o += k.length;
  }
  return { out, removed: [...new Set(removed)] };
}

function scrubPng(b: Uint8Array) {
  const sig = b.subarray(0, 8);
  const parts: Uint8Array[] = [sig];
  const removed: string[] = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    const all = b.subarray(i, i + 12 + len);
    if (["tEXt", "zTXt", "iTXt", "eXIf", "tIME"].includes(type)) removed.push(type);
    else parts.push(all);
    i += 12 + len;
  }
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return { out, removed: [...new Set(removed)] };
}

function scrubWebp(b: Uint8Array) {
  const parts: Uint8Array[] = [];
  const removed: string[] = [];
  let i = 12;
  let vp8x = -1;
  while (i + 8 <= b.length) {
    const type = String.fromCharCode(...b.subarray(i, i + 4));
    const len = b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24);
    const all = b.slice(i, i + 8 + len + (len & 1));
    if (type === "EXIF" || type === "XMP ") removed.push(type.trim());
    else {
      if (type === "VP8X") vp8x = parts.length;
      parts.push(all);
    }
    i += 8 + len + (len & 1);
  }
  if (vp8x >= 0) parts[vp8x][8] &= ~(0x08 | 0x04); // no EXIF / XMP flags
  const size = parts.reduce((s, x) => s + x.length, 0);
  const out = new Uint8Array(12 + size);
  out.set(b.subarray(0, 12));
  const riff = size + 4;
  out[4] = riff & 255;
  out[5] = (riff >> 8) & 255;
  out[6] = (riff >> 16) & 255;
  out[7] = (riff >>> 24) & 255;
  let o = 12;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return { out, removed };
}

/** Blanks the PDF's author/title/producer... and XMP in place (same length, so nothing shifts). */
function scrubPdf(b: Uint8Array) {
  const s = new TextDecoder("latin1").decode(b);
  const out = b.slice();
  const removed = new Set<string>();
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) out[k] = 0x20;
  };
  const re = /\/(Author|Creator|Producer|Title|Subject|Keywords|Company|SourceModified)\s*(\((?:\\[\s\S]|[^\\)])*\)|<[0-9A-Fa-f\s]*>)/g;
  for (let m; (m = re.exec(s)); ) {
    const v = m[2];
    const at = m.index + m[0].length - v.length;
    if (v.length > 2) {
      blank(at + 1, at + v.length - 1);
      if (v[0] === "<") for (let k = at + 1; k < at + v.length - 1; k++) out[k] = 0x30; // hex stays hex
      removed.add(m[1]);
    }
  }
  const x = /<\?xpacket begin[\s\S]*?<\?xpacket end[^>]*>/g;
  for (let m; (m = x.exec(s)); ) {
    blank(m.index, m.index + m[0].length);
    removed.add("XMP");
  }
  return { out, removed: [...removed] };
}

export function Scrubber() {
  const [log, setLog] = useState<string[]>([]);
  const st = useStatus();
  const go = (paths: string[]) =>
    st.run(async () => {
      const lines: string[] = [];
      for (const p of paths) {
        const ext = extOf(p);
        try {
          const b = await readBytes(p);
          let r: { out: Uint8Array; removed: string[] } | null;
          if (ext === "jpg" || ext === "jpeg") {
            r = scrubJpeg(b);
            if (!r) {
              // Turned photo: redraw it upright (EXIF goes with it).
              const img = await loadImage(p);
              const c = canvasOf(img.width, img.height);
              c.getContext("2d")!.drawImage(img, 0, 0);
              r = { out: await canvasBytes(c, "image/jpeg", 0.95), removed: ["EXIF (redrawn upright)"] };
            }
          } else if (ext === "png") r = scrubPng(b);
          else if (ext === "webp") r = scrubWebp(b);
          else if (ext === "pdf") r = scrubPdf(b);
          else throw new Error("only JPG, PNG, WebP and PDF");
          const out = await writeTo(dirOf(p), `${stemOf(p)}-clean.${ext}`, r.out);
          lines.push(`${baseOf(p)} → ${baseOf(out)}: ${r.removed.length ? `removed ${r.removed.join(", ")}` : "nothing to remove"}`);
        } catch (e) {
          lines.push(`${baseOf(p)}: ${(e as Error).message}`);
        }
      }
      setLog(lines);
      return `${paths.length} file${paths.length === 1 ? "" : "s"} checked. The originals are untouched; clean copies end in -clean.`;
    });
  return (
    <>
      <p className="small muted">Strips camera, GPS, author and editing details before you share a file. Saves a clean copy beside each one.</p>
      <Picker label="Pick photos or PDFs" exts={["jpg", "jpeg", "png", "webp", "pdf"]} onPick={go} />
      {st.view}
      {log.map((l) => <p key={l} className="small">{l}</p>)}
    </>
  );
}

// ================================================================ 3. Folder tree

type Node = { e: Entry; kids: Node[]; size: number };

function buildTree(root: string, list: Entry[]): Node {
  const top: Node = { e: { path: root, name: baseOf(root) || root, dir: true, size: 0, modified: 0, depth: -1, taken: null }, kids: [], size: 0 };
  const stack: Node[] = [top];
  for (const e of list) {
    while (stack.length > e.depth + 1) stack.pop();
    const n: Node = { e, kids: [], size: e.size };
    stack[stack.length - 1].kids.push(n);
    if (e.dir) stack.push(n);
  }
  const sum = (n: Node): number => (n.size = n.e.dir ? n.kids.reduce((s, k) => s + sum(k), 0) : n.e.size);
  sum(top);
  return top;
}

export function FolderTree() {
  const [root, setRoot] = useState("");
  const [list, setList] = useState<Entry[]>([]);
  const [fmt, setFmt] = useState<"ascii" | "md" | "csv">("ascii");
  const [depth, setDepth] = useState(3);
  const [sizes, setSizes] = useState(true);
  const [filesToo, setFilesToo] = useState(true);
  const st = useStatus();
  const load = (d: string) =>
    st.run(async () => {
      setRoot(d);
      const l = await call<Entry[]>("kit_list", { dir: d, deep: true, exif: false });
      setList(l);
      return `${l.length.toLocaleString()} items${l.length >= 50000 ? " (stopped at 50 000)" : ""}`;
    });
  const text = useMemo(() => {
    if (!root) return "";
    const t = buildTree(root, list);
    const lines: string[] = [];
    const sz = (n: Node) => (sizes ? ` (${fmtBytes(n.size)})` : "");
    if (fmt === "csv") {
      lines.push("path,type,bytes,modified");
      const walk = (n: Node) => n.kids.forEach((k) => {
        if (k.e.depth < depth && (k.e.dir || filesToo)) lines.push(`"${k.e.path.replace(/"/g, '""')}",${k.e.dir ? "folder" : "file"},${k.size},${new Date(k.e.modified).toISOString()}`);
        walk(k);
      });
      walk(t);
    } else if (fmt === "md") {
      lines.push(`**${t.e.name}/**${sz(t)}`);
      const walk = (n: Node, d: number) => n.kids.forEach((k) => {
        if (d >= depth || (!k.e.dir && !filesToo)) return;
        lines.push(`${"  ".repeat(d)}- ${k.e.dir ? `**${k.e.name}/**` : k.e.name}${sz(k)}`);
        walk(k, d + 1);
      });
      walk(t, 0);
    } else {
      lines.push(`${t.e.name}/${sz(t)}`);
      const walk = (n: Node, pre: string, d: number) => {
        const kids = n.kids.filter((k) => k.e.dir || filesToo);
        kids.forEach((k, i) => {
          if (d >= depth) return;
          const last = i === kids.length - 1;
          lines.push(`${pre}${last ? "└── " : "├── "}${k.e.name}${k.e.dir ? "/" : ""}${sz(k)}`);
          walk(k, pre + (last ? "    " : "│   "), d + 1);
        });
      };
      walk(t, "", 0);
    }
    return lines.slice(0, 20000).join("\n");
  }, [root, list, fmt, depth, sizes, filesToo]);
  return (
    <>
      <Picker label={root ? root : "Pick a folder"} kind="folder" onPick={(p) => load(p[0])} />
      {st.view}
      {root && (
        <>
          <div className="row wrap">
            <Seg value={fmt} set={setFmt} opts={[["ascii", "Tree"], ["md", "Markdown"], ["csv", "CSV"]]} />
            <label className="small">Depth <input type="number" min={1} max={30} style={{ width: 50 }} value={depth} onChange={(e) => setDepth(+e.target.value)} /></label>
            <label className="small"><input type="checkbox" checked={sizes} onChange={(e) => setSizes(e.target.checked)} /> sizes</label>
            <label className="small"><input type="checkbox" checked={filesToo} onChange={(e) => setFilesToo(e.target.checked)} /> files</label>
          </div>
          <div className="row">
            <CopyBtn text={text} />
            <button className="btn" onClick={() => saveAs(`${baseOf(root) || "tree"}.${fmt === "csv" ? "csv" : fmt === "md" ? "md" : "txt"}`, enc(text))}>Save</button>
          </div>
          <textarea className="kit-out" readOnly value={text} style={{ minHeight: 260 }} />
        </>
      )}
    </>
  );
}

// ================================================================ 4. CSV / JSON / YAML

export function parseCsv(t: string, sep = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') (f += '"'), i++;
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === sep) row.push(f), (f = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(f), rows.push(row), (row = []), (f = "");
    } else f += c;
  }
  if (f || row.length) row.push(f), rows.push(row);
  return rows.filter((r) => r.length > 1 || r[0] !== "");
}
const csvCell = (v: unknown) => {
  const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const scalar = (s: string): unknown => {
  const t = s.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(t)) return Number(t);
  if (/^".*"$/.test(t)) return JSON.parse(t);
  if (/^'.*'$/.test(t)) return t.slice(1, -1).replace(/''/g, "'");
  if (/^[[{]/.test(t)) {
    try {
      return JSON.parse(t.replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":').replace(/'/g, '"'));
    } catch {}
  }
  return t;
};
/** A small YAML reader: mappings, lists, scalars, inline [..]/{..}, | and > blocks. Enough for configs. */
export function parseYaml(src: string): unknown {
  const lines = src.split(/\r?\n/).map((l) => l.replace(/\s+#.*$/, "")).filter((l) => l.trim() && !/^\s*#/.test(l) && l.trim() !== "---");
  let i = 0;
  const ind = (l: string) => l.length - l.trimStart().length;
  const block = (min: number): unknown => {
    if (i >= lines.length) return null;
    const base = ind(lines[i]);
    if (base < min) return null;
    if (lines[i].trimStart().startsWith("- ") || lines[i].trim() === "-") {
      const arr: unknown[] = [];
      while (i < lines.length && ind(lines[i]) === base && lines[i].trimStart().startsWith("-")) {
        const rest = lines[i].trimStart().slice(1).trimStart();
        if (!rest) {
          i++;
          arr.push(block(base + 1));
        } else if (/^[^"'[{][^:]*:(\s|$)/.test(rest)) {
          // "- key: value" starts a mapping indented past the dash
          lines[i] = " ".repeat(base + 2) + rest;
          arr.push(block(base + 1));
        } else {
          i++;
          arr.push(scalar(rest));
        }
      }
      return arr;
    }
    const obj: Record<string, unknown> = {};
    while (i < lines.length && ind(lines[i]) === base) {
      const m = /^\s*("[^"]*"|'[^']*'|[^:]+?)\s*:(\s+(.*))?$/.exec(lines[i]);
      if (!m) throw new Error(`can't read line: ${lines[i].trim()}`);
      const key = String(scalar(m[1]));
      const v = (m[3] ?? "").trim();
      i++;
      if (v === "|" || v === ">" || v === "|-" || v === ">-") {
        const out: string[] = [];
        while (i < lines.length && ind(lines[i]) > base) out.push(lines[i++].trim());
        obj[key] = v.startsWith("|") ? out.join("\n") : out.join(" ");
      } else if (v) obj[key] = scalar(v);
      else obj[key] = i < lines.length && ind(lines[i]) > base ? block(base + 1) : i < lines.length && ind(lines[i]) === base && lines[i].trimStart().startsWith("-") ? block(base) : null;
    }
    return obj;
  };
  return block(0);
}
export function toYaml(v: unknown, d = 0): string {
  const pad = "  ".repeat(d);
  const sc = (x: unknown) => {
    if (x == null) return "null";
    if (typeof x === "string") return /^[\w./ -]+$/.test(x) && !/^(true|false|null|-?\d)/.test(x) && x.trim() === x && x ? x : JSON.stringify(x);
    return String(x);
  };
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    return v.map((x) => (x && typeof x === "object" && !(Array.isArray(x) && !x.length) ? `${pad}-\n${toYaml(x, d + 1)}` : `${pad}- ${sc(x)}`)).join("\n");
  }
  if (v && typeof v === "object") {
    const e = Object.entries(v);
    if (!e.length) return `${pad}{}`;
    return e.map(([k, x]) => (x && typeof x === "object" && Object.keys(x).length ? `${pad}${sc(k)}:\n${toYaml(x, d + 1)}` : `${pad}${sc(k)}: ${x && typeof x === "object" ? (Array.isArray(x) ? "[]" : "{}") : sc(x)}`)).join("\n");
  }
  return pad + sc(v);
}

function Tree({ v, k, open = true }: { v: unknown; k?: string; open?: boolean }) {
  if (v && typeof v === "object") {
    const e = Object.entries(v);
    return (
      <details open={open} style={{ marginLeft: k == null ? 0 : 12 }}>
        <summary className="small"><b>{k ?? "root"}</b> <span className="muted">{Array.isArray(v) ? `[${e.length}]` : `{${e.length}}`}</span></summary>
        {e.slice(0, 500).map(([kk, vv]) => <Tree key={kk} k={kk} v={vv} open={false} />)}
      </details>
    );
  }
  return <div className="small" style={{ marginLeft: 12 }}><b>{k}</b>: <code>{JSON.stringify(v)}</code></div>;
}

export function DataTool() {
  const [src, setSrc] = useState("");
  const [to, setTo] = useState<"json" | "min" | "yaml" | "csv">("json");
  const [view, setView] = useState<"text" | "tree">("text");
  const parsed = useMemo((): { v: unknown; kind: string; err?: string } => {
    const t = src.trim();
    if (!t) return { v: null, kind: "" };
    try {
      if (/^[[{]/.test(t)) return { v: JSON.parse(t), kind: "JSON" };
    } catch (e) {
      return { v: null, kind: "JSON", err: (e as Error).message };
    }
    const first = t.split(/\r?\n/)[0];
    const sep = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
    if (first.split(sep).length > 1 && !/:\s/.test(first)) {
      const rows = parseCsv(t, sep);
      const head = rows[0];
      return { v: rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, scalar(r[i] ?? "")]))), kind: sep === "\t" ? "TSV" : "CSV" };
    }
    try {
      return { v: parseYaml(t), kind: "YAML" };
    } catch (e) {
      return { v: null, kind: "YAML", err: (e as Error).message };
    }
  }, [src]);
  const out = useMemo(() => {
    if (parsed.err || parsed.v == null) return "";
    if (to === "json") return JSON.stringify(parsed.v, null, 2);
    if (to === "min") return JSON.stringify(parsed.v);
    if (to === "yaml") return toYaml(parsed.v);
    const rows = Array.isArray(parsed.v) ? parsed.v : [parsed.v];
    const cols = [...new Set(rows.flatMap((r) => (r && typeof r === "object" ? Object.keys(r) : ["value"])))];
    return [cols.map(csvCell).join(","), ...rows.map((r) => cols.map((c) => csvCell(r && typeof r === "object" ? (r as Record<string, unknown>)[c] : r)).join(","))].join("\n");
  }, [parsed, to]);
  return (
    <>
      <div className="row">
        <span className="small muted grow">{parsed.kind ? `Reads as ${parsed.kind}` : "Paste JSON, CSV, TSV or YAML"}</span>
        <button className="btn ghost" onClick={async () => { const [p] = await (await import("./util")).pick("file", ["json", "csv", "tsv", "yaml", "yml", "txt"]); if (p) setSrc(new TextDecoder().decode(await readBytes(p))); }}>Open file</button>
      </div>
      <textarea className="kit-out" style={{ minHeight: 140 }} value={src} onChange={(e) => setSrc(e.target.value)} placeholder='{"name": "Kiwiti"}' />
      {parsed.err && <p className="small" style={{ color: "var(--tomato)" }}>{parsed.err}</p>}
      <div className="row wrap">
        <Seg value={view} set={setView} opts={[["text", "Convert"], ["tree", "Tree"]]} />
        {view === "text" && <Seg value={to} set={setTo} opts={[["json", "JSON"], ["min", "Minified"], ["yaml", "YAML"], ["csv", "CSV"]]} />}
      </div>
      {view === "tree" ? (parsed.v != null && <Tree v={parsed.v} />) : (
        <>
          <textarea className="kit-out" readOnly value={out} style={{ minHeight: 160 }} />
          <div className="row"><CopyBtn text={out} /><button className="btn" disabled={!out} onClick={() => saveAs(`data.${to === "min" ? "json" : to}`, enc(out))}>Save</button></div>
        </>
      )}
    </>
  );
}

// ================================================================ 5. Zip peek

type ZipEntry = { name: string; size: number; csize: number; method: number; off: number };

function readZip(b: Uint8Array): ZipEntry[] {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("not a zip file");
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let k = 0; k < n && p + 46 <= b.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    out.push({ name: dec.decode(b.subarray(p + 46, p + 46 + nl)), size, csize, method, off });
    p += 46 + nl + xl + cl;
  }
  return out;
}

async function unzipOne(b: Uint8Array, z: ZipEntry): Promise<Uint8Array> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const start = z.off + 30 + dv.getUint16(z.off + 26, true) + dv.getUint16(z.off + 28, true);
  const data = b.subarray(start, start + z.csize);
  if (z.method === 0) return data.slice();
  if (z.method !== 8) throw new Error("this file uses a compression Kiwiti can't open");
  const s = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

const IMG = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"];

/** Text has no NUL bytes and few control characters in its first 4 KB. */
function looksBinary(d: Uint8Array) {
  const n = Math.min(d.length, 4096);
  let odd = 0;
  for (let i = 0; i < n; i++) {
    const c = d[i];
    if (c === 0) return true;
    if (c < 9 || (c > 13 && c < 32)) odd++;
  }
  return odd > n * 0.1;
}

function hexDump(d: Uint8Array) {
  const rows: string[] = [];
  for (let i = 0; i < d.length; i += 16) {
    const row = Array.from(d.subarray(i, i + 16));
    const hex = row.map((b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(47);
    const txt = row.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    rows.push(`${i.toString(16).padStart(6, "0")}  ${hex}  ${txt}`);
  }
  return rows.join("\n");
}

export function ZipPeek() {
  const [path, setPath] = useState("");
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [list, setList] = useState<ZipEntry[]>([]);
  const [q, setQ] = useState("");
  const [peek, setPeek] = useState<{ key: string; text?: string; img?: string; note?: string } | null>(null);
  const st = useStatus();
  const open = (p: string) =>
    st.run(async () => {
      const b = await readBytes(p);
      const l = readZip(b);
      setPath(p);
      setBytes(b);
      setList(l);
      setPeek(null);
      return `${l.filter((x) => !x.name.endsWith("/")).length} files · ${fmtBytes(l.reduce((s, x) => s + x.size, 0))} unpacked`;
    });
  const show = (z: ZipEntry) => {
    if (peek?.key === z.name + z.off) return setPeek(null); // second click folds it away
    return st.run(async () => {
      const d = await unzipOne(bytes!, z);
      const ext = extOf(z.name);
      const key = z.name + z.off;
      if (IMG.includes(ext)) setPeek({ key, img: URL.createObjectURL(new Blob([d as BlobPart], { type: ext === "svg" ? "image/svg+xml" : `image/${ext === "jpg" ? "jpeg" : ext}` })) });
      else if (looksBinary(d)) setPeek({ key, text: hexDump(d.subarray(0, 512)) + (d.length > 512 ? "\n…" : ""), note: "Not text, so here are its first bytes." });
      else setPeek({ key, text: new TextDecoder().decode(d.subarray(0, 60000)) + (d.length > 60000 ? "\n…" : "") });
      return `${z.name} · ${fmtBytes(z.size)}`;
    });
  };
  const extract = (z: ZipEntry) => st.run(async () => {
    const p = await saveAs(baseOf(z.name), await unzipOne(bytes!, z));
    return p ? `Saved ${p}` : "Cancelled";
  });
  const shown = list.filter((z) => !z.name.endsWith("/") && z.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Picker label={path ? baseOf(path) : "Pick a zip"} kind="file" exts={["zip", "docx", "xlsx", "pptx", "epub", "jar", "apk", "odt"]} hint="Also opens Word, Excel, PowerPoint and EPUB files (they're zips)" onPick={(p) => open(p[0])} />
      {st.view}
      {list.length > 0 && (
        <>
          <input placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%" }} />
          <table className="kit-table">
            <tbody>
              {shown.slice(0, 400).map((z) => {
                const open = peek?.key === z.name + z.off;
                return (
                  <Fragment key={z.name + z.off}>
                    <tr>
                      <td style={{ wordBreak: "break-all" }}>{z.name}</td>
                      <td className="muted">{fmtBytes(z.size)}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <button className="btn ghost" onClick={() => show(z)}>{open ? "Close" : "Peek"}</button>
                        <button className="btn ghost" onClick={() => extract(z)}>Save</button>
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={3}>
                          {peek.note && <div className="muted">{peek.note}</div>}
                          {peek.img ? <img src={peek.img} alt={z.name} style={{ maxWidth: "100%", maxHeight: 320, imageRendering: "auto" }} /> : <textarea className="kit-out" readOnly value={peek.text} style={{ minHeight: 200 }} />}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

// ================================================================ 6. Hashes

type Hashes = { sha256: string; md5: string; blake3: string; size: number };

export function Hasher() {
  const [rows, setRows] = useState<{ path: string; h?: Hashes; err?: string }[]>([]);
  const [expect, setExpect] = useState("");
  const st = useStatus();
  const go = (paths: string[]) =>
    st.run(async () => {
      const out: typeof rows = paths.map((path) => ({ path }));
      setRows([...out]);
      for (const r of out) {
        try {
          r.h = await call<Hashes>("kit_hash", { path: r.path });
        } catch (e) {
          r.err = String(e);
        }
        setRows([...out]);
      }
    });
  const want = expect.trim().toLowerCase();
  return (
    <>
      <Picker label="Pick files to hash" onPick={go} hint="SHA-256, MD5 and BLAKE3, computed on this laptop" />
      <div className="sp" />
      <input style={{ width: "100%" }} placeholder="Paste the expected hash to check a download" value={expect} onChange={(e) => setExpect(e.target.value)} />
      {st.view}
      {rows.map((r) => (
        <div key={r.path} className="list">
          <b className="small">{baseOf(r.path)} {r.h && <span className="muted">· {fmtBytes(r.h.size)}</span>}</b>
          {r.err && <p className="small">{r.err}</p>}
          {r.h && (["sha256", "md5", "blake3"] as const).map((k) => (
            <div key={k} className="row li" style={{ background: want && r.h![k] === want ? "#7ed95733" : undefined }}>
              <span className="small muted" style={{ width: 56 }}>{k.toUpperCase()}</span>
              <code className="grow small" style={{ wordBreak: "break-all", userSelect: "text" }}>{r.h![k]}</code>
              <button className="btn ghost" onClick={() => copy(r.h![k])}>Copy</button>
            </div>
          ))}
          {r.h && want && <p className="small">{(["sha256", "md5", "blake3"] as const).some((k) => r.h![k] === want) ? "Matches." : "Doesn't match any of these."}</p>}
        </div>
      ))}
    </>
  );
}

// ================================================================ 7. Cleanup (dead files, empty folders, duplicates)

const TEMP = /(^~\$|\.tmp$|\.temp$|\.crdownload$|\.part$|\.partial$|\.bak$|^thumbs\.db$|\.ds_store$|^\._)/i;
type Found = { path: string; why: string; size: number };

export function Cleanup() {
  const [root, setRoot] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [old, setOld] = useState(365);
  const st = useStatus();
  const scan = (d: string) =>
    st.run(async () => {
      setRoot(d);
      const l = await call<Entry[]>("kit_list", { dir: d, deep: true, exif: false });
      const out: Found[] = [];
      // Empty folders: nothing under them at all.
      const used = new Set<string>();
      for (const e of l) if (!e.dir) for (let p = dirOf(e.path); p.length >= d.length && !used.has(p); p = dirOf(p)) used.add(p);
      for (const e of l) if (e.dir && !used.has(e.path) && !l.some((x) => x.dir && x.path !== e.path && x.path.startsWith(e.path + "\\") && used.has(x.path))) out.push({ path: e.path, why: "Empty folder", size: 0 });
      const files = l.filter((e) => !e.dir);
      for (const e of files) {
        if (e.size === 0) out.push({ path: e.path, why: "Empty file", size: 0 });
        else if (TEMP.test(e.name)) out.push({ path: e.path, why: "Temporary / leftover", size: e.size });
        else if (Date.now() - e.modified > old * 864e5 && e.size > 50 << 20) out.push({ path: e.path, why: `Big, untouched ${old}+ days`, size: e.size });
      }
      // Duplicates: same size first, then same BLAKE3.
      const bySize = new Map<number, Entry[]>();
      for (const e of files) if (e.size > 1024) bySize.set(e.size, [...(bySize.get(e.size) ?? []), e]);
      const groups = [...bySize.values()].filter((g) => g.length > 1).slice(0, 400);
      let n = 0;
      for (const g of groups) {
        const byHash = new Map<string, Entry[]>();
        for (const e of g) {
          st.setMsg(`Comparing possible duplicates… ${++n}`);
          const h = await call<Hashes>("kit_hash", { path: e.path, only: "blake3" }).catch(() => null);
          if (h) byHash.set(h.blake3, [...(byHash.get(h.blake3) ?? []), e]);
        }
        for (const same of byHash.values()) {
          if (same.length < 2) continue;
          // Keep the oldest; the newer copies are the suggestions.
          same.sort((a, b) => a.modified - b.modified);
          for (const e of same.slice(1)) out.push({ path: e.path, why: `Duplicate of ${baseOf(same[0].path)}`, size: e.size });
        }
      }
      setFound(out);
      setSel(new Set(out.filter((f) => !f.why.startsWith("Big")).map((f) => f.path)));
      return out.length ? `${out.length} things found. Nothing is removed until you press the button.` : "Nothing to clean. Tidy!";
    });
  const total = found.filter((f) => sel.has(f.path)).reduce((s, f) => s + f.size, 0);
  const recycle = () => {
    if (!confirm(`Move ${sel.size} items (${fmtBytes(total)}) to the Recycle Bin? You can restore them from there.`)) return;
    st.run(async () => {
      await call("kit_recycle", { paths: [...sel] });
      setFound((f) => f.filter((x) => !sel.has(x.path)));
      const n = sel.size;
      setSel(new Set());
      return `Moved ${n} to the Recycle Bin.`;
    });
  };
  return (
    <>
      <Picker label={root || "Pick a folder to check"} kind="folder" hint="Finds empty folders, empty and leftover files, duplicates and big old files" onPick={(p) => scan(p[0])} />
      <label className="small muted">“Old” means untouched for <input type="number" style={{ width: 60 }} value={old} onChange={(e) => setOld(+e.target.value)} /> days</label>
      {st.view}
      {found.length > 0 && (
        <>
          <div className="row">
            <button className="btn danger" disabled={!sel.size || st.busy} onClick={recycle}>Recycle {sel.size} ({fmtBytes(total)})</button>
            <button className="btn ghost" onClick={() => setSel(new Set(found.map((f) => f.path)))}>All</button>
            <button className="btn ghost" onClick={() => setSel(new Set())}>None</button>
          </div>
          <table className="kit-table">
            <tbody>
              {found.slice(0, 1000).map((f) => (
                <tr key={f.path}>
                  <td><input type="checkbox" checked={sel.has(f.path)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n; })} /></td>
                  <td style={{ wordBreak: "break-all" }} title={f.path} onDoubleClick={() => reveal(f.path)}>{f.path.slice(root.length + 1) || f.path}</td>
                  <td className="muted small">{f.why}</td>
                  <td className="muted small">{f.size ? fmtBytes(f.size) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

// ================================================================ 8. Watermark

export function Watermark() {
  const [text, setText] = useState("CONFIDENTIAL");
  const [opacity, setOpacity] = useState(0.18);
  const [size, setSize] = useState(6);
  const [layout, setLayout] = useState<"diag" | "tile" | "corner">("diag");
  const [color, setColor] = useState("#808080");
  const st = useStatus();
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [number, number, number];
  const go = (paths: string[]) =>
    st.run(async () => {
      const done: string[] = [];
      const pdfs = paths.filter((p) => extOf(p) === "pdf");
      if (pdfs.length) done.push(...(await call<string[]>("pdf_stamp", { paths: pdfs, text, size: size * 12, opacity, color: rgb })));
      for (const p of paths.filter((x) => extOf(x) !== "pdf")) {
        const img = await loadImage(p);
        const c = canvasOf(img.width, img.height);
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0);
        const fs = Math.max(10, (Math.min(c.width, c.height) * size) / 100);
        g.font = `700 ${fs}px "Segoe UI", sans-serif`;
        g.fillStyle = color;
        g.globalAlpha = opacity;
        g.textAlign = "center";
        g.textBaseline = "middle";
        const ang = -Math.atan2(c.height, c.width);
        if (layout === "diag") {
          g.translate(c.width / 2, c.height / 2);
          g.rotate(ang);
          g.fillText(text, 0, 0);
        } else if (layout === "corner") {
          g.textAlign = "right";
          g.textBaseline = "bottom";
          g.fillText(text, c.width - fs * 0.6, c.height - fs * 0.5);
        } else {
          const w = g.measureText(text).width + fs * 2;
          g.rotate(-Math.PI / 8);
          for (let y = -c.height; y < c.height * 2; y += fs * 3) for (let x = -c.width; x < c.width * 2; x += w) g.fillText(text, x + ((y / (fs * 3)) % 2) * (w / 2), y);
        }
        const ext = extOf(p);
        const type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
        const outExt = type === "image/jpeg" ? "jpg" : type === "image/webp" ? "webp" : "png";
        done.push(await writeTo(dirOf(p), `${stemOf(p)}-watermarked.${outExt}`, await canvasBytes(c, type, 0.92)));
      }
      return `Saved ${done.length}: ${done.map(baseOf).join(", ")}`;
    });
  return (
    <>
      <div className="row">
        <input className="grow" value={text} onChange={(e) => setText(e.target.value)} />
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      </div>
      <div className="row wrap">
        <Seg value={layout} set={setLayout} opts={[["diag", "Across"], ["tile", "Tiled"], ["corner", "Corner"]]} />
        <label className="small">Size <input type="range" min={2} max={16} value={size} onChange={(e) => setSize(+e.target.value)} /></label>
        <label className="small">Strength <input type="range" min={0.05} max={0.8} step={0.01} value={opacity} onChange={(e) => setOpacity(+e.target.value)} /></label>
      </div>
      <p className="small muted">PDFs always get one line across each page. Copies are saved beside the originals.</p>
      <Picker label="Pick images or PDFs" exts={["png", "jpg", "jpeg", "webp", "pdf", "heic", "bmp"]} onPick={go} />
      {st.view}
    </>
  );
}
