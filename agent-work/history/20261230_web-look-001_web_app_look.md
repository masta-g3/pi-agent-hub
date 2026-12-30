# web-look-001 · Web app look

[Web guide](../../docs/WEB.md) · [Structure](../../docs/STRUCTURE.md) (Web page look) · [Mockup](../decks/web-look-001-mockup.html) · [Contrast values](../tickets/web-look-001/validation.md)

**Session:** 01a2bf5f-c5e6-7340-824d-656330c4de05
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-look-001-7f1de163a1a2/hub`, branch `web-look-001`; record `/Users/manager/.local/share/agent-worktrees/web-look-001-7f1de163a1a2/worktree.json`
**PR target:** main

## What shipped

- The session title leads every row, card and header; the project is the quieter one.
- The open row has a tint and an accent edge. The open board card has a whole outline and a stronger tint.
- Tool calls between two notes are one block. Times stand at their own side, your messages have a larger gap above, and tables fill the width.
- Answer choices are full-width outlined rows. While a question is open Conversation is outlined, so the answer is the one filled button.
- The reply box has a visible edge.
- Each board step is one column of joined rows, and a request shows up to five lines.
- **Theme…** has two switches, saved for every device: Project colors (on, shown with two or more projects) and Model icons (off).

## Decisions

- A project keeps its color for good, in `project-colors.json`. A new project takes the color that current projects use least.
- Ten colors, five hues away from red, amber and green. Tiles and icons are decoration; the text says the same.
- Text on the open row and card uses its own tones, because the plain ones fall under 4.5:1 there in some themes.
- The picker sends only what was changed in it, so it never undoes a theme chosen on another device.
- Notes keep the reply's size while the agent works. A reading font and showing the agent's thoughts were left out.

## Known limit

- The saved colors can pass 200 projects when more than 200 show at once.

## Verification

All 9 acceptance criteria passed. With `main` at `c099c75` merged in: 2,964 Node tests, every browser check, typecheck and package check. Contrast was measured in 27 palettes; phone, tablet and desktop screens were inspected in a dark and a light theme.
