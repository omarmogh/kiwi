/**
 * Productivity: Pomodoro, Count up (a stopwatch) and Stats in one tool.
 * Both clocks add to the same daily focus minutes.
 */
import { call, fmt, minutes, Ring, useTick, type FocusView, type Prefs } from "./shared";

type P = { f: FocusView | null; set: (f: FocusView) => void };
export type Mode = "pomo" | "watch" | "stats";
const MODES: [Mode, string][] = [
  ["pomo", "Pomodoro"],
  ["watch", "Count up"],
  ["stats", "Stats"],
];

export function Productivity({ mode, setMode, ...p }: P & { mode: Mode; setMode: (m: Mode) => void }) {
  const pomoLive = !!p.f?.pomo && p.f.pomo.paused == null;
  const watchLive = !!p.f?.watch && p.f.watch.paused == null;
  return (
    <>
      <div className="seg">
        {MODES.map(([id, name]) => (
          <button key={id} className={mode === id ? "on" : ""} onClick={() => setMode(id)}>
            {name}
            {((id === "pomo" && pomoLive) || (id === "watch" && watchLive)) && <i />}
          </button>
        ))}
      </div>
      <div className="sp" />
      {mode === "pomo" && <Pomodoro {...p} />}
      {mode === "watch" && <Stopwatch {...p} />}
      {mode === "stats" && <Stats f={p.f} />}
    </>
  );
}

function Stats({ f }: { f: FocusView | null }) {
  if (!f) return null;
  const maxDay = Math.max(30, ...f.week.map((w) => w[1]));
  const week = f.week.reduce((a, w) => a + w[1], 0);
  return (
    <>
      <h4 style={{ marginTop: 0 }}>Today</h4>
      <div className="stats">
        <div className="stat"><b className="num">{minutes(f.today.minutes)}</b><span>focused</span></div>
        <div className="stat"><b className="num">{f.today.pomodoros}</b><span>pomodoros</span></div>
        <div className="stat"><b className="num">{f.streak}🔥</b><span>day streak</span></div>
      </div>
      <h4>This week · {minutes(week)}</h4>
      <div className="bars">
        {f.week.map(([d, m], i) => (
          <div key={i} className={i === f.week.length - 1 ? "today" : ""} title={minutes(m)}>
            <i style={{ height: `${Math.max(3, (m / maxDay) * 100)}%` }} />
            <span>{d}</span>
          </div>
        ))}
      </div>
      <p className="ref">Pomodoro focus time and count-up sessions over a minute both count here.</p>
    </>
  );
}

const PRESETS: [string, number, number][] = [
  ["Classic", 25, 5],
  ["Deep", 50, 10],
  ["Marathon", 90, 20],
];

const PHASE: Record<string, string> = { focus: "Focus", short: "Short break", long: "Long break" };

function Pomodoro({ f, set }: P) {
  const p = f?.pomo ?? null;
  useTick(250, !!p && p.paused == null);
  if (!f) return null;
  const prefs = f.prefs;
  const left = p ? (p.paused ?? p.ends - Date.now()) : prefs.focus_min * 60_000;
  const frac = p ? 1 - left / p.length : 0;
  const isBreak = p && p.phase !== "focus";

  const pomo = (action: string) => call<FocusView>("focus_pomo", { action }).then(set);
  const setPrefs = (next: Partial<Prefs>) => call<FocusView>("focus_prefs", { prefs: { ...prefs, ...next } }).then(set);

  const round = p?.round ?? 0;

  return (
    <>
      <div className="center">
        <div className="phase">
          <span className={`${!isBreak ? "on focus" : ""}`}>Focus</span>
          <span className={`${p?.phase === "short" ? "on break" : ""}`}>Short break</span>
          <span className={`${p?.phase === "long" ? "on break" : ""}`}>Long break</span>
        </div>
        <Ring frac={frac} size={196} stroke={11} cls={`${isBreak ? "break" : "focus"} ${p?.paused != null ? "paused" : ""}`}>
          <b className="num">{fmt(left)}</b>
          <span>{p ? (p.paused != null ? "Paused" : PHASE[p.phase]) : "Ready when you are"}</span>
        </Ring>
        <div className="dots" title={`Round ${round + 1} of ${prefs.rounds}`}>
          {Array.from({ length: prefs.rounds }, (_, i) => (
            <i key={i} className={i < round ? "done" : i === round && p?.phase === "focus" ? "now" : ""} />
          ))}
        </div>
        <div className="sp" />
        {!p ? (
          <button className="btn pri big" onClick={() => pomo("start")}>▶ Start focusing</button>
        ) : (
          <div className="row">
            <button className="btn round danger" title="Stop" onClick={() => pomo("stop")}>■</button>
            {p.paused != null ? (
              <button className="btn round lg pri" title="Resume" onClick={() => pomo("resume")}>▶</button>
            ) : (
              <button className="btn round lg pri" title="Pause" onClick={() => pomo("pause")}>❚❚</button>
            )}
            <button className="btn round" title={isBreak ? "Skip the break" : "Skip to the break"} onClick={() => pomo("skip")}>⏭</button>
          </div>
        )}
      </div>

      <h4>Rhythm</h4>
      <div className="chips">
        {PRESETS.map(([name, a, b]) => (
          <button key={name} className={`chip ${prefs.focus_min === a && prefs.short_min === b ? "on" : ""}`} onClick={() => setPrefs({ focus_min: a, short_min: b, long_min: b * 3 })}>
            {name} {a}/{b}
          </button>
        ))}
      </div>
      <div className="sp" />
      <Step label="Focus" value={prefs.focus_min} unit="min" min={1} max={240} on={(v) => setPrefs({ focus_min: v })} />
      <Step label="Short break" value={prefs.short_min} unit="min" min={1} max={60} on={(v) => setPrefs({ short_min: v })} />
      <Step label="Long break" value={prefs.long_min} unit="min" min={1} max={90} on={(v) => setPrefs({ long_min: v })} />
      <Step label="Rounds before a long break" value={prefs.rounds} unit="" min={1} max={12} on={(v) => setPrefs({ rounds: v })} />
      <label className="stepper">
        <span>Start the next phase by itself</span>
        <input type="checkbox" checked={prefs.auto_start} onChange={(e) => setPrefs({ auto_start: e.target.checked })} />
      </label>
      <p className="ref">Tip: type "&gt; pomodoro" in Spotlight to start one. Changes apply from the next phase.</p>
    </>
  );
}

function Step({ label, value, unit, min, max, on }: { label: string; value: number; unit: string; min: number; max: number; on: (v: number) => void }) {
  const step = value >= 30 ? 5 : 1;
  return (
    <div className="stepper">
      <span>{label}</span>
      <div className="ctl">
        <button onClick={() => on(Math.max(min, value - step))}>−</button>
        <b className="num">{value} {unit}</b>
        <button onClick={() => on(Math.min(max, value + step))}>+</button>
      </div>
    </div>
  );
}

function Stopwatch({ f, set }: P) {
  const w = f?.watch ?? null;
  const running = !!w && w.paused == null;
  useTick(37, running);
  const now = Date.now();
  const e = w ? (w.paused ?? now - w.start) : 0;
  const act = (action: string) => call<FocusView>("focus_watch", { action }).then(set);

  const laps = w?.laps ?? [];
  const splits = laps.map((l, i) => l - (i ? laps[i - 1] : 0));
  const best = splits.length > 1 ? Math.min(...splits) : -1;
  const worst = splits.length > 1 ? Math.max(...splits) : -1;
  const full = fmt(e, true);
  const dot = full.lastIndexOf(".");

  return (
    <div className="center">
      <div className="watch num">
        {full.slice(0, dot)}
        <small>{full.slice(dot)}</small>
      </div>
      <div className="row">
        {!w ? (
          <button className="btn round lg pri" title="Start" onClick={() => act("start")}>▶</button>
        ) : (
          <>
            <button className="btn round" title="Reset" onClick={() => act("reset")}>↺</button>
            {running ? (
              <button className="btn round lg pri" title="Pause" onClick={() => act("pause")}>❚❚</button>
            ) : (
              <button className="btn round lg pri" title="Resume" onClick={() => act("resume")}>▶</button>
            )}
            <button className="btn round" title="Lap" disabled={!running} onClick={() => act("lap")}>⚑</button>
          </>
        )}
      </div>
      {laps.length > 0 && (
        <div className="laps num">
          <div className="muted small"><span>Lap</span><span>Split</span><span>Total</span></div>
          {laps.map((l, i) => ({ l, i, s: splits[i] })).reverse().map(({ l, i, s }) => (
            <div key={i} className={s === best ? "best" : s === worst ? "worst" : ""}>
              <span>#{i + 1}</span>
              <span>{fmt(s, true)}</span>
              <span>{fmt(l, true)}</span>
            </div>
          ))}
        </div>
      )}
      {!w && <p className="ref">Counts up from zero. Time over a minute counts toward today's focus.</p>}
    </div>
  );
}
