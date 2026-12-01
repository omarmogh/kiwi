# Kiwi

A tiny pixel parrot that lives on your Windows desktop and studies with you.

- **Toolbox (Ctrl+Alt+T).** Pomodoro with stats and streaks, stopwatch, timers and reminders, tasks, spaced-repetition flashcards (plus a read-only Anki bridge), notes, medical calculators, a lab and unit converter, exam countdowns, a calendar, ambient sounds made on your PC, the snip Vault, an image Studio and PDF tools (extract, merge, photos to PDF, organize, shrink, unlock).
- **Phone companion.** Pair your phone from Settings → Phone (same Wi-Fi, no app). It becomes a desk clock with Kiwi on his perch, shows the Pomodoro and the song playing with controls, and the 📷 button sends photos straight to the Vault tagged #phone.
- **Spotlight (Alt+Space).** Apps, files, your textbooks, browser history and a dictionary in one box. Plain lookups, no AI.
- **Kiwi Reader.** A PDF reader that uses the printed page numbers.
- **Snips (Ctrl+Alt+S).** Copy text from any part of the screen, pin it on top, edit it in Studio or keep it in the Vault. Ghost sticky notes attach to a window or PDF.
- **Live island.** A little pill beside Kiwi shows timers, the Pomodoro and the song playing; click it for full controls.
- **Night curtain (Ctrl+Alt+N).** A warm tint over glaring pages late at night.
- **Desk life.** Naps, reads, dances to new songs, coffee in the morning, a nightcap at night, reminders to drink water and sit up straight.
- **Free and private.** No account, no keys, no cloud. Everything runs on your computer.

**Download:** [the latest release](../../releases/latest), or the project page on GitHub Pages.

## Install

1. Run `Kiwi_x.y.z_x64-setup.exe`. Windows SmartScreen may warn because the app is unsigned: **More info → Run anyway**.
2. Optional: pair your phone in Settings → Phone (right-click Kiwi for Settings).

Kiwi checks for updates once a day and tells you when one is ready; install it from Settings → Updates.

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

Builds, signs with the local updater key (`~\.kiwi-release\updater.key`, never committed), uploads the installer and `latest.json`, and pushes.
