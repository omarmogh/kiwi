import { useEffect, useState } from "react";
import { Px } from "../shared/Px";
import { listen } from "@tauri-apps/api/event";
import { call, inTauri, type FocusView } from "./shared";

// Ambient sounds made on the spot with WebAudio: no files, no network.
// The engine lives at module level so sound keeps going on other tabs
// and while the toolbox is hidden.

const SOUNDS = [
  ["rain", "sounds", "Rain"],
  ["ocean", "wave", "Ocean"],
  ["fire", "flame", "Fireplace"],
  ["fan", "fan", "Fan"],
  ["white", "noiseW", "White noise"],
  ["pink", "noiseP", "Pink noise"],
  ["brown", "noiseB", "Brown noise"],
  ["night", "moon", "Night"],
] as const;
type Id = (typeof SOUNDS)[number][0];

type Ch = { gain: GainNode; stop: () => void };
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const playing = new Map<Id, Ch>();
const vols: Record<string, number> = load("kiwi.sounds.vol", {});
let masterVol: number = load("kiwi.sounds.master", 0.7);
let sleepAt = 0;
let sleepTimer = 0;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

function load<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : JSON.parse(v);
  } catch {
    return d;
  }
}
function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
}

const SECS = 8;
const bufCache = new Map<string, AudioBuffer>();

function noise(kind: "white" | "pink" | "brown" | "drops" | "crackle" | "chirp"): AudioBuffer {
  const hit = bufCache.get(kind);
  if (hit) return hit;
  const c = ctx!;
  const n = c.sampleRate * SECS;
  const buf = c.createBuffer(2, n, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0, env = 0, f = 0, ph = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "white") d[i] = w * 0.5;
      else if (kind === "pink") {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else if (kind === "brown") {
        last = (last + 0.02 * w) * 0.998;
        d[i] = last * 3.2;
      } else if (kind === "drops") {
        // Sparse droplets: short decaying bursts.
        if (Math.random() < 0.0009) env = 0.3 + Math.random() * 0.7;
        env *= 0.992;
        d[i] = w * env * 0.6;
      } else if (kind === "crackle") {
        if (Math.random() < 0.00012) env = 0.5 + Math.random() * 0.5;
        env *= 0.96;
        d[i] = w * env;
      } else {
        // Crickets: bursts of a ~4.5 kHz tone, pulsed.
        if (Math.random() < 0.00005 && env < 0.01) { env = 1; f = 4300 + Math.random() * 500; }
        const t = (i % 2200) / 2200;
        env *= 0.99993;
        ph += (2 * Math.PI * f) / c.sampleRate;
        d[i] = env > 0.02 ? Math.sin(ph) * (t < 0.45 ? Math.sin(t / 0.45 * Math.PI) : 0) * 0.25 * env : 0;
      }
    }
    // Fade the seam so the loop doesn't click.
    const fade = Math.floor(c.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const g = i / fade;
      d[n - 1 - i] = d[n - 1 - i] * g + d[i] * (1 - g);
    }
  }
  bufCache.set(kind, buf);
  return buf;
}

function src(kind: Parameters<typeof noise>[0], out: AudioNode, ...chain: AudioNode[]) {
  const s = ctx!.createBufferSource();
  s.buffer = noise(kind);
  s.loop = true;
  s.loopStart = Math.random() * 2;
  let n: AudioNode = s;
  for (const c of chain) {
    n.connect(c);
    n = c;
  }
  n.connect(out);
  s.start(0, Math.random() * SECS);
  return s;
}

const filt = (type: BiquadFilterType, freq: number, q = 0.7, gain = 0) => {
  const f = ctx!.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  f.gain.value = gain;
  return f;
};
const amp = (v: number) => {
  const g = ctx!.createGain();
  g.gain.value = v;
  return g;
};
/** A slow wobble on a gain: base ± depth at rate Hz. */
function lfo(target: AudioParam, rate: number, depth: number) {
  const o = ctx!.createOscillator();
  o.frequency.value = rate;
  const g = amp(depth);
  o.connect(g).connect(target);
  o.start();
  return o;
}

function build(id: Id, out: GainNode): () => void {
  const nodes: (AudioScheduledSourceNode)[] = [];
  switch (id) {
    case "white": nodes.push(src("white", out, filt("lowpass", 9000), amp(0.5))); break;
    case "pink": nodes.push(src("pink", out, amp(0.9))); break;
    case "brown": nodes.push(src("brown", out, amp(0.9))); break;
    case "rain": {
      nodes.push(src("pink", out, filt("highpass", 500), filt("lowpass", 6500), amp(0.9)));
      nodes.push(src("drops", out, filt("bandpass", 2800, 0.8), amp(0.9)));
      nodes.push(src("brown", out, filt("lowpass", 200), amp(0.35)));
      break;
    }
    case "ocean": {
      const swell = amp(0.5);
      nodes.push(src("brown", swell, filt("lowpass", 900)));
      nodes.push(src("pink", swell, filt("bandpass", 1200, 0.5), amp(0.25)));
      nodes.push(lfo(swell.gain, 0.085, 0.42));
      swell.connect(out);
      break;
    }
    case "fan": {
      nodes.push(src("brown", out, filt("lowpass", 700), filt("peaking", 120, 1, 6), amp(0.9)));
      nodes.push(src("pink", out, filt("lowpass", 2000), amp(0.15)));
      break;
    }
    case "fire": {
      const roar = amp(0.6);
      nodes.push(src("brown", roar, filt("lowpass", 500)));
      nodes.push(lfo(roar.gain, 0.3, 0.12));
      roar.connect(out);
      nodes.push(src("crackle", out, filt("highpass", 1200), amp(0.9)));
      nodes.push(src("crackle", out, filt("bandpass", 600, 1.2), amp(0.6)));
      break;
    }
    case "night": {
      nodes.push(src("chirp", out, amp(0.6)));
      nodes.push(src("brown", out, filt("lowpass", 350), amp(0.25)));
      break;
    }
  }
  return () => nodes.forEach((n) => { try { n.stop(); } catch {} });
}

// ---- Tone: one low-pass filter after the mix. "Adaptive" moves it for you:
// darker and full during a focus sprint, brighter and softer on a break,
// and warmer late at night. It only changes on a phase change or every few
// minutes, so it costs nothing.
let toneNode: BiquadFilterNode | null = null;
let duck: GainNode | null = null;
let tone: number = load("kiwi.sounds.tone", 1); // 0 dark .. 1 bright
let adaptive: boolean = load("kiwi.sounds.adaptive", false);
let phase: string | null = null;
let adaptOff: (() => void) | null = null;
let adaptTimer = 0;
const hz = (t: number) => 600 * Math.pow(20000 / 600, t); // 600 Hz .. 20 kHz

function retune() {
  if (!ctx || !toneNode || !duck) return;
  let t = tone, g = 1;
  if (adaptive) {
    const h = new Date().getHours();
    t = phase === "focus" ? 0.42 : phase === "short" || phase === "long" ? 0.85 : 0.6;
    g = phase === "short" || phase === "long" ? 0.6 : 1;
    if (h >= 22 || h < 6) t = Math.min(t, 0.35);
  }
  toneNode.frequency.setTargetAtTime(hz(t), ctx.currentTime, 2.5);
  duck.gain.setTargetAtTime(g, ctx.currentTime, 2.5);
}

function setAdaptive(on: boolean) {
  adaptive = on;
  save("kiwi.sounds.adaptive", on);
  adaptOff?.();
  adaptOff = null;
  clearInterval(adaptTimer);
  if (on && inTauri) {
    call<FocusView>("focus_state").then((f) => ((phase = f.pomo && f.pomo.paused == null ? f.pomo.phase : null), retune())).catch(() => {});
    let stop = false;
    let un: (() => void) | undefined;
    listen<FocusView>("kiwi://focus", (e) => {
      const p = e.payload.pomo && e.payload.pomo.paused == null ? e.payload.pomo.phase : null;
      if (p !== phase) ((phase = p), retune());
    }).then((u) => (stop ? u() : (un = u)));
    adaptOff = () => ((stop = true), un?.());
    adaptTimer = window.setInterval(retune, 5 * 60_000);
  }
  retune();
  notify();
}

function setTone(v: number) {
  tone = v;
  save("kiwi.sounds.tone", v);
  retune();
  notify();
}

function ensure() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = masterVol;
    toneNode = ctx.createBiquadFilter();
    toneNode.type = "lowpass";
    toneNode.Q.value = 0.5;
    duck = ctx.createGain();
    master.connect(toneNode).connect(duck).connect(ctx.destination);
    if (adaptive) setAdaptive(true);
    else retune();
  }
  if (ctx.state === "suspended") ctx.resume();
}

function toggle(id: Id) {
  ensure();
  const c = ctx!;
  const ch = playing.get(id);
  if (ch) {
    ch.gain.gain.setTargetAtTime(0, c.currentTime, 0.25);
    setTimeout(ch.stop, 1500);
    playing.delete(id);
  } else {
    const gain = c.createGain();
    gain.gain.value = 0;
    gain.connect(master!);
    gain.gain.setTargetAtTime(vols[id] ?? 0.6, c.currentTime, 0.4);
    playing.set(id, { gain, stop: build(id, gain) });
  }
  if (playing.size === 0) setSleep(0);
  notify();
}

function setVol(id: Id, v: number) {
  vols[id] = v;
  save("kiwi.sounds.vol", vols);
  const ch = playing.get(id);
  if (ch && ctx) ch.gain.gain.setTargetAtTime(v, ctx.currentTime, 0.05);
  notify();
}

function setMaster(v: number) {
  masterVol = v;
  save("kiwi.sounds.master", v);
  if (master && ctx) master.gain.setTargetAtTime(v, ctx.currentTime, 0.05);
  notify();
}

export function stopAll() {
  [...playing.keys()].forEach(toggle);
}

function setSleep(min: number) {
  clearTimeout(sleepTimer);
  sleepAt = min ? Date.now() + min * 60_000 : 0;
  if (min) {
    sleepTimer = window.setTimeout(() => {
      // Fade everything out over 20 s, then stop.
      if (master && ctx) master.gain.setTargetAtTime(0, ctx.currentTime, 6);
      setTimeout(() => {
        stopAll();
        if (master && ctx) master.gain.setTargetAtTime(masterVol, ctx.currentTime, 0.1);
        sleepAt = 0;
        notify();
      }, 20_000);
    }, min * 60_000);
  }
  notify();
}

const MIXES: [string, string, Partial<Record<Id, number>>][] = [
  ["Cozy study", "flame", { rain: 0.55, fire: 0.5 }],
  ["Beach", "wave", { ocean: 0.75, brown: 0.15 }],
  ["Deep focus", "noiseB", { brown: 0.7 }],
  ["Sleep", "moon", { rain: 0.4, night: 0.35, fan: 0.3 }],
];

type Saved = { name: string; m: Partial<Record<Id, number>>; tone: number };
let saved: Saved[] = load("kiwi.sounds.saved", []);

function saveMix(name: string) {
  const m: Partial<Record<Id, number>> = {};
  for (const id of playing.keys()) m[id] = vols[id] ?? 0.6;
  saved = [...saved.filter((x) => x.name !== name), { name, m, tone }].slice(-8);
  save("kiwi.sounds.saved", saved);
  notify();
}

function dropMix(name: string) {
  saved = saved.filter((x) => x.name !== name);
  save("kiwi.sounds.saved", saved);
  notify();
}

function mix(m: Partial<Record<Id, number>>) {
  stopAll();
  for (const [id, v] of Object.entries(m) as [Id, number][]) {
    vols[id] = v;
    toggle(id);
  }
  save("kiwi.sounds.vol", vols);
}

export function Sounds() {
  const [, set] = useState(0);
  useEffect(() => {
    const f = () => set((n) => n + 1);
    subs.add(f);
    const t = setInterval(f, 15_000);
    return () => {
      subs.delete(f);
      clearInterval(t);
    };
  }, []);
  const left = sleepAt ? Math.max(0, Math.ceil((sleepAt - Date.now()) / 60_000)) : 0;
  const [naming, setNaming] = useState<string | null>(null);

  return (
    <>
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>Ambient sounds</h3>
        {playing.size > 0 && <button className="btn ghost" onClick={stopAll}>■ Stop all</button>}
      </div>
      <div className="sp" />
      <div className="chips">
        {MIXES.map(([n, ic, m]) => <button key={n} className="chip px-chip" onClick={() => mix(m)}><Px id={ic} size={16} />{n}</button>)}
        {saved.map((x) => (
          <span key={x.name} className="chip px-chip mine">
            <button onClick={() => { mix(x.m); if (!adaptive) setTone(x.tone); }}><Px id="star" size={16} />{x.name}</button>
            <button className="x" title="Delete this mix" onClick={() => dropMix(x.name)}>×</button>
          </span>
        ))}
        {playing.size > 0 && naming == null && <button className="chip" onClick={() => setNaming("")}>＋ Save this mix</button>}
        {naming != null && (
          <span className="chip">
            <input autoFocus value={naming} placeholder="Name it" maxLength={24} style={{ width: 110 }} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && naming.trim()) { saveMix(naming.trim()); setNaming(null); } if (e.key === "Escape") setNaming(null); }} />
          </span>
        )}
      </div>
      <div className="sp" />
      <div className="snd">
        {SOUNDS.map(([id, icon, name]) => {
          const on = playing.has(id);
          return (
            <div key={id} className={`sound ${on ? "on" : ""}`}>
              <div className="top" onClick={() => toggle(id)}>
                <Px id={icon} size={26} />
                <b>{name}</b>
                <span className="wave"><i /><i /><i /></span>
              </div>
              <input type="range" min={0} max={1} step={0.01} value={vols[id] ?? 0.6} onChange={(e) => setVol(id, +e.target.value)} aria-label={`${name} volume`} />
            </div>
          );
        })}
      </div>
      <h4>Master volume</h4>
      <input type="range" min={0} max={1} step={0.01} style={{ width: "100%" }} value={masterVol} onChange={(e) => setMaster(+e.target.value)} />
      <h4>Tone</h4>
      <label className="row toggle">
        <span className="grow small">Adaptive: darker and steady while you focus, lighter and quieter on breaks, warmer late at night.</span>
        <input type="checkbox" checked={adaptive} onChange={(e) => setAdaptive(e.target.checked)} />
      </label>
      {!adaptive && (
        <div className="row">
          <span className="small muted">Dark</span>
          <input className="grow" type="range" min={0} max={1} step={0.01} value={tone} onChange={(e) => setTone(+e.target.value)} aria-label="Tone" />
          <span className="small muted">Bright</span>
        </div>
      )}
      <h4>Sleep timer {left > 0 && <span className="badge">{left} min left</span>}</h4>
      <div className="chips">
        {[15, 30, 45, 60, 90].map((m) => <button key={m} className="chip" disabled={!playing.size} onClick={() => setSleep(m)}>{m} min</button>)}
        {sleepAt > 0 && <button className="chip" onClick={() => setSleep(0)}>Off</button>}
      </div>
      <p className="ref">Made live on your PC: nothing streams, nothing downloads. Keeps playing when the toolbox is closed.</p>
    </>
  );
}
