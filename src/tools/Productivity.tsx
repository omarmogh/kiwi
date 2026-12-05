/**
 * Productivity: Pomodoro, Count up (a stopwatch) and Stats in one tool.
 * Both clocks add to the same daily focus minutes.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { call, fmt, inTauri, minutes, Ring, useTick, type FocusView, type Prefs } from "./shared";
import { Px } from "../shared/Px";
import { emitTo } from "@tauri-apps/api/event";
import { paint } from "../avatar/sprite";
import { supporterTier } from "../avatar/skins";
import { deadPalette, flowerOf, FLOWERS, flowerPalette, flowerRows, GARDEN_LOG, LAST_STAGE, readFlower, readGarden } from "../avatar/garden";

type P = { f: FocusView | null; set: (f: FocusView) => void };
export type Mode = "pomo" | "watch" | "garden" | "stats";
const MODES: [Mode, string][] = [
  ["pomo", "Pomodoro"],
  ["watch", "Count up"],
  ["garden", "Garden"],
  ["stats", "Stats"],
];
/** Count up blooms after this long; a Pomodoro blooms when its focus block ends. */
const WATCH_BLOOM = 25 * 60000;
const STAGES = ["Seed", "Sprout", "Leaves", "Bud", "Opening", "In bloom"];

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
      {(mode === "pomo" || mode === "watch") && <SeedChip f={p.f} go={() => setMode("garden")} />}
      {mode === "garden" && <GardenTab f={p.f} />}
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
        <div className="stat"><b className="num">{f.streak}<Px id="flame" size={18} /></b><span>day streak</span></div>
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
      <Heatmap />
    </>
  );
}

const RANGES = [["7 days", 7], ["28 days", 28], ["3 months", 91], ["All time", 0]] as const;

/** Every flower Kiwiti grew with you, bloomed or withered (like a forest of focus). */
function Garden({ f }: { f: FocusView | null }) {
  const [range, setRange] = useState(7);
  const [log, setLog] = useState(readGarden);
  useEffect(() => setLog(readGarden()), [f]);
  useEffect(() => {
    const on = (e: StorageEvent) => e.key === GARDEN_LOG && setLog(readGarden());
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const from = range ? Date.now() - range * 86_400_000 : 0;
  const shown = log.filter((g) => g.t >= from);
  const grown = shown.filter((g) => !g.dead).length;
  const lost = shown.length - grown;
  const total = shown.reduce((a, g) => a + g.min, 0);
  const when = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <>
      <h4>Your garden</h4>
      <div className="seg">
        {RANGES.map(([name, d]) => (
          <button key={d} className={range === d ? "on" : ""} onClick={() => setRange(d)}>
            {name}
          </button>
        ))}
      </div>
      <div className="garden">
        {shown.length === 0 && <p>Nothing here yet. Every timer you finish plants a flower here.</p>}
        {shown.map((g) => (
          <span key={g.t} title={g.dead ? `Withered after ${minutes(g.min)} · ${when(g.t)}` : `${flowerOf(g.flower).name} · ${minutes(g.min)} focused · ${when(g.t)}`}>
            <FlowerArt id={g.flower} dead={g.dead} pot={false} />
          </span>
        ))}
      </div>
      <p className="garden-sum">
        Focused for <b>{minutes(total)}</b> and planted <b>{grown}</b> {grown === 1 ? "flower" : "flowers"}
        {lost > 0 && <> · {lost} withered</>}
      </p>
    </>
  );
}

type Heat = { focus: number[]; cards: number[] };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const hour = (h: number) => (h % 12 || 12) + (h < 12 ? "am" : "pm");

/** GitHub-style grid: when in the week you actually finish focus and cards. */
function Heatmap() {
  const [heat, setHeat] = useState<Heat | null>(null);
  const [kind, setKind] = useState<"focus" | "cards">("focus");
  useEffect(() => {
    if (inTauri) call<Heat>("focus_heat").then(setHeat).catch(() => {});
  }, []);
  if (!heat) return null;
  const v = (kind === "focus" ? heat.focus : heat.cards).concat(Array(168).fill(0)).slice(0, 168);
  const max = Math.max(...v);
  // Peak: the best 2-hour window across all days.
  const byHour = Array.from({ length: 24 }, (_, h) => DAYS.reduce((a, _, d) => a + v[d * 24 + h], 0));
  let best = 0;
  for (let h = 1; h < 24; h++) if (byHour[h] + byHour[(h + 1) % 24] > byHour[best] + byHour[(best + 1) % 24]) best = h;
  const byDay = DAYS.map((_, d) => v.slice(d * 24, d * 24 + 24).reduce((a, b) => a + b, 0));
  const bestDay = byDay.indexOf(Math.max(...byDay));
  const unit = kind === "focus" ? (n: number) => minutes(n) : (n: number) => `${n} card${n === 1 ? "" : "s"}`;
  return (
    <>
      <h4 className="heat-h">
        Peak hours
        <span className="seg">
          <button className={kind === "focus" ? "on" : ""} onClick={() => setKind("focus")}>Focus</button>
          <button className={kind === "cards" ? "on" : ""} onClick={() => setKind("cards")}>Cards</button>
        </span>
      </h4>
      <div className="heat">
        <span />
        {Array.from({ length: 24 }, (_, h) => <span key={h} className="hl">{h % 6 === 0 ? hour(h) : ""}</span>)}
        {DAYS.map((d, di) => (
          <Fragment key={d}>
            <span className="dl">{d[0]}</span>
            {Array.from({ length: 24 }, (_, h) => {
              const n = v[di * 24 + h];
              const lvl = !n || !max ? 0 : Math.min(4, Math.ceil((n / max) * 4));
              return <i key={`${d}${h}`} className={`l${lvl}`} title={`${d} ${hour(h)}: ${unit(n)}`} />;
            })}
          </Fragment>
        ))}
      </div>
      <p className="ref">
        {max
          ? <>You get the most done around <b>{hour(best)}–{hour((best + 2) % 24)}</b>, and <b>{DAYS[bestDay]}</b> is your strongest day.</>
          : kind === "focus" ? "Finish a few focus sprints and your peak hours show up here." : "Review some flashcards and your peak hours show up here."}
      </p>
    </>
  );
}

const PRESETS: [string, number, number][] = [
  ["Classic", 25, 5],
  ["Deep", 50, 10],
  ["Marathon", 90, 20],
];

const PHASE: Record<string, string> = { focus: "Focus", short: "Short break", long: "Long break" };

// Sprint goals and how each one went, kept on this computer only.
type Rating = "done" | "some" | "lost";
type Sprint = { t: number; label: string; min: number; r: Rating; out?: [number, number] };
/** An output target for a sprint: answer N cards or read N pages. */
type Target = { kind: "" | "cards" | "pages"; n: number };
const TARGET = "kiwi.focus.target";
const UNIT = { cards: "cards", pages: "pages" } as const;
const LOG = "kiwi.focus.log";
const RECENT = "kiwi.focus.goals";
function loadJson<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : (JSON.parse(v) as T);
  } catch {
    return d;
  }
}
function saveJson(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
}

function Pomodoro({ f, set }: P) {
  const p = f?.pomo ?? null;
  useTick(250, !!p && p.paused == null);
  const [goal, setGoal] = useState("");
  const [target, setTargetState] = useState<Target>(() => loadJson<Target>(TARGET, { kind: "", n: 20 }));
  const setTarget = (t: Target) => (setTargetState(t), saveJson(TARGET, t));
  const out = f?.out ?? [0, 0];
  const got = target.kind === "cards" ? out[0] : target.kind === "pages" ? out[1] : 0;
  const recent = loadJson<string[]>(RECENT, []);
  const start = () => {
    const g = goal.trim();
    if (g) saveJson(RECENT, [g, ...recent.filter((r) => r !== g)].slice(0, 4));
    pomo("start", g);
    setGoal("");
  };

  // A focus block just ended: ask how it went (once per block).
  const prev = useRef(p?.phase);
  const [ask, setAsk] = useState<{ label: string; min: number; out: [number, number] } | null>(null);
  const lastOut = useRef(out);
  if (p?.phase === "focus") lastOut.current = out;
  useEffect(() => {
    if (prev.current === "focus" && (p?.phase === "short" || p?.phase === "long")) setAsk({ label: p.label, min: f?.prefs.focus_min ?? 25, out: lastOut.current });
    prev.current = p?.phase;
  }, [p?.phase]);
  const rate = (r: Rating) => {
    if (ask) saveJson(LOG, [...loadJson<Sprint[]>(LOG, []), { t: Date.now(), label: ask.label, min: ask.min, r, out: ask.out }].slice(-300));
    setAsk(null);
  };
  const week = loadJson<Sprint[]>(LOG, []).filter((x) => x.t > Date.now() - 7 * 86_400_000);
  const good = week.filter((x) => x.r === "done").length;
  if (!f) return null;
  const prefs = f.prefs;
  const left = p ? (p.paused ?? p.ends - Date.now()) : prefs.focus_min * 60_000;
  const frac = p ? 1 - left / p.length : 0;
  const isBreak = p && p.phase !== "focus";

  const pomo = (action: string, label?: string) => call<FocusView>("focus_pomo", { action, label }).then(set);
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
        {p?.label && <div className="intent" title="This sprint's goal"><Px id="target" size={16} /><span>{p.label}</span></div>}
        {p && target.kind && (
          <div className="output" title="Counted for you: cards answered in Cards, new pages read in Kiwiti Reader">
            <span className="prog"><i style={{ width: `${Math.min(100, (got / Math.max(1, target.n)) * 100)}%` }} /></span>
            <b>{got} / {target.n} {UNIT[target.kind]}</b>
          </div>
        )}
        <div className="dots" title={`Round ${round + 1} of ${prefs.rounds}`}>
          {Array.from({ length: prefs.rounds }, (_, i) => (
            <i key={i} className={i < round ? "done" : i === round && p?.phase === "focus" ? "now" : ""} />
          ))}
        </div>
        <div className="sp" />
        {!p ? (
          <div className="goal">
            <input placeholder="What's this sprint for? (optional)" value={goal} maxLength={80} onChange={(e) => setGoal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start()} />
            {recent.length > 0 && !goal && (
              <div className="chips">{recent.map((r) => <button key={r} className="chip" onClick={() => setGoal(r)}>{r}</button>)}</div>
            )}
            <div className="row target" title="Kiwiti counts it for you while you focus">
              <span className="small muted">Aim for</span>
              <span className="seg mini">
                <button className={!target.kind ? "on" : ""} onClick={() => setTarget({ ...target, kind: "" })}>No target</button>
                <button className={target.kind === "cards" ? "on" : ""} onClick={() => setTarget({ ...target, kind: "cards" })}>Cards</button>
                <button className={target.kind === "pages" ? "on" : ""} onClick={() => setTarget({ ...target, kind: "pages" })}>Pages</button>
              </span>
              {target.kind && <input type="number" min={1} max={999} value={target.n} style={{ width: 64 }} onChange={(e) => setTarget({ ...target, n: Math.max(1, Math.min(999, +e.target.value || 1)) })} />}
            </div>
            <button className="btn pri big" onClick={start}>▶ Start focusing</button>
          </div>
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


      {ask && (
        <div className="reflect">
          <b>Sprint done{ask.label ? `: ${ask.label}` : ""}. How did it go?</b>
          {(ask.out[0] > 0 || ask.out[1] > 0) && (
            <span className="small">
              You answered {ask.out[0]} card{ask.out[0] === 1 ? "" : "s"} and read {ask.out[1]} new page{ask.out[1] === 1 ? "" : "s"}
              {target.kind && ` (target ${target.n} ${UNIT[target.kind]}${(target.kind === "cards" ? ask.out[0] : ask.out[1]) >= target.n ? ", hit!" : ""})`}.
            </span>
          )}
          <div className="row">
            <button className="btn" onClick={() => rate("done")}><Px id="sparkle" size={16} /> Got it done</button>
            <button className="btn" onClick={() => rate("some")}><Px id="leaf" size={16} /> Some progress</button>
            <button className="btn" onClick={() => rate("lost")}><Px id="fan" size={16} /> Distracted</button>
          </div>
          <button className="btn ghost small" onClick={() => setAsk(null)}>Skip</button>
        </div>
      )}
      {week.length > 0 && (
        <p className="ref" style={{ textAlign: "center" }}>
          This week: {week.length} rated sprint{week.length === 1 ? "" : "s"}, {good} got done ({Math.round((good / week.length) * 100)}%)
          {(() => {
            const c = week.reduce((n, x) => n + (x.out?.[0] ?? 0), 0), pg = week.reduce((n, x) => n + (x.out?.[1] ?? 0), 0);
            return c || pg ? `, with ${c} cards and ${pg} pages done in sprints.` : ".";
          })()}
        </p>
      )}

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

/** How far the flower is (0..1) and how it blooms, or null while no focus timer runs. */
function growing(f: FocusView | null): { p: number; pomo: boolean; live: boolean } | null {
  const now = Date.now();
  if (f?.pomo) {
    if (f.pomo.phase !== "focus") return null;
    const left = f.pomo.paused ?? f.pomo.ends - now;
    return { p: Math.min(1, Math.max(0, 1 - left / Math.max(1, f.pomo.length))), pomo: true, live: f.pomo.paused == null };
  }
  if (f?.watch) return { p: Math.min(1, (f.watch.paused ?? now - f.watch.start) / WATCH_BLOOM), pomo: false, live: f.watch.paused == null };
  return null;
}

/** What the last finished timer grew, if it was in the last few minutes. */
function lastGrown(f: FocusView | null) {
  const log = readGarden();
  const g = log[log.length - 1];
  return g && !growing(f) && Date.now() - g.t < 10 * 60000 ? g : null;
}

/** The one line the timers show about the garden: what's planted, how far, and a way in. */
function SeedChip({ f, go }: { f: FocusView | null; go: () => void }) {
  const now = growing(f);
  useTick(1000, !!now?.live);
  const [, bump] = useState(0);
  useEffect(() => {
    const on = (e: StorageEvent) => (e.key === GARDEN_LOG || e.key === "kiwi.flower") && bump((n) => n + 1);
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const flower = flowerOf(readFlower());
  const last = lastGrown(f);
  const text = now
    ? now.p >= 1
      ? `Your ${flower.name.toLowerCase()} bloomed`
      : `Growing a ${flower.name.toLowerCase()} · ${Math.floor(now.p * 100)}%`
    : last
      ? last.dead
        ? `Your ${flowerOf(last.flower).name.toLowerCase()} withered`
        : `Your ${flowerOf(last.flower).name.toLowerCase()} bloomed`
      : `Start and Kiwiti plants a ${flower.name.toLowerCase()}`;
  return (
    <button className={`seedchip ${last?.dead && !now ? "dead" : ""}`} onClick={go} title="Open the garden">
      <FlowerArt id={last && !now ? last.flower : flower.id} dead={!now && !!last?.dead} stage={now ? stageOf(now.p) : last ? undefined : 0} pot={false} />
      <span>{text}</span>
      {now && now.p < 1 && <i style={{ width: `${now.p * 100}%` }} />}
      <b>Garden ›</b>
    </button>
  );
}

const stageOf = (p: number) => [0.1, 0.3, 0.55, 0.8, 0.97].filter((t) => p >= t).length;

/** The garden: the pot growing now, which flower to grow next, and everything grown so far. */
function GardenTab({ f }: { f: FocusView | null }) {
  const now = growing(f);
  useTick(1000, !!now?.live);
  const flower = flowerOf(readFlower());
  const last = lastGrown(f);
  const stage = now ? stageOf(now.p) : 0;
  return (
    <>
      <div className={`potcard ${!now && last?.dead ? "dead" : ""}`}>
        <div className="pot">
          {now ? <FlowerArt id={flower.id} stage={stage} /> : last ? <FlowerArt id={last.flower} dead={last.dead} /> : <FlowerArt id={flower.id} stage={-1} />}
        </div>
        <div className="potinfo">
          {now ? (
            <>
              <b>{now.p >= 1 ? `Your ${flower.name.toLowerCase()} bloomed` : `${flower.name} · ${STAGES[stage]}`}</b>
              <div className="grow"><i style={{ width: `${now.p * 100}%` }} /></div>
              <span>
                {now.p >= 1
                  ? "It's in your garden. Keep going if you like."
                  : now.pomo
                    ? "Blooms when this focus block ends. Stop early and it withers."
                    : `Blooms at 25 min (${Math.ceil(((1 - now.p) * WATCH_BLOOM) / 60000)} to go). Stop before that and it withers.`}
              </span>
            </>
          ) : last ? (
            <>
              <b>{last.dead ? `Your ${flowerOf(last.flower).name.toLowerCase()} withered` : `Your ${flowerOf(last.flower).name.toLowerCase()} bloomed`}</b>
              <span>{last.dead ? `The timer stopped after ${minutes(last.min)}. Kiwiti kept it in the garden. Try again?` : `${minutes(last.min)} of focus, now in your garden below.`}</span>
            </>
          ) : (
            <>
              <b>An empty pot</b>
              <span>Start a Pomodoro or Count up and Kiwiti plants your {flower.name.toLowerCase()} beside him. Finish to see it bloom. Stop early and it withers.</span>
            </>
          )}
        </div>
      </div>
      <FlowerPick />
      <Garden f={f} />
    </>
  );
}

/** Which flower Kiwiti grows beside him while a focus timer runs. */
function FlowerPick() {
  const [pick, setPick] = useState(readFlower);
  const choose = (id: string) => {
    setPick(id);
    try {
      localStorage.setItem("kiwi.flower", id);
    } catch {}
    if (inTauri) void emitTo("main", "kiwi://flower", id).catch(() => {});
  };
  return (
    <>
      <h4>Next to plant</h4>
      <div className="flowers">
        {FLOWERS.filter((f) => supporterTier() >= (f.need ?? 0)).map((f) => (
          <button key={f.id} className={pick === f.id ? "on" : ""} onClick={() => choose(f.id)} title={`Grow a ${f.name.toLowerCase()}`}>
            <FlowerArt id={f.id} />
            <span>{f.name}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function FlowerArt({ id, dead = false, pot = true, stage }: { id: string; dead?: boolean; pot?: boolean; stage?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const rows = flowerRows(id, stage ?? (dead ? 4 : LAST_STAGE), pot, dead);
  const h = pot ? 32 : rows.length;
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, 13, h);
    paint(g, rows, 0, h - rows.length, false, dead ? deadPalette(id) : flowerPalette(id));
  }, [id, dead, pot, stage]);
  return <canvas ref={ref} width={13} height={h} style={pot ? undefined : { width: 39, height: h * 3 }} />;
}
