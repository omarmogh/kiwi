// Kiwiti supporter seats: each supporter code works on one computer at a time.
// Runs free on Cloudflare Workers + KV (see README.md). Kiwiti sends the code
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
// https://<worker>/kofi). Kiwiti shows a "Kiwiti ID" made from the computer's hash;
// the donor puts it in their Ko-fi message. Each donation adds to that ID's
// total, and the code for the total so far (signed here with the SUPPORTER_KEY
// secret, bound to the donor's Ko-fi email) waits until Kiwiti picks it up:
//
// Every donation also adds to the donor's email total, so a donor who forgot
// the Kiwiti ID still gets a code. When their code goes up a tier, it is emailed
// to them (MAIL_URL: a Google Apps Script web app, see mailer.gs; MAIL_SECRET
// guards it) so they can keep it for a new computer.
//
// POST /kofi  form data={...}  (Ko-fi; checked with the KOFI_TOKEN secret)
// POST /claim { device } →
//   { id, code, email, tier }            a code is waiting for this computer
//   { id, none: true }                   nothing yet
// `id` is this computer's Kiwiti ID. The DB binding (D1, schema.sql) keeps one
// per computer and never gives the same one to two computers.
//
// The donor database (DB): every donation, every Kiwiti ID, every code signed.
// Admin routes need "authorization: Bearer <ADMIN_KEY>" (scripts/donors.mjs):
//   GET  /admin/donors?q=text            search donations (email, ID, name, message)
//   POST /admin/give   { email, id }      move that email's total to a Kiwiti ID
//   POST /admin/refund { tx, force? }    mark refunded, lower their total and
//                                        switch off codes above it (7 days, or force)
//   POST /admin/note   { tx, note }      your own note on a donation
// A switched-off code gets { ok: false, revoked: true } from /check.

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

/** The Kiwiti ID for a computer: 8 letters/digits from its hash, shown as XXXX-XXXX. */
async function kiwiId(device) {
  const b = await sha("kiwi-id:" + device);
  let n = 0n;
  for (const x of b.slice(0, 5)) n = (n << 8n) | BigInt(x);
  let s = "";
  for (let i = 0; i < 8; i++) s = ABC[Number(n & 31n)] + s, (n >>= 5n);
  return s;
}

const now = () => new Date().toISOString();
const REFUND_DAYS = 7;

/**
 * This computer's Kiwiti ID. Without the DB it is just the hash; with it, the
 * first computer to ask gets the hash and a later one that happens to share it
 * gets the next free one, so no two computers ever share an ID.
 */
async function idFor(env, device) {
  if (!env.DB) return kiwiId(device);
  const row = await env.DB.prepare("SELECT kiwi_id FROM installs WHERE device = ?").bind(device).first();
  const t = now();
  if (row) {
    await env.DB.prepare("UPDATE installs SET last_seen = ? WHERE device = ? AND last_seen < ?").bind(t, device, t.slice(0, 10)).run();
    return row.kiwi_id;
  }
  for (let i = 0; i < 50; i++) {
    const id = await kiwiId(i ? `${device}:${i}` : device);
    const r = await env.DB.prepare("INSERT INTO installs (kiwi_id, device, first_seen, last_seen) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(id, device, t, t).run();
    if (r.meta.changes) return id;
    const again = await env.DB.prepare("SELECT kiwi_id FROM installs WHERE device = ?").bind(device).first();
    if (again) return again.kiwi_id;
  }
  return kiwiId(device);
}

const tierFor = (usd) => (usd >= 100 ? 4 : usd >= 50 ? 3 : usd >= 10 ? 2 : usd >= 1 ? 1 : 0);

/** Signs a code and records it, so a refund can switch it off later. */
async function issue(env, tier, email) {
  const code = await signCode(env, tier, email);
  if (env.DB)
    await env.DB.prepare("INSERT INTO codes (hash, email, tier, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(hex(await sha(code)), email, tier, now())
      .run();
  return code;
}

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

const TIER_NAMES = ["", "Supporter", "Silver Kiwiti", "Golden Kiwiti", "Diamond Kiwiti"];

/** Emails the donor their code (only if the mailer is set up). */
async function mail(env, to, tier, code) {
  if (!env.MAIL_URL || !env.MAIL_SECRET) return "mailer not set up";
  const r = await fetch(env.MAIL_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.MAIL_SECRET, to, tier, name: TIER_NAMES[tier], code }),
  }).catch(() => null);
  return r && (await r.text()).trim() === "ok" ? "sent" : "failed";
}

/**
 * Mirrors everything into the Google Sheet (the mailer's Apps Script writes it):
 * every donation, and counts of users and codes. After each donation, refund,
 * hand-given ID or note, and every hour (the cron in wrangler.toml).
 */
async function sync(env) {
  if (!env.MAIL_URL || !env.MAIL_SECRET || !env.DB) return "not set up";
  const n = async (q, ...b) => (await env.DB.prepare(q).bind(...b).first())?.n ?? 0;
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  const { results: donations } = await env.DB.prepare("SELECT * FROM donations ORDER BY at DESC").all();
  const stats = {
    users: await n("SELECT COUNT(*) n FROM installs"),
    active7: await n("SELECT COUNT(*) n FROM installs WHERE last_seen >= ?", ago(7).slice(0, 10)),
    new7: await n("SELECT COUNT(*) n FROM installs WHERE first_seen >= ?", ago(7)),
    new1: await n("SELECT COUNT(*) n FROM installs WHERE first_seen >= ?", ago(1)),
    codes: await n("SELECT COUNT(*) n FROM codes"),
    revoked: await n("SELECT COUNT(*) n FROM codes WHERE revoked = 1"),
  };
  const r = await fetch(env.MAIL_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.MAIL_SECRET, action: "sync", donations, stats }),
  }).catch(() => null);
  return r ? (await r.text()).trim() : "unreachable";
}

async function kofi(req, env, ctx) {
  let d;
  try {
    d = JSON.parse((await req.formData()).get("data"));
  } catch {
    return json({ error: "bad request" }, 400);
  }
  if (!env.KOFI_TOKEN || d?.verification_token !== env.KOFI_TOKEN) return json({ error: "forbidden" }, 403);
  const tx = String(d.kofi_transaction_id ?? d.message_id ?? "");
  if (tx && (await env.SEATS.get("tx:" + tx))) return json({ ok: true, repeat: true });
  const key = tx || crypto.randomUUID();
  const log = (id, tier, mailed) =>
    env.DB?.prepare(
      "INSERT INTO donations (tx, at, kiwi_id, email, name, amount, currency, message, type, tier, mailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
    )
      .bind(key, d.timestamp || now(), id, String(d.email ?? "").trim().toLowerCase() || null, d.from_name ?? null, Number(d.amount) || 0, d.currency ?? null, d.message ?? null, d.type ?? null, tier, mailed)
      .run();
  const email = String(d.email ?? "").trim().toLowerCase();
  const amount = Number(d.amount) || 0;
  const m = String(d.message ?? "").toUpperCase().match(/\b([2-9A-HJ-NP-Z]{4})-?([2-9A-HJ-NP-Z]{4})\b/);
  if (tx) await env.SEATS.put("tx:" + tx, "1");
  if (!email.includes("@")) {
    await log(m ? m[1] + m[2] : null, null, "no email given");
    ctx.waitUntil(sync(env));
    return json({ ok: true, id: null });
  }
  // The donor's own total (by email), and this computer's (by Kiwiti ID).
  const mine = (await env.SEATS.get("em:" + email, "json")) ?? { usd: 0, tier: 0 };
  mine.usd += amount;
  // A later donation without the ID still counts for the computer they named before.
  const id = m ? m[1] + m[2] : (mine.id ?? null);
  if (id) mine.id = id;
  const old = id ? ((await env.SEATS.get("id:" + id, "json")) ?? { usd: 0 }) : null;
  const usd = Math.max(mine.usd, old ? old.usd + amount : 0);
  const tier = tierFor(usd);
  const code = tier ? await issue(env, tier, email) : null;
  if (id) await env.SEATS.put("id:" + id, JSON.stringify({ usd: old.usd + amount, email, tier, code }));
  const up = tier > mine.tier;
  mine.tier = Math.max(mine.tier, tier);
  await env.SEATS.put("em:" + email, JSON.stringify(mine));
  const send = up && code;
  await log(id, tier, send ? "sending" : "not needed (same tier)");
  ctx.waitUntil(
    (async () => {
      if (send) await env.DB?.prepare("UPDATE donations SET mailed = ? WHERE tx = ?").bind(await mail(env, email, tier, code), key).run();
      await sync(env);
    })(),
  );
  return json({ ok: true, id, tier, mailed: up && !!env.MAIL_URL });
}

/** Recomputes a total after a refund: new tier, and a new code for it if one waits there. */
async function lower(env, key, by, email) {
  const rec = await env.SEATS.get(key, "json");
  if (!rec) return null;
  rec.usd = Math.max(0, rec.usd - by);
  rec.tier = tierFor(rec.usd);
  if ("code" in rec) rec.code = rec.tier ? await issue(env, rec.tier, email) : null;
  await env.SEATS.put(key, JSON.stringify(rec));
  return rec.tier;
}

async function admin(req, env, path, ctx) {
  const auth = req.headers.get("authorization") ?? "";
  if (!env.ADMIN_KEY || !env.DB || auth !== "Bearer " + env.ADMIN_KEY) return json({ error: "not found" }, 404);
  if (req.method === "GET" && path === "donors") {
    const q = `%${new URL(req.url).searchParams.get("q") ?? ""}%`;
    const { results } = await env.DB.prepare(
      "SELECT * FROM donations WHERE email LIKE ?1 OR kiwi_id LIKE ?1 OR name LIKE ?1 OR message LIKE ?1 OR tx LIKE ?1 ORDER BY at DESC LIMIT 500",
    )
      .bind(q)
      .all();
    return json(results);
  }
  const b = await req.json().catch(() => ({}));
  if (path === "sync") return json({ sheet: await sync(env) });
  if (path === "note") {
    await env.DB.prepare("UPDATE donations SET note = ? WHERE tx = ?").bind(String(b.note ?? ""), String(b.tx)).run();
    return json({ ok: true });
  }
  if (path === "give") {
    const email = String(b.email ?? "").trim().toLowerCase();
    const id = String(b.id ?? "").toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, "");
    if (!email.includes("@") || id.length !== 8) return json({ error: "need email and an 8-letter Kiwiti ID" }, 400);
    const mine = await env.SEATS.get("em:" + email, "json");
    if (!mine?.usd) return json({ error: "no donations from that email" }, 404);
    const tier = tierFor(mine.usd);
    const code = tier ? await issue(env, tier, email) : null;
    await env.SEATS.put("id:" + id, JSON.stringify({ usd: mine.usd, email, tier, code }));
    await env.DB.prepare("UPDATE donations SET kiwi_id = ? WHERE email = ? AND kiwi_id IS NULL").bind(id, email).run();
    return json({ ok: true, id, tier, usd: mine.usd });
  }
  if (path === "refund") {
    const row = await env.DB.prepare("SELECT * FROM donations WHERE tx = ?").bind(String(b.tx)).first();
    if (!row) return json({ error: "no such donation" }, 404);
    if (row.status === "refunded") return json({ error: "already refunded" }, 409);
    const days = (Date.now() - Date.parse(row.at)) / 86_400_000;
    if (days > REFUND_DAYS && !b.force) return json({ error: `that was ${Math.floor(days)} days ago (refunds are within ${REFUND_DAYS}); add force to do it anyway` }, 409);
    await env.DB.prepare("UPDATE donations SET status = 'refunded', refunded_at = ? WHERE tx = ?").bind(now(), row.tx).run();
    const left = row.email ? await lower(env, "em:" + row.email, row.amount, row.email) : null;
    if (row.kiwi_id) await lower(env, "id:" + row.kiwi_id, row.amount, row.email ?? "");
    // Codes above what they still have stop working at Kiwiti's next check.
    const { results } = row.email
      ? await env.DB.prepare("SELECT hash FROM codes WHERE email = ? AND tier > ? AND revoked = 0").bind(row.email, left ?? 0).all()
      : { results: [] };
    for (const c of results) {
      await env.SEATS.put("rv:" + c.hash, "1");
      await env.DB.prepare("UPDATE codes SET revoked = 1 WHERE hash = ?").bind(c.hash).run();
    }
    return json({ ok: true, tier: left ?? 0, revoked: results.length, reminder: "Now refund the money on Ko-fi (Payments > the donation > Refund)." });
  }
  return json({ error: "not found" }, 404);
}

const path = (url) => url.pathname.slice(7);

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(sync(env));
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/kofi") return kofi(req, env, ctx);
    if (url.pathname.startsWith("/admin/")) return admin(req, env, url.pathname.slice(7), ctx).then((r) => (r.ok && !["donors", "sync"].includes(path(url)) && ctx.waitUntil(sync(env)), r));
    if (req.method === "POST" && url.pathname === "/claim") {
      const device = (await req.json().catch(() => null))?.device;
      if (typeof device !== "string" || !/^[0-9a-f]{64}$/.test(device)) return json({ error: "bad request" }, 400);
      const id = await idFor(env, device);
      const rec = await env.SEATS.get("id:" + id, "json");
      return json(rec?.code ? { id, code: rec.code, email: rec.email, tier: rec.tier } : { id, none: true });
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
    if (await env.SEATS.get("rv:" + id)) return json({ ok: false, revoked: true });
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
