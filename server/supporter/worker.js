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

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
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
