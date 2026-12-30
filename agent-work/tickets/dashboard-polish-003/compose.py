# Usage: uv run --with pillow compose.py desktop.png phone.png out.png — the README web image: both shots side by side on a transparent background, so it fits GitHub's light and dark pages.
import json, os, sys
from PIL import Image, ImageDraw
desk, phone, out = sys.argv[1:4]
shots = [Image.open(path).convert("RGBA") for path in (desk, phone)]
gap, radius, edge = 56, 28, 3
border = json.load(open(os.environ["README_THEME"]))["vars"]["border"]
canvas = Image.new("RGBA", (sum(s.width for s in shots) + gap, max(s.height for s in shots)), (0, 0, 0, 0))
x = 0
for shot in shots:
    # Drawn at four times the size and scaled down, for smooth corners.
    big = (shot.width * 4, shot.height * 4)
    mask = Image.new("L", big, 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, big[0] - 1, big[1] - 1), radius * 4, fill=255)
    line = Image.new("L", big, 0); ImageDraw.Draw(line).rounded_rectangle((0, 0, big[0] - 1, big[1] - 1), radius * 4, outline=255, width=edge * 4)
    shot.paste(border, (0, 0), line.resize(shot.size, Image.LANCZOS))
    shot.putalpha(mask.resize(shot.size, Image.LANCZOS))
    canvas.paste(shot, (x, 0)); x += shot.width + gap
canvas.save(out, optimize=True)
print(canvas.size)
