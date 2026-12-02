// Exam backward-planner: turns a topic list and an exam date into a calendar
// of first passes and spaced reviews. Learning is spread over the first half
// of the time left; each topic then comes back at growing gaps (1, 3, 7, 14,
// 30 days), which beats cramming (spacing + retrieval practice, Cepeda et al.
// 2008), and everything gets one last look the day before the exam.

export type PlanItem = { date: string; text: string; kind: "learn" | "review" };

const GAPS = [1, 3, 7, 14, 30, 60];
const DAY = 86_400_000;

const iso = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const at = (s: string) => new Date(s + "T00:00").getTime();

export function plan(topics: string[], exam: string, today = iso(Date.now())): PlanItem[] {
  const start = at(today);
  const end = at(exam);
  const days = Math.round((end - start) / DAY); // days before the exam, today included
  const list = topics.map((t) => t.trim()).filter(Boolean);
  if (days < 1 || !list.length) return [];

  const learnDays = Math.max(1, Math.ceil(days / 2));
  const out: PlanItem[] = [];
  list.forEach((topic, i) => {
    const first = Math.floor((i * learnDays) / list.length);
    out.push({ date: iso(start + first * DAY), text: topic, kind: "learn" });
    const seen = new Set([first]);
    for (const g of GAPS) {
      const d = first + g;
      if (d >= days - 1) break;
      seen.add(d);
      out.push({ date: iso(start + d * DAY), text: topic, kind: "review" });
    }
    if (!seen.has(days - 1)) out.push({ date: iso(start + (days - 1) * DAY), text: topic, kind: "review" });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "learn" ? -1 : 1));
}
