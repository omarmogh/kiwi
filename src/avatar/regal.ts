// The supporter looks' extras: Golden Kiwiti's gilded perch, Diamond Kiwiti's crown
// and crystal perch, and the little things they show off with (coins, gold bars,
// falling diamonds, the diamond that circles him). Palette letters: j/J gold,
// k ebony, B/C/K diamond, E white, a ruby, V amethyst, o outline.

/**
 * Golden Kiwiti's perch: a gilded bar with curled ends, scrolled braces and a
 * ruby collar on the stem. 18 wide like the phoenix's rod; top surface row 2.
 */
export function goldPerch(height: number): string[] {
  const rows = [
    ".J..............J.",
    "JjJ............JjJ",
    "jJJJJJJJJJJJJJJJJj",
    "ojjjjjjjjjjjjjjjjo",
    "..oJo..oJjo..oJo..",
    "...oJo.oJjo.oJo...",
    "....oJooJjooJo....",
    ".....ooJJjjoo.....",
  ];
  const pole = height + 2 - rows.length - 4;
  for (let i = 0; i < pole; i++) rows.push(i === Math.floor(pole / 2) ? "......ojaaJo......" : ".......oJjo.......");
  rows.push(".......oJjo.......", ".....ojJJJjjo.....", "...ojJJJJJJjjjo...", "..oooooooooooooo..");
  return rows;
}

/**
 * Diamond Kiwiti's perch: a crystal bar with diamond finials and a gold trim,
 * a diamond hanging under it, gems set in the stem and the foot. 18 wide.
 */
export function diamondPerch(height: number): string[] {
  const rows = [
    ".E..............E.",
    "BCB............BCB",
    "JBBEBBBBBBBBBBEBBJ",
    "oCCKCCCCCCCCCCKCCo",
    ".oooojJJjjJJjoooo.",
    "......oBCCKo......",
    ".......oBKo.......",
  ];
  const pole = height + 2 - rows.length - 4;
  const mid = Math.floor(pole / 2);
  for (let i = 0; i < pole; i++)
    rows.push(i === mid ? "......oBECKo......" : Math.abs(i - mid) === 1 ? "......ojJJjo......" : ".......oCKo.......");
  rows.push("......ojJJjo......", "....oBBEBCCKKo....", "...ojJJJJJJjjjo...", "..oooooooooooooo..");
  return rows;
}

/** Wood re-inked: gold for Golden Kiwiti, crystal for Diamond (edge stick and bench). */
export const GOLD_WOOD = { m: "#c98a12", w: "#ffe27a" };
export const DIAMOND_WOOD = { m: "#3a8fd9", w: "#bff4ff" };

/**
 * Diamond Kiwiti's crown: gold with a dark-gold rim, velvet inside, pearl-tipped points, a big
 * diamond up the middle and a band of ruby and diamonds.
 */
export const CROWN = [
  "....E....",
  ".E.VBV.E.",
  "QJQVCVQJQ",
  "QJJQCQJJQ",
  "QjJJJJJjQ",
  "QCjjajjCQ",
  ".QQQQQQQ.",
];
export const CROWN_AT = { x: 5, y: -4 };
/** The point it spins round when tossed (column, row). */
export const CROWN_PIVOT = { c: 4, r: 3 };

export const COIN = [".jj.", "jJJj", "jJjj", ".jj."];
export const COIN_EDGE = ["j", "J", "j", "j"];
export const INGOT = [".ooooo.", "oJJJJjo", "ojjjjjo", "ooooooo"];
export const GEM = [".B.", "BEC", ".K."];

/** Prism colours Diamond Kiwiti's sparkles and shine cycle through. */
export const PRISM = ["#9be7ff", "#ffb3f0", "#c8ffb0", "#fff3a0", "#c9b6ff"];

// ---- their desk lamps (same 9 x 9 footprint as the plain one)
/** Golden: a brass dome lamp with a finial, a slim stem and a stepped base. */
export const GOLD_LAMP = {
  on: ["....o....", "...oJo...", "..oJJjo..", ".oJjjjjo.", "oQQQQQQQo", "...WeW...", "....Q....", "...oJo...", ".oQJjjQo."],
  off: ["....o....", "...ojo...", "..ojjjo..", ".ojjjjjo.", "oQQQQQQQo", "....o....", "....Q....", "...ojo...", ".oQjjjQo."],
  glow: "255, 210, 90",
};
/** Diamond: a faceted crystal shade on a gem stem, with a sparkle on top. */
export const DIAMOND_LAMP = {
  on: ["....E....", "...oBo...", "..oBCBo..", ".oBCBCKo.", "oKKKKKKKo", "...WBW...", "....K....", "...oCo...", ".oKBCBKo."],
  off: ["....o....", "...oCo...", "..oCKCo..", ".oCKCKKo.", "oKKKKKKKo", "....o....", "....K....", "...oCo...", ".oKCKCKo."],
  glow: "170, 225, 255",
};
