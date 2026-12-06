# Kiwi Link relay

The meeting point for a laptop and its phones. Free on Cloudflare (Workers + Durable Objects with SQLite, hibernating WebSockets).

- Devices meet in a room named by a hash of their pairing secret.
- Messages are end-to-end encrypted by the devices; the relay forwards bytes and never stores anything.
- After meeting, the devices try a direct WebRTC connection (same Wi-Fi: LAN speed) and only fall back to the relay if that fails.

Deploy (once, and after changes): `npx wrangler deploy` in this folder.
Local test: `npx wrangler dev` (ws://localhost:8787/r/<room>).
