// "Kiwiti" launch cut: 26 s, fast and loud, for Reels/TikTok/Shorts (1080x1920) and
// YouTube/X (1920x1080). It reuses the promo's shots (meet.ts) at speed, with its own
// captions, hard cuts with a flash and punch-in, and slam cards. `now` swaps the end
// card's "Coming soon" for "Out now" for release day. No voiceover: made for music.
import { blinkAt, burst, clamp, CREAM, F, finish, GREEN, GREY, INK, kiwi, mix, out3, say, seg, shotAt, spring, type ShotId } from "./meet";
import { MEET_SOUND } from "./meet";

type Cap = [string, string?]; // ink part, green part
type Cut =
  | { a: number; len: number; shot: ShotId; src: number; speed?: number; cap?: Cap; capAt?: number; v: [number, number, number] }
  | { a: number; len: number; card: "meet" | "free" | "end" };

const CUTS: Cut[] = [
  { a: 0, len: 4.4, shot: "crash", src: 7.9, cap: ["POV: your desktop", "just got a pet."], capAt: 0, v: [1180, 600, 1.05] },
  { a: 4.4, len: 1.2, card: "meet" },
  { a: 5.6, len: 1.5, shot: "favs", src: 13.3, speed: 1.8, cap: ["Your apps,", "one click away."], v: [950, 650, 1.2] },
  { a: 7.1, len: 1.4, shot: "spot", src: 16.0, speed: 2, cap: ["Find anything.", "Instantly."], v: [900, 520, 1.05] },
  { a: 8.5, len: 1.5, shot: "focus", src: 19.3, speed: 2, cap: ["Focus,", "with a buddy."], v: [800, 620, 0.92] },
  { a: 10.0, len: 1.3, shot: "deadlines", src: 23.0, speed: 2, cap: ["Never miss", "a deadline."], v: [1010, 640, 0.76] },
  { a: 11.3, len: 1.2, shot: "vault", src: 25.8, speed: 1.67, cap: ["Snip it.", "Keep it."], v: [1330, 680, 1.0] },
  { a: 12.5, len: 1.4, shot: "garden", src: 28.0, speed: 2, cap: ["Focus grows", "his garden."], v: [920, 720, 1.3] },
  { a: 13.9, len: 1.2, shot: "life", src: 30.85, speed: 0.9, cap: ["He vibes", "to your music."], v: [1000, 650, 1.15] },
  { a: 15.1, len: 2.5, shot: "life", src: 33.0, speed: 1.12, cap: ["Feed him.", "(Not too much.)"], v: [1000, 720, 1.15] },
  { a: 17.6, len: 1.0, shot: "life", src: 36.6, speed: 1, cap: ["He even", "naps."], v: [990, 720, 1.4] },
  { a: 18.6, len: 2.4, shot: "looks", src: 37.75, speed: 1.35, cap: ["Go", "golden. Or diamond."], v: [960, 650, 1.2] },
  { a: 21.0, len: 1.4, card: "free" },
  { a: 22.4, len: 3.6, card: "end" },
];
export const LAUNCH_LEN = 26;
const SITE = "omarmogh.github.io/kiwi";

/** Draws one cut's shot at 1920x1080 onto `g` (the shot's own time is remapped). */
function shotOf(g: CanvasRenderingContext2D, c: Extract<Cut, { shot: ShotId }>, t: number) {
  shotAt(g, c.shot, c.src + (t - c.a) * (c.speed ?? 1));
}

// ------------------------------------------------------------------ type
function fit(g: CanvasRenderingContext2D, s: string, max: number, size: number, weight = 900) {
  g.font = `${weight} ${size}px ${F}`;
  const w = g.measureText(s).width;
  return w > max ? (size * max) / w : size;
}
/** The caption: two lines (ink, then green) that pop in, one after the other. */
function caption(g: CanvasRenderingContext2D, cap: Cap, x: number, y: number, size: number, max: number, t: number, t0: number) {
  const rows: [string, string][] = [[cap[0], INK]];
  if (cap[1]) rows.push([cap[1], GREEN]);
  rows.forEach(([s, c], i) => {
    const at = t0 + i * 0.12;
    if (t < at) return;
    const k = out3(seg(t, at, at + 0.18));
    const sc = 0.7 + 0.3 * k + spring(t, at + 0.18, 24, 9) * 0.06;
    const sz = fit(g, s, max, size);
    g.save();
    g.translate(x, y + i * sz * 1.08);
    g.scale(sc, sc);
    g.globalAlpha = clamp(k * 2);
    g.font = `900 ${sz}px ${F}`;
    g.letterSpacing = `${-sz * 0.03}px`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    g.lineWidth = sz * 0.16;
    g.strokeStyle = CREAM;
    g.strokeText(s, 0, 0);
    g.fillStyle = c;
    g.fillText(s, 0, 0);
    g.restore();
  });
}
function wordmark(g: CanvasRenderingContext2D, x: number, y: number, size: number, color = GREEN, a = 1) {
  g.save();
  g.globalAlpha = a;
  g.font = `800 ${size}px ${F}`;
  g.letterSpacing = `${-size * 0.02}px`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = color;
  g.fillText("Kiwiti", x, y);
  g.restore();
}
function pill(g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, fill: string, ink: string, sc = 1) {
  g.save();
  g.font = `800 ${size}px ${F}`;
  const w = g.measureText(s).width + size * 1.4, h = size * 1.8;
  g.translate(x, y);
  g.scale(sc, sc);
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, h / 2);
  g.fill();
  g.fillStyle = ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(s, 0, 2);
  g.restore();
}

// ------------------------------------------------------------------ cards (drawn at any size)
/** Green slam: "Meet Kiwiti." with him bouncing up from below. */
function cardMeet(g: CanvasRenderingContext2D, w: number, h: number, t: number) {
  g.fillStyle = GREEN;
  g.fillRect(0, 0, w, h);
  const v = w < h;
  const k = out3(seg(t, 0, 0.18));
  const sc = 1.35 - 0.35 * k + spring(t, 0.18, 22, 8) * 0.05;
  g.save();
  g.translate(w / 2, h * (v ? 0.36 : 0.36));
  g.scale(sc, sc);
  g.font = `900 ${v ? 150 : 170}px ${F}`;
  g.letterSpacing = "-4px";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = CREAM;
  g.fillText("Meet Kiwiti.", 0, 0);
  g.restore();
  const s = v ? 16 : 14;
  const up = out3(seg(t, 0.15, 0.45));
  const by = mix(h + 30 * s, h * (v ? 0.78 : 0.93), up);
  const sq = spring(t, 0.45, 22, 6);
  kiwi(g, { pose: { eyes: t > 0.5 ? "happy" : "open", wings: t > 0.5 && t < 0.9 ? (Math.floor(t * 10) % 2 ? "up" : "down") : "fold", beak: t > 0.5 && t < 0.8 ? "open" : "shut" } }, w / 2, by, s, { sx: 1 + sq * 0.15, sy: 1 - sq * 0.15 });
  burst(g, t, 0.45, w / 2, by - 12 * s, 6, 8, v ? 300 : 260);
}
/** Ink slam: three beats, one per word. */
function cardFree(g: CanvasRenderingContext2D, w: number, h: number, t: number) {
  g.fillStyle = INK;
  g.fillRect(0, 0, w, h);
  const v = w < h;
  const rows: [string, string, number][] = [["No accounts.", CREAM, 0], ["No ads.", CREAM, 0.35], ["Free.", "#7bd65f", 0.7]];
  const size = v ? 130 : 140;
  rows.forEach(([s, c, at], i) => {
    if (t < at) return;
    const k = out3(seg(t, at, at + 0.15));
    const sc = 1.3 - 0.3 * k;
    g.save();
    g.translate(w / 2, h / 2 + (i - 1) * size * 1.15);
    g.scale(sc, sc);
    g.globalAlpha = k;
    g.font = `900 ${size}px ${F}`;
    g.letterSpacing = "-3px";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = c;
    g.fillText(s, 0, 0);
    g.restore();
  });
}
/** End card: he waves, the wordmark, and the launch stamp. */
function cardEnd(g: CanvasRenderingContext2D, w: number, h: number, t: number, now: boolean) {
  g.fillStyle = CREAM;
  g.fillRect(0, 0, w, h);
  const v = w < h;
  const s = v ? 15 : 12;
  const x = w / 2, y = v ? h * 0.47 : h * 0.5;
  const k = out3(seg(t, 0, 0.25));
  const wave = t > 0.2 && t < 1.6;
  const b = Math.floor(t * 7) % 2;
  kiwi(g, { pose: { eyes: wave ? "happy" : blinkAt(t, [2.4]) ? "closed" : "open", wings: wave ? (b ? "up" : "down") : "fold", beak: wave ? "open" : "shut", hx: wave && b ? 1 : 0 } }, x, y + (1 - k) * 80, s, { shadow: 1 });
  say(g, now ? "I'm here!" : "See you soon!", x + 9 * s, y - 24 * s, seg(t, 0.35, 0.55), v ? 46 : 40);
  const wk = out3(seg(t, 0.3, 0.6));
  const wy = v ? h * 0.57 : h * 0.66;
  g.save();
  g.translate(x, wy);
  g.scale(0.9 + 0.1 * wk, 0.9 + 0.1 * wk);
  wordmark(g, 0, 0, v ? 170 : 150, GREEN, wk);
  g.restore();
  const sub = out3(seg(t, 0.6, 0.85));
  g.save();
  g.globalAlpha = sub;
  g.font = `700 ${v ? 48 : 44}px ${F}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = INK;
  g.fillText("Your free desktop pet for Windows", x, wy + (v ? 120 : 105));
  g.restore();
  // The stamp slams in and keeps a heartbeat pulse.
  if (t > 0.95) {
    const sk = out3(seg(t, 0.95, 1.1));
    const pulse = 1 + Math.max(0, Math.sin((t - 1.1) * Math.PI * 2.2)) * 0.035;
    const sc = (1.6 - 0.6 * sk + spring(t, 1.1, 24, 8) * 0.06) * pulse;
    g.save();
    g.globalAlpha = sk;
    g.translate(x, wy + (v ? 250 : 200));
    g.rotate(-0.03);
    pill(g, now ? "OUT NOW" : "COMING SOON", 0, 0, v ? 64 : 54, now ? GREEN : INK, CREAM, sc);
    g.restore();
  }
  const sk2 = seg(t, 1.4, 1.7);
  g.save();
  g.globalAlpha = sk2;
  g.font = `600 ${v ? 40 : 34}px ${F}`;
  g.textAlign = "center";
  g.fillStyle = GREY;
  g.fillText(now ? SITE : "Follow so you don't miss him", x, wy + (v ? 380 : 300));
  g.restore();
}

// ------------------------------------------------------------------ the cut
const shotC = document.createElement("canvas");
shotC.width = 1920;
shotC.height = 1080;
const sg = shotC.getContext("2d")!;

/** One frame of the launch cut on a canvas of any size (1920x1080 or 1080x1920). */
export function launch(g: CanvasRenderingContext2D, t: number, now = false) {
  const w = g.canvas.width, h = g.canvas.height, v = w < h;
  const i = Math.max(0, CUTS.findIndex((c) => t >= c.a && t < c.a + c.len));
  const c = CUTS[t >= LAUNCH_LEN ? CUTS.length - 1 : i];
  const lt = t - c.a;
  // Each cut lands with a quick punch-in.
  const punch = 1 + (1 - out3(seg(lt, 0, 0.22))) * 0.06;
  g.save();
  g.translate(w / 2, h / 2);
  g.scale(punch, punch);
  g.translate(-w / 2, -h / 2);
  if ("card" in c) {
    if (c.card === "meet") cardMeet(g, w, h, lt);
    else if (c.card === "free") cardFree(g, w, h, lt);
    else cardEnd(g, w, h, lt, now);
  } else if (!v) {
    shotOf(g, c, t);
    finish(g, t);
  } else {
    // Vertical: a window onto the shot, framed on its action; the caption gets the top.
    g.fillStyle = CREAM;
    g.fillRect(0, 0, w, h);
    shotOf(sg, c, t);
    const [fx, fy, z] = c.v, top = 520, bh = 1180;
    g.drawImage(shotC, fx - w / z / 2, fy - bh / z / 2, w / z, bh / z, 0, top, w, bh);
  }
  g.restore();
  if (!("card" in c) && c.cap) {
    if (v) caption(g, c.cap, w / 2, 330, 104, w - 110, t, c.a + (c.capAt ?? 0.05));
    else caption(g, c.cap, w / 2, 120, 92, w - 200, t, c.a + (c.capAt ?? 0.05));
  }
  // A white flash on every cut but the first.
  if (c.a > 0) {
    const f = 1 - seg(lt, 0, 0.1);
    if (f > 0) {
      g.fillStyle = `rgba(255,253,247,${0.7 * f})`;
      g.fillRect(0, 0, w, h);
    }
  }
}

// ------------------------------------------------------------------ sound
type Ev = (typeof MEET_SOUND)[number];
/** The promo's effects, moved to where their moments land in this cut, plus a hit per card. */
export const LAUNCH_SOUND: Ev[] = [
  ...CUTS.flatMap((c) => {
    if ("card" in c) return [];
    const sp = c.speed ?? 1, end = c.src + c.len * sp;
    return MEET_SOUND.filter((e) => e.at >= c.src && e.at < end).map((e) => ({ ...e, at: c.a + (e.at - c.src) / sp }));
  }),
  ...CUTS.filter((c) => c.a > 0).map((c): Ev => ({ at: c.a, kind: "whoosh", vol: 0.25 })),
  { at: 4.4, kind: "thud", vol: 0.7 },
  { at: 4.85, kind: "chirp", vol: 0.8 },
  { at: 4.9, kind: "flap", beats: 4, vol: 0.5 },
  { at: 21.0, kind: "thud", vol: 0.5 },
  { at: 21.35, kind: "thud", vol: 0.5 },
  { at: 21.7, kind: "trill", vol: 0.6 },
  { at: 22.6, kind: "flap", beats: 6, vol: 0.5 },
  { at: 22.75, kind: "chirp", vol: 0.7 },
  { at: 23.35, kind: "thud", vol: 0.8 },
].sort((a, b) => a.at - b.at);
