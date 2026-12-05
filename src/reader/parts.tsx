/** Kiwiti Reader: the pieces around the pages. */
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { call } from "../tools/shared";
import { I } from "./icons";
import { COLORS, MARK_COLORS, bucket, clamp, img, parsePages, type Ann, type Doc, type Kind, type Pop, type Pt, type Sign } from "./lib";

/** Highlights, lines, drawings and sticky-note pins on one page. */
export const Marks = memo(function Marks({ anns, w, h, onPin }: { anns: Ann[]; w: number; h: number; onPin?: (a: Ann, e: React.PointerEvent) => void }) {
  if (!anns.length) return null;
  const ink = anns.filter((a) => a.kind === "ink");
  return (
    <>
      <div className="am">
        {anns.flatMap((a) =>
          (a.rects ?? []).map((r, k) => (
            <i key={a.id + k} className={a.kind} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, ["--c" as string]: a.color }} />
          )),
        )}
      </div>
      {ink.length > 0 && (
        <svg className="ink" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          {ink.flatMap((a) => (a.paths ?? []).map((p, k) => <polyline key={a.id + k} points={p.map((q) => `${q[0] * w},${q[1] * h}`).join(" ")} stroke={a.color} strokeWidth={(a.width ?? 0.003) * w} />))}
        </svg>
      )}
      {anns
        .filter((a) => a.kind === "note" && a.at)
        .map((a) => (
          <button key={a.id} className={`pin${a.text ? "" : " empty"}`} style={{ left: `${a.at![0] * 100}%`, top: `${a.at![1] * 100}%`, ["--c" as string]: a.color }} title={a.text || "Empty note"} onPointerDown={(e) => onPin && (e.stopPropagation(), onPin(a, e))}>
            <svg viewBox="0 0 24 24">
              <path d="M4 4h16v12H9l-5 4z" />
            </svg>
          </button>
        ))}
    </>
  );
});

/** Editing one mark: colour, kind, its note, delete. */
export function AnnPop({ ann, at, edit, drop, close }: { ann: Ann; at: Pop; edit: (p: Partial<Ann>) => void; drop: () => void; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: clamp(at.x, 8, innerWidth - r.width - 8), y: clamp(at.y - 20, 8, innerHeight - r.height - 8) });
  }, [at.x, at.y]);
  const markup = ann.kind === "highlight" || ann.kind === "underline" || ann.kind === "strike";
  return (
    <>
      <div className="scrim" onPointerDown={close} />
      <div className="annpop" ref={ref} style={{ left: pos.x, top: pos.y }}>
        <div className="row">
          {(ann.kind === "ink" ? COLORS : MARK_COLORS).map((c) => (
            <button key={c} className={`cdot${ann.color === c ? " on" : ""}`} style={{ background: c }} onClick={() => edit({ color: c })} />
          ))}
          {markup && (
            <>
              <i className="sep" />
              {(["highlight", "underline", "strike"] as Kind[]).map((k) => (
                <button key={k} className={`kb${ann.kind === k ? " on" : ""}`} title={k[0].toUpperCase() + k.slice(1)} onClick={() => edit({ kind: k })}>
                  <I n={k} s={16} />
                </button>
              ))}
            </>
          )}
          <span className="grow" />
          <button className="kb del" title="Delete (Del)" onClick={drop}>
            <I n="trash" s={16} />
          </button>
        </div>
        {ann.quote && <blockquote style={{ borderColor: ann.color }}>{ann.quote.length > 240 ? ann.quote.slice(0, 240) + "…" : ann.quote}</blockquote>}
        {ann.kind !== "ink" && (
          <textarea
            autoFocus={ann.kind === "note" || !!ann.text}
            rows={ann.kind === "note" ? 5 : 3}
            placeholder={ann.kind === "note" ? "Write your note…" : "Add a note…"}
            value={ann.text ?? ""}
            onChange={(e) => edit({ text: e.target.value })}
            onKeyDown={(e) => e.key === "Escape" && close()}
          />
        )}
        <small className="muted">
          Page {ann.page + 1} · {new Date(ann.t).toLocaleDateString([], { day: "numeric", month: "short" })}
        </small>
      </div>
    </>
  );
}

/** Peek: another page beside the one you're reading, without moving. */
export function Quick({ doc, i, set, anns, close, go }: { doc: Doc; i: number; set: (i: number) => void; anns: Ann[]; close: () => void; go: (i: number) => void }) {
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
  const flip = (k: number) => set(clamp(i + k, 0, doc.pages - 1));
  return (
    <div className="quick">
      <header>
        <b>Peek</b>
        <button className="ib" title="Previous page (←)" onClick={() => flip(-1)}>
          <I n="back" />
        </button>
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
        <button className="ib" title="Next page (→)" onClick={() => flip(1)}>
          <I n="fwd" />
        </button>
        <span className="grow" />
        <button className="btn sm" onClick={() => go(i)}>
          Go there
        </button>
        <button className="ib" title="Pin it on screen" onClick={() => call("reader_pin", { path: doc.path, page: i })}>
          <I n="pin" />
        </button>
        <button className="ib" title="Close (Esc)" onClick={close}>
          <I n="close" />
        </button>
      </header>
      <div className="qbody" ref={ref}>
        <div className="page" key={i} style={{ position: "relative", width: W, height: (W * ph) / pw }}>
          <img className="pi" src={img(doc.path, i, bucket(W * (devicePixelRatio || 1)))} alt="" draggable={false} decoding="async" />
          <Marks anns={anns} w={pw} h={ph} />
        </div>
      </div>
    </div>
  );
}

/** Pick pages, then print them or save them as their own PDF. */
export function PagesDialog({ title, verb, doc, page, notes, run, close }: { title: string; verb: string; doc: Doc; page: number; notes?: boolean; run: (pages: number[], withNotes: boolean) => Promise<void> | void; close: () => void }) {
  const [which, setWhich] = useState<"all" | "this" | "some">(verb === "Print" ? "all" : "some");
  const [range, setRange] = useState("");
  const [withNotes, setWithNotes] = useState(!!notes);
  const [busy, setBusy] = useState(false);
  const pages = which === "all" ? Array.from({ length: doc.pages }, (_, i) => i) : which === "this" ? [page] : parsePages(range, doc.pages);
  return (
    <>
      <div className="scrim dim" onPointerDown={close} />
      <div className="dialog" onKeyDown={(e) => e.key === "Escape" && close()}>
        <h3>{title}</h3>
        <label>
          <input type="radio" checked={which === "all"} onChange={() => setWhich("all")} /> All {doc.pages} pages
        </label>
        <label>
          <input type="radio" checked={which === "this"} onChange={() => setWhich("this")} /> This page ({page + 1})
        </label>
        <label>
          <input type="radio" checked={which === "some"} onChange={() => setWhich("some")} /> Pages
          <input className="rng" autoFocus={which === "some"} placeholder="e.g. 1-5, 8, 12-" value={range} onFocus={() => setWhich("some")} onChange={(e) => setRange(e.target.value)} />
        </label>
        {notes != null && (
          <label>
            <input type="checkbox" checked={withNotes} onChange={(e) => setWithNotes(e.target.checked)} /> Include my highlights, drawings and notes
          </label>
        )}
        <div className="row end">
          <span className="muted">{busy ? "Preparing…" : pages.length > 150 ? `${pages.length} pages take a moment` : ""}</span>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn pri" disabled={!pages.length || busy} onClick={async () => (setBusy(true), await run(pages, withNotes), close())}>
            {verb} {pages.length > 1 ? `${pages.length} pages` : ""}
          </button>
        </div>
      </div>
    </>
  );
}

/** Prints pages (with your marks, if asked) through the system print dialog. */
export async function printPages(doc: Doc, pages: number[], anns: Ann[], rot: number) {
  const root = document.createElement("div");
  root.id = "print";
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  for (const i of pages) {
    const [w, h] = doc.sizes[i];
    let over = "";
    for (const a of anns.filter((a) => a.page === i)) {
      for (const r of a.rects ?? []) over += `<i class="${a.kind}" style="left:${r[0] * 100}%;top:${r[1] * 100}%;width:${r[2] * 100}%;height:${r[3] * 100}%;--c:${a.color}"></i>`;
      if (a.paths) over += `<svg class="ink" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${a.paths.map((p) => `<polyline points="${p.map((q) => `${q[0] * w},${q[1] * h}`).join(" ")}" stroke="${a.color}" stroke-width="${(a.width ?? 0.003) * w}"/>`).join("")}</svg>`;
      if (a.at) over += `<span class="pnote" style="left:${a.at[0] * 100}%;top:${a.at[1] * 100}%;--c:${a.color}">${esc(a.text ?? "")}</span>`;
    }
    const d = document.createElement("div");
    d.className = "pp";
    d.innerHTML = `<div class="pi r${rot}" style="aspect-ratio:${w}/${h}"><img src="${img(doc.path, i, Math.round(Math.min(1700, w * 2.2)))}"><div class="am">${over}</div></div>`;
    root.append(d);
  }
  document.body.append(root);
  await Promise.all([...root.querySelectorAll("img")].map((im) => im.decode().catch(() => {})));
  addEventListener("afterprint", () => root.remove(), { once: true });
  print();
}

/** Page number box; typing a number shows that page before jumping. */
export function PageBox({ doc, page, go, setPeek }: { doc: Doc; page: number; go: (i: number) => void; setPeek: (p: { i: number; x: number; y: number } | null) => void }) {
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

export function mark(text: string, q: string) {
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

const THUMB = 132;
export function Thumbs({ doc, page, go, eye }: { doc: Doc; page: number; go: (i: number) => void; eye: (i: number) => React.ReactNode }) {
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
        <img src={img(doc.path, i, 300)} alt="" style={{ aspectRatio: `${w} / ${hh}` }} loading="lazy" decoding="async" />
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

/** Draw your signature once; Kiwiti keeps it for next time. */
export function SignPad({ done, close }: { done: (s: Sign) => void; close: () => void }) {
  const [paths, setPaths] = useState<Pt[][]>([]);
  const W = 460,
    H = 180;
  const at = (e: React.PointerEvent): Pt => {
    const b = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H];
  };
  const save = () => {
    const all = paths.flat();
    if (!all.length) return;
    const x0 = Math.min(...all.map((p) => p[0])),
      x1 = Math.max(...all.map((p) => p[0])),
      y0 = Math.min(...all.map((p) => p[1])),
      y1 = Math.max(...all.map((p) => p[1]));
    const s = Math.max(1, x1 - x0);
    done({ paths: paths.map((p) => p.map((q) => [(q[0] - x0) / s, (q[1] - y0) / s] as Pt)), ratio: Math.max(0.05, (y1 - y0) / s) });
  };
  return (
    <>
      <div className="scrim dim" onPointerDown={close} />
      <div className="dialog sign">
        <h3>Your signature</h3>
        <svg
          className="pad"
          viewBox={`0 0 ${W} ${H}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const q = at(e);
            setPaths((p) => [...p, [q]]);
          }}
          onPointerMove={(e) => {
            if (!e.buttons) return;
            const q = at(e);
            setPaths((p) => [...p.slice(0, -1), [...(p[p.length - 1] ?? []), q]]);
          }}
        >
          <line x1="20" x2={W - 20} y1={H - 40} y2={H - 40} />
          {paths.map((p, k) => (
            <polyline key={k} points={p.map((q) => q.join(",")).join(" ")} />
          ))}
        </svg>
        <small className="muted">Sign with your mouse, trackpad or pen. Then click or drag on a page to place it.</small>
        <div className="row end">
          <button className="btn" onClick={() => setPaths([])}>
            Clear
          </button>
          <span className="grow" />
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn pri" disabled={!paths.length} onClick={save}>
            Use this
          </button>
        </div>
      </div>
    </>
  );
}

// ---- reading mode

/** Lines from a PDF page back into paragraphs. */
export function reflow(t: string) {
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

export function ReadingMode({ doc, start, setPage, size }: { doc: Doc; start: number; setPage: (i: number) => void; size: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [texts, setTexts] = useState<Map<number, string>>(new Map());
  const loading = useRef(new Set<number>());
  useLayoutEffect(() => {
    ref.current?.querySelector(`[data-i="${start}"]`)?.scrollIntoView();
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
    <div className="readmode" ref={ref} style={{ fontSize: `${Math.round(18 * clamp(size, 0.7, 2.2))}px` }}>
      <article>
        {Array.from({ length: doc.pages }, (_, i) => {
          const t = texts.get(i);
          return (
            <section key={i} data-i={i} style={{ minHeight: t == null ? 600 : undefined, contentVisibility: "auto" }}>
              <div className="pmark">{i + 1}</div>
              {t != null && (t.trim() ? reflow(t).map((p, k) => (p.h ? <h3 key={k}>{p.t}</h3> : <p key={k}>{p.t}</p>)) : <p className="muted">No text on this page (a picture or a scan).</p>)}
            </section>
          );
        })}
      </article>
    </div>
  );
}
