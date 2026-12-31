#!/usr/bin/env bash
# Draws every README image, light and dark, into assets/. Run after `npm run build`; EXE is a Playwright Chromium binary.
set -euo pipefail
D=$(cd "$(dirname "$0")" && pwd); export ROOT=$(cd "$D/../../.." && pwd) PI_AGENT_HUB_GLYPHS=nerd
: "${EXE:?Set EXE to a Playwright Chromium binary}"; export EXE PLAYWRIGHT_CHROME=$EXE
cd "$ROOT"
for look in latte: mocha:-dark; do
  export README_THEME=$D/catppuccin-${look%%:*}.json; end=${look#*:}; out=$(mktemp -d)
  SHOTS=$out node scripts/web-check.mjs "readme screenshots"
  uv run -q --with pillow "$D/compose.py" "$out/readme-web-desktop.png" "$out/readme-web-phone.png" "assets/pi-agent-hub-web$end.png"
  uv run -q --with pillow "$D/compose.py" "$out/readme-web-drawing.png" "assets/pi-agent-hub-drawing$end.png"
  node "$D/page.mjs" '[[116,34,"panel"]]' "$out/out.html"
  node "$D/snap.mjs" "assets/pi-agent-hub-dashboard$end.png" "$out/out.html"
  W=116 H=32 node "$D/gif.mjs" > "$out/frames.json"
  node "$D/frames-html.mjs" "$out/frames.json" "$out"
  node "$D/snapall.mjs" "$out" 6
  uv run -q --with pillow "$D/encode.py" "$out/frames.json" "$out" "assets/pi-agent-hub-daily-loop$end.gif"
  rm -r "$out"
done
