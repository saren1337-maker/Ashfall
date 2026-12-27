# Ashfall

A 3D town-at-the-edge survival game. It runs in a web browser and as an Android app.

This repository is the 3D version (version 9).

## Download

- [Source code zip](https://github.com/saren1337-maker/Ashfall/releases/latest) — in the release files on this page.
- Android APK — in the same release files.
- Web download page — https://ashfall-download-3di3wq-preview.freebuff.site

The APK installs over the earlier 2.5D build like an update, and saves stay.

## Run from source

The game uses JavaScript modules, so a browser cannot open `index.html` directly from disk. Start a small local web server in the source folder, then open it in a browser.

With Python 3:

```
python3 -m http.server 8080
```

Then open http://localhost:8080 in a browser. The game has no build step and needs no install.

## What is in the source

- `index.html` — the page and the game interface.
- `src/` — the game code (world, player, NPCs, monsters, justice, politics, economy, UI, save, and more).
- `vendor/three.module.js` — the Three.js 3D library.

## Play

- Look around and aim with the mouse. Move with the keyboard, or with the on-screen stick on phones.
- In observer mode you can move the camera freely, follow a person, and zoom.
- NPCs who are beaten to 0 HP do not lie still forever. They get up, try to heal, or die.
- Bandits attack about once an in-game week.
