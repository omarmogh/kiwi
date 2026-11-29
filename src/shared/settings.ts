// Mirrors `Settings` in src-tauri/src/lib.rs (camelCase over the wire).
export type Mode = "eco" | "balanced" | "beast" | "auto";

export interface Settings {
  /** Start / end a conversation. */
  summonHotkey: string;
  /** Show / hide Kiwi on the desktop. */
  showHotkey: string;
  /** Transcript bubble while he talks. */
  speechBubble: boolean;
  /** Potters about on the desk when not in a conversation. */
  deskLife: boolean;
  shown: boolean;
  mode: Mode;
  avatarScale: number;
  launchAtStartup: boolean;
  position: [number, number] | null;
  voiceEngine: VoiceEngine;
  /** Speaker id within the engine, index into VOICES[voiceEngine]. */
  voice: number;
  speechRate: number;
  /** Groq Orpheus voice used while online, or "off". */
  onlineVoice: string;
  /** Microphone name; null = Windows default. */
  inputDevice: string | null;
  /** Offline model served by Ollama. */
  brainModel: string;
  onlineProvider: OnlineProvider | "off";
  /** Empty = the provider's default model. */
  onlineModel: string;
  /** Carry on with the next free model when a limit runs out. */
  autoSwitch: boolean;
  /** Open / close the chat window ("" = off). */
  chatHotkey: string;
  /** Snip part of the screen and ask about it ("" = off). */
  snipHotkey: string;
  /** Opens the toolbox (Pomodoro, flashcards, calculators...). */
  toolsHotkey: string;
  /** Opens Spotlight ("" = off). */
  spotlightHotkey: string;
  /** Google suggestions in Spotlight (sends what you type to Google). */
  spotlightWeb: boolean;
  /** The live island next to him. */
  island: boolean;
  /** Serves the phone holder page on this Wi-Fi. */
  phone: boolean;
  /** Chat window model: "auto", a provider id, or "offline". */
  chatModel: string;
  /** A little dance when a new song starts. */
  musicDance: boolean;
  /** Saying "Kiwi" while he talks stops him. */
  wakeInterrupt: boolean;
  /** Key held while clicking him: click = talk, hold = chat. */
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
  /** His voice, online or offline, 0-100. */
  voiceVolume: number;
}

/** Free online providers; mirrors brain::PROVIDERS in src-tauri/src/brain.rs. */
export type OnlineProvider = "gemini" | "groq" | "openrouter";

export const PROVIDERS: { id: OnlineProvider; label: string; model: string; keyUrl: string; privacy: string }[] = [
  {
    id: "gemini",
    label: "Google Gemini (free tier)",
    model: "gemini-flash-latest",
    keyUrl: "https://aistudio.google.com/apikey",
    privacy: "Google's free tier may use what you say to improve its products. Don't say patient details.",
  },
  {
    id: "groq",
    label: "Groq (free tier, fastest)",
    model: "openai/gpt-oss-120b",
    keyUrl: "https://console.groq.com/keys",
    privacy: "Your words are sent to Groq to answer. Don't say patient details.",
  },
  {
    id: "openrouter",
    label: "OpenRouter (free models)",
    model: "openrouter/free",
    keyUrl: "https://openrouter.ai/settings/keys",
    privacy: "Free models on OpenRouter may log prompts for training. Don't say patient details.",
  },
];

export type VoiceEngine = "supertonic" | "kokoro";

export const ENGINES: { id: VoiceEngine; label: string }[] = [
  { id: "supertonic", label: "Supertonic (fast, recommended)" },
  { id: "kokoro", label: "Kokoro (slower, optional download)" },
];

/** Speakers in model order, per engine. Supertonic pitch measured on device. */
export const VOICES: Record<VoiceEngine, string[]> = {
  supertonic: [
    "Female 1 (medium)",
    "Female 2 (bright)",
    "Female 3 (low)",
    "Female 4 (medium-high)",
    "Female 5 (low)",
    "Male 1 (medium)",
    "Male 2 (deep)",
    "Male 3 (low)",
    "Male 4 (medium)",
    "Male 5 (low)",
  ],
  kokoro: [
    "Default (US, female)",
    "Bella (US, female)",
    "Nicole (US, female, soft)",
    "Sarah (US, female)",
    "Sky (US, female)",
    "Adam (US, male)",
    "Michael (US, male)",
    "Emma (UK, female)",
    "Isabella (UK, female)",
    "George (UK, male)",
    "Lewis (UK, male)",
  ],
};

export interface VoiceStatus {
  ready: boolean;
  loading: boolean;
  missing: string[];
  error: string | null;
  modelsDir: string;
}

export const DEFAULT_SETTINGS: Settings = {
  summonHotkey: "Ctrl+Alt+K",
  showHotkey: "Ctrl+Alt+H",
  speechBubble: true,
  deskLife: true,
  shown: true,
  mode: "auto",
  avatarScale: 1,
  launchAtStartup: false,
  position: null,
  voiceEngine: "supertonic",
  voice: 0,
  speechRate: 1,
  onlineVoice: "hannah",
  inputDevice: null,
  brainModel: "medgemma1.5",
  onlineProvider: "off",
  onlineModel: "",
  autoSwitch: true,
  chatHotkey: "Ctrl+Alt+C",
  snipHotkey: "Ctrl+Alt+S",
  toolsHotkey: "Ctrl+Alt+T",
  spotlightHotkey: "Alt+Space",
  spotlightWeb: true,
  island: true,
  phone: false,
  chatModel: "auto",
  musicDance: true,
  wakeInterrupt: true,
  clickModifier: "ctrl",
  waterMinutes: 45,
  postureMinutes: 30,
  breakMinutes: 90,
  alertVolume: 70,
  fxVolume: 35,
  voiceVolume: 100,
};

/** Orpheus voices on Groq (open Apache-2.0 model). */
export const ONLINE_VOICES = ["autumn", "diana", "hannah", "austin", "daniel", "troy"];

export type KiwiState =
  | "idle"
  | "activating"
  | "listening"
  | "thinking"
  | "speaking"
  | "executing"
  | "waiting"
  | "error"
  | "sleeping";

export const STATES: KiwiState[] = [
  "idle",
  "activating",
  "listening",
  "thinking",
  "speaking",
  "executing",
  "waiting",
  "error",
  "sleeping",
];
