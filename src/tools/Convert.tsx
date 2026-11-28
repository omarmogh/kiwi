import { useState } from "react";

// Labs: conventional ↔ SI. SI = conventional × factor (HbA1c is affine).
type Lab = { name: string; conv: string; si: string; f?: number; to?: (x: number) => number; from?: (x: number) => number };
const LABS: Lab[] = [
  { name: "Glucose", conv: "mg/dL", si: "mmol/L", f: 0.0555 },
  { name: "Creatinine", conv: "mg/dL", si: "µmol/L", f: 88.42 },
  { name: "BUN → urea", conv: "mg/dL", si: "mmol/L", f: 0.357 },
  { name: "Calcium", conv: "mg/dL", si: "mmol/L", f: 0.2495 },
  { name: "Cholesterol (total, LDL, HDL)", conv: "mg/dL", si: "mmol/L", f: 0.02586 },
  { name: "Triglycerides", conv: "mg/dL", si: "mmol/L", f: 0.01129 },
  { name: "Hemoglobin", conv: "g/dL", si: "g/L", f: 10 },
  { name: "Albumin / total protein", conv: "g/dL", si: "g/L", f: 10 },
  { name: "Bilirubin", conv: "mg/dL", si: "µmol/L", f: 17.1 },
  { name: "Magnesium", conv: "mg/dL", si: "mmol/L", f: 0.4114 },
  { name: "Phosphate", conv: "mg/dL", si: "mmol/L", f: 0.3229 },
  { name: "Uric acid", conv: "mg/dL", si: "µmol/L", f: 59.48 },
  { name: "Iron", conv: "µg/dL", si: "µmol/L", f: 0.1791 },
  { name: "Vitamin D (25-OH)", conv: "ng/mL", si: "nmol/L", f: 2.496 },
  { name: "Cortisol", conv: "µg/dL", si: "nmol/L", f: 27.59 },
  { name: "Lactate", conv: "mg/dL", si: "mmol/L", f: 0.111 },
  { name: "HbA1c", conv: "% (NGSP)", si: "mmol/mol (IFCC)", to: (x) => (x - 2.15) * 10.929, from: (y) => y / 10.929 + 2.15 },
];

type Unit = [string, number];
const UNITS: Record<string, Unit[]> = {
  Weight: [["kg", 1], ["g", 0.001], ["mg", 1e-6], ["µg", 1e-9], ["lb", 0.45359237], ["oz", 0.0283495], ["stone", 6.35029]],
  Length: [["m", 1], ["cm", 0.01], ["mm", 0.001], ["km", 1000], ["in", 0.0254], ["ft", 0.3048], ["yd", 0.9144], ["mi", 1609.344]],
  Volume: [["L", 1], ["mL", 0.001], ["dL", 0.1], ["tsp", 0.00492892], ["tbsp", 0.0147868], ["fl oz", 0.0295735], ["cup", 0.24], ["US gal", 3.78541]],
  Energy: [["kcal", 1], ["kJ", 0.239006], ["J", 0.000239006], ["Wh", 0.859845]],
  Pressure: [["mmHg", 1], ["kPa", 7.50062], ["cmH₂O", 0.735559], ["atm", 760], ["bar", 750.062], ["psi", 51.7149]],
  Time: [["s", 1], ["min", 60], ["h", 3600], ["day", 86400], ["week", 604800]],
};
const TEMPS = ["°C", "°F", "K"];
const toC = (x: number, u: number) => (u === 0 ? x : u === 1 ? ((x - 32) * 5) / 9 : x - 273.15);
const fromC = (c: number, u: number) => (u === 0 ? c : u === 1 ? (c * 9) / 5 + 32 : c + 273.15);

const fmt = (x: number) => (Number.isFinite(x) ? String(+x.toPrecision(6)) : "");
const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(",", ".")));
const CATS = ["Labs", ...Object.keys(UNITS), "Temperature"];

export function Convert() {
  const [cat, setCat] = useState("Labs");
  return (
    <>
      <div className="chips">
        {CATS.map((c) => <button key={c} className={`chip ${cat === c ? "on" : ""}`} onClick={() => setCat(c)}>{c}</button>)}
      </div>
      <div className="sp" />
      {cat === "Labs" ? <Labs /> : <Units key={cat} cat={cat} />}
    </>
  );
}

function Labs() {
  const [i, setI] = useState(0);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const lab = LABS[i];
  const to = lab.to ?? ((x: number) => x * lab.f!);
  const from = lab.from ?? ((y: number) => y / lab.f!);
  return (
    <>
      <select style={{ width: "100%" }} value={i} onChange={(e) => { setI(+e.target.value); setA(""); setB(""); }}>
        {LABS.map((l, n) => <option key={l.name} value={n}>{l.name}</option>)}
      </select>
      <div className="sp" />
      <div className="conv">
        <label>{lab.conv}<input inputMode="decimal" className="num" value={a} autoFocus onChange={(e) => { setA(e.target.value); setB(fmt(to(num(e.target.value)))); }} /></label>
        <span style={{ paddingBottom: 8 }}>⇄</span>
        <label>{lab.si}<input inputMode="decimal" className="num" value={b} onChange={(e) => { setB(e.target.value); setA(fmt(from(num(e.target.value)))); }} /></label>
      </div>
      <p className="ref">{lab.f ? `${lab.si} = ${lab.conv} × ${lab.f}` : "IFCC = (NGSP − 2.15) × 10.929"}. Type in either box.</p>
      <h4>All factors</h4>
      <div className="list">
        {LABS.filter((l) => l.f).map((l) => (
          <div key={l.name} className="row small" style={{ padding: "3px 2px", borderBottom: "1px solid var(--line)" }}>
            <span className="grow">{l.name}</span><span className="muted num">{l.conv} × {l.f} = {l.si}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function Units({ cat }: { cat: string }) {
  const temp = cat === "Temperature";
  const list: Unit[] = temp ? TEMPS.map((t, n) => [t, n]) : UNITS[cat];
  const [u1, setU1] = useState(0);
  const [u2, setU2] = useState(1);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const conv = (x: number, f: number, t: number) => (temp ? fromC(toC(x, f), t) : (x * list[f][1]) / list[t][1]);
  const sel = (v: number, on: (n: number) => void) => (
    <select value={v} onChange={(e) => on(+e.target.value)}>{list.map(([n], i) => <option key={n} value={i}>{n}</option>)}</select>
  );
  return (
    <>
      <div className="conv">
        <label>{sel(u1, (n) => { setU1(n); setB(fmt(conv(num(a), n, u2))); })}<input inputMode="decimal" className="num" autoFocus value={a} onChange={(e) => { setA(e.target.value); setB(fmt(conv(num(e.target.value), u1, u2))); }} /></label>
        <button className="btn ghost" style={{ marginBottom: 2 }} title="Swap" onClick={() => { setU1(u2); setU2(u1); setA(b); setB(a); }}>⇄</button>
        <label>{sel(u2, (n) => { setU2(n); setB(fmt(conv(num(a), u1, n))); })}<input inputMode="decimal" className="num" value={b} onChange={(e) => { setB(e.target.value); setA(fmt(conv(num(e.target.value), u2, u1))); }} /></label>
      </div>
      {Number.isFinite(num(a)) && (
        <>
          <h4>{a} {list[u1][0]} is</h4>
          <div className="list">
            {list.map(([n], i) => i !== u1 && (
              <div key={n} className="row small" style={{ padding: "3px 2px", borderBottom: "1px solid var(--line)" }}>
                <span className="grow muted">{n}</span><b className="num">{fmt(conv(num(a), u1, i))}</b>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
