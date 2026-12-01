/**
 * The snip action bar: shows up by a fresh snip with five choices.
 * Copy text (Windows OCR) · Google Lens · Save to vault (tagged with the app
 * you snipped from) · Pin on top · Edit in Studio (frame it, cut the
 * background out). Esc or a click elsewhere closes it.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./snip.css";

const ICONS = {
  text: '<svg viewBox="0 0 24 24"><path d="M4 7V5h16v2M9 19h6M12 5v14"/></svg>',
  lens: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/></svg>',
  vault: '<svg viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3zM12 14v6"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20l4-1 11-11-3-3L5 16zM14 7l3 3"/></svg>',
};
const LABELS: Record<keyof typeof ICONS, string> = {
  text: "Copy text",
  lens: "Search with Google Lens",
  vault: "Save to vault",
  pin: "Pin on top",
  edit: "Edit in Studio",
};

document.body.innerHTML = `
  <div class="bar">
    <img class="thumb" alt="">
    <div class="side">
      <div class="acts">${(Object.keys(ICONS) as (keyof typeof ICONS)[])
        .map((k) => `<button data-a="${k}" title="${LABELS[k]}">${ICONS[k]}<span>${LABELS[k].split(" ")[0]}</span></button>`)
        .join("")}
        <button class="x" title="Close (Esc)">×</button>
      </div>
      <label class="tag">Tag <input spellcheck="false" placeholder="none"></label>
      <div class="msg"></div>
    </div>
  </div>`;

const thumb = document.querySelector<HTMLImageElement>(".thumb")!;
const tag = document.querySelector<HTMLInputElement>(".tag input")!;
const msg = document.querySelector<HTMLDivElement>(".msg")!;
const bar = document.querySelector<HTMLDivElement>(".bar")!;
let busy = false;

async function load() {
  busy = false;
  bar.classList.remove("done", "busy");
  msg.textContent = "";
  const p = await invoke<{ url: string; app: string } | null>("snip_preview");
  if (!p) return close();
  thumb.src = p.url;
  tag.value = p.app;
  (document.querySelector("button[data-a]") as HTMLButtonElement).focus();
}

const close = () => void invoke("snip_dismiss");

async function act(a: string) {
  if (busy) return;
  busy = true;
  bar.classList.add("busy");
  msg.textContent = a === "text" ? "Reading…" : a === "lens" ? "Uploading to Lens…" : "";
  try {
    const tags = tag.value.split(/[,\s]+/).filter(Boolean);
    msg.textContent = await invoke<string>("snip_act", { action: a, tags: a === "vault" ? tags : null });
    bar.classList.add("done");
    setTimeout(close, a === "text" ? 1100 : 500);
  } catch (e) {
    msg.textContent = String(e);
    bar.classList.remove("busy");
    busy = false;
  }
}

document.querySelectorAll<HTMLButtonElement>("button[data-a]").forEach((b) => (b.onclick = () => act(b.dataset.a!)));
document.querySelector<HTMLButtonElement>(".x")!.onclick = close;
addEventListener("keydown", (e) => {
  if (e.key === "Escape") close();
  if (document.activeElement === tag) {
    if (e.key === "Enter") act("vault");
    return;
  }
  const k = { c: "text", t: "text", l: "lens", g: "lens", s: "vault", v: "vault", p: "pin", e: "edit" }[e.key.toLowerCase()];
  if (k && !e.ctrlKey) act(k);
});

void listen("snip://ready", load);
void load();
