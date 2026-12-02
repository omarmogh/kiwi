import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { call, inTauri } from "./shared";
import { Px } from "../shared/Px";
import type { Incoming } from "./Studio";

type Seg = { x: number; y: number; w: number; h: number; t: string };
type Snip = { id: string; at: number; tags: string[]; note: string; ocr?: Seg[]; kind?: string; name?: string };

/** Small JPEG thumbnails only (a few KB each); full pictures are never kept around. */
const thumbs = new Map<string, string>();

function Thumb({ id, onClick }: { id: string; onClick?: () => void }) {
  const [src, setSrc] = useState(thumbs.get(id) ?? "");
  useEffect(() => {
    if (src || !inTauri) return;
    call<string>("vault_thumb", { id }).then((u) => {
      if (thumbs.size > 400) thumbs.clear();
      thumbs.set(id, u);
      setSrc(u);
    }, () => {});
  }, [id]);
  return src ? <img src={src} alt="" loading="lazy" onClick={onClick} /> : <div className="ph" onClick={onClick} />;
}

/** The full picture, with "Quiz me" boxes over the text OCR found. */
function Big({ snip, quiz }: { snip: Snip; quiz: boolean }) {
  const [src, setSrc] = useState("");
  const [shown, setShown] = useState<Set<number>>(new Set());
  useEffect(() => {
    setSrc("");
    call<string>("vault_image", { id: snip.id }).then(setSrc, () => {});
  }, [snip.id]);
  useEffect(() => setShown(new Set()), [snip.id, quiz]);
  const boxes = quiz ? snip.ocr ?? [] : [];
  return (
    <div className="vault-big occl">
      {src ? <div className="occ-wrap"><img src={src} alt="" />
      {boxes.map((b, i) => (
        <button key={i} className={`occ${shown.has(i) ? " open" : ""}`} title={shown.has(i) ? b.t : "Click to reveal"}
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
          onClick={() => setShown((s) => new Set(s).add(i))} />
      ))}</div> : <div className="ph" />}
    </div>
  );
}

const day = (ms: number) => new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });

const image = (id: string) => call<string>("vault_image", { id });

/** Snip Vault: snips kept with tags for review before exams. No AI involved. */
export function Vault({ onEdit }: { onEdit: (i: Incoming) => void }) {
  const [all, setAll] = useState<Snip[]>([]);
  const [tag, setTag] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [quiz, setQuiz] = useState(false);
  const [reading, setReading] = useState(0);
  const ocrOff = useRef(false);

  const load = () => {
    if (inTauri) call<Snip[]>("vault_list").then(setAll, () => {});
  };
  useEffect(() => {
    load();
    let off: (() => void) | undefined;
    listen("vault://added", load).then((u) => (off = u));
    return () => off?.();
  }, []);

  // Read the text in snips that haven't been read yet, one at a time and only
  // while the Vault is open, so search finds words inside the pictures.
  const todo = all.filter((s) => !s.ocr && s.kind !== "pdf").map((s) => s.id).join(",");
  useEffect(() => {
    if (!inTauri || !todo || ocrOff.current) return;
    let dead = false;
    (async () => {
      for (const id of todo.split(",")) {
        if (dead) return;
        setReading((n) => n + 1);
        try {
          const ocr = await call<Seg[]>("vault_ocr", { id });
          if (!dead) setAll((xs) => xs.map((s) => (s.id === id ? { ...s, ocr } : s)));
        } catch {
          ocrOff.current = true; // no OCR language installed: stop asking
          return;
        } finally {
          setReading((n) => n - 1);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    })();
    return () => void (dead = true);
  }, [todo]);

  const tags = [...new Set(all.flatMap((s) => s.tags))].sort();
  const snip = all.find((s) => s.id === open);

  if (snip) {
    const save = (patch: Partial<Snip>) => {
      const n = { ...snip, ...patch };
      setAll((xs) => xs.map((s) => (s.id === n.id ? n : s)));
      call("vault_update", { id: n.id, tags: n.tags, note: n.note }).catch(() => {});
    };
    const addTag = (t: string) => {
      t = t.trim().toLowerCase();
      if (t && !snip.tags.includes(t)) save({ tags: [...snip.tags, t] });
    };
    const ix = all.indexOf(snip);
    return (
      <>
        <div className="row">
          <button className="btn ghost" onClick={() => setOpen(null)}>‹ Vault</button>
          <span className="grow small muted">{day(snip.at)}</span>
          <button className="btn ghost" disabled={ix <= 0} onClick={() => setOpen(all[ix - 1].id)}>‹</button>
          <button className="btn ghost" disabled={ix >= all.length - 1} onClick={() => setOpen(all[ix + 1].id)}>›</button>
          <button className="btn ghost danger" onClick={() => { call("vault_delete", { id: snip.id }).then(load); setOpen(null); }}>Delete</button>
        </div>
        {snip.kind === "pdf" ? (
          <div className="row">
            <button className="btn pri" onClick={() => call("vault_open", { id: snip.id })}><Px id="book" size={16} /> Open in reader</button>
            <span className="small muted">{snip.name}</span>
          </div>
        ) : <div className="row">
          <button className="btn" title="Float it on top of everything" onClick={() => call("vault_pin", { id: snip.id })}><Px id="pin" size={16} /> Pin</button>
          <button className="btn" title="Frame it with a gradient, corners and shadow" onClick={() => image(snip.id).then((url) => onEdit({ url, cut: false, name: snip.tags[0] }))}><Px id="sparkle" size={16} /> Beautify</button>
          <button className="btn" title="Make a plain background transparent" onClick={() => image(snip.id).then((url) => onEdit({ url, cut: true, name: snip.tags[0] }))}><Px id="scissors" size={16} /> Cut out</button>
          {!!snip.ocr?.length && (
            <button className={`btn ${quiz ? "pri" : ""}`} title="Cover the labels and test yourself; click a box to reveal it" onClick={() => setQuiz(!quiz)}><Px id="cards" size={16} /> {quiz ? "Show all" : "Quiz me"}</button>
          )}
        </div>}
        <div className="sp" />
        {snip.kind === "pdf" ? <div className="vault-big"><Thumb id={snip.id} onClick={() => call("vault_open", { id: snip.id })} /></div> : <Big snip={snip} quiz={quiz} />}
        {!!snip.ocr?.length && (
          <details className="ocrtext">
            <summary className="small muted">Text in this picture ({snip.ocr.length} lines)</summary>
            <p className="small" style={{ userSelect: "text", whiteSpace: "pre-wrap" }}>{snip.ocr.map((x) => x.t).join("\n")}</p>
          </details>
        )}
        <div className="sp" />
        <div className="chips">
          {snip.tags.map((t) => (
            <button key={t} className="chip on" title="Remove tag" onClick={() => save({ tags: snip.tags.filter((x) => x !== t) })}>#{t} ×</button>
          ))}
          <input
            className="grow"
            style={{ minWidth: 120 }}
            placeholder="Add tag (cardio, ecg…) + Enter"
            list="vault-tags"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                addTag(e.currentTarget.value);
                e.currentTarget.value = "";
              }
            }}
          />
          <datalist id="vault-tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
        <div className="sp" />
        <textarea className="note" style={{ minHeight: 70 }} placeholder="Note to self: why this matters…" value={snip.note} onChange={(e) => save({ note: e.target.value })} />
      </>
    );
  }

  const ql = q.toLowerCase();
  const words = (s: Snip) => s.ocr?.map((x) => x.t).join(" ").toLowerCase() ?? "";
  const shown = all.filter((s) => (!tag || s.tags.includes(tag)) && (!ql || s.note.toLowerCase().includes(ql) || (s.name ?? "").toLowerCase().includes(ql) || s.tags.some((t) => t.includes(ql)) || words(s).includes(ql)));
  return (
    <>
      <div className="row">
        <input className="grow" placeholder={reading ? "Search tags, notes and text (reading snips…)" : "Search tags, notes and text in snips…"} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn ghost" title="Open the folder" onClick={() => call("vault_folder")}><Px id="folder" size={18} /></button>
        <button className="btn pri" onClick={() => call("vault_snip")}><Px id="scissors" size={16} /> Snip</button>
      </div>
      {tags.length > 0 && (
        <>
          <div className="sp" />
          <div className="chips">
            <button className={`chip ${tag ? "" : "on"}`} onClick={() => setTag(null)}>All {all.length}</button>
            {tags.map((t) => (
              <button key={t} className={`chip ${tag === t ? "on" : ""}`} onClick={() => setTag(tag === t ? null : t)}>
                #{t} {all.filter((s) => s.tags.includes(t)).length}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="sp" />
      {shown.length === 0 ? (
        <div className="empty">
          <b>{all.length ? "Nothing matches" : "No snips yet"}</b>
          {all.length ? "Try another tag." : "Snip a slide, table or diagram and tag it. Review them all before the exam."}
        </div>
      ) : (
        <div className="vault-grid">
          {shown.map((s) => (
            <figure key={s.id} onClick={() => setOpen(s.id)}>
              <Thumb id={s.id} />
              <figcaption>{s.kind === "pdf" ? `PDF · ${s.name ?? ""} ` : ""}{s.tags.length ? s.tags.map((t) => `#${t}`).join(" ") : day(s.at)}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </>
  );
}
