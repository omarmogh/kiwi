// A live little stage for each look on the Support page: Kiwiti on his perch
// with everything that look brings (shimmer, glow, sparkles, the gold or
// crystal perch, the crown, the orbiting diamond), so you can see it before
// you have it.

import { CROWN, CROWN_AT, GEM, PRISM, diamondPerch, goldPerch } from "./regal";
import { bird, paint, perch, restPose } from "./sprite";
import { skinPalette, SKINS, type SkinId } from "./skins";

export const STAGE = { w: 40, h: 46 };
const BX = 8;
const BY = 9;
const SURFACE = STAGE.h - 16;
const PERCH_X = BX + 2;

type Glint = { x: number; y: number; age: number; hue: number };
const SIZE = [0, 1, 2, 2, 1, 0];

/** One stage per canvas; call `frame(t)` each animation frame. */
export function stage(g: CanvasRenderingContext2D, id: SkinId) {
  const pal = skinPalette(id);
  const rows = bird(restPose());
  const gold = id === "golden";
  const dia = id === "diamond";
  const shimmer = !!SKINS[id]?.shimmer;
  const glints: Glint[] = [];

  const rgba = (hex: string, a: number) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };

  const gem = (t: number, front: boolean) => {
    const a = t / 900;
    if (Math.sin(a) > 0 !== front) return;
    const x = Math.round(BX + 12 + Math.cos(a) * 15 - 1);
    const y = Math.round(BY + 13 + Math.sin(a) * 3 - 1);
    paint(g, GEM, x, y, false, pal);
  };

  return (t: number) => {
    g.clearRect(0, 0, STAGE.w, STAGE.h);
    // Glow behind him.
    if (gold || dia) {
      const c = dia ? PRISM[Math.floor(t / 700) % PRISM.length] : "#ffd34a";
      const r = g.createRadialGradient(BX + 12, BY + 12, 2, BX + 12, BY + 12, 19);
      r.addColorStop(0, rgba(c, 0.55 + 0.15 * Math.sin(t / 400)));
      r.addColorStop(1, rgba(c, 0));
      g.fillStyle = r;
      g.fillRect(0, 0, STAGE.w, STAGE.h);
    }
    if (dia) gem(t, false);
    // His perch.
    if (gold || dia) paint(g, (dia ? diamondPerch : goldPerch)(16), PERCH_X - 1, SURFACE - 2, false, pal);
    else paint(g, perch(16), PERCH_X, SURFACE, false, pal);
    paint(g, rows, BX, BY, false, pal);
    if (dia) paint(g, CROWN, BX + CROWN_AT.x, BY + CROWN_AT.y, false, pal);
    // A bright band sweeping across him.
    if (shimmer) {
      const span = 60;
      const at = ((t / 28) % (span + 40)) - 20;
      for (let r = 0; r < rows.length; r++)
        for (let c = 0; c < rows[r].length; c++) {
          if (rows[r][c] === ".") continue;
          const d = Math.abs(c + r * 0.6 - at);
          if (d > 3.5) continue;
          g.fillStyle = dia ? rgba(PRISM[(c + r) % PRISM.length], 0.75 - d * 0.18) : `rgba(255,255,255,${0.6 - d * 0.15})`;
          g.fillRect(BX + c, BY + r, 1, 1);
        }
    }
    if (dia) gem(t, true);
    // Sparkles popping up around him.
    if ((gold || dia) && Math.random() < (dia ? 0.16 : 0.1))
      glints.push({ x: BX - 4 + Math.random() * 32, y: BY - 6 + Math.random() * 30, age: 0, hue: Math.floor(Math.random() * PRISM.length) });
    for (let i = glints.length - 1; i >= 0; i--) {
      const s = glints[i];
      const n = SIZE[Math.floor(s.age)] ?? 0;
      s.age += 0.25;
      if (s.age >= SIZE.length) {
        glints.splice(i, 1);
        continue;
      }
      g.fillStyle = dia ? PRISM[s.hue] : "#fff3b0";
      const x = Math.round(s.x);
      const y = Math.round(s.y);
      g.fillRect(x, y, 1, 1);
      for (let k = 1; k <= n; k++) {
        g.fillRect(x - k, y, 1, 1);
        g.fillRect(x + k, y, 1, 1);
        g.fillRect(x, y - k, 1, 1);
        g.fillRect(x, y + k, 1, 1);
      }
    }
  };
}
