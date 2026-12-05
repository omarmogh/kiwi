import { useEffect, useState } from "react";
import { call, inTauri } from "./shared";

type DeckStat = { name: string; new_count: number; learn_count: number; review_count: number; total_in_deck: number };
type Data = {
  decks: DeckStat[];
  today: number;
  overdue: number;
  matureOverdue: number;
  due: number;
  week: number;
  again: number;
  rated: number;
  days: Map<string, number>;
};

const q = <T,>(action: string, params?: Record<string, unknown>) => call<T>("anki", { action, params });
const count = (query: string) => q<number[]>("findCards", { query }).then((r) => r.length);
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const WEEKS = 26;

async function load(): Promise<Data> {
  const names = await q<string[]>("deckNames");
  const [stats, today, overdue, matureOverdue, due, week, again, rated, byDay] = await Promise.all([
    q<Record<string, DeckStat>>("getDeckStats", { decks: names }),
    q<number>("getNumCardsReviewedToday"),
    count("is:review prop:due<0"),
    count("is:review prop:due<0 prop:ivl>=21"),
    count("is:due"),
    count("prop:due>0 prop:due<=7"),
    count("rated:7:1"),
    count("rated:7"),
    q<[string, number][]>("getNumCardsReviewedByDay"),
  ]);
  const decks = Object.values(stats)
    .filter((d) => !d.name.includes("::") && d.total_in_deck > 0)
    .sort((a, b) => b.review_count + b.learn_count - (a.review_count + a.learn_count));
  return { decks, today, overdue, matureOverdue, due, week, again, rated, days: new Map(byDay) };
}

export function Anki() {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    if (!inTauri) return setErr("offline");
    setBusy(true);
    load()
      .then((d) => (setData(d), setErr("")))
      .catch((e) => setErr(String(e)))
      .finally(() => setBusy(false));
  };
  useEffect(refresh, []);

  if (err && !data)
    return (
      <div className="empty anki-off">
        <b>{err === "offline" ? "Anki isn't reachable" : "Anki said no"}</b>
        {err === "offline" ? (
          <ol>
            <li>Open Anki on this computer.</li>
            <li>Tools → Add-ons → Get Add-ons…, code <code>2055492159</code> (AnkiConnect, free).</li>
            <li>Restart Anki, keep it open, then try again.</li>
          </ol>
        ) : (
          <p>{err}</p>
        )}
        <button className="btn pri" onClick={refresh} disabled={busy}>{busy ? "Looking…" : "Try again"}</button>
        <p className="ref">Kiwiti only reads your stats; it never changes your collection.</p>
      </div>
    );
  if (!data) return <div className="empty"><b>Asking Anki…</b></div>;

  const day = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return data.days.get(ymd(d)) ?? 0;
  };
  const last14 = Array.from({ length: 14 }, (_, i) => day(i + 1));
  const avg = Math.round(last14.reduce((a, b) => a + b, 0) / 14);
  let streak = data.today > 0 ? 1 : 0;
  while (day(streak + (data.today > 0 ? 0 : 1)) > 0 && streak < 3650) streak++;
  const left = data.decks.reduce((n, d) => n + d.review_count + d.learn_count, 0);

  return (
    <>
      <h3 className="anki-h">
        Anki <span className={`badge ${data.due ? "" : "zero"}`} title={`${left} within today's limits`}>{data.due} due</span>
        <button className="btn ghost sm" onClick={refresh} disabled={busy} title="Refresh">{busy ? "…" : "↻"}</button>
      </h3>
      <div className="stats">
        <div className="stat"><b>{data.today}</b><span>reviewed today</span></div>
        <div className="stat"><b>{data.overdue}</b><span>overdue</span></div>
        <div className="stat"><b>{streak}</b><span>day streak</span></div>
      </div>

      <h4>Decks</h4>
      <div className="list">
        {data.decks.map((d) => (
          <div className="deck" key={d.name} onClick={() => q("guiDeckReview", { name: d.name })} title="Study in Anki">
            <div className="grow"><div className="n">{d.name}</div><div className="small muted">{d.total_in_deck} cards</div></div>
            <span className="anki-n new">{d.new_count}</span>
            <span className="anki-n learn">{d.learn_count}</span>
            <span className="anki-n rev">{d.review_count}</span>
          </div>
        ))}
      </div>

      <h4>Reviews, last six months</h4>
      <Year days={data.days} />

      <h4>Catching up</h4>
      <Tips d={data} avg={avg} />
    </>
  );
}

function Year({ days }: { days: Map<string, number> }) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(end.getDate() - (WEEKS * 7 - 1));
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const cells: [string, number][] = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) cells.push([ymd(d), days.get(ymd(d)) ?? 0]);
  const max = Math.max(1, ...cells.map((c) => c[1]));
  const total = cells.reduce((a, c) => a + c[1], 0);
  const active = cells.filter((c) => c[1] > 0).length;
  return (
    <>
      <div className="anki-year">
        {cells.map(([k, n]) => (
          <i key={k} className={`l${n ? Math.min(4, Math.ceil((n / max) * 4)) : 0}`} title={`${k}: ${n} review${n === 1 ? "" : "s"}`} />
        ))}
      </div>
      <p className="ref">{total.toLocaleString()} reviews on {active} of {cells.length} days.</p>
    </>
  );
}

function Tips({ d, avg }: { d: Data; avg: number }) {
  const tips: React.ReactNode[] = [];
  const upcoming = Math.round(d.week / 7);
  if (!d.overdue) {
    tips.push(<>You're caught up. The next week brings about <b>{upcoming}</b> reviews a day, so keep new cards steady.</>);
  } else {
    const plans = [3, 7, 14].map((n) => [n, Math.ceil(d.overdue / n) + upcoming] as const);
    const pick = plans.find(([, per]) => per <= Math.max(avg, 30) * 1.5) ?? plans[2];
    tips.push(
      <>
        To clear <b>{d.overdue}</b> overdue: {plans.map(([n, per], i) => (
          <span key={n} className={n === pick[0] ? "anki-pick" : ""}>{i ? " · " : ""}{per}/day for {n} days</span>
        ))}. You usually do <b>{avg}</b>/day, so the highlighted one is realistic.
      </>,
    );
    if (d.overdue > Math.max(avg, 20) * 2)
      tips.push(<>Pause new cards (Deck options → New cards/day: 0) until overdue is under {Math.max(avg, 20)}. Every new card costs roughly 8–10 reviews in its first month.</>);
    if (d.matureOverdue)
      tips.push(
        <>
          Start with the <b>{d.matureOverdue}</b> overdue <i>mature</i> cards: they hold the most work and slip the most.{" "}
          <a href="#" onClick={(e) => (e.preventDefault(), q("guiBrowse", { query: "is:review prop:due<0 prop:ivl>=21" }))}>Show them in Anki</a>. Setting Deck options → Review sort order to “Relative overdueness” does this for you.
        </>,
      );
  }
  if (d.rated >= 50) {
    const pct = Math.round((d.again / d.rated) * 100);
    if (pct > 20) tips.push(<>You pressed Again on <b>{pct}%</b> this week. That's high: slow new cards, and use “Hard” for shaky-but-right answers.</>);
    else if (pct < 8 && !d.overdue) tips.push(<>Only <b>{pct}%</b> Again this week. You could afford a few more new cards a day.</>);
  }
  if (!d.today && d.due) tips.push(<>Nothing reviewed yet today. Ten minutes now keeps tomorrow's pile from growing.</>);
  return <ul className="anki-tips">{tips.map((t, i) => <li key={i}>{t}</li>)}</ul>;
}
