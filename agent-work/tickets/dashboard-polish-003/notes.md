# README images: dashboard screenshot, daily-loop GIF, web image and interactive visual

Each image has a light and a dark version (`-dark`); the README's `<picture>` picks one by the reader's setting. The light one is the default, for pages that ignore the choice. All are drawn from the real code with anonymized sample sessions, in Nerd Font mode, with `catppuccin-latte.json` and `catppuccin-mocha.json` from [pi-community-themes](https://github.com/hasit/pi-community-themes) (MIT, Copyright (c) 2026 Hasit Mistry). `page.mjs` loads JetBrains Mono Nerd Font Mono from `~/Library/Fonts`; without it the icons render as boxes.

Draw them all again after a visible dashboard or web change:

```bash
npm run build
EXE=<path to a Playwright Chromium binary> agent-work/tickets/dashboard-polish-003/render.sh

# Logo: the web app's icon with round corners
magick web/icon-192.png \( -size 192x192 xc:black -fill white -draw "roundrectangle 0,0 191,191 42,42" \) -alpha off -compose CopyOpacity -composite -strip assets/pi-agent-hub-logo.png
```

GitHub shows a README image at most 838px wide, so the shots are narrow to keep their text readable: 116 columns, and 920 and 390 points. The web and dashboard stills have transparent corners and no background.

- `demo.mjs`: sample fleet (from fleet-design-004) and a static frame renderer.
- `page.mjs`: ANSI-to-HTML converter, theme and window chrome; run directly for the screenshot.
- `gif.mjs`: the scripted loop. Step captions and hold times live here. Answering replaces the registry object, as a heartbeat refresh would, so the answered agent moves to ACTIVE.
- `frames-html.mjs`, `snapall.mjs`, `encode.py`: one HTML page and PNG per frame, then a GIF with one shared 128-color palette that keeps the theme colors and per-frame timing.
- `compose.py`: the web image and the interactive visual. Their sample fleet is `README_FLEET` in `scripts/web-check.mjs`, matching `demo.mjs`.
- `atom-one-light.json`: not used for the images; a web check in `scripts/web-check.mjs` reads it.
- `snap.mjs` and `snapall.mjs` load Playwright from the pi-playwright package.
