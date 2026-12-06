// Promo teasers, drawn from Kiwiti's real sprites one frame at a time so the
// motion is exact. Built by `npm run promo` into promo/web/teasers.js; open
// promo/web/index.html (served) and call render("peek") etc. Frames and the
// sound go to the receiver in scripts/promo/recv.mjs, then ffmpeg joins them.
import { bird, paint, PROPS, restPose, type Pose } from "../../src/avatar/sprite";
import { skinPalette } from "../../src/avatar/skins";
import { meet, MEET_SOUND, meetReady } from "./meet";
import { launch, LAUNCH_LEN, LAUNCH_SOUND } from "./launch";
import { intro, INTRO_LEN, INTRO_SOUND, introMusic, introReady } from "./intro";
import "./kit";
import "./feed";

export let W = 1080, H = 1920;
export const FPS = 30;
const PAL = skinPalette("green");
const PX = '"Pixelify Sans", monospace';
/** A little green feather he leaves behind (the PROPS one is the phoenix's). */
const FEATHER = ["....oo", "...oHo", "..oGHo", ".oGGo.", ".oGSo.", "oGSo..", "oSo...", "oo....", "o....."];

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const outBack = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const inQ = (x: number) => x * x * x;

// One sprite canvas reused for every draw.
const off = document.createElement("canvas");
off.width = off.height = 32;
const oc = off.getContext("2d")!;
function sprite(rows: string[] | string[][], pal: Record<string, string> = PAL, flip = false) {
  oc.clearRect(0, 0, 32, 32);
  paint(oc, rows as string[], 4, 4, flip, pal);
  return off;
}
/** Draws a 24 px Kiwiti grid scaled by s with its top-left at (x, y), rotated by rot around its centre. */
function kiwi(g: CanvasRenderingContext2D, p: Partial<Pose>, x: number, y: number, s: number, o: { rot?: number; flip?: boolean; pal?: Record<string, string>; alpha?: number } = {}) {
  const c = sprite(bird({ ...restPose(), ...p }), o.pal, o.flip);
  g.save();
  g.imageSmoothingEnabled = false;
  g.globalAlpha = o.alpha ?? 1;
  g.translate(x + 12 * s, y + 12 * s);
  g.rotate(o.rot ?? 0);
  g.drawImage(c, -16 * s, -16 * s, 32 * s, 32 * s);
  g.restore();
}
function prop(g: CanvasRenderingContext2D, rows: string[], x: number, y: number, s: number, alpha = 1) {
  const c = sprite(rows);
  g.save();
  g.imageSmoothingEnabled = false;
  g.globalAlpha = alpha;
  g.drawImage(c, x - 4 * s, y - 4 * s, 32 * s, 32 * s);
  g.restore();
}
function text(g: CanvasRenderingContext2D, s: string, y: number, size: number, color: string, alpha: number, weight = 700) {
  g.save();
  g.globalAlpha = clamp(alpha);
  g.fillStyle = color;
  g.font = `${weight} ${size}px ${PX}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(s, W / 2, y);
  g.restore();
}
/** Blink for 0.12 s every so often. */
const blink = (t: number, at: number[]) => at.some((a) => t >= a && t < a + 0.12);

// ------------------------------------------------------------------ 1. peek
// A white screen. His head rises from the bottom edge, looks around, chirps
// and ducks. Then he peeks in sideways from the right. "something's moving in."
function peek(g: CanvasRenderingContext2D, t: number) {
  g.fillStyle = "#f7f6f2";
  g.fillRect(0, 0, W, H);
  const s = 34;
  // From the bottom: 1.2 rise, 3.7 duck.
  if (t > 1.2 && t < 4.1) {
    const up = t < 3.7 ? outBack(seg(t, 1.2, 2.0)) : 1 - inQ(seg(t, 3.7, 4.05));
    const y = H + 10 - up * 13 * s;
    const look = t < 2.4 ? 0 : t < 3.0 ? -1 : 1;
    const eyes = blink(t, [2.25, 3.45]) ? "closed" : t > 3.0 && t < 3.4 ? "happy" : "open";
    const beak = t > 3.05 && t < 3.3 ? "open" : "shut";
    kiwi(g, { eyes, beak, hx: look }, W / 2 - 12 * s - 40, y, s);
  }
  // From the right edge, sideways: 4.9 in, 6.6 out.
  if (t > 4.9 && t < 6.9) {
    const k = t < 6.55 ? outBack(seg(t, 4.9, 5.5)) : 1 - inQ(seg(t, 6.55, 6.85));
    const x = W - 8 + 12 * s - k * 13 * s;
    const eyes = blink(t, [5.9]) ? "closed" : "open";
    kiwi(g, { eyes, hx: t > 6.0 ? 1 : 0 }, x - 12 * s, 620 - 12 * s, s, { rot: -Math.PI / 2 });
    if (t > 6.15 && t < 6.55) prop(g, PROPS.bang, W - 13 * s + 30, 300, s * 0.8);
  }
  // A single feather left behind, drifting down.
  if (t > 6.7) {
    const f = t - 6.7;
    prop(g, FEATHER, W - 260 + Math.sin(f * 3) * 40, 560 + f * 120, 12, clamp(1 - (f - 2) / 1));
  }
  text(g, "something's moving in.", H / 2 + 80, 74, "#1e2a1b", seg(t, 7.2, 7.9) * 0.85);
}

// ------------------------------------------------------------------ 2. desktop
// A desktop. He strolls along the taskbar, says hi, hops onto a window, then
// spots the mouse pointer and flaps away. "He's almost here."
function wallpaper(g: CanvasRenderingContext2D) {
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#0d2b4f");
  bg.addColorStop(0.55, "#1b5c7a");
  bg.addColorStop(1, "#2a8c7e");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  for (const [x, y, r, c] of [[260, 520, 620, "#3fa3d6"], [880, 1180, 700, "#55c4a0"], [500, 1600, 500, "#1f7fb5"]] as const) {
    const b = g.createRadialGradient(x, y, 0, x, y, r);
    b.addColorStop(0, c + "88");
    b.addColorStop(1, c + "00");
    g.fillStyle = b;
    g.fillRect(0, 0, W, H);
  }
}
const TASK = H - 120;
function taskbar(g: CanvasRenderingContext2D) {
  g.fillStyle = "rgba(236,240,246,0.86)";
  g.fillRect(0, TASK, W, 120);
  g.fillStyle = "rgba(255,255,255,0.6)";
  g.fillRect(0, TASK, W, 2);
  const cols = ["#3b82f6", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6"];
  cols.forEach((c, i) => {
    const x = W / 2 - (cols.length * 96) / 2 + i * 96 + 18;
    g.fillStyle = c;
    g.beginPath();
    g.roundRect(x, TASK + 30, 60, 60, 14);
    g.fill();
  });
  g.fillStyle = "#1f2937";
  g.font = `600 30px "Segoe UI", sans-serif`;
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.fillText("9:41", W - 36, TASK + 60);
}
function windowCard(g: CanvasRenderingContext2D, x: number, y: number) {
  g.save();
  g.shadowColor = "rgba(0,0,0,.35)";
  g.shadowBlur = 50;
  g.shadowOffsetY = 18;
  g.fillStyle = "#fbfbfd";
  g.beginPath();
  g.roundRect(x, y, 800, 640, 18);
  g.fill();
  g.restore();
  g.fillStyle = "#eef0f4";
  g.beginPath();
  g.roundRect(x, y, 800, 70, [18, 18, 0, 0]);
  g.fill();
  g.fillStyle = "#374151";
  g.font = `600 28px "Segoe UI", sans-serif`;
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText("Lecture notes", x + 30, y + 36);
  g.fillStyle = "#9ca3af";
  for (const [i, dx] of [[0, 700], [1, 742], [2, 784]] as const) g.fillRect(x + dx - 22, y + 34 + (i === 0 ? 0 : -10), 18, i === 0 ? 3 : 18);
  g.fillStyle = "#d6dae1";
  [620, 700, 560, 680, 420, 640, 500].forEach((w, i) => g.fillRect(x + 40, y + 120 + i * 66, w, 18));
}
function pointer(g: CanvasRenderingContext2D, x: number, y: number) {
  g.save();
  g.translate(x, y);
  g.scale(2.2, 2.2);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0, 26);
  g.lineTo(7, 20);
  g.lineTo(12, 31);
  g.lineTo(16, 29);
  g.lineTo(11, 18);
  g.lineTo(20, 18);
  g.closePath();
  g.fillStyle = "#fff";
  g.strokeStyle = "#111";
  g.lineWidth = 1.6;
  g.fill();
  g.stroke();
  g.restore();
}
function desktop(g: CanvasRenderingContext2D, t: number) {
  wallpaper(g);
  const s = 15;
  const wx = 140, wyBase = 560;
  // He lands on the window at 4.6: it dips under him a little.
  const dip = t > 4.6 && t < 5.4 ? Math.sin(seg(t, 4.6, 5.4) * Math.PI) * 14 : 0;
  const wy = wyBase + dip;
  windowCard(g, wx, wy);
  taskbar(g);
  const feet = (y: number) => y - 21 * s; // top of grid for feet at y
  let x = 0, y = 0, p: Partial<Pose> = {}, flip = false, alpha = 1;
  if (t < 3.0) {
    // Stroll in along the taskbar.
    const k = seg(t, 0.4, 3.0);
    x = -24 * s + k * (W / 2 + 4 * s);
    const step = Math.floor(t / 0.16) % 2;
    y = feet(TASK) - (step ? 6 : 0);
    p = { feet: step ? "stepA" : "stepB", eyes: blink(t, [1.6]) ? "closed" : "open" };
    if (t < 0.4) alpha = 0;
  } else if (t < 4.0) {
    // Stops, faces you, happy.
    x = -24 * s + (W / 2 + 4 * s);
    y = feet(TASK);
    const hi = t > 3.3 && t < 3.9;
    p = { eyes: hi ? "happy" : "open", beak: t > 3.35 && t < 3.55 ? "open" : "shut" };
  } else if (t < 4.6) {
    // Hops up onto the window's title bar.
    const k = inOut(seg(t, 4.0, 4.6));
    const x0 = -24 * s + (W / 2 + 4 * s), x1 = wx + 470;
    x = x0 + (x1 - x0) * k;
    y = feet(TASK) + (feet(wyBase) - feet(TASK)) * k - Math.sin(k * Math.PI) * 160;
    p = { wings: Math.floor(t / 0.08) % 2 ? "up" : "down", feet: "tuck", eyes: "happy" };
  } else if (t < 6.9) {
    x = wx + 470;
    y = feet(wy);
    const sees = t > 6.3;
    p = { eyes: sees ? "up" : blink(t, [5.3]) ? "closed" : "open", hx: t > 5.6 ? 1 : 0, hy: sees ? 0 : t > 5.0 && t < 5.6 ? 1 : 0 };
    flip = false;
  } else {
    // Startled, flies off the top.
    const k = seg(t, 6.9, 7.8);
    x = wx + 470 - k * 520;
    y = feet(wyBase) - inQ(k) * 1400 - k * 60;
    p = { wings: Math.floor(t / 0.06) % 2 ? "up" : "down", feet: "tuck", eyes: "open" };
    flip = true;
  }
  if (t < 8) kiwi(g, p, x, y, s, { flip, alpha });
  if (t > 6.3 && t < 6.9) prop(g, PROPS.bang, x + 14 * s, y - 6 * s, s * 0.9);
  // The pointer creeps in, then stops where he was.
  if (t > 5.2) {
    const k = inOut(seg(t, 5.2, 6.8));
    pointer(g, W + 40 - k * 300, H - 300 - k * (H - 300 - (wyBase + 120)));
  }
  // A feather where he took off.
  if (t > 7.0) {
    const f = t - 7.0;
    prop(g, FEATHER, wx + 470 + 140 + Math.sin(f * 3) * 30, wyBase - 60 + f * 90, 10, clamp(2.6 - f));
  }
  const dark = seg(t, 8.0, 8.8) * 0.72;
  if (dark) {
    g.fillStyle = `rgba(4,10,18,${dark})`;
    g.fillRect(0, 0, W, H);
  }
  text(g, "He's almost here.", H / 2, 72, "#ffffff", seg(t, 8.4, 9.1));
}

// ------------------------------------------------------------------ 3. dark
// Black. You only hear him: wings pass by, a chirp. Two eyes open in the dark,
// blink, then the light comes up and there he is. "Kiwiti" in green. "Soon."
const EYES_ONLY: Record<string, string> = Object.fromEntries(Object.keys(PAL).map((k) => [k, ["O", "E"].includes(k) ? PAL[k] : "#000000"]));
function dark(g: CanvasRenderingContext2D, t: number) {
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  const s = 34, x = W / 2 - 12 * s, y = H / 2 - 14 * s - 60;
  const light = seg(t, 6.6, 7.8);
  if (t > 3.8 && light < 1) {
    const open = seg(t, 3.8, 4.3);
    const eyes = t < 4.0 || blink(t, [5.0, 5.25]) ? "closed" : t > 5.8 ? "happy" : "open";
    kiwi(g, { eyes, hx: t > 4.6 && t < 5.0 ? 1 : 0 }, x, y, s, { pal: EYES_ONLY, alpha: open });
  }
  if (light > 0) {
    const r = g.createRadialGradient(W / 2, y + 12 * s, 0, W / 2, y + 12 * s, 900);
    r.addColorStop(0, `rgba(60,110,40,${0.55 * light})`);
    r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, W, H);
    // Only ever down: lifting the head without raised wings opens a gap at the neck.
    const bob = t > 7.8 ? Math.max(0, Math.round(Math.sin((t - 7.8) * 5) * 0.6)) : 0;
    kiwi(g, { eyes: blink(t, [9.2]) ? "closed" : "happy", hy: bob }, x, y, s, { alpha: light });
  }
  g.save();
  g.globalAlpha = seg(t, 8.0, 8.7);
  g.letterSpacing = "4px";
  label(g, "Kiwiti", W / 2, y + 26 * s, 150, "#8fd63a", 800, "center");
  g.globalAlpha = seg(t, 8.8, 9.4) * 0.8;
  g.letterSpacing = "10px";
  label(g, "SOON", W / 2, y + 26 * s + 140, 44, "#ffffff", 600, "center");
  g.restore();
}

// ------------------------------------------------------------------ 4. donate
// How to unlock a look, step by step, for the website and Settings.
const UI = '"Segoe UI", sans-serif';
const INK = "#1e2a1b", PAPER = "#f5efe1", GREEN = "#3f9a36";
const GOLD_PAL = skinPalette("golden");
function label(g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, weight = 600, align: CanvasTextAlign = "left") {
  g.fillStyle = color;
  g.font = `${weight} ${size}px ${UI}`;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillText(s, x, y);
}
function box(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, r = 16, stroke = INK) {
  g.fillStyle = fill;
  g.strokeStyle = stroke;
  g.lineWidth = 4;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
  g.stroke();
}
/** The big step header: a numbered badge and one line. */
function step(g: CanvasRenderingContext2D, n: number, line1: string, line2: string, a: number) {
  g.save();
  g.globalAlpha = clamp(a);
  g.fillStyle = GREEN;
  g.beginPath();
  g.arc(W / 2, 250, 70, 0, Math.PI * 2);
  g.fill();
  label(g, String(n), W / 2, 254, 84, "#fff", 800, "center");
  label(g, line1, W / 2, 400, 56, INK, 700, "center");
  label(g, line2, W / 2, 470, 40, "#4a5446", 500, "center");
  g.restore();
}
function click(g: CanvasRenderingContext2D, x: number, y: number, t: number, at: number) {
  const k = seg(t, at, at + 0.35);
  if (k > 0 && k < 1) {
    g.strokeStyle = `rgba(63,154,54,${1 - k})`;
    g.lineWidth = 6;
    g.beginPath();
    g.arc(x, y, 20 + k * 50, 0, Math.PI * 2);
    g.stroke();
  }
}
const ease = (t: number, a: number, b: number) => inOut(seg(t, a, b));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** Captures of the real Support page (see promo/frames/ui), loaded before drawing. */
const SHOT: Record<string, HTMLImageElement> = {};
export const shotsReady = Promise.all(
  ["0001", "0002"].map((n) => new Promise<void>((ok) => {
    const i = new Image();
    i.onload = () => ok();
    i.onerror = () => ok();
    i.src = `/promo/frames/ui/${n}.png`;
    SHOT[n] = i;
  })),
);
function lines(g: CanvasRenderingContext2D, rows: string[], x: number, y: number, size: number, color: string, weight = 700, gap = 1.25) {
  rows.forEach((r, i) => label(g, r, x, y + i * size * gap, size, color, weight));
}
function badge(g: CanvasRenderingContext2D, n: number, x: number, y: number) {
  g.fillStyle = GREEN;
  g.beginPath();
  g.arc(x + 48, y, 48, 0, Math.PI * 2);
  g.fill();
  label(g, String(n), x + 48, y + 3, 56, "#fff", 800, "center");
}
/** The real app window, scaled, with a soft shadow. */
function appShot(g: CanvasRenderingContext2D, n: string, x: number, y: number, k: number) {
  const i = SHOT[n];
  if (!i?.width) return;
  g.save();
  g.shadowColor = "rgba(0,0,0,.35)";
  g.shadowBlur = 40;
  g.shadowOffsetY = 14;
  g.imageSmoothingQuality = "high";
  g.drawImage(i, x, y, (i.width / 2) * k, (i.height / 2) * k);
  g.restore();
}
function donate(g: CanvasRenderingContext2D, t: number) {
  g.fillStyle = PAPER;
  g.fillRect(0, 0, W, H);
  const eyes = blink(t, [1.6, 7.2, 13.4, 22.5]) ? "closed" : "open";
  const LX = 90; // left column
  const RX = 760, RY = 150, K = 1.17; // the app window on the right (900x640 css px)
  const ui = (cx: number, cy: number) => [RX + cx * K, RY + cy * K] as const;

  // 0-3.4: title
  if (t < 3.6) {
    const a = clamp(seg(t, 0.2, 0.8) * (1 - seg(t, 3.0, 3.5)));
    g.save();
    g.globalAlpha = a;
    kiwi(g, { eyes: t > 1.0 && t < 1.6 ? "happy" : eyes, beak: t > 1.0 && t < 1.25 ? "open" : "shut" }, 1180, 190 + (1 - outBack(seg(t, 0.2, 0.9))) * 100, 24, { pal: GOLD_PAL });
    lines(g, ["Unlock a look", "for Kiwiti"], LX + 40, 400, 104, INK, 800, 1.1);
    label(g, "3 steps, about a minute", LX + 44, 660, 48, "#4a5446", 500);
    label(g, "Kiwiti", LX + 44, 780, 56, GREEN, 800);
    g.restore();
  }

  // 3.4-9.6: step 1, the real Support page
  if (t > 3.4 && t < 9.8) {
    const a = clamp(seg(t, 3.4, 3.9) * (1 - seg(t, 9.3, 9.7)));
    g.save();
    g.globalAlpha = a;
    badge(g, 1, LX, 300);
    lines(g, ["Open Settings,", "then Support"], LX, 440, 64, INK);
    lines(g, ["Press Donate on Ko-fi.", "It copies your Kiwiti ID", "and opens Ko-fi."], LX, 640, 38, "#4a5446", 500, 1.4);
    const scroll = ease(t, 4.3, 5.3);
    // Slide from the top of the page to the Donate button.
    g.save();
    g.beginPath();
    g.rect(RX - 60, RY - 60, 900 * K + 120, 640 * K + 120);
    g.clip();
    appShot(g, scroll < 0.5 ? "0001" : "0002", RX, RY, K);
    g.restore();
    const [bx, by] = ui(450, 365);
    if (scroll > 0.5) {
      const pressed = t > 6.4 && t < 6.6;
      if (pressed) {
        g.fillStyle = "rgba(0,0,0,.18)";
        g.beginPath();
        g.roundRect(bx - 77 * K, by - 20 * K, 154 * K, 40 * K, 10);
        g.fill();
      }
      click(g, bx, by, t, 6.4);
      const pk = ease(t, 5.4, 6.3);
      pointer(g, mix(RX + 860, bx + 20, pk), mix(RY + 720, by + 6, pk));
      const ta = seg(t, 6.7, 7.0);
      if (ta > 0) {
        g.globalAlpha = a * ta;
        box(g, RX + 210, RY + 640 * K - 150, 640, 110, INK, 16);
        label(g, "Kiwiti ID K7Q2-9F4M copied", RX + 530, RY + 640 * K - 112, 32, "#fff", 700, "center");
        label(g, "Ko-fi opens in your browser", RX + 530, RY + 640 * K - 70, 26, "#cfe8c6", 500, "center");
      }
    }
    g.restore();
  }

  // 9.6-17.2: step 2 on Ko-fi
  if (t > 9.6 && t < 17.4) {
    const a = clamp(seg(t, 9.6, 10.1) * (1 - seg(t, 16.9, 17.3)));
    g.save();
    g.globalAlpha = a;
    badge(g, 2, LX, 300);
    lines(g, ["On Ko-fi, type", "the amount"], LX, 440, 64, INK);
    lines(g, ["Paste your ID in the", "message box (Ctrl + V),", "then pay."], LX, 640, 38, "#4a5446", 500, 1.4);
    const x = 840, y = 140, w = 900;
    box(g, x, y, w, 800, "#fff", 22);
    label(g, "Support Kiwiti on Ko-fi", x + 40, y + 60, 38, INK, 700);
    label(g, "Amount", x + 40, y + 140, 28, "#4a5446", 600);
    box(g, x + 40, y + 165, w - 80, 90, "#fafafa", 12, t > 10.6 && t < 12 ? GREEN : "#9aa39a");
    const amt = "$50".slice(0, Math.floor(seg(t, 11.0, 11.6) * 3.99));
    label(g, amt || "$", x + 70, y + 210, 42, amt ? INK : "#b5b5b5", 700);
    label(g, "Golden Kiwiti", x + w - 70, y + 210, 28, "#c98a12", 700, "right");
    label(g, "Message", x + 40, y + 310, 28, "#4a5446", 600);
    box(g, x + 40, y + 335, w - 80, 170, "#fafafa", 12, t > 12.2 && t < 14 ? GREEN : "#9aa39a");
    if (t > 13.0) label(g, "K7Q2-9F4M", x + 70, y + 385, 38, INK, 700);
    else label(g, "Say something nice...", x + 70, y + 385, 30, "#b5b5b5", 500);
    if (t > 12.4 && t < 13.2) {
      box(g, x + w - 330, y + 410, 250, 70, INK, 12);
      label(g, "Ctrl + V", x + w - 205, y + 446, 32, "#fff", 700, "center");
    }
    const pressed = t > 15.0 && t < 15.25;
    box(g, x + 40, y + 560 + (pressed ? 4 : 0), w - 80, 100, "#2b8be0", 16, "#1b5ea0");
    label(g, "Support $50", x + w / 2, y + 610 + (pressed ? 4 : 0), 40, "#fff", 700, "center");
    label(g, "Your card is handled by Ko-fi. Kiwiti never sees it.", x + w / 2, y + 720, 26, "#6b7280", 500, "center");
    click(g, x + w / 2, y + 610, t, 15.0);
    const p1 = ease(t, 10.2, 10.9), p2 = ease(t, 11.9, 12.4), p3 = ease(t, 14.0, 14.9);
    const px = p3 > 0 ? mix(x + 300, x + w / 2, p3) : mix(x + w + 80, x + 300, p1);
    const py = p3 > 0 ? mix(y + 420, y + 620, p3) : p2 > 0 ? mix(y + 220, y + 420, p2) : mix(y + 760, y + 220, p1);
    pointer(g, px, py);
    g.restore();
  }

  // 17.2-23: step 3, unlocked
  if (t > 17.2 && t < 22.8) {
    const a = clamp(seg(t, 17.2, 17.7) * (1 - seg(t, 22.3, 22.75)));
    g.save();
    g.globalAlpha = a;
    badge(g, 3, LX, 300);
    lines(g, ["Your look unlocks", "within a minute"], LX, 440, 64, INK);
    lines(g, ["Your code arrives by email.", "Keep it to restore your", "look on a new computer."], LX, 640, 38, "#4a5446", 500, 1.4);
    const gold = t > 18.4, cx = 1290;
    if (gold) {
      const r = g.createRadialGradient(cx, 380, 20, cx, 380, 380);
      r.addColorStop(0, `rgba(255,211,74,${0.55 + 0.1 * Math.sin(t * 5)})`);
      r.addColorStop(1, "rgba(255,211,74,0)");
      g.fillStyle = r;
      g.fillRect(cx - 420, 0, 840, 800);
    }
    const hop = t > 18.4 && t < 19.0 ? -Math.sin(seg(t, 18.4, 19.0) * Math.PI) * 50 : 0;
    kiwi(g, { eyes: gold ? "happy" : eyes, wings: t > 18.4 && t < 19.0 ? "up" : "down", beak: t > 18.45 && t < 18.7 ? "open" : "shut" }, cx - 12 * 17, 150 + hop, 17, { pal: gold ? GOLD_PAL : PAL });
    if (gold) for (let i = 0; i < 6; i++) {
      const k = (t * 0.7 + i / 6) % 1;
      prop(g, PROPS.spark, cx + Math.cos(i * 1.1) * 300, 560 - k * 420, 8, 1 - k);
    }
    const ma = seg(t, 19.6, 20.1), dy = (1 - ma) * 30;
    g.globalAlpha = a * ma;
    box(g, 900, 690 + dy, 780, 280, "#fff", 18);
    label(g, "From: Kiwiti", 940, 740 + dy, 28, "#6b7280", 600);
    label(g, "Thank you! Your Golden look is on.", 940, 795 + dy, 34, INK, 700);
    label(g, "Your code: KIWI-XXXX-XXXX", 940, 855 + dy, 32, GREEN, 700);
    label(g, "Use it with this email on a new computer.", 940, 910 + dy, 26, "#4a5446", 500);
    g.restore();
  }

  // 23-27: end card
  if (t > 22.9) {
    const a = seg(t, 22.9, 23.5);
    g.save();
    g.globalAlpha = a;
    kiwi(g, { eyes: "happy" }, 1250, 170, 18, { pal: GOLD_PAL });
    lines(g, ["Thank you for", "keeping Kiwiti free."], LX + 40, 330, 76, INK, 800, 1.2);
    label(g, "Silver $10   ·   Golden $50   ·   Diamond $100", LX + 44, 560, 40, INK, 600);
    label(g, "Donations add up. Refunds within 7 days.", LX + 44, 630, 34, "#4a5446", 500);
    label(g, "Subject to the Kiwiti Terms of Use.", LX + 44, 685, 30, "#6b7280", 500);
    g.globalAlpha = seg(t, 23.6, 24.2);
    label(g, "Kiwiti - Your desk buddy", LX + 44, 860, 56, GREEN, 800);
    g.restore();
  }
}

export const SCENES = {
  peek: { len: 9.5, draw: peek },
  desktop: { len: 10.5, draw: desktop },
  dark: { len: 10.5, draw: dark },
  donate: { len: 27, draw: donate, w: 1920, h: 1080 },
  meet: { len: 46, draw: meet, w: 1920, h: 1080 },
  launch: { len: LAUNCH_LEN, draw: (g: CanvasRenderingContext2D, t: number) => launch(g, t), w: 1920, h: 1080 },
  launchv: { len: LAUNCH_LEN, draw: (g: CanvasRenderingContext2D, t: number) => launch(g, t) },
  launchnow: { len: LAUNCH_LEN, draw: (g: CanvasRenderingContext2D, t: number) => launch(g, t, true), w: 1920, h: 1080 },
  launchnowv: { len: LAUNCH_LEN, draw: (g: CanvasRenderingContext2D, t: number) => launch(g, t, true) },
  intro: { len: INTRO_LEN, draw: (g: CanvasRenderingContext2D, t: number) => intro(g, t), w: 1920, h: 1080 },
  introv: { len: INTRO_LEN, draw: (g: CanvasRenderingContext2D, t: number) => intro(g, t) },
  intronow: { len: INTRO_LEN, draw: (g: CanvasRenderingContext2D, t: number) => intro(g, t, true), w: 1920, h: 1080 },
  intronowv: { len: INTRO_LEN, draw: (g: CanvasRenderingContext2D, t: number) => intro(g, t, true) },
} as const;
export type SceneId = keyof typeof SCENES;

// ------------------------------------------------------------------ sound
// The same recipes as src/avatar/sfx.ts, rendered offline to a WAV.
type Ev = { at: number; kind: "chirp" | "trill" | "squeak" | "flap" | "whoosh" | "thud" | "tick" | "scratch"; pan?: number; beats?: number; vol?: number };
const SOUND: Record<SceneId, Ev[]> = {
  meet: MEET_SOUND,
  launch: LAUNCH_SOUND,
  launchv: LAUNCH_SOUND,
  launchnow: LAUNCH_SOUND,
  launchnowv: LAUNCH_SOUND,
  intro: INTRO_SOUND,
  introv: INTRO_SOUND,
  intronow: INTRO_SOUND,
  intronowv: INTRO_SOUND,
  peek: [
    { at: 1.25, kind: "whoosh", vol: 0.5 },
    { at: 3.05, kind: "chirp" },
    { at: 3.7, kind: "whoosh", vol: 0.6 },
    { at: 4.9, kind: "whoosh", vol: 0.5, pan: 0.7 },
    { at: 6.15, kind: "squeak", pan: 0.6 },
    { at: 6.55, kind: "whoosh", vol: 0.6, pan: 0.8 },
  ],
  desktop: [
    { at: 3.35, kind: "trill" },
    { at: 4.0, kind: "flap", beats: 4 },
    { at: 6.3, kind: "squeak" },
    { at: 6.9, kind: "flap", beats: 6, pan: -0.4 },
  ],
  dark: [
    { at: 0.6, kind: "flap", beats: 5, pan: -0.9 },
    { at: 1.4, kind: "flap", beats: 5, pan: 0.9 },
    { at: 2.7, kind: "chirp", pan: 0.2 },
    { at: 5.85, kind: "trill" },
    { at: 8.0, kind: "chirp" },
  ],
  donate: [
    { at: 1.0, kind: "chirp" },
    { at: 6.0, kind: "squeak", vol: 0.6 },
    { at: 13.0, kind: "squeak", vol: 0.5 },
    { at: 15.0, kind: "squeak", vol: 0.6 },
    { at: 18.4, kind: "trill" },
    { at: 18.5, kind: "flap", beats: 3 },
    { at: 19.6, kind: "chirp", vol: 0.6 },
    { at: 23.3, kind: "chirp" },
  ],
};

/** The scene's sound effects as a WAV; `evs` and `len` render any other set (one effect at a time, for an editor). */
export async function sound(id: SceneId, evs: Ev[] = SOUND[id], len = SCENES[id].len): Promise<Blob> {
  const rate = 48000;
  const c = new OfflineAudioContext(2, Math.ceil(len * rate), rate);
  const out = (pan = 0) => {
    const p = c.createStereoPanner();
    p.pan.value = pan;
    p.connect(c.destination);
    return p;
  };
  const tone = (dst: AudioNode, f: number, to: number | undefined, t: number, len: number, peak: number, type: OscillatorType = "triangle") => {
    const o = c.createOscillator();
    const gn = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.linearRampToValueAtTime(peak, t + Math.min(0.02, len / 4));
    gn.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(gn).connect(dst);
    o.start(t);
    o.stop(t + len + 0.02);
  };
  const noise = (dst: AudioNode, t: number, len: number, freq: number, peak: number, q = 1, swell = false) => {
    const n = Math.ceil(rate * len);
    const buf = c.createBuffer(1, n, rate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (swell ? Math.sin((i / n) * Math.PI) : 1 - i / n);
    const src = c.createBufferSource();
    src.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = q;
    const gn = c.createGain();
    gn.gain.value = peak;
    src.connect(bp).connect(gn).connect(dst);
    src.start(t);
  };
  for (const e of evs) {
    const dst = out(e.pan);
    const v = e.vol ?? 1;
    if (e.kind === "chirp") {
      const f = 2800;
      tone(dst, f, f * 1.35, e.at, 0.07, 0.3 * v);
      tone(dst, f * 1.1, f * 0.85, e.at + 0.09, 0.09, 0.25 * v);
    } else if (e.kind === "trill") for (let i = 0; i < 4; i++) tone(dst, 2400 + (i % 2) * 500, undefined, e.at + i * 0.055, 0.05, 0.22 * v);
    else if (e.kind === "squeak") tone(dst, 2200, 3400, e.at, 0.09, 0.3 * v);
    else if (e.kind === "flap") for (let i = 0; i < (e.beats ?? 3); i++) noise(dst, e.at + i * 0.14, 0.08, 900, 0.9 * v, 0.7);
    else if (e.kind === "thud") (tone(dst, 150, 55, e.at, 0.22, 0.6 * v, "sine"), noise(dst, e.at, 0.12, 300, 0.8 * v, 0.8));
    else if (e.kind === "tick") noise(dst, e.at, 0.025, 3200, 0.7 * v, 2);
    else if (e.kind === "scratch") (noise(dst, e.at, 0.12, 2400, 0.9 * v, 1.5), noise(dst, e.at + 0.13, 0.16, 1500, 0.8 * v, 1.5), tone(dst, 900, 250, e.at, 0.28, 0.12 * v, "sawtooth"));
    else noise(dst, e.at, 0.3, 1400, 0.5 * v, 0.6, true);
  }
  const buf = await c.startRendering();
  // 16-bit stereo WAV.
  const n = buf.length, view = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF"), view.setUint32(4, 36 + n * 4, true), str(8, "WAVEfmt "), view.setUint32(16, 16, true), view.setUint16(20, 1, true), view.setUint16(22, 2, true);
  view.setUint32(24, rate, true), view.setUint32(28, rate * 4, true), view.setUint16(32, 4, true), view.setUint16(34, 16, true), str(36, "data"), view.setUint32(40, n * 4, true);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  for (let i = 0; i < n; i++) {
    view.setInt16(44 + i * 4, clamp(L[i], -1, 1) * 32767, true);
    view.setInt16(46 + i * 4, clamp(R[i], -1, 1) * 32767, true);
  }
  return new Blob([view], { type: "audio/wav" });
}

// ------------------------------------------------------------------ export
const RECV = "http://localhost:8797";
const size = (id: SceneId) => {
  const sc = SCENES[id] as { w?: number; h?: number };
  W = sc.w ?? 1080;
  H = sc.h ?? 1920;
};
export async function render(id: SceneId, every = 1, from = 0, upTo = 0) {
  await document.fonts.load(`700 64px ${PX}`);
  await shotsReady;
  await meetReady;
  await introReady;
  size(id);
  const cv = document.querySelector("canvas")!;
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  const n = Math.round(SCENES[id].len * FPS);
  const jobs: Promise<unknown>[] = [];
  for (let i = from; i < (upTo || n); i += every) {
    SCENES[id].draw(g, i / FPS);
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/png"));
    jobs.push(fetch(`${RECV}/${id}/${String(i).padStart(4, "0")}.png`, { method: "POST", body: blob }));
    if (jobs.length > 6) await jobs.shift();
  }
  await Promise.all(jobs);
  if (upTo) return n;
  await fetch(`${RECV}/${id}/sound.wav`, { method: "POST", body: await sound(id) });
  return n;
}
/** Draw one moment, for checking a scene by eye. */
export function still(id: SceneId, t: number) {
  size(id);
  const cv = document.querySelector("canvas")!;
  cv.width = W;
  cv.height = H;
  SCENES[id].draw(cv.getContext("2d")!, t);
}
/** The intro's music stem, posted as promo/frames/intromusic/sound.wav. */
export async function music() {
  await fetch(`${RECV}/intromusic/sound.wav`, { method: "POST", body: await introMusic() });
}
Object.assign(window, { render, still, sound, music });
