# Kiwiti

A tiny pixel parrot that lives on your Windows desktop and studies with you.

- **Toolbox (Ctrl+Alt+T).** Pomodoro with stats and streaks, stopwatch, timers and reminders, tasks, spaced-repetition flashcards (plus a read-only Anki bridge), notes, medical calculators, a lab and unit converter, exam countdowns, a calendar, ambient sounds made on your PC, the snip Vault, an image Studio and PDF tools (extract, merge, photos to PDF, organize, shrink, unlock). Sorted into categories (chips at the top), plus 40 new tools marked **beta** while they're being tested:
  - *Files & data:* batch renamer with undo, metadata scrubber, folder tree export, CSV/JSON/YAML converter, zip peek, file hashes, folder cleanup, watermark for images and PDFs.
  - *Visual & screen:* image resize/convert, palette picker, contrast and colour-blindness check, grid slice/join, icon sets, on-screen angle and ratio lens, SVG optimizer, whiteboard photo cleaner, annotator, HEIC converter, chart data extractor, LaTeX to PNG, function plotter, screenshot stitcher, screen loupe.
  - *Writing:* text diff, speech timer and readability, regex lab, citations (APA, MLA, Vancouver, Harvard, Chicago), offline dictionary, teleprompter, PDF table to TSV.
  - *Everyday:* bill split, subscriptions and savings, 90-day habits, passphrases, dates/cron/epoch, decision wheel.
  - *Desk:* per-app volume and output device, mic check, shortcut cheat sheets, lecture audio clarifier.
- **Phone companion.** Pair your phone from Settings → Phone (same Wi-Fi, no app). It becomes a desk clock with Kiwiti on his perch, shows the Pomodoro and the song playing with controls, and the 📷 button sends photos (or gallery uploads) straight to the Vault tagged #phone. Flashcard reviews sync back, and widgets show tasks and exam countdowns.
- **Spotlight (Alt+Space).** Apps, files, your textbooks, browser history and a dictionary in one box. Plain lookups, no AI.
- **Kiwiti Reader.** A PDF reader that uses the printed page numbers.
- **Snips (Ctrl+Alt+S).** Copy text from any part of the screen, pin it on top, edit it in Studio or keep it in the Vault. Ghost sticky notes attach to a window or PDF.
- **Live island.** A little pill beside Kiwiti shows timers, the Pomodoro and the song playing; click it for full controls.
- **Night curtain (Ctrl+Alt+N).** A warm tint over glaring pages late at night.
- **Desk life.** Naps, reads, dances to new songs, coffee in the morning, a nightcap at night, reminders to drink water and sit up straight.
- **Free and private.** No account, no keys, no cloud. Everything runs on your computer.

**Download:** [the latest release](../../releases/latest), or the project page on GitHub Pages.

## Install

1. Run `Kiwi_x.y.z_x64-setup.exe`. Windows SmartScreen may warn because the app is unsigned: **More info → Run anyway**.
2. Optional: pair your phone in Settings → Phone (right-click Kiwiti for Settings).

Kiwiti checks for updates once a day and tells you when one is ready; install it from Settings → Updates.

## Develop

```powershell
npm install
.\scripts\fetch-models.ps1   # Pdfium into the app data folder
npm run tauri dev
```

Tauri 2 (Rust) + React/TypeScript + Vite. The site lives in `docs/` (GitHub Pages).

## Release

```powershell
.\scripts\release.ps1 -Version 0.3.0 -Notes "What changed"
```

Leave out `-Version` to bump the last number. Add `-Urgent` for a fix that can't wait: installed copies (checking every 12 hours) open Settings on the update as soon as they see it.

Builds, signs with the local updater key (`~\.kiwi-release\updater.key`, never committed), uploads the installer and `latest.json`, and pushes.
