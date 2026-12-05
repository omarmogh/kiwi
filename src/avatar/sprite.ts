/**
 * Kiwiti, an Indian ringneck parakeet, as 24x24 pixel art (facing right).
 *
 * The bird is two layers: the body, then the head drawn on top with an
 * offset, so one drawing covers looking down, bobbing while walking and
 * tilting into a scratch. Eyes, beak, wings and feet are small overlays.
 */

export const PALETTE: Record<string, string> = {
  o: "#1f3d1a", // outline
  G: "#8fd63a", // lime feathers
  H: "#c9f27c", // highlight
  S: "#62b030", // wing
  D: "#3f8a26", // wing feather lines
  Y: "#c2ea6c", // belly
  N: "#93d6c4", // blue-green nape
  R: "#ec3b3f", // beak
  L: "#ff8a7a", // beak shine
  r: "#9e2130", // lower beak, mouth
  k: "#171717", // chin stripe, pupil
  P: "#f39ab8", // pink neck ring
  E: "#ffffff", // eye shine
  O: "#f5a03c", // orange eye ring
  T: "#4fae6a", // tail
  U: "#3e88bc", // blue tail tip
  F: "#a9959f", // feet
  // props and effects
  a: "#e5383b", // apple
  A: "#ff7b6b", // apple shine
  m: "#7a4a24", // wood, stem
  w: "#b07a43", // light wood
  l: "#5cb34a", // leaf
  c: "#fff2d6", // apple flesh, paper
  g: "#b9ad98", // printed lines
  b: "#3b6fd1", // book cover
  h: "#ff6f91", // heart
  z: "#d7ecff", // sleep z
  y: "#ffd84a", // "!" and notes
  p: "#ff9bd2", // ball
  q: "#7fd3ff", // ball stripe
  // phoenix fire and his golden rod
  x: "#ff3b1f", // flame red
  f: "#ff8a1a", // flame orange
  e: "#ffd23f", // flame yellow
  W: "#fff6c8", // white-hot
  j: "#c98a12", // gold
  J: "#ffe27a", // gold shine
  V: "#b05cff", // gem
  I: "#c7d0d9", // dumbbell bar
  // diamond (Diamond Kiwiti's crown, perch and gems)
  B: "#bff4ff", // diamond light
  C: "#6fd8ff", // diamond
  K: "#3a8fd9", // diamond deep
  Q: "#8c5a08", // dark gold rim
};

/** Kiwiti as a phoenix: the same drawing, re-inked in fire. */
export const PHOENIX: Record<string, string> = {
  ...PALETTE,
  o: "#3b0f12",
  G: "#ff7a1a",
  H: "#ffd23f",
  S: "#e5383b",
  D: "#9e1f2a",
  Y: "#ffb347",
  N: "#ff4f1f",
  R: "#ffd84a",
  L: "#fff3b0",
  r: "#b06a00",
  k: "#2a0a0a",
  P: "#ffd23f",
  O: "#ff2d2d",
  T: "#ff3b1f",
  U: "#ffd23f",
  F: "#7a2d18",
};

/** Flame crest over his crown (3 flicker frames, 8x5; bottom row sits on the crown). */
export const CREST = [
  ["...e....", "..eWe.e.", ".efWfef.", ".fxffxf.", "..xxxx.."],
  ["....e...", ".e.eWe..", ".fefWfe.", ".fxfxff.", "..xxxx.."],
  ["..e..e..", ".eWeeWe.", ".fefefe.", ".fxfxxf.", "..xxxx.."],
];

/** Streaming tail fire, drawn just behind his tail (2 frames, 7x6, facing right). */
export const TAILFIRE = [
  ["....xf.", "..xxffe", ".xffeeW", "xffe.e.", ".fe....", "e......"],
  ["...xf..", ".xxffe.", "xfffeeW", ".fee.e.", "fe.....", ".e....."],
];

/** The phoenix's majestic golden rod: a perch with a gem, 18 wide. Top surface is row 2. */
export function rod(height: number): string[] {
  const rows = [".J......VV......J.", "JjJ....VWVV....JjJ", "JJJJJJJJJJJJJJJJJJ", "ojjjjjjjjjjjjjjjjo", ".oooooooJjooooooo."];
  const pole = height - rows.length - 4;
  for (let i = 0; i < pole; i++) rows.push(i === Math.floor(pole / 2) ? "......oJJjjo......" : ".......oJjo.......");
  rows.push(".......oJjo.......", ".....ojJJJjjo.....", "....oJJJJJjjjo....", "...oooooooooooo...");
  return rows;
}

// Head: rows 0-11. Body: rows 12-23.
const HEAD = [
  "........................",
  ".......oooooo...........",
  ".....ooHHHGGGoo.........",
  "....oHHGGGGGGGGo........",
  "...oHGGGGGGOOGGooo......",
  "...oGGGGGGOkEOGRLRo.....",
  "..oNGGGGGGOkkOGRRRRo....",
  "..oNNGGGGGOkkOGRRRRRo...",
  "..oNNGGGGGGOOGGRRRRRo...",
  "..oNNGGGGGGGGGkrooRRo...",
  "...oNGGGGGGGGkkrroRo....",
  "...oPPPPPkkkkooo.o......",
];

const BODY = [
  "...oPPPGGGGGGYYo........",
  "..oSSGGGGGGGYYYYo.......",
  "..oSDSGGGGGGYYYYo.......",
  "..oSDSSGGGGGYYYYo.......",
  ".oTSDSDSGGGGYYYYo.......",
  ".oTTSDSDGGGGYYYo........",
  "oTTUoSDSGGGYYYo.........",
  "oTUo.oSSGGGGoo..........",
  "oUo...oFFoFFo...........",
  ".o......................",
  "........................",
  "........................",
];

export const SIZE = 24;
/** Lowest drawn row (feet) and sprite rows that count for clicks. */
export const FEET_ROW = 20;
export const HIT = { x: 1, y: 1, w: 20, h: 21 };

export type Eyes = "open" | "closed" | "happy" | "up" | "down" | "cross" | "swirl" | "glare";
export type Wings = "fold" | "up" | "down";
export type Feet = "stand" | "stepA" | "stepB" | "tuck";

export interface Pose {
  eyes: Eyes;
  beak: "shut" | "open";
  wings: Wings;
  feet: Feet;
  /** Head offset in pixels (look down, bob, tilt). */
  hx: number;
  hy: number;
  /** Fluffed up (sleeping, content). */
  fluff: boolean;
}

export const restPose = (): Pose => ({
  eyes: "open",
  beak: "shut",
  wings: "fold",
  feet: "stand",
  hx: 0,
  hy: 0,
  fluff: false,
});

type Grid = string[][];

const blank = (): Grid => Array.from({ length: SIZE }, () => Array<string>(SIZE).fill("."));

function stamp(g: Grid, rows: string[], ox: number, oy: number) {
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row[x];
      const gy = y + oy;
      const gx = x + ox;
      if (c !== "." && gy >= 0 && gy < SIZE && gx >= 0 && gx < SIZE) g[gy][gx] = c;
    }
  });
}

function head(p: Pose): string[] {
  const h = HEAD.map((r) => [...r]);
  const set = (x: number, y: number, c: string) => (h[y][x] = c);
  // Pupil is (11-12, 5-7); ring around it.
  switch (p.eyes) {
    case "closed": // a soft curve, ring hidden
      for (const y of [4, 5, 6, 7, 8]) for (const x of [10, 11, 12, 13]) if (h[y][x] !== "o") set(x, y, "G");
      set(10, 6, "o"), set(11, 7, "o"), set(12, 7, "o"), set(13, 6, "o");
      break;
    case "happy": // ^
      for (const y of [4, 5, 6, 7, 8]) for (const x of [10, 11, 12, 13]) if (h[y][x] !== "o") set(x, y, "G");
      set(10, 7, "o"), set(11, 6, "o"), set(12, 6, "o"), set(13, 7, "o");
      set(10, 8, "P"), set(11, 8, "P"); // blush
      break;
    case "up":
      set(11, 7, "O"), set(12, 7, "O"), set(11, 4, "k"), set(12, 4, "E");
      set(12, 5, "k");
      break;
    case "down":
      set(11, 5, "O"), set(12, 5, "O"), set(11, 8, "k"), set(12, 8, "k");
      set(12, 6, "E");
      break;
    case "swirl": { // dizzy: a little spiral where the eye was
      for (const y of [4, 5, 6, 7]) for (const x of [10, 11, 12, 13]) if (h[y][x] !== "o") set(x, y, "E");
      const spiral = [".kk.", "k..k", "k.kk", ".k.."];
      spiral.forEach((r, y) => [...r].forEach((c, x) => c === "k" && set(10 + x, 4 + y, "k")));
      break;
    }
    case "glare": // a flat, heavy lid staring you down
      for (const x of [10, 11, 12, 13]) if (h[4][x] !== "o") set(x, 4, "o");
      for (const x of [10, 11, 12, 13]) if (h[5][x] !== "o") set(x, 5, "G");
      set(11, 6, "k"), set(12, 6, "k");
      break;
    case "cross": // grumpy brow
      set(10, 4, "o"), set(11, 4, "o"), set(12, 4, "G"), set(13, 4, "G");
      set(12, 5, "k"), set(11, 5, "o");
      break;
  }
  if (p.beak === "open") {
    // Lower beak drops: a dark mouth opens under the hook.
    set(15, 9, "o"), set(16, 9, "r"), set(17, 9, "r");
    set(15, 10, "o"), set(16, 10, "o"), set(17, 10, "r");
    h[11][15] = "r";
    h[11][16] = "r";
    h[11][17] = "o";
  }
  return h.map((r) => r.join(""));
}

function body(p: Pose): string[] {
  const b = BODY.map((r) => [...r]);
  if (p.fluff) {
    // One pixel rounder on the belly side.
    for (const y of [1, 2, 3, 4]) {
      const row = b[y];
      const end = row.lastIndexOf("o");
      row[end] = "Y";
      row[end + 1] = "o";
    }
  }
  const feet = b[8];
  switch (p.feet) {
    case "stepA":
      b[8] = [..."oUo...oFFo.........."].concat(Array(4).fill("."));
      b[9] = [..."..........FF........"].concat(Array(4).fill("."));
      b[9][1] = "o";
      break;
    case "stepB":
      b[8] = [..."oUo...o..oFFo......."].concat(Array(4).fill("."));
      b[9] = [..."......FF............"].concat(Array(4).fill("."));
      b[9][1] = "o";
      break;
    case "tuck":
      b[7] = [..."oTUo.oSSGGGGoo.........."];
      b[8] = [..."oUo...oooooo............"];
      break;
    default:
      void feet;
  }
  return b.map((r) => r.join(""));
}

const WING_UP = [
  "oo......",
  "oSoo....",
  "oSDSoo..",
  ".oSDSSo.",
  "..oSDSSo",
  "...oSDSo",
  "....oSSo",
  ".....oo.",
];
const WING_DOWN = [
  ".....oo.",
  "....oSSo",
  "...oSDSo",
  "..oSDSo.",
  ".oSDSo..",
  "oSDSo...",
  "oSoo....",
  "oo......",
];

/** The bird as a 24x24 grid of palette letters. */
export function bird(p: Pose): Grid {
  const g = blank();
  stamp(g, body(p), 0, 12);
  // The head art has one empty row on top: any higher and his crown gets cut off.
  stamp(g, head(p), p.hx, Math.max(-1, p.hy));
  // The near wing, spread, drawn over the back.
  if (p.wings === "up") stamp(g, WING_UP, 0, 6);
  if (p.wings === "down") stamp(g, WING_DOWN, 0, 12);
  return g;
}

// ---------------------------------------------------------------- props and effects

export const PROPS: Record<string, string[]> = {
  apple: [
    "...m...",
    "..mll..",
    ".aaaaa.",
    "aaAaaaa",
    "aAaaaaa",
    "aaaaaaa",
    ".aaaaa.",
  ],
  apple1: [
    "...m...",
    "..mll..",
    ".aaaa..",
    "aaAacc.",
    "aAaacc.",
    "aaaaac.",
    ".aaaa..",
  ],
  apple2: [
    "...m...",
    "...l...",
    "..aa...",
    ".aAcc..",
    ".aacc..",
    ".aaac..",
    "..aa...",
  ],
  apple3: ["...m...", "...c...", "...c...", "...a..."],
  book: [
    ".oo.....oo.",
    "occoo.oocco",
    "ocggcocggco",
    "obbbbobbbbo",
    ".ooooooooo.",
  ],
  book2: [
    ".oo...ooo..",
    "occoo.occo.",
    "ocggcocgco.",
    "obbbbobbbbo",
    ".ooooooooo.",
  ],
  ball: [".oo.", "opqo", "oqpo", ".oo."],
  heart: [".h.h.", "hhhhh", ".hhh.", "..h.."],
  z: ["zzz", ".z.", "zzz"],
  Z: ["zzzz", "..z.", ".z..", "zzzz"],
  bang: ["y", "y", "y", ".", "y"],
  note: [".yy", ".y.", "yy."],
  ember: ["e"],
  ember2: ["f"],
  spark: [".e.", "eWe", ".e."],
  fire: [".e.", "efe", "fxf", ".x."],
  feather: ["...J", "..Jj", ".Jjf", "Jjf.", "jf..", "m..."],
  dot: ["y"],
  gem: [".B.", "BEC", ".K."],
  coin: [".jj.", "jJJj", "jJjj", ".jj."],
  huff: ["z.z", ".z."],
  drop: [".q.", "qzq", ".q."],
  // His mini phone, screen lit (two frames while he types).
  phone: ["kkkk", "kqqk", "kzqk", "kqzk", "kqqk", "kkkk"],
  phone2: ["kkkk", "kzqk", "kqqk", "kqqk", "kqzk", "kkkk"],
  // A glass of water, emptying as he sips.
  glass3: ["o...o", "ozqqo", "oqqqo", "oqqqo", "oqqqo", ".ooo."],
  glass2: ["o...o", "o...o", "ozqqo", "oqqqo", "oqqqo", ".ooo."],
  glass1: ["o...o", "o...o", "o...o", "ozqqo", "oqqqo", ".ooo."],
  glass0: ["o...o", "o...o", "o...o", "o...o", "ozzzo", ".ooo."],
  // Morning coffee.
  // Desk lamp, lit (dusk till late) and off; the bulb glow is drawn under it.
  lamp: ["..ooooo..", ".oeeeeeo.", "oeWWeeeeo", "ooooooooo", "....o....", "....o....", "....o....", "..ommmo..", ".ooooooo."],
  lampOff: ["..ooooo..", ".oggggco.", "ogcccccgo", "ooooooooo", "....o....", "....o....", "....o....", "..ommmo..", ".ooooooo."],
  // A proper ceramic mug: coffee with crema, a little heart, handle toward him.
  mug: ["..oooooo", "..omwwmo", "ooocchgo", "o.ochhgo", "ooocccgo", "..occggo", "...oooo."],
  // Tea: the same mug with a lighter brew.
  tea: ["..oooooo", "..owwwwo", "ooocccgo", "o.occcgo", "ooocccgo", "..occggo", "...oooo."],
  // Nightcap, tail to the back (art faces right).
  cap: ["cc.....", "cbbb...", ".bbbb..", ".bbbbb.", "ccccccc"],
  // Notepad while he scribbles along with your typing (two frames).
  pad: ["oooooo", "occcco", "oggcco", "occcco", "oooooo"],
  pad2: ["oooooo", "ogggco", "oggcco", "ogcgco", "oooooo"],
  // A wrapped candy.
  candy: ["oo.ooo.oo", "oyopEpoyo", "oyopppoyo", "oo.ooo.oo"],
};

// ---------------------------------------------------------------- things he wears
// Drawn over the bird at a spot in his 24x24 frame (facing right); the head
// ones move with the head offset.

/**
 * Big round reading glasses, 11x6, at head (4, 3). The lenses cover his eye,
 * so the pupils drawn here make it look huge (and a bit silly).
 */
export function glasses(eyes: Eyes): string[] {
  const g = [
    "....kkkkkk.",
    "....kEEEEEk",
    "kkkkkEEEEEk",
    "....kEEEEEk",
    "....kEEEEEk",
    "....kkkkkk.",
  ].map((r) => [...r]);
  const dot = (cells: [number, number][]) => cells.forEach(([x, y]) => (g[y][x] = "k"));
  switch (eyes) {
    case "closed":
      dot([[6, 3], [7, 3], [8, 3], [9, 3]]);
      break;
    case "happy":
      dot([[6, 3], [7, 2], [8, 2], [9, 3]]);
      break;
    case "down":
      dot([[7, 3], [8, 3], [7, 4], [8, 4], [9, 4]]);
      break;
    case "up":
      dot([[7, 1], [8, 1], [9, 1], [7, 2], [8, 2]]);
      break;
    case "cross":
      dot([[5, 1], [6, 1], [7, 2], [7, 3], [8, 3]]);
      break;
    default: // a big pupil with a shine, looking ahead
      dot([[7, 2], [8, 2], [9, 2], [7, 3], [8, 3], [9, 3]]);
      g[2][9] = "E";
  }
  return g.map((r) => r.join(""));
}
export const GLASSES_AT = { x: 4, y: 3 };

/** A graduation cap with its tassel at the back, 11x6, at head (4, -4). */
export const GRADCAP = [
  "...kkkkk...",
  ".kkkkkkkkkk",
  "kkkkkkkkkk.",
  "y..kkkkk...",
  "y..kkkkk...",
  "yy.........",
];
export const GRADCAP_AT = { x: 4, y: -4 };

/** The nightcap, at head (6, -3). */
export const NIGHTCAP_AT = { x: 6, y: -3 };

/** A teacher's pointer held at his chest: up at the board, or out ahead. */
export const POINTER_UP = stick(9, 12);
export const POINTER_OUT = stick(12, 4);
export const POINTER_AT = { up: { x: 14, y: 5 }, out: { x: 14, y: 13 } };

function stick(w: number, h: number): string[] {
  const rows = Array.from({ length: h }, () => Array<string>(w).fill("."));
  for (let i = 0; i < Math.max(w, h); i++) {
    const t = i / (Math.max(w, h) - 1);
    const x = Math.round(t * (w - 1));
    const y = Math.round((1 - t) * (h - 1));
    rows[y][x] = i > Math.max(w, h) - 3 ? "c" : "m";
  }
  return rows.map((r) => r.join(""));
}

/** A book in another cover colour (palette letter). */
export function recolor(rows: string[], to: string, from = "b"): string[] {
  return rows.map((r) => r.split(from).join(to));
}
export const BOOK_COVERS = ["b", "a", "l", "V"];

/** The book held open up at his chest (11x5, at body (13, 12)). */
export const HELD_BOOK_AT = { x: 13, y: 12 };
/** Headphones while music plays: band over the crown, cup on the ear (art faces right). */
export const HEADPHONES = ["...oooo..", "..oVVVVo.", ".oVoooo..", ".oVo.....", "oVVVo....", "oVJVo....", "oVVVo....", ".ooo....."];
export const HEADPHONES_AT = { x: 3, y: -1 };
/** A mug held against his chest, and raised to his beak for a sip. */
export const HELD_CUP_AT = { rest: { x: 15, y: 11 }, sip: { x: 17, y: 6 } };
/** His wing tip curled round the mug's handle. */
export const WING_GRIP = ["oSo", "SSD", "oDo"];
export const CLOSED_BOOK = [".oooooo.", "obbbbbbo", "obbbbbbo", "occcccco", ".oooooo."];

/** A striped hot-air balloon (22x18): red, cream and yellow panels. */
export const BALLOON: string[] = (() => {
  const W = 22, H = 18;
  // Half-width of each row: round on top, tapering to a narrow neck.
  const half = [4, 7, 9, 10, 10, 11, 11, 11, 11, 10, 10, 9, 8, 7, 5, 4, 3, 3];
  const panel = "ccaaccyyccaaccyyccaacc";
  const fill = half.map((h) => [...Array(W)].map((_, x) => (Math.abs(x + 0.5 - W / 2) < h ? panel[x] : ".")));
  // A one-pixel outline round the outside.
  const on = (x: number, y: number) => y >= 0 && y < H && x >= 0 && x < W && fill[y][x] !== ".";
  return fill.map((row, y) =>
    row.map((c, x) => (c !== "." && (!on(x - 1, y) || !on(x + 1, y) || !on(x, y - 1) || !on(x, y + 1)) ? "o" : c)).join(""),
  );
})();

/** The wicker basket he stands in (14x5). */
export const BASKET = [
  "oooooooooooooo",
  "owmwmwmwmwmwmo",
  "omwmwmwmwmwmwo",
  "owmwmwmwmwmwmo",
  ".oooooooooooo.",
];

/** A small cloud a rope hangs from (13x5). */
export const CLOUD = [
  "....ooo......",
  "..oozzzoo....",
  ".ozzzzzzzoo..",
  "ozzzzzzzzzzo.",
  ".ooooooooooo.",
];

/** A T-shaped wooden perch, `height` pixels tall. */
export function perch(height: number): string[] {
  const rows = ["mmmmmmmmmmmmmmmm", "owwwwwwwwwwwwwwo"];
  for (let i = 0; i < height - 4; i++) rows.push(".......mw.......");
  rows.push("....mmmmwwww....", "...oooooooooo...");
  return rows;
}

const grain = (n: number) => Array.from({ length: n }, (_, i) => (i % 7 === 3 ? "m" : "w")).join("");

/**
 * A horizontal stick coming out of the screen's edge, with a little wall
 * plate. Drawn for the right edge; mirror it for the left. Its top surface
 * is row 1.
 */
export function branch(w: number): string[] {
  const plate = "omo";
  return [
    ".".repeat(w - 3) + plate,
    "." + "o".repeat(w - 4) + plate,
    "o" + "w".repeat(w - 4) + plate,
    "o" + grain(w - 4) + plate,
    "." + "o".repeat(w - 4) + plate,
    ".".repeat(w - 3) + plate,
  ];
}

/** A low horizontal stick on two legs, for the bottom of the screen. Top surface is row 0. */
export function bench(w: number): string[] {
  const row = (marks: [number, string][]) => {
    const r = Array<string>(w).fill(".");
    for (const [i, c] of marks) r[i] = c;
    return r.join("");
  };
  const leg = row([[3, "o"], [4, "m"], [w - 5, "o"], [w - 4, "m"]]);
  return [
    "." + "o".repeat(w - 2) + ".",
    "o" + "w".repeat(w - 2) + "o",
    "o" + grain(w - 2) + "o",
    "." + "o".repeat(w - 2) + ".",
    leg,
    leg,
    row([[2, "o"], [3, "o"], [4, "o"], [5, "o"], [w - 6, "o"], [w - 5, "o"], [w - 4, "o"], [w - 3, "o"]]),
  ];
}

/** The palette `paint` uses when given none: PALETTE re-inked by the chosen skin. */
let skinInk: Record<string, string> = PALETTE;
/** The ink Kiwiti is drawn in right now. */
export const inkNow = () => skinInk;

/** Re-inks Kiwiti everywhere `paint` draws without its own palette (see skins.ts). */
export function useInk(pal: Record<string, string>) {
  skinInk = pal;
}

/** Draws palette-letter rows onto a 2D context, optionally mirrored. */
export function paint(
  ctx: CanvasRenderingContext2D,
  rows: string[] | Grid,
  x: number,
  y: number,
  flip = false,
  pal: Record<string, string> = skinInk,
) {
  const h = rows.length;
  for (let r = 0; r < h; r++) {
    const row = rows[r];
    const w = row.length;
    for (let c = 0; c < w; c++) {
      const col = pal[row[c]];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x + (flip ? w - 1 - c : c), y + r, 1, 1);
    }
  }
}

// ---- chubby Kiwiti: three candies in half an hour turn him into a round,
// front-facing ball with no legs to speak of. Then the gym, then a glow-up.

export type FatFace = "open" | "closed" | "mouth" | "flat" | "strain";
export type FatArms = "rest" | "down" | "up";

/** Both are 34 wide (room for dumbbells either side), centred on column 16.5. */
const FW = 34;
const MID = 16.5;
const grid = (w: number, h: number) => Array.from({ length: h }, () => Array<string>(w).fill("."));

function put(g: string[][], rows: string[], ox: number, oy: number, mirror = false) {
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const ch = row[mirror ? row.length - 1 - c : c];
      const x = ox + c;
      if (ch !== "." && g[oy + r] && x >= 0 && x < g[0].length) g[oy + r][x] = ch;
    }
  });
}

function blob(g: string[][], cx: number, cy: number, rx: number, ry: number, ch: string, only?: string) {
  for (let y = 0; y < g.length; y++)
    for (let x = 0; x < g[0].length; x++)
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1 && (!only || only.includes(g[y][x]))) g[y][x] = ch;
}

/** Inks the outer edge: a filled pixel next to an empty one. */
function ink(g: string[][]) {
  const h = g.length;
  const w = g[0].length;
  const empty = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h || g[y][x] === ".";
  const edge: [number, number][] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (!empty(x, y) && (empty(x - 1, y) || empty(x + 1, y) || empty(x, y - 1) || empty(x, y + 1))) edge.push([x, y]);
  for (const [x, y] of edge) g[y][x] = "o";
}

const FAT_EYE: Record<FatFace, string[]> = {
  open: [".OO.", "OkEO", "OkkO", ".OO."],
  mouth: [".OO.", "OkEO", "OkkO", ".OO."],
  closed: ["....", "....", "kkkk", "...."],
  flat: ["....", "kkkk", "OkkO", ".OO."],
  strain: ["kk..", "..kk", "kk..", "...."],
};
const FAT_BEAK = [".oooo.", "oRLRRo", "oRRRRo", ".orro.", "..oo.."];
const FAT_MOUTH = [".oooo.", "oRLRRo", "okkkko", "okhhko", ".orro.", "..oo.."];
const STUB = [".oo.", "oSSo", "oSDo", "oSDo", ".oSo", "..o."];
const STUB_UP = [...STUB].reverse();
const BELL = ["kk...kk", "kkIIIkk", "kk...kk"];

export function fatKiwi(face: FatFace, arms: FatArms = "rest"): string[] {
  const g = grid(FW, 23);
  blob(g, MID, 11, 13, 11.6, "G");
  blob(g, MID - 6, 3.2, 4.5, 2.2, "H", "G");
  blob(g, MID, 17.5, 8, 5, "Y", "GH");
  ink(g);
  put(g, FAT_EYE[face], 10, 6);
  put(g, FAT_EYE[face], 20, 6, true);
  for (const x of [9, 10, 23, 24]) g[11][x] = "P";
  put(g, face === "mouth" ? FAT_MOUTH : FAT_BEAK, 14, 9);
  if (arms === "rest") {
    put(g, STUB, 3, 12);
    put(g, STUB, 27, 12, true);
  } else if (arms === "down") {
    put(g, BELL, 0, 18);
    put(g, BELL, 27, 18);
    put(g, STUB, 2, 13);
    put(g, STUB, 28, 13, true);
  } else {
    put(g, BELL, 0, 4);
    put(g, BELL, 27, 4);
    put(g, STUB_UP, 2, 6);
    put(g, STUB_UP, 28, 6, true);
  }
  return g.map((r) => r.join(""));
}

/** After the gym, the gym-poster Kiwiti: his own head with a smug side-eye,
 * one arm flexed by his face, the other crossed over a huge chest, a gold
 * chain, abs and red gym shorts. Each part is inked on its own and stacked
 * back to front, so the muscles read. Faces right. */
const BW = 34;
const BH = 34;
type Px = (x: number, y: number) => string | null;
function part(fill: Px): string[][] {
  const g = grid(BW, BH);
  for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) g[y][x] = fill(x, y) ?? ".";
  ink(g);
  return g;
}
function over(dst: string[][], src: string[][]) {
  for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) if (src[y][x] !== ".") dst[y][x] = src[y][x];
}
const inE = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;

export function buffKiwi(flex: number): string[] {
  const g = grid(BW, BH);
  // Far shoulder.
  over(g, part((x, y) => (inE(x, y, 5.5, 15, 4.5, 4.2) ? (inE(x, y, 4.5, 13.5, 2.5, 1.6) ? "H" : "S") : null)));
  // Torso: broad shoulders, a big chest, a narrow waist.
  const hw = (y: number) => (y < 11 ? -1 : y < 14 ? 8 + (y - 11) * 1.2 : y <= 20 ? 11 : 11 - (y - 20) * 0.9);
  over(g, part((x, y) => (y <= 26 && Math.abs(x - 15.5) <= hw(y) ? (x - 15.5 > hw(y) * 0.55 ? "S" : "G") : null)));
  for (const cx of [10.5, 20.5]) {
    for (let y = 12; y < 20; y++)
      for (let x = 0; x < BW; x++) {
        if (!inE(x, y, cx, 15.5, 5.2, 3.2) || g[y][x] !== "G") continue;
        if (!inE(x, y + 1, cx, 15.5, 5.2, 3.2)) g[y][x] = "D";
        else if (y < 15 && x < cx) g[y][x] = "H";
      }
  }
  for (let y = 13; y <= 17; y++) g[y][15] = g[y][16] = "D";
  for (let y = 22; y <= 25; y++)
    for (let x = 11; x <= 20; x++) if (g[y][x] === "G") g[y][x] = y % 2 ? "D" : x === 15 || x === 16 ? "D" : "Y";
  // Red gym shorts with a white stripe and a drawstring, then legs.
  over(g, part((x, y) => {
    if (y < 26 || y > 30 || x < 6 || x > 25) return null;
    if (y >= 29 && (x === 15 || x === 16)) return null;
    if (y === 26) return "A";
    return x === 7 || x === 24 ? "c" : "a";
  }));
  g[27][14] = g[28][14] = g[27][17] = g[28][17] = "c";
  for (const lx of [10, 20]) {
    g[31][lx] = g[31][lx + 1] = "F";
    g[32][lx] = g[32][lx + 1] = "F";
    for (let x = lx - 1; x <= lx + 2; x++) g[33][x] = "F";
  }
  // The crossed arm, across his lower chest.
  over(g, part((x, y) => {
    const yc = 18.3 + (x - 4) * 0.12;
    if (inE(x, y, 21, 20, 3, 2.6)) return y < 19 ? "H" : "S";
    if (x >= 3 && x <= 20 && Math.abs(y - yc) < 2.2) return y < yc - 0.6 ? "H" : "S";
    return null;
  }));
  g[20][20] = g[21][21] = "D";
  // Gold chain.
  for (let i = 0; i <= 5; i++) {
    g[12 + Math.round(i * 0.8)][10 + i] = i % 2 ? "J" : "j";
    g[12 + Math.round(i * 0.8)][21 - i] = i % 2 ? "j" : "J";
  }
  // The flexing arm: shoulder, bicep bulging up, elbow out, fist by his head.
  const br = flex ? 1.18 : 1;
  over(g, part((x, y) => {
    if (inE(x, y, 30, 3.8, 3.4, 2.8)) return y <= 2 && x % 2 ? "H" : "S";
    const half = 2.2 + (y - 5) * 0.12; // forearm, thicker toward the elbow
    if (y >= 5 && y <= 15 && Math.abs(x - 30) <= half) return x <= 30 - half + 1 ? "H" : "S";
    if (inE(x, y, 29.5, 15.5, 3.4, 2.6)) return "S";
    if (inE(x, y, 22.5, 15, 3.6, 3.4)) return inE(x, y, 21.5, 13.5, 1.8, 1.2) ? "H" : "S";
    if (inE(x, y, 25.5, 13.2, 4.2 * br, 3.2 * br)) return inE(x, y, 24.5, 12.2 - br, 2 * br, 1.1) ? "H" : "S";
    if (x >= 22 && x <= 29 && y >= 15 && y <= 17) return "S";
    return null;
  }));
  // His own head, with a heavy brow and a sideways look at you.
  const h = head({ ...restPose() }).map((r) => [...r]);
  for (let x = 10; x <= 13; x++) h[4][x] = h[5][x] = "G";
  h[3][9] = h[3][10] = "o";
  for (let x = 11; x <= 14; x++) h[4][x] = "o";
  for (let x = 10; x <= 13; x++) h[5][x] = "D";
  h[6][10] = "k"; h[6][11] = "E"; h[6][12] = "O"; h[6][13] = "O";
  h[7][10] = "k"; h[7][11] = "k"; h[7][12] = "O"; h[7][13] = "O";
  put(g, h.map((r) => r.join("")), 5, 0);
  return g.map((r) => r.join(""));
}

/** A quarter turn clockwise. */
export function rot90(rows: string[]): string[] {
  const h = rows.length;
  const w = rows[0].length;
  return Array.from({ length: w }, (_, r) => Array.from({ length: h }, (_, c) => rows[h - 1 - c][r]).join(""));
}

/** Drops empty rows and columns around the art. */
export function trim(rows: string[]): string[] {
  let t = 0;
  let b = rows.length - 1;
  while (t < b && !/[^.]/.test(rows[t])) t++;
  while (b > t && !/[^.]/.test(rows[b])) b--;
  const cut = rows.slice(t, b + 1);
  let l = 0;
  let r = cut[0].length - 1;
  while (l < r && cut.every((row) => row[l] === ".")) l++;
  while (r > l && cut.every((row) => row[r] === ".")) r--;
  return cut.map((row) => row.slice(l, r + 1));
}
