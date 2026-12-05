/**
 * Support Kiwiti: a donate link and this computer's Kiwiti ID. A donor puts the ID
 * in their Ko-fi message; the service (server/supporter) makes their code and
 * Kiwiti picks it up by itself. A code can also be typed in by hand. Codes are
 * signed and bound to the donor's email (src-tauri/src/supporter.rs) and work
 * on one computer at a time; a reinstall on the same computer keeps it.
 *   $1+  Heartbloom flower in Focus, and Kiwiti's thank-you
 *   $10+ Silver Kiwiti (shimmers)
 *   $50+ Golden Kiwiti (and Silver): sparkles, a gilded perch, his own elegant moves
 *   $100+ Diamond Kiwiti (and every look before): crown, crystal perch, prism aura, the grandest moves
 */
import { useEffect, useRef, useState } from "react";
import { stage, STAGE } from "../avatar/showcase";
import { chooseSkin, savedSkin, SKINS, SUPPORTER_KEY, supporterTier, type SkinId } from "../avatar/skins";
import { call, Card, inTauri, Row, type Say } from "./parts";

/** Where donations go. Empty hides the button until the page exists. */
export const DONATE_URL = "https://ko-fi.com/kiwiti";
/** How often the page looks for a code from a donation while it is open. */
const POLL = 15_000;

type Supporter = { tier: number; email: string; code?: string; lostDays?: number | null };
const TIERS = ["", "Supporter", "Silver supporter", "Golden supporter", "Diamond supporter"];
const LOOKS: [SkinId, number, string, string][] = [
  ["green", 0, "Free", "The classic"],
  ["silver", 2, "$10", "Shimmery"],
  ["golden", 3, "$50", "Gold perch, sparkles, fancy moves"],
  ["diamond", 4, "$100", "Crown, crystal perch, everything"],
];

/** Mirror the tier for every window, and tell Kiwiti to say thank you on a new one. */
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
  const [id, setId] = useState("");
  const tier = useRef(me.tier);
  tier.current = me.tier;

  useEffect(() => {
    if (!inTauri) return;
    call<Supporter>("supporter_tier").then((s) => (setMe(s), remember(s, false))).catch(() => {});
    call<string>("supporter_id").then(setId).catch(() => {});
    // A donation with this computer's ID unlocks by itself: look now and then while open.
    const look = () =>
      tier.current < 4 &&
      call<Supporter>("supporter_claim")
        .then((s) => {
          call<string>("supporter_id").then(setId).catch(() => {});
          if (s.tier <= tier.current) return;
          remember(s, true);
          setMe(s);
          say("ok", "Your donation came through. Thank you for keeping the project running!");
        })
        .catch(() => {});
    look();
    const t = setInterval(look, POLL);
    return () => clearInterval(t);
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

  /**
   * Copies the Kiwiti ID (so it's ready to paste in the message) and opens Ko-fi.
   * Ko-fi can't pre-fill an amount from a link, so a look's tile says what to type.
   */
  const donate = (price?: string, name?: string) => {
    if (id) void navigator.clipboard.writeText(id).catch(() => {});
    void call("reader_open_url", { url: DONATE_URL });
    const amt = price ? ` Type ${price.slice(1)} in the amount box for ${name}.` : "";
    say("ok", `${id ? `Kiwiti ID ${id} copied. Paste it in your Ko-fi message.` : "Ko-fi is open."}${amt}`);
  };

  return (
    <>
      <Card title={me.tier ? `${TIERS[me.tier]}. Thank you!` : "Make Kiwiti shine"}>
        <p className="hint">
          {me.tier
            ? "You're keeping Kiwiti free for everyone. Pick your look below."
            : "Kiwiti is free. Donate to support it and unlock a look as a thank-you."}
        </p>
        <div className="looks">
          {LOOKS.map(([lid, need, price, what]) => {
            const open = me.tier >= need;
            return (
              <button key={lid} className={`${look === lid ? "on" : ""} ${SKINS[lid].shimmer ? "shimmer" : ""} ${open ? "" : "locked"}`} onClick={() => (open ? wear(lid) : donate(price, SKINS[lid].name))} title={open ? `Wear ${SKINS[lid].name}` : `Unlocks with ${price}+ in total`}>
                <Swatch id={lid} />
                <b>{lid === "green" ? "Green" : SKINS[lid].name}</b>
                <span>{open ? (look === lid ? "Wearing" : "Wear") : `${price}+`}</span>
                <small>{what}</small>
              </button>
            );
          })}
        </div>
        <p className="hint small">Any donation from $1 also unlocks the Heartbloom flower. Donations add up.</p>
      </Card>
      {me.tier < 4 && (
        <Card title="How to unlock">
          <ol className="steps">
            <li>
              Click <b>Donate</b>. It copies your Kiwiti ID{id && <> (<code className="kiwi-id">{id}</code>)</>} and opens Ko-fi.
            </li>
            <li>On Ko-fi, type the amount, paste the ID in the message box, and pay.</li>
            <li>Your look unlocks here within a minute. Your code arrives by email.</li>
          </ol>
          <video className="howto" src="/donate-howto.mp4" controls muted playsInline preload="metadata" />
          <div className="cta">
            <button className="primary big" onClick={() => donate()}>Donate on Ko-fi</button>
          </div>
        </Card>
      )}
      <Card title="Have a code?">
        {me.tier > 0 && me.code && (
          <Row title="Your code" desc="Moving to a new computer? Use this code there. It's also in your email.">
            <button onClick={() => navigator.clipboard.writeText(me.code!).then(() => say("ok", "Code copied"))}>Copy code</button>
          </Row>
        )}
        {!me.tier && me.lostDays && (
          <p className="hint warn">Your code is in use on another computer. It can come back here in {me.lostDays} day{me.lostDays === 1 ? "" : "s"}.</p>
        )}
        <p className="hint">New computer, or forgot the ID? Enter your email and the code from your thank-you email.</p>
        <div className="redeem">
          <input type="email" placeholder="Email you donated with" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input placeholder="KIWI-..." value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
          <button className="primary" disabled={busy || !email.includes("@") || code.trim().length < 20} onClick={unlock}>Unlock</button>
        </div>
        <p className="hint small">One computer at a time; it can move every 30 days. Refunds within 7 days: reply to your email. <button className="linkish" onClick={() => void call("reader_open_url", { url: "https://omarmogh.github.io/kiwi/legal.html#donations" })}>Terms of use</button></p>
      </Card>
    </>
  );
}

/** The look, live: his perch, shimmer, glow, sparkles and crown, so you can see what you'd get. */
function Swatch({ id }: { id: SkinId }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    const frame = stage(g, id);
    let raf = 0;
    const tick = (t: number) => {
      frame(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [id]);
  return <canvas ref={ref} width={STAGE.w} height={STAGE.h} />;
}
