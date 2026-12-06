/**
 * Kiwi Link: a laptop and a phone that paired once stay connected for good,
 * wherever they are, with nothing to rescan.
 *
 * - They meet in a room on a tiny relay (server/link), named by a hash of
 *   their shared secret. Everything they say is sealed with AES-GCM using a
 *   key derived from that secret, so the relay only ever sees noise.
 * - Once both are in the room they try a direct WebRTC connection. On the same
 *   Wi-Fi that's a straight line across the room (LAN speed); across the
 *   internet it's usually still direct. If it can't be made, the relay carries on.
 * - It reconnects by itself (back online, screen back on, every few seconds),
 *   so the people using it never think about it.
 *
 * Messages are frames: a small JSON header and optional bytes. Big frames are
 * cut into parts and put back together on the other side. `request` pairs a
 * question with its answer.
 */

export const RELAY = "wss://kiwi-link.kiwi-pet.workers.dev";
const STUN: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];

export type Role = "host" | "dev";
/** How the two are talking right now. */
export type Path = "off" | "relay" | "direct" | "lan";
export type Header = { t: string; id?: number; [k: string]: unknown };
export type Frame = { h: Header; body: Uint8Array };

const te = new TextEncoder();
const td = new TextDecoder();

export function randomSecret(bytes = 24) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function derive(secret: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode("kiwi-room:" + secret)));
  const room = [...hash.slice(0, 16)].map((x) => x.toString(16).padStart(2, "0")).join("");
  const base = await crypto.subtle.importKey("raw", te.encode(secret), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: te.encode("kiwi-link"), info: te.encode("aes-gcm") },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { room, key };
}

function pack(h: Header, body?: Uint8Array) {
  const hj = te.encode(JSON.stringify(h));
  const out = new Uint8Array(4 + hj.length + (body?.length ?? 0));
  new DataView(out.buffer).setUint32(0, hj.length, true);
  out.set(hj, 4);
  if (body) out.set(body, 4 + hj.length);
  return out;
}
function unpack(b: Uint8Array): Frame {
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true);
  return { h: JSON.parse(td.decode(b.subarray(4, 4 + n))), body: b.subarray(4 + n) };
}

type Opts = {
  secret: string;
  role: Role;
  /** A frame from the other side (requests are answered with `reply`). */
  onFrame: (f: Frame, link: Link) => void;
  /** The other side came or went, or the path changed. */
  onChange?: (link: Link) => void;
  relay?: string;
};

export class Link {
  path: Path = "off";
  /** The other side is in the room (laptop awake / phone open). */
  peer = false;
  /** Connected to the relay at all (we have internet). */
  online = false;
  private key!: CryptoKey;
  private room = "";
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private tries = 0;
  private timer = 0;
  private ping = 0;
  private closed = false;
  private seq = 1;
  private waiting = new Map<number, { ok: (f: Frame) => void; no: (e: Error) => void; t: number }>();
  private parts = new Map<number, { n: number; got: Uint8Array[]; have: number }>();
  private queue: Promise<void> = Promise.resolve();
  ready: Promise<void>;

  constructor(private o: Opts) {
    this.ready = derive(o.secret).then(({ room, key }) => {
      this.room = room;
      this.key = key;
      this.connect();
    });
    addEventListener?.("online", this.now);
    document.addEventListener?.("visibilitychange", this.now);
  }

  /** Try right away (back online, screen on). */
  private now = () => {
    if (this.closed || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
    if (!this.ws || this.ws.readyState > 1) {
      this.tries = 0;
      clearTimeout(this.timer);
      this.connect();
    } else this.ws.send("ping");
  };

  close() {
    this.closed = true;
    removeEventListener?.("online", this.now);
    document.removeEventListener?.("visibilitychange", this.now);
    clearTimeout(this.timer);
    clearInterval(this.ping);
    this.dropRtc();
    this.ws?.close();
    this.set({ online: false, peer: false, path: "off" });
  }

  private set(p: Partial<Pick<Link, "online" | "peer" | "path">>) {
    const before = `${this.online}${this.peer}${this.path}`;
    Object.assign(this, p);
    if (before !== `${this.online}${this.peer}${this.path}`) this.o.onChange?.(this);
  }

  // ------------------------------------------------------------ relay

  private connect() {
    if (this.closed || !this.room) return;
    const ws = new WebSocket(`${this.o.relay ?? RELAY}/r/${this.room}?as=${this.o.role}`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.tries = 0;
      this.set({ online: true, path: this.dc?.readyState === "open" ? this.path : "relay" });
      clearInterval(this.ping);
      // Keeps mobile networks and proxies from dropping a quiet socket (answered without waking the relay).
      this.ping = window.setInterval(() => ws.readyState === 1 && ws.send("ping"), 25_000);
      if (this.o.role === "dev") void this.send({ t: "hi", name: deviceName() });
    };
    ws.onmessage = (e) => {
      if (typeof e.data === "string") return this.presence(e.data);
      void this.receive(new Uint8Array(e.data));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      clearInterval(this.ping);
      this.set({ online: false, peer: this.dc?.readyState === "open" ? this.peer : false, path: this.dc?.readyState === "open" ? this.path : "off" });
      if (this.closed) return;
      // 0.5 s, 1 s, 2 s … up to 20 s; "online" and screen-on events cut the wait.
      const wait = Math.min(20_000, 500 * 2 ** this.tries++) * (0.8 + Math.random() * 0.4);
      this.timer = window.setTimeout(() => this.connect(), wait);
    };
  }

  private presence(s: string) {
    if (s === "pong") return;
    let m: { _: string; peers?: string[]; as?: string };
    try {
      m = JSON.parse(s);
    } catch {
      return;
    }
    const other = this.o.role === "host" ? "dev" : "host";
    if (m._ === "here") {
      const there = !!m.peers?.includes(other);
      this.set({ peer: there });
      if (there && this.o.role === "dev") this.startRtc();
    } else if (m._ === "join" && m.as === other) {
      this.set({ peer: true });
      if (this.o.role === "dev") {
        this.startRtc();
        void this.send({ t: "hi", name: deviceName() });
      }
    } else if (m._ === "leave" && m.as === other) {
      this.set({ peer: this.dc?.readyState === "open" });
    }
  }

  // ------------------------------------------------------------ direct (WebRTC)

  private dropRtc() {
    this.dc?.close();
    this.pc?.close();
    this.dc = null;
    this.pc = null;
  }

  private newPc() {
    this.dropRtc();
    const pc = new RTCPeerConnection({ iceServers: STUN });
    this.pc = pc;
    pc.onicecandidate = (e) => e.candidate && void this.send({ t: "rtc", cand: e.candidate.toJSON() }, undefined, true);
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.dropRtc();
        this.set({ path: this.online ? "relay" : "off" });
      }
    };
    pc.ondatachannel = (e) => this.useDc(e.channel);
    return pc;
  }

  private async startRtc() {
    if (typeof RTCPeerConnection === "undefined" || this.dc?.readyState === "open") return;
    try {
      const pc = this.newPc();
      this.useDc(pc.createDataChannel("kiwi", { ordered: true }));
      await pc.setLocalDescription(await pc.createOffer());
      await this.send({ t: "rtc", sdp: pc.localDescription!.toJSON() }, undefined, true);
    } catch {}
  }

  private async onRtc(h: Header) {
    try {
      if (h.sdp) {
        const sdp = h.sdp as RTCSessionDescriptionInit;
        if (sdp.type === "offer") {
          const pc = this.newPc();
          await pc.setRemoteDescription(sdp);
          await pc.setLocalDescription(await pc.createAnswer());
          await this.send({ t: "rtc", sdp: pc.localDescription!.toJSON() }, undefined, true);
        } else await this.pc?.setRemoteDescription(sdp);
      } else if (h.cand && this.pc) await this.pc.addIceCandidate(h.cand as RTCIceCandidateInit);
    } catch {}
  }

  private useDc(dc: RTCDataChannel) {
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = 1 << 20;
    this.dc = dc;
    dc.onopen = async () => {
      this.set({ path: (await this.sameNetwork()) ? "lan" : "direct", peer: true });
      if (this.o.role === "dev") void this.send({ t: "hi", name: deviceName() });
    };
    dc.onclose = () => {
      if (this.dc !== dc) return;
      this.dc = null;
      this.set({ path: this.online ? "relay" : "off", peer: this.online ? this.peer : false });
    };
    dc.onmessage = (e) => void this.receive(new Uint8Array(e.data));
  }

  /** Both on the same Wi-Fi: the chosen route uses local addresses on both ends. */
  private async sameNetwork() {
    try {
      const stats = await this.pc!.getStats();
      let pair: any;
      stats.forEach((s: any) => {
        if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
      });
      if (!pair) stats.forEach((s: any) => s.type === "candidate-pair" && s.nominated && s.state === "succeeded" && (pair = s));
      const l = pair && stats.get(pair.localCandidateId);
      const r = pair && stats.get(pair.remoteCandidateId);
      return l?.candidateType === "host" && r?.candidateType === "host";
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------ frames

  /** Sends a frame (in order). `relayOnly` is for setting up the direct line. */
  send(h: Header, body?: Uint8Array, relayOnly = false): Promise<void> {
    const job = this.queue.then(() => this.sendNow(h, body, relayOnly));
    this.queue = job.catch(() => {});
    return job;
  }

  private async sendNow(h: Header, body: Uint8Array | undefined, relayOnly: boolean) {
    await this.ready;
    const direct = !relayOnly && this.dc?.readyState === "open" ? this.dc : null;
    const max = direct ? 60_000 : 700_000;
    const whole = pack(h, body);
    if (whole.length <= max) return this.wire(whole, direct);
    const f = this.seq++;
    const n = Math.ceil(whole.length / max);
    for (let i = 0; i < n; i++) await this.wire(pack({ t: "part", f, i, n }, whole.subarray(i * max, (i + 1) * max)), direct);
  }

  private async wire(plain: Uint8Array, dc: RTCDataChannel | null) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, plain as BufferSource));
    const out = new Uint8Array(12 + sealed.length);
    out.set(iv);
    out.set(sealed, 12);
    if (dc && dc.readyState === "open") {
      if (dc.bufferedAmount > 4 << 20) await new Promise((r) => dc.addEventListener("bufferedamountlow", r, { once: true }));
      dc.send(out as Uint8Array<ArrayBuffer>);
      return;
    }
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) throw new Error("offline");
    while (ws.bufferedAmount > 4 << 20) await new Promise((r) => setTimeout(r, 15));
    ws.send(out);
  }

  private async receive(b: Uint8Array) {
    let plain: Uint8Array;
    try {
      plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, this.key, b.slice(12)));
    } catch {
      return; // not ours
    }
    let f = unpack(plain);
    if (f.h.t === "part") {
      const k = f.h.f as number;
      const p = this.parts.get(k) ?? { n: f.h.n as number, got: [], have: 0 };
      this.parts.set(k, p);
      p.got[f.h.i as number] = f.body.slice();
      if (++p.have < p.n) return;
      this.parts.delete(k);
      const all = new Uint8Array(p.got.reduce((a, x) => a + x.length, 0));
      let o = 0;
      for (const x of p.got) all.set(x, o), (o += x.length);
      f = unpack(all);
    }
    if (f.h.t === "rtc") return void this.onRtc(f.h);
    if (f.h.t === "res") {
      const w = this.waiting.get(f.h.id!);
      if (w) this.waiting.delete(f.h.id!), clearTimeout(w.t), w.ok(f);
      return;
    }
    if (f.h.t === "hi" && this.o.role === "host") this.set({ peer: true });
    this.o.onFrame(f, this);
  }

  /** Asks the other side and waits for its answer. */
  request(h: Header, body?: Uint8Array, ms = 30_000): Promise<Frame> {
    const id = this.seq++;
    return new Promise((ok, no) => {
      const t = window.setTimeout(() => {
        this.waiting.delete(id);
        no(new Error("timeout"));
      }, ms);
      this.waiting.set(id, { ok, no, t });
      this.send({ ...h, id }, body).catch((e) => {
        this.waiting.delete(id);
        clearTimeout(t);
        no(e);
      });
    });
  }

  reply(to: Header, h: Omit<Header, "t">, body?: Uint8Array) {
    return this.send({ ...h, t: "res", id: to.id }, body);
  }
}

/** "iPhone", "Pixel 8", "iPad"… for the laptop's list of phones. */
export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return "iPad";
  if (/iPhone/.test(ua)) return "iPhone";
  const m = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/);
  if (m && !/^K$/.test(m[1])) return m[1].trim();
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  return "Browser";
}
