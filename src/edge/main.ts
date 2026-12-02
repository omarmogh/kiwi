// The progress thread: a 2px glowing line along the top edge of the screen.
// Pomodoro first, else the timer ringing soonest; invisible when nothing runs.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Item = { id: number; kind: string; due: number | null; done: boolean; length?: number | null; paused?: number | null };
type Pomo = { phase: "focus" | "short" | "long"; ends: number; length: number; paused: number | null };
type FocusView = { pomo: Pomo | null };

document.documentElement.style.cssText = "margin:0;height:100%;background:transparent;overflow:hidden";
document.body.style.cssText = "margin:0;height:100%;background:transparent;overflow:hidden";
const bar = document.createElement("div");
bar.style.cssText =
  "position:absolute;left:0;top:0;height:2px;width:0;border-radius:0 2px 2px 0;transition:width 1s linear,opacity .4s,background .4s;opacity:0";
document.body.appendChild(bar);

let timers: Item[] = [];
let pomo: Pomo | null = null;

function draw() {
  const now = Date.now();
  let done = -1, color = "#7bd65f";
  if (pomo) {
    const left = pomo.paused != null ? pomo.paused : pomo.ends - now;
    done = 1 - Math.min(1, Math.max(0, left / pomo.length));
    color = pomo.phase === "focus" ? "#ff6b5a" : "#59c9e8";
  } else {
    const left = (t: Item) => (t.paused != null ? t.paused : (t.due ?? now) - now);
    const t = [...timers].sort((a, b) => left(a) - left(b))[0];
    if (t) {
      const len = t.length || Math.max(left(t), 1);
      done = 1 - Math.min(1, Math.max(0, left(t) / len));
    }
  }
  bar.style.opacity = done < 0 ? "0" : "1";
  bar.style.width = `${Math.max(0, done) * 100}%`;
  bar.style.background = color;
  bar.style.boxShadow = `0 0 4px ${color}, 0 0 8px ${color}`;
}

async function loadTimers() {
  const items = await invoke<Item[]>("agenda_list");
  timers = items.filter((i) => i.kind === "timer" && !i.done);
  draw();
}

void (async () => {
  await listen("kiwi://agenda", () => loadTimers());
  await listen<FocusView>("kiwi://focus", (e) => {
    pomo = e.payload.pomo;
    draw();
  });
  pomo = (await invoke<FocusView>("focus_state")).pomo;
  await loadTimers();
  // Once a second is plenty for a line this thin.
  setInterval(draw, 1000);
})();
