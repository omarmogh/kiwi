/// <reference types="vite/client" />
import "@fontsource/pixelify-sans/latin-500.css";
import * as sfx from "./sfx";
import { STATES, type KiwiState } from "../shared/settings";
import { bench, bird, branch, paint, perch, restPose, PROPS, HIT, SIZE, type Pose } from "./sprite";

/**
 * Kiwi's patch of desk: a small transparent window above the taskbar.
 *
 * Out of a conversation he lives quietly here: sits, reads a tiny book,
 * perches on a stick, plays with a ball, preens, naps. In a conversation he
 * turns to you and his status gem shows listening / thinking / speaking.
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

const gem = document.createElement("div");
gem.className = "gem";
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
root.append(canvas, gem, bubble, pmenu);

const style = document.createElement("style");
style.textContent = `
  #root { position: relative; height: 100%; overflow: hidden; }
  canvas { position: absolute; image-rendering: pixelated; }
  .gem { position: absolute; display: none; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
         background: #3ee07a; pointer-events: none; }
  .gem.on { display: block; }
  .gem.listening { background: #3ee07a; animation: pulse 1.4s steps(2, jump-none) infinite; }
  .gem.thinking { background: #ffc93c; animation: pulse .8s steps(2, jump-none) infinite; }
  .gem.speaking { background: #4fb4ff; }
  .gem.waiting { background: #b48cff; }
  .gem.error { background: #ff5a5a; }
  @keyframes pulse { 50% { opacity: .3; } }
  .bubble { position: absolute; display: none; background: #fffaf0; color: #23301f; pointer-events: none;
            font-family: "Pixelify Sans", monospace; font-weight: 500; white-space: pre; }
  .bubble.on { display: block; }
  .bubble .text span { visibility: hidden; }
  .bubble b { position: absolute; right: 3px; bottom: 0; font-weight: 500; color: #3f8a26; visibility: hidden;
              animation: blink .9s steps(1) infinite; }
  .bubble.more b { visibility: visible; }
  .bubble i { position: absolute; display: block; }
  @keyframes blink { 50% { opacity: 0; } }
  .pmenu { position: absolute; display: none; background: #fffaf0; color: #23301f; white-space: pre;
           font-family: "Pixelify Sans", monospace; font-weight: 500; user-select: none; cursor: default; }
  .pmenu.on { display: block; }
  .pmenu div:hover { background: #c9f27c; }
  .pmenu div.off { color: #b3ab98; }
  .pmenu div.off:hover { background: none; }
  .pmenu hr { border: 0; background: #e6d9bb; }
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
  apple: null as null | { x: number; y: number; bite: number },
  book: null as null | { x: number; page: number },
  ball: null as null | { x: number },
  phone: null as null | number, // frame while he texts
  glass: null as null | { x: number; level: number },
  mug: null as null | { x: number },
  pad: null as null | { x: number; page: number },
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
function dirty() {
  if (!frame) frame = requestAnimationFrame(paintScene);
}

function shownPose(): Pose {
  const p = { ...kiwi.pose };
  if (kiwi.blink && p.eyes === "open") p.eyes = "closed";
  return p;
}

let sentRects = "";
function paintScene() {
  frame = 0;
  ctx.clearRect(0, 0, SW, SH);
  // His desk things stay at home while he's off at an edge.
  const atHome = !home;
  if (atHome && props.perch) paint(ctx, perch(PERCH_H), PERCH_X, SH - PERCH_H);
  if (edge) {
    const e = edge;
    paint(ctx, e.rows, e.x + Math.round(e.dx * e.off), e.y + Math.round(e.dy * e.off), e.flip);
  }
  if (atHome && props.book) paint(ctx, props.book.page ? PROPS.book2 : PROPS.book, props.book.x, SH - 5);
  if (atHome && props.ball) paint(ctx, PROPS.ball, Math.round(props.ball.x), SH - 4);
  const flip = kiwi.face < 0;
  if (props.glass) paint(ctx, PROPS[`glass${props.glass.level}`], props.glass.x, SH - 6);
  if (props.mug) paint(ctx, PROPS.mug, props.mug.x, SH - 5, flip);
  if (atHome && props.pad) paint(ctx, props.pad.page ? PROPS.pad2 : PROPS.pad, props.pad.x, SH - 5);
  if (!kiwi.hidden) paint(ctx, bird(shownPose()), Math.round(kiwi.x), Math.round(kiwi.y), flip);
  if (!kiwi.hidden && isNight()) {
    const h = headTop();
    // headTop sits a touch toward the beak; the cap centres on the crown.
    paint(ctx, PROPS.cap, Math.round(h.x - 3.5 - kiwi.face * 1.5), Math.round(h.y) - 4, flip);
  }
  if (props.phone !== null && !kiwi.hidden)
    paint(ctx, props.phone ? PROPS.phone2 : PROPS.phone, Math.round(kiwi.x) + (flip ? 6 : 14), Math.round(kiwi.y) + 13);
  if (props.apple) {
    const a = props.apple;
    const art = [PROPS.apple, PROPS.apple1, PROPS.apple2, PROPS.apple3][a.bite];
    paint(ctx, art, Math.round(a.x), Math.round(a.y) + 7 - art.length);
  }
  for (const f of fx) paint(ctx, PROPS[f.kind], Math.round(f.x), Math.round(f.y));
  placeGem();
  placeBubble();

  // Tell the shell where he is, so clicks land on him and pass through elsewhere.
  const hx = flip ? SIZE - HIT.x - HIT.w : HIT.x;
  const r = kiwi.hidden
    ? []
    : [[left + (kiwi.x + hx) * s, top + (kiwi.y + HIT.y) * s, HIT.w * s, HIT.h * s].map(Math.round)];
  if (menuOpen) {
    const b = Math.ceil(border);
    r.push([pmenu.offsetLeft - b, pmenu.offsetTop - b, pmenu.offsetWidth + 2 * b, pmenu.offsetHeight + 2 * b]);
  }
  const key = JSON.stringify(r);
  if (key !== sentRects) {
    sentRects = key;
    invoke("set_hit_rects", { rects: r });
  }
}

/** Head-top centre in art pixels, for the gem, bubble and effects. */
function headTop() {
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
  for (const [id, reject] of pending) {
    clearTimeout(id);
    reject(CANCEL);
  }
  pending.clear();
}

/** Runs one activity or reaction; when it ends by itself, `then` picks what's next. */
function run(job: () => Promise<void>, then: () => void = next) {
  cancel();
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
  if (!fxTimer) fxTimer = window.setInterval(stepFx, 120);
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
  if (props.perch && !focused) {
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

async function sit(ms = rand(20000, 60000)) {
  setPose({});
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await wait(rand(4000, 11000));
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

async function study() {
  // Room for the book in front of him.
  const x = clamp(kiwi.x, kiwi.face > 0 ? MIN_X : MIN_X + 6, kiwi.face > 0 ? SW - 31 : MAX_X);
  await walkTo(x);
  props.book = { x: kiwi.face > 0 ? kiwi.x + 19 : kiwi.x - 6, page: 0 };
  setPose({ eyes: "down", hy: 1, hx: 1 });
  const end = Date.now() + rand(40000, 100000);
  while (Date.now() < end) {
    await wait(rand(4000, 8000));
    if (Math.random() < 0.6) {
      props.book.page = 1; // turn the page
      dirty();
      await wait(450);
      props.book.page = 0;
      dirty();
    } else {
      setPose({ eyes: "up" }); // thinking it over
      await wait(rand(1200, 2500));
      setPose({ eyes: "down", hy: 1, hx: 1 });
    }
  }
  setPose({});
  await wait(600);
  props.book = null;
  dirty();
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

// ---- time of day: coffee in the morning, a nightcap late at night

function isNight() {
  const h = new Date().getHours();
  return h >= 23 || h < 5;
}

let lastCoffee = 0;
async function coffee() {
  lastCoffee = Date.now();
  const x = clamp(kiwi.x, kiwi.face > 0 ? MIN_X : MIN_X + 4, kiwi.face > 0 ? SW - 28 : MAX_X);
  await walkTo(x);
  const mx = clamp(kiwi.face > 0 ? Math.round(kiwi.x) + 18 : Math.round(kiwi.x) - 2, 1, SW - 8);
  props.mug = { x: mx };
  dirty();
  const steam = window.setInterval(() => addFx("huff", mx + 2, SH - 9, -0.25, 7), 1600);
  try {
    for (let sip = 0; sip < Math.round(rand(3, 5)); sip++) {
      await wait(rand(4000, 9000));
      setPose({ beak: "open", hy: 2, hx: 1, eyes: "closed" });
      sfx.sip();
      await wait(500);
      setPose({ eyes: "happy" });
      await wait(900);
      setPose({});
    }
    await wait(rand(3000, 6000));
  } finally {
    clearInterval(steam);
    props.mug = null;
    dirty();
  }
}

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
  say("Still up? One last chapter?", 4, true);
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

function onWelcome() {
  if (!away()) run(welcomeHop);
}

async function welcomeHop() {
  if (edge) await returnHome();
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  sfx.trill();
  say("Welcome back!", 2.5);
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
  if (forced) return forced;  const hour = new Date().getHours();
  const night = hour >= 23 || hour < 6;
  const morning = hour >= 6 && hour < 11;
  const afternoon = hour >= 12 && hour < 18;
  if (props.apple && Math.random() < 0.7) return snack;
  if (!deskLife) return Math.random() < (night ? 0.5 : 0.15) ? nap : () => sit();
  const options: [() => Promise<void>, number][] = [
    [() => sit(), 30],
    [stroll, 12],
    [inTauri ? edgeTrip : perchTime, 14],
    [study, afternoon ? 26 : 14],
    [coffee, morning && Date.now() - lastCoffee > 40 * 60000 ? 16 : 0],
    [play, 7],
    [preen, 10],
    [nap, night ? 40 : 9],
  ];
  const total = options.reduce((t, o) => t + o[1], 0);
  let r = Math.random() * total;
  for (const [f, w] of options) if ((r -= w) < 0) return f;
  return () => sit();
}

function next() {
  if (!visible) return;
  if (focused) return focusPose();
  if (chatBox) {
    return run(async () => {
      if (!atChat) await goToChat();
      await (texting ? textOnPhone() : chatSit());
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

// ---- the chat box: he stands on top of it and texts while he answers

type Geometry = { x: number; y: number; w: number; h: number };
/** The open chat window (physical px), or null. */
let chatBox: Geometry | null = null;
let atChat = false;
let texting = false;
const STAND_X = 30;
/** Gap between the chat window's edge and its card (CSS px, see chat/style). */
const CARD_INSET = 8;

function chatSpot(g: Geometry) {
  const dpr = window.devicePixelRatio || 1;
  return {
    x: Math.round(g.x + g.w * 0.72 - (left + (STAND_X + 12) * s) * dpr),
    // Feet on the card's top edge.
    y: Math.round(g.y + CARD_INSET * dpr - (top + (SH - 1) * s) * dpr),
  };
}

async function goToChat() {
  const g = chatBox;
  if (!g || !inTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const p = await getCurrentWindow().outerPosition();
  win = { x: p.x, y: p.y };
  if (!home) {
    home = { ...win };
    await invoke("set_away", { on: true });
  }
  props.book = null;
  props.ball = null;
  if (kiwi.where !== "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), 16, "air");
  if (edge) {
    await slideEdge(false);
    edge = null;
  }
  props.perch = false;
  const t = chatSpot(chatBox ?? g);
  await glide(t.x, t.y);
  await moveWindow(t.x, t.y);
  win = t;
  atChat = true;
  await flyTo(STAND_X, GROUND_Y, "ground");
  kiwi.face = -1; // looking down at the conversation
  dirty();
}

/** Waiting on the chat box between messages. */
async function chatSit() {
  if (Math.random() < 0.2) await preen();
  else await sit(rand(20000, 50000));
}

/** Taps away at his mini phone while the answer comes in. */
async function textOnPhone() {
  props.phone = 0;
  try {
    let n = 0;
    while (texting) {
      setPose({ eyes: "down", hy: 1, hx: 1, beak: n % 4 === 0 ? "open" : "shut" });
      props.phone = n % 2;
      dirty();
      if (n % 6 === 0) {
        const px = Math.round(kiwi.x) + (kiwi.face < 0 ? 6 : 14);
        addFx("dot", px + 1 + (n % 12 ? 2 : 0), kiwi.y + 11, -0.3, 4);
      }
      n++;
      await wait(rand(150, 260));
    }
  } finally {
    props.phone = null;
    dirty();
  }
  setPose({ eyes: "happy" }); // sent!
  await wait(900);
  setPose({});
  await sit(rand(15000, 40000));
}

// ---- music: a short dance at the start of a new song

let lastJam = 0;
let jamming = false;

function onMusic() {
  if (!visible || kiwi.hidden || focused || texting || jamming || voiceState !== "idle") return;
  if (Date.now() - lastJam < 60000) return;
  lastJam = Date.now();
  run(jam);
}

async function jam() {
  jamming = true;
  try {
    if (kiwi.where === "perch" && !home) await flyDown();
    const end = Date.now() + rand(15000, 30000);
    const canStep = kiwi.where === "ground";
    const x0 = Math.round(kiwi.x);
    const note = () => addFx("note", headTop().x + kiwi.face * 5, kiwi.y + 1, -0.45, 9, kiwi.face * 0.2);
    note();
    let beat = 0;
    while (Date.now() < end) {
      const on = beat % 2 === 0;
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
      const move = Math.floor(beat / 8) % 3;
      if (move === 0) setPose({ eyes: "happy", hy: on ? 2 : 0, hx: on ? 1 : 0 });
      else if (move === 1) setPose({ eyes: "happy", hy: 1, hx: on ? -1 : 1, wings: on ? "up" : "fold" });
      else {
        if (canStep) kiwi.x = clamp(x0 + [0, 2, 0, -2][beat % 4], MIN_X, MAX_X);
        setPose({ eyes: "happy", feet: on ? "stepA" : "stepB", hy: on ? 1 : 0 });
      }
      if (beat % 6 === 0) note();
      beat++;
      await wait(480);
    }
    kiwi.x = x0;
    setPose({ eyes: "happy", fluff: true });
    await wait(700);
    setPose({});
  } finally {
    jamming = false;
  }
  await sit(rand(8000, 15000));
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

/** In a conversation, mid-song or otherwise not free for a little reaction. */
function busy() {
  return !visible || kiwi.hidden || focused || texting || jamming || typing || voiceState !== "idle" || menuOpen;
}

/** Free for a desk reaction: also not on the phone or at the chat box. */
function away() {
  return busy() || onPhone || !!chatBox;
}

function checkReminders() {
  const now = Date.now();
  const water = waterDue && now >= waterDue;
  const posture = postureDue && now >= postureDue;
  if (!water && !posture) return;
  if (busy()) {
    // Not while you're talking to him: a couple of minutes later.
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
}, 30000);

async function drinkWater() {
  if (edge) await returnHome();
  if (kiwi.where === "perch" && !home) await flyDown();
  if (kiwi.where !== "ground") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  // Room for the glass in front of him.
  if (!chatBox) await walkTo(clamp(kiwi.x, kiwi.face > 0 ? MIN_X : MIN_X + 2, kiwi.face > 0 ? SW - 26 : MAX_X));
  const gx = clamp(kiwi.face > 0 ? Math.round(kiwi.x) + 19 : Math.round(kiwi.x), 1, SW - 6);
  setPose({ eyes: "up" });
  addFx("drop", gx + 1, SH - 14, 0.5, 5);
  await wait(500);
  props.glass = { x: gx, level: 3 };
  sfx.nudge();
  say("Drink some water!", 3, true);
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

async function sitUpStraight() {
  if (kiwi.where === "air") await flyTo(clamp(kiwi.x, MIN_X, MAX_X), GROUND_Y, "ground");
  // A slouchy bird...
  setPose({ eyes: "down", hy: 2, hx: 1, fluff: true });
  await wait(1300);
  // ...that sits up tall.
  addFx("bang", headTop().x + kiwi.face * 5, kiwi.y - 4, -0.3, 6);
  sfx.nudge();
  say("Sit up straight!", 3, true);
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
    if (focused || voiceState !== "idle" || !visible) say(line, 10, true);
    else run(() => ringAlarm(line));
  }, 250);
}

// ---------------------------------------------------------------- talking

let focused = false;
let visible = false;
let voiceState: KiwiState = "idle";
// Cosmetic sounds stay quiet while you talk to him (the mic is open) or he is hidden.
sfx.setFxGate(() => voiceState !== "idle" || !visible);
let speechLevel: number | null = null;
let thinkTimer = 0;
let deskLife = true;
let bubbleOn = true;
let phoneOn = false;
/** He is over on the phone holder (the window stays, empty and click-through). */
let onPhone = false;

function placeGem() {
  const on = focused || voiceState === "speaking";
  gem.classList.toggle("on", on && !kiwi.hidden);
  if (!on) return;
  const h = headTop();
  const size = Math.max(6, Math.round(s * 2.4));
  gem.style.width = gem.style.height = `${size}px`;
  gem.style.left = `${Math.round(left + (h.x + kiwi.face * 6) * s - size / 2)}px`;
  gem.style.top = `${Math.round(top + (h.y - 1) * s - size)}px`;
}

function focusPose() {
  clearInterval(thinkTimer);
  thinkTimer = 0;
  gem.className = `gem on ${voiceState === "idle" ? "listening" : voiceState}`;
  switch (voiceState) {
    case "thinking":
    case "executing":
      setPose({ eyes: "up" });
      thinkTimer = window.setInterval(() => {
        const h = headTop();
        for (let i = 0; i < 3; i++) {
          window.setTimeout(() => addFx("dot", h.x + kiwi.face * (4 + i * 2), h.y - 3, -0.2, 5), i * 220);
        }
      }, 1600);
      break;
    case "speaking":
      setPose({ beak: (speechLevel ?? 0) > 0.12 ? "open" : "shut" });
      if (speechLevel === null) chatter();
      break;
    case "error":
      setPose({ eyes: "cross" });
      break;
    default:
      setPose({});
  }
}

/** Beak rhythm for previews, when no real audio level arrives. */
let chatterTimer = 0;
function chatter() {
  clearTimeout(chatterTimer);
  chatterTimer = window.setTimeout(() => {
    if (voiceState !== "speaking" || speechLevel !== null) return;
    kiwi.pose.beak = kiwi.pose.beak === "open" ? "shut" : "open";
    dirty();
    chatter();
  }, rand(110, 200));
}

function startFocus() {
  focused = true;
  voiceState = "listening";
  run(async () => {
    if (home && !chatBox) await returnHome();
    // Turns towards the middle of the screen and perks up.
    const mid = (screen.availWidth || innerWidth) / 2;
    const me = window.screenX + left + (kiwi.x + 12) * s;
    kiwi.face = me > mid ? -1 : 1;
    clearFx();
    props.book = null;
    props.ball = null;
    if (kiwi.where === "ground") {
      kiwi.y = GROUND_Y - 2;
      setPose({ feet: "tuck" });
      await wait(120);
      kiwi.y = GROUND_Y;
    }
    addFx("bang", headTop().x + kiwi.face * 5, kiwi.y - 4, -0.3, 5);
    focusPose();
  }, () => {});
}

function endFocus() {
  focused = false;
  voiceState = "idle";
  speechLevel = null;
  clearInterval(thinkTimer);
  gem.className = "gem";
  run(() => sit(rand(4000, 9000)));
}

function onVoiceState(st: KiwiState) {
  if (st !== "speaking") speechLevel = null;
  const was = voiceState;
  voiceState = st;
  if (focused) {
    cancel();
    focusPose();
  } else if (st === "speaking") {
    // "Test voice" from settings while he's pottering about.
    gem.className = "gem on speaking";
    if (speechLevel === null) chatter();
  } else if (was === "speaking") {
    gem.className = "gem";
    kiwi.pose.beak = "shut";
    dirty();
  }
  if (st === "listening" || st === "thinking") bubbleDone();
}

function setSpeechLevel(level: number) {
  speechLevel = level;
  if (voiceState !== "speaking") return;
  const open = level > 0.12 ? "open" : "shut";
  if (kiwi.pose.beak !== open) {
    kiwi.pose.beak = open;
    dirty();
  }
}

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
  more.style.right = `${Math.max(2, Math.round(padX * 0.35))}px`;
  const o = "#1f3d1a";
  const b = border;
  // Pixel-art box: a border on each side, notched corners, a soft lower edge.
  bubble.style.boxShadow = `0 ${-b}px 0 0 ${o}, 0 ${b}px 0 0 ${o}, ${-b}px 0 0 0 ${o}, ${b}px 0 0 0 ${o}, inset 0 ${-b}px 0 0 #efe3c8`;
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

type Line = { text: string; secs: number };
const lineQueue: Line[] = [];
let typing = false;
let bubbleTimers: number[] = [];
let bubbleBox = { w: 0, h: 0 };

function bubbleLater(ms: number, f: () => void) {
  bubbleTimers.push(window.setTimeout(f, ms));
}

/** `force`: shown even with the bubble turned off (his reminders). */
function say(text: string, secs: number, force = false) {
  if ((!bubbleOn && !force) || !text.trim()) return;
  lineQueue.push({ text: text.trim(), secs: Math.max(0.6, secs) });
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
      await wait(130);
      kiwi.y = y;
      setPose({});
      await wait(1200);
    }
    if (!focused) await sit(rand(6000, 15000));
  }, focused ? focusPose : next);
}

let scratchUntil = 0;
let scratchRunning = false;
function scratch() {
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
    if (!focused) await sit(rand(8000, 20000));
  }, focused ? focusPose : next);
}

async function feed() {
  if (props.apple) return;
  const recent = apples.filter((t) => Date.now() - t < 30 * 60 * 1000).length;
  props.apple = { x: 0, y: -20, bite: 0 };
  run(async () => {
    if (home && !chatBox) await returnHome();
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
    if (!focused) await sit(rand(8000, 15000));
  }, focused ? focusPose : next);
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

// Ctrl+click (key set in Settings) = talk; keep holding = the chat opens.
let clickModifier = "ctrl";
const HOLD_FOR_CHAT = 650;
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
  if (e.button !== 0 || !overBird(e)) return;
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
        void invoke("open_chat");
      }, HOLD_FOR_CHAT),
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
      void invoke("talk");
    }
    return;
  }
  if (e.button === 0 && press) poke();
  press = null;
});
addEventListener("blur", endGesture);
addEventListener("mousemove", async (e) => {
  if (press && e.buttons & 1) {
    if (Math.hypot(e.screenX - press.x, e.screenY - press.y) > 4) {
      press = null;
      await carry();
    }
    return;
  }
  if (!overBird(e)) return;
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
async function carry() {
  if (!inTauri) return;
  cancel();
  let was: Where = kiwi.where === "perch" ? "perch" : "ground";
  if (home) {
    // Dropped somewhere new: that's home now (and he stays off the chat box).
    home = null;
    edge = null;
    atChat = false;
    chatBox = null;
    props.phone = null;
    was = "ground";
    kiwi.y = GROUND_Y;
    await invoke("set_away", { on: false });
  }
  setPose({ wings: "up", feet: "tuck" });
  let flap = 0;
  const flapper = window.setInterval(() => {
    setPose({ wings: flap++ % 2 ? "up" : "down", feet: "tuck" });
  }, 110);
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  const land = () => {
    clearInterval(flapper);
    unlisten?.();
    kiwi.where = was;
    setPose({});
    focused ? focusPose() : run(() => sit(rand(5000, 12000)));
    // His spot is a bottom corner: he glides to the nearer one and saves it.
    if (!home && !atChat) {
      void (async () => {
        const c = await invoke<[number, number] | null>("home_corner");
        if (!c) return;
        const p = await w.outerPosition();
        win = { x: p.x, y: p.y };
        if (Math.hypot(c[0] - p.x, c[1] - p.y) > 4) await glide(c[0], c[1]);
        setPose({});
      })();
    }
  };
  let unlisten: (() => void) | undefined;
  unlisten = await w.onMoved(() => {
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(land, 350);
  });
  settleTimer = window.setTimeout(land, 1500);
  await w.startDragging();
}

// Right-click menu, drawn in his own window in the same pixel style as the
// speech bubble. (A native Windows menu needs keyboard focus, which his
// window never takes.) It closes on a pick, a click elsewhere on him, or
// after a few seconds without the mouse on it.
let menuOpen = false;
let menuTimer = 0;
type MenuItem = { label: string; enabled?: boolean; act: () => void } | null;

function menuItems(): MenuItem[] {
  return [
    { label: "Give an apple", enabled: !props.apple, act: () => feed() },
    { label: focused ? "End the chat" : "Talk to me", act: () => invoke("talk") },
    { label: chatBox ? "Close the chat box" : "Chat box", act: () => invoke(chatBox ? "chat_close" : "open_chat") },
    { label: `Speech bubble: ${bubbleOn ? "on" : "off"}`, act: () => invoke("set_speech_bubble", { on: !bubbleOn }) },
    { label: "Toolbox", act: () => invoke("open_toolbox") },
    { label: "Snip to vault", act: () => invoke("vault_snip") },
    ...(phoneOn ? [{ label: "Go to my phone", act: () => void invoke("phone_hop", { to: "phone" }).catch((e) => say(String(e), 4)) }] : []),
    null,
    { label: "Settings", act: () => invoke("open_settings") },
    { label: "Hide Kiwi", act: () => invoke("hide_kiwi") },
  ];
}

function menuIdle(ms: number) {
  clearTimeout(menuTimer);
  menuTimer = window.setTimeout(closeMenu, ms);
}

function closeMenu() {
  if (!menuOpen) return;
  menuOpen = false;
  clearTimeout(menuTimer);
  pmenu.classList.remove("on");
  dirty();
}

function showMenu() {
  if (menuOpen) return closeMenu();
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
      d.textContent = it.label;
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
  const o = "#1f3d1a";
  const b = border;
  pmenu.style.fontSize = `${fontPx}px`;
  pmenu.style.padding = `${Math.round(pad * 0.4)}px 0`;
  pmenu.style.boxShadow = `0 ${-b}px 0 0 ${o}, 0 ${b}px 0 0 ${o}, ${-b}px 0 0 0 ${o}, ${b}px 0 0 0 ${o}, inset 0 ${-b}px 0 0 #efe3c8`;
  pmenu.classList.add("on");
  menuOpen = true;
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
    await sit(rand(5000, 12000));
  });
}

function flyAway() {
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
/** Something needs him here (chat, voice, Show Kiwi): call him back from the phone. */
function fromPhone() {
  if (!onPhone) return;
  onPhone = false;
  void invoke("phone_hop", { to: "laptop" });
}

function vanish() {
  visible = false;
  cancel();
  clearTimeout(blinkTimer);
  clearInterval(thinkTimer);
  clearInterval(zTimer);
  clearFx();
  bubbleDone();
  bubble.classList.remove("on");
  closeMenu();
  focused = false;
  gem.className = "gem";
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
  atChat = false;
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
  speechBubble: boolean;
  deskLife: boolean;
  waterMinutes?: number;
  postureMinutes?: number;
  alertVolume?: number;
  fxVolume?: number;
  clickModifier?: string;
  phone?: boolean;
  breakMinutes?: number;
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
  bubbleOn = st.speechBubble;
  deskLife = st.deskLife;
  phoneOn = !!st.phone;
  setReminders(st.waterMinutes ?? 45, st.postureMinutes ?? 30);
  breakMin = st.breakMinutes ?? 90;
  if (!bubbleOn) {
    bubbleDone();
    bubble.classList.remove("on");
  }
}

async function connectTauri() {
  const { listen } = await import("@tauri-apps/api/event");
  await invoke("come_home"); // a reload mid-trip forgets where home was
  const open = await invoke<Geometry | null>("chat_geometry");
  if (open) chatBox = open;
  const st = await invoke<ShellSettings>("get_settings");
  if (st) applySettings(st);
  await listen<ShellSettings>("kiwi://settings", (e) => applySettings(e.payload));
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
  await listen("kiwi://summon", () => {
    if (onPhone) return; // talking to him from the phone: he stays there
    if (!visible) appear();
    startFocus();
  });
  await listen("kiwi://unfocus", () => endFocus());
  await listen("kiwi://feed", () => feed());
  await listen<string>("kiwi://state", (e) => {
    const s = e.payload as KiwiState;
    if ((STATES as string[]).includes(s)) onVoiceState(s);
  });
  await listen<number>("kiwi://level", (e) => setSpeechLevel(e.payload));
  await listen<[string, number]>("kiwi://line", (e) => say(e.payload[0], e.payload[1]));
  await listen<string>("kiwi://notice", (e) => console.warn("Kiwi:", e.payload));
  await listen("kiwi://music", () => onMusic());
  await listen<boolean>("kiwi://scribble", (e) => onScribble(e.payload));
  await listen("kiwi://stretch", () => onStretch());
  await listen("kiwi://welcome", () => onWelcome());
  await listen<Alarm>("kiwi://alarm", (e) => onAlarm(e.payload));
  // A new version is out: he mentions it once (installing is in Settings).
  await listen<string>("kiwi://update", (e) => {
    if (visible && !focused) say(`Kiwi ${e.payload} is out! Right-click me, then Settings, to update.`, 7);
  });
  await listen<Geometry>("kiwi://chat", (e) => {
    chatBox = e.payload;
    if (atChat) {
      // The chat window moved: he rides along.
      win = chatSpot(chatBox);
      void moveWindow(win.x, win.y);
    } else if (visible && !focused) next();
  });
  await listen("kiwi://chat-closed", () => {
    const was = chatBox || atChat;
    chatBox = null;
    atChat = false;
    texting = false;
    if (was && visible && !focused) run(returnHome);
  });
  await listen<boolean>("kiwi://texting", (e) => {
    const was = texting;
    texting = e.payload;
    if (texting !== was && atChat && visible && !focused) next();
  });
  await listen<string>("kiwi://preview", (e) => {
    if (!(STATES as string[]).includes(e.payload)) return;
    const s = e.payload as KiwiState;
    if (focused) return onVoiceState(s);
    // Show the state for a few seconds, then back to his day.
    focused = true;
    onVoiceState(s);
    if (s === "speaking") say("Hi! This is how I look while I'm talking to you.", 3);
    window.setTimeout(() => {
      if (voiceState === s) endFocus();
    }, 4000);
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
    study, perch: perchTime, play, nap, preen, stroll, sit: () => sit(),
    coffee, yawn, stretch: stretchNudge, welcome: welcomeHop,
    scribble: () => ((scribbleOn = true), setTimeout(() => (scribbleOn = false), 6000), scribble()),
  };
  demoActivity = acts[q.get("act") ?? ""] ?? null;
  root.style.width = `${SW * 3 * Number(q.get("scale") ?? 1)}px`;
  root.style.height = `${SH * 3 * Number(q.get("scale") ?? 1)}px`;
  root.style.position = "absolute";
  root.style.right = "20px";
  root.style.top = "40px";
  root.style.outline = "1px dashed rgba(255,255,255,.25)";
  const label = document.createElement("div");
  label.style.cssText = "position:fixed;left:8px;top:6px;font:12px system-ui;color:#e8f0f6";
  label.textContent = "f focus · m menu · 1-9 state · a apple · p poke · s scratch · t talk · h hide/show";
  document.body.appendChild(label);
  const ro = new ResizeObserver(resize);
  ro.observe(root);
  Object.defineProperty(window, "innerWidth", { get: () => root.clientWidth });
  Object.defineProperty(window, "innerHeight", { get: () => root.clientHeight });
  addEventListener("keydown", (e) => {
    if (e.key === "f") focused ? endFocus() : startFocus();
    else if (e.key === "a") feed();
    else if (e.key === "m") showMenu();
    else if (e.key === "p") poke();
    else if (e.key === "s") scratch();
    else if (e.key === "t")
      say("Your Guyton says on page 412 that cardiac output equals heart rate times stroke volume, so both matter here.", 6);
    else if (e.key === "h") (visible ? (flyAway(), setTimeout(vanish, 800)) : appear());
    else {
      const i = Number(e.key) - 1;
      if (i >= 0 && i < STATES.length) onVoiceState(STATES[i]);
    }
  });
  if (q.get("state")) {
    startFocus();
    onVoiceState(q.get("state") as KiwiState);
  }
  appear();
}

// Dev builds only: a handle for poking at him from DevTools.
if (import.meta.env.DEV) {
  Object.assign(window, {
    __kiwi: {
      state: () => ({ kiwi, home, edge: edge && { ...edge, rows: edge.rows.length }, win, visible, focused, s, left, top }),
      trip: () => run(edgeTrip),
      back: () => run(returnHome),
      feed,
      menu: showMenu,
      jam: () => run(jam),
      water: () => run(drinkWater),
      posture: () => run(sitUpStraight),
      say: (t: string) => say(t, 4, true),
      alarm: (text = "Timer") => onAlarm({ id: 0, kind: "timer", text, late: false }),
      chat: () => ({ chatBox, atChat, texting }),
    },
  });
}

if (inTauri) connectTauri();
else browserDemo();
