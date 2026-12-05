// "Meet Kiwiti": the 46 s promo (1920x1080) with voiceover. Storyboard: scripts/promo/MEET.md.
// Every frame is a pure function of time t. The voice lines (MEET_VO) come from the
// offline Kokoro voice (promo/vo) and are mixed in by ffmpeg.
import {
  bird, fatKiwi, glasses, GLASSES_AT, HEADPHONES, HEADPHONES_AT, HELD_BOOK_AT,
  NIGHTCAP_AT, paint, perch, PROPS, restPose, trim, type FatArms, type FatFace, type Pose,
} from "../../src/avatar/sprite";
import { CROWN, CROWN_AT, diamondPerch, goldPerch, PRISM } from "../../src/avatar/regal";
import { skinPalette, type SkinId } from "../../src/avatar/skins";
import { CAN, CAN_AT, flowerPalette, flowerRows, STRAW_HAT, STRAW_HAT_AT } from "../../src/avatar/garden";
import { pxUrl } from "../../src/shared/pxicons";

const W = 1920, H = 1080;
const F = '"Segoe UI Variable Display", "Segoe UI", sans-serif';
const INK = "#1f2a1d", GREY = "#6c7568", GREEN = "#3f9a36", CREAM = "#f4ecdc";

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const out3 = (x: number) => 1 - (1 - x) ** 3;
const ease = (t: number, a: number, b: number) => inOut(seg(t, a, b));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** A springy settle after `at`: 0 at rest, swings and dies out. */
const spring = (t: number, at: number, f = 18, d = 7) => (t < at ? 0 : Math.exp(-(t - at) * d) * Math.cos((t - at) * f));
const blinkAt = (t: number, at: number[]) => at.some((a) => t >= a && t < a + 0.13);
const PAL = skinPalette("green");

// ------------------------------------------------------------------ assets
const IMG: Record<string, HTMLImageElement> = {};
const load = (k: string, src: string) => new Promise<void>((ok) => {
  const i = new Image();
  i.onload = () => ok();
  i.onerror = () => ok();
  i.src = src;
  IMG[k] = i;
});
const FAVS = ["focus", "timer", "tasks", "countdown", "vault"];
export const meetReady = Promise.all([
  load("kiwi", "/promo/assets/kiwi-irl.jpg"),
  ...[...FAVS, "search", "notes"].map((id) => load(id, pxUrl(id, 4))),
]);

// ------------------------------------------------------------------ the bird
type Hat = "none" | "night" | "straw" | "phones";
type Look = {
  pose?: Partial<Pose>; hat?: Hat; specs?: boolean; skin?: SkinId; perch?: boolean; can?: boolean;
  held?: { rows: string[]; x: number; y: number } | null; fat?: [FatFace, FatArms] | null;
};
const comp = document.createElement("canvas");
comp.width = comp.height = 64;
const cc = comp.getContext("2d")!;
const BX = 20, BY = 24, FEET = BY + 21;
/** Composes the bird with his look on a 64 px canvas, feet at row 45. */
function compose(l: Look) {
  const pal = { q: "#5d6a73", U: "#8fa3b0", ...skinPalette(l.skin ?? "green") };
  const p = { ...restPose(), ...l.pose };
  cc.clearRect(0, 0, 64, 64);
  const gold = l.skin === "golden", dia = l.skin === "diamond";
  if (l.perch) {
    if (gold || dia) paint(cc, (dia ? diamondPerch : goldPerch)(64 - FEET), BX + 1, FEET - 2, false, pal);
    else paint(cc, perch(64 - FEET), BX + 2, FEET, false, pal);
  }
  if (l.fat) {
    const rows = trim(fatKiwi(...l.fat));
    paint(cc, rows, Math.round(BX + 12 - rows[0].length / 2), FEET - rows.length + 1, false, pal);
    return comp;
  }
  paint(cc, bird(p), BX, BY, false, pal);
  if (l.held) paint(cc, l.held.rows, BX + l.held.x, BY + l.held.y, false, pal);
  if (l.can) paint(cc, CAN, BX + CAN_AT.x, BY + CAN_AT.y + 1, false, pal);
  const on = (rows: string[], at: { x: number; y: number }) => paint(cc, rows, BX + at.x + p.hx, BY + at.y + p.hy, false, pal);
  if (l.specs) on(glasses(p.eyes), GLASSES_AT);
  if (l.hat === "phones") on(HEADPHONES, HEADPHONES_AT);
  else if (l.hat === "night") on(PROPS.cap, NIGHTCAP_AT);
  else if (l.hat === "straw") on(STRAW_HAT, STRAW_HAT_AT);
  else if (dia) on(CROWN, CROWN_AT);
  return comp;
}
let clock = 0;
/** Draws him with his feet centred on (x, y), s screen pixels per sprite pixel. */
function kiwi(g: CanvasRenderingContext2D, l: Look, x: number, y: number, s: number, o: { sx?: number; sy?: number; rot?: number; alpha?: number; shadow?: number } = {}) {
  g.save();
  g.globalAlpha = o.alpha ?? 1;
  if (o.shadow !== undefined && o.shadow > 0) {
    g.fillStyle = `rgba(60,45,20,${0.16 * o.shadow})`;
    g.beginPath();
    g.ellipse(x, y + s * 0.5, 8 * s * (0.55 + 0.45 * o.shadow), 1.5 * s, 0, 0, Math.PI * 2);
    g.fill();
  }
  if (l.skin === "golden" || l.skin === "diamond") {
    const c = l.skin === "diamond" ? PRISM[Math.floor(clock * 1.6) % PRISM.length] : "#ffd34a";
    const r = g.createRadialGradient(x, y - 11 * s, 2 * s, x, y - 11 * s, 26 * s);
    r.addColorStop(0, c + "aa");
    r.addColorStop(1, c + "00");
    g.fillStyle = r;
    g.fillRect(x - 30 * s, y - 40 * s, 60 * s, 60 * s);
  }
  g.translate(x, y);
  g.rotate(o.rot ?? 0);
  g.scale(o.sx ?? 1, o.sy ?? 1);
  g.imageSmoothingEnabled = false;
  g.drawImage(compose(l), -32 * s, -FEET * s, 64 * s, 64 * s);
  g.restore();
}
const propC = document.createElement("canvas");
const pc = propC.getContext("2d")!;
function px(g: CanvasRenderingContext2D, rows: string[], x: number, y: number, s: number, pal: Record<string, string> = PAL, alpha = 1) {
  propC.width = rows[0].length;
  propC.height = rows.length;
  paint(pc, rows, 0, 0, false, pal);
  g.save();
  g.globalAlpha = clamp(alpha);
  g.imageSmoothingEnabled = false;
  g.drawImage(propC, x, y, rows[0].length * s, rows.length * s);
  g.restore();
}
/** Notes and Zs: each rises and fades from its start time. */
function floaters(g: CanvasRenderingContext2D, t: number, kind: string, x: number, y: number, s: number, at: number[], spread = 60) {
  at.forEach((a, i) => {
    const k = (t - a) / 1.3;
    if (k < 0 || k > 1) return;
    const dx = Math.sin(i * 2.4 + k * 5) * 14 + ((i * 37) % 3 - 1) * spread;
    px(g, PROPS[kind], x + dx, y - out3(k) * 160, s, PAL, 1 - k * k);
  });
}
/** A ring of sparks bursting out at `at`. */
function burst(g: CanvasRenderingContext2D, t: number, at: number, x: number, y: number, s: number, n = 6, r = 170) {
  const k = (t - at) / 0.55;
  if (k < 0 || k > 1) return;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + at;
    px(g, PROPS.spark, x + Math.cos(a) * r * out3(k) - 2 * s, y + Math.sin(a) * r * out3(k) - 2 * s, s, PAL, 1 - k);
  }
}

// ------------------------------------------------------------------ the room
// Flat cream, a fine paper grain that drifts, a few slow dust motes, a soft vignette.
const grain = document.createElement("canvas");
grain.width = grain.height = 256;
{
  const gc = grain.getContext("2d")!;
  const d = gc.createImageData(256, 256);
  let seed = 7;
  for (let i = 0; i < d.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = seed % 255;
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    d.data[i + 3] = 255;
  }
  gc.putImageData(d, 0, 0);
}
function cream(g: CanvasRenderingContext2D) {
  g.fillStyle = CREAM;
  g.fillRect(0, 0, W, H);
}
function finish(g: CanvasRenderingContext2D, t: number) {
  g.save();
  g.globalAlpha = 0.035;
  g.globalCompositeOperation = "overlay";
  const ox = Math.floor(t * 30 * 37) % 256, oy = Math.floor(t * 30 * 53) % 256;
  g.translate(-ox, -oy);
  g.fillStyle = g.createPattern(grain, "repeat")!;
  g.fillRect(0, 0, W + 256, H + 256);
  g.restore();
  for (let i = 0; i < 14; i++) {
    const x = ((i * 389 + t * (8 + (i % 5) * 3)) % (W + 40)) - 20;
    const y = (((i * 211 + Math.sin(t * 0.4 + i) * 30 - t * 6) % H) + H) % H;
    g.fillStyle = `rgba(255,250,235,${0.35 + 0.25 * Math.sin(t + i)})`;
    g.beginPath();
    g.arc(x, y, 1.5 + (i % 3), 0, Math.PI * 2);
    g.fill();
  }
  const v = g.createRadialGradient(W / 2, H / 2, H * 0.5, W / 2, H / 2, H * 1.05);
  v.addColorStop(0, "rgba(80,60,20,0)");
  v.addColorStop(1, "rgba(80,60,20,.1)");
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
}

// ------------------------------------------------------------------ type
function say(g: CanvasRenderingContext2D, s: string, x: number, y: number, a: number, size = 40) {
  if (a <= 0) return;
  g.save();
  g.font = `600 ${size}px ${F}`;
  const w = g.measureText(s).width + size * 1.1, h = size * 1.9;
  const k = out3(clamp(a));
  g.globalAlpha = clamp(a * 1.5);
  g.translate(x, y);
  g.scale(0.85 + 0.15 * k, 0.85 + 0.15 * k);
  g.shadowColor = "rgba(60,45,20,.16)";
  g.shadowBlur = 24;
  g.shadowOffsetY = 6;
  g.fillStyle = "#fffdf7";
  g.beginPath();
  g.roundRect(0, -h, w, h, h / 2);
  g.moveTo(size * 0.6, -4);
  g.lineTo(size * 0.1, size * 0.55);
  g.lineTo(size * 1.3, -4);
  g.fill();
  g.shadowColor = "transparent";
  g.fillStyle = INK;
  g.textBaseline = "middle";
  g.fillText(s, size * 0.55, -h / 2 + 2);
  g.restore();
}
/** Words rise into place one after another, unblurring as they land; `out` fades them. */
function words(g: CanvasRenderingContext2D, parts: [string, string][], x: number, y: number, size: number, t: number, t0: number, gap = 0.12, align: "left" | "center" = "center", weight = 800, out = 99) {
  if (quiet) return;
  const fade = 1 - seg(t, out, out + 0.25);
  if (t < t0 || fade <= 0) return;
  g.save();
  g.font = `${weight} ${size}px ${F}`;
  g.textBaseline = "middle";
  g.letterSpacing = `${-size * 0.02}px`;
  const sp = g.measureText(" ").width;
  const ws = parts.map(([w]) => g.measureText(w).width);
  let cx = align === "center" ? x - (ws.reduce((a, b) => a + b, 0) + sp * (parts.length - 1)) / 2 : x;
  parts.forEach(([w, c], i) => {
    const k = out3(seg(t, t0 + i * gap, t0 + i * gap + 0.45));
    if (k > 0) {
      g.globalAlpha = k * fade;
      g.filter = k < 1 ? `blur(${(1 - k) * 10}px)` : "none";
      g.fillStyle = c;
      g.fillText(w, cx, y + (1 - k) * size * 0.45);
    }
    cx += ws[i] + sp;
  });
  g.restore();
}
const line = (s: string, c = INK): [string, string][] => s.split(" ").map((w) => [w, c]);
/** The one-line caption every feature shot carries, top centre. */
const head = (g: CanvasRenderingContext2D, t: number, t0: number, s: string, green = "", out = 99) =>
  words(g, [...line(s), ...(green ? line(green, GREEN) : [])], W / 2, 150, 84, t, t0, 0.09, "center", 800, out);

// ------------------------------------------------------------------ cursor and cards
type Key = [number, number, number];
/** Eased glides with a slight arc, so the hand moves like a person's. */
function cursorAt(t: number, keys: Key[]): [number, number] {
  if (t <= keys[0][0]) return [keys[0][1], keys[0][2]];
  for (let i = 1; i < keys.length; i++) {
    const [ta, xa, ya] = keys[i - 1], [tb, xb, yb] = keys[i];
    if (t <= tb) {
      const k = inOut(seg(t, ta, tb));
      const d = Math.hypot(xb - xa, yb - ya), bend = Math.sin(k * Math.PI) * d * 0.08;
      const nx = d ? -(yb - ya) / d : 0, ny = d ? (xb - xa) / d : 0;
      return [mix(xa, xb, k) + nx * bend, mix(ya, yb, k) + ny * bend];
    }
  }
  const l = keys[keys.length - 1];
  return [l[1], l[2]];
}
function pointer(g: CanvasRenderingContext2D, x: number, y: number, press = 0) {
  g.save();
  g.translate(x, y);
  g.scale(1.7 * (1 - press * 0.12), 1.7 * (1 - press * 0.12));
  g.shadowColor = "rgba(0,0,0,.3)";
  g.shadowBlur = 6;
  g.shadowOffsetY = 2;
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(0, 26); g.lineTo(7, 20); g.lineTo(12, 31); g.lineTo(16, 29); g.lineTo(11, 18); g.lineTo(20, 18);
  g.closePath();
  g.fillStyle = "#fff";
  g.fill();
  g.shadowColor = "transparent";
  g.strokeStyle = "#111";
  g.lineWidth = 1.5;
  g.stroke();
  g.restore();
}
function ring(g: CanvasRenderingContext2D, x: number, y: number, t: number, at: number) {
  const k = seg(t, at, at + 0.4);
  if (k <= 0 || k >= 1) return;
  g.strokeStyle = `rgba(63,154,54,${0.9 * (1 - k)})`;
  g.lineWidth = 5;
  g.beginPath();
  g.arc(x, y, 14 + out3(k) * 40, 0, Math.PI * 2);
  g.stroke();
}
function card(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r = 22, fill = "#fffdf7") {
  g.save();
  g.shadowColor = "rgba(60,45,20,.14)";
  g.shadowBlur = 40;
  g.shadowOffsetY = 12;
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
  g.restore();
  g.strokeStyle = "rgba(60,45,20,.08)";
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.stroke();
}
function icon(g: CanvasRenderingContext2D, id: string, x: number, y: number, size: number, alpha = 1) {
  const i = IMG[id];
  if (!i?.width) return;
  g.save();
  g.globalAlpha *= alpha;
  g.imageSmoothingEnabled = false;
  g.drawImage(i, x - size / 2, y - size / 2, size, size);
  g.restore();
}
function txt(g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, weight = 600, align: CanvasTextAlign = "left") {
  g.fillStyle = color;
  g.font = `${weight} ${size}px ${F}`;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillText(s, x, y);
  g.textAlign = "left";
}

// ------------------------------------------------------------------ 0. the real Kiwi
function real(g: CanvasRenderingContext2D, t: number) {
  const i = IMG.kiwi;
  const hold = t >= 1.6;
  const out = ease(t, 2.85, 3.25);
  if (out >= 1) return;
  const punch = hold ? 1 + 0.06 * out3(seg(t, 1.6, 1.68)) - 0.02 * seg(t, 1.68, 2.2) : 1 + 0.03 * seg(t, 0, 1.6);
  const w = 560, h = 644;
  g.save();
  g.translate(mix(620, -500, out), 520 + out * 60);
  g.rotate(-0.035 - out * 0.4 + (hold ? spring(t, 1.6, 30, 9) * 0.03 : 0));
  g.scale(punch, punch);
  card(g, -w / 2 - 18, -h / 2 - 18, w + 36, h + 90, 10, "#ffffff");
  if (i?.width) {
    g.save();
    if (hold) g.filter = `grayscale(${seg(t, 1.6, 1.75)})`;
    // Cover-crop to the frame, keeping his head in view.
    const sw = i.width, sh = Math.min(i.height, (sw * h) / w);
    g.drawImage(i, 0, Math.min(i.height - sh, i.height * 0.06), sw, sh, -w / 2, -h / 2, w, h);
    g.restore();
  }
  txt(g, "The real Kiwi", 0, h / 2 + 36, 30, "#5b5245", 600, "center");
  g.restore();
}
function opener(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  real(g, t);
  words(g, [["Meet", INK], ["Kiwi.", GREEN]], 1080, 500, 150, t, 0.25, 0.2, "left", 800, 1.55);
  words(g, line("Hold up."), 1080, 450, 150, t, 1.62, 0.1, "left", 800, 2.85);
  words(g, line("Wrong Kiwi.", GREY), 1086, 600, 80, t, 1.95, 0.1, "left", 700, 2.85);
}

// ------------------------------------------------------------------ 1. Kiwiti
function hello(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 15, ground = 800, x = 600;
  const fall = seg(t, 3.05, 3.45);
  const y = t < 3.45 ? mix(-160, ground, fall ** 2.2) : ground;
  const sq = spring(t, 3.45, 22, 6);
  const pose: Partial<Pose> = t < 3.45
    ? { feet: "tuck", wings: "up" }
    : { eyes: blinkAt(t, [4.1, 6.2]) ? "closed" : t > 4.3 && t < 5.4 ? "happy" : "open", hx: t > 4.3 ? 1 : 0, beak: t > 4.35 && t < 4.7 ? "open" : "shut" };
  kiwi(g, { pose }, x, y, s, { sx: 1 + sq * 0.22, sy: 1 - sq * 0.22, shadow: t < 3.45 ? fall : 1 });
  burst(g, t, 3.45, x, ground - 40, 6, 6, 220);
  say(g, "Hi!", x + 120, y - 330, seg(t, 4.35, 4.6) - seg(t, 5.6, 5.8), 56);
  words(g, [["Meet", INK], ["Kiwiti.", GREEN]], 860, 470, 150, t, 3.8, 0.22, "left");
  words(g, line("The tiny buddy who lives on your desk.", GREY), 866, 600, 48, t, 4.7, 0.05, "left", 500);
  real(g, t); // the photo is still flying out as he drops in
}

// ------------------------------------------------------------------ 2. pick up, crash, "nothing happened"
const STAR3 = [".y.", "yyy", ".y."];
function crash(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 12, ground = 900, X = 1124;
  const keys: Key[] = [[7.1, 1850, 1060], [7.9, 1000, 700], [8.1, 1000, 700], [9.3, 1120, 260], [9.5, 1120, 260], [10.3, 1700, 1000]];
  const [cx, cy] = cursorAt(t, keys);
  const held = t >= 8.1 && t < 9.3;
  let kx = 1000, ky = ground, rot = 0, sx = 1, sy = 1;
  let l: Look = { pose: { eyes: blinkAt(t, [7.5]) ? "closed" : t > 7.6 ? "up" : "open", hx: t > 7.6 ? 1 : 0 } };
  let upside = false;
  if (held) {
    kx = cx + 4;
    ky = cy + 20 * s + 12;
    const [p0] = cursorAt(t - 0.06, keys);
    rot = clamp((p0 - cx) / 80, -0.5, 0.5) + Math.sin(t * 9) * 0.06;
    l = { pose: { feet: "tuck", wings: Math.floor(t * 12) % 2 ? "up" : "down", eyes: "happy", beak: "open" } };
  } else if (t >= 9.3 && t < 9.62) {
    // Let go: he drops, tipping over head first.
    const k = seg(t, 9.3, 9.62);
    kx = X;
    ky = mix(260 + 20 * s + 12, ground, k * k);
    rot = k * Math.PI;
    l = { pose: { feet: "tuck", wings: "up", eyes: "open", beak: "open" } };
  } else if (t >= 9.62 && t < 10.95) {
    upside = true;
    kx = X;
    const kick = Math.floor((t - 9.62) / 0.11) % 2;
    l = { pose: { eyes: t < 10.2 ? "closed" : "swirl", wings: kick ? "down" : "up", feet: kick ? "stepA" : "stepB" } };
  } else if (t >= 10.95) {
    kx = X;
    ky = ground - (t < 11.15 ? Math.sin(seg(t, 10.95, 11.15) * Math.PI) * 60 : 0);
    const shake = t > 11.25 && t < 11.75;
    l = { pose: { eyes: t < 11.25 ? "swirl" : shake ? "closed" : t < 11.85 ? "open" : "happy", fluff: t < 11.75, hx: shake ? (Math.floor(t * 16) % 2 ? 1 : -1) : 0 } };
    const sq = spring(t, 11.15, 22, 6);
    sx = 1 + sq * 0.2;
    sy = 1 - sq * 0.2;
  }
  // Dust puffs where he lands.
  const dk = seg(t, 9.62, 10.1);
  if (dk > 0 && dk < 1) for (const d of [-1, 1]) {
    g.fillStyle = `rgba(150,125,90,${0.4 * (1 - dk)})`;
    g.beginPath();
    g.arc(X + d * (70 + dk * 130), ground - dk * 30, 20 * (1 - dk) + 6, 0, Math.PI * 2);
    g.fill();
  }
  if (upside) {
    // Head in the floor, feet kicking at the sky, stars circling.
    const sink = 2 * s * (1 - seg(t, 9.62, 9.8));
    kiwi(g, l, kx, ground - 21 * s + sink + s, s, { sy: -1, sx: 1 + spring(t, 9.62, 26, 8) * 0.15 });
    for (let k = 0; k < 3; k++) {
      const a = (t - 9.62) * 5 + (k * Math.PI * 2) / 3;
      px(g, STAR3, kx + Math.cos(a) * 9 * s - 1.5 * s, ground - 4 * s + Math.sin(a) * 2 * s, s, { o: "#1e2a1b", y: "#ffd23f" });
    }
  } else {
    if (held) for (const d of [0.09, 0.05]) {
      const [tx, ty] = cursorAt(t - d, keys);
      kiwi(g, l, tx + 4, ty + 20 * s + 12, s, { rot, alpha: 0.12 });
    }
    kiwi(g, l, kx, ky, s, { rot, sx, sy, shadow: held ? 0.3 : t > 9.3 && t < 9.62 ? 0.6 : 1 });
  }
  ring(g, 1000, 700, t, 8.05);
  say(g, "Wheee!", kx + 120, ky - 280, seg(t, 8.3, 8.5) - seg(t, 9.3, 9.45), 44);
  say(g, "Nothing happened.", X + 130, ground - 300, seg(t, 11.9, 12.1), 44);
  if (t < 10.4) pointer(g, cx, cy, held ? 1 : 0);
}

// ------------------------------------------------------------------ 3. favourites
function favs(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 14, x = W / 2, ground = 930;
  const [cx, cy] = cursorAt(t, [[13.0, 1500, 1060], [13.4, 1010, 780], [13.55, 1010, 780], [14.5, 1240, 420], [15.9, 1240, 420]]);
  const open = 13.55;
  kiwi(g, { pose: { eyes: t > open && t < open + 0.5 ? "happy" : blinkAt(t, [15.1]) ? "closed" : "up" } }, x, ground, s, { shadow: 1, sy: 1 - spring(t, open, 22, 7) * 0.08 });
  // Five circles in an arc over his head, like the app's favourites.
  const n = FAVS.length, R = 330, d = 132;
  FAVS.forEach((id, i) => {
    const k = seg(t, open + i * 0.05, open + i * 0.05 + 0.4);
    if (k <= 0) return;
    const a = Math.PI + (i + 0.5) * (Math.PI / n);
    const bx = x + Math.cos(a) * R * out3(k), by = ground - 15 * s + Math.sin(a) * R * out3(k);
    const hov = i === 3 ? seg(t, 14.45, 14.6) : 0;
    const sc = (0.4 + 0.6 * out3(k) + spring(t, open + i * 0.05 + 0.2, 20, 8) * 0.08) * (1 + hov * 0.12);
    g.save();
    g.globalAlpha = clamp(k * 2);
    g.translate(bx, by);
    g.scale(sc, sc);
    g.shadowColor = "rgba(60,45,20,.22)";
    g.shadowBlur = 24;
    g.shadowOffsetY = 8;
    g.fillStyle = "#fffdf7";
    g.beginPath();
    g.arc(0, 0, d / 2, 0, Math.PI * 2);
    g.fill();
    g.shadowColor = "transparent";
    if (hov) {
      g.strokeStyle = GREEN;
      g.lineWidth = 5;
      g.stroke();
    }
    icon(g, id, 0, 0, 80);
    g.restore();
  });
  ring(g, 1010, 780, t, open - 0.05);
  pointer(g, cx, cy);
  head(g, t, 13.1, "Your favourites,", "one click away.");
}

// ------------------------------------------------------------------ 4. spotlight
const ROWS: [string, string, string][] = [
  ["focus", "Start a Pomodoro", "Pomodoro"],
  ["notes", "Pomodoro notes.pdf", "Documents"],
  ["search", "pomodoro technique", "Search the web"],
];
function spot(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const k = out3(seg(t, 16.05, 16.4));
  const x = 460, y = 330 - (1 - k) * 40, w = 1000;
  const typed = "pomo".slice(0, Math.max(0, Math.floor((t - 16.5) / 0.1) + 1));
  const rows = typed.length >= 2 ? Math.min(3, Math.floor((t - 16.65) / 0.08) + 1) : 0;
  // He perches on the panel's top edge, watching the results come in.
  kiwi(g, { pose: { eyes: t > 16.9 ? "down" : blinkAt(t, [16.3]) ? "closed" : "open", hx: -1, hy: t > 16.9 ? 1 : 0 } }, x + w - 110, y + 6, 8, { alpha: k });
  g.save();
  g.globalAlpha = k;
  card(g, x, y, w, 120 + rows * 104 + (rows ? 24 : 0), 28, "rgba(255,253,247,.98)");
  icon(g, "search", x + 64, y + 60, 48);
  g.font = `500 46px ${F}`;
  g.textBaseline = "middle";
  g.fillStyle = typed ? INK : "#a9a38f";
  g.fillText(typed || "Search apps, files, answers…", x + 112, y + 62);
  if (typed && Math.floor(t * 2.2) % 2 === 0) {
    g.fillStyle = GREEN;
    g.fillRect(x + 116 + g.measureText(typed).width, y + 36, 3, 52);
  }
  for (let i = 0; i < rows; i++) {
    const ry = y + 132 + i * 104;
    g.globalAlpha = k * out3(seg(t, 16.65 + i * 0.08, 16.95 + i * 0.08));
    if (i === 0) {
      g.fillStyle = "#e4f2df";
      g.beginPath();
      g.roundRect(x + 20, ry, w - 40, 92, 18);
      g.fill();
    }
    icon(g, ROWS[i][0], x + 76, ry + 46, 56);
    txt(g, ROWS[i][1], x + 130, ry + 32, 36, INK, 600);
    txt(g, ROWS[i][2], x + 130, ry + 68, 26, GREY, 500);
    if (i === 0) txt(g, "Enter", x + w - 60, ry + 46, 26, GREEN, 600, "right");
  }
  g.restore();
  head(g, t, 16.1, "Search anything,", "faster than ever.");
}

// ------------------------------------------------------------------ 5. focus and the island
function island(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, a = 1) {
  g.save();
  g.globalAlpha = a;
  g.shadowColor = "rgba(0,0,0,.3)";
  g.shadowBlur = 30;
  g.shadowOffsetY = 10;
  g.fillStyle = "#0b0d0a";
  g.beginPath();
  g.roundRect(x, y - h / 2, w, h, Math.min(h / 2, 44));
  g.fill();
  g.restore();
}
function focus(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 15, x = 560, ground = 900;
  const page = Math.floor((t - 19) / 0.7) % 2;
  kiwi(g, { specs: true, pose: { eyes: "down", hy: 1, hx: 1 }, held: { rows: page ? PROPS.book2 : PROPS.book, x: HELD_BOOK_AT.x, y: HELD_BOOK_AT.y } }, x, ground, s, { shadow: 1 });
  // The island: a pill that springs open into the Pomodoro widget.
  const opened = t >= 19.6;
  const o = opened ? 1 - spring(t, 19.6, 14, 6) : 0;
  const ow = opened ? mix(240, 640, o) : 240, oh = opened ? mix(80, 300, o) : 80;
  const ix = 960, iy = 600;
  const ia = out3(seg(t, 19.1, 19.4));
  island(g, ix, iy, ow, oh, ia);
  const sec = 25 * 60 - 1 - Math.floor(Math.max(0, t - 19.2));
  const mm = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  g.save();
  g.globalAlpha = ia;
  if (!opened) {
    icon(g, "focus", ix + 46, iy, 40);
    txt(g, mm, ix + 86, iy + 2, 36, "#f4f6f1", 600);
  } else {
    g.globalAlpha = seg(t, 19.75, 20.0);
    const rx = ix + 150, R = 92;
    g.lineWidth = 16;
    g.lineCap = "round";
    g.strokeStyle = "rgba(244,246,241,.14)";
    g.beginPath();
    g.arc(rx, iy, R, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = "#ff6b5a";
    g.beginPath();
    g.arc(rx, iy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (0.04 + seg(t, 19.6, 22.8) * 0.1));
    g.stroke();
    icon(g, "focus", rx, iy, 72);
    txt(g, "Focus", ix + 290, iy - 62, 32, "rgba(244,246,241,.62)", 600);
    txt(g, mm, ix + 284, iy + 6, 100, "#f4f6f1", 700);
    txt(g, "Round 1 of 4", ix + 290, iy + 86, 26, "rgba(244,246,241,.62)", 500);
  }
  g.restore();
  head(g, t, 19.1, "Focus with a Pomodoro.");
}

// ------------------------------------------------------------------ 6. deadlines
function deadlines(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 14, x = 470, ground = 900;
  const cheer = t > 24.3 && t < 24.9;
  kiwi(g, { pose: { eyes: t > 24.3 ? "happy" : blinkAt(t, [23.5]) ? "closed" : "open", hx: 1, wings: cheer ? (Math.floor(t * 10) % 2 ? "up" : "down") : "fold" } }, x, ground, s, { shadow: 1 });
  const items: [string, string, number, number][] = [["Biology exam", "Fri 14 Jan, 9:00", 14, 12], ["Essay due", "Mon 10 Jan", 9, 7], ["Driving test", "Sat 22 Jan", 22, 20]];
  items.forEach(([name, when, from, to], i) => {
    const k = out3(seg(t, 22.9 + i * 0.12, 23.35 + i * 0.12));
    if (k <= 0) return;
    const cx = 820, cy = 330 + i * 190 + (1 - k) * 40;
    g.save();
    g.globalAlpha = k;
    card(g, cx, cy, 940, 160, 26);
    icon(g, "countdown", cx + 80, cy + 80, 72);
    txt(g, name, cx + 150, cy + 60, 40, INK, 700);
    txt(g, when, cx + 150, cy + 108, 28, GREY, 500);
    const a = 23.9 + i * 0.15;
    const n = Math.round(mix(from, to, seg(t, a, a + 0.4)));
    const pop = 1 + spring(t, a + 0.4, 20, 8) * 0.1;
    g.translate(cx + 880, cy + 64);
    g.scale(pop, pop);
    txt(g, String(n), 0, 0, 72, i === 0 ? "#d94a3a" : GREEN, 800, "right");
    txt(g, "days left", 0, 48, 24, GREY, 600, "right");
    g.restore();
  });
  head(g, t, 22.9, "Deadlines that count down.");
}

// ------------------------------------------------------------------ 7. vault
function vault(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const vx = 1300, vy = 560;
  card(g, vx - 240, vy - 240, 480, 480, 40);
  const bump = 1 + (spring(t, 26.35, 22, 8) + spring(t, 26.65, 22, 8) + spring(t, 26.95, 22, 8)) * 0.06;
  icon(g, "vault", vx, vy - 40, 200 * bump);
  txt(g, "Vault", vx, vy + 140, 44, INK, 700, "center");
  const tags = ["Biology", "Recipes", "Receipts"];
  ["#dff1d6", "#f6e7c8", "#e9e4d6"].forEach((c, i) => {
    const a = 25.8 + i * 0.3, k = ease(t, a, a + 0.55);
    // A snip flies from the left into the vault...
    if (k < 1) {
      const x = mix(220 + i * 60, vx - 80, k), y = mix(330 + i * 190, vy - 80, k) - Math.sin(k * Math.PI) * 120;
      const sc = mix(1, 0.2, k ** 2);
      g.save();
      g.globalAlpha = 1 - seg(k, 0.8, 1);
      g.translate(x, y);
      g.rotate((1 - k) * (i - 1) * 0.08);
      g.scale(sc, sc);
      card(g, 0, 0, 320, 180, 14, "#ffffff");
      g.fillStyle = c;
      g.fillRect(18, 18, 284, 96);
      g.fillStyle = "rgba(31,42,29,.22)";
      g.fillRect(18, 134, 200, 14);
      g.restore();
    }
    // ...and its tag pops out under it.
    const tk = out3(seg(t, a + 0.55, a + 0.8));
    if (tk > 0) {
      g.save();
      g.globalAlpha = tk;
      g.font = `600 28px ${F}`;
      const tw = g.measureText(tags[i]).width + 40;
      const tx = vx - 240 + i * 165, ty = vy + 290 + (1 - tk) * 20;
      g.fillStyle = "#e4f2df";
      g.beginPath();
      g.roundRect(tx, ty, tw, 52, 26);
      g.fill();
      txt(g, tags[i], tx + 20, ty + 27, 28, GREEN, 600);
      g.restore();
    }
  });
  kiwi(g, { pose: { eyes: t > 26.4 ? "happy" : "open", hx: -1 } }, vx + 310, vy + 240, 9, { shadow: 1, sx: -1 });
  head(g, t, 25.7, "Snip anything", "into your Vault.");
}

// ------------------------------------------------------------------ 8. garden
function garden(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 15, x = 760, ground = 900, potX = 1100;
  const p = seg(t, 28.1, 30.2);
  const stage = Math.min(5, Math.floor(p * 6));
  const pour = t > 28.1 && t < 30.2;
  kiwi(g, { hat: "straw", can: true, pose: { eyes: stage === 5 ? "happy" : "down", hx: 1, hy: pour ? 1 : 0 } }, x, ground, s, { shadow: 1 });
  const fr = flowerRows("sunflower", stage);
  const fw = fr[0].length * s;
  // Water drips in a pixel arc from the spout into the pot.
  if (pour) {
    const sx = x + (BX + CAN_AT.x + 10 - 32) * s, sy = ground - (FEET - BY - CAN_AT.y - 3) * s;
    const tx = potX + fw / 2, ty = ground - 8 * s;
    g.fillStyle = "#7fd3ff";
    for (let i = 0; i < 9; i++) {
      const u = (t * 1.6 + i / 9) % 1;
      g.fillRect(Math.round(mix(sx, tx, u) / s) * s, Math.round((mix(sy, ty, u) - Math.sin(u * Math.PI) * 60) / s) * s, s, s);
    }
  }
  const pop = spring(t, 28.1 + (stage / 6) * 2.1, 20, 8);
  g.save();
  g.translate(potX + fw / 2, ground);
  g.scale(1 + pop * 0.08, 1 - pop * 0.06);
  px(g, fr, -fw / 2, -fr.length * s, s, flowerPalette("sunflower"));
  g.restore();
  burst(g, t, 30.25, potX + fw / 2, ground - fr.length * s + 50, 6, 8, 220);
  head(g, t, 27.9, "Every focus session", "grows his garden.");
}

// ------------------------------------------------------------------ 9. desk life
function life(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 15, x = W / 2, ground = 900;
  const b = Math.floor(t * 4) % 2;
  if (t < 31.95) {
    // Music: headphones on, bopping, the island shows the song.
    kiwi(g, { hat: "phones", pose: { eyes: "happy", wings: b ? "up" : "down", feet: b ? "stepA" : "stepB", hx: b ? 1 : -1 } }, x - 160, ground - (b ? 12 : 0), s, { shadow: 1 });
    floaters(g, t, "note", x - 240, ground - 380, 8, [30.9, 31.2, 31.5, 31.8], 80);
    island(g, x + 150, 560, 440, 100);
    g.fillStyle = "#7bd65f";
    for (let i = 0; i < 4; i++) {
      const hg = 14 + Math.abs(Math.sin(t * 9 + i * 1.3)) * 32;
      g.fillRect(x + 192 + i * 14, 560 - hg / 2, 8, hg);
    }
    txt(g, "Now playing", x + 270, 542, 24, "rgba(244,246,241,.62)", 600);
    txt(g, "Lo-fi beats", x + 270, 578, 32, "#f4f6f1", 600);
  } else if (t < 33.0) {
    // The ball: a nudge with the beak, and off it rolls.
    const k = t - 31.95;
    const nudge = k > 0.25 && k < 0.45;
    kiwi(g, { pose: { beak: nudge ? "open" : "shut", hy: nudge ? 2 : 0, hx: 1, eyes: k > 0.5 ? "happy" : "open" } }, x - 160, ground, s, { shadow: 1 });
    const roll = out3(seg(t, 32.3, 32.95)) * 460;
    const bs = s * 3, bw = PROPS.ball[0].length * bs, bh = PROPS.ball.length * bs;
    g.save();
    g.translate(x + 40 + roll, ground - bh / 2);
    g.rotate(roll / 40);
    px(g, PROPS.ball, -bw / 2, -bh / 2, bs);
    g.restore();
  } else if (t < 34.2) {
    // An apple, bite by bite.
    const k = t - 33.0;
    const f = ["apple", "apple1", "apple2", "apple3"][Math.min(3, Math.floor(k / 0.3))];
    kiwi(g, { pose: { beak: Math.floor(k * 8) % 2 ? "open" : "shut", hx: 1, eyes: "happy" }, held: { rows: PROPS[f], x: 17, y: 9 } }, x, ground, s, { shadow: 1 });
  } else if (t < 36.6) {
    // ...and then he's round.
    const sq = spring(t, 34.2, 16, 5);
    kiwi(g, { fat: [t < 35.2 ? "closed" : "flat", t < 35.2 ? "rest" : "down"] }, x, ground, s, { shadow: 1, sx: 1 + sq * 0.2, sy: 1 - sq * 0.2 });
    say(g, "So full...", x + 220, ground - 340, seg(t, 34.6, 34.8), 44);
  } else {
    // Bedtime: nightcap on, fluffed up, Zs.
    kiwi(g, { hat: "night", pose: { eyes: "closed", fluff: true, hy: 1 } }, x, ground, s, { shadow: 1 });
    floaters(g, t, "z", x + 140, ground - 300, 8, [36.7, 37.0, 37.3], 20);
  }
  // Each beat lands with a soft flash.
  for (const c of [31.95, 33.0, 34.2, 36.6]) {
    const k = seg(t, c, c + 0.15);
    if (k > 0 && k < 1) {
      g.fillStyle = `rgba(255,253,247,${0.55 * (1 - k)})`;
      g.fillRect(0, 0, W, H);
    }
  }
  head(g, t, 30.9, "He has a whole desk life.", "", 32.95);
  words(g, line("He loves food."), W / 2, 150, 84, t, 33.25, 0.09, "center", 800, 36.45);
  words(g, line("Just don't feed him too much.", GREY), W / 2, 250, 48, t, 34.4, 0.06, "center", 600, 36.45);
}

// ------------------------------------------------------------------ 10. looks
const LOOKS: [number, string, SkinId][] = [[37.75, "Green", "green"], [38.5, "Silver", "silver"], [39.2, "Golden", "golden"], [40.0, "Diamond", "diamond"]];
function looks(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  let i = 0;
  while (i + 1 < LOOKS.length && t >= LOOKS[i + 1][0]) i++;
  const [at, name, skin] = LOOKS[i];
  const pop = i ? spring(t, at, 20, 8) : 0;
  const s = 14, x = W / 2, y = 760;
  kiwi(g, { skin, perch: true, pose: { eyes: t - at < 0.3 && i ? "happy" : "open", hx: i % 2 } }, x, y, s, { sx: 1 + pop * 0.12, sy: 1 - pop * 0.1 });
  if (i) burst(g, t, at, x, y - 14 * s, 5, i >= 2 ? 9 : 6, i >= 2 ? 260 : 200);
  g.save();
  g.font = `700 40px ${F}`;
  const w = g.measureText(name).width + 70;
  const k = out3(seg(t, at, at + 0.25));
  g.globalAlpha = k;
  g.translate(x, 990 + (1 - k) * 14);
  g.fillStyle = skin === "golden" ? "#c98a12" : skin === "diamond" ? "#3a8fd9" : skin === "silver" ? "#8a8f96" : GREEN;
  g.beginPath();
  g.roundRect(-w / 2, -36, w, 72, 36);
  g.fill();
  txt(g, name, 0, 2, 40, "#fff", 700, "center");
  g.restore();
  words(g, [["Silver.", "#8a8f96"], ["Golden.", "#c98a12"], ["Diamond.", "#3a8fd9"]], W / 2, 150, 96, t, 38.5, 0.75);
}

// ------------------------------------------------------------------ 11. end card
function outro(g: CanvasRenderingContext2D, t: number) {
  cream(g);
  const s = 12, x = W / 2, y = 600;
  const k = out3(seg(t, 41.0, 41.5));
  const wave = t > 41.3 && t < 42.6;
  const b = Math.floor(t * 7) % 2;
  kiwi(g, { pose: { eyes: wave ? "happy" : blinkAt(t, [43.6, 45.2]) ? "closed" : "open", wings: wave ? (b ? "up" : "down") : "fold", beak: wave ? "open" : "shut", hx: wave && b ? 1 : 0 } }, x, y + (1 - k) * 60, s, { alpha: k });
  say(g, "See you on your desk!", x + 110, y - 280, seg(t, 41.5, 41.75) - seg(t, 43.6, 43.8), 40);
  const wk = out3(seg(t, 41.4, 41.9));
  g.save();
  g.globalAlpha = wk;
  g.translate(x, 720);
  g.scale(0.92 + 0.08 * wk, 0.92 + 0.08 * wk);
  g.font = `800 150px ${F}`;
  g.letterSpacing = "-3px";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = GREEN;
  g.fillText("Kiwiti", 0, 0);
  g.restore();
  words(g, line("Free for Windows. No accounts. No ads."), x, 850, 44, t, 42.2, 0.07, "center", 700);
  words(g, [["omarmogh.github.io/kiwi", GREY]], x, 920, 34, t, 42.9, 0.1, "center", 500);
}

// ------------------------------------------------------------------ the cut
/** Other cuts (launch.ts) reuse the shots with their own captions: `quiet` hides these. */
let quiet = false;
const SHOT_FN = { opener, hello, crash, favs, spot, focus, deadlines, vault, garden, life, looks, outro };
export type ShotId = keyof typeof SHOT_FN;
export function shotAt(g: CanvasRenderingContext2D, id: ShotId, t: number, captions = false) {
  clock = t;
  quiet = !captions;
  SHOT_FN[id](g, t);
  quiet = false;
}
export function tick(t: number) { clock = t; }
export { kiwi, compose, px, burst, floaters, say, cream, finish, F, INK, GREY, GREEN, CREAM, clamp, seg, out3, inOut, mix, spring, blinkAt, island, card, icon, txt, pointer, ring, cursorAt, PAL, BX, BY, FEET, IMG, load, type Look, type Key };
const SHOTS: [number, number, (g: CanvasRenderingContext2D, t: number) => void][] = [
  [0, 3.05, opener], [3.05, 7.0, hello], [7.0, 13.0, crash], [13.0, 16.0, favs], [16.0, 19.0, spot], [19.0, 22.8, focus],
  [22.8, 25.6, deadlines], [25.6, 27.8, vault], [27.8, 30.8, garden], [30.8, 37.75, life], [37.75, 41.0, looks], [41.0, 46.0, outro],
];
const mixC = document.createElement("canvas");
mixC.width = W;
mixC.height = H;
const mg = mixC.getContext("2d")!;
/** One frame: each shot cross-dissolves into the next over 0.25 s, with a gentle push-in. */
export function meet(g: CanvasRenderingContext2D, t: number) {
  clock = t;
  const i = SHOTS.findIndex(([a, b]) => t >= a && t < b);
  const cur = i < 0 ? SHOTS.length - 1 : i;
  const shot = (c: CanvasRenderingContext2D, n: number, tt: number) => {
    const [a, b, draw] = SHOTS[n];
    const z = 1 + 0.018 * seg(tt, a, b);
    c.save();
    c.translate(W / 2, H / 2);
    c.scale(z, z);
    c.translate(-W / 2, -H / 2);
    draw(c, tt);
    c.restore();
  };
  const a = SHOTS[cur][0];
  const into = cur > 1 ? seg(t, a, a + 0.25) : 1; // the opener hands over to Kiwiti with no dissolve
  if (into < 1) {
    shot(g, cur - 1, Math.min(t, a - 0.001));
    mg.clearRect(0, 0, W, H);
    shot(mg, cur, t);
    g.save();
    g.globalAlpha = inOut(into);
    g.drawImage(mixC, 0, 0);
    g.restore();
  } else shot(g, cur, t);
  finish(g, t);
}

/** Voice lines: id (promo/vo/<id>.wav) and start time. */
export const MEET_VO: [string, number][] = [
  ["l01", 0.3], ["l02", 1.7], ["l03", 3.75], ["l04", 13.45], ["l05", 16.1], ["l06", 19.2], ["l07", 22.95],
  ["l08", 25.75], ["l09", 27.95], ["l10", 30.95], ["l11", 33.25], ["l12", 37.9], ["l13", 41.6],
];

type Ev = { at: number; kind: "chirp" | "trill" | "squeak" | "flap" | "whoosh" | "thud" | "tick" | "scratch"; pan?: number; beats?: number; vol?: number };
export const MEET_SOUND: Ev[] = [
  { at: 1.6, kind: "scratch" },
  { at: 2.9, kind: "whoosh", vol: 0.5 },
  { at: 3.45, kind: "squeak", vol: 0.45 },
  { at: 4.35, kind: "chirp", vol: 0.7 },
  { at: 7.0, kind: "whoosh", vol: 0.3 },
  { at: 8.1, kind: "flap", beats: 8, vol: 0.6 },
  { at: 8.3, kind: "chirp", vol: 0.5 },
  { at: 9.62, kind: "thud" },
  { at: 9.9, kind: "trill", vol: 0.35 },
  { at: 10.95, kind: "squeak", vol: 0.4 },
  { at: 11.25, kind: "flap", beats: 4, vol: 0.5 },
  { at: 11.9, kind: "chirp", vol: 0.5 },
  { at: 13.55, kind: "squeak", vol: 0.35 },
  ...[0, 1, 2, 3].map((i): Ev => ({ at: 16.5 + i * 0.1, kind: "tick", vol: 0.5 })),
  { at: 19.6, kind: "whoosh", vol: 0.3 },
  { at: 24.3, kind: "squeak", vol: 0.3 },
  { at: 26.35, kind: "tick", vol: 0.6 },
  { at: 26.65, kind: "tick", vol: 0.6 },
  { at: 26.95, kind: "tick", vol: 0.6 },
  { at: 30.25, kind: "trill", vol: 0.5 },
  { at: 32.3, kind: "tick", vol: 0.5 },
  { at: 34.2, kind: "thud", vol: 0.5 },
  { at: 38.5, kind: "squeak", vol: 0.35 },
  { at: 39.2, kind: "trill", vol: 0.4 },
  { at: 40.0, kind: "trill", vol: 0.45 },
  { at: 41.3, kind: "flap", beats: 6, vol: 0.5 },
  { at: 41.5, kind: "chirp", vol: 0.6 },
];
