/** Kiwiti Reader home: continue reading, recent files, your library. */
import { useEffect, useState } from "react";
import { call, inTauri } from "../tools/shared";
import { img, type Saved } from "./lib";

type Book = { id: number; title: string; path: string; pages: number; status: string };
type LibHit = { title: string; page: number; text: string; path: string };

export function Home({ saved, setSaved, open, pick, combine, error }: { saved: Saved; setSaved: (f: (s: Saved) => Saved) => void; open: (p: string, page?: number) => void; pick: () => void; combine: () => void; error: string }) {
  const [books, setBooks] = useState<Book[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<LibHit[]>([]);
  const [isDefault, setIsDefault] = useState(true);
  useEffect(() => {
    if (!inTauri) return;
    call<Book[]>("library_list").then((b) => setBooks(b.filter((x) => x.path.toLowerCase().endsWith(".pdf")))).catch(() => {});
    call<boolean>("reader_is_default").then(setIsDefault);
    const f = () => call<boolean>("reader_is_default").then(setIsDefault);
    addEventListener("focus", f);
    return () => removeEventListener("focus", f);
  }, []);
  useEffect(() => {
    if (q.trim().length < 3) return setHits([]);
    const t = setTimeout(() => call<LibHit[]>("reader_search", { q }).then(setHits).catch(() => setHits([])), 250);
    return () => clearTimeout(t);
  }, [q]);

  const ql = q.trim().toLowerCase();
  const recent = saved.recent.filter((r) => !ql || r.title.toLowerCase().includes(ql));
  const lib = books.filter((b) => !ql || b.title.toLowerCase().includes(ql));
  const [first, ...rest] = recent;
  const forget = (p: string) => setSaved((s) => ({ ...s, recent: s.recent.filter((r) => r.path !== p) }));

  return (
    <div className="home">
      <header>
        <div className="brand">
          <span className="logo">🦜</span>
          <div>
            <b>Kiwiti Reader</b>
            <small>{saved.recent.length ? `${saved.recent.length} recent · ${books.length} in your library` : "Light, quick, yours"}</small>
          </div>
        </div>
        <input className="search" placeholder="Search titles, or words inside your library…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <button className="btn" onClick={combine} title="Join several PDFs into one">Combine PDFs</button>
        <button className="btn pri" onClick={pick}>Open PDF</button>
      </header>
      {error && <div className="err">{error}</div>}
      {!isDefault && inTauri && (
        <div className="banner">
          <div>
            <b>Open every PDF in Kiwiti</b>
            <span>Double-click a PDF anywhere and it opens here. Windows asks you to confirm Kiwiti once.</span>
          </div>
          <button className="btn" onClick={() => call("reader_make_default").catch((e) => alert(e))}>Make Kiwiti my PDF app</button>
        </div>
      )}

      {hits.length > 0 && (
        <section>
          <h2>Inside your books</h2>
          <div className="hits">
            {hits.map((h, i) => (
              <button key={i} className="hit" onClick={() => open(h.path, h.page || 1)}>
                <img src={img(h.path, Math.max(0, h.page - 1), 150)} loading="lazy" alt="" />
                <div>
                  <b>{h.title}</b> <small>p. {h.page}</small>
                  <p>{h.text.slice(0, 220)}…</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {first && (
        <section className="hero" onClick={() => open(first.path)}>
          <img src={img(first.path, Math.max(0, first.page - 1), 420)} alt="" />
          <div className="heroText">
            <small>Continue reading</small>
            <h1>{first.title}</h1>
            <span>
              Page {first.page} of {first.pages} · {Math.round((first.page / Math.max(1, first.pages)) * 100)}%
            </span>
            <div className="bar">
              <i style={{ width: `${(first.page / Math.max(1, first.pages)) * 100}%` }} />
            </div>
            <button className="btn pri">Continue →</button>
          </div>
        </section>
      )}

      {rest.length > 0 && (
        <section>
          <h2>Recent</h2>
          <div className="shelf">
            {rest.map((r) => (
              <Cover key={r.path} path={r.path} title={r.title} sub={`p. ${r.page} / ${r.pages}`} frac={r.page / Math.max(1, r.pages)} onOpen={() => open(r.path)} onForget={() => forget(r.path)} />
            ))}
          </div>
        </section>
      )}

      {lib.length > 0 && (
        <section>
          <h2>Your library</h2>
          <div className="shelf">
            {lib.map((b) => (
              <Cover key={b.id} path={b.path} title={b.title} sub={b.pages ? `${b.pages} pages` : b.status} onOpen={() => open(b.path)} />
            ))}
          </div>
        </section>
      )}

      {!first && !lib.length && (
        <div className="empty" onClick={pick}>
          <div className="big">📄</div>
          <b>Drop a PDF here, or click to open one</b>
          <span>Ctrl+O works anywhere in Kiwiti Reader.</span>
        </div>
      )}
    </div>
  );
}

export function Cover({ path, title, sub, frac, onOpen, onForget }: { path: string; title: string; sub: string; frac?: number; onOpen: () => void; onForget?: () => void }) {
  return (
    <div className="cover" onClick={onOpen} title={path}>
      <div className="art">
        <img src={img(path, 0, 300)} loading="lazy" alt="" onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />
        {frac != null && (
          <div className="bar">
            <i style={{ width: `${frac * 100}%` }} />
          </div>
        )}
        {onForget && (
          <button className="x" title="Remove from recent" onClick={(e) => (e.stopPropagation(), onForget())}>
            ×
          </button>
        )}
      </div>
      <b>{title}</b>
      <small>{sub}</small>
    </div>
  );
}
