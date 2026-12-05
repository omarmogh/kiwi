// Kiwiti's donor database, from your computer (server/supporter, D1).
// The admin key is read from ~/.kiwi-release/admin-key.txt (never commit it).
//
//   node scripts/donors.mjs list [text]          every donation, newest first (search email, ID, name, message)
//   node scripts/donors.mjs give <email> <ID>    forgot their Kiwiti ID: send that email's total to this ID
//   node scripts/donors.mjs refund <tx> [force]  mark refunded, lower their tier, switch off codes above it
//   node scripts/donors.mjs note <tx> <text...>  your own note on a donation
//   node scripts/donors.mjs sync                 refresh the Google Sheet now
//
// Refunds: Ko-fi leaves them to you (full refund on Ko-fi up to 180 days).
// Kiwiti's policy is 7 days; "force" goes past it. The money itself you refund on
// Ko-fi; this only takes the look back.

import { setDefaultResultOrder } from "node:dns";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

setDefaultResultOrder("ipv4first"); // some networks time out on IPv6
const SERVICE = "https://kiwi-supporter.kiwi-pet.workers.dev";
const key = (process.env.KIWI_ADMIN_KEY ?? readFileSync(join(homedir(), ".kiwi-release", "admin-key.txt"), "utf8")).trim();
const [cmd, ...a] = process.argv.slice(2);
process.on("unhandledRejection", (e) => (console.error(String(e.message ?? e)), process.exit(1)));

async function api(path, body) {
  const r = await fetch(`${SERVICE}/admin/${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const v = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(v.error ?? `HTTP ${r.status}`);
  return v;
}

const TIER = ["-", "Supporter", "Silver", "Golden", "Diamond"];

if (cmd === "list") {
  const rows = await api(`donors?q=${encodeURIComponent(a.join(" "))}`);
  console.table(
    rows.map((d) => ({
      when: d.at?.slice(0, 16).replace("T", " "),
      tx: d.tx,
      "kiwi id": d.kiwi_id ?? "(none)",
      email: d.email,
      name: d.name,
      amount: `${d.amount} ${d.currency ?? ""}`,
      tier: TIER[d.tier ?? 0],
      status: d.status,
      "code email": d.mailed ?? "",
      message: (d.message ?? "").slice(0, 40),
      note: d.note ?? "",
    })),
  );
  const paid = rows.filter((d) => d.status === "paid");
  console.log(`${rows.length} donations, ${paid.reduce((s, d) => s + d.amount, 0).toFixed(2)} paid, ${rows.filter((d) => !d.kiwi_id).length} without a Kiwiti ID`);
} else if (cmd === "sync") {
  console.log(await api("sync", {}));
} else if (cmd === "give" && a.length === 2) {
  console.log(await api("give", { email: a[0], id: a[1] }));
} else if (cmd === "refund" && a[0]) {
  console.log(await api("refund", { tx: a[0], force: a[1] === "force" }));
} else if (cmd === "note" && a.length >= 2) {
  console.log(await api("note", { tx: a[0], note: a.slice(1).join(" ") }));
} else {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(0, 13).join("\n"));
}
