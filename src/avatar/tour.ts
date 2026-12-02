// "Show me around": Kiwi puts on his teacher's cap and walks you through what
// he can do, one thing at a time, easiest first. Each step either waits for
// you to try it (and moves on by itself) or has a Next button; Skip ends it.
// The avatar owns placement and drawing; this file owns the steps and the card.

/** Things you can do to him that a step may be waiting for. */
export type TourEvent = "poke" | "scratch" | "menu" | "spotlight" | "orbit" | "toolbox";

export type TourHost = {
  /** The click modifier's name ("Ctrl", "Alt", "Shift"), or "" when it's off. */
  mod: () => string;
  /** Runs a step's button. */
  act: (what: "toolbox" | "phone") => void;
  /** The card changed size or showed/hid: place it and repaint. */
  changed: () => void;
};

type Step = {
  say: (mod: string) => string;
  /** Moves on by itself once you do this. */
  wait?: TourEvent;
  /** Only makes sense with a click modifier set. */
  mod?: boolean;
  button?: [label: string, what: "toolbox" | "phone"];
};

const STEPS: Step[] = [
  { say: () => "Hi! I'm Kiwi. Quick tour? Easy stuff first." },
  { say: () => "Click me once. Go on.", wait: "poke" },
  { say: () => "Now rub the mouse back and forth over me.", wait: "scratch" },
  { say: () => "Right-click me. Most things I do are in there.", wait: "menu" },
  { say: () => "Tools and settings live in one window.", wait: "toolbox", button: ["Open it", "toolbox"] },
  { say: () => "Press Print Screen to snip part of the screen." },
  { say: (m) => `${m}+click me to find any app or file.`, wait: "spotlight", mod: true },
  { say: (m) => `Hold ${m} and point at me: your favourite tools pop out.`, wait: "orbit", mod: true },
  { say: (m) => `${m}+click and keep holding: the tools open.`, wait: "toolbox", mod: true },
  { say: () => "I can visit your phone too. Setup takes a minute.", button: ["Set up", "phone"] },
  { say: () => "That's it! Right-click me, Show me around, to see this again." },
];

const DONE_KEY = "kiwi.taught";

export const tourEl = document.createElement("div");
tourEl.className = "tour";
const text = document.createElement("div");
const row = document.createElement("div");
row.className = "row";
tourEl.append(text, row);
tourEl.addEventListener("mousedown", (e) => e.stopPropagation());

const style = document.createElement("style");
style.textContent = `
  .tour { position: absolute; display: none; background: #fffaf0; color: #2b2335; user-select: none; cursor: default;
          font-family: "Pixelify Sans", monospace; font-weight: 500; box-sizing: border-box; }
  .tour.on { display: block; }
  .tour.hide { visibility: hidden; }
  .tour b { color: #3f8a26; font-weight: 500; margin-right: .4em; }
  .tour .row { display: flex; gap: .5em; align-items: center; margin-top: .35em; }
  .tour .row i { flex: 1; }
  .tour button { font: inherit; border: 0; padding: .05em .45em; cursor: pointer; background: #e3f3d6; color: #23301f;
                 box-shadow: 0 0 0 1px #2b2335; }
  .tour button:hover { background: #c9f27c; }
  .tour button.skip { background: none; box-shadow: none; color: #8f8775; padding: 0; }
  .tour button.skip:hover { color: #2b2335; }
`;
document.head.appendChild(style);

let host: TourHost | null = null;
let steps: Step[] = [];
let at = 0;
let moveTimer = 0;

export const tourActive = () => host !== null;
/** The current step waits for you to try something (his stick points at you). */
export const tourWaits = () => !!host && !!steps[at]?.wait;
export const tourDone = () => {
  try {
    return localStorage.getItem(DONE_KEY) === "1";
  } catch {
    return true;
  }
};

export function startTour(h: TourHost) {
  host = h;
  steps = STEPS.filter((s) => !s.mod || h.mod());
  at = 0;
  render();
}

export function stopTour() {
  if (!host) return;
  const h = host;
  host = null;
  clearTimeout(moveTimer);
  try {
    localStorage.setItem(DONE_KEY, "1");
  } catch {
    /* private mode: he'll offer again next time */
  }
  tourEl.classList.remove("on");
  h.changed();
}

/** He felt something happen; if the current step was waiting for it, move on. */
export function tourSaw(ev: TourEvent) {
  if (!host || steps[at]?.wait !== ev) return;
  clearTimeout(moveTimer);
  // A beat so you see him react before the card changes.
  moveTimer = window.setTimeout(advance, 900);
}

function advance() {
  if (!host) return;
  if (++at >= steps.length) return stopTour();
  render();
}

function button(label: string, cls: string, on: () => void) {
  const b = document.createElement("button");
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    on();
  });
  return b;
}

function render() {
  const h = host!;
  const st = steps[at];
  const last = at === steps.length - 1;
  const num = document.createElement("b");
  num.textContent = `${at + 1}/${steps.length}`;
  text.replaceChildren(num, st.say(h.mod()));
  row.replaceChildren(
    ...(last ? [] : [button("Skip tour", "skip", stopTour)]),
    document.createElement("i"),
    ...(st.button ? [button(st.button[0], "", () => h.act(st.button![1]))] : []),
    button(last ? "Done" : at === 0 ? "Show me" : "Next", "", advance),
  );
  tourEl.classList.add("on");
  h.changed();
}
