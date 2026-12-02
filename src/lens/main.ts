/**
 * The see-through layer for Scope and Shade (src-tauri/src/lens.rs): tunnel
 * vision around the active window, the reading strip, guides, and measure
 * mode (ruler, guide placing, colour picking). Plain DOM, a handful of
 * elements, nothing animating while idle.
 */
import "@fontsource/pixelify-sans/latin-500.css";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";

type Lens = { shade: boolean; dim: number; strip: boolean; stripH: number; guides: [boolean, number][]; measure: "" | "ruler" | "guide" | "color" | "angle" };
type Track = { win: [number, number, number, number] | null; y: number | null };

const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
const ox = Number(q.get("x") ?? 0), oy = Number(q.get("y") ?? 0);
const dpr = () => window.devicePixelRatio || 1;
/** Screen px <-> this page's CSS px. */
const cx = (px: number) => (px - ox) / dpr();
const cy = (py: number) => (py - oy) / dpr();
const sx = (x: number) => Math.round(ox + x * dpr());
const sy = (y: number) => Math.round(oy + y * dpr());

document.head.insertAdjacentHTML(
  "beforeend",
  `<style>
  html,body{margin:0;height:100%;overflow:hidden;background:transparent;font:500 13px/1.2 "Pixelify Sans",system-ui,sans-serif;user-select:none}
  body.measure{background:rgba(20,16,40,.012);cursor:crosshair}
  .hole{position:fixed;display:none;border-radius:8px;box-shadow:0 0 0 200vmax rgba(8,6,18,var(--dim));transition:opacity .25s}
  .band{position:fixed;left:0;right:0;display:none;background:rgba(8,6,18,var(--sdim))}
  .edge{position:fixed;left:0;right:0;height:2px;display:none;background:#ffb43c;opacity:.7}
  .g{position:fixed;background:#2fd3ff;box-shadow:0 0 0 1px rgba(0,0,0,.25)}
  .g.v{top:0;bottom:0;width:1px}.g.h{left:0;right:0;height:1px}
  .g.ghost{opacity:.5}
  .g i{position:absolute;font-style:normal;font-size:11px;color:#06222c;background:#2fd3ff;padding:1px 4px;border-radius:3px;white-space:nowrap}
  .g.v i{top:8px;left:4px}.g.h i{left:8px;top:4px}
  .box{position:fixed;display:none;border:2px solid #ffb43c;background:rgba(255,180,60,.12);pointer-events:none}
  .tag{position:fixed;display:none;pointer-events:none;padding:4px 8px;background:#fff7e0;color:#2b2140;border:2px solid #2b2140;box-shadow:3px 3px 0 #2b2140;white-space:nowrap}
  .tag b{display:inline-block;width:14px;height:14px;margin-right:6px;vertical-align:-2px;border:2px solid #2b2140}
  .bar{position:fixed;top:14px;left:50%;transform:translateX(-50%);display:none;gap:4px;padding:6px;background:#fff7e0;border:2px solid #2b2140;box-shadow:4px 4px 0 #2b2140;cursor:default}
  body.measure .bar{display:flex}
  .bar button{font:inherit;padding:5px 10px;border:2px solid #2b2140;background:#fff;color:#2b2140;cursor:pointer;box-shadow:2px 2px 0 #2b2140}
  .bar button:active{transform:translate(2px,2px);box-shadow:none}
  .bar button.on{background:#7ed957}
  .bar span{align-self:center;padding:0 6px;color:#6b5f80;font-size:12px}
</style>`,
);
document.body.innerHTML = `
  <div class="hole"></div>
  <div class="band top"></div><div class="band bot"></div><div class="edge e1"></div><div class="edge e2"></div>
  <div class="guides"></div>
  <div class="box"></div><div class="tag"></div>
  <svg class="ang" style="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;display:none"><polyline fill="none" stroke="#ff5a4e" stroke-width="2"/></svg>
  <div class="bar">
    <button data-m="ruler" title="Drag to measure (1)">Ruler</button>
    <button data-m="guide" title="Click to drop a guide; Shift+click for a flat one; click a guide to remove it (2)">Guide</button>
    <button data-m="color" title="Click to copy the colour under the mouse (3)">Colour</button>
    <button data-m="angle" title="Click two points for a line, a third for the angle between them (4)">Angle</button>
    <button data-act="clear" title="Remove every guide">Clear guides</button>
    <button data-act="done" title="Let go of the mouse (Esc)">Done</button>
    <span class="hint"></span>
  </div>`;

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
const hole = $(".hole"), top = $(".band.top"), bot = $(".band.bot"), e1 = $(".e1"), e2 = $(".e2");
const guidesEl = $(".guides"), box = $(".box"), tag = $(".tag"), hint = $(".hint");

let lens: Lens = { shade: false, dim: 55, strip: false, stripH: 90, guides: [], measure: "" };
let track: Track = { win: null, y: null };

const HINTS: Record<string, string> = {
  ruler: "Drag a box to measure it",
  guide: "Click: vertical guide · Shift+click: flat guide",
  color: "Click to copy a colour",
  angle: "Click a point, the corner, then the other point",
};

function drawShade() {
  const w = lens.shade ? track.win : null;
  hole.style.display = w ? "block" : "none";
  if (!w) return;
  document.body.style.setProperty("--dim", String(lens.dim / 100));
  Object.assign(hole.style, { left: `${cx(w[0])}px`, top: `${cy(w[1])}px`, width: `${w[2] / dpr()}px`, height: `${w[3] / dpr()}px` });
}

function drawStrip() {
  const on = lens.strip && track.y != null;
  for (const el of [top, bot, e1, e2]) el.style.display = on ? "block" : "none";
  if (!on) return;
  // Lighter when tunnel vision is also dimming.
  document.body.style.setProperty("--sdim", String(lens.shade ? 0.35 : 0.55));
  const mid = cy(track.y!), half = lens.stripH / dpr() / 2;
  top.style.top = "0";
  top.style.height = `${Math.max(0, mid - half)}px`;
  bot.style.top = `${mid + half}px`;
  bot.style.bottom = "0";
  e1.style.top = `${mid - half - 2}px`;
  e2.style.top = `${mid + half}px`;
}

function drawGuides(ghost?: [boolean, number]) {
  const all = ghost ? [...lens.guides, ghost] : lens.guides;
  guidesEl.innerHTML = all
    .map(([v, p], i) => {
      const at = v ? cx(p) : cy(p);
      const g = ghost && i === all.length - 1 ? " ghost" : "";
      return `<div class="g ${v ? "v" : "h"}${g}" style="${v ? "left" : "top"}:${at}px"><i>${v ? "x" : "y"} ${p - (v ? ox : oy)}</i></div>`;
    })
    .join("");
}

function drawMeasure() {
  document.body.classList.toggle("measure", !!lens.measure);
  hint.textContent = HINTS[lens.measure] ?? "";
  document.querySelectorAll<HTMLButtonElement>(".bar [data-m]").forEach((b) => b.classList.toggle("on", b.dataset.m === lens.measure));
  if (!lens.measure) {
    box.style.display = tag.style.display = "none";
    drawGuides();
  }
  if (lens.measure !== "angle") {
    pts = [];
    angSvg.style.display = "none";
  }
}

function draw() {
  drawShade();
  drawStrip();
  drawGuides();
  drawMeasure();
}

const set = (patch: Partial<Lens>) => invoke<Lens>("lens_mode", { lens: { ...lens, ...patch } }).catch(() => lens);

// ---------------------------------------------------------------- measure mode

let drag: { x: number; y: number } | null = null;
let pts: [number, number][] = [];
const angSvg = document.querySelector("svg.ang") as unknown as SVGSVGElement;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** "16:9" style ratio, rounded to a common one when close. */
function ratio(w: number, h: number) {
  if (!w || !h) return "";
  const common: [number, number][] = [[1, 1], [4, 3], [3, 2], [16, 10], [16, 9], [21, 9], [5, 4], [2, 1]];
  const r = w / h;
  for (const [a, b] of common) for (const [x, y] of [[a, b], [b, a]]) if (Math.abs(r - x / y) < 0.01) return `${x}:${y}`;
  const g = gcd(w, h);
  return w / g < 50 ? `${w / g}:${h / g}` : `${r.toFixed(3)}:1`;
}
function drawAngle(mx?: number, my?: number) {
  const all = mx == null ? pts : [...pts, [mx, my!] as [number, number]].slice(0, 3);
  angSvg.style.display = all.length ? "block" : "none";
  angSvg.querySelector("polyline")!.setAttribute("points", all.map((p) => p.join(",")).join(" "));
  if (all.length < 2) return "";
  const len = Math.round(Math.hypot(all[1][0] - all[0][0], all[1][1] - all[0][1]) * dpr());
  const tilt = (-Math.atan2(all[1][1] - all[0][1], all[1][0] - all[0][0]) * 180) / Math.PI;
  if (all.length < 3) return `${len} px · ${tilt.toFixed(1)}° from flat`;
  const a1 = Math.atan2(all[0][1] - all[1][1], all[0][0] - all[1][0]);
  const a2 = Math.atan2(all[2][1] - all[1][1], all[2][0] - all[1][0]);
  let d = Math.abs(((a1 - a2) * 180) / Math.PI) % 360;
  if (d > 180) d = 360 - d;
  return `<b style="background:none;width:auto">${d.toFixed(1)}°</b> (other side ${(360 - d).toFixed(1)}°)`;
}
let shiftDown = false;

function showTag(x: number, y: number, html: string) {
  tag.innerHTML = html;
  tag.style.display = "block";
  const r = tag.getBoundingClientRect();
  tag.style.left = `${Math.min(innerWidth - r.width - 8, x + 16)}px`;
  tag.style.top = `${Math.min(innerHeight - r.height - 8, y + 18)}px`;
}

/** A guide within a few px of the mouse, if any. */
function guideNear(x: number, y: number) {
  return lens.guides.findIndex(([v, p]) => Math.abs(v ? cx(p) - x : cy(p) - y) < 5);
}

let lastPick = 0;
let picking = false;
async function sample(x: number, y: number) {
  if (picking || Date.now() - lastPick < 90) return null;
  picking = true;
  lastPick = Date.now();
  const hex = await invoke<string | null>("screen_pixel", { x: sx(x), y: sy(y) }).catch(() => null);
  picking = false;
  return hex;
}

window.addEventListener("pointerdown", (e) => {
  if (!lens.measure || (e.target as HTMLElement).closest(".bar")) return;
  const { clientX: x, clientY: y } = e;
  if (lens.measure === "ruler") {
    drag = { x, y };
    box.style.display = "block";
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: "0", height: "0" });
  } else if (lens.measure === "guide") {
    const i = guideNear(x, y);
    const guides = i >= 0 ? lens.guides.filter((_, j) => j !== i) : [...lens.guides, [!e.shiftKey, e.shiftKey ? sy(y) : sx(x)] as [boolean, number]];
    set({ guides });
  } else if (lens.measure === "angle") {
    if (pts.length >= 3) pts = [];
    pts.push([x, y]);
    const t = drawAngle();
    if (t) showTag(x, y, t);
    if (pts.length === 3) {
      const plain = t.replace(/<[^>]+>/g, "");
      invoke("clip_copy", { text: plain.split(" ")[0] });
    }
  } else if (lens.measure === "color") {
    lastPick = 0;
    picking = false;
    sample(x, y).then((hex) => {
      if (!hex) return;
      invoke("clip_copy", { text: hex });
      emit("scope://color", hex);
      showTag(x, y, `<b style="background:${hex}"></b>${hex} copied`);
    });
  }
});

window.addEventListener("pointermove", (e) => {
  const { clientX: x, clientY: y } = e;
  shiftDown = e.shiftKey;
  if (!lens.measure || (e.target as HTMLElement).closest(".bar")) return;
  if (lens.measure === "ruler") {
    if (drag) {
      const l = Math.min(drag.x, x), t = Math.min(drag.y, y), w = Math.abs(x - drag.x), h = Math.abs(y - drag.y);
      Object.assign(box.style, { left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${h}px` });
      const pw = Math.round(w * dpr()), ph = Math.round(h * dpr());
      showTag(x, y, `${pw} × ${ph} px · ${ratio(pw, ph)} · ${Math.round(Math.hypot(pw, ph))} diag`);
    } else {
      showTag(x, y, `${sx(x) - ox}, ${sy(y) - oy}`);
    }
  } else if (lens.measure === "guide") {
    drawGuides(guideNear(x, y) >= 0 ? undefined : [!shiftDown, shiftDown ? sy(y) : sx(x)]);
  } else if (lens.measure === "angle") {
    if (pts.length && pts.length < 3) showTag(x, y, drawAngle(x, y));
  } else if (lens.measure === "color") {
    sample(x, y).then((hex) => hex && showTag(x, y, `<b style="background:${hex}"></b>${hex}`));
  }
});

window.addEventListener("pointerup", () => (drag = null));

window.addEventListener("keydown", (e) => {
  if (!lens.measure) return;
  if (e.key === "Escape") set({ measure: "" });
  else if (e.key === "1") set({ measure: "ruler" });
  else if (e.key === "2") set({ measure: "guide" });
  else if (e.key === "3") set({ measure: "color" });
  else if (e.key === "4") set({ measure: "angle" });
});

document.querySelector(".bar")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  if (b.dataset.m) set({ measure: b.dataset.m as Lens["measure"] });
  else if (b.dataset.act === "clear") set({ guides: [] });
  else if (b.dataset.act === "done") set({ measure: "" });
});

// ---------------------------------------------------------------- wiring

listen<Lens>("lens://state", (e) => {
  lens = e.payload;
  draw();
});
listen<Track>("lens://track", (e) => {
  track = e.payload;
  drawShade();
  drawStrip();
});
invoke<Lens>("lens_state").then((l) => {
  lens = l;
  draw();
});
