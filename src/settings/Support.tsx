/**
 * Support Kiwi: a donate link, and where a donor unlocks their thanks with
 * the email they donated with and the code from the thank-you email. The
 * code is signed and bound to that email (src-tauri/src/supporter.rs). It
 * works on one computer at a time (checked when online); a reinstall on the
 * same computer keeps it.
 *   $1+  Heartbloom flower in Focus, and Kiwi's thank-you
 *   $10+ Silver Kiwi (shimmers)
 *   $50+ Golden Kiwi (shimmers, with his own elegant moves)
 */
import { useEffect, useRef, useState } from "react";
import { bird, paint, restPose } from "../avatar/sprite";
import { chooseSkin, savedSkin, skinPalette, SKINS, SUPPORTER_KEY, supporterTier, type SkinId } from "../avatar/skins";
import { call, Card, inTauri, Row, type Say } from "./parts";

/** Where donations go. Empty hides the button until the page exists. */
export const DONATE_URL = "";

type Supporter = { tier: number; email: string; lostDays?: number | null };
const TIERS = ["", "Supporter", "Silver supporter", "Golden supporter"];
const LOOKS: [SkinId, number, string][] = [
  ["green", 0, "Classic"],
  ["silver", 2, "$10+"],
  ["golden", 3, "$50+"],
];

/** Mirror the tier for every window, and tell Kiwi to say thank you on a new one. */
function remember(s: Supporter, fresh: boolean) {
  const before = supporterTier();
  try {
    localStorage.setItem(SUPPORTER_KEY, String(s.tier));
  } catch {}
  if (fresh && s.tier > before && inTauri)
    void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("main", "kiwi://thanks", s.tier)).catch(() => {});
}

export function SupportPage({ say }: { say: Say }) {
  const [me, setMe] = useState<Supporter>({ tier: supporterTier(), email: "" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [look, setLook] = useState<SkinId>(savedSkin);

  useEffect(() => {
    if (!inTauri) return;
    call<Supporter>("supporter_tier").then((s) => (setMe(s), remember(s, false))).catch(() => {});
  }, []);

  const unlock = async () => {
    setBusy(true);
    try {
      const s = await call<Supporter>("supporter_redeem", { email, code });
      remember(s, true);
      setMe(s);
      setCode("");
      say("ok", "Thank you for keeping the project running!");
    } catch (e) {
      say("error", String(e));
    } finally {
      setBusy(false);
    }
  };

  const wear = (id: SkinId) => {
    chooseSkin(id);
    setLook(id);
  };

  return (
    <>
      <Card title="Keep Kiwi running">
        <p className="hint">Kiwi is free, has no ads and never will. If he's made your days a little better, a donation keeps the project going. Donors get a thank-you that stays with them:</p>
        <ul className="perks">
          <li><b>$1+</b> the Heartbloom flower in Focus, and a thank-you from Kiwi</li>
          <li><b>$10+</b> Silver Kiwi, shimmery</li>
          <li><b>$50+</b> Golden Kiwi, shimmery, with his own elegant moves</li>
        </ul>
        {DONATE_URL && (
          <Row title="Donate" desc="Opens the donation page in your browser. Your code arrives by email.">
            <button className="primary" onClick={() => call("reader_open_url", { url: DONATE_URL })}>Donate</button>
          </Row>
        )}
      </Card>
      <Card title={me.tier ? TIERS[me.tier] : "Already donated?"}>
        {me.tier > 0 && <p className="hint">Unlocked for {me.email || "you"}. Thank you for keeping the project running!</p>}
        {!me.tier && me.lostDays && (
          <p className="hint warn">Your supporter code is now being used on another computer, so it left this one. Each code works on one computer at a time; it can move back here in {me.lostDays} day{me.lostDays === 1 ? "" : "s"}.</p>
        )}
        <p className="hint">Enter the email you donated with and the code from your thank-you email. Each code works on one computer at a time. Reinstalling on the same computer keeps it; moving to a new computer is allowed once every 30 days.</p>
        <div className="redeem">
          <input type="email" placeholder="Email you donated with" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input placeholder="KIWI-..." value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
          <button className="primary" disabled={busy || !email.includes("@") || code.trim().length < 20} onClick={unlock}>Unlock</button>
        </div>
      </Card>
      <Card title="Kiwi's look">
        <div className="looks">
          {LOOKS.map(([id, need, note]) => {
            const open = me.tier >= need;
            return (
              <button key={id} className={`${look === id ? "on" : ""} ${SKINS[id].shimmer ? "shimmer" : ""}`} disabled={!open} onClick={() => wear(id)} title={open ? `Wear ${SKINS[id].name}` : `Unlocks with a ${note} donation`}>
                <Swatch id={id} />
                <b>{id === "green" ? "Green" : SKINS[id].name}</b>
                <span>{open ? (look === id ? "Wearing" : note) : `Locked · ${note}`}</span>
              </button>
            );
          })}
        </div>
      </Card>
    </>
  );
}

function Swatch({ id }: { id: SkinId }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, 24, 24);
    paint(g, bird(restPose()), 0, 0, false, skinPalette(id));
  }, [id]);
  return <canvas ref={ref} width={24} height={24} />;
}
