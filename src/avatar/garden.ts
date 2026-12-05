// Kiwiti's focus garden: a pot with the flower you picked in Focus. It grows in
// stages over the timer (seed, sprout, leaves, bud, opening bud, bloom), and
// before each stage Kiwiti waters it and feeds it compost. Shared by the avatar
// (draws and tends it) and the toolbox (the picker).
import { PALETTE } from "./sprite";

export type Flower = {
  id: string;
  name: string;
  /** Stem height at full bloom (art px). */
  tall: number;
  /** The bloom, centred on the stem top: 1 petal, 2 petal shade, 3 centre, 4 shine. */
  head: string[];
  /** Colours for 1, 2, 3, 4. */
  ink: [string, string, string, string];
  /** A supporter's thank-you (tier 1+), only offered once unlocked. */
  need?: number;
};

export const FLOWERS: Flower[] = [
  {
    id: "sunflower",
    name: "Sunflower",
    tall: 15,
    head: [".1.1.1.", "1141411", "1133311", "4132314", "1133311", "1121211", ".1.1.1."],
    ink: ["#ffd23f", "#e89a0c", "#6b3a1e", "#fff4a8"],
  },
  {
    id: "tulip",
    name: "Tulip",
    tall: 10,
    head: [".1.1.1.", ".141112", "1141112", "1141112", "1111122", ".11122.", "..122.."],
    ink: ["#ff3b5c", "#b81d3f", "#ffd23f", "#ffa3b5"],
  },
  {
    id: "rose",
    name: "Rose",
    tall: 11,
    head: ["..111..", ".11211.", "1124211", "1242121", "1121211", ".11211.", "..111.."],
    ink: ["#e8304a", "#951530", "#ffd23f", "#ff8fa0"],
  },
  {
    id: "daisy",
    name: "Daisy",
    tall: 9,
    head: ["..1.1.1..", ".1141411.", "111333111", ".1133311.", "111333111", ".1121211.", "..1.1.1.."],
    ink: ["#ffffff", "#c9cfe0", "#ffc928", "#ffffff"],
  },
  {
    id: "lavender",
    name: "Lavender",
    tall: 9,
    head: ["..4..", ".141.", "11211", ".121.", "11411", ".121.", "11211", ".121.", "..1.."],
    ink: ["#9b6bd6", "#6a3fa8", "#6a3fa8", "#d9c2ff"],
  },
  {
    id: "poppy",
    name: "Poppy",
    tall: 12,
    head: [".11.11.", "1141111", "1133311", "1133311", ".11121.", "..121.."],
    ink: ["#ff4a1f", "#b82c12", "#2a1a1a", "#ffa07a"],
  },
  {
    id: "cornflower",
    name: "Cornflower",
    tall: 11,
    head: ["1..1..1", ".11411.", "1123211", ".13331.", "1123211", ".11211.", "1..1..1"],
    ink: ["#4f7bff", "#2a3fb0", "#1c1f5a", "#a8c4ff"],
  },
  {
    id: "orchid",
    name: "Orchid",
    tall: 10,
    head: ["11...11", "1411411", ".11311.", ".12321.", "..121..", "...1..."],
    ink: ["#ff6fd0", "#b0309a", "#fff1a0", "#ffc2ee"],
  },
  {
    id: "heartbloom",
    name: "Heartbloom",
    tall: 12,
    head: [".11.11.", "1441121", "1133321", "1133321", ".11321.", "..121..", "...1..."],
    ink: ["#ff5c8a", "#c22a5c", "#ffd23f", "#ffd0dd"],
    need: 1,
  },
];

export const flowerOf = (id: string | null | undefined) => FLOWERS.find((f) => f.id === id) ?? FLOWERS[0];

/** Its colours on top of Kiwiti's palette, plus the terracotta pot (5 shade, 6 clay, 7 shine). */
export function flowerPalette(id: string): Record<string, string> {
  const f = flowerOf(id);
  return { ...PALETTE, "1": f.ink[0], "2": f.ink[1], "3": f.ink[2], "4": f.ink[3], "5": "#a8452a", "6": "#d9693f", "7": "#f6a676" };
}

const POT = [
  ".ooooooooooo.",
  ".o7mwmwmwm5o.",
  ".o766666655o.",
  "..ooooooooo..",
  "..o7666655o..",
  "..o7666655o..",
  "...o66655o...",
  "...ooooooo...",
];
export const POT_W = POT[0].length;
export const POT_H = POT.length;
/** Stages: -1 an empty pot, 0 seed, 1 sprout, 2 leaves, 3 bud, 4 opening, 5 bloom. */
export const LAST_STAGE = 5;

const cache = new Map<string, string[]>();

/** A flower that didn't make it: the same shapes in dry browns and greys. */
export function deadPalette(id: string): Record<string, string> {
  return {
    ...flowerPalette(id),
    "1": "#8a7a5c", "2": "#5e4e36", "3": "#3a2c1e", "4": "#a39270",
    D: "#6e5a3a", S: "#7d6a45", G: "#8c7a52", l: "#6a5636", H: "#9a8660",
  };
}

/** The pot and plant at a stage, outlined like Kiwiti, bottom-aligned (13 wide).
 * `pot = false`: just the plant, for the garden in Stats. `wilt`: the head hangs. */
export function flowerRows(id: string, stage: number, pot = true, wilt = false): string[] {
  const key = `${id}:${stage}:${pot}:${wilt}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const f = flowerOf(id);
  const W = POT_W;
  const mid = (W - 1) / 2;
  const stem = stage < 1 ? 0 : [0, 2, Math.round(f.tall * 0.45), Math.round(f.tall * 0.7), Math.round(f.tall * 0.9), f.tall][stage];
  const head = stage >= 5 ? f.head : stage === 4 ? [".1.", "121", "121"] : stage === 3 ? [".H.", "GSG"] : [];
  const H = 1 + head.length + stem + (stage === 0 ? 1 : 0);
  const g = Array.from({ length: H }, () => Array(W).fill("."));
  const set = (x: number, y: number, c: string) => {
    if (y >= 0 && y < H && x >= 0 && x < W) g[y][x] = c;
  };
  if (stage === 0) {
    // A little mound with the seed peeking out.
    set(mid - 1, H - 1, "m"), set(mid, H - 1, "w"), set(mid + 1, H - 1, "m"), set(mid, H - 2, "j");
  }
  for (let i = 0; i < stem; i++) set(mid, H - 1 - i, i === stem - 1 && stage === 1 ? "G" : "D");
  // Leaves in pairs up the stem.
  // Leaves in pairs up the stem, alternating a little so it doesn't look like a fir tree.
  const pairs = stage <= 2 ? 1 : 2;
  for (let k = 0; k < pairs && stage >= 1; k++) {
    const h = stage === 1 ? 1 : 2 + k * 5;
    if (h >= stem - 1) break;
    const r = H - 1 - h;
    for (const d of [-1, 1]) {
      const rr = r - (k % 2 === 0 ? (d > 0 ? 1 : 0) : d > 0 ? 0 : 1);
      set(mid + d, rr, "S");
      if (stage === 1) {
        set(mid + d * 2, rr - 1, "G");
        continue;
      }
      set(mid + d * 2, rr - 1, "l");
      set(mid + d * 3, rr - 1, "G");
      set(mid + d * 4, rr - 2, "G");
      set(mid + d * 2, rr - 2, "H");
      set(mid + d * 3, rr - 2, "l");
    }
  }
  // The bloom (or bud) sits on the stem top.
  const top = H - stem - head.length + (wilt ? 3 : 0);
  head.forEach((row, y) => {
    const x0 = Math.round(mid - (row.length - 1) / 2) + (wilt ? 2 : 0);
    [...row].forEach((c, x) => c !== "." && set(x0 + x, top + y, c));
  });
  // Outline everything, like Kiwiti.
  const out = g.map((r) => [...r]);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (g[y][x] === "." && [[0, 1], [0, -1], [1, 0], [-1, 0]].some(([dx, dy]) => g[y + dy]?.[x + dx] && g[y + dy][x + dx] !== "."))
        out[y][x] = "o";
  const plant = out.map((r) => r.join(""));
  while (plant.length && !/[^.]/.test(plant[0])) plant.shift();
  const rows = [...plant, ...(pot ? POT : [])];
  cache.set(key, rows);
  return rows;
}

/** Which stage the timer has reached (0..5), from how far along it is (0..1). */
export function stageAt(progress: number): number {
  const at = [0.1, 0.3, 0.55, 0.8, 0.97];
  return at.filter((p) => progress >= p).length;
}

export const STRAW_HAT = [
  ".....ooo.....",
  "....oJJJo....",
  "...oJJJJJo...",
  "...oRRRRRo...",
  ".ooJJJJJJJoo.",
  "oJJJJJJJJJJJo",
  ".ooooooooooo.",
];
export const STRAW_HAT_AT = { x: 3, y: -5 };

export const CAN = ["..ooo.....", ".o...o..oo", "oUUUUUooUo", "oUqUUUUUo.", "oUUUUUUo..", ".oooooo..."];
export const CAN_AT = { x: 15, y: 9 };
export const BAG = [".oooo.", "oggggo", "owmwmo", "omwmwo", "owmwmo", "oooooo"];
export const BAG_AT = { x: 16, y: 9 };

export function readFlower(): string {
  try {
    return localStorage.getItem("kiwi.flower") || FLOWERS[0].id;
  } catch {
    return FLOWERS[0].id;
  }
}

/** Every sprint's flower, bloomed or withered, newest last. Written by the avatar. */
export type Grown = { t: number; flower: string; min: number; dead: boolean };
export const GARDEN_LOG = "kiwi.garden.log";

export function readGarden(): Grown[] {
  try {
    const a = JSON.parse(localStorage.getItem(GARDEN_LOG) ?? "[]");
    return Array.isArray(a) ? a.filter((g) => g && typeof g.t === "number" && typeof g.flower === "string") : [];
  } catch {
    return [];
  }
}

export function addGrown(g: Grown) {
  try {
    localStorage.setItem(GARDEN_LOG, JSON.stringify([...readGarden(), g].slice(-3000)));
  } catch {}
}
