// Kiwiti's sounds, made on the spot with WebAudio (no sound files).
//
// Two groups, each with its own volume in Settings:
// - alerts: alarms, timers, reminders (things you're meant to hear);
// - fx: tiny cosmetic noises (chirps, flaps, crunches). These are kept very
//   quiet, rate-limited, and silent while a voice conversation is on so the
//   microphone never hears them.

let ctx: AudioContext | null = null;
let alertVol = 0.7;
let fxVol = (() => {
  try {
    const v = Number(localStorage.getItem("kiwi.fxvol"));
    return Number.isFinite(v) && localStorage.getItem("kiwi.fxvol") !== null ? v : 0.35;
  } catch {
    return 0.35;
  }
})();

/** Cozy: every little sound. Minimal: only the tiny reward taps and chords. Mute: no fx (alarms still ring). */
export type SoundStyle = "cozy" | "minimal" | "mute";
export const SOUND_STYLES: [SoundStyle, string][] = [["cozy", "Cozy"], ["minimal", "Minimal"], ["mute", "Mute"]];
export function soundStyle(): SoundStyle {
  try {
    const v = localStorage.getItem("kiwi.sound");
    if (v === "minimal" || v === "mute") return v;
  } catch {}
  return "cozy";
}
/** Shared by every window (same origin storage). */
export function setSoundStyle(s: SoundStyle) {
  try {
    localStorage.setItem("kiwi.sound", s);
  } catch {}
}
let lastFx = 0;
let muted = () => false;

export function setVolumes(alerts: number, fx: number) {
  alertVol = Math.max(0, Math.min(1, alerts));
  fxVol = Math.max(0, Math.min(1, fx));
  try {
    localStorage.setItem("kiwi.fxvol", String(fxVol));
  } catch {}
}

/** Called before each fx sound; true = stay quiet (e.g. listening). */
export function setFxGate(gate: () => boolean) {
  muted = gate;
}

function audio(): AudioContext | null {
  try {
    if (!ctx || ctx.state === "closed") ctx = new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

type Tone = { f: number; to?: number; at: number; len: number; peak: number; type?: OscillatorType };

function tones(list: Tone[], vol: number) {
  const c = audio();
  if (!c || vol <= 0) return;
  const t0 = c.currentTime + 0.03;
  for (const n of list) {
    const o = c.createOscillator();
    const g = c.createGain();
    const t = t0 + n.at;
    o.type = n.type ?? "sine";
    o.frequency.setValueAtTime(n.f, t);
    if (n.to) o.frequency.exponentialRampToValueAtTime(n.to, t + n.len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(n.peak * vol, t + Math.min(0.02, n.len / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + n.len);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + n.len + 0.02);
  }
}

/** A short filtered noise burst (wing flap, crunch, tap). */
function noise(at: number, len: number, freq: number, peak: number, vol: number, q = 1) {
  const c = audio();
  if (!c || vol <= 0) return;
  const n = Math.ceil(c.sampleRate * len);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = freq;
  bp.Q.value = q;
  const g = c.createGain();
  const t = c.currentTime + 0.03 + at;
  g.gain.setValueAtTime(peak * vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(t);
}

// ---------------------------------------------------------------- alerts

/** Alarm / timer: three soft two-note rings. */
export function alarm() {
  const list: Tone[] = [];
  for (let r = 0; r < 3; r++) {
    list.push({ f: 880, at: r * 0.9, len: 0.6, peak: 0.26 });
    list.push({ f: 1318.5, at: r * 0.9 + 0.16, len: 0.6, peak: 0.26 });
  }
  tones(list, alertVol);
}

/** Water / posture nudge: one gentle rising pair. */
export function nudge() {
  tones(
    [
      { f: 660, at: 0, len: 0.35, peak: 0.16 },
      { f: 990, at: 0.14, len: 0.45, peak: 0.16 },
    ],
    alertVol,
  );
}

// ---------------------------------------------------------------- cosmetic fx

function fx(minGapMs: number, play: (v: number) => void) {
  const now = performance.now();
  if (fxVol <= 0 || muted() || soundStyle() !== "cozy" || now - lastFx < minGapMs) return;
  lastFx = now;
  play(fxVol * 0.5); // fx stay well under alerts even at full volume
}

/** A tiny two-note parrot chirp. */
export function chirp() {
  fx(600, (v) => {
    const f = 2600 + Math.random() * 600;
    tones(
      [
        { f, to: f * 1.35, at: 0, len: 0.07, peak: 0.22, type: "triangle" },
        { f: f * 1.1, to: f * 0.85, at: 0.09, len: 0.09, peak: 0.18, type: "triangle" },
      ],
      v,
    );
  });
}

/** Startled "!" squeak (poked, alarm hop). */
export function squeak() {
  fx(400, (v) => tones([{ f: 2200, to: 3400, at: 0, len: 0.09, peak: 0.22, type: "triangle" }], v));
}

/** Grumpy huff. */
export function huff() {
  fx(400, (v) => noise(0, 0.22, 500, 0.5, v, 0.8));
}

/** Soft wing flaps for a short flight. */
export function flap(beats = 3) {
  fx(900, (v) => {
    for (let i = 0; i < beats; i++) noise(i * 0.14, 0.08, 900, 0.45, v, 0.7);
  });
}

/** One crunchy apple bite. */
export function crunch() {
  fx(250, (v) => {
    noise(0, 0.05, 2400, 0.6, v, 1.5);
    noise(0.06, 0.06, 1800, 0.45, v, 1.5);
  });
}

/** A little sip / drip. */
export function sip() {
  fx(250, (v) => tones([{ f: 700, to: 1300, at: 0, len: 0.08, peak: 0.2 }], v));
}

/** Happy trill (scratched, fed, a heart). */
export function trill() {
  fx(1200, (v) => {
    const list: Tone[] = [];
    for (let i = 0; i < 4; i++) list.push({ f: 2400 + (i % 2) * 500, at: i * 0.055, len: 0.05, peak: 0.16, type: "triangle" });
    tones(list, v);
  });
}

/** Deep rumble building under the phoenix transformation (~3s). */
export function rumble() {
  fx(0, (v) => {
    tones(
      [
        { f: 55, to: 90, at: 0, len: 3.0, peak: 0.55, type: "sawtooth" },
        { f: 41, to: 62, at: 0.2, len: 2.8, peak: 0.45, type: "square" },
      ],
      v,
    );
    for (let i = 0; i < 9; i++) noise(i * 0.3, 0.35, 120, 0.7, v, 0.6);
  });
}

/** The burst: a crack, then a long low boom and a shriek. */
export function boom() {
  fx(0, (v) => {
    noise(0, 0.25, 3000, 0.9, v, 0.5);
    noise(0.02, 1.6, 90, 1, v, 0.4);
    tones(
      [
        { f: 120, to: 35, at: 0, len: 1.4, peak: 0.7 },
        { f: 1800, to: 3600, at: 0.25, len: 0.5, peak: 0.25, type: "sawtooth" },
        { f: 3400, to: 1500, at: 0.75, len: 0.7, peak: 0.2, type: "sawtooth" },
      ],
      v,
    );
  });
}

/** Apple lands on the desk. */
export function thud() {
  fx(250, (v) => tones([{ f: 180, to: 90, at: 0, len: 0.12, peak: 0.5 }], v));
}

/** Snore (very soft), while dozing. */
export function snore() {
  fx(2500, (v) => noise(0, 0.6, 300, 0.25, v, 0.6));
}

// ---------------------------------------------------------------- reward micro-sounds
// Crisp and tiny, in Cozy and Minimal; silent in Mute.

function micro(play: (v: number) => void) {
  if (soundStyle() === "mute" || fxVol <= 0) return;
  play(Math.max(fxVol, 0.2) * 0.6);
}

/** A soft ~30 ms wood tap: a task checked off. */
export function tap() {
  micro((v) => {
    noise(0, 0.03, 1900, 0.55, v, 5);
    tones([{ f: 1150, to: 900, at: 0, len: 0.035, peak: 0.12, type: "triangle" }], v);
  });
}

/** A gentle warm chord: a focus round finished. */
export function chord() {
  micro((v) =>
    tones(
      [
        { f: 261.63, at: 0, len: 1.4, peak: 0.1 },
        { f: 329.63, at: 0.05, len: 1.35, peak: 0.08 },
        { f: 392.0, at: 0.1, len: 1.3, peak: 0.08 },
        { f: 523.25, at: 0.16, len: 1.2, peak: 0.05 },
      ],
      v,
    ),
  );
}

/** A happy rising chirp: a new best streak. */
export function record() {
  micro((v) =>
    tones(
      [
        { f: 1800, to: 2400, at: 0, len: 0.07, peak: 0.16, type: "triangle" },
        { f: 2200, to: 2900, at: 0.09, len: 0.07, peak: 0.16, type: "triangle" },
        { f: 2700, to: 3600, at: 0.18, len: 0.12, peak: 0.18, type: "triangle" },
      ],
      v,
    ),
  );
}
