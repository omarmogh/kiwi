import { earned } from "../shared/reward";
import { useEffect, useMemo, useState } from "react";
import { call, inTauri, uid, useStore } from "./shared";
import { Anki } from "./Anki";
import { Px } from "../shared/Px";
import { label, preview, recallNow, type Grade, type Memory } from "./fsrs";

/** `cl`: which cloze this card hides (0 = all of them); `fi`/`bi`: an image on the front / back (a small JPEG data URL). */
type Card = Memory & { id: string; f: string; b: string; cl?: number; fi?: string; bi?: string };
type Deck = { id: string; name: string; cards: Card[]; retention?: number };

const NEW_PER_SESSION = 20;
const RETENTIONS = [0.85, 0.9, 0.95];

const newCard = (f: string, b: string, extra: Partial<Card> = {}): Card => ({ id: uid(), f, b, due: 0, ivl: 0, reps: 0, lapses: 0, state: "new", ...extra });

// ---- Cloze: "The {{c1::loop of Henle}} concentrates {{c2::urine::fluid}}".
// Numbered clozes make one card each; plain {{...}} hide together.
const CLOZE = /\{\{(?:c(\d+)::)?([^}]*?)(?:::([^}]*))?\}\}/g;
const isCloze = (t: string) => /\{\{[^}]+\}\}/.test(t);
function clozeNums(t: string) {
  const ns = new Set<number>();
  for (const m of t.matchAll(CLOZE)) ns.add(m[1] ? +m[1] : 0);
  return ns.has(0) || ns.size === 0 ? [0] : [...ns].sort((a, b) => a - b);
}
/** Cards for one entry: a cloze gives one per number. */
function makeCards(f: string, b: string, extra: Partial<Card> = {}): Card[] {
  if (!isCloze(f)) return [newCard(f, b, extra)];
  return clozeNums(f).map((n) => newCard(f, b, { ...extra, cl: n }));
}
function Cloze({ text, n, open }: { text: string; n: number; open: boolean }) {
  const parts: React.ReactNode[] = [];
  let last = 0, k = 0;
  for (const m of text.matchAll(CLOZE)) {
    parts.push(text.slice(last, m.index));
    const hidden = n === 0 || (m[1] ? +m[1] : 0) === n;
    parts.push(hidden ? (open ? <mark key={k++} className="cz on">{m[2]}</mark> : <span key={k++} className="cz">[{m[3] || "…"}]</span>) : m[2]);
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}
/** One side of a card: its text (cloze-aware) and image. */
function Face({ c, back }: { c: Card; back: boolean }) {
  const img = back ? c.bi : c.fi;
  if (isCloze(c.f))
    return (
      <>
        <span><Cloze text={c.f} n={c.cl ?? 0} open={back} /></span>
        {img && <img className="cardimg" src={img} alt="" />}
        {back && c.b && <span className="small muted">{c.b}</span>}
      </>
    );
  const t = back ? c.b : c.f;
  return (
    <>
      {t ? <span>{t}</span> : back && <span className="small muted">No answer yet. Edit this card in the deck.</span>}
      {img && <img className="cardimg" src={img} alt="" />}
    </>
  );
}
/** An image pasted or dropped onto a card, shrunk to a small JPEG. */
async function shrink(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 720 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * k);
  cv.height = Math.round(bmp.height * k);
  const g = cv.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close();
  return cv.toDataURL("image/jpeg", 0.8);
}
const pastedImage = (e: React.ClipboardEvent) => [...e.clipboardData.items].find((i) => i.type.startsWith("image/"))?.getAsFile() ?? null;

const isNew = (c: Card) => (c.state ? c.state === "new" : c.reps === 0 && c.lapses === 0);
const isDue = (c: Card, now: number) => !isNew(c) && c.due <= now;

function parse(text: string): [string, string][] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const parts = l.includes("\t") ? l.split("\t") : l.includes(" | ") ? l.split(" | ") : l.includes("|") ? l.split("|") : l.split(" - ");
      return [parts[0]?.trim() ?? "", parts.slice(1).join(" | ").trim()] as [string, string];
    })
    .filter(([f, b]) => f && b);
}

export function Cards() {
  const [decks, setDecks, ready] = useStore<Deck[]>("flashcards", []);
  const [open, setOpen] = useState<string | null>(null);
  const [study, setStudy] = useState<false | "due" | "cram">(false);
  const deck = decks.find((d) => d.id === open) ?? null;
  const update = (id: string, fn: (d: Deck) => Deck) => setDecks((ds) => ds.map((d) => (d.id === id ? fn(d) : d)));

  const [src, setSrc] = useState(() => localStorage.getItem("kiwi.cardsSrc") ?? "kiwi");
  const pick = (v: string) => (setSrc(v), localStorage.setItem("kiwi.cardsSrc", v));
  if (!ready) return null;
  const seg = (
    <span className="seg cards-src">
      <button className={src === "kiwi" ? "on" : ""} onClick={() => pick("kiwi")}>Kiwiti decks</button>
      <button className={src === "anki" ? "on" : ""} onClick={() => pick("anki")}>Anki</button>
    </span>
  );
  if (src === "anki" && !deck) return <>{seg}<Anki /></>;
  if (!deck) return <>{seg}<DeckList decks={decks} open={setOpen} add={(name) => { const d = { id: uid(), name, cards: [] }; setDecks((ds) => [...ds, d]); setOpen(d.id); }} /></>;
  if (deck && study) return <Study deck={deck} cram={study === "cram"} update={(fn) => update(deck.id, fn)} done={() => setStudy(false)} />;
  if (deck) return <DeckView deck={deck} update={(fn) => update(deck.id, fn)} back={() => setOpen(null)} study={(c) => setStudy(c ? "cram" : "due")} remove={() => { setDecks((ds) => ds.filter((d) => d.id !== deck.id)); setOpen(null); }} />;
  return <DeckList decks={decks} open={setOpen} add={(name) => { const d = { id: uid(), name, cards: [] }; setDecks((ds) => [...ds, d]); setOpen(d.id); }} />;
}

function counts(d: Deck, now = Date.now()) {
  const r = d.cards.map((c) => recallNow(c, now)).filter((x): x is number => x != null);
  return {
    due: d.cards.filter((c) => isDue(c, now)).length,
    fresh: d.cards.filter(isNew).length,
    /** Average predicted recall of the cards you've seen, right now. */
    memory: r.length ? r.reduce((a, x) => a + x, 0) / r.length : null,
  };
}

function DeckList({ decks, open, add }: { decks: Deck[]; open: (id: string) => void; add: (name: string) => void }) {
  const [name, setName] = useState("");
  const total = decks.reduce((n, d) => n + counts(d).due, 0);
  return (
    <>
      <h3>Flashcards {total > 0 && <span className="badge">{total} due</span>}</h3>
      {decks.length === 0 ? (
        <div className="empty"><b>No decks yet</b>Make one for a block, a subject, a drug list…</div>
      ) : (
        <div className="list">
          {decks.map((d) => {
            const c = counts(d);
            return (
              <div className="deck" key={d.id} onClick={() => open(d.id)}>
                <Px id="cards" size={24} />
                <div className="grow"><div className="n">{d.name}</div><div className="small muted">{d.cards.length} cards · {c.fresh} new</div></div>
                <span className={`badge ${c.due ? "" : "zero"}`}>{c.due} due</span>
              </div>
            );
          })}
        </div>
      )}
      <h4>New deck</h4>
      <div className="row">
        <input className="grow" placeholder="e.g. Pharm: antibiotics" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && name.trim() && (add(name.trim()), setName(""))} />
        <button className="btn pri" disabled={!name.trim()} onClick={() => { add(name.trim()); setName(""); }}>Create</button>
      </div>
      <p className="ref">Scheduled with FSRS-6, the open memory model Anki uses: each card gets its own forgetting curve, and comes back just before you'd forget it.</p>
    </>
  );
}

function DeckView({ deck, update, back, study, remove }: { deck: Deck; update: (fn: (d: Deck) => Deck) => void; back: () => void; study: (cram: boolean) => void; remove: () => void }) {
  const [f, setF] = useState("");
  const [b, setB] = useState("");
  const [bulk, setBulk] = useState("");
  const [showBulk, setShowBulk] = useState(false);
  const [q, setQ] = useState("");
  const [sure, setSure] = useState(false);
  const [fi, setFi] = useState<string | undefined>();
  const [bi, setBi] = useState<string | undefined>();
  const [editing, setEditing] = useState<string | null>(null);
  const c = counts(deck);
  const parsed = useMemo(() => parse(bulk), [bulk]);
  const shown = deck.cards.filter((x) => !q || (x.f + " " + x.b).toLowerCase().includes(q.toLowerCase()));
  const cloze = isCloze(f);
  const ok = (!!f.trim() || !!fi) && (cloze || !!b.trim() || !!bi);
  const addOne = () => {
    if (!ok) return;
    update((d) => ({ ...d, cards: [...d.cards, ...makeCards(f.trim(), b.trim(), { fi, bi })] }));
    setF("");
    setB("");
    setFi(undefined);
    setBi(undefined);
  };
  const paste = (side: "f" | "b") => async (e: React.ClipboardEvent) => {
    const file = pastedImage(e);
    if (!file) return;
    e.preventDefault();
    const url = await shrink(file);
    (side === "f" ? setFi : setBi)(url);
  };
  const n = Math.min(c.fresh, NEW_PER_SESSION) + c.due;

  return (
    <>
      <div className="row">
        <button className="btn ghost" onClick={back}>‹ Decks</button>
        <h3 className="grow" style={{ margin: 0 }}>{deck.name}</h3>
      </div>
      <div className="sp" />
      <div className="stats">
        <div className="stat"><b className="num">{c.due}</b><span>due</span></div>
        <div className="stat"><b className="num">{c.fresh}</b><span>new</span></div>
        <div className="stat" title="Average chance you'd recall a card you've studied, if asked right now"><b className="num">{c.memory == null ? "–" : `${Math.round(c.memory * 100)}%`}</b><span>memory</span></div>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <span className="small muted grow">Target recall <span title="Higher means more reviews but fewer forgotten cards">ⓘ</span></span>
        <span className="seg mini">
          {RETENTIONS.map((r) => (
            <button key={r} className={(deck.retention ?? 0.9) === r ? "on" : ""} onClick={() => update((d) => ({ ...d, retention: r }))}>{Math.round(r * 100)}%</button>
          ))}
        </span>
      </div>
      <div className="sp" />
      <button className="btn pri big" style={{ width: "100%" }} disabled={n === 0} onClick={() => study(false)}>
        {n === 0 ? "Nothing due. Nice work" : `Study ${n} card${n === 1 ? "" : "s"}`}
      </button>
      {deck.cards.length > 0 && (
        <button className="btn ghost" style={{ width: "100%", marginTop: 6 }} onClick={() => study(true)} title="Go through every card, weakest first. Doesn't change their schedule.">
          Cram mode: all {deck.cards.length}, weakest first
        </button>
      )}

      <h4>Add a card</h4>
      <textarea placeholder="Front (question). Paste an image here too. For a cloze: The {{c1::loop of Henle}} concentrates urine" rows={2} style={{ width: "100%" }} value={f} onChange={(e) => setF(e.target.value)} onPaste={paste("f")} />
      {fi && <div className="imgchip"><img src={fi} alt="" /><button className="x" title="Remove image" onClick={() => setFi(undefined)}>×</button></div>}
      <textarea placeholder={cloze ? "Extra (optional): shown under the answer" : "Back (answer). Images paste too."} rows={2} style={{ width: "100%", marginTop: 6 }} value={b} onChange={(e) => setB(e.target.value)} onPaste={paste("b")}
        onKeyDown={(e) => e.key === "Enter" && e.ctrlKey && addOne()} />
      {bi && <div className="imgchip"><img src={bi} alt="" /><button className="x" title="Remove image" onClick={() => setBi(undefined)}>×</button></div>}
      {cloze && <p className="small muted" style={{ margin: "4px 0 0" }}>Cloze: makes {clozeNums(f).length} card{clozeNums(f).length === 1 ? "" : "s"} ({"{{c1::…}}"}, {"{{c2::…}}"} each get their own; add a hint with {"{{c1::answer::hint}}"}).</p>}
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn pri" onClick={addOne} disabled={!ok}>Add card</button>
        <span className="small muted grow"><kbd>Ctrl</kbd>+<kbd>Enter</kbd></span>
        <button className="btn ghost" onClick={() => setShowBulk(!showBulk)}>{showBulk ? "Hide import" : "Bulk import"}</button>
      </div>
      {showBulk && (
        <div className="box" style={{ marginTop: 8 }}>
          <div className="small muted" style={{ marginBottom: 6 }}>One card per line: <code>front | back</code>, or tab-separated (pastes from Excel, Anki or Quizlet exports).</div>
          <textarea rows={6} style={{ width: "100%" }} placeholder={"Drug of choice for MRSA | Vancomycin\nNormal anion gap | 8-12 mEq/L"} value={bulk} onChange={(e) => setBulk(e.target.value)} />
          <button className="btn pri" style={{ marginTop: 6 }} disabled={!parsed.length}
            onClick={() => { update((d) => ({ ...d, cards: [...d.cards, ...parsed.map(([x, y]) => newCard(x, y))] })); setBulk(""); setShowBulk(false); }}>
            Import {parsed.length || ""} card{parsed.length === 1 ? "" : "s"}
          </button>
        </div>
      )}

      {deck.cards.length > 0 && (
        <>
          <h4>Cards</h4>
          <input placeholder="Search cards…" style={{ width: "100%", marginBottom: 6 }} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="list">
            {shown.slice(0, 200).map((x) => editing === x.id ? (
              <div className="li edit" key={x.id}>
                <div className="grow">
                  <textarea rows={2} style={{ width: "100%" }} value={x.f} onChange={(e) => update((d) => ({ ...d, cards: d.cards.map((y) => (y.id === x.id ? { ...y, f: e.target.value } : y)) }))} />
                  <textarea rows={2} style={{ width: "100%", marginTop: 4 }} value={x.b} placeholder="Answer" onChange={(e) => update((d) => ({ ...d, cards: d.cards.map((y) => (y.id === x.id ? { ...y, b: e.target.value } : y)) }))} />
                </div>
                <button className="btn ghost" onClick={() => setEditing(null)}>Done</button>
              </div>
            ) : (
              <div className="li" key={x.id} onDoubleClick={() => setEditing(x.id)} title="Double-click to edit">
                <div className="grow">
                  <div className="t">{isCloze(x.f) ? <Cloze text={x.f} n={x.cl ?? 0} open={false} /> : x.f}{x.fi && <Px id="studio" size={14} className="inl" />}{isCloze(x.f) && <span className="badge zero">cloze {x.cl || ""}</span>}</div>
                  <div className="due">{x.b || (!isCloze(x.f) && <i className="muted">no answer yet</i>)}</div>
                </div>
                <span className="small muted" title={x.s ? `Stability ${x.s.toFixed(1)} days · difficulty ${(x.d ?? 5).toFixed(1)}/10` : undefined}>{isNew(x) ? "new" : x.due <= Date.now() ? "due" : label(x)}</span>
                <button className="x" title="Delete" onClick={() => update((d) => ({ ...d, cards: d.cards.filter((y) => y.id !== x.id) }))}>✕</button>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="sp" />
      <div className="sp" />
      {sure ? (
        <div className="row"><span className="grow small">Delete "{deck.name}" and its {deck.cards.length} cards?</span><button className="btn danger" onClick={remove}>Delete</button><button className="btn ghost" onClick={() => setSure(false)}>Keep</button></div>
      ) : (
        <button className="btn ghost danger small" onClick={() => setSure(true)}>Delete deck</button>
      )}
    </>
  );
}

function Study({ deck, cram, update, done }: { deck: Deck; cram: boolean; update: (fn: (d: Deck) => Deck) => void; done: () => void }) {
  // The session queue is fixed when it starts; missed cards go to the back.
  const [queue, setQueue] = useState<string[]>(() => {
    const now = Date.now();
    if (cram) {
      // Weakest first: never-seen cards, then the lowest predicted recall.
      const score = (c: Card) => (isNew(c) ? -1 : recallNow(c, now) ?? 0);
      return [...deck.cards].sort((a, b) => score(a) - score(b)).map((c) => c.id);
    }
    const due = deck.cards.filter((c) => isDue(c, now)).sort((a, b) => a.due - b.due).map((c) => c.id);
    const fresh = deck.cards.filter(isNew).slice(0, NEW_PER_SESSION).map((c) => c.id);
    return [...due, ...fresh];
  });
  const [total] = useState(queue.length);
  const [flipped, setFlipped] = useState(false);
  const [right, setRight] = useState(0);
  const card = deck.cards.find((c) => c.id === queue[0]);

  const retention = deck.retention ?? 0.9;
  const outcomes = card ? preview(card, retention) : null;
  const grade = (i: number) => {
    if (!card || !outcomes) return;
    earned("card");
    if (cram) {
      // Cram leaves the schedule alone: a miss comes back at the end.
      if (inTauri) call("focus_card").catch(() => {});
      setQueue((q) => (i === 0 ? [...q.slice(1), q[0]] : q.slice(1)));
      if (i > 0) setRight((r) => r + 1);
      setFlipped(false);
      return;
    }
    const g = (i + 1) as Grade;
    const next = outcomes[g];
    if (inTauri) call("focus_card").catch(() => {}); // for the peak-hours heatmap
    update((d) => ({ ...d, cards: d.cards.map((c) => (c.id === card.id ? next : c)) }));
    // Still in a short learning step: it comes back later this session.
    setQueue((q) => (next.ivl === 0 ? [...q.slice(1), q[0]] : q.slice(1)));
    if (next.ivl > 0) setRight((r) => r + 1);
    setFlipped(false);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && ["1", "2", "3", "4"].includes(e.key)) grade(+e.key - 1);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  if (!card) {
    return (
      <div className="empty">
        <Px id="sparkle" size={48} />
        <b>Session done!</b>
        {total} card{total === 1 ? "" : "s"} reviewed.
        <div className="sp" />
        <button className="btn pri" onClick={done}>Back to deck</button>
      </div>
    );
  }

  return (
    <>
      <div className="row">
        <button className="btn ghost" onClick={done}>‹ {deck.name}</button>
        <span className="grow" />
        <span className="small muted num">{Math.min(right, total)} / {total}</span>
      </div>
      <div className="bar-top" style={{ marginTop: 8 }}><i style={{ width: `${(Math.min(right, total) / Math.max(1, total)) * 100}%` }} /></div>
      <div className={`flip ${flipped ? "back" : ""}`} onClick={() => setFlipped(!flipped)}>
        <div className="inner">
          <div className="face"><small>{cram ? "Cram" : isNew(card) ? "New" : "Question"}</small><Face c={card} back={false} /></div>
          <div className="face b"><small>Answer</small><Face c={card} back={true} /></div>
        </div>
      </div>
      {flipped ? (
        <div className="grades">
          {["Again", "Hard", "Good", "Easy"].map((l, i) => (
            <button key={l} className={`g${i}`} onClick={() => grade(i)}>{l}<small>{cram ? (i === 0 ? "again soon" : "next") : outcomes ? label(outcomes[(i + 1) as Grade]) : ""}</small></button>
          ))}
        </div>
      ) : (
        <button className="btn pri big" style={{ width: "100%" }} onClick={() => setFlipped(true)}>Show answer</button>
      )}
      <p className="ref" style={{ textAlign: "center" }}><kbd>Space</kbd> flip · <kbd>1</kbd>–<kbd>4</kbd> grade</p>
    </>
  );
}
