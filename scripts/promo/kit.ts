// The launch kit: feed posts (1080x1350), stories (1080x1920), highlight covers
// (1080x1080), blank templates, and the sprite pack (transparent PNGs). `kit()` sends
// each to the receiver as promo/frames/kit/NNNN.png and returns the file names in order.
import { glasses, HELD_BOOK_AT, PROPS } from "../../src/avatar/sprite";
import { flowerPalette, flowerRows } from "../../src/avatar/garden";
import { skinPalette, type SkinId } from "../../src/avatar/skins";
import { pxUrl } from "../../src/shared/pxicons";
import { compose, CREAM, F, GREEN, GREY, INK, kiwi, px, type Look } from "./meet";

const LIME = "#7bd65f";
const SKIN_INK: Record<SkinId, string> = { green: GREEN, silver: "#8a8f96", golden: "#c98a12", diamond: "#3a8fd9" } as Record<SkinId, string>;
const SITE = "omarmogh.github.io/kiwi";
const ICON: Record<string, HTMLImageElement> = {};
const ICONS = ["focus", "timer", "tasks", "countdown", "vault", "search", "star", "info", "check", "leaf", "sparkle", "home", "lock", "scissors", "notes", "calendar", "pdf", "sounds"];
const kitReady = Promise.all(ICONS.map((id) => new Promise<void>((ok) => {
  const i = new Image();
  i.onload = i.onerror = () => ok();
  i.src = pxUrl(id, 8);
  ICON[id] = i;
})));

type G = CanvasRenderingContext2D;
function bg(g: G, c: string) {
  g.fillStyle = c;
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
}
/** Centred lines; each line may be [text, colour]. Shrinks a line to fit `max`. */
function type(g: G, rows: [string, string][], x: number, y: number, size: number, weight = 900, max = 960, lead = 1.08) {
  rows.forEach(([s, c], i) => {
    g.save();
    g.font = `${weight} ${size}px ${F}`;
    const w = g.measureText(s).width;
    const sz = w > max ? (size * max) / w : size;
    g.font = `${weight} ${sz}px ${F}`;
    g.letterSpacing = `${-sz * 0.03}px`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = c;
    g.fillText(s, x, y + i * size * lead);
    g.restore();
  });
}
function pill(g: G, s: string, x: number, y: number, size: number, fill: string, ink: string) {
  g.save();
  g.font = `800 ${size}px ${F}`;
  const w = g.measureText(s).width + size * 1.4, h = size * 1.8;
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
  g.fill();
  g.fillStyle = ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(s, x, y + 2);
  g.restore();
}
function brand(g: G, y: number, color = GREEN, size = 54) {
  type(g, [["Kiwiti", color]], g.canvas.width / 2, y, size, 800);
}
function card(g: G, x: number, y: number, w: number, h: number, r = 36, fill = "#fffdf7") {
  g.save();
  g.shadowColor = "rgba(60,45,20,.16)";
  g.shadowBlur = 40;
  g.shadowOffsetY = 12;
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
  g.restore();
}
function icon(g: G, id: string, x: number, y: number, size: number) {
  g.imageSmoothingEnabled = false;
  g.drawImage(ICON[id], x - size / 2, y - size / 2, size, size);
}
// ------------------------------------------------------------------ feed posts (1080x1350)
type Item = [name: string, w: number, h: number, draw: (g: G) => void];
const P = (name: string, draw: (g: G) => void): Item => [name, 1080, 1350, draw];
const S = (name: string, draw: (g: G) => void): Item => [name, 1080, 1920, draw];
const C = (name: string, draw: (g: G) => void): Item => [name, 1080, 1080, draw];

/** A mouse pointer, drawn like the system one. */
function pointer(g: G, x: number, y: number, k = 1) {
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(0, 44); g.lineTo(11, 34); g.lineTo(19, 52); g.lineTo(27, 48); g.lineTo(19, 31); g.lineTo(33, 31);
  g.closePath();
  g.fillStyle = "#fff";
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.lineJoin = "round";
  g.fill();
  g.stroke();
  g.restore();
}
function label(g: G, s: string, x: number, y: number, size: number, c: string, weight = 700, align: CanvasTextAlign = "left") {
  g.save();
  g.font = `${weight} ${size}px ${F}`;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillStyle = c;
  g.fillText(s, x, y);
  g.restore();
}
/**
 * The features, each drawn as its own little scene (not frames from the video).
 * [ink line, green line, background, scene drawn around (540, cy)]
 */
const FEATS: [string, string, string, (g: G, cy: number) => void][] = [
  ["Your apps.", "One click away.", CREAM, (g, cy) => {
    // A dock of favourites; he sits on top of it, the pointer about to click.
    card(g, 110, cy + 20, 860, 200, 100);
    ["focus", "timer", "tasks", "countdown", "vault"].forEach((id, i) => {
      const x = 220 + i * 160;
      g.fillStyle = i === 2 ? "#e6f3df" : "#f4ecdc";
      g.beginPath();
      g.arc(x, cy + 120, 62, 0, Math.PI * 2);
      g.fill();
      icon(g, id, x, cy + 120, 84);
    });
    kiwi(g, { pose: { eyes: "happy", hx: 1 } }, 540, cy + 22, 14);
    pointer(g, 560, cy + 140, 1.6);
  }],
  ["Find anything.", "Instantly.", GREEN, (g, cy) => {
    // A big search bar; he peeks over its top edge.
    cy += 90;
    kiwi(g, { pose: { eyes: "down", hx: 1, hy: 1 } }, 800, cy - 40, 10);
    card(g, 90, cy - 70, 900, 150, 75);
    icon(g, "search", 180, cy + 5, 70);
    label(g, "pomodoro", 245, cy + 5, 60, INK, 600);
    g.fillStyle = GREEN;
    g.fillRect(520, cy - 30, 5, 70);
    const rows: [string, string, string][] = [["timer", "Start a 25 min focus", "Action"], ["pdf", "pomodoro-notes.pdf", "File"], ["search", "Search the web", "Web"]];
    rows.forEach(([id, t, k], i) => {
      const y = cy + 130 + i * 130;
      card(g, 130, y, 820, 110, 30);
      icon(g, id, 200, y + 55, 56);
      label(g, t, 250, y + 55, 40, INK, 600);
      label(g, k, 910, y + 55, 30, GREY, 600, "right");
    });
  }],
  ["Focus.", "With a buddy.", INK, (g, cy) => {
    // Big lime timer; he studies under it.
    label(g, "24:59", 540, cy - 110, 250, LIME, 900, "center");
    label(g, "FOCUS  ·  SESSION 2 OF 4", 540, cy + 50, 34, "#9fae9a", 700, "center");
    kiwi(g, { specs: true, pose: { eyes: "down", hy: 1, hx: 1 }, held: { rows: PROPS.book2, x: HELD_BOOK_AT.x, y: HELD_BOOK_AT.y } }, 540, cy + 440, 15);
    void glasses;
  }],
  ["Never miss", "a deadline.", CREAM, (g, cy) => {
    // Three tilted countdown cards; he stares up at the closest one.
    const rows: [string, string, string, number][] = [["Biology exam", "Fri", "3", -0.06], ["Essay due", "Mon", "6", 0.04], ["Driving test", "Jun 2", "21", -0.02]];
    rows.forEach(([t, d, n, r], i) => {
      g.save();
      g.translate(540 + (i - 1) * 40, cy - 120 + i * 175);
      g.rotate(r);
      card(g, -380, -75, 760, 150, 30);
      icon(g, "countdown", -310, 0, 64);
      label(g, t, -250, -18, 44, INK, 700);
      label(g, d, -250, 28, 30, GREY, 600);
      label(g, n, 330, -10, 76, i ? GREEN : "#d9452b", 900, "right");
      label(g, "days", 330, 45, 26, GREY, 600, "right");
      g.restore();
    });
    kiwi(g, { pose: { eyes: "up", beak: "open", hx: 1 } }, 820, cy + 640, 11);
    px(g, PROPS.bang, 900, cy + 330, 10);
  }],
  ["Snip it.", "Keep it.", GREEN, (g, cy) => {
    // Snips flying into a big vault, scissors trail.
    card(g, 300, cy + 100, 480, 400, 50);
    icon(g, "vault", 540, cy + 270, 260);
    [["Recipe", -0.2, 200, cy + 10], ["Lecture slide", 0.12, 860, cy + 60], ["Quote", -0.05, 520, cy - 10]].forEach(([t, r, x, y]) => {
      g.save();
      g.translate(x as number, y as number);
      g.rotate(r as number);
      card(g, -110, -70, 220, 140, 18, "#fffdf7");
      g.fillStyle = "#dfe8d8";
      g.fillRect(-90, -50, 180, 60);
      label(g, t as string, 0, 40, 26, INK, 700, "center");
      g.restore();
    });
    icon(g, "scissors", 330, cy - 60, 110);
    kiwi(g, { pose: { eyes: "happy", wings: "up", beak: "open" } }, 880, cy + 520, 11);
  }],
  ["Focus grows", "his garden.", CREAM, (g, cy) => {
    // Seed to bloom, left to right, and him with his watering can.
    const pal = flowerPalette("sunflower");
    [1, 2, 3, 5].forEach((st, i) => {
      const r = flowerRows("sunflower", st);
      const s = 10;
      px(g, r, 170 + i * 200 - (r[0].length * s) / 2, cy + 120 - r.length * s, s, pal);
      label(g, ["25 min", "50 min", "75 min", "100 min"][i], 170 + i * 200, cy + 160, 30, GREY, 700, "center");
    });
    kiwi(g, { hat: "straw", can: true, pose: { eyes: "happy" } }, 540, cy + 560, 13);
  }],
  ["Feed him.", "(Not too much.)", CREAM, (g, cy) => {
    // Before and after: one bite, three apples later.
    kiwi(g, { pose: { eyes: "happy", hx: 1, beak: "open" }, held: { rows: PROPS.apple1, x: 17, y: 9 } }, 270, cy + 260, 14);
    kiwi(g, { fat: ["closed", "rest"] }, 810, cy + 260, 14);
    label(g, "→", 540, cy + 60, 120, GREY, 700, "center");
    label(g, "1 apple", 270, cy + 340, 40, INK, 800, "center");
    label(g, "3 apples later", 810, cy + 340, 40, INK, 800, "center");
  }],
];
const onBg = (c: string): [string, string] => (c === CREAM ? [INK, GREEN] : c === GREEN ? [CREAM, "#e9f6e2"] : [CREAM, LIME]);

const POSTS: Item[] = [
  P("Post 1 - Something is moving in", (g) => {
    bg(g, "#000");
    eyesInTheDark(g, 540, 860, 22);
    type(g, [["Something tiny", CREAM], ["is moving in.", LIME]], 540, 300, 104);
    type(g, [["Windows  ·  soon", "#8a8f86"]], 540, 1210, 38, 600);
  }),
  P("Post 2 - Almost ready", (g) => {
    bg(g, CREAM);
    // Just the top of his head peeks up from the bottom edge.
    kiwi(g, { pose: { eyes: "up" } }, 540, 1350 + 11 * 26, 26);
    type(g, [["He's almost ready.", INK], ["Are you?", GREEN]], 540, 330, 104);
  }),
  P("Post 3 - Meet Kiwiti", (g) => {
    bg(g, GREEN);
    type(g, [["Meet Kiwiti.", CREAM]], 540, 250, 140);
    type(g, [["A tiny pet that lives", "#e9f6e2"], ["on your desktop.", "#e9f6e2"]], 540, 390, 52, 700);
    kiwi(g, { pose: { eyes: "happy", wings: "up", beak: "open" } }, 540, 1150, 26, { shadow: 1 });
  }),
  P("Post 4 - Carousel 1 cover", (g) => {
    bg(g, CREAM);
    type(g, [["What does a", INK], ["desktop pet", INK], ["actually do?", GREEN]], 540, 330, 112);
    kiwi(g, { pose: { eyes: "up", hx: 1 } }, 540, 1120, 22, { shadow: 1 });
    type(g, [["Swipe  →", GREY]], 540, 1260, 40, 700);
  }),
  ...FEATS.slice(0, 6).map(([a, b, c, draw], i): Item => P(`Post 4 - Carousel ${i + 2}`, (g) => {
    bg(g, c);
    const [i1, i2] = onBg(c);
    type(g, [[a, i1], [b, i2]], 540, 150, 104);
    draw(g, 560);
    type(g, [[`${i + 1}/6`, c === CREAM ? GREY : "rgba(255,255,255,.6)"]], 1000, 1305, 30, 700);
  })),
  P("Post 4 - Carousel 8 end", (g) => {
    bg(g, INK);
    type(g, [["And he's", CREAM], ["free.", LIME]], 540, 420, 150);
    type(g, [["No accounts. No ads. Works offline.", "#c8d0c4"]], 540, 720, 44, 600);
    kiwi(g, { pose: { eyes: "happy" } }, 540, 1180, 18);
  }),
  P("Post 5 - Pick your Kiwiti", (g) => {
    bg(g, CREAM);
    type(g, [["Pick your", INK], ["Kiwiti.", GREEN]], 540, 190, 120);
    const looks: [SkinId, string][] = [["green", "Green"], ["silver", "Silver"], ["golden", "Golden"], ["diamond", "Diamond"]];
    looks.forEach(([skin, name], i) => {
      const x = 270 + (i % 2) * 540, y = 700 + Math.floor(i / 2) * 430;
      kiwi(g, { skin, perch: true, pose: { eyes: "open", hx: i % 2 } }, x, y, 9);
      pill(g, name, x, y + 75, 34, SKIN_INK[skin], "#fff");
    });
    type(g, [["Comment yours", GREY]], 540, 1290, 34, 700);
  }),
  ...[3, 2, 1].map((n): Item => P(`Post 6 - Countdown ${n}`, (g) => {
    bg(g, n === 1 ? GREEN : CREAM);
    const ink = n === 1 ? CREAM : INK;
    type(g, [[String(n), n === 1 ? CREAM : GREEN]], 540, 470, 520, 900);
    type(g, [[n === 1 ? "day left." : "days left.", ink]], 540, 800, 110);
    kiwi(g, { pose: { eyes: n === 1 ? "happy" : "up", wings: n === 1 ? "up" : "fold", beak: n === 1 ? "open" : "shut" } }, 540, 1210, 15, { shadow: n === 1 ? 0 : 1 });
  })),
  P("Post 7 - Out now", (g) => {
    bg(g, GREEN);
    type(g, [["He's here.", CREAM]], 540, 230, 150);
    kiwi(g, { pose: { eyes: "happy", wings: "up", beak: "open" } }, 540, 900, 24);
    pill(g, "OUT NOW  ·  FREE FOR WINDOWS", 540, 1060, 44, CREAM, GREEN);
    type(g, [["Link in bio", "#e9f6e2"]], 540, 1200, 40, 700);
  }),
];

// ------------------------------------------------------------------ highlight covers (1080x1080)
const COVERS: [string, (g: G) => void][] = [
  ["Meet", (g) => kiwi(g, { pose: { eyes: "happy" } }, 540, 780, 20)],
  ["Features", (g) => icon(g, "sparkle", 540, 540, 420)],
  ["Looks", (g) => kiwi(g, { skin: "golden", pose: {} }, 540, 780, 20)],
  ["Install", (g) => icon(g, "home", 540, 540, 420)],
  ["Support", (g) => icon(g, "star", 540, 540, 420)],
  ["FAQ", (g) => icon(g, "info", 540, 540, 420)],
];
const HIGHLIGHT_COVERS: Item[] = COVERS.map(([n, d]) => C(`Highlight cover - ${n}`, (g) => {
  bg(g, GREEN);
  g.fillStyle = "#4fae45";
  g.beginPath();
  g.arc(540, 540, 430, 0, Math.PI * 2);
  g.fill();
  d(g);
}));

// ------------------------------------------------------------------ highlight stories (1080x1920)
function storyTop(g: G, a: string, b: string, size = 108) {
  type(g, [[a, INK], [b, GREEN]], 540, 330, size);
}
const STORIES: Item[] = [
  S("Meet 1", (g) => {
    bg(g, GREEN);
    type(g, [["Hi, I'm", CREAM], ["Kiwiti.", CREAM]], 540, 420, 170);
    kiwi(g, { pose: { eyes: "happy", wings: "up", beak: "open" } }, 540, 1300, 28);
  }),
  S("Meet 2", (g) => {
    // A little desktop: a window, the taskbar, and him sitting on the window's edge.
    bg(g, CREAM);
    storyTop(g, "I live on", "your desktop.");
    g.fillStyle = "#cfe3c4";
    g.beginPath();
    g.roundRect(70, 640, 940, 1040, 40);
    g.fill();
    card(g, 150, 900, 780, 520, 24);
    g.fillStyle = "#e9e2d2";
    g.beginPath();
    g.roundRect(150, 900, 780, 70, [24, 24, 0, 0]);
    g.fill();
    ["#e5534b", "#e8b43a", "#5bb450"].forEach((c, i) => {
      g.fillStyle = c;
      g.beginPath();
      g.arc(200 + i * 40, 935, 12, 0, Math.PI * 2);
      g.fill();
    });
    [1010, 1080, 1150, 1220].forEach((y, i) => {
      g.fillStyle = "#ece6d8";
      g.fillRect(200, y, [600, 520, 640, 380][i], 28);
    });
    g.fillStyle = "rgba(31,42,29,.85)";
    g.beginPath();
    g.roundRect(70, 1590, 940, 90, [0, 0, 40, 40]);
    g.fill();
    ["home", "search", "notes", "sounds"].forEach((id, i) => icon(g, id, 400 + i * 90, 1635, 52));
    kiwi(g, { pose: { eyes: "happy", hx: 1 } }, 760, 900, 13);
  }),
  S("Meet 3", (g) => {
    // Grabbed, dropped, upside down, stars, totally fine.
    bg(g, CREAM);
    storyTop(g, "Grab me.", "I'll be fine.");
    kiwi(g, { pose: { eyes: "swirl", wings: "up", feet: "stepA" } }, 540, 1300 - 21 * 16 + 16, 16, { sy: -1 });
    g.fillStyle = "rgba(150,125,90,.35)";
    [-1, 1].forEach((d) => { g.beginPath(); g.arc(540 + d * 230, 1290, 34, 0, Math.PI * 2); g.fill(); });
    [0, 1, 2].forEach((k) => px(g, [".y.", "yyy", ".y."], 430 + k * 90, 1250 - (k % 2) * 40, 14, { o: INK, y: "#ffd23f" }));
    g.fillStyle = "#e2d8c3";
    g.fillRect(140, 1300, 800, 8);
    label(g, "(he's fine)", 540, 1440, 44, GREY, 600, "center");
  }),
  ...FEATS.map(([a, b, c, draw], i): Item => S(`Features ${i + 1}`, (g) => {
    bg(g, c);
    const [i1, i2] = onBg(c);
    type(g, [[a, i1], [b, i2]], 540, 330, 112);
    draw(g, 1000);
  })),
  S("Looks 1", (g) => {
    bg(g, CREAM);
    storyTop(g, "Four looks.", "One bird.");
    const looks: [SkinId, string, string][] = [["green", "Green", "Free"], ["silver", "Silver", "$10 donation"], ["golden", "Golden", "$50 donation"], ["diamond", "Diamond", "$100 donation"]];
    looks.forEach(([skin, name, price], i) => {
      const x = 270 + (i % 2) * 540, y = 900 + Math.floor(i / 2) * 560;
      kiwi(g, { skin, perch: true, pose: { eyes: "open", hx: i % 2 } }, x, y, 12);
      pill(g, name, x, y + 90, 38, SKIN_INK[skin], "#fff");
      type(g, [[price, GREY]], x, y + 170, 32, 600);
    });
  }),
  S("Install 1", (g) => {
    bg(g, CREAM);
    storyTop(g, "Get him in", "30 seconds.");
    const steps = [["1", "Open the link in bio"], ["2", "Download Kiwiti for Windows"], ["3", "Run it. He lands on your desk."]];
    steps.forEach(([n, s], i) => {
      const y = 700 + i * 260;
      card(g, 90, y, 900, 200);
      g.fillStyle = GREEN;
      g.beginPath();
      g.arc(200, y + 100, 56, 0, Math.PI * 2);
      g.fill();
      type(g, [[n, "#fff"]], 200, y + 102, 64);
      g.save();
      g.font = `700 44px ${F}`;
      g.textBaseline = "middle";
      g.fillStyle = INK;
      g.fillText(s, 290, y + 102);
      g.restore();
    });
    kiwi(g, { pose: { eyes: "happy" } }, 540, 1700, 12, { shadow: 1 });
  }),
  S("Support 1", (g) => {
    bg(g, CREAM);
    storyTop(g, "Kiwiti is free.", "Forever.");
    type(g, [["Want to help? A donation", INK], ["unlocks a shiny look", INK], ["as a thank-you.", INK]], 540, 720, 54, 700);
    kiwi(g, { skin: "diamond", perch: true, pose: { eyes: "happy" } }, 540, 1420, 18);
    pill(g, "Settings  →  Support", 540, 1620, 44, INK, CREAM);
  }),
  S("FAQ 1", (g) => {
    bg(g, CREAM);
    storyTop(g, "Questions?", "Answers.");
    const qa = [
      ["Is it free?", "Yes. No ads, no accounts."],
      ["Is it safe?", "It runs offline on your PC."],
      ["Will it slow my PC?", "No. He's tiny and light."],
      ["Mac or phone?", "Windows for now."],
    ];
    qa.forEach(([q, a], i) => {
      const y = 600 + i * 300;
      card(g, 90, y, 900, 240);
      g.save();
      g.textBaseline = "middle";
      g.font = `800 50px ${F}`;
      g.fillStyle = GREEN;
      g.fillText(q, 140, y + 80);
      g.font = `600 42px ${F}`;
      g.fillStyle = INK;
      g.fillText(a, 140, y + 160);
      g.restore();
    });
  }),
];

// ------------------------------------------------------------------ blank templates
const TEMPLATES: Item[] = [
  P("Template - Post cream", (g) => {
    bg(g, CREAM);
    type(g, [["Your headline", INK], ["goes here.", GREEN]], 540, 300, 104);
    guide(g, 90, 520, 900, 620);
    kiwi(g, { pose: { eyes: "up", hx: 1 } }, 930, 1290, 8);
    brand(g, 1290, GREEN, 40);
  }),
  P("Template - Post green", (g) => {
    bg(g, GREEN);
    type(g, [["Your headline", CREAM], ["goes here.", "#e9f6e2"]], 540, 300, 104);
    guide(g, 90, 520, 900, 620, "rgba(255,255,255,.4)");
    brand(g, 1290, CREAM, 40);
  }),
  P("Template - Post dark", (g) => {
    bg(g, INK);
    type(g, [["Your headline", CREAM], ["goes here.", LIME]], 540, 300, 104);
    guide(g, 90, 520, 900, 620, "rgba(255,255,255,.25)");
    brand(g, 1290, LIME, 40);
  }),
  S("Template - Story cream", (g) => {
    bg(g, CREAM);
    type(g, [["Your headline", INK], ["goes here.", GREEN]], 540, 330, 108);
    guide(g, 60, 560, 960, 1100);
    kiwi(g, { pose: { eyes: "up", hx: 1 } }, 920, 1760, 9);
  }),
  S("Template - Story green", (g) => {
    bg(g, GREEN);
    type(g, [["Your headline", CREAM], ["goes here.", "#e9f6e2"]], 540, 330, 108);
    guide(g, 60, 560, 960, 1100, "rgba(255,255,255,.4)");
  }),
];
/** A dashed box where a video or picture goes. */
function guide(g: G, x: number, y: number, w: number, h: number, c = "rgba(31,42,29,.25)") {
  g.save();
  g.setLineDash([18, 14]);
  g.lineWidth = 4;
  g.strokeStyle = c;
  g.beginPath();
  g.roundRect(x, y, w, h, 36);
  g.stroke();
  g.font = `600 36px ${F}`;
  g.textAlign = "center";
  g.fillStyle = c;
  g.fillText("Your clip or picture", x + w / 2, y + h / 2);
  g.restore();
}
/** Draws him in the dark: only his eyes show. */
function eyesInTheDark(g: G, x: number, y: number, s: number) {
  const c = compose({});
  const tmp = document.createElement("canvas");
  tmp.width = tmp.height = 64;
  const t = tmp.getContext("2d")!;
  t.drawImage(c, 0, 0);
  // Recolour every pixel that isn't an eye colour to the dark.
  const keep = new Set(Object.entries(skinPalette("green")).filter(([k]) => ["O", "E"].includes(k)).map(([, v]) => v.toLowerCase()));
  const d = t.getImageData(0, 0, 64, 64);
  for (let i = 0; i < d.data.length; i += 4) {
    if (!d.data[i + 3]) continue;
    const hex = "#" + [0, 1, 2].map((j) => d.data[i + j].toString(16).padStart(2, "0")).join("");
    if (!keep.has(hex)) d.data.set([10, 10, 10], i);
  }
  t.putImageData(d, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(tmp, x - 32 * s, y - 45 * s, 64 * s, 64 * s);
}

// ------------------------------------------------------------------ sprite pack (transparent 1024x1024)
const POSES: [string, Look][] = [
  ["Idle", { pose: {} }],
  ["Happy", { pose: { eyes: "happy" } }],
  ["Hi (wings up)", { pose: { eyes: "happy", wings: "up", beak: "open" } }],
  ["Looking up", { pose: { eyes: "up", hx: 1 } }],
  ["Blink", { pose: { eyes: "closed" } }],
  ["Dizzy", { pose: { eyes: "swirl", fluff: true } }],
  ["Grumpy", { pose: { eyes: "glare" } }],
  ["Shocked", { pose: { eyes: "cross", beak: "open", wings: "up" } }],
  ["Walking", { pose: { feet: "stepA", wings: "down" } }],
  ["Flying", { pose: { feet: "tuck", wings: "up", eyes: "happy" } }],
  ["Sleeping", { hat: "night", pose: { eyes: "closed", fluff: true, hy: 1 } }],
  ["Music", { hat: "phones", pose: { eyes: "happy" } }],
  ["Studying", { specs: true, pose: {} }],
  ["Gardener", { hat: "straw", can: true, pose: { eyes: "happy" } }],
  ["Full (fat)", { fat: ["closed", "rest"] }],
  ["Green on perch", { perch: true, pose: {} }],
  ["Silver", { skin: "silver", perch: true, pose: {} }],
  ["Golden", { skin: "golden", perch: true, pose: {} }],
  ["Diamond", { skin: "diamond", perch: true, pose: {} }],
];
const SPRITES: Item[] = [
  ...POSES.map(([n, l]): Item => [`Sprite - ${n}`, 1024, 1024, (g) => {
    g.imageSmoothingEnabled = false;
    g.drawImage(compose(l), 0, 0, 1024, 1024);
  }]),
  ...["apple", "ball", "heart", "note", "z", "spark", "feather", "gem", "coin", "mug", "candy"].map((k): Item => [`Prop - ${k}`, 512, 512, (g) => {
    const r = PROPS[k], s = Math.floor(400 / Math.max(r.length, r[0].length));
    px(g, r, 256 - (r[0].length * s) / 2, 256 - (r.length * s) / 2, s);
  }]),
];

// ------------------------------------------------------------------ export
export const KIT: Item[] = [...POSTS, ...HIGHLIGHT_COVERS, ...STORIES, ...TEMPLATES, ...SPRITES];
export async function kit(only?: string) {
  await kitReady;
  const cv = document.querySelector("canvas")!;
  const names: string[] = [];
  let i = 0;
  for (const [name, w, h, draw] of KIT) {
    if (only && !name.includes(only)) continue;
    cv.width = w;
    cv.height = h;
    const g = cv.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    draw(g);
    if (only) return name;
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/png"));
    await fetch(`http://localhost:8797/kit/${String(i++).padStart(4, "0")}.png`, { method: "POST", body: blob });
    names.push(name);
  }
  return names;
}
Object.assign(window, { kit });
export { bg, type, pill, card as kcard, icon as kicon, label, pointer as kpointer, eyesInTheDark, FEATS, kitReady, SKIN_INK, LIME, onBg, type G };
