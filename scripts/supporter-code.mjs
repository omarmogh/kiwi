// Makes a supporter code for someone who donated. Run it yourself after a
// donation comes in, then send them the code (they paste it into Settings,
// Support Kiwiti). The code is signed with the private key in
// ~/.kiwi-release/supporter.key, which never goes in the repo; Kiwiti checks it
// offline with the public key in src-tauri/src/supporter.rs.
//
// The code is bound to the donor's email: Kiwiti only takes it together with
// that email (and shows it, masked, in Settings), so passing a code around
// means passing your email around. It works after a reinstall and on any
// other computer: email + code from the thank-you email.
//
//   node scripts/supporter-code.mjs 1 them@example.com   ($1+  : the thank-you flower)
//   node scripts/supporter-code.mjs 2 them@example.com   ($10+ : + silver Kiwiti)
//   node scripts/supporter-code.mjs 3 them@example.com   ($50+ : + golden Kiwiti and his fancy moves)
//   node scripts/supporter-code.mjs 4 them@example.com   ($100+: + diamond Kiwiti, crown, scepter and all)
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const tier = Number(process.argv[2]);
const email = (process.argv[3] ?? "").trim().toLowerCase();
if (![1, 2, 3, 4].includes(tier) || !email.includes("@")) {
  console.error("Usage: node scripts/supporter-code.mjs <1|2|3|4> <their email>");
  process.exit(1);
}
const key = createPrivateKey(readFileSync(join(homedir(), ".kiwi-release", "supporter.key")));
const day = Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 86_400_000);
// version 2, tier, issue day (u16 LE), first 8 bytes of SHA-256(email)
const mail = createHash("sha256").update(email).digest().subarray(0, 8);
const payload = Buffer.concat([Buffer.from([2, tier, day & 255, day >> 8]), mail]);
const sig = sign(null, payload, key);
console.log("KIWI-" + Buffer.concat([payload, sig]).toString("base64url"));
