# Usage: uv run --with pillow encode-web.py dir out.gif — the web loop: dir/f<i>.png and dir/loop.json as one GIF with round, transparent corners.
import json, os, sys
from collections import Counter
from PIL import Image, ImageDraw
dir, out = sys.argv[1:]
frames = json.load(open(f"{dir}/loop.json"))
imgs = [Image.open(f"{dir}/f{i}.png").convert("RGB") for i in range(len(frames))]
colors = json.load(open(os.environ["README_THEME"]))["vars"]
size, radius, edge = imgs[0].size, 28, 3
mask = Image.new("L", size, 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius, fill=255)
outside = mask.point(lambda value: 255 - value)
for im in imgs: ImageDraw.Draw(im).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius, outline=colors["border"], width=edge)
# One shared palette keeps colors stable between frames; the last index is transparent.
# Median cut drops small signals such as the amber Asks and the green dots, so the page's most used strong colors are kept exactly.
held = [im for im, frame in zip(imgs, frames) if frame["hold"] > 0.1]
used = Counter()
for im in held: used.update(dict((color, count) for count, color in im.getcolors(1 << 24)))
keep = [color for color, _ in used.most_common() if max(color) - min(color) > 60][:40]
sheet = Image.new("RGB", (size[0], size[1] * len(held)))
for i, im in enumerate(held): sheet.paste(im, (0, i * size[1]))
free = 127 - len(keep)
cut = sheet.quantize(colors=free, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).getpalette()[:3 * free]
pal = Image.new("P", (1, 1)); pal.putpalette([v for c in keep for v in c] + cut)
shown = []
for im in imgs:
    flat = im.quantize(palette=pal, dither=Image.Dither.NONE); flat.paste(127, mask=outside); shown.append(flat)
shown[0].save(out, save_all=True, append_images=shown[1:], duration=[int(f["hold"] * 1000) for f in frames], loop=0, transparency=127, disposal=1, optimize=False)
print(len(frames), size, round(sum(f["hold"] for f in frames), 1), "s", os.path.getsize(out) // 1024, "KB")
