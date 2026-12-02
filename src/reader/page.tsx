/** One PDF page: the picture, its text for selecting, links, form fields and your marks. */
import { invoke } from "@tauri-apps/api/core";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Marks } from "./parts";
import { cachedLayer, img, loadLayer, newId, ocrLayer, toPage, touches, type Ann, type Field, type Layer, type Link, type Pop, type Pt, type R4, type Sign, type Tool } from "./lib";

/** Everything a page can tell the reader; one stable object, so pages only redraw when they change. */
export type PageEvents = {
  add: (a: Ann, pop?: Pop) => void;
  erase: (id: string) => void;
  open: (id: string, p: Pop) => void;
  move: (id: string, at: Pt) => void;
  link: (l: Link, e: React.MouseEvent) => void;
  linkHover: (l: Link | null, at: Pop) => void;
  field: (page: number, idx: number, v: string | boolean) => void;
  needSign: () => void;
  done: () => void;
};

type Props = {
  path: string;
  i: number;
  pw: number;
  ph: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  px: number;
  found?: R4[];
  active: boolean;
  anns: Ann[];
  tool: Tool;
  color: string;
  form?: Record<string, string | boolean>;
  sign: Sign;
  ev: PageEvents;
};

const ctx = document.createElement("canvas").getContext("2d")!;
ctx.font = "100px sans-serif";
const widths = new WeakMap<Layer, number[]>();
/** Text widths at 100px, measured once per page. */
function natural(l: Layer) {
  let w = widths.get(l);
  if (!w) widths.set(l, (w = l.segs.map((s) => ctx.measureText(s.t).width || 1)));
  return w;
}

/** "p. 412", "pages 12", "Fig. 4.2", "Figure 3", "Table 2.1". */
const XREF = /\b(?:(pp?\.|pages?)\s*(\d{1,4})|(fig(?:ure)?s?\.?|tables?)\s*(\d+(?:[.\-–]\d+)*[a-z]?))/gi;
/** The cross-reference under the mouse, if any. */
function xrefAt(e: React.MouseEvent): { kind: string; label: string } | null {
  const span = (e.target as HTMLElement).closest(".tl span");
  if (!span?.textContent) return null;
  const text = span.textContent;
  const r = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  const at = r && span.contains(r.startContainer) ? r.startOffset : -1;
  for (const m of text.matchAll(XREF)) {
    const a = m.index ?? 0, b = a + m[0].length;
    if (at >= 0 && (at < a || at > b)) continue;
    if (m[2]) return { kind: "page", label: m[2] };
    return { kind: /^t/i.test(m[3]) ? "table" : "figure", label: m[4].replace("–", "-") };
  }
  return null;
}

const MARKUP = new Set<Tool>(["highlight", "underline", "strike"]);

export const Page = memo(function Page({ path, i, pw, ph, x, y, w, h, rot, px, found, active, anns, tool, color, form, sign, ev }: Props) {
  const [layer, setLayer] = useState<Layer | null>(() => cachedLayer(path, i) ?? null);
  const [reading, setReading] = useState(false);
  const [live, setLive] = useState<Pt[] | null>(null);
  const [box, setBox] = useState<[Pt, Pt] | null>(null);
  const [drag, setDrag] = useState<{ id: string; at: Pt } | null>(null);
  const hoverT = useRef(0);
  const xref = useRef("");
  const swap = rot % 180 !== 0;
  // Size of the page itself (before turning it).
  const W = swap ? h : w,
    H = swap ? w : h;

  useEffect(() => {
    let dead = false;
    let t2 = 0;
    // Text and links once the page has settled on screen; scans get read by OCR.
    const t = window.setTimeout(() => {
      loadLayer(path, i)
        .then((l) => {
          if (dead) return;
          setLayer(l);
          if (l.scanned)
            t2 = window.setTimeout(() => {
              setReading(true);
              ocrLayer(path, i)
                .then((o) => !dead && setLayer(o))
                .catch(() => {})
                .finally(() => !dead && setReading(false));
            }, 700);
        })
        .catch(() => {});
    }, 140);
    return () => ((dead = true), clearTimeout(t), clearTimeout(t2));
  }, [path, i]);

  const spans = useMemo(() => {
    if (!layer?.segs.length) return null;
    const nat = natural(layer);
    return layer.segs.map((s, k) => {
      const fs = Math.max(1, s.h * H);
      return (
        <span key={k} style={{ left: s.x * W, top: s.y * H, fontSize: fs, transform: `scaleX(${(s.w * W) / ((nat[k] * fs) / 100)})` }}>
          {s.t}
        </span>
      );
    });
  }, [layer, W, H]);

  const at = (e: React.PointerEvent | React.MouseEvent) => toPage((e.currentTarget as HTMLElement).getBoundingClientRect(), e.clientX, e.clientY, rot);
  const erase = (p: Pt) => anns.filter((a) => touches(a, p[0], p[1], W, H)).forEach((a) => ev.erase(a.id));
  const capture = tool === "note" || tool === "pen" || tool === "eraser" || tool === "sign";
  const shown = drag ? anns.map((a) => (a.id === drag.id ? { ...a, at: drag.at } : a)) : anns;
  const tf = rot === 90 ? `translate(${w}px,0) rotate(90deg)` : rot === 180 ? `translate(${w}px,${h}px) rotate(180deg)` : rot === 270 ? `translate(0,${h}px) rotate(270deg)` : undefined;

  // Notes: drag to move, click to open.
  const pinDown = (a: Ann, e: React.PointerEvent) => {
    if (tool === "eraser") return ev.erase(a.id);
    const page = (e.currentTarget as HTMLElement).closest(".page")!.getBoundingClientRect();
    const x0 = e.clientX,
      y0 = e.clientY;
    let moved = false,
      last = a.at!;
    const mv = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 4) return;
      moved = true;
      last = toPage(page, m.clientX, m.clientY, rot).map((v) => Math.min(0.98, Math.max(0, v))) as Pt;
      setDrag({ id: a.id, at: last });
    };
    const up = (u: PointerEvent) => {
      removeEventListener("pointermove", mv);
      removeEventListener("pointerup", up);
      setDrag(null);
      if (moved) ev.move(a.id, last);
      else ev.open(a.id, { x: u.clientX + 12, y: u.clientY });
    };
    addEventListener("pointermove", mv);
    addEventListener("pointerup", up);
  };

  const placeSign = (a: Pt, b: Pt) => {
    if (!sign) return ev.needSign();
    let sw = Math.abs(b[0] - a[0]);
    if (sw < 0.04) sw = 0.26;
    const x0 = sw === Math.abs(b[0] - a[0]) ? Math.min(a[0], b[0]) : a[0] - sw / 2;
    const k = (sw * pw) / ph;
    const y0 = sw === Math.abs(b[0] - a[0]) ? Math.min(a[1], b[1]) : a[1] - (k * sign.ratio) / 2;
    ev.add({ id: newId(), page: i, kind: "ink", sig: true, color: color === "#ffd400" ? "#1d1d1d" : color, paths: sign.paths.map((p) => p.map((q) => [x0 + q[0] * sw, y0 + q[1] * k] as Pt)), width: sw * 0.012, t: Date.now() });
    ev.done();
  };

  return (
    <div
      className="page"
      data-i={i}
      style={{ left: x, top: y, width: w, height: h }}
      onClick={(e) => {
        // Clicking a highlight opens it (unless text was being selected).
        if (tool !== "select" || !getSelection()?.isCollapsed) return;
        const p = at(e);
        const a = anns.find((a) => a.rects && touches(a, p[0], p[1], W, H));
        if (a) ev.open(a.id, { x: e.clientX + 12, y: e.clientY });
      }}
      onPointerDown={(e) => {
        // Highlighter on a picture or a scan: drag a box.
        if (!MARKUP.has(tool) || e.button !== 0 || (e.target as HTMLElement).closest(".tl span")) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = at(e);
        setBox([p, p]);
      }}
      onPointerMove={(e) => box && MARKUP.has(tool) && e.buttons && setBox([box[0], at(e)])}
      onPointerUp={() => {
        if (!box || !MARKUP.has(tool)) return;
        const [a, b] = box;
        setBox(null);
        const r: R4 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
        if (r[2] * W > 6 && r[3] * H > 4) ev.add({ id: newId(), page: i, kind: tool as Ann["kind"], color, rects: [r], t: Date.now() });
      }}
    >
      <div className="inner" style={{ width: W, height: H, transform: tf }}>
        <img className="pi" src={img(path, i, px)} alt="" draggable={false} decoding="async" onLoad={(e) => e.currentTarget.classList.add("ld")} />
        {found && (
          <div className="hl">
            {found.map((r, k) => (
              <i key={k} className={active ? "on" : ""} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />
            ))}
          </div>
        )}
        <Marks anns={shown} w={pw} h={ph} onPin={pinDown} />
        {spans && (
          <div className="tl"
            onMouseMove={tool === "select" ? (e) => {
              const x = xrefAt(e);
              const key = x ? `${x.kind}:${x.label}` : "";
              if (key === xref.current) return;
              xref.current = key;
              clearTimeout(hoverT.current);
              if (!x) return ev.linkHover(null, { x: 0, y: 0 });
              const p = { x: e.clientX + 14, y: e.clientY + 170 };
              hoverT.current = window.setTimeout(() => {
                invoke<number | null>("reader_xref", { path, kind: x.kind, label: x.label, near: i })
                  .then((pg) => pg != null && pg !== i && xref.current === key && ev.linkHover({ x: 0, y: 0, w: 0, h: 0, page: pg, uri: null }, p))
                  .catch(() => {});
              }, 400);
            } : undefined}
            onMouseLeave={() => { if (xref.current) { xref.current = ""; clearTimeout(hoverT.current); ev.linkHover(null, { x: 0, y: 0 }); } }}>
            {spans}
          </div>
        )}
        {layer && tool === "select" && layer.links.length > 0 && (
          <div className="links">
            {layer.links.map((l, k) => (
              <a
                key={k}
                style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%` }}
                title={l.uri ?? `Page ${(l.page ?? 0) + 1} · Ctrl+click to peek`}
                onClick={(e) => (e.preventDefault(), e.stopPropagation(), ev.link(l, e))}
                onMouseEnter={(e) => {
                  const p = { x: e.clientX + 14, y: e.clientY + 170 };
                  hoverT.current = window.setTimeout(() => ev.linkHover(l, p), 350);
                }}
                onMouseLeave={() => (clearTimeout(hoverT.current), ev.linkHover(null, { x: 0, y: 0 }))}
              />
            ))}
          </div>
        )}
        {layer && tool === "select" && layer.fields.length > 0 && (
          <div className="fields">
            {layer.fields.map((f) => (
              <FieldBox key={f.idx} f={f} H={H} v={form?.[`${i}:${f.idx}`]} set={(v) => ev.field(i, f.idx, v)} />
            ))}
          </div>
        )}
        {box && (
          <i
            className={`boxsel ${tool}`}
            style={{ left: `${Math.min(box[0][0], box[1][0]) * 100}%`, top: `${Math.min(box[0][1], box[1][1]) * 100}%`, width: `${Math.abs(box[0][0] - box[1][0]) * 100}%`, height: `${Math.abs(box[0][1] - box[1][1]) * 100}%`, ["--c" as string]: color }}
          />
        )}
        {(capture || live) && (
          <div
            className="cap"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const p = at(e);
              if (tool === "note") {
                ev.add({ id: newId(), page: i, kind: "note", color, at: p, text: "", t: Date.now() }, { x: e.clientX + 12, y: e.clientY });
                return ev.done();
              }
              e.currentTarget.setPointerCapture(e.pointerId);
              if (tool === "pen") setLive([p]);
              else if (tool === "sign") setBox([p, p]);
              else erase(p);
            }}
            onPointerMove={(e) => {
              if (!e.buttons) return;
              const p = at(e);
              if (tool === "eraser") return erase(p);
              if (tool === "sign") return box && setBox([box[0], p]);
              setLive((l) => {
                if (!l) return l;
                const q = l[l.length - 1];
                return Math.hypot((p[0] - q[0]) * W, (p[1] - q[1]) * H) > 1.5 ? [...l, p] : l;
              });
            }}
            onPointerUp={(e) => {
              if (tool === "sign" && box) {
                setBox(null);
                placeSign(box[0], at(e));
              }
              if (live && live.length > 1) ev.add({ id: newId(), page: i, kind: "ink", color, paths: [live], width: 2.2 / pw, t: Date.now() });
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
      </div>
      {reading && <small className="ocr">Reading this scan…</small>}
      <small className="pno">{i + 1}</small>
    </div>
  );
});

function FieldBox({ f, H, v, set }: { f: Field; H: number; v?: string | boolean; set: (v: string | boolean) => void }) {
  const style = { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` };
  if (f.kind !== "text") {
    const on = typeof v === "boolean" ? v : f.checked;
    return (
      <button className={`fx tick${on ? " on" : ""}${f.kind === "radio" ? " radio" : ""}`} style={style} onClick={(e) => (e.stopPropagation(), set(!on))} title={on ? "Untick" : "Tick"}>
        {on && "✓"}
      </button>
    );
  }
  const val = typeof v === "string" ? v : f.value;
  const fs = Math.min(f.h * H * 0.66, 15);
  const multi = f.multiline || f.h * H > fs * 2.6;
  return multi ? (
    <textarea className={`fx${val ? " has" : ""}`} style={{ ...style, fontSize: fs }} value={val} onChange={(e) => set(e.target.value)} spellCheck={false} />
  ) : (
    <input className={`fx${val ? " has" : ""}`} style={{ ...style, fontSize: fs }} value={val} onChange={(e) => set(e.target.value)} spellCheck={false} />
  );
}
