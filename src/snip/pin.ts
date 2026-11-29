/**
 * A pinned snip: the picture alone, always on top. Hover for the controls:
 * opacity, click-through ("ghost"; hold Ctrl over it to get it back), close.
 * Drag to move, scroll to zoom, double-click to close.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./snip.css";

document.documentElement.classList.add("pinpage");
document.body.innerHTML = `
  <img class="pic" alt="" draggable="false">
  <div class="ctl">
    <input class="op" type="range" min="20" max="100" value="100" title="Opacity">
    <button class="ghost" title="Click-through: clicks go to what's under it. Hold Ctrl over it to get it back.">
      <svg viewBox="0 0 24 24"><path d="M6 20V10a6 6 0 0 1 12 0v10l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5z"/><circle cx="10" cy="10" r=".8"/><circle cx="14" cy="10" r=".8"/></svg>
    </button>
    <button class="close" title="Close">×</button>
  </div>`;

const pic = document.querySelector<HTMLImageElement>(".pic")!;
const op = document.querySelector<HTMLInputElement>(".op")!;
const ghostBtn = document.querySelector<HTMLButtonElement>(".ghost")!;
const win = getCurrentWindow();
let scale = 1;
let ghost = false;

void invoke<{ url: string; w: number; h: number } | null>("pin_image").then((p) => {
  if (!p) return close();
  pic.src = p.url;
  // The window may have started smaller than the picture (big snips).
  scale = Math.min(1, innerWidth * devicePixelRatio / p.w);
});

const close = () => void invoke("pin_close");
op.oninput = () => (pic.style.opacity = String(+op.value / 100));
ghostBtn.onclick = () => {
  ghost = !ghost;
  document.body.classList.toggle("ghosted", ghost);
  ghostBtn.classList.toggle("on", ghost);
  void invoke("pin_ghost", { on: ghost });
};
document.querySelector<HTMLButtonElement>(".close")!.onclick = close;

pic.addEventListener("mousedown", (e) => {
  if (e.button === 0 && e.detail === 1) void win.startDragging();
});
pic.addEventListener("dblclick", close);
addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    scale = Math.min(4, Math.max(0.15, scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    void invoke("pin_zoom", { scale });
  },
  { passive: false },
);
addEventListener("keydown", (e) => {
  if (e.key === "Escape") close();
});
// Ctrl held over a ghost pin: touchable for a moment, controls showing.
void listen<boolean>("pin://peek", (e) => document.body.classList.toggle("peek", e.payload));
