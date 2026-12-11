#!/usr/bin/env bash
# Builds web/fonts/hub-mono-*.woff2: JetBrains Mono Nerd Font Mono cut down to its own text coverage plus the
# icons in scripts/web-font-chars.txt, without ligatures. Needs uv. Run it only when that list changes, then
# commit the outputs: `npm run build` never runs this.
#
#   FONT_DIR=<dir with the Nerd Fonts 3.5.0 JetBrainsMono files> scripts/build-web-fonts.sh
set -euo pipefail
cd "$(dirname "$0")/.."
FONT_DIR="${FONT_DIR:-$HOME/Library/Fonts}" exec uv run --quiet --with fonttools==4.60.1 --with brotli==1.1.0 python3 - <<'PY'
import hashlib, os, sys
from fontTools import subset
from fontTools.ttLib import TTFont

VERSION = "v1"
# Nerd Fonts 3.5.0, JetBrainsMono, the "Mono" variant: every icon is one cell wide.
SOURCES = {
    "400": ("JetBrainsMonoNerdFontMono-Regular.ttf", "474634cb9b0697a3a10b3da589e896794e1128b0c7c9b49678ec2e03194ce45a"),
    "500": ("JetBrainsMonoNerdFontMono-Medium.ttf", "46cada139aa74b987af467221123db6b91858f23c32b6c728ccfce826d519e74"),
    "700": ("JetBrainsMonoNerdFontMono-Bold.ttf", "065befdc92f7ceb456ea76c76d95af5ef8e4bfd6beffa379bed11c41c4c74c2f"),
    "400i": ("JetBrainsMonoNerdFontMono-Italic.ttf", "79c5d4cb24560c5920fcdf1f2f0eca4d7b549df9e9def70959b57e54b1f0216a"),
}
# JetBrains Mono draws its ligatures through `calt`; without it `->` stays two glyphs everywhere.
DROPPED_FEATURES = {"calt", "liga", "dlig"}

def private_use(code):
    return 0xE000 <= code <= 0xF8FF or code >= 0xF0000

def listed():
    section, out = None, {"icons": set(), "marks": set()}
    for line in open("scripts/web-font-chars.txt", encoding="utf8"):
        line = line.split("#")[0].strip()
        if not line:
            continue
        if line.startswith("["):
            section = line.strip("[]")
            continue
        out[section].update(int(token, 16) for token in line.split())
    return out

def features(font):
    tags = set()
    for table in ("GSUB", "GPOS"):
        if table in font:
            tags.update(record.FeatureTag for record in font[table].table.FeatureList.FeatureRecord)
    return tags

chars = listed()
stray = [hex(code) for code in chars["icons"] if not private_use(code)] + [hex(code) for code in chars["marks"] if private_use(code)]
if stray:
    sys.exit(f"web-font-chars.txt: in the wrong section: {stray}")
os.makedirs("web/fonts", exist_ok=True)
total = 0
for weight, (name, digest) in SOURCES.items():
    path = os.path.join(os.environ["FONT_DIR"], name)
    found = hashlib.sha256(open(path, "rb").read()).hexdigest()
    if found != digest:
        sys.exit(f"{name}: not the Nerd Fonts 3.5.0 file (sha256 {found})")
    source = TTFont(path)
    cmap = source.getBestCmap()
    missing = [hex(code) for code in sorted(chars["icons"] | chars["marks"]) if code not in cmap]
    if missing:
        sys.exit(f"{name}: lacks {missing}")
    options = subset.Options()
    options.flavor = "woff2"
    options.hinting = False
    options.layout_features = sorted(features(source) - DROPPED_FEATURES)
    options.drop_tables += ["PfEd"]
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=[code for code in cmap if not private_use(code)] + sorted(chars["icons"]))
    subsetter.subset(source)
    out = f"web/fonts/hub-mono-{weight}.{VERSION}.woff2"
    subset.save_font(source, out, options)

    built = TTFont(out)
    kept = features(built) & DROPPED_FEATURES
    if kept:
        sys.exit(f"{out}: still has {sorted(kept)}")
    built_cmap, widths = built.getBestCmap(), built["hmtx"]
    cell = widths[built_cmap[ord("M")]][0]
    for code in sorted(chars["icons"] | chars["marks"]):
        if code not in built_cmap:
            sys.exit(f"{out}: lost {hex(code)}")
        if widths[built_cmap[code]][0] != cell:
            sys.exit(f"{out}: {hex(code)} is not one cell wide")
    size = os.path.getsize(out)
    total += size
    print(f"{out}  {size // 1024} KB  {len(built_cmap)} characters")
print(f"total {total // 1024} KB")
if total >= 300 * 1024:
    sys.exit("the four files must stay under 300 KB")
PY
