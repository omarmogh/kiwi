import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Link, type Frame } from "./link";
import { savedSkin, supporterTier } from "../avatar/skins";
import { readFlower } from "../avatar/garden";

/**
 * The laptop's end of Kiwi Link, in the main window: one link per paired
 * phone. A phone's API calls go to the same handler as the home Wi-Fi page
 * (`phone_api`), and everything the laptop tells phones (`link://out`) goes to
 * every linked phone. Pocket files are streamed a piece at a time.
 */

type Device = { id: string; secret: string; name: string; added: number; seen: number };

const links = new Map<string, Link>();
let on = false;

const td = new TextDecoder();
const te = new TextEncoder();

async function sync() {
  const info = await invoke<{ on: boolean }>("phone_info").catch(() => ({ on: false }));
  on = info.on;
  const devs = on ? await invoke<Device[]>("link_devices").catch(() => [] as Device[]) : [];
  for (const [id, l] of links) if (!devs.some((d) => d.id === id)) l.close(), links.delete(id);
  for (const d of devs) {
    if (links.has(d.id)) continue;
    links.set(d.id, new Link({ secret: d.secret, role: "host", onFrame: (f, l) => void onFrame(d.id, f, l), onChange: count }));
  }
  count();
  void sendLook();
}

let lastN = -1;
function count() {
  const n = [...links.values()].filter((l) => l.peer).length;
  if (n === lastN) return;
  lastN = n;
  void invoke("phone_link_peers", { n });
}

async function onFrame(id: string, f: Frame, l: Link) {
  const h = f.h;
  if (h.t === "hi") {
    void invoke("link_seen", { id, name: typeof h.name === "string" ? h.name : null });
    count();
    return;
  }
  if (h.t !== "req") return;
  try {
    if (h.m === "POCKET") {
      const b = await invoke<ArrayBuffer>("phone_pocket_read", { id: Number(h.pid), off: Number(h.off), len: Number(h.len) });
      return void l.reply(h, { code: 200 }, new Uint8Array(b));
    }
    const out = new Uint8Array(
      await invoke<ArrayBuffer>("phone_api", f.body, { headers: { "x-method": String(h.m), "x-path": String(h.p) } }),
    );
    const n = new DataView(out.buffer).getUint32(0, true);
    const meta = JSON.parse(td.decode(out.subarray(4, 4 + n)));
    void l.reply(h, meta, out.subarray(4 + n));
  } catch (e) {
    void l.reply(h, { code: 500 }, te.encode(JSON.stringify({ error: String(e) })));
  }
}

/** How he looks here, so the phone draws the same Kiwiti. */
let lookKey = "";
async function sendLook() {
  const look = { skin: savedSkin(), tier: supporterTier(), flower: readFlower() };
  const k = JSON.stringify(look);
  if (k === lookKey) return;
  lookKey = k;
  await invoke("phone_look", { look }).catch(() => {});
}

export async function startLinkHost() {
  if (!globalThis.crypto?.subtle) return;
  await listen<string>("link://out", (e) => {
    const body = te.encode(e.payload);
    for (const l of links.values()) if (l.peer) void l.send({ t: "msg" }, body).catch(() => {});
  });
  await listen("link://devices", () => void sync());
  addEventListener("storage", () => void sendLook());
  // Settings can switch the phone holder on and off; check now and then (cheap).
  setInterval(() => void sync(), 30_000);
  await sync();
}
