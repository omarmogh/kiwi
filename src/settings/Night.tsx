// The night light: a click-through tint Kiwiti lays over the screen. It lives
// in the Shade tool. A preset sets everything at once (colour, strength and
// dim); the sliders underneath are only for fine-tuning.
import { useEffect, useState } from "react";
import type { Settings } from "../shared/settings";
import { kelvinRgb, nightLayers } from "../shared/kelvin";
import { call, Card, inTauri, Row, Slider, Switch, type SetSetting } from "./parts";

type Look = Pick<Settings, "nightKelvin" | "nightStrength" | "nightDim">;

// The strongest preset stops at 45%: past that is too much for most nights. Fine-tune goes further.
const PRESETS: [name: string, when: string, look: Look][] = [
  ["Evening", "Lamps on, still working", { nightKelvin: 3400, nightStrength: 15, nightDim: 0 }],
  ["Reading", "Long PDFs after dark", { nightKelvin: 2700, nightStrength: 25, nightDim: 0 }],
  ["Late night", "Past midnight", { nightKelvin: 2100, nightStrength: 35, nightDim: 10 }],
  ["Lights off", "Dark room, sleepy eyes", { nightKelvin: 1700, nightStrength: 45, nightDim: 25 }],
];
const same = (a: Look, b: Settings) => a.nightKelvin === b.nightKelvin && a.nightStrength === b.nightStrength && a.nightDim === b.nightDim;
const kTrack = `linear-gradient(90deg,${[1200, 2000, 2800, 3600, 4400, 5200, 6500].map((k) => `rgb(${kelvinRgb(k).join(",")})`).join(",")})`;

type Status = { on: boolean; manual: boolean | null; from: string | null; to: string | null };

export function NightLight({ st, set, setMany }: { st: Settings; set: SetSetting; setMany: (p: Partial<Settings>) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const refresh = () => inTauri && call<Status>("night_status").then(setStatus);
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
  const preview = (l: Look) => {
    const { warm, shade } = nightLayers(l.nightKelvin, l.nightStrength, l.nightDim);
    return `linear-gradient(${shade},${shade}),${warm}`;
  };
  const when =
    st.nightSchedule === "off"
      ? "Only when you turn it on."
      : status?.from
        ? `Tonight ${status.from} → ${status.to}${status.manual != null ? ` · ${status.manual ? "on" : "off"} by hand until the schedule's next turn` : ""}`
        : "";
  return (
    <>
      <Card title="Night light">
        <Row title="Night light" desc="A warm layer over the screen. Clicks go straight through it; Windows' own settings aren't touched.">
          <Switch on={on} set={() => call("night_toggle")} disabled={!inTauri} />
        </Row>
        <div className="presets">
          {PRESETS.map(([name, hint, look]) => (
            <button key={name} className={same(look, st) ? "on" : ""} onClick={() => setMany(look)} title={hint}>
              <span className="nl-mini">
                <i />
                <i />
                <i style={{ width: "60%" }} />
                <span style={{ background: preview(look) }} />
              </span>
              <b>{name}</b>
              <small>{hint}</small>
            </button>
          ))}
        </div>
        <details className="tune">
          <summary>Fine-tune</summary>
          <p className="hint">
            <b>Colour</b> is which light: candle orange or soft daylight. <b>Strength</b> is how much of it covers the screen. <b>Dim</b> darkens on top, below your screen's lowest brightness.
          </p>
          <Row title="Colour">
            <span className="slider kelvin">
              <input type="range" min={1200} max={6500} step={100} value={st.nightKelvin} onChange={(e) => set("nightKelvin", Number(e.target.value))} style={{ background: kTrack }} />
              <output>{st.nightKelvin} K</output>
            </span>
          </Row>
          <Row title="Strength">
            <Slider value={st.nightStrength} min={5} max={80} step={5} set={(v) => set("nightStrength", v)} fmt={(v) => `${v}%`} />
          </Row>
          <Row title="Dim">
            <Slider value={st.nightDim} min={0} max={70} step={5} set={(v) => set("nightDim", v)} fmt={(v) => (v ? `${v}%` : "Off")} />
          </Row>
          <Row title="Only the window in front" desc="Follow your PDF instead of covering every screen.">
            <Switch on={st.nightFollow} set={(v) => set("nightFollow", v)} />
          </Row>
        </details>
      </Card>
      <Card title="Schedule">
        <Row title="Turn on by itself" desc={when}>
          <select value={st.nightSchedule} onChange={(e) => set("nightSchedule", e.target.value as Settings["nightSchedule"])}>
            <option value="off">Off</option>
            <option value="sun">Sunset to sunrise</option>
            <option value="custom">Set hours</option>
          </select>
        </Row>
        {st.nightSchedule === "sun" && !st.place && !st.weatherCity && <Row title="" desc="Pick your city in Settings, Wellbeing, for exact sunset times; until then it's a guess from your time zone." />}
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
