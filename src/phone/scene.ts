import { bird, inkNow, paint, perch, restPose, CREST, PHOENIX, PROPS, SIZE, TAILFIRE, type Pose } from "../avatar/sprite";
import { diamondPerch, goldPerch, CROWN, CROWN_AT, DIAMOND_WOOD, GEM, GOLD_WOOD, PRISM } from "../avatar/regal";

const rgba = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)}, ${a})`;
/** The phone is a bedside stand right now (see main.ts): draw about once a second. */
const standing = () => document.body.classList.contains("dim");

/** Poke him a dozen times in 15 s and he becomes a phoenix for half an hour (like on the laptop). */
const PHOENIX_MS = 30 * 60000;
const loadPhoenix = () => {
  try {
    return Number(localStorage.getItem("kiwi.phone.phoenix")) || 0;
  } catch {
    return 0;
  }
};

/**
 * Kiwiti's side of the phone: a tiny canvas in art pixels, scaled up with
 * `image-rendering: pixelated`. It only draws as often as something moves:
 * ~20 fps while he flies or a ball bounces, ~12 while he walks, 4 while he
 * stands about and about 1 while he sleeps. Nothing runs while the page is
 * hidden.
 *
 * The widget card sits above the canvas, so anything drawn under the card is
 * hidden by it. That's how he plays peekaboo: he slips behind the card and
 * pokes his head out of its edge.
 */

type Box = { left: number; top: number; right: number; bottom: number };
type Opts = {
  card: () => Box;
  nest: () => Box;
  chirp: (vol?: number) => void;
  arrived: () => void;
  bed?: (on: boolean) => void;
  /** Tapped him: talk on the laptop. Held him: open the chat there. */
  tap?: () => void;
  hold?: () => void;
};
/** One thing he's doing; returns true when finished. `t` is seconds since it began. */
type Step = (dt: number, t: number) => boolean;
type Bit = { p: string; x: number; y: number; vy: number; life: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const PERCH_H = 14;

export class Scene {
  private ctx: CanvasRenderingContext2D;
  private S = 5;
  private W = 0;
  private H = 0;
  private n = { l: 0, t: 0, r: 0, b: 0 };
  private floor = 0;
  private perchX = 0;
  private perchTop = 0;

  // Kiwiti. `x` is the sprite's left edge, `y` the row under his feet.
  private x = 0;
  private y = 0;
  private face = 1;
  private lift = 0;
  private rage: number[] = [];
  private phoenixUntil = loadPhoenix();
  private get phoenix() {
    return Date.now() < this.phoenixUntil;
  }
  private pose: Pose = restPose();
  private here = false;
  private hang: number | null = null; // upside down, sprite top at this row
  private plan: { run: Step; t: number }[] = [];
  private moving: "" | "walk" | "fly" = "";

  private asleep = false;
  private bed = false;
  private napUntil = 0;
  private happyUntil = 0;
  private blinkAt = 0;
  private nextIdle = 0;
  private lastBusy = performance.now();
  private live = false;
  private nextPeek = 0;
  private leftAt = -Infinity;

  private apple: { x: number; y: number; vy: number; stage: number; landed: boolean } | null = null;
  private ballO: { x: number; y: number; vx: number; vy: number; held: boolean; px: number; py: number; pt: number } | null = null;
  private playUntil = 0;
  private bits: Bit[] = [];

  private timer = 0;
  /** His look from the laptop: golden and diamond bring their perch, glow, crown and gem. */
  private skin = "";
  private gemTurn = 0;
  private last = performance.now();

  constructor(private canvas: HTMLCanvasElement, private o: Opts) {
    this.ctx = canvas.getContext("2d", { alpha: true })!;
    this.resize();
    this.x = this.home();
    this.y = this.floor;
    canvas.addEventListener("pointerdown", (e) => this.down(e));
    canvas.addEventListener("pointermove", (e) => this.move(e));
    canvas.addEventListener("pointerup", (e) => this.up(e));
    canvas.addEventListener("pointercancel", (e) => this.up(e));
    document.addEventListener("visibilitychange", () => !document.hidden && this.kick());
    this.kick();
  }

  // ---------------------------------------------------------------- layout

  resize() {
    const vw = innerWidth, vh = innerHeight;
    this.S = clamp(Math.round(Math.min(vw, vh) / 74), 3, 7);
    this.W = Math.ceil(vw / this.S);
    this.H = Math.ceil(vh / this.S);
    const c = this.canvas;
    c.width = this.W;
    c.height = this.H;
    c.style.width = `${this.W * this.S}px`;
    c.style.height = `${this.H * this.S}px`;
    this.ctx.imageSmoothingEnabled = false;
    const n = this.art(this.o.nest());
    this.n = n;
    // Never below the visible screen (iOS can report a taller layout than it shows).
    this.floor = Math.min(Math.floor(n.b), Math.floor(vh / this.S)) - 3;
    this.perchX = Math.round(n.l + (n.r - n.l) * 0.74) - 8;
    this.perchTop = this.floor - PERCH_H;
    if (!this.plan.length) {
      const onPerch = this.onPerch();
      this.x = clamp(this.x, n.l, n.r - 22);
      this.y = onPerch ? this.perchTop : this.floor;
      if (onPerch) this.x = this.perchX - 2;
    }
    this.kick();
  }

  private art(r: Box) {
    return { l: r.left / this.S, t: r.top / this.S, r: r.right / this.S, b: r.bottom / this.S };
  }
  private home() {
    return Math.round((this.n.l + this.n.r) / 2 - 16);
  }
  private onPerch() {
    return Math.abs(this.y - this.perchTop) < 1 && Math.abs(this.x - (this.perchX - 2)) < 3;
  }
  private floorX() {
    return Math.round(rand(this.n.l + 2, Math.min(this.n.r - 24, this.perchX - 22)));
  }

  // ---------------------------------------------------------------- public: what the page asks for

  setHere(on: boolean) {
    if (on && !this.here) {
      if (performance.now() - this.leftAt < 5000) return; // a stale state from before he left
      this.resize(); // measure now, the layout may have changed since load
      this.here = true;
      this.asleep = false;
      // He arrives as whatever he is on the laptop: an old phoenix spell on this phone is over.
      this.phoenixUntil = 0;
      this.rage = [];
      try {
        localStorage.removeItem("kiwi.phone.phoenix");
      } catch {}
      this.hang = null;
      this.x = this.W + 2;
      this.y = -2;
      this.plan = [];
      this.add(this.go(this.home(), this.floor), this.once(() => {
        this.y = this.floor;
        this.happy(1.5);
        this.o.chirp();
        this.o.arrived();
      }));
    } else if (!on && this.here && !this.leaving) {
      this.leave(() => {});
    }
  }

  private leaving = false;
  leave(done: () => void) {
    if (!this.here) return done();
    this.leaving = true;
    this.wake(true);
    this.hang = null;
    this.plan = [];
    this.add(
      this.wait(0.4, (p) => (p.wings = "up")),
      this.fly(this.W + 30, -20, 75),
      this.once(() => {
        this.here = false;
        this.leaving = false;
        this.leftAt = performance.now();
        done();
      }),
    );
  }

  setLive(on: boolean) {
    if (on && !this.live) this.nextPeek = performance.now() + 4000;
    this.live = on;
  }

  feed() {
    if (this.apple || !this.here || this.leaving) return;
    this.wake(true);
    this.plan = [];
    this.hang = null;
    const a = { x: Math.round(rand(this.n.l + 8, this.perchX - 12)), y: this.n.t, vy: 0, stage: 0, landed: false };
    this.apple = a;
    this.add(
      this.wait(0.5, (p) => (p.eyes = "up")),
      (_, t) => a.landed || t > 4,
      this.eat(),
    );
  }

  /** Drops a ball in, or takes it away. Returns whether there's a ball now. */
  ball() {
    if (this.ballO) {
      this.ballO = null;
      this.kick();
      return false;
    }
    this.ballO = { x: rand(this.n.l + 10, this.n.r - 14), y: this.n.t, vx: rand(-30, 30), vy: 0, held: false, px: 0, py: 0, pt: 0 };
    this.playUntil = performance.now() + 30_000;
    if (this.here) this.wake(true);
    this.kick();
    return true;
  }

  /** Bedtime on or off. Returns whether he's in bed now. */
  bedtime() {
    if (!this.here) return false;
    this.bed = !this.bed;
    if (this.bed) {
      this.plan = [];
      this.hang = null;
      this.add(this.go(this.perchX - 2, this.perchTop), this.once(() => this.sleep()));
    } else this.wake();
    this.kick();
    return this.bed;
  }

  alarm() {
    if (!this.here || this.leaving) return;
    this.wake(true);
    this.plan = [];
    this.hang = null;
    let next = 0;
    this.add(this.wait(6, (p, t) => {
      const k = Math.floor(t * 8);
      p.wings = k % 2 ? "up" : "down";
      p.beak = "open";
      p.feet = "tuck";
      this.lift = Math.round(Math.abs(Math.sin(t * 7)) * 4);
      if (t > next) {
        next = t + 0.9;
        this.bit("bang", 0);
        this.o.chirp(0.07);
      }
    }), this.once(() => (this.lift = 0)));
    this.kick();
  }

  /** A little head-bob when a new song starts. */
  dance() {
    if (!this.here || this.asleep || this.plan.length) return;
    let next = 0;
    this.add(this.wait(4, (p, t) => {
      p.hy = Math.floor(t * 4) % 2;
      p.hx = Math.floor(t * 2) % 2 ? 1 : 0;
      p.eyes = "happy";
      if (t > next) {
        next = t + 1.1;
        this.bit("note", 1);
      }
    }));
    this.kick();
  }

  // ---------------------------------------------------------------- steps

  private add(...steps: Step[]) {
    for (const run of steps) this.plan.push({ run, t: 0 });
    this.lastBusy = performance.now();
    this.kick();
  }
  private once(f: () => void): Step {
    return () => (f(), true);
  }
  private wait(secs: number, pose?: (p: Pose, t: number) => void): Step {
    return (_, t) => {
      pose?.(this.pose, t);
      return t >= secs;
    };
  }
  /** Walk if it's along the floor, otherwise fly. */
  private go(tx: number, ty: number): Step {
    let s: Step | null = null;
    return (dt, t) => {
      s ??= Math.abs(this.y - ty) < 1 && Math.abs(this.y - this.floor) < 1 ? this.walk(tx) : this.fly(tx, ty);
      return s(dt, t);
    };
  }
  private walk(tx: number, speed = 15): Step {
    return (dt, t) => {
      const d = tx - this.x;
      if (Math.abs(d) < 0.6) {
        this.x = tx;
        return true;
      }
      this.face = d > 0 ? 1 : -1;
      this.x += Math.sign(d) * Math.min(Math.abs(d), speed * dt);
      this.pose.feet = Math.floor(t * 7) % 2 ? "stepA" : "stepB";
      this.pose.hy = Math.floor(t * 7) % 2;
      this.moving ||= "walk";
      return false;
    };
  }
  private fly(tx: number, ty: number, speed = 58): Step {
    return (dt, t) => {
      const dx = tx - this.x, dy = ty - this.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.8) {
        this.x = tx;
        this.y = ty;
        return true;
      }
      if (Math.abs(dx) > 0.5) this.face = dx > 0 ? 1 : -1;
      const k = Math.min(1, (speed * dt) / d);
      this.x += dx * k;
      this.y += dy * k;
      this.pose.wings = Math.floor(t * 10) % 2 ? "up" : "down";
      this.pose.feet = "tuck";
      this.moving = "fly";
      return false;
    };
  }
  /** Slide without walking (peeking around the card's edge). */
  private slide(tx: number, ty: number, speed = 24): Step {
    return (dt) => {
      const dx = tx - this.x, dy = ty - this.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.6) {
        this.x = tx;
        this.y = ty;
        return true;
      }
      const k = Math.min(1, (speed * dt) / d);
      this.x += dx * k;
      this.y += dy * k;
      this.moving ||= "walk";
      return false;
    };
  }
  private hangTo(ty: number, speed = 22): Step {
    return (dt) => {
      const h = this.hang ?? ty;
      const d = ty - h;
      if (Math.abs(d) < 0.6) {
        this.hang = ty;
        return true;
      }
      this.hang = h + Math.sign(d) * Math.min(Math.abs(d), speed * dt);
      this.moving ||= "walk";
      return false;
    };
  }

  /** Go to the apple (beak next to it), then nibble it away. */
  private eat(): Step {
    return () => {
      const a = this.apple;
      if (!a) return true;
      const right = this.x + 10 < a.x;
      const tx = clamp(right ? Math.round(a.x - 18) : Math.round(a.x + 1), this.n.l - 4, this.n.r - 20);
      this.plan.splice(1, 0,
        { run: this.go(tx, this.floor), t: 0 },
        { run: this.once(() => (this.face = right ? 1 : -1)), t: 0 },
        { run: this.nibble(), t: 0 });
      return true;
    };
  }
  private nibble(): Step {
    return (_, t) => {
      const a = this.apple;
      if (!a) return true;
      this.pose.hy = 2;
      this.pose.hx = 1;
      this.pose.beak = Math.floor(t * 5) % 2 ? "open" : "shut";
      a.stage = Math.min(3, Math.floor(t / 1.1));
      if (t > 4.4) {
        this.apple = null;
        this.happy(2.2);
        this.bit("heart", 0);
        setTimeout(() => this.bit("heart", 4), 350);
        this.o.chirp();
        return true;
      }
      return false;
    };
  }

  private peek() {
    const c = this.art(this.o.card());
    const n = this.n;
    this.hang = null;
    const boo = (p: Pose) => {
      p.eyes = "happy";
      p.beak = "open";
    };
    const chirp = this.once(() => this.o.chirp(0.04));
    if (c.r <= n.l + 2) {
      // Card on the left (landscape): hide behind it, poke out of its right edge.
      const fy = Math.min(this.floor, Math.round(c.b) - 4);
      const hide = Math.round(c.r) - 27, out = Math.round(c.r) - 11;
      this.add(
        this.fly(hide, fy),
        this.once(() => (this.face = 1)),
        this.wait(1.4),
        this.slide(out, fy), chirp, this.wait(1.4, boo),
        this.slide(hide, fy), this.wait(1.6),
        this.slide(out + 1, fy), chirp, this.wait(1.2, boo),
        this.fly(this.home(), this.floor),
      );
    } else if (c.b <= n.t + 2) {
      // Card above (portrait): hang upside down behind it, head poking out underneath.
      const cx = Math.round(clamp(this.x, c.l + 3, c.r - 27));
      const top = Math.round(c.b) - 24, out = Math.round(c.b) - 12;
      this.add(
        this.fly(cx, Math.round(c.b) - 2),
        this.once(() => (this.hang = top)),
        this.wait(1.2),
        this.hangTo(out), chirp, this.wait(1.5, boo),
        this.hangTo(top), this.wait(1.5),
        this.hangTo(out - 1), chirp, this.wait(1.2, boo),
        this.hangTo(top),
        this.once(() => {
          this.hang = null;
          this.y = Math.round(c.b) - 2;
        }),
        this.fly(this.home(), this.floor),
      );
    }
  }

  // ---------------------------------------------------------------- moods

  private happy(secs: number) {
    this.happyUntil = performance.now() + secs * 1000;
  }
  private sleep() {
    this.asleep = true;
    this.napUntil = this.bed ? Infinity : performance.now() + rand(90, 240) * 1000;
    this.kick();
  }
  private wake(outOfBed = false) {
    if (outOfBed && this.bed) {
      this.bed = false;
      this.o.bed?.(false);
    }
    if (!this.asleep) return;
    this.asleep = false;
    this.bits = this.bits.filter((b) => b.p !== "z" && b.p !== "Z");
    this.plan.unshift({ run: this.wait(0.7, (p, t) => {
      p.wings = "up";
      p.eyes = t < 0.4 ? "closed" : "open";
      p.beak = t < 0.4 ? "open" : "shut";
    }), t: 0 });
    this.kick();
  }
  private nap() {
    this.add(this.go(this.perchX - 2, this.perchTop), this.once(() => this.sleep()));
  }
  private bit(p: string, dx: number) {
    const hx = this.face > 0 ? this.x + 12 : this.x + 6;
    const y = this.hang != null ? this.hang + 24 : this.y - 26;
    this.bits.push({ p, x: Math.round(hx + dx), y, vy: p === "z" || p === "Z" ? -2 : -7, life: p === "bang" ? 0.9 : 1.6 });
    this.kick();
  }

  /** Nothing planned: blink, look about, and now and then do something. */
  private idle(now: number) {
    const p = this.pose;
    if (this.asleep) {
      if (!this.bed && now > this.napUntil && !document.body.classList.contains("deep")) this.wake();
      return;
    }
    if (now > this.blinkAt) {
      p.eyes = "closed";
      if (now > this.blinkAt + 160) this.blinkAt = now + rand(2500, 6000);
    }
    const b = this.ballO;
    if (b && now < this.playUntil && !b.held) {
      this.add((dt, t) => this.chase(dt, t));
      return;
    }
    if (now < this.nextIdle) return;
    this.nextIdle = now + rand(7000, 18000);
    const body = document.body.classList;
    if (body.contains("deep") || (body.contains("dim") && Math.random() < 0.35)) return this.nap();
    if (this.live && now > this.nextPeek) {
      this.nextPeek = now + rand(80_000, 140_000);
      return this.peek();
    }
    const r = Math.random();
    const bored = now - this.lastBusy > 150_000;
    if (r < 0.35) this.add(this.go(this.floorX(), this.floor));
    else if (r < 0.55) this.add(this.onPerch() ? this.go(this.floorX(), this.floor) : this.go(this.perchX - 2, this.perchTop));
    else if (r < 0.72) this.add(this.wait(3, (q, t) => {
      q.hx = -2;
      q.hy = 3;
      q.eyes = "closed";
      q.beak = Math.floor(t * 3) % 2 ? "open" : "shut";
    }));
    else if (r < 0.9) this.add(this.wait(2.6, (q, t) => {
      q.eyes = t < 0.9 ? "up" : t < 1.7 ? "open" : "down";
      if (t > 1.3 && t < 1.4) this.face = -this.face;
    }));
    else if (bored) this.nap();
    else this.add(this.go(this.floorX(), this.floor));
  }

  private chase(_dt: number, t: number) {
    const b = this.ballO;
    if (!b || performance.now() > this.playUntil || b.held) return true;
    if (Math.abs(this.y - this.floor) > 1) {
      this.plan.splice(1, 0, { run: this.fly(this.x, this.floor), t: 0 });
      return true;
    }
    const right = this.x + 10 < b.x + 2;
    const tx = right ? b.x - 17 : b.x - 1;
    const near = Math.abs(this.x - tx) < 2.5 && b.y > this.floor - 12;
    if (near && t > 0.3) {
      this.face = right ? 1 : -1;
      b.vx = this.face * rand(70, 120);
      b.vy = -rand(40, 95);
      if (Math.random() < 0.4) this.o.chirp(0.03);
      this.plan.splice(1, 0, { run: this.wait(0.5, (p) => {
        p.wings = "up";
        p.eyes = "happy";
      }), t: 0 });
      return true;
    }
    return (this.walk(clamp(tx, this.n.l, this.n.r - 22), 22)(_dt, t) && t > 3) || t > 6;
  }

  // ---------------------------------------------------------------- touch

  private pt(e: PointerEvent) {
    return { x: e.clientX / this.S, y: e.clientY / this.S };
  }
  private onBird(p: { x: number; y: number }) {
    if (!this.here) return false;
    const top = this.hang ?? this.y - 21 - this.lift;
    return p.x >= this.x && p.x <= this.x + 22 && p.y >= top - 2 && p.y <= top + 23;
  }
  private down(e: PointerEvent) {
    const p = this.pt(e);
    const b = this.ballO;
    if (b && Math.hypot(p.x - (b.x + 2), p.y - (b.y + 2)) < 7) {
      b.held = true;
      b.px = p.x;
      b.py = p.y;
      b.pt = e.timeStamp;
      b.vx = b.vy = 0;
      this.canvas.setPointerCapture(e.pointerId);
      this.kick();
      return;
    }
    if (this.onBird(p)) {
      // No petting on the phone: every poke only annoys him (a dozen and he ignites).
      this.pressing = true;
      return this.pet();
    }
    // A tap on the floor: he looks, and wanders over.
    const n = this.n;
    if (this.here && !this.asleep && !this.plan.length && p.x > n.l && p.x < n.r && p.y > n.t) {
      this.face = p.x > this.x + 10 ? 1 : -1;
      if (!this.onPerch()) this.add(this.walk(clamp(Math.round(p.x - 10), n.l, n.r - 22)));
      else this.kick();
    }
  }
  private move(e: PointerEvent) {
    const b = this.ballO;
    if (!b?.held) return;
    const p = this.pt(e);
    const dt = Math.max(8, e.timeStamp - b.pt) / 1000;
    b.vx = b.vx * 0.4 + ((p.x - b.px) / dt) * 0.6;
    b.vy = b.vy * 0.4 + ((p.y - b.py) / dt) * 0.6;
    b.x = p.x - 2;
    b.y = Math.min(p.y - 2, this.floor - 4);
    b.px = p.x;
    b.py = p.y;
    b.pt = e.timeStamp;
    this.kick();
  }
  private holdT = 0;
  private pressing = false;
  /** Something nice happened (a photo reached the laptop): a happy chirp. */
  cheer() {
    if (!this.here) return;
    this.happy(1.5);
    this.o.chirp();
    this.kick();
  }
  private up(_e: PointerEvent) {
    if (this.pressing) {
      clearTimeout(this.holdT);
      this.pressing = false;
    }
    const b = this.ballO;
    if (!b?.held) return;
    b.held = false;
    b.vx = clamp(b.vx, -220, 220);
    b.vy = clamp(b.vy, -220, 220);
    this.playUntil = performance.now() + 25_000;
    if (this.here) this.wake(true);
    this.kick();
  }
  /** Way too many pokes: he shakes, bursts into flame and comes back as a phoenix. */
  private ignite() {
    this.rage = [];
    this.plan = [];
    this.o.chirp(1);
    this.add(
      this.wait(1.4, (p, t) => {
        p.eyes = "cross";
        p.fluff = true;
        this.lift = Math.round(Math.abs(Math.sin(t * 18)) * 2);
        if (Math.random() < 0.25) this.bit(Math.random() < 0.5 ? "ember" : "ember2", rand(-10, 10));
      }),
      this.once(() => {
        this.lift = 0;
        for (let i = 0; i < 10; i++) this.bit(["spark", "fire", "ember", "ember2"][i % 4], rand(-16, 16));
        this.phoenixUntil = Date.now() + PHOENIX_MS;
        try {
          localStorage.setItem("kiwi.phone.phoenix", String(this.phoenixUntil));
        } catch {}
        this.o.chirp(1);
      }),
      this.wait(1.6, (p) => ((p.wings = "up"), (p.eyes = "cross"))),
    );
  }
  private pet() {
    const now = Date.now();
    this.rage = this.rage.filter((t) => now - t < 15000);
    this.rage.push(now);
    if (this.phoenix) {
      // A hiss of fire.
      this.bit("fire", 0);
      this.pose.eyes = "cross";
      return;
    }
    if (this.rage.length >= 12 && this.here && this.hang == null) return this.ignite();
    if (this.asleep) this.wake();
    // Grumpier with every poke: a huff, then fluffed up, then cross.
    const n = this.rage.length;
    this.pose.eyes = n > 6 ? "cross" : "down";
    this.pose.fluff = n > 3;
    this.bit(n > 8 ? "ember" : "huff", 0);
    this.o.chirp(0.03 + n * 0.006);
    this.face = -this.face;
    this.lastBusy = performance.now();
    this.kick();
  }

  // ---------------------------------------------------------------- frame

  /** Run a frame now (something changed) and restart the clock. */
  setSkin(skin: string) {
    if (skin === this.skin) return;
    this.skin = skin;
    this.kick();
  }
  private get regal() {
    return this.skin === "golden" || this.skin === "diamond";
  }

  kick() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.frame(), 0);
  }

  private frame() {
    if (document.hidden) return;
    const now = performance.now();
    const dt = Math.min(1.2, (now - this.last) / 1000);
    this.last = now;

    // Kiwiti.
    this.pose = restPose();
    this.moving = "";
    if (this.here) {
      if (this.asleep) {
        Object.assign(this.pose, { eyes: "closed", fluff: true, feet: "tuck", hy: 1 });
        if (!this.bits.some((b) => b.p === "z" || b.p === "Z")) this.bit(Math.random() < 0.5 ? "z" : "Z", 2);
      }
      const s = this.plan[0];
      if (s) {
        s.t += dt;
        if (s.run(dt, s.t)) {
          this.plan.shift();
          if (this.plan[0]) this.plan[0].t = 0;
        }
        this.lastBusy = now;
      } else this.idle(now);
      if (now < this.happyUntil && !this.asleep && this.pose.eyes === "open") this.pose.eyes = "happy";
    }

    // Things.
    let busy = (this.moving as string) === "fly";
    const a = this.apple;
    if (a && !a.landed) {
      a.vy += 140 * dt;
      a.y += a.vy * Math.min(dt, 0.1);
      if (a.y >= this.floor - 7) {
        a.y = this.floor - 7;
        a.landed = true;
      }
      busy = true;
    }
    const b = this.ballO;
    if (b && !b.held) {
      let left = Math.min(dt, 0.25);
      while (left > 0) {
        const h = Math.min(left, 1 / 60);
        left -= h;
        b.vy += 240 * h;
        b.x += b.vx * h;
        b.y += b.vy * h;
        if (b.y >= this.floor - 4) {
          b.y = this.floor - 4;
          b.vy = Math.abs(b.vy) < 18 ? 0 : -b.vy * 0.55;
          b.vx *= 1 - Math.min(1, 1.6 * h);
          if (Math.abs(b.vx) < 1.5) b.vx = 0;
        }
        if (b.x < this.n.l) (b.x = this.n.l), (b.vx = Math.abs(b.vx) * 0.7);
        if (b.x > this.n.r - 4) (b.x = this.n.r - 4), (b.vx = -Math.abs(b.vx) * 0.7);
      }
      if (b.vx || b.vy || b.y < this.floor - 4) busy = true;
    }
    if (b?.held) busy = true;
    for (const t of this.bits) {
      t.y += t.vy * dt;
      t.life -= dt;
    }
    this.bits = this.bits.filter((t) => t.life > 0);
    this.gemTurn = (this.gemTurn + dt * 2.2) % (Math.PI * 2);

    this.draw();

    // How soon to come back.
    let wait: number;
    if (busy) wait = 50;
    else if (this.moving || this.plan.length || this.bits.some((t) => t.p !== "z" && t.p !== "Z")) wait = 83;
    else if (this.asleep || !this.here) wait = this.here ? 700 : 5000;
    else wait = 250;
    // The supporter looks shimmer, so they get a few more frames while he's awake.
    if (this.regal && this.here && !this.asleep && this.skin === "diamond") wait = Math.min(wait, 120);
    else if (this.regal && this.here && !this.asleep) wait = Math.min(wait, 160);
    if (standing() && !busy) wait = Math.max(wait, 1000);
    this.timer = window.setTimeout(() => this.frame(), wait);
  }

  /** Behind him a soft glow (gold, or slowly cycling prism); the diamond's gem orbits him, far half behind, near half in front. */
  private aura(bx: number, top: number, front: boolean) {
    if (!this.regal) return;
    const c = this.ctx;
    const cx = bx + SIZE / 2, cy = top + 12;
    if (!front) {
      const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 700);
      const col = this.skin === "diamond" ? PRISM[Math.floor(Date.now() / 1500) % PRISM.length] : "#ffd84a";
      const g = c.createRadialGradient(cx, cy, 3, cx, cy, 17);
      g.addColorStop(0, rgba(col, 0.2 + 0.12 * pulse));
      g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g;
      c.fillRect(cx - 17, cy - 17, 34, 34);
    }
    if (this.skin === "diamond" && !this.asleep) {
      const s = Math.sin(this.gemTurn);
      if (s >= 0 === front) paint(c, GEM, Math.round(cx + Math.cos(this.gemTurn) * 15) - 1, Math.round(cy - 3 + s * 4) - 1);
    }
  }

  private draw() {
    const c = this.ctx;
    c.clearRect(0, 0, this.W, this.H);
    // The floor and his perch.
    c.fillStyle = "#16220f";
    c.fillRect(Math.floor(this.n.l), this.floor, Math.ceil(this.n.r - this.n.l), 1);
    if (this.skin === "diamond") paint(c, diamondPerch(PERCH_H), this.perchX, this.perchTop, false, { ...inkNow(), ...DIAMOND_WOOD });
    else if (this.skin === "golden") paint(c, goldPerch(PERCH_H), this.perchX, this.perchTop, false, { ...inkNow(), ...GOLD_WOOD });
    else paint(c, perch(PERCH_H), this.perchX, this.perchTop);

    const a = this.apple;
    if (a) {
      const rows = PROPS[["apple", "apple1", "apple2", "apple3"][a.stage]];
      paint(c, rows, Math.round(a.x), Math.round(a.y) + (7 - rows.length));
    }
    const b = this.ballO;
    if (b) paint(c, PROPS.ball, Math.round(b.x), Math.round(b.y));

    if (this.here) {
      const g = bird(this.pose);
      if (this.hang != null) paint(c, g.slice().reverse(), Math.round(this.x), Math.round(this.hang), this.face < 0);
      else {
        const top = Math.round(this.y) - 21 - this.lift;
        const flip = this.face < 0, bx = Math.round(this.x);
        if (this.phoenix) {
          // Golden phoenix: flickering crest and tail fire.
          const f = Math.floor(performance.now() / 260);
          paint(c, TAILFIRE[f % 2], flip ? bx + SIZE : bx - 7, top + 16, flip, PHOENIX);
          paint(c, g, bx, top, flip, PHOENIX);
          const p = this.pose;
          paint(c, CREST[f % 3], flip ? bx + SIZE - (p.hx + 5) - 8 : bx + p.hx + 5, top + p.hy - 4, flip, PHOENIX);
        } else {
          this.aura(bx, top, false);
          paint(c, g, bx, top, flip);
          this.aura(bx, top, true);
        }
        // A nightcap late at night, like on the laptop.
        const h = new Date().getHours();
        const p = this.pose;
        if (this.skin === "diamond" && !this.phoenix && !(h >= 23 || h < 5) && !this.asleep)
          paint(c, CROWN, flip ? bx + SIZE - (CROWN_AT.x + p.hx) - CROWN[0].length : bx + CROWN_AT.x + p.hx, top + CROWN_AT.y + p.hy, flip);
        if (!this.phoenix && (h >= 23 || h < 5)) {
          const hx = this.x + this.pose.hx * this.face + (this.face > 0 ? 11 : 12);
          paint(c, PROPS.cap, Math.round(hx - 3.5 - this.face * 1.5), top + this.pose.hy - 3, this.face < 0);
        }
      }
    }
    for (const t of this.bits) {
      const rows = PROPS[t.p];
      if (rows) paint(c, rows, t.x, Math.round(t.y));
    }
  }
}
