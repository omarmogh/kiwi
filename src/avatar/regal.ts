// The supporter looks' extras: Golden Kiwi's ebony cane, Diamond Kiwi's crown
// and scepter, and the little things they show off with (coins, gold bars,
// falling diamonds, the diamond that circles him). Palette letters: j/J gold,
// k ebony, B/C/K diamond, E white, a ruby, V amethyst, o outline.

/** Ebony cane with a gold knob and tip, held upright at his front wing. */
export const CANE = [".J.", "JjJ", ".j.", ".k.", ".k.", ".k.", ".k.", ".k.", ".j.", ".k.", ".k.", ".k.", ".k.", ".k.", ".J."];
/** Gold sceptre topped with a diamond. */
export const SCEPTER = [
  "..E..",
  ".BEB.",
  "BBECK",
  ".CCK.",
  "..K..",
  ".JjJ.",
  "..j..",
  "..J..",
  "..j..",
  "..j..",
  "..J..",
  "..j..",
  "..j..",
  "..j..",
  ".JjJ.",
];
/** Where the held stick goes (art faces right), and the column of its shaft. */
export const STICK_AT = { cane: { x: 19, y: 7, col: 1 }, scepter: { x: 18, y: 6, col: 2 } };

/** A small crown with a ruby, sapphires and an amethyst. */
export const CROWN = ["J..J..J", "jJ.j.Jj", "jjjjjjj", "jBjajBj", "jjjVjjj"];
export const CROWN_AT = { x: 6, y: -3 };

export const COIN = [".jj.", "jJJj", "jJjj", ".jj."];
export const COIN_EDGE = ["j", "J", "j", "j"];
export const INGOT = [".ooooo.", "oJJJJjo", "ojjjjjo", "ooooooo"];
export const GEM = [".B.", "BEC", ".K."];

/** Prism colours Diamond Kiwi's sparkles and shine cycle through. */
export const PRISM = ["#9be7ff", "#ffb3f0", "#c8ffb0", "#fff3a0", "#c9b6ff"];
