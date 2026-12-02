/** Desk and system: per-app volume and output, mic check, shortcut sheets, lecture audio clarifier. */
import { useEffect, useMemo, useRef, useState } from "react";
import { call } from "../shared";
import { baseOf, clamp, dirOf, Picker, readBytes, Seg, stemOf, useStatus, writeTo } from "./util";

// ================================================================ 28. Volume mixer and output switcher

type Session = { pid: number; name: string; volume: number; muted: boolean; active: boolean };
type Device = { id: string; name: string; default: boolean };
type Mix = { sessions: Session[]; devices: Device[]; master: number };
const MASTER = 4294967295;

export function Mixer() {
  const [mix, setMix] = useState<Mix | null>(null);
  const [err, setErr] = useState("");
  const busy = useRef(0);
  const load = () =>
    call<Mix>("kit_mixer").then((m) => {
      if (Date.now() - busy.current > 1500) setMix(m); // don't fight a slider being dragged
      setErr("");
    }, (e) => setErr(String(e)));
  useEffect(() => {
    load();
    const t = setInterval(() => !document.hidden && load(), 2000);
    return () => clearInterval(t);
  }, []);
  const vol = (pid: number, volume: number, muted: boolean) => {
    busy.current = Date.now();
    setMix((m) => m && (pid === MASTER ? { ...m, master: volume } : { ...m, sessions: m.sessions.map((s) => (s.pid === pid ? { ...s, volume, muted } : s)) }));
    call("kit_volume", { pid, volume, muted }).catch((e) => setErr(String(e)));
  };
  if (!mix) return <p className="small muted">{err || "Listening for apps…"}</p>;
  const pct = (v: number) => `${Math.round(v * 100)}`;
  return (
    <>
      <h3>Output</h3>
      <select style={{ width: "100%" }} value={mix.devices.find((d) => d.default)?.id ?? ""} onChange={(e) => call("kit_output", { id: e.target.value }).then(load, (x) => setErr(String(x)))}>
        {mix.devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      <div className="row li">
        <b style={{ width: 110 }}>Everything</b>
        <input className="grow" type="range" min={0} max={1} step={0.01} value={mix.master} onChange={(e) => vol(MASTER, +e.target.value, false)} />
        <span className="small" style={{ width: 30 }}>{pct(mix.master)}</span>
      </div>
      <h3>Apps</h3>
      {mix.sessions.length === 0 && <p className="small muted">No app is making sound right now.</p>}
      {mix.sessions.map((s) => (
        <div key={s.pid} className="row li" style={{ opacity: s.active ? 1 : 0.6 }}>
          <span style={{ width: 110, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.name}>{s.name}</span>
          <input className="grow" type="range" min={0} max={1} step={0.01} value={s.volume} onChange={(e) => vol(s.pid, +e.target.value, false)} />
          <span className="small" style={{ width: 30 }}>{pct(s.volume)}</span>
          <button className={`btn ghost ${s.muted ? "danger" : ""}`} onClick={() => vol(s.pid, s.volume, !s.muted)}>{s.muted ? "Unmute" : "Mute"}</button>
        </div>
      ))}
      {err && <p className="small" style={{ color: "var(--tomato)" }}>{err}</p>}
      <p className="small muted">Changes are the same as Windows' own volume mixer. Faded rows are apps that are open but quiet.</p>
    </>
  );
}

// ================================================================ 29. Mic check

export function MicCheck() {
  const [devs, setDevs] = useState<MediaDeviceInfo[]>([]);
  const [dev, setDev] = useState("");
  const [on, setOn] = useState(false);
  const [lvl, setLvl] = useState({ now: -90, peak: -90, floor: -90, clip: false });
  const [rec, setRec] = useState<"idle" | "rec" | "done">("idle");
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const stream = useRef<MediaStream | null>(null);
  useEffect(() => {
    if (!on) return;
    let dead = false, raf = 0;
    const ctx = new AudioContext();
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: dev ? { exact: dev } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (dead) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        setDevs((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput"));
        const an = ctx.createAnalyser();
        an.fftSize = 2048;
        ctx.createMediaStreamSource(s).connect(an);
        const buf = new Float32Array(an.fftSize);
        let peak = -90, floor = 0, quiet: number[] = [], clipAt = 0;
        const tick = () => {
          an.getFloatTimeDomainData(buf);
          let sum = 0, mx = 0;
          for (const v of buf) (sum += v * v), (mx = Math.max(mx, Math.abs(v)));
          const db = 20 * Math.log10(Math.sqrt(sum / buf.length) || 1e-5);
          peak = Math.max(db, peak - 0.4);
          quiet.push(db);
          if (quiet.length > 180) quiet = quiet.slice(-180);
          floor = [...quiet].sort((a, b) => a - b)[Math.floor(quiet.length * 0.1)];
          if (mx > 0.98) clipAt = Date.now();
          setLvl({ now: db, peak, floor, clip: Date.now() - clipAt < 1500 });
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch (e) {
        setErr(`Couldn't open the microphone: ${(e as Error).message}. Check Windows Settings › Privacy › Microphone.`);
        setOn(false);
      }
    })();
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
      ctx.close();
    };
  }, [on, dev]);
  const record = () => {
    if (!stream.current) return;
    const r = new MediaRecorder(stream.current);
    const parts: Blob[] = [];
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = () => {
      if (url) URL.revokeObjectURL(url);
      setUrl(URL.createObjectURL(new Blob(parts, { type: r.mimeType })));
      setRec("done");
    };
    r.start();
    setRec("rec");
    setTimeout(() => r.state === "recording" && r.stop(), 6000);
  };
  const bar = (db: number) => `${clamp(((db + 60) / 60) * 100, 0, 100)}%`;
  const verdict = !on ? "" : lvl.clip ? "Too loud: it's clipping. Turn the input down or move back." : lvl.peak < -40 ? "Very quiet. Speak up, move closer, or raise the input level." : lvl.floor > -45 ? "Noisy background: fans, traffic or hum are getting in." : lvl.peak > -30 ? "Sounds good." : "Speak normally to test.";
  return (
    <>
      <div className="row">
        <select className="grow" value={dev} onChange={(e) => setDev(e.target.value)}>
          <option value="">Default microphone</option>
          {devs.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Microphone"}</option>)}
        </select>
        <button className={`btn ${on ? "" : "pri"}`} onClick={() => { setErr(""); setOn(!on); }}>{on ? "Stop" : "Start"}</button>
      </div>
      {err && <p className="small" style={{ color: "var(--tomato)" }}>{err}</p>}
      {on && (
        <>
          <div className="sp" />
          <div className="kit-meter" style={{ position: "relative" }}>
            <i style={{ width: bar(lvl.now) }} />
            <b style={{ position: "absolute", top: 0, bottom: 0, width: 2, background: "var(--ink)", left: bar(lvl.peak) }} />
          </div>
          <p className="small muted">Level {Math.round(lvl.now)} dB · peak {Math.round(lvl.peak)} dB · background {Math.round(lvl.floor)} dB</p>
          <p><b>{verdict}</b></p>
          <div className="row">
            <button className="btn" disabled={rec === "rec"} onClick={record}>{rec === "rec" ? "Recording 6 s…" : "Record a 6 s test"}</button>
            {url && rec === "done" && <audio src={url} controls style={{ height: 32 }} />}
          </div>
        </>
      )}
      <p className="small muted">Raw sound, with Windows' noise and echo cleanup turned off, so you hear what others really get. Nothing is saved.</p>
    </>
  );
}

// ================================================================ 30. Shortcut cheat-sheet

const SHEETS: Record<string, [string, string][]> = {
  Windows: [["Win+V", "Clipboard history"], ["Win+Shift+S", "Snip part of the screen"], ["Win+.", "Emoji and symbols"], ["Win+D", "Show the desktop"], ["Win+E", "File Explorer"], ["Win+L", "Lock"], ["Win+←/→", "Snap window to a side"], ["Win+↑", "Maximise"], ["Win+Tab", "All windows and desktops"], ["Win+Ctrl+D", "New virtual desktop"], ["Win+Ctrl+←/→", "Switch desktop"], ["Alt+Tab", "Switch app"], ["Win+1…9", "Open taskbar app 1…9"], ["Win+I", "Settings"], ["Win+X", "Power menu"], ["Ctrl+Shift+Esc", "Task Manager"], ["Win+H", "Dictation"], ["Win+Alt+R", "Record the game/app (Game Bar)"], ["Win+PrtScn", "Screenshot to Pictures"], ["F2", "Rename file"], ["Alt+Enter", "File properties"], ["Ctrl+Shift+N", "New folder"]],
  Browser: [["Ctrl+T", "New tab"], ["Ctrl+Shift+T", "Reopen closed tab"], ["Ctrl+W", "Close tab"], ["Ctrl+Tab", "Next tab"], ["Ctrl+1…8", "Go to tab"], ["Ctrl+9", "Last tab"], ["Ctrl+L", "Address bar"], ["Ctrl+F", "Find on page"], ["Ctrl+D", "Bookmark"], ["Ctrl+H", "History"], ["Ctrl+J", "Downloads"], ["Ctrl+Shift+N", "Private window (Chrome)"], ["Ctrl+Shift+P", "Private window (Firefox/Edge InPrivate)"], ["Ctrl+±/0", "Zoom / reset"], ["Space / Shift+Space", "Page down / up"], ["Alt+←/→", "Back / forward"], ["Ctrl+Shift+Del", "Clear browsing data"], ["F11", "Full screen"]],
  Word: [["Ctrl+B / I / U", "Bold / italic / underline"], ["Ctrl+Shift+>/<", "Bigger / smaller text"], ["Ctrl+E / L / R / J", "Centre / left / right / justify"], ["Ctrl+Shift+C / V", "Copy / paste formatting"], ["Ctrl+Space", "Clear character formatting"], ["Ctrl+Enter", "Page break"], ["Ctrl+K", "Link"], ["Ctrl+Alt+M", "Comment"], ["Ctrl+Shift+E", "Track changes"], ["F7", "Spelling"], ["Shift+F3", "Change case"], ["Ctrl+=", "Subscript"], ["Ctrl+Shift+=", "Superscript"], ["Alt+=", "Equation"], ["Ctrl+Alt+1/2/3", "Heading 1/2/3"], ["Ctrl+H", "Find and replace"]],
  PowerPoint: [["F5", "Present from start"], ["Shift+F5", "Present from this slide"], ["B / W", "Black / white screen"], ["Number+Enter", "Jump to slide"], ["Ctrl+L", "Laser pointer"], ["Ctrl+P", "Pen"], ["E", "Erase ink"], ["Ctrl+D", "Duplicate"], ["Ctrl+G / Ctrl+Shift+G", "Group / ungroup"], ["Shift+drag", "Keep straight / in proportion"], ["Alt+F5", "Presenter view"], ["Ctrl+M", "New slide"]],
  Excel: [["Ctrl+Arrow", "Jump to the edge of data"], ["Ctrl+Shift+Arrow", "Select to the edge"], ["Ctrl+Space / Shift+Space", "Select column / row"], ["Ctrl+; / Ctrl+Shift+;", "Today / now"], ["F4", "Lock reference ($A$1)"], ["Alt+=", "AutoSum"], ["Ctrl+T", "Make a table"], ["Ctrl+Shift+L", "Filters"], ["Ctrl+1", "Format cells"], ["Ctrl+D / R", "Fill down / right"], ["Ctrl+E", "Flash fill"], ["F2", "Edit cell"], ["Alt+Enter", "New line in a cell"], ["Ctrl+`", "Show formulas"], ["Ctrl+PgUp/PgDn", "Previous / next sheet"]],
  "VS Code": [["Ctrl+P", "Go to file"], ["Ctrl+Shift+P", "Command palette"], ["Ctrl+`", "Terminal"], ["Ctrl+B", "Sidebar"], ["Ctrl+D", "Select next match"], ["Alt+Click", "Add cursor"], ["Ctrl+Alt+↑/↓", "Cursor above / below"], ["Alt+↑/↓", "Move line"], ["Shift+Alt+↑/↓", "Copy line"], ["Ctrl+/", "Comment"], ["F12", "Go to definition"], ["F2", "Rename symbol"], ["Ctrl+Shift+F", "Search everywhere"], ["Shift+Alt+F", "Format document"], ["Ctrl+\\", "Split editor"]],
  Text: [["Ctrl+←/→", "Jump a word"], ["Ctrl+Backspace", "Delete a word"], ["Shift+Home/End", "Select to line start/end"], ["Ctrl+Home/End", "Top / bottom"], ["Ctrl+Z / Y", "Undo / redo"], ["Ctrl+Shift+V", "Paste as plain text (most apps)"], ["Ctrl+A", "Select all"], ["Double / triple click", "Select word / paragraph"]],
};

export function Shortcuts() {
  const [q, setQ] = useState("");
  const [sheet, setSheet] = useState("Windows");
  const ql = q.toLowerCase();
  const rows = useMemo(() => (ql ? Object.entries(SHEETS).flatMap(([s, r]) => r.filter(([k, d]) => (k + " " + d).toLowerCase().includes(ql)).map((x) => [...x, s])) : SHEETS[sheet].map((x) => [...x, ""])), [ql, sheet]);
  return (
    <>
      <input style={{ width: "100%" }} placeholder="Search every sheet (snip, bold, tab…)" value={q} onChange={(e) => setQ(e.target.value)} />
      {!q && <div className="chips" style={{ marginTop: 6 }}>{Object.keys(SHEETS).map((s) => <button key={s} className={`chip ${s === sheet ? "on" : ""}`} onClick={() => setSheet(s)}>{s}</button>)}</div>}
      <table className="kit-table" style={{ marginTop: 6 }}>
        <tbody>
          {rows.map(([k, d, s], i) => (
            <tr key={i}>
              <td style={{ whiteSpace: "nowrap" }}><kbd style={{ font: "600 11px ui-monospace, monospace", border: "1px solid var(--line)", borderBottomWidth: 2, borderRadius: 4, padding: "1px 5px" }}>{k}</kbd></td>
              <td>{d}</td>
              {s && <td className="muted small">{s}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="small muted">Nothing found.</p>}
    </>
  );
}

// ================================================================ 39. Lecture audio clarifier

function wav16(data: Float32Array, rate: number) {
  const out = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(out);
  const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, "RIFF");
  v.setUint32(4, 36 + data.length * 2, true);
  s(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, "data");
  v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) v.setInt16(44 + i * 2, clamp(data[i], -1, 1) * 32767, true);
  return new Uint8Array(out);
}

export function Clarifier() {
  const [rate, setRate] = useState<"16000" | "24000">("16000");
  const [gate, setGate] = useState(true);
  const [boost, setBoost] = useState(4);
  const [out, setOut] = useState("");
  const st = useStatus();
  const go = (path: string) =>
    st.run(async () => {
      setOut("");
      const R = +rate;
      st.setMsg("Reading…");
      const bytes = await readBytes(path);
      st.setMsg("Decoding (a long lecture takes a minute)…");
      const dec = await new OfflineAudioContext(1, 1, R).decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      const len = dec.length;
      if (len / R > 4 * 3600) throw new Error("longer than 4 hours; split it first");
      st.setMsg(`Cleaning ${Math.round(len / R / 60)} minutes of audio…`);
      const ctx = new OfflineAudioContext(1, len, R);
      const src = ctx.createBufferSource();
      src.buffer = dec;
      // Rumble and hum out, voice presence up, hiss down, then even out the volume.
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 90;
      hp.Q.value = 0.7;
      const hum = ctx.createBiquadFilter();
      hum.type = "notch";
      hum.frequency.value = 50;
      const hum2 = ctx.createBiquadFilter();
      hum2.type = "notch";
      hum2.frequency.value = 60;
      const mud = ctx.createBiquadFilter();
      mud.type = "peaking";
      mud.frequency.value = 300;
      mud.gain.value = -2;
      mud.Q.value = 1;
      const pres = ctx.createBiquadFilter();
      pres.type = "peaking";
      pres.frequency.value = 2800;
      pres.gain.value = boost;
      pres.Q.value = 0.9;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = Math.min(7600, R / 2 - 200);
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -30;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.2;
      src.connect(hp).connect(hum).connect(hum2).connect(mud).connect(pres).connect(lp).connect(comp).connect(ctx.destination);
      src.start();
      const buf = await ctx.startRendering();
      const d = buf.getChannelData(0);
      if (gate) {
        // Soft gate: quiet 20 ms blocks below the room's noise level get turned down.
        const B = Math.round(R * 0.02), n = Math.floor(d.length / B);
        const lv = new Float32Array(n);
        for (let b = 0; b < n; b++) {
          let s = 0;
          for (let i = b * B; i < (b + 1) * B; i++) s += d[i] * d[i];
          lv[b] = Math.sqrt(s / B);
        }
        const sorted = Float32Array.from(lv).sort();
        const noise = sorted[Math.floor(n * 0.15)] || 0;
        const th = noise * 2.2;
        let g = 1;
        for (let b = 0; b < n; b++) {
          const want = lv[b] > th || (b + 1 < n && lv[b + 1] > th) || (b + 2 < n && lv[b + 2] > th) ? 1 : 0.25;
          for (let i = b * B; i < (b + 1) * B; i++) {
            g += (want - g) * (want > g ? 0.01 : 0.0008);
            d[i] *= g;
          }
        }
      }
      let peak = 0;
      for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
      const k = peak > 0 ? 0.89 / peak : 1; // about -1 dB
      for (let i = 0; i < d.length; i++) d[i] *= k;
      st.setMsg("Saving…");
      const p = await writeTo(dirOf(path), `${stemOf(path)}-clear.wav`, wav16(d, R));
      setOut(p);
      return `Saved ${baseOf(p)} beside the original.`;
    });
  return (
    <>
      <p className="small muted">Makes a quiet, boomy or hissy lecture recording easier to follow: cuts rumble and hum, lifts voices, evens the volume and turns down the room between sentences. All on this laptop.</p>
      <div className="row wrap">
        <Seg value={rate} set={setRate} opts={[["16000", "Voice (smaller file)"], ["24000", "Clearer (bigger)"]]} />
        <label className="small"><input type="checkbox" checked={gate} onChange={(e) => setGate(e.target.checked)} /> quiet the gaps</label>
        <label className="small">Voice lift <input type="range" min={0} max={8} value={boost} onChange={(e) => setBoost(+e.target.value)} /> {boost} dB</label>
      </div>
      <Picker label="Pick a recording" kind="file" exts={["mp3", "m4a", "wav", "ogg", "opus", "webm", "aac", "flac", "mp4"]} hint="MP3, M4A, WAV, OGG, WebM, FLAC; up to 4 hours" onPick={(p) => go(p[0])} />
      {st.view}
      {out && <button className="btn" onClick={() => call("kit_reveal", { path: out })}>Show in folder</button>}
    </>
  );
}
