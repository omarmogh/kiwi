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

type Side = "pages" | "contents" | "marks" | "search" | null;

function Reader({ doc, start, saved, setSaved, home }: { doc: Doc; start: number; saved: Saved; setSaved: (f: (s: Saved) => Saved) => void; home: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 800, w: 900 });
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [side, setSide] = useState<Side>(() => (localStorage.getItem("kiwi.readerSide") as Side) ?? (doc.outline.length ? "contents" : "pages"));
  const [reading, setReading] = useState(false);
  const [page, setPage] = useState(start);
  const [peek, setPeek] = useState<{ i: number; x: number; y: number } | null>(null);
  const [find, setFind] = useState<{ q: string; hits: Found[]; done: number; at: number } | null>(null);
  const findGen = useRef(0);
  const marks = saved.marks[doc.path] ?? [];
  const dpr = devicePixelRatio || 1;

  useEffect(() => localStorage.setItem("kiwi.readerSide", side ?? ""), [side]);

  // Layout: page tops for the current scale.
  const maxW = useMemo(() => Math.max(...doc.sizes.map((s) => s[0]), 1), [doc]);
  const fit = Math.min((view.w - 48) / maxW, 1.7);
  const scale = zoom === "fit" ? Math.max(0.2, fit) : zoom;
  const tops = useMemo(() => {
    const t = [GAP];
    for (const [, h] of doc.sizes) t.push(t[t.length - 1] + h * scale + GAP);
    return t;
  }, [doc, scale]);
  const total = tops[tops.length - 1];

  const measure = () => {
    const el = box.current;
    if (el) setView({ top: el.scrollTop, h: el.clientHeight, w: el.clientWidth });
  };
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    box.current && ro.observe(box.current);
    return () => ro.disconnect();
  }, [reading]);

  const go = (i: number, frac = 0) => {
    i = Math.max(0, Math.min(doc.pages - 1, i));
    if (reading) document.getElementById(`rp${i}`)?.scrollIntoView();
    else if (box.current) box.current.scrollTop = tops[i] - GAP + frac * doc.sizes[i][1] * scale;
    setPage(i);
  };
  // Open where we left off.
  useLayoutEffect(() => {
    go(start);
  }, []);

  // Keep the same spot when zooming.
  const anchor = useRef<{ i: number; f: number } | null>(null);
  const rezoom = (z: number | "fit") => {
    const i = page;
    anchor.current = { i, f: (view.top - tops[i]) / (doc.sizes[i][1] * scale) };
    setZoom(z);
  };
  useLayoutEffect(() => {
    if (anchor.current) go(anchor.current.i, Math.max(0, anchor.current.f));
    anchor.current = null;
  }, [scale]);

  const onScroll = () => {
    const el = box.current!;
    setView((v) => ({ ...v, top: el.scrollTop }));
    if (reading) return;
    const y = el.scrollTop + el.clientHeight / 3;
    let lo = 0,
      hi = doc.pages - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (tops[m] <= y) lo = m;
      else hi = m - 1;
    }
    setPage(lo);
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
      if (from === 0 && got.length) go(got[0].page);
    }
  };
  const step = (k: number) => {
    if (!find?.hits.length) return;
    const at = (find.at + k + find.hits.length) % find.hits.length;
    setFind({ ...find, at });
    const h = find.hits[at];
    go(h.page, Math.max(0, (h.rects[0]?.[1] ?? 0) - 0.15));
  };

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).tagName === "INPUT";
      if (e.ctrlKey && e.key.toLowerCase() === "f") (e.preventDefault(), searchRef.current?.focus(), searchRef.current?.select());
      else if (e.ctrlKey && (e.key === "=" || e.key === "+")) (e.preventDefault(), rezoom(Math.min(5, scale * 1.15)));
      else if (e.ctrlKey && e.key === "-") (e.preventDefault(), rezoom(Math.max(0.25, scale / 1.15)));
      else if (e.ctrlKey && e.key === "0") (e.preventDefault(), rezoom("fit"));
      else if (e.ctrlKey && e.key.toLowerCase() === "b") (e.preventDefault(), toggleMark());
      else if (e.key === "F3" || (e.key === "Enter" && e.target === searchRef.current)) (e.preventDefault(), step(e.shiftKey ? -1 : 1));
      else if (e.key === "Escape" && find) (setFind(null), (findGen.current += 1));
      else if (!typing && !e.ctrlKey && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !reading) go(page + (e.key === "ArrowRight" ? 1 : -1));
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });
  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey) rezoom(Math.max(0.25, Math.min(5, scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
  };

  // Pages on screen (plus one screen either way).
  const first = Math.max(0, upper(tops, view.top - view.h) - 1);
  const last = Math.min(doc.pages - 1, upper(tops, view.top + view.h * 2));
  const visible = [];
  for (let i = first; i <= last; i++) visible.push(i);
  const pageW = maxW * scale;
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

  return (
    <div className="reader">
      <div className="bar-top">
        <button className="ib" title="Home" onClick={home}>⌂</button>
        <button className={`ib${side ? " on" : ""}`} title="Sidebar" onClick={() => setSide(side ? null : doc.outline.length ? "contents" : "pages")}>☰</button>
        <div className="ttl">
          <b>{doc.title}</b>
          {section && <small>{section}</small>}
        </div>
        <PageBox doc={doc} page={page} go={go} setPeek={setPeek} />
        <div className="grp">
          <button className="ib" title="Zoom out (Ctrl −)" onClick={() => rezoom(Math.max(0.25, scale / 1.15))}>−</button>
          <button className="zv" title="Fit width (Ctrl 0)" onClick={() => rezoom("fit")}>{zoom === "fit" ? "Fit" : `${Math.round(scale * 100)}%`}</button>
          <button className="ib" title="Zoom in (Ctrl +)" onClick={() => rezoom(Math.min(5, scale * 1.15))}>+</button>
        </div>
        <div className="find">
          <input ref={searchRef} placeholder="Find (Ctrl F)" defaultValue={find?.q ?? ""} onChange={(e) => runFind(e.target.value)} spellCheck={false} />
          {find && find.q.length > 1 && (
            <span className="cnt">
              {find.hits.length ? `${find.at + 1}/${find.hits.length}` : find.done < doc.pages ? "…" : "0"}
            </span>
          )}
        </div>
        <button className={`ib${reading ? " on" : ""}`} title="Reading mode: just the text" onClick={() => setReading(!reading)}>Aa</button>
        <div className="grp themes">
          {(["light", "sepia", "night"] as Theme[]).map((t) => (
            <button key={t} className={`sw ${t}${saved.theme === t ? " on" : ""}`} title={t[0].toUpperCase() + t.slice(1)} onClick={() => theme(t)} />
          ))}
        </div>
        <button className={`ib${marks.includes(page) ? " on" : ""}`} title="Bookmark this page (Ctrl B)" onClick={toggleMark}>{marks.includes(page) ? "★" : "☆"}</button>
        <button className="ib" title="Pin this page on screen" onClick={() => call("reader_pin", { path: doc.path, page })}>📌</button>
      </div>

      <div className="body">
        {side && (
          <aside>
            <div className="tabs">
              {(["pages", "contents", "marks", "search"] as Side[]).map((s) => (
                <button key={s} className={side === s ? "on" : ""} onClick={() => setSide(s)}>
                  {s === "pages" ? "Pages" : s === "contents" ? "Contents" : s === "marks" ? `Marks${marks.length ? ` ${marks.length}` : ""}` : "Search"}
                </button>
              ))}
            </div>
            {side === "pages" && <Thumbs doc={doc} page={page} go={go} />}
            {side === "contents" &&
              (doc.outline.length ? (
                <div className="toc">
                  {doc.outline.map((t, i) => (
                    <button
                      key={i}
                      className={`d${Math.min(t.depth, 4)}${t.title === section ? " on" : ""}`}
                      onClick={() => t.page >= 0 && go(t.page)}
                      onMouseEnter={(e) => t.page >= 0 && setPeek({ i: t.page, x: e.currentTarget.getBoundingClientRect().right + 8, y: e.clientY })}
                      onMouseLeave={() => setPeek(null)}
                    >
                      <span>{t.title}</span>
                      {t.page >= 0 && <small>{t.page + 1}</small>}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="none">This PDF has no table of contents.</p>
              ))}
            {side === "marks" &&
              (marks.length ? (
                <div className="marks">
                  {marks.map((m) => (
                    <button key={m} onClick={() => go(m)} className={m === page ? "on" : ""}>
                      <img src={img(doc.path, m, 150)} alt="" />
                      <span>Page {m + 1}</span>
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
                      <small>Page {h.page + 1}</small>
                      <span>{mark(h.snippet, find.q)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="none">Type in Find to search this PDF.</p>
              ))}
          </aside>
        )}

        {reading ? (
          <ReadingMode doc={doc} start={page} setPage={setPage} size={zoom === "fit" ? 1 : scale} />
        ) : (
          <div className="scroll" ref={box} onScroll={onScroll} onWheel={onWheel}>
            <div className="canvas" style={{ height: total, width: Math.max(view.w, pageW + 32) }}>
              {visible.map((i) => {
                const [w, h] = doc.sizes[i];
                const W = w * scale,
                  H = h * scale;
                return (
                  <Page
                    key={i}
                    doc={doc}
                    i={i}
                    style={{ top: tops[i], left: Math.max(16, (Math.max(view.w, pageW + 32) - W) / 2), width: W, height: H }}
                    px={bucket(W * dpr)}
                    found={hitsOn.get(i)}
                    active={find?.hits[find.at]?.page === i}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
      {peek && (
        <div className="peek" style={{ left: Math.min(peek.x, innerWidth - 330), top: Math.max(56, Math.min(peek.y - 160, innerHeight - 440)) }}>
          <img src={img(doc.path, peek.i, 600)} alt="" />
          <small>Page {peek.i + 1}</small>
        </div>
      )}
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

/** Page number box; typing a number peeks at that page before jumping. */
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
        title="Type a page to peek at it, Enter to go"
      />
      <span>/ {doc.pages}</span>
    </div>
  );
}

const ctx = document.createElement("canvas").getContext("2d")!;
const textCache = new Map<string, Seg[]>();

function Page({ doc, i, style, px, found, active }: { doc: Doc; i: number; style: React.CSSProperties; px: number; found?: Found; active: boolean }) {
  const key = `${doc.path}#${i}`;
  const [segs, setSegs] = useState<Seg[] | null>(() => textCache.get(key) ?? null);
  const H = style.height as number,
    W = style.width as number;
  useEffect(() => {
    if (segs) return;
    // Text only once the page has settled on screen.
    const t = setTimeout(
      () =>
        call<Seg[]>("reader_text", { path: doc.path, page: i })
          .then((s) => (textCache.size > 300 && textCache.clear(), textCache.set(key, s), setSegs(s)))
          .catch(() => {}),
      180,
    );
    return () => clearTimeout(t);
  }, [key]);
  return (
    <div className="page" style={style}>
      <img src={img(doc.path, i, px)} alt="" draggable={false} />
      {found && (
        <div className="hl">
          {found.rects.map((r, k) => (
            <i key={k} className={active ? "on" : ""} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />
          ))}
        </div>
      )}
      {segs && (
        <div className="tl">
          {segs.map((s, k) => {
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
      <small className="pno">{i + 1}</small>
    </div>
  );
}

function Thumbs({ doc, page, go }: { doc: Doc; page: number; go: (i: number) => void }) {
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
