/** Everyday tools: bill split, money, habits, passphrases, dates and cron, decision wheel. */
import { useEffect, useMemo, useRef, useState } from "react";
import { uid, useStore } from "../shared";
import { clamp, copy, CopyBtn, Seg } from "./util";

const money = (n: number, cur = "") => `${cur}${(Math.round(n * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ================================================================ 22. Bill splitter

type Line = { id: string; what: string; price: number; who: string[] };

export function BillSplit() {
  const [people, setPeople] = useState<string[]>(["Me", "Sam", "Alex"]);
  const [lines, setLines] = useState<Line[]>([]);
  const [shared, setShared] = useState(0);
  const [tax, setTax] = useState(0);
  const [tip, setTip] = useState(0);
  const [cur, setCur] = useState("");
  const [newP, setNewP] = useState("");
  const sub = lines.reduce((s, l) => s + l.price, 0) + shared;
  const share: Record<string, number> = Object.fromEntries(people.map((p) => [p, shared / Math.max(1, people.length)]));
  for (const l of lines) {
    const who = l.who.filter((w) => people.includes(w));
    const ws = who.length ? who : people;
    for (const w of ws) share[w] += l.price / ws.length;
  }
  const k = 1 + tax / 100 + tip / 100;
  const total = sub * k;
  const summary = people.map((p) => `${p}: ${money(share[p] * k, cur)}`).join("\n") + `\nTotal: ${money(total, cur)}`;
  return (
    <>
      <div className="chips">
        {people.map((p) => <button key={p} className="chip on" title="Remove" onClick={() => setPeople(people.filter((x) => x !== p))}>{p} ×</button>)}
        <input style={{ width: 110 }} placeholder="Add person" value={newP} onChange={(e) => setNewP(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && newP.trim() && !people.includes(newP.trim())) { setPeople([...people, newP.trim()]); setNewP(""); } }} />
      </div>
      <div className="sp" />
      <div className="row wrap">
        <label className="small">Shared by all <input type="number" style={{ width: 80 }} value={shared || ""} placeholder="0" onChange={(e) => setShared(+e.target.value)} /></label>
        <label className="small">Tax % <input type="number" style={{ width: 54 }} value={tax || ""} placeholder="0" onChange={(e) => setTax(+e.target.value)} /></label>
        <label className="small">Tip % <input type="number" style={{ width: 54 }} value={tip || ""} placeholder="0" onChange={(e) => setTip(+e.target.value)} /></label>
        <label className="small">Currency <input style={{ width: 40 }} value={cur} placeholder="$" onChange={(e) => setCur(e.target.value)} /></label>
      </div>
      <h3>Items (tap names to say who had it; none = everyone)</h3>
      {lines.map((l) => (
        <div key={l.id} className="row wrap li">
          <input style={{ width: 110 }} value={l.what} placeholder="Pizza" onChange={(e) => setLines(lines.map((x) => (x.id === l.id ? { ...x, what: e.target.value } : x)))} />
          <input type="number" style={{ width: 70 }} value={l.price || ""} placeholder="0.00" onChange={(e) => setLines(lines.map((x) => (x.id === l.id ? { ...x, price: +e.target.value } : x)))} />
          <div className="chips grow">
            {people.map((p) => (
              <button key={p} className={`chip ${l.who.includes(p) ? "on" : ""}`} onClick={() => setLines(lines.map((x) => (x.id === l.id ? { ...x, who: x.who.includes(p) ? x.who.filter((w) => w !== p) : [...x.who, p] } : x)))}>{p}</button>
            ))}
          </div>
          <button className="btn ghost" onClick={() => setLines(lines.filter((x) => x.id !== l.id))}>×</button>
        </div>
      ))}
      <button className="btn ghost" onClick={() => setLines([...lines, { id: uid(), what: "", price: 0, who: [] }])}>+ Item</button>
      <div className="sp" />
      <table className="kit-table">
        <tbody>
          {people.map((p) => <tr key={p}><td>{p}</td><td style={{ textAlign: "right" }}><b>{money(share[p] * k, cur)}</b></td></tr>)}
          <tr><td className="muted">Total{tax || tip ? ` (with ${tax}% tax, ${tip}% tip)` : ""}</td><td style={{ textAlign: "right" }}><b>{money(total, cur)}</b></td></tr>
        </tbody>
      </table>
      <CopyBtn text={summary} label="Copy for the group chat" />
    </>
  );
}

// ================================================================ 23. Subscriptions and compound interest

type Sub = { id: string; name: string; price: number; every: "week" | "month" | "year" };
const PER_MONTH = { week: 52 / 12, month: 1, year: 1 / 12 };

export function Money() {
  const [tab, setTab] = useState<"subs" | "grow">("subs");
  return (
    <>
      <Seg value={tab} set={setTab} opts={[["subs", "Subscriptions"], ["grow", "Savings growth"]]} />
      <div className="sp" />
      {tab === "subs" ? <Subs /> : <Grow />}
    </>
  );
}

function Subs() {
  const [subs, setSubs] = useStore<Sub[]>("subscriptions", []);
  const month = subs.reduce((s, x) => s + x.price * PER_MONTH[x.every], 0);
  const set = (id: string, p: Partial<Sub>) => setSubs(subs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  return (
    <>
      <div className="row" style={{ justifyContent: "space-around", textAlign: "center" }}>
        <div><div className="kit-big">{money(month)}</div><span className="small muted">a month</span></div>
        <div><div className="kit-big">{money(month * 12)}</div><span className="small muted">a year</span></div>
      </div>
      {[...subs].sort((a, b) => b.price * PER_MONTH[b.every] - a.price * PER_MONTH[a.every]).map((s) => (
        <div key={s.id} className="row li">
          <input className="grow" value={s.name} placeholder="Spotify" onChange={(e) => set(s.id, { name: e.target.value })} />
          <input type="number" style={{ width: 74 }} value={s.price || ""} placeholder="0.00" onChange={(e) => set(s.id, { price: +e.target.value })} />
          <select value={s.every} onChange={(e) => set(s.id, { every: e.target.value as Sub["every"] })}>
            <option value="week">/ week</option><option value="month">/ month</option><option value="year">/ year</option>
          </select>
          <span className="small muted" style={{ width: 70, textAlign: "right" }}>{money(s.price * PER_MONTH[s.every] * 12)}/yr</span>
          <button className="btn ghost" onClick={() => setSubs(subs.filter((x) => x.id !== s.id))}>×</button>
        </div>
      ))}
      <button className="btn ghost" onClick={() => setSubs([...subs, { id: uid(), name: "", price: 0, every: "month" }])}>+ Subscription</button>
      <p className="small muted">Saved on this laptop only.</p>
    </>
  );
}

function Grow() {
  const [start, setStart] = useState(1000);
  const [add, setAdd] = useState(100);
  const [rate, setRate] = useState(5);
  const [years, setYears] = useState(10);
  const [per, setPer] = useState<"12" | "4" | "1">("12");
  const rows = useMemo(() => {
    const n = +per, r = rate / 100 / n;
    let bal = start, put = start;
    const out: { y: number; bal: number; put: number }[] = [];
    for (let y = 1; y <= clamp(years, 1, 80); y++) {
      for (let m = 0; m < 12; m++) {
        bal += add;
        put += add;
        if ((m + 1) % (12 / n) === 0) bal *= 1 + r;
      }
      out.push({ y, bal, put });
    }
    return out;
  }, [start, add, rate, years, per]);
  const last = rows[rows.length - 1] ?? { bal: start, put: start };
  const max = last.bal || 1;
  return (
    <>
      <div className="row wrap">
        <label className="small">Start <input type="number" style={{ width: 80 }} value={start} onChange={(e) => setStart(+e.target.value)} /></label>
        <label className="small">Add each month <input type="number" style={{ width: 70 }} value={add} onChange={(e) => setAdd(+e.target.value)} /></label>
        <label className="small">Yearly rate % <input type="number" step={0.1} style={{ width: 56 }} value={rate} onChange={(e) => setRate(+e.target.value)} /></label>
        <label className="small">Years <input type="number" style={{ width: 50 }} value={years} onChange={(e) => setYears(+e.target.value)} /></label>
        <Seg value={per} set={setPer} opts={[["12", "Monthly"], ["4", "Quarterly"], ["1", "Yearly"]]} />
      </div>
      <div className="kit-big">{money(last.bal)}</div>
      <p className="small" style={{ textAlign: "center" }}>You put in <b>{money(last.put)}</b>; interest adds <b>{money(last.bal - last.put)}</b>.</p>
      <div style={{ display: "flex", alignItems: "end", gap: 2, height: 120 }}>
        {rows.map((r) => (
          <div key={r.y} title={`Year ${r.y}: ${money(r.bal)}`} style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "end", height: "100%" }}>
            <div style={{ height: `${((r.bal - r.put) / max) * 100}%`, background: "#7ed957" }} />
            <div style={{ height: `${(r.put / max) * 100}%`, background: "var(--accent, #2f80ed)" }} />
          </div>
        ))}
      </div>
      <p className="small muted">Blue: what you put in. Green: interest. Before tax and inflation; not financial advice.</p>
    </>
  );
}

// ================================================================ 24. 90-day habit matrix

type Habit = { id: string; name: string; days: string[] };
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function Habits() {
  const [habits, setHabits] = useStore<Habit[]>("habits", []);
  const [name, setName] = useState("");
  const days = useMemo(() => {
    const out: Date[] = [];
    const t = new Date();
    t.setHours(12, 0, 0, 0);
    for (let i = 89; i >= 0; i--) out.push(new Date(t.getTime() - i * 864e5));
    return out;
  }, [dayKey(new Date())]);
  const today = dayKey(new Date());
  const streak = (h: Habit) => {
    const s = new Set(h.days);
    let n = 0;
    const d = new Date();
    if (!s.has(dayKey(d))) d.setDate(d.getDate() - 1); // today isn't over yet
    while (s.has(dayKey(d))) n++, d.setDate(d.getDate() - 1);
    return n;
  };
  const toggle = (h: Habit, k: string) => setHabits(habits.map((x) => (x.id === h.id ? { ...x, days: x.days.includes(k) ? x.days.filter((d) => d !== k) : [...x.days, k] } : x)));
  return (
    <>
      <div className="row">
        <input className="grow" placeholder="New habit (read 20 pages, gym, no phone in bed…)" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) { setHabits([...habits, { id: uid(), name: name.trim(), days: [] }]); setName(""); } }} />
      </div>
      {habits.length === 0 && <div className="empty"><b>No habits yet</b>Add one, then tick a square each day you do it. 90 days on one screen.</div>}
      {habits.map((h) => {
        const inWindow = h.days.filter((d) => d >= dayKey(days[0])).length;
        return (
          <div key={h.id} className="card" style={{ padding: 10, marginTop: 8 }}>
            <div className="row">
              <b className="grow">{h.name}</b>
              <span className="small muted">{streak(h)} day streak · {Math.round((inWindow / 90) * 100)}% of 90 days</span>
              <button className="btn ghost" onClick={() => toggle(h, today)}>{h.days.includes(today) ? "Done today" : "Mark today"}</button>
              <button className="btn ghost" title="Delete habit" onClick={() => confirm(`Delete “${h.name}”?`) && setHabits(habits.filter((x) => x.id !== h.id))}>×</button>
            </div>
            <div className="kit-habits">
              {days.map((d) => {
                const k = dayKey(d);
                return <button key={k} className={`${h.days.includes(k) ? "on" : ""} ${k === today ? "today" : ""}`} title={d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} onClick={() => toggle(h, k)} />;
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}

// ================================================================ 25. Passphrase generator

const WORDS = `able acid acorn actor adapt adult agent aisle alarm album alert alien alley alpha amber ample angel angle ankle apple apron arena armor arrow atlas attic audio aunt autumn award awake bacon badge bagel baker balmy bamboo banjo barn basil basin batch beach beard beast begin bench berry bingo birch bison blade blank blaze blend bliss block bloom blush board boat bonus boost booth bored brain brass brave bread brick bride brief brisk broom brush bubble bucket buddy bugle bunny cabin cable cacao camel candy canoe canyon cargo carol carpet carrot castle cedar chalk charm chart cheek cheese cherry chess chief chime chirp cider cinema circle civic claim clamp clay clerk cliff climb cloak clock cloud clover coach coast cobra cocoa comet coral cotton couch cough crane crater crayon cream creek crisp crown crumb crust cube cupid curve cycle daisy dance dawn decoy delta denim depth derby desert diary dingo diner disco ditch diver dock dodge dolphin donut dough dove dozen draft dragon drama dream dress drift drum duck dune dusk eagle early earth easel echo eclipse eel elbow elder elf elk ember empty enjoy entry envoy equal error essay event exact exit fable fairy falcon fancy feast fence ferry fever fiber field fifth final flame flask fleet flint float flock flute focus foggy forest forge fossil fox frame fresh frost fruit fudge gadget galaxy gamer garden garlic gate gecko gem genie ghost giant ginger glade glass globe glove goat golden goose gourd grain grape grass gravy green grove guard guest guide guitar habit hammer harbor harp hatch haven hazel heart hedge helmet hero hippo hobby honey hood hook hope horse hotel humid husky igloo image inbox index ink iris island ivory jacket jaguar jazz jelly jewel jolly judge juice jumbo jungle kayak kettle kiwi koala label ladder lagoon lamp lantern laser latch lava lawn layer lemon lens level lilac lime linen lion llama lobby lodge lotus lucky lunar lunch lyric magic magnet mango maple marble march mask meadow medal melon mercy merry metal meteor mild mint mirror mocha model moose mossy motor mount mouse muffin mural music nacho napkin navy nectar needle nest nickel night ninja noble noodle north novel nugget nutmeg oasis ocean olive omega onion opera orbit orchid otter outer oval owl oyster paddle palace panda panel paper parade parrot pasta patio peach pearl pebble pecan pedal penny pepper piano pickle pilot pine pixel pizza plaza plum polar pony poppy potato press prism puddle pulse pumpkin puppy quail quartz queen quest quiet quilt rabbit radar radio raft rain ranch raven razor recipe reef relax remix rhino ribbon ridge ripple river roast robin robot rocket rodeo roof rose royal ruby rugby ruler rustic saddle safari salad salmon salsa sandal satin sauce scarf scout seal sedan seed shadow shark shell shiny shore silk silver siren skate sketch skunk slate sleek slope smile smoky snack snail sneak solar sonic spark spice spider spoon sprout squid stable stamp steam stone storm straw stripe sugar summit sunny surf swamp swan sweet swing syrup table taco talon tango teapot tempo tender thorn thumb tiger timber toast token topaz torch tower trail train treat tribe trophy tulip tuna turtle tweed twist ultra umbra uncle union unity urban valley vapor velvet venus verse violet viper visor vivid vocal voyage wafer wagon walnut walrus water waver whale wheat whisk widow willow window winter wizard wolf wombat wonder woods yacht yarn yeti yodel yogurt young zebra zesty zinc zippy zone`.split(/\s+/);
const LIST = [...new Set(WORDS)];

const rand = (n: number) => {
  // Unbiased pick using the OS's secure random numbers.
  const lim = Math.floor(2 ** 32 / n) * n;
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a);
  while (a[0] >= lim);
  return a[0] % n;
};

export function Passphrase() {
  const [mode, setMode] = useState<"words" | "chars" | "pin">("words");
  const [n, setN] = useState(5);
  const [sep, setSep] = useState("-");
  const [caps, setCaps] = useState(true);
  const [digit, setDigit] = useState(true);
  const [len, setLen] = useState(20);
  const [symbols, setSymbols] = useState(true);
  const [seed, setSeed] = useState(0);
  const { pass, bits } = useMemo(() => {
    if (mode === "words") {
      const ws = Array.from({ length: n }, () => LIST[rand(LIST.length)]).map((w) => (caps ? w[0].toUpperCase() + w.slice(1) : w));
      let b = n * Math.log2(LIST.length);
      if (digit) {
        const i = rand(ws.length);
        ws[i] += String(rand(10));
        b += Math.log2(10 * ws.length);
      }
      return { pass: ws.join(sep), bits: b };
    }
    const set = mode === "pin" ? "0123456789" : "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789" + (symbols ? "!@#$%^&*-_=+?" : "");
    const L = mode === "pin" ? clamp(len, 4, 12) : len;
    return { pass: Array.from({ length: L }, () => set[rand(set.length)]).join(""), bits: L * Math.log2(set.length) };
    // seed makes "New" re-roll
  }, [mode, n, sep, caps, digit, len, symbols, seed]);
  const crack = (b: number) => {
    // Offline attack at 10 billion guesses a second, on average half the space.
    const s = 2 ** b / 2 / 1e10;
    const units: [number, string][] = [[3.15e7 * 1e9, "billion years"], [3.15e7 * 1e6, "million years"], [3.15e7, "years"], [86400, "days"], [3600, "hours"], [60, "minutes"], [1, "seconds"]];
    for (const [u, name] of units) if (s >= u) return `${Math.round(s / u).toLocaleString()} ${name}`;
    return "instantly";
  };
  return (
    <>
      <Seg value={mode} set={setMode} opts={[["words", "Words"], ["chars", "Characters"], ["pin", "PIN"]]} />
      <div className="kit-big" style={{ fontSize: 22, wordBreak: "break-all", userSelect: "text", fontFamily: "ui-monospace, monospace" }}>{pass}</div>
      <div className="row" style={{ justifyContent: "center" }}>
        <button className="btn pri" onClick={() => copy(pass)}>Copy</button>
        <button className="btn" onClick={() => setSeed(seed + 1)}>New</button>
      </div>
      <p className="small" style={{ textAlign: "center" }}>{Math.round(bits)} bits · about <b>{crack(bits)}</b> to guess offline at 10 billion tries a second</p>
      <div className="row wrap">
        {mode === "words" ? (
          <>
            <label className="small">Words <input type="range" min={3} max={10} value={n} onChange={(e) => setN(+e.target.value)} /> {n}</label>
            <label className="small">Between <input style={{ width: 30 }} value={sep} maxLength={2} onChange={(e) => setSep(e.target.value)} /></label>
            <label className="small"><input type="checkbox" checked={caps} onChange={(e) => setCaps(e.target.checked)} /> Capitals</label>
            <label className="small"><input type="checkbox" checked={digit} onChange={(e) => setDigit(e.target.checked)} /> a digit</label>
          </>
        ) : (
          <>
            <label className="small">Length <input type="range" min={mode === "pin" ? 4 : 8} max={mode === "pin" ? 12 : 64} value={len} onChange={(e) => setLen(+e.target.value)} /> {mode === "pin" ? clamp(len, 4, 12) : len}</label>
            {mode === "chars" && <label className="small"><input type="checkbox" checked={symbols} onChange={(e) => setSymbols(e.target.checked)} /> symbols</label>}
          </>
        )}
      </div>
      <p className="small muted">Made on this laptop with the system's secure random numbers. Nothing is saved or sent. {LIST.length} words in the list.</p>
    </>
  );
}

// ================================================================ 26. Date, cron and epoch lab

const DOW = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function field(src: string, lo: number, hi: number, names: string[] = []): Set<number> {
  const out = new Set<number>();
  const num = (s: string) => {
    const i = names.indexOf(s.toLowerCase().slice(0, 3));
    const v = i >= 0 ? i + (lo === 1 ? 1 : 0) : +s;
    if (isNaN(v)) throw new Error(`can't read "${s}"`);
    return v;
  };
  for (const part of src.split(",")) {
    const [range, stepS] = part.split("/");
    const step = stepS ? +stepS : 1;
    let a = lo, b = hi;
    if (range !== "*") {
      const [x, y] = range.split("-");
      a = num(x);
      b = y != null ? num(y) : stepS ? hi : a;
    }
    if (a < lo || b > hi + (hi === 6 ? 1 : 0) || step < 1) throw new Error(`"${part}" is out of range ${lo}-${hi}`);
    for (let v = a; v <= b; v += step) out.add(hi === 6 && v === 7 ? 0 : v);
  }
  return out;
}

function cronNext(expr: string, from: Date, count: number): Date[] {
  const alias: Record<string, string> = { "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *" };
  const f = (alias[expr.trim()] ?? expr).trim().split(/\s+/);
  if (f.length !== 5) throw new Error("needs 5 parts: minute hour day month weekday");
  const [mi, ho, dm, mo, dw] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12, MON), field(f[4], 0, 6, DOW)];
  const anyDm = f[2] === "*", anyDw = f[4] === "*";
  const dayOk = (d: Date) => (anyDm || anyDw ? dm.has(d.getDate()) && dw.has(d.getDay()) : dm.has(d.getDate()) || dw.has(d.getDay()));
  const out: Date[] = [];
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const end = from.getTime() + 5 * 365 * 864e5;
  while (out.length < count && d.getTime() < end) {
    if (!mo.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0);
    } else if (!dayOk(d)) {
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0);
    } else if (!ho.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0);
    } else if (!mi.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1);
    } else {
      out.push(new Date(d));
      d.setMinutes(d.getMinutes() + 1);
    }
  }
  return out;
}

function cronWords(expr: string) {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return "";
  const [m, h, dm, mo, dw] = f;
  const time = /^\d+$/.test(m) && /^\d+$/.test(h) ? `at ${h.padStart(2, "0")}:${m.padStart(2, "0")}` : m.startsWith("*/") ? `every ${m.slice(2)} minutes` : h === "*" && /^\d+$/.test(m) ? `at minute ${m} of every hour` : `minute ${m}, hour ${h}`;
  const days = dw !== "*" ? `on ${dw.split(",").map((x) => (/^\d$/.test(x) ? DOW[+x % 7] : x)).join(", ")}` : dm !== "*" ? `on day ${dm} of the month` : "every day";
  return `${time} ${days}${mo !== "*" ? ` in ${mo.split(",").map((x) => (/^\d+$/.test(x) ? MON[+x - 1] : x)).join(", ")}` : ""}`;
}

const isoDay = (d: Date) => dayKey(d);
function businessDays(a: Date, b: Date) {
  let n = 0;
  const s = a < b ? new Date(a) : new Date(b), e = a < b ? b : a;
  while (s < e) {
    s.setDate(s.getDate() + 1);
    if (s.getDay() % 6 !== 0) n++;
  }
  return n;
}
function weekNo(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}

export function Dates() {
  const [tab, setTab] = useState<"between" | "add" | "cron" | "epoch">("between");
  const [a, setA] = useState(isoDay(new Date()));
  const [b, setB] = useState(isoDay(new Date(Date.now() + 30 * 864e5)));
  const [n, setN] = useState(14);
  const [biz, setBiz] = useState(false);
  const [cron, setCron] = useState("30 9 * * 1-5");
  const [epoch, setEpoch] = useState(String(Math.floor(Date.now() / 1000)));
  const [local, setLocal] = useState(new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16));
  const da = new Date(a + "T12:00"), db = new Date(b + "T12:00");
  const days = Math.round((db.getTime() - da.getTime()) / 864e5);
  const added = useMemo(() => {
    const d = new Date(a + "T12:00");
    if (!biz) d.setDate(d.getDate() + n);
    else for (let left = Math.abs(n), dir = Math.sign(n); left > 0; ) {
      d.setDate(d.getDate() + dir);
      if (d.getDay() % 6 !== 0) left--;
    }
    return d;
  }, [a, n, biz]);
  const runs = useMemo(() => {
    try {
      return { list: cronNext(cron, new Date(), 8), err: "" };
    } catch (e) {
      return { list: [], err: (e as Error).message };
    }
  }, [cron]);
  const ep = +epoch;
  const epDate = isNaN(ep) ? null : new Date(epoch.length > 11 ? ep : ep * 1000);
  const long = (d: Date) => d.toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  return (
    <>
      <Seg value={tab} set={setTab} opts={[["between", "Between"], ["add", "Add days"], ["cron", "Cron"], ["epoch", "Unix time"]]} />
      <div className="sp" />
      {tab === "between" && (
        <>
          <div className="row wrap"><input type="date" value={a} onChange={(e) => setA(e.target.value)} /> → <input type="date" value={b} onChange={(e) => setB(e.target.value)} /></div>
          <div className="kit-big">{days} days</div>
          <table className="kit-table"><tbody>
            <tr><td>Weeks</td><td><b>{Math.floor(Math.abs(days) / 7)}</b> weeks and {Math.abs(days) % 7} days</td></tr>
            <tr><td>Weekdays (Mon–Fri)</td><td><b>{businessDays(da, db)}</b></td></tr>
            <tr><td>Months</td><td><b>{(Math.abs(days) / 30.4375).toFixed(1)}</b></td></tr>
            <tr><td>Hours</td><td><b>{(Math.abs(days) * 24).toLocaleString()}</b></td></tr>
            <tr><td>Week numbers</td><td>{weekNo(da)} → {weekNo(db)}</td></tr>
          </tbody></table>
        </>
      )}
      {tab === "add" && (
        <>
          <div className="row wrap">
            <input type="date" value={a} onChange={(e) => setA(e.target.value)} /> +
            <input type="number" style={{ width: 70 }} value={n} onChange={(e) => setN(+e.target.value)} />
            <Seg value={biz ? "b" : "d"} set={(v) => setBiz(v === "b")} opts={[["d", "days"], ["b", "weekdays"]]} />
          </div>
          <div className="kit-big" style={{ fontSize: 22 }}>{long(added)}</div>
          <p className="small muted" style={{ textAlign: "center" }}>Week {weekNo(added)}</p>
        </>
      )}
      {tab === "cron" && (
        <>
          <input style={{ width: "100%", fontFamily: "ui-monospace, monospace" }} value={cron} onChange={(e) => setCron(e.target.value)} />
          <p className="small muted">minute hour day-of-month month weekday · e.g. */15 * * * *, 0 8 * * mon-fri, @daily</p>
          {runs.err ? <p className="small" style={{ color: "var(--tomato)" }}>{runs.err}</p> : (
            <>
              <p><b>{cronWords(cron)}</b></p>
              <h3>Next runs</h3>
              {runs.list.map((d) => <div key={d.getTime()} className="small">{d.toLocaleString([], { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>)}
            </>
          )}
        </>
      )}
      {tab === "epoch" && (
        <>
          <div className="row"><input className="grow" style={{ fontFamily: "ui-monospace, monospace" }} value={epoch} onChange={(e) => setEpoch(e.target.value.trim())} /><button className="btn ghost" onClick={() => setEpoch(String(Math.floor(Date.now() / 1000)))}>Now</button></div>
          {epDate && !isNaN(epDate.getTime()) && (
            <table className="kit-table"><tbody>
              <tr><td>Your time</td><td>{epDate.toLocaleString()}</td></tr>
              <tr><td>UTC</td><td>{epDate.toUTCString()}</td></tr>
              <tr><td>ISO 8601</td><td><code>{epDate.toISOString()}</code></td></tr>
              <tr><td>Read as</td><td className="muted">{epoch.length > 11 ? "milliseconds" : "seconds"}</td></tr>
            </tbody></table>
          )}
          <div className="sp" />
          <div className="row"><input type="datetime-local" value={local} onChange={(e) => setLocal(e.target.value)} /><b>→ {Math.floor(new Date(local).getTime() / 1000) || ""}</b><CopyBtn text={String(Math.floor(new Date(local).getTime() / 1000))} /></div>
        </>
      )}
    </>
  );
}

// ================================================================ 27. Decision wheel

const WHEEL_COLORS = ["#ff6b6b", "#ffd54a", "#7ed957", "#4fc3f7", "#b388ff", "#ff9f43", "#f78fb3", "#26de81"];

export function Wheel() {
  const [text, setText] = useState(() => localStorage.getItem("kiwi.wheel") ?? "Pizza\nSushi\nTacos\nCook at home");
  const [angle, setAngle] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [win, setWin] = useState("");
  const cv = useRef<HTMLCanvasElement>(null);
  const opts = text.split("\n").map((s) => s.trim()).filter(Boolean);
  useEffect(() => localStorage.setItem("kiwi.wheel", text), [text]);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const S = 300 * devicePixelRatio;
    c.width = c.height = S;
    const g = c.getContext("2d")!;
    const r = S / 2 - 6, n = Math.max(1, opts.length);
    g.clearRect(0, 0, S, S);
    g.save();
    g.translate(S / 2, S / 2);
    g.rotate(angle);
    opts.forEach((o, i) => {
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, r, (i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2);
      g.closePath();
      g.fillStyle = WHEEL_COLORS[i % WHEEL_COLORS.length];
      g.fill();
      g.strokeStyle = "#2b2140";
      g.lineWidth = 2 * devicePixelRatio;
      g.stroke();
      g.save();
      g.rotate(((i + 0.5) / n) * Math.PI * 2);
      g.fillStyle = "#2b2140";
      g.font = `600 ${clamp(150 / n, 10, 16) * devicePixelRatio}px "Pixelify Sans", sans-serif`;
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(o.length > 18 ? o.slice(0, 17) + "…" : o, r - 10 * devicePixelRatio, 0);
      g.restore();
    });
    g.restore();
    // Pointer on the right.
    g.fillStyle = "#2b2140";
    g.beginPath();
    g.moveTo(S - 2, S / 2 - 12 * devicePixelRatio);
    g.lineTo(S - 26 * devicePixelRatio, S / 2);
    g.lineTo(S - 2, S / 2 + 12 * devicePixelRatio);
    g.fill();
  }, [angle, text]);
  const spin = () => {
    if (spinning || opts.length < 2) return;
    setWin("");
    setSpinning(true);
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    const target = angle + Math.PI * 2 * (5 + (a[0] / 2 ** 32) * 3);
    const from = angle, t0 = performance.now(), dur = 3800;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - (1 - p) ** 4;
      const cur = from + (target - from) * e;
      setAngle(cur);
      if (p < 1) requestAnimationFrame(step);
      else {
        setSpinning(false);
        const n = opts.length;
        const at = (((-cur % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
        setWin(opts[Math.floor(at * n) % n]);
      }
    };
    requestAnimationFrame(step);
  };
  return (
    <>
      <div className="row" style={{ alignItems: "start" }}>
        <textarea style={{ width: 150, minHeight: 200 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="One choice per line" />
        <div className="grow" style={{ textAlign: "center" }}>
          <canvas ref={cv} style={{ width: 300, height: 300, maxWidth: "100%", cursor: "pointer" }} onClick={spin} />
          <div className="kit-big" style={{ minHeight: 44 }}>{win}</div>
        </div>
      </div>
      <div className="row">
        <button className="btn pri" disabled={spinning || opts.length < 2} onClick={spin}>Spin</button>
        {win && <button className="btn ghost" onClick={() => { setText(opts.filter((o) => o !== win).join("\n")); setWin(""); }}>Remove “{win}” and spin again</button>}
      </div>
    </>
  );
}
