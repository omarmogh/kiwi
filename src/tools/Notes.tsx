import { useState } from "react";
import { uid, useStore } from "./shared";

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
  const [notes, setNotes, ready] = useStore<Note[]>("notes", []);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const note = notes.find((n) => n.id === open);

  if (!ready) return null;

  if (note) {
    const edit = (patch: Partial<Note>) => setNotes((ns) => ns.map((n) => (n.id === note.id ? { ...n, ...patch, updated: Date.now() } : n)));
    const words = note.text.trim() ? note.text.trim().split(/\s+/).length : 0;
    return (
      <>
        <div className="row">
          <button className="btn ghost" onClick={() => { if (!note.text.trim()) setNotes((ns) => ns.filter((n) => n.id !== note.id)); setOpen(null); }}>‹ Notes</button>
          <span className="grow" />
          <button className="btn ghost" title={note.pinned ? "Unpin" : "Pin to top"} onClick={() => edit({ pinned: !note.pinned })}>{note.pinned ? "📌 Pinned" : "📌 Pin"}</button>
          <button className="btn ghost" title="Copy" onClick={() => navigator.clipboard.writeText(note.text)}>Copy</button>
          <button className="btn ghost danger" onClick={() => { setNotes((ns) => ns.filter((n) => n.id !== note.id)); setOpen(null); }}>Delete</button>
        </div>
        <div className="sp" />
        <textarea className="note" autoFocus placeholder={"Title on the first line\n\nThen anything: a differential, a mnemonic, a shopping list…"} value={note.text} onChange={(e) => edit({ text: e.target.value })} />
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
              <div className="row"><div className="t grow">{n.pinned ? "📌 " : ""}{title(n.text)}</div><span className="small muted">{ago(n.updated)}</span></div>
              <div className="p">{preview(n.text)}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
