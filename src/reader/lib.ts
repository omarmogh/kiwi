/** Kiwiti Reader: shared types and small helpers. */
import { call } from "../tools/shared";

export type Toc = { title: string; page: number; depth: number };
export type Doc = { path: string; title: string; pages: number; sizes: [number, number][]; outline: Toc[] };
export type Seg = { x: number; y: number; w: number; h: number; t: string };
export type R4 = [number, number, number, number];
export type Pt = [number, number];
export type Found = { page: number; rects: R4[]; snippet: string };
export type Recent = { path: string; title: string; page: number; pages: number; at: number };
export type Theme = "light" | "sepia" | "night";
export type Layout = { spread: 1 | 2; dir: "v" | "h"; fit: "width" | "page" };
export type Saved = { recent: Recent[]; marks: Record<string, number[]>; theme: Theme; layout?: Layout };
export type Kind = "highlight" | "underline" | "strike" | "note" | "ink";
export type Ann = { id: string; page: number; kind: Kind; color: string; rects?: R4[]; at?: Pt; text?: string; quote?: string; paths?: Pt[][]; width?: number; sig?: boolean; t: number };
export type Link = { x: number; y: number; w: number; h: number; page: number | null; uri: string | null };
export type Field = { idx: number; kind: "text" | "check" | "radio"; x: number; y: number; w: number; h: number; value: string; checked: boolean; multiline: boolean };
export type Layer = { segs: Seg[]; links: Link[]; fields: Field[]; scanned: boolean };
export type Tool = "select" | "highlight" | "underline" | "strike" | "note" | "pen" | "eraser" | "sign";
export type Pop = { x: number; y: number };
export type Sign = { paths: Pt[][]; ratio: number } | null;
/** Form values typed into a PDF: "page:field" → text or ticked. */
export type Forms = Record<string, Record<string, string | boolean>>;

export const GAP = 14;
export const DEFAULT_LAYOUT: Layout = { spread: 1, dir: "v", fit: "width" };
export const COLORS = ["#ffd400", "#5fd068", "#4aa8ff", "#ff6fae", "#ff9f40", "#e5484d", "#1d1d1d"];
export const MARK_COLORS = COLORS.slice(0, 5);
export const img = (path: string, i: number, w: number) => `http://kpdf.localhost/p?f=${encodeURIComponent(path)}&i=${i}&w=${w}`;
/** Image widths come in steps, so zooming a little reuses cached pages. */
export const bucket = (px: number) => Math.min(3200, Math.ceil(px / 150) * 150);
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** A point on screen inside a (maybe rotated) page box → page fractions. */
export function toPage(b: DOMRect, cx: number, cy: number, rot: number): Pt {
  const u = (cx - b.left) / b.width,
    v = (cy - b.top) / b.height;
  return rot === 90 ? [v, 1 - u] : rot === 180 ? [1 - u, 1 - v] : rot === 270 ? [1 - v, u] : [u, v];
}

/** Selection rectangles merged into one per line. */
export function mergeLines(rs: R4[]) {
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

/** The current text selection inside `root` as marks, one per page it touches. */
export function selectionMarks(root: HTMLElement, rot: number) {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return [];
  const pages = [...root.querySelectorAll<HTMLElement>(".page[data-i]")].map((p) => ({ i: Number(p.dataset.i), b: p.getBoundingClientRect() }));
  const by = new Map<number, R4[]>();
  for (const r of sel.getRangeAt(0).getClientRects()) {
    if (r.width < 1 || r.height < 1) continue;
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2;
    const p = pages.find(({ b }) => cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom);
    if (!p) continue;
    const [x1, y1] = toPage(p.b, r.left, r.top, rot),
      [x2, y2] = toPage(p.b, r.right, r.bottom, rot);
    const list = by.get(p.i) ?? [];
    list.push([Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)]);
    by.set(p.i, list);
  }
  const quote = sel.toString().replace(/\s+/g, " ").trim();
  return [...by].map(([page, rects]) => ({ page, rects: mergeLines(rects), quote }));
}

/** Whether a point (page fractions) touches a mark; W, H are the page size on screen. */
export function touches(a: Ann, x: number, y: number, W: number, H: number) {
  if (a.rects) return a.rects.some((r) => x >= r[0] - 0.004 && x <= r[0] + r[2] + 0.004 && y >= r[1] - 0.004 && y <= r[1] + r[3] + 0.004);
  if (a.at) return Math.hypot((a.at[0] - x) * W, (a.at[1] - y) * H) < 16;
  if (a.paths) return a.paths.some((p) => p.some((q) => Math.hypot((q[0] - x) * W, (q[1] - y) * H) < 9));
  return false;
}

/** "1-5, 8, 12-" → page indexes. */
export function parsePages(s: string, n: number) {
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
  return [...new Set(out)];
}

/** Page indexes back to "1-3,5" for Pdfium. */
export function rangeText(ps: number[]) {
  const s = [...ps].sort((a, b) => a - b);
  const out: string[] = [];
  for (let k = 0; k < s.length; ) {
    let j = k;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > k ? `${s[k] + 1}-${s[j] + 1}` : `${s[k] + 1}`);
    k = j + 1;
  }
  return out.join(",");
}

/** Last index with xs[i] <= v (xs ascending). */
export function upper(xs: number[], v: number) {
  let lo = 0,
    hi = xs.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (xs[m] <= v) lo = m;
    else hi = m - 1;
  }
  return lo;
}

// ---- page text: one cache for every pane, OCR one page at a time

const layers = new Map<string, Layer>();
const waiting = new Map<string, Promise<Layer>>();
let ocrChain: Promise<unknown> = Promise.resolve();

export function cachedLayer(path: string, i: number) {
  return layers.get(`${path}#${i}`);
}

export function loadLayer(path: string, i: number): Promise<Layer> {
  const key = `${path}#${i}`;
  const have = layers.get(key);
  if (have) return Promise.resolve(have);
  let p = waiting.get(key);
  if (!p) {
    p = call<Layer>("reader_text", { path, page: i }).then((l) => {
      if (layers.size > 400) layers.delete(layers.keys().next().value!);
      layers.set(key, l);
      waiting.delete(key);
      return l;
    });
    p.catch(() => waiting.delete(key));
    waiting.set(key, p);
  }
  return p;
}

/** Text for a scanned page, read by Windows OCR (saved, so only once per page). */
export function ocrLayer(path: string, i: number): Promise<Layer> {
  const key = `${path}#${i}`;
  const run = ocrChain.then(async () => {
    const l = layers.get(key);
    if (!l || l.segs.length) return l!;
    const segs = await call<Seg[]>("reader_ocr", { path, page: i });
    const next = { ...l, segs, scanned: false };
    layers.set(key, next);
    return next;
  });
  ocrChain = run.catch(() => {});
  return run;
}

/** Pages laid out for a mode; positions in px at `scale`. */
export type Box = { x: number; y: number; w: number; h: number };
export function layout(sizes: [number, number][], scale: number, lay: Layout, rot: number, viewW: number, viewH: number) {
  const swap = rot % 180 !== 0;
  const n = sizes.length;
  const boxes: Box[] = new Array(n);
  const starts: number[] = [];
  const rows: number[][] = [];
  for (let i = 0; i < n; i += lay.spread) rows.push(lay.spread === 2 ? (i + 1 < n ? [i, i + 1] : [i]) : [i]);
  let along = GAP,
    across = 0;
  for (const row of rows) {
    const dims = row.map((i) => {
      const [w, h] = sizes[i];
      return swap ? [h * scale, w * scale] : [w * scale, h * scale];
    });
    const rw = dims.reduce((a, d) => a + d[0], 0) + (row.length - 1) * 6;
    const rh = Math.max(...dims.map((d) => d[1]));
    starts.push(along);
    if (lay.dir === "v") {
      let x = -rw / 2;
      row.forEach((i, k) => {
        boxes[i] = { x, y: along + (rh - dims[k][1]) / 2, w: dims[k][0], h: dims[k][1] };
        x += dims[k][0] + 6;
      });
      along += rh + GAP;
      across = Math.max(across, rw);
    } else {
      let x = along;
      row.forEach((i, k) => {
        boxes[i] = { x, y: -dims[k][1] / 2, w: dims[k][0], h: dims[k][1] };
        x += dims[k][0] + 6;
      });
      along += rw + GAP * 2;
      across = Math.max(across, rh);
    }
  }
  // Centre the cross axis in the view.
  const W = lay.dir === "v" ? Math.max(viewW, across + 48) : along;
  const H = lay.dir === "v" ? along : Math.max(viewH, across + 2 * GAP);
  for (const b of boxes) {
    if (!b) continue;
    if (lay.dir === "v") b.x += W / 2;
    else b.y += H / 2;
  }
  return { boxes, starts, rows, W, H };
}

/** Zoom that fits the widest spread to the view (and its height, when fitting a page). */
export function fitScale(sizes: [number, number][], lay: Layout, rot: number, viewW: number, viewH: number) {
  const swap = rot % 180 !== 0;
  let w = 1,
    h = 1;
  for (let i = 0; i < sizes.length; i += lay.spread) {
    let rw = 0,
      rh = 0;
    for (let k = i; k < Math.min(sizes.length, i + lay.spread); k++) {
      const [a, b] = swap ? [sizes[k][1], sizes[k][0]] : sizes[k];
      rw += a;
      rh = Math.max(rh, b);
    }
    w = Math.max(w, rw);
    h = Math.max(h, rh);
    if (i > 60) break; // a sample is enough
  }
  const byW = (viewW - 48) / w;
  const byH = (viewH - 2 * GAP) / h;
  if (lay.fit === "page" || lay.dir === "h") return Math.max(0.1, Math.min(byW, byH));
  return Math.max(0.2, Math.min(byW, 1.7 * (lay.spread === 2 ? 1 : 1)));
}
