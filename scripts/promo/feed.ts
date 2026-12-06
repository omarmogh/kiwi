// The first 30 feed posts (1080x1440, the 3:4 profile grid), built as ten rows of three.
// Every row shares one mood (colour, light, story); every column keeps one job:
//   left = Kiwiti himself, big;  middle = the product doing its thing;  right = a note in his voice.
// Rows 6 (the looks) and 10 (goodnight) break the rule on purpose: a triptych and a panorama.
// Posting order inside a row is right, middle, left, so the row lands whole on the grid.
// `feed()` sends each file to the receiver as promo/frames/feed/NNNN.png and returns the names.
import { HELD_BOOK_AT, PROPS } from "../../src/avatar/sprite";
import { flowerPalette, flowerRows } from "../../src/avatar/garden";
import type { SkinId } from "../../src/avatar/skins";
import { CREAM, F, GREEN, GREY, INK, kiwi, px, say, type Look } from "./meet";
import { bg, FEATS, kcard, kicon, kitReady, label, LIME, pill, type, eyesInTheDark, type G } from "./kit";

const W = 1080, H = 1440;
type Row = { bg: string; ink: string; acc: string; sub: string; card: string; cardInk: string };
const NIGHT: Row = { bg: "#0d130f", ink: CREAM, acc: LIME, sub: "#86948a", card: "#18221b", cardInk: CREAM };
const HELLO: Row = { bg: GREEN, ink: CREAM, acc: "#d6efca", sub: "#d6efca", card: "#fffdf7", cardInk: INK };
const MORNING: Row = { bg: "#fbe6cc", ink: INK, acc: "#dd7426", sub: "#a07c5a", card: "#fffaf2", cardInk: INK };
const FOCUS: Row = { bg: "#10231a", ink: CREAM, acc: LIME, sub: "#8aa394", card: "#1a3125", cardInk: CREAM };
const DUE: Row = { bg: CREAM, ink: INK, acc: "#d9452b", sub: GREY, card: "#fffdf7", cardInk: INK };
const SNACK: Row = { bg: "#ffdccc", ink: INK, acc: "#d9452b", sub: "#a8766a", card: "#fff7f2", cardInk: INK };
const TOOL: Row = { ...HELLO };
const POCKET: Row = { bg: "#eef0e6", ink: INK, acc: GREEN, sub: GREY, card: "#ffffff", cardInk: INK };

// ------------------------------------------------------------------ helpers
/** Left-aligned lines that wrap inside `max`; returns the y after the last line. */
function para(g: G, rows: [string, string][], x: number, y: number, size: number, max: number, weight = 800, lead = 1.16, draw = true) {
  g.save();
  g.font = `${weight} ${size}px ${F}`;
  g.letterSpacing = `${-size * 0.02}px`;
  g.textBaseline = "alphabetic";
  for (const [s, c] of rows) {
    if (!s) { y += size * 0.5; continue; }
    let line = "";
    for (const w of s.split(" ")) {
      const t = line ? `${line} ${w}` : w;
      if (g.measureText(t).width > max && line) {
        if (draw) { g.fillStyle = c; g.fillText(line, x, y + size); }
        y += size * lead;
        line = w;
      } else line = t;
    }
    if (draw) { g.fillStyle = c; g.fillText(line, x, y + size); }
    y += size * lead;
  }
  g.restore();
  return y;
}
/** His head in a round frame (the account's "face"). */
function avatar(g: G, x: number, y: number, r: number, look: Look | "eyes", ring: string, fill: string) {
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  g.clip();
  const s = r / 10.5;
  if (look === "eyes") eyesInTheDark(g, x, y + 14 * s, s);
  else kiwi(g, look, x, y + 15 * s, s);
  g.restore();
  g.strokeStyle = ring;
  g.lineWidth = 5;
  g.beginPath();
  g.arc(x, y, r + 5, 0, Math.PI * 2);
  g.stroke();
}
/** The right column: a note in his voice, like a post on his own little feed. */
function note(g: G, row: Row, rows: [string, string][], meta: string, look: Look | "eyes" = { pose: { eyes: "happy" } }, prop?: () => void) {
  bg(g, row.bg);
  const x = 72, w = W - 144, pad = 64, size = 86;
  const textH = para(g, rows, 0, 0, size, w - pad * 2, 800, 1.14, false);
  const h = 150 + textH + 120;
  const y = (H - h) / 2 - 20;
  kcard(g, x, y, w, h, 44, row.card);
  avatar(g, x + pad + 46, y + pad + 46, 46, look, row.acc, row.bg);
  label(g, "Kiwiti", x + pad + 120, y + pad + 26, 40, row.cardInk, 800);
  label(g, "lives on your desktop", x + pad + 120, y + pad + 70, 30, row.card === "#fffdf7" || row.card.startsWith("#fff") ? GREY : row.sub, 600);
  para(g, rows, x + pad, y + 170, size, w - pad * 2, 800, 1.14);
  label(g, meta, x + pad, y + h - 64, 30, row.card.startsWith("#fff") ? GREY : row.sub, 600);
  prop?.();
}
/** Big two-line headline at the top. */
function head(g: G, row: Row, a: string, b: string, y = 190, size = 118) {
  type(g, [[a, row.ink], [b, row.acc]], W / 2, y, size);
}
function glow(g: G, x: number, y: number, r: number, c: string) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, c);
  gr.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
}
function taskbar(g: G, y: number, dark: boolean, clock: string) {
  g.fillStyle = dark ? "rgba(32,38,34,.92)" : "rgba(250,248,243,.92)";
  g.fillRect(0, y, W, 110);
  for (let i = 0; i < 5; i++) {
    g.fillStyle = dark ? "#3a453d" : "#e2ddd0";
    g.beginPath();
    g.roundRect(W / 2 - 230 + i * 92, y + 27, 56, 56, 14);
    g.fill();
  }
  label(g, clock, W - 60, y + 55, 34, dark ? "#c9d2c6" : INK, 600, "right");
}
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}
function stars(g: G, n: number, w: number, h: number, seed: number) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, s = r() < 0.15 ? 6 : 3;
    g.fillStyle = `rgba(244,236,220,${0.35 + r() * 0.6})`;
    g.fillRect(Math.round(x), Math.round(y), s, s);
  }
}
/** A windowed app card with a title bar. */
function win(g: G, x: number, y: number, w: number, h: number, title: string, fill = "#fffdf7") {
  kcard(g, x, y, w, h, 28, fill);
  label(g, title, x + 34, y + 44, 28, GREY, 700);
  ["#e0ddd4", "#e0ddd4", "#e0ddd4"].forEach((c, i) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(x + w - 40 - i * 34, y + 44, 9, 0, Math.PI * 2);
    g.fill();
  });
}
function check(g: G, x: number, y: number, on: boolean) {
  g.save();
  g.lineWidth = 5;
  g.strokeStyle = on ? GREEN : "#cfc8b8";
  g.fillStyle = on ? GREEN : "transparent";
  g.beginPath();
  g.roundRect(x - 22, y - 22, 44, 44, 12);
  on ? g.fill() : g.stroke();
  if (on) {
    g.strokeStyle = "#fff";
    g.beginPath();
    g.moveTo(x - 11, y);
    g.lineTo(x - 3, y + 9);
    g.lineTo(x + 12, y - 9);
    g.stroke();
  }
  g.restore();
}
function ringDial(g: G, x: number, y: number, r: number, frac: number, c: string, track: string) {
  g.save();
  g.lineCap = "round";
  g.lineWidth = 34;
  g.strokeStyle = track;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = c;
  g.beginPath();
  g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
  g.stroke();
  g.restore();
}
function rotProp(g: G, rows: string[], x: number, y: number, s: number, rot: number) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  px(g, rows, (-rows[0].length * s) / 2, (-rows.length * s) / 2, s);
  g.restore();
}
function phone(g: G, x: number, y: number, w: number, h: number, screen: (sx: number, sy: number, sw: number, sh: number) => void) {
  g.save();
  g.shadowColor = "rgba(30,30,20,.28)";
  g.shadowBlur = 60;
  g.shadowOffsetY = 24;
  g.fillStyle = "#1c1f1d";
  g.beginPath();
  g.roundRect(x, y, w, h, 76);
  g.fill();
  g.restore();
  const b = 16;
  g.save();
  g.beginPath();
  g.roundRect(x + b, y + b, w - b * 2, h - b * 2, 62);
  g.clip();
  screen(x + b, y + b, w - b * 2, h - b * 2);
  g.restore();
  g.fillStyle = "#1c1f1d";
  g.beginPath();
  g.roundRect(x + w / 2 - 70, y + 34, 140, 40, 20);
  g.fill();
}
function sweep(g: G, k: number, a = 0.22) {
  g.save();
  g.globalCompositeOperation = "lighter";
  const x = k * W * 1.6 - W * 0.3;
  const gr = g.createLinearGradient(x - 260, 0, x + 260, 300);
  gr.addColorStop(0, "rgba(255,255,255,0)");
  gr.addColorStop(0.5, `rgba(255,255,255,${a})`);
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);
  g.restore();
}

// ------------------------------------------------------------------ the tiles
type Tile = [name: string, draw: (g: G) => void];
const NIGHT10 = (g: G, i: number) => {
  // One sky across the whole row: the three tiles are slices of a 3240 px picture.
  g.save();
  g.translate(-i * W, 0);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#070b14");
  sky.addColorStop(0.7, "#10203a");
  sky.addColorStop(1, "#1b3247");
  g.fillStyle = sky;
  g.fillRect(0, 0, W * 3, H);
  stars(g, 260, W * 3, H * 0.75, 7);
  // The moon behind the middle tile.
  const mx = W * 1.5, my = 560;
  const halo = g.createRadialGradient(mx, my, 0, mx, my, 520);
  halo.addColorStop(0, "rgba(255,240,200,.28)");
  halo.addColorStop(1, "rgba(255,240,200,0)");
  g.fillStyle = halo;
  g.fillRect(mx - 600, my - 600, 1200, 1200);
  g.fillStyle = "#f6ecd0";
  g.beginPath();
  g.arc(mx, my, 230, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#e6d9b8";
  [[-70, -60, 40], [80, 30, 28], [-20, 110, 22]].forEach(([dx, dy, r]) => {
    g.beginPath();
    g.arc(mx + dx, my + dy, r, 0, Math.PI * 2);
    g.fill();
  });
  // Rolling hills along the bottom, continuous across the row, with his garden on them.
  g.fillStyle = "#0f2a1f";
  g.beginPath();
  g.moveTo(0, H);
  for (let x = 0; x <= W * 3; x += 20) g.lineTo(x, 1180 + Math.sin(x / 420) * 50 + Math.sin(x / 160) * 14);
  g.lineTo(W * 3, H);
  g.fill();
  const pal = flowerPalette("sunflower");
  [[300, 2], [700, 4], [2560, 3], [2900, 5], [1250, 1]].forEach(([x, st]) => {
    const r = flowerRows("sunflower", st), s = 7;
    const gy = 1180 + Math.sin(x / 420) * 50 + Math.sin(x / 160) * 14;
    g.globalAlpha = 0.85;
    px(g, r, x - (r[0].length * s) / 2, gy - r.length * s + 6, s, pal);
    g.globalAlpha = 1;
  });
  // Him, asleep on the hill under the moon.
  const by = 1180 + Math.sin(mx / 420) * 50 + Math.sin(mx / 160) * 14 + 4;
  kiwi(g, { hat: "night", pose: { eyes: "closed", fluff: true, hy: 1 } }, mx, by, 17);
  [[mx + 150, by - 330, 9], [mx + 220, by - 430, 7], [mx + 270, by - 510, 5]].forEach(([x, y, s]) => px(g, PROPS.Z, x, y, s, { z: "#f6ecd0" }));
  g.restore();
};

const TILES: Tile[] = [
  // ---------------- Row 1 · Lights off (pre-launch: show a little more each time)
  ["01 - Note - Something tiny is moving in", (g) => note(g, NIGHT, [["Something tiny is moving into your desktop.", CREAM], ["", ""], ["Turn on notifications.", LIME]], "Windows  ·  soon", "eyes")],
  ["02 - Product - Coming to Windows", (g) => {
    bg(g, NIGHT.bg);
    glow(g, 540, 820, 700, "rgba(60,90,70,.35)");
    head(g, NIGHT, "Coming to", "Windows.");
    // A desktop at midnight; two eyes peek over the taskbar, next to the clock.
    win(g, 150, 470, 560, 420, "notes.txt", "#1b231d");
    para(g, [["- finish essay", "#6f7c72"], ["- sleep??", "#6f7c72"]], 190, 540, 40, 480, 600);
    eyesInTheDark(g, 800, 1222 + 15 * 16, 16);
    taskbar(g, 1250, true, "11:58 PM");
  }],
  ["03 - Kiwiti - Almost ready", (g) => {
    bg(g, NIGHT.bg);
    kiwi(g, { pose: { eyes: "up", hx: 0 } }, 540, H + 7 * 30, 30);
    // Only a desk lamp's pool of light: the rest stays dark.
    const v = g.createRadialGradient(540, 1240, 60, 540, 1180, 720);
    v.addColorStop(0, "rgba(13,19,15,0)");
    v.addColorStop(0.55, "rgba(13,19,15,.35)");
    v.addColorStop(1, "rgba(13,19,15,.98)");
    g.fillStyle = v;
    g.fillRect(0, 0, W, H);
    head(g, NIGHT, "Almost", "ready.", 220, 150);
  }],

  // ---------------- Row 2 · Hello (launch)
  ["04 - Note - Hi, I'm Kiwiti", (g) => note(g, HELLO, [["Hi, I'm Kiwiti.", GREEN], ["I live on your desktop. I nap, I snack, and I keep you focused.", INK], ["", ""], ["Mostly I nap.", GREY]], "Coming soon  ·  Windows")],
  ["05 - Product - What does a desktop pet do (carousel cover)", (g) => {
    bg(g, HELLO.bg);
    head(g, HELLO, "What does a", "desktop pet do?", 190, 104);
    // A tidy desktop; he sits on the taskbar, his favourites fanned out above him.
    g.save();
    g.beginPath();
    g.roundRect(84, 420, W - 168, 820, 40);
    g.clip();
    const sky = g.createLinearGradient(0, 420, 0, 1240);
    sky.addColorStop(0, "#cfe8f4");
    sky.addColorStop(1, "#f4ecdc");
    g.fillStyle = sky;
    g.fillRect(84, 420, W - 168, 820);
    win(g, 150, 480, 420, 300, "Today");
    para(g, [["Lab report", INK], ["Read ch. 4", INK]], 190, 560, 38, 360, 600, 1.5);
    ["focus", "timer", "tasks", "countdown", "vault"].forEach((id, i) => {
      const a = Math.PI * (1.15 + i * 0.175), x = 640 + Math.cos(a) * 250, y = 1080 + Math.sin(a) * 250;
      g.fillStyle = "#fffdf7";
      g.beginPath();
      g.arc(x, y, 54, 0, Math.PI * 2);
      g.fill();
      kicon(g, id, x, y, 70);
    });
    g.restore();
    g.save();
    g.translate(84, 0);
    g.restore();
    kiwi(g, { pose: { eyes: "happy", wings: "up", beak: "open" } }, 640, 1160, 11);
    g.fillStyle = "rgba(250,248,243,.95)";
    g.fillRect(84, 1160, W - 168, 80);
    type(g, [["Swipe  →", "#e9f6e2"]], 540, 1330, 40, 700);
  }],
  ["06 - Kiwiti - He's here", (g) => {
    bg(g, HELLO.bg);
    glow(g, 540, 900, 600, "rgba(255,255,255,.16)");
    head(g, HELLO, "He's", "here.", 220, 170);
    kiwi(g, { pose: { eyes: "happy", wings: "up", beak: "open" } }, 540, 1130, 26, { shadow: 1 });
    pill(g, "OUT NOW  ·  FREE FOR WINDOWS", 540, 1250, 40, CREAM, GREEN);
    type(g, [["Link in bio", "#e9f6e2"]], 540, 1350, 36, 700);
  }],

  // ---------------- Row 3 · Morning
  ["07 - Note - I'll start at 9", (g) => note(g, MORNING, [["Me at 8:59:", MORNING.sub], ["I'll start at 9.", INK], ["", ""], ["Me at 9:01:", MORNING.sub], ["Guess I'll start at 10.", MORNING.acc]], "Every. Single. Morning.", { hat: "night", pose: { eyes: "closed" } })],
  ["08 - Product - He asks what today's about", (g) => {
    bg(g, MORNING.bg);
    head(g, MORNING, "He asks what", "today's about.", 190, 104);
    win(g, 110, 430, 860, 560, "Morning check-in");
    label(g, "Good morning!", 160, 540, 54, INK, 900);
    label(g, "What's today about?", 160, 600, 38, GREY, 600);
    [["Finish the lab report", true], ["Read chapter 4", false], ["Call grandma", false]].forEach(([t, on], i) => {
      const y = 700 + i * 92;
      check(g, 184, y, on as boolean);
      label(g, t as string, 232, y, 40, on ? "#9a9a8c" : INK, 700);
      if (on) { g.fillStyle = "#9a9a8c"; g.fillRect(232, y + 2, 400, 4); }
    });
    px(g, PROPS.mug, 180, 1130, 18);
    kiwi(g, { pose: { eyes: "happy", hx: 1, beak: "open" } }, 760, 1310, 15, { shadow: 1 });
    say(g, "Big day?", 640, 1040, 1, 44);
  }],
  ["09 - Kiwiti - Rise and shine", (g) => {
    bg(g, MORNING.bg);
    // The sun behind him, with soft rays.
    g.save();
    g.translate(540, 980);
    for (let i = 0; i < 12; i++) {
      g.rotate(Math.PI / 6);
      g.fillStyle = "rgba(255,190,110,.22)";
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(-70, -900);
      g.lineTo(70, -900);
      g.fill();
    }
    g.restore();
    g.fillStyle = "#ffc77d";
    g.beginPath();
    g.arc(540, 980, 300, 0, Math.PI * 2);
    g.fill();
    rotProp(g, PROPS.cap, 850, 560, 26, 0.6);
    kiwi(g, { pose: { eyes: "closed", wings: "up", beak: "open", fluff: true } }, 540, 1240, 26, { shadow: 1 });
    head(g, MORNING, "Rise and", "shine.", 200, 140);
  }],

  // ---------------- Row 4 · Deep focus
  ["10 - Note - Phone face down", (g) => note(g, FOCUS, [["25 minutes.", CREAM], ["Phone face down.", CREAM], ["He's watching.", LIME], ["", ""], ["(Lovingly.)", FOCUS.sub]], "Focus mode", { specs: true, pose: { eyes: "glare" } })],
  ["11 - Product - Focus grows his garden (carousel cover)", (g) => {
    bg(g, FOCUS.bg);
    head(g, FOCUS, "Focus.", "Grow something.", 180, 112);
    ringDial(g, 540, 700, 250, 0.7, LIME, "#21402f");
    label(g, "17:24", 540, 680, 150, CREAM, 900, "center");
    label(g, "FOCUS  ·  2 OF 4", 540, 790, 32, FOCUS.sub, 700, "center");
    const pal = flowerPalette("sunflower");
    [1, 2, 3, 5].forEach((st, i) => {
      const r = flowerRows("sunflower", st), s = 9, x = 210 + i * 220;
      px(g, r, x - (r[0].length * s) / 2, 1270 - r.length * s, s, pal);
    });
    g.fillStyle = "#24442f";
    g.fillRect(84, 1270, W - 168, 12);
    type(g, [["Swipe  →", FOCUS.sub]], 540, 1360, 36, 700);
  }],
  ["12 - Kiwiti - Study buddy", (g) => {
    bg(g, FOCUS.bg);
    glow(g, 240, 720, 820, "rgba(255,214,140,.34)");
    px(g, PROPS.lamp, 90, 640, 34);
    kiwi(g, { specs: true, pose: { eyes: "open", hy: 1, hx: 1 }, held: { rows: PROPS.book2, x: HELD_BOOK_AT.x, y: HELD_BOOK_AT.y } }, 600, 1260, 25, { shadow: 1 });
    head(g, FOCUS, "Study", "buddy.", 210, 150);
  }],

  // ---------------- Row 5 · Deadlines
  ["13 - Note - Due Friday", (g) => note(g, DUE, [["The essay's due Friday.", INK], ["", ""], ["It's Thursday.", INK], ["11:48 PM.", DUE.acc]], "Relatable?", { pose: { eyes: "cross", beak: "open" } })],
  ["14 - Product - Never miss a deadline", (g) => {
    bg(g, DUE.bg);
    head(g, DUE, "Never miss", "a deadline.", 180, 112);
    g.save();
    g.translate(0, 60);
    FEATS[3][3](g, 560);
    g.restore();
  }],
  ["15 - Kiwiti - 3 days left", (g) => {
    bg(g, DUE.bg);
    glow(g, 540, 960, 600, "rgba(217,69,43,.10)");
    [[200, 640, -0.5], [880, 720, 0.7], [260, 1040, 0.3], [860, 1080, -0.8]].forEach(([x, y, r]) => rotProp(g, PROPS.feather, x, y, 12, r));
    px(g, PROPS.bang, 800, 560, 22, { y: DUE.acc });
    kiwi(g, { pose: { eyes: "cross", beak: "open", wings: "up", fluff: true } }, 540, 1280, 27, { shadow: 1 });
    head(g, DUE, "3 days", "left?!", 210, 150);
  }],

  // ---------------- Row 6 · The looks (a triptych: same frame, three metals)
  ...([["16", "silver", "Silver.", "Quietly shiny.", "#23272d", "#c9ced6"], ["17", "golden", "Golden.", "Main character energy.", "#2a2110", "#f0c561"], ["18", "diamond", "Diamond.", "Yes, the crown is real.", "#0d1f33", "#8fd0ff"]] as const).map(([n, skin, a, b, base, metal]): Tile => [
    `${n} - Look - ${a.slice(0, -1)}`, (g) => {
      bg(g, base);
      glow(g, 540, 900, 700, `${metal}33`);
      const r = rng(Number(n));
      for (let i = 0; i < 16; i++) px(g, PROPS.spark, 120 + r() * 840, 420 + r() * 720, 6 + Math.round(r() * 4), { e: metal, W: "#fff" });
      kiwi(g, { skin: skin as SkinId, perch: true, pose: { eyes: "happy" } }, 540, 1080, 22);
      sweep(g, 0.42, 0.18);
      type(g, [[a, metal]], 540, 210, 150);
      type(g, [[b, CREAM]], 540, 340, 54, 700);
      pill(g, "SUPPORTER LOOK", 540, 1300, 34, metal, base);
    }]),

  // ---------------- Row 7 · Snack time
  ["19 - Note - Three apples", (g) => note(g, SNACK, [["Three apples.", INK], ["No regrets.", INK], ["", ""], ["Some regrets.", SNACK.acc]], "He did this to himself.", { fat: ["closed", "rest"] })],
  ["20 - Product - Snack time", (g) => {
    bg(g, SNACK.bg);
    head(g, SNACK, "Snack", "time.", 180, 120);
    kcard(g, 110, 400, 860, 300, 44, SNACK.card);
    ["apple", "apple1", "apple2", "apple3"].forEach((k, i) => {
      const r = PROPS[k], s = 20, x = 230 + i * 205;
      px(g, r, x - (r[0].length * s) / 2, 550 - (r.length * s) / 2, s);
      if (i < 3) label(g, "›", x + 102, 550, 70, "#d7b2a5", 700, "center");
    });
    kiwi(g, { pose: { eyes: "happy", hx: 1, beak: "open" }, held: { rows: PROPS.apple1, x: 17, y: 9 } }, 540, 1250, 22, { shadow: 1 });
    type(g, [["Feed him from his menu.", SNACK.sub]], 540, 1350, 38, 700);
  }],
  ["21 - Kiwiti - So full", (g) => {
    bg(g, SNACK.bg);
    glow(g, 540, 1000, 560, "rgba(255,255,255,.35)");
    kiwi(g, { fat: ["closed", "rest"] }, 540, 1260, 26, { shadow: 1 });
    say(g, "So full...", 760, 700, 1, 50);
    head(g, SNACK, "Worth", "it.", 210, 160);
  }],

  // ---------------- Row 8 · The toolbox
  ["22 - Note - 47 tabs open", (g) => note(g, TOOL, [["47 tabs open.", INK], ["Where was that PDF?", INK], ["", ""], ["He knows.", GREEN]], "Spotlight  ·  Alt+Space", { specs: true, pose: { eyes: "happy" } })],
  ["23 - Product - Find anything", (g) => {
    bg(g, TOOL.bg);
    head(g, TOOL, "Find anything.", "Instantly.", 180, 112);
    g.save();
    g.translate(0, 100);
    FEATS[1][3](g, 560);
    g.restore();
  }],
  ["24 - Kiwiti - Snip it, keep it", (g) => {
    bg(g, TOOL.bg);
    glow(g, 540, 900, 600, "rgba(255,255,255,.14)");
    [["Recipe", -0.22, 220, 620], ["Lecture slide", 0.14, 850, 560], ["Quote", -0.06, 860, 900]].forEach(([t, r, x, y]) => {
      g.save();
      g.translate(x as number, y as number);
      g.rotate(r as number);
      kcard(g, -125, -80, 250, 160, 20);
      g.fillStyle = "#dfe8d8";
      g.fillRect(-100, -56, 200, 70);
      label(g, t as string, 0, 48, 28, INK, 700, "center");
      g.restore();
    });
    kicon(g, "scissors", 200, 930, 130);
    kiwi(g, { pose: { eyes: "happy", wings: "up", beak: "open" } }, 540, 1290, 25, { shadow: 1 });
    head(g, TOOL, "Snip it.", "Keep it.", 210, 140);
  }],

  // ---------------- Row 9 · In your pocket
  ["25 - Note - Already on my phone", (g) => note(g, POCKET, [["Sent from my laptop.", INK], ["Already on my phone.", INK], ["", ""], ["Didn't even check.", GREEN]], "Kiwiti on your phone", { pose: { eyes: "happy", feet: "tuck", wings: "up" } })],
  ["26 - Product - Your desk, in your pocket", (g) => {
    bg(g, POCKET.bg);
    head(g, POCKET, "Your desk,", "in your pocket.", 180, 104);
    phone(g, 290, 390, 500, 980, (x, y, w) => {
      g.fillStyle = "#f4ecdc";
      g.fillRect(x, y, w, 980);
      label(g, "9:41", x + 60, y + 54, 30, INK, 700);
      // Focus widget.
      kcard(g, x + 30, y + 110, w - 60, 330, 40);
      ringDial(g, x + 150, y + 275, 90, 0.66, GREEN, "#e4ecdf");
      label(g, "16:40", x + 150, y + 275, 46, INK, 900, "center");
      label(g, "Focus", x + 270, y + 240, 36, INK, 800);
      label(g, "2 of 4", x + 270, y + 285, 28, GREY, 600);
      // A file he brought over.
      kcard(g, x + 30, y + 470, w - 60, 150, 36);
      kicon(g, "pdf", x + 100, y + 545, 64);
      label(g, "notes.pdf", x + 150, y + 525, 32, INK, 800);
      label(g, "From your laptop", x + 150, y + 565, 24, GREY, 600);
      // His corner.
      kcard(g, x + 30, y + 650, w - 60, 270, 40, "#e6f3df");
      kiwi(g, { hat: "phones", pose: { eyes: "happy" } }, x + w / 2, y + 890, 9);
    });
  }],
  ["27 - Kiwiti - Special delivery", (g) => {
    bg(g, POCKET.bg);
    // Laptop edge on the left, phone edge on the right, his dotted flight path between.
    g.fillStyle = "#2a302c";
    g.beginPath();
    g.roundRect(-120, 760, 330, 230, 24);
    g.fill();
    g.fillStyle = "#cfe8f4";
    g.fillRect(-100, 780, 290, 190);
    g.fillStyle = "#1c1f1d";
    g.beginPath();
    g.roundRect(900, 620, 260, 520, 50);
    g.fill();
    g.fillStyle = "#f4ecdc";
    g.beginPath();
    g.roundRect(914, 634, 232, 492, 40);
    g.fill();
    g.save();
    g.setLineDash([2, 26]);
    g.lineCap = "round";
    g.lineWidth = 12;
    g.strokeStyle = "rgba(63,154,54,.5)";
    g.beginPath();
    g.moveTo(200, 800);
    g.quadraticCurveTo(540, 300, 930, 700);
    g.stroke();
    g.restore();
    kiwi(g, { pose: { eyes: "happy", feet: "tuck", wings: "up" } }, 560, 980, 20);
    kicon(g, "pdf", 760, 760, 120);
    head(g, POCKET, "Special", "delivery.", 200, 140);
  }],

  // ---------------- Row 10 · Goodnight (one panorama)
  ["28 - Night - Goodnight from your desktop", (g) => {
    NIGHT10(g, 2);
    type(g, [["Goodnight", CREAM], ["from your desktop.", LIME]], 540, 260, 96);
  }],
  ["29 - Night - Asleep under the moon", (g) => NIGHT10(g, 1)],
  ["30 - Night - Show us your desk", (g) => {
    NIGHT10(g, 0);
    type(g, [["Show us", CREAM], ["your desk.", LIME]], 540, 260, 120);
    type(g, [["Tag us. We repost our favourites.", "#c8d0c4"]], 540, 460, 40, 600);
  }],
];

// ------------------------------------------------------------------ carousel slides (behind 05 and 11)
const SLIDES: Tile[] = [
  ...FEATS.map(([a, b, c, draw], i): Tile => [`05 - slide ${i + 2}`, (g) => {
    bg(g, c);
    const [i1, i2] = c === CREAM ? [INK, GREEN] : c === GREEN ? [CREAM, "#e9f6e2"] : [CREAM, LIME];
    type(g, [[a, i1], [b, i2]], 540, 170, 104);
    g.save();
    g.translate(0, 45);
    draw(g, 560);
    g.restore();
    type(g, [[`${i + 1}/${FEATS.length}`, c === CREAM ? GREY : "rgba(255,255,255,.6)"]], 990, 1395, 30, 700);
  }]),
  [`05 - slide ${FEATS.length + 2}`, (g) => {
    bg(g, INK);
    type(g, [["And he's", CREAM], ["free.", LIME]], 540, 460, 150);
    type(g, [["No accounts. No ads. Works offline.", "#c8d0c4"]], 540, 760, 44, 600);
    kiwi(g, { pose: { eyes: "happy" } }, 540, 1240, 18);
  }],
  ...([[1, "Minute 0.", "A seed."], [2, "25 minutes.", "A sprout."], [3, "50 minutes.", "Leaves."], [4, "75 minutes.", "A bud."], [5, "100 minutes.", "Sunflower."]] as const).map(([st, a, b], i): Tile => [`11 - slide ${i + 2}`, (g) => {
    bg(g, FOCUS.bg);
    type(g, [[a, CREAM], [b, LIME]], 540, 190, 112);
    const r = flowerRows("sunflower", st), s = 26;
    px(g, r, 540 - (r[0].length * s) / 2, 1080 - r.length * s, s, flowerPalette("sunflower"));
    g.fillStyle = "#24442f";
    g.fillRect(84, 1080, W - 168, 16);
    kiwi(g, { hat: "straw", can: true, pose: { eyes: "happy" } }, 840, 1300, 11);
    type(g, [[`${i + 1}/5`, FOCUS.sub]], 990, 1395, 30, 700);
  }]),
];

// ------------------------------------------------------------------ profile picture and the grid preview
const PFP: Tile = ["00 - Profile picture", (g) => {
  bg(g, GREEN);
  g.fillStyle = "#4fae45";
  g.beginPath();
  g.arc(540, 540, 430, 0, Math.PI * 2);
  g.fill();
  kiwi(g, { pose: { eyes: "happy" } }, 540, 850, 22);
}];

function drawTile(t: Tile, w = W, h = H) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  t[1](c.getContext("2d")!);
  return c;
}
/** How the profile looks once all 30 are up (newest top-left). */
function gridPreview(g: G) {
  const cw = g.canvas.width, top = 520, gap = 4, tw = (cw - gap * 2) / 3, th = (tw * 4) / 3;
  bg(g, "#ffffff");
  g.drawImage(drawTile(PFP, 1080, 1080), 60, 70, 220, 220);
  g.save();
  g.beginPath();
  g.arc(170, 180, 116, 0, Math.PI * 2);
  g.strokeStyle = "#e3e3e3";
  g.lineWidth = 3;
  g.stroke();
  g.restore();
  label(g, "kiwiti", 330, 120, 44, "#111", 800);
  [["30", "posts"], ["", "followers"], ["", "following"]].forEach(([n, s], i) => {
    label(g, n || "—", 360 + i * 230, 190, 40, "#111", 800);
    label(g, s, 360 + i * 230, 238, 28, "#555", 500);
  });
  para(g, [["Kiwiti", "#111"]], 60, 300, 32, cw - 120, 800, 1.3);
  para(g, [["A tiny pixel pet who lives on your desktop.", "#111"], ["Focus timer · garden · deadlines · snips. Free for Windows.", "#111"], ["omarmogh.github.io/kiwi", "#1d4f91"]], 60, 345, 30, cw - 120, 500, 1.3);
  const order = [...TILES].reverse();
  order.forEach((t, i) => {
    const c = i % 3, r = Math.floor(i / 3);
    g.drawImage(drawTile(t), c * (tw + gap), top + r * (th + gap), tw, th);
  });
}

// ------------------------------------------------------------------ export
type Out = [name: string, w: number, h: number, draw: (g: G) => void];
const GRID_W = 1290;
export const FEED: Out[] = [
  ...TILES.map(([n, d]): Out => [n, W, H, d]),
  ...SLIDES.map(([n, d]): Out => [n, W, H, d]),
  [PFP[0], 1080, 1080, PFP[1]],
  ["Grid preview", GRID_W, Math.round(520 + 10 * (((GRID_W - 8) / 3) * 4) / 3 + 40), gridPreview],
];
export async function feed(only?: string) {
  await kitReady;
  const cv = document.querySelector("canvas")!;
  const names: string[] = [];
  let i = 0;
  for (const [name, w, h, draw] of FEED) {
    if (only && !name.includes(only)) continue;
    cv.width = w;
    cv.height = h;
    const g = cv.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    draw(g);
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/png"));
    await fetch(`http://localhost:8797/feed/${String(i++).padStart(4, "0")}.png`, { method: "POST", body: blob });
    names.push(name);
  }
  return names;
}
Object.assign(window, { feed });
