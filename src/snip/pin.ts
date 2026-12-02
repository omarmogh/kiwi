/**
 * A pinned snip: the picture alone, always on top. Hover for the controls:
 * opacity, click-through ("ghost"; hold Ctrl over it to get it back), close.
 * Drag to move, drag an edge or the corner grip to resize, scroll to zoom,
 * double-click to close.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./snip.css";
import "../shared/lights.css";

document.documentElement.classList.add("pinpage");
document.body.innerHTML = `
  <img class="pic" alt="" draggable="false">
  <div class="lights"><button class="r" title="Close"></button><button class="y" title="Minimize"></button><button class="g" title="Fill the screen"></button></div>
  <div class="ctl">
    <input class="op" type="range" min="20" max="100" value="100" title="Opacity">
    <button class="ghost" title="Click-through: clicks go to what's under it. Hold Ctrl over it to get it back.">
      <svg viewBox="0 0 24 24"><path d="M6 20V10a6 6 0 0 1 12 0v10l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5z"/><circle cx="10" cy="10" r=".8"/><circle cx="14" cy="10" r=".8"/></svg>
    </button>
    <button class="desk" title="Stick to the desktop: it sits behind your windows and comes back after a restart">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="12" rx="1"/><path d="M8 20h8M12 16v4"/></svg>
    </button>
    <button class="close" title="Close">×</button>
  </div>
  <div class="grip" title="Drag to resize"></div>`;

const pic = document.querySelector<HTMLImageElement>(".pic")!;
const op = document.querySelector<HTMLInputElement>(".op")!;
const ghostBtn = document.querySelector<HTMLButtonElement>(".ghost")!;
const win = getCurrentWindow();
let natural = 0; // picture width in screen pixels
let scale = 1; // window width / picture width
let zooming = 0; // when the last scroll-zoom happened
let ghost = false;

const deskBtn = document.querySelector<HTMLButtonElement>(".desk")!;
let onDesk = false;
const showDesk = () => {
  deskBtn.classList.toggle("on", onDesk);
  deskBtn.title = onDesk ? "On the desktop. Click to float it on top again." : "Stick to the desktop: it sits behind your windows and comes back after a restart";
};
deskBtn.onclick = async () => {
  try {
    await invoke("pin_desktop", { on: !onDesk });
    onDesk = !onDesk;
    showDesk();
  } catch {}
};

void invoke<{ url: string; w: number; h: number; desk: boolean } | null>("pin_image").then((p) => {
  if (!p) return close();
  onDesk = p.desk;
  showDesk();
  pic.src = p.url;
  natural = p.w;
  scale = (innerWidth * devicePixelRatio) / natural;
});

const close = () => void invoke("pin_close");
// The see-through level carries over to the next pin.
const fade = (v: number) => {
  op.value = String(v);
  pic.style.opacity = String(v / 100);
};
try {
  fade(+(localStorage.getItem("kiwi.pin.opacity") ?? 100));
} catch {}
op.oninput = () => {
  fade(+op.value);
  try {
    localStorage.setItem("kiwi.pin.opacity", op.value);
  } catch {}
};
ghostBtn.onclick = () => {
  ghost = !ghost;
  document.body.classList.toggle("ghosted", ghost);
  ghostBtn.classList.toggle("on", ghost);
  void invoke("pin_ghost", { on: ghost });
};
document.querySelector<HTMLButtonElement>(".close")!.onclick = close;

// The three dots. Pins stay off the taskbar, except while minimized (so
// there's something to click to get them back).
const lights = document.querySelector<HTMLDivElement>(".lights")!;
lights.querySelector<HTMLButtonElement>(".r")!.onclick = close;
lights.querySelector<HTMLButtonElement>(".y")!.onclick = async () => {
  await win.setSkipTaskbar(false);
  await win.minimize();
};
lights.querySelector<HTMLButtonElement>(".g")!.onclick = () => void win.toggleMaximize();
void win.onFocusChanged(({ payload }) => {
  if (payload) void win.setSkipTaskbar(true);
});
let maxed = false;
const syncMax = async () => {
  maxed = await win.isMaximized();
  document.body.classList.toggle("maxed", maxed);
  lights.classList.toggle("maxed", maxed);
};

pic.addEventListener("mousedown", (e) => {
  if (e.button === 0 && e.detail === 1) void win.startDragging();
});
pic.addEventListener("dblclick", () => (maxed ? void win.toggleMaximize() : close()));
document.querySelector<HTMLDivElement>(".grip")!.addEventListener("mousedown", (e) => {
  e.preventDefault();
  void win.startResizeDragging("SouthEast");
});
addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (!natural || maxed) return;
    scale = Math.min(4, Math.max(0.15, scale * 1.1 ** (-Math.sign(e.deltaY) * Math.max(1, Math.abs(e.deltaY) / 100))));
    zooming = Date.now();
    void invoke("pin_zoom", { scale });
  },
  { passive: false },
);
// A drag-resize sets the new size; scroll-zooms carry on from it.
addEventListener("resize", () => {
  void syncMax();
  if (natural && Date.now() - zooming > 300) scale = (innerWidth * devicePixelRatio) / natural;
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") close();
});
// Ctrl held over a ghost pin: touchable for a moment, controls showing.
void listen<boolean>("pin://peek", (e) => document.body.classList.toggle("peek", e.payload));
