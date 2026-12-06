// Kiwi Link relay: the meeting point for a laptop and its phones.
//
//   wss://kiwi-link.kiwi-pet.workers.dev/r/<room>?as=host|dev
//
// <room> is 32 hex characters derived from the pairing secret (a hash of it),
// so only devices that were paired can find the room. Everything sent through
// is end-to-end encrypted by the devices (AES-GCM, key never leaves them): the
// relay only forwards opaque bytes to the other sockets in the same room.
// It also announces who is here, so the phone knows the laptop is awake and the
// two can set up a direct (WebRTC) connection, after which the relay idles.
// Nothing is stored. Sockets hibernate while quiet, so an idle room is free.

const MAX_PEERS = 8;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/r\/([0-9a-f]{32})$/);
    if (!m) return new Response(url.pathname === "/" ? "Kiwi Link relay" : "not found", { status: url.pathname === "/" ? 200 : 404 });
    if (req.headers.get("Upgrade") !== "websocket") return new Response("websocket only", { status: 426 });
    const as = url.searchParams.get("as") === "host" ? "host" : "dev";
    const stub = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
    const fwd = new Request(`https://room/?as=${as}`, req);
    return stub.fetch(fwd);
  },
};

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    // Keep-alive pings are answered by Cloudflare without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  async fetch(req) {
    const as = new URL(req.url).searchParams.get("as");
    const others = this.ctx.getWebSockets();
    if (others.length >= MAX_PEERS) others[0].close(4000, "full");
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [as]);
    // Tell the newcomer who is already here, and everyone else that it came.
    const here = this.ctx.getWebSockets().filter((w) => w !== server).map((w) => this.ctx.getTags(w)[0]);
    server.send(JSON.stringify({ _: "here", peers: here }));
    this.cast(server, JSON.stringify({ _: "join", as }));
    return new Response(null, { status: 101, webSocket: client });
  }
  cast(from, msg) {
    for (const w of this.ctx.getWebSockets()) {
      if (w === from) continue;
      try {
        w.send(msg);
      } catch {}
    }
  }
  async webSocketMessage(ws, msg) {
    this.cast(ws, msg);
  }
  async webSocketClose(ws, code) {
    this.cast(ws, JSON.stringify({ _: "leave", as: this.ctx.getTags(ws)[0] }));
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {}
  }
  async webSocketError(ws) {
    this.cast(ws, JSON.stringify({ _: "leave", as: this.ctx.getTags(ws)[0] }));
  }
}
