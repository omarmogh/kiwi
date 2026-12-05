// Promo teasers, drawn from Kiwi's real sprites one frame at a time so the
// motion is exact. Built by `npm run promo` into promo/web/teasers.js; open
// promo/web/index.html (served) and call render("peek") etc. Frames and the
// sound go to the receiver in scripts/promo/recv.mjs, then ffmpeg joins them.
import { bird, paint, PROPS, restPose, type Pose } from "../../src/avatar/sprite";
import { skinPalette } from "../../src/avatar/skins";

export const W = 1080, H = 1920, FPS = 30;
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
/** Draws a 24 px Kiwi grid scaled by s with its top-left at (x, y), rotated by rot around its centre. */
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
// blink, then the light comes up and there he is. "Kiwi" in green. "Soon."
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
  text(g, "Kiwi", y + 26 * s, 170, "#8fd63a", seg(t, 8.0, 8.7));
  text(g, "Soon.", y + 26 * s + 150, 54, "#ffffff", seg(t, 8.8, 9.4) * 0.8, 500);
}

export const SCENES = {
  peek: { len: 9.5, draw: peek },
  desktop: { len: 10.5, draw: desktop },
  dark: { len: 10.5, draw: dark },
} as const;
export type SceneId = keyof typeof SCENES;

// ------------------------------------------------------------------ sound
// The same recipes as src/avatar/sfx.ts, rendered offline to a WAV.
type Ev = { at: number; kind: "chirp" | "trill" | "squeak" | "flap" | "whoosh"; pan?: number; beats?: number; vol?: number };
const SOUND: Record<SceneId, Ev[]> = {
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
};

export async function sound(id: SceneId): Promise<Blob> {
  const rate = 48000;
  const c = new OfflineAudioContext(2, Math.ceil(SCENES[id].len * rate), rate);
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
  for (const e of SOUND[id]) {
    const dst = out(e.pan);
    const v = e.vol ?? 1;
    if (e.kind === "chirp") {
      const f = 2800;
      tone(dst, f, f * 1.35, e.at, 0.07, 0.3 * v);
      tone(dst, f * 1.1, f * 0.85, e.at + 0.09, 0.09, 0.25 * v);
    } else if (e.kind === "trill") for (let i = 0; i < 4; i++) tone(dst, 2400 + (i % 2) * 500, undefined, e.at + i * 0.055, 0.05, 0.22 * v);
    else if (e.kind === "squeak") tone(dst, 2200, 3400, e.at, 0.09, 0.3 * v);
    else if (e.kind === "flap") for (let i = 0; i < (e.beats ?? 3); i++) noise(dst, e.at + i * 0.14, 0.08, 900, 0.9 * v, 0.7);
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
export async function render(id: SceneId, every = 1) {
  await document.fonts.load(`700 64px ${PX}`);
  const cv = document.querySelector("canvas")!;
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  const n = Math.round(SCENES[id].len * FPS);
  const jobs: Promise<unknown>[] = [];
  for (let i = 0; i < n; i += every) {
    SCENES[id].draw(g, i / FPS);
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/png"));
    jobs.push(fetch(`${RECV}/${id}/${String(i).padStart(4, "0")}.png`, { method: "POST", body: blob }));
    if (jobs.length > 6) await jobs.shift();
  }
  await Promise.all(jobs);
  await fetch(`${RECV}/${id}/sound.wav`, { method: "POST", body: await sound(id) });
  return n;
}
/** Draw one moment, for checking a scene by eye. */
export function still(id: SceneId, t: number) {
  const cv = document.querySelector("canvas")!;
  cv.width = W;
  cv.height = H;
  SCENES[id].draw(cv.getContext("2d")!, t);
}
Object.assign(window, { render, still });
