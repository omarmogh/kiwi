/**
 * Spotlight's instant answers: maths, units and bedside formulas, worked out
 * right here as you type. Plain arithmetic, no AI and no network.
 */

export type Answer = { title: string; sub: string; copy: string };

const fmt = (n: number, d = 2) => {
  if (!isFinite(n)) return "—";
  const r = Math.round(n * 10 ** d) / 10 ** d;
  return r.toLocaleString("en-US", { maximumFractionDigits: d });
};

// ---- arithmetic: + - * / ^ % ( ), × ÷, no eval

function calc(src: string): number | null {
  const s = src.replace(/×/g, "*").replace(/÷/g, "/").replace(/,/g, "").replace(/\s+/g, "");
  let i = 0;
  const peek = () => s[i];
  function num(): number {
    if (peek() === "(") {
      i++;
      const v = expr();
      if (peek() !== ")") throw 0;
      i++;
      return v;
    }
    if (peek() === "-") {
      i++;
      return -num();
    }
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    let v = parseFloat(m[0]);
    if (peek() === "%") {
      i++;
      v /= 100;
    }
    return v;
  }
  function pow(): number {
    const b = num();
    if (peek() === "^") {
      i++;
      return b ** pow();
    }
    return b;
  }
  function term(): number {
    let v = pow();
    while (peek() === "*" || peek() === "/") {
      const op = s[i++];
      const r = pow();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function expr(): number {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = s[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = expr();
    return i === s.length ? v : null;
  } catch {
    return null;
  }
}

// ---- formulas and units

type Rule = [RegExp, (m: RegExpExecArray) => Answer | null];
const N = String.raw`(\d+(?:\.\d+)?)`;
const r = (src: string) => new RegExp(`^${src}$`, "i");

const RULES: Rule[] = [
  // Glucose
  [r(`(?:glucose|glu|bg|sugar)\\s*${N}\\s*(?:mg\\/?dl)?|${N}\\s*mg\\/?dl\\s*(?:glucose|glu|bg|sugar)`), (m) => {
    const v = +(m[1] ?? m[2]);
    return { title: `${fmt(v / 18.016, 1)} mmol/L`, sub: `Glucose ${fmt(v, 0)} mg/dL`, copy: fmt(v / 18.016, 1) };
  }],
  [r(`(?:glucose|glu|bg|sugar)\\s*${N}\\s*mmol(?:\\/l)?|${N}\\s*mmol(?:\\/l)?\\s*(?:glucose|glu|bg|sugar)`), (m) => {
    const v = +(m[1] ?? m[2]);
    return { title: `${fmt(v * 18.016, 0)} mg/dL`, sub: `Glucose ${fmt(v, 1)} mmol/L`, copy: fmt(v * 18.016, 0) };
  }],
  // Creatinine
  [r(`(?:cr|creat|creatinine)\\s*${N}\\s*(?:mg\\/?dl)?|${N}\\s*mg\\/?dl\\s*(?:cr|creat|creatinine)`), (m) => {
    const v = +(m[1] ?? m[2]);
    if (v > 30) return { title: `${fmt(v / 88.4, 2)} mg/dL`, sub: `Creatinine ${fmt(v, 0)} µmol/L`, copy: fmt(v / 88.4, 2) };
    return { title: `${fmt(v * 88.4, 0)} µmol/L`, sub: `Creatinine ${fmt(v, 2)} mg/dL`, copy: fmt(v * 88.4, 0) };
  }],
  [r(`(?:cr|creat|creatinine)\\s*${N}\\s*(?:umol|µmol)(?:\\/l)?`), (m) => ({
    title: `${fmt(+m[1] / 88.4, 2)} mg/dL`, sub: `Creatinine ${m[1]} µmol/L`, copy: fmt(+m[1] / 88.4, 2),
  })],
  // HbA1c
  [r(`(?:hba1c|a1c)\\s*${N}\\s*%?|${N}\\s*%?\\s*(?:hba1c|a1c)`), (m) => {
    const v = +(m[1] ?? m[2]);
    const eag = 28.7 * v - 46.7;
    return {
      title: `eAG ${fmt(eag, 0)} mg/dL · ${fmt(eag / 18.016, 1)} mmol/L`,
      sub: `HbA1c ${fmt(v, 1)}% = ${fmt((v - 2.15) * 10.929, 0)} mmol/mol (IFCC)`,
      copy: fmt(eag, 0),
    };
  }],
  // MAP
  [r(`(?:map\\s*)?(\\d{2,3})\\s*\\/\\s*(\\d{2,3})(?:\\s*map)?`), (m) => {
    const s = +m[1], d = +m[2];
    if (s <= d || s > 300) return null;
    const map = (s + 2 * d) / 3;
    return { title: `MAP ${fmt(map, 0)} mmHg`, sub: `BP ${s}/${d} · pulse pressure ${s - d}`, copy: fmt(map, 0) };
  }],
  // BMI: "bmi 70 175", "bmi 70kg 1.75m"
  [r(`bmi\\s*${N}\\s*(?:kg)?\\s*${N}\\s*(cm|m)?`), (m) => {
    const w = +m[1];
    let h = +m[2];
    if (m[3]?.toLowerCase() === "cm" || h > 3) h /= 100;
    const bmi = w / (h * h);
    const cat = bmi < 18.5 ? "underweight" : bmi < 25 ? "normal" : bmi < 30 ? "overweight" : "obese";
    return { title: `BMI ${fmt(bmi, 1)}`, sub: `${fmt(w, 1)} kg, ${fmt(h * 100, 0)} cm · ${cat}`, copy: fmt(bmi, 1) };
  }],
  // Corrected calcium: "ca 8 alb 2.5"
  [r(`(?:ca|calcium)\\s*${N}\\s*(?:alb|albumin)\\s*${N}`), (m) => {
    const c = +m[1] + 0.8 * (4 - +m[2]);
    return { title: `Corrected Ca ${fmt(c, 1)} mg/dL`, sub: `Ca ${m[1]} + 0.8 × (4 − albumin ${m[2]})`, copy: fmt(c, 1) };
  }],
  // Anion gap: "ag 140 100 24" or "na 140 cl 100 hco3 24"
  [r(`(?:ag|anion gap|na)\\s*${N}\\s*(?:cl)?\\s*${N}\\s*(?:hco3|bicarb)?\\s*${N}`), (m) => {
    const ag = +m[1] - (+m[2] + +m[3]);
    return { title: `Anion gap ${fmt(ag, 0)}`, sub: `Na ${m[1]} − (Cl ${m[2]} + HCO₃ ${m[3]}) · normal 8–12`, copy: fmt(ag, 0) };
  }],
  // Temperature
  [r(`${N}\\s*°?\\s*(c|f)`), (m) => {
    const v = +m[1];
    if (m[2].toLowerCase() === "c") return { title: `${fmt(v * 9 / 5 + 32, 1)} °F`, sub: `${v} °C`, copy: fmt(v * 9 / 5 + 32, 1) };
    return { title: `${fmt((v - 32) * 5 / 9, 1)} °C`, sub: `${v} °F`, copy: fmt((v - 32) * 5 / 9, 1) };
  }],
  // Weight
  [r(`${N}\\s*(lb|lbs|pounds?)`), (m) => ({ title: `${fmt(+m[1] * 0.453592, 1)} kg`, sub: `${m[1]} lb`, copy: fmt(+m[1] * 0.453592, 1) })],
  [r(`${N}\\s*(kg|kilos?)`), (m) => ({ title: `${fmt(+m[1] / 0.453592, 1)} lb`, sub: `${m[1]} kg`, copy: fmt(+m[1] / 0.453592, 1) })],
  // Height
  [r(`(\\d)\\s*(?:'|ft|feet)\\s*(\\d{1,2})?\\s*(?:"|in)?`), (m) => {
    const cm = (+m[1] * 12 + +(m[2] ?? 0)) * 2.54;
    return { title: `${fmt(cm, 0)} cm`, sub: `${m[1]} ft ${m[2] ?? 0} in`, copy: fmt(cm, 0) };
  }],
  [r(`${N}\\s*cm`), (m) => {
    const inch = +m[1] / 2.54;
    return { title: `${Math.floor(inch / 12)} ft ${fmt(inch % 12, 0)} in`, sub: `${m[1]} cm = ${fmt(inch, 1)} in`, copy: fmt(inch, 1) };
  }],
];

export function answer(q: string): Answer | null {
  const t = q.trim().replace(/^=/, "");
  if (!t) return null;
  for (const [re, f] of RULES) {
    const m = re.exec(t);
    if (m) {
      const a = f(m);
      if (a) return a;
    }
  }
  // Maths: needs an operator, so a bare number isn't "answered".
  if (/^[\d\s+\-*/×÷^().,%e]+$/i.test(t) && /\d\s*[+\-*/×÷^%]/.test(t)) {
    const v = calc(t);
    if (v !== null && isFinite(v)) return { title: fmt(v, 6), sub: `${t} =`, copy: String(Math.round(v * 1e6) / 1e6) };
  }
  return null;
}

export type Action = { title: string; sub: string; cmd: string; args?: Record<string, unknown> };

/** Quick offline actions: "timer 25m", "vault", "toolbox", "settings". */
export function action(q: string): Action | null {
  const t = q.trim().toLowerCase();
  const tm = /^(?:timer|t)\s+(\d+(?:\.\d+)?)\s*(s|sec|secs|m|min|mins|h|hr|hrs)?(?![a-z])\s*(.*)$/i.exec(q.trim());
  if (tm) {
    const n = +tm[1];
    const u = tm[2]?.[0]?.toLowerCase() ?? "m";
    const secs = Math.round(n * (u === "s" ? 1 : u === "h" ? 3600 : 60));
    const span = u === "s" ? `${n} s` : u === "h" ? `${n} h` : `${n} min`;
    const label = tm[3].trim();
    return { title: `Start a ${span} timer`, sub: label || "Kiwiti rings when it's done", cmd: "agenda_start_timer", args: { secs, label: label || null } };
  }
  const simple: [RegExp, Action][] = [
    [/^(snip|vault|snip to vault)$/, { title: "Snip to vault", sub: "Drag a box; it's saved with tags in the toolbox", cmd: "vault_snip" }],
    [/^(toolbox|tools|pomodoro|focus)$/, { title: "Open the toolbox", sub: "Pomodoro, timers, flashcards, notes", cmd: "open_toolbox" }],
    [/^(settings|kiwi settings)$/, { title: "Kiwiti settings", sub: "Shortcuts, reminders, focus", cmd: "open_settings" }],
  ];
  for (const [re, a] of simple) if (re.test(t)) return a;
  return null;
}
