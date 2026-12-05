// FSRS-6 spaced repetition (Free Spaced Repetition Scheduler, the one Anki
// ships). It models each card's memory with two numbers: stability S (days
// until recall drops to 90%) and difficulty D (1..10), and schedules the next
// review for when recall is predicted to fall to the target retention.
// Formulas: https://expertium.github.io/Algorithm.html, default weights from
// the open-spaced-repetition project (trained on ~10k Anki users).

const W = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014,
  1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];
const DECAY = W[20];
const FACTOR = Math.pow(0.9, -1 / DECAY) - 1;
const DAY = 86_400_000;
const MIN = 60_000;
const MAX_IVL = 36500;

/** 1 Again, 2 Hard, 3 Good, 4 Easy. */
export type Grade = 1 | 2 | 3 | 4;
export type State = "new" | "learning" | "review" | "relearning";

export type Memory = {
  due: number;
  /** Days until the next review (0 while in a short learning step). */
  ivl: number;
  reps: number;
  lapses: number;
  s?: number;
  d?: number;
  /** Last review, ms. */
  last?: number;
  state?: State;
  /** SM-2 ease from older Kiwiti versions; only read when migrating. */
  ease?: number;
};

const clampD = (d: number) => Math.min(10, Math.max(1, d));

/** Chance of recalling a card `t` days after its last review. */
export const recall = (t: number, s: number) => Math.pow(1 + (FACTOR * Math.max(0, t)) / s, -DECAY);

/** Days until recall falls to `r`. */
const interval = (s: number, r: number) => (s / FACTOR) * (Math.pow(r, -1 / DECAY) - 1);

const initS = (g: Grade) => Math.max(0.1, W[g - 1]);
const initD = (g: Grade) => clampD(W[4] - Math.exp(W[5] * (g - 1)) + 1);

function nextD(d: number, g: Grade) {
  const delta = -W[6] * (g - 3);
  const linear = d + (delta * (10 - d)) / 9;
  return clampD(W[7] * initD(4) + (1 - W[7]) * linear);
}

function recallS(d: number, s: number, r: number, g: Grade) {
  const hard = g === 2 ? W[15] : 1;
  const easy = g === 4 ? W[16] : 1;
  return s * (Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * hard * easy + 1);
}

function lapseS(d: number, s: number, r: number) {
  const f = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r));
  return Math.min(f, s / Math.exp(W[17] * W[18]));
}

/** Reviews on the same day barely move stability. */
function shortS(s: number, g: Grade) {
  let inc = Math.exp(W[17] * (g - 3 + W[18])) * Math.pow(s, -W[19]);
  if (g >= 3) inc = Math.max(1, inc);
  return s * inc;
}

/** Cards scheduled by Kiwiti's old SM-2 code get an estimated S and D. */
export function migrate<T extends Memory>(c: T): T {
  if (c.state) return c;
  if (c.reps === 0 && c.lapses === 0) return { ...c, state: "new" };
  const ivl = Math.max(0.5, c.ivl || 0.5);
  const ease = c.ease ?? 2.5;
  return {
    ...c,
    s: ivl,
    d: clampD(5 + (2.5 - ease) * 3.3),
    last: Math.max(0, c.due - ivl * DAY),
    state: c.ivl > 0 ? "review" : "relearning",
  };
}

const days = (n: number) => Math.min(MAX_IVL, Math.max(1, Math.round(n)));

/** All four outcomes for a card, so the buttons can show each interval. */
export function preview<T extends Memory>(card: T, retention = 0.9, now = Date.now()): Record<Grade, T> {
  const c = migrate(card);
  const st = c.state ?? "new";
  const out = {} as Record<Grade, T>;

  if (st === "new") {
    for (const g of [1, 2, 3, 4] as Grade[]) {
      const s = initS(g);
      const d = initD(g);
      const base = { ...c, s, d, last: now, reps: c.reps + 1 };
      if (g === 4) out[g] = { ...base, state: "review", ivl: days(interval(s, retention)), due: 0 };
      else out[g] = { ...base, state: "learning", ivl: 0, due: now + (g === 1 ? 1 : g === 2 ? 6 : 10) * MIN };
    }
  } else {
    const s0 = c.s ?? 1;
    const d0 = c.d ?? 5;
    const t = c.last ? (now - c.last) / DAY : 0;
    const sameDay = t < 1;
    const r = recall(t, s0);
    for (const g of [1, 2, 3, 4] as Grade[]) {
      const d = nextD(d0, g);
      let s: number;
      if (sameDay) s = shortS(s0, g);
      else if (g === 1) s = lapseS(d0, s0, r);
      else s = recallS(d0, s0, r, g);
      s = Math.max(0.1, s);
      const base = { ...c, s, d, last: now, reps: c.reps + 1 };
      if (g === 1) {
        out[g] = { ...base, state: st === "review" ? "relearning" : st, lapses: c.lapses + (st === "review" ? 1 : 0), ivl: 0, due: now + (st === "review" ? 10 : 1) * MIN };
      } else if (st !== "review" && g === 2) {
        // Still learning: Hard repeats the step.
        out[g] = { ...base, ivl: 0, due: now + 6 * MIN };
      } else {
        out[g] = { ...base, state: "review", ivl: days(interval(s, retention)), due: 0 };
      }
    }
  }

  // Keep the buttons in order: Hard < Good < Easy, when they are in days.
  const h = out[2], gd = out[3], e = out[4];
  if (h.state === "review" && gd.state === "review") h.ivl = Math.min(h.ivl, gd.ivl);
  if (gd.state === "review") gd.ivl = Math.max(gd.ivl, h.state === "review" ? h.ivl + 1 : 1);
  if (e.state === "review" && gd.state === "review") e.ivl = Math.max(e.ivl, gd.ivl + 1);
  for (const g of [2, 3, 4] as Grade[]) {
    const o = out[g];
    if (o.state === "review") {
      o.ivl = Math.min(MAX_IVL, o.ivl);
      o.due = now + o.ivl * DAY;
    }
  }
  return out;
}

export const review = <T extends Memory>(c: T, g: Grade, retention = 0.9, now = Date.now()) => preview(c, retention, now)[g];

/** Predicted chance you'd recall this card right now (null for unseen cards). */
export function recallNow(c: Memory, now = Date.now()): number | null {
  const m = migrate(c);
  if (m.state === "new" || m.s == null || m.last == null) return null;
  return recall((now - m.last) / DAY, m.s);
}

export function label(c: Memory, now = Date.now()) {
  if (c.ivl === 0) {
    const m = Math.max(1, Math.round((c.due - now) / MIN));
    return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
  }
  const d = c.ivl;
  return d < 30 ? `${d}d` : d < 365 ? `${Math.round(d / 30)}mo` : `${(d / 365).toFixed(1)}y`;
}
