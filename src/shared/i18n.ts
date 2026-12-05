/**
 * Translations. English lives in `src/locales/en.json` and is the source
 * Crowdin reads (see crowdin.yml); translators' files land next to it as
 * `src/locales/<lang>.json` with the same keys. Missing keys fall back to
 * English, so a half-done translation never shows a blank.
 *
 *   t("menu.spotlight")                 -> "Spotlight"
 *   t("menu.backToNormal", { n: 3 })    -> "Back to normal (3 min left)"
 *
 * Moving a string over: add a key to en.json, swap the literal for t().
 */
import en from "../locales/en.json";

type Dict = Record<string, string>;
export type Key = keyof typeof en;

/** Every translation file, bundled (they're small); English is the fallback. */
const files = import.meta.glob<{ default: Dict }>("../locales/*.json", { eager: true });
const LANGS: Record<string, Dict> = {};
for (const [path, mod] of Object.entries(files)) LANGS[path.replace(/^.*\/|\.json$/g, "")] = mod.default;

function pickLang(): string {
  let want = "";
  try {
    want = localStorage.getItem("kiwi.lang") ?? "";
  } catch {}
  for (const l of [want, ...(navigator.languages ?? [navigator.language])].filter(Boolean)) {
    if (LANGS[l]) return l;
    const base = l.split("-")[0];
    if (LANGS[base]) return base;
  }
  return "en";
}

let dict: Dict = LANGS[pickLang()] ?? en;

/** The language in use ("en", "fr", ...). */
export const lang = () => Object.keys(LANGS).find((k) => LANGS[k] === dict) ?? "en";

/** Languages with a translation file, for a picker. */
export const languages = () => Object.keys(LANGS).sort();

/** Switch language (every Kiwiti window shares localStorage; reload to apply). */
export function setLang(l: string) {
  try {
    localStorage.setItem("kiwi.lang", l);
  } catch {}
  dict = LANGS[l] ?? en;
}

/** The text for `key`, with `{name}` placeholders filled from `vars`. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  const s = dict[key] ?? (en as Dict)[key] ?? key;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
