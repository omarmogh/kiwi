/**
 * Kiwi Reader: a light PDF reader. Pages are drawn by Pdfium in Rust and
 * only the pages on screen exist in the page, so a 3000-page book scrolls
 * as lightly as a leaflet.
 */
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, inTauri, useStore } from "../tools/shared";
import "./reader.css";

type Toc = { title: string; page: number; depth: number };
type Doc = { path: string; title: string; pages: number; sizes: [number, number][]; outline: Toc[] };
type Seg = { x: number; y: number; w: number; h: number; t: string };
type Found = { page: number; rects: [number, number, number, number][]; snippet: string };
type Recent = { path: string; title: string; page: number; pages: number; at: number };
type Book = { id: number; title: string; path: string; pages: number; status: string };
type LibHit = { title: string; page: number; text: string; path: string };
type Saved = { recent: Recent[]; marks: Record<string, number[]>; theme: Theme };
type Theme = "light" | "sepia" | "night";

const GAP = 14;
const THUMB = 132;
const img = (path: string, i: number, w: number) => `http://kpdf.localhost/p?f=${encodeURIComponent(path)}&i=${i}&w=${w}`;
const bucket = (px: number) => Math.ceil(px / 150) * 150;

function App() {
  const [saved, setSaved, ready] = useStore<Saved>("reader", { recent: [], marks: {}, theme: "light" });
  const [doc, setDoc] = useState<Doc | null>(null);
  const [start, setStart] = useState(0);
  const [error, setError] = useState("");

  const open = useCallback(async (path: string, page?: number) => {
    setError("");
    try {
      const d = await call<Doc>("reader_open", { path });
      setSaved((s) => {
        const old = s.recent.find((r) => r.path === path);
        setStart(Math.min(d.pages, Math.max(1, page ?? old?.page ?? 1)) - 1);
        const r: Recent = { path, title: d.title, page: page ?? old?.page ?? 1, pages: d.pages, at: Date.now() };
        return { ...s, recent: [r, ...s.recent.filter((x) => x.path !== path)].slice(0, 40) };
      });
      setDoc(d);
      if (inTauri) import("@tauri-apps/api/window").then((m) => m.getCurrentWindow().setTitle(`${d.title} · Kiwi Reader`));
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // Files sent by Explorer / the library, now and later; files dropped on the window.
  useEffect(() => {
    if (!inTauri || !ready) return;
    const take = () => call<[string, number] | null>("reader_pending").then((p) => p && open(p[0], p[1]));
    take();
    const offs: Promise<() => void>[] = [];
    offs.push(import("@tauri-apps/api/event").then((m) => m.listen("reader://open", take)));
    offs.push(
      import("@tauri-apps/api/webview").then((m) =>
        m.getCurrentWebview().onDragDropEvent((e) => {
          if (e.payload.type !== "drop") return;
          const f = e.payload.paths.find((p) => p.toLowerCase().endsWith(".pdf"));
          if (f) open(f);
        }),
      ),
    );
    return () => offs.forEach((o) => o.then((f) => f()));
  }, [ready]);

  useEffect(() => {
    document.documentElement.dataset.theme = saved.theme;
  }, [saved.theme]);

  const pick = async () => {
    const p = await call<string | null>("reader_pick");
    if (p) open(p);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "o") (e.preventDefault(), pick());
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  if (!ready && inTauri) return null;
  if (doc)
    return (
      <Reader
        key={doc.path}
        doc={doc}
        start={start}
        saved={saved}
        setSaved={setSaved}
        home={() => {
          setDoc(null);
          if (inTauri) import("@tauri-apps/api/window").then((m) => m.getCurrentWindow().setTitle("Kiwi Reader"));
        }}
      />
    );
  return <Home saved={saved} setSaved={setSaved} open={open} pick={pick} error={error} />;
}

// ---------------------------------------------------------------- home

function Home({ saved, setSaved, open, pick, error }: { saved: Saved; setSaved: (f: (s: Saved) => Saved) => void; open: (p: string, page?: number) => void; pick: () => void; error: string }) {
  const [books, setBooks] = useState<Book[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<LibHit[]>([]);
  const [isDefault, setIsDefault] = useState(true);
  useEffect(() => {
    if (!inTauri) return;
    call<Book[]>("library_list").then((b) => setBooks(b.filter((x) => x.path.toLowerCase().endsWith(".pdf")))).catch(() => {});
    call<boolean>("reader_is_default").then(setIsDefault);
    const f = () => call<boolean>("reader_is_default").then(setIsDefault);
    addEventListener("focus", f);
    return () => removeEventListener("focus", f);
  }, []);
  useEffect(() => {
    if (q.trim().length < 3) return setHits([]);
    const t = setTimeout(() => call<LibHit[]>("reader_search", { q }).then(setHits).catch(() => setHits([])), 250);
    return () => clearTimeout(t);
  }, [q]);

  const ql = q.trim().toLowerCase();
  const recent = saved.recent.filter((r) => !ql || r.title.toLowerCase().includes(ql));
  const lib = books.filter((b) => !ql || b.title.toLowerCase().includes(ql));
  const [first, ...rest] = recent;
  const forget = (p: string) => setSaved((s) => ({ ...s, recent: s.recent.filter((r) => r.path !== p) }));

  return (
    <div className="home">
      <header>
        <div className="brand">
          <span className="logo">🦜</span>
          <div>
            <b>Kiwi Reader</b>
            <small>{saved.recent.length ? `${saved.recent.length} recent · ${books.length} in your library` : "Light, quick, yours"}</small>
          </div>
        </div>
        <input className="search" placeholder="Search titles, or words inside your library…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <button className="btn pri" onClick={pick}>Open PDF</button>
      </header>
      {error && <div className="err">{error}</div>}
      {!isDefault && inTauri && (
        <div className="banner">
          <div>
            <b>Open every PDF in Kiwi</b>
            <span>Double-click a PDF anywhere and it opens here. Windows asks you to confirm Kiwi once.</span>
          </div>
          <button className="btn" onClick={() => call("reader_make_default").catch((e) => alert(e))}>Make Kiwi my PDF app</button>
        </div>
      )}

      {hits.length > 0 && (
        <section>
          <h2>Inside your books</h2>
          <div className="hits">
            {hits.map((h, i) => (
              <button key={i} className="hit" onClick={() => open(h.path, h.page || 1)}>
                <img src={img(h.path, Math.max(0, h.page - 1), 150)} loading="lazy" alt="" />
                <div>
                  <b>{h.title}</b> <small>p. {h.page}</small>
                  <p>{h.text.slice(0, 220)}…</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {first && (
        <section className="hero" onClick={() => open(first.path)}>
          <img src={img(first.path, Math.max(0, first.page - 1), 420)} alt="" />
          <div className="heroText">
            <small>Continue reading</small>
            <h1>{first.title}</h1>
            <span>
              Page {first.page} of {first.pages} · {Math.round((first.page / Math.max(1, first.pages)) * 100)}%
            </span>
            <div className="bar">
              <i style={{ width: `${(first.page / Math.max(1, first.pages)) * 100}%` }} />
            </div>
            <button className="btn pri">Continue →</button>
          </div>
        </section>
      )}

      {rest.length > 0 && (
        <section>
          <h2>Recent</h2>
          <div className="shelf">
            {rest.map((r) => (
              <Cover key={r.path} path={r.path} title={r.title} sub={`p. ${r.page} / ${r.pages}`} frac={r.page / Math.max(1, r.pages)} onOpen={() => open(r.path)} onForget={() => forget(r.path)} />
            ))}
          </div>
        </section>
      )}

      {lib.length > 0 && (
        <section>
          <h2>Your library</h2>
          <div className="shelf">
            {lib.map((b) => (
              <Cover key={b.id} path={b.path} title={b.title} sub={b.pages ? `${b.pages} pages` : b.status} onOpen={() => open(b.path)} />
            ))}
          </div>
        </section>
      )}

      {!first && !lib.length && (
        <div className="empty" onClick={pick}>
          <div className="big">📄</div>
          <b>Drop a PDF here, or click to open one</b>
          <span>Ctrl+O works anywhere in Kiwi Reader.</span>
        </div>
      )}
    </div>
  );
}

function Cover({ path, title, sub, frac, onOpen, onForget }: { path: string; title: string; sub: string; frac?: number; onOpen: () => void; onForget?: () => void }) {
  return (
    <div className="cover" onClick={onOpen} title={path}>
      <div className="art">
        <img src={img(path, 0, 300)} loading="lazy" alt="" onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />
        {frac != null && (
          <div className="bar">
            <i style={{ width: `${frac * 100}%` }} />
          </div>
        )}
        {onForget && (
          <button className="x" title="Remove from recent" onClick={(e) => (e.stopPropagation(), onForget())}>
            ×
          </button>
        )}
      </div>
      <b>{title}</b>
      <small>{sub}</small>
    </div>
  );
}

// ---------------------------------------------------------------- reader

type Side = "pages" | "contents" | "notes" | "marks" | "search" | null;
type R4 = [number, number, number, number];
type Pt = [number, number];
type Kind = "highlight" | "underline" | "strike" | "note" | "ink";
type Ann = { id: string; page: number; kind: Kind; color: string; rects?: R4[]; at?: Pt; text?: string; quote?: string; paths?: Pt[][]; width?: number; t: number };
type Link = { x: number; y: number; w: number; h: number; page: number | null; uri: string | null };
type Layer = { segs: Seg[]; links: Link[] };
type Tool = "select" | "highlight" | "underline" | "strike" | "note" | "pen" | "eraser";
type Pop = { x: number; y: number };

const COLORS = ["#ffd400", "#5fd068", "#4aa8ff", "#ff6fae", "#ff9f40", "#e5484d", "#1d1d1d"];
const MARK_COLORS = COLORS.slice(0, 5);
const TOOLS: [Tool, string, string, string][] = [
  ["select", "I", "Select text and click links", "V"],
  ["highlight", "▮", "Highlight", "H"],
  ["underline", "U̲", "Underline", "U"],
  ["strike", "S̶", "Strikethrough", "K"],
  ["note", "💬", "Sticky note: click where it goes", "N"],
  ["pen", "✎", "Draw", "P"],
  ["eraser", "⌫", "Erase marks", "E"],
];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Selection rectangles merged into one per line. */
function mergeLines(rs: R4[]) {
  rs.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out: R4[] = [];
  for (const r of rs) {
    const l = out.find((o) => Math.abs(o[1] + o[3] / 2 - (r[1] + r[3] / 2)) < Math.min(o[3], r[3]) * 0.5 && r[0] <= o[0] + o[2] + 0.02 && r[0] + r[2] >= o[0] - 0.02);
    if (!l) out.push([...r]);
    else {
      const x = Math.min(l[0], r[0]),
        y = Math.min(l[1], r[1]);
      l[2] = Math.max(l[0] + l[2], r[0] + r[2]) - x;
      l[3] = Math.max(l[1] + l[3], r[1] + r[3]) - y;
      l[0] = x;
      l[1] = y;
    }
  }
  return out;
}

/** The current text selection as marks, one per page it touches. */
function selectionMarks() {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return [];
  const pages = [...document.querySelectorAll<HTMLElement>(".scroll .page[data-i]")].map((p) => ({ i: Number(p.dataset.i), b: p.getBoundingClientRect() }));
  const by = new Map<number, R4[]>();
  for (const r of sel.getRangeAt(0).getClientRects()) {
    if (r.width < 1 || r.height < 1) continue;
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2;
    const p = pages.find(({ b }) => cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom);
    if (!p) continue;
    const list = by.get(p.i) ?? [];
    list.push([(r.left - p.b.left) / p.b.width, (r.top - p.b.top) / p.b.height, r.width / p.b.width, r.height / p.b.height]);
    by.set(p.i, list);
  }
  const quote = sel.toString().replace(/\s+/g, " ").trim();
  return [...by].map(([page, rects]) => ({ page, rects: mergeLines(rects), quote }));
}

/** Whether a point (page fractions) touches a mark. */
function touches(a: Ann, x: number, y: number, W: number, H: number) {
  if (a.rects) return a.rects.some((r) => x >= r[0] - 0.004 && x <= r[0] + r[2] + 0.004 && y >= r[1] - 0.004 && y <= r[1] + r[3] + 0.004);
  if (a.at) return Math.hypot((a.at[0] - x) * W, (a.at[1] - y) * H) < 16;
  if (a.paths) return a.paths.some((p) => p.some((q) => Math.hypot((q[0] - x) * W, (q[1] - y) * H) < 9));
  return false;
}

function parsePages(s: string, n: number) {
  const out: number[] = [];
  for (const part of s.split(/[,;\s]+/)) {
    if (!part) continue;
    const m = part.match(/^(\d*)-(\d*|end)$/);
    if (m) {
      const a = m[1] ? +m[1] : 1,
        b = m[2] && m[2] !== "end" ? +m[2] : n;
      for (let i = Math.max(1, a); i <= Math.min(b, n); i++) out.push(i - 1);
    } else if (/^\d+$/.test(part) && +part >= 1 && +part <= n) out.push(+part - 1);
  }
  return out;
}

function Reader({ doc, start, saved, setSaved, home }: { doc: Doc; start: number; saved: Saved; setSaved: (f: (s: Saved) => Saved) => void; home: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, h: 800, w: 900 });
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [side, setSide] = useState<Side>(() => (localStorage.getItem("kiwi.readerSide") as Side) || (doc.outline.length ? "contents" : "pages"));
  const [reading, setReading] = useState(false);
  const [page, setPage] = useState(start);
  const [peek, setPeek] = useState<{ i: number; x: number; y: number } | null>(null);
  const [quick, setQuick] = useState<number | null>(null);
  const [find, setFind] = useState<{ q: string; hits: Found[]; done: number; at: number } | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(() => localStorage.getItem("kiwi.readerColor") || COLORS[0]);
  const [allAnns, setAllAnns] = useStore<Record<string, Ann[]>>("reader-notes", {});
  const [editing, setEditing] = useState<{ id: string } & Pop | null>(null);
  const [selBar, setSelBar] = useState<Pop | null>(null);
  const [menu, setMenu] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [toast, setToast] = useState("");
  const hist = useRef<{ back: number[]; fwd: number[] }>({ back: [], fwd: [] });
  const undo = useRef<Ann[][]>([]);
  const findGen = useRef(0);
  const marks = saved.marks[doc.path] ?? [];
  const anns = allAnns[doc.path] ?? [];
  const dpr = devicePixelRatio || 1;

  useEffect(() => localStorage.setItem("kiwi.readerSide", side ?? ""), [side]);
  useEffect(() => localStorage.setItem("kiwi.readerColor", color), [color]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // ---- marks
  const putAnns = (next: Ann[]) => {
    undo.current.push(anns);
    if (undo.current.length > 60) undo.current.shift();
    setAllAnns((s) => ({ ...s, [doc.path]: next }));
  };
  const addAnns = (xs: Ann[]) => putAnns([...anns, ...xs]);
  const editAnn = (id: string, p: Partial<Ann>) => setAllAnns((s) => ({ ...s, [doc.path]: (s[doc.path] ?? []).map((a) => (a.id === id ? { ...a, ...p } : a)) }));
  const dropAnn = (id: string) => putAnns(anns.filter((a) => a.id !== id));
  const annsOn = useMemo(() => {
    const m = new Map<number, Ann[]>();
    for (const a of anns) m.set(a.page, [...(m.get(a.page) ?? []), a]);
    return m;
  }, [anns]);

  const markSelection = (kind: Kind, c = color, note = false) => {
    const ms = selectionMarks();
    if (!ms.length) return;
    const made = ms.map((m) => ({ id: newId(), page: m.page, kind, color: c, rects: m.rects, quote: m.quote, t: Date.now() }) as Ann);
    addAnns(made);
    getSelection()?.removeAllRanges();
    setSelBar(null);
    if (note && selBar) setEditing({ id: made[0].id, ...selBar });
  };

  // After selecting text: mark it at once with a marking tool, or offer a small bar.
  useEffect(() => {
    const up = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".selbar, .annpop, .bar-top, aside, .quick, .tools")) return;
      setTimeout(() => {
        const sel = getSelection();
        if (!sel || sel.isCollapsed || !(sel.anchorNode?.parentElement?.closest(".scroll .tl"))) return setSelBar(null);
        if (tool === "highlight" || tool === "underline" || tool === "strike") return markSelection(tool);
        const r = sel.getRangeAt(0).getBoundingClientRect();
        setSelBar({ x: Math.min(innerWidth - 300, Math.max(8, r.left + r.width / 2 - 140)), y: r.top > 70 ? r.top - 46 : r.bottom + 8 });
      });
    };
    addEventListener("mouseup", up);
    return () => removeEventListener("mouseup", up);
  });

  // ---- layout
  const maxW = useMemo(() => Math.max(...doc.sizes.map((s) => s[0]), 1), [doc]);
  const fit = Math.min((view.w - 48) / maxW, 1.7);
  const scale = zoom === "fit" ? Math.max(0.2, fit) : zoom;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  // Pages are redrawn sharp once zooming stops; meanwhile they stretch.
  const [sharp, setSharp] = useState(scale);
  useEffect(() => {
    const t = setTimeout(() => setSharp(scale), 220);
    return () => clearTimeout(t);
  }, [scale]);
  const tops = useMemo(() => {
    const t = [GAP];
    for (const [, h] of doc.sizes) t.push(t[t.length - 1] + h * scale + GAP);
    return t;
  }, [doc, scale]);
  const total = tops[tops.length - 1];

  const measure = () => {
    const el = box.current;
    if (el) setView({ top: el.scrollTop, left: el.scrollLeft, h: el.clientHeight, w: el.clientWidth });
  };
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    box.current && ro.observe(box.current);
    return () => ro.disconnect();
  }, [reading]);

  const scrollTo = (i: number, frac = 0) => {
    i = Math.max(0, Math.min(doc.pages - 1, i));
    if (reading) document.getElementById(`rp${i}`)?.scrollIntoView();
    else if (box.current) box.current.scrollTop = tops[i] - GAP + frac * doc.sizes[i][1] * scale;
    setPage(i);
  };
  /** A jump you may want to come back from (links, contents, search). */
  const go = (i: number, frac = 0) => {
    if (i !== page) {
      hist.current.back.push(page);
      hist.current.fwd = [];
    }
    scrollTo(i, frac);
  };
  const back = () => {
    const b = hist.current.back.pop();
    if (b == null) return;
    hist.current.fwd.push(page);
    scrollTo(b);
  };
  const forward = () => {
    const f = hist.current.fwd.pop();
    if (f == null) return;
    hist.current.back.push(page);
    scrollTo(f);
  };
  useLayoutEffect(() => scrollTo(start), []);

  // Zoom keeps the point under the cursor (or the middle) where it is.
  const pending = useRef<{ cx: number; cy: number; x: number; y: number; old: number } | null>(null);
  const target = useRef<number | null>(null);
  const zoomTo = (z: number | "fit", at?: Pop) => {
    const el = box.current;
    if (!el) return setZoom(z);
    const r = el.getBoundingClientRect();
    const x = at ? at.x - r.left : el.clientWidth / 2,
      y = at ? at.y - r.top : el.clientHeight / 3;
    if (!pending.current) pending.current = { cx: el.scrollLeft + x, cy: el.scrollTop + y, x, y, old: scaleRef.current };
    if (typeof z === "number") z = Math.max(0.25, Math.min(6, z));
    target.current = typeof z === "number" ? z : null;
    setZoom(z);
  };
  useLayoutEffect(() => {
    const p = pending.current,
      el = box.current;
    pending.current = null;
    target.current = null;
    if (!p || !el) return;
    const k = scale / p.old;
    el.scrollTop = p.cy * k - p.y;
    el.scrollLeft = p.cx * k - p.x;
    measure();
  }, [scale]);
  // Trackpad pinch (and Ctrl + wheel) arrive as wheel events with Ctrl held.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const d = Math.max(-30, Math.min(30, e.deltaY * (e.deltaMode === 1 ? 16 : 1)));
      zoomTo((target.current ?? scaleRef.current) * Math.exp(-d * 0.01), { x: e.clientX, y: e.clientY });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [reading]);

  const onScroll = () => {
    const el = box.current!;
    setView((v) => ({ ...v, top: el.scrollTop, left: el.scrollLeft }));
    setPeek(null);
    setSelBar(null);
    const y = el.scrollTop + el.clientHeight / 3;
    setPage(upper(tops, y));
  };

  // Remember the page.
  useEffect(() => {
    const t = setTimeout(() => setSaved((s) => ({ ...s, recent: s.recent.map((r) => (r.path === doc.path ? { ...r, page: page + 1, at: Date.now() } : r)) })), 700);
    return () => clearTimeout(t);
  }, [page]);

  const toggleMark = () =>
    setSaved((s) => {
      const m = s.marks[doc.path] ?? [];
      const next = m.includes(page) ? m.filter((x) => x !== page) : [...m, page].sort((a, b) => a - b);
      return { ...s, marks: { ...s.marks, [doc.path]: next } };
    });
  const theme = (t: Theme) => setSaved((s) => ({ ...s, theme: t }));

  // ---- find
  const runFind = async (q: string) => {
    const gen = ++findGen.current;
    if (q.trim().length < 2) return setFind(q ? { q, hits: [], done: doc.pages, at: 0 } : null);
    setSide("search");
    let hits: Found[] = [];
    setFind({ q, hits, done: 0, at: 0 });
    for (let from = 0; from < doc.pages; from += 40) {
      const got = await call<Found[]>("reader_find", { path: doc.path, text: q, from, count: 40 }).catch(() => []);
      if (gen !== findGen.current) return;
      hits = [...hits, ...got];
      setFind({ q, hits, done: Math.min(doc.pages, from + 40), at: 0 });
      if (from === 0 && got.length) go(got[0].page, Math.max(0, (got[0].rects[0]?.[1] ?? 0) - 0.15));
    }
  };
  const step = (k: number) => {
    if (!find?.hits.length) return;
    const at = (find.at + k + find.hits.length) % find.hits.length;
    setFind({ ...find, at });
    const h = find.hits[at];
    scrollTo(h.page, Math.max(0, (h.rects[0]?.[1] ?? 0) - 0.15));
  };

  // ---- other actions
  const exportCopy = async () => {
    setMenu(false);
    if (!anns.length) return setToast("Add a highlight or a note first.");
    try {
      const out = await call<string | null>("reader_export", { path: doc.path, anns });
      if (out) setToast(`Saved a copy with your notes: ${out.split(/[\\/]/).pop()}`);
    } catch (e) {
      setToast(String(e));
    }
  };
  const copyPage = async () => {
    setMenu(false);
    const t = await call<string>("reader_page_text", { path: doc.path, page });
    await navigator.clipboard.writeText(t);
    setToast(`Copied the text of page ${page + 1}.`);
  };
  const fullscreen = async () => {
    setMenu(false);
    if (!inTauri) return;
    const w = (await import("@tauri-apps/api/window")).getCurrentWindow();
    w.setFullscreen(!(await w.isFullscreen()));
  };

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === "INPUT" || el.tagName === "TEXTAREA";
      const key = e.key.toLowerCase();
      if (e.ctrlKey && key === "f") (e.preventDefault(), searchRef.current?.focus(), searchRef.current?.select());
      else if (e.ctrlKey && key === "p") (e.preventDefault(), setPrinting(true));
      else if (e.ctrlKey && (e.key === "=" || e.key === "+")) (e.preventDefault(), zoomTo(scale * 1.15));
      else if (e.ctrlKey && e.key === "-") (e.preventDefault(), zoomTo(scale / 1.15));
      else if (e.ctrlKey && e.key === "0") (e.preventDefault(), zoomTo("fit"));
      else if (e.ctrlKey && key === "b") (e.preventDefault(), toggleMark());
      else if (e.ctrlKey && key === "z" && !typing) {
        e.preventDefault();
        const prev = undo.current.pop();
        if (prev) setAllAnns((s) => ({ ...s, [doc.path]: prev }));
      } else if (e.altKey && e.key === "ArrowLeft") (e.preventDefault(), back());
      else if (e.altKey && e.key === "ArrowRight") (e.preventDefault(), forward());
      else if (e.key === "F11") (e.preventDefault(), fullscreen());
      else if (e.key === "F3" || (e.key === "Enter" && e.target === searchRef.current)) (e.preventDefault(), step(e.shiftKey ? -1 : 1));
      else if (e.key === "Escape") {
        if (editing) setEditing(null);
        else if (quick != null) setQuick(null);
        else if (tool !== "select") setTool("select");
        else if (find) (setFind(null), (findGen.current += 1));
        setSelBar(null);
        setMenu(false);
      } else if (typing || e.ctrlKey || e.altKey) return;
      else if (quick != null && (e.key === "ArrowRight" || e.key === "ArrowLeft")) setQuick(Math.max(0, Math.min(doc.pages - 1, quick + (e.key === "ArrowRight" ? 1 : -1))));
      else if (!reading && (e.key === "ArrowRight" || e.key === "ArrowLeft")) scrollTo(page + (e.key === "ArrowRight" ? 1 : -1));
      else if (e.key === "Delete" && editing) (dropAnn(editing.id), setEditing(null));
      else {
        const t = TOOLS.find((t) => t[3].toLowerCase() === key);
        if (t && !reading) setTool(t[0]);
      }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });

  // Pages on screen (plus one screen either way).
  const first = Math.max(0, upper(tops, view.top - view.h) - 1);
  const last = Math.min(doc.pages - 1, upper(tops, view.top + view.h * 2));
  const visible = [];
  for (let i = first; i <= last; i++) visible.push(i);
  const pageW = maxW * scale;
  const canvasW = Math.max(view.w, pageW + 32);
  const hitsOn = useMemo(() => {
    const m = new Map<number, Found>();
    find?.hits.forEach((h) => m.set(h.page, h));
    return m;
  }, [find]);
  const section = useMemo(() => {
    let best: Toc | null = null;
    for (const t of doc.outline) if (t.page >= 0 && t.page <= page && (!best || t.page >= best.page)) best = t;
    return best?.title;
  }, [page, doc]);
  const eye = (i: number) => (
    <span className="eye" title="Peek at this page" onClick={(e) => (e.stopPropagation(), setQuick(i))}>
      👁
    </span>
  );
  const hoverPeek = (i: number) => (e: React.MouseEvent) => setPeek({ i, x: e.currentTarget.getBoundingClientRect().right + 8, y: e.clientY });
  const editingAnn = editing && anns.find((a) => a.id === editing.id);

  return (
    <div className="reader">
      <div className="bar-top">
        <button className="ib" title="Home" onClick={home}>⌂</button>
        <button className={`ib${side ? " on" : ""}`} title="Sidebar" onClick={() => setSide(side ? null : doc.outline.length ? "contents" : "pages")}>☰</button>
        <button className="ib" title="Back (Alt ←)" disabled={!hist.current.back.length} onClick={back}>‹</button>
        <button className="ib" title="Forward (Alt →)" disabled={!hist.current.fwd.length} onClick={forward}>›</button>
        <div className="ttl">
          <b>{doc.title}</b>
          {section && <small>{section}</small>}
        </div>
        <PageBox doc={doc} page={page} go={go} setPeek={setPeek} />
        <div className="grp">
          <button className="ib" title="Zoom out (Ctrl −, or pinch)" onClick={() => zoomTo(scale / 1.15)}>−</button>
          <button className="zv" title="Fit width (Ctrl 0)" onClick={() => zoomTo("fit")}>{zoom === "fit" ? "Fit" : `${Math.round(scale * 100)}%`}</button>
          <button className="ib" title="Zoom in (Ctrl +, or pinch)" onClick={() => zoomTo(scale * 1.15)}>+</button>
        </div>
        <div className="find">
          <input ref={searchRef} placeholder="Find (Ctrl F)" defaultValue={find?.q ?? ""} onChange={(e) => runFind(e.target.value)} spellCheck={false} />
          {find && find.q.length > 1 && <span className="cnt">{find.hits.length ? `${find.at + 1}/${find.hits.length}` : find.done < doc.pages ? "…" : "0"}</span>}
        </div>
        <button className={`ib${quick != null ? " on" : ""}`} title="Peek at another page without leaving this one" onClick={() => setQuick(quick != null ? null : Math.min(doc.pages - 1, page + 1))}>👁</button>
        <button className={`ib${reading ? " on" : ""}`} title="Reading mode: just the text" onClick={() => setReading(!reading)}>Aa</button>
        <div className="grp themes">
          {(["light", "sepia", "night"] as Theme[]).map((t) => (
            <button key={t} className={`sw ${t}${saved.theme === t ? " on" : ""}`} title={t[0].toUpperCase() + t.slice(1)} onClick={() => theme(t)} />
          ))}
        </div>
        <button className={`ib${marks.includes(page) ? " on" : ""}`} title="Bookmark this page (Ctrl B)" onClick={toggleMark}>{marks.includes(page) ? "★" : "☆"}</button>
        <div className="more">
          <button className={`ib${menu ? " on" : ""}`} title="More" onClick={() => setMenu(!menu)}>⋯</button>
          {menu && (
            <>
              <div className="scrim" onClick={() => setMenu(false)} />
              <div className="menu">
                <button onClick={() => (setMenu(false), setPrinting(true))}>🖨 Print… <kbd>Ctrl P</kbd></button>
                <button onClick={exportCopy}>💾 Save a copy with my notes…</button>
                <button onClick={() => (setMenu(false), call("reader_pin", { path: doc.path, page }))}>📌 Pin this page on screen</button>
                <button onClick={copyPage}>⧉ Copy this page's text</button>
                <button onClick={fullscreen}>⛶ Full screen <kbd>F11</kbd></button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="body">
        {side && (
          <aside>
            <div className="tabs">
              {(
                [
                  ["pages", "▦", "Pages"],
                  ["contents", "☰", "Contents"],
                  ["notes", "✎", `Notes${anns.length ? ` (${anns.length})` : ""}`],
                  ["marks", "★", "Bookmarks"],
                  ["search", "⌕", "Search results"],
                ] as [Side, string, string][]
              ).map(([s, icon, label]) => (
                <button key={s} className={side === s ? "on" : ""} title={label} onClick={() => setSide(s)}>
                  {icon}
                  {s === "notes" && anns.length > 0 && <sup>{anns.length}</sup>}
                </button>
              ))}
            </div>
            {side === "pages" && <Thumbs doc={doc} page={page} go={go} eye={eye} />}
            {side === "contents" &&
              (doc.outline.length ? (
                <div className="toc">
                  {doc.outline.map((t, i) => (
                    <button key={i} className={`d${Math.min(t.depth, 4)}${t.title === section ? " on" : ""}`} onClick={() => t.page >= 0 && go(t.page)} onMouseEnter={(e) => t.page >= 0 && hoverPeek(t.page)(e)} onMouseLeave={() => setPeek(null)}>
                      <span>{t.title}</span>
                      {t.page >= 0 && eye(t.page)}
                      {t.page >= 0 && <small>{t.page + 1}</small>}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="none">This PDF has no table of contents.</p>
              ))}
            {side === "notes" && (
              <div className="results notes">
                {anns.length ? (
                  <>
                    <button className="btn sm" onClick={exportCopy}>💾 Save a copy with my notes</button>
                    {[...anns].sort((a, b) => a.page - b.page || (a.rects?.[0]?.[1] ?? a.at?.[1] ?? 0) - (b.rects?.[0]?.[1] ?? b.at?.[1] ?? 0)).map((a) => (
                      <button key={a.id} onClick={(e) => (scrollTo(a.page, Math.max(0, (a.rects?.[0]?.[1] ?? a.at?.[1] ?? 0) - 0.2)), a.kind !== "ink" && setEditing({ id: a.id, x: e.currentTarget.getBoundingClientRect().right + 8, y: e.clientY }))}>
                        <small>
                          <i className="dot" style={{ background: a.color }} /> {a.kind === "note" ? "Note" : a.kind === "ink" ? "Drawing" : a.kind[0].toUpperCase() + a.kind.slice(1)} · page {a.page + 1}
                          {eye(a.page)}
                        </small>
                        {a.quote && <span className="q">“{a.quote.slice(0, 160)}”</span>}
                        {a.text && <span>{a.text}</span>}
                      </button>
                    ))}
                  </>
                ) : (
                  <p className="none">Select text to highlight it, or press N and click to leave a sticky note. They show up here.</p>
                )}
              </div>
            )}
            {side === "marks" &&
              (marks.length ? (
                <div className="marks">
                  {marks.map((m) => (
                    <button key={m} onClick={() => go(m)} className={m === page ? "on" : ""}>
                      <img src={img(doc.path, m, 150)} alt="" />
                      <span>Page {m + 1}</span>
                      {eye(m)}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="none">No bookmarks yet. Press ☆ or Ctrl+B to mark a page.</p>
              ))}
            {side === "search" &&
              (find && find.q.length > 1 ? (
                <div className="results">
                  <small className="muted">
                    {find.hits.length} page{find.hits.length === 1 ? "" : "s"}
                    {find.done < doc.pages ? ` · searching ${Math.round((find.done / doc.pages) * 100)}%` : ""}
                  </small>
                  {find.hits.map((h, i) => (
                    <button key={h.page} className={i === find.at ? "on" : ""} onClick={() => (setFind({ ...find, at: i }), go(h.page, Math.max(0, (h.rects[0]?.[1] ?? 0) - 0.15)))}>
                      <small>
                        Page {h.page + 1}
                        {eye(h.page)}
                      </small>
                      <span>{mark(h.snippet, find.q)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="none">Type in Find to search this PDF.</p>
              ))}
          </aside>
        )}

        <div className="main">
          {reading ? (
            <ReadingMode doc={doc} start={page} setPage={setPage} size={zoom === "fit" ? 1 : scale} />
          ) : (
            <div className={`scroll tool-${tool}`} ref={box} onScroll={onScroll} onMouseUp={(e) => (e.button === 3 ? back() : e.button === 4 ? forward() : null)}>
              <div className="canvas" style={{ height: total, width: canvasW }}>
                {visible.map((i) => {
                  const [w, h] = doc.sizes[i];
                  const W = w * scale,
                    H = h * scale;
                  return (
                    <Page
                      key={i}
                      doc={doc}
                      i={i}
                      style={{ top: tops[i], left: Math.max(16, (canvasW - W) / 2), width: W, height: H }}
                      px={bucket(w * sharp * dpr)}
                      found={hitsOn.get(i)}
                      active={find?.hits[find.at]?.page === i}
                      anns={annsOn.get(i) ?? []}
                      tool={tool}
                      color={color}
                      onAdd={({ pop, ...a }) => {
                        addAnns([a]);
                        if (a.kind === "note") setEditing({ id: a.id, x: 0, y: 0, ...pop });
                      }}
                      onErase={dropAnn}
                      onOpen={(id, p) => setEditing({ id, ...p })}
                      onLink={(l, e) => {
                        if (l.uri) return call("reader_open_url", { url: l.uri });
                        if (l.page == null) return;
                        if (e.ctrlKey || e.shiftKey) setQuick(l.page);
                        else go(l.page);
                        setPeek(null);
                      }}
                      onLinkHover={(l, e) => setPeek(l && l.page != null ? { i: l.page, x: e.clientX + 14, y: e.clientY + 170 } : null)}
                    />
                  );
                })}
              </div>
            </div>
          )}
          {!reading && (
            <div className="tools">
              {TOOLS.map(([t, icon, label, key]) => (
                <button key={t} className={`tb-${t}${tool === t ? " on" : ""}`} title={`${label} (${key})`} onClick={() => setTool(t)}>
                  {icon}
                </button>
              ))}
              {tool !== "select" && tool !== "eraser" && <i className="sep" />}
              {tool !== "select" &&
                tool !== "eraser" &&
                (tool === "pen" ? COLORS : MARK_COLORS).map((c) => <button key={c} className={`cdot${color === c ? " on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} title="Colour" />)}
            </div>
          )}
          {quick != null && <Quick doc={doc} i={quick} set={setQuick} anns={annsOn.get(quick) ?? []} close={() => setQuick(null)} go={(i) => (go(i), setQuick(null))} />}
        </div>
      </div>

      {selBar && (
        <div className="selbar" style={{ left: selBar.x, top: selBar.y }} onMouseDown={(e) => e.preventDefault()}>
          {MARK_COLORS.map((c) => (
            <button key={c} className="cdot" style={{ background: c }} title="Highlight" onClick={() => markSelection("highlight", c)} />
          ))}
          <i className="sep" />
          <button title="Underline" onClick={() => markSelection("underline")}>U̲</button>
          <button title="Strikethrough" onClick={() => markSelection("strike", "#e5484d")}>S̶</button>
          <button title="Highlight and add a note" onClick={() => markSelection("highlight", color === COLORS[5] || color === COLORS[6] ? COLORS[0] : color, true)}>💬</button>
          <button title="Copy" onClick={() => (navigator.clipboard.writeText(getSelection()?.toString() ?? ""), setSelBar(null))}>⧉</button>
        </div>
      )}
      {editing && editingAnn && <AnnPop ann={editingAnn} at={editing} edit={(p) => editAnn(editingAnn.id, p)} drop={() => (dropAnn(editingAnn.id), setEditing(null))} close={() => setEditing(null)} />}
      {peek && (
        <div className="peek" style={{ left: Math.max(8, Math.min(peek.x, innerWidth - 330)), top: Math.max(56, Math.min(peek.y - 160, innerHeight - 440)) }}>
          <img src={img(doc.path, peek.i, 600)} alt="" />
          <small>Page {peek.i + 1}</small>
        </div>
      )}
      {printing && <PrintDialog doc={doc} page={page} anns={anns} close={() => setPrinting(false)} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/** Last index with tops[i] <= y. */
function upper(tops: number[], y: number) {
  let lo = 0,
    hi = tops.length - 2;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (tops[m] <= y) lo = m;
    else hi = m - 1;
  }
  return lo;
}

function mark(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/** Page number box; typing a number shows that page before jumping. */
function PageBox({ doc, page, go, setPeek }: { doc: Doc; page: number; go: (i: number) => void; setPeek: (p: { i: number; x: number; y: number } | null) => void }) {
  const [v, setV] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const n = v ? parseInt(v, 10) : NaN;
  useEffect(() => {
    if (!ref.current || !(n >= 1 && n <= doc.pages)) return setPeek(null);
    const r = ref.current.getBoundingClientRect();
    setPeek({ i: n - 1, x: r.left - 120, y: r.bottom + 170 });
  }, [n]);
  return (
    <div className="pg">
      <input
        ref={ref}
        value={v ?? String(page + 1)}
        onFocus={(e) => (setV(""), e.currentTarget.select())}
        onBlur={() => (setV(null), setPeek(null))}
        onChange={(e) => setV(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && n >= 1) (go(n - 1), e.currentTarget.blur());
          if (e.key === "Escape") e.currentTarget.blur();
        }}
        title="Type a page, Enter to go there"
      />
      <span>/ {doc.pages}</span>
    </div>
  );
}

/** Highlights, lines, drawings and sticky-note pins on one page. */
function Marks({ anns, w, h, onOpen }: { anns: Ann[]; w: number; h: number; onOpen?: (id: string, p: Pop) => void }) {
  return (
    <>
      <div className="am">
        {anns.flatMap((a) =>
          (a.rects ?? []).map((r, k) => (
            <i key={a.id + k} className={a.kind} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, ["--c" as string]: a.color }} />
          )),
        )}
      </div>
      {anns.some((a) => a.kind === "ink") && (
        <svg className="ink" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          {anns
            .filter((a) => a.kind === "ink")
            .flatMap((a) =>
              (a.paths ?? []).map((p, k) => <polyline key={a.id + k} points={p.map((q) => `${q[0] * w},${q[1] * h}`).join(" ")} stroke={a.color} strokeWidth={(a.width ?? 0.003) * w} />),
            )}
        </svg>
      )}
      {anns
        .filter((a) => a.kind === "note" && a.at)
        .map((a) => (
          <button
            key={a.id}
            className="pin"
            style={{ left: `${a.at![0] * 100}%`, top: `${a.at![1] * 100}%`, ["--c" as string]: a.color }}
            title={a.text || "Empty note"}
            onClick={(e) => (e.stopPropagation(), onOpen?.(a.id, { x: e.clientX + 12, y: e.clientY }))}
          >
            <svg viewBox="0 0 24 24">
              <path d="M4 4h16v12H9l-5 4z" />
            </svg>
          </button>
        ))}
    </>
  );
}

const ctx = document.createElement("canvas").getContext("2d")!;
const layerCache = new Map<string, Layer>();

type PageProps = {
  doc: Doc;
  i: number;
  style: React.CSSProperties;
  px: number;
  found?: Found;
  active: boolean;
  anns: Ann[];
  tool: Tool;
  color: string;
  onAdd: (a: Ann & { pop?: Pop }) => void;
  onErase: (id: string) => void;
  onOpen: (id: string, p: Pop) => void;
  onLink: (l: Link, e: React.MouseEvent) => void;
  onLinkHover: (l: Link | null, e: React.MouseEvent) => void;
};

function Page({ doc, i, style, px, found, active, anns, tool, color, onAdd, onErase, onOpen, onLink, onLinkHover }: PageProps) {
  const key = `${doc.path}#${i}`;
  const [layer, setLayer] = useState<Layer | null>(() => layerCache.get(key) ?? null);
  const [live, setLive] = useState<Pt[] | null>(null);
  const hoverT = useRef(0);
  const H = style.height as number,
    W = style.width as number;
  const [pw, ph] = doc.sizes[i];
  useEffect(() => {
    if (layer) return;
    // Text and links once the page has settled on screen.
    const t = setTimeout(
      () =>
        call<Layer>("reader_text", { path: doc.path, page: i })
          .then((l) => (layerCache.size > 300 && layerCache.clear(), layerCache.set(key, l), setLayer(l)))
          .catch(() => {}),
      160,
    );
    return () => clearTimeout(t);
  }, [key]);

  const at = (e: React.PointerEvent | React.MouseEvent): Pt => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height];
  };
  const erase = (p: Pt) => anns.filter((a) => touches(a, p[0], p[1], W, H)).forEach((a) => onErase(a.id));
  const capture = tool === "note" || tool === "pen" || tool === "eraser";

  return (
    <div
      className="page"
      data-i={i}
      style={style}
      onClick={(e) => {
        // Clicking a highlight opens it (unless text was being selected).
        if (tool !== "select" || !getSelection()?.isCollapsed) return;
        const p = at(e);
        const a = anns.find((a) => a.rects && touches(a, p[0], p[1], W, H));
        if (a) onOpen(a.id, { x: e.clientX + 12, y: e.clientY });
      }}
    >
      <img src={img(doc.path, i, px)} alt="" draggable={false} />
      {found && (
        <div className="hl">
          {found.rects.map((r, k) => (
            <i key={k} className={active ? "on" : ""} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />
          ))}
        </div>
      )}
      <Marks anns={anns} w={pw} h={ph} onOpen={onOpen} />
      {layer && (
        <div className="tl">
          {layer.segs.map((s, k) => {
            const fs = Math.max(1, s.h * H);
            ctx.font = `${fs}px sans-serif`;
            const natural = ctx.measureText(s.t).width || 1;
            return (
              <span key={k} style={{ left: s.x * W, top: s.y * H, fontSize: fs, transform: `scaleX(${(s.w * W) / natural})` }}>
                {s.t}
              </span>
            );
          })}
        </div>
      )}
      {layer && tool === "select" && (
        <div className="links">
          {layer.links.map((l, k) => (
            <a
              key={k}
              style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%` }}
              title={l.uri ?? `Page ${(l.page ?? 0) + 1} · Ctrl+click to peek`}
              onClick={(e) => (e.preventDefault(), e.stopPropagation(), onLink(l, e))}
              onMouseEnter={(e) => {
                const ev = { clientX: e.clientX, clientY: e.clientY } as React.MouseEvent;
                hoverT.current = window.setTimeout(() => onLinkHover(l, ev), 350);
              }}
              onMouseLeave={(e) => (clearTimeout(hoverT.current), onLinkHover(null, e))}
            />
          ))}
        </div>
      )}
      {(capture || live) && (
        <div
          className="cap"
          onPointerDown={(e) => {
            const p = at(e);
            if (tool === "note") return onAdd({ id: newId(), page: i, kind: "note", color, at: p, text: "", t: Date.now(), pop: { x: e.clientX + 12, y: e.clientY } });
            e.currentTarget.setPointerCapture(e.pointerId);
            if (tool === "pen") setLive([p]);
            else erase(p);
          }}
          onPointerMove={(e) => {
            if (!e.buttons) return;
            const p = at(e);
            if (tool === "eraser") return erase(p);
            setLive((l) => {
              if (!l) return l;
              const q = l[l.length - 1];
              return Math.hypot((p[0] - q[0]) * W, (p[1] - q[1]) * H) > 1.5 ? [...l, p] : l;
            });
          }}
          onPointerUp={() => {
            if (live && live.length > 1) onAdd({ id: newId(), page: i, kind: "ink", color, paths: [live], width: 2.2 / pw, t: Date.now() });
            setLive(null);
          }}
        >
          {live && (
            <svg className="ink" viewBox={`0 0 ${pw} ${ph}`} preserveAspectRatio="none">
              <polyline points={live.map((q) => `${q[0] * pw},${q[1] * ph}`).join(" ")} stroke={color} strokeWidth={2.2} />
            </svg>
          )}
        </div>
      )}
      <small className="pno">{i + 1}</small>
    </div>
  );
}

/** Editing one mark: colour, kind, its note, delete. */
function AnnPop({ ann, at, edit, drop, close }: { ann: Ann; at: Pop; edit: (p: Partial<Ann>) => void; drop: () => void; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(at.x, innerWidth - r.width - 8)), y: Math.max(56, Math.min(at.y - 20, innerHeight - r.height - 8)) });
  }, [at.x, at.y]);
  const markup = ann.kind === "highlight" || ann.kind === "underline" || ann.kind === "strike";
  return (
    <>
      <div className="scrim" onMouseDown={close} />
      <div className="annpop" ref={ref} style={{ left: pos.x, top: pos.y }}>
        <div className="row">
          {(ann.kind === "ink" ? COLORS : MARK_COLORS).map((c) => (
            <button key={c} className={`cdot${ann.color === c ? " on" : ""}`} style={{ background: c }} onClick={() => edit({ color: c })} />
          ))}
          {markup && (
            <>
              <i className="sep" />
              {(["highlight", "underline", "strike"] as Kind[]).map((k) => (
                <button key={k} className={`kb${ann.kind === k ? " on" : ""}`} title={k} onClick={() => edit({ kind: k })}>
                  {k === "highlight" ? "▮" : k === "underline" ? "U̲" : "S̶"}
                </button>
              ))}
            </>
          )}
          <span className="grow" />
          <button className="kb del" title="Delete (Del)" onClick={drop}>🗑</button>
        </div>
        {ann.quote && <blockquote style={{ borderColor: ann.color }}>{ann.quote.length > 240 ? ann.quote.slice(0, 240) + "…" : ann.quote}</blockquote>}
        {ann.kind !== "ink" && (
          <textarea autoFocus={ann.kind === "note" || !!ann.text} rows={ann.kind === "note" ? 5 : 3} placeholder={ann.kind === "note" ? "Write your note…" : "Add a note…"} value={ann.text ?? ""} onChange={(e) => edit({ text: e.target.value })} />
        )}
        <small className="muted">Page {ann.page + 1} · {new Date(ann.t).toLocaleDateString([], { day: "numeric", month: "short" })}</small>
      </div>
    </>
  );
}

/** Peek: another page beside the one you're reading, without moving. */
function Quick({ doc, i, set, anns, close, go }: { doc: Doc; i: number; set: (i: number) => void; anns: Ann[]; close: () => void; go: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(520);
  const [v, setV] = useState<string | null>(null);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => ref.current && setW(ref.current.clientWidth));
    ref.current && ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [i]);
  const [pw, ph] = doc.sizes[i];
  const W = w - 28;
  const flip = (k: number) => set(Math.max(0, Math.min(doc.pages - 1, i + k)));
  return (
    <div className="quick">
      <header>
        <b>Peek</b>
        <button className="ib" title="Previous page (←)" onClick={() => flip(-1)}>‹</button>
        <input
          value={v ?? String(i + 1)}
          onFocus={(e) => (setV(""), e.currentTarget.select())}
          onBlur={() => setV(null)}
          onChange={(e) => {
            const s = e.target.value.replace(/\D/g, "");
            setV(s);
            if (+s >= 1 && +s <= doc.pages) set(+s - 1);
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          title="Type a page to peek at"
        />
        <span className="muted">/ {doc.pages}</span>
        <button className="ib" title="Next page (→)" onClick={() => flip(1)}>›</button>
        <span className="grow" />
        <button className="btn sm" onClick={() => go(i)}>Go there</button>
        <button className="ib" title="Pin it on screen" onClick={() => call("reader_pin", { path: doc.path, page: i })}>📌</button>
        <button className="ib" title="Close (Esc)" onClick={close}>✕</button>
      </header>
      <div className="qbody" ref={ref}>
        <div className="page" style={{ position: "relative", width: W, height: (W * ph) / pw }}>
          <img src={img(doc.path, i, bucket(W * (devicePixelRatio || 1)))} alt="" draggable={false} />
          <Marks anns={anns} w={pw} h={ph} />
        </div>
      </div>
    </div>
  );
}

function PrintDialog({ doc, page, anns, close }: { doc: Doc; page: number; anns: Ann[]; close: () => void }) {
  const [which, setWhich] = useState<"all" | "this" | "some">("all");
  const [range, setRange] = useState("");
  const [notes, setNotes] = useState(anns.length > 0);
  const [busy, setBusy] = useState("");
  const pages = which === "all" ? Array.from({ length: doc.pages }, (_, i) => i) : which === "this" ? [page] : parsePages(range, doc.pages);
  const go = async () => {
    if (!pages.length) return;
    setBusy(`Preparing ${pages.length} page${pages.length === 1 ? "" : "s"}…`);
    const root = document.createElement("div");
    root.id = "print";
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    for (const i of pages) {
      const [w, h] = doc.sizes[i];
      const d = document.createElement("div");
      d.className = "pp";
      let over = "";
      if (notes)
        for (const a of anns.filter((a) => a.page === i)) {
          for (const r of a.rects ?? []) over += `<i class="${a.kind}" style="left:${r[0] * 100}%;top:${r[1] * 100}%;width:${r[2] * 100}%;height:${r[3] * 100}%;--c:${a.color}"></i>`;
          if (a.paths) over += `<svg class="ink" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${a.paths.map((p) => `<polyline points="${p.map((q) => `${q[0] * w},${q[1] * h}`).join(" ")}" stroke="${a.color}" stroke-width="${(a.width ?? 0.003) * w}"/>`).join("")}</svg>`;
          if (a.at) over += `<span class="pnote" style="left:${a.at[0] * 100}%;top:${a.at[1] * 100}%;--c:${a.color}">${esc(a.text ?? "")}</span>`;
        }
      d.innerHTML = `<div class="pi" style="aspect-ratio:${w}/${h}"><img src="${img(doc.path, i, Math.round(Math.min(1700, w * 2.2)))}"><div class="am">${over}</div></div>`;
      root.append(d);
    }
    document.body.append(root);
    await Promise.all([...root.querySelectorAll("img")].map((im) => im.decode().catch(() => {})));
    setBusy("");
    addEventListener("afterprint", () => root.remove(), { once: true });
    close();
    print();
  };
  return (
    <>
      <div className="scrim dim" onMouseDown={close} />
      <div className="dialog">
        <h3>Print</h3>
        <label>
          <input type="radio" checked={which === "all"} onChange={() => setWhich("all")} /> All {doc.pages} pages
        </label>
        <label>
          <input type="radio" checked={which === "this"} onChange={() => setWhich("this")} /> This page ({page + 1})
        </label>
        <label>
          <input type="radio" checked={which === "some"} onChange={() => setWhich("some")} /> Pages
          <input className="rng" placeholder="e.g. 1-5, 8, 12-" value={range} onFocus={() => setWhich("some")} onChange={(e) => setRange(e.target.value)} />
        </label>
        <label>
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> Include my highlights, drawings and notes
        </label>
        {pages.length > 150 && <p className="muted small">{pages.length} pages takes a little while to prepare.</p>}
        <div className="row end">
          <span className="muted">{busy}</span>
          <button className="btn" onClick={close}>Cancel</button>
          <button className="btn pri" disabled={!pages.length || !!busy} onClick={go}>Print {pages.length > 1 ? `${pages.length} pages` : ""}</button>
        </div>
      </div>
    </>
  );
}

function Thumbs({ doc, page, go, eye }: { doc: Doc; page: number; go: (i: number) => void; eye: (i: number) => React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(700);
  const row = THUMB * 1.42 + 26;
  useLayoutEffect(() => {
    const el = ref.current!;
    setH(el.clientHeight);
    const want = page * row;
    if (want < el.scrollTop || want > el.scrollTop + el.clientHeight - row) el.scrollTop = want - el.clientHeight / 3;
  }, [page]);
  const a = Math.max(0, Math.floor(top / row) - 2),
    b = Math.min(doc.pages - 1, Math.ceil((top + h) / row) + 2);
  const items = [];
  for (let i = a; i <= b; i++) {
    const [w, hh] = doc.sizes[i];
    items.push(
      <button key={i} className={`th${i === page ? " on" : ""}`} style={{ top: i * row }} onClick={() => go(i)}>
        <img src={img(doc.path, i, 220)} alt="" style={{ aspectRatio: `${w} / ${hh}` }} loading="lazy" />
        <small>{i + 1}</small>
        {eye(i)}
      </button>,
    );
  }
  return (
    <div className="thumbs" ref={ref} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
      <div style={{ height: doc.pages * row, position: "relative" }}>{items}</div>
    </div>
  );
}

// ---------------------------------------------------------------- reading mode

/** Lines from a PDF page back into paragraphs. */
function reflow(t: string) {
  const lines = t.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim());
  const full = lines.filter((l) => l.length > 20);
  const avg = full.reduce((a, l) => a + l.length, 0) / Math.max(1, full.length);
  const out: { h?: boolean; t: string }[] = [];
  let cur = "";
  const flush = () => cur && (out.push({ t: cur }), (cur = ""));
  for (const l of lines) {
    if (!l || /^\d{1,4}$/.test(l)) {
      flush();
      continue;
    }
    // A short line on its own, not ending a sentence: a heading.
    if (!cur && l.length < 70 && !/[.,;:]$/.test(l) && /^[A-Z0-9]/.test(l) && l.length < avg * 0.7) {
      out.push({ h: true, t: l });
      continue;
    }
    cur = cur.endsWith("-") && /^[a-z]/.test(l) ? cur.slice(0, -1) + l : cur ? `${cur} ${l}` : l;
    if (/[.!?:]["')\]]?$/.test(l) && l.length < avg * 0.85) flush();
  }
  flush();
  return out;
}

function ReadingMode({ doc, start, setPage, size }: { doc: Doc; start: number; setPage: (i: number) => void; size: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [texts, setTexts] = useState<Map<number, string>>(new Map());
  const loading = useRef(new Set<number>());
  useLayoutEffect(() => {
    document.getElementById(`rp${start}`)?.scrollIntoView();
  }, []);
  useEffect(() => {
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) {
          const i = Number((e.target as HTMLElement).dataset.i);
          if (e.isIntersecting && !loading.current.has(i)) {
            loading.current.add(i);
            call<string>("reader_page_text", { path: doc.path, page: i }).then((t) => setTexts((m) => new Map(m).set(i, t)));
          }
        }
      },
      { root: ref.current, rootMargin: "1200px 0px" },
    );
    const vis = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) setPage(Number((e.target as HTMLElement).dataset.i));
      },
      { root: ref.current, rootMargin: "-30% 0px -60% 0px" },
    );
    ref.current?.querySelectorAll<HTMLElement>("section").forEach((s) => (io.observe(s), vis.observe(s)));
    return () => (io.disconnect(), vis.disconnect());
  }, [doc]);
  return (
    <div className="readmode" ref={ref} style={{ fontSize: `${Math.round(18 * Math.max(0.7, Math.min(2.2, size)))}px` }}>
      <article>
        {Array.from({ length: doc.pages }, (_, i) => {
          const t = texts.get(i);
          return (
            <section key={i} id={`rp${i}`} data-i={i} style={{ minHeight: t == null ? 600 : undefined }}>
              <div className="pmark">{i + 1}</div>
              {t != null && (t.trim() ? reflow(t).map((p, k) => (p.h ? <h3 key={k}>{p.t}</h3> : <p key={k}>{p.t}</p>)) : <p className="muted">No text on this page (a picture or a scan).</p>)}
            </section>
          );
        })}
      </article>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
