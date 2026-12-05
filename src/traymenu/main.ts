// The tray icon's right-click menu, in the toolbox's pixel-notebook look.
// Closes on a pick, Esc, or when it loses focus (a click anywhere else).
import "../shared/pixel.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { pxHtml } from "../shared/pxicons";
import { bird, paint, restPose } from "../avatar/sprite";
import { wearSkin } from "../avatar/skins";
import { t } from "../shared/i18n";

wearSkin();

type Entry = [id: string, icon: string, label: string, key?: string] | null;
const ITEMS: Entry[] = [
  ["spotlight", "search", t("menu.spotlight")],
  ["snip", "scissors", t("menu.snip")],
  ["unpin", "pin", t("tray.unpin")],
  ["tools", "toolbox", t("menu.toolbox")],
  null,
  ["toggle", "eye", t("tray.toggle")],
  ["reset", "home", t("tray.reset")],
  ["settings", "gear", t("menu.settings")],
  null,
  ["quit", "power", t("tray.quit")],
];

const css = `
:root { --card:#fffaf0; --dot:rgba(120,96,60,.07); --text:#2b2335; --muted:#776d80; --line:#e9dfc8; --ink:#2b2335;
  --hover:#e3f3d6; --hover-edge:#3f9a36; --danger:#c23b3b; --danger-soft:#fde4de; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --card:#1d1b26; --dot:rgba(255,255,255,.035); --text:#efeaf4; --muted:#a29bb0;
  --line:#2f2b3b; --ink:#0f0d16; --hover:#24331f; --hover-edge:#6fd05f; --danger:#f08a8a; --danger-soft:#3a2224; color-scheme: dark; } }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; user-select: none; }
body { font: 13px/1.3 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; color: var(--text); padding: 6px 6px 10px; }
.m { height: 100%; display: flex; flex-direction: column; background: var(--card) radial-gradient(var(--dot) 1px, transparent 1.2px) 0 0/12px 12px;
  border: 2px solid var(--ink); border-radius: 12px; box-shadow: 0 4px 0 rgba(43,35,53,.35); padding: 6px; opacity: 0; transform: translateY(6px) scale(.97);
  transform-origin: 100% 100%; transition: opacity .14s, transform .22s cubic-bezier(.3,1.5,.5,1); }
.m.on { opacity: 1; transform: none; }
.hd { display: flex; align-items: center; gap: 7px; padding: 2px 6px 6px; border-bottom: 2px dashed var(--line); margin-bottom: 4px; }
.hd canvas { width: 24px; height: 24px; image-rendering: pixelated; }
.hd b { font: 600 16px "Pixelify Sans", sans-serif; letter-spacing: .3px; }
button { all: unset; display: flex; align-items: center; gap: 9px; padding: 0 8px; height: 28px; border-radius: 7px; border: 2px solid transparent; cursor: default; }
button img { image-rendering: pixelated; display: block; flex: none; }
button:hover, button:focus-visible { background: var(--hover); border-color: var(--hover-edge); }
button:active { transform: translateY(1px); }
button.quit:hover { background: var(--danger-soft); border-color: var(--danger); color: var(--danger); }
button[hidden] { display: none; }
hr { border: 0; border-top: 2px dashed var(--line); margin: 3px 4px; }
`;
document.head.insertAdjacentHTML("beforeend", `<style>${css}</style>`);

const root = document.getElementById("root")!;
const m = document.createElement("div");
m.className = "m";
const face = document.createElement("canvas");
face.width = face.height = 24;
paint(face.getContext("2d")!, bird({ ...restPose(), eyes: "happy" }), 0, 0, false);
const hd = document.createElement("div");
hd.className = "hd";
hd.append(face, Object.assign(document.createElement("b"), { textContent: "Kiwiti" }));
m.append(hd);
for (const it of ITEMS) {
  if (!it) {
    m.append(document.createElement("hr"));
    continue;
  }
  const [id, icon, label] = it;
  const b = document.createElement("button");
  b.className = id;
  b.innerHTML = `${pxHtml(icon, 18)}<span>${label}</span>`;
  b.addEventListener("click", () => pick(id));
  m.append(b);
}
root.append(m);

const win = getCurrentWindow();
function close() {
  m.classList.remove("on");
  win.hide();
}
function pick(id: string) {
  close();
  invoke("kiwi_action", { id });
}
/** "Close pinned snips" only while something is pinned. */
const unpin = m.querySelector<HTMLElement>("button.unpin")!;
unpin.hidden = true;
listen<boolean>("traymenu://open", ({ payload }) => {
  unpin.hidden = !payload;
  m.classList.remove("on");
  requestAnimationFrame(() => m.classList.add("on"));
});
m.classList.add("on");
win.onFocusChanged(({ payload }) => {
  if (!payload) close();
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") close();
});
