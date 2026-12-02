/** Writing tools with no AI: diff, speech time, regex, citations, dictionary, teleprompter, PDF tables. */
import { useEffect, useMemo, useRef, useState } from "react";
import { call } from "../shared";
import { baseOf, clamp, copy, CopyBtn, Picker, Seg, useStatus } from "./util";

// ================================================================ 16. Text diff

type Op = { op: 0 | 1 | -1; v: string };

/** Myers' diff with the shared start and end trimmed first. */
export function diff(a: string[], b: string[]): Op[] | null {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e);
  const n = A.length, m = B.length, max = n + m;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let D = -1;
  for (let d = 0; d <= max; d++) {
    if (d > 4000) return null; // far too different to show usefully
    trace.push(v.slice(max - d + 1, max + d + 2)); // k in [-d..d] lives at k+d
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]) ? v[max + k + 1] : v[max + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) x++, y++;
      v[max + k] = x;
      if (x >= n && y >= m) {
        D = d;
        break;
      }
    }
    if (D >= 0) break;
  }
  const mid: Op[] = [];
  let x = n, y = m;
  for (let d = D; d > 0; d--) {
    const t = trace[d];
    const at = (k: number) => t[k + d];
    const k = x - y;
    const pk = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const px = at(pk), py = px - pk;
    while (x > px && y > py) mid.push({ op: 0, v: A[--x] }), y--;
    if (x === px) mid.push({ op: 1, v: B[--y] });
    else mid.push({ op: -1, v: A[--x] });
  }
  while (x > 0 && y > 0) mid.push({ op: 0, v: A[--x] }), y--;
  mid.reverse();
  return [...a.slice(0, s).map((v) => ({ op: 0 as const, v })), ...mid, ...a.slice(a.length - e).map((v) => ({ op: 0 as const, v }))];
}

export function Diff() {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [by, setBy] = useState<"word" | "line" | "char">("word");
  const [ignoreCase, setIgnoreCase] = useState(false);
  const ops = useMemo(() => {
    const split = (s: string) => (by === "line" ? s.split(/(?<=\n)/) : by === "char" ? [...s] : s.split(/(\s+)/).filter(Boolean));
    const norm = (s: string) => (ignoreCase ? s.toLowerCase() : s);
    const A = split(a), B = split(b);
    const r = diff(A.map(norm), B.map(norm));
    if (!r) return null;
    // Map back to the real text (case kept).
    let i = 0, j = 0;
    return r.map((o) => ({ op: o.op, v: o.op === 1 ? B[j++] : (j += o.op === 0 ? 1 : 0, A[i++]) }));
  }, [a, b, by, ignoreCase]);
  const added = ops?.filter((o) => o.op === 1 && o.v.trim()).length ?? 0, removed = ops?.filter((o) => o.op === -1 && o.v.trim()).length ?? 0;
  return (
    <>
      <div className="kit-row2">
        <textarea className="kit-out" style={{ whiteSpace: "pre-wrap" }} placeholder="Before" value={a} onChange={(e) => setA(e.target.value)} />
        <textarea className="kit-out" style={{ whiteSpace: "pre-wrap" }} placeholder="After" value={b} onChange={(e) => setB(e.target.value)} />
      </div>
      <div className="row wrap">
        <Seg value={by} set={setBy} opts={[["word", "Words"], ["line", "Lines"], ["char", "Letters"]]} />
        <label className="small"><input type="checkbox" checked={ignoreCase} onChange={(e) => setIgnoreCase(e.target.checked)} /> ignore case</label>
        {ops && (a || b) && <span className="small muted">+{added} −{removed} {by === "word" ? "words" : by === "line" ? "lines" : "letters"}</span>}
      </div>
      {ops === null ? <p className="small">These are too different to compare usefully.</p> : (a || b) && (
        <div className="kit-diff card" style={{ whiteSpace: "pre-wrap", userSelect: "text", padding: 10, maxHeight: 360, overflow: "auto" }}>
          {ops.map((o, k) => (o.op === 1 ? <ins key={k}>{o.v}</ins> : o.op === -1 ? <del key={k}>{o.v}</del> : <span key={k}>{o.v}</span>))}
        </div>
      )}
    </>
  );
}

// ================================================================ 17. Speech time and readability

function syllables(w: string) {
  w = w.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  return Math.max(1, (w.match(/[aeiouy]{1,2}/g) ?? []).length);
}

export function Speech() {
  const [t, setT] = useState("");
  const [wpm, setWpm] = useState(140);
  const s = useMemo(() => {
    const words = t.match(/[\p{L}\p{N}'’-]+/gu) ?? [];
    const sentences = t.split(/(?<=[.!?])\s+|\n{2,}/).map((x) => x.trim()).filter((x) => /\p{L}/u.test(x));
    const syl = words.reduce((n, w) => n + syllables(w), 0);
    const W = words.length || 1, S = sentences.length || 1;
    const ease = 206.835 - 1.015 * (W / S) - 84.6 * (syl / W);
    const grade = 0.39 * (W / S) + 11.8 * (syl / W) - 15.59;
    const long = sentences.map((x) => ({ x, n: (x.match(/[\p{L}\p{N}'’-]+/gu) ?? []).length })).filter((x) => x.n > 25).sort((a, b) => b.n - a.n);
    const hard = words.filter((w) => syllables(w) >= 4).length;
    return { words: words.length, sentences: sentences.length, chars: t.length, ease, grade, long, hard, paras: t.split(/\n\s*\n/).filter((p) => p.trim()).length };
  }, [t]);
  const secs = (s.words / wpm) * 60;
  const fmt = (x: number) => `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, "0")}`;
  const easeWord = s.ease >= 80 ? "very easy" : s.ease >= 60 ? "plain English" : s.ease >= 50 ? "fairly hard" : s.ease >= 30 ? "hard (university)" : "very hard (academic)";
  return (
    <>
      <textarea className="kit-out" style={{ minHeight: 160, whiteSpace: "pre-wrap" }} placeholder="Paste your talk, essay or answer…" value={t} onChange={(e) => setT(e.target.value)} />
      <div className="kit-big">{fmt(secs)}</div>
      <div className="row wrap" style={{ justifyContent: "center" }}>
        <label className="small">Speaking at <input type="range" min={100} max={200} value={wpm} onChange={(e) => setWpm(+e.target.value)} /> {wpm} words/min</label>
        <span className="small muted">(slow 110 · talk 140 · fast 170)</span>
      </div>
      <table className="kit-table">
        <tbody>
          <tr><td>Words</td><td><b>{s.words.toLocaleString()}</b></td><td>Characters</td><td><b>{s.chars.toLocaleString()}</b></td></tr>
          <tr><td>Sentences</td><td><b>{s.sentences}</b></td><td>Paragraphs</td><td><b>{s.paras}</b></td></tr>
          <tr><td>Reading ease</td><td><b>{s.words ? Math.round(s.ease) : "–"}</b> <span className="muted">{s.words ? easeWord : ""}</span></td><td>School grade</td><td><b>{s.words ? Math.max(0, s.grade).toFixed(1) : "–"}</b></td></tr>
          <tr><td>Silent reading</td><td><b>{fmt((s.words / 238) * 60)}</b></td><td>Long words</td><td><b>{s.hard}</b></td></tr>
        </tbody>
      </table>
      {s.long.length > 0 && (
        <>
          <h3>Long sentences (over 25 words)</h3>
          {s.long.slice(0, 8).map((x, i) => <p key={i} className="small"><b>{x.n}</b> · {x.x}</p>)}
        </>
      )}
    </>
  );
}

// ================================================================ 18. Regex lab

const CHEATS: [string, string][] = [["\\d", "digit"], ["\\w", "letter/digit/_"], ["\\s", "space"], ["\\b", "word edge"], [".", "any"], ["*", "0+"], ["+", "1+"], ["?", "optional"], ["{2,4}", "2 to 4"], ["[abc]", "one of"], ["[^abc]", "not"], ["(…)", "group"], ["(?<name>…)", "named"], ["a|b", "or"], ["^ $", "start/end"], ["(?=…)", "followed by"]];

export function RegexLab() {
  const [pat, setPat] = useState("(\\d{1,2})/(\\d{1,2})/(\\d{4})");
  const [flags, setFlags] = useState("gi");
  const [text, setText] = useState("Exam on 12/5/2026, resit 3/9/2026.");
  const [rep, setRep] = useState("$3-$2-$1");
  const r = useMemo(() => {
    try {
      const re = new RegExp(pat, flags.includes("g") ? flags : flags + "g");
      const ms = [...text.matchAll(re)].slice(0, 1000);
      return { re, ms, err: "" };
    } catch (e) {
      return { re: null, ms: [], err: (e as Error).message };
    }
  }, [pat, flags, text]);
  const parts: React.ReactNode[] = [];
  let at = 0;
  r.ms.forEach((m, i) => {
    if (m.index! > at) parts.push(text.slice(at, m.index));
    parts.push(<mark key={i} className="kit-mark" title={m.slice(1).map((g, j) => `$${j + 1}: ${g ?? ""}`).join("\n")}>{m[0] || "∅"}</mark>);
    at = m.index! + m[0].length;
  });
  parts.push(text.slice(at));
  const replaced = r.re ? text.replace(r.re, rep) : "";
  return (
    <>
      <div className="row">
        <code>/</code>
        <input className="grow" style={{ fontFamily: "ui-monospace, monospace" }} value={pat} onChange={(e) => setPat(e.target.value)} spellCheck={false} />
        <code>/</code>
        <input style={{ width: 52, fontFamily: "ui-monospace, monospace" }} value={flags} onChange={(e) => setFlags(e.target.value.replace(/[^gimsuy]/g, ""))} title="g all · i any case · m per line · s dot matches newline" />
      </div>
      {r.err && <p className="small" style={{ color: "var(--tomato)" }}>{r.err}</p>}
      <div className="chips" style={{ margin: "6px 0" }}>
        {CHEATS.map(([c, d]) => <button key={c} className="chip" title={d} onClick={() => setPat(pat + c.replace("…", ""))}><code>{c}</code> <span className="muted">{d}</span></button>)}
      </div>
      <textarea className="kit-out" style={{ whiteSpace: "pre-wrap", minHeight: 90 }} value={text} onChange={(e) => setText(e.target.value)} />
      <p className="small muted">{r.ms.length} match{r.ms.length === 1 ? "" : "es"}</p>
      <div className="card" style={{ whiteSpace: "pre-wrap", padding: 10, userSelect: "text" }}>{parts}</div>
      {r.ms.length > 0 && r.ms[0].length > 1 && (
        <table className="kit-table">
          <thead><tr><th>#</th><th>Match</th>{r.ms[0].slice(1).map((_, j) => <th key={j}>${j + 1}</th>)}</tr></thead>
          <tbody>{r.ms.slice(0, 50).map((m, i) => <tr key={i}><td>{i + 1}</td><td>{m[0]}</td>{m.slice(1).map((g, j) => <td key={j}>{g}</td>)}</tr>)}</tbody>
        </table>
      )}
      <div className="sp" />
      <div className="row">
        <span className="small">Replace with</span>
        <input className="grow" value={rep} onChange={(e) => setRep(e.target.value)} />
        <CopyBtn text={replaced} />
      </div>
      <div className="card small" style={{ whiteSpace: "pre-wrap", padding: 10, userSelect: "text" }}>{replaced}</div>
    </>
  );
}

// ================================================================ 19. Citation / BibTeX formatter

type Bib = { type: string; key: string; f: Record<string, string> };

function parseBib(src: string): Bib[] {
  const out: Bib[] = [];
  const re = /@(\w+)\s*\{\s*([^,\s]*)\s*,/g;
  for (let m; (m = re.exec(src)); ) {
    if (/^(comment|string|preamble)$/i.test(m[1])) continue;
    let i = re.lastIndex;
    const f: Record<string, string> = {};
    for (;;) {
      const fm = /^\s*([\w-]+)\s*=\s*/.exec(src.slice(i));
      if (!fm) break;
      i += fm[0].length;
      let v = "";
      if (src[i] === "{") {
        let depth = 0, j = i;
        for (; j < src.length; j++) {
          if (src[j] === "{") depth++;
          else if (src[j] === "}" && --depth === 0) break;
        }
        v = src.slice(i + 1, j);
        i = j + 1;
      } else if (src[i] === '"') {
        const j = src.indexOf('"', i + 1);
        v = src.slice(i + 1, j);
        i = j + 1;
      } else {
        const mm = /^[^,}\s]+/.exec(src.slice(i))!;
        v = mm[0];
        i += v.length;
      }
      f[fm[1].toLowerCase()] = v.replace(/[{}]/g, "").replace(/\\&/g, "&").replace(/~/g, " ").replace(/\s+/g, " ").trim();
      const c = /^\s*,/.exec(src.slice(i));
      if (!c) break;
      i += c[0].length;
    }
    out.push({ type: m[1].toLowerCase(), key: m[2], f });
    re.lastIndex = i;
  }
  return out;
}

type Person = { last: string; first: string };
const people = (s = ""): Person[] =>
  s.split(/\s+and\s+/i).filter(Boolean).map((p) => {
    if (p.includes(",")) {
      const [last, first] = p.split(",").map((x) => x.trim());
      return { last, first: first ?? "" };
    }
    const w = p.trim().split(/\s+/);
    return { last: w.pop() ?? "", first: w.join(" ") };
  });
const initials = (first: string, dots = true) => first.split(/[\s-]+/).filter(Boolean).map((n) => n[0] + (dots ? "." : "")).join(dots ? " " : "");

function cite(b: Bib, style: string): string {
  const f = b.f;
  const au = people(f.author || f.editor);
  const year = f.year || (f.date ?? "").slice(0, 4) || "n.d.";
  const title = f.title ?? "";
  const where = f.journal || f.journaltitle || f.booktitle || "";
  const vol = f.volume ?? "", num = f.number || f.issue || "", pages = (f.pages ?? "").replace(/-+/g, "–");
  const doi = f.doi ? `https://doi.org/${f.doi.replace(/^https?:\/\/doi.org\//, "")}` : f.url ?? "";
  const pub = f.publisher ?? "";
  const book = b.type === "book";
  const list = (xs: string[], amp: string) => (xs.length <= 1 ? xs.join("") : xs.length === 2 ? `${xs[0]} ${amp} ${xs[1]}` : `${xs.slice(0, -1).join(", ")}, ${amp} ${xs[xs.length - 1]}`);
  if (style === "apa") {
    const names = au.length > 20 ? [...au.slice(0, 19), au[au.length - 1]] : au;
    const a = list(names.map((p) => `${p.last}, ${initials(p.first)}`), "&");
    const src = book ? `${pub}.` : `${where}${vol ? `, ${vol}` : ""}${num ? `(${num})` : ""}${pages ? `, ${pages}` : ""}.`;
    return `${a} (${year}). ${title}. ${src}${doi ? ` ${doi}` : ""}`.replace(/\.\./g, ".");
  }
  if (style === "mla") {
    const a = au.length === 0 ? "" : au.length === 1 ? `${au[0].last}, ${au[0].first}. ` : au.length === 2 ? `${au[0].last}, ${au[0].first}, and ${au[1].first} ${au[1].last}. ` : `${au[0].last}, ${au[0].first}, et al. `;
    if (book) return `${a}${title}. ${pub}, ${year}.`;
    return `${a}“${title}.” ${where}${vol ? `, vol. ${vol}` : ""}${num ? `, no. ${num}` : ""}, ${year}${pages ? `, pp. ${pages}` : ""}.${doi ? ` ${doi.replace(/^https?:\/\//, "")}.` : ""}`;
  }
  if (style === "vancouver") {
    const a = (au.length > 6 ? [...au.slice(0, 6).map((p) => `${p.last} ${initials(p.first, false)}`), "et al"] : au.map((p) => `${p.last} ${initials(p.first, false)}`)).join(", ");
    if (book) return `${a}. ${title}. ${f.address ? `${f.address}: ` : ""}${pub}; ${year}.`;
    return `${a}. ${title}. ${f.journal_abbrev || where}. ${year}${vol ? `;${vol}` : ""}${num ? `(${num})` : ""}${pages ? `:${pages}` : ""}.${f.doi ? ` doi:${f.doi}` : ""}`;
  }
  if (style === "harvard") {
    const a = list(au.map((p) => `${p.last}, ${initials(p.first)}`), "and");
    if (book) return `${a} (${year}) ${title}. ${f.address ? `${f.address}: ` : ""}${pub}.`;
    return `${a} (${year}) '${title}', ${where}${vol ? `, ${vol}` : ""}${num ? `(${num})` : ""}${pages ? `, pp. ${pages}` : ""}.${doi ? ` Available at: ${doi}.` : ""}`;
  }
  // Chicago (notes-bibliography)
  const a = au.length === 0 ? "" : `${au[0].last}, ${au[0].first}${au.length > 1 ? `, ${list(au.slice(1).map((p) => `${p.first} ${p.last}`), "and")}` : ""}. `;
  if (book) return `${a}${title}. ${f.address ? `${f.address}: ` : ""}${pub}, ${year}.`;
  return `${a}“${title}.” ${where} ${vol}${num ? `, no. ${num}` : ""} (${year})${pages ? `: ${pages}` : ""}.${doi ? ` ${doi}.` : ""}`;
}

export function Cite() {
  const [src, setSrc] = useState("@article{harvey1628,\n  author = {Harvey, William and Smith, Jane A.},\n  title = {On the motion of the heart and blood},\n  journal = {Journal of Anatomy},\n  year = {1628},\n  volume = {12}, number = {3}, pages = {45--67},\n  doi = {10.1000/xyz123}\n}");
  const [style, setStyle] = useState<"apa" | "mla" | "vancouver" | "harvard" | "chicago">("apa");
  const [sort, setSort] = useState(true);
  const bibs = useMemo(() => parseBib(src), [src]);
  const lines = bibs.map((b) => cite(b, style));
  const ordered = style === "vancouver" || !sort ? lines : [...lines].sort((a, b) => a.localeCompare(b));
  const text = ordered.map((l, i) => (style === "vancouver" ? `${i + 1}. ${l}` : l)).join("\n");
  return (
    <>
      <p className="small muted">Paste BibTeX (from Google Scholar, Zotero, PubMed or a journal's “Cite” button).</p>
      <textarea className="kit-out" style={{ minHeight: 130 }} value={src} onChange={(e) => setSrc(e.target.value)} spellCheck={false} />
      <div className="row wrap">
        <Seg value={style} set={setStyle} opts={[["apa", "APA 7"], ["mla", "MLA 9"], ["vancouver", "Vancouver"], ["harvard", "Harvard"], ["chicago", "Chicago"]]} />
        {style !== "vancouver" && <label className="small"><input type="checkbox" checked={sort} onChange={(e) => setSort(e.target.checked)} /> A–Z</label>}
      </div>
      <p className="small muted">{bibs.length} reference{bibs.length === 1 ? "" : "s"}. Check italics after pasting: journal and book titles are usually italic.</p>
      <div className="card" style={{ padding: 10, userSelect: "text" }}>
        {ordered.map((l, i) => <p key={i} className="small" style={{ paddingLeft: 18, textIndent: -18 }}>{style === "vancouver" ? `${i + 1}. ` : ""}{l}</p>)}
      </div>
      <CopyBtn text={text} label="Copy all" />
    </>
  );
}

// ================================================================ 20. Offline dictionary and thesaurus

type DEntry = { word: string; phonetic?: string; groups: { pos: string; defs: { def: string; example?: string; synonyms: string[] }[] }[]; source: string };

export function Dictionary() {
  const [q, setQ] = useState("");
  const [e, setE] = useState<DEntry | null>(null);
  const [msg, setMsg] = useState("");
  const [hist, setHist] = useState<string[]>([]);
  const look = async (w: string) => {
    w = w.trim();
    if (!w) return;
    setQ(w);
    setMsg("Looking up…");
    try {
      const r = await call<DEntry | null>("dict_define", { word: w, full: false });
      setE(r);
      setMsg(r ? "" : `No entry for “${w}”.`);
      if (r) setHist((h) => [w, ...h.filter((x) => x !== w)].slice(0, 12));
    } catch (x) {
      setE(null);
      setMsg(String(x));
    }
  };
  const syns = e ? [...new Set(e.groups.flatMap((g) => g.defs.flatMap((d) => d.synonyms)))].filter((s) => s.toLowerCase() !== e.word.toLowerCase()) : [];
  return (
    <>
      <div className="row">
        <input className="grow" placeholder="Type a word and press Enter" value={q} onChange={(x) => setQ(x.target.value)} onKeyDown={(x) => x.key === "Enter" && look(q)} autoFocus />
        <button className="btn pri" onClick={() => look(q)}>Look up</button>
      </div>
      <p className="small muted">WordNet, kept on this laptop (about 10 MB, fetched once the first time).</p>
      {hist.length > 1 && <div className="chips">{hist.map((h) => <button key={h} className="chip" onClick={() => look(h)}>{h}</button>)}</div>}
      {msg && <p className="small">{msg}</p>}
      {e && (
        <>
          <h2 style={{ margin: "8px 0 0" }}>{e.word} {e.phonetic && <span className="small muted">{e.phonetic}</span>}</h2>
          {e.groups.map((g, i) => (
            <div key={i}>
              <h3 className="muted" style={{ fontStyle: "italic" }}>{g.pos}</h3>
              <ol style={{ margin: 0, paddingLeft: 20 }}>
                {g.defs.map((d, j) => (
                  <li key={j} className="small" style={{ marginBottom: 4 }}>
                    {d.def}
                    {d.example && <div className="muted">“{d.example}”</div>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {syns.length > 0 && (
            <>
              <h3>Similar words</h3>
              <div className="chips">{syns.slice(0, 40).map((s) => <button key={s} className="chip" title="Click to look up, right-click to copy" onClick={() => look(s)} onContextMenu={(x) => { x.preventDefault(); copy(s); }}>{s}</button>)}</div>
            </>
          )}
        </>
      )}
    </>
  );
}

// ================================================================ 21. Floating teleprompter

export function Prompter() {
  const [script, setScript] = useState(() => localStorage.getItem("kiwi.prompter") ?? "");
  const [run, setRun] = useState(false);
  const [show, setShow] = useState(false);
  const [wpm, setWpm] = useState(140);
  const [size, setSize] = useState(30);
  const [mirror, setMirror] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => localStorage.setItem("kiwi.prompter", script), [script]);
  useEffect(() => {
    if (!run || !show) return;
    let raf = 0, last = performance.now(), acc = 0;
    const el = box.current!;
    // Words per minute → pixels per second using this script's own density.
    const words = Math.max(1, (script.match(/\S+/g) ?? []).length);
    const pps = () => ((el.scrollHeight - el.clientHeight) / ((words / wpm) * 60)) || 20;
    const step = (t: number) => {
      acc += ((t - last) / 1000) * pps();
      last = t;
      if (acc >= 1) {
        el.scrollTop += Math.floor(acc);
        acc -= Math.floor(acc);
      }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) setRun(false);
      else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [run, show, wpm, script]);
  useEffect(() => {
    if (!show) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === " ") (e.preventDefault(), setRun((r) => !r));
      else if (e.key === "ArrowUp") (e.preventDefault(), setWpm((w) => clamp(w + 10, 60, 260)));
      else if (e.key === "ArrowDown") (e.preventDefault(), setWpm((w) => clamp(w - 10, 60, 260)));
      else if (e.key === "Escape") (setRun(false), setShow(false));
      else if (e.key === "Home" && box.current) box.current.scrollTop = 0;
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [show]);
  if (show)
    return (
      <>
        <div className="row wrap">
          <button className="btn pri" onClick={() => setRun(!run)}>{run ? "Pause" : "Play"}</button>
          <button className="btn ghost" onClick={() => { if (box.current) box.current.scrollTop = 0; }}>Top</button>
          <span className="small">{wpm} wpm</span>
          <button className="btn ghost" onClick={() => setShow(false)}>Edit</button>
        </div>
        <div ref={box} className="kit-prompter" style={{ fontSize: size, transform: mirror ? "scaleX(-1)" : undefined, overflowY: "auto", scrollbarWidth: "none" }}>{script}</div>
        <p className="small muted">Space: play/pause · ↑↓ speed · Home: back to top · Esc: edit. Pop this tool out to float it over your camera app.</p>
      </>
    );
  return (
    <>
      <textarea className="kit-out" style={{ minHeight: 200, whiteSpace: "pre-wrap" }} placeholder="Paste what you'll say…" value={script} onChange={(e) => setScript(e.target.value)} />
      <div className="row wrap">
        <label className="small">Speed <input type="range" min={60} max={260} step={5} value={wpm} onChange={(e) => setWpm(+e.target.value)} /> {wpm} wpm</label>
        <label className="small">Text <input type="range" min={18} max={64} value={size} onChange={(e) => setSize(+e.target.value)} /></label>
        <label className="small"><input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} /> mirror</label>
      </div>
      <button className="btn pri" disabled={!script.trim()} onClick={() => { setShow(true); setRun(true); }}>Start</button>
    </>
  );
}

// ================================================================ 33. PDF table → TSV

type Word = { x: number; y: number; w: number; h: number; t: string };
type Words = { width: number; height: number; pages: number; words: Word[] };

/** Lines by baseline, columns by the gaps that run down the whole selection. */
function toTable(ws: Word[]): string[][] {
  if (!ws.length) return [];
  const hs = ws.map((w) => w.h).sort((a, b) => a - b);
  const mh = hs[hs.length >> 1] || 8;
  const sorted = [...ws].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const lines: Word[][] = [];
  for (const w of sorted) {
    const mid = w.y + w.h / 2;
    const l = lines[lines.length - 1];
    if (l && Math.abs(l[0].y + l[0].h / 2 - mid) < mh * 0.6) l.push(w);
    else lines.push([w]);
  }
  // Column breaks: x ranges no word covers, wider than a space.
  const lo = Math.min(...ws.map((w) => w.x)), hi = Math.max(...ws.map((w) => w.x + w.w));
  const res = 1;
  const cover = new Uint8Array(Math.ceil(hi - lo) + 2);
  for (const w of ws) for (let x = Math.floor(w.x - lo); x < Math.ceil(w.x + w.w - lo); x += res) cover[x] = 1;
  const breaks: number[] = [];
  let run = 0;
  for (let x = 0; x < cover.length; x++) {
    if (!cover[x]) run++;
    else {
      if (run >= mh * 0.9 && x - run > 0) breaks.push(lo + x - run / 2);
      run = 0;
    }
  }
  return lines.map((l) => {
    const cells: string[] = Array(breaks.length + 1).fill("");
    for (const w of l.sort((a, b) => a.x - b.x)) {
      const c = breaks.filter((b) => b < w.x + w.w / 2).length;
      cells[c] = cells[c] ? `${cells[c]} ${w.t}` : w.t;
    }
    return cells;
  });
}

export function PdfTable() {
  const [path, setPath] = useState("");
  const [page, setPage] = useState(1);
  const [img, setImg] = useState("");
  const [data, setData] = useState<Words | null>(null);
  const [box, setBox] = useState<number[] | null>(null);
  const drag = useRef<number[] | null>(null);
  const st = useStatus();
  useEffect(() => {
    if (!path) return;
    setBox(null);
    st.run(async () => {
      const [t, w] = await Promise.all([call<{ url: string }>("pdf_thumb", { path, page }), call<Words>("pdf_words", { path, page })]);
      setImg(t.url);
      setData(w);
      return w.words.length ? "Drag a box around the table." : "No text on this page (a scan). Run it through OCR first.";
    });
  }, [path, page]);
  const inside = data ? (box ? data.words.filter((w) => w.x + w.w / 2 >= box[0] && w.x + w.w / 2 <= box[2] && w.y + w.h / 2 >= box[1] && w.y + w.h / 2 <= box[3]) : data.words) : [];
  const table = useMemo(() => toTable(inside), [inside.length, box?.join()]);
  const tsv = table.map((r) => r.join("\t")).join("\n");
  const pt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * data!.width, ((e.clientY - r.top) / r.height) * data!.height];
  };
  return (
    <>
      <Picker label={path ? baseOf(path) : "Pick a PDF"} kind="file" exts={["pdf"]} onPick={(p) => { setPath(p[0]); setPage(1); }} />
      {data && (
        <>
          <div className="row">
            <button className="btn ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button>
            <span className="small">Page <input type="number" style={{ width: 54 }} value={page} min={1} max={data.pages} onChange={(e) => setPage(clamp(+e.target.value, 1, data.pages))} /> of {data.pages}</span>
            <button className="btn ghost" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>›</button>
            {box && <button className="btn ghost" onClick={() => setBox(null)}>Whole page</button>}
          </div>
          {st.view}
          <div style={{ position: "relative", cursor: "crosshair", touchAction: "none", userSelect: "none", maxWidth: 460 }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = pt(e); setBox(null); }}
            onPointerMove={(e) => { if (drag.current) { const p = pt(e), a = drag.current; setBox([Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])]); } }}
            onPointerUp={() => (drag.current = null)}>
            <img src={img} alt="" draggable={false} style={{ width: "100%", display: "block", border: "2px solid var(--line)" }} />
            {box && <div style={{ position: "absolute", left: `${(box[0] / data.width) * 100}%`, top: `${(box[1] / data.height) * 100}%`, width: `${((box[2] - box[0]) / data.width) * 100}%`, height: `${((box[3] - box[1]) / data.height) * 100}%`, border: "2px solid #ff3b30", background: "#ff3b3018" }} />}
          </div>
          {table.length > 0 && (
            <>
              <div className="row"><CopyBtn label="Copy for Excel" text={tsv} /><span className="small muted">{table.length} rows × {table[0]?.length ?? 0} columns</span></div>
              <div style={{ overflow: "auto", maxHeight: 280 }}>
                <table className="kit-table"><tbody>{table.slice(0, 200).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
