/** One open PDF in one pane: pages, sidebar, tools, peek, find, read aloud. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, inTauri } from "../tools/shared";
import { I, type IconName } from "./icons";
import { Page, type PageEvents } from "./page";
import { AnnPop, PageBox, PagesDialog, Quick, ReadingMode, SignPad, Thumbs, mark, printPages, reflow } from "./parts";
import {
  COLORS,
  DEFAULT_LAYOUT,
  GAP,
  MARK_COLORS,
  bucket,
  cachedLayer,
  clamp,
  fileName,
  fitScale,
  img,
  layout,
  newId,
  rangeText,
  selectionMarks,
  upper,
  type Ann,
  type Doc,
  type Found,
  type Kind,
  type Layout,
  type Pop,
  type Saved,
  type Sign,
  type Theme,
  type Toc,
  type Tool,
} from "./lib";

type Side = "pages" | "contents" | "notes" | "marks" | "search" | null;

const TOOLS: [Tool, IconName, string, string, string][] = [
  ["select", "select", "Select", "V", "Select text, click links, fill in forms"],
  ["highlight", "highlight", "Highlight", "H", "Drag over text to highlight it, or drag a box on a picture"],
  ["underline", "underline", "Underline", "U", "Drag over text to underline it"],
  ["strike", "strike", "Strike through", "K", "Drag over text to cross it out"],
  ["note", "note", "Sticky note", "N", "Click where the note goes"],
  ["pen", "pen", "Draw", "P", "Draw on the page"],
  ["eraser", "eraser", "Eraser", "E", "Click or drag over marks to remove them"],
  ["sign", "sign", "Sign", "G", "Click to place your signature, or drag to size it"],
];

export type PaneProps = {
  doc: Doc;
  start: number;
  jump?: { page: number; n: number };
  saved: Saved;
  setSaved: (f: (s: Saved) => Saved) => void;
  anns: Ann[];
  setAnns: (f: (a: Ann[]) => Ann[]) => void;
  form: Record<string, string | boolean> | undefined;
  setForm: (key: string, v: string | boolean) => void;
  sign: Sign;
  setSign: (s: Sign) => void;
  home: () => void;
  onPage: (i: number) => void;
  openFile: (path: string) => void;
  focused: boolean;
  focus: () => void;
  split: boolean;
  unsplit?: () => void;
};

export function Reader(P: PaneProps) {
  const { doc, saved, setSaved, anns, focused } = P;
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, h: 800, w: 900 });
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [rot, setRot] = useState(0);
  const [side, setSide] = useState<Side>(() => (P.split ? null : (localStorage.getItem("kiwi.readerSide") as Side) || (doc.outline.length ? "contents" : "pages")));
  const [reading, setReading] = useState(false);
  const [page, setPage] = useState(P.start);
  const pageRef = useRef(P.start);
  pageRef.current = page;
  const [peek, setPeek] = useState<{ i: number; x: number; y: number } | null>(null);
  const [quick, setQuick] = useState<number | null>(null);
  const [find, setFind] = useState<{ q: string; hits: Found[]; done: number; at: number } | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(() => localStorage.getItem("kiwi.readerColor") || COLORS[0]);
  const [editing, setEditing] = useState<({ id: string } & Pop) | null>(null);
  const [selBar, setSelBar] = useState<Pop | null>(null);
  const [menu, setMenu] = useState<"more" | "view" | null>(null);
  const [dialog, setDialog] = useState<"print" | "extract" | "sign" | null>(null);
  const [toast, setToast] = useState<{ text: string; open?: string } | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const speakGen = useRef(0);
  const hist = useRef<{ back: number[]; fwd: number[] }>({ back: [], fwd: [] });
  const undo = useRef<Ann[][]>([]);
  const findGen = useRef(0);
  const marks = saved.marks[doc.path] ?? [];
  const lay: Layout = saved.layout ?? DEFAULT_LAYOUT;
  const dpr = devicePixelRatio || 1;

  useEffect(() => localStorage.setItem("kiwi.readerColor", color), [color]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.open ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => () => void (speakGen.current++, speechSynthesis.cancel()), []);

  // ---- marks
  const annsRef = useRef(anns);
  annsRef.current = anns;
  const putAnns = (f: (a: Ann[]) => Ann[]) => {
    undo.current.push(annsRef.current);
    if (undo.current.length > 60) undo.current.shift();
    P.setAnns(f);
  };
  const editAnn = (id: string, p: Partial<Ann>) => P.setAnns((xs) => xs.map((a) => (a.id === id ? { ...a, ...p } : a)));
  const dropAnn = (id: string) => putAnns((xs) => xs.filter((a) => a.id !== id));
  const annsOn = useMemo(() => {
    const m = new Map<number, Ann[]>();
    for (const a of anns) {
      const l = m.get(a.page);
      if (l) l.push(a);
      else m.set(a.page, [a]);
    }
    return m;
  }, [anns]);

  const markSelection = (kind: Kind, c = color, note = false) => {
    const ms = selectionMarks(box.current!, rot);
    if (!ms.length) return;
    const made = ms.map((m) => ({ id: newId(), page: m.page, kind, color: c, rects: m.rects, quote: m.quote, t: Date.now() }) as Ann);
    putAnns((xs) => [...xs, ...made]);
    getSelection()?.removeAllRanges();
    setSelBar(null);
    if (note && selBar) setEditing({ id: made[0].id, ...selBar });
  };

  // After selecting text: mark it at once with a marking tool, or offer a small bar.
  useEffect(() => {
    const up = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".selbar, .annpop, .bar-top, aside, .quick, .tools, .dialog")) return;
      setTimeout(() => {
        const sel = getSelection();
        const inside = sel?.anchorNode && box.current?.contains(sel.anchorNode) && sel.anchorNode.parentElement?.closest(".tl");
        if (!sel || sel.isCollapsed || !inside) return setSelBar(null);
        if (tool === "highlight" || tool === "underline" || tool === "strike") return markSelection(tool);
        const r = sel.getRangeAt(0).getBoundingClientRect();
        setSelBar({ x: clamp(r.left + r.width / 2 - 160, 8, innerWidth - 330), y: r.top > 70 ? r.top - 46 : r.bottom + 8 });
      });
    };
    addEventListener("mouseup", up);
    return () => removeEventListener("mouseup", up);
  });

  // ---- layout
  const fit = useMemo(() => fitScale(doc.sizes, lay, rot, view.w, view.h), [doc, lay, rot, view.w, view.h]);
  const scale = zoom === "fit" ? fit : zoom;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  // Pages are redrawn sharp once zooming stops; meanwhile they stretch.
  const [sharp, setSharp] = useState(scale);
  useEffect(() => {
    const t = setTimeout(() => setSharp(scale), 220);
    return () => clearTimeout(t);
  }, [scale]);
  const L = useMemo(() => layout(doc.sizes, scale, lay, rot, view.w, view.h), [doc, scale, lay, rot, view.w, view.h]);
  const vert = lay.dir === "v";
  const paged = zoom === "fit" && (lay.fit === "page" || !vert);

  const measure = () => {
    const el = box.current;
    if (el) setView({ top: el.scrollTop, left: el.scrollLeft, h: el.clientHeight, w: el.clientWidth });
  };
  useLayoutEffect(() => {
    measure();
    // While the split divider is dragged, pages keep their size; one re-fit at the end.
    const ro = new ResizeObserver(() => document.documentElement.dataset.resizing || measure());
    box.current && ro.observe(box.current);
    addEventListener("kiwi:resized", measure);
    return () => (ro.disconnect(), removeEventListener("kiwi:resized", measure));
  }, [reading]);

  const LRef = useRef(L);
  LRef.current = L;
  const scrollTo = (i: number, frac = 0, smooth = false) => {
    i = clamp(i, 0, doc.pages - 1);
    const el = box.current;
    if (reading) root.current?.querySelector(`.readmode [data-i="${i}"]`)?.scrollIntoView();
    else if (el) {
      const b = LRef.current.boxes[i];
      const behavior = smooth ? "smooth" : "instant";
      if (vert) el.scrollTo({ top: paged ? b.y - (el.clientHeight - b.h) / 2 : b.y - GAP + frac * b.h, behavior });
      else el.scrollTo({ left: b.x - (el.clientWidth - b.w * (lay.spread === 2 && i + 1 < doc.pages ? 2 : 1)) / 2, behavior });
    }
    setPage(i);
  };
  /** A jump you may want to come back from (links, contents, search). */
  const go = (i: number, frac = 0) => {
    if (i !== pageRef.current) {
      hist.current.back.push(pageRef.current);
      hist.current.fwd = [];
    }
    scrollTo(i, frac);
  };
  const back = () => {
    const b = hist.current.back.pop();
    if (b == null) return;
    hist.current.fwd.push(pageRef.current);
    scrollTo(b);
  };
  const forward = () => {
    const f = hist.current.fwd.pop();
    if (f == null) return;
    hist.current.back.push(pageRef.current);
    scrollTo(f);
  };
  const flip = (k: number) => scrollTo(pageRef.current - (pageRef.current % lay.spread) + k * lay.spread, 0, true);
  useLayoutEffect(() => scrollTo(P.start), []);
  useEffect(() => {
    if (P.jump) go(clamp(P.jump.page, 0, doc.pages - 1));
  }, [P.jump?.n]);
  // A new layout or turn keeps you on the same page.
  const keep = useRef(false);
  useEffect(() => {
    keep.current = true;
  }, [lay.spread, lay.dir, lay.fit, rot]);
  useLayoutEffect(() => {
    if (keep.current) (keep.current = false), scrollTo(pageRef.current);
  }, [L]);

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
    if (typeof z === "number") z = clamp(z, 0.25, 6);
    target.current = typeof z === "number" ? z : null;
    setZoom(z);
  };
  useLayoutEffect(() => {
    const p = pending.current,
      el = box.current;
    pending.current = null;
    target.current = null;
    if (!p || !el || keep.current) return;
    const k = scale / p.old;
    el.scrollTop = p.cy * k - p.y;
    el.scrollLeft = p.cx * k - p.x;
    measure();
  }, [scale]);

  // Wheel: pinch (Ctrl) zooms; in page-at-a-time views it turns pages.
  const pagedRef = useRef(paged);
  pagedRef.current = paged;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let last = 0,
      acc = 0;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const d = clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -30, 30);
        return zoomTo((target.current ?? scaleRef.current) * Math.exp(-d * 0.01), { x: e.clientX, y: e.clientY });
      }
      if (!pagedRef.current) return;
      e.preventDefault();
      acc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const now = performance.now();
      if (Math.abs(acc) < 40 || now - last < 320) return;
      last = now;
      flip(acc > 0 ? 1 : -1);
      acc = 0;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [reading, lay.spread]);

  const raf = useRef(0);
  const onScroll = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const el = box.current;
      if (!el) return;
      setView((v) => (v.top === el.scrollTop && v.left === el.scrollLeft ? v : { ...v, top: el.scrollTop, left: el.scrollLeft }));
      setPeek(null);
      setSelBar(null);
      const pos = vert ? el.scrollTop + el.clientHeight / 3 : el.scrollLeft + el.clientWidth / 2;
      const row = LRef.current.rows[upper(LRef.current.starts, pos)];
      if (row) setPage(row[0]);
    });
  };

  // Remember the page; a new page you settle on counts toward a focus sprint.
  const counted = useRef(page);
  useEffect(() => {
    const t = setTimeout(() => {
      P.onPage(page);
      if (page > counted.current) {
        counted.current = page;
        if (inTauri) call("focus_page").catch(() => {});
      }
    }, 600);
    return () => clearTimeout(t);
  }, [page]);

  const toggleMark = () =>
    setSaved((s) => {
      const m = s.marks[doc.path] ?? [];
      const next = m.includes(page) ? m.filter((x) => x !== page) : [...m, page].sort((a, b) => a - b);
      return { ...s, marks: { ...s.marks, [doc.path]: next } };
    });
  const setLay = (p: Partial<Layout>) => {
    setSaved((s) => ({ ...s, layout: { ...(s.layout ?? DEFAULT_LAYOUT), ...p } }));
    setZoom("fit");
  };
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

  // ---- read aloud (Windows' own voices, offline)
  const say = (text: string, gen: number) =>
    new Promise<void>((done) => {
      if (gen !== speakGen.current) return done();
      const u = new SpeechSynthesisUtterance(text);
      const vs = speechSynthesis.getVoices();
      const v = vs.find((v) => v.localService && v.default) ?? vs.find((v) => v.localService && /^en/i.test(v.lang)) ?? vs.find((v) => v.localService);
      if (v) u.voice = v;
      u.rate = Number(localStorage.getItem("kiwi.readerRate") || 1.05);
      u.onend = u.onerror = () => done();
      speechSynthesis.speak(u);
    });
  const sentences = (t: string) =>
    reflow(t)
      .map((p) => p.t)
      .join("\n")
      .match(/[^.!?\n]+[.!?]*["')\]]*\s*|\n/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [];
  const stopSpeaking = () => {
    speakGen.current++;
    speechSynthesis.cancel();
    setSpeaking(false);
  };
  const speakFrom = async (i: number, text?: string) => {
    stopSpeaking();
    const gen = speakGen.current;
    setSpeaking(true);
    if (text) await say(text, gen);
    else
      for (let p = i; p < doc.pages && gen === speakGen.current; p++) {
        if (p !== i) scrollTo(p, 0, true);
        let t = await call<string>("reader_page_text", { path: doc.path, page: p }).catch(() => "");
        if (!t.trim()) t = cachedLayer(doc.path, p)?.segs.map((s) => s.t).join("\n") ?? "";
        for (const s of sentences(t)) await say(s, gen);
      }
    if (gen === speakGen.current) setSpeaking(false);
  };

  // ---- saving, printing
  const formFields = () =>
    Object.entries(P.form ?? {}).map(([k, v]) => {
      const [pg, idx] = k.split(":").map(Number);
      return typeof v === "boolean" ? { page: pg, idx, checked: v } : { page: pg, idx, value: v };
    });
  const exportCopy = async () => {
    setMenu(null);
    const fields = formFields();
    if (!anns.length && !fields.length) return setToast({ text: "Add a highlight, a note or fill in the form first." });
    try {
      const out = await call<string | null>("reader_export", { path: doc.path, anns, fields });
      if (out) setToast({ text: `Saved ${fileName(out)}`, open: out });
    } catch (e) {
      setToast({ text: String(e) });
    }
  };
  const combine = async () => {
    setMenu(null);
    const more = await call<string[]>("reader_pick_many");
    if (!more.length) return;
    try {
      const out = await call<string | null>("reader_merge", { paths: [doc.path, ...more] });
      if (out) setToast({ text: `Combined into ${fileName(out)}`, open: out });
    } catch (e) {
      setToast({ text: String(e) });
    }
  };
  const copyPage = async () => {
    setMenu(null);
    const t = await call<string>("reader_page_text", { path: doc.path, page });
    await navigator.clipboard.writeText(t || (cachedLayer(doc.path, page)?.segs.map((s) => s.t).join("\n") ?? ""));
    setToast({ text: `Copied the text of page ${page + 1}.` });
  };
  const fullscreen = async () => {
    setMenu(null);
    if (!inTauri) return;
    const w = (await import("@tauri-apps/api/window")).getCurrentWindow();
    w.setFullscreen(!(await w.isFullscreen()));
  };
  const pickTool = (t: Tool) => {
    if (t === "sign" && !P.sign) setDialog("sign");
    setTool(t);
    if ((t === "pen" || t === "sign") && (color === COLORS[0] || MARK_COLORS.includes(color))) setColor(t === "sign" ? COLORS[6] : COLORS[5]);
    if (MARK_COLORS.indexOf(color) < 0 && t !== "pen" && t !== "sign" && t !== "select" && t !== "eraser") setColor(COLORS[0]);
  };

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focused) return;
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
      const key = e.key.toLowerCase();
      if (dialog) return;
      if (e.ctrlKey && key === "f") (e.preventDefault(), searchRef.current?.focus(), searchRef.current?.select());
      else if (e.ctrlKey && key === "p") (e.preventDefault(), setDialog("print"));
      else if (e.ctrlKey && key === "s") (e.preventDefault(), exportCopy());
      else if (e.ctrlKey && (e.key === "=" || e.key === "+")) (e.preventDefault(), zoomTo(scale * 1.15));
      else if (e.ctrlKey && e.key === "-") (e.preventDefault(), zoomTo(scale / 1.15));
      else if (e.ctrlKey && e.key === "0") (e.preventDefault(), zoomTo("fit"));
      else if (e.ctrlKey && key === "b") (e.preventDefault(), toggleMark());
      else if (e.ctrlKey && key === "r") (e.preventDefault(), setRot((r) => (r + (e.shiftKey ? 270 : 90)) % 360));
      else if (e.ctrlKey && key === "z" && !typing) {
        e.preventDefault();
        const prev = undo.current.pop();
        if (prev) P.setAnns(() => prev);
      } else if (e.altKey && e.key === "ArrowLeft") (e.preventDefault(), back());
      else if (e.altKey && e.key === "ArrowRight") (e.preventDefault(), forward());
      else if (e.key === "F11") (e.preventDefault(), fullscreen());
      else if (e.key === "F3" || (e.key === "Enter" && e.target === searchRef.current)) (e.preventDefault(), step(e.shiftKey ? -1 : 1));
      else if (e.key === "Escape") {
        if (editing) setEditing(null);
        else if (menu) setMenu(null);
        else if (quick != null) setQuick(null);
        else if (tool !== "select") setTool("select");
        else if (speaking) stopSpeaking();
        else if (find) (setFind(null), (findGen.current += 1));
        setSelBar(null);
      } else if (typing || e.ctrlKey || e.altKey) return;
      else if (quick != null && (e.key === "ArrowRight" || e.key === "ArrowLeft")) setQuick(clamp(quick + (e.key === "ArrowRight" ? 1 : -1), 0, doc.pages - 1));
      else if (!reading && (e.key === "ArrowRight" || e.key === "ArrowLeft")) (e.preventDefault(), flip(e.key === "ArrowRight" ? 1 : -1));
      else if (!reading && paged && (e.key === "PageDown" || e.key === "PageUp" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp"))
        (e.preventDefault(), flip(e.key === "PageUp" || e.key === "ArrowUp" || (e.key === " " && e.shiftKey) ? -1 : 1));
      else if (e.key === "Delete" && editing) (dropAnn(editing.id), setEditing(null));
      else {
        const t = TOOLS.find((t) => t[3].toLowerCase() === key);
        if (t && !reading) pickTool(t[0]);
      }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });

  // Stable handlers for pages (they read the latest state through a ref).
  const live = useRef<PageEvents>(null!);
  live.current = {
    add: (a, pop) => {
      putAnns((xs) => [...xs, a]);
      if (a.kind === "note" && pop) setEditing({ id: a.id, ...pop });
    },
    erase: dropAnn,
    open: (id, p) => setEditing({ id, ...p }),
    move: (id, at) => editAnn(id, { at }),
    link: (l, e) => {
      setPeek(null);
      if (l.uri) return void call("reader_open_url", { url: l.uri });
      if (l.page == null) return;
      if (e.ctrlKey || e.shiftKey) setQuick(l.page);
      else go(l.page);
    },
    linkHover: (l, at) => setPeek(l && l.page != null ? { i: l.page, ...at } : null),
    field: (_pg, idx, v) => P.setForm(`${_pg}:${idx}`, v),
    needSign: () => setDialog("sign"),
    done: () => setTool("select"),
  };
  const ev = useMemo<PageEvents>(
    () => ({
      add: (a, p) => live.current.add(a, p),
      erase: (id) => live.current.erase(id),
      open: (id, p) => live.current.open(id, p),
      move: (id, at) => live.current.move(id, at),
      link: (l, e) => live.current.link(l, e),
      linkHover: (l, at) => live.current.linkHover(l, at),
      field: (pg, idx, v) => live.current.field(pg, idx, v),
      needSign: () => live.current.needSign(),
      done: () => live.current.done(),
    }),
    [],
  );

  // Pages on screen (plus a screen either way).
  const pos = vert ? view.top : view.left;
  const size = vert ? view.h : view.w;
  const r0 = Math.max(0, upper(L.starts, pos - size) - 1);
  const r1 = Math.min(L.rows.length - 1, upper(L.starts, pos + size * 2));
  const visible: number[] = [];
  for (let r = r0; r <= r1; r++) visible.push(...L.rows[r]);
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
      <I n="eye" s={14} />
    </span>
  );
  const hoverPeek = (i: number) => (e: React.MouseEvent) => setPeek({ i, x: e.currentTarget.getBoundingClientRect().right + 8, y: e.clientY });
  const editingAnn = editing && anns.find((a) => a.id === editing.id);
  const hint = TOOLS.find((t) => t[0] === tool && tool !== "select");
  const NO_EMPTY: Ann[] = useMemo(() => [], []);

  return (
    <div className={`reader${focused ? " focused" : ""}`} ref={root} onPointerDownCapture={P.focus}>
      <div className="bar-top">
        <button className="ib" title="Home" onClick={P.home}>
          <I n="home" />
        </button>
        <button className={`ib${side ? " on" : ""}`} title="Sidebar" onClick={() => setSide(side ? null : doc.outline.length ? "contents" : "pages")}>
          <I n="side" />
        </button>
        <button className="ib wide" title="Back (Alt ←)" disabled={!hist.current.back.length} onClick={back}>
          <I n="back" />
        </button>
        <button className="ib wide" title="Forward (Alt →)" disabled={!hist.current.fwd.length} onClick={forward}>
          <I n="fwd" />
        </button>
        <div className="ttl">
          <b>{doc.title}</b>
          {section && <small>{section}</small>}
        </div>
        <PageBox doc={doc} page={page} go={go} setPeek={setPeek} />
        <div className="grp wide">
          <button className="ib" title="Zoom out (Ctrl −, or pinch)" onClick={() => zoomTo(scale / 1.15)}>
            <I n="minus" />
          </button>
          <button className="zv" title="Fit (Ctrl 0)" onClick={() => zoomTo("fit")}>
            {zoom === "fit" ? "Fit" : `${Math.round(scale * 100)}%`}
          </button>
          <button className="ib" title="Zoom in (Ctrl +, or pinch)" onClick={() => zoomTo(scale * 1.15)}>
            <I n="plus" />
          </button>
        </div>
        <div className="find">
          <I n="search" s={15} />
          <input ref={searchRef} placeholder="Find" defaultValue={find?.q ?? ""} onChange={(e) => runFind(e.target.value)} spellCheck={false} title="Find in this PDF (Ctrl F, then Enter / F3)" />
          {find && find.q.length > 1 && <span className="cnt">{find.hits.length ? `${find.at + 1}/${find.hits.length}` : find.done < doc.pages ? "…" : "0"}</span>}
        </div>
        <button className={`ib${quick != null ? " on" : ""}`} title="Peek at another page without leaving this one" onClick={() => setQuick(quick != null ? null : Math.min(doc.pages - 1, page + 1))}>
          <I n="eye" />
        </button>
        <button className={`ib${speaking ? " on" : ""}`} title={speaking ? "Stop reading (Esc)" : "Read aloud from this page"} onClick={() => (speaking ? stopSpeaking() : speakFrom(page))}>
          <I n={speaking ? "stop" : "speak"} />
        </button>
        <div className="more">
          <button className={`ib${menu === "view" ? " on" : ""}`} title="View: pages, direction, turn, themes" onClick={() => setMenu(menu === "view" ? null : "view")}>
            <I n="layout" />
          </button>
          {menu === "view" && (
            <>
              <div className="scrim" onPointerDown={() => setMenu(null)} />
              <div className="menu viewmenu">
                <small>Pages</small>
                <div className="seg">
                  <button className={lay.spread === 1 ? "on" : ""} onClick={() => setLay({ spread: 1 })}>
                    <I n="one" /> One
                  </button>
                  <button className={lay.spread === 2 ? "on" : ""} onClick={() => setLay({ spread: 2 })}>
                    <I n="two" /> Two
                  </button>
                </div>
                <small>Scroll</small>
                <div className="seg">
                  <button className={vert ? "on" : ""} onClick={() => setLay({ dir: "v" })}>
                    <I n="vert" /> Down
                  </button>
                  <button className={!vert ? "on" : ""} onClick={() => setLay({ dir: "h" })}>
                    <I n="horiz" /> Across
                  </button>
                </div>
                <small>Fit</small>
                <div className="seg">
                  <button className={lay.fit === "width" && vert ? "on" : ""} disabled={!vert} onClick={() => setLay({ fit: "width" })}>
                    <I n="fitw" /> Width
                  </button>
                  <button className={lay.fit === "page" || !vert ? "on" : ""} onClick={() => setLay({ fit: "page" })}>
                    <I n="fitp" /> Whole page
                  </button>
                </div>
                <div className="seg">
                  <button onClick={() => setRot((r) => (r + 270) % 360)} title="Turn left (Ctrl Shift R)">
                    <I n="rotate" /> ⟲
                  </button>
                  <button onClick={() => setRot((r) => (r + 90) % 360)} title="Turn right (Ctrl R)">
                    <I n="rotate" /> ⟳
                  </button>
                </div>
                <button className={reading ? "on" : ""} onClick={() => (setReading(!reading), setMenu(null))}>
                  <span>
                    <I n="read" /> Reading mode: just the text
                  </span>
                </button>
                <small>Theme</small>
                <div className="seg">
                  {(["light", "sepia", "night"] as Theme[]).map((t) => (
                    <button key={t} className={saved.theme === t ? "on" : ""} onClick={() => theme(t)}>
                      <i className={`sw ${t}`} /> {t[0].toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
        <button className={`ib wide${marks.includes(page) ? " on" : ""}`} title="Bookmark this page (Ctrl B)" onClick={toggleMark}>
          <I n="mark" fill={marks.includes(page)} />
        </button>
        <div className="more">
          <button className={`ib${menu === "more" ? " on" : ""}`} title="More" onClick={() => setMenu(menu === "more" ? null : "more")}>
            <I n="more" />
          </button>
          {menu === "more" && (
            <>
              <div className="scrim" onPointerDown={() => setMenu(null)} />
              <div className="menu">
                <button onClick={() => (setMenu(null), setDialog("print"))}>
                  <span>
                    <I n="print" /> Print…
                  </span>
                  <kbd>Ctrl P</kbd>
                </button>
                <button onClick={exportCopy}>
                  <span>
                    <I n="save" /> Save a copy with my notes{P.form && Object.keys(P.form).length ? " and form" : ""}…
                  </span>
                  <kbd>Ctrl S</kbd>
                </button>
                <button onClick={() => (setMenu(null), setDialog("extract"))}>
                  <span>
                    <I n="extract" /> Save some pages as a new PDF…
                  </span>
                </button>
                <button onClick={combine}>
                  <span>
                    <I n="merge" /> Combine with other PDFs…
                  </span>
                </button>
                <i className="hr" />
                <button onClick={() => (setMenu(null), call("reader_pin", { path: doc.path, page }))}>
                  <span>
                    <I n="pin" /> Pin this page on screen
                  </span>
                </button>
                <button onClick={copyPage}>
                  <span>
                    <I n="copy" /> Copy this page's text
                  </span>
                </button>
                <button onClick={() => (setMenu(null), setDialog("sign"))}>
                  <span>
                    <I n="sign" /> {P.sign ? "Redraw my signature" : "Make my signature"}
                  </span>
                </button>
                <button onClick={fullscreen}>
                  <span>
                    <I n="full" /> Full screen
                  </span>
                  <kbd>F11</kbd>
                </button>
              </div>
            </>
          )}
        </div>
        {P.split && P.unsplit && (
          <button className="ib" title="Close this side" onClick={P.unsplit}>
            <I n="close" />
          </button>
        )}
      </div>

      <div className="body">
        {side && (
          <aside>
            <div className="tabs">
              {(
                [
                  ["pages", "grid", "Pages"],
                  ["contents", "list", "Contents"],
                  ["notes", "note", "Your notes"],
                  ["marks", "mark", "Bookmarks"],
                  ["search", "search", "Search results"],
                ] as [Side, IconName, string][]
              ).map(([s, icon, label]) => (
                <button key={s} className={side === s ? "on" : ""} title={label} onClick={() => setSide(s)}>
                  <I n={icon} s={17} />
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
                    <button className="btn sm" onClick={exportCopy}>
                      <I n="save" s={15} /> Save a copy with my notes
                    </button>
                    {[...anns]
                      .sort((a, b) => a.page - b.page || (a.rects?.[0]?.[1] ?? a.at?.[1] ?? 0) - (b.rects?.[0]?.[1] ?? b.at?.[1] ?? 0))
                      .map((a) => (
                        <button key={a.id} onClick={(e) => (scrollTo(a.page, Math.max(0, (a.rects?.[0]?.[1] ?? a.at?.[1] ?? 0) - 0.2)), a.kind !== "ink" && setEditing({ id: a.id, x: e.currentTarget.getBoundingClientRect().right + 8, y: e.clientY }))}>
                          <small>
                            <i className="dot" style={{ background: a.color }} /> {a.sig ? "Signature" : a.kind === "note" ? "Note" : a.kind === "ink" ? "Drawing" : a.kind[0].toUpperCase() + a.kind.slice(1)} · page {a.page + 1}
                            {eye(a.page)}
                          </small>
                          {a.quote && <span className="q">“{a.quote.slice(0, 160)}”</span>}
                          {a.text && <span>{a.text}</span>}
                        </button>
                      ))}
                  </>
                ) : (
                  <p className="none">Select text to highlight it, or press N and click to leave a sticky note. They show up here, and in Spotlight with “&gt; pdfnote”.</p>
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
                <p className="none">No bookmarks yet. Press the bookmark button or Ctrl+B to mark a page.</p>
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
            <div className={`scroll tool-${tool}${paged ? ` snap ${vert ? "sv" : "sh"}` : ""}`} ref={box} onScroll={onScroll} onMouseUp={(e) => (e.button === 3 ? back() : e.button === 4 ? forward() : null)}>
              <div className="canvas" style={{ height: L.H, width: L.W }}>
                {visible.map((i) => {
                  const b = L.boxes[i];
                  const [pw, ph] = doc.sizes[i];
                  return (
                    <Page
                      key={i}
                      path={doc.path}
                      i={i}
                      pw={pw}
                      ph={ph}
                      x={b.x}
                      y={b.y}
                      w={b.w}
                      h={b.h}
                      rot={rot}
                      px={bucket(pw * sharp * dpr)}
                      found={hitsOn.get(i)?.rects}
                      active={find?.hits[find.at]?.page === i}
                      anns={annsOn.get(i) ?? NO_EMPTY}
                      tool={tool}
                      color={color}
                      form={P.form}
                      sign={P.sign}
                      ev={ev}
                    />
                  );
                })}
              </div>
            </div>
          )}
          {!reading && (
            <div className="toolwrap">
              {hint && <div className="hint">{hint[4]} · Esc to stop</div>}
              <div className="tools">
                {TOOLS.map(([t, icon, label, key]) => (
                  <button key={t} className={tool === t ? "on" : ""} title={`${label} (${key})`} onClick={() => pickTool(tool === t && t !== "select" ? "select" : t)}>
                    <I n={icon} />
                  </button>
                ))}
                {tool !== "select" && tool !== "eraser" && (
                  <>
                    <i className="sep" />
                    {(tool === "pen" || tool === "sign" ? COLORS : MARK_COLORS).map((c) => (
                      <button key={c} className={`cdot${color === c ? " on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} title="Colour" />
                    ))}
                  </>
                )}
              </div>
            </div>
          )}
          {quick != null && <Quick doc={doc} i={quick} set={setQuick} anns={annsOn.get(quick) ?? NO_EMPTY} close={() => setQuick(null)} go={(i) => (go(i), setQuick(null))} />}
        </div>
      </div>

      {selBar && (
        <div className="selbar" style={{ left: selBar.x, top: selBar.y }} onMouseDown={(e) => e.preventDefault()}>
          {MARK_COLORS.map((c) => (
            <button key={c} className="cdot" style={{ background: c }} title="Highlight" onClick={() => markSelection("highlight", c)} />
          ))}
          <i className="sep" />
          <button title="Underline" onClick={() => markSelection("underline")}>
            <I n="underline" s={16} />
          </button>
          <button title="Strike through" onClick={() => markSelection("strike", "#e5484d")}>
            <I n="strike" s={16} />
          </button>
          <button title="Highlight and add a note" onClick={() => markSelection("highlight", MARK_COLORS.includes(color) ? color : COLORS[0], true)}>
            <I n="note" s={16} />
          </button>
          <button title="Read it aloud" onClick={() => (speakFrom(page, getSelection()?.toString() ?? ""), setSelBar(null))}>
            <I n="speak" s={16} />
          </button>
          <button title="Copy" onClick={() => (navigator.clipboard.writeText(getSelection()?.toString() ?? ""), setSelBar(null))}>
            <I n="copy" s={16} />
          </button>
        </div>
      )}
      {editing && editingAnn && <AnnPop ann={editingAnn} at={editing} edit={(p) => editAnn(editingAnn.id, p)} drop={() => (dropAnn(editingAnn.id), setEditing(null))} close={() => setEditing(null)} />}
      {peek && (
        <div className="peek" style={{ left: clamp(peek.x, 8, innerWidth - 330), top: clamp(peek.y - 160, 8, innerHeight - 440) }}>
          <img src={img(doc.path, peek.i, 600)} alt="" />
          <small>Page {peek.i + 1}</small>
        </div>
      )}
      {dialog === "print" && <PagesDialog title="Print" verb="Print" doc={doc} page={page} notes={anns.length > 0} run={(ps, n) => printPages(doc, ps, n ? anns : [], rot)} close={() => setDialog(null)} />}
      {dialog === "extract" && (
        <PagesDialog
          title="Save pages as a new PDF"
          verb="Save"
          doc={doc}
          page={page}
          run={async (ps) => {
            try {
              const out = await call<string | null>("reader_extract", { path: doc.path, pages: rangeText(ps) });
              if (out) setToast({ text: `Saved ${fileName(out)}`, open: out });
            } catch (e) {
              setToast({ text: String(e) });
            }
          }}
          close={() => setDialog(null)}
        />
      )}
      {dialog === "sign" && <SignPad done={(s) => (P.setSign(s), setDialog(null), setTool("sign"))} close={() => (setDialog(null), !P.sign && setTool("select"))} />}
      {toast && (
        <div className="toast">
          {toast.text}
          {toast.open && (
            <button onClick={() => (P.openFile(toast.open!), setToast(null))}>
              Open
            </button>
          )}
        </div>
      )}
    </div>
  );
}
