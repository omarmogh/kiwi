import { useState } from "react";

// Every number field is converted to one canonical unit before computing:
// the unit list gives [name, factor], canonical = input × factor.
type Field =
  | { id: string; label: string; kind?: "num"; units?: [string, number][]; def?: string; full?: boolean }
  | { id: string; label: string; kind: "select"; options: [string, number][]; full?: boolean }
  | { id: string; label: string; kind: "check"; pts?: number }
  | { id: string; label: string; kind: "date"; full?: boolean };
type Res = { k: string; v: string; note?: string };
type V = Record<string, number>;
type Calc = { id: string; group: string; name: string; fields: Field[]; run: (v: V) => Res[] | null; ref?: string };

const KG: [string, number][] = [["kg", 1], ["lb", 0.45359237]];
const CM: [string, number][] = [["cm", 1], ["in", 2.54]];
const CR: [string, number][] = [["mg/dL", 1], ["µmol/L", 1 / 88.42]];
const GLU: [string, number][] = [["mg/dL", 1], ["mmol/L", 18.016]];
const ALB: [string, number][] = [["g/dL", 1], ["g/L", 0.1]];
const CA: [string, number][] = [["mg/dL", 1], ["mmol/L", 4.008]];
const BUN: [string, number][] = [["BUN mg/dL", 1], ["urea mmol/L", 2.801]];
const SEX: Field = { id: "sex", label: "Sex", kind: "select", options: [["Male", 0], ["Female", 1]] };
const ok = (...x: number[]) => x.every((n) => Number.isFinite(n));
const r = (x: number, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toLocaleString(undefined, { maximumFractionDigits: d });
const sum = (v: V, ids: string[]) => ids.reduce((s, id) => s + (v[id] || 0), 0);

const CALCS: Calc[] = [
  {
    id: "body", group: "General", name: "BMI, BSA & ideal weight",
    fields: [{ id: "wt", label: "Weight", units: KG }, { id: "ht", label: "Height", units: CM }, SEX],
    run: ({ wt, ht, sex }) => {
      if (!ok(wt, ht) || ht <= 0) return null;
      const bmi = wt / (ht / 100) ** 2;
      const cat = bmi < 18.5 ? "underweight" : bmi < 25 ? "normal" : bmi < 30 ? "overweight" : bmi < 35 ? "obese I" : bmi < 40 ? "obese II" : "obese III";
      const inch = ht / 2.54;
      const ibw = (sex ? 45.5 : 50) + 2.3 * (inch - 60);
      return [
        { k: "BMI", v: `${r(bmi)} kg/m²`, note: cat },
        { k: "BSA (Mosteller)", v: `${r(Math.sqrt((ht * wt) / 3600), 2)} m²` },
        { k: "Ideal body weight (Devine)", v: `${r(ibw)} kg`, note: `${r((wt / ibw) * 100, 0)}% of IBW` },
        { k: "Adjusted body weight", v: `${r(ibw + 0.4 * (wt - ibw))} kg`, note: "IBW + 0.4 × (actual − IBW)" },
      ];
    },
  },
  {
    id: "dose", group: "General", name: "Weight-based dose",
    fields: [{ id: "wt", label: "Weight", units: KG }, { id: "mgkg", label: "Dose (mg/kg)" }, { id: "conc", label: "Concentration (mg/mL), optional" }, { id: "freq", label: "Doses per day, optional" }],
    run: ({ wt, mgkg, conc, freq }) => {
      if (!ok(wt, mgkg)) return null;
      const mg = wt * mgkg;
      const out: Res[] = [{ k: "Dose", v: `${r(mg, 1)} mg` }];
      if (ok(conc) && conc > 0) out.push({ k: "Volume", v: `${r(mg / conc, 2)} mL` });
      if (ok(freq) && freq > 0) out.push({ k: "Per day", v: `${r(mg * freq, 0)} mg/day` });
      return out;
    },
  },
  {
    id: "fluids", group: "General", name: "Maintenance fluids (4-2-1)",
    fields: [{ id: "wt", label: "Weight", units: KG }],
    run: ({ wt }) => {
      if (!ok(wt) || wt <= 0) return null;
      const h = wt <= 10 ? 4 * wt : wt <= 20 ? 40 + 2 * (wt - 10) : 60 + (wt - 20);
      return [{ k: "Rate", v: `${r(h, 0)} mL/h` }, { k: "Per day (Holliday-Segar)", v: `${r(h * 24, 0)} mL/day` }];
    },
  },
  {
    id: "pack", group: "General", name: "Pack-years",
    fields: [{ id: "cpd", label: "Cigarettes per day" }, { id: "yrs", label: "Years smoked" }],
    run: ({ cpd, yrs }) => (ok(cpd, yrs) ? [{ k: "Pack-years", v: r((cpd / 20) * yrs, 1) }] : null),
  },
  {
    id: "edd", group: "General", name: "Due date (Naegele)",
    fields: [{ id: "lmp", label: "First day of last period", kind: "date", full: true }, { id: "cyc", label: "Cycle length (days)", def: "28" }],
    run: ({ lmp, cyc }) => {
      if (!ok(lmp)) return null;
      const day = 86_400_000;
      const edd = lmp + (280 + ((ok(cyc) ? cyc : 28) - 28)) * day;
      const ga = Math.floor((Date.now() - lmp) / day);
      return [
        { k: "Estimated due date", v: new Date(edd).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" }) },
        { k: "Gestational age today", v: ga >= 0 ? `${Math.floor(ga / 7)}w ${ga % 7}d` : "—", note: ga < 0 || ga > 300 ? undefined : ga < 98 ? "1st trimester" : ga < 196 ? "2nd trimester" : "3rd trimester" },
      ];
    },
  },
  {
    id: "map", group: "Cardio", name: "MAP & pulse pressure",
    fields: [{ id: "sbp", label: "Systolic (mmHg)" }, { id: "dbp", label: "Diastolic (mmHg)" }],
    run: ({ sbp, dbp }) => ok(sbp, dbp) ? [
      { k: "Mean arterial pressure", v: `${r((sbp + 2 * dbp) / 3, 0)} mmHg`, note: (sbp + 2 * dbp) / 3 < 65 ? "below 65: poor perfusion" : undefined },
      { k: "Pulse pressure", v: `${r(sbp - dbp, 0)} mmHg` },
    ] : null,
  },
  {
    id: "qtc", group: "Cardio", name: "Corrected QT (QTc)",
    fields: [{ id: "qt", label: "QT (ms)" }, { id: "hr", label: "Heart rate (bpm)" }, SEX],
    run: ({ qt, hr, sex }) => {
      if (!ok(qt, hr) || hr <= 0) return null;
      const rr = 60 / hr;
      const b = qt / Math.sqrt(rr);
      const lim = sex ? 460 : 450;
      return [
        { k: "Bazett", v: `${r(b, 0)} ms`, note: b > 500 ? "> 500: high risk" : b > lim ? "prolonged" : "normal" },
        { k: "Fridericia", v: `${r(qt / Math.cbrt(rr), 0)} ms`, note: "better at high/low HR" },
        { k: "Framingham", v: `${r(qt + 154 * (1 - rr), 0)} ms` },
      ];
    },
  },
  {
    id: "chads", group: "Cardio", name: "CHA₂DS₂-VASc",
    fields: [
      { id: "age", label: "Age", kind: "select", options: [["Under 65", 0], ["65–74", 1], ["75 or over", 2]], full: true },
      { id: "f", label: "Female", kind: "check" },
      { id: "chf", label: "Heart failure", kind: "check" },
      { id: "htn", label: "Hypertension", kind: "check" },
      { id: "dm", label: "Diabetes", kind: "check" },
      { id: "st", label: "Stroke / TIA / thromboembolism", kind: "check", pts: 2 },
      { id: "vasc", label: "Vascular disease (MI, PAD, plaque)", kind: "check" },
    ],
    run: (v) => {
      const s = (v.age || 0) + sum(v, ["f", "chf", "htn", "dm", "vasc"]) + 2 * (v.st || 0);
      const male = s - (v.f || 0);
      return [{ k: "Score", v: String(s), note: male >= 2 ? "anticoagulation recommended" : male === 1 ? "consider anticoagulation" : "low risk: no therapy" }];
    },
    ref: "Female sex alone (score 1) is not counted as a risk factor for treatment.",
  },
  {
    id: "ag", group: "Renal & acid-base", name: "Anion gap & delta ratio",
    fields: [{ id: "na", label: "Na (mEq/L)" }, { id: "cl", label: "Cl (mEq/L)" }, { id: "hco3", label: "HCO₃ (mEq/L)" }, { id: "alb", label: "Albumin, optional", units: ALB }],
    run: ({ na, cl, hco3, alb }) => {
      if (!ok(na, cl, hco3)) return null;
      const ag = na - cl - hco3;
      const cag = ok(alb) ? ag + 2.5 * (4 - alb) : ag;
      const out: Res[] = [{ k: "Anion gap", v: `${r(ag)} mEq/L`, note: ag > 12 ? "high" : ag < 3 ? "low" : "normal (≈ 3–12)" }];
      if (ok(alb)) out.push({ k: "Albumin-corrected AG", v: `${r(cag)} mEq/L`, note: cag > 12 ? "high" : "normal" });
      if (cag > 12 && hco3 < 24) {
        const dr = (cag - 12) / (24 - hco3);
        out.push({ k: "Delta ratio", v: r(dr, 2), note: dr < 0.4 ? "pure NAGMA" : dr < 1 ? "HAGMA + NAGMA" : dr <= 2 ? "pure HAGMA" : "HAGMA + metabolic alkalosis" });
      }
      return out;
    },
  },
  {
    id: "winter", group: "Renal & acid-base", name: "Winter's formula",
    fields: [{ id: "hco3", label: "HCO₃ (mEq/L)" }, { id: "pco2", label: "Measured pCO₂, optional" }],
    run: ({ hco3, pco2 }) => {
      if (!ok(hco3)) return null;
      const e = 1.5 * hco3 + 8;
      const out: Res[] = [{ k: "Expected pCO₂", v: `${r(e - 2, 0)}–${r(e + 2, 0)} mmHg` }];
      if (ok(pco2)) out.push({ k: "Compensation", v: pco2 > e + 2 ? "Inadequate" : pco2 < e - 2 ? "Over" : "Appropriate", note: pco2 > e + 2 ? "+ respiratory acidosis" : pco2 < e - 2 ? "+ respiratory alkalosis" : "pure metabolic acidosis" });
      return out;
    },
  },
  {
    id: "kidney", group: "Renal & acid-base", name: "eGFR & creatinine clearance",
    fields: [{ id: "cr", label: "Creatinine", units: CR }, { id: "age", label: "Age (years)" }, SEX, { id: "wt", label: "Weight (for CrCl)", units: KG }],
    run: ({ cr, age, sex, wt }) => {
      if (!ok(cr, age) || cr <= 0) return null;
      const k = sex ? 0.7 : 0.9, a = sex ? -0.241 : -0.302;
      const egfr = 142 * Math.min(cr / k, 1) ** a * Math.max(cr / k, 1) ** -1.2 * 0.9938 ** age * (sex ? 1.012 : 1);
      const stage = egfr >= 90 ? "G1" : egfr >= 60 ? "G2" : egfr >= 45 ? "G3a" : egfr >= 30 ? "G3b" : egfr >= 15 ? "G4" : "G5";
      const out: Res[] = [{ k: "eGFR (CKD-EPI 2021)", v: `${r(egfr, 0)} mL/min/1.73m²`, note: `stage ${stage}` }];
      if (ok(wt)) out.push({ k: "CrCl (Cockcroft-Gault)", v: `${r(((140 - age) * wt * (sex ? 0.85 : 1)) / (72 * cr), 0)} mL/min`, note: "used for drug dosing" });
      return out;
    },
  },
  {
    id: "osm", group: "Renal & acid-base", name: "Serum osmolality & gap",
    fields: [{ id: "na", label: "Na (mEq/L)" }, { id: "glu", label: "Glucose", units: GLU }, { id: "bun", label: "Urea", units: BUN }, { id: "etoh", label: "Ethanol mg/dL, optional" }, { id: "meas", label: "Measured osm, optional", full: true }],
    run: ({ na, glu, bun, etoh, meas }) => {
      if (!ok(na, glu, bun)) return null;
      const c = 2 * na + glu / 18 + bun / 2.8 + (ok(etoh) ? etoh / 3.7 : 0);
      const out: Res[] = [{ k: "Calculated osmolality", v: `${r(c, 0)} mOsm/kg`, note: "normal ≈ 275–295" }];
      if (ok(meas)) out.push({ k: "Osmolal gap", v: `${r(meas - c, 0)}`, note: meas - c > 10 ? "raised: think toxic alcohols" : "normal (< 10)" });
      return out;
    },
  },
  {
    id: "fwd", group: "Electrolytes", name: "Free water deficit",
    fields: [{ id: "na", label: "Na (mEq/L)" }, { id: "wt", label: "Weight", units: KG }, SEX, { id: "old", label: "Age", kind: "select", options: [["Under 65", 0], ["65 or over", 1]] }],
    run: ({ na, wt, sex, old }) => {
      if (!ok(na, wt) || na <= 140) return na <= 140 ? [{ k: "Free water deficit", v: "None", note: "Na not above 140" }] : null;
      const tbw = (sex ? 0.5 : 0.6) - (old ? 0.05 : 0);
      return [{ k: "Free water deficit", v: `${r(tbw * wt * (na / 140 - 1), 1)} L`, note: `TBW ${tbw} × weight; lower Na ≤ 10 mEq/L per 24 h` }];
    },
  },
  {
    id: "cana", group: "Electrolytes", name: "Corrected calcium",
    fields: [{ id: "ca", label: "Calcium", units: CA }, { id: "alb", label: "Albumin", units: ALB }],
    run: ({ ca, alb }) => ok(ca, alb) ? [{ k: "Corrected Ca", v: `${r(ca + 0.8 * (4 - alb), 2)} mg/dL`, note: `${r((ca + 0.8 * (4 - alb)) / 4.008, 2)} mmol/L` }] : null,
  },
  {
    id: "nag", group: "Electrolytes", name: "Corrected sodium (hyperglycemia)",
    fields: [{ id: "na", label: "Na (mEq/L)" }, { id: "glu", label: "Glucose", units: GLU }],
    run: ({ na, glu }) => ok(na, glu) ? [
      { k: "Katz (1.6)", v: `${r(na + 0.016 * (glu - 100), 1)} mEq/L` },
      { k: "Hillier (2.4)", v: `${r(na + 0.024 * (glu - 100), 1)} mEq/L`, note: "better above 400 mg/dL" },
    ] : null,
  },
  {
    id: "aa", group: "Respiratory", name: "A-a gradient & P/F ratio",
    fields: [{ id: "fio2", label: "FiO₂ (%)", def: "21" }, { id: "pao2", label: "PaO₂ (mmHg)" }, { id: "paco2", label: "PaCO₂ (mmHg)" }, { id: "age", label: "Age (years)" }, { id: "patm", label: "Air pressure (mmHg)", def: "760", full: true }],
    run: ({ fio2, pao2, paco2, age, patm }) => {
      if (!ok(fio2, pao2, paco2)) return null;
      const PA = (fio2 / 100) * ((ok(patm) ? patm : 760) - 47) - paco2 / 0.8;
      const g = PA - pao2;
      const exp = ok(age) ? age / 4 + 4 : NaN;
      const pf = pao2 / (fio2 / 100);
      return [
        { k: "A-a gradient", v: `${r(g, 0)} mmHg`, note: ok(exp) ? (g > exp ? `raised (expected < ${r(exp, 0)})` : `normal (< ${r(exp, 0)})`) : undefined },
        { k: "Alveolar O₂ (PAO₂)", v: `${r(PA, 0)} mmHg` },
        { k: "P/F ratio", v: r(pf, 0), note: pf <= 100 ? "severe ARDS range" : pf <= 200 ? "moderate ARDS range" : pf <= 300 ? "mild ARDS range" : "normal" },
      ];
    },
  },
  {
    id: "curb", group: "Respiratory", name: "CURB-65",
    fields: [
      { id: "c", label: "Confusion (new)", kind: "check" },
      { id: "u", label: "Urea > 7 mmol/L (BUN > 19 mg/dL)", kind: "check" },
      { id: "rr", label: "Resp. rate ≥ 30", kind: "check" },
      { id: "b", label: "SBP < 90 or DBP ≤ 60", kind: "check" },
      { id: "a", label: "Age ≥ 65", kind: "check" },
    ],
    run: (v) => {
      const s = sum(v, ["c", "u", "rr", "b", "a"]);
      return [{ k: "Score", v: String(s), note: s <= 1 ? "low risk: consider outpatient" : s === 2 ? "moderate: consider admission" : "severe: admit, consider ICU" }];
    },
  },
  {
    id: "gcs", group: "Neuro", name: "Glasgow Coma Scale",
    fields: [
      { id: "e", label: "Eyes", kind: "select", full: true, options: [["4 · Open spontaneously", 4], ["3 · To voice", 3], ["2 · To pain", 2], ["1 · None", 1]] },
      { id: "v", label: "Verbal", kind: "select", full: true, options: [["5 · Oriented", 5], ["4 · Confused", 4], ["3 · Inappropriate words", 3], ["2 · Sounds", 2], ["1 · None", 1]] },
      { id: "m", label: "Motor", kind: "select", full: true, options: [["6 · Obeys commands", 6], ["5 · Localizes pain", 5], ["4 · Withdraws", 4], ["3 · Abnormal flexion", 3], ["2 · Extension", 2], ["1 · None", 1]] },
    ],
    run: ({ e, v, m }) => {
      const s = e + v + m;
      return [{ k: "GCS", v: `${s} (E${e} V${v} M${m})`, note: s <= 8 ? "severe: protect the airway" : s <= 12 ? "moderate" : "mild" }];
    },
  },
];

const GROUPS = [...new Set(CALCS.map((c) => c.group))];

function initialValues(c: Calc): Record<string, string> {
  const o: Record<string, string> = {};
  for (const f of c.fields) {
    if (f.kind === "select") o[f.id] = String(f.options[0][1]);
    else if (f.kind === "check") o[f.id] = "0";
    else if (f.kind !== "date" && f.def) o[f.id] = f.def;
  }
  return o;
}

export function Calc() {
  const [id, setId] = useState(() => {
    try {
      return localStorage.getItem("kiwi.tools.calc") ?? "body";
    } catch {
      return "body";
    }
  });
  const calc = CALCS.find((c) => c.id === id) ?? CALCS[0];
  const [vals, setVals] = useState<Record<string, Record<string, string>>>({});
  const [units, setUnits] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem("kiwi.tools.units") ?? "{}");
    } catch {
      return {};
    }
  });
  const v = vals[calc.id] ?? initialValues(calc);
  const set = (k: string, x: string) => setVals((all) => ({ ...all, [calc.id]: { ...v, [k]: x } }));
  const pick = (c: string) => {
    setId(c);
    try {
      localStorage.setItem("kiwi.tools.calc", c);
    } catch {}
  };
  const setUnit = (key: string, i: number) => {
    const next = { ...units, [key]: i };
    setUnits(next);
    try {
      localStorage.setItem("kiwi.tools.units", JSON.stringify(next));
    } catch {}
  };

  // Canonical numbers.
  const nums: V = {};
  for (const f of calc.fields) {
    const raw = v[f.id] ?? "";
    if (f.kind === "date") nums[f.id] = raw ? new Date(raw + "T00:00").getTime() : NaN;
    else if (f.kind === "select" || f.kind === "check") nums[f.id] = Number(raw);
    else {
      const n = raw.trim() === "" ? NaN : Number(raw.replace(",", "."));
      const u = f.units ? f.units[units[`${calc.id}.${f.id}`] ?? 0]?.[1] ?? 1 : 1;
      nums[f.id] = n * u;
    }
  }
  const res = calc.run(nums);

  return (
    <>
      <select style={{ width: "100%", fontWeight: 600 }} value={calc.id} onChange={(e) => pick(e.target.value)}>
        {GROUPS.map((g) => (
          <optgroup key={g} label={g}>
            {CALCS.filter((c) => c.group === g).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
        ))}
      </select>
      <div className="sp" />
      <div className="form" key={calc.id}>
        {calc.fields.map((f) => {
          if (f.kind === "check") {
            return (
              <label key={f.id} className="chk full">
                <input type="checkbox" checked={v[f.id] === "1"} onChange={(e) => set(f.id, e.target.checked ? "1" : "0")} />
                {f.label}{f.pts ? <span className="muted"> (+{f.pts})</span> : null}
              </label>
            );
          }
          if (f.kind === "select") {
            return (
              <label key={f.id} className={f.full ? "full" : ""}>
                {f.label}
                <select value={v[f.id]} onChange={(e) => set(f.id, e.target.value)}>
                  {f.options.map(([l, x]) => <option key={x} value={x}>{l}</option>)}
                </select>
              </label>
            );
          }
          if (f.kind === "date") {
            return (
              <label key={f.id} className={f.full ? "full" : ""}>
                {f.label}
                <input type="date" value={v[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value)} />
              </label>
            );
          }
          const uk = `${calc.id}.${f.id}`;
          return (
            <label key={f.id} className={f.full ? "full" : ""}>
              {f.label}
              <div className="with-unit">
                <input inputMode="decimal" className="num" value={v[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value)} />
                {f.units && (
                  <select value={units[uk] ?? 0} onChange={(e) => setUnit(uk, +e.target.value)}>
                    {f.units.map(([n], i) => <option key={n} value={i}>{n}</option>)}
                  </select>
                )}
              </div>
            </label>
          );
        })}
      </div>
      <div className="result">
        {res ? res.map((x) => (
          <div className="res" key={x.k}>
            <span>{x.k}</span>
            <div><b className="num">{x.v}</b>{x.note && <em>{x.note}</em>}</div>
          </div>
        )) : <div className="box muted small" style={{ textAlign: "center" }}>Fill in the fields to see the result.</div>}
      </div>
      {calc.ref && <p className="ref">{calc.ref}</p>}
      <p className="ref">For study and quick checks. Always verify clinically and with local protocols.</p>
      <button className="btn ghost small" onClick={() => setVals((all) => ({ ...all, [calc.id]: initialValues(calc) }))}>Clear</button>
    </>
  );
}
