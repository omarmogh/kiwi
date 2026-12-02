# Kiwi

A tiny pixel parrot that lives on your Windows desktop and studies with you.

- **Talk to him.** Ctrl+click Kiwi and speak; hold Ctrl+click to open the chat. Say "Kiwi" while he talks to interrupt. Speech recognition (Parakeet) and his voice (Supertonic/Kokoro) run on your computer.
- **Your books, cited.** Add PDFs, EPUBs and notes. He answers from them with printed page numbers and can open a book at a topic.
- **Does things.** Timers, reminders, music on Spotify or YouTube, opening and closing apps, weather, web search, and "snip the screen and ask" (Ctrl+Alt+S).
- **Live island.** A little pill beside him shows what's running: timers, the Pomodoro, the stopwatch and the song playing (with album art). Click it for a timer with controls, a focus dial, or a full music card with seek, skip, shuffle and repeat. Ask "what song is this?" and it pops up.
- **Toolbox (Ctrl+Alt+T).** Ten study tools in one window: Pomodoro with stats and streaks, stopwatch with laps, timers, tasks and reminders, spaced-repetition flashcards with bulk import, notes, 20 medical calculators (eGFR, anion gap, A-a gradient, QTc, CHA₂DS₂-VASc...), a lab and unit converter, exam countdowns and ambient sounds made on your PC. Sorted into categories (chips at the top), plus 40 new tools marked **beta** while they're being tested:
  - *Files & data:* batch renamer with undo, metadata scrubber, folder tree export, CSV/JSON/YAML converter, zip peek, file hashes, folder cleanup, watermark for images and PDFs.
  - *Visual & screen:* image resize/convert, palette picker, contrast and colour-blindness check, grid slice/join, icon sets, on-screen angle and ratio lens, SVG optimizer, whiteboard photo cleaner, annotator, HEIC converter, chart data extractor, LaTeX to PNG, function plotter, screenshot stitcher, screen loupe.
  - *Writing:* text diff, speech timer and readability, regex lab, citations (APA, MLA, Vancouver, Harvard, Chicago), offline dictionary, teleprompter, PDF table to TSV.
  - *Everyday:* bill split, subscriptions and savings, 90-day habits, passphrases, dates/cron/epoch, decision wheel.
  - *Desk:* per-app volume and output device, mic check, shortcut cheat sheets, lecture audio clarifier.
- **Phone.** Call Kiwi to your phone on the same Wi-Fi: flashcard reviews that sync back, widgets for tasks and exam countdowns, and the Vault (photos, gallery uploads and PDFs).
- **Desk life.** Naps, reads, dances to new songs, reminds you to drink water and sit up straight.
- **Free and private.** Free tiers of Gemini, Groq and OpenRouter with your own keys (stored in Windows Credential Manager), falling back to an offline model via Ollama.

**Download:** [the latest release](../../releases/latest), or the project page on GitHub Pages.

## Install

1. Run `Kiwi_x.y.z_x64-setup.exe`. Windows SmartScreen may warn because the app is unsigned: **More info → Run anyway**.
2. Open Settings (right-click Kiwi) and press **Download voice models** (about 730 MB, once; it waits for unmetered Wi-Fi).
3. Paste a free Gemini or Groq key, or install [Ollama](https://ollama.com) for fully offline use.

Kiwi checks for updates once a day and tells you when one is ready; install it from Settings → Updates.

## Develop

```powershell
npm install
.\scripts\fetch-models.ps1   # voice models into the app data folder
npm run tauri dev
```

Tauri 2 (Rust) + React/TypeScript + Vite. The site lives in `docs/` (GitHub Pages).

## Release

```powershell
.\scripts\release.ps1 -Version 0.2.0 -Notes "What changed"
```

Builds, signs with the local updater key (`~\.kiwi-release\updater.key`, never committed), uploads the installer and `latest.json`, and pushes.
