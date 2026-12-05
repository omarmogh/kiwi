# Kiwi supporter seats

Makes each supporter code work on **one computer at a time**. Free: a
Cloudflare Worker plus a KV store, far inside the free plan (100,000 requests
a day; Kiwi checks each code at most every few hours).

How it behaves:

- First computer to use a code holds its seat.
- Another computer trying the same code is told it's in use elsewhere.
- A seat can move to a new computer once every 30 days (new PC, lost PC). The
  computer it left drops the code at its next online check.
- Reinstalling on the same computer keeps the seat (it's keyed to Windows'
  install id, hashed).
- Offline, a code keeps working until Kiwi can check again.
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
