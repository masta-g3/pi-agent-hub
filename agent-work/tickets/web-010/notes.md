# web-010 screenshots vs mockup

Screenshots kept for review: `<width>-<scheme>-<screen>.png`: 390 list and chat, 820 chat, 1440 chat (list beside it), each in light and dark. Made from an in-memory fleet with the built server, no Pi or tmux. Card, question stepper, new-session and keys sheets at every width were compared during execute and not kept.

## Differences from `agent-work/decks/web-refresh-mockups.html`

1. Readout height is 44px, not 40px. The readout is one tap target (it opens the card), and the plan's 44px hit-box guard wins.
2. The fleet meter sits on its own row under the list title, not inline in the band. At 390 the band already holds title, quota, search, new, connection and bell; four tier groups with 44px hit boxes do not fit beside them without shrinking or scrolling.
3. The band's "N requests" count is gone. The mockup's list band has none; the NEEDS YOU fleet group and the tier heading count carry it, and the page title keeps `(N) Hub`.
4. The list keeps the quota chip (not in the mockup) as a keycap.
5. The question card on the list keeps today's vertical option keys and typed-answer field; the mockup shows options as a row of keys. Behavior unchanged.
6. The card keeps today's field set (CONTEXT row, progress words line under the rail), per the plan; the mockup omits them.
7. The dark readout in the 820+ chat runs the full column width. The mockup draws it inside the device frame; same thing.

## Contrast (resolved in the browser, `npm run test:web`)

| pair | light | dark |
|---|---|---|
| `--muted` on `--lcd` | 4.99 | 7.05 |
| `--warning` on `--warning-wash` | 4.89 | 6.58 |
| `--on-accent` on `--accent` | 7.34 | 7.18 |

No token needed a change.
