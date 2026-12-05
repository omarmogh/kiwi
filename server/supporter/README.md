# Kiwiti supporter seats

Makes each supporter code work on **one computer at a time**. Free: a
Cloudflare Worker plus a KV store, far inside the free plan (100,000 requests
a day; Kiwiti checks each code at most every few hours).

How it behaves:

- First computer to use a code holds its seat.
- Another computer trying the same code is told it's in use elsewhere.
- A seat can move to a new computer once every 30 days (new PC, lost PC). The
  computer it left drops the code at its next online check.
- Reinstalling on the same computer keeps the seat (it's keyed to Windows'
  install id, hashed).
- Offline, a code keeps working until Kiwiti can check again.
- Stored per code: a hash of the code, a hash of the computer, a date. No emails.

## Set it up (once, about 5 minutes)

1. Make a free account at https://dash.cloudflare.com/sign-up
2. In this folder:

   ```
   npx wrangler login
   npx wrangler kv namespace create SEATS
   ```

   Paste the `id` it prints into `wrangler.toml` (replace `PASTE_KV_ID_HERE`).

3. Deploy:

   ```
   npx wrangler deploy
   ```

   It prints a URL like `https://kiwi-supporter.<you>.workers.dev`.

4. Put that URL plus `/check` into `SEAT_URL` in `src-tauri/src/supporter.rs`
   and ship a release. Until then codes work on any number of computers.

## Help a supporter by hand

Someone's PC died and they can't wait 30 days: in the Cloudflare dashboard,
Workers & Pages → KV → SEATS, delete their entry (the key is the SHA-256 of
their code: `node -e "console.log(require('crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" KIWI-...`).

## Automatic codes from Ko-fi

Live at `https://kiwi-supporter.kiwi-pet.workers.dev`. Settings → Support shows each
computer's Kiwiti ID (XXXX-XXXX). A donor puts it in the Ko-fi message; Ko-fi calls
`/kofi`, the Worker adds the amount to that ID's total ($1 flower, $10 silver,
$50 golden, $100 diamond), signs a code bound to the Ko-fi email, and Kiwiti picks it up via
`/claim` (Settings checks every 15 s while open, Kiwiti itself 30 s after start and
every 6 h).

Secrets (never in the repo):

    npx wrangler secret put SUPPORTER_KEY < ~/.kiwi-release/supporter.key
    npx wrangler secret put KOFI_TOKEN      # Ko-fi → Settings → API → Verification Token

Ko-fi → Settings → API → Webhook URL: `https://kiwi-supporter.kiwi-pet.workers.dev/kofi`.
A donation without a Kiwiti ID still counts nowhere: make that donor a code by hand
with `node scripts/supporter-code.mjs`.

## Email donors their code (free, from your Gmail)

Every time a donor's total reaches a new tier, the Worker emails them their
code, so they can keep it for a new computer. The email comes from a free
Google Apps Script (`mailer.gs`) on your Google account, which can send up to
100 a day.

1. Go to https://script.google.com and click **New project**. Delete what's
   there, paste in all of `mailer.gs`, and save.
2. Go to **Project Settings** (the gear icon), then **Script properties**, and
   add `SECRET`. Its value is the text in
   `C:\Users\omarm\.kiwi-release\mail-secret.txt`; the Worker already has the
   same value as `MAIL_SECRET`.
3. Click **Deploy**, then **New deployment**, then the gear, then **Web app**.
   Set *Execute as* to **Me** and *Who has access* to **Anyone**. Click
   **Deploy**, allow it to send email as you, and copy the **Web app URL**.
4. Give the Worker that URL: in this folder, run `npx wrangler secret put
   MAIL_URL` and paste it.

Until `MAIL_URL` is set, nothing is emailed; everything else still works.

## Donor database

Every Ko-fi donation lands in the D1 database `kiwi-donors` (tables in
`schema.sql`): Kiwiti ID, email, name, amount, message, tier, refund status and
your own notes. It also hands out Kiwiti IDs, one per computer, never repeated,
and records every code it signs so a refund can switch one off.

Admin key, once (kept out of git):

    node -e "console.log(require('crypto').randomBytes(24).toString('hex'))" > ~/.kiwi-release/admin-key.txt
    npx wrangler secret put ADMIN_KEY   # paste the same text

Then `node scripts/donors.mjs` with `list`, `give <email> <ID>`,
`refund <tx>` or `note <tx> <text>`. Refunds: Ko-fi leaves them to the creator
(full refund on Ko-fi for up to 180 days). Kiwiti's policy is 7 days; refund the
money on Ko-fi, then run `refund` to take the look back.

## Google Sheet ("Kiwiti donors")

The mailer script (`mailer.gs`) also keeps a Google Sheet in the Kiwiti account:
a Summary tab (users, money in, refunds, costs, emails, what needs a look, free
limits), every donation, and a Costs tab that is yours to edit. The Worker
sends it everything after each donation, refund or note, and every hour.

After changing `mailer.gs`: paste it into the Apps Script editor, save, then
Deploy > Manage deployments > pencil > Version: New version > Deploy (the URL
stays the same), and allow access to Google Sheets when asked. Then fill the
sheet right away with:

    node scripts/donors.mjs sync
