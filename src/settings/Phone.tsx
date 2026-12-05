import { useEffect, useState } from "react";
import qrcode from "qrcode-generator";

const inTauri = "__TAURI_INTERNALS__" in window;
type Info = { on: boolean; url: string | null; ip_url: string | null; error: string | null; phones: number; where: string };

async function call<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** The pairing QR code and status for the phone holder (shown once it's switched on and saved). */
export function PhonePairing({ enabled }: { enabled: boolean }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState("");
  const [byIp, setByIp] = useState(false);

  useEffect(() => {
    if (!inTauri || !enabled) return setInfo(null);
    let alive = true;
    const load = () => call<Info>("phone_info").then((i) => alive && setInfo(i)).catch((e) => alive && setErr(String(e)));
    void load();
    const t = window.setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [enabled]);

  if (!enabled) return null;
  if (err) return <p className="note warn">{err}</p>;
  if (!info) return <p className="note">Starting…</p>;
  if (info.error) return <p className="note warn">{info.error}</p>;
  const link = (byIp ? info.ip_url : info.url) ?? info.ip_url ?? info.url;
  if (!link) return <p className="note warn">No Wi-Fi network found. Connect this laptop to Wi-Fi, then reopen Settings.</p>;

  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true });

  async function renew() {
    if (!confirm("Make a new pairing code? Phones already paired will need to scan again.")) return;
    try {
      await call("phone_new_code");
      setInfo(await call<Info>("phone_info"));
    } catch (e) {
      setErr(String(e));
    }
  }

  return (
    <div className="phone">
      <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
      <div>
        <p className="note">
          <b>
            {info.phones
              ? `${info.phones} phone${info.phones > 1 ? "s" : ""} connected${info.where === "phone" ? " · Kiwiti's on the phone" : ""}`
              : "No phone connected"}
          </b>
        </p>
        <ol className="note">
          <li>Phone on the same Wi-Fi, scan this with the Camera app and open the link in Safari.</li>
          <li>Share → Add to Home Screen, then open Kiwiti from the home screen (full screen, no bars).</li>
          <li>If Windows asks about the firewall, allow <i>private</i> networks only.</li>
          <li>On the stand, set iPhone Settings → Display &amp; Brightness → Auto-Lock → Never (and plug it in).</li>
        </ol>
        <p className="note">
          Link: <code>{link.replace(/#.*/, "")}</code> · only on the same network, and only with this code. Pair once: the link keeps working when the Wi-Fi address changes.{" "}
          {info.url && info.ip_url && (
            <button className="link" onClick={() => setByIp(!byIp)}>{byIp ? "Use the laptop name" : "Link won't open? Use the address instead"}</button>
          )}{" "}
          <button className="link" onClick={renew}>New pairing code</button>
        </p>
      </div>
    </div>
  );
}
