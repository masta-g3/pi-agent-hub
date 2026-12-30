# Validation

## Contrast in every installed theme

27 palettes: the 25 installed Pi themes with web colors, and the page's own light and dark. Lowest value of each pair, measured in Chrome from `web/app.css` and each theme's sheet. Rerun after a build: `node agent-work/tickets/web-look-001/contrast.mjs "$PWD"`.

| Pair | Lowest | Theme |
| --- | --- | --- |
| Text on the open row (needs 4.5) | 4.89 | solarized-dark |
| Text on the open board card (4.5) | 4.52 | solarized-dark |
| Text on the chosen answer (4.5) | 5.74 | solarized-dark |
| Tile letters (4.5) | 5.64 | page light |
| Open row edge (3) | 3.83 | solarized-dark |
| Open card outline (3) | 3.54 | solarized-dark |
| Chosen answer outline (3) | 5.34 | catppuccin-frappe |
| Reply box edge (3) | 3.02 | catppuccin-frappe |
| Open row tint against the list | 1.23 | macbook-neo-silver-light |
| Open card tint against other cards | 1.30 | catppuccin-frappe |
