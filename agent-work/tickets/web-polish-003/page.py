# Builds agent-work/decks/web-polish-gaps.html from page.html and the pictures shots.mjs made.
# Usage: python3 page.py <dir with .webp pictures>
import base64, pathlib, re, sys

here = pathlib.Path(__file__).parent
pics = pathlib.Path(sys.argv[1])
src = (here / 'page.html').read_text()

def embed(match):
    data = base64.b64encode((pics / f'{match[1]}.webp').read_bytes()).decode()
    return f'src="data:image/webp;base64,{data}"'

out = re.sub(r'src="pic:([a-z0-9-]+)"', embed, src)
(here / '../../decks/web-polish-gaps.html').resolve().write_text(out)
print(len(out))
