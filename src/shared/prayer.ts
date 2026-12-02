// Prayer times, worked out on the laptop from the sun's position: no network,
// no API. The maths is the standard one (as in PrayTimes.org): the sun's
// declination and the equation of time for the day, then the hour angle at
// which the sun reaches each method's depression angle.

export type PrayerName = "Fajr" | "Sunrise" | "Dhuhr" | "Asr" | "Maghrib" | "Isha";

/** Fajr angle, Isha angle (or minutes after Maghrib), and Maghrib angle if it isn't sunset. */
type Method = { name: string; fajr: number; isha: number | { min: number }; maghrib?: number };

export const METHODS = {
  mwl: { name: "Muslim World League", fajr: 18, isha: 17 },
  makkah: { name: "Umm al-Qura, Makkah", fajr: 18.5, isha: { min: 90 } },
  egypt: { name: "Egyptian General Authority", fajr: 19.5, isha: 17.5 },
  karachi: { name: "University of Islamic Sciences, Karachi", fajr: 18, isha: 18 },
  isna: { name: "ISNA (North America)", fajr: 15, isha: 15 },
  kuwait: { name: "Kuwait (Ministry of Awqaf)", fajr: 18, isha: 17.5 },
  qatar: { name: "Qatar (Ministry of Awqaf)", fajr: 18, isha: { min: 90 } },
  dubai: { name: "UAE (Awqaf)", fajr: 18.2, isha: 18.2 },
  gulf: { name: "Gulf region", fajr: 19.5, isha: { min: 90 } },
  jordan: { name: "Jordan (Ministry of Awqaf)", fajr: 18, isha: 18 },
  turkey: { name: "Turkey (Diyanet)", fajr: 18, isha: 17 },
  morocco: { name: "Morocco (Ministry of Habous)", fajr: 19, isha: 17 },
  algeria: { name: "Algeria (Ministry of Religious Affairs)", fajr: 18, isha: 17 },
  tunisia: { name: "Tunisia (Ministry of Religious Affairs)", fajr: 18, isha: 18 },
  singapore: { name: "Singapore, Malaysia, Indonesia", fajr: 20, isha: 18 },
  tehran: { name: "Tehran (Institute of Geophysics)", fajr: 17.7, isha: 14, maghrib: 4.5 },
  france: { name: "France (UOIF)", fajr: 12, isha: 12 },
  russia: { name: "Russia (Spiritual Administration)", fajr: 16, isha: 15 },
} satisfies Record<string, Method>;
export type MethodId = keyof typeof METHODS;
export const isMethod = (m: string): m is MethodId => m in METHODS;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const fix = (a: number, b: number) => ((a % b) + b) % b;

/** Julian day at 0h UT of a calendar date. */
function julian(y: number, m: number, d: number) {
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + b - 1524.5;
}

/** The sun's declination (degrees) and the equation of time (hours). */
function sun(jd: number) {
  const D = jd - 2451545.0;
  const g = fix(357.529 + 0.98560028 * D, 360);
  const q = fix(280.459 + 0.98564736 * D, 360);
  const L = fix(q + 1.915 * Math.sin(rad(g)) + 0.02 * Math.sin(rad(2 * g)), 360);
  const e = 23.439 - 0.00000036 * D;
  const ra = fix(deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15, 24);
  return { decl: deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L)))), eqt: q / 15 - ra };
}

export type DayTimes = Record<PrayerName, Date>;

/**
 * The day's times at a place, in the laptop's own time zone (the city is
 * assumed to be where the laptop is). `hanafi` doubles the Asr shadow.
 */
export function prayerTimes(day: Date, lat: number, lon: number, method: MethodId, hanafi = false): DayTimes {
  const m: Method = METHODS[method];
  const jd = julian(day.getFullYear(), day.getMonth() + 1, day.getDate()) - lon / (15 * 24);
  const noon = (t: number) => fix(12 - sun(jd + t).eqt, 24);
  /** When the sun is `angle` degrees below the horizon, before (ccw) or after noon. */
  const at = (angle: number, guess: number, ccw = false) => {
    const t = guess / 24;
    const { decl } = sun(jd + t);
    const cos = (-Math.sin(rad(angle)) - Math.sin(rad(decl)) * Math.sin(rad(lat))) / (Math.cos(rad(decl)) * Math.cos(rad(lat)));
    const h = deg(Math.acos(Math.max(-1, Math.min(1, cos)))) / 15;
    const ok = cos >= -1 && cos <= 1;
    return { t: noon(t) + (ccw ? -h : h), ok };
  };
  const asrAngle = (guess: number) => {
    const { decl } = sun(jd + guess / 24);
    return -deg(Math.atan(1 / ((hanafi ? 2 : 1) + Math.tan(rad(Math.abs(lat - decl))))));
  };

  const sunrise = at(0.833, 6, true).t;
  const sunset = at(0.833, 18).t;
  const night = 24 - sunset + sunrise;
  // Far north in summer the sun never gets low enough: a share of the night instead.
  const capped = (x: { t: number; ok: boolean }, angle: number, before: boolean) => {
    const most = (angle / 60) * night;
    const gap = before ? sunrise - x.t : x.t - sunset;
    if (x.ok && gap <= most) return x.t;
    return before ? sunrise - most : sunset + most;
  };
  const fajr = capped(at(m.fajr, 5, true), m.fajr, true);
  const dhuhr = noon(0.5);
  const asr = at(asrAngle(13), 13).t;
  const maghrib = m.maghrib ? at(m.maghrib, 18).t : sunset;
  const isha = typeof m.isha === "number" ? capped(at(m.isha, 18), m.isha, false) : maghrib + m.isha.min / 60;

  const tz = -day.getTimezoneOffset() / 60;
  const when = (h: number) => {
    const local = h + tz - lon / 15;
    const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    d.setMinutes(Math.round(local * 60));
    return d;
  };
  return { Fajr: when(fajr), Sunrise: when(sunrise), Dhuhr: when(dhuhr), Asr: when(asr), Maghrib: when(maghrib), Isha: when(isha) };
}

export const hhmm = (d: Date) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
