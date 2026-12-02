/**
 * The two click-through overlays: the night curtain (a warm tint over white
 * pages) and a ghost sticky note shown on the window it belongs to.
 */
import "@fontsource/pixelify-sans/latin-500.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { nightLayers } from "../shared/kelvin";
import { md } from "../shared/md";

const label = getCurrentWindow().label;

if (label === "curtain") {
  document.body.style.cssText = "margin:0;height:100vh;transition:background 1.5s";
  type Look = { kelvin: number; strength: number; dim: number; level: number };
  let look: Look | null = null;
  const draw = () => {
    if (!look) return;
    const { warm, shade } = nightLayers(look.kelvin, look.strength, look.dim, look.level);
    document.body.style.background = `linear-gradient(${shade},${shade}),${warm}`;
  };
  const paint = async () => {
    look = await invoke<Look>("night_look");
    draw();
  };
  paint();
  listen("kiwi://settings", paint);
  listen<number>("night://level", (e) => {
    if (look) look.level = e.payload;
    draw();
  });
} else {
  type Note = { id: string; match: string; text: string; desk?: boolean };
  // A desktop note: its own window behind everything, draggable, and it
  // remembers where you left it. A window note is click-through.
  const deskId = label.startsWith("desknote-") ? label.slice("desknote-".length) : null;
  document.head.insertAdjacentHTML(
    "beforeend",
    `<style>
      body{margin:0;height:100vh;display:flex;align-items:flex-start;justify-content:flex-end;font:500 13px/1.35 "Pixelify Sans",system-ui,sans-serif}
      .note{box-sizing:border-box;max-width:228px;max-height:138px;margin:6px;padding:10px 12px 12px;border-radius:4px 4px 14px 4px;
        background:linear-gradient(180deg,#fff6a8,#ffe97a);color:#4a3d12;box-shadow:0 6px 16px rgba(0,0,0,.22);
        transform:rotate(1.2deg);opacity:0;transition:opacity .25s,transform .25s;overflow:hidden;white-space:pre-wrap;word-break:break-word}
      .note.on{opacity:.93;transform:rotate(1.2deg) translateY(0)}
      .note>b{display:block;font-size:10px;letter-spacing:.06em;text-transform:uppercase;opacity:.55;margin-bottom:3px}
      .note .md{white-space:normal}.note p,.note ul,.note ol{margin:0 0 3px}.note ul,.note ol{padding-left:16px}
      .note h3,.note h4,.note h5{margin:0 0 3px;font-size:14px}.note mark{background:#ffb43c;color:inherit}
      .note .md-check{list-style:none;padding-left:0}.note .box{display:inline-block;width:10px;height:10px;border:1.5px solid #4a3d12;margin-right:5px;font-size:9px;line-height:10px;text-align:center}
      .note li.done{opacity:.55;text-decoration:line-through}
    </style>`,
  );
  document.body.innerHTML = `<div class="note"><b></b><div class="md"></div></div>`;
  const el = document.querySelector(".note") as HTMLDivElement;
  const show = (n: Note | null) => {
    if (!n) return;
    el.querySelector("b")!.textContent = n.desk ? "" : n.match;
    el.querySelector(".md")!.innerHTML = md(n.text);
    el.classList.remove("on");
    requestAnimationFrame(() => el.classList.add("on"));
  };
  if (deskId) {
    document.body.style.cssText += ";justify-content:flex-start";
    el.style.cursor = "move";
    el.style.margin = "0 12px 12px 0";
    el.title = "Drag to move. Double-click to edit it in Notes.";
    const win = getCurrentWindow();
    const key = `kiwi.desknote.${deskId}`;
    const place = async () => {
      try {
        const at = JSON.parse(localStorage.getItem(key) ?? "null") as [number, number] | null;
        if (at) {
          const { PhysicalPosition } = await import("@tauri-apps/api/dpi");
          await win.setPosition(new PhysicalPosition(at[0], at[1]));
        }
      } catch {}
      await win.show();
    };
    el.addEventListener("mousedown", (e) => {
      if (e.button === 0 && e.detail === 1) void win.startDragging();
    });
    el.addEventListener("dblclick", () => void invoke("open_toolbox", { tab: "notes" }));
    let t = 0;
    void win.onMoved(({ payload }) => {
      clearTimeout(t);
      t = window.setTimeout(() => {
        try {
          localStorage.setItem(key, JSON.stringify([payload.x, payload.y]));
        } catch {}
      }, 300);
    });
    listen<Note>("desknote://show", (e) => show(e.payload));
    invoke<Note | null>("sticky_note", { id: deskId }).then((n) => {
      show(n);
      void place();
    });
  } else {
    listen<Note>("sticky://show", (e) => show(e.payload));
    invoke<string | null>("sticky_current").then((id) => {
      if (id) invoke<Note | null>("sticky_note", { id }).then(show);
    });
  }
}
