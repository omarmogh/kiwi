import { useEffect, useState } from "react";
import {
  DEFAULT_SETTINGS,
  STATES,
  ENGINES,
  VOICES,
  PROVIDERS,
  type OnlineProvider,
  type Mode,
  type VoiceEngine,
  type Settings,
  type VoiceStatus,
  ONLINE_VOICES,
} from "../shared/settings";
import { HotkeyInput } from "./HotkeyInput";
import { ModelDownload, Updates } from "./Updates";
import { PhonePairing } from "./Phone";

const inTauri = "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

type Book = { id: number; title: string; path: string; pages: number; passages: number; status: string };

const MODES: { id: Mode; name: string; hint: string }[] = [
  { id: "auto", name: "Auto", hint: "Eco on battery, Balanced when plugged in" },
  { id: "eco", name: "Eco", hint: "Lowest power. On-device speech uses 2 CPU threads" },
  { id: "balanced", name: "Balanced", hint: "Everyday trade-off, 4 threads" },
  { id: "beast", name: "Beast", hint: "Quickest on-device speech, 6 threads, more power" },
];

export function SettingsApp() {
  const [saved, setSaved] = useState<Settings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<Settings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [mics, setMics] = useState<string[]>([]);
  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [keys, setKeys] = useState<string[]>([]);
  const [keyText, setKeyText] = useState<Record<string, string>>({});
  const [books, setBooks] = useState<Book[]>([]);
  const provider = PROVIDERS.find((p) => p.id === draft.onlineProvider);

  useEffect(() => {
    if (!inTauri) return;
    call<Settings>("get_settings").then((s) => {
      setSaved(s);
      setDraft(s);
    });
    call<string[]>("list_input_devices").then(setMics).catch(() => {});
    call<VoiceStatus>("voice_status").then(setVoice).catch(() => {});
    call<string[]>("api_keys_saved").then(setKeys).catch(() => {});
    const refreshBooks = () => call<Book[]>("library_list").then(setBooks).catch(() => {});
    refreshBooks();
    const unlisten: (() => void)[] = [];
    import("@tauri-apps/api/event").then(({ listen }) => {
      listen<VoiceStatus>("kiwi://voice-status", (e) => setVoice(e.payload)).then((u) => unlisten.push(u));
      listen("kiwi://library", refreshBooks).then((u) => unlisten.push(u));
    });
    return () => unlisten.forEach((u) => u());
  }, []);

  const voiceNote = !voice
    ? null
    : voice.loading
      ? "Loading voice models…"
      : voice.ready
        ? "Voice ready. Everything runs on this computer."
        : voice.missing.length
          ? "Kiwi's voice needs its offline models first (a one-time, free download)."
          : `${voice.error ?? "Voice isn't ready."}`;

  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setStatus(null);
  };

  async function saveKey(id: OnlineProvider, key: string) {
    if (!inTauri) return;
    try {
      await call("set_api_key", { provider: id, key });
      setKeys(await call<string[]>("api_keys_saved"));
      setKeyText((t) => ({ ...t, [id]: "" }));
      setStatus({ kind: "ok", text: key ? "Key saved." : "Key removed." });
    } catch (e) {
      setStatus({ kind: "error", text: String(e) });
    }
  }

  async function save() {
    if (!inTauri) return setStatus({ kind: "ok", text: "Preview only (not running in the app)." });
    try {
      const s = await call<Settings>("save_settings", { settings: draft });
      setSaved(s);
      setDraft(s);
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
          <span>Talk to Kiwi (press again to end)</span>
          <HotkeyInput value={draft.summonHotkey} onChange={(v) => set("summonHotkey", v)} />
        </label>
        <label>
          <span>Click Kiwi with this key held: click to talk, hold until the chat opens</span>
          <select value={draft.clickModifier} onChange={(e) => set("clickModifier", e.target.value as Settings["clickModifier"])}>
            <option value="ctrl">Ctrl</option>
            <option value="alt">Alt</option>
            <option value="shift">Shift</option>
            <option value="off">Off</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.wakeInterrupt} onChange={(e) => set("wakeInterrupt", e.target.checked)} />
          <span>Say "Kiwi" while he's talking to stop him and talk again</span>
        </label>
        <p className="note">
          Works best with headphones. On laptop speakers he can hear himself, so say it in a short gap between his
          sentences, or Ctrl+click him instead.
        </p>
        <label>
          <span>Show / hide Kiwi</span>
          <HotkeyInput value={draft.showHotkey} onChange={(v) => set("showHotkey", v)} />
        </label>
        <label>
          <span>Chat window</span>
          <HotkeyInput value={draft.chatHotkey} onChange={(v) => set("chatHotkey", v)} />
        </label>
        <label>
          <span>Snip the screen and ask</span>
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
          The snip shortcut opens the Windows snipping overlay: drag a box (or pick freeform in its toolbar), and the
          picture lands in the chat window, ready for your question.
        </p>
      </section>

      <section>
        <h2>Performance</h2>
        <div className="modes" role="radiogroup">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={draft.mode === m.id}
              className={draft.mode === m.id ? "mode active" : "mode"}
              onClick={() => set("mode", m.id)}
            >
              <strong>{m.name}</strong>
              <small>{m.hint}</small>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2>Voice</h2>
        {voiceNote && <p className={voice?.ready ? "note" : "note warn"}>{voiceNote}</p>}
        <ModelDownload missing={!!voice && !voice.ready && !voice.loading && voice.missing.length > 0} />
        <label>
          <span>Speech engine</span>
          <select
            value={draft.voiceEngine}
            onChange={(e) => {
              setDraft((d) => ({ ...d, voiceEngine: e.target.value as VoiceEngine, voice: 0 }));
              setStatus(null);
            }}
          >
            {ENGINES.map((en) => (
              <option key={en.id} value={en.id}>
                {en.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Kiwi's voice</span>
          <select value={draft.voice} onChange={(e) => set("voice", Number(e.target.value))}>
            {(VOICES[draft.voiceEngine] ?? VOICES.supertonic).map((label, i) => (
              <option key={label} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Online voice</span>
          <select value={draft.onlineVoice} onChange={(e) => set("onlineVoice", e.target.value)}>
            <option value="off">Off (always the voice above)</option>
            {ONLINE_VOICES.map((v) => (
              <option key={v} value={v}>
                {v[0].toUpperCase() + v.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <p className="note">
          When the brain is online with Groq, Kiwi speaks with Orpheus (a natural, open voice model) and switches
          to the voice above when offline or when the free limit runs out. Accept its terms once at
          console.groq.com (Playground, model canopylabs/orpheus-v1-english).
        </p>
        <label>
          <span>Speaking speed</span>
          <span className="row">
            <input
              type="range"
              min={0.7}
              max={1.4}
              step={0.05}
              value={draft.speechRate}
              onChange={(e) => set("speechRate", Number(e.target.value))}
            />
            <output>{draft.speechRate.toFixed(2)}×</output>
          </span>
        </label>
        <label>
          <span>Voice volume (online and offline)</span>
          <span className="row">
            <input type="range" min={0} max={100} step={5} value={draft.voiceVolume} onChange={(e) => set("voiceVolume", Number(e.target.value))} />
            <output>{draft.voiceVolume}%</output>
          </span>
        </label>
        <label>
          <span>Microphone</span>
          <select
            value={draft.inputDevice ?? ""}
            onChange={(e) => set("inputDevice", e.target.value || null)}
          >
            <option value="">Windows default</option>
            {mics.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <div className="preview">
          <span>{dirty ? "Save first, then test" : "Hear the saved voice"}</span>
          <div className="chips">
            <button disabled={!voice?.ready || dirty} onClick={() => inTauri && call("test_voice")}>
              Test voice
            </button>
          </div>
        </div>
      </section>

      <section>
        <h2>Brain</h2>
        <p className="note">
          Online when you're connected (free tiers, your own keys), the offline model otherwise. Kiwi switches by
          itself.
        </p>
        <label>
          <span>Default online model</span>
          <select
            value={draft.onlineProvider}
            onChange={(e) => {
              setDraft((d) => ({ ...d, onlineProvider: e.target.value as OnlineProvider, onlineModel: "" }));
              setStatus(null);
            }}
          >
            <option value="off">Off (always offline)</option>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {provider && (
          <label>
            <span>Model id</span>
            <input
              type="text"
              value={draft.onlineModel}
              placeholder={provider.model}
              spellCheck={false}
              onChange={(e) => set("onlineModel", e.target.value)}
            />
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={draft.autoSwitch} onChange={(e) => set("autoSwitch", e.target.checked)} />
          <span>
            When a free limit runs out, switch by itself: first to the provider's other free models, then to the other
            providers you saved a key for, then offline
          </span>
        </label>
        <h3>Free API keys</h3>
        <p className="note">
          Saved in Windows Credential Manager, never in the settings file. A key for more than one provider gives Kiwi
          somewhere to go when one runs out. Gemini is the best at reading screen snips.
        </p>
        {PROVIDERS.map((p) => (
          <label key={p.id}>
            <span>
              {p.label}{" "}
              {keys.includes(p.id) ? (
                <small className="ok">saved</small>
              ) : (
                <small className="url">free key: {p.keyUrl.replace("https://", "")}</small>
              )}
            </span>
            <span className="row">
              <input
                type="password"
                value={keyText[p.id] ?? ""}
                placeholder={keys.includes(p.id) ? "Saved in Windows Credential Manager" : "Paste key"}
                autoComplete="off"
                onChange={(e) => setKeyText((t) => ({ ...t, [p.id]: e.target.value }))}
              />
              <button disabled={!(keyText[p.id] ?? "").trim()} onClick={() => saveKey(p.id, keyText[p.id] ?? "")}>
                Save
              </button>
              {keys.includes(p.id) && <button onClick={() => saveKey(p.id, "")}>Remove</button>}
            </span>
            {keys.includes(p.id) && <small className="note warn">{p.privacy}</small>}
          </label>
        ))}
        <label>
          <span>Chat window model</span>
          <select value={draft.chatModel} onChange={(e) => set("chatModel", e.target.value)}>
            <option value="auto">Auto (best free model for the question)</option>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="offline">On this laptop (Ollama)</option>
          </select>
        </label>
        <label>
          <span>Offline model (Ollama)</span>
          <input
            type="text"
            value={draft.brainModel}
            spellCheck={false}
            onChange={(e) => set("brainModel", e.target.value)}
          />
        </label>
      </section>

      <section>
        <h2>Library</h2>
        <p className="note">
          Add your textbooks and notes (PDF, EPUB, TXT, MD). Kiwi indexes them on this computer and looks up the
          matching pages before each answer, so it answers from your books and tells you the page.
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
          <span>Desk life: he reads, naps, perches and plays quietly between chats</span>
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
        <div className="preview">
          <span>Preview a state</span>
          <div className="chips">
            {STATES.filter((s) => s !== "sleeping").map((s) => (
              <button key={s} onClick={() => inTauri && call("preview_state", { state: s })}>
                {s}
              </button>
            ))}
          </div>
        </div>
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
