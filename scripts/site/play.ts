// "Play with Kiwiti" on the website: the app's own sprites, live. Pet him, feed
// him, dress him up and try every colour. Built into docs/play.js by
// `npm run site` (esbuild); the page works without it, just without this stage.
import {
  bird, buffKiwi, CLOSED_BOOK, fatKiwi, glasses, GLASSES_AT, GRADCAP, GRADCAP_AT, HEADPHONES, HEADPHONES_AT, HELD_BOOK_AT, HELD_CUP_AT,
  NIGHTCAP_AT, paint, perch, PROPS, restPose, trim, WING_GRIP, type FatArms, type FatFace, type Pose,
} from "../../src/avatar/sprite";
import { CROWN, CROWN_AT, diamondPerch, goldPerch, PRISM } from "../../src/avatar/regal";
import { skinPalette, SKINS, type SkinId } from "../../src/avatar/skins";
import { STRAW_HAT, STRAW_HAT_AT } from "../../src/avatar/garden";

const W = 64, H = 56, BX = 20, BY = 18, FEET = BY + 21;
type Hat = "none" | "grad" | "night" | "straw" | "phones";
type Fx = { rows: string[]; x: number; y: number; vx: number; vy: number; t: number };

export function mount(root: HTMLElement) {
  const cv = root.querySelector("canvas")!;
  const g = cv.getContext("2d")!;
  const bubble = root.querySelector<HTMLElement>(".say")!;
  cv.width = W;
  cv.height = H;

  let skin: SkinId = "green";
  let hat: Hat = "none";
  let specs = false;
  let pose: Pose = restPose();
  let dy = 0;
  let held: null | { rows: string[]; x: number; y: number; grip?: boolean } = null;
  let big: null | { fat?: [FatFace, FatArms]; buff?: number } = null;
  let fx: Fx[] = [];
  let busy = 0;

  const set = (p: Partial<Pose>) => (pose = { ...restPose(), ...p });
  // A newer press cancels the running action at its next step, so two never fight over the pose.
  const wait = (ms: number) => {
    const me = busy;
    return new Promise<void>((ok, stop) => setTimeout(() => (me === busy ? ok() : stop(0)), ms));
  };
  const puff = (k: string, n: number, x = BX + 12, y = BY + 2) => {
    for (let i = 0; i < n; i++) fx.push({ rows: PROPS[k], x: x + (Math.random() - 0.5) * 14, y: y + Math.random() * 4, vx: (Math.random() - 0.5) * 3, vy: -6 - Math.random() * 5, t: -i * 0.25 });
  };
  let sayT = 0;
  const say = (text: string) => {
    bubble.textContent = text;
    bubble.classList.add("on");
    clearTimeout(sayT);
    sayT = window.setTimeout(() => bubble.classList.remove("on"), 2600);
  };

  const ACTS: Record<string, () => Promise<void>> = {
    async pet() {
      say("Hehe, again!");
      puff("heart", 4);
      for (let i = 0; i < 8; i++) (set({ eyes: "happy", hx: i % 2, hy: 1, fluff: true }), await wait(160));
    },
    async snack() {
      say("An apple? For me?");
      for (const [k, b] of [["apple", 0], ["apple1", 1], ["apple2", 1], ["apple3", 1]] as const) {
        held = { rows: PROPS[k], x: BX + 17, y: BY + 9 };
        for (let i = 0; i < 3; i++) (set({ beak: i % 2 ? "open" : "shut", eyes: b ? "happy" : "open", hx: 1 }), await wait(170));
      }
      held = null;
      big = { fat: ["closed", "rest"] };
      say("So full...");
      await wait(1400);
      big = { fat: ["flat", "down"] };
      await wait(700);
    },
    async dance() {
      say("This is my song!");
      for (let i = 0; i < 14; i++) {
        if (i % 3 === 0) puff("note", 1, BX + 6 + (i % 2) * 14, BY);
        set({ eyes: "happy", wings: i % 2 ? "up" : "down", hx: i % 2 ? 1 : -1, feet: i % 2 ? "stepA" : "stepB" });
        dy = i % 2 ? -2 : 0;
        await wait(190);
      }
    },
    async nap() {
      say("Five more minutes...");
      for (let i = 0; i < 12; i++) {
        if (i % 3 === 0) fx.push({ rows: PROPS[i % 2 ? "z" : "Z"] ?? PROPS.z, x: BX + 18, y: BY + 2, vx: 2, vy: -4, t: 0 });
        set({ eyes: "closed", fluff: true, hy: 1 });
        await wait(330);
      }
    },
    async read() {
      say("Page 214. Kidneys.");
      for (let i = 0; i < 6; i++) {
        held = { rows: i % 2 ? PROPS.book2 : PROPS.book, x: HELD_BOOK_AT.x + BX - 1, y: HELD_BOOK_AT.y + BY };
        set({ eyes: "down", hy: 1, hx: 1 });
        await wait(620);
      }
      held = { rows: CLOSED_BOOK, x: HELD_BOOK_AT.x + BX, y: HELD_BOOK_AT.y + BY };
      set({ eyes: "happy" });
      await wait(500);
    },
    async coffee() {
      say("Coffee first.");
      for (let i = 0; i < 4; i++) {
        const sip = i % 2 === 1;
        const at = sip ? HELD_CUP_AT.sip : HELD_CUP_AT.rest;
        held = { rows: PROPS.mug, x: BX + at.x, y: BY + at.y, grip: true };
        set(sip ? { eyes: "closed", hy: 1 } : { eyes: "open" });
        await wait(sip ? 900 : 600);
      }
      set({ eyes: "happy" });
      await wait(400);
    },
    async gym() {
      say("Study hard, lift harder.");
      for (let i = 0; i < 6; i++) (big = { buff: i % 2 }, await wait(380));
      big = { buff: 1 };
      puff("spark", 3, BX + 12, BY + 4);
      await wait(900);
    },
    async fly() {
      say("Wheee!");
      for (let i = 0; i < 16; i++) {
        set({ wings: i % 2 ? "up" : "down", feet: "tuck", eyes: "happy" });
        dy = -Math.round(Math.sin((i / 15) * Math.PI) * 8);
        await wait(110);
      }
    },
  };

  const act = async (name: string) => {
    const me = ++busy;
    big = null;
    held = null;
    dy = 0;
    try {
      await ACTS[name]?.();
    } catch {
      return;
    }
    if (me !== busy) return;
    big = null;
    held = null;
    dy = 0;
    set({});
  };

  root.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) => (b.onclick = () => void act(b.dataset.act!)));
  root.querySelectorAll<HTMLButtonElement>("[data-hat]").forEach(
    (b) =>
      (b.onclick = () => {
        hat = b.dataset.hat as Hat;
        root.querySelectorAll("[data-hat]").forEach((o) => o.classList.toggle("on", o === b));
      }),
  );
  const specBtn = root.querySelector<HTMLButtonElement>("[data-specs]");
  if (specBtn) specBtn.onclick = () => specBtn.classList.toggle("on", (specs = !specs));
  root.querySelectorAll<HTMLButtonElement>("[data-skin]").forEach(
    (b) =>
      (b.onclick = () => {
        skin = b.dataset.skin as SkinId;
        root.querySelectorAll("[data-skin]").forEach((o) => o.classList.toggle("on", o === b));
        say(SKINS[skin].need ? `${SKINS[skin].name} Kiwiti. Fancy!` : `${SKINS[skin].name}. Free for everyone.`);
      }),
  );
  cv.onclick = () => void act("pet");

  // Swatches drawn from the real palettes.
  root.querySelectorAll<HTMLCanvasElement>("[data-skin] canvas").forEach((c) => {
    const id = c.closest<HTMLElement>("[data-skin]")!.dataset.skin as SkinId;
    c.width = c.height = 24;
    paint(c.getContext("2d")!, bird(restPose()), 0, 0, false, skinPalette(id));
  });

  const rgba = (hex: string, a: number) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };
  let blinkAt = 2000;
  let last = performance.now();
  const frame = (t: number) => {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    const pal = skinPalette(skin);
    const gold = skin === "golden", dia = skin === "diamond";
    g.clearRect(0, 0, W, H);
    if (gold || dia) {
      const c = dia ? PRISM[Math.floor(t / 700) % PRISM.length] : "#ffd34a";
      const r = g.createRadialGradient(BX + 12, BY + 12, 2, BX + 12, BY + 12, 22);
      r.addColorStop(0, rgba(c, 0.5 + 0.15 * Math.sin(t / 400)));
      r.addColorStop(1, rgba(c, 0));
      g.fillStyle = r;
      g.fillRect(0, 0, W, H);
    }
    if (gold || dia) paint(g, (dia ? diamondPerch : goldPerch)(H - FEET), BX + 1, FEET - 2, false, pal);
    else paint(g, perch(H - FEET), BX + 2, FEET, false, pal);

    if (big) {
      const rows = trim(big.buff !== undefined ? buffKiwi(big.buff) : fatKiwi(...big.fat!));
      paint(g, rows, Math.round(BX + 12 - rows[0].length / 2), FEET - rows.length + 1, false, pal);
    } else {
      // Blink now and then while idle.
      let p = pose;
      if (t > blinkAt) blinkAt = t + 2500 + Math.random() * 2500;
      if (blinkAt - t > 2350 && p.eyes === "open") p = { ...p, eyes: "closed" };
      const y = BY + dy;
      const on = (rows: string[], ox: number, oy: number) => paint(g, rows, BX + ox, y + oy, false, pal);
      paint(g, bird(p), BX, y, false, pal);
      if (held) {
        paint(g, held.rows, held.x, held.y + dy, false, pal);
        if (held.grip) paint(g, WING_GRIP, held.x - 1, held.y + 2 + dy, false, pal);
      }
      if (specs) on(glasses(p.eyes), GLASSES_AT.x + p.hx, GLASSES_AT.y + p.hy);
      if (hat === "phones") on(HEADPHONES, HEADPHONES_AT.x + p.hx, HEADPHONES_AT.y + p.hy);
      else if (hat === "grad") on(GRADCAP, GRADCAP_AT.x + p.hx, GRADCAP_AT.y + p.hy);
      else if (hat === "night") on(PROPS.cap, NIGHTCAP_AT.x + p.hx, NIGHTCAP_AT.y + p.hy);
      else if (hat === "straw") on(STRAW_HAT, STRAW_HAT_AT.x + p.hx, STRAW_HAT_AT.y + p.hy);
      else if (dia) on(CROWN, CROWN_AT.x + p.hx, CROWN_AT.y + p.hy);
    }

    fx = fx.filter((f) => (f.t += dt) < 1.6);
    for (const f of fx) {
      if (f.t < 0) continue;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      g.globalAlpha = Math.max(0, 1 - f.t / 1.6);
      paint(g, f.rows, Math.round(f.x), Math.round(f.y), false, pal);
    }
    g.globalAlpha = 1;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) setTimeout(() => void act("dance"), 900);
}

const el = document.getElementById("play");
if (el) mount(el);
