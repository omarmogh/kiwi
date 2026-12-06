/**
 * Kiwiti's settings, shown in the Kiwiti window's Settings tab: a row of page
 * chips over one page at a time. Every change saves on its own (see useSettings).
 */
import { useEffect, useState } from "react";
import type { Settings } from "../shared/settings";
import { FAV_CHOICES, MAX_FAVOURITES } from "../shared/tools";
import { Px } from "../shared/Px";
import type { Pose } from "../avatar/sprite";
import { COUNTRIES, country, countryMethod, findPlace } from "../shared/places";
import { hhmm, isMethod, METHODS, prayerTimes, type MethodId } from "../shared/prayer";
import { HotkeyInput, keyLabel } from "./HotkeyInput";
import { Updates } from "./Updates";
import { setSoundStyle, soundStyle, SOUND_STYLES, tap, type SoundStyle } from "../avatar/sfx";
import { PhonePairing } from "./Phone";
import { SupportPage } from "./Support";
import { Avatar, call, Card, inTauri, Minutes, Row, Slider, Switch, ToastView, useSettings, type Say, type SetSetting } from "./parts";

type Book = { id: number; title: string; path: string; pages: number; passages: number; status: string };

export const PAGES = [
  ["kiwi", "feather", "Kiwiti", "How he looks, sounds and behaves on your desk."],
  ["care", "drop", "Wellbeing", "Gentle reminders, and the city used for weather and sunset."],
  ["keys", "keys", "Shortcuts", "What's on right now, and how to change it."],
  ["fav", "star", "Favourites", `Up to ${MAX_FAVOURITES} tools that pop out in little circles when you hold Ctrl and point at Kiwiti.`],
  ["spot", "search", "Spotlight", "One box for apps, files, PDFs, words and quick answers."],
  ["phone", "phone", "Phone", "Your phone as Kiwiti's stand on the home Wi-Fi."],
  ["support", "sparkle", "Support", "Keep Kiwiti free, and unlock silver, golden and diamond me."],
  ["about", "info", "About", "Version, updates, privacy and terms."],
] as const;
export type Page = (typeof PAGES)[number][0];
export const isPage = (p: string): p is Page => PAGES.some((x) => x[0] === p);

/** How Kiwiti looks while he explains each page (Duolingo-style guide). */
const MOODS: Record<string, Partial<Pose>> = {
  kiwi: { eyes: "happy", wings: "up" },
  care: { eyes: "happy" },
  keys: { eyes: "down", hx: -1, hy: 1 },
  focus: { eyes: "cross" },
  fav: { eyes: "happy", wings: "up", beak: "open" },
  spot: { eyes: "up" },
  phone: { eyes: "open", beak: "open" },
  support: { eyes: "happy", wings: "up" },
  about: { eyes: "happy" },
};

// ---------------------------------------------------------------- panel

export function SettingsPanel({ page, go }: { page: Page; go: (p: Page) => void }) {
  const { st, set, setMany, toast, say } = useSettings();
  const info = PAGES.find((p) => p[0] === page)!;
  return (
    <div className="cfg">
      <div className="snav" onWheel={(e) => { if (e.deltaY) e.currentTarget.scrollLeft += e.deltaY; }}>
        {PAGES.map(([id, icon, name]) => (
          <button key={id} className={page === id ? "on" : ""} onClick={() => go(id)}>
            <Px id={icon} size={18} />
            {name}
          </button>
        ))}
      </div>
      <div className="smain" key={page}>
        <div className="shead">
          <div className="guide">
            <Avatar pose={MOODS[page]} className="guide-kiwi" />
            <p className="bubble">{info[3]}</p>
          </div>
        </div>
        {page === "kiwi" && <KiwiPage st={st} set={set} />}
        {page === "care" && <CarePage st={st} set={set} setMany={setMany} />}
        {page === "keys" && <KeysPage st={st} set={set} />}
        {page === "fav" && <FavPage st={st} set={set} say={say} />}
        {page === "spot" && <SpotPage st={st} set={set} />}
        {page === "phone" && <PhonePage st={st} set={set} />}
        {page === "support" && <SupportPage say={say} />}
        {page === "about" && <AboutPage />}
        <small className="local"><Px id="lock" size={14} /> Everything stays on this computer</small>
      </div>
      <ToastView toast={toast} />
    </div>
  );
}

type P = { st: Settings; set: SetSetting };

// ---------------------------------------------------------------- pages

function KiwiPage({ st, set }: P) {
  return (
    <>
      <Card title="On your desk">
        <Row title="Theme" desc="System follows Windows.">
          <select value={st.theme} onChange={(e) => set("theme", e.target.value as Settings["theme"])}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </Row>
        <Row title="Size">
          <Slider value={st.avatarScale} min={0.6} max={2} step={0.1} set={(v) => set("avatarScale", v)} fmt={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row title="Where he lives" desc={st.spotFree ? "Anywhere you drop him." : "On the taskbar, nearest corner."}>
          <select value={st.spotFree ? "free" : "corner"} onChange={(e) => set("spotFree", e.target.value === "free")}>
            <option value="corner">Bottom corners</option>
            <option value="free">Wherever I drop him</option>
          </select>
        </Row>
        <Row title="Desk life" desc="He reads, naps and plays on his own.">
          <Switch on={st.deskLife} set={(v) => set("deskLife", v)} />
        </Row>
        <Row title="Dance to new songs" desc="When the song changes.">
          <Switch on={st.musicDance} set={(v) => set("musicDance", v)} />
        </Row>
        <Row title="Live island" desc="Timers and music beside him.">
          <Switch on={st.island} set={(v) => set("island", v)} />
        </Row>
        <Row title="Progress thread" desc="A thin line at the top of the screen.">
          <Switch on={st.progressThread} set={(v) => set("progressThread", v)} />
        </Row>
        <Row title="Hide during videos" desc="Fullscreen videos, games, slides and calls: he and the island step aside, then come back.">
          <Switch on={st.hideForVideo} set={(v) => set("hideForVideo", v)} />
        </Row>
      </Card>
      <Card title="Sounds">
        <Row title="Alarms and reminders">
          <Slider value={st.alertVolume} min={0} max={100} step={5} set={(v) => set("alertVolume", v)} fmt={(v) => `${v}%`} />
        </Row>
        <Row title="His little sounds" desc="Chirps, flaps and pops.">
          <Slider value={st.fxVolume} min={0} max={100} step={5} set={(v) => set("fxVolume", v)} fmt={(v) => `${v}%`} />
        </Row>
        <SoundStyleRow />
      </Card>
      <Card title="Startup">
        <Row title="Start Kiwiti with Windows">
          <Switch on={st.launchAtStartup} set={(v) => set("launchAtStartup", v)} />
        </Row>
      </Card>
      <p className="tip">Click him for your favourite tools · rub his head for scratchies · right-click for his menu · drag him anywhere.</p>
    </>
  );
}

/** Cozy, Minimal or Mute: kept in local storage so every Kiwiti window hears it at once. */
function SoundStyleRow() {
  const [style, setStyle] = useState<SoundStyle>(soundStyle);
  const pick = (v: SoundStyle) => {
    setSoundStyle(v);
    setStyle(v);
    if (v !== "mute") tap();
  };
  return (
    <Row title="Sound style" desc="Alarms always ring.">
      <span className="seg">
        {SOUND_STYLES.map(([id, name]) => (
          <button key={id} className={style === id ? "on" : ""} onClick={() => pick(id)}>{name}</button>
        ))}
      </span>
    </Row>
  );
}

function CarePage({ st, set, setMany }: P & { setMany: (p: Partial<Settings>) => void }) {
  const [land, setLand] = useState(st.place?.country ?? "");
  useEffect(() => setLand(st.place?.country ?? ""), [st.place?.country]);
  const cities = country(land)?.[2] ?? [];
  const pick = (city: string) => {
    const place = findPlace(land, city);
    setMany({ place, weatherCity: place?.city ?? "" });
  };
  return (
    <>
      <Card title="Reminders">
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
      <Card title="Where you are">
        <Row title={<><Px id="home" size={18} /> City</>} desc="For weather, sunset and prayer times.">
          <span className="place">
            <select value={land} onChange={(e) => setLand(e.target.value)}>
              <option value="">Country…</option>
              {COUNTRIES.map(([c]) => <option key={c}>{c}</option>)}
            </select>
            <select value={st.place?.country === land ? st.place.city : ""} onChange={(e) => pick(e.target.value)} disabled={!land}>
              <option value="">City…</option>
              {cities.map(([c]) => <option key={c}>{c}</option>)}
            </select>
          </span>
        </Row>
        {st.place && (
          <Row title="" desc={<button className="linkish" onClick={() => setMany({ place: null, weatherCity: "", prayer: false })}>Forget my city</button>} />
        )}
      </Card>
    </>
  );
}

/** The Prayers tool in the toolbox: today's times, the next one, and the reminder switch. */
export function Prayers() {
  const { st, set, toast } = useSettings();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const method: MethodId = isMethod(st.prayerMethod) ? st.prayerMethod : countryMethod(st.place?.country ?? "");
  const today = st.place && prayerTimes(now, st.place.lat, st.place.lon, method, st.prayerHanafi);
  const next = today && (Object.entries(today) as [string, Date][]).find(([p, d]) => p !== "Sunrise" && d > now);
  const mins = next ? Math.round((next[1].getTime() - now.getTime()) / 60000) : 0;
  return (
    <div className="cfg in-tool">
      {next && (
        <div className="next-prayer">
          <Px id="moon" size={22} />
          <b>{next[0]}</b> in {mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}
          <span className="at">{hhmm(next[1])}</span>
        </div>
      )}
      <Card title="Prayer times">
        <Row title={<><Px id="moon" size={18} /> Remind me</>} desc={st.place ? "At each prayer, and 15 min before it ends." : <>Pick your city first in <b>Settings, Wellbeing</b>.</>}>
          <Switch on={st.prayer && !!st.place} set={(v) => set("prayer", v)} disabled={!st.place} />
        </Row>
        {st.place && (
          <>
            <Row title="Calculation" desc="Auto uses your country's method.">
              <select value={st.prayerMethod} onChange={(e) => set("prayerMethod", e.target.value)}>
                <option value="auto">Auto: {METHODS[countryMethod(st.place.country)].name}</option>
                {(Object.keys(METHODS) as MethodId[]).map((m) => <option key={m} value={m}>{METHODS[m].name}</option>)}
              </select>
            </Row>
            {today && (
              <dl className="prayers">
                {(Object.keys(today) as (keyof typeof today)[]).map((p) => (
                  <div key={p}><dt>{p}</dt><dd>{hhmm(today[p])}</dd></div>
                ))}
              </dl>
            )}
          </>
        )}
      </Card>
      <ToastView toast={toast} />
    </div>
  );
}

function KeysPage({ st, set }: P) {
  const keys: [keyof Settings, string, string][] = [
    ["showHotkey", "Show / hide Kiwiti", ""],
    ["spotlightHotkey", "Spotlight", "Apps, files, books, definitions, the web"],
    ["toolsHotkey", "Kiwiti window", "Your tools and these settings"],
    ["snipHotkey", "Snip the screen", "Copy text, Google Lens, vault, pin or edit"],
    ["nightHotkey", "Night light", "Warm tint over bright pages"],
    ["cardHotkey", "Selection to Cards", "Copies the text you selected into your Inbox deck"],
  ];
  const mod = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", off: "" }[st.clickModifier];
  const now: [string[], string][] = [
    ...keys.filter(([k]) => st[k]).map(([k, t]): [string[], string] => [String(st[k]).split("+"), t]),
    [["Right-click Kiwiti"], "His menu"],
    ...(mod
      ? ([
          [[mod, "click Kiwiti"], "Spotlight"],
          [[mod, "hold Kiwiti"], "Kiwiti window"],
          [[mod, "point at Kiwiti"], "Favourite tools"],
        ] as [string[], string][])
      : []),
  ];
  return (
    <>
      <Card title="On right now">
        <dl className="cheat now">
          {now.map(([combo, what]) => (
            <div key={what}>
              <dt>{combo.map((c, i) => <kbd key={i}>{keyLabel(c)}</kbd>)}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="Change them">
        {keys.map(([k, t, d]) => (
          <Row key={k} title={t} desc={d || undefined}>
            <HotkeyInput value={st[k] as string} onChange={(v) => set(k, v as never)} optional={k !== "showHotkey"} />
          </Row>
        ))}
        {st.snipHotkey === "PrintScreen" && <PrtScNote />}
      </Card>
      <Card title="Clicking Kiwiti">
        <Row title="Held key" desc="Hold it: hover for tools, click for Spotlight, long-press for the toolbox.">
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

/** Windows 11 opens its own Snipping Tool on Print Screen unless told not to. */
function PrtScNote() {
  const [taken, setTaken] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (inTauri) call<boolean>("prtsc_taken").then(setTaken);
  }, []);
  if (!taken) return null;
  const free = () =>
    call("free_prtsc").then(
      () => call<boolean>("prtsc_taken").then(setTaken),
      (e) => setErr(String(e)),
    );
  return (
    <Row
      title="Windows has Print Screen"
      desc={err || "Its Snipping Tool opens on top of Kiwiti's snip. This turns off Windows' “Use the Print screen key to open screen capture” (Settings, Accessibility, Keyboard), so the key is Kiwiti's."}
    >
      <button className="btn" onClick={free}>Give it to Kiwiti</button>
    </Row>
  );
}

function FavPage({ st, set, say }: P & { say: Say }) {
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
        <Row title="Google suggestions" desc="What you type is sent to Google.">
          <Switch on={st.spotlightWeb} set={(v) => set("spotlightWeb", v)} />
        </Row>
        <Row title="Web results" desc="Shown beside Spotlight.">
          <select value={st.webEngine} onChange={(e) => set("webEngine", e.target.value as typeof st.webEngine)}>
            <option value="kiwi">Kiwiti (light, Wikipedia + web)</option>
            <option value="google">Google</option>
            <option value="bing">Bing</option>
          </select>
        </Row>
        <Row title="Dictionary" desc="Online: Wiktionary. Offline: WordNet (10 MB, once).">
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
          <dt>&gt; night</dt><dd>Kiwiti commands start with &gt;</dd>
        </dl>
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
      <p className="hint">Add a book and Spotlight finds the exact page for any word in it.</p>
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

/** Why it's worth 10 seconds: what the phone app does, one line each. */
const PERKS: [string, string, string][] = [
  ["folder", "Drop a file on Kiwiti, it's on your phone", "Photos, PDFs, notes: they wait in your phone's Pocket, even if it was off."],
  ["phone", "Phone photos, straight to the laptop", "Share from your gallery to Kiwiti. No cables, no emailing yourself."],
  ["sounds", "A remote for your music", "Play, pause and skip from across the room."],
  ["timer", "Timers and focus that follow you", "Start a Pomodoro here, watch it there. Flashcards, tasks and deadlines too."],
  ["moon", "A bedside clock with him in it", "Leave it on his page: the screen fades to black, just the time and Kiwiti."],
];

function PhonePage({ st, set }: P) {
  return (
    <Card>
      <Row title="Kiwiti on your phone" desc="Your laptop's music, timers, flashcards and files, in your pocket. Free, private, ready in 10 seconds.">
        <Switch on={st.phone} set={(v) => set("phone", v)} />
      </Row>
      <ul className="perks">
        {PERKS.map(([icon, t, d]) => (
          <li key={t}>
            <Px id={icon} size={22} />
            <div>
              <b>{t}</b>
              <small>{d}</small>
            </div>
          </li>
        ))}
      </ul>
      {!st.phone && <p className="note">Turn it on to get your code.</p>}
      <PhonePairing enabled={st.phone} />
    </Card>
  );
}

function AboutPage() {
  return (
    <>
      <Updates />
      <Card title="Privacy">
        <p className="hint">No account, no AI, no tracking. Everything stays on this computer. Online only: Google suggestions (if on), weather, Google Lens when you ask, the dictionary download, and a supporter code check.</p>
      </Card>
      <Card title="Legal">
        <p className="hint">© 2025–2026 Kiwiti. All rights reserved. Kiwiti, Kiwiti the bird and his artwork are protected by copyright and may not be copied or resold. The medical tools are for learning only, not medical advice.</p>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {([["Terms of use", "terms"], ["Privacy policy", "privacy"], ["Donations and refunds", "donations"], ["Copyright", "copyright"]] as const).map(([t, h]) => (
            <button key={h} className="btn ghost" onClick={() => void call("reader_open_url", { url: `https://omarmogh.github.io/kiwi/legal.html#${h}` })}>{t}</button>
          ))}
        </div>
      </Card>
    </>
  );
}
