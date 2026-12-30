# Usage: uv run --with pillow compose.py desktop.png phone.png out.png — the README web image: both shots side by side at one height.
import sys
from PIL import Image, ImageDraw
desk, phone, out = sys.argv[1:4]
d = Image.open(desk).convert("RGB"); p = Image.open(phone).convert("RGB")
pad, gap, r = 64, 56, 28
ph = d.height; pw = round(p.width * ph / p.height); p = p.resize((pw, ph), Image.LANCZOS)
W = pad*2 + d.width + gap + pw; H = pad*2 + ph
bg = Image.new("RGB", (W, H), (230, 237, 199))
def paste(img, x):
    m = Image.new("L", img.size, 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, img.width-1, img.height-1), r, fill=255)
    ImageDraw.Draw(bg).rounded_rectangle((x-1, pad-1, x+img.width, pad+img.height), r+1, outline=(184, 198, 138))
    bg.paste(img, (x, pad), m)
paste(d, pad); paste(p, pad + d.width + gap)
bg.save(out, optimize=True)
print(bg.size)
