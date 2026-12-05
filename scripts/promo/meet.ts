// "Meet Kiwiti": the 44 s promo (1920x1080). Storyboard: scripts/promo/MEET.md.
// Everything is a pure function of time t, so every frame is exact.
import {
  bird, buffKiwi, CLOSED_BOOK, fatKiwi, glasses, GLASSES_AT, GRADCAP, GRADCAP_AT, HEADPHONES, HEADPHONES_AT, HELD_BOOK_AT,
  NIGHTCAP_AT, paint, perch, PROPS, restPose, trim, type FatArms, type FatFace, type Pose,
} from "../../src/avatar/sprite";
import { CROWN, CROWN_AT, diamondPerch, goldPerch, PRISM } from "../../src/avatar/regal";
import { skinPalette, type SkinId } from "../../src/avatar/skins";
import { flowerPalette, flowerRows, STRAW_HAT, STRAW_HAT_AT } from "../../src/avatar/garden";

const W = 1920, H = 1080;
const F = '"Segoe UI Variable Display", "Segoe UI", sans-serif';
const INK = "#16201a", GREY = "#5b6560", GREEN = "#3f9a36", BG = "#f7f5ef";

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const out3 = (x: number) => 1 - (1 - x) ** 3;
const ease = (t: number, a: number, b: number) => inOut(seg(t, a, b));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** A springy settle after `at`: 0 at rest, swings and dies out. */
const spring = (t: number, at: number, f = 18, d = 7) => (t < at ? 0 : Math.exp(-(t - at) * d) * Math.cos((t - at) * f));
const blinkAt = (t: number, at: number[]) => at.some((a) => t >= a && t < a + 0.13);

// ------------------------------------------------------------------ the bird
type Hat = "none" | "grad" | "night" | "straw" | "phones";
type Look = {
  pose?: Partial<Pose>; hat?: Hat; specs?: boolean; skin?: SkinId; perch?: boolean;
  held?: { rows: string[]; x: number; y: number } | null; big?: { fat?: [FatFace, FatArms]; buff?: number } | null;
};
const comp = document.createElement("canvas");
comp.width = comp.height = 64;
const cc = comp.getContext("2d")!;
const BX = 20, BY = 24, FEET = BY + 21;
/** Composes the bird with his look on a 64 px canvas, feet at row 45. */
function compose(l: Look) {
  const pal = skinPalette(l.skin ?? "green");
  const p = { ...restPose(), ...l.pose };
  cc.clearRect(0, 0, 64, 64);
  const gold = l.skin === "golden", dia = l.skin === "diamond";
  if (l.perch) {
    if (gold || dia) paint(cc, (dia ? diamondPerch : goldPerch)(64 - FEET), BX + 1, FEET - 2, false, pal);
    else paint(cc, perch(64 - FEET), BX + 2, FEET, false, pal);
  }
  if (l.big) {
    const rows = trim(l.big.buff !== undefined ? buffKiwi(l.big.buff) : fatKiwi(...l.big.fat!));
    paint(cc, rows, Math.round(BX + 12 - rows[0].length / 2), FEET - rows.length + 1, false, pal);
    return comp;
  }
  paint(cc, bird(p), BX, BY, false, pal);
  if (l.held) paint(cc, l.held.rows, BX + l.held.x, BY + l.held.y, false, pal);
  const on = (rows: string[], at: { x: number; y: number }) => paint(cc, rows, BX + at.x + p.hx, BY + at.y + p.hy, false, pal);
  if (l.specs) on(glasses(p.eyes), GLASSES_AT);
  if (l.hat === "phones") on(HEADPHONES, HEADPHONES_AT);
  else if (l.hat === "grad") on(GRADCAP, GRADCAP_AT);
  else if (l.hat === "night") on(PROPS.cap, NIGHTCAP_AT);
  else if (l.hat === "straw") on(STRAW_HAT, STRAW_HAT_AT);
  else if (dia) on(CROWN, CROWN_AT);
  return comp;
}
/** Draws him with his feet centred on (x, y), s screen pixels per sprite pixel. */
function kiwi(g: CanvasRenderingContext2D, l: Look, x: number, y: number, s: number, o: { sx?: number; sy?: number; rot?: number; alpha?: number; shadow?: number } = {}) {
  g.save();
  g.globalAlpha = o.alpha ?? 1;
  if (o.shadow !== undefined) {
    g.fillStyle = `rgba(20,30,20,${0.13 * o.shadow})`;
    g.beginPath();
    g.ellipse(x, y + s * 0.6, 8 * s * (0.6 + 0.4 * o.shadow), 1.6 * s, 0, 0, Math.PI * 2);
    g.fill();
  }
  if (l.skin === "golden" || l.skin === "diamond") {
    const c = l.skin === "diamond" ? PRISM[Math.floor((x + y) / 97 + performanceClock * 1.4) % PRISM.length] : "#ffd34a";
    const r = g.createRadialGradient(x, y - 11 * s, 2 * s, x, y - 11 * s, 26 * s);
    r.addColorStop(0, c + "99");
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
let performanceClock = 0;
const propC = document.createElement("canvas");
const pc = propC.getContext("2d")!;
function px(g: CanvasRenderingContext2D, rows: string[], x: number, y: number, s: number, pal: Record<string, string> = skinPalette("green"), alpha = 1) {
  propC.width = rows[0].length;
  propC.height = rows.length;
  paint(pc, rows, 0, 0, false, pal);
  g.save();
  g.globalAlpha = clamp(alpha);
  g.imageSmoothingEnabled = false;
  g.drawImage(propC, x, y, rows[0].length * s, rows.length * s);
  g.restore();
}
/** Hearts, notes, sparks: each rises and fades from its start time. */
function floaters(g: CanvasRenderingContext2D, t: number, kind: string, x: number, y: number, s: number, at: number[], spread = 60) {
  at.forEach((a, i) => {
    const k = (t - a) / 1.3;
    if (k < 0 || k > 1) return;
    const dx = Math.sin(i * 2.4 + k * 5) * 14 + ((i * 37) % 3 - 1) * spread;
    px(g, PROPS[kind], x + dx, y - out3(k) * 160, s, skinPalette("green"), 1 - k * k);
  });
}
/** A burst of sparks around a point at `at`. */
function burst(g: CanvasRenderingContext2D, t: number, at: number, x: number, y: number, s: number, n = 6, r = 170) {
  const k = (t - at) / 0.55;
  if (k < 0 || k > 1) return;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + at;
    px(g, PROPS.spark, x + Math.cos(a) * r * out3(k) - 2 * s, y + Math.sin(a) * r * out3(k) - 2 * s, s, skinPalette("green"), 1 - k);
  }
}

// ------------------------------------------------------------------ type
function say(g: CanvasRenderingContext2D, s: string, x: number, y: number, a: number, size = 40, flip = false) {
  if (a <= 0) return;
  g.save();
  g.font = `600 ${size}px ${F}`;
  const w = g.measureText(s).width + size * 1.1, h = size * 1.9;
  const k = out3(clamp(a));
  g.globalAlpha = clamp(a * 1.5);
  g.translate(x, y);
  if (flip) g.scale(-1, 1);
  g.scale(0.85 + 0.15 * k + 0.06 * spring(a, 0.3), 0.85 + 0.15 * k);
  g.shadowColor = "rgba(0,0,0,.14)";
  g.shadowBlur = 24;
  g.shadowOffsetY = 6;
  g.fillStyle = "#fff";
  g.beginPath();
  g.roundRect(0, -h, w, h, h / 2);
  g.moveTo(size * 0.6, -4);
  g.lineTo(size * 0.1, size * 0.55);
  g.lineTo(size * 1.3, -4);
  g.fill();
  g.shadowColor = "transparent";
  g.fillStyle = INK;
  g.textBaseline = "middle";
  if (flip) (g.scale(-1, 1), g.translate(-w, 0));
  g.fillText(s, size * 0.55, -h / 2 + 2);
  g.restore();
}
/** Words rise into place one after another, unblurring as they land. */
function words(g: CanvasRenderingContext2D, parts: [string, string][], x: number, y: number, size: number, t: number, t0: number, gap = 0.16, align: "left" | "center" = "center", weight = 800, out = 99) {
  g.save();
  g.font = `${weight} ${size}px ${F}`;
  g.textBaseline = "middle";
  g.letterSpacing = `${-size * 0.02}px`;
  const sp = g.measureText(" ").width;
  const ws = parts.map(([w]) => g.measureText(w).width);
  let cx = align === "center" ? x - (ws.reduce((a, b) => a + b, 0) + sp * (parts.length - 1)) / 2 : x;
  const fade = 1 - seg(t, out, out + 0.25);
  parts.forEach(([w, c], i) => {
    const k = out3(seg(t, t0 + i * gap, t0 + i * gap + 0.45));
    if (k > 0 && fade > 0) {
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

// ------------------------------------------------------------------ cursor
type Key = [number, number, number]; // t, x, y
/** Eased point-to-point glides with a slight arc, so the hand looks human. */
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
function pointer(g: CanvasRenderingContext2D, x: number, y: number, press = 0, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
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
function paper(g: CanvasRenderingContext2D, glow = "#d9efc7") {
  g.fillStyle = BG;
  g.fillRect(0, 0, W, H);
  const r = g.createRadialGradient(W / 2, H * 0.62, 0, W / 2, H * 0.62, 900);
  r.addColorStop(0, glow + "aa");
  r.addColorStop(1, glow + "00");
  g.fillStyle = r;
  g.fillRect(0, 0, W, H);
}
function card(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, lift = 0, r = 22, edge = "rgba(0,0,0,.08)") {
  g.save();
  g.shadowColor = `rgba(0,0,0,${0.08 + lift * 0.1})`;
  g.shadowBlur = 30 + lift * 30;
  g.shadowOffsetY = 8 + lift * 10;
  g.fillStyle = "#fff";
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
  g.restore();
  g.strokeStyle = edge;
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.stroke();
}

// ------------------------------------------------------------------ 1+2. hello, title
function hello(g: CanvasRenderingContext2D, t: number) {
  paper(g);
  const s = 15, ground = 790;
  const x = mix(960, 600, ease(t, 2.3, 3.0));
  const fall = seg(t, 0.12, 0.6);
  const y = t < 0.6 ? mix(-150, ground, fall ** 2.2) : ground;
  const sq = spring(t, 0.6, 22, 6);
  const pose: Partial<Pose> = t < 0.6 ? { feet: "tuck", wings: "up", eyes: "open" } : { eyes: blinkAt(t, [1.05, 4.3]) ? "closed" : t > 1.25 && t < 2.2 ? "happy" : "open", hx: t > 1.25 && t < 2.2 ? 1 : 0, beak: t > 1.35 && t < 1.7 ? "open" : "shut" };
  if (t > 3.4) pose.hx = 1; // he looks at his name
  kiwi(g, { pose }, x, y, s, { sx: 1 + sq * 0.22, sy: 1 - sq * 0.22, shadow: t < 0.6 ? fall : 1 });
  say(g, "Hi!", x + 120, y - 330, seg(t, 1.35, 1.6) - seg(t, 2.4, 2.6), 56);
  words(g, [["Meet", INK], ["Kiwiti.", GREEN]], 840, 470, 150, t, 2.65, 0.22, "left");
  words(g, line("The tiny desk buddy who lives on your screen.", GREY), 846, 600, 46, t, 3.45, 0.05, "left", 500);
}

// ------------------------------------------------------------------ 3. desktop
function wallpaper(g: CanvasRenderingContext2D) {
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#cfe1ff");
  bg.addColorStop(0.5, "#f1dcec");
  bg.addColorStop(1, "#fde6c6");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  for (const [x, y, r, c] of [[300, 200, 700, "#a8c8ff"], [1600, 900, 800, "#ffd3a1"], [1200, 150, 600, "#f5c6e4"]] as const) {
    const b = g.createRadialGradient(x, y, 0, x, y, r);
    b.addColorStop(0, c + "aa");
    b.addColorStop(1, c + "00");
    g.fillStyle = b;
    g.fillRect(0, 0, W, H);
  }
  g.fillStyle = "rgba(255,255,255,.7)";
  g.fillRect(0, H - 64, W, 64);
  ["#3b82f6", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6"].forEach((c, i) => {
    g.fillStyle = c;
    g.beginPath();
    g.roundRect(W / 2 - 150 + i * 62, H - 52, 40, 40, 10);
    g.fill();
  });
}
const WIN = { x: 560, y: 470, w: 820, h: 510 };
function desk(g: CanvasRenderingContext2D, t: number) {
  wallpaper(g);
  const { x: wx, y: wy, w: ww, h: wh } = WIN;
  card(g, wx, wy, ww, wh, 0.6, 16);
  g.fillStyle = "#f1f2f5";
  g.beginPath();
  g.roundRect(wx, wy, ww, 58, [16, 16, 0, 0]);
  g.fill();
  ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(wx + 30 + i * 26, wy + 29, 8, 0, Math.PI * 2);
    g.fill();
  });
  g.fillStyle = "#3a4048";
  g.font = `600 24px ${F}`;
  g.textBaseline = "middle";
  g.fillText("Pharmacology notes", wx + 120, wy + 30);
  g.fillStyle = "#dfe2e7";
  [600, 700, 520, 660, 430, 610, 540].forEach((w, i) => g.fillRect(wx + 50, wy + 110 + i * 58, w, 16));

  // The cursor: in, pat-pat-pat, grab, carry, drop, out.
  const keys: Key[] = [[5.15, 1820, 1020], [6.05, 1196, 290], [7.55, 1196, 290], [7.8, 1190, 375], [8.95, 700, 190], [9.35, 700, 190], [10.2, 1500, 760]];
  let [cx, cy] = cursorAt(t, keys);
  const petting = t > 6.15 && t < 7.5;
  if (petting) cy += Math.abs(Math.sin((t - 6.15) * Math.PI * 2.2)) * -16;
  const held = t >= 7.85 && t < 8.95;
  const s = 10;
  let kx = 1190, ky = wy, rot = 0, sq = 0;
  let pose: Partial<Pose> = { eyes: blinkAt(t, [5.7]) ? "closed" : "open" };
  if (t > 5.6 && t < 6.15) pose = { eyes: "up", hx: 1 };
  if (petting) pose = { eyes: "happy", fluff: true, hy: Math.abs(Math.sin((t - 6.15) * Math.PI * 2.2)) > 0.6 ? 1 : 0 };
  if (t >= 7.5 && t < 7.85) pose = { eyes: "up" };
  if (held) {
    kx = cx + 4;
    ky = cy + 20 * s + 10;
    const [px0] = cursorAt(t - 0.06, keys);
    rot = clamp((px0 - cx) / 90, -0.45, 0.45);
    pose = { feet: "tuck", wings: Math.floor(t * 12) % 2 ? "up" : "down", eyes: "happy", beak: "open" };
  } else if (t >= 8.95) {
    const k = seg(t, 8.95, 9.17);
    kx = 704;
    ky = mix(cy + 20 * s + 10, wy, k * k);
    if (t < 9.17) pose = { feet: "tuck", wings: "up", eyes: "open" };
    else pose = { eyes: t > 9.45 && !blinkAt(t, [9.9]) ? "happy" : "open", hx: t > 9.45 ? -1 : 0 };
    sq = spring(t, 9.17, 22, 6);
  }
  kiwi(g, { pose }, kx, ky, s, { rot, sx: 1 + sq * 0.2, sy: 1 - sq * 0.2 });
  floaters(g, t, "heart", 1150, 250, 7, [6.25, 6.6, 6.95, 7.25], 50);
  say(g, "Hehe!", 1290, 250, seg(t, 6.35, 6.6) - seg(t, 7.5, 7.7), 40);
  say(g, "Wheee!", kx + 110, ky - 250, seg(t, 8.05, 8.3) - seg(t, 9.2, 9.4), 40);
  ring(g, 1196, 290, t, 6.2);
  ring(g, 1190, 375, t, 7.82);
  pointer(g, cx, cy, held || (petting && Math.sin((t - 6.15) * Math.PI * 4.4) > 0) ? 1 : 0);
  words(g, line("Pet him. Pick him up."), W / 2, 130, 84, t, 5.35, 0.13, "center", 800, 7.7);
}

// ------------------------------------------------------------------ 4. looks
const LOOKS: [number, string, Look][] = [
  [10.0, "Kiwiti", {}],
  [10.5, "Grad cap", { hat: "grad" }],
  [11.05, "Headphones", { hat: "phones", pose: { eyes: "closed", hx: 1 } }],
  [11.6, "Glasses", { specs: true }],
  [12.15, "Straw hat", { hat: "straw", pose: { eyes: "happy" } }],
  [12.7, "Nightcap", { hat: "night", pose: { eyes: "closed", fluff: true } }],
  [13.25, "Blue", { skin: "blue" }],
  [13.65, "Lutino", { skin: "lutino", pose: { hx: 1 } }],
  [14.0, "Violet", { skin: "violet" }],
  [14.35, "Turquoise", { skin: "turquoise", pose: { hx: -1 } }],
  [14.9, "Golden", { skin: "golden", pose: { eyes: "happy" } }],
  [15.7, "Diamond", { skin: "diamond" }],
];
function looks(g: CanvasRenderingContext2D, t: number) {
  const gold = t >= 14.9 && t < 15.7, dia = t >= 15.7;
  paper(g, gold ? "#ffe7a0" : dia ? "#d6f2ff" : "#d9efc7");
  let i = 0;
  while (i + 1 < LOOKS.length && t >= LOOKS[i + 1][0]) i++;
  const [at, name, l] = LOOKS[i];
  const pop = i ? spring(t, at, 20, 8) : 0;
  const fresh = t - at < 0.22 && i > 0;
  const pose = { ...(l.pose ?? {}), ...(fresh ? { eyes: "happy" as const } : {}) };
  if (!l.pose?.eyes && blinkAt(t, [10.3, 12.45])) pose.eyes = "closed";
  const s = 14, x = W / 2, y = 700;
  kiwi(g, { ...l, pose, perch: true }, x, y, s, { sx: 1 + pop * 0.12, sy: 1 - pop * 0.1 });
  if (i) burst(g, t, at, x, y - 14 * s, 5, i >= 10 ? 9 : 6, i >= 10 ? 260 : 200);
  // The name chip.
  g.save();
  g.font = `700 40px ${F}`;
  const w = g.measureText(name).width + 70;
  const k = i ? out3(seg(t, at, at + 0.25)) : out3(seg(t, 10.0, 10.3));
  g.globalAlpha = k;
  g.translate(W / 2, 955 + (1 - k) * 14);
  g.fillStyle = gold ? "#c98a12" : dia ? "#3a8fd9" : INK;
  g.beginPath();
  g.roundRect(-w / 2, -36, w, 72, 36);
  g.fill();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(name, 0, 2);
  g.restore();
  words(g, line("Dress him up."), W / 2, 150, 96, t, 10.1, 0.12, "center", 800, 14.7);
  words(g, [["Go", INK], ["golden.", "#c98a12"], ["Go", INK], ["diamond.", "#3a8fd9"]], W / 2, 150, 96, t, 14.95, 0.14);
}

// ------------------------------------------------------------------ 5. focus
function focus(g: CanvasRenderingContext2D, t: number) {
  paper(g);
  const p = ease(t, 16.9, 20.4), done = t >= 20.45;
  const s = 17, x = 520, y = 900;
  // The flower, bottom-aligned next to him.
  const stage = Math.min(5, Math.floor(p * 6));
  const fr = flowerRows("sunflower", stage);
  const pop = spring(t, 16.9 + (stage / 6) * 3.5, 20, 8);
  g.save();
  g.translate(780 + (fr[0].length * s) / 2, y);
  g.scale(1 + pop * 0.08, 1 - pop * 0.06);
  px(g, fr, -(fr[0].length * s) / 2, -fr.length * s, s, flowerPalette("sunflower"));
  g.restore();
  // Him: reading, then dancing.
  let l: Look;
  if (!done) {
    const page = Math.floor((t - 16.6) / 0.45) % 2;
    l = { pose: { eyes: "down", hy: 1, hx: 1 }, held: { rows: page ? PROPS.book2 : PROPS.book, x: HELD_BOOK_AT.x - 1, y: HELD_BOOK_AT.y } };
  } else {
    const b = Math.floor((t - 20.45) * 6) % 2;
    l = { pose: { eyes: "happy", wings: b ? "up" : "down", feet: b ? "stepA" : "stepB", hx: b ? 1 : -1, beak: "open" } };
  }
  const hop = done ? Math.abs(Math.sin((t - 20.45) * Math.PI * 3)) * 22 : 0;
  kiwi(g, l, x, y - hop, s, { shadow: 1 - hop / 60 });
  if (t > 20.4 && t < 20.45) kiwi(g, { held: { rows: CLOSED_BOOK, x: HELD_BOOK_AT.x, y: HELD_BOOK_AT.y } }, x, y, s);
  burst(g, t, 20.45, 780 + 6.5 * s, y - fr.length * s + 40, 6, 8, 220);
  floaters(g, t, "note", x - 40, y - 420, 7, [20.6, 20.95, 21.3, 21.65], 70);
  // The timer card.
  const cx = 1440, cy = 590, R = 190;
  card(g, cx - 300, cy - 300, 600, 600, 0.3, 36);
  g.lineWidth = 22;
  g.lineCap = "round";
  g.strokeStyle = "#eceee8";
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = GREEN;
  g.beginPath();
  g.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.001, p));
  g.stroke();
  const sec = Math.round((1 - p) * 25 * 60);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = done ? GREEN : INK;
  g.font = `800 ${done ? 104 : 112}px ${F}`;
  g.save();
  const dp = done ? 1 + spring(t, 20.45, 18, 7) * 0.12 : 1;
  g.translate(cx, cy);
  g.scale(dp, dp);
  g.fillText(done ? "Done!" : `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`, 0, 6);
  g.restore();
  g.fillStyle = GREY;
  g.font = `600 34px ${F}`;
  g.fillText("Focus", cx, cy - 100);
  g.textAlign = "left";
  words(g, line("Study with him."), W / 2, 150, 96, t, 16.6, 0.12, "center", 800, 20.25);
  words(g, line("Focus grows a flower."), W / 2, 150, 96, t, 20.5, 0.1);
}

// ------------------------------------------------------------------ 6. toolbox
const TOOLS: [string, string, string][] = [
  ["pad", "Tasks & focus timer", "Plan the day, then focus."],
  ["pad2", "Flashcards", "Make cards. Review them."],
  ["book", "Reader & library", "Your PDFs, all in one place."],
  ["book2", "Dictionary", "Works offline."],
  ["heart", "Medical calculators", "Plus unit conversions."],
  ["lamp", "Prayer times & weather", "Right where you look."],
];
function tools(g: CanvasRenderingContext2D, t: number) {
  g.fillStyle = "#f7f7f8";
  g.fillRect(0, 0, W, H);
  const cw = 500, ch = 240, gap = 36, ox = (W - 3 * cw - 2 * gap) / 2, oy = 390;
  const keys: Key[] = [[23.6, 1900, 1000]];
  TOOLS.forEach((_, i) => {
    const x = ox + (i % 3) * (cw + gap) + cw * 0.7, y = oy + Math.floor(i / 3) * (ch + gap) + ch * 0.6;
    keys.push([24.1 + i * 0.6, x, y], [24.45 + i * 0.6, x, y]);
  });
  keys.push([28.2, 1900, 1100]);
  const [mx, my] = cursorAt(t, keys);
  TOOLS.forEach(([icon, title, sub], i) => {
    const k = out3(seg(t, 22.75 + i * 0.1, 23.25 + i * 0.1));
    if (k <= 0) return;
    const hov = clamp(1 - Math.abs(t - (24.27 + i * 0.6)) / 0.42) ** 0.6;
    const x = ox + (i % 3) * (cw + gap), y = oy + Math.floor(i / 3) * (ch + gap) + (1 - k) * 50 - hov * 10;
    g.save();
    g.globalAlpha = k;
    card(g, x, y, cw, ch, hov, 24, hov > 0.3 ? `rgba(63,154,54,${hov})` : "rgba(0,0,0,.08)");
    g.fillStyle = "#eef5e9";
    g.beginPath();
    g.roundRect(x + 36, y + 40, 84, 84, 20);
    g.fill();
    const rows = PROPS[icon];
    const ps = Math.floor(60 / Math.max(rows.length, rows[0].length));
    px(g, rows, x + 78 - (rows[0].length * ps) / 2, y + 82 - (rows.length * ps) / 2, ps);
    g.fillStyle = INK;
    g.font = `700 38px ${F}`;
    g.textBaseline = "middle";
    g.fillText(title, x + 36, y + 165);
    g.fillStyle = GREY;
    g.font = `500 28px ${F}`;
    g.fillText(sub, x + 36, y + 205);
    g.restore();
  });
  // He sits on the top-right card and hops when the cursor gets to him.
  const x3 = ox + 2 * (cw + gap) + cw - 90, y3 = oy - 10 * clamp(1 - Math.abs(t - 25.47) / 0.42) ** 0.6;
  const hop = t > 25.35 && t < 25.85 ? Math.sin(((t - 25.35) / 0.5) * Math.PI) * 32 : 0;
  const kin = out3(seg(t, 23.0, 23.5));
  kiwi(g, { pose: { eyes: hop ? "happy" : blinkAt(t, [24.2, 26.9]) ? "closed" : "open", hx: mx < x3 ? -1 : 0, wings: hop ? "up" : "fold", feet: hop ? "tuck" : "stand" } }, x3, y3 - hop, 7, { alpha: kin, sy: kin });
  say(g, "That's me!", x3 - 70, y3 - 70 - hop, seg(t, 25.4, 25.6) - seg(t, 26.5, 26.7), 34, true);
  pointer(g, mx, my);
  words(g, [...line("Everything for study."), ...line("On your desk.", GREEN)], W / 2, 150, 76, t, 22.6, 0.09);
}

// ------------------------------------------------------------------ 7. moods
function moods(g: CanvasRenderingContext2D, t: number) {
  paper(g, "#f3e6c9");
  const s = 10, y = 820;
  const xs = [420, 960, 1500];
  const span: [number, number][] = [[28.3, 29.9], [29.9, 31.4], [31.4, 33.0]];
  const names = ["Snack", "Gym", "Nap"];
  xs.forEach((x, i) => {
    const [a] = span[i];
    const live = t >= a;
    let l: Look = { pose: { eyes: blinkAt(t, [28.9 + i * 0.7]) ? "closed" : "open" } };
    if (i === 0 && live) {
      const k = t - a;
      if (k < 1.0) {
        const f = ["apple", "apple1", "apple2", "apple3"][Math.min(3, Math.floor(k / 0.25))];
        l = { pose: { beak: Math.floor(k * 8) % 2 ? "open" : "shut", hx: 1, eyes: k > 0.25 ? "happy" : "open" }, held: { rows: PROPS[f], x: 17, y: 9 } };
      } else l = { big: { fat: [k < 1.5 ? "closed" : "flat", k < 1.5 ? "rest" : "down"] } };
    }
    if (i === 1 && live) l = { big: { buff: Math.floor((t - a) / 0.3) % 2 } };
    if (i === 2 && live) l = { pose: { eyes: "closed", fluff: true, hy: 1 } };
    const sq = live ? spring(t, a + (i === 0 ? 1.0 : 0), 20, 7) : 0;
    const on = live ? 1 : 0.45;
    kiwi(g, l, x, y, s, { sx: 1 + sq * 0.15, sy: 1 - sq * 0.15, shadow: 1, alpha: on });
    g.save();
    g.globalAlpha = 0.35 + 0.65 * out3(seg(t, a, a + 0.25));
    g.font = `700 50px ${F}`;
    g.textAlign = "center";
    g.fillStyle = live ? INK : GREY;
    g.fillText(names[i], x, 420);
    g.restore();
  });
  say(g, "So full...", 470, 560, seg(t, 29.35, 29.55), 36);
  if (t > 30.4) burst(g, t, 30.5, 960, 660, 6, 6, 170);
  say(g, "Gains.", 1030, 560, seg(t, 30.4, 30.6), 36);
  floaters(g, t, "z", 1540, 650, 7, [31.6, 32.0, 32.4, 32.8], 20);
  say(g, "Five more minutes...", 1550, 560, seg(t, 31.7, 31.9), 36);
  words(g, line("He has a life too."), W / 2, 170, 96, t, 28.1, 0.1);
}

// ------------------------------------------------------------------ 8. promise
function promise(g: CanvasRenderingContext2D, t: number) {
  g.fillStyle = "#0b0d0c";
  g.fillRect(0, 0, W, H);
  words(g, [["No", "#fff"], ["accounts.", "#fff"]], W / 2, 330, 104, t, 33.25, 0.12);
  words(g, [["No", "#fff"], ["ads.", "#fff"]], W / 2, 470, 104, t, 33.9, 0.12);
  words(g, [["No", "#fff"], ["AI.", "#fff"]], W / 2, 610, 104, t, 34.55, 0.12);
  words(g, line("Your stuff stays on your computer.", "#8fd63a"), W / 2, 790, 60, t, 35.3, 0.08, "center", 700);
}

// ------------------------------------------------------------------ 9. end card
function outro(g: CanvasRenderingContext2D, t: number) {
  paper(g);
  const s = 12, x = W / 2, y = 470;
  const k = out3(seg(t, 37.0, 37.5));
  const wave = t > 37.3 && t < 38.6;
  const b = Math.floor(t * 7) % 2;
  kiwi(g, { perch: true, pose: { eyes: wave ? "happy" : blinkAt(t, [40.5, 42.3]) ? "closed" : "open", wings: wave ? (b ? "up" : "down") : "fold", beak: wave ? "open" : "shut", hx: wave && b ? 1 : 0 } }, x, y + (1 - k) * 60, s, { alpha: k });
  say(g, "See you on your desk!", x + 120, y - 280, seg(t, 37.5, 37.75) - seg(t, 40.0, 40.2), 40);
  const wk = out3(seg(t, 38.4, 38.9));
  g.save();
  g.globalAlpha = wk;
  g.translate(x, 790);
  g.scale(0.92 + 0.08 * wk, 0.92 + 0.08 * wk);
  g.font = `800 150px ${F}`;
  g.letterSpacing = "-3px";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = GREEN;
  g.fillText("Kiwiti", 0, 0);
  g.restore();
  words(g, line("Free for Windows"), x, 905, 48, t, 38.95, 0.08, "center", 700);
  words(g, [["omarmogh.github.io/kiwi", GREY]], x, 975, 36, t, 39.35, 0.1, "center", 500);
}

// ------------------------------------------------------------------ the cut
const SHOTS: [number, number, (g: CanvasRenderingContext2D, t: number) => void][] = [
  [0, 5, hello], [5, 10, desk], [10, 16.5, looks], [16.5, 22.5, focus], [22.5, 28, tools], [28, 33, moods], [33, 37, promise], [37, 44, outro],
];
const mixC = document.createElement("canvas");
mixC.width = W;
mixC.height = H;
const mg = mixC.getContext("2d")!;
/** One frame of the promo: each shot cross-dissolves into the next over 0.3 s. */
export function meet(g: CanvasRenderingContext2D, t: number) {
  performanceClock = t;
  const i = SHOTS.findIndex(([a, b]) => t >= a && t < b);
  const cur = i < 0 ? SHOTS.length - 1 : i;
  const [a, , draw] = SHOTS[cur];
  const into = cur > 0 ? seg(t, a - 0.0, a + 0.3) : 1;
  if (into < 1) {
    SHOTS[cur - 1][2](g, Math.min(t, a - 0.001));
    mg.clearRect(0, 0, W, H);
    draw(mg, t);
    g.save();
    g.globalAlpha = inOut(into);
    g.drawImage(mixC, 0, 0);
    g.restore();
  } else draw(g, t);
  // A whisper of grain-free vignette keeps the white from feeling flat.
  const v = g.createRadialGradient(W / 2, H / 2, H * 0.55, W / 2, H / 2, H * 1.05);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(0,0,0,0.07)");
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
}

type Ev = { at: number; kind: "chirp" | "trill" | "squeak" | "flap" | "whoosh"; pan?: number; beats?: number; vol?: number };
export const MEET_SOUND: Ev[] = [
  { at: 0.15, kind: "whoosh", vol: 0.5 },
  { at: 0.6, kind: "squeak", vol: 0.5 },
  { at: 1.38, kind: "chirp" },
  { at: 2.6, kind: "whoosh", vol: 0.35 },
  { at: 5.0, kind: "whoosh", vol: 0.4 },
  { at: 6.2, kind: "squeak", vol: 0.4, pan: 0.2 },
  { at: 6.65, kind: "squeak", vol: 0.4, pan: 0.2 },
  { at: 7.1, kind: "squeak", vol: 0.4, pan: 0.2 },
  { at: 6.4, kind: "trill", pan: 0.2 },
  { at: 7.9, kind: "flap", beats: 7 },
  { at: 8.1, kind: "chirp", vol: 0.7, pan: -0.2 },
  { at: 9.17, kind: "squeak", vol: 0.5, pan: -0.3 },
  ...LOOKS.slice(1).map(([at], i): Ev => ({ at, kind: i >= 9 ? "trill" : "squeak", vol: 0.45, pan: (i % 2 ? 0.25 : -0.25) })),
  { at: 16.5, kind: "whoosh", vol: 0.4 },
  { at: 20.45, kind: "trill" },
  { at: 20.6, kind: "flap", beats: 4 },
  { at: 22.5, kind: "whoosh", vol: 0.4 },
  { at: 25.35, kind: "chirp", pan: 0.5 },
  { at: 28.3, kind: "squeak", vol: 0.4, pan: -0.5 },
  { at: 29.3, kind: "trill", vol: 0.5, pan: -0.5 },
  { at: 29.9, kind: "squeak", vol: 0.4 },
  { at: 30.5, kind: "chirp", vol: 0.6 },
  { at: 31.4, kind: "whoosh", vol: 0.3, pan: 0.5 },
  { at: 37.3, kind: "flap", beats: 6 },
  { at: 37.55, kind: "chirp" },
  { at: 38.45, kind: "whoosh", vol: 0.35 },
];
