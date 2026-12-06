import { Link, type Path } from "../link/link";

/**
 * How the phone talks to the laptop. Two ways, one interface:
 * - **Kiwi Link** (the installed app at omarmogh.github.io/kiwi/app): paired
 *   once with `#p=<id>.<secret>`, then reaches the laptop from anywhere,
 *   direct on the same Wi-Fi. See src/link/link.ts.
 * - **Home Wi-Fi page** (served by the laptop itself, `#k=<token>`): plain
 *   HTTP and Server-Sent Events, for places with no internet at all.
 *
 * The last state is cached, so the app opens instantly showing what it knew,
 * and phone → laptop things (photos, PDFs) wait in an outbox when the laptop
 * can't be reached, then go by themselves.
 */

export type Status = {
  /** We can reach the laptop right now. */
  live: boolean;
  /** How: same Wi-Fi, direct, through the relay, or the Wi-Fi page. */
  path: Path | "wifi";
  /** We have internet (relay reached) but the laptop is asleep or closed. */
  laptopAsleep: boolean;
  paired: boolean;
};

export type Res = { code: number; mime: string; name?: string | null; body: Uint8Array };

const te = new TextEncoder();
const td = new TextDecoder();

const ls = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

// ---------------------------------------------------------------- pairing from the address

const hash = new URLSearchParams(location.hash.slice(1));
const pairArg = hash.get("p");
const keyArg = hash.get("k");
if (pairArg) ls.set("kiwi.link.p", pairArg);
if (keyArg) ls.set("kiwi.phone.k", keyArg);
const pair = pairArg || ls.get("kiwi.link.p") || "";
const lanKey = keyArg || ls.get("kiwi.phone.k") || "";
/** Served by the laptop itself (the home Wi-Fi page). */
const onLan = location.port === "47823";
export const mode: "link" | "lan" | "none" = onLan && lanKey ? "lan" : pair && globalThis.crypto?.subtle ? "link" : "none";
// iOS gives a home-screen app its own storage: the saved address itself carries the pairing.
if (mode === "link" && !pairArg) history.replaceState(null, "", `${location.pathname}#p=${pair}`);
if (mode === "lan" && !keyArg) history.replaceState(null, "", `${location.pathname}#k=${lanKey}`);
export const deviceId = pair.split(".")[0] ?? "";

// ---------------------------------------------------------------- shared

type MsgFn = (m: any) => void;
type StatusFn = (s: Status) => void;
const msgFns: MsgFn[] = [];
const statusFns: StatusFn[] = [];
export const onMsg = (f: MsgFn) => msgFns.push(f);
export const onStatus = (f: StatusFn) => (statusFns.push(f), f(status));

export let status: Status = { live: false, path: "off", laptopAsleep: false, paired: mode !== "none" };
function setStatus(s: Partial<Status>) {
  const was = JSON.stringify(status);
  status = { ...status, ...s };
  if (JSON.stringify(status) !== was) statusFns.forEach((f) => f(status));
}
function deliver(m: any) {
  if (m?.t === "state") ls.set("kiwi.phone.last", JSON.stringify(m));
  msgFns.forEach((f) => f(m));
}
/** What the laptop last said, for an instant start. */
export function cachedState() {
  try {
    return JSON.parse(ls.get("kiwi.phone.last") || "null");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Kiwi Link

let link: Link | null = null;
function startLink() {
  const secret = pair.slice(pair.indexOf(".") + 1);
  const relay = new URLSearchParams(location.search).get("relay") ?? undefined; // local testing
  link = new Link({
    secret,
    role: "dev",
    relay,
    onFrame: (f) => {
      if (f.h.t === "msg") {
        try {
          deliver(JSON.parse(td.decode(f.body)));
        } catch {}
      }
    },
    onChange: (l) => {
      setStatus({ live: l.peer, path: l.path, laptopAsleep: l.online && !l.peer });
      if (l.peer) void flush();
    },
  });
}

// ---------------------------------------------------------------- Home Wi-Fi page

let es: EventSource | null = null;
let retry = 0;
const q = (path: string) => `${path}${path.includes("?") ? "&" : "?"}k=${encodeURIComponent(lanKey)}`;
function startLan() {
  es?.close();
  es = new EventSource(q("/api/events"));
  es.onmessage = (e) => {
    if (!e.data) return;
    retry = 0;
    setStatus({ live: true, path: "wifi", laptopAsleep: false });
    try {
      deliver(JSON.parse(e.data));
    } catch {}
  };
  es.onerror = () => {
    setStatus({ live: false });
    if (es?.readyState === EventSource.CLOSED) {
      fetch(q("/api/cmd"), { method: "POST", body: '{"c":"ping"}' })
        .then((r) => (r.status === 401 ? setStatus({ paired: false }) : later()))
        .catch(later);
    }
  };
}
function later() {
  retry = Math.min(retry + 1, 6);
  setTimeout(startLan, 1500 * retry);
}

export function start() {
  if (mode === "link") startLink();
  else if (mode === "lan") {
    startLan();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && (!es || es.readyState === EventSource.CLOSED)) startLan();
    });
  }
}

// ---------------------------------------------------------------- calls

/** One API call, over whichever way is up. */
export async function api(method: string, path: string, body?: Uint8Array | Blob, timeout = 30_000): Promise<Res> {
  if (mode === "lan") {
    const r = await fetch(q(path), { method, body: body as BodyInit | undefined });
    if (r.status === 401) setStatus({ paired: false });
    return {
      code: r.status,
      mime: r.headers.get("content-type") ?? "",
      name: null,
      body: new Uint8Array(await r.arrayBuffer()),
    };
  }
  if (!link) throw new Error("not paired");
  const b = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : body;
  const f = await link.request({ t: "req", m: method, p: path }, b, timeout);
  return { code: Number(f.h.code) || 500, mime: String(f.h.mime ?? ""), name: (f.h.name as string) ?? null, body: f.body };
}

export async function cmd<T = any>(c: string, a: Record<string, unknown> = {}): Promise<T | null> {
  try {
    const r = await api("POST", "/api/cmd", te.encode(JSON.stringify({ c, a })), 15_000);
    return r.code === 200 ? (JSON.parse(td.decode(r.body)) as T) : null;
  } catch {
    return null;
  }
}

/** A file in the Vault, as a blob URL. */
export async function vaultFile(id: string): Promise<{ url: string; blob: Blob } | null> {
  try {
    const r = await api("GET", `/api/vault/file?id=${encodeURIComponent(id)}`, undefined, 120_000);
    if (r.code !== 200) return null;
    const blob = new Blob([r.body as Uint8Array<ArrayBuffer>], { type: r.mime || "application/octet-stream" });
    return { url: URL.createObjectURL(blob), blob };
  } catch {
    return null;
  }
}

/** Fetches a pocket file, a piece at a time, reporting progress (0–1). */
export async function pocketFile(id: number, size: number, progress: (f: number) => void): Promise<Blob> {
  if (mode === "lan") {
    const r = await fetch(q(`/api/pocket/file?id=${id}`));
    if (!r.ok || !r.body) throw new Error("gone");
    const reader = r.body.getReader();
    const parts: BlobPart[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      progress(size ? got / size : 0);
    }
    return new Blob(parts);
  }
  if (!link) throw new Error("not paired");
  const piece = link.path === "relay" ? 512 << 10 : 192 << 10;
  const n = Math.max(1, Math.ceil(size / piece));
  const parts: Uint8Array[] = new Array(n);
  let next = 0, done = 0;
  // A few pieces in flight at once keeps the line full.
  const worker = async () => {
    while (next < n) {
      const i = next++;
      for (let tries = 0; ; tries++) {
        try {
          const f = await link!.request({ t: "req", m: "POCKET", pid: id, off: i * piece, len: piece }, undefined, 60_000);
          if (Number(f.h.code) !== 200) throw new Error("gone");
          parts[i] = f.body.slice();
          break;
        } catch (e) {
          if (tries >= 3 || String(e).includes("gone")) throw e;
          await new Promise((r) => setTimeout(r, 800 * (tries + 1)));
        }
      }
      progress(++done / n);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, n) }, worker));
  return new Blob(parts as BlobPart[]);
}

// ---------------------------------------------------------------- outbox (phone → laptop, store and forward)

type Out = { id: number; path: string; blob: Blob; label: string };

function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open("kiwiti", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("pocket", { keyPath: "id" });
      r.result.createObjectStore("outbox", { keyPath: "id" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
export async function idb<T>(store: string, fn: (s: IDBObjectStore) => IDBRequest<T>, write = false): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => {
    const r = fn(d.transaction(store, write ? "readwrite" : "readonly").objectStore(store));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

type OutFn = (left: number, sent?: string) => void;
const outFns: OutFn[] = [(n) => (outboxLeft = n)];
export const onOutbox = (f: OutFn) => outFns.push(f);
/** How many things wait to go to the laptop. */
export let outboxLeft = 0;
void idb<number>("outbox", (s) => s.count()).then((n) => outFns.forEach((f) => f(n))).catch(() => {});

/** Sends to the laptop now, or keeps it until the laptop's reachable. True if it went now. */
export async function deliverOrKeep(path: string, blob: Blob, label: string): Promise<boolean> {
  if (status.live) {
    try {
      const r = await api("POST", path, blob, 180_000);
      if (r.code === 200) return true;
      if (r.code < 500) throw new Error(JSON.parse(td.decode(r.body)).error ?? "refused");
    } catch (e) {
      if (!String(e).includes("timeout") && !String(e).includes("offline")) throw e;
    }
  }
  await idb("outbox", (s) => s.put({ id: Date.now() + Math.random(), path, blob, label } as Out), true);
  const n = await idb<number>("outbox", (s) => s.count());
  outFns.forEach((f) => f(n));
  return false;
}

let flushing = false;
export async function flush() {
  if (flushing || !status.live) return;
  flushing = true;
  try {
    const all = await idb<Out[]>("outbox", (s) => s.getAll());
    for (const o of all) {
      if (!status.live) break;
      try {
        // Shared from another app (Android): photos are shrunk here first.
        if (o.path === "img") (o.path = "/api/photo"), (o.blob = await toPng(o.blob));
        const r = await api("POST", o.path, o.blob, 180_000);
        if (r.code !== 200 && r.code >= 500) break;
        await idb("outbox", (s) => s.delete(o.id), true);
        const left = await idb<number>("outbox", (s) => s.count());
        outFns.forEach((f) => f(left, o.label));
      } catch {
        break;
      }
    }
  } finally {
    flushing = false;
  }
}

/** Longest side sent to the laptop: sharp enough to read notes, a few MB as PNG. */
const PHOTO_SIDE = 2048;

/** A photo as a PNG, upright and at most PHOTO_SIDE on its longest side. */
export async function toPng(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const k = Math.min(1, PHOTO_SIDE / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("couldn't read the photo"))), "image/png"));
}

/** Forget this laptop (the app goes back to the pairing screen). */
export function unpair() {
  try {
    localStorage.removeItem("kiwi.link.p");
    localStorage.removeItem("kiwi.phone.k");
    localStorage.removeItem("kiwi.phone.last");
  } catch {}
  history.replaceState(null, "", location.pathname);
  location.reload();
}
