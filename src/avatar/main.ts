/// <reference types="vite/client" />
import "../shared/pixel.css";
import * as sfx from "./sfx";
import { FAV_CHOICES } from "../shared/tools";
import { pxImg } from "../shared/pxicons";
import {
  bench, bird, inkNow, useInk, branch, buffKiwi, fatKiwi, glasses, paint, perch, recolor, restPose, rod, rot90, trim, type FatArms, type FatFace,
  BOOK_COVERS, CLOSED_BOOK, CLOUD, CREST, GLASSES_AT, GRADCAP, GRADCAP_AT, HEADPHONES, HEADPHONES_AT, HELD_BOOK_AT, HELD_CUP_AT, WING_GRIP, HIT, NIGHTCAP_AT,
  FEET_ROW, PHOENIX, POINTER_AT, POINTER_OUT, POINTER_UP, PROPS, BALLOON, BASKET, SIZE, TAILFIRE, type Pose,
} from "./sprite";
import { countryMethod, type Place } from "../shared/places";
import { BACK_HOME, DIZZY, DIZZY_AFTER, FIRE_OUT, GARDEN_BLOOM, GARDEN_DEAD, GOLD_LINES, COIN_LINES, INGOT_LINES, DIAMOND_LINES, GARDEN_GROW, GARDEN_PLANT, ON_FIRE, PICKUP, POKED, THROWN, fresh, idleLine } from "./lines";
import { BAG, BAG_AT, CAN, CAN_AT, addGrown, deadPalette, flowerPalette, flowerRows, LAST_STAGE, POT_H, POT_W, readFlower, stageAt, STRAW_HAT, STRAW_HAT_AT } from "./garden";
import { isMethod, prayerTimes, type MethodId, type PrayerName } from "../shared/prayer";
import { startTour, stopTour, tourActive, tourDone, tourEl, tourSaw, tourWaits } from "./tour";
import { savedSkin, skinPalette, SKINS, SUPPORTER_KEY, wearSkin } from "./skins";
import { COIN, COIN_EDGE, CROWN, CROWN_AT, CROWN_PIVOT, DIAMOND_LAMP, DIAMOND_WOOD, GEM, GOLD_LAMP, GOLD_WOOD, INGOT, PRISM, diamondPerch, goldPerch } from "./regal";
import { t } from "../shared/i18n";
import { earned, growth } from "../shared/reward";

/**
 * Kiwiti's patch of desk: a small transparent window above the taskbar.
 *
 * He lives quietly here: sits, reads a tiny book, perches on a stick, plays
 * with a ball, preens, naps, now and then floats off in a balloon. Ctrl+click him for
 * Spotlight; hold for the toolbox.
 *
 * Cheap by design: one 72x60 canvas, repainted only when something changes
 * (a blink every few seconds, a few frames a second while he walks). No
 * render loop, no WebGL; all timers stop while he's hidden.
 */

const inTauri = "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  if (!inTauri) return undefined;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// ---------------------------------------------------------------- scene

const SW = 72;
const SH = 60;
const GROUND_Y = SH - 22; // bird top when standing on the desk
const PERCH_X = 3;
const PERCH_H = 16;
const PERCH_Y = SH - PERCH_H - 21; // bird top when on the perch bar
const MIN_X = 16;
const MAX_X = SW - 23;
const HOME_X = SW - 27;

const canvas = document.createElement("canvas");
canvas.width = SW;
canvas.height = SH;
const ctx = canvas.getContext("2d")!;

const bubble = document.createElement("div");
bubble.className = "bubble";
const bubbleText = document.createElement("div");
bubbleText.className = "text";
const tail = document.createElement("i");
const more = document.createElement("b");
more.textContent = "▾";
bubble.append(bubbleText, more, tail);
const root = document.getElementById("root")!;
const pmenu = document.createElement("div");
pmenu.className = "pmenu";
const orbit = document.createElement("div");
orbit.className = "orbit";
root.append(canvas, bubble, pmenu, orbit, tourEl);

const style = document.createElement("style");
style.textContent = `
  #root { position: relative; height: 100%; overflow: hidden; }
  canvas { position: absolute; image-rendering: pixelated; }
  .bubble { position: absolute; display: none; background: #fffaf0; color: #23301f; pointer-events: none;
            font-family: "Pixelify Sans", monospace; font-weight: 500; white-space: pre; }
  .bubble.on { display: block; }
  .bubble .text span { visibility: hidden; }
  .bubble b { position: absolute; right: 3px; bottom: 0; font-weight: 500; color: #3f8a26; visibility: hidden;
              animation: blink .9s steps(1) infinite; }
  .bubble.more b { visibility: visible; }
  .bubble i { position: absolute; display: block; }
  @keyframes blink { 50% { opacity: 0; } }
  .pmenu { position: absolute; display: none; background: #fffaf0; color: #2b2335; white-space: pre;
           font-family: "Pixelify Sans", monospace; font-weight: 500; user-select: none; cursor: default; }
  .pmenu.on { display: block; }
  .pmenu div:hover { background: #e3f3d6; box-shadow: inset 3px 0 0 #3f9a36; }
  .pmenu div.off { color: #b3ab98; }
  .pmenu div.off:hover { background: none; }
  .pmenu hr { border: 0; background: repeating-linear-gradient(90deg, #e9dfc8 0 4px, transparent 4px 8px); }
  .orbit button { position: absolute; padding: 0; border: 0; border-radius: 50%; cursor: pointer; line-height: 1;
                  display: grid; place-items: center; background: radial-gradient(circle at 35% 30%, #fffef8, #e4f5c6 70%, #cdeca0);
                  box-shadow: 0 0 0 2px #1f3d1a, 0 3px 0 2px rgba(31,61,26,.28);
                  transform: scale(.2) translateY(30%); opacity: 0;
                  transition: transform .26s cubic-bezier(.3,1.7,.5,1), opacity .16s, background .15s; }
  .orbit.on button { transform: none; opacity: 1; }
  .orbit.on button:hover { transform: translateY(-2px) scale(1.12); background: radial-gradient(circle at 35% 30%, #ffffff, #c9f27c); }
`;
document.head.appendChild(style);

type Where = "ground" | "perch" | "air";
type Fx = { kind: string; x: number; y: number; vx: number; vy: number; life: number };

const kiwi = {
  x: HOME_X,
  y: GROUND_Y,
  face: -1 as 1 | -1, // 1 = right
  where: "ground" as Where,
  pose: restPose(),
  blink: false,
  hidden: false,
};
const props = {
  perch: false,
  apple: null as null | { x: number; y: number; bite: number; gold?: boolean },
  book: null as null | { x: number; page: number },
  ball: null as null | { x: number },
  phone: null as null | number, // frame while he texts
  glass: null as null | { x: number; level: number },
  pad: null as null | { x: number; page: number },
  balloon: null as null | { x: number; y: number; sway: number },
  /** The cloud he climbs down from, and how far its rope reaches (art px). */
  rope: null as null | { y: number; len: number },
  candy: null as null | { x: number; y: number },
};
/** Chubby Kiwiti (three candies in half an hour): until when, and the gym reps so far. */
let chubby: null | { until: number; reps: number; target: number } = null;
/** How he looks while chubby or buff; null = his usual self. */
let fat: null | { face: FatFace; arms: FatArms; rot: number; dx: number; dy: number; buff: number | null } = null;
/** Where the ball was last drawn (art px), for clicks and the bubble. */
let fatBox = { x: 0, y: 0, w: 0, h: 0 };
/** What he has on for reading: big glasses and a book in his wings. (The
 * teacher's cap and pointer come with the tour.) */
const wear = {
  glasses: false,
  book: null as null | { cover: string; open: boolean; page: number },
  /** A mug in his wing: coffee or tea, at his chest or up at his beak. */
  cup: null as null | { tea: boolean; sip: boolean },
};
let fx: Fx[] = [];
/** The stick at a screen edge while he's away on it (art pixels; `off` 1 = tucked away). */
let edge: null | { rows: string[]; x: number; y: number; flip: boolean; dx: number; dy: number; off: number } = null;
/** Window position (physical px) to fly back to; set while he's away at an edge. */
let home: null | { x: number; y: number } = null;
let win = { x: 0, y: 0 };

// Screen layout: whole-device-pixel scaling keeps every pixel square.
let s = 3; // CSS px per art pixel
let left = 0;
let top = 0;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const fit = Math.min(innerWidth / SW, innerHeight / SH);
  let dev = Math.max(1, Math.floor(fit * dpr + 0.01));
  // Never taller or wider than the window, or his head gets cut off.
  while (dev > 1 && (SH * dev) / dpr > innerHeight + 0.5) dev--;
  while (dev > 1 && (SW * dev) / dpr > innerWidth + 0.5) dev--;
  s = dev / dpr;
  left = Math.round((innerWidth - SW * s) / 2);
  top = Math.round(innerHeight - SH * s);
  canvas.style.width = `${SW * s}px`;
  canvas.style.height = `${SH * s}px`;
  canvas.style.left = `${left}px`;
  canvas.style.top = `${top}px`;
  styleBubble();
  dirty();
}
addEventListener("resize", resize);
// The window can be resized from Rust (or move to a screen with another
// scale) without a resize event reaching the page; watch for both.
new ResizeObserver(() => resize()).observe(document.documentElement);
function watchDpr() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
    "change",
    () => {
      resize();
      watchDpr();
    },
    { once: true },
  );
}
watchDpr();

let frame = 0;
/** On battery: effects and the music nod tick slower. */
let saver = false;
function setSaver(on: boolean) {
  saver = on;
  if (listening) onPlaying(true);
}
// Before the first frame: his colours, and a repaint if another window changes them.
let skinNow = savedSkin();
wearSkin(() => ((skinNow = savedSkin()), shimmer(), dirty()));

// ---- supporter skins shimmer: a band of light sweeps over him every few seconds
let shineAt = -40;
let shineTimer = 0;
const SHINY = new Set(["G", "H", "S", "D", "Y", "N", "T", "U"]);
function shimmer() {
  const on = !!SKINS[skinNow].shimmer;
  if (on && !shineTimer)
    shineTimer = window.setInterval(() => {
      if (!visible || kiwi.hidden) return;
      shineAt = shineAt > SIZE + 10 ? -40 : shineAt + 1;
      glints = glints.filter((g) => ++g.t < GLINT_SIZE.length);
      // Golden and Diamond Kiwiti sparkle all over, Diamond's gem circles him.
      if (regal() && Math.random() < (skinNow === "diamond" ? 0.09 : 0.06)) glint(kiwi.x + rand(0, SIZE), kiwi.y + rand(-2, 20));
      if (skinNow === "diamond") gemTurn += 0.09;
      if (glints.length || skinNow === "diamond" || (shineAt > -6 && shineAt < SIZE + 6)) dirty();
    }, 70);
  else if (!on && shineTimer) (window.clearInterval(shineTimer), (shineTimer = 0));
}
shimmer();

function paintShine(rows: string[][] | string[], x: number, y: number, flip: boolean) {
  if (!shineTimer || shineAt < -6 || shineAt > SIZE + 6) return;
  ctx.fillStyle = skinNow === "golden" ? "rgba(255, 252, 220, 0.75)" : "rgba(255, 255, 255, 0.7)";
  const prism = skinNow === "diamond";
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) {
      const d = c + r * 0.5 - shineAt;
      if (!(d >= 0 && d < 3.5 && SHINY.has(row[c]))) continue;
      // Diamond Kiwiti's light splits into a little rainbow.
      if (prism) ctx.fillStyle = PRISM[Math.floor(d * 1.4) % PRISM.length];
      ctx.fillRect(x + (flip ? row.length - 1 - c : c), y + r, 1, 1);
    }
  }
}

// ---- Golden and Diamond Kiwiti's extras: a glow, sparkles, gold or crystal perches, the crown and
// the diamond that circles him, and the things his moves show off.
const regal = () => skinNow === "golden" || skinNow === "diamond";
type Glint = { x: number; y: number; t: number; ink: string };
let glints: Glint[] = [];
/** Arm length of a twinkle as it ages: a speck, a four-point star, a speck. */
const GLINT_SIZE = [0, 1, 2, 2, 1, 0];
function glint(x: number, y: number) {
  const ink = skinNow === "diamond" ? pick(PRISM) : Math.random() < 0.5 ? "#ffe27a" : "#fff6c8";
  glints.push({ x: Math.round(x), y: Math.round(y), t: 0, ink });
  dirty();
}
function paintGlints() {
  for (const g of glints) {
    const s = GLINT_SIZE[g.t] ?? 0;
    ctx.fillStyle = g.ink;
    for (let i = 1; i <= s; i++) {
      ctx.fillRect(g.x + i, g.y, 1, 1);
      ctx.fillRect(g.x - i, g.y, 1, 1);
      ctx.fillRect(g.x, g.y + i, 1, 1);
      ctx.fillRect(g.x, g.y - i, 1, 1);
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(g.x, g.y, 1, 1);
  }
}
let gemTurn = 0;
/** The crown mid-toss, a flipped coin, gold bars on the desk. */
let crownUp: { dy: number; turn: number } | null = null;
let coin: { x: number; y: number; edge: boolean } | null = null;
let ingots = 0;
let ingotX = 0;

const rgba = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)}, ${a})`;

/** Behind him: a soft glow (gold, or slowly cycling prism) and the far half of the gem's orbit. In front: the near half. */
function paintAura(front: boolean) {
  if (!regal()) return;
  const cx = Math.round(kiwi.x) + SIZE / 2;
  const cy = Math.round(kiwi.y) + 12;
  if (!front) {
    const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 700);
    const c = skinNow === "diamond" ? PRISM[Math.floor(Date.now() / 1500) % PRISM.length] : "#ffd84a";
    const g = ctx.createRadialGradient(cx, cy, 3, cx, cy, 17);
    g.addColorStop(0, rgba(c, 0.2 + 0.12 * pulse));
    g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - 17, cy - 17, 34, 34);
  }
  if (skinNow === "diamond") {
    const s = Math.sin(gemTurn);
    if (s >= 0 === front) paint(ctx, GEM, Math.round(cx + Math.cos(gemTurn) * 15) - 1, Math.round(cy - 3 + s * 4) - 1);
  }
}

/** Art turned by `ang` about its (pc, pr), placed at (ox, oy) on him (art faces right). */
function paintTurned(rows: string[], pc: number, pr: number, ox: number, oy: number, ang: number) {
  const flip = kiwi.face < 0;
  const pal = skinPalette(skinNow);
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const bx = Math.round(kiwi.x);
  const by = Math.round(kiwi.y);
  for (let r = 0; r < rows.length; r++)
    for (let c = 0; c < rows[r].length; c++) {
      const ch = rows[r][c];
      if (ch === ".") continue;
      let x = ox + Math.round((c - pc) * cos - (r - pr) * sin);
      const y = oy + Math.round((c - pc) * sin + (r - pr) * cos);
      if (flip) x = SIZE - 1 - x;
      ctx.fillStyle = pal[ch];
      ctx.fillRect(bx + x, by + y, 1, 1);
    }
}

const crownOn = () => skinNow === "diamond" && !tourActive() && !garden.hat && !listening && !isNight();

/** Diamond's crown. */
function paintRegal(p: Pose) {
  if (crownOn()) {
    if (crownUp) paintTurned(CROWN, CROWN_PIVOT.c, CROWN_PIVOT.r, CROWN_AT.x + CROWN_PIVOT.c + p.hx, CROWN_AT.y + CROWN_PIVOT.r + p.hy - crownUp.dy, crownUp.turn);
    else paintOn(CROWN, CROWN_AT.x + p.hx, CROWN_AT.y + p.hy);
  }
}

/** His wood, re-inked gold or crystal for the supporter looks. */
const woodInk = () =>
  skinNow === "diamond" ? { ...inkNow(), ...DIAMOND_WOOD } : skinNow === "golden" ? { ...inkNow(), ...GOLD_WOOD } : inkNow();

function dirty() {
  if (!frame) frame = requestAnimationFrame(paintScene);
}

/** Where the mouse is, in art px of this window, while it's near him (kiwi://look). */
let look: { x: number; y: number } | null = null;

function shownPose(): Pose {
  const p = { ...kiwi.pose };
  // His eyes follow the mouse when it's near and he's just sitting there.
  if (look && p.eyes === "open" && p.hx === 0 && p.hy === 0 && kiwi.where !== "air" && !phoenix) {
    const eyeX = kiwi.x + (kiwi.face > 0 ? 12 : SIZE - 12);
    const eyeY = kiwi.y + 6;
    const ahead = (look.x - eyeX) * kiwi.face;
    const dy = look.y - eyeY;
    if (dy < -8 && Math.abs(look.x - eyeX) < 40) p.eyes = "up";
    else if (dy > 12) p.eyes = "down";
    if (ahead > 10) p.hx = 1;
    else if (ahead < -14) p.hx = -1;
  }
  p.hy += bob;
  if (kiwi.blink && p.eyes === "open") p.eyes = "closed";
  return p;
}

let sentRects = "";
/** Desk things drawn this frame (art px), kept clear of the island. */
const deskKeep: number[][] = [];
function paintScene() {
  frame = 0;
  ctx.clearRect(0, 0, SW, SH);
  // His desk things stay at home while he's off at an edge.
  const atHome = !home && !carried;
  if (atHome && props.perch) {
    if (phoenix) paint(ctx, rod(PERCH_H + 2), PERCH_X - 1, SH - PERCH_H - 2);
    else if (regal()) paint(ctx, (skinNow === "diamond" ? diamondPerch : goldPerch)(PERCH_H), PERCH_X - 1, SH - PERCH_H - 2);
    else paint(ctx, perch(PERCH_H), PERCH_X, SH - PERCH_H);
  }
  if (edge) {
    const e = edge;
    paint(ctx, e.rows, e.x + Math.round(e.dx * e.off), e.y + Math.round(e.dy * e.off), e.flip, woodInk());
  }
  if (onFire) paintFire(false);
  deskKeep.length = 0;
  const lamp = atHome && deskLife ? lampState() : null;
  if (lamp) paintLamp(lamp === "on");
  if (atHome && !phoenix && (garden.on || garden.dead)) paintGarden();
  if (atHome && props.book) paint(ctx, props.book.page ? PROPS.book2 : PROPS.book, props.book.x, SH - 5);
  if (atHome && props.ball) paint(ctx, PROPS.ball, Math.round(props.ball.x), SH - 4);
  const flip = kiwi.face < 0;
  if (props.glass && !carried) paint(ctx, PROPS[`glass${props.glass.level}`], props.glass.x, SH - 6);
  if (atHome && props.pad) paint(ctx, props.pad.page ? PROPS.pad2 : PROPS.pad, props.pad.x, SH - 5);
  if (props.balloon && !kiwi.hidden) paintBalloon(flip, false);
  if (!kiwi.hidden && phoenix) {
    const bx = Math.round(kiwi.x);
    const by = Math.round(kiwi.y);
    const p = kiwi.pose;
    paint(ctx, TAILFIRE[flame % 2], flip ? bx + SIZE : bx - 7, by + 16, flip, PHOENIX);
    paint(ctx, bird(shownPose()), bx, by, flip, PHOENIX);
    paint(ctx, CREST[flame % 3], flip ? bx + SIZE - (p.hx + 5) - 8 : bx + p.hx + 5, by + p.hy - 4, flip, PHOENIX);
  } else if (!kiwi.hidden && fat) paintFat();
  else if (!kiwi.hidden && splat) {
    // Cartoon crash: upside down, head in the floor, feet kicking the air, stars round his head.
    const flipped = bird(shownPose()).map((r) => r.join("")).reverse();
    let top = 0;
    while (top < flipped.length - 1 && !/[^.]/.test(flipped[top])) top++;
    let end = flipped.length - 1;
    while (end > top && !/[^.]/.test(flipped[end])) end--;
    const rows = flipped.slice(top, end + 1);
    const bx = Math.round(kiwi.x);
    const base = Math.round(kiwi.y) + FEET_ROW + 1;
    paint(ctx, rows, bx, base - rows.length + splatDrop, flip);
    if (splatStars) {
      const hx = flip ? bx + SIZE - 13 : bx + 12;
      for (let k = 0; k < 3; k++) {
        const a = splatT * 0.45 + (k * Math.PI * 2) / 3;
        paint(ctx, STAR3, Math.round(hx + Math.cos(a) * 8) - 1, Math.round(base - 5 + Math.sin(a) * 2) - 1);
      }
    }
  } else if (!kiwi.hidden) {
    const rows = bird(shownPose());
    paintAura(false);
    paint(ctx, rows, Math.round(kiwi.x), Math.round(kiwi.y), flip);
    paintShine(rows, Math.round(kiwi.x), Math.round(kiwi.y), flip);
    paintAura(true);
  }
  if (onFire) paintFire(true);
  if (props.balloon && !kiwi.hidden) paintBalloon(flip, true);
  if (props.rope && !kiwi.hidden) {
    const rx = ropeX();
    paint(ctx, CLOUD, rx - 6, Math.round(props.rope.y));
    ctx.fillStyle = "#7a4a24";
    ctx.fillRect(rx, Math.round(props.rope.y) + 5, 1, Math.max(0, Math.round(props.rope.len)));
  }
  if (!kiwi.hidden && !phoenix && !fat && !carried && !splat) paintWear();
  if (props.phone !== null && !kiwi.hidden)
    paint(ctx, props.phone ? PROPS.phone2 : PROPS.phone, Math.round(kiwi.x) + (flip ? 6 : 14), Math.round(kiwi.y) + 13);
  if (props.candy) paint(ctx, PROPS.candy, Math.round(props.candy.x), Math.round(props.candy.y));
  if (props.apple) {
    const a = props.apple;
    const raw = [PROPS.apple, PROPS.apple1, PROPS.apple2, PROPS.apple3][a.bite];
    // A golden apple: the treat for a finished focus round.
    const art = a.gold ? recolor(recolor(raw, "j", "a"), "J", "A") : raw;
    paint(ctx, art, Math.round(a.x), Math.round(a.y) + 7 - art.length);
  }
  for (const f of fx) paint(ctx, PROPS[f.kind], Math.round(f.x), Math.round(f.y));
  if (coin) paint(ctx, coin.edge ? COIN_EDGE : COIN, coin.x, coin.y);
  if (ingots) {
    paint(ctx, INGOT, ingotX, SH - 4);
    if (ingots > 1) paint(ctx, INGOT, ingotX + 6, SH - 4);
    if (ingots > 2) paint(ctx, INGOT, ingotX + 3, SH - 7);
  }
  paintGlints();
  for (const f of feathers) paint(ctx, PROPS.feather, Math.round(f.x), Math.round(f.y), f.flip);
  if (ring) {
    ctx.fillStyle = ring.r < 10 ? "#fff6c8" : ring.r < 20 ? "#ffd23f" : "#ff8a1a";
    for (let a = 0; a < 48; a++) {
      const t = (a / 48) * Math.PI * 2;
      ctx.fillRect(Math.round(ring.x + Math.cos(t) * ring.r), Math.round(ring.y + Math.sin(t) * ring.r * 0.8), 1, 1);
    }
  }
  placeBubble();
  placeTour();

  // Tell the shell where he is, so clicks land on him and pass through elsewhere.
  const hx = flip ? SIZE - HIT.x - HIT.w : HIT.x;
  const r = kiwi.hidden
    ? []
    : fat
      ? [[left + (fatBox.x + 2) * s, top + fatBox.y * s, (fatBox.w - 4) * s, fatBox.h * s].map(Math.round)]
      : [[left + (kiwi.x + hx) * s, top + (kiwi.y + HIT.y) * s, HIT.w * s, HIT.h * s].map(Math.round)];
  // Falling feathers in the phoenix's game can be clicked.
  for (const f of feathers) r.push([left + (f.x - 2) * s, top + (f.y - 2) * s, 8 * s, 10 * s].map(Math.round));
  if (menuOpen) {
    const b = Math.ceil(border);
    r.push([pmenu.offsetLeft - b, pmenu.offsetTop - b, pmenu.offsetWidth + 2 * b, pmenu.offsetHeight + 2 * b]);
  }
  if (tourShown()) {
    const b = Math.ceil(border);
    r.push([tourEl.offsetLeft - b, tourEl.offsetTop - b, tourEl.offsetWidth + 2 * b, tourEl.offsetHeight + 2 * b]);
  }
  // While the favourites are out, he and his circles plus a margin are one
  // "ghost" zone, so the gaps between them don't count as leaving.
  if (orbitOpen && r.length && orbit.children.length) {
    let [x0, y0, x1, y1] = [r[0][0], r[0][1], r[0][0] + r[0][2], r[0][1] + r[0][3]];
    for (const el of orbit.children as HTMLCollectionOf<HTMLElement>) {
      x0 = Math.min(x0, el.offsetLeft);
      y0 = Math.min(y0, el.offsetTop);
      x1 = Math.max(x1, el.offsetLeft + el.offsetWidth);
      y1 = Math.max(y1, el.offsetTop + el.offsetHeight);
    }
    const m = Math.round(clamp(6 * s, 14, 26));
    r.push([x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m].map(Math.round));
  }
  // His desk things, so the island sits clear of them.
  const avoid = deskKeep.map(([x, y, w, h]) => [left + x * s, top + y * s, w * s, h * s].map(Math.round));
  const key = JSON.stringify([r, avoid]);
  if (key !== sentRects) {
    sentRects = key;
    invoke("set_hit_rects", { rects: r, avoid });
  }
}

/** Chubby (or buff) Kiwiti: front-facing, sitting on the desk, maybe mid-roll. */
function paintFat() {
  const f = fat!;
  const face = kiwi.blink && f.face === "open" ? "closed" : f.face;
  let rows = f.buff !== null ? buffKiwi(f.buff) : fatKiwi(face, f.arms);
  for (let i = 0; i < f.rot; i++) rows = rot90(rows);
  rows = trim(rows);
  const w = rows[0].length;
  const cx = clamp(Math.round(kiwi.x) + 12 + f.dx, Math.ceil(w / 2), SW - Math.ceil(w / 2));
  fatBox = { x: Math.round(cx - w / 2), y: SH - 1 - rows.length + f.dy, w, h: rows.length };
  paint(ctx, rows, fatBox.x, fatBox.y);
}

/** Draws art that sits on him at (ox, oy) in his 24x24 frame, following his facing. */
function paintOn(rows: string[], ox: number, oy: number) {
  const flip = kiwi.face < 0;
  const x = Math.round(kiwi.x) + (flip ? SIZE - ox - rows[0].length : ox);
  paint(ctx, rows, x, Math.round(kiwi.y) + oy, flip);
}

function paintWear() {
  const p = shownPose();
  const b = wear.book;
  if (b) paintOn(recolor(b.open ? (b.page ? PROPS.book2 : PROPS.book) : CLOSED_BOOK, b.cover), HELD_BOOK_AT.x, HELD_BOOK_AT.y);
  const c = wear.cup;
  if (c) {
    const at = c.sip ? HELD_CUP_AT.sip : HELD_CUP_AT.rest;
    paintOn(c.tea ? PROPS.tea : PROPS.mug, at.x + p.hx * (c.sip ? 1 : 0), at.y + (c.sip ? p.hy : 0));
    paintOn(WING_GRIP, at.x - 1, at.y + 2 + (c.sip ? p.hy : 0));
  }
  const teaching = tourActive();
  if (wear.glasses || teaching) paintOn(glasses(p.eyes), GLASSES_AT.x + p.hx, GLASSES_AT.y + p.hy);
  if (listening && !teaching) paintOn(HEADPHONES, HEADPHONES_AT.x + p.hx, HEADPHONES_AT.y + p.hy);
  if (teaching) paintOn(GRADCAP, GRADCAP_AT.x + p.hx, GRADCAP_AT.y + p.hy);
  else if (garden.hat) paintOn(STRAW_HAT, STRAW_HAT_AT.x + p.hx, STRAW_HAT_AT.y + p.hy);
  else if (isNight() && !listening) paintOn(PROPS.cap, NIGHTCAP_AT.x + p.hx, NIGHTCAP_AT.y + p.hy);
  // The stick points up at the card, or out at you while he waits for you to try something.
  if (teaching) {
    const at = tourWaits() ? "out" : "up";
    paintOn(at === "up" ? POINTER_UP : POINTER_OUT, POINTER_AT[at].x, POINTER_AT[at].y);
  }
  if (regal() && !teaching) paintRegal(p);
  if (garden.tool === "can") paintOn(CAN, CAN_AT.x, CAN_AT.y + (garden.pour ? 1 : 0));
  if (garden.tool === "bag") paintOn(BAG, BAG_AT.x, BAG_AT.y);
  if (garden.pour) paintStream();
}

/** Water (or compost) arcing from what he holds down into the pot. */
function paintStream() {
  const flip = kiwi.face < 0;
  const can = garden.pour === 1;
  const [art, at, tip] = can ? [CAN, CAN_AT, { c: 9, r: 1 }] : [BAG, BAG_AT, { c: 5, r: 1 }];
  const w = art[0].length;
  const sx = flip ? kiwi.x + SIZE - at.x - w + (w - 1 - tip.c) : kiwi.x + at.x + tip.c;
  const sy = kiwi.y + at.y + tip.r + (can ? 1 : 0);
  const tx = POT_X + 6;
  const ty = SH - POT_H + 1;
  ctx.fillStyle = can ? "#7fd3ff" : "#7a4a24";
  for (let i = 0; i < 7; i++) {
    const u = (garden.t * 0.18 + i / 7) % 1;
    ctx.fillRect(Math.round(sx + (tx - sx) * u), Math.round(sy + (ty - sy) * u * u), 1, can ? 2 : 1);
  }
}

// ---------------------------------------------------------------- tour

const tourShown = () => tourActive() && !kiwi.hidden && !menuOpen && !orbitOpen;

/** The tour card sits just over his head (clear of his cap); it steps aside for the menu and favourites. */
function placeTour() {
  if (!tourActive()) return;
  tourEl.classList.toggle("hide", !tourShown());
  const sa = safeArea();
  const w = Math.min(sa.r - sa.l, Math.round(70 * s));
  const head = headTop();
  tourEl.style.width = `${w}px`;
  tourEl.style.left = `${Math.round(clamp(left + head.x * s - w / 2, sa.l, sa.r - w))}px`;
  const over = top + (head.y - 7) * s - tourEl.offsetHeight;
  tourEl.style.top = `${Math.round(Math.max(sa.t, over))}px`;
}

function showMeAround() {
  if (tourActive() || kiwi.hidden) return;
  if (orbitOpen) hideOrbit();
  bubbleDone();
  startTour({
    mod: () => ({ ctrl: "Ctrl", alt: "Alt", shift: "Shift" })[clickModifier] ?? "",
    act: (what) => (what === "toolbox" ? openToolbox() : void invoke("open_settings_page", { page: "phone" })),
    changed: dirty,
  });
  run(() => sit(4000), next);
}

function openToolbox() {
  tourSaw("toolbox");
  void invoke("open_toolbox");
}

/** Where the rope hangs: just in front of his chest, where his wings grip it. */
function ropeX() {
  return Math.round(kiwi.x) + (kiwi.face > 0 ? 15 : 8);
}

/** Head-top centre in art pixels, for the bubble and effects. */
function headTop() {
  if (fat) return { x: fatBox.x + fatBox.w / 2, y: fatBox.y + 2 };
  const x = kiwi.x + kiwi.pose.hx * kiwi.face + (kiwi.face > 0 ? 11 : 12);
  return { x, y: kiwi.y + kiwi.pose.hy + 1 };
}

// ---------------------------------------------------------------- timing

const CANCEL = Symbol("cancel");
const pending = new Map<number, (e: unknown) => void>();
let token = 0;

/** A pause inside an activity. Cancelled (rejects) when something else takes over. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = window.setTimeout(() => {
      pending.delete(id);
      resolve();
    }, ms);
    pending.set(id, reject);
  });
}

function cancel() {
  token++;
  splat = false;
  crownUp = coin = null;
  ingots = 0;
  for (const [id, reject] of pending) {
    clearTimeout(id);
    reject(CANCEL);
  }
  pending.clear();
}

/** Runs one activity or reaction; when it ends by itself, `then` picks what's next. */
let igniting = false;
function run(job: () => Promise<void>, then: () => void = next) {
  // Mid-transformation nothing else may interrupt (you're usually still
  // clicking him when it starts).
  if (igniting) return;
  // A chubby bird can't do much: only his own routine.
  if (chubby && !FAT_JOBS.has(job)) return;
  cancel();
  // A hop or a peekaboo cut short leaves him above or below the desk; on the
  // ground he always starts the next thing standing on it.
  if (kiwi.where === "ground") kiwi.y = GROUND_Y;
  const t = token;
  job().then(
    () => t === token && then(),
    (e) => {
      if (e === CANCEL) return;
      console.error(e);
      if (t === token) window.setTimeout(then, 5000);
    },
  );
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// Blinking runs on its own slow timer.
let blinkTimer = 0;
function blinkSoon() {
  clearTimeout(blinkTimer);
  blinkTimer = window.setTimeout(() => {
    if (kiwi.pose.eyes !== "open") return blinkSoon();
    kiwi.blink = true;
    dirty();
    window.setTimeout(() => {
      kiwi.blink = false;
      dirty();
      blinkSoon();
    }, 150);
  }, rand(2500, 6500));
}

// Effects (hearts, z's, "!") drift on a ticker that only runs while there are some.
let fxTimer = 0;
function addFx(kind: string, x: number, y: number, vy = -0.6, life = 10, vx = 0) {
  fx.push({ kind, x, y, vx, vy, life });
  dirty();
  if (!fxTimer) fxTimer = window.setInterval(stepFx, saver ? 200 : 120);
}
function stepFx() {
  for (const f of fx) {
    f.x += f.vx;
    f.y += f.vy;
    f.life--;
  }
  fx = fx.filter((f) => f.life > 0);
  if (!fx.length) {
    clearInterval(fxTimer);
    fxTimer = 0;
  }
  dirty();
}
function clearFx() {
  fx = [];
  clearInterval(fxTimer);
  fxTimer = 0;
}

// ---------------------------------------------------------------- moves

function setPose(p: Partial<Pose>) {
  kiwi.pose = { ...restPose(), ...p };
  dirty();
}

function faceTo(x: number) {
  if (Math.round(x) !== Math.round(kiwi.x)) kiwi.face = x > kiwi.x ? 1 : -1;
}

/** Waddles along the desk, a pixel per step. */
async function walkTo(x: number) {
  x = Math.round(clamp(x, MIN_X, MAX_X));
  if (kiwi.where !== "ground") await flyDown();
  faceTo(x);
  let step = false;
  while (Math.round(kiwi.x) !== x) {
    kiwi.x += Math.sign(x - kiwi.x);
    step = !step;
    setPose({ feet: step ? "stepA" : "stepB", hy: step ? 1 : 0 });
    await wait(150);
  }
  setPose({});
}

async function flyTo(x: number, y: number, where: Where) {
  const sx = kiwi.x;
  const sy = kiwi.y;
  faceTo(x);
  kiwi.where = "air";
  const n = Math.max(8, Math.round(Math.hypot(x - sx, y - sy) / 2));
  sfx.flap(Math.min(5, Math.ceil(n / 8)));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    kiwi.x = sx + (x - sx) * t;
    kiwi.y = sy + (y - sy) * t - Math.sin(Math.PI * t) * 7;
    setPose({ wings: i % 2 ? "up" : "down", feet: "tuck" });
    await wait(70);
  }
  kiwi.x = x;
  kiwi.y = y;
  kiwi.where = where;
  setPose({ wings: "up" });
  await wait(90);
  setPose({});
}

async function flyToPerch() {
  if (!props.perch) {
    props.perch = true;
    dirty();
    await wait(500);
  }
  // Feet over the middle of the bar (the sprite's feet sit off-centre).
  await flyTo(PERCH_X + 8 - 13, PERCH_Y, "perch");
  kiwi.face = 1; // hops round to look out over the desk
  kiwi.x = PERCH_X + 8 - 10;
  dirty();
}

async function flyDown(x = rand(MIN_X + 4, MAX_X)) {
  await flyTo(Math.round(x), GROUND_Y, "ground");
  if (props.perch) {
    await wait(800);
    props.perch = false;
    dirty();
  }
}

/** Small signs of life while sitting: glance round, look up, fluff. */
async function fidget() {
  const r = Math.random();
  if (r < 0.35) {
    kiwi.face = kiwi.face > 0 ? -1 : 1;
    dirty();
  } else if (r < 0.55) {
    setPose({ eyes: "up" });
    await wait(rand(900, 1800));
    setPose({});
  } else if (r < 0.7) {
    setPose({ eyes: "down", hy: 1, hx: 1 });
    await wait(rand(800, 1500));
    setPose({});
  } else if (r < 0.82) {
    setPose({ fluff: true, eyes: "closed" });
    await wait(500);
    setPose({});
  }
}

// ---------------------------------------------------------------- activities

// ---------------------------------------------------------------- this is fine

/** Three or more tasks open: the room burns, he sips his coffee. */
let onFire = false;
let fireT = 0;
const FIRE = ["#7a1c0c", "#d8401a", "#ff8a1f", "#ffd34a", "#fff2b0"];
/** Pixel flames: a back row behind him (front = false) and low licks in front. */
function paintFire(front: boolean) {
  const t = fireT;
  const hash = (x: number, k: number) => {
    const v = Math.sin(x * 12.9898 + k * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const bx = Math.round(kiwi.x);
  for (let x = 0; x < SW; x++) {
    const nearHim = x > bx - 2 && x < bx + SIZE - 2;
    // Behind: tall flames everywhere but right where he sits. In front: short ones at the sides.
    if (front && (nearHim || (x > 10 && x < SW - 10))) continue;
    const base = front ? 4 : nearHim ? 6 : 14;
    const wave = Math.sin(x * 0.7 + t * 0.9) * 2 + Math.sin(x * 0.31 - t * 1.3) * 3;
    const h = Math.max(2, Math.round(base + wave + hash(x, Math.floor(t)) * 4));
    for (let y = 0; y < h; y++) {
      const k = y / h;
      const c = k < 0.25 ? FIRE[1] : k < 0.55 ? FIRE[2] : k < 0.85 ? FIRE[3] : FIRE[4];
      ctx.fillStyle = y === h - 1 && hash(x, t) < 0.5 ? FIRE[2] : c;
      ctx.fillRect(x, SH - 1 - y, 1, 1);
    }
    if (!front) {
      ctx.fillStyle = FIRE[0];
      ctx.fillRect(x, SH - 1, 1, 1);
    }
  }
  if (!front) {
    // Smoke drifting up near the top.
    ctx.fillStyle = "rgba(60,56,60,0.55)";
    for (let i = 0; i < 9; i++) {
      const sx = Math.round((i * 9 + t * 1.5) % SW);
      const sy = Math.round(8 + ((i * 7 + t * 0.6) % 18));
      ctx.fillRect(sx, sy, 3, 2);
      ctx.fillRect(sx + 1, sy - 1, 2, 1);
    }
  }
}

async function thisIsFine() {
  if (kiwi.where !== "ground") await flyDown(HOME_X);
  await walkTo(HOME_X);
  onFire = true;
  const ticker = window.setInterval(() => {
    fireT += 1;
    dirty();
  }, saver ? 240 : 120);
  try {
    wear.cup = { tea: false, sip: false };
    kiwi.face = -1;
    setPose({ eyes: "happy" });
    sfx.rumble();
    await wait(900);
    say(fresh("fire", ON_FIRE), 3.5);
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      wear.cup = { tea: false, sip: true };
      sfx.sip();
      setPose({ eyes: "closed", hy: 0 });
      await wait(1400);
      wear.cup = { tea: false, sip: false };
      setPose({ eyes: "happy" });
      await wait(1200);
    }
  } finally {
    clearInterval(ticker);
    onFire = false;
    wear.cup = null;
    dirty();
  }
  if (Math.random() < 0.5) say(fresh("fireout", FIRE_OUT), 2.5);
  await sit(rand(6000, 12000));
}

/** While his menu is open he stays put (no flying off with it). */
async function holdStill() {
  setPose({ wings: "fold", feet: "stand" });
  while (menuOpen) await wait(250);
}

let chattedAt = Date.now();
async function sit(ms = rand(20000, 60000)) {
  setPose({});
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await wait(rand(4000, 11000));
    // Now and then a thought: never the same one twice in a row, at most every ~6 minutes.
    if (Date.now() - chattedAt > 6 * 60000 && Math.random() < 0.25 && visible && !tourActive() && !onFire) {
      chattedAt = Date.now();
      say(idleLine(), 3.5);
    }
    await fidget();
  }
}

async function stroll() {
  const target = kiwi.x + pick([-1, 1]) * rand(6, 18);
  await walkTo(target);
  await sit(rand(8000, 20000));
}

async function perchTime() {
  await flyToPerch();
  if (regal()) {
    // Showing off the fancy perch: a little shower of sparkles along the bar.
    setPose({ eyes: "happy" });
    for (let i = 0; i < 8; i++) {
      glint(PERCH_X + rand(0, 15), SH - PERCH_H + rand(-1, 3));
      await wait(110);
    }
    say(regalLine(), 2.4);
    setPose({});
  }
  const nap = Math.random() < 0.4;
  const end = Date.now() + rand(40000, 120000);
  while (Date.now() < end) {
    if (nap && Date.now() > end - 30000) {
      await doze(end - Date.now());
      break;
    }
    await wait(rand(5000, 12000));
    await fidget();
  }
  await flyDown(HOME_X - rand(0, 12));
}

// ---- a stick at the edge of the screen: he flies the whole window there

const EDGE_W = 22;

async function moveWindow(x: number, y: number) {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const { PhysicalPosition } = await import("@tauri-apps/api/dpi");
  return getCurrentWindow().setPosition(new PhysicalPosition(x, y));
}

/** Carries the window (with him flapping in it) across the screen. */
async function glide(tx: number, ty: number) {
  const sx = win.x;
  const sy = win.y;
  const dist = Math.hypot(tx - sx, ty - sy);
  const n = Math.round(clamp(dist / 28, 10, 70)); // 33 ms frames: about 0.3 to 2.3 s
  const lift = Math.min(110, dist * 0.12);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const e = t * t * (3 - 2 * t);
    win = { x: Math.round(sx + (tx - sx) * e), y: Math.round(sy + (ty - sy) * e - Math.sin(Math.PI * t) * lift) };
    void moveWindow(win.x, win.y);
    setPose({ wings: i % 4 < 2 ? "up" : "down", feet: "tuck" });
    await wait(33);
  }
}

/** The stick slides out of (or back into) the screen edge while he hovers. */
async function slideEdge(out: boolean) {
  if (!edge) return;
  for (let i = 1; i <= 6; i++) {
    edge.off = out ? 1 - i / 6 : i / 6;
    if (kiwi.where === "air") setPose({ wings: i % 2 ? "up" : "down", feet: "tuck" });
    else dirty();
    await wait(70);
  }
}

async function goToEdge(): Promise<boolean> {
  const W = await import("@tauri-apps/api/window");
  const w = W.getCurrentWindow();
  const mon = await W.currentMonitor();
  if (!mon) return false;
  const p = await w.outerPosition();
  win = { x: p.x, y: p.y };
  const dpr = window.devicePixelRatio || 1;
  const a = mon.workArea;
  const [ax, ay, aw, ah] = [a.position.x, a.position.y, a.size.width, a.size.height];
  const ww = innerWidth * dpr;
  const wh = innerHeight * dpr;
  const side = pick(["left", "right", "bottom"] as const);
  let target: { x: number; y: number };
  let stand: { x: number; y: number };
  let face: 1 | -1;
  if (side === "bottom") {
    // Somewhere along the taskbar, a good way from where he lives.
    const rows = bench(EDGE_W);
    const ex = Math.round((SW - EDGE_W) / 2);
    const ey = SH - rows.length;
    let tx = win.x;
    for (let i = 0; i < 10 && Math.abs(tx - win.x) < aw * 0.25; i++) tx = ax + rand(0, aw - ww);
    target = { x: Math.round(tx), y: Math.round(ay + ah - wh) };
    face = pick([1, -1] as const);
    stand = { x: ex + 11 - (face > 0 ? 10 : 13), y: ey - 21 };
    edge = { rows, x: ex, y: ey, flip: false, dx: 0, dy: rows.length, off: 1 };
  } else {
    // A stick poking out of the left or right edge, partway up the screen.
    const right = side === "right";
    const ex = right ? SW - EDGE_W : 0;
    const ey = SH - 16;
    const sy = ay + ah * rand(0.3, 0.7);
    target = {
      x: Math.round(right ? ax + aw - (left + SW * s) * dpr : ax - left * dpr),
      y: Math.round(sy - (top + ey * s) * dpr),
    };
    face = right ? -1 : 1;
    stand = right ? { x: ex + 9 - 13, y: ey - 20 } : { x: 12 - 10, y: ey - 20 };
    edge = { rows: branch(EDGE_W), x: ex, y: ey, flip: !right, dx: right ? EDGE_W : -EDGE_W, dy: 0, off: 1 };
  }
  home = { ...win };
  await invoke("set_away", { on: true });
  // Spots it, then off he goes.
  if (target.x !== win.x) kiwi.face = target.x > win.x ? 1 : -1;
  setPose({ eyes: "up" });
  await wait(700);
  await flyTo(clamp(kiwi.x, MIN_X, MAX_X), 16, "air");
  await glide(target.x, target.y);
  await slideEdge(true);
  await flyTo(stand.x, stand.y, "perch");
  kiwi.face = face;
  dirty();
  return true;
}

/** Flies the window back to where he lives and lands on the desk. */
async function returnHome() {
  if (!home) return;
  const h = home;
  if (kiwi.where !== "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), 16, "air");
  await slideEdge(false);
  edge = null;
  await glide(h.x, h.y);
  await moveWindow(h.x, h.y); // exactly home before it's remembered
  home = null;
  await invoke("set_away", { on: false });
  await flyDown(HOME_X - rand(0, 12));
}

async function edgeTrip() {
  if (!home && !(await goToEdge())) return sit();
  const nap = Math.random() < 0.35;
  const end = Date.now() + rand(45000, 150000);
  while (Date.now() < end) {
    if (nap && Date.now() > end - 30000) {
      await doze(end - Date.now());
      break;
    }
    await wait(rand(5000, 12000));
    await fidget();
  }
  await returnHome();
}

// ---- up and away: a balloon to the sky, or off the top corner, and back
// down on a rope from a little cloud

/** The work area of his screen and his window's size, in physical px. */
async function screenInfo() {
  const W = await import("@tauri-apps/api/window");
  const w = W.getCurrentWindow();
  const mon = await W.currentMonitor();
  if (!mon) return null;
  const p = await w.outerPosition();
  win = { x: p.x, y: p.y };
  const dpr = window.devicePixelRatio || 1;
  const a = mon.workArea;
  return { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height, ww: innerWidth * dpr, wh: innerHeight * dpr };
}

/** Moves the window in a straight line over `ms`, without his flapping. */
async function slideWindow(tx: number, ty: number, ms: number, each?: (t: number) => void) {
  const sx = win.x;
  const sy = win.y;
  const n = Math.max(1, Math.round(ms / 33));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    win = { x: Math.round(sx + (tx - sx) * t), y: Math.round(sy + (ty - sy) * t) };
    void moveWindow(win.x, win.y);
    each?.(t);
    await wait(33);
  }
}

/** Leaves home (the window may roam until he's back). */
async function leaveHome() {
  if (!inTauri || home) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const p = await getCurrentWindow().outerPosition();
  win = { x: p.x, y: p.y };
  home = { ...win };
  await invoke("set_away", { on: true });
}

/** The balloon over him, ropes behind him (drawn before the bird); the basket in front (after). */
function paintBalloon(flip: boolean, front: boolean) {
  const bx = Math.round(kiwi.x) + (flip ? 1 : -1);
  const by = Math.round(kiwi.y);
  if (front) return paint(ctx, BASKET, bx + 5, by + 17);
  paint(ctx, BALLOON, bx + 1, by - 19);
  ctx.fillStyle = "#7a4a24";
  for (const [x0, x1] of [[bx + 9, bx + 5], [bx + 14, bx + 18]]) {
    for (let y = by - 1; y < by + 17; y++) {
      const t = (y - by + 1) / 18;
      ctx.fillRect(Math.round(x0 + (x1 - x0) * t), y, 1, 1);
    }
  }
}

async function balloonRide() {
  await walkTo(clamp(kiwi.x, MIN_X + 4, MAX_X - 4));
  setPose({ eyes: "up" });
  try {
    // It puffs up around him, basket and all.
    props.balloon = { x: kiwi.x, y: kiwi.y, sway: 0 };
    for (let i = 0; i < 4; i++) {
      addFx("huff", kiwi.x + 8 + rand(-4, 4), kiwi.y - 10 + rand(-3, 3), -0.2, 5);
      await wait(220);
    }
    setPose({ eyes: "happy", wings: "up" });
    sfx.chirp();
    await wait(900);
    const b = props.balloon;
    const drift = (t: number) => Math.round(Math.sin(t / 9) * 2);
    let t = 0;
    const step = (dy: number) => {
      t++;
      b.y -= dy;
      kiwi.y = b.y;
      kiwi.x = b.x + drift(t);
      if (t % 14 === 0) addFx("fire", kiwi.x + 11, b.y - 4, 0.2, 3);
      setPose({ eyes: t % 60 < 50 ? "happy" : "closed", wings: t % 20 < 10 ? "up" : "fold" });
    };
    // A slow lift through his patch of desk...
    kiwi.where = "air";
    while (b.y > 19) {
      step(0.35);
      await wait(50);
    }
    if (inTauri) {
      // ...then the whole window drifts up off the top of the screen.
      await leaveHome();
      const a = await screenInfo();
      if (a) {
        while (win.y + a.wh > a.y - 10) {
          step(0);
          win = { x: win.x, y: Math.round(win.y - 6) };
          void moveWindow(win.x, win.y);
          await wait(33);
        }
      }
    } else {
      while (b.y > -40) {
        step(0.8);
        dirty();
        await wait(40);
      }
    }
    props.balloon = null;
    clearFx();
    kiwi.hidden = true;
    dirty();
    await wait(rand(2500, 5000));
  } finally {
    props.balloon = null;
    kiwi.hidden = false;
  }
  await ropeDown();
}

/** Flies off the top corner of the screen, then climbs back down a rope. */
async function ropeTrip() {
  const a = inTauri ? await screenInfo() : null;
  setPose({ eyes: "up" });
  await wait(700);
  if (!a) {
    await flyTo(kiwi.x, -30, "air");
  } else {
    await leaveHome();
    await flyTo(clamp(kiwi.x, MIN_X, MAX_X), 16, "air");
    const right = Math.random() < 0.5;
    await glide(right ? a.x + a.w - a.ww : a.x, a.y - a.wh);
  }
  kiwi.hidden = true;
  dirty();
  await wait(rand(2000, 4000));
  kiwi.hidden = false;
  await ropeDown();
}

/**
 * A cloud drifts down from the top of the screen with him hanging on its rope,
 * all the way to his spot; he hops off and the cloud floats away.
 */
async function ropeDown() {
  const hang = GROUND_Y - 6;
  kiwi.where = "air";
  kiwi.x = clamp(HOME_X - rand(0, 10), MIN_X, MAX_X);
  kiwi.face = pick([1, -1] as const);
  props.rope = { y: 0, len: hang + 12 - 5 };
  const grip = () => setPose({ wings: "up", feet: "tuck", eyes: pick(["open", "happy"] as const) });
  try {
    if (inTauri && home) {
      const a = await screenInfo();
      const h = home;
      kiwi.y = hang;
      grip();
      if (a) {
        win = { x: h.x, y: a.y - a.wh };
        await moveWindow(win.x, win.y);
        const ms = clamp((h.y - win.y) * 3, 1800, 4500);
        let sway = 0;
        await slideWindow(h.x, h.y, ms, (t) => {
          // A gentle swing on the way down.
          const nx = Math.round(Math.sin(t * 9) * 1.4);
          if (nx !== sway) {
            kiwi.x += nx - sway;
            sway = nx;
            dirty();
          }
        });
        kiwi.x -= sway;
      }
      await moveWindow(h.x, h.y);
      home = null;
      await invoke("set_away", { on: false });
    } else {
      // In the browser preview: down through his patch of desk.
      for (let y = -30; y <= hang; y += 2) {
        kiwi.y = y;
        props.rope.len = y + 12 - 5;
        grip();
        await wait(60);
      }
    }
    // Lets go and lands.
    await wait(300);
    kiwi.y = GROUND_Y;
    kiwi.where = "ground";
    setPose({ eyes: "happy", wings: "up" });
    sfx.thud();
    await wait(400);
    setPose({ eyes: "happy" });
    // The rope reels in and the cloud floats off.
    while (props.rope.len > 0) {
      props.rope.len -= 3;
      dirty();
      await wait(40);
    }
    while (props.rope.y > -8) {
      props.rope.y -= 1;
      dirty();
      await wait(70);
    }
    say(fresh("home", BACK_HOME), 2.5);
  } finally {
    props.rope = null;
    kiwi.where = "ground";
    kiwi.y = GROUND_Y;
    dirty();
  }
  await sit(rand(8000, 15000));
}

/** Said as he closes the book. */
const BOOK_REVIEWS = [
  "Nonsense.",
  "Interesting book.",
  "Waste of time.",
  "In my reading era.",
  "Ten out of ten. No notes.",
  "I didn't get it.",
  "Plot twist: I'm a bird.",
  "Smarter already.",
  "That ending, wow.",
  "Read it twice. Still lost.",
];

const READING: Partial<Pose> = { eyes: "down", hy: 1, hx: 1 };

/** Picks a book up in his wings (closed, then opens it). */
async function takeBook(cover: string) {
  wear.book = { cover, open: false, page: 0 };
  setPose({ wings: "up" });
  await wait(450);
  wear.book.open = true;
  setPose(READING);
}

/** Big glasses on, a book up in his wings, a few pages, a verdict. */
async function study() {
  // Room for the book in front of him.
  await walkTo(clamp(kiwi.x, MIN_X, kiwi.face > 0 ? SW - 25 : MAX_X));
  try {
    wear.glasses = true; // eyes suddenly huge
    setPose({ eyes: "open", hy: -1 });
    await wait(600);
    let cover = pick(BOOK_COVERS);
    await takeBook(cover);
    const end = Date.now() + rand(40000, 100000);
    while (Date.now() < end) {
      await wait(rand(3500, 7000));
      const r = Math.random();
      if (r < 0.55) {
        // Turns the page with a wing.
        setPose({ ...READING, wings: "up" });
        wear.book!.page = 1;
        await wait(380);
        wear.book!.page = 0;
        setPose(READING);
      } else if (r < 0.72) {
        // Not this one: shuts it, swaps it for another.
        wear.book!.open = false;
        setPose({ wings: "down" });
        await wait(500);
        wear.book = null;
        dirty();
        await wait(350);
        cover = pick(BOOK_COVERS.filter((c) => c !== cover));
        await takeBook(cover);
      } else {
        setPose({ eyes: "up" }); // thinking it over
        await wait(rand(1200, 2500));
        setPose(READING);
      }
    }
    wear.book!.open = false;
    setPose({});
    await wait(700);
    say(pick(BOOK_REVIEWS), 2.5);
    setPose({ eyes: pick(["happy", "cross", "open"] as const) });
    await wait(2000);
    wear.book = null;
    setPose({});
    await wait(600);
  } finally {
    wear.book = null;
    wear.glasses = false;
    dirty();
  }
}

async function play() {
  const bx = clamp(kiwi.x + kiwi.face * rand(14, 22) + (kiwi.face > 0 ? 8 : 0), MIN_X, SW - 6);
  props.ball = { x: bx };
  dirty();
  for (let round = 0; round < Math.round(rand(2, 5)); round++) {
    const ball = props.ball!;
    // Stand with the beak just over the ball.
    await walkTo(ball.x > kiwi.x + 12 ? ball.x - 17 : ball.x - 2);
    faceTo(ball.x);
    setPose({ beak: "open", hy: 2, hx: 1 });
    await wait(250);
    setPose({});
    let dir = kiwi.face;
    for (let i = 0; i < 7; i++) {
      if (ball.x + dir < 4 || ball.x + dir > SW - 6) dir = -dir as 1 | -1;
      ball.x += dir;
      dirty();
      await wait(90 + i * 15);
    }
    if (Math.random() < 0.5) addFx("note", headTop().x + kiwi.face * 3, kiwi.y, -0.4, 8);
    await wait(rand(1200, 3000));
  }
  await wait(rand(4000, 9000));
  props.ball = null;
  dirty();
}

async function preen() {
  for (let i = 0; i < Math.round(rand(5, 10)); i++) {
    setPose({ eyes: "closed", hx: -2, hy: 2, fluff: i % 2 === 0 });
    await wait(rand(350, 600));
    setPose({ eyes: "closed", hx: -1, hy: 1 });
    await wait(rand(250, 400));
  }
  setPose({ fluff: true });
  await wait(400);
  setPose({});
  await sit(rand(8000, 15000));
}

let zTimer = 0;
async function doze(ms = rand(60000, 180000)) {
  setPose({ eyes: "closed", fluff: true, hy: 1 });
  clearInterval(zTimer);
  zTimer = window.setInterval(() => {
    const h = headTop();
    addFx(Math.random() < 0.5 ? "z" : "Z", h.x + kiwi.face * 4, h.y - 2, -0.35, 12, kiwi.face * 0.15);
  }, 2200);
  try {
    await wait(ms);
  } finally {
    clearInterval(zTimer);
  }
  setPose({ eyes: "closed" });
  await wait(600);
  setPose({ fluff: true });
  await wait(300);
  setPose({});
}

async function nap() {
  if (kiwi.where === "ground" && Math.abs(kiwi.x - HOME_X) > 10) await walkTo(HOME_X);
  await doze();
}

async function snack() {
  const a = props.apple;
  if (!a) return;
  if (kiwi.where !== "ground") await flyDown(a.x - 15);
  // Beak over the apple.
  await walkTo(a.x > kiwi.x ? a.x - 15 : a.x - 3);
  faceTo(a.x + 3);
  for (let b = a.bite; b < 3; b++) {
    for (let i = 0; i < 3; i++) {
      setPose({ beak: "open", hy: 2, hx: 1, eyes: i === 2 ? "happy" : "open" });
      sfx.crunch();
      await wait(260);
      setPose({ hy: 1, hx: 1 });
      await wait(320);
    }
    a.bite = b + 1;
    dirty();
    await wait(rand(1200, 2200));
  }
  await wait(1200);
  props.apple = null;
  apples.push(Date.now());
  setPose({ eyes: "happy" });
  sfx.trill();
  addFx("heart", headTop().x - 2, kiwi.y - 2, -0.5, 9);
  await wait(1500);
  setPose({});
}

const apples: number[] = [];

// ---- time of day: coffee in the morning, a nightcap in the evening

/** Nightcap hours: from 9 PM until 5 AM. */
function isNight() {
  const h = new Date().getHours();
  return h >= 21 || h < 5;
}

let lastCoffee = 0;
/** Waking up: a big two-wing stretch on tiptoe, a shake, a happy chirp. */
async function morningStretch() {
  if (kiwi.where !== "ground") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  for (let i = 0; i < 2; i++) {
    kiwi.y = GROUND_Y - 2;
    setPose({ eyes: "closed", beak: "open", hy: -2, wings: "up" });
    await wait(900);
    kiwi.y = GROUND_Y;
    setPose({ eyes: "closed", wings: "down" });
    await wait(400);
  }
  for (let i = 0; i < 4; i++) {
    setPose({ eyes: "closed", fluff: true, hx: i % 2 ? 1 : -1 });
    await wait(110);
  }
  sfx.chirp();
  setPose({ eyes: "happy" });
  await wait(1500);
  setPose({});
  await sit(rand(6000, 12000));
}

/** A warm drink held in his wing: sips, a happy sigh, the odd yawn. Tea in the evening. */
async function coffee() {
  lastCoffee = Date.now();
  if (kiwi.where !== "ground") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  const tea = new Date().getHours() >= 15;
  wear.cup = { tea, sip: false };
  dirty();
  const cupX = () => headTop().x + kiwi.face * 6;
  const steam = window.setInterval(() => {
    if (wear.cup && !wear.cup.sip) addFx("huff", cupX(), kiwi.y + 9, -0.25, 7);
  }, 1500);
  try {
    const sips = Math.round(rand(3, 5));
    for (let i = 0; i < sips; i++) {
      await wait(rand(3500, 8000));
      // Up to the beak, eyes closed, a slow sip.
      wear.cup.sip = true;
      setPose({ beak: "open", hy: 1, eyes: "closed" });
      sfx.sip();
      await wait(700);
      wear.cup.sip = false;
      setPose({ eyes: "happy", fluff: i === sips - 1 });
      if (Math.random() < 0.35) addFx("heart", headTop().x - 2, kiwi.y - 2, -0.5, 8);
      await wait(900);
      setPose({});
    }
    await wait(rand(3000, 6000));
  } finally {
    clearInterval(steam);
    wear.cup = null;
    dirty();
  }
}

/** The desk lamp: lit from dusk till he turns in, off for a while after 1 AM. */
const LAMP_X = SW - 10;
function lampState(): "on" | "off" | null {
  const h = new Date().getHours();
  if (h >= 17 || h < 1) return "on";
  if (h < 5) return "off";
  return null;
}

function paintLamp(on: boolean) {
  const y = SH - PROPS.lamp.length;
  // Golden and Diamond Kiwiti get their own lamp and light colour.
  const fancy = regal() ? (skinNow === "diamond" ? DIAMOND_LAMP : GOLD_LAMP) : null;
  const tint = fancy?.glow ?? "255, 214, 120";
  if (on) {
    // A warm pool of light that fades out before the window's edge (no hard cut).
    const cx = LAMP_X + 4.5;
    const cy = y + 4;
    const r = Math.max(4, Math.min(16, cx - 0.5, SW - cx - 0.5, cy - 0.5));
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    glow.addColorStop(0, `rgba(${tint}, ${fancy ? 0.32 : 0.26})`);
    glow.addColorStop(0.5, `rgba(${tint}, ${fancy ? 0.13 : 0.1})`);
    glow.addColorStop(1, `rgba(${tint}, 0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
  paint(ctx, fancy ? (on ? fancy.on : fancy.off) : on ? PROPS.lamp : PROPS.lampOff, LAMP_X, y);
  deskKeep.push([LAMP_X, y, PROPS.lamp[0].length, PROPS.lamp.length]);
}

// ---- the desk plant: a leaf per active day (tasks, cards, focus), see shared/reward.ts
const PLANT_X = 1;
// ---------------------------------------------------------------- focus garden

/** Left of the desk: the pot. He tends it from the left end of his walk. */
const POT_X = 1;
const GARDEN_X = MIN_X;
type FocusV = {
  pomo?: { phase: string; ends: number; length: number; paused?: number | null } | null;
  watch?: { start: number; paused?: number | null } | null;
};
let focusView: FocusV | null = null;
/** While a focus timer runs: the pot is out, and grows a stage at a time as the timer goes. */
const garden = {
  on: false,
  flower: readFlower(),
  /** -1 empty pot, 0 seed ... 5 bloom: what's grown so far. */
  stage: -1,
  /** What the timer has reached: he catches the plant up to it, a stage at a time. */
  due: -1,
  synced: false,
  hat: false,
  tool: null as null | "can" | "bag",
  /** 1 water, 2 compost. */
  pour: 0,
  t: 0,
  /** Sitting by the pot, free to get up and tend it. */
  staying: false,
  /** Stopped early: the withered plant stays a moment while he mourns it. */
  dead: null as null | { flower: string; stage: number },
};
/** The focus sprint being grown, logged as a bloom or a withered flower when it ends. */
let sprint: { flower: string; kind: "pomo" | "watch"; p: number; min: number; left: number; done: boolean } | null = null;
/** The last sprint bloomed, so the break shows it in full flower (a skipped one shows nothing). */
let lastBloomed = false;
const potInk = new Map<string, Record<string, string>>();

/** How far the timer is (0..1): a Pomodoro's focus phase, or the stopwatch over 25 min. Breaks: fully grown. */
function gardenProgress(v: FocusV | null): number | null {
  if (v?.pomo) {
    if (v.pomo.phase !== "focus") return lastBloomed ? 1 : null;
    const left = v.pomo.paused ?? v.pomo.ends - Date.now();
    return clamp(1 - left / Math.max(1, v.pomo.length), 0, 1);
  }
  if (v?.watch) return clamp((v.watch.paused ?? Date.now() - v.watch.start) / (25 * 60000), 0, 1);
  return null;
}

/** Follows the sprint: a bloom when it runs out (or Count up reaches 25 min), withered if stopped early. */
function trackSprint(v: FocusV | null) {
  const pomo = v?.pomo?.phase === "focus" ? v.pomo : null;
  const watch = !v?.pomo ? v?.watch : null;
  if (pomo || watch) {
    const kind = pomo ? "pomo" : "watch";
    const p = gardenProgress(v) ?? 0;
    const min = pomo ? (pomo.length * p) / 60000 : (watch!.paused ?? Date.now() - watch!.start) / 60000;
    const left = pomo ? (pomo.paused ?? pomo.ends - Date.now()) : Infinity;
    if (sprint && (sprint.kind !== kind || p < sprint.p - 0.2)) endSprint();
    if (!sprint) (sprint = { flower: garden.flower, kind, p, min, left, done: false }), (lastBloomed = false);
    Object.assign(sprint, { p, min, left });
    if (kind === "watch" && p >= 1 && !sprint.done) {
      sprint.done = lastBloomed = true;
      addGrown({ t: Date.now(), flower: sprint.flower, min: 25, dead: false });
    }
  } else if (sprint) endSprint();
}

function endSprint() {
  const s = sprint!;
  sprint = null;
  if (s.done || s.min < 0.25) return; // already counted, or a slip of the finger (under 15 s)
  const bloomed = s.p >= 0.95 || s.left < 8000;
  lastBloomed = bloomed;
  addGrown({ t: Date.now(), flower: s.flower, min: Math.round(bloomed && s.kind === "pomo" ? s.min / s.p : s.min), dead: !bloomed });
  if (!bloomed) wither(s.flower);
}

/** It didn't make it: the plant wilts in its pot and he cries over it. */
function wither(flower: string) {
  garden.dead = { flower, stage: clamp(garden.stage, 2, LAST_STAGE) };
  dirty();
  if (visible && !carried && !menuOpen && !onFire) run(mourn);
  window.setTimeout(() => ((garden.dead = null), dirty()), 11000);
}

async function mourn() {
  await toGarden();
  setPose({ eyes: "down", wings: "fold" });
  await wait(700);
  say(fresh("garden.dead", GARDEN_DEAD), 3.2);
  for (let i = 0; i < 12; i++) {
    setPose({ eyes: "closed", hy: i % 2 });
    if (i % 2 === 0) {
      const h = headTop();
      addFx("drop", h.x + kiwi.face * 3, h.y + 6, 0.5, 7, kiwi.face * 0.25);
      addFx("drop", h.x - kiwi.face * 2, h.y + 6, 0.5, 7, -kiwi.face * 0.25);
    }
    await wait(360);
  }
  setPose({ eyes: "down", hy: 0 });
  await sit(rand(2500, 4000));
}

function gardenTick() {
  trackSprint(focusView);
  const p = gardenProgress(focusView);
  if (p === null) {
    if (garden.on) {
      garden.on = false;
      garden.synced = false;
      garden.stage = garden.due = -1;
      dirty();
    }
    return;
  }
  const due = stageAt(p);
  const started = !garden.on;
  if (started) (garden.on = true), dirty();
  // Opened mid-sprint: show it as far as it got. A fresh one starts with planting.
  if (!garden.synced) (garden.synced = true), (garden.stage = p < 0.05 ? -1 : due);
  else if (due < garden.stage - 1) garden.stage = -1; // the next round, after a bloom
  garden.due = due;
  if (garden.stage < due && !garden.dead && (garden.staying || started) && visible && !carried && !menuOpen && !onFire) run(gardenCare);
}

function paintGarden() {
  if (garden.dead) {
    const rows = flowerRows(garden.dead.flower, garden.dead.stage, true, true);
    paint(ctx, rows, POT_X, SH - rows.length, false, deadPalette(garden.dead.flower));
    deskKeep.push([POT_X, SH - rows.length, POT_W, rows.length]);
    return;
  }
  let ink = potInk.get(garden.flower);
  if (!ink) potInk.set(garden.flower, (ink = flowerPalette(garden.flower)));
  const rows = flowerRows(garden.flower, garden.stage);
  paint(ctx, rows, POT_X, SH - rows.length, false, ink);
  deskKeep.push([POT_X, SH - rows.length, POT_W, rows.length]);
}

async function toGarden() {
  if (home) await returnHome();
  if (kiwi.where !== "ground") await flyDown(GARDEN_X);
  await walkTo(GARDEN_X);
  faceTo(0);
}

/** By the pot while you focus. */
async function gardenStay() {
  await toGarden();
  garden.staying = true;
  try {
    await sit(rand(8000, 16000));
  } finally {
    garden.staying = false;
  }
}

/** Straw hat on; plant the seed, or water and feed it, and it grows a stage. */
async function gardenCare() {
  await toGarden();
  try {
    garden.hat = true;
    setPose({ eyes: "happy" });
    await wait(600);
    while (garden.stage < garden.due) {
      if (garden.stage < 0) {
        say(fresh("garden.plant", GARDEN_PLANT), 2.6);
        for (let i = 0; i < 4; i++) {
          setPose({ hy: 2, eyes: "closed" });
          await wait(180);
          setPose({ hy: 0, eyes: "open" });
          await wait(180);
        }
        garden.stage = 0;
        sfx.tap();
        dirty();
        await wait(700);
        continue;
      }
      garden.tool = "can";
      setPose({ eyes: "open" });
      await wait(450);
      garden.pour = 1;
      for (let i = 0; i < 16; i++) {
        garden.t++;
        dirty();
        await wait(110);
      }
      garden.pour = 0;
      garden.tool = null;
      await wait(350);
      garden.tool = "bag";
      await wait(400);
      garden.pour = 2;
      for (let i = 0; i < 10; i++) {
        garden.t++;
        dirty();
        await wait(110);
      }
      garden.pour = 0;
      garden.tool = null;
      garden.stage++;
      sfx.tap();
      addFx("heart", POT_X + 4, SH - POT_H - 8, -0.4, 8);
      setPose({ eyes: "happy" });
      if (garden.stage >= LAST_STAGE) say(fresh("garden.bloom", GARDEN_BLOOM), 3);
      else if (Math.random() < 0.6) say(fresh("garden.grow", GARDEN_GROW), 2.4);
      await wait(1000);
    }
  } finally {
    garden.hat = false;
    garden.tool = null;
    garden.pour = 0;
    dirty();
  }
  await sit(rand(3000, 6000));
}

let plant = growth();
/** A finished focus round: a golden apple drops on the desk and he hurries over. */
function treat() {
  if (props.apple || phoenix || chubby) return;
  props.apple = { x: 0, y: -20, bite: 0, gold: true };
  run(async () => {
    if (home) await returnHome();
    props.apple!.x = clamp(kiwi.x + (kiwi.face > 0 ? 22 : -13), 3, SW - 8);
    for (let i = 1; i <= 10; i++) {
      props.apple!.y = -8 + (SH - 7 + 8) * Math.pow(i / 10, 2);
      dirty();
      await wait(45);
    }
    props.apple!.y = SH - 7;
    sfx.thud();
    faceTo(props.apple!.x);
    // Wide-eyed, wings up, two happy hops, then off he goes.
    for (let i = 0; i < 2; i++) {
      setPose({ eyes: "happy", wings: "up", beak: "open" });
      kiwi.y -= 3;
      dirty();
      await wait(140);
      kiwi.y += 3;
      setPose({ eyes: "happy" });
      await wait(160);
    }
    sfx.chirp();
    await snack();
    await sit(rand(6000, 10000));
  }, next);
}

function onGrow(e: { first?: boolean; record?: boolean }) {
  const before = plant.leaves;
  plant = growth();
  if (plant.leaves > before || e.first) addFx("heart", PLANT_X + 2, SH - 14, -0.4, 8);
  if (e.record && visible && !phoenix) addFx("heart", headTop().x - 2, kiwi.y - 2, -0.5, 9);
  dirty();
}
// A new day can droop or perk it up without a win.
setInterval(() => {
  plant = growth();
  dirty();
}, 30 * 60_000);

/** Things he says when he finally gives in to sleep. */
const YAWNS = ["Still up? One last chapter?", "*yawn* ...I'm not tired.", "Bedtime soon? For you, I mean.", "My feathers are sleepy.", "Night owl mode: ON. Barely."];

/** The evening's date, so 23:30 and 2 AM count as the same night. */
function nightKey() {
  const d = new Date(Date.now() - 12 * 3600000);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function checkLate() {
  const d = new Date();
  const h = d.getHours();
  if (!((h === 23 && d.getMinutes() >= 30) || h < 4)) return;
  let said = "";
  try {
    said = localStorage.getItem("kiwi.lateNight") ?? "";
  } catch {}
  if (said === nightKey() || away()) return;
  try {
    localStorage.setItem("kiwi.lateNight", nightKey());
  } catch {}
  run(yawn);
}

async function yawn() {
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  setPose({ beak: "open", eyes: "closed", hy: -1, wings: "up" });
  await wait(1200);
  setPose({ eyes: "closed", fluff: true });
  await wait(500);
  say(pick(YAWNS), 4, true);
  setPose({ eyes: "happy" });
  await wait(2500);
  setPose({});
  await sit(rand(8000, 15000));
}

// ---- scribbling along while you type notes (Word, Notion, Anki...)

let scribbleOn = false;
function onScribble(on: boolean) {
  scribbleOn = on;
  if (on && deskLife && !away() && !props.pad && !props.glass) run(scribble);
}

async function scribble() {
  props.book = null;
  props.ball = null;
  if (edge) await returnHome();
  if (kiwi.where !== "ground") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  const x = clamp(kiwi.x, kiwi.face > 0 ? MIN_X : MIN_X + 2, kiwi.face > 0 ? SW - 27 : MAX_X);
  await walkTo(x);
  props.pad = { x: clamp(kiwi.face > 0 ? Math.round(kiwi.x) + 19 : Math.round(kiwi.x) - 3, 1, SW - 7), page: 0 };
  try {
    let i = 0;
    let quiet = 0; // keeps going a few seconds after you stop
    while (quiet < 10) {
      quiet = scribbleOn ? 0 : quiet + 1;
      setPose({ eyes: "down", hy: 1 + (i % 2), hx: 1 });
      if (i % 4 === 0) props.pad.page ^= 1;
      if (Math.random() < 0.35) addFx("dot", props.pad.x + 2 + Math.round(rand(0, 2)), SH - 6, -0.2, 3);
      dirty();
      await wait(rand(220, 340));
      i++;
    }
    setPose({ eyes: "up" });
    await wait(900);
  } finally {
    props.pad = null;
    dirty();
  }
  setPose({});
}

// ---- deep work: a stand-up nudge after a long stretch, a hop when you're back

let breakMin = 90;
function onStretch() {
  if (away()) {
    window.setTimeout(onStretch, 2 * 60000);
    return;
  }
  run(stretchNudge);
}

async function stretchNudge() {
  if (edge) await returnHome();
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  const span = breakMin % 60 === 0 ? `${breakMin / 60} hour${breakMin === 60 ? "" : "s"}` : `${breakMin} minutes`;
  sfx.nudge();
  say(`${span} straight! Stand up and stretch for 5?`, 5, true);
  for (let i = 0; i < 2; i++) {
    setPose({ wings: "up", hy: -1, eyes: "closed" });
    await wait(900);
    setPose({ wings: "down", eyes: "happy" });
    await wait(500);
  }
  setPose({});
  await sit(rand(8000, 15000));
}

function onWelcome(mins = 0) {
  if (!away() && !chubby && !phoenix) run(() => welcomeHop(mins));
  morningCheckIn();
}

/** Once a morning (5:00 to noon), the first time you're at the PC: a little check-in card in the toolbox. */
function morningCheckIn() {
  const d = new Date();
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  if (!inTauri || d.getHours() < 5 || d.getHours() >= 12 || !tourDone() || tourActive()) return;
  try {
    if (localStorage.getItem("kiwi.checkin") === key) return;
    localStorage.setItem("kiwi.checkin", key);
  } catch {
    return;
  }
  // A beat after he says hello.
  setTimeout(() => void invoke("open_toolbox", { tab: "checkin" }), 2500);
}

/** What he says when you're back: depends on the hour and how long you were gone. */
function welcomeLine(mins: number) {
  const h = new Date().getHours();
  if (mins >= 240 && h >= 5 && h < 12) return pick(["Good morning!", "Morning! Missed you.", "You're up! Coffee?"]);
  if (mins >= 240) return pick(["You're back!!", "Finally! I counted every feather.", "There you are!"]);
  if (mins >= 30 && h >= 11 && h < 15) return pick(["Good lunch?", "Back already?", "Welcome back!"]);
  if (mins >= 30) return pick(["Back already?", "Welcome back!", "Oh hi! I kept your seat warm.", "There you are!"]);
  return pick(["Welcome back!", "Refreshed?", "Ready again?"]);
}

async function welcomeHop(mins = 0) {
  if (edge) await returnHome();
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  sfx.trill();
  say(welcomeLine(mins), 2.5);
  for (let i = 0; i < 3; i++) {
    setPose({ eyes: "happy", wings: "up", hy: -1 });
    kiwi.y -= 3;
    dirty();
    await wait(160);
    kiwi.y += 3;
    setPose({ eyes: "happy", wings: "fold", hy: 0 });
    await wait(200);
  }
  addFx("heart", headTop().x - 2, kiwi.y - 2, -0.5, 9);
  await wait(1200);
  setPose({});
}

/** One of his quiet pastimes. Mostly sitting; never anything loud. */
function chooseActivity(): () => Promise<void> {
  const forced = demoActivity;
  if (forced) return forced;
  // Teaching: he stands still by the card.
  if (tourActive()) return () => sit(6000);
  if (garden.on && !props.apple) return garden.stage < garden.due && !garden.dead ? gardenCare : gardenStay;
  const hour = new Date().getHours();
  const night = hour >= 23 || hour < 6;
  const morning = hour >= 6 && hour < 11;
  const afternoon = hour >= 12 && hour < 18;
  const dusk = hour >= 17 && hour < 23;
  if (props.apple && Math.random() < 0.7) return snack;
  if (!deskLife) return Math.random() < (night ? 0.5 : 0.15) ? nap : () => sit();
  const options: [() => Promise<void>, number][] = [
    [() => sit(), 30],
    [stroll, 12],
    [inTauri ? edgeTrip : perchTime, 14],
    [study, afternoon ? 26 : dusk ? 20 : 14],
    // Coffee to start the day, tea mid-afternoon, a last cup at dusk.
    [coffee, Date.now() - lastCoffee < 40 * 60000 ? 0 : morning ? 16 : hour >= 15 && hour < 17 ? 8 : dusk ? 3 : 0],
    [morningStretch, morning ? 6 : 1],
    [yawn, night ? 6 : dusk ? 2 : 0],
    [play, 7],
    [balloonRide, night ? 0 : 3],
    [ropeTrip, inTauri && !night ? 3 : 0],
    [preen, 10],
    [peekaboo, 3],
    [nap, night ? 40 : 9],
    [flourish, regal() && !night ? 6 : 0],
    [coinFlip, regal() && !night ? 4 : 0],
    [goldStack, regal() && !night ? 3 : 0],
    [levitate, skinNow === "diamond" && !night ? 4 : 0],
    [diamondRain, skinNow === "diamond" && !night ? 4 : 0],
    [crownToss, crownOn() ? 4 : 0],
  ];
  const total = options.reduce((t, o) => t + o[1], 0);
  let r = Math.random() * total;
  for (const [f, w] of options) if ((r -= w) < 0) return f;
  return () => sit();
}

/** Golden Kiwiti's own moves: a twirl, a sparkle, a deep bow, then a proud little strut. */
async function flourish() {
  setPose({ eyes: "happy", wings: "up" });
  for (let i = 0; i < 6; i++) {
    kiwi.face = kiwi.face > 0 ? -1 : 1;
    setPose({ hy: i % 2 ? -1 : -2, wings: i % 2 ? "up" : "down" });
    if (i % 2 === 0) addFx("dot", kiwi.x + rand(2, SIZE - 2), kiwi.y + rand(0, 10), -0.4, 6);
    await wait(150);
  }
  setPose({ hy: 0, wings: "fold" });
  for (let i = 0; i < 4; i++) addFx("dot", kiwi.x + rand(0, SIZE), kiwi.y + rand(-4, 12), -0.35, 7);
  sfx.tap();
  await wait(400);
  say(skinNow === "diamond" ? fresh("diamond", DIAMOND_LINES) : fresh("gold", GOLD_LINES), 2.6);
  // A slow, deep bow.
  for (const hy of [1, 2, 3, 3, 3]) {
    setPose({ hy, hx: 1, eyes: "closed" });
    await wait(220);
  }
  await wait(500);
  setPose({ hy: 0, hx: 0, eyes: "happy" });
  await wait(400);
  // A strut: chest out, little steps.
  const to = clamp(kiwi.x + (kiwi.x > (MIN_X + MAX_X) / 2 ? -14 : 14), MIN_X, MAX_X);
  setPose({ wings: "up", eyes: "happy" });
  await walkTo(to);
  setPose({ wings: "fold", eyes: "open" });
  await sit(rand(4000, 8000));
}

const regalLine = () => (skinNow === "diamond" ? fresh("diamond", DIAMOND_LINES) : fresh("gold", GOLD_LINES));
/** Where his front wing is, on screen. */
const frontX = () => Math.round(kiwi.x) + (kiwi.face < 0 ? 3 : SIZE - 4);

/** Flips a gold coin high, watches it spin, catches it. */
async function coinFlip() {
  const y0 = Math.round(kiwi.y) + 9;
  for (let i = 0; i <= 22; i++) {
    const t = i / 22;
    coin = { x: frontX() - 1, y: Math.round(y0 - Math.sin(t * Math.PI) * 20), edge: i % 2 === 1 };
    setPose({ wings: i < 3 || i > 19 ? "up" : "fold", eyes: t < 0.5 ? "up" : "open" });
    await wait(60);
  }
  coin = null;
  setPose({ wings: "fold", eyes: "happy" });
  sfx.tap();
  glint(frontX(), y0);
  say(fresh("coin", COIN_LINES), 2.2);
  await sit(rand(3000, 6000));
}

/** Stacks three gold bars on the desk, polishes them, and they vanish in a twinkle. */
async function goldStack() {
  if (kiwi.where !== "ground") await walkTo(kiwi.x);
  const right = kiwi.face > 0 ? Math.round(kiwi.x) + SIZE - 2 : -1;
  ingotX = right >= 0 && right + 13 <= SW ? right : clamp(Math.round(kiwi.x) - 12, 0, SW - 13);
  faceTo(ingotX + 6);
  setPose({ wings: "up", eyes: "happy" });
  for (let n = 1; n <= 3; n++) {
    ingots = n;
    sfx.tap();
    glint(ingotX + rand(1, 12), SH - rand(3, 8));
    await wait(450);
  }
  for (let i = 0; i < 8; i++) {
    setPose({ wings: i % 2 ? "up" : "down", eyes: "happy", hy: i % 2 });
    if (i % 2) glint(ingotX + rand(1, 12), SH - rand(2, 8));
    await wait(170);
  }
  setPose({ eyes: "happy" });
  say(fresh("ingot", INGOT_LINES), 2.4);
  await wait(2600);
  for (let i = 0; i < 6; i++) glint(ingotX + rand(0, 13), SH - rand(1, 8));
  ingots = 0;
  await sit(rand(3000, 6000));
}

/** Diamond Kiwiti rises, turns in a ring of sparkles, and settles back down. */
async function levitate() {
  if (kiwi.where !== "ground") await walkTo(kiwi.x);
  const y0 = kiwi.y;
  setPose({ wings: "up", eyes: "closed" });
  for (let i = 1; i <= 8; i++) {
    kiwi.y = y0 - i;
    dirty();
    await wait(90);
  }
  for (let i = 0; i < 20; i++) {
    const a = (i / 10) * Math.PI * 2;
    glint(kiwi.x + SIZE / 2 + Math.cos(a) * 15, kiwi.y + 12 + Math.sin(a) * 6);
    if (i % 5 === 4) kiwi.face = kiwi.face > 0 ? -1 : 1;
    setPose({ wings: i % 2 ? "up" : "down", eyes: "happy" });
    await wait(110);
  }
  say(fresh("diamond", DIAMOND_LINES), 2.6);
  for (let i = 7; i >= 0; i--) {
    kiwi.y = y0 - i;
    setPose({ wings: "up", eyes: "happy" });
    await wait(120);
  }
  setPose({ eyes: "happy" });
  await sit(rand(3000, 6000));
}

/** Diamonds rain down around him. */
async function diamondRain() {
  setPose({ wings: "up", eyes: "up" });
  for (let i = 0; i < 10; i++) {
    addFx("gem", kiwi.x + rand(-6, SIZE + 3), kiwi.y - 10 + rand(-3, 3), 1.4, 20);
    if (i % 2) glint(kiwi.x + rand(-4, SIZE + 4), kiwi.y + rand(0, 20));
    await wait(170);
  }
  setPose({ wings: "up", eyes: "happy" });
  say(fresh("diamond", DIAMOND_LINES), 2.6);
  await wait(1200);
  setPose({ eyes: "happy" });
  await sit(rand(3000, 6000));
}

/** Tosses his crown, spinning, and catches it on his head. */
async function crownToss() {
  setPose({ eyes: "up" });
  await wait(250);
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    crownUp = { dy: Math.round(Math.sin(t * Math.PI) * 16), turn: t * Math.PI * 4 };
    setPose({ eyes: "up", wings: i < 3 ? "up" : "fold" });
    await wait(55);
  }
  crownUp = null;
  setPose({ eyes: "happy", hy: 1 });
  sfx.tap();
  glint(Math.round(kiwi.x) + SIZE / 2, Math.round(kiwi.y) - 3);
  await wait(250);
  setPose({ eyes: "happy" });
  say(fresh("diamond", DIAMOND_LINES), 2.4);
  await sit(rand(3000, 6000));
}

/** Someone just donated: hearts, a happy hop, and a thank-you. */
async function thanks() {
  if (home) await returnHome();
  setPose({ eyes: "happy", wings: "up" });
  say("Thank you for keeping the project running!", 4.5, true);
  for (let i = 0; i < 3; i++) {
    setPose({ hy: -2 });
    addFx("heart", kiwi.x + rand(2, SIZE - 6), kiwi.y - 2, -0.5, 9);
    await wait(220);
    setPose({ hy: 0 });
    await wait(260);
  }
  await sit(rand(3000, 5000));
}

function next() {
  if (!visible) return;
  if (chubby) return run(chubbyTime);
  if (phoenix && !demoActivity) {
    const act = phoenixActivity();
    return run(async () => {
      if (home) await returnHome();
      await act();
    });
  }
  const act = chooseActivity();
  run(async () => {
    // Activities that need the desk start from it.
    if (home && act !== edgeTrip && act !== nap) await returnHome();
    else if (kiwi.where === "perch" && !home && act !== perchTime && act !== nap) await flyDown();
    await act();
  });
}

// ---- music: a short dance at the start of a new song, or for as long as
// you like with the Dance button on the music popup (or his menu)

// Music playing: headphones on and a gentle nod to the beat.
let listening = false;
let bob = 0;
let bobTimer = 0;
function onPlaying(on: boolean) {
  listening = on;
  clearInterval(bobTimer);
  bob = 0;
  if (on) {
    bobTimer = window.setInterval(() => {
      // Only while he's sitting about (not mid-flight, reading aloud, etc.).
      const calm = kiwi.where !== "air" && !jamming && !chubby && !phoenix && !kiwi.hidden;
      bob = calm ? (bob ? 0 : 1) : 0;
      dirty();
    }, saver ? 900 : 480);
  }
  dirty();
}

let lastJam = 0;
let jamming = false;
/** Dancing on request, until turned off (or 15 minutes pass). */
let dancing = false;

function tellDancing() {
  if (inTauri) void import("@tauri-apps/api/event").then((m) => m.emit("kiwi://dancing", dancing));
}

function setDance(on: boolean) {
  if (on === dancing) return;
  dancing = on;
  tellDancing();
  if (!visible || kiwi.hidden) return;
  if (on) run(() => jam(true));
  else if (jamming) next();
}

function onMusic() {
  if (!visible || kiwi.hidden || jamming) return;
  if (Date.now() - lastJam < 60000) return;
  lastJam = Date.now();
  run(() => jam());
}

async function jam(forever = false) {
  jamming = true;
  try {
    if (kiwi.where === "perch" && !home && !phoenix) await flyDown();
    if (forever) say(phoenix ? "Behold. The fire dance." : pick(["Let's go!", "Ooh, I love this one", "Dance time!"]), 2.5);
    const end = Date.now() + (forever ? 15 * 60000 : rand(15000, 30000));
    const canStep = kiwi.where === "ground";
    const x0 = Math.round(kiwi.x);
    const y0 = kiwi.y;
    const note = () => addFx("note", headTop().x + kiwi.face * 5, kiwi.y + 1, -0.45, 9, kiwi.face * 0.2);
    note();
    let beat = 0;
    while (Date.now() < end && (!forever || dancing)) {
      const on = beat % 2 === 0;
      if (phoenix) {
        await fireBeat(beat, y0);
        beat++;
        continue;
      }
      if (beat % 16 === 15) {
        // A little hop and turn.
        kiwi.y -= 3;
        setPose({ eyes: "happy", wings: "up", feet: "tuck" });
        await wait(170);
        kiwi.face = kiwi.face > 0 ? -1 : 1;
        kiwi.y += 3;
        setPose({ eyes: "happy" });
        await wait(310);
        beat++;
        continue;
      }
      const move = Math.floor(beat / 8) % (forever ? 5 : 3);
      if (move === 0) setPose({ eyes: "happy", hy: on ? 2 : 0, hx: on ? 1 : 0 });
      else if (move === 1) setPose({ eyes: "happy", hy: 1, hx: on ? -1 : 1, wings: on ? "up" : "fold" });
      else if (move === 2) {
        if (canStep) kiwi.x = clamp(x0 + [0, 2, 0, -2][beat % 4], MIN_X, MAX_X);
        setPose({ eyes: "happy", feet: on ? "stepA" : "stepB", hy: on ? 1 : 0 });
      } else if (move === 3) {
        // The head-bang.
        setPose({ eyes: on ? "closed" : "happy", hy: on ? 3 : -1, hx: on ? 2 : 0, beak: on ? "open" : "shut" });
      } else {
        // Wing wave, side to side.
        if (beat % 4 === 0) kiwi.face = kiwi.face > 0 ? -1 : 1;
        setPose({ eyes: "happy", wings: on ? "up" : "down", hy: on ? -1 : 1 });
      }
      if (beat % 6 === 0) note();
      beat++;
      await wait(480);
    }
    kiwi.x = x0;
    kiwi.y = y0;
    setPose({ eyes: "happy", fluff: true });
    await wait(700);
    setPose(phoenix ? { eyes: "cross" } : {});
  } finally {
    jamming = false;
    if (dancing) {
      dancing = false;
      tellDancing();
    }
  }
  await (phoenix ? wait(rand(4000, 8000)) : sit(rand(8000, 15000)));
}

// ---- peekaboo: he ducks below the desk edge, peeks, and pops up

async function peekaboo() {
  if (kiwi.where !== "ground" || home) await (home ? returnHome() : flyDown());
  const y0 = GROUND_Y;
  setPose({ eyes: "happy" });
  for (let i = 1; i <= 24; i++) {
    kiwi.y = y0 + i;
    dirty();
    await wait(35);
  }
  await wait(rand(1500, 3200));
  // Just his eyes over the edge, looking one way, then the other.
  for (let i = 24; i >= 13; i--) {
    kiwi.y = y0 + i;
    dirty();
    await wait(70);
  }
  setPose({ eyes: "open" });
  await wait(900);
  kiwi.face = kiwi.face > 0 ? -1 : 1;
  dirty();
  await wait(800);
  for (let i = 13; i <= 24; i++) {
    kiwi.y = y0 + i;
    dirty();
    await wait(25);
  }
  await wait(rand(700, 1400));
  kiwi.y = y0 - 4;
  setPose({ eyes: "happy", wings: "up", beak: "open" });
  sfx.chirp();
  say(phoenix ? "PEEKABOO. Fear me." : "Peekaboo!", 2.5);
  await wait(160);
  kiwi.y = y0;
  setPose({ eyes: "happy", wings: "up" });
  addFx("heart", headTop().x - 2, kiwi.y - 2, -0.5, 9);
  await wait(500);
  setPose({ eyes: "happy" });
  await wait(1500);
  setPose(phoenix ? { eyes: "cross" } : {});
}

// ---- the phoenix: poke him way too many times and he flies up, bursts
// into flame and spends half an hour as a very angry, very majestic phoenix
// on a golden rod, with his own moves, a feather game and a fire dance.

const PHOENIX_MS = 30 * 60000;
/** One phoenix per 12 hours, counted from when the last one lit up. */
const PHOENIX_EVERY_MS = 12 * 3600000;
/** `played`: the feather game happens once per phoenix. */
let phoenix: null | { until: number; played: boolean } = null;
/** Crest / tail flicker frame. */
let flame = 0;
let flameTimer = 0;
let phoenixEnd = 0;
let ring: null | { x: number; y: number; r: number } = null;
type Feather = { x: number; y: number; vy: number; t: number; flip: boolean };
let feathers: Feather[] = [];
let caught = 0;
/** Pokes in the last 15 s, for the transformation. */
const rage: number[] = [];

function flicker(on: boolean) {
  clearInterval(flameTimer);
  flameTimer = 0;
  if (!on) return;
  flameTimer = window.setInterval(() => {
    if (!visible || kiwi.hidden) return;
    flame = (flame + 1) % 6;
    // Embers drift up off his tail now and then.
    if (flame % 2 === 0) {
      const tx = kiwi.face > 0 ? kiwi.x - 2 : kiwi.x + SIZE + 1;
      addFx(Math.random() < 0.5 ? "ember" : "ember2", tx + rand(-2, 2), kiwi.y + rand(15, 20), -rand(0.4, 0.9), Math.round(rand(5, 9)), rand(-0.2, 0.2));
    }
    dirty();
  }, 260);
}

function burst(x: number, y: number, n = 12, kinds = ["spark", "fire", "ember", "ember2"]) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand(-0.2, 0.2);
    const v = rand(0.8, 1.8);
    addFx(pick(kinds), x, y, Math.sin(a) * v, Math.round(rand(6, 11)), Math.cos(a) * v);
  }
}

async function shockwave(x: number, y: number) {
  for (let r = 2; r <= 34; r += 3) {
    ring = { x, y, r };
    dirty();
    await wait(40);
  }
  ring = null;
  dirty();
}

function savePhoenix() {
  try {
    if (phoenix) localStorage.setItem("kiwi.phoenix", JSON.stringify(phoenix));
    else localStorage.removeItem("kiwi.phoenix");
  } catch {}
}

/** When the last phoenix lit up (UTC ms), 0 if never. */
function lastPhoenix() {
  try {
    return Number(localStorage.getItem("kiwi.phoenix.last")) || 0;
  } catch {
    return 0;
  }
}

/** Ms until he can become a phoenix again; 0 = ready. */
function phoenixWait() {
  return Math.max(0, lastPhoenix() + PHOENIX_EVERY_MS - Date.now());
}

/**
 * Lifetime feather-game record, kept for achievements (and later an account).
 * `caught` adds up every golden feather ever caught.
 */
type FeatherStats = { games: number; caught: number; perfect: number; best: number };
function featherStats(): FeatherStats {
  try {
    return { games: 0, caught: 0, perfect: 0, best: 0, ...JSON.parse(localStorage.getItem("kiwi.feathers") ?? "{}") };
  } catch {
    return { games: 0, caught: 0, perfect: 0, best: 0 };
  }
}
function recordFeathers(n: number, total: number) {
  const f = featherStats();
  f.games++;
  f.caught += n;
  f.best = Math.max(f.best, n);
  if (n === total) f.perfect++;
  try {
    localStorage.setItem("kiwi.feathers", JSON.stringify(f));
  } catch {}
}

function armPhoenixEnd() {
  clearTimeout(phoenixEnd);
  if (phoenix) phoenixEnd = window.setTimeout(() => run(cooldown), Math.max(1000, phoenix.until - Date.now()));
}

/** The transformation. */
async function ignite() {
  igniting = true;
  try {
    await transform();
  } finally {
    igniting = false;
  }
}

async function transform() {
  rage.length = 0;
  const h = headTop();
  kiwi.face = kiwi.face > 0 ? -1 : 1;
  setPose({ eyes: "cross", fluff: true });
  addFx("huff", h.x - kiwi.face * 6, h.y + 2, -0.3, 6);
  sfx.huff();
  say("THAT'S IT.", 0.6);
  // A short, violent shake. No sparkles.
  for (let i = 0; i < 10; i++) {
    kiwi.x += i % 2 ? 2 : -2;
    setPose({ eyes: "cross", fluff: i % 2 === 0, beak: i > 5 ? "open" : "shut" });
    if (i % 3 === 0) addFx("huff", headTop().x + rand(-6, 6), kiwi.y + rand(4, 14), -0.5, 6);
    await wait(45);
  }
  unsay();
  // Gone in a blink, straight up.
  kiwi.where = "air";
  sfx.flap(2);
  let vy = 4;
  while (kiwi.y > -26) {
    kiwi.y -= vy;
    vy *= 1.5;
    setPose({ wings: "up", feet: "tuck", eyes: "cross" });
    addFx("huff", kiwi.x + rand(6, 16), kiwi.y + 22, 0.5, 4);
    await wait(30);
  }
  kiwi.hidden = true;
  const tx = PERCH_X + 8 - 10;
  dirty();
  // The rest happens over the whole screen, in its own window.
  if (inTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const { listen } = await import("@tauri-apps/api/event");
    const pos = await getCurrentWindow().outerPosition();
    const dpr = window.devicePixelRatio || 1;
    const offs: Array<() => void> = [];
    offs.push(await listen("phoenix://rumble", () => sfx.rumble()));
    offs.push(await listen("phoenix://boom", () => sfx.boom()));
    await new Promise<void>((res) => {
      const timer = window.setTimeout(res, 12000);
      void listen("phoenix://done", () => {
        clearTimeout(timer);
        res();
      }).then((off) => offs.push(off));
      void invoke("phoenix_rise", {
        x: Math.round(pos.x + (left + (tx + 12) * s) * dpr),
        y: Math.round(pos.y + (top + (PERCH_Y + 12) * s) * dpr),
      }).catch(() => {
        clearTimeout(timer);
        res();
      });
    });
    offs.forEach((off) => off());
  } else {
    await wait(500);
  }
  // He lands on his golden rod like a meteor.
  phoenix = { until: Date.now() + PHOENIX_MS, played: false };
  savePhoenix();
  try {
    localStorage.setItem("kiwi.phoenix.last", String(Date.now()));
  } catch {}
  armPhoenixEnd();
  flicker(true);
  props.perch = true;
  kiwi.hidden = false;
  kiwi.where = "perch";
  kiwi.face = 1;
  kiwi.x = tx;
  kiwi.y = PERCH_Y;
  setPose({ wings: "up", eyes: "cross", beak: "open" });
  sfx.thud();
  burst(kiwi.x + 12, kiwi.y + 18, 14, ["spark", "ember"]);
  void shockwave(kiwi.x + 12, kiwi.y + 18);
  say("Bow.", 2);
  await wait(1800);
  setPose({ eyes: "cross" });
  await wait(1200);
}

/** Half an hour later: smoke, a cough, and Kiwiti again. */
async function cooldown() {
  if (!phoenix) return;
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  say("Hm. The fire is... going out.", 3);
  setPose({ eyes: "cross", wings: "up" });
  await wait(1500);
  for (let i = 0; i < 6; i++) {
    addFx("huff", headTop().x + rand(-8, 8), kiwi.y + rand(0, 12), -0.4, 8);
    await wait(180);
  }
  burst(kiwi.x + 12, kiwi.y + 10, 10, ["huff", "ember"]);
  phoenix = null;
  savePhoenix();
  clearTimeout(phoenixEnd);
  flicker(false);
  feathers = [];
  setPose({ eyes: "closed", fluff: true });
  sfx.huff();
  await wait(1200);
  setPose({ eyes: "happy" });
  say("...I'm Kiwiti again. Sorry about the fire.", 4);
  await wait(2500);
  if (kiwi.where === "perch") await flyDown();
  setPose({});
}

const PHOENIX_LINES = [
  "Do NOT poke me.",
  "Bow before the flame.",
  "I'm on fire. Literally.",
  "Who dares disturb me?",
  "Feathers? No. Fire.",
  "Ash to ash. Bird to bird.",
  "I'll calm down. Eventually.",
];

/** Standing tall on the golden rod, wings flaring now and then. */
async function rodPose() {
  if (kiwi.where !== "perch") await flyToPerch();
  kiwi.face = 1;
  const end = Date.now() + rand(15000, 30000);
  let n = 0;
  while (Date.now() < end) {
    if (n % 7 === 3) {
      setPose({ eyes: "cross", wings: "up", beak: "open" });
      burst(kiwi.x + 12, kiwi.y + 10, 8, ["spark", "ember", "ember2"]);
      await wait(900);
    } else setPose({ eyes: n % 5 === 0 ? "up" : "cross", hy: n % 2 ? 0 : -1 });
    if (n % 11 === 6) say(pick(PHOENIX_LINES), 3);
    n++;
    await wait(rand(1200, 2200));
  }
}

/** Swooping loops round his patch of desk, trailing fire. */
async function soar() {
  const loops = Math.round(rand(2, 4));
  for (let l = 0; l < loops; l++) {
    const x = rand(MIN_X - 6, MAX_X + 4);
    const y = rand(2, GROUND_Y - 10);
    const sx = kiwi.x;
    const sy = kiwi.y;
    faceTo(x);
    kiwi.where = "air";
    const n = Math.max(10, Math.round(Math.hypot(x - sx, y - sy) / 1.6));
    sfx.flap(3);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      kiwi.x = sx + (x - sx) * t;
      kiwi.y = sy + (y - sy) * t - Math.sin(Math.PI * t) * 9;
      setPose({ wings: i % 2 ? "up" : "down", feet: "tuck", eyes: "cross" });
      const tx = kiwi.face > 0 ? kiwi.x - 1 : kiwi.x + SIZE;
      addFx(i % 3 ? "ember" : "fire", tx, kiwi.y + rand(14, 19), rand(-0.1, 0.2), 6, -kiwi.face * 0.3);
      await wait(60);
    }
  }
  await (Math.random() < 0.6 ? flyToPerch() : flyTo(Math.round(rand(MIN_X + 4, MAX_X)), GROUND_Y, "ground"));
  setPose({ eyes: "cross" });
}

/** A fire blast and a grumble, from the desk. */
async function blaze() {
  if (kiwi.where !== "ground") await flyTo(Math.round(rand(MIN_X + 4, MAX_X)), GROUND_Y, "ground");
  setPose({ eyes: "cross", fluff: true });
  await wait(700);
  kiwi.y -= 2;
  setPose({ eyes: "cross", wings: "up", beak: "open" });
  sfx.huff();
  burst(kiwi.x + 12, kiwi.y + 10, 16);
  void shockwave(kiwi.x + 12, kiwi.y + 12);
  await wait(250);
  kiwi.y += 2;
  // Breathes a little fire towards whatever way he faces.
  for (let i = 0; i < 6; i++) {
    const h = headTop();
    addFx(i % 2 ? "fire" : "spark", h.x + kiwi.face * 8, h.y + 6, rand(-0.3, 0.1), 7, kiwi.face * rand(1, 1.8));
    await wait(110);
  }
  setPose({ eyes: "cross" });
  if (Math.random() < 0.6) say(pick(PHOENIX_LINES), 3);
  await wait(rand(4000, 9000));
}

/** His game: catch the golden feathers he drops before they hit the desk. */
async function featherGame() {
  if (!phoenix || phoenix.played) return rodPose();
  phoenix.played = true;
  savePhoenix();
  if (kiwi.where !== "perch") await flyToPerch();
  kiwi.face = 1;
  say("Catch my golden feathers!\nClick them before they land.", 2);
  setPose({ eyes: "happy", wings: "up" });
  await wait(2400);
  unsay();
  caught = 0;
  const total = 6;
  let dropped = 0;
  let tick = 0;
  try {
    while (dropped < total || feathers.length) {
      if (dropped < total && tick % 14 === 0) {
        feathers.push({ x: rand(MIN_X - 8, MAX_X + 6), y: -6, vy: rand(0.35, 0.6), t: rand(0, 6), flip: Math.random() < 0.5 });
        dropped++;
        setPose({ eyes: "cross", wings: tick % 28 ? "up" : "down" });
      }
      for (const f of feathers) {
        f.t += 0.25;
        f.y += f.vy;
        f.x += Math.sin(f.t) * 0.5;
        f.flip = Math.cos(f.t) < 0;
      }
      const landed = feathers.filter((f) => f.y > SH - 6);
      for (const f of landed) addFx("huff", f.x, SH - 6, -0.2, 4);
      feathers = feathers.filter((f) => f.y <= SH - 6);
      tick++;
      dirty();
      await wait(80);
    }
  } finally {
    // Dragged or interrupted mid-game: don't leave feathers hanging in the air.
    if (feathers.length) {
      for (const f of feathers) addFx("huff", f.x, f.y, -0.2, 4);
      feathers = [];
      dirty();
    }
  }
  recordFeathers(caught, total);
  const verdict = caught === total ? "ALL of them?! ...You are worthy." : caught >= 4 ? "Not bad, mortal." : caught >= 1 ? "Pathetic. But brave." : "Zero. ZERO.";
  say(`${caught}/${total} feathers.\n${verdict}`, 4);
  setPose({ eyes: caught >= 4 ? "happy" : "cross", wings: "up" });
  if (caught >= 4) burst(kiwi.x + 12, kiwi.y + 6, 10, ["spark", "heart"]);
  await wait(3000);
  setPose({ eyes: "cross" });
}

/** A feather under the click? Catch it. */
function catchFeather(e: MouseEvent) {
  if (!feathers.length) return false;
  const ax = (e.clientX - left) / s;
  const ay = (e.clientY - top) / s;
  const i = feathers.findIndex((f) => ax >= f.x - 2 && ax <= f.x + 6 && ay >= f.y - 2 && ay <= f.y + 8);
  if (i < 0) return false;
  const [f] = feathers.splice(i, 1);
  caught++;
  burst(f.x + 2, f.y + 3, 6, ["spark", "ember"]);
  sfx.chirp();
  dirty();
  return true;
}

/** The dance moves of a phoenix: flares, hovering, a spinning ember ring. */
async function fireBeat(beat: number, y0: number) {
  const on = beat % 2 === 0;
  const move = Math.floor(beat / 8) % 4;
  const cx = kiwi.x + 12;
  if (move === 0) {
    // Flare: wings snap up with a burst on every other beat.
    setPose({ eyes: "cross", wings: on ? "up" : "down", beak: on ? "open" : "shut" });
    if (on) burst(cx, kiwi.y + 10, 6, ["spark", "ember"]);
  } else if (move === 1) {
    // Hover-bob, rising a little higher each beat.
    kiwi.y = y0 - (on ? 3 + (beat % 8) / 2 : 1);
    setPose({ eyes: "happy", wings: on ? "up" : "down", feet: "tuck" });
    addFx("fire", cx + rand(-4, 4), kiwi.y + 22, 0.3, 5);
  } else if (move === 2) {
    // Spin: about-face every beat inside a ring of embers.
    kiwi.y = y0;
    kiwi.face = kiwi.face > 0 ? -1 : 1;
    setPose({ eyes: "cross", wings: "up", hy: on ? -1 : 0 });
    const a = (beat % 8) * (Math.PI / 4);
    addFx("ember", cx + Math.cos(a) * 14, kiwi.y + 10 + Math.sin(a) * 8, -0.2, 6);
  } else {
    // The fire head-bang, crest blazing.
    kiwi.y = y0;
    setPose({ eyes: on ? "closed" : "cross", hy: on ? 3 : -1, hx: on ? 2 : 0, beak: on ? "open" : "shut" });
    if (on) addFx("spark", headTop().x, kiwi.y - 4, -0.6, 5);
  }
  if (beat % 6 === 0) addFx("note", headTop().x + kiwi.face * 5, kiwi.y + 1, -0.45, 9, kiwi.face * 0.2);
  await wait(420);
}

function phoenixActivity(): () => Promise<void> {
  const options: [() => Promise<void>, number][] = [
    [rodPose, 34],
    [soar, 22],
    [blaze, 20],
    [featherGame, phoenix?.played ? 0 : 12],
    [peekaboo, 4],
  ];
  const total = options.reduce((t, o) => t + o[1], 0);
  let r = Math.random() * total;
  for (const [f, w] of options) if ((r -= w) < 0) return f;
  return rodPose;
}

/** Poked while a phoenix: a hiss of fire. */
async function scorch() {
  const h = headTop();
  setPose({ eyes: "cross", wings: "up", beak: "open" });
  sfx.huff();
  for (let i = 0; i < 5; i++) addFx(i % 2 ? "fire" : "spark", h.x + kiwi.face * 6, h.y + 6, rand(-0.6, 0.2), 6, kiwi.face * rand(0.8, 1.6));
  say(pick(["HOT!", "Careful. I burn.", "Ssss...", "You dare?!", "Poke me again. I dare you."]), 2);
  await wait(1100);
  setPose({ eyes: "cross" });
  await wait(1500);
}

// ---- chubby Kiwiti: three candies within half an hour and he's a ball for a
// few minutes. Can't walk, only roll (head under, "uhmm.."), begs for a
// cookie, spends the last minute curling dumbbells, then a glow-up.

let chubbyMs = 5 * 60000;
const GYM_MS = 45000;
const candies: number[] = [];
const FAT_JOBS = new Set<() => Promise<void>>([chubbyTime, fatJiggle]);

function giveCandy() {
  if (props.candy || chubby || phoenix) return;
  props.candy = { x: 0, y: -20 };
  run(async () => {
    if (home) await returnHome();
    const c = props.candy!;
    c.x = clamp(kiwi.x + (kiwi.face > 0 ? 18 : -9), 3, SW - 10);
    for (let i = 1; i <= 10; i++) {
      c.y = -6 + (SH - 5 + 6) * Math.pow(i / 10, 2);
      dirty();
      await wait(45);
    }
    c.y = SH - 5;
    sfx.thud();
    dirty();
    await wait(400);
    if (kiwi.where !== "ground") await flyDown(c.x - 15);
    await walkTo(c.x > kiwi.x ? c.x - 14 : c.x - 2);
    faceTo(c.x + 4);
    for (let i = 0; i < 2; i++) {
      setPose({ beak: "open", hy: 2, hx: 1 });
      sfx.crunch();
      await wait(240);
      setPose({ hy: 1, hx: 1 });
      await wait(280);
    }
    props.candy = null;
    const now = Date.now();
    while (candies.length && now - candies[0] > 30 * 60000) candies.shift();
    candies.push(now);
    setPose({ eyes: "happy" });
    sfx.trill();
    if (candies.length >= 3) {
      candies.length = 0;
      say("Uh oh... my tummy...", 2.5);
      await wait(1800);
      await becomeChubby();
      return;
    }
    say(candies.length === 1 ? pick(["Sugar!!", "Candy! Yum!"]) : "Mmm... I feel a bit round.", 2.5);
    addFx("heart", headTop().x - 2, kiwi.y - 2, -0.5, 9);
    await wait(1500);
    setPose({});
    await sit(rand(8000, 15000));
  });
}

async function becomeChubby() {
  kiwi.x = clamp(kiwi.x, 6, SW - 32);
  kiwi.y = GROUND_Y;
  kiwi.where = "ground";
  setPose({});
  for (let i = 0; i < 6; i++) addFx("huff", kiwi.x + 12 + rand(-12, 12), kiwi.y + rand(0, 16), -0.4, 7);
  sfx.huff();
  fat = { face: "closed", arms: "rest", rot: 0, dx: 0, dy: 0, buff: null };
  chubby = { until: Date.now() + chubbyMs, reps: 0, target: Math.round(rand(16, 20)) };
  sfx.thud();
  dirty();
  await wait(900);
  fat.face = "open";
  dirty();
}

/** Skips the rest of the chubby time: straight to the gym, then the glow-up. */
function backToNormal() {
  if (!chubby) return;
  chubby.until = Math.min(chubby.until, Date.now() + GYM_MS);
  run(chubbyTime);
}

/** He's back to normal without the show (hidden, off to the phone). */
function endChubby() {
  if (!chubby && !fat) return;
  chubby = null;
  fat = null;
  dirty();
}

function setFat(p: Partial<NonNullable<typeof fat>>) {
  if (fat) Object.assign(fat, p);
  dirty();
}

async function chubbyTime() {
  if (!fat) fat = { face: "open", arms: "rest", rot: 0, dx: 0, dy: 0, buff: null };
  setFat({ rot: 0, dx: 0, dy: 0, arms: "rest", face: "open" });
  while (chubby) {
    const left = chubby.until - Date.now() - GYM_MS;
    if (left <= 0) return gym();
    const r = Math.random();
    if (r < 0.35) await wait(Math.min(left, rand(4000, 8000)));
    else if (r < 0.65) await beg();
    else await roll();
  }
}

async function beg() {
  setFat({ face: "mouth" });
  say(pick(["Give cookie..", "Give cookie..", "Cookie..?", "Give cookie.. pls"]), 3);
  await wait(3000);
  setFat({ face: "open" });
  await wait(rand(1500, 3000));
}

/** Tries to walk, rolls instead: a half turn onto his head, "uhmm..", and back up. */
async function roll() {
  const d = kiwi.x < 22 ? 1 : kiwi.x > SW - 40 ? -1 : pick([1, -1]);
  setFat({ face: "strain" });
  sfx.huff();
  for (let i = 0; i < 4; i++) {
    setFat({ dx: i % 2 ? d : 0 });
    await wait(140);
  }
  setFat({ dx: 0 });
  const step = async (rot: number) => {
    kiwi.x = clamp(kiwi.x + 3 * d, 6, SW - 32);
    setFat({ rot: (rot + 4) % 4 });
    sfx.thud();
    await wait(220);
  };
  await step(d);
  await step(2 * d);
  setFat({ face: "flat" });
  await wait(900);
  say("uhmm..", 2.5);
  await wait(2600);
  setFat({ face: "strain" });
  await step(3 * d);
  await step(0);
  setFat({ face: "flat" });
  await wait(1200);
  setFat({ face: "open" });
  await wait(rand(1500, 3000));
}

/** Poked while chubby: he wobbles. */
async function fatJiggle() {
  if (!fat) fat = { face: "open", arms: "rest", rot: 0, dx: 0, dy: 0, buff: null };
  setFat({ rot: 0, dx: 0, arms: "rest", face: "closed" });
  sfx.squeak();
  for (const dy of [-2, 0, -1, 0]) {
    setFat({ dy });
    await wait(110);
  }
  say(pick(["Oof.", "Squishy..", "Cookie?", "Don't poke the belly"]), 1.8);
  await wait(1200);
  setFat({ face: "open" });
}

/** The last minute: biceps curls. */
async function gym() {
  setFat({ rot: 0, dx: 0, dy: 0, face: "open", arms: "down" });
  if (!chubby!.reps) {
    say("Gym time.", 2.5);
    await wait(2000);
  }
  while (chubby && chubby.reps < chubby.target) {
    setFat({ arms: "up", face: "strain" });
    sfx.huff();
    if (Math.random() < 0.5) addFx("drop", fatBox.x + rand(4, fatBox.w - 6), fatBox.y + 2, 0.5, 6);
    await wait(900);
    setFat({ arms: "down", face: "open" });
    chubby!.reps++;
    say(chubby!.reps === chubby!.target ? `${chubby!.reps}!!` : String(chubby!.reps), 0.9);
    await wait(1000);
  }
  await glowUp();
}

/** Done: sparkles, a lean new Kiwiti, a flex, and he sits back down as himself. */
async function glowUp() {
  igniting = true;
  try {
    setFat({ arms: "rest", face: "closed" });
    sfx.thud();
    await wait(600);
    const sparkle = (n: number) => {
      for (let i = 0; i < n; i++) addFx("spark", fatBox.x + rand(0, fatBox.w - 3), fatBox.y + rand(0, fatBox.h - 3), -rand(0.1, 0.5), Math.round(rand(5, 10)));
    };
    for (let i = 0; i < 8; i++) {
      setFat({ buff: i % 2 ? 0 : null });
      sparkle(2);
      await wait(150 - i * 8);
    }
    setFat({ buff: 0 });
    sfx.trill();
    sparkle(10);
    say("Glow up.", 2);
    await wait(1800);
    for (let i = 0; i < 3; i++) {
      setFat({ buff: 1 });
      sparkle(3);
      await wait(500);
      setFat({ buff: 0 });
      await wait(350);
    }
    setFat({ buff: 1 });
    say(pick(["Hey. Come here often?", "Still want the cookie? Didn't think so.", "Yeah. I lift."]), 3.5);
    await wait(3500);
    chubby = null;
    fat = null;
    kiwi.face = -1;
    setPose({ eyes: "happy", fluff: true });
    sfx.chirp();
    await wait(1200);
    setPose({});
  } finally {
    igniting = false;
  }
}

// ---- reminders: water and posture

let waterMin = 45;
let postureMin = 30;
let waterDue = 0;
let postureDue = 0;

function setReminders(water: number, posture: number) {
  const now = Date.now();
  if (water !== waterMin || !waterDue) waterDue = water ? now + water * 60000 : 0;
  if (posture !== postureMin || !postureDue) postureDue = posture ? now + posture * 60000 : 0;
  if (!water) waterDue = 0;
  if (!posture) postureDue = 0;
  waterMin = water;
  postureMin = posture;
}

/** Staring you down, mid-song or otherwise not free for a little reaction. */
function busy() {
  return !visible || kiwi.hidden || jamming || typing || menuOpen || !!chubby;
}

/** Free for a desk reaction: also not on the phone or on a window. */
function away() {
  return busy() || onPhone;
}

function checkReminders() {
  const now = Date.now();
  const water = waterDue && now >= waterDue;
  const posture = postureDue && now >= postureDue;
  if (!water && !posture) return;
  if (busy()) {
    // Not while he's busy: a couple of minutes later.
    if (water) waterDue = now + 2 * 60000;
    if (posture) postureDue = now + 2 * 60000;
    return;
  }
  if (water) {
    waterDue = now + waterMin * 60000;
    if (posture) postureDue = now + 3 * 60000; // never both at once
    run(drinkWater);
  } else {
    postureDue = now + postureMin * 60000;
    if (waterDue && waterDue - now < 3 * 60000) waterDue = now + 3 * 60000;
    run(sitUpStraight);
  }
}
window.setInterval(() => {
  checkReminders();
  checkLate();
  checkPrayer();
}, 30000);

// ---- prayer times: "It's Asr time", and a heads-up 15 minutes before it runs out

let prayerAt: { lat: number; lon: number; method: MethodId; hanafi: boolean } | null = null;
const prayerSaid = new Set<string>();

function setPrayer(st: ShellSettings) {
  const p = st.place;
  prayerAt = st.prayer && p ? { lat: p.lat, lon: p.lon, method: isMethod(st.prayerMethod ?? "") ? (st.prayerMethod as MethodId) : countryMethod(p.country), hanafi: !!st.prayerHanafi } : null;
}

/** What to say now, if anything: a prayer's start, or 15 minutes before its time ends. */
function prayerNews(now: Date): [key: string, text: string] | null {
  if (!prayerAt) return null;
  const { lat, lon, method, hanafi } = prayerAt;
  const t = prayerTimes(now, lat, lon, method, hanafi);
  const day = now.toDateString();
  // Each time runs until the next one starts (Fajr until sunrise). Isha's end
  // falls in the night, so it only gets its start.
  const spans: [PrayerName, Date | null][] = [
    ["Fajr", t.Sunrise],
    ["Dhuhr", t.Asr],
    ["Asr", t.Maghrib],
    ["Maghrib", t.Isha],
    ["Isha", null],
  ];
  const late = 10 * 60000; // after sleep or a busy spell, older news isn't worth saying
  for (const [name, end] of spans) {
    const start = t[name].getTime();
    const ms = now.getTime();
    if (ms >= start && ms - start < late) return [`${day} ${name}`, `It's ${name} time`];
    const warn = end && end.getTime() - 15 * 60000;
    if (warn && ms >= warn && ms - warn < late && ms < end.getTime()) return [`${day} ${name} end`, `${name} time is almost over!`];
  }
  return null;
}

function checkPrayer() {
  const news = prayerNews(new Date());
  if (!news || prayerSaid.has(news[0]) || busy()) return;
  prayerSaid.add(news[0]);
  run(() => prayerCall(news[1]));
}

async function prayerCall(text: string) {
  sfx.nudge();
  setPose({ eyes: "up", wings: "up" });
  say(text, 6, true);
  await wait(1400);
  setPose({ eyes: "happy", wings: "fold" });
  await wait(2000);
}

async function drinkWater() {
  if (edge) await returnHome();
  if (kiwi.where === "perch" && !home) await flyDown();
  if (kiwi.where !== "ground") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  // Room for the glass in front of him.
  await walkTo(clamp(kiwi.x, kiwi.face > 0 ? MIN_X : MIN_X + 2, kiwi.face > 0 ? SW - 26 : MAX_X));
  const gx = clamp(kiwi.face > 0 ? Math.round(kiwi.x) + 19 : Math.round(kiwi.x), 1, SW - 6);
  setPose({ eyes: "up" });
  addFx("drop", gx + 1, SH - 14, 0.5, 5);
  await wait(500);
  props.glass = { x: gx, level: 3 };
  sfx.chirp(); // no words: he just drinks, and you remember to
  setPose({ eyes: "happy" });
  await wait(1100);
  try {
    for (let sip = 0; sip < 3; sip++) {
      setPose({ beak: "open", hy: 2, hx: 1 });
      await wait(380);
      props.glass.level--;
      sfx.sip();
      addFx("drop", gx + 1, SH - 9, -0.4, 4, -kiwi.face * 0.2);
      setPose({ hy: 1, hx: 1, eyes: "closed" });
      await wait(520);
      setPose({ eyes: "up" }); // tips his head back to swallow
      await wait(500);
    }
    setPose({ eyes: "happy", fluff: true });
    addFx("heart", headTop().x - 2, kiwi.y - 2, -0.5, 9);
    await wait(1600);
  } finally {
    props.glass = null;
    dirty();
  }
  setPose({});
  await sit(rand(8000, 15000));
}

/** Posture, shown not told: a slouch, then a long, tall wing stretch. */
async function sitUpStraight() {
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  // A slouchy bird...
  setPose({ eyes: "down", hy: 2, hx: 1, fluff: true });
  await wait(1300);
  // ...that stretches up as tall as he can, wings high.
  sfx.chirp();
  for (let i = 0; i < 3; i++) {
    kiwi.y = GROUND_Y - 2;
    setPose({ eyes: "closed", hy: -2, wings: "up", feet: "tuck" });
    await wait(650);
    kiwi.y = GROUND_Y;
    setPose({ eyes: "happy", hy: -1, wings: "down" });
    await wait(380);
  }
  kiwi.y = GROUND_Y;
  setPose({ eyes: "open", hy: -1, wings: "up" });
  await wait(700);
  setPose({ eyes: "happy", hy: -1 });
  await wait(1500);
  for (let i = 0; i < 2; i++) {
    setPose({ eyes: "happy", hy: 0 });
    await wait(260);
    setPose({ eyes: "happy", hy: -1 });
    await wait(260);
  }
  setPose({});
  await sit(rand(8000, 15000));
}

// ---------------------------------------------------------------- alarms

type Alarm = { id: number; kind: "timer" | "reminder" | "task" | "focus"; text: string; late: boolean };

function alarmLine(a: Alarm) {
  const label = a.text && a.text !== "Timer" ? a.text : "";
  if (a.kind === "focus") return a.text;
  const line =
    a.kind === "timer" ? (label ? `Time's up: ${label}!` : "Time's up!") : a.kind === "reminder" ? `Reminder: ${a.text}` : `Task due: ${a.text}`;
  return a.late ? `While I was away... ${line}` : line;
}

/** A timer or reminder is due: he hops up, flaps and tells you. */
async function ringAlarm(line: string) {
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  addFx("bang", headTop().x + kiwi.face * 5, kiwi.y - 4, -0.3, 6);
  say(line, Math.min(14, 5 + line.length / 14), true);
  for (let i = 0; i < 3; i++) {
    setPose({ eyes: "open", wings: "up", hy: -1 });
    await wait(220);
    setPose({ eyes: "open", wings: "down", hy: 0 });
    await wait(220);
  }
  setPose({ eyes: "happy" });
  await wait(2500);
  setPose({});
  await sit(rand(8000, 15000));
}

let alarmQueue: string[] = [];
let alarmTimer = 0;
let gentle = false;
function onAlarm(a: Alarm) {
  alarmQueue.push(alarmLine(a));
  if (a.kind === "focus") gentle = true;
  // Several at once (missed while closed): one ring, one bubble.
  clearTimeout(alarmTimer);
  alarmTimer = window.setTimeout(() => {
    const line = alarmQueue.join(" ");
    alarmQueue = [];
    // Pomodoro phase changes get a softer sound than a timer.
    if (gentle) sfx.trill();
    else sfx.alarm();
    gentle = false;
    if (!visible || chubby) say(line, 10, true);
    else run(() => ringAlarm(line));
  }, 250);
}

// ---------------------------------------------------------------- state

let visible = false;
// Cosmetic sounds stay quiet while he is hidden.
sfx.setFxGate(() => !visible);
let deskLife = true;
let favourites: string[] = [];
/** He is over on the phone holder (the window stays, empty and click-through). */
let onPhone = false;

// ---------------------------------------------------------------- speech bubble

const measure = document.createElement("canvas").getContext("2d")!;
// Measure only once the pixel font is in, or lines come out too wide.
const fontReady = document.fonts.load('500 12px "Pixelify Sans"').catch(() => []);
let fontPx = 12;
let pad = 6;
let border = 2;
let lineH = 15;
let padX = 7;
let padY = 5;

/** Where the bubble may go, in window CSS px: inside the window and at least
 * a small gap from the screen's edges (he may be standing at one). */
function safeArea() {
  const m = Math.ceil(border) + 2;
  const out = { l: m, r: innerWidth - m, t: m };
  if (!inTauri) return out;
  const sc = screen as Screen & { availLeft?: number; availTop?: number };
  const gap = 10 + Math.ceil(border);
  const sl = (sc.availLeft ?? 0) - window.screenX;
  const st = (sc.availTop ?? 0) - window.screenY;
  out.l = Math.max(out.l, sl + gap);
  out.r = Math.min(out.r, sl + sc.availWidth - gap);
  out.t = Math.max(out.t, st + gap);
  if (out.r - out.l < 80) out.r = out.l + 80;
  return out;
}

function styleBubble() {
  const dpr = window.devicePixelRatio || 1;
  fontPx = Math.max(11, Math.round(s * 4));
  border = Math.max(2, Math.round(s * 0.75 * dpr)) / dpr;
  pad = Math.round(s * 2);
  lineH = Math.round(fontPx * 1.3);
  padX = Math.round(pad * 1.15);
  padY = Math.round(pad * 0.85);
  bubble.style.fontSize = `${fontPx}px`;
  bubble.style.lineHeight = `${lineH}px`;
  bubble.style.padding = `${padY}px ${padX}px`;
  tourEl.style.fontSize = `${Math.max(11, fontPx - 1)}px`;
  tourEl.style.lineHeight = `${lineH - 1}px`;
  tourEl.style.padding = `${padY}px ${padX}px`;
  more.style.right = `${Math.max(2, Math.round(padX * 0.35))}px`;
  const o = "#1f3d1a";
  const b = border;
  // Pixel-art box: a border on each side, notched corners, a soft lower edge.
  bubble.style.boxShadow = `0 ${-b}px 0 0 ${o}, 0 ${b}px 0 0 ${o}, ${-b}px 0 0 0 ${o}, ${b}px 0 0 0 ${o}, inset 0 ${-b}px 0 0 #efe3c8`;
  tourEl.style.boxShadow = bubble.style.boxShadow;
  // A stepped tail pointing down at his head.
  const cells: [number, number, string][] = [
    [0, 0, "#fffaf0"], [1, 0, "#fffaf0"], [2, 0, "#fffaf0"],
    [-1, 0, o], [3, 0, o],
    [0, 1, o], [1, 1, "#fffaf0"], [2, 1, o],
    [1, 2, o],
  ];
  tail.style.width = tail.style.height = `${b}px`;
  tail.style.boxShadow = cells.map(([x, y, c]) => `${x * b}px ${y * b}px 0 0 ${c}`).join(", ");
  tail.style.background = "transparent";
  more.style.fontSize = `${Math.round(fontPx * 0.8)}px`;
}

function wrap(text: string, max: number): string[] {
  measure.font = `500 ${fontPx}px "Pixelify Sans"`;
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const tryLine = line ? `${line} ${word}` : word;
    if (measure.measureText(tryLine).width <= max || !line) line = tryLine;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Groups lines into pages of up to `per`, avoiding a lonely last line. */
function pages(lines: string[], per = 3): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < lines.length; i += per) out.push(lines.slice(i, i + per));
  const last = out[out.length - 1];
  const prev = out[out.length - 2];
  if (per > 2 && last && prev && last.length === 1 && prev.length === per) last.unshift(prev.pop()!);
  return out;
}

type Line = { text: string; secs: number; keep: boolean };
const lineQueue: Line[] = [];
let typing = false;
let bubbleTimers: number[] = [];
let bubbleBox = { w: 0, h: 0 };

function bubbleLater(ms: number, f: () => void) {
  bubbleTimers.push(window.setTimeout(f, ms));
}

/** What he says, in the bubble over his head (reminders, alarms, hellos). */
function say(text: string, secs: number, force = false, keep = force) {
  // During the tour the card does the talking.
  if (!text.trim() || (tourActive() && !force)) return;
  // Chatter never piles up: the one showing, plus at most the newest one
  // waiting (spin him five times and he doesn't recite five lines after).
  // Messages for you (reminders, alarms, news) always wait their turn.
  if (!keep) for (let i = lineQueue.length - 1; i >= 0; i--) if (!lineQueue[i].keep) lineQueue.splice(i, 1);
  lineQueue.push({ text: text.trim(), secs: Math.max(0.6, secs), keep });
  if (!typing) {
    typing = true;
    fontReady.then(typeNext);
  }
}

function typeNext() {
  const line = lineQueue.shift();
  if (!line) {
    typing = false;
    bubbleLater(2500, () => bubble.classList.remove("on"));
    return;
  }
  typing = true;
  const sa = safeArea();
  const maxW = Math.min(sa.r - sa.l, 64 * s) - padX * 2;
  // As many lines as fit between his head and the top of the screen.
  const room = top + (headTop().y - 3) * s - border * 3 - sa.t - padY * 2;
  const per = clamp(Math.floor(room / lineH), 1, 3);
  const ps = pages(wrap(line.text, maxW), per);
  const total = line.text.length;
  const showPage = (i: number) => {
    const page = ps[i];
    const text = page.join("\n");
    const share = (line.secs * 1000 * text.length) / total;
    measure.font = `500 ${fontPx}px "Pixelify Sans"`;
    const w = Math.ceil(Math.max(...page.map((l) => measure.measureText(l).width)));
    bubbleText.style.width = `${w + 1}px`;
    bubbleText.style.height = `${page.length * lineH}px`;
    bubble.classList.add("on");
    bubble.classList.remove("more");
    bubbleBox = { w: w + 1 + padX * 2, h: page.length * lineH + padY * 2 };
    placeBubble();
    // Typewriter: reveal letter by letter, finishing a little before the audio.
    const step = clamp((share * 0.8) / text.length, 18, 60);
    let n = 0;
    const tick = () => {
      n = Math.min(text.length, n + 1);
      bubbleText.textContent = "";
      bubbleText.append(text.slice(0, n));
      const rest = document.createElement("span");
      rest.textContent = text.slice(n);
      bubbleText.append(rest);
      if (n < text.length) bubbleLater(step, tick);
      else {
        const hold = Math.max(500, share - step * text.length);
        if (i + 1 < ps.length) {
          bubble.classList.add("more");
          bubbleLater(hold, () => showPage(i + 1));
        } else bubbleLater(hold, typeNext);
      }
    };
    tick();
  };
  bubbleTimers.forEach(clearTimeout);
  bubbleTimers = [];
  showPage(0);
}

/** He finished or was interrupted: show the rest at once, then fade. */
function bubbleDone() {
  if (!typing && !lineQueue.length) return;
  lineQueue.length = 0;
  bubbleTimers.forEach(clearTimeout);
  bubbleTimers = [];
  typing = false;
  for (const el of bubbleText.querySelectorAll("span")) el.replaceWith(el.textContent ?? "");
  bubble.classList.remove("more");
  bubbleLater(1800, () => bubble.classList.remove("on"));
}

/** Clear the bubble right now (it would cover a game). */
function unsay() {
  bubbleDone();
  bubbleTimers.forEach(clearTimeout);
  bubbleTimers = [];
  bubble.classList.remove("on");
}

function placeBubble() {
  if (!bubble.classList.contains("on")) return;
  const h = headTop();
  const hx = left + h.x * s;
  const sa = safeArea();
  const bx = Math.round(clamp(hx - bubbleBox.w / 2, sa.l, sa.r - bubbleBox.w));
  const by = Math.round(Math.max(sa.t, top + (h.y - 3) * s - bubbleBox.h - border * 3));
  bubble.style.left = `${bx}px`;
  bubble.style.top = `${by}px`;
  const tx = clamp(Math.round(hx - bx - border * 1.5), border, bubbleBox.w - border * 4);
  tail.style.left = `${tx}px`;
  tail.style.top = `${bubbleBox.h}px`;
}

// ---------------------------------------------------------------- touch

const pokes: number[] = [];

function poke() {
  const now = Date.now();
  while (pokes.length && now - pokes[0] > 7000) pokes.shift();
  pokes.push(now);
  while (rage.length && now - rage[0] > 15000) rage.shift();
  rage.push(now);
  if (phoenix) return run(scorch);
  if (chubby) return run(fatJiggle);
  tourSaw("poke");
  // Way too many pokes: he flies up and comes back as a phoenix.
  if (rage.length >= 12 && visible && !onPhone) {
    rage.length = 0;
    const left = phoenixWait();
    if (!left) return run(ignite);
    const h = Math.ceil(left / 3600000);
    say(t("phoenix.resting", { when: h === 1 ? t("time.anHour") : t("time.hours", { n: h }) }), 4);
  }
  const asleep = kiwi.pose.eyes === "closed" && kiwi.pose.fluff;
  run(async () => {
    const h = headTop();
    if (pokes.length >= 4 || asleep) {
      // Enough. Turns his back and huffs.
      kiwi.face = kiwi.face > 0 ? -1 : 1;
      setPose({ eyes: "cross", fluff: true });
      addFx("huff", h.x - kiwi.face * 6, h.y + 2, -0.3, 6);
      sfx.huff();
      await wait(asleep ? 2500 : 4000);
      setPose({ eyes: "cross" });
      await wait(1500);
      setPose({});
      if (!asleep) pokes.length = 0;
    } else {
      const y = kiwi.y;
      kiwi.y = y - 2;
      setPose({ eyes: "open", feet: "tuck" });
      addFx("bang", h.x + kiwi.face * 5, kiwi.y - 4, -0.3, 6);
      sfx.squeak();
      if (Math.random() < 0.3) say(fresh("poked", POKED), 1.6);
      await wait(130);
      kiwi.y = y;
      setPose({});
      await wait(1200);
    }
    await sit(rand(6000, 15000));
  }, next);
}

let scratchUntil = 0;
let scratchRunning = false;
function scratch() {
  if (carried) return;
  tourSaw("scratch");
  scratchUntil = Date.now() + 1200;
  if (scratchRunning) return;
  scratchRunning = true;
  run(async () => {
    try {
      let n = 0;
      while (Date.now() < scratchUntil) {
        setPose({ eyes: "happy", hy: 1, hx: n % 2 ? 0 : -1, fluff: true });
        if (n % 3 === 0) addFx("heart", headTop().x - 2 + rand(-3, 3), kiwi.y - 1, -0.5, 9);
        if (n++ === 1) sfx.trill();
        await wait(320);
      }
      setPose({ eyes: "happy" });
      await wait(1500);
      setPose({});
    } finally {
      scratchRunning = false;
    }
    await sit(rand(8000, 20000));
  }, next);
}

async function feed() {
  if (props.apple) return;
  const recent = apples.filter((t) => Date.now() - t < 30 * 60 * 1000).length;
  props.apple = { x: 0, y: -20, bite: 0 };
  run(async () => {
    if (home) await returnHome();
    props.apple!.x = clamp(kiwi.x + (kiwi.face > 0 ? 18 : -9), 3, SW - 8);
    // It drops onto the desk.
    for (let i = 1; i <= 10; i++) {
      props.apple!.y = -8 + (SH - 7 + 8) * Math.pow(i / 10, 2);
      dirty();
      await wait(45);
    }
    props.apple!.y = SH - 7;
    sfx.thud();
    dirty();
    await wait(400);
    if (recent >= 3) {
      // Full. Saves it for later.
      faceTo(props.apple!.x);
      setPose({ eyes: "closed", fluff: true });
      for (let i = 0; i < 3; i++) {
        kiwi.face = kiwi.face > 0 ? -1 : 1;
        dirty();
        await wait(260);
      }
      setPose({});
      await sit(rand(8000, 15000));
      return;
    }
    await snack();
    await sit(rand(8000, 15000));
  }, next);
}

// Mouse: click = poke, rub back and forth over him = scratches, drag = move him.
let press: { x: number; y: number } | null = null;
let rub = { dir: 0, flips: [] as number[], lastX: 0 };

function overBird(e: MouseEvent) {
  const r = root.getBoundingClientRect();
  const ax = (e.clientX - r.left - left) / s - kiwi.x;
  const ay = (e.clientY - r.top - top) / s - kiwi.y;
  const hx = kiwi.face < 0 ? SIZE - HIT.x - HIT.w : HIT.x;
  return ax >= hx && ax < hx + HIT.w && ay >= HIT.y && ay < HIT.y + HIT.h;
}

// Ctrl+click (key set in Settings) = Spotlight; keep holding = the toolbox.
let clickModifier = "ctrl";
const HOLD_FOR_TOOLS = 650;
let gesture: { timer: number; fired: boolean } | null = null;
function modifierHeld(e: MouseEvent) {
  return clickModifier === "ctrl" ? e.ctrlKey : clickModifier === "alt" ? e.altKey : clickModifier === "shift" ? e.shiftKey : false;
}
function endGesture() {
  if (gesture) clearTimeout(gesture.timer);
  gesture = null;
}

addEventListener("mousedown", (e) => {
  if (menuOpen) return closeMenu();
  if (e.button === 0 && catchFeather(e)) return;
  if (orbitOpen && !overBird(e)) return hideOrbit();
  if (e.button !== 0 || !overBird(e)) return;
  // Ctrl+V in the next few seconds lands on him (his window never takes the keyboard).
  void invoke("paste_arm").catch(() => {});
  if (modifierHeld(e)) {
    e.preventDefault();
    endGesture();
    // He perks up so you know the hold is counting.
    setPose({ eyes: "open", wings: "up" });
    const g = {
      fired: false,
      timer: window.setTimeout(() => {
        g.fired = true;
        setPose({});
        sfx.chirp();
        openToolbox();
      }, HOLD_FOR_TOOLS),
    };
    gesture = g;
    return;
  }
  press = { x: e.screenX, y: e.screenY };
});
addEventListener("mouseup", (e) => {
  if (e.button === 0 && gesture) {
    const fired = gesture.fired;
    endGesture();
    if (!fired) {
      setPose({});
      tourSaw("spotlight");
      void invoke("open_spotlight");
    }
    return;
  }
  if (e.button === 0 && press) poke();
  press = null;
});
addEventListener("blur", endGesture);
addEventListener("dblclick", (e) => {
  // Fast pokes count as double-clicks too; those aren't a peekaboo.
  if (overBird(e) && !phoenix && !chubby && pokes.length < 3) run(peekaboo);
});
// Still a phoenix from before a restart? Pick up where he left off.
try {
  const raw = localStorage.getItem("kiwi.phoenix") ?? "";
  // Older builds stored just the end time.
  const saved = /^\d+$/.test(raw) ? { until: Number(raw), played: false } : (JSON.parse(raw || "null") as typeof phoenix);
  if (saved && saved.until > Date.now()) {
    phoenix = { until: saved.until, played: !!saved.played };
    armPhoenixEnd();
    flicker(true);
  } else localStorage.removeItem("kiwi.phoenix");
} catch {}
addEventListener("mousemove", async (e) => {
  // Ctrl (the key from Settings) + hover = favourite tools.
  if (!e.buttons && !gesture && !menuOpen && (clickModifier === "off" ? e.ctrlKey : modifierHeld(e)) && overBird(e)) showOrbit();
  if (orbitOpen) orbitStay();
  if (press && e.buttons & 1) {
    if (Math.hypot(e.screenX - press.x, e.screenY - press.y) > 4) {
      press = null;
      await carry();
    }
    return;
  }
  if (carried || !overBird(e)) return;
  const dx = e.clientX - rub.lastX;
  rub.lastX = e.clientX;
  if (Math.abs(dx) < 2) return;
  const dir = Math.sign(dx);
  if (dir !== rub.dir) {
    rub.dir = dir;
    const now = Date.now();
    rub.flips = rub.flips.filter((t) => now - t < 1000);
    rub.flips.push(now);
    if (rub.flips.length >= 4) scratch();
  }
});
addEventListener("contextmenu", (e) => {
  e.preventDefault();
  showMenu();
});

let settleTimer = 0;
/** Picked up: his desk things stay put, and he drops whatever he was doing. */
let carried = false;
/** Upside down in the floor after a throw (drawn flipped, with stars). */
let splat = false;
let splatT = 0;
let splatStars = false;
/** How far into the floor he's sunk on impact (art px; bounces back to 0). */
let splatDrop = 0;
const STAR3 = [".y.", "yyy", ".y."];
/** What he was up to when you grabbed him, for the complaint. */
function interrupted(): string {
  if (wear.book || props.book || props.pad) return fresh("pick.reading", PICKUP.reading);
  if (kiwi.pose.eyes === "closed" && kiwi.pose.fluff) return fresh("pick.sleeping", PICKUP.sleeping);
  if (wear.cup) return fresh("pick.drinking", PICKUP.drinking);
  if (props.apple || props.candy) return fresh("pick.eating", PICKUP.eating);
  if (listening) return fresh("pick.music", PICKUP.music);
  if (props.ball) return fresh("pick.playing", PICKUP.playing);
  return fresh("pick.any", PICKUP.any);
}
async function carry() {
  if (!inTauri) return;
  const gripe = interrupted();
  cancel();
  carried = true;
  wear.book = null;
  wear.cup = null;
  props.apple = null;
  props.candy = null;
  props.ball = null;
  props.phone = null;
  if (!tourActive() && Math.random() < 0.8) say(gripe, 2.4);
  dirty();
  let was: Where = kiwi.where === "perch" ? "perch" : "ground";
  if (home) {
    // Dropped somewhere new: that's home now (and he gets off the window).
    home = null;
    edge = null;
    props.phone = null;
    was = "ground";
    kiwi.y = GROUND_Y;
    await invoke("set_away", { on: false });
  }
  setPose({ wings: "up", feet: "tuck" });
  let flap = 0;
  // Swing him round in circles and he loses his balance.
  let turned = 0;
  let heading: number | null = null;
  let dizzy = false;
  const flapper = window.setInterval(() => {
    setPose({ wings: flap++ % 2 ? "up" : "down", feet: "tuck", eyes: dizzy ? "swirl" : "open", hx: dizzy ? (flap % 4) - 2 : 0 });
  }, 110);
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  const land = (thrown = false) => {
    clearInterval(flapper);
    unlisten?.();
    kiwi.where = was;
    setPose({});
    const after = thrown ? getUpAngry : dizzy ? wobble : () => sit(rand(5000, 12000));
    if (!thrown) {
      carried = false;
      run(after);
    }
    // His spot is a bottom corner: he glides to the nearer one and saves it.
    if (!home) {
      void (async () => {
        const c = await invoke<[number, number] | null>("home_corner");
        if (c) {
          const p = await w.outerPosition();
          win = { x: p.x, y: p.y };
          if (Math.hypot(c[0] - p.x, c[1] - p.y) > 4) await glide(c[0], c[1]);
        }
        setPose({});
        if (thrown) {
          carried = false;
          run(after);
        }
      })();
    } else if (thrown) {
      carried = false;
      run(after);
    }
  };
  let unlisten: (() => void) | undefined;
  const trail: { x: number; y: number; t: number }[] = [];
  unlisten = await w.onMoved((e) => {
    const t = performance.now();
    trail.push({ x: e.payload.x, y: e.payload.y, t });
    const last = trail[trail.length - 2];
    if (last) {
      const dx = e.payload.x - last.x;
      const dy = e.payload.y - last.y;
      if (Math.hypot(dx, dy) > 6) {
        const h = Math.atan2(dy, dx);
        if (heading !== null) {
          let d = h - heading;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          turned = turned * 0.97 + Math.abs(d);
        }
        heading = h;
        if (!dizzy && turned > Math.PI * 2) {
          dizzy = true;
          say(fresh("dizzy", DIZZY), 2);
        }
      }
    }
    while (trail.length > 2 && t - trail[0].t > 120) trail.shift();
    const a = trail[0];
    const fast = trail.length > 1 && Math.hypot(e.payload.x - a.x, e.payload.y - a.y) / Math.max(1, t - a.t) > 1.2;
    clearTimeout(settleTimer);
    // Let go mid-swing: off he goes with that speed. Else the usual settle.
    settleTimer = window.setTimeout(fast ? () => void toss(trail, land, flapper) : () => land(), fast ? 90 : 350);
  });
  settleTimer = window.setTimeout(() => land(), 1500);
  await w.startDragging();
}

/** Thrown: he tumbles on with the speed you let go at, bounces off the screen edges, then flies home. */
async function toss(trail: { x: number; y: number; t: number }[], land: (thrown?: boolean) => void, flapper: number) {
  const a = trail[0];
  const b = trail[trail.length - 1];
  const dt = Math.max(1, b.t - a.t);
  let vx = ((b.x - a.x) / dt) * 16;
  let vy = ((b.y - a.y) / dt) * 16;
  const W = await import("@tauri-apps/api/window");
  const w = W.getCurrentWindow();
  const [mon, size] = await Promise.all([W.currentMonitor(), w.outerSize()]);
  if (!mon) return land();
  clearInterval(flapper);
  const minX = mon.position.x;
  const minY = mon.position.y;
  const maxX = mon.position.x + mon.size.width - size.width;
  const maxY = mon.position.y + mon.size.height - size.height;
  let x = b.x;
  let y = b.y;
  sfx.squeak();
  for (let f = 0; f < 40 && Math.hypot(vx, vy) > 2; f++) {
    x += vx;
    y += vy;
    vy += 1.2 * (window.devicePixelRatio || 1); // a little gravity
    vx *= 0.94;
    vy *= 0.94;
    if (x < minX || x > maxX) {
      x = clamp(x, minX, maxX);
      vx = -vx * 0.55;
      sfx.thud();
    }
    if (y < minY || y > maxY) {
      y = clamp(y, minY, maxY);
      vy = -vy * 0.55;
      sfx.thud();
    }
    win = { x: Math.round(x), y: Math.round(y) };
    void moveWindow(win.x, win.y);
    // Tumbling: wings flail, eyes swirl between shut and wide.
    setPose({ wings: f % 2 ? "up" : "down", feet: "tuck", eyes: f % 6 < 3 ? "closed" : "up", beak: "open" });
    await wait(16);
  }
  land(true);
}

/** Thrown: a cartoon crash (legs up, kicking, stars), a pop back onto his feet,
 * a long stare at you, and a grumpy stomp home. */
async function getUpAngry() {
  try {
    splat = true;
    splatStars = false;
    splatDrop = 3;
    setPose({ eyes: "closed", wings: "up", feet: "tuck" });
    sfx.thud();
    for (const d of [2, 1, 0]) {
      splatDrop = d;
      dirty();
      await wait(60);
    }
    splatStars = true;
    // Feet kicking in the air, wings flopping.
    for (let i = 0; i < 18; i++) {
      splatT++;
      setPose({ eyes: i < 9 ? "closed" : "swirl", wings: i % 3 ? "down" : "up", feet: i % 2 ? "stepA" : "stepB" });
      await wait(110);
    }
    for (let i = 0; i < 6; i++) {
      splatT++;
      setPose({ eyes: "swirl", wings: "down", feet: "tuck" });
      await wait(110);
    }
  } finally {
    splat = false;
    splatStars = false;
    splatDrop = 0;
  }
  // Pop back up onto his feet.
  kiwi.y = GROUND_Y - 4;
  setPose({ eyes: "swirl", wings: "up", feet: "tuck" });
  await wait(90);
  kiwi.y = GROUND_Y - 2;
  await wait(70);
  kiwi.y = GROUND_Y;
  setPose({ eyes: "swirl", wings: "fold" });
  for (let i = 0; i < 4; i++) {
    setPose({ eyes: "swirl", hx: i % 2 ? 2 : -2 });
    await wait(150);
  }
  setPose({ eyes: "glare", wings: "fold" });
  faceTo(look ? look.x : kiwi.x + 20);
  say(fresh("thrown", THROWN), 2.6);
  await wait(1500);
  const back = HOME_X;
  if (Math.abs(back - kiwi.x) > 3) {
    await walkTo(back);
    faceTo(look ? look.x : kiwi.x + 20);
  }
  setPose({ eyes: "glare", wings: "fold" });
  await wait(1200);
  setPose({ eyes: "cross" });
  await sit(rand(3000, 6000));
}

/** Swung round too much: swirly eyes, a big stagger side to side, a sit-down, a head shake. */
async function wobble() {
  const x0 = kiwi.x;
  say(fresh("dizzy2", DIZZY_AFTER), 3);
  for (let i = 0; i < 16; i++) {
    const side = Math.sin(i * 0.9);
    kiwi.x = x0 + Math.round(side * 3);
    faceTo(kiwi.x + (side > 0 ? 10 : -10));
    setPose({ eyes: "swirl", hx: Math.round(side * 2), hy: i % 4 === 0 ? 1 : 0, wings: i % 2 ? "up" : "fold", feet: i % 2 ? "stepA" : "stepB" });
    await wait(200);
  }
  kiwi.x = x0;
  setPose({ eyes: "swirl", fluff: true, feet: "tuck" });
  await wait(900);
  for (let i = 0; i < 4; i++) {
    setPose({ eyes: "closed", hx: i % 2 ? 1 : -1 });
    await wait(120);
  }
  setPose({ eyes: "open" });
  await sit(rand(4000, 9000));
}

// Right-click menu, drawn in his own window in the same pixel style as the
// speech bubble. (A native Windows menu needs keyboard focus, which his
// window never takes.) It closes on a pick, a click elsewhere on him, or
// after a few seconds without the mouse on it.
let menuOpen = false;
let menuTimer = 0;
type MenuItem = { label: string; icon?: string; enabled?: boolean; act: () => void } | null;

/** The menu's second page: which snack to give. */
let snackPage = false;
/** A file was dropped on him: the menu shows what he can do with it. */
let dropped: string | null = null;

const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif"];
const extOf = (p: string) => (p.split(".").pop() ?? "").toLowerCase();

/** Any picture the webview can draw, pinned on screen as a PNG. */
async function pinPicture(draw: (g: CanvasRenderingContext2D, c: HTMLCanvasElement) => Promise<void>) {
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  await draw(g, c);
  await invoke("studio_pin", { png: c.toDataURL("image/png") });
}

async function pinFile(path: string) {
  const buf = await invoke<ArrayBuffer>("kit_read", { path });
  if (!buf) throw new Error("Couldn't open that picture.");
  const img = await createImageBitmap(new Blob([buf]));
  await pinPicture(async (g, c) => {
    c.width = img.width;
    c.height = img.height;
    g.drawImage(img, 0, 0);
  });
}

/** A Windows link file (.url) or a text file holding a link: a QR code to scan with the phone, pinned. */
async function qrFile(path: string) {
  const text = new TextDecoder().decode((await invoke<ArrayBuffer>("kit_read", { path })) ?? new ArrayBuffer(0));
  const url = /^URL=(.+)$/m.exec(text)?.[1]?.trim() ?? /https?:\/\/\S+/.exec(text)?.[0];
  if (!url) return say("No link in there.", 4, true);
  const { default: qrcode } = await import("qrcode-generator");
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  const cell = 8;
  await pinPicture(async (g, c) => {
    c.width = c.height = (n + 8) * cell;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#1f3d1a";
    for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) if (qr.isDark(r, q)) g.fillRect((q + 4) * cell, (r + 4) * cell, cell, cell);
  });
}

function dropItems(p: string): MenuItem[] {
  const ext = extOf(p);
  const tryIt = (f: () => Promise<unknown>) => () => void f().catch((e) => say(String(e).replace(/^Error: /, ""), 5, true));
  return [
    ...(IMAGE_EXT.includes(ext)
      ? [
          { label: t("drop.snip"), icon: "scissors", act: tryIt(() => invoke("snip_file", { path: p })) },
          { label: t("drop.pin"), icon: "pin", act: tryIt(() => pinFile(p)) },
        ]
      : []),
    ...(ext === "url" || ext === "txt" ? [{ label: t("drop.qr"), icon: "phone", act: tryIt(() => qrFile(p)) }] : []),
    ...(ext === "pdf" ? [{ label: t("drop.read"), icon: "book", act: () => void invoke("open_reader", { path: p }) }] : []),
    { label: t("drop.phone"), icon: "phone", act: tryIt(async () => say(t("drop.sent", { name: (await invoke<string>("phone_send", { path: p })) ?? "it" }), 5, true)) },
    { label: t("drop.folder"), icon: "folder", act: () => void invoke("kit_reveal", { path: p }) },
  ];
}

/** Something dragged over him: he perks up; dropped: he catches it and offers what he can do. */
function onDragOver(on: boolean) {
  if (kiwi.where === "air" || phoenix) return;
  setPose(on ? { eyes: "up", wings: "up", beak: "open" } : {});
}
function onDrop(paths: string[]) {
  const p = paths[0];
  if (!p || phoenix) return;
  setPose({ eyes: "happy", wings: "up" });
  sfx.chirp();
  dropped = p;
  showMenu();
  setTimeout(() => setPose({}), 600);
}

function menuItems(): MenuItem[] {
  if (dropped) return dropItems(dropped);
  if (snackPage)
    return [
      { label: t("menu.apple"), icon: "leaf", enabled: !props.apple, act: () => feed() },
      { label: t("menu.candy"), icon: "sparkle", enabled: !props.candy && !phoenix, act: () => giveCandy() },
      null,
      { label: t("menu.back"), icon: "home", act: showMenu },
    ];
  const gymNow = !!chubby && chubby.until - Date.now() <= GYM_MS;
  return [
    { label: t("menu.snack"), icon: "leaf", enabled: !chubby && (!props.apple || !props.candy), act: () => ((snackPage = true), showMenu()) },
    ...(chubby
      ? [{ label: gymNow ? t("menu.workingOff") : t("menu.backToNormal", { n: Math.max(1, Math.round((chubby.until - Date.now() - GYM_MS) / 60000)) }), icon: "star", enabled: !gymNow, act: backToNormal }]
      : []),
    { label: t("menu.spotlight"), icon: "search", act: () => invoke("open_spotlight") },
    { label: t("menu.toolbox"), icon: "toolbox", act: openToolbox },
    { label: t("menu.snip"), icon: "scissors", act: () => invoke("snip_screen") },
    ...(phoenix ? [{ label: t("menu.calmDown", { n: Math.max(1, Math.round((phoenix.until - Date.now()) / 60000)) }), icon: "feather", act: () => run(cooldown) }] : []),
    null,
    { label: t("menu.tour"), icon: "star", enabled: !tourActive() && !chubby, act: showMeAround },
    { label: sfx.soundStyle() === "mute" ? t("menu.soundOn") : t("menu.mute"), icon: "sounds", act: toggleMute },
    { label: t("menu.settings"), icon: "gear", act: () => invoke("open_settings") },
    { label: t("menu.hide"), icon: "eye", act: () => invoke("hide_kiwi") },
  ];
}

/** Mute remembers the style it came from, so un-muting goes back to it. */
function toggleMute() {
  if (sfx.soundStyle() === "mute") {
    const was = localStorage.getItem("kiwi.sound.was");
    sfx.setSoundStyle(was === "minimal" ? "minimal" : "cozy");
    sfx.chirp();
  } else {
    localStorage.setItem("kiwi.sound.was", sfx.soundStyle());
    sfx.setSoundStyle("mute");
  }
}

function menuIdle(ms: number) {
  clearTimeout(menuTimer);
  menuTimer = window.setTimeout(closeMenu, ms);
}

function closeMenu() {
  snackPage = false;
  dropped = null;
  if (!menuOpen) return;
  menuOpen = false;
  clearTimeout(menuTimer);
  pmenu.classList.remove("on");
  if (inTauri) void invoke("kiwi_menu_open", { on: false });
  dirty();
}

function buildMenu(fontPx: number) {
  const line = Math.round(fontPx * 1.4);
  const padX = Math.round(pad * 0.9);
  pmenu.replaceChildren(
    ...menuItems().map((it) => {
      if (!it) {
        const hr = document.createElement("hr");
        hr.style.height = `${Math.max(1, Math.round(border))}px`;
        hr.style.margin = `${Math.round(pad * 0.4)}px 0`;
        return hr;
      }
      const d = document.createElement("div");
      if (it.icon) {
        const ic = Math.round(fontPx * 1.05);
        const img = pxImg(it.icon, ic);
        img.style.cssText += `;display:inline-block;vertical-align:${-Math.round(ic * 0.18)}px;margin-right:${Math.round(pad * 0.5)}px`;
        d.append(img);
      }
      d.append(it.label);
      d.style.padding = `0 ${padX}px`;
      d.style.lineHeight = `${line}px`;
      if (it.enabled === false) d.className = "off";
      else
        d.addEventListener("click", (e) => {
          e.stopPropagation();
          closeMenu();
          it.act();
        });
      return d;
    }),
  );
  const o = "#2b2335";
  const b = border;
  pmenu.style.fontSize = `${fontPx}px`;
  pmenu.style.padding = `${Math.round(pad * 0.4)}px 0`;
  pmenu.style.boxShadow = `0 ${-b}px 0 0 ${o}, 0 ${b}px 0 0 ${o}, ${-b}px 0 0 0 ${o}, ${b}px 0 0 0 ${o}, inset 0 ${-b}px 0 0 #efe3c8`;
  pmenu.classList.add("on");
}

function showMenu() {
  if (menuOpen) return closeMenu();
  // Built at his usual text size; if that's taller or wider than his window
  // (a small Kiwiti with a long menu), built again smaller so the box fits whole.
  buildMenu(fontPx);
  const sa0 = safeArea();
  const room = Math.min((innerHeight - 2 * (Math.ceil(border) + 2)) / pmenu.offsetHeight, (sa0.r - sa0.l) / pmenu.offsetWidth);
  if (room < 1) buildMenu(Math.max(8, Math.floor(fontPx * room * 0.97)));
  const b = border;
  menuOpen = true;
  if (!carried && !onFire) run(holdStill);
  tourSaw("menu");
  if (inTauri) void invoke("kiwi_menu_open", { on: true });
  // Just above his head, kept inside the window.
  const h = headTop();
  const w = pmenu.offsetWidth;
  const hgt = pmenu.offsetHeight;
  const m = Math.ceil(b) + 2;
  const sa = safeArea();
  const x = Math.round(clamp(left + h.x * s - w / 2, sa.l, sa.r - w));
  const y = Math.round(clamp(top + (h.y - 3) * s - hgt, sa.t, innerHeight - hgt - m));
  pmenu.style.left = `${x}px`;
  pmenu.style.top = `${y}px`;
  dirty();
  menuIdle(6000);
}

pmenu.addEventListener("mousemove", () => menuIdle(4000));

// ---------------------------------------------------------------- favourite tools

let orbitOpen = false;
let orbitTimer = 0;

/** Up to five favourite tools pop out in little circles over his head. */
function showOrbit() {
  if (orbitOpen) return;
  const tabs = favourites.flatMap((id) => FAV_CHOICES.filter((t) => t[0] === id));
  if (!tabs.length || kiwi.hidden) return;
  if (menuOpen) closeMenu();
  tourSaw("orbit");
  const h = headTop();
  const d = Math.round(clamp(9 * s, 24, 34));
  const spots = orbitSpots(tabs.length, d, left + h.x * s, top + (h.y + 2) * s);
  orbit.replaceChildren(
    ...tabs.map(([id, icon, name], i) => {
      const b = document.createElement("button");
      b.replaceChildren(pxImg(icon, Math.round(d * 0.62)));
      b.title = name;
      b.style.cssText = `width:${d}px;height:${d}px;transition-delay:${i * 35}ms;left:${spots[i].x}px;top:${spots[i].y}px`;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        hideOrbit();
        sfx.chirp();
        void invoke("open_toolbox", id === "toolbox" ? {} : { tab: id });
      });
      return b;
    }),
  );
  orbitOpen = true;
  requestAnimationFrame(() => orbit.classList.add("on"));
  dirty();
  orbitStay();
}

/**
 * Where the circles go (top-left corners, window CSS px): an arc round his
 * head, spaced so they never overlap however small he is. Near a screen edge
 * the whole arc swings round to the open side instead of bunching up.
 */
function orbitSpots(n: number, d: number, cx: number, cy: number) {
  const gap = Math.max(4, d * 0.22);
  let R = d * 1.5;
  // Angle between neighbours so their centres are a circle and a gap apart.
  const stepFor = (r: number) => 2 * Math.asin(Math.min(1, (d + gap) / (2 * r)));
  while (n > 1 && stepFor(R) * (n - 1) > Math.PI * 1.1) R *= 1.12;
  const step = n > 1 ? stepFor(R) : 0;
  const sa = safeArea();
  const bottom = innerHeight - d - 4;
  const place = (mid: number) =>
    Array.from({ length: n }, (_, i) => {
      const a = mid + (i - (n - 1) / 2) * step;
      return { x: cx + R * Math.cos(a) - d / 2, y: cy + R * Math.sin(a) - d / 2 };
    });
  const fits = (ps: { x: number; y: number }[]) => ps.every((p) => p.x >= sa.l && p.x <= sa.r - d && p.y >= sa.t && p.y <= bottom);
  // Straight up first, then turning further and further to either side.
  const up = -Math.PI / 2;
  for (const turn of [0, 20, -20, 40, -40, 60, -60, 80, -80, 100, -100]) {
    const ps = place(up + (turn * Math.PI) / 180);
    if (fits(ps)) return ps.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  }
  return place(up).map((p) => ({ x: Math.round(clamp(p.x, sa.l, sa.r - d)), y: Math.round(clamp(p.y, sa.t, bottom)) }));
}

/** The mouse is still around: keep them out (a long fallback in case the leave is missed). */
function orbitStay() {
  clearTimeout(orbitTimer);
  orbitTimer = window.setTimeout(hideOrbit, 12000);
}

/** The mouse left him and his circles: they drift away after a short grace. */
function orbitLeave() {
  if (!orbitOpen) return;
  clearTimeout(orbitTimer);
  orbitTimer = window.setTimeout(hideOrbit, 700);
}

function hideOrbit() {
  if (!orbitOpen) return;
  orbitOpen = false;
  clearTimeout(orbitTimer);
  orbit.classList.remove("on");
  dirty();
  setTimeout(() => orbitOpen || orbit.replaceChildren(), 250);
}

orbit.addEventListener("mousedown", (e) => e.stopPropagation());
pmenu.addEventListener("mousedown", (e) => e.stopPropagation());

// ---------------------------------------------------------------- show / hide

function appear() {
  visible = true;
  // Back after a while away: no reminder the moment he lands.
  const soon = Date.now() + 5 * 60000;
  if (waterDue && waterDue < soon) waterDue = soon;
  if (postureDue && postureDue < soon) postureDue = soon;
  kiwi.hidden = false;
  resize();
  blinkSoon();
  run(async () => {
    // Flutters down onto the desk.
    kiwi.where = "air";
    const x = kiwi.x;
    kiwi.y = GROUND_Y - 14;
    for (let i = 0; i < 8; i++) {
      kiwi.y = GROUND_Y - 14 + (14 * (i + 1)) / 8;
      kiwi.x = x;
      setPose({ wings: i % 2 ? "up" : "down", feet: "tuck" });
      await wait(70);
    }
    kiwi.y = GROUND_Y;
    kiwi.where = "ground";
    props.perch = false;
    setPose({});
    sfx.chirp();
    // First time here: he offers the tour.
    if (!tourDone() && !demoActivity) showMeAround();
    await sit(rand(5000, 12000));
  });
}

function flyAway() {
  endChubby();
  run(async () => {
    kiwi.face = 1;
    for (let i = 0; i < 12; i++) {
      kiwi.x += 1.5;
      kiwi.y -= 2.5;
      setPose({ wings: i % 2 ? "up" : "down", feet: "tuck" });
      await wait(55);
    }
    kiwi.hidden = true;
    dirty();
    await invoke("hide_main");
  }, () => {});
}

/** Flies up and off the screen, then shows up on the phone. */
function toPhone() {
  if (onPhone) return;
  endChubby();
  onPhone = true;
  if (!visible) return void invoke("phone_arrived");
  run(async () => {
    say("Off to your phone!", 2);
    await wait(600);
    kiwi.face = 1;
    for (let i = 0; i < 14; i++) {
      kiwi.x += 1.5;
      kiwi.y -= 3;
      setPose({ wings: i % 2 ? "up" : "down", feet: "tuck" });
      await wait(55);
    }
    vanish();
    await invoke("phone_arrived");
  }, () => {});
}
/** Something needs him here (Show Kiwiti): call him back from the phone. */
function fromPhone() {
  if (!onPhone) return;
  onPhone = false;
  void invoke("phone_hop", { to: "laptop" });
}

function vanish() {
  visible = false;
  cancel();
  clearTimeout(blinkTimer);
  clearInterval(zTimer);
  clearFx();
  bubbleDone();
  bubble.classList.remove("on");
  closeMenu();
  // Back home for next time.
  kiwi.x = HOME_X;
  kiwi.y = GROUND_Y;
  kiwi.where = "ground";
  kiwi.hidden = true;
  props.perch = false;
  props.book = null;
  props.ball = null;
  props.phone = null;
  props.glass = null;
  edge = null;
  if (home) {
    const h = home;
    home = null;
    void moveWindow(h.x, h.y).then(() => invoke("set_away", { on: false }));
  }
  dirty();
}

// ---------------------------------------------------------------- wiring

type ShellSettings = {
  deskLife: boolean;
  favourites?: string[];
  waterMinutes?: number;
  postureMinutes?: number;
  alertVolume?: number;
  fxVolume?: number;
  clickModifier?: string;
  phone?: boolean;
  breakMinutes?: number;
  place?: Place | null;
  prayer?: boolean;
  prayerMethod?: string;
  prayerHanafi?: boolean;
};
let lastVolumes: [number, number] | null = null;
let sampleTimer = 0;
function applySettings(st: ShellSettings) {
  clickModifier = st.clickModifier ?? "ctrl";
  const av = st.alertVolume ?? 70;
  const fv = st.fxVolume ?? 35;
  sfx.setVolumes(av / 100, fv / 100);
  // Moving a slider in Settings plays a sample at the new level.
  if (lastVolumes && lastVolumes[0] !== av) {
    clearTimeout(sampleTimer);
    sampleTimer = window.setTimeout(() => sfx.nudge(), 250);
  } else if (lastVolumes && lastVolumes[1] !== fv) {
    clearTimeout(sampleTimer);
    sampleTimer = window.setTimeout(() => sfx.chirp(), 250);
  }
  lastVolumes = [av, fv];
  deskLife = st.deskLife;
  favourites = st.favourites ?? [];
  if (orbitOpen) hideOrbit();
  setReminders(st.waterMinutes ?? 45, st.postureMinutes ?? 30);
  breakMin = st.breakMinutes ?? 90;
  setPrayer(st);
}

async function connectTauri() {
  const { listen } = await import("@tauri-apps/api/event");
  await invoke("come_home"); // a reload mid-trip forgets where home was
  const st = await invoke<ShellSettings>("get_settings");
  if (st) applySettings(st);
  // Opening the PC in the morning counts too, not only coming back from a break.
  setTimeout(morningCheckIn, 8000);
  await listen<ShellSettings>("kiwi://settings", (e) => applySettings(e.payload));
  await listen<boolean>("kiwi://hover", (e) => {
    if (!e.payload) orbitLeave();
    else if (orbitOpen) orbitStay();
  });
  await listen("kiwi://shown", () => {
    fromPhone();
    appear();
  });
  await listen<string>("kiwi://hop", (e) => {
    if (e.payload === "phone") return toPhone();
    onPhone = false;
    if (!visible) appear();
  });
  await listen("kiwi://hide", () => flyAway());
  await listen("kiwi://hidden", () => vanish());
  await listen("kiwi://feed", () => feed());
  await listen<string>("kiwi://notice", (e) => console.warn("Kiwiti:", e.payload));
  await listen("kiwi://music", () => onMusic());
  await listen<boolean>("kiwi://playing", (e) => onPlaying(e.payload));
  await listen<boolean>("kiwi://battery", (e) => setSaver(e.payload));
  await listen("kiwi://sprint", () => {
    sfx.chord();
    earned("sprint");
    treat();
  });
  await listen<{ first?: boolean; record?: boolean }>("kiwi://grow", (e) => onGrow(e.payload ?? {}));
  await listen<FocusV>("kiwi://focus", (e) => ((focusView = e.payload), gardenTick()));
  await listen<string>("kiwi://flower", (e) => ((garden.flower = e.payload), dirty()));
  if (inTauri) focusView = (await invoke<FocusV>("focus_state")) ?? null;
  // The supporter code lives in the config folder: re-read it, so a donor's
  // look survives a cleared cache (other windows follow via storage).
  if (inTauri)
    void invoke<{ tier: number }>("supporter_tier")
      .then((t) => {
        if (String(t?.tier ?? 0) !== (localStorage.getItem(SUPPORTER_KEY) ?? "0")) localStorage.setItem(SUPPORTER_KEY, String(t?.tier ?? 0));
        skinNow = savedSkin();
        useInk(skinPalette(skinNow));
        shimmer();
        dirty();
      })
      .catch(() => {});
  gardenTick();
  window.setInterval(gardenTick, 3000);
  await listen("kiwi://fire", () => {
    if (visible && !onPhone && !phoenix && !chubby && !onFire && !carried) run(thisIsFine);
  });
  await listen<[number, number] | null>("kiwi://look", (e) => {
    const was = !!look;
    look = e.payload ? { x: (e.payload[0] - left) / s, y: (e.payload[1] - top) / s } : null;
    if (look || was) dirty();
  });
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  await getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type === "enter") onDragOver(true);
    else if (e.payload.type === "leave") onDragOver(false);
    else if (e.payload.type === "drop") onDrop(e.payload.paths);
  });
  // Ctrl+V just after clicking him: what you copied lands on him like a drop.
  await listen("kiwi://paste", async () => {
    const p = await invoke<string | null>("paste_take").catch(() => null);
    if (p === null) return say(t("drop.nothing"), 3, true);
    if (p === "") {
      setPose({ eyes: "happy", wings: "up" });
      sfx.chirp();
      setTimeout(() => setPose({}), 600);
      return;
    }
    onDrop([p as string]);
  });
  await listen<boolean>("kiwi://dance", (e) => setDance(e.payload));
  await listen("kiwi://outside", () => closeMenu());
  await listen<boolean>("kiwi://scribble", (e) => onScribble(e.payload));
  await listen("kiwi://stretch", () => onStretch());
  await listen<number>("kiwi://welcome", (e) => onWelcome(e.payload ?? 0));
  await listen<number>("kiwi://thanks", () => run(thanks));
  // His supporter code moved to another computer: back to green, gently.
  await listen<number>("kiwi://supporter", (e) => {
    localStorage.setItem(SUPPORTER_KEY, String(e.payload));
    skinNow = savedSkin();
    useInk(skinPalette(skinNow));
    shimmer();
    dirty();
    if (visible) say("Your supporter code is being used on another computer now, so it left this one. Settings, Support has the details.", 7, false, true);
  });
  await listen<string>("kiwi://say", (e) => {
    if (visible && !onPhone) say(e.payload, 4, false, true);
  });
  await listen<Alarm>("kiwi://alarm", (e) => onAlarm(e.payload));
  // A new version is out: he mentions it once (installing is in Settings).
  await listen<string>("kiwi://update", (e) => {
    if (visible) say(`Kiwiti ${e.payload} is out! Right-click me, then Settings, to update.`, 7, false, true);
  });
  await listen<string>("kiwi://update-urgent", (e) => {
    if (visible) say(`An important fix is out (Kiwiti ${e.payload}). Press Update in Settings.`, 8);
  });
  // If the window is already on screen (dev reload), start living.
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  if (await getCurrentWindow().isVisible()) appear();
}

// Design preview in a normal browser: /?demo (optionally &act=study|perch|play|nap|preen|stroll)
let demoActivity: (() => Promise<void>) | null = null;
function browserDemo() {
  document.body.style.background = "#5a6b7a";
  document.body.style.margin = "0";
  const q = new URLSearchParams(location.search);
  const acts: Record<string, () => Promise<void>> = {
    study, perch: perchTime, play, nap, preen, stroll, sit: () => sit(), balloon: balloonRide, rope: ropeTrip,
    coffee, yawn, stretch: stretchNudge, welcome: welcomeHop,
    scribble: () => ((scribbleOn = true), setTimeout(() => (scribbleOn = false), 6000), scribble()),
  };
  demoActivity = acts[q.get("act") ?? ""] ?? null;
  if (q.get("fat")) chubbyMs = Number(q.get("fat")) * 1000;
  root.style.width = `${SW * 3 * Number(q.get("scale") ?? 1)}px`;
  root.style.height = `${SH * 3 * Number(q.get("scale") ?? 1)}px`;
  root.style.position = "absolute";
  root.style.right = "20px";
  root.style.top = "40px";
  root.style.outline = "1px dashed rgba(255,255,255,.25)";
  const label = document.createElement("div");
  label.style.cssText = "position:fixed;left:8px;top:6px;font:12px system-ui;color:#e8f0f6";
  label.textContent = "w tour · m menu · a apple · p poke · s scratch · t talk · h hide/show · x phoenix · c candy · j headphones · v focus done · k peekaboo · d dance · g feathers";
  document.body.appendChild(label);
  const ro = new ResizeObserver(resize);
  ro.observe(root);
  Object.defineProperty(window, "innerWidth", { get: () => root.clientWidth });
  Object.defineProperty(window, "innerHeight", { get: () => root.clientHeight });
  addEventListener("keydown", (e) => {
    if (e.key === "a") feed();
    else if (e.key === "c") giveCandy();
    else if (e.key === "j") onPlaying(!listening);
    else if (e.key === "v") { sfx.chord(); earned("sprint"); treat(); onGrow({ first: true }); }
    else if (e.key === "m") showMenu();
    else if (e.key === "f") run(thisIsFine);
    else if (e.key === "p") poke();
    else if (e.key === "x") (phoenix ? run(cooldown) : run(ignite));
    else if (e.key === "k") run(peekaboo);
    else if (e.key === "d") setDance(!dancing);
    else if (e.key === "w") (tourActive() ? stopTour() : showMeAround());
    else if (e.key === "g" && phoenix) run(featherGame);
    else if (e.key === "s") scratch();
    else if (e.key === "t")
      say("Your Guyton says on page 412 that cardiac output equals heart rate times stroke volume, so both matter here.", 6);
    else if (e.key === "h") (visible ? (flyAway(), setTimeout(vanish, 800)) : appear());
  });
  appear();
}

// Dev builds only: a handle for poking at him from DevTools.
if (import.meta.env.DEV) {
  Object.assign(window, {
    __kiwi: {
      state: () => ({ kiwi, home, edge: edge && { ...edge, rows: edge.rows.length }, win, visible, s, left, top }),
      trip: () => run(edgeTrip),
      back: () => run(returnHome),
      feed,
      menu: showMenu,
      jam: () => run(jam),
      water: () => run(drinkWater),
      posture: () => run(sitUpStraight),
      say: (t: string) => say(t, 4, true),
      alarm: (text = "Timer") => onAlarm({ id: 0, kind: "timer", text, late: false }),
    },
  });
}

if (inTauri) connectTauri();
else browserDemo();

// Kiwi Link: paired phones reach this laptop from anywhere (see src/link).
void import("../link/host").then((m) => m.startLinkHost()).catch(() => {});
