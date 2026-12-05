// The phoenix transformation, full screen. Kiwiti streaks to the middle of the
// monitor, the world goes dark, he trembles while fire gathers into him, the
// screen cracks and whites out, and the phoenix screams over everything.
// Then he dives back to his spot and this window closes itself.
// One canvas, plain fillRects and one scaled sprite blit per frame: no CSS
// filters, cheap enough for a budget laptop.
import "../shared/pixel.css";
import { bird, paint, restPose, CREST, PHOENIX, TAILFIRE, SIZE, type Pose } from "../avatar/sprite";
import { wearSkin } from "../avatar/skins";

wearSkin();

const inTauri = "__TAURI_INTERNALS__" in window;
const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
const dpr = window.devicePixelRatio || 1;

document.documentElement.style.cssText = "margin:0;background:transparent;overflow:hidden";
document.body.style.cssText = "margin:0;background:transparent;overflow:hidden";
const cv = document.createElement("canvas");
cv.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh";
document.body.append(cv);
const ctx = cv.getContext("2d")!;

// The sprite is painted small, then blown up without smoothing.
const sp = document.createElement("canvas");
sp.width = 48;
sp.height = 40;
const sctx = sp.getContext("2d")!;

let W = 0;
let H = 0;
function size() {
  W = innerWidth;
  H = innerHeight;
  cv.width = Math.round(W * dpr);
  cv.height = Math.round(H * dpr);
}
size();
addEventListener("resize", size);

// Where Kiwiti is (CSS px within this window); default: lower right.
const home = {
  x: q.has("x") ? Number(q.get("x")) / dpr : W * 0.85,
  y: q.has("y") ? Number(q.get("y")) / dpr : H * 0.85,
};
const mid = { x: W / 2, y: H * 0.46 };
/** Art pixel size at full height: the bird fills about 40% of the screen. */
const BIG = Math.max(6, Math.floor((Math.min(W, H) * 0.4) / SIZE));
const SMALL = 3;

const T = {
  streak: 450, // flies to the middle
  rage: 2500, // trembling, fire gathering, heartbeat
  crack: 2950, // cracks of light
  flash: 3150, // white out
  roar: 6000, // the phoenix, centre stage
  dive: 6800, // back home
};

type Bit = { x: number; y: number; vx: number; vy: number; life: number; max: number; c: string; s: number };
let bits: Bit[] = [];
const FIRE = ["#ffd23f", "#ff7a1a", "#ff3b1f", "#e5383b", "#fff3b0"];
const pick = <V,>(a: V[]) => a[(Math.random() * a.length) | 0];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const ease = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

/** Jagged cracks from the centre, fixed per run. */
const cracks = Array.from({ length: 9 }, (_, i) => {
  const a = (i / 9) * Math.PI * 2 + Math.random() * 0.4;
  const pts: [number, number][] = [[0, 0]];
  let r = 0;
  let ang = a;
  while (r < Math.hypot(W, H)) {
    r += 30 + Math.random() * 60;
    ang += (Math.random() - 0.5) * 0.5;
    pts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
  }
  return pts;
});

function drawBird(cx: number, cy: number, k: number, pose: Pose, fire: boolean, flame: number, flip = false) {
  sctx.clearRect(0, 0, sp.width, sp.height);
  const bx = 12;
  const by = 8;
  const pal = fire ? PHOENIX : undefined; // undefined: his chosen skin
  if (fire) paint(sctx, TAILFIRE[flame % 2], flip ? bx + SIZE : bx - 7, by + 16, flip, PHOENIX);
  paint(sctx, bird(pose), bx, by, flip, pal);
  if (fire) paint(sctx, CREST[flame % 3], flip ? bx + SIZE - (pose.hx + 5) - 8 : bx + pose.hx + 5, by + pose.hy - 4, flip, PHOENIX);
  // Snap to whole device pixels so every art pixel stays square.
  const d = Math.max(1, Math.round(k * dpr)) / dpr;
  const x = Math.round((cx - (bx + 12) * d) * dpr) / dpr;
  const y = Math.round((cy - (by + 12) * d) * dpr) / dpr;
  ctx.imageSmoothingEnabled = false; // crisp square pixels at any size
  ctx.drawImage(sp, x, y, sp.width * d, sp.height * d);
}

function spray(cx: number, cy: number, n: number, speed: number, inward = false) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.4 + Math.random());
    if (inward) {
      const r = Math.max(W, H) * (0.55 + Math.random() * 0.2);
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      const life = r / v;
      bits.push({ x, y, vx: -Math.cos(a) * v, vy: -Math.sin(a) * v, life, max: life, c: pick(FIRE), s: 3 + Math.random() * 4 });
    } else {
      const life = 30 + Math.random() * 50;
      bits.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, c: pick(FIRE), s: 3 + Math.random() * 6 });
    }
  }
}

function stepBits() {
  for (const b of bits) {
    b.x += b.vx;
    b.y += b.vy;
    b.life--;
    const a = clamp01(b.life / b.max);
    ctx.globalAlpha = Math.min(1, a * 1.5);
    ctx.fillStyle = b.c;
    const s = Math.round(b.s);
    ctx.fillRect(Math.round(b.x), Math.round(b.y), s, s);
  }
  ctx.globalAlpha = 1;
  bits = bits.filter((b) => b.life > 0);
}

function darkness(a: number, pulse: number) {
  if (a <= 0) return;
  ctx.fillStyle = `rgba(14,2,4,${0.78 * a})`;
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(mid.x, mid.y, Math.min(W, H) * 0.15, mid.x, mid.y, Math.hypot(W, H) * 0.6);
  g.addColorStop(0, `rgba(120,10,10,${0.25 * a + pulse * 0.35})`);
  g.addColorStop(1, `rgba(60,0,0,${0.55 * a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

let fontOk = false;
void document.fonts.load('500 64px "Pixelify Sans"').finally(() => (fontOk = true));
function shout(text: string, t: number, shake: number) {
  const px = Math.max(36, Math.min(W / 11, 120));
  ctx.font = `500 ${px}px "Pixelify Sans", monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const x = W / 2 + (Math.random() - 0.5) * shake;
  const y = H * 0.84 + (Math.random() - 0.5) * shake;
  const sc = 1 + 0.6 * (1 - ease(t * 4)); // slams in from big
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sc, sc);
  ctx.globalAlpha = clamp01(t * 6);
  ctx.lineJoin = "miter";
  ctx.lineWidth = Math.max(6, px / 8);
  ctx.strokeStyle = "#2a0a0a";
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = Math.random() < 0.5 ? "#ffd23f" : "#ff7a1a";
  ctx.fillText(text, 0, 0);
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** Tell the parrot window to play a sound (it owns the volume settings). */
function cue(name: "rumble" | "boom") {
  if (inTauri) void import("@tauri-apps/api/event").then((m) => m.emitTo("main", `phoenix://${name}`));
}
let boomed = false;
cue("rumble");

const start = performance.now();
let last = start;
let ended = false;
let lastBeat = 0;
let beatGap = 520;
let pulse = 0;

function frame(now: number) {
  const t = now - start;
  const dt = Math.min(50, now - last);
  last = now;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const flame = Math.floor(t / 90);

  // Screen shake grows with the rage, peaks on the flash, settles in the roar.
  let shake = 0;
  if (t > T.streak && t < T.flash) shake = lerp(1, 14, (t - T.streak) / (T.flash - T.streak));
  else if (t >= T.flash && t < T.flash + 900) shake = lerp(26, 4, (t - T.flash) / 900);
  else if (t >= T.flash + 900 && t < T.roar) shake = 4;
  const sx = (Math.random() - 0.5) * shake;
  const sy = (Math.random() - 0.5) * shake;

  // Darkness: falls fast, lifts during the dive.
  const dark = t < T.roar ? ease(t / 350) : 1 - clamp01((t - T.roar) / (T.dive - T.roar));
  if (t > T.streak && t < T.flash) {
    if (t - lastBeat > beatGap) {
      lastBeat = t;
      beatGap = Math.max(110, beatGap * 0.78); // heartbeat speeds up
      pulse = 1;
    }
  }
  pulse = Math.max(0, pulse - dt / 220);
  darkness(dark, pulse);

  ctx.save();
  ctx.translate(sx, sy);

  if (t < T.streak) {
    // A red streak from his spot to the middle of the screen.
    const p = ease(t / T.streak);
    const x = lerp(home.x, mid.x, p);
    const y = lerp(home.y, mid.y, p);
    for (let i = 0; i < 14; i++) {
      const b = clamp01(p - i * 0.03);
      ctx.globalAlpha = 1 - i / 14;
      ctx.fillStyle = i < 3 ? "#ffd23f" : "#e5383b";
      const s = 10 - i * 0.5;
      ctx.fillRect(lerp(home.x, mid.x, b) - s / 2, lerp(home.y, mid.y, b) - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    drawBird(x, y, lerp(SMALL, BIG * 0.55, p), { ...restPose(), wings: flame % 2 ? "up" : "down", feet: "tuck", eyes: "cross" }, false, flame);
  } else if (t < T.flash) {
    // Trembling at the centre, growing, fire pulled in from the edges.
    const p = (t - T.streak) / (T.flash - T.streak);
    const k = lerp(BIG * 0.55, BIG, ease(p));
    const j = 2 + p * 10;
    if (Math.random() < 0.6 + p) spray(mid.x, mid.y, 2 + Math.floor(p * 6), 14 + p * 16, true);
    stepBits();
    // Fire showing through him, more and more often.
    const fire = p > 0.35 && Math.random() < (p - 0.35) * 1.6;
    if (t > T.crack) {
      const c = (t - T.crack) / (T.flash - T.crack);
      ctx.strokeStyle = "#fff3b0";
      ctx.lineWidth = 3 + c * 5;
      ctx.globalAlpha = 0.5 + c * 0.5;
      for (const pts of cracks) {
        const n = Math.max(2, Math.floor(pts.length * ease(c)));
        ctx.beginPath();
        ctx.moveTo(mid.x, mid.y);
        for (let i = 1; i < n; i++) ctx.lineTo(mid.x + pts[i][0], mid.y + pts[i][1]);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    drawBird(
      mid.x + (Math.random() - 0.5) * j,
      mid.y + (Math.random() - 0.5) * j,
      k,
      { ...restPose(), eyes: "cross", fluff: flame % 2 === 0, wings: p > 0.7 && flame % 2 ? "up" : "fold", beak: p > 0.6 ? "open" : "shut" },
      fire,
      flame,
      flame % 6 < 3,
    );
  } else if (t < T.roar) {
    const p = (t - T.flash) / (T.roar - T.flash);
    if (t - T.flash < 40 && bits.length < 400) {
      bits = [];
      spray(mid.x, mid.y, 160, 22);
    }
    if (Math.random() < 0.7) spray(mid.x, mid.y + BIG * 6, 3, 6);
    // Shockwave rings racing to the edges.
    for (const off of [0, 180]) {
      const r = ease((t - T.flash - off) / 900) * Math.hypot(W, H) * 0.7;
      if (r <= 0) continue;
      ctx.globalAlpha = clamp01(1 - (t - T.flash - off) / 900);
      ctx.strokeStyle = off ? "#ff7a1a" : "#fff3b0";
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.arc(mid.x, mid.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // Flame aura: flickering blocks around him.
    const R = BIG * 15;
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2 + t / 600;
      const r = R * (0.85 + Math.random() * 0.3);
      ctx.fillStyle = pick(FIRE);
      ctx.globalAlpha = 0.55;
      const s = BIG * (1 + Math.random() * 1.6);
      ctx.fillRect(mid.x + Math.cos(a) * r - s / 2, mid.y + Math.sin(a) * r * 0.9 - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    stepBits();
    const bob = Math.sin(t / 140) * BIG * 0.6;
    drawBird(mid.x, mid.y + bob, BIG * 1.1, { ...restPose(), wings: flame % 3 === 0 ? "down" : "up", eyes: "cross", beak: "open", feet: "tuck" }, true, flame);
    if (fontOk && t > T.flash + 300) shout("I AM THE PHOENIX", (t - T.flash - 300) / 1000, 6 + 10 * (1 - p));
  } else if (t < T.dive) {
    // Dives back to his spot, shrinking, trailing fire.
    const p = ease((t - T.roar) / (T.dive - T.roar));
    const x = lerp(mid.x, home.x, p);
    const y = lerp(mid.y, home.y, p);
    if (Math.random() < 0.9) bits.push({ x, y, vx: (Math.random() - 0.5) * 2, vy: -1, life: 20, max: 20, c: pick(FIRE), s: 6 });
    stepBits();
    drawBird(x, y, lerp(BIG * 1.1, SMALL, p), { ...restPose(), wings: "up", eyes: "cross", feet: "tuck" }, true, flame, home.x < mid.x);
  } else if (!ended) {
    ended = true;
    ctx.restore();
    done();
    return;
  }
  ctx.restore();

  if (!boomed && t >= T.flash - 60) {
    boomed = true;
    cue("boom");
  }
  // The white-out sits over everything.
  if (t >= T.flash - 60 && t < T.flash + 500) {
    ctx.fillStyle = `rgba(255,246,220,${t < T.flash ? 1 : 1 - (t - T.flash) / 500})`;
    ctx.fillRect(0, 0, W, H);
  }
  requestAnimationFrame(frame);
}

async function done() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (!inTauri) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("phoenix_done").catch(() => {});
}

requestAnimationFrame(frame);
