// Scope, Shade, Spaces and Clip: small desk tools that work on the rest of
// the screen. The heavy lifting is in src-tauri/src/lens.rs and desk.rs;
// nothing here polls or runs while the tab is closed.
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { call, inTauri, uid, useStore } from "./shared";
import { Px } from "../shared/Px";

type Lens = { shade: boolean; dim: number; strip: boolean; stripH: number; guides: [boolean, number][]; measure: string };
const LENS0: Lens = { shade: false, dim: 55, strip: false, stripH: 90, guides: [], measure: "" };

/** The lens layer's state, live, and a setter that sends a change to it. */
function useLens() {
  const [l, setL] = useState<Lens>(LENS0);
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    call<Lens>("lens_state").then(setL);
    listen<Lens>("lens://state", (e) => setL(e.payload)).then((u) => (off = u));
    return () => off?.();
  }, []);
  const set = (p: Partial<Lens>) => {
    const n = { ...l, ...p };
    setL(n);
    if (inTauri) call<Lens>("lens_mode", { lens: n }).then(setL).catch(() => {});
  };
  return [l, set] as const;
}

function Toggle({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="row toggle">
      <span className="grow">{children}</span>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
    </label>
  );
}

// ---------------------------------------------------------------- Scope

const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function hsl(h: string) {
  const [r, g, b] = hexRgb(h).map((x) => x / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let hue = 0;
  if (d) hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return `hsl(${Math.round((hue * 60 + 360) % 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

export function Scope() {
  const [lens, set] = useLens();
  const [colors, setColors] = useStore<string[]>("scope-colors", []);
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    listen<string>("scope://color", (e) => setColors((c) => [e.payload, ...c.filter((x) => x !== e.payload)].slice(0, 16))).then((u) => (off = u));
    return () => off?.();
  }, []);
  const open = (m: string) => call("lens_open", { measure: m });
  return (
    <>
      <h3>Measure the screen</h3>
      <p className="small muted">Kiwi lays a clear sheet over every screen. Press <kbd>Esc</kbd> to hand the mouse back.</p>
      <div className="row wrap">
        <button className="btn pri" onClick={() => open("ruler")}><Px id="scope" size={16} /> Ruler</button>
        <button className="btn" onClick={() => open("guide")}>Guides</button>
        <button className="btn" onClick={() => open("color")}>Eyedropper</button>
        {lens.guides.length > 0 && <button className="btn ghost" onClick={() => set({ guides: [] })}>Clear {lens.guides.length} guide{lens.guides.length === 1 ? "" : "s"}</button>}
      </div>
      <div className="sp" />
      <h3>Reading strip</h3>
      <Toggle on={lens.strip} set={(v) => set({ strip: v })}>A clear band follows your mouse; the rest of the screen dims, so long lines stop blurring together.</Toggle>
      {lens.strip && (
        <label className="row">
          <span className="small muted">Height</span>
          <input className="grow" type="range" min={40} max={260} step={10} value={lens.stripH} onChange={(e) => set({ stripH: +e.target.value })} />
        </label>
      )}
      <div className="sp" />
      <h3>Colours you picked</h3>
      {colors.length === 0 ? (
        <div className="empty"><b>None yet</b>Use the eyedropper; the colour is copied as you click.</div>
      ) : (
        <div className="list">
          {colors.map((c) => (
            <div key={c} className="row li">
              <span className="swatch" style={{ background: c, width: 22, height: 22 }} />
              <code className="grow">{c} · rgb({hexRgb(c).join(", ")}) · {hsl(c)}</code>
              <button className="btn ghost" onClick={() => call("clip_copy", { text: c })}>Copy</button>
              <button className="x" title="Forget" onClick={() => setColors((x) => x.filter((y) => y !== c))}>×</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Shade

export function Shade() {
  const [lens, set] = useLens();
  const [night, setNight] = useState(false);
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    call<boolean>("night_on").then(setNight);
    listen<boolean>("night://state", (e) => setNight(e.payload)).then((u) => (off = u));
    return () => off?.();
  }, []);
  return (
    <>
      <h3>Tunnel vision</h3>
      <Toggle on={lens.shade} set={(v) => set({ shade: v })}>Dim everything except the window you're working in. Switch windows and the light follows.</Toggle>
      {lens.shade && (
        <label className="row">
          <span className="small muted">Darkness</span>
          <input className="grow" type="range" min={20} max={90} step={5} value={lens.dim} onChange={(e) => set({ dim: +e.target.value })} />
          <span className="small">{lens.dim}%</span>
        </label>
      )}
      <div className="sp" />
      <h3>Night tint</h3>
      <Toggle on={night} set={() => call("night_toggle")}>A warm amber layer over bright pages. Colour, strength and a sunset schedule are in Settings, under Night.</Toggle>
      <div className="sp" />
      <p className="small muted">Both are see-through to clicks and cost almost nothing: Kiwi checks the active window five times a second, only while tunnel vision is on.</p>
    </>
  );
}

// ---------------------------------------------------------------- Spaces

type Win = { id: number; title: string; exe: string };
type Rule = { match: string; zone: string };
type Layout = { id: string; name: string; rules: Rule[] };

const ZONES: [string, string, [number, number, number, number]][] = [
  ["left", "Left half", [0, 0, 50, 100]],
  ["right", "Right half", [50, 0, 50, 100]],
  ["left60", "Left 60%", [0, 0, 60, 100]],
  ["right40", "Right 40%", [60, 0, 40, 100]],
  ["left3", "Left third", [0, 0, 33, 100]],
  ["mid3", "Middle third", [33, 0, 34, 100]],
  ["right3", "Right third", [67, 0, 33, 100]],
  ["left23", "Left two thirds", [0, 0, 67, 100]],
  ["right23", "Right two thirds", [33, 0, 67, 100]],
  ["top", "Top half", [0, 0, 100, 50]],
  ["bottom", "Bottom half", [0, 50, 100, 50]],
  ["tl", "Top left", [0, 0, 50, 50]],
  ["tr", "Top right", [50, 0, 50, 50]],
  ["bl", "Bottom left", [0, 50, 50, 50]],
  ["br", "Bottom right", [50, 50, 50, 50]],
  ["center", "Centre", [15, 8, 70, 84]],
  ["full", "Whole screen", [0, 0, 100, 100]],
];

const STARTERS: Layout[] = [
  { id: "book-anki", name: "Book + Anki", rules: [{ match: ".pdf", zone: "left60" }, { match: "anki", zone: "right40" }] },
  { id: "lecture-notes", name: "Lecture + notes", rules: [{ match: "youtube", zone: "left23" }, { match: "notion", zone: "right3" }] },
];

function Mini({ r }: { r: [number, number, number, number] }) {
  return (
    <span className="zone-mini">
      <i style={{ left: `${r[0]}%`, top: `${r[1]}%`, width: `${r[2]}%`, height: `${r[3]}%` }} />
    </span>
  );
}

const winName = (w: Win) => `${w.title.length > 60 ? w.title.slice(0, 58) + "…" : w.title} (${w.exe})`;
const matches = (w: Win, m: string) => !!m.trim() && `${w.title} ${w.exe}`.toLowerCase().includes(m.trim().toLowerCase());

export function Spaces() {
  const [wins, setWins] = useState<Win[]>([]);
  const [pick, setPick] = useState<number | null>(null);
  const [layouts, setLayouts, ready] = useStore<Layout[] | null>("spaces", null);
  const [msg, setMsg] = useState("");
  const list = layouts ?? STARTERS;
  const refresh = () => call<Win[]>("desk_windows").then((w) => {
    setWins(w);
    setPick((p) => (p != null && w.some((x) => x.id === p) ? p : w[0]?.id ?? null));
  });
  useEffect(() => {
    if (inTauri) refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  const snap = (zone: string) => pick != null && call("desk_snap", { id: pick, zone }).catch((e) => setMsg(String(e)));
  const apply = async (l: Layout) => {
    const fresh = await call<Win[]>("desk_windows");
    const missing: string[] = [];
    for (const r of l.rules) {
      const w = fresh.find((x) => matches(x, r.match));
      if (w) await call("desk_snap", { id: w.id, zone: r.zone }).catch(() => {});
      else missing.push(r.match);
    }
    setMsg(missing.length ? `Couldn't find a window for: ${missing.join(", ")}` : `${l.name} is set.`);
  };
  const edit = (id: string, fn: (l: Layout) => Layout) => setLayouts(list.map((l) => (l.id === id ? fn(l) : l)));
  if (!ready) return null;
  return (
    <>
      <h3>Snap a window</h3>
      <div className="row">
        <select className="grow" value={pick ?? ""} onChange={(e) => setPick(+e.target.value)}>
          {wins.map((w) => <option key={w.id} value={w.id}>{winName(w)}</option>)}
        </select>
        <button className="btn ghost" onClick={refresh} title="Refresh the list">Refresh</button>
      </div>
      <div className="zones">
        {ZONES.map(([id, name, r]) => (
          <button key={id} className="zone" title={name} onClick={() => snap(id)}><Mini r={r} /><span>{name}</span></button>
        ))}
      </div>
      {msg && <p className="small muted">{msg}</p>}
      <div className="sp" />
      <h3>Study layouts</h3>
      <p className="small muted">One click puts several windows in place. A window is found by words in its title or app name.</p>
      <div className="list">
        {list.map((l) => (
          <div key={l.id} className="stickyitem">
            <div className="row">
              <input className="grow" value={l.name} onChange={(e) => edit(l.id, (x) => ({ ...x, name: e.target.value }))} />
              <button className="btn pri" onClick={() => apply(l)}>Apply</button>
              <button className="x" title="Delete layout" onClick={() => setLayouts(list.filter((x) => x.id !== l.id))}>×</button>
            </div>
            {l.rules.map((r, i) => (
              <div key={i} className="row">
                <input className="grow" list="kiwi-wins" value={r.match} placeholder="Words in the title, e.g. .pdf" onChange={(e) => edit(l.id, (x) => ({ ...x, rules: x.rules.map((y, j) => (j === i ? { ...y, match: e.target.value } : y)) }))} />
                <select value={r.zone} onChange={(e) => edit(l.id, (x) => ({ ...x, rules: x.rules.map((y, j) => (j === i ? { ...y, zone: e.target.value } : y)) }))}>
                  {ZONES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
                <button className="x" title="Remove" onClick={() => edit(l.id, (x) => ({ ...x, rules: x.rules.filter((_, j) => j !== i) }))}>×</button>
              </div>
            ))}
            <button className="btn ghost" onClick={() => edit(l.id, (x) => ({ ...x, rules: [...x.rules, { match: "", zone: "right" }] }))}>＋ Window</button>
          </div>
        ))}
      </div>
      <datalist id="kiwi-wins">{wins.map((w) => <option key={w.id} value={w.exe} label={w.title} />)}</datalist>
      <div className="sp" />
      <button className="btn" onClick={() => setLayouts([...list, { id: uid(), name: "New layout", rules: [{ match: "", zone: "left" }, { match: "", zone: "right" }] }])}>＋ Layout</button>
    </>
  );
}

// ---------------------------------------------------------------- Clip

type ClipState = { on: boolean; history: string[]; stack: string[]; key: string };

const TRACKERS = /^(utm_|fbclid$|gclid$|dclid$|gbraid$|wbraid$|msclkid$|yclid$|mc_|igshid$|igsh$|si$|ref$|ref_src$|ref_url$|spm$|_hs|vero_|oly_|rb_clickid$|s_cid$|trk|__s$|feature$)/i;

/** Strips tracking bits from every link in the text. */
export function cleanLinks(t: string) {
  return t.replace(/https?:\/\/[^\s<>"']+/g, (raw) => {
    try {
      let u = new URL(raw);
      // Google / Facebook redirect wrappers.
      const inner = (u.hostname.includes("google.") && u.pathname === "/url" && (u.searchParams.get("q") || u.searchParams.get("url"))) || (u.hostname.endsWith("facebook.com") && u.pathname === "/l.php" && u.searchParams.get("u"));
      if (inner) u = new URL(inner);
      [...u.searchParams.keys()].forEach((k) => TRACKERS.test(k) && u.searchParams.delete(k));
      if (u.hostname.includes("amazon.")) u.pathname = u.pathname.replace(/\/ref=[^/]*$/, "");
      let s = u.toString();
      if (!u.search && s.endsWith("?")) s = s.slice(0, -1);
      return s;
    } catch {
      return raw;
    }
  });
}

/** Text copied out of a PDF: joins broken lines and hyphenated words, keeps paragraphs. */
export function unwrap(t: string) {
  return t
    .replace(/\r/g, "")
    .replace(/[ﬁ]/g, "fi")
    .replace(/[ﬂ]/g, "fl")
    .replace(/(\w)-\n(\w)/g, "$1$2")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}

/** Plain, tidy text: straight quotes, single spaces, no stray bullets. */
export function tidy(t: string) {
  return t
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/ /g, " ")
    .split("\n")
    .map((l) => l.replace(/^\s*[•▪◦·●○■□]\s*/, "- ").replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();
}

export function Clip() {
  const [st, setSt] = useState<ClipState>({ on: false, history: [], stack: [], key: "Ctrl+Alt+V" });
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    call<ClipState>("clip_state").then(setSt);
    listen<ClipState>("clip://state", (e) => setSt(e.payload)).then((u) => (off = u));
    return () => off?.();
  }, []);
  const flash = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(""), 2200);
  };
  const clean = async (fn: (t: string) => string, what: string) => {
    const t = await call<string | null>("clip_read");
    if (!t) return flash("The clipboard has no text.");
    const n = fn(t);
    if (n === t) return flash(`Nothing to ${what}.`);
    await call("clip_copy", { text: n });
    flash(`Done. Paste it anywhere.`);
  };
  const stack = (items: string[]) => call("clip_stack", { items }).catch((e) => flash(String(e)));
  return (
    <>
      <h3>Clean what you copied</h3>
      <div className="row wrap">
        <button className="btn" onClick={() => clean(cleanLinks, "clean")} title="Removes utm_, fbclid and other trackers from links">Clean links</button>
        <button className="btn" onClick={() => clean(unwrap, "unwrap")} title="Joins lines broken by a PDF and mends split words">Unwrap PDF text</button>
        <button className="btn" onClick={() => clean(tidy, "tidy")} title="Straight quotes, single spaces, plain bullets">Tidy</button>
      </div>
      {msg && <p className="small muted">{msg}</p>}
      <div className="sp" />
      <h3>History</h3>
      <Toggle on={st.on} set={(v) => call("clip_watch", { on: v })}>Remember the last 30 things you copy. Kept in memory only (gone when Kiwi closes), and copies from password managers are skipped.</Toggle>
      {st.on && st.history.length === 0 && <div className="empty"><b>Nothing yet</b>Copy something anywhere.</div>}
      {st.history.length > 0 && (
        <div className="list">
          {st.history.map((t) => (
            <div key={t} className="row li clipitem">
              <span className="grow clip-t" title={t}>{t.length > 160 ? t.slice(0, 158) + "…" : t}</span>
              <button className="btn ghost" onClick={() => call("clip_copy", { text: t })} title="Copy again">Copy</button>
              <button className="btn ghost" onClick={() => stack([...st.stack, t])} title="Add to the paste stack">＋ Stack</button>
              <button className="x" title="Forget" onClick={() => call("clip_forget", { text: t })}>×</button>
            </div>
          ))}
        </div>
      )}
      <div className="sp" />
      <h3>Paste stack {st.stack.length > 0 && <span className="badge">{st.stack.length}</span>}</h3>
      <p className="small muted">Line up pieces, then press <kbd>{st.key}</kbd> in any app to paste them one by one, in order. The shortcut only exists while the stack has something in it.</p>
      {st.stack.length > 0 && (
        <>
          <div className="list">
            {st.stack.map((t, i) => (
              <div key={i} className="row li">
                <b>{i + 1}</b>
                <span className="grow clip-t">{t.length > 100 ? t.slice(0, 98) + "…" : t}</span>
                <button className="x" title="Remove" onClick={() => stack(st.stack.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
          <button className="btn ghost" onClick={() => stack([])}>Clear stack</button>
        </>
      )}
    </>
  );
}
