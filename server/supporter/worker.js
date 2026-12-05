// Kiwi supporter seats: each supporter code works on one computer at a time.
// Runs free on Cloudflare Workers + KV (see README.md). Kiwi sends the code
// (its signature is checked here, so junk can't fill the store) and a hash of
// the computer's id. Nothing else: no email, no name.
//
// POST /check { code, device } →
//   { ok: true }                         this computer holds the seat
//   { ok: true, moved: true }            the seat moved here (old one loses it)
//   { ok: false, until }                 another computer holds it; can move after `until`
//   400 { error }                        not a real code
//
// Automatic codes after a Ko-fi donation (Ko-fi → Settings → API → webhook URL
// https://<worker>/kofi). Kiwi shows a "Kiwi ID" made from the computer's hash;
// the donor puts it in their Ko-fi message. Each donation adds to that ID's
// total, and the code for the total so far (signed here with the SUPPORTER_KEY
// secret, bound to the donor's Ko-fi email) waits until Kiwi picks it up:
//
// Every donation also adds to the donor's email total, so a donor who forgot
// the Kiwi ID still gets a code. When their code goes up a tier, it is emailed
// to them (MAIL_URL: a Google Apps Script web app, see mailer.gs; MAIL_SECRET
// guards it) so they can keep it for a new computer.
//
// POST /kofi  form data={...}  (Ko-fi; checked with the KOFI_TOKEN secret)
// POST /claim { device } →
//   { code, email, tier }                a code is waiting for this computer
//   { none: true }                       nothing yet

const PUBLIC = "9f94cf184e1940e5f8b5f8e78b31a8eabc27bf9a2aa29f00fff8a3e0fa4d277e";
/** A seat can move to a new computer once per this long (a new PC, a lost one). */
const MOVE_AFTER = 30 * 86_400_000;

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function b64url(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function realCode(code) {
  try {
    const bytes = b64url(code.trim().replace(/^KIWI-/, ""));
    if (bytes.length !== 76 || bytes[0] !== 2) return false;
    const key = await crypto.subtle.importKey("raw", fromHex(PUBLIC), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, bytes.slice(12), bytes.slice(0, 12));
  } catch {
    return false;
  }
}

const ABC = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const sha = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

/** The Kiwi ID for a computer: 8 letters/digits from its hash, shown as XXXX-XXXX. */
async function kiwiId(device) {
  const b = await sha("kiwi-id:" + device);
  let n = 0n;
  for (const x of b.slice(0, 5)) n = (n << 8n) | BigInt(x);
  let s = "";
  for (let i = 0; i < 8; i++) s = ABC[Number(n & 31n)] + s, (n >>= 5n);
  return s;
}

const tierFor = (usd) => (usd >= 100 ? 4 : usd >= 50 ? 3 : usd >= 10 ? 2 : usd >= 1 ? 1 : 0);

async function signCode(env, tier, email) {
  const pem = env.SUPPORTER_KEY.replace(/-----[^-]+-----|\s/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
  const day = Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 86_400_000);
  const mail = (await sha(email.trim().toLowerCase())).slice(0, 8);
  const payload = new Uint8Array([2, tier, day & 255, day >> 8, ...mail]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, payload));
  const all = String.fromCharCode(...payload, ...sig);
  return "KIWI-" + btoa(all).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const TIER_NAMES = ["", "Supporter", "Silver Kiwi", "Golden Kiwi", "Diamond Kiwi"];

/** Emails the donor their code (only if the mailer is set up). */
async function mail(env, to, tier, code) {
  if (!env.MAIL_URL || !env.MAIL_SECRET) return;
  await fetch(env.MAIL_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.MAIL_SECRET, to, tier, name: TIER_NAMES[tier], code }),
  }).catch(() => {});
}

async function kofi(req, env, ctx) {
  let d;
  try {
    d = JSON.parse((await req.formData()).get("data"));
  } catch {
    return json({ error: "bad request" }, 400);
  }
  if (!env.KOFI_TOKEN || d?.verification_token !== env.KOFI_TOKEN) return json({ error: "forbidden" }, 403);
  const tx = String(d.kofi_transaction_id ?? "");
  if (tx && (await env.SEATS.get("tx:" + tx))) return json({ ok: true, repeat: true });
  const email = String(d.email ?? "").trim().toLowerCase();
  const amount = Number(d.amount) || 0;
  const m = String(d.message ?? "").toUpperCase().match(/\b([2-9A-HJ-NP-Z]{4})-?([2-9A-HJ-NP-Z]{4})\b/);
  if (tx) await env.SEATS.put("tx:" + tx, "1");
  if (!email.includes("@")) return json({ ok: true, id: null });
  // The donor's own total (by email), and this computer's (by Kiwi ID).
  const mine = (await env.SEATS.get("em:" + email, "json")) ?? { usd: 0, tier: 0 };
  mine.usd += amount;
  const id = m ? m[1] + m[2] : null;
  const old = id ? ((await env.SEATS.get("id:" + id, "json")) ?? { usd: 0 }) : null;
  const usd = Math.max(mine.usd, old ? old.usd + amount : 0);
  const tier = tierFor(usd);
  const code = tier ? await signCode(env, tier, email) : null;
  if (id) await env.SEATS.put("id:" + id, JSON.stringify({ usd: old.usd + amount, email, tier, code }));
  const up = tier > mine.tier;
  mine.tier = Math.max(mine.tier, tier);
  await env.SEATS.put("em:" + email, JSON.stringify(mine));
  if (up && code) ctx.waitUntil(mail(env, email, tier, code));
  return json({ ok: true, id, tier, mailed: up && !!env.MAIL_URL });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/kofi") return kofi(req, env, ctx);
    if (req.method === "POST" && url.pathname === "/claim") {
      const device = (await req.json().catch(() => null))?.device;
      if (typeof device !== "string" || !/^[0-9a-f]{64}$/.test(device)) return json({ error: "bad request" }, 400);
      const rec = await env.SEATS.get("id:" + (await kiwiId(device)), "json");
      return json(rec?.code ? { code: rec.code, email: rec.email, tier: rec.tier } : { none: true });
    }
    if (req.method !== "POST" || url.pathname !== "/check") return json({ error: "not found" }, 404);
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ error: "bad request" }, 400);
    }
    const { code, device } = body ?? {};
    if (typeof code !== "string" || typeof device !== "string" || !/^[0-9a-f]{64}$/.test(device) || code.length > 200)
      return json({ error: "bad request" }, 400);
    if (!(await realCode(code))) return json({ error: "not a real code" }, 400);

    const id = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code.trim())));
    const now = Date.now();
    const seat = await env.SEATS.get(id, "json");
    if (!seat) {
      await env.SEATS.put(id, JSON.stringify({ device, since: now }));
      return json({ ok: true });
    }
    if (seat.device === device) return json({ ok: true });
    if (now - seat.since >= MOVE_AFTER) {
      await env.SEATS.put(id, JSON.stringify({ device, since: now }));
      return json({ ok: true, moved: true });
    }
    return json({ ok: false, until: seat.since + MOVE_AFTER });
  },
};
