import { useEffect, useState } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../shared/settings";
import { HotkeyInput } from "./HotkeyInput";
import { Updates } from "./Updates";
import { PhonePairing } from "./Phone";

const inTauri = "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

type Book = { id: number; title: string; path: string; pages: number; passages: number; status: string };

export function SettingsApp() {
  const [saved, setSaved] = useState<Settings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<Settings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [words, setWords] = useState("");

  useEffect(() => {
    if (!inTauri) return;
    call<Settings>("get_settings").then((s) => {
      setSaved(s);
      setDraft(s);
      setWords(s.distractions.join(", "));
    });
    const refreshBooks = () => call<Book[]>("library_list").then(setBooks).catch(() => {});
    refreshBooks();
    const unlisten: (() => void)[] = [];
    import("@tauri-apps/api/event").then(({ listen }) => {
      listen("kiwi://library", refreshBooks).then((u) => unlisten.push(u));
    });
    return () => unlisten.forEach((u) => u());
  }, []);

  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setStatus(null);
  };

  async function save() {
    if (!inTauri) return setStatus({ kind: "ok", text: "Preview only (not running in the app)." });
    try {
      const s = await call<Settings>("save_settings", { settings: draft });
      setSaved(s);
      setDraft(s);
      setWords(s.distractions.join(", "));
      setStatus({ kind: "ok", text: "Saved." });
    } catch (e) {
      setStatus({ kind: "error", text: String(e) });
    }
  }

  return (
    <main>
      <header>
        <h1>Kiwi</h1>
        <p>Settings are stored only on this computer.</p>
      </header>

      <section>
        <h2>Shortcuts</h2>
        <label>
          <span>Show / hide Kiwi</span>
          <HotkeyInput value={draft.showHotkey} onChange={(v) => set("showHotkey", v)} />
        </label>
        <label>
          <span>Click Kiwi with this key held: click opens Spotlight, hold opens the toolbox</span>
          <select value={draft.clickModifier} onChange={(e) => set("clickModifier", e.target.value as Settings["clickModifier"])}>
            <option value="ctrl">Ctrl</option>
            <option value="alt">Alt</option>
            <option value="shift">Shift</option>
            <option value="off">Off</option>
          </select>
        </label>
        <label>
          <span>Snip the screen (copy text, Google Lens, vault, pin)</span>
          <HotkeyInput value={draft.snipHotkey} onChange={(v) => set("snipHotkey", v)} />
        </label>
        <label>
          <span>Toolbox (Pomodoro, flashcards, calculators)</span>
          <HotkeyInput value={draft.toolsHotkey} onChange={(v) => set("toolsHotkey", v)} />
        </label>
        <label>
          <span>Spotlight (apps, files, books, browser, web)</span>
          <HotkeyInput value={draft.spotlightHotkey} onChange={(v) => set("spotlightHotkey", v)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.spotlightWeb} onChange={(e) => set("spotlightWeb", e.target.checked)} />
          <span>Google suggestions in Spotlight (what you type is sent to Google)</span>
        </label>
        <p className="note">
          After a snip, pick what to do with it: copy its text, search it with Google Lens, save it to the vault
          (tagged with the app you snipped from), pin it on top of everything, or edit it in Studio.
        </p>
      </section>

      <section>
        <h2>Focus</h2>
        <label className="check">
          <input type="checkbox" checked={draft.lecturePause} onChange={(e) => set("lecturePause", e.target.checked)} />
          <span>Pause Spotify (and other music) while a lecture or video plays, resume when it stops</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.distractionNudge} onChange={(e) => set("distractionNudge", e.target.checked)} />
          <span>During a Pomodoro focus sprint, Kiwi stares at you if you drift onto a distraction</span>
        </label>
        <label>
          <span>Distractions (app names or words in the window title, comma separated)</span>
          <input
            type="text"
            value={words}
            spellCheck={false}
            disabled={!draft.distractionNudge}
            onChange={(e) => {
              setWords(e.target.value);
              set("distractions", e.target.value.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean));
            }}
          />
        </label>
      </section>

      <section>
        <h2>Weather</h2>
        <label>
          <span>City (shown in the toolbox and Spotlight when online; leave empty to hide)</span>
          <input type="text" value={draft.weatherCity} spellCheck={false} placeholder="e.g. Amman" onChange={(e) => set("weatherCity", e.target.value)} />
        </label>
        <p className="note">From Open-Meteo: free, no account. Only the city name is sent.</p>
      </section>

      <section>
        <h2>Library</h2>
        <p className="note">
          Add your textbooks and notes (PDF, EPUB, TXT, MD). Kiwi indexes them on this computer so
          Spotlight can find them.
        </p>
        {books.length > 0 && (
          <ul className="books">
            {books.map((b) => (
              <li key={b.id} title={b.path}>
                <span className="book-title">{b.title}</span>
                <small className={b.status.startsWith("error") || b.status.startsWith("no text") ? "warn" : ""}>
                  {b.status === "ready"
                    ? `${b.pages ? `${b.pages} pages · ` : ""}${b.passages.toLocaleString()} passages`
                    : b.status}
                </small>
                <button
                  className="secondary"
                  onClick={() => call<Book[]>("library_remove", { id: b.id }).then(setBooks)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <button
            className="secondary"
            disabled={!inTauri}
            onClick={() => call<Book[]>("library_add").then(setBooks).catch(() => {})}
          >
            Add references…
          </button>
        </div>
      </section>

      <section>
        <h2>Parrot</h2>
        <label>
          <span>Size</span>
          <span className="row">
            <input
              type="range"
              min={0.6}
              max={2}
              step={0.1}
              value={draft.avatarScale}
              onChange={(e) => set("avatarScale", Number(e.target.value))}
            />
            <output>{Math.round(draft.avatarScale * 100)}%</output>
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.deskLife} onChange={(e) => set("deskLife", e.target.checked)} />
          <span>Desk life: he reads, naps, perches and plays quietly</span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.speechBubble}
            onChange={(e) => set("speechBubble", e.target.checked)}
          />
          <span>Speech bubble with what he says</span>
        </label>
        <p className="note">
          Click him to poke, rub the cursor over his head for scratchies, right-click to feed him an apple.
          Drag him anywhere; clicks pass through everything around him.
        </p>
        <label className="check">
          <input type="checkbox" checked={draft.musicDance} onChange={(e) => set("musicDance", e.target.checked)} />
          <span>Dance for a few seconds when a new song starts</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.island} onChange={(e) => set("island", e.target.checked)} />
          <span>Live island next to him (timers, Pomodoro, the song playing)</span>
        </label>
        <label>
          <span>Remind me to drink water</span>
          <select value={draft.waterMinutes} onChange={(e) => set("waterMinutes", Number(e.target.value))}>
            {[0, 20, 30, 45, 60, 90, 120].map((m) => (
              <option key={m} value={m}>
                {m ? `Every ${m} minutes` : "Off"}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Remind me to sit up straight</span>
          <select value={draft.postureMinutes} onChange={(e) => set("postureMinutes", Number(e.target.value))}>
            {[0, 15, 20, 30, 45, 60, 90].map((m) => (
              <option key={m} value={m}>
                {m ? `Every ${m} minutes` : "Off"}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Nudge me to stand up after working without a break for</span>
          <select value={draft.breakMinutes} onChange={(e) => set("breakMinutes", Number(e.target.value))}>
            {[0, 45, 60, 90, 120].map((m) => (
              <option key={m} value={m}>
                {m ? `${m} minutes` : "Off"}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Alarm and reminder volume</span>
          <span className="row">
            <input type="range" min={0} max={100} step={5} value={draft.alertVolume} onChange={(e) => set("alertVolume", Number(e.target.value))} />
            <output>{draft.alertVolume}%</output>
          </span>
        </label>
        <label>
          <span>Little sounds he makes (chirps, flaps)</span>
          <span className="row">
            <input type="range" min={0} max={100} step={5} value={draft.fxVolume} onChange={(e) => set("fxVolume", Number(e.target.value))} />
            <output>{draft.fxVolume}%</output>
          </span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.launchAtStartup}
            onChange={(e) => set("launchAtStartup", e.target.checked)}
          />
          <span>Start Kiwi when Windows starts</span>
        </label>
      </section>

      <section>
        <h2>Phone holder</h2>
        <label className="check">
          <input type="checkbox" checked={draft.phone} onChange={(e) => set("phone", e.target.checked)} />
          <span>Use my phone as Kiwi’s stand: always-on widgets that control this laptop, and Kiwi can hop over to it</span>
        </label>
        <p className="note">Only phones on your own Wi-Fi with the pairing code can connect. Nothing goes through the internet.</p>
        <PhonePairing enabled={saved.phone} />
      </section>

      <Updates />

      <footer>
        {status && <span className={`status ${status.kind}`}>{status.text}</span>}
        <button className="secondary" disabled={!dirty} onClick={() => setDraft(saved)}>
          Revert
        </button>
        <button className="primary" disabled={!dirty} onClick={save}>
          Save
        </button>
      </footer>
    </main>
  );
}
