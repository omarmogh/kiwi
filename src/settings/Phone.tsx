import { useEffect, useState } from "react";
import qrcode from "qrcode-generator";

const inTauri = "__TAURI_INTERNALS__" in window;
type Info = { on: boolean; url: string | null; ip_url: string | null; error: string | null; phones: number; where: string };
type Device = { id: string; secret: string; name: string; added: number; seen: number };

/** The phone app (a web app, installable from the browser): kiwi-pet's GitHub Pages. */
export const PHONE_APP = "https://omarmogh.github.io/kiwi/app/";

async function call<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

function svgQr(text: string) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true });
}

function ago(ms: number) {
  const s = (Date.now() - ms) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

/**
 * Pairing for Kiwi Link: scan once, linked for good (any network, nothing to
 * rescan). The list of linked phones, and the home Wi-Fi page as a fallback
 * for places with no internet.
 */
export function PhonePairing({ enabled }: { enabled: boolean }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [code, setCode] = useState<Device | null>(null);
  const [devs, setDevs] = useState<Device[]>([]);
  const [err, setErr] = useState("");
  const [wifi, setWifi] = useState(false);
  const [byIp, setByIp] = useState(false);
  const [just, setJust] = useState("");

  useEffect(() => {
    if (!inTauri || !enabled) return setInfo(null);
    let alive = true;
    const load = async () => {
      try {
        const i = await call<Info>("phone_info");
        const d = await call<Device[]>("link_devices");
        if (!alive) return;
        setInfo(i);
        setDevs(d.filter((x) => x.seen));
        setCode(d.find((x) => !x.seen) ?? (await call<Device>("link_pair")));
      } catch (e) {
        if (alive) setErr(String(e));
      }
    };
    void load();
    const t = window.setInterval(load, 3000);
    // A phone used the code: celebrate, and show a fresh code for the next one.
    let un: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<string>("link://paired", async () => {
        await load();
        const d = await call<Device[]>("link_devices");
        const newest = d.filter((x) => x.seen).sort((a, b) => b.seen - a.seen)[0];
        setJust(newest?.name || "your phone");
        setTimeout(() => setJust(""), 6000);
      }).then((u) => (un = u)),
    );
    return () => {
      alive = false;
      clearInterval(t);
      un?.();
    };
  }, [enabled]);

  if (!enabled) return null;
  if (err) return <p className="note warn">{err}</p>;
  if (!info || !code) return <p className="note">Starting…</p>;
  if (info.error) return <p className="note warn">{info.error}</p>;

  const pairUrl = `${PHONE_APP}#p=${code.id}.${code.secret}`;
  const wifiUrl = (byIp ? info.ip_url : info.url) ?? info.ip_url ?? info.url;

  async function forget(d: Device) {
    if (!confirm(`Unlink ${d.name || "this phone"}? It will need to scan again.`)) return;
    await call("link_forget", { id: d.id });
    setDevs(devs.filter((x) => x.id !== d.id));
  }
  async function rename(d: Device) {
    const name = prompt("Name this phone", d.name || "")?.trim();
    if (!name) return;
    await call("link_rename", { id: d.id, name });
    setDevs(devs.map((x) => (x.id === d.id ? { ...x, name } : x)));
  }
  async function renew() {
    if (!confirm("Make a new Wi-Fi code? Phones using the Wi-Fi page will need to scan again.")) return;
    await call("phone_new_code");
    setInfo(await call<Info>("phone_info"));
  }

  return (
    <div className="phonelink">
      {just && <div className="paired">Linked with {just}! That was the only time: from now on it just works.</div>}
      <div className="phone">
        <div className="qr" dangerouslySetInnerHTML={{ __html: svgQr(wifi && wifiUrl ? wifiUrl : pairUrl) }} />
        {wifi ? (
          <div>
            <p className="note"><b>Home Wi-Fi page</b> (works with no internet)</p>
            <ol className="note">
              <li>Phone on the same Wi-Fi as this laptop: scan with the camera.</li>
              <li>If Windows asks about the firewall, allow <i>private</i> networks only.</li>
            </ol>
            <p className="note">
              {info.url && info.ip_url && <button className="link" onClick={() => setByIp(!byIp)}>{byIp ? "Use the laptop name" : "Page won't open? Use the address"}</button>}{" "}
              <button className="link" onClick={renew}>New Wi-Fi code</button>{" "}
              <button className="link" onClick={() => setWifi(false)}>Back to Kiwi Link</button>
            </p>
          </div>
        ) : (
          <div>
            <p className="note"><b>Point your phone's camera here. Once, ever.</b></p>
            <ol className="note">
              <li>Open the link it shows.</li>
              <li>Add it to your home screen: on iPhone, Share → <i>Add to Home Screen</i>. On Android, <i>Install app</i>.</li>
              <li>Done. It finds this laptop by itself every time, at home, at school, anywhere.</li>
            </ol>
            <p className="note">
              Private: end-to-end encrypted, so nobody else can read it, not even us. On the same Wi-Fi it goes straight across, at full speed. No account.{" "}
              <button className="link" onClick={() => setWifi(true)}>No internet? Use the home Wi-Fi page</button>
            </p>
          </div>
        )}
      </div>
      {devs.length > 0 && (
        <div className="devs">
          {devs.map((d) => (
            <div className="dev" key={d.id}>
              <span className="dot" />
              <span className="nm">{d.name || "Phone"}</span>
              <span className="when">linked · seen {ago(d.seen)}</span>
              <button className="link" onClick={() => rename(d)}>Rename</button>
              <button className="link" onClick={() => forget(d)}>Unlink</button>
            </div>
          ))}
        </div>
      )}
      {info.phones > 0 && <p className="note"><b>{info.phones} connected now{info.where === "phone" ? " · Kiwiti's on the phone" : ""}</b></p>}
    </div>
  );
}
