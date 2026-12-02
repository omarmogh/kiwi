/**
 * Kiwi's settings: a sidebar of small pages instead of one long scroll.
 * Every change saves on its own (no Save button); if the app refuses one
 * (say, a shortcut another app holds) a toast says why and it snaps back.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_SETTINGS, type Settings } from "../shared/settings";
import { FAV_CHOICES, MAX_FAVOURITES } from "../shared/tools";
import { Px } from "../shared/Px";
import { bird, paint, restPose, type Pose } from "../avatar/sprite";
import { HotkeyInput } from "./HotkeyInput";
import { Updates } from "./Updates";
import { PhonePairing } from "./Phone";
import { kelvinRgb, nightLayers } from "../shared/kelvin";

const inTauri = "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

type Book = { id: number; title: string; path: string; pages: number; passages: number; status: string };
type Set = <K extends keyof Settings>(k: K, v: Settings[K], now?: boolean) => void;

const PAGES = [
  ["kiwi", "feather", "Kiwi", "How he looks, sounds and behaves on your desk."],
  ["care", "drop", "Wellbeing", "Gentle reminders in his speech bubble. They're on by default; set any to Off."],
  ["keys", "keys", "Shortcuts", "Click a shortcut, then press the keys you want."],
  ["focus", "target", "Focus", "Help staying on task during a sprint."],
  ["fav", "star", "Favourites", `Up to ${MAX_FAVOURITES} tools that pop out in little circles when you hold Ctrl and hover over Kiwi.`],
  ["spot", "search", "Spotlight", "One box for apps, files, PDFs, words and quick answers."],
  ["read", "moon", "Reading", "Comfort for long nights with scanned textbooks."],
  ["phone", "phone", "Phone", "Your phone as Kiwi's stand on the home Wi-Fi."],
  ["about", "info", "About", "Version and privacy."],
] as const;
type Page = (typeof PAGES)[number][0];

const remembered = (): Page => {
  try {
    const p = localStorage.getItem("kiwi.settings.page");
    if (PAGES.some((x) => x[0] === p)) return p as Page;
  } catch {}
  return "kiwi";
};

// ---------------------------------------------------------------- small parts

function Row({ title, desc, children, wide }: { title: ReactNode; desc?: ReactNode; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={`srow${wide ? " wide" : ""}`}>
      <div className="lbl">
        <div className="t">{title}</div>
        {desc && <div className="d">{desc}</div>}
      </div>
      {children && <div className="ctl">{children}</div>}
    </div>
  );
}

function Switch({ on, set, disabled }: { on: boolean; set: (v: boolean) => void; disabled?: boolean }) {
  return <button role="switch" aria-checked={on} disabled={disabled} className={`switch${on ? " on" : ""}`} onClick={() => set(!on)}><i /></button>;
}

function Slider({ value, min, max, step, set, fmt }: { value: number; min: number; max: number; step: number; set: (v: number) => void; fmt: (v: number) => string }) {
  return (
    <span className="slider">
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} style={{ ["--p" as string]: `${((value - min) / (max - min)) * 100}%` }} />
      <output>{fmt(value)}</output>
    </span>
  );
}

function Minutes({ value, options, set, every = true }: { value: number; options: number[]; set: (v: number) => void; every?: boolean }) {
  return (
    <select value={value} onChange={(e) => set(Number(e.target.value))}>
      {options.map((m) => (
        <option key={m} value={m}>{m ? (every ? `Every ${m} min` : `${m} min`) : "Off"}</option>
      ))}
    </select>
  );
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="card">
      {title && <h3>{title}</h3>}
      {children}
    </section>
  );
}

function Avatar({ pose, className = "me" }: { pose?: Partial<Pose>; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(pose ?? {});
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, 24, 24);
    paint(g, bird({ ...restPose(), ...pose }), 0, 0);
  }, [key]);
  return <canvas ref={ref} width={24} height={24} className={className} />;
}

/** How Kiwi looks while he explains each page (Duolingo-style guide). */
const MOODS: Record<string, Partial<Pose>> = {
  kiwi: { eyes: "happy", wings: "up" },
  care: { eyes: "happy" },
  keys: { eyes: "down", hx: -1, hy: 1 },
  focus: { eyes: "cross" },
  fav: { eyes: "happy", wings: "up", beak: "open" },
  spot: { eyes: "up" },
  read: { eyes: "closed", fluff: true },
  phone: { eyes: "open", beak: "open" },
  about: { eyes: "happy" },
};

// ---------------------------------------------------------------- app

export function SettingsApp() {
  const [st, setSt] = useState<Settings>(DEFAULT_SETTINGS);
  const saved = useRef<Settings>(DEFAULT_SETTINGS);
  const [page, setPage] = useState<Page>(remembered);
  const [toast, setToast] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const timer = useRef(0);
  const toastTimer = useRef(0);

  useEffect(() => {
    if (!inTauri) return;
    call<Settings>("get_settings").then((s) => {
      saved.current = s;
      setSt(s);
    });
  }, []);

  const say = (kind: "ok" | "error", text: string) => {
    setToast({ kind, text });
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === "error" ? 6000 : 1600);
  };

  const save = async (next: Settings) => {
    if (!inTauri) return;
    try {
      const s = await call<Settings>("save_settings", { settings: next });
      saved.current = s;
      say("ok", "Saved");
    } catch (e) {
      setSt(saved.current);
      say("error", String(e));
    }
  };

  /** Change one setting; text fields wait for a pause in typing. */
  const set: Set = (k, v, now = true) => {
    setSt((cur) => {
      const next = { ...cur, [k]: v };
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => save(next), now ? 0 : 600);
      return next;
    });
  };

  const go = (p: Page) => {
    setPage(p);
    try {
      localStorage.setItem("kiwi.settings.page", p);
    } catch {}
  };
  // An urgent update opens Settings on About, where Updates lives.
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) => listen<Page>("settings://page", (e) => go(e.payload)).then((u) => (off = u)));
    return () => off?.();
  }, []);
  const info = PAGES.find((p) => p[0] === page)!;

  return (
    <div className="shell">
      <nav>
        <div className="brand">
          <Avatar />
          <div>
            <b>Kiwi</b>
            <small>Settings</small>
          </div>
        </div>
        {PAGES.map(([id, icon, name]) => (
          <button key={id} className={page === id ? "on" : ""} onClick={() => go(id)}>
            <span className="ic"><Px id={icon} size={20} /></span>
            {name}
          </button>
        ))}
        <div className="grow" />
        <small className="local"><Px id="lock" size={14} /> Everything stays on this computer</small>
      </nav>

      <main key={page}>
        <header>
          <h1>
            <Px id={info[1]} size={28} /> {info[2]}
          </h1>
          <div className="guide">
            <Avatar pose={MOODS[page]} className="guide-kiwi" />
            <p className="bubble">{info[3]}</p>
          </div>
        </header>
        {page === "kiwi" && <KiwiPage st={st} set={set} />}
        {page === "care" && <CarePage st={st} set={set} />}
        {page === "keys" && <KeysPage st={st} set={set} />}
        {page === "focus" && <FocusPage st={st} set={set} />}
        {page === "fav" && <FavPage st={st} set={set} say={say} />}
        {page === "spot" && <SpotPage st={st} set={set} />}
        {page === "read" && <ReadPage st={st} set={set} />}
        {page === "phone" && <PhonePage st={st} set={set} />}
        {page === "about" && <AboutPage />}
      </main>

      {toast && <div className={`toast ${toast.kind}`}><Px id={toast.kind === "ok" ? "check" : "bell"} size={16} /> {toast.text}</div>}
    </div>
  );
}

type P = { st: Settings; set: Set };

// ---------------------------------------------------------------- pages

function KiwiPage({ st, set }: P) {
  return (
    <>
      <Card title="On your desk">
        <Row title="Theme" desc="Light or dark for every Kiwi window: Settings, the toolbox, Spotlight, the reader and pins. System follows Windows.">
          <select value={st.theme} onChange={(e) => set("theme", e.target.value as Settings["theme"])}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </Row>
        <Row title="Size">
          <Slider value={st.avatarScale} min={0.6} max={2} step={0.1} set={(v) => set("avatarScale", v)} fmt={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row title="Where he lives" desc={st.spotFree ? "Drag him anywhere and he stays. Drop him near the bottom and he lands on the taskbar." : "On the taskbar, in the bottom corner nearest to where you drop him."}>
          <select value={st.spotFree ? "free" : "corner"} onChange={(e) => set("spotFree", e.target.value === "free")}>
            <option value="corner">Bottom corners</option>
            <option value="free">Wherever I drop him</option>
          </select>
        </Row>
        <Row title="Desk life" desc="He reads, naps, perches and plays quietly when you're not talking to him.">
          <Switch on={st.deskLife} set={(v) => set("deskLife", v)} />
        </Row>
        <Row title="Dance to new songs" desc="A few seconds of bopping when the track changes.">
          <Switch on={st.musicDance} set={(v) => set("musicDance", v)} />
        </Row>
        <Row title="Live island" desc="Timers, Pomodoro and the song playing, right next to him.">
          <Switch on={st.island} set={(v) => set("island", v)} />
        </Row>
        <Row title="Progress thread" desc="A thin glowing line along the very top of the screen for the Pomodoro or next timer. Blocks nothing.">
          <Switch on={st.progressThread} set={(v) => set("progressThread", v)} />
        </Row>
      </Card>
      <Card title="Sounds">
        <Row title="Alarms and reminders">
          <Slider value={st.alertVolume} min={0} max={100} step={5} set={(v) => set("alertVolume", v)} fmt={(v) => `${v}%`} />
        </Row>
        <Row title="His little sounds" desc="Chirps, flaps and pops.">
          <Slider value={st.fxVolume} min={0} max={100} step={5} set={(v) => set("fxVolume", v)} fmt={(v) => `${v}%`} />
        </Row>
      </Card>
      <Card title="Startup">
        <Row title="Start Kiwi with Windows">
          <Switch on={st.launchAtStartup} set={(v) => set("launchAtStartup", v)} />
        </Row>
      </Card>
      <p className="tip">Click him for your favourite tools · rub his head for scratchies · right-click for his menu · drag him anywhere.</p>
    </>
  );
}

function CarePage({ st, set }: P) {
  return (
    <Card>
      <Row title={<><Px id="drop" size={18} /> Drink water</>}>
        <Minutes value={st.waterMinutes} options={[0, 20, 30, 45, 60, 90, 120]} set={(v) => set("waterMinutes", v)} />
      </Row>
      <Row title={<><Px id="chair" size={18} /> Sit up straight</>}>
        <Minutes value={st.postureMinutes} options={[0, 15, 20, 30, 45, 60, 90]} set={(v) => set("postureMinutes", v)} />
      </Row>
      <Row title={<><Px id="walk" size={18} /> Stand up and stretch</>} desc="After this long working without a break.">
        <Minutes value={st.breakMinutes} options={[0, 45, 60, 90, 120]} set={(v) => set("breakMinutes", v)} every={false} />
      </Row>
    </Card>
  );
}

function KeysPage({ st, set }: P) {
  const keys: [keyof Settings, string, string][] = [
    ["showHotkey", "Show / hide Kiwi", ""],
    ["spotlightHotkey", "Spotlight", "Apps, files, books, definitions, the web"],
    ["toolsHotkey", "Toolbox", "Pomodoro, flashcards, calculators…"],
    ["snipHotkey", "Snip the screen", "Copy text, Google Lens, vault, pin or edit"],
    ["nightHotkey", "Night light", "Warm tint over bright pages"],
    ["cardHotkey", "Selection to Cards", "Copies the text you selected into your Inbox deck"],
  ];
  return (
    <>
      <Card>
        {keys.map(([k, t, d]) => (
          <Row key={k} title={t} desc={d || undefined}>
            <HotkeyInput value={st[k] as string} onChange={(v) => set(k, v as never)} optional={k !== "showHotkey"} />
          </Row>
        ))}
      </Card>
      <Card title="Clicking Kiwi">
        <Row title="Held key" desc="With this key held: hovering shows your favourite tools, a click opens Spotlight, a long press opens the toolbox.">
          <select value={st.clickModifier} onChange={(e) => set("clickModifier", e.target.value as Settings["clickModifier"])}>
            <option value="ctrl">Ctrl</option>
            <option value="alt">Alt</option>
            <option value="shift">Shift</option>
            <option value="off">Off</option>
          </select>
        </Row>
      </Card>
    </>
  );
}

function FocusPage({ st, set }: P) {
  const [words, setWords] = useState(st.distractions.join(", "));
  return (
    <Card>
      <Row title="Pause music for lectures" desc="Spotify and friends pause while a video plays and resume after.">
        <Switch on={st.lecturePause} set={(v) => set("lecturePause", v)} />
      </Row>
      <Row title="Distraction stare" desc="During a Pomodoro sprint, Kiwi gives you a look when you drift.">
        <Switch on={st.distractionNudge} set={(v) => set("distractionNudge", v)} />
      </Row>
      <Row title="What counts as a distraction" desc="App names or words in a window title, separated by commas." wide>
        <textarea
          rows={2}
          value={words}
          spellCheck={false}
          disabled={!st.distractionNudge}
          onChange={(e) => {
            setWords(e.target.value);
            set("distractions", e.target.value.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean), false);
          }}
        />
      </Row>
    </Card>
  );
}

function FavPage({ st, set, say }: P & { say: (k: "ok" | "error", t: string) => void }) {
  const fav = st.favourites;
  const flip = (id: string) => {
    if (fav.includes(id)) return set("favourites", fav.filter((f) => f !== id));
    if (fav.length >= MAX_FAVOURITES) return say("error", `Five at most: unstar one first.`);
    set("favourites", [...fav, id]);
  };
  const pick = (id: string) => FAV_CHOICES.find((t) => t[0] === id);
  return (
    <>
      <Card>
        <div className="ring">
          <div className="slots">
            {Array.from({ length: MAX_FAVOURITES }, (_, i) => {
              const t = pick(fav[i] ?? "");
              return (
                <button key={i} className={`slot${t ? " full" : ""}`} title={t ? `${t[2]} (click to remove)` : "Empty"} onClick={() => t && flip(t[0])}>
                  {t ? <Px id={t[1]} size={22} /> : ""}
                </button>
              );
            })}
          </div>
          <Avatar />
          <small>{fav.length ? `${fav.length} of ${MAX_FAVOURITES}` : "Star tools below"}</small>
        </div>
      </Card>
      <Card title="Tools">
        <div className="tiles">
          {FAV_CHOICES.map(([id, icon, name]) => (
            <button key={id} className={`tile${fav.includes(id) ? " on" : ""}`} onClick={() => flip(id)}>
              <span className="em"><Px id={icon} size={22} /></span>
              <span>{name}</span>
              <i><Px id={fav.includes(id) ? "star" : "starOff"} size={16} /></i>
            </button>
          ))}
        </div>
      </Card>
    </>
  );
}

function SpotPage({ st, set }: P) {
  const [dict, setDict] = useState<"idle" | "busy" | "ok" | string>("idle");
  const warm = () => {
    setDict("busy");
    call("dict_get").then(() => setDict("ok"), (e) => setDict(String(e)));
  };
  return (
    <>
      <Card>
        <Row title="Google suggestions" desc="Suggestions as you type. What you type is sent to Google.">
          <Switch on={st.spotlightWeb} set={(v) => set("spotlightWeb", v)} />
        </Row>
        <Row title="Web results" desc="What the panel beside Spotlight shows when you search the web. Google and Bing show their real page (AI overview, Images, Videos tabs) and use a bit more memory while open.">
          <select value={st.webEngine} onChange={(e) => set("webEngine", e.target.value as typeof st.webEngine)}>
            <option value="kiwi">Kiwi (light, Wikipedia + web)</option>
            <option value="google">Google</option>
            <option value="bing">Bing</option>
          </select>
        </Row>
        <Row title="Weather city" desc="Type “weather”. From Open-Meteo, only the city name is sent.">
          <input type="text" value={st.weatherCity} spellCheck={false} placeholder="e.g. Amman" onChange={(e) => set("weatherCity", e.target.value, false)} />
        </Row>
        <Row title="Dictionary" desc="Type a word, or “define word”. Online it uses Wiktionary (free) and keeps every word you look up; offline it uses WordNet, about 10 MB, downloaded once.">
          <button className="btn" disabled={!inTauri || dict === "busy" || dict === "ok"} onClick={warm}>
            {dict === "busy" ? "Getting it…" : dict === "ok" ? "Ready" : "Get it now"}
          </button>
        </Row>
        {dict !== "idle" && dict !== "busy" && dict !== "ok" && <p className="warn">{dict}</p>}
      </Card>
      <LibraryPage />
      <Card title="Things to type">
        <dl className="cheat">
          <dt>serendipity</dt><dd>then “Look up definition”</dd>
          <dt>define ran</dt><dd>meanings, offline</dd>
          <dt>peek guyton 143</dt><dd>page 143 in a floating window</dd>
          <dt>timer 25m tea</dt><dd>start a timer</dd>
          <dt>2.5 mg/kg * 70</dt><dd>quick maths and units</dd>
          <dt>&gt; night</dt><dd>Kiwi commands start with &gt;</dd>
        </dl>
      </Card>
    </>
  );
}

const KELVINS: [number, string][] = [
  [1900, "Candle"],
  [2700, "Sunset"],
  [3400, "Reading"],
  [4500, "Soft"],
];
const kTrack = `linear-gradient(90deg,${[1200, 2000, 2800, 3600, 4400, 5200, 6500].map((k) => `rgb(${kelvinRgb(k).join(",")})`).join(",")})`;

function ReadPage({ st, set }: P) {
  const [status, setStatus] = useState<{ on: boolean; manual: boolean | null; from: string | null; to: string | null } | null>(null);
  const refresh = () => inTauri && call<typeof status>("night_status").then(setStatus);
  useEffect(() => {
    if (!inTauri) return;
    refresh();
    let off: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) => listen<boolean>("night://state", () => refresh()).then((u) => (off = u)));
    return () => off?.();
  }, []);
  useEffect(() => {
    const t = setTimeout(refresh, 400); // after the settings are saved
    return () => clearTimeout(t);
  }, [st.nightSchedule, st.nightFrom, st.nightTo, st.weatherCity]);
  const on = !!status?.on;
  const { warm, shade } = nightLayers(st.nightKelvin, st.nightStrength, st.nightDim);
  const when =
    st.nightSchedule === "off"
      ? "Only when you turn it on."
      : status?.from
        ? `Tonight ${status.from} → ${status.to}${status.manual != null ? ` · ${status.manual ? "on" : "off"} by hand until the schedule's next turn` : ""}`
        : "";
  return (
    <>
      <Card title="Night light">
        <Row title="Night light" desc="A click-through tint over the screen. Windows' own Night light and display settings aren't touched.">
          <Switch on={on} set={() => call("night_toggle")} disabled={!inTauri} />
        </Row>
        <Row title="Preview" desc="White page, as it will look.">
          <div className="nl-prev">
            <div className="nl-page">
              <b>Chapter 4</b>
              <i /><i /><i /><i style={{ width: "60%" }} />
            </div>
            <div className="nl-tint" style={{ background: `linear-gradient(${shade},${shade}),${warm}` }} />
          </div>
        </Row>
        <Row title="Colour temperature" desc="Lower is warmer. Daylight is about 6500 K.">
          <span className="slider kelvin">
            <input type="range" min={1200} max={6500} step={100} value={st.nightKelvin} onChange={(e) => set("nightKelvin", Number(e.target.value))} style={{ background: kTrack }} />
            <output>{st.nightKelvin} K</output>
          </span>
        </Row>
        <Row title="">
          <div className="swatches">
            {KELVINS.map(([k, name]) => (
              <button key={k} className={st.nightKelvin === k ? "on" : ""} onClick={() => set("nightKelvin", k)}>
                <i style={{ background: `rgb(${kelvinRgb(k).join(",")})`, opacity: 1 }} />
                {name}
              </button>
            ))}
          </div>
        </Row>
        <Row title="Warmth" desc="How much of the colour goes over the screen.">
          <Slider value={st.nightStrength} min={5} max={80} step={5} set={(v) => set("nightStrength", v)} fmt={(v) => `${v}%`} />
        </Row>
        <Row title="Dim" desc="Darker than your screen's lowest brightness.">
          <Slider value={st.nightDim} min={0} max={70} step={5} set={(v) => set("nightDim", v)} fmt={(v) => (v ? `${v}%` : "Off")} />
        </Row>
        <Row title="Only the window in front" desc="Follow your PDF instead of covering every screen.">
          <Switch on={st.nightFollow} set={(v) => set("nightFollow", v)} />
        </Row>
      </Card>
      <Card title="Schedule">
        <Row title="Turn on by itself" desc={when}>
          <select value={st.nightSchedule} onChange={(e) => set("nightSchedule", e.target.value as Settings["nightSchedule"])}>
            <option value="off">Off</option>
            <option value="sun">Sunset to sunrise</option>
            <option value="custom">Set hours</option>
          </select>
        </Row>
        {st.nightSchedule === "sun" && !st.weatherCity && <Row title="" desc="Set a weather city (Spotlight page) for exact sunset times; until then it's a guess from your time zone." />}
        {st.nightSchedule === "custom" && (
          <Row title="Hours">
            <span className="nl-hours">
              <input type="time" value={st.nightFrom} onChange={(e) => e.target.value && set("nightFrom", e.target.value)} />
              <span>to</span>
              <input type="time" value={st.nightTo} onChange={(e) => e.target.value && set("nightTo", e.target.value)} />
            </span>
          </Row>
        )}
        {st.nightSchedule !== "off" && (
          <Row title="Fade" desc="Eases in and out at the ends, so you barely notice.">
            <Slider value={st.nightFade} min={0} max={60} step={5} set={(v) => set("nightFade", v)} fmt={(v) => (v ? `${v} min` : "Instant")} />
          </Row>
        )}
      </Card>
    </>
  );
}

function LibraryPage() {
  const [books, setBooks] = useState<Book[]>([]);
  useEffect(() => {
    if (!inTauri) return;
    const refresh = () => call<Book[]>("library_list").then(setBooks).catch(() => {});
    refresh();
    let off: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) => listen("kiwi://library", refresh).then((u) => (off = u)));
    return () => off?.();
  }, []);
  return (
    <Card title="Search inside your books">
      <p className="hint">Spotlight finds any PDF by its name on its own. Books you add here also get every page read and indexed, so typing a word or phrase finds the exact page it's on (and “peek guyton 143” works). Best for textbooks you study from.</p>
      {books.length === 0 && <p className="hint">No books yet. PDF, EPUB, TXT and MD all work.</p>}
      <ul className="books">
        {books.map((b) => (
          <li key={b.id} title={b.path}>
            <span className="bk"><Px id="book" size={20} /></span>
            <div>
              <div className="t">{b.title}</div>
              <small className={b.status.startsWith("error") || b.status.startsWith("no text") ? "warn" : ""}>
                {b.status === "ready" ? `${b.pages ? `${b.pages} pages · ` : ""}${b.passages.toLocaleString()} passages` : b.status}
              </small>
            </div>
            <button className="x" title="Remove from library" onClick={() => call<Book[]>("library_remove", { id: b.id }).then(setBooks)}>×</button>
          </li>
        ))}
      </ul>
      <div>
        <button className="btn pri" disabled={!inTauri} onClick={() => call<Book[]>("library_add").then(setBooks).catch(() => {})}>+ Add books…</button>
      </div>
    </Card>
  );
}

function PhonePage({ st, set }: P) {
  return (
    <Card>
      <Row title="Phone holder" desc="Always-on widgets on your phone that control this laptop; Kiwi can hop over to it. Only phones on your Wi-Fi with the pairing code can connect.">
        <Switch on={st.phone} set={(v) => set("phone", v)} />
      </Row>
      <PhonePairing enabled={st.phone} />
    </Card>
  );
}

function AboutPage() {
  return (
    <>
      <Updates />
      <Card title="Privacy">
        <p className="hint">Kiwi has no account and no AI. Settings, notes, cards and your library stay in this computer's app folders. The only things that go online are Google suggestions (if on), the weather city, Google Lens when you ask for it, and the one-time dictionary download.</p>
      </Card>
    </>
  );
}
