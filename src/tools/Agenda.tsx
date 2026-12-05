import { earned, tasksOnFire } from "../shared/reward";
import { useEffect, useState } from "react";
import { call, fmt, uid, useStore, useTick, type Item } from "./shared";
import { examDays, examLeft, examOver, examStart, examWhen, upcoming, type Exam } from "../shared/exams";
import { Px } from "../shared/Px";
import { plan } from "./planner";

const X = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
);

// ---------------------------------------------------------------- timers

const PRESETS = [1, 3, 5, 10, 15, 25, 45, 60];

export function Timers({ items }: { items: Item[] }) {
  const timers = items.filter((i) => i.kind === "timer").sort((a, b) => (a.due ?? 0) - (b.due ?? 0));
  useTick(250, timers.some((t) => t.paused == null));
  const [h, setH] = useState(0);
  const [m, setM] = useState(10);
  const [s, setS] = useState(0);
  const [label, setLabel] = useState("");

  const start = (secs: number) => {
    if (secs > 0) call("agenda_start_timer", { secs, label: label.trim() || null });
    setLabel("");
  };
  const act = (id: number, action: string, secs?: number) => call("agenda_timer", { id, action, secs });

  return (
    <>
      <h3>Quick start</h3>
      <div className="chips">
        {PRESETS.map((p) => (
          <button key={p} className="chip" onClick={() => start(p * 60)}>{p < 60 ? `${p} min` : "1 hour"}</button>
        ))}
      </div>

      <h4>Custom</h4>
      <div className="row">
        <NumIn v={h} set={setH} max={23} unit="h" />
        <NumIn v={m} set={setM} max={59} unit="m" />
        <NumIn v={s} set={setS} max={59} unit="s" />
        <input className="grow" placeholder="Label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start(h * 3600 + m * 60 + s)} />
        <button className="btn pri" disabled={h * 3600 + m * 60 + s === 0} onClick={() => start(h * 3600 + m * 60 + s)}>Start</button>
      </div>

      <h4>Running</h4>
      {timers.length === 0 ? (
        <div className="empty"><Px id="timer" size={32} /><b>No timers</b>Pick one above or set your own.</div>
      ) : (
        <div className="list">
          {timers.map((t) => {
            const left = t.paused ?? (t.due ?? 0) - Date.now();
            const len = t.length ?? Math.max(left, 1);
            return (
              <div className="li" key={t.id} style={{ display: "block" }}>
                <div className="row">
                  <div className="grow">
                    <div className="t">{t.text}</div>
                    <div className="due">{t.paused != null ? "Paused" : `Rings at ${new Date(t.due ?? 0).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}</div>
                  </div>
                  <b className="num" style={{ fontSize: 20 }}>{fmt(left)}</b>
                </div>
                <div className="prog"><i style={{ width: `${(1 - left / len) * 100}%` }} /></div>
                <div className="row" style={{ marginTop: 7, gap: 5 }}>
                  <button className="btn" onClick={() => act(t.id, t.paused != null ? "resume" : "pause")}>{t.paused != null ? "▶ Resume" : "❚❚ Pause"}</button>
                  <button className="btn ghost" onClick={() => act(t.id, "add", -60)}>−1m</button>
                  <button className="btn ghost" onClick={() => act(t.id, "add", 60)}>+1m</button>
                  <button className="btn ghost" onClick={() => act(t.id, "add", 300)}>+5m</button>
                  <button className="btn ghost" title="Restart" onClick={() => act(t.id, "restart")}>↺</button>
                  <span className="grow" />
                  <button className="x" title="Cancel" onClick={() => call("agenda_remove", { id: t.id })}><X /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function NumIn({ v, set, max, unit }: { v: number; set: (n: number) => void; max: number; unit: string }) {
  return (
    <label className="row" style={{ gap: 3 }}>
      <input className="num" style={{ width: 46, textAlign: "center" }} type="number" min={0} max={max} value={v}
        onChange={(e) => set(Math.max(0, Math.min(max, Math.floor(+e.target.value || 0))))} />
      <span className="muted">{unit}</span>
    </label>
  );
}

// ---------------------------------------------------------------- tasks

function when(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86_400_000);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ${time}`;
}

export function Tasks({ items }: { items: Item[] }) {
  const [text, setText] = useState("");
  const [due, setDue] = useState("");
  const [remind, setRemind] = useState(false);
  const [err, setErr] = useState("");
  const tasks = items.filter((i) => i.kind === "task");
  const reminders = items.filter((i) => i.kind === "reminder").sort((a, b) => (a.due ?? 0) - (b.due ?? 0));
  const open = tasks.filter((t) => !t.done).sort((a, b) => (a.due ?? 9e15) - (b.due ?? 9e15) || a.created - b.created);
  const done = tasks.filter((t) => t.done);
  const now = Date.now();
  // Looking at a long list: Kiwiti sits in the fire, calm as anything.
  useEffect(() => tasksOnFire(open.length, "view"), []); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    setErr("");
    try {
      await call("agenda_add", { kind: remind ? "reminder" : "task", text, when: due.trim() || null });
      if (!remind && open.length + 1 === 3) tasksOnFire(3, "add");
      setText("");
      setDue("");
    } catch (e) {
      setErr(String(e));
    }
  };

  return (
    <>
      <div className="row">
        <input className="grow" placeholder={remind ? "Remind me to…" : "Add a task…"} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} autoFocus />
        <button className="btn pri" onClick={add}>Add</button>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <input className="grow" placeholder={remind ? "When? e.g. in 20 min, tomorrow at 9" : "Due (optional): friday 5pm"} value={due} onChange={(e) => setDue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <label className="row small" style={{ gap: 5 }}>
          <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} /> Reminder
        </label>
      </div>
      {err && <p className="small" style={{ color: "var(--err)", margin: "6px 0 0" }}>{err}</p>}

      <h4>To do {open.length > 0 && `· ${open.length}`}</h4>
      {open.length === 0 ? (
        <div className="empty"><Px id="sparkle" size={32} /><b>All clear</b>Nothing on your list.</div>
      ) : (
        <div className="list">{open.map((t) => <Row key={t.id} t={t} now={now} />)}</div>
      )}

      {reminders.length > 0 && (
        <>
          <h4>Reminders</h4>
          <div className="list">
            {reminders.map((r) => (
              <div className="li" key={r.id}>
                <Px id="bell" size={18} />
                <div className="grow"><div className="t">{r.text}</div><div className="due">{r.due ? when(r.due) : ""}</div></div>
                <button className="x" title="Delete" onClick={() => call("agenda_remove", { id: r.id })}><X /></button>
              </div>
            ))}
          </div>
        </>
      )}

      {done.length > 0 && (
        <>
          <div className="row" style={{ marginTop: 16 }}>
            <h4 className="grow" style={{ margin: 0 }}>Done · {done.length}</h4>
            <button className="btn ghost small" onClick={() => done.forEach((d) => call("agenda_remove", { id: d.id }))}>Clear</button>
          </div>
          <div className="list" style={{ marginTop: 6 }}>{done.map((t) => <Row key={t.id} t={t} now={now} />)}</div>
        </>
      )}
    </>
  );
}

function Row({ t, now }: { t: Item; now: number }) {
  return (
    <div className={`li ${t.done ? "done" : ""}`}>
      <input type="checkbox" checked={t.done} onChange={(e) => { if (e.target.checked) earned("task"); call("agenda_done", { id: t.id, done: e.target.checked }); }} />
      <div className="grow">
        <div className="t">{t.text}</div>
        {t.due && <div className={`due ${!t.done && t.due < now ? "late" : ""}`}>{when(t.due)}</div>}
      </div>
      <button className="x" title="Delete" onClick={() => call("agenda_remove", { id: t.id })}><X /></button>
    </div>
  );
}

// ---------------------------------------------------------------- exam countdowns

type CalEvent = { id: string; date: string; time?: string; text: string; plan?: string };

export function Countdown() {
  const [exams, setExams] = useStore<Exam[]>("countdowns", []);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const now = Date.now();
  const list = [...exams].sort((a, b) => examStart(a) - examStart(b));
  // The first one that hasn't started yet; once it starts, the next takes over.
  const next = upcoming(exams, now)[0];
  const close = next && examStart(next) - now < 86_400_000;
  useTick(close ? 5_000 : 60_000);
  const add = () => {
    if (!name.trim() || !date) return;
    setExams((x) => [...x, { id: uid(), name: name.trim(), date, ...(time ? { time } : {}) }]);
    setName("");
    setDate("");
    setTime("");
  };

  let hero = null;
  if (next) {
    const left = examLeft(next, now);
    const ms = Math.max(0, examStart(next) - now);
    const d = next.time ? Math.floor(ms / 86_400_000) : examDays(next, now);
    const hours = next.time ? Math.floor(ms / 3_600_000) : d * 24;
    const weeks = Math.floor(d / 7);
    const pomos = Math.round((d * 4 * 60) / 30);
    hero = (
      <div className="hero">
        <div className="d num">{left.today && !next.time ? <Px id="target" size={56} className="mid" /> : left.big}</div>
        <div className="u">{left.today && !next.time ? "it's today, you've got this" : left.unit}</div>
        <div className="n">{next.name}{next.time ? ` · ${next.time}` : ""}</div>
        {d > 0 && (
          <div className="hm">
            <div><b className="num">{weeks}</b><span>weeks</span></div>
            <div><b className="num">{hours}</b><span>hours</span></div>
            <div><b className="num">{pomos}</b><span>pomodoros at 4 h/day</span></div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {hero ?? <div className="empty"><Px id="countdown" size={36} /><b>{exams.length ? "Nothing coming up" : "Nothing due yet"}</b>Add a deadline and Kiwiti counts down with you.</div>}
      {next && !examLeft(next, now).today && <StudyPlan exam={next} save={(topics) => setExams((x) => x.map((e) => (e.id === next.id ? { ...e, topics } : e)))} />}
      <h4>Add</h4>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <input className="grow" placeholder="e.g. Lab report" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="time" value={time} title="Start time (optional): counts down in hours and minutes on the day" onChange={(e) => setTime(e.target.value)} />
        <button className="btn pri" onClick={add}>Add</button>
      </div>
      {list.length > 0 && (
        <>
          <h4>All</h4>
          <div className="list">
            {list.map((e) => {
              const over = examOver(e) <= now;
              const left = examLeft(e, now);
              return (
                <div className={`li ${over ? "done" : ""}`} key={e.id}>
                  <div className="grow">
                    <div className="t">{e.name}</div>
                    <div className="due">{examWhen(e)}</div>
                  </div>
                  <span className={`badge ${over ? "zero" : ""}`}>{over ? "done" : left.short}</span>
                  <button className="x" title="Delete" onClick={() => setExams((x) => x.filter((y) => y.id !== e.id))}><X /></button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

/** Topics in, a spaced study schedule out, written to the Calendar. */
function StudyPlan({ exam, save }: { exam: Exam; save: (topics: string) => void }) {
  const [events, setEvents, ready] = useStore<CalEvent[]>("events", []);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(exam.topics ?? "");
  const topics = text.split(/\r?\n|;/).map((t) => t.trim()).filter(Boolean);
  const items = plan(topics, exam.date);
  const mine = events.filter((e) => e.plan === exam.id);
  const perDay = items.reduce<Record<string, number>>((m, i) => ((m[i.date] = (m[i.date] ?? 0) + 1), m), {});
  const busiest = Math.max(0, ...Object.values(perDay));
  const write = () => {
    save(text);
    setEvents((ev) => [
      ...ev.filter((e) => e.plan !== exam.id),
      ...items.map((i) => ({ id: uid(), date: i.date, text: `${i.kind === "learn" ? "Learn" : "Review"}: ${i.text}`, plan: exam.id })),
    ]);
    setOpen(false);
  };
  const clear = () => setEvents((ev) => ev.filter((e) => e.plan !== exam.id));
  if (!ready) return null;
  return (
    <div className="box plan">
      <div className="row">
        <Px id="calendar" size={20} />
        <b className="grow">Study plan<em className="beta">beta</em></b>
        {!open && <button className="btn" onClick={() => setOpen(true)}>{mine.length ? "Edit" : "Make one"}</button>}
      </div>
      {!open && (
        <div className="small muted" style={{ marginTop: 4 }}>
          {mine.length ? `${mine.length} sessions on your Calendar, spaced out until ${exam.name}.` : "List the topics and Kiwiti spreads first passes and spaced reviews over the days left."}
          {mine.length > 0 && <button className="btn ghost small" onClick={clear}>Remove from Calendar</button>}
        </div>
      )}
      {open && (
        <>
          <textarea rows={5} style={{ width: "100%", marginTop: 8 }} placeholder={"One topic per line\nHeart failure\nArrhythmias\nValve disease"} value={text} onChange={(e) => setText(e.target.value)} />
          {items.length > 0 && (
            <div className="small muted" style={{ margin: "6px 0" }}>
              {topics.length} topics → {items.length} sessions over {Object.keys(perDay).length} days, at most {busiest} on one day. Each topic: learn once, review after 1, 3, 7, 14… days, and the day before.
            </div>
          )}
          <div className="row">
            <button className="btn pri" disabled={!items.length} onClick={write}>Put it on my Calendar</button>
            <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}
