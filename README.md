# Tide Keeper

A mobile-first web game. Guard a tiny lighthouse island from the storm.

**Play:** https://doptster.github.io/tide-keeper/

## How to play
- **Swipe** toward an incoming wave (or tap that side of the screen) to raise a sea wall.
- Raise it **just before impact** for a PERFECT block (double points, double beam charge).
- **Tap** purple storm wisps before they reach the island.
- Fill the beam meter, then **tap the lighthouse** to clear everything on screen.
- Big waves knock your wall down, and the storm speeds up over about 3 minutes.
- **Daily Storm**: everyone gets the same waves each day. Compare scores with friends.
- Desktop: arrow keys or WASD, Space for the beam, Esc to pause.

Installable as an app: open it on your phone, then choose "Add to Home Screen". It works offline after the first load.

## Tech
- Plain JavaScript (ES modules) + HTML Canvas. No build step, no dependencies.
- Sound effects are synthesized with the Web Audio API.
- PWA: `manifest.webmanifest` + `sw.js` (network-first cache).
- Deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main`.

## Run locally
```bash
python3 -m http.server 8000
```
Then open http://localhost:8000. Add `?debug` to expose `window.__game` in the console.

## Project layout
```
index.html            page + menus
style.css             UI styles
src/main.js           input, menus, saved scores, sharing
src/game.js           game logic + rendering
src/audio.js          synthesized sound effects
src/rng.js            seeded RNG for the Daily Storm
sw.js                 offline cache
icons/                app icons
```

## Ideas for next steps
- Global leaderboard for the Daily Storm (Supabase or Firebase)
- Unlockable lighthouse skins
- Wrap as an iOS or Android app with Capacitor
