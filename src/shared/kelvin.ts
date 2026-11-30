/** Colour of light at a temperature in kelvin (Tanner Helland's fit), 0-255 each. */
export function kelvinRgb(k: number): [number, number, number] {
  const t = k / 100;
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v)));
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [c(r), c(g), c(b)];
}

/** The overlay colour for a temperature: the light's missing blue/green, as a tint over the screen. */
export function nightLayers(kelvin: number, strength: number, dim: number, level = 1) {
  const [r, g, b] = kelvinRgb(kelvin);
  // A darkened version of the light colour reads as "warm" rather than "foggy".
  const warm = `rgba(${Math.round(r * 0.85)},${Math.round(g * 0.6)},${Math.round(b * 0.35)},${((strength / 100) * level).toFixed(3)})`;
  const shade = `rgba(0,0,0,${((dim / 100) * level).toFixed(3)})`;
  return { warm, shade };
}
