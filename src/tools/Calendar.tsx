/**
 * Calendar: a month at a glance with your exams, dated tasks and reminders,
 * plus simple events of its own. Everything stays in Kiwiti's folder.
 */
import { useMemo, useState } from "react";
import { uid, useAgenda, useStore } from "./shared";

type Event = { id: string; date: string; time?: string; text: string };
type Exam = { id: string; name: string; date: string; time?: string };
type Deck = { id: string; name: string; cards: { due: number; state: string }[] };
type Mark = { key: string; text: string; time?: string; kind: "event" | "exam" | "task" | "reminder"; done?: boolean; id?: string };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const DOW = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

export function Calendar() {
  const [events, setEvents, ready] = useStore<Event[]>("events", []);
  const [exams] = useStore<Exam[]>("countdowns", []);
  const [decks] = useStore<Deck[]>("flashcards", []);
  const items = useAgenda();
  const today = ymd(new Date());
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [day, setDay] = useState(today);
  const [text, setText] = useState("");
  const [time, setTime] = useState("");

  const marks = useMemo(() => {
    const m = new Map<string, Mark[]>();
    const put = (date: string, x: Mark) => m.set(date, [...(m.get(date) ?? []), x]);
    for (const e of events) put(e.date, { key: e.id, text: e.text, time: e.time, kind: "event", id: e.id });
    for (const e of exams) put(e.date, { key: `x${e.id}`, text: e.name, time: e.time, kind: "exam" });
    for (const it of items)
      if (it.due && (it.kind === "task" || it.kind === "reminder")) {
        const d = new Date(it.due);
        put(ymd(d), { key: `a${it.id}`, text: it.text, time: hm(d), kind: it.kind, done: it.done });
      }
    for (const list of m.values()) list.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
    return m;
  }, [events, exams, items]);

  // Cards due per day (FSRS), overdue ones counted on today.
  const reviews = useMemo(() => {
    const m = new Map<string, number>();
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    for (const d of decks)
      for (const c of d.cards) {
        if (c.state === "new" || !c.due) continue;
        const k = c.due < t0.getTime() + 864e5 ? ymd(t0) : ymd(new Date(c.due));
        m.set(k, (m.get(k) ?? 0) + 1);
      }
    return m;
  }, [decks]);
  const next14 = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + i);
    return [d, reviews.get(ymd(d)) ?? 0] as const;
  });
  const peak = Math.max(1, ...next14.map(([, n]) => n));

  if (!ready) return null;

  const first = (month.getDay() + 6) % 7; // Monday first
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => {
    const n = i - first + 1;
    return n >= 1 && n <= days ? new Date(month.getFullYear(), month.getMonth(), n) : null;
  });
  const shift = (k: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + k, 1));
  const list = marks.get(day) ?? [];
  const add = () => {
    if (!text.trim()) return;
    setEvents((es) => [...es, { id: uid(), date: day, time: time || undefined, text: text.trim() }]);
    setText("");
    setTime("");
  };
  const nice = new Date(`${day}T12:00`).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });

  return (
    <>
      <div className="row cal-top">
        <button className="btn ghost" onClick={() => shift(-1)} title="Previous month">‹</button>
        <h3 className="grow" style={{ margin: 0, textAlign: "center" }}>{month.toLocaleDateString([], { month: "long", year: "numeric" })}</h3>
        <button className="btn ghost" onClick={() => shift(1)} title="Next month">›</button>
      </div>
      <div className="cal">
        {DOW.map((d) => <span key={d} className="dow">{d}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const k = ymd(d);
          const ms = marks.get(k) ?? [];
          return (
            <button key={k} className={`d${k === today ? " today" : ""}${k === day ? " sel" : ""}`} onClick={() => setDay(k)}>
              {d.getDate()}
              <span className="dots">{ms.slice(0, 3).map((m) => <i key={m.key} className={m.kind} />)}</span>
              {(reviews.get(k) ?? 0) > 0 && k >= today && <span className="revs" title={`${reviews.get(k)} cards to review`}>{reviews.get(k)}</span>}
            </button>
          );
        })}
      </div>
      {month.getMonth() !== new Date().getMonth() && (
        <button className="btn ghost sm cal-today" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setDay(today); }}>Today</button>
      )}
      {reviews.size > 0 && (
        <div className="forecast" title="Flashcards coming due over the next two weeks">
          <span className="small muted">Reviews, next 14 days</span>
          <div className="fc-bars">
            {next14.map(([d, n], i) => (
              <button key={i} className={`fc${ymd(d) === day ? " sel" : ""}`} onClick={() => setDay(ymd(d))} title={`${d.toLocaleDateString([], { weekday: "short", day: "numeric" })}: ${n} card${n === 1 ? "" : "s"}`}>
                <i style={{ height: `${(n / peak) * 100}%` }} />
                <small>{i === 0 ? "T" : d.toLocaleDateString([], { weekday: "narrow" })}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      <h4>{nice}{(reviews.get(day) ?? 0) > 0 && day >= today && <span className="small muted"> · {reviews.get(day)} cards to review</span>}</h4>
      {list.length === 0 ? (
        <div className="small muted">Nothing planned.</div>
      ) : (
        <div className="list">
          {list.map((m) => (
            <div key={m.key} className={`calitem ${m.kind}${m.done ? " done" : ""}`}>
              <i />
              <span className="small muted tm">{m.time ?? (m.kind === "exam" ? "Exam" : "All day")}</span>
              <span className="grow">{m.text}</span>
              {m.kind === "event" && <button className="x" title="Delete" onClick={() => setEvents((es) => es.filter((e) => e.id !== m.id))}>×</button>}
            </div>
          ))}
        </div>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <input className="grow" placeholder="Add to this day…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ width: 96 }} />
        <button className="btn pri" disabled={!text.trim()} onClick={add}>Add</button>
      </div>
      <p className="ref">Exams, dated tasks, reminders and flashcard reviews show up here too.</p>
    </>
  );
}
