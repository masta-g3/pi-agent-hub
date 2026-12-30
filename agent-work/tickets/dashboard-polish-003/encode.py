# Usage: uv run --with pillow encode.py frames.json frameDir out.gif
import json, os, sys
from PIL import Image
frames = json.load(open(sys.argv[1]))
imgs = [Image.open(f"{sys.argv[2]}/f{i}.png").convert("RGB") for i in range(len(frames))]
# One shared palette keeps colors stable between frames.
sheet = Image.new("RGB", (imgs[0].width, imgs[0].height * len(imgs)))
for i, im in enumerate(imgs): sheet.paste(im, (0, i * im.height))
# Median cut drops small signals such as the red ERROR, so the theme's colors and the window dots are kept exactly.
vars = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "atom-one-light.json")))["vars"].values()
keep = [tuple(int(c[k:k + 2], 16) for k in (1, 3, 5)) for c in [*vars, "#ed6a5e", "#f4bf4f", "#61c554"]]
cut = sheet.quantize(colors=128 - len(keep), method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).getpalette()[:3 * (128 - len(keep))]
pal = Image.new("P", (1, 1))
pal.putpalette([v for c in keep for v in c] + cut)
out = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in imgs]
out[0].save(sys.argv[3], save_all=True, append_images=out[1:], duration=[int(f["hold"] * 1000) for f in frames], loop=0, optimize=True, disposal=1)
