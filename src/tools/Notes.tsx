import { useEffect, useRef, useState } from "react";
import { call, inTauri, uid, useStore } from "./shared";
import { Px } from "../shared/Px";
import { md } from "../shared/md";

type Note = { id: string; text: string; pinned?: boolean; updated: number };

const title = (t: string) => t.split("\n").find((l) => l.trim())?.trim().replace(/^#+\s*/, "") || "Untitled";
const preview = (t: string) => t.split("\n").filter((l) => l.trim()).slice(1).join(" · ") || "No more text";

function ago(ms: number) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
}

export function Notes() {
  const [kind, setKind] = useState(() => localStorage.getItem("kiwi.notesKind") ?? "notes");
  const pick = (k: string) => (setKind(k), localStorage.setItem("kiwi.notesKind", k));
  const [inNote, setInNote] = useState(false);
  return (
    <>
      {!inNote && (
        <span className="seg cards-src">
          <button className={kind === "notes" ? "on" : ""} onClick={() => pick("notes")}>Notes</button>
          <button className={kind === "apps" ? "on" : ""} onClick={() => pick("apps")}>On apps & desktop</button>
        </span>
      )}
      {kind === "apps" ? <Stickies /> : <Pad onOpen={setInNote} />}
    </>
  );
}

type Sticky = { id: string; match: string; text: string; desk?: boolean };

/** Copies a note onto the desktop as a sticky note. */
async function toDesktop(text: string) {
  const list = (await call<Sticky[] | null>("store_get", { name: "stickies" })) ?? [];
  await call("store_set", { name: "stickies", value: [...list, { id: crypto.randomUUID(), match: "", text, desk: true }] });
  await call("stickies_changed");
}

/** Ghost sticky notes: each shows on the window whose title or app matches. */
type Win = { id: number; title: string; exe: string };

/** What to match a window by: the document part of its title ("Guyton.pdf"), else the app. */
const keyOf = (w: Win) => w.title.split(/ [-–—|] /)[0].trim().slice(0, 60) || w.exe;

function Stickies() {
  const [notes, setNotes] = useState<Sticky[] | null>(null);
  const [wins, setWins] = useState<Win[]>([]);
  const timer = useRef(0);
  useEffect(() => {
    if (!inTauri) return setNotes([]);
    call<Sticky[] | null>("store_get", { name: "stickies" }).then((n) => setNotes(n ?? []));
    const load = () => call<Win[]>("desk_windows").then(setWins).catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);
  const put = (n: Sticky[]) => {
    setNotes(n);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => call("store_set", { name: "stickies", value: n }).then(() => call("stickies_changed")), 400);
  };
  if (!notes) return null;
  const edit = (id: string, p: Partial<Sticky>) => put(notes.map((n) => (n.id === id ? { ...n, ...p } : n)));
  return (
    <>
      <p className="small muted" style={{ margin: "0 0 8px" }}>An app note appears on the window whose title or app name contains its words (say “Guyton.pdf” or “Anki”) and fades when you switch away. A desktop note sits on your desktop behind your windows; drag it where you like.</p>
      {notes.length === 0 && <div className="empty"><b>No pinned notes yet</b>Pin a reminder to a book, a site, an app or your desktop.</div>}
      <div className="list">
        {notes.map((n) => (
          <div key={n.id} className="stickyitem">
            <div className="row">
              <span className="seg">
                <button className={n.desk ? "" : "on"} onClick={() => edit(n.id, { desk: false })}>App</button>
                <button className={n.desk ? "on" : ""} onClick={() => edit(n.id, { desk: true })}>Desktop</button>
              </span>
              {n.desk ? <span className="grow small muted">On your desktop</span> : <input className="grow" value={n.match} placeholder="Window or app… e.g. Guyton.pdf" spellCheck={false} onChange={(e) => edit(n.id, { match: e.target.value })} />}
              {!n.desk && wins.length > 0 && (
                <select className="winpick" value="" title="Pick an open window" onChange={(e) => { const w = wins.find((x) => x.id === +e.target.value); if (w) edit(n.id, { match: keyOf(w) }); }}>
                  <option value="">Open windows…</option>
                  {wins.map((w) => <option key={w.id} value={w.id}>{w.title.length > 50 ? w.title.slice(0, 48) + "…" : w.title}</option>)}
                </select>
              )}
              <button className="x" title="Delete note" onClick={() => put(notes.filter((x) => x.id !== n.id))}>×</button>
            </div>
            <textarea rows={2} value={n.text} placeholder="Check renal table before Friday (**bold**, - lists, - [ ] to-dos work)" onChange={(e) => edit(n.id, { text: e.target.value })} />
          </div>
        ))}
      </div>
      <div className="sp" />
      <div className="row">
        <button className="btn pri" onClick={() => put([...notes, { id: crypto.randomUUID(), match: "", text: "" }])}>＋ Note on an app</button>
        <button className="btn" onClick={() => put([...notes, { id: crypto.randomUUID(), match: "", text: "", desk: true }])}>＋ Note on the desktop</button>
      </div>
    </>
  );
}

function Pad({ onOpen }: { onOpen: (open: boolean) => void }) {
  const [notes, setNotes, ready] = useStore<Note[]>("notes", []);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [view, setView] = useState(false);
  const [sent, setSent] = useState(false);
  const note = notes.find((n) => n.id === open);
  useEffect(() => onOpen(!!note), [!!note]);

  if (!ready) return null;

  if (note) {
    const edit = (patch: Partial<Note>) => setNotes((ns) => ns.map((n) => (n.id === note.id ? { ...n, ...patch, updated: Date.now() } : n)));
    const words = note.text.trim() ? note.text.trim().split(/\s+/).length : 0;
    return (
      <>
        <div className="row">
          <button className="btn ghost" onClick={() => { if (!note.text.trim()) setNotes((ns) => ns.filter((n) => n.id !== note.id)); setOpen(null); }}>‹ Notes</button>
          <span className="grow" />
          <button className="btn ghost" title={note.pinned ? "Unpin" : "Pin to top"} onClick={() => edit({ pinned: !note.pinned })}><Px id="pin" size={16} />{note.pinned ? "Pinned" : "Pin"}</button>
          <button className={`btn ghost ${view ? "on" : ""}`} title="Show the note formatted (Markdown)" onClick={() => setView(!view)}>{view ? "Edit" : "Preview"}</button>
          <button className="btn ghost" title="Put a copy of this note on your desktop (manage it under On apps & desktop)" disabled={!note.text.trim() || sent || !inTauri} onClick={() => void toDesktop(note.text).then(() => { setSent(true); setTimeout(() => setSent(false), 2500); })}>{sent ? "On desktop" : "To desktop"}</button>
          <button className="btn ghost" title="Copy" onClick={() => navigator.clipboard.writeText(note.text)}>Copy</button>
          <button className="btn ghost danger" onClick={() => { setNotes((ns) => ns.filter((n) => n.id !== note.id)); setOpen(null); }}>Delete</button>
        </div>
        <div className="sp" />
        {view ? <div className="md note-view" onDoubleClick={() => setView(false)} dangerouslySetInnerHTML={{ __html: md(note.text) || "<p>Nothing here yet.</p>" }} /> : <textarea className="note" autoFocus placeholder={"Title on the first line\n\nThen anything: a differential, a mnemonic, a shopping list…"} value={note.text} onChange={(e) => edit({ text: e.target.value })} />}
        <div className="small muted" style={{ marginTop: 4 }}>{words} word{words === 1 ? "" : "s"} · saved automatically</div>
      </>
    );
  }

  const shown = notes
    .filter((n) => !q || n.text.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated);
  const add = () => {
    const n = { id: uid(), text: "", updated: Date.now() };
    setNotes((ns) => [n, ...ns]);
    setOpen(n.id);
  };

  return (
    <>
      <div className="row">
        <input className="grow" placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn pri" onClick={add}>＋ New</button>
      </div>
      <div className="sp" />
      {shown.length === 0 ? (
        <div className="empty"><b>{q ? "Nothing matches" : "No notes yet"}</b>{q ? "Try another word." : "Jot something down; it saves as you type."}</div>
      ) : (
        <div className="list">
          {shown.map((n) => (
            <div className="noteitem" key={n.id} onClick={() => setOpen(n.id)}>
              <div className="row"><div className="t grow">{n.pinned && <Px id="pin" size={14} className="inl" />}{title(n.text)}</div><span className="small muted">{ago(n.updated)}</span></div>
              <div className="p">{preview(n.text)}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
