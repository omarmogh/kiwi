/**
 * Kiwiti's colours. Every drawing of him (desk, chubby, buff, phone, tray,
 * Settings) is palette letters, so a skin only re-inks the body letters and
 * every pose and animation follows for free. Props keep their own colours.
 *
 * To add a colour: add an id to `SkinId` and an entry to `SKINS` with the
 * body letters below. Anything left out keeps the green default.
 *
 * Supporter skins (`need`: the supporter tier that unlocks them, see
 * src-tauri/src/supporter.rs) shimmer: a light sweeps over him now and then.
 */
import { PALETTE, useInk } from "./sprite";

/** The letters that are Kiwiti himself (see PALETTE in sprite.ts). */
export type BodyLetter = "o" | "G" | "H" | "S" | "D" | "Y" | "N" | "T" | "U";

export type SkinId = "green" | "blue" | "lutino" | "albino" | "turquoise" | "grey" | "violet" | "silver" | "golden" | "diamond";

export type Skin = {
  id: SkinId;
  name: string;
  ink: Partial<Record<BodyLetter, string>>;
  /** Supporter tier that unlocks it (2 = $10+, 3 = $50+, 4 = $100+). */
  need?: number;
  shimmer?: boolean;
};

export const SKINS: Record<SkinId, Skin> = {
  green: { id: "green", name: "Green", ink: {} },
  blue: {
    id: "blue",
    name: "Blue",
    ink: { o: "#14304a", G: "#5fb8e8", H: "#a9e0ff", S: "#3d8fcf", D: "#2a62a0", Y: "#a3d8f5", N: "#8fc9e8", T: "#3d8fcf", U: "#2a4f9e" },
  },
  lutino: {
    id: "lutino",
    name: "Lutino",
    ink: { o: "#5a4410", G: "#ffe14a", H: "#fff3a3", S: "#f5c518", D: "#c99a0a", Y: "#fff0a0", N: "#ffe98a", T: "#f2c94c", U: "#e8b923" },
  },
  albino: {
    id: "albino",
    name: "Albino",
    ink: { o: "#5a5a60", G: "#f4f4f0", H: "#ffffff", S: "#dcdcd6", D: "#b8b8b0", Y: "#fafaf5", N: "#e8e8e2", T: "#e2e2dc", U: "#cfcfc8" },
  },
  turquoise: {
    id: "turquoise",
    name: "Turquoise",
    ink: { o: "#0f3a34", G: "#3fd0b8", H: "#9af0de", S: "#22a893", D: "#16786a", Y: "#8fe6d4", N: "#6fd6e0", T: "#2fb5a0", U: "#2a7fb0" },
  },
  grey: {
    id: "grey",
    name: "Grey",
    ink: { o: "#24292e", G: "#9aa3ab", H: "#c9d0d6", S: "#7b858e", D: "#58616a", Y: "#b8c0c6", N: "#a6b2bc", T: "#808a94", U: "#4f5a66" },
  },
  violet: {
    id: "violet",
    name: "Violet",
    ink: { o: "#2a1d4a", G: "#9b7fd9", H: "#c9b6f2", S: "#7a5cc2", D: "#5a3f99", Y: "#bba8ea", N: "#a98be0", T: "#7f62c8", U: "#4e3a99" },
  },
  silver: {
    id: "silver",
    name: "Silver",
    need: 2,
    shimmer: true,
    ink: { o: "#2b3038", G: "#c9d1da", H: "#f4f8fc", S: "#a7b2be", D: "#7d8996", Y: "#e3e9ef", N: "#d5dde5", T: "#b1bcc7", U: "#6f7c8a" },
  },
  golden: {
    id: "golden",
    name: "Golden",
    need: 3,
    shimmer: true,
    ink: { o: "#4a3206", G: "#f2c230", H: "#fff0a0", S: "#d9a21a", D: "#a8760c", Y: "#ffe27a", N: "#ffd84a", T: "#e0ab1f", U: "#b8860b" },
  },
  diamond: {
    id: "diamond",
    name: "Diamond",
    need: 4,
    shimmer: true,
    ink: { o: "#13304f", G: "#9fe4ff", H: "#f4fdff", S: "#5fc2f0", D: "#2f8fd0", Y: "#d6f6ff", N: "#c9b8ff", T: "#6fc0f2", U: "#8a6ff0" },
  },
};

export const isSkin = (id: unknown): id is SkinId => typeof id === "string" && Object.prototype.hasOwnProperty.call(SKINS, id);

const cache = new Map<SkinId, Record<string, string>>();

/** The full palette for a skin (built once, then reused every frame). */
export function skinPalette(id: SkinId): Record<string, string> {
  let pal = cache.get(id);
  if (!pal) {
    pal = Object.freeze({ ...PALETTE, ...SKINS[id].ink }) as Record<string, string>;
    cache.set(id, pal);
  }
  return pal;
}

const KEY = "kiwi.skin";
/** The supporter tier (0 none, 1 flower, 2 silver, 3 golden, 4 diamond), mirrored from Rust for every window. */
export const SUPPORTER_KEY = "kiwi.supporter";

export function supporterTier(): number {
  try {
    return Number(localStorage.getItem(SUPPORTER_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** The chosen skin: `?skin=` (browser demo), else the saved one, else green. */
export function savedSkin(): SkinId {
  try {
    const q = new URLSearchParams(location.search).get("skin");
    if (isSkin(q)) return q;
    const s = localStorage.getItem(KEY);
    if (isSkin(s) && supporterTier() >= (SKINS[s].need ?? 0)) return s;
  } catch {}
  return "green";
}

/** Picks a skin for every Kiwiti window (they share localStorage). */
export function chooseSkin(id: SkinId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {}
  useInk(skinPalette(id));
}

/**
 * Call once per window that draws Kiwiti. Applies the saved skin now and
 * whenever another window picks one; `redraw` repaints after a change.
 */
export function wearSkin(redraw?: () => void) {
  useInk(skinPalette(savedSkin()));
  addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== SUPPORTER_KEY) return;
    useInk(skinPalette(savedSkin()));
    redraw?.();
  });
}
