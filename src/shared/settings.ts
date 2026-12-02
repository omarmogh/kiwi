import type { Place } from "./places";
// Mirrors `Settings` in src-tauri/src/lib.rs (camelCase over the wire).
export interface Settings {
  /** Show / hide Kiwi on the desktop. */
  showHotkey: string;
  /** Potters about on the desk. */
  deskLife: boolean;
  shown: boolean;
  avatarScale: number;
  /** He stays wherever he is dropped (otherwise: a bottom corner). */
  spotFree: boolean;
  launchAtStartup: boolean;
  position: [number, number] | null;
  /** Snip part of the screen: copy text, Google Lens, vault, pin ("" = off). */
  snipHotkey: string;
  /** Opens the toolbox (Pomodoro, flashcards, calculators...). */
  toolsHotkey: string;
  /** Opens Spotlight ("" = off). */
  spotlightHotkey: string;
  /** Google suggestions in Spotlight (sends what you type to Google). */
  spotlightWeb: boolean;
  /** The web panel beside Spotlight: Kiwi's light results, or the real Google / Bing page. */
  webEngine: "kiwi" | "google" | "bing";
  /** The live island next to him. */
  island: boolean;
  /** A 2px glowing progress line along the top edge of the screen. */
  progressThread: boolean;
  /** Serves the phone holder page on this Wi-Fi. */
  phone: boolean;
  /** A little dance when a new song starts. */
  musicDance: boolean;
  /** Key held while clicking him: click = Spotlight, hold = toolbox. */
  clickModifier: "ctrl" | "alt" | "shift" | "off";
  /** Minutes between reminders; 0 = off. */
  waterMinutes: number;
  postureMinutes: number;
  /** Minutes of work without a break before a stand-up nudge; 0 = off. */
  breakMinutes: number;
  /** Alarms, timers and reminders, 0-100. */
  alertVolume: number;
  /** Small cosmetic sounds (chirps, flaps), 0-100. */
  fxVolume: number;
  /** Pause music while a lecture or other video plays. */
  lecturePause: boolean;
  /** Stare at you when you drift off during a focus sprint. */
  distractionNudge: boolean;
  /** App names / title words that count as distractions. */
  distractions: string[];
  /** City for the weather chip; empty hides it. */
  weatherCity: string;
  /** The city picked from Kiwi's list (weather, sunset and prayer times use it). */
  place: Place | null;
  /** Prayer-time reminders in his bubble. */
  prayer: boolean;
  /** "auto" (the country's own authority) or a method id. */
  prayerMethod: string;
  /** Hanafi Asr (shadow twice the length). */
  prayerHanafi: boolean;
  /** Toolbox tabs that pop out around Kiwi on a click (at most 5). */
  favourites: string[];
  /** Night light: colour temperature (K), warmth (5-80 %), dimming (0-70 %), schedule, fade (min). */
  nightKelvin: number;
  nightStrength: number;
  nightDim: number;
  nightSchedule: "off" | "sun" | "custom";
  nightFrom: string;
  nightTo: string;
  nightFade: number;
  nightFollow: boolean;
  nightHotkey: string;
  cardHotkey: string;
  theme: "system" | "light" | "dark";
}

export const DEFAULT_SETTINGS: Settings = {
  showHotkey: "Ctrl+Alt+H",
  deskLife: true,
  shown: true,
  avatarScale: 1,
  spotFree: false,
  launchAtStartup: false,
  position: null,
  snipHotkey: "Ctrl+Alt+S",
  toolsHotkey: "Ctrl+Alt+T",
  spotlightHotkey: "Alt+Space",
  spotlightWeb: true,
  webEngine: "kiwi",
  island: true,
  progressThread: false,
  phone: false,
  musicDance: true,
  clickModifier: "ctrl",
  waterMinutes: 45,
  postureMinutes: 30,
  breakMinutes: 90,
  alertVolume: 70,
  fxVolume: 35,
  lecturePause: true,
  distractionNudge: true,
  distractions: ["steam", "discord", "reddit", "youtube shorts", "instagram", "tiktok", "netflix", "x.com", "twitter"],
  weatherCity: "",
  place: null,
  prayer: false,
  prayerMethod: "auto",
  prayerHanafi: false,
  favourites: [],
  nightKelvin: 3000,
  nightStrength: 35,
  nightDim: 0,
  nightSchedule: "off",
  nightFrom: "21:30",
  nightTo: "07:00",
  nightFade: 20,
  nightFollow: false,
  nightHotkey: "Ctrl+Alt+N",
  cardHotkey: "Ctrl+Shift+C",
  theme: "system",
};
