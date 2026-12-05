/**
 * Kiwiti Reader: a light PDF reader with tabs and side-by-side panes. Pages are
 * drawn by Pdfium in Rust and only the pages on screen exist in the page, so
 * a 3000-page book scrolls as lightly as a leaflet.
 */
import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import { call, inTauri, useStore } from "../tools/shared";
import { Home } from "./home";
import { I } from "./icons";
import { Reader } from "./view";
import { clamp, fileName, type Ann, type Doc, type Forms, type Recent, type Saved, type Sign } from "./lib";
import "./reader.css";

type Tab = { id: number; path: string | null; doc?: Doc; err?: string; page: number; jump?: { page: number; n: number } };
type Zone = "left" | "right" | "center";
type Where = "tab" | "here" | "left" | "right";
const NONE: Ann[] = [];

function App() {
  const [saved, setSaved, ready] = useStore<Saved>("reader", { recent: [], marks: {}, theme: "light" });
  const [notes, setNotes] = useStore<Record<string, Ann[]>>("reader-notes", {});
  const [forms, setForms] = useStore<Forms>("reader-forms", {});
  const [sign, setSign] = useStore<Sign>("reader-sign", null);
  const [tabs, setTabs] = useState<Tab[]>([{ id: 0, path: null, page: 0 }]);
  const [panes, setPanes] = useState<number[]>([0]);
  const [focus, setFocus] = useState(0);
  const [ratio, setRatio] = useState(() => Number(localStorage.getItem("kiwi.readerSplit")) || 0.5);
  const [drop, setDrop] = useState<{ zone: Zone; what: "file" | "tab" } | null>(null);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number } | null>(null);
  const nextId = useRef(1);
  const panesEl = useRef<HTMLDivElement>(null);
  const barEl = useRef<HTMLDivElement>(null);
  // Latest state for listeners and async work.
  const S = useRef({ tabs, panes, focus, saved });
  S.current = { tabs, panes, focus, saved };

  const focused = tabs.find((t) => t.id === panes[Math.min(focus, panes.length - 1)]);

  const load = async (id: number, path: string, page?: number) => {
    try {
      const d = await call<Doc>("reader_open", { path });
      const old = S.current.saved.recent.find((r) => r.path === path);
      const start = clamp(page ?? old?.page ?? 1, 1, d.pages) - 1;
      setSaved((s) => {
        const r: Recent = { path, title: d.title, page: start + 1, pages: d.pages, at: Date.now() };
        return { ...s, recent: [r, ...s.recent.filter((x) => x.path !== path)].slice(0, 40) };
      });
      setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, doc: d, page: start, err: undefined } : t)));
    } catch (e) {
      setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, path: null, doc: undefined, err: String(e) } : t)));
    }
  };

  /** Show a tab in the pane you're using (or move to the pane that already has it). */
  const show = (id: number) => {
    const { panes: ps, focus: f } = S.current;
    const k = ps.indexOf(id);
    if (k >= 0) return setFocus(k);
    setPanes(ps.map((p, i) => (i === f ? id : p)));
  };

  /** Put a tab on one side, splitting the window if it isn't yet. */
  const side = (id: number, s: "left" | "right") => {
    const { panes: ps, focus: f, tabs: ts } = S.current;
    let other = ps.length === 2 ? ps[s === "left" ? 1 : 0] : ps[f];
    if (other === id) {
      if (ps.length === 2) other = ps[s === "left" ? 0 : 1];
      else {
        // Splitting a tab with itself: pair it with its neighbour.
        const i = ts.findIndex((t) => t.id === id);
        const n = ts[i + 1] ?? ts[i - 1];
        if (!n) return;
        other = n.id;
      }
    }
    setPanes(s === "left" ? [id, other] : [other, id]);
    setFocus(s === "left" ? 0 : 1);
  };

  const open = (path: string, page?: number, where: Where = "tab") => {
    const { tabs: ts, panes: ps, focus: f } = S.current;
    const have = ts.find((t) => t.path === path);
    const cur = ts.find((t) => t.id === ps[f]);
    let id: number;
    if (have) {
      id = have.id;
      if (page) setTabs((xs) => xs.map((t) => (t.id === id ? { ...t, jump: { page: page - 1, n: Date.now() } } : t)));
    } else if (cur && (where === "here" || (where === "tab" && !cur.path))) {
      id = cur.id;
      setTabs((xs) => xs.map((t) => (t.id === id ? { id, path, page: 0 } : t)));
      load(id, path, page);
    } else {
      id = nextId.current++;
      setTabs((xs) => {
        const at = xs.findIndex((t) => t.id === ps[f]);
        const next = [...xs];
        next.splice(at + 1, 0, { id, path, page: 0 });
        return next;
      });
      load(id, path, page);
    }
    if (where === "left" || where === "right") setTimeout(() => side(id, where));
    else setTimeout(() => show(id));
  };

  const newTab = () => {
    const id = nextId.current++;
    setTabs((xs) => [...xs, { id, path: null, page: 0 }]);
    setTimeout(() => show(id));
  };

  const close = (id: number) => {
    const { tabs: ts, panes: ps } = S.current;
    const i = ts.findIndex((t) => t.id === id);
    let rest = ts.filter((t) => t.id !== id);
    if (!rest.length) rest = [{ id: nextId.current++, path: null, page: 0 }];
    const k = ps.indexOf(id);
    if (k >= 0) {
      if (ps.length === 2) setPanes([ps[1 - k]]);
      else setPanes([rest[Math.min(i, rest.length - 1)].id]);
      setFocus(0);
    }
    setTabs(rest);
  };

  const unsplit = (k: number) => {
    setPanes((ps) => (ps.length === 2 ? [ps[1 - k]] : ps));
    setFocus(0);
  };
  const toggleSplit = () => {
    const { tabs: ts, panes: ps, focus: f } = S.current;
    if (ps.length === 2) return unsplit(1 - f);
    const i = ts.findIndex((t) => t.id === ps[0]);
    const n = ts[i + 1] ?? ts[i - 1];
    if (n) return side(n.id, "right");
    const id = nextId.current++;
    setTabs((xs) => [...xs, { id, path: null, page: 0 }]);
    setPanes([ps[0], id]);
    setFocus(1);
  };

  const pick = async (where: Where = "tab") => {
    const p = await call<string | null>("reader_pick");
    if (p) open(p, undefined, where);
  };
  const combine = async () => {
    const ps = await call<string[]>("reader_pick_many");
    if (ps.length < 2) return ps[0] && open(ps[0], undefined, "here");
    const out = await call<string | null>("reader_merge", { paths: ps }).catch((e) => (alert(e), null));
    if (out) open(out, undefined, "here");
  };

  // Which part of the reading area a point is over.
  const zoneAt = (x: number, y: number): Zone | null => {
    const r = panesEl.current?.getBoundingClientRect();
    if (!r || y < r.top || y > r.bottom || x < r.left || x > r.right) return y < (r?.top ?? 0) ? "center" : null;
    const fx = (x - r.left) / r.width;
    return fx < 0.28 ? "left" : fx > 0.72 ? "right" : "center";
  };

  // Files sent by Explorer / the library, now and later; files dragged onto the window.
  useEffect(() => {
    if (!inTauri || !ready) return;
    const take = () => call<[string, number] | null>("reader_pending").then((p) => p && open(p[0], p[1]));
    take();
    let pdfs = false;
    const offs: Promise<() => void>[] = [];
    offs.push(import("@tauri-apps/api/event").then((m) => m.listen("reader://open", take)));
    offs.push(
      import("@tauri-apps/api/webview").then((m) =>
        m.getCurrentWebview().onDragDropEvent((e) => {
          const p = e.payload;
          if (p.type === "leave") return setDrop(null);
          if (p.type === "enter") pdfs = p.paths.some((f) => f.toLowerCase().endsWith(".pdf"));
          if (!pdfs) return;
          const d = devicePixelRatio || 1;
          const zone = zoneAt(p.position.x / d, p.position.y / d) ?? "center";
          if (p.type !== "drop") return setDrop((o) => (o?.zone === zone ? o : { zone, what: "file" }));
          setDrop(null);
          const files = p.paths.filter((f) => f.toLowerCase().endsWith(".pdf"));
          files.forEach((f, k) => setTimeout(() => open(f, undefined, k === 0 && zone !== "center" ? zone : "tab"), k * 30));
        }),
      ),
    );
    return () => offs.forEach((o) => o.then((f) => f()));
  }, [ready]);

  useEffect(() => {
    document.documentElement.dataset.theme = saved.theme;
  }, [saved.theme]);
  useEffect(() => {
    if (inTauri) import("@tauri-apps/api/window").then((m) => m.getCurrentWindow().setTitle(focused?.doc ? `${focused.doc.title} · Kiwiti Reader` : "Kiwiti Reader"));
  }, [focused?.doc]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      const key = e.key.toLowerCase();
      const { tabs: ts, panes: ps, focus: f } = S.current;
      if (key === "o") (e.preventDefault(), pick());
      else if (key === "t") (e.preventDefault(), newTab());
      else if (key === "w") (e.preventDefault(), close(ps[f]));
      else if (e.key === "\\") (e.preventDefault(), toggleSplit());
      else if (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp") {
        e.preventDefault();
        const i = ts.findIndex((t) => t.id === ps[f]);
        const step = e.shiftKey || e.key === "PageUp" ? -1 : 1;
        show(ts[(i + step + ts.length) % ts.length].id);
      } else if (/^[1-9]$/.test(e.key) && !e.altKey) {
        e.preventDefault();
        const t = e.key === "9" ? ts[ts.length - 1] : ts[Number(e.key) - 1];
        if (t) show(t.id);
      }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  // ---- dragging tabs: along the bar to reorder, onto the pages to split
  const tabDown = (id: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1) return void (e.preventDefault(), close(id));
    if (e.button !== 0 || (e.target as HTMLElement).closest(".x")) return;
    const sx = e.clientX,
      sy = e.clientY;
    let moving = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const where = (x: number, y: number) => {
      const b = barEl.current!.getBoundingClientRect();
      return y <= b.bottom + 6 ? null : zoneAt(x, y);
    };
    el.onpointermove = (m) => {
      if (!moving && Math.hypot(m.clientX - sx, m.clientY - sy) < 6) return;
      moving = true;
      setDrag({ id, x: m.clientX, y: m.clientY });
      const z = where(m.clientX, m.clientY);
      setDrop((o) => (z ? (o?.zone === z ? o : { zone: z, what: "tab" }) : null));
      if (!z) {
        // Reorder live along the bar.
        const els = [...barEl.current!.querySelectorAll<HTMLElement>(".tab")];
        const to = els.filter((t) => t.getBoundingClientRect().left + t.offsetWidth / 2 < m.clientX).length;
        setTabs((ts) => {
          const from = ts.findIndex((t) => t.id === id);
          const at = clamp(to > from ? to - 1 : to, 0, ts.length - 1);
          if (at === from) return ts;
          const next = [...ts];
          const [t] = next.splice(from, 1);
          next.splice(at, 0, t);
          return next;
        });
      }
    };
    el.onpointerup = el.onpointercancel = (u) => {
      el.onpointermove = el.onpointerup = el.onpointercancel = null;
      setDrag(null);
      setDrop(null);
      if (!moving) return show(id);
      const z = where(u.clientX, u.clientY);
      if (z === "left" || z === "right") side(id, z);
      else if (z === "center") {
        const r = panesEl.current!.getBoundingClientRect();
        const k = S.current.panes.length === 2 && u.clientX > r.left + r.width * ratio ? 1 : S.current.panes.length === 2 ? 0 : S.current.focus;
        setFocus(k);
        setTimeout(() => show(id));
      } else show(id);
    };
  };

  const divider = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    // Move the panes straight in the page (no React work per move), at most once a frame.
    const r = panesEl.current!.getBoundingClientRect();
    const [a, b] = [...panesEl.current!.querySelectorAll<HTMLElement>(":scope > .pane")];
    const root = document.documentElement;
    root.dataset.resizing = "1";
    let v = ratio,
      frame = 0;
    el.onpointermove = (m) => {
      v = clamp((m.clientX - r.left) / r.width, 0.2, 0.8);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        a.style.flexBasis = `${v * 100}%`;
        b.style.flexBasis = `${(1 - v) * 100}%`;
      });
    };
    el.onpointerup = el.onpointercancel = () => {
      el.onpointermove = el.onpointerup = el.onpointercancel = null;
      cancelAnimationFrame(frame);
      delete root.dataset.resizing;
      setRatio(v);
      localStorage.setItem("kiwi.readerSplit", String(v));
      requestAnimationFrame(() => dispatchEvent(new Event("kiwi:resized")));
    };
  };

  if (!ready && inTauri) return null;

  const pane = (id: number, k: number) => {
    const t = tabs.find((x) => x.id === id);
    if (!t) return null;
    const isFocus = k === focus || panes.length === 1;
    let body: React.ReactNode;
    if (t.doc) {
      const path = t.doc.path;
      body = (
        <Reader
          key={t.id}
          doc={t.doc}
          start={t.page}
          jump={t.jump}
          saved={saved}
          setSaved={setSaved}
          anns={notes[path] ?? NONE}
          setAnns={(f) => setNotes((n) => ({ ...n, [path]: f(n[path] ?? NONE) }))}
          form={forms[path]}
          setForm={(key, v) => setForms((all) => ({ ...all, [path]: { ...all[path], [key]: v } }))}
          sign={sign}
          setSign={setSign}
          home={() => setTabs((ts) => ts.map((x) => (x.id === id ? { id, path: null, page: 0 } : x)))}
          onPage={(i) => {
            setTabs((ts) => ts.map((x) => (x.id === id ? { ...x, page: i } : x)));
            setSaved((s) => ({ ...s, recent: s.recent.map((r) => (r.path === path ? { ...r, page: i + 1, at: Date.now() } : r)) }));
          }}
          openFile={(p) => open(p)}
          focused={isFocus}
          focus={() => setFocus(k)}
          split={panes.length === 2}
          unsplit={() => unsplit(k)}
        />
      );
    } else if (t.path)
      body = (
        <div className="opening">
          <i className="spin" /> Opening {fileName(t.path)}…
        </div>
      );
    else
      body = (
        <div className="homewrap" onPointerDownCapture={() => setFocus(k)}>
          <Home saved={saved} setSaved={setSaved} open={(p, page) => (setFocus(k), setTimeout(() => open(p, page, "here")))} pick={() => (setFocus(k), setTimeout(() => pick("here")))} combine={() => (setFocus(k), setTimeout(combine))} error={t.err ?? ""} />
        </div>
      );
    return (
      <div key={id} className={`pane${isFocus && panes.length === 2 ? " on" : ""}`} style={panes.length === 2 ? { flexBasis: `${(k === 0 ? ratio : 1 - ratio) * 100}%` } : undefined}>
        {body}
      </div>
    );
  };

  const dragged = drag && tabs.find((t) => t.id === drag.id);
  return (
    <div className="app">
      <div className="tabbar" ref={barEl}>
        {tabs.map((t) => {
          const k = panes.indexOf(t.id);
          return (
            <div
              key={t.id}
              className={`tab${k >= 0 ? " shown" : ""}${k === focus || (k === 0 && panes.length === 1) ? " on" : ""}${drag?.id === t.id ? " lift" : ""}`}
              title={t.path ?? "Home"}
              onPointerDown={tabDown(t.id)}
            >
              {panes.length === 2 && k >= 0 && <i className={`side ${k === 0 ? "l" : "r"}`} />}
              <span>{t.doc?.title ?? (t.path ? fileName(t.path) : "Home")}</span>
              <button className="x" title="Close (Ctrl W)" onClick={() => close(t.id)}>
                <I n="close" s={12} />
              </button>
            </div>
          );
        })}
        <button className="newtab" title="New tab (Ctrl T)" onClick={newTab}>
          <I n="plus" s={15} />
        </button>
        <button className={`newtab split${panes.length === 2 ? " on" : ""}`} title={panes.length === 2 ? "Back to one side (Ctrl \\)" : "Side by side (Ctrl \\) · or drag a tab or a PDF to the left or right"} onClick={toggleSplit}>
          <I n="split" s={16} />
        </button>
      </div>
      <div className={`panes${panes.length === 2 ? " two" : ""}`} ref={panesEl}>
        {pane(panes[0], 0)}
        {panes.length === 2 && <div className="divider" onPointerDown={divider} onDoubleClick={() => (setRatio(0.5), localStorage.setItem("kiwi.readerSplit", "0.5"))} />}
        {panes.length === 2 && pane(panes[1], 1)}
        {drop && (
          <div className={`dropzone ${drop.zone}`}>
            <div className="dz">
              <I n={drop.zone === "center" ? (drop.what === "file" ? "plus" : "open") : "split"} s={22} />
              {drop.zone === "center" ? (drop.what === "file" ? "Open in a new tab" : "Show here") : drop.zone === "left" ? "Open on the left" : "Open on the right"}
            </div>
          </div>
        )}
      </div>
      {dragged && drop && (
        <div className="tabghost" style={{ left: drag!.x + 12, top: drag!.y + 10 }}>
          {dragged.doc?.title ?? "Home"}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
