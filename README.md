# Ashfall

A 3D town-at-the-edge survival game. It runs in a web browser and as an Android app.

This repository is the 3D version (version 9).

## Files

- `index.html` — the page and the game interface.
- `src/` — the game code (world, player, NPCs, monsters, justice, politics, economy, UI, save, and more).
- `vendor/three.module.js` — the Three.js 3D library.

## Run from source

The game uses JavaScript modules, so a browser cannot open `index.html` directly from disk. Start a small local web server in the source folder, then open it in a browser.

With Python 3:

```
python3 -m http.server 8080
```

Then open http://localhost:8080 in a browser. The game has no build step and needs no install.

## Download

- Source code: the files in this repository, or the "Source code (zip)" link on the [v9-3d release](https://github.com/saren1337-maker/Ashfall/releases/tag/v9-3d).
- Android APK and the game page: https://ashfall-download-3di3wq-preview.freebuff.site

The APK installs over the earlier 2.5D build like an update, and saves stay.

## Play

- Look around and aim with the mouse. Move with the keyboard, or with the on-screen stick on phones.
- In observer mode you can move the camera freely, follow a person, and zoom.
- NPCs who are beaten to 0 HP do not lie still forever. They get up, try to heal, or die.
- Bandits attack about once an in-game week.
