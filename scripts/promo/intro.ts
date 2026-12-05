// "Introducing Kiwiti": a 40 s launch film, one day on your desk (scripts/promo/STUDY.md).
// Fast cuts on a 120 BPM grid, a moving camera, tilted screens, and his looks in every
// beat: nightcap, glasses and book, straw hat and can, headphones, apple, crown, nightcap.
// Draws onto any canvas size (1920x1080 or 1080x1920): the world is a 1080 square around
// the origin, and the wider side just shows more of it. The music is made here too.
import { HELD_BOOK_AT, PROPS } from "../../src/avatar/sprite";
import { CAN_AT, flowerPalette, flowerRows } from "../../src/avatar/garden";
import { pxUrl } from "../../src/shared/pxicons";
import {
  BX, BY, burst, card, clamp, compose, CREAM, F, FEET, floaters, GREEN, GREY, icon, inOut, INK, kiwi,
  load, MEET_SOUND, mix, out3, PAL, pointer, px, say, seg, shotAt, spring, tick, txt, type Look,
} from "./meet";

export const INTRO_LEN = 40;
export const introReady = Promise.all(["scissors", "star", "pdf", "calendar"].map((id) => load(id, pxUrl(id, 4))));

const DARK = "#111811", NIGHT = "#141c2a", LIME = "#7bd65f";
let CW = 1920, CH = 1080, U = 1, HW = 960, HH = 540, wide = true;
const capY = () => -Math.min(HH - 170, 580);
const rnd = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// ------------------------------------------------------------------ camera
type Cam = { x: number; y: number; z: number; r?: number };
function cam(g: CanvasRenderingContext2D, c: Cam) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.translate(CW / 2, CH / 2);
  g.scale(U * c.z, U * c.z);
  g.rotate(c.r ?? 0);
  g.translate(-c.x, -c.y);
}
const lerpCam = (a: Cam, b: Cam, k: number): Cam => ({ x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), z: Math.exp(mix(Math.log(a.z), Math.log(b.z), k)), r: mix(a.r ?? 0, b.r ?? 0, k) });
function fill(g: CanvasRenderingContext2D, c: string | CanvasGradient) {
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = c;
  g.fillRect(0, 0, CW, CH);
  g.restore();
}
/** Where a point on a tilted plane lands in the world, so he can stand on it upright. */
function onPlane(g: CanvasRenderingContext2D, tilt: () => void, x: number, y: number): [number, number] {
  g.save();
  tilt();
  const p = g.getTransform().transformPoint(new DOMPoint(x, y));
  g.restore();
  const q = g.getTransform().inverse().transformPoint(p);
  return [q.x, q.y];
}

// His eye, in sprite pixels from his feet: the pixels that change when he blinks.
let EYE: [number, number] | null = null;
function eye(): [number, number] {
  if (EYE) return EYE;
  const a = compose({ pose: { eyes: "open" } }).getContext("2d")!.getImageData(0, 0, 64, 64).data.slice();
  const b = compose({ pose: { eyes: "closed" } }).getContext("2d")!.getImageData(0, 0, 64, 64).data;
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) if ((a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 3] !== b[i + 3]) && a[i + 3] && a[i] + a[i + 1] + a[i + 2] < 120) {
    sx += (i / 4) % 64;
    sy += Math.floor(i / 4 / 64);
    n++;
  }
  EYE = n ? [sx / n + 0.5 - 32, sy / n + 0.5 - FEET] : [3, -14];
  return EYE;
}

// ------------------------------------------------------------------ type and effects
/** A word that slams in on its beat (big to size, sharp), holds, and fades at `out`. */
function slam(g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, t: number, at: number, out = 99, color = INK, weight = 900) {
  if (t < at || t > out + 0.18) return;
  const k = out3(seg(t, at, at + 0.16));
  g.save();
  g.translate(x, y);
  const sc = mix(1.6, 1, k) * (1 - 0.05 * spring(t, at + 0.16, 22, 9));
  g.scale(sc, sc);
  g.globalAlpha = k * (1 - seg(t, out, out + 0.18));
  g.font = `${weight} ${size}px ${F}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = color;
  g.fillText(s, 0, 0);
  g.restore();
}
function confetti(g: CanvasRenderingContext2D, t: number, at: number, x: number, y: number, n = 70) {
  const k = t - at;
  if (k < 0 || k > 2.4) return;
  const C = [GREEN, LIME, "#ffd23f", "#ff6b5a", "#3a8fd9", "#fffdf7"];
  g.save();
  g.globalAlpha = 1 - seg(k, 1.6, 2.4);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (rnd(i) - 0.5) * 2.6, v = 800 + rnd(i + 9) * 1100;
    const drag = 1 - Math.exp(-k * 2.2);
    g.save();
    g.translate(x + (Math.cos(a) * v * drag) / 2.2, y + (Math.sin(a) * v * drag) / 2.2 + 420 * k * k);
    g.rotate(k * (4 + rnd(i + 3) * 9));
    g.scale(1, Math.cos(k * (6 + rnd(i + 5) * 8)));
    g.fillStyle = C[i % C.length];
    g.fillRect(-9, -13, 18, 26);
    g.restore();
  }
  g.restore();
}
function rays(g: CanvasRenderingContext2D, t: number, x: number, y: number, a: number, c = "255,226,120") {
  if (a <= 0) return;
  g.save();
  g.translate(x, y);
  g.rotate(t * 0.35);
  g.globalAlpha = a;
  g.fillStyle = `rgba(${c},.32)`;
  for (let i = 0; i < 12; i++) {
    const b = (i / 12) * Math.PI * 2;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, 1800, b, b + Math.PI / 22);
    g.fill();
  }
  g.restore();
}
function shock(g: CanvasRenderingContext2D, t: number, at: number, x: number, y: number, r = 500, c = "255,253,247") {
  const k = seg(t, at, at + 0.45);
  if (k <= 0 || k >= 1) return;
  g.strokeStyle = `rgba(${c},${0.7 * (1 - k)})`;
  g.lineWidth = 18 * (1 - k) + 2;
  g.beginPath();
  g.arc(x, y, 40 + out3(k) * r, 0, Math.PI * 2);
  g.stroke();
}
function stars(g: CanvasRenderingContext2D, t: number) {
  for (let i = 0; i < 46; i++) {
    const x = (rnd(i) - 0.5) * 2 * HW * 1.3, y = (rnd(i + 50) - 0.5) * 2 * HH * 1.3;
    g.fillStyle = `rgba(244,236,220,${0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2 + i))})`;
    const s = 3 + (i % 3) * 2;
    g.fillRect(x, y, s, s);
  }
}
function vignette(g: CanvasRenderingContext2D, a = 0.12) {
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  const v = g.createRadialGradient(CW / 2, CH / 2, Math.min(CW, CH) * 0.45, CW / 2, CH / 2, Math.max(CW, CH) * 0.75);
  v.addColorStop(0, "rgba(40,30,10,0)");
  v.addColorStop(1, `rgba(40,30,10,${a})`);
  g.fillStyle = v;
  g.fillRect(0, 0, CW, CH);
  g.restore();
}
const bob = (t: number, rate = 2) => Math.floor(t * rate) % 2;

// ------------------------------------------------------------------ 1. hook: his eye in the dark (0-2)
function hook(g: CanvasRenderingContext2D, t: number) {
  fill(g, DARK);
  const s = wide ? 16 : 22, fy = HH + (wide ? 110 : 60);
  const [ex, ey] = eye();
  const k = inOut(seg(t, 0.3, 1.85));
  // Pull back so his eye glides from the centre to where it sits in the wide frame.
  const z = Math.exp(mix(Math.log(15), 0, k)), Ex = ex * s, Ey = fy + ey * s;
  cam(g, { x: Ex - (Ex * k) / z, y: Ey - (Ey * k) / z, z, r: 0.25 * (1 - k) });
  const glow = g.createRadialGradient(0, fy - 200, 40, 0, fy - 200, 640);
  glow.addColorStop(0, "rgba(123,214,95,.16)");
  glow.addColorStop(1, "rgba(123,214,95,0)");
  g.fillStyle = glow;
  g.fillRect(-900, fy - 900, 1800, 1400);
  const eyes = t < 0.32 || (t > 1.05 && t < 1.18) ? "closed" : t > 1.55 ? "happy" : "open";
  kiwi(g, { pose: { eyes, hx: t > 1.3 ? 1 : 0 } }, 0, fy - out3(seg(t, 1.3, 1.6)) * 30, s);
}

// ------------------------------------------------------------------ 2. "Your desktop just got a pet." (2-5)
const HATS: Look[] = [{ hat: "phones" }, { specs: true }, { hat: "straw" }, { hat: "night" }, { skin: "diamond" }, {}];
function words(g: CanvasRenderingContext2D, t: number) {
  fill(g, CREAM);
  const beat = Math.floor((t - 2) / 0.5);
  const r = [-0.05, 0.04, -0.03, 0.03, -0.04, 0.02][beat] ?? 0;
  cam(g, { x: 0, y: 0, z: 1 + 0.05 * Math.exp(-((t - 2) % 0.5) * 8), r });
  slam(g, "Your", 0, 0, 300, t, 2.0, 2.45);
  slam(g, "desktop", 0, 0, 300, t, 2.5, 2.95);
  if (t >= 3.0) {
    const i = Math.min(HATS.length - 1, Math.floor((t - 3) / 0.25));
    const at = 3 + i * 0.25;
    const pop = spring(t, at, 24, 9);
    const end = t >= 4.5;
    const s = 20, fy = wide ? 450 : 520;
    const look: Look = { ...HATS[i], pose: { eyes: end ? "happy" : i % 2 ? "happy" : "open", wings: end ? (bob(t, 6) ? "up" : "down") : "fold", hx: i % 2 ? 1 : 0, beak: end ? "open" : "shut" } };
    const inK = out3(seg(t, 3, 3.18));
    kiwi(g, look, 0, fy + (1 - inK) * 500 - Math.abs(pop) * 26, s, { sx: 1 + pop * 0.08, sy: 1 - pop * 0.08, shadow: 1 });
    if (i < HATS.length - 1) burst(g, t, at, 0, fy - 12 * s, 6, 6, 260);
    if (end) floaters(g, t, "heart", -40, fy - 420, 8, [4.5, 4.7, 4.85], 120);
  }
  slam(g, "just got", 0, wide ? -250 : -330, 190, t, 4.0, 4.45);
  slam(g, "a pet.", 0, wide ? -250 : -330, 230, t, 4.5, 4.95, GREEN);
}

// ------------------------------------------------------------------ 3. morning on the desktop (5-8)
const DW = 1600, DH = 1000, TASKBAR = DH / 2 - 70;
function desktop(g: CanvasRenderingContext2D) {
  g.save();
  g.shadowColor = "rgba(40,30,10,.25)";
  g.shadowBlur = 60;
  g.shadowOffsetY = 30;
  g.fillStyle = "#9fd1bb";
  g.beginPath();
  g.roundRect(-DW / 2, -DH / 2, DW, DH, 28);
  g.fill();
  g.restore();
  g.save();
  g.beginPath();
  g.roundRect(-DW / 2, -DH / 2, DW, DH, 28);
  g.clip();
  const gr = g.createLinearGradient(0, -DH / 2, 0, DH / 2);
  gr.addColorStop(0, "#ffe8c8");
  gr.addColorStop(0.55, "#d9efe0");
  gr.addColorStop(1, "#a8d6c1");
  g.fillStyle = gr;
  g.fillRect(-DW / 2, -DH / 2, DW, DH);
  g.fillStyle = "rgba(255,214,120,.9)";
  g.beginPath();
  g.arc(430, -180, 120, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "rgba(63,154,54,.28)";
  g.beginPath();
  g.ellipse(-380, 470, 900, 280, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "rgba(63,154,54,.42)";
  g.beginPath();
  g.ellipse(480, 520, 820, 250, 0, 0, Math.PI * 2);
  g.fill();
  // Two windows: notes and today's tasks.
  card(g, -700, -410, 640, 420, 16);
  g.fillStyle = "#efe9dc";
  g.fillRect(-700, -410, 640, 54);
  txt(g, "Notes", -670, -383, 26, INK, 700);
  for (let i = 0; i < 6; i++) {
    g.fillStyle = i ? "rgba(108,117,104,.28)" : "rgba(31,42,29,.7)";
    g.fillRect(-660, -320 + i * 48, i ? 520 - (i * 67) % 200 : 300, 16);
  }
  card(g, -10, -360, 440, 300, 16);
  txt(g, "Today", 20, -320, 28, INK, 700);
  ["Essay draft", "Read ch. 4", "Water plants"].forEach((s, i) => {
    g.strokeStyle = GREEN;
    g.lineWidth = 4;
    g.strokeRect(22, -268 + i * 66, 30, 30);
    txt(g, s, 72, -253 + i * 66, 28, INK, 600);
  });
  g.fillStyle = "rgba(250,248,243,.95)";
  g.fillRect(-DW / 2, TASKBAR, DW, 70);
  ["search", "focus", "timer", "tasks", "countdown", "vault", "notes"].forEach((id, i) => icon(g, id, (i - 3) * 74, TASKBAR + 35, 44));
  txt(g, "7:30 AM", DW / 2 - 70, TASKBAR + 35, 24, INK, 600, "right");
  g.restore();
}
function morning(g: CanvasRenderingContext2D, t: number) {
  fill(g, "#e9dfc9");
  const tilt = () => {
    g.rotate(-0.1);
    g.transform(1, 0, -0.42, 0.7, 0, 0);
  };
  const [bx, by] = (() => {
    cam(g, { x: 0, y: 0, z: 1 });
    return onPlane(g, tilt, 470, TASKBAR);
  })();
  const s = 10;
  const [ex, ey] = eye();
  const far: Cam = { x: -420, y: -160, z: 0.62, r: 0.12 }, near: Cam = { x: bx - 40, y: by - 140, z: 1.55, r: -0.02 };
  let c = lerpCam(far, near, inOut(seg(t, 5.0, 6.1)));
  c.x += (t - 6) * 12;
  if (t > 7.35) c = lerpCam(c, { x: bx + ex * s, y: by + ey * s, z: 34, r: 0.2 }, inOut(seg(t, 7.35, 8.0)) ** 1.6);
  cam(g, c);
  g.save();
  tilt();
  desktop(g);
  g.restore();
  // Asleep under his nightcap; the cap flies off, a big stretch, "Morning!"
  const asleep = t < 5.8, stretch = t >= 5.8 && t < 6.3;
  const sq = spring(t, 6.3, 18, 7);
  const look: Look = asleep
    ? { hat: "night", pose: { eyes: "closed", fluff: true, hy: 1 } }
    : stretch
      ? { pose: { eyes: "closed", wings: "up", beak: "open" } }
      : { pose: { eyes: t > 7.1 ? "open" : "happy", wings: t < 6.9 ? (bob(t, 6) ? "up" : "down") : "fold", beak: t < 6.9 ? "open" : "shut", hx: 1 } };
  kiwi(g, look, bx, by, s, { sy: stretch ? 1 + 0.12 * Math.sin(seg(t, 5.8, 6.3) * Math.PI) : 1 - sq * 0.08, sx: 1 + sq * 0.08, shadow: 1 });
  if (asleep) floaters(g, t, "z", bx + 70, by - 220, 5, [4.5, 4.9, 5.3, 5.7], 20);
  if (t >= 5.8 && t < 6.8) {
    const k = seg(t, 5.8, 6.8);
    g.save();
    g.translate(bx + 30 + k * 360, by - 210 - Math.sin(k * Math.PI) * 320 + k * 200);
    g.rotate(k * 7);
    g.globalAlpha = 1 - k * k;
    px(g, PROPS.cap, -3.5 * s, -2.5 * s, s);
    g.restore();
  }
  say(g, "Morning!", wide ? bx + 90 : bx - 200, wide ? by - 260 : by - 330, seg(t, 6.3, 6.45) - seg(t, 7.1, 7.3), 64);
}

// ------------------------------------------------------------------ 4. focus: eye to timer, garden grows, the drop (8-15)
const TX = -290, TY = 10, BIRD_X = 190, POT_X = 380, GROUND = 330;
const RING: [number, number] = [TX, TY - 20];
function timerCard(g: CanvasRenderingContext2D, t: number) {
  const done = t >= 13.5;
  const sec = done ? 0 : Math.max(0, Math.ceil(13 - t));
  g.save();
  g.translate(TX, TY);
  g.rotate(0.06);
  g.transform(1, -0.08, 0, 1, 0, 0);
  card(g, -240, -280, 480, 560, 36);
  txt(g, "Focus", 0, -238, 32, GREY, 700, "center");
  g.lineWidth = 28;
  g.lineCap = "round";
  g.strokeStyle = "#ece3d1";
  g.beginPath();
  g.arc(0, -20, 160, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = done ? GREEN : "#ff6b5a";
  g.beginPath();
  g.arc(0, -20, 160, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (done ? 1 : 0.86 + 0.14 * seg(t, 8, 13)));
  g.stroke();
  const pulse = 1 + 0.06 * Math.exp(-((t - 8) % 1) * 6);
  g.save();
  g.translate(0, -20);
  g.scale(pulse, pulse);
  txt(g, `00:0${sec}`, 0, 4, 92, done ? GREEN : INK, 800, "center");
  g.restore();
  txt(g, done ? "Done!" : "Round 4 of 4", 0, 222, 30, done ? GREEN : GREY, 700, "center");
  g.restore();
}
function focus(g: CanvasRenderingContext2D, t0: number) {
  const t = t0 >= 13 && t0 < 13.5 ? 13 : t0; // the freeze before the drop
  fill(g, CREAM);
  const drop = t0 >= 13.5;
  const s = 13;
  // Four angles, cut on the beat, then a push in, the freeze and the drop.
  let c: Cam;
  if (t0 < 9) c = lerpCam({ x: RING[0], y: RING[1], z: 7, r: 0.35 }, { x: -90, y: 40, z: 1.05, r: 0.04 }, inOut(seg(t0, 8.0, 8.7)));
  else if (t0 < 10) c = { x: BIRD_X + 10 - (t0 - 9) * 30, y: GROUND - 200, z: 1.7 + (t0 - 9) * 0.12, r: -0.06 };
  else if (t0 < 11.5) c = { x: (BIRD_X + POT_X) / 2 + 40 - (t0 - 10) * 50, y: GROUND - 160, z: 1.35, r: 0.07 };
  else if (t0 < 13.5) c = { x: -10, y: 100, z: 0.92 + seg(t0, 11.5, 13) * 0.3 + seg(t0, 13, 13.5) * 0.12, r: -0.03 + Math.sin(t0 * 9) * 0.006 * seg(t0, 12, 13) };
  else c = { x: 30, y: 20, z: 1.0 + 0.12 * spring(t0, 13.5, 16, 5), r: 0 };
  cam(g, c);
  const fr = flowerRows("sunflower", drop ? 5 : t < 10.5 ? 0 : Math.min(4, 1 + Math.floor((t - 10.5) / 0.5)));
  const fs = 12, fw = fr[0].length * fs, fh = fr.length * fs;
  if (drop) rays(g, t0, POT_X + fw / 2, GROUND - fh + 60, out3(seg(t0, 13.5, 13.8)));
  timerCard(g, t);
  // Glasses and a book; at 10.5 the straw hat and the watering can.
  const garden = t >= 10.5;
  const page = Math.floor(t * 2) % 2;
  let look: Look;
  let hop = 0;
  if (drop) {
    look = { hat: "straw", pose: { eyes: "happy", beak: "open", wings: bob(t0, 8) ? "up" : "down", feet: "tuck" } };
    hop = Math.abs(Math.sin((t0 - 13.5) * Math.PI * 2.5)) * 70 * (1 - seg(t0, 14.4, 15));
  } else if (garden) look = { hat: "straw", can: true, pose: { eyes: t > 12.5 ? "open" : "down", hx: 1, hy: t < 12.8 ? 1 : 0, fluff: t > 12.6 } };
  else look = { specs: true, pose: { eyes: "down", hy: 1, hx: 1 }, held: { rows: page ? PROPS.book2 : PROPS.book, x: HELD_BOOK_AT.x, y: HELD_BOOK_AT.y } };
  const swap = spring(t, 10.5, 22, 8);
  kiwi(g, look, BIRD_X, GROUND - hop, s, { shadow: 1, sx: 1 + swap * 0.1, sy: 1 - swap * 0.1 });
  if (garden && !drop) {
    burst(g, t, 10.5, BIRD_X, GROUND - 14 * s, 5, 6, 180);
    // Water drips in a pixel arc from the spout into the pot.
    const sx = BIRD_X + (BX + CAN_AT.x + 10 - 32) * s, sy = GROUND - (FEET - BY - CAN_AT.y - 3) * s;
    const tx = POT_X + fw / 2, ty = GROUND - 8 * fs;
    g.fillStyle = "#7fd3ff";
    for (let i = 0; i < 8; i++) {
      const u = (t * 1.6 + i / 8) % 1;
      g.fillRect(Math.round(mix(sx, tx, u) / 6) * 6, Math.round((mix(sy, ty, u) - Math.sin(u * Math.PI) * 50) / 6) * 6, 10, 10);
    }
  }
  const grow = t >= 10.5 ? spring(t, 10.5 + Math.floor((t - 10.5) / 0.5) * 0.5, 22, 8) : 0;
  const bloom = spring(t0, 13.5, 14, 4);
  const shiver = t > 12.5 && !drop ? Math.sin(t * 60) * 0.02 : 0;
  g.save();
  g.translate(POT_X + fw / 2, GROUND);
  g.rotate(shiver);
  g.scale(1 + grow * 0.08 + bloom * 0.25, 1 - grow * 0.06 + bloom * 0.2);
  px(g, fr, -fw / 2, -fh, fs, flowerPalette("sunflower"));
  g.restore();
  if (drop) {
    confetti(g, t0, 13.5, POT_X + fw / 2, GROUND - fh, 80);
    shock(g, t0, 13.5, POT_X + fw / 2, GROUND - fh + 60, 700, "255,210,63");
  }
  // Captions on the beat.
  if (t0 >= 10.5 && t0 < 13) slam(g, "Focus", c.x, c.y + capY() / c.z, 150 / c.z, t0, 10.5, 11.45);
  if (t0 >= 11.5 && t0 < 13) slam(g, "grows his garden.", c.x, c.y + capY() / c.z, 120 / c.z, t0, 11.5, 12.95, GREEN);
  if (drop) slam(g, "Done!", c.x, c.y + capY() / c.z, 220, t0, 13.5, 14.85, GREEN);
  if (t0 >= 13 && t0 < 13.5) {
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "rgba(25,30,22,.28)";
    g.fillRect(0, 0, CW, CH);
    g.restore();
  }
}

// ------------------------------------------------------------------ 5. the rapid run (15-20)
const ROWS: [string, string, string][] = [["focus", "Pomodoro", "Start a focus round"], ["timer", "Timer", "Count down"], ["notes", "Notes", "Quick note"]];
function run(g: CanvasRenderingContext2D, t: number) {
  const i = Math.floor(t - 15);
  const k = t - 15 - i;
  fill(g, ["#f4ecdc", "#e8f0e2", "#f6e6d6", "#e6edf3", "#f7e3e6"][i] ?? CREAM);
  const r = [-0.08, 0.06, 0.09, -0.07, -0.04][i] ?? 0;
  const c: Cam = { x: 0, y: 40, z: [1.05, 1.0, 1.1, 1.0, 1.25][i] + k * 0.08, r: r - k * r * 0.4 };
  cam(g, c);
  const cap = ["One click.", "Find it.", "Due soon!", "Keep it.", "Pet him."][i];
  if (i === 0) {
    // Favourites spring out around him.
    const s = 15, fy = 330;
    kiwi(g, { pose: { eyes: "happy", wings: k > 0.08 && k < 0.5 ? "up" : "fold", beak: k < 0.4 ? "open" : "shut" } }, 0, fy, s, { shadow: 1 });
    ["focus", "timer", "tasks", "countdown", "vault"].forEach((id, j) => {
      const at = 15.08 + j * 0.06;
      const p = out3(seg(t, at, at + 0.3)), pop = spring(t, at + 0.3, 20, 8);
      const a = Math.PI * (1.15 + j * 0.175), R = 380 * p;
      const x = Math.cos(a) * R, y = fy - 160 + Math.sin(a) * R;
      g.save();
      g.globalAlpha = p;
      g.translate(x, y);
      g.scale(1 + pop * 0.1, 1 + pop * 0.1);
      card(g, -64, -64, 128, 128, 30);
      icon(g, id, 0, 0, 76);
      g.restore();
    });
  } else if (i === 1) {
    // Spotlight: "pomo", and he peeks over the bar.
    const s = 12, typed = "pomo".slice(0, Math.max(0, Math.floor((t - 16.08) / 0.12) + 1));
    g.save();
    g.rotate(-0.04);
    card(g, -460, -130, 920, 130, 65);
    kiwi(g, { pose: { eyes: k > 0.62 ? "happy" : "down", hx: -1, hy: k > 0.62 ? 0 : 1 } }, 400, -128, 10);
    icon(g, "search", -385, -65, 56);
    txt(g, typed, -330, -63, 64, INK, 600);
    g.font = `600 64px ${F}`;
    if (Math.floor(t * 4) % 2) {
      g.fillStyle = GREEN;
      g.fillRect(-326 + g.measureText(typed).width, -100, 5, 70);
    }
    const ra = out3(seg(t, 16.55, 16.75));
    if (ra > 0) {
      g.globalAlpha = ra;
      card(g, -460, 30 - (1 - ra) * 30, 920, 300, 34);
      ROWS.forEach(([id, a, b], j) => {
        const y = 100 + j * 90 - (1 - ra) * 30;
        if (!j) {
          g.fillStyle = "rgba(63,154,54,.14)";
          g.beginPath();
          g.roundRect(-440, y - 40, 880, 80, 22);
          g.fill();
        }
        icon(g, id, -380, y, 50);
        txt(g, a, -330, y - 2, 38, INK, 700);
        txt(g, b, 40, y - 2, 30, GREY, 500);
      });
    }
    g.restore();
  } else if (i === 2) {
    // A deadline ticks from 3 days to 2, and he jumps.
    const flip = 17.45, after = t >= flip;
    g.save();
    g.rotate(0.03);
    card(g, -420, -250, 560, 440, 34);
    icon(g, "countdown", -350, -180, 56);
    txt(g, "Essay due", -300, -180, 40, INK, 700);
    const fk = seg(t, flip - 0.08, flip + 0.08);
    g.save();
    g.translate(-140, 0);
    g.scale(1, Math.abs(Math.cos(fk * Math.PI)) || 0.02);
    txt(g, after ? "2" : "3", 0, 0, 220, after ? "#e0483a" : INK, 900, "center");
    g.restore();
    txt(g, "days left", -140, 130, 40, GREY, 600, "center");
    g.restore();
    const s = 13, jump = after ? Math.sin(seg(t, flip, flip + 0.35) * Math.PI) * 120 : 0;
    kiwi(g, { pose: { eyes: after ? "open" : "up", fluff: after, wings: after && t < flip + 0.4 ? "up" : "fold", beak: after ? "open" : "shut" } }, 330, 330 - jump, s, { shadow: 1 });
    if (after) px(g, PROPS.bang, 330 + 60, 330 - jump - 25 * s, s * 1.3, PAL, 1 - seg(t, 17.9, 18));
  } else if (i === 3) {
    // A snip flies into the Vault.
    const cut = 18.35, fly = seg(t, cut, 18.7);
    const vx = 340, vy = 120;
    if (fly < 1) {
      g.save();
      const sx = mix(-200, vx, inOut(fly)), sy = mix(-40, vy, inOut(fly)) - Math.sin(fly * Math.PI) * 220;
      g.translate(sx, sy);
      g.rotate(fly * 0.6);
      g.scale(1 - fly * 0.8, 1 - fly * 0.8);
      card(g, -240, -170, 480, 340, 14, "#fff");
      const fr = flowerRows("sunflower", 5, false);
      px(g, fr, -fr[0].length * 5, -fr.length * 5 - 10, 10, flowerPalette("sunflower"));
      if (t < cut) {
        g.setLineDash([16, 12]);
        g.lineDashOffset = -t * 120;
        g.strokeStyle = GREEN;
        g.lineWidth = 5;
        const d = out3(seg(t, 18.0, 18.3));
        g.strokeRect(-250, -180, 500 * d, 360 * d);
        g.setLineDash([]);
        icon(g, "scissors", -250 + 500 * d, -180 + 360 * d, 54);
      }
      g.restore();
    }
    const vp = spring(t, 18.7, 20, 7);
    g.save();
    g.translate(vx, vy);
    g.scale(1 + vp * 0.15, 1 - vp * 0.1);
    card(g, -80, -80, 160, 160, 36);
    icon(g, "vault", 0, 0, 100);
    g.restore();
    kiwi(g, { pose: { eyes: t < cut ? "down" : t < 18.7 ? "up" : "happy", hx: -1, wings: t > 18.7 ? "up" : "fold" } }, vx + 10, 420, 11, { shadow: 1 });
  } else {
    // Petting: a hand rubs his head, hearts float up.
    const s = 18, fy = 420;
    const rub = Math.sin((t - 19) * 13);
    kiwi(g, { pose: { eyes: "happy", hx: rub > 0 ? 1 : 0, fluff: true } }, 0, fy, s, { shadow: 1, sy: 1 - Math.abs(rub) * 0.03 });
    g.save();
    g.translate(20 + rub * 70, fy - 19 * s);
    g.scale(1.8, 1.8);
    pointer(g, 0, 0, 1);
    g.restore();
    floaters(g, t, "heart", 60, fy - 420, 9, [19.1, 19.35, 19.6], 120);
  }
  slam(g, cap, c.x, c.y + capY() / c.z, 130, t, 15 + i + 0.04, 15 + i + 0.92, i === 2 ? "#e0483a" : INK);
}

// ------------------------------------------------------------------ 6 + 7. the crash gag (20-25), evening (25-30): the promo's own shots, new angles
function crash(g: CanvasRenderingContext2D, t: number) {
  fill(g, CREAM);
  const punch = spring(t, 22.52, 20, 6);
  const K: [number, number, number, number][] = [[20, 1000, 760, 1.7], [21.0, 1000, 700, 1.5], [22.2, 1110, 520, 1.25], [22.5, 1124, 760, 1.8], [23.6, 1124, 760, 1.7], [24.3, wide ? 1250 : 1290, 700, 1.35], [25, wide ? 1260 : 1300, 700, 1.3]];
  let j = 0;
  while (j + 2 < K.length && t >= K[j + 1][0]) j++;
  const [a, x0, y0, z0] = K[j], [b, x1, y1, z1] = K[j + 1];
  const e = inOut(seg(t, a, b));
  cam(g, { x: mix(x0, x1, e), y: mix(y0, y1, e), z: Math.exp(mix(Math.log(z0), Math.log(z1), e)) * (wide ? 1 : 0.85) + punch * 0.08, r: 0.03 - (t - 20) * 0.012 });
  shotAt(g, "crash", 7.1 + (t - 20));
}
const EVE: [number, number, number, number, number][] = [
  // [from, x, y, z, r]
  [25.0, 960, 700, 1.3, -0.05],
  [26.05, 1060, 690, 1.0, 0.04],
  [27.1, 980, 740, 1.55, -0.02],
  [28.3, 1080, 700, 1.15, 0.03],
];
function evening(g: CanvasRenderingContext2D, t: number) {
  fill(g, CREAM);
  let j = 0;
  while (j + 1 < EVE.length && t >= EVE[j + 1][0]) j++;
  const [a, x, y, z, r] = EVE[j];
  cam(g, { x: (wide ? x : 1010 + (x - 960) * 0.4) + (t - a) * 20, y, z: (z + (t - a) * 0.04 + spring(t, a, 18, 7) * 0.04) * (wide ? 1 : 0.72), r });
  shotAt(g, "life", 30.9 + (t - 25));
  // Evening light over it all.
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "multiply";
  const gr = g.createLinearGradient(0, 0, 0, CH);
  gr.addColorStop(0, "#ffb98c");
  gr.addColorStop(1, "#ffd9b0");
  g.globalAlpha = 0.45;
  g.fillStyle = gr;
  g.fillRect(0, 0, CW, CH);
  g.restore();
  cam(g, { x: 0, y: 0, z: 1 });
  slam(g, "Music.", 0, capY(), 130, t, 25.04, 25.95);
  slam(g, "Snacks.", 0, capY(), 130, t, 27.14, 28.2);
}

// ------------------------------------------------------------------ 8. looks, lineup, merge (30-35)
const SKINS: [string, Look, string][] = [
  ["Green", { hat: "straw" }, GREEN],
  ["Silver", { skin: "silver", specs: true }, "#8a8f96"],
  ["Golden", { skin: "golden", hat: "phones" }, "#c98a12"],
  ["Diamond", { skin: "diamond" }, "#3a8fd9"],
];
function chip(g: CanvasRenderingContext2D, s: string, color: string, x: number, y: number, a: number, size = 40) {
  if (a <= 0) return;
  g.save();
  g.font = `700 ${size}px ${F}`;
  const w = g.measureText(s).width + size * 1.6;
  g.globalAlpha = a;
  g.translate(x, y + (1 - a) * 14);
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(-w / 2, -size * 0.9, w, size * 1.8, size * 0.9);
  g.fill();
  txt(g, s, 0, 2, size, "#fff", 700, "center");
  g.restore();
}
function looks(g: CanvasRenderingContext2D, t: number) {
  const bg = g.createRadialGradient(CW / 2, CH * 0.55, 50, CW / 2, CH * 0.55, Math.max(CW, CH) * 0.7);
  bg.addColorStop(0, "#2a3550");
  bg.addColorStop(1, NIGHT);
  fill(g, bg);
  if (t < 33) {
    const i = Math.min(2, Math.floor(t - 30));
    const at = 30 + i;
    const [name, look, color] = SKINS[i + 1];
    const k = t - at;
    cam(g, { x: [-30, 40, 0][i] + k * [40, -40, 0][i], y: -10, z: [1.35, 1.2, 1.5][i] + k * 0.1, r: [-0.1, 0.08, 0][i] * (1 - k * 0.3) });
    stars(g, t);
    const pop = spring(t, at, 20, 8), s = 15;
    kiwi(g, { ...look, perch: true, pose: { eyes: k < 0.3 ? "happy" : "open", hx: i % 2, wings: k < 0.25 ? "up" : "fold" } }, 0, 200, s, { sx: 1 + pop * 0.12, sy: 1 - pop * 0.1 });
    burst(g, t, at, 0, 200 - 14 * s, 6, 8, 260);
    // A light sweep across him.
    g.save();
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = 0.16 * Math.sin(seg(k, 0.1, 0.7) * Math.PI);
    g.fillStyle = "#fff";
    g.translate(mix(-700, 700, seg(k, 0.1, 0.7)), 0);
    g.rotate(0.35);
    g.fillRect(-60, -900, 120, 1800);
    g.restore();
    chip(g, name, color, 0, 310, out3(seg(t, at + 0.05, at + 0.3)));
    slam(g, name + ".", 0, -330, 150, t, at + 0.02, at + 0.9, "#f4ecdc");
    return;
  }
  // The lineup, each in his own look; then they become one.
  const m = inOut(seg(t, 34.0, 34.45));
  cam(g, { x: 0, y: -20, z: 1 + (t - 33) * 0.05 + m * 0.15, r: 0 });
  stars(g, t);
  const s = wide ? 13 : 9, gap = wide ? 310 : 225;
  SKINS.forEach(([name, look, color], j) => {
    const at = 33 + j * 0.08;
    const x = mix((j - 1.5) * gap, 0, m);
    const p = out3(seg(t, at, at + 0.2)), pop = spring(t, at + 0.2, 20, 8);
    const alpha = j ? 1 - seg(t, 34.15, 34.45) : 1;
    const l: Look = j && m > 0 ? look : !j && t > 34.45 ? {} : look;
    const blink = t > 34.75 && t < 34.88;
    kiwi(g, { ...l, pose: { eyes: blink ? "closed" : t > 34.5 ? "open" : "happy", hx: t > 34.5 ? 0 : j % 2, wings: t < 33.6 ? (bob(t + j * 0.25, 4) ? "up" : "down") : "fold" } }, x, 200 + (1 - p) * 300, s, { alpha: alpha * p, sx: 1 + pop * 0.1, sy: 1 - pop * 0.1 });
    chip(g, name, color, x, 300, p * (1 - seg(t, 33.9, 34.05)), 30);
  });
  shock(g, t, 34.42, 0, 200 - 10 * s, 420, "123,214,95");
  slam(g, "Pick yours.", 0, capY(), 130, t, 33.1, 33.95, "#f4ecdc");
}

// ------------------------------------------------------------------ 9. the end card (35-40)
function end(g: CanvasRenderingContext2D, t: number, now: boolean) {
  const bg = g.createRadialGradient(CW / 2, CH * 0.45, 50, CW / 2, CH * 0.45, Math.max(CW, CH) * 0.7);
  bg.addColorStop(0, "#22301f");
  bg.addColorStop(1, DARK);
  fill(g, bg);
  const hit = spring(t, 35, 20, 6);
  cam(g, { x: 0, y: 20, z: 1 + (t - 35) * 0.016 + hit * 0.04, r: 0 });
  stars(g, t);
  const wy = 60;
  slam(g, "Kiwiti", 0, wy, 250, t, 35.0, 99, "#f4ecdc", 900);
  shock(g, t, 35.0, 0, wy, 800, "123,214,95");
  // He drops onto the wordmark and lands with a squash.
  const s = 10, top = wy - 92;
  const fall = seg(t, 35.25, 35.5);
  const sq = spring(t, 35.5, 20, 6);
  if (t >= 35.25) {
    const asleep = t > 37.75;
    const look: Look = asleep
      ? { hat: "night", pose: { eyes: "closed", fluff: true, hy: 1 } }
      : { pose: { eyes: t < 35.5 ? "open" : t < 36.0 ? "happy" : t > 37.2 ? "closed" : "open", wings: t < 35.5 ? "up" : "fold", feet: t < 35.5 ? "tuck" : "stand", beak: t > 35.5 && t < 35.9 ? "open" : "shut", hy: t > 37.2 ? 1 : 0 } };
    kiwi(g, look, 120, mix(-900, top, fall * fall), s, { sx: 1 + sq * 0.18, sy: 1 - sq * 0.18 });
    // The nightcap floats down onto him.
    if (t > 37.2 && t < 37.75) {
      const k = out3(seg(t, 37.2, 37.75));
      px(g, PROPS.cap, 120 - 3 * s + Math.sin(k * 6) * 30 * (1 - k), mix(top - 600, top - 22 * s, k), s);
    }
    floaters(g, t, "z", 220, top - 220, 6, [38.0, 38.45, 38.9, 39.35], 20);
  }
  slam(g, "Say hi to your new desk buddy.", 0, wy + 170, wide ? 60 : 52, t, 36.0, 99, "#f4ecdc", 700);
  const pa = out3(seg(t, 36.5, 36.7));
  chip(g, now ? "Free for Windows · Out now" : "Free for Windows · Coming soon", GREEN, 0, wy + 290, pa, 36);
  g.save();
  g.globalAlpha = out3(seg(t, 36.8, 37.1));
  txt(g, "omarmogh.github.io/kiwi", 0, wy + 390, 32, "rgba(244,236,220,.7)", 600, "center");
  g.restore();
}

// ------------------------------------------------------------------ the cut
type Shot = [number, (g: CanvasRenderingContext2D, t: number, now: boolean) => void, number]; // start, draw, whip direction
const SHOTS: Shot[] = [
  [0, hook, 0],
  [2, words, 0],
  [5, morning, 1],
  [8, focus, 0],
  [15, run, -1], [16, run, 1], [17, run, -1], [18, run, 1], [19, run, -1],
  [20, crash, 1],
  [25, evening, -1], [26.05, evening, 1], [27.1, evening, -1], [28.3, evening, 1],
  [30, looks, 1], [31, looks, -1], [32, looks, 1], [33, looks, 0],
  [35, end, 0],
];
export function intro(g: CanvasRenderingContext2D, t: number, now = false) {
  CW = g.canvas.width;
  CH = g.canvas.height;
  U = Math.min(CW, CH) / 1080;
  HW = CW / 2 / U;
  HH = CH / 2 / U;
  wide = CW > CH;
  tick(t);
  let i = 0;
  while (i + 1 < SHOTS.length && t >= SHOTS[i + 1][0]) i++;
  const [a, draw, dir] = SHOTS[i];
  g.save();
  const k = dir ? out3(seg(t, a, a + 0.14)) : 1;
  if (k < 1) {
    // A whip pan in: the frame slides in with a motion blur.
    g.filter = `blur(${(1 - k) * 16}px)`;
    g.translate(dir * (1 - k) * CW * 0.35, 0);
  }
  draw(g, t, now);
  g.restore();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.filter = "none";
  vignette(g, t < 2 || t >= 30 ? 0.3 : 0.1);
}

// ------------------------------------------------------------------ sound effects (with the music: introMusic)
type Ev = (typeof MEET_SOUND)[number];
const from = (a: number, b: number, shift: number): Ev[] => MEET_SOUND.filter((e) => e.at >= a && e.at < b).map((e) => ({ ...e, at: e.at + shift }));
export const INTRO_SOUND: Ev[] = [
  { at: 0.34, kind: "tick", vol: 0.4 },
  { at: 1.6, kind: "chirp", vol: 0.5 },
  { at: 2.0, kind: "whoosh", vol: 0.35 },
  { at: 2.5, kind: "whoosh", vol: 0.35, pan: 0.3 },
  { at: 3.0, kind: "squeak", vol: 0.5 },
  ...[3.25, 3.5, 3.75, 4.0, 4.25].map((at, i): Ev => ({ at, kind: "tick", vol: 0.55, pan: i % 2 ? 0.4 : -0.4 })),
  { at: 4.5, kind: "trill", vol: 0.5 },
  { at: 5.0, kind: "whoosh", vol: 0.6 },
  { at: 5.8, kind: "flap", beats: 3, vol: 0.5 },
  { at: 6.3, kind: "chirp", vol: 0.8 },
  { at: 7.45, kind: "whoosh", vol: 0.45 },
  { at: 8.0, kind: "whoosh", vol: 0.35 },
  ...[8, 9, 10, 11, 12].map((at): Ev => ({ at, kind: "tick", vol: 0.35 })),
  { at: 9.0, kind: "flap", beats: 1, vol: 0.3 },
  { at: 9.5, kind: "flap", beats: 1, vol: 0.3 },
  { at: 10.5, kind: "squeak", vol: 0.5 },
  ...[11, 11.5, 12, 12.5].map((at): Ev => ({ at, kind: "tick", vol: 0.5, pan: 0.3 })),
  { at: 13.5, kind: "trill" },
  { at: 13.5, kind: "flap", beats: 4, vol: 0.5 },
  { at: 15.0, kind: "squeak", vol: 0.45 },
  ...[15.1, 15.16, 15.22, 15.28, 15.34].map((at): Ev => ({ at, kind: "tick", vol: 0.4 })),
  ...[16.08, 16.2, 16.32, 16.44].map((at): Ev => ({ at, kind: "tick", vol: 0.55 })),
  { at: 17.45, kind: "thud", vol: 0.35 },
  { at: 17.5, kind: "squeak", vol: 0.6 },
  { at: 18.0, kind: "scratch", vol: 0.45 },
  { at: 18.7, kind: "thud", vol: 0.3 },
  { at: 19.1, kind: "trill", vol: 0.45 },
  ...from(7.1, 12.1, 12.9),
  ...from(30.9, 35.9, -5.9),
  { at: 30.0, kind: "trill", vol: 0.45, pan: -0.3 },
  { at: 31.0, kind: "trill", vol: 0.5, pan: 0.3 },
  { at: 32.0, kind: "trill", vol: 0.6 },
  { at: 33.0, kind: "chirp", vol: 0.6 },
  { at: 34.0, kind: "whoosh", vol: 0.5 },
  { at: 35.0, kind: "thud" },
  { at: 35.5, kind: "thud", vol: 0.45 },
  { at: 35.6, kind: "chirp", vol: 0.6 },
  { at: 37.3, kind: "flap", beats: 2, vol: 0.25 },
  { at: 37.8, kind: "trill", vol: 0.2 },
];

// ------------------------------------------------------------------ music: an original 120 BPM track that follows the day
const B = 0.5; // one beat
const MIDI = (n: number) => 440 * 2 ** ((n - 69) / 12);
// C, G, Am, F: one chord a bar.
const CHORDS = [[48, 52, 55], [43, 47, 50], [45, 48, 52], [41, 45, 48]];
const LEAD = [[76, 79, 84, 79], [74, 79, 83, 79], [72, 76, 81, 76], [72, 77, 81, 84]];
export async function introMusic(len = INTRO_LEN): Promise<Blob> {
  const rate = 48000;
  const c = new OfflineAudioContext(2, Math.ceil(len * rate), rate);
  // Bus: volume -> low-pass -> dry + reverb.
  const vol = c.createGain(), lp = c.createBiquadFilter(), dry = c.createGain(), wet = c.createGain(), verb = c.createConvolver();
  lp.type = "lowpass";
  lp.Q.value = 0.9;
  const ir = c.createBuffer(2, rate * 2.6, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / rate) * 2.4);
  }
  verb.buffer = ir;
  vol.connect(lp);
  lp.connect(dry).connect(c.destination);
  lp.connect(verb).connect(wet).connect(c.destination);
  dry.gain.value = 1;
  // Pad and bass duck under the kick.
  const pump = c.createGain();
  pump.connect(vol);
  // Per-section automation: [time, volume, low-pass Hz, reverb].
  const AUTO: [number, number, number, number][] = [
    [0, 0.55, 650, 0.45], [1.9, 0.7, 900, 0.4], [2.0, 0.75, 1500, 0.3], [5.0, 0.85, 4200, 0.22], [8.0, 0.85, 6500, 0.2],
    [12.95, 0.9, 900, 0.3], [13.0, 0, 900, 0.3], [13.48, 0, 900, 0.3], [13.5, 1, 16000, 0.15], [19.95, 1, 16000, 0.15],
    [20.0, 0.8, 480, 0.75], [24.9, 0.8, 520, 0.75], [25.0, 0.95, 3200, 0.2], [29.9, 0.95, 8000, 0.2], [30.0, 0.95, 9000, 0.3],
    [33.95, 0.95, 12000, 0.3], [34.0, 0.6, 2500, 0.5], [34.45, 0, 2500, 0.5], [34.95, 0, 2500, 0.5], [35.0, 1, 7000, 0.6],
    [37.5, 0.75, 2500, 0.65], [39.9, 0, 1200, 0.7],
  ];
  AUTO.forEach(([t, v, f, w], i) => {
    const step = i && AUTO[i - 1][1] !== v && Math.abs(t - AUTO[i - 1][0]) <= 0.06;
    if (!i || step) {
      vol.gain.setValueAtTime(v, t), lp.frequency.setValueAtTime(f, t), wet.gain.setValueAtTime(w, t);
    } else {
      vol.gain.linearRampToValueAtTime(v, t), lp.frequency.exponentialRampToValueAtTime(f, t), wet.gain.linearRampToValueAtTime(w, t);
    }
  });
  const env = (t: number, a: number, peak: number, dec: number) => {
    const gn = c.createGain();
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.linearRampToValueAtTime(peak, t + a);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
    return gn;
  };
  const osc = (type: OscillatorType, f: number, t: number, end: number, dst: AudioNode, detune = 0) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    o.connect(dst);
    o.start(t);
    o.stop(end);
    return o;
  };
  const noiseBuf = c.createBuffer(1, rate, rate);
  {
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const noise = (t: number, dur: number, type: BiquadFilterType, f: number, peak: number, dst: AudioNode = vol, q = 0.8) => {
    const s = c.createBufferSource();
    s.buffer = noiseBuf;
    const fl = c.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    const gn = env(t, 0.002, peak, dur);
    s.connect(fl).connect(gn).connect(dst);
    s.start(t);
    s.stop(t + dur + 0.05);
  };
  const kick = (t: number, v = 1) => {
    const o = c.createOscillator();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.28);
    const gn = env(t, 0.003, 0.95 * v, 0.32);
    o.connect(gn).connect(vol);
    o.start(t);
    o.stop(t + 0.4);
    pump.gain.setValueAtTime(0.35, t);
    pump.gain.linearRampToValueAtTime(1, t + 0.22);
  };
  const pluck = (t: number, n: number, v = 0.16, dec = 0.28) => {
    const gn = env(t, 0.004, v, dec);
    gn.connect(vol);
    osc("triangle", MIDI(n), t, t + dec + 0.05, gn);
    const g2 = env(t, 0.002, v * 0.25, dec * 0.4);
    g2.connect(vol);
    osc("square", MIDI(n), t, t + dec * 0.4 + 0.05, g2);
  };
  const bell = (t: number, n: number, v = 0.12, dec = 0.7) => {
    const gn = env(t, 0.003, v, dec);
    gn.connect(vol);
    osc("sine", MIDI(n), t, t + dec + 0.05, gn);
    const g2 = env(t, 0.002, v * 0.35, dec * 0.4);
    g2.connect(vol);
    osc("sine", MIDI(n) * 3, t, t + dec, g2);
  };
  const pad = (t: number, notes: number[], dur: number, v = 0.05) => {
    const fl = c.createBiquadFilter();
    fl.type = "lowpass";
    fl.frequency.value = 1300;
    const gn = c.createGain();
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.linearRampToValueAtTime(v, t + 0.25);
    gn.gain.setValueAtTime(v, t + dur - 0.2);
    gn.gain.linearRampToValueAtTime(0.0001, t + dur + 0.15);
    fl.connect(gn).connect(pump);
    for (const n of notes) for (const d of [-9, 9]) osc("sawtooth", MIDI(n + 12), t, t + dur + 0.2, fl, d);
  };
  const bass = (t: number, n: number, dur: number, v = 0.22) => {
    const fl = c.createBiquadFilter();
    fl.type = "lowpass";
    fl.frequency.value = 520;
    const gn = env(t, 0.005, v, dur);
    fl.connect(gn).connect(pump);
    osc("sawtooth", MIDI(n), t, t + dur + 0.05, fl);
    osc("sine", MIDI(n - 12), t, t + dur + 0.05, gn);
  };
  const riser = (a: number, b: number, v = 0.25) => {
    const s = c.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    const fl = c.createBiquadFilter();
    fl.type = "bandpass";
    fl.Q.value = 2;
    fl.frequency.setValueAtTime(300, a);
    fl.frequency.exponentialRampToValueAtTime(7000, b);
    const gn = c.createGain();
    gn.gain.setValueAtTime(0.0001, a);
    gn.gain.exponentialRampToValueAtTime(v, b);
    gn.gain.linearRampToValueAtTime(0.0001, b + 0.03);
    s.connect(fl).connect(gn).connect(c.destination); // the riser sits outside the filter so it always cuts through
    s.start(a);
    s.stop(b + 0.05);
  };
  const impact = (t: number) => {
    kick(t, 1.2);
    noise(t, 1.2, "lowpass", 900, 0.5);
    const gn = env(t, 0.005, 0.5, 2.5);
    gn.connect(vol);
    const o = osc("sine", 55, t, t + 2.6, gn);
    o.frequency.exponentialRampToValueAtTime(38, t + 2.5);
  };
  const IN = (b: number, a: number, z: number) => b >= a && b < z;
  for (let b = 0; b < len / B; b++) {
    const t = b * B, bar = Math.floor(b / 4), ch = CHORDS[bar % 4], beat = b % 4;
    if (IN(b, 26, 27) || IN(b, 69, 70)) continue; // the silences
    // Pad: every bar except the drops' first beats.
    if (beat === 0 && !IN(b, 68, 70)) pad(t, ch, IN(b, 70, 80) ? 4.6 : 2, IN(b, 40, 50) ? 0.07 : 0.05);
    // Kick: four on the floor from the words on; half-time in the breakdown.
    const kickOn = (IN(b, 4, 26) && !(IN(b, 24, 26) && beat > 1)) || IN(b, 27, 40) || (IN(b, 40, 50) && beat % 2 === 0) || IN(b, 50, 68);
    if (kickOn) kick(t, IN(b, 4, 10) ? 0.7 : 1);
    // Clap on 2 and 4 once the day's going.
    if ((IN(b, 10, 24) || IN(b, 27, 40) || IN(b, 50, 66)) && beat % 2 === 1) noise(t, 0.16, "bandpass", 1600, 0.5, vol, 1.2);
    // Hats on the off-beats, 16ths at the peaks.
    if (IN(b, 10, 26) || IN(b, 27, 40) || IN(b, 50, 68)) {
      noise(t + B / 2, 0.05, "highpass", 8000, 0.22);
      if (IN(b, 27, 40) || IN(b, 60, 68)) (noise(t + B / 4, 0.03, "highpass", 9000, 0.1), noise(t + (3 * B) / 4, 0.03, "highpass", 9000, 0.1));
    }
    // Bass on 8ths.
    if (IN(b, 10, 26) || IN(b, 27, 50) || IN(b, 50, 68)) for (const h of [0, 0.5]) bass(t + h * B, ch[0] - 12 + (h && b % 2 ? 12 : 0), 0.2, IN(b, 50, 60) ? 0.3 : 0.22);
    // Pluck arpeggio on 8ths.
    const arp = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[1] + 24];
    if (IN(b, 0, 26) || IN(b, 27, 40) || IN(b, 50, 68)) for (const h of [0, 0.5]) {
      if (IN(b, 0, 4) && h) continue;
      pluck(t + h * B, arp[(beat * 2 + h * 2) % 4], IN(b, 0, 4) ? 0.12 : 0.1);
    }
    // The bell lead at the payoffs.
    if (IN(b, 27, 40) || IN(b, 54, 68)) bell(t, LEAD[bar % 4][beat], 0.11);
    // Sparkles on the looks.
    if (IN(b, 60, 68) || IN(b, 70, 74)) for (let q = 0; q < 4; q++) if (rnd(b * 4 + q) > 0.45) bell(t + (q * B) / 4, [84, 86, 88, 91, 93, 96][Math.floor(rnd(b * 9 + q) * 6)], 0.05, 0.4);
  }
  // Builds: the riser and a snare roll into each drop.
  riser(10.0, 13.0, 0.3);
  riser(31.0, 34.45, 0.25);
  for (const [a, z] of [[11.0, 13.0], [32.0, 34.4]]) {
    let t = a;
    while (t < z) {
      const k = (t - a) / (z - a);
      noise(t, 0.08, "bandpass", 1800 + k * 1500, 0.15 + k * 0.3, vol, 1);
      t += k < 0.5 ? B / 2 : k < 0.8 ? B / 4 : B / 8;
    }
  }
  impact(13.5);
  impact(35.0);
  // A lullaby as he falls asleep.
  [[37.5, 79], [37.9, 76], [38.3, 72], [38.9, 74], [39.3, 72]].forEach(([t, n]) => bell(t, n, 0.09, 1.0));
  const buf = await c.startRendering();
  return wav(buf);
}
export function wav(buf: AudioBuffer): Blob {
  const n = buf.length, rate = buf.sampleRate, view = new DataView(new ArrayBuffer(44 + n * 4));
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
