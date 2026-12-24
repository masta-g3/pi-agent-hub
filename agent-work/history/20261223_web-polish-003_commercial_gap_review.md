# Commercial gap review

**Feature:** web-polish-003 → Commercial gap review
**Branch:** `web-polish-003`, target `web-polish-integration`

After the redesign and flow fixes: what still separates the web app from an app people pay for? Proposals only, no product changes.

## Result

`agent-work/decks/web-polish-gaps.html`: eight ranked proposals, each with today's page beside a mock on the real page (phone and desktop), evidence, size, cost, and Approve/Hold/Skip with Copy choices. Nothing is chosen by default.

| Rank | Proposal | Size | Evidence |
|---|---|---|---|
| A | Secondary actions get a quiet outline (reverses the approved flat look) | S | Both blind judges; Primer |
| B | Show a thumbnail of a sent picture | M | All three testers with the picture goal; `textOf()` drops image blocks |
| C | Keep a finished helper's last answer readable (`resultPath`) | M | Stopped helpers always show "Conversation not available"; Claude Code |
| D | Diffs in the theme's `toolDiffAdded`/`toolDiffRemoved` colours | S | Every theme defines them; Hub reads neither |
| E | Open a long last answer at its first line | S | Testers D, G, I (minor) |
| F | Spell out Next request, show shortcut commands, Rename in the summary | S | Both judges; testers I and D |
| G | Show the answer while the agent writes it | L | Claude and ChatGPT; no tester named it |
| H | A starting point for a session with no messages | S | Both judges (empty test session); ChatGPT starters |

Left out: items covered by changes-001, web-038, web-014, web-016 and web-polish-015; the blank screen after Back (test setup).

## Decisions

- Rank by how often users meet a gap and how much it costs trust or time, not by size.
- A proposal needs two testers or judges, a named paid app, or a measured cause.
- B reverses the rule that Hub never sends picture data back to the page. C lets Hub read the helper's result file. F breaks the summary's three-key rule.

## Reproduce

`agent-work/tickets/web-polish-003/shots.mjs` (harness from `web-polish-001/study.mjs`, fixture server, frozen clock) draws each scene in `mocks.mjs`; mocks are temporary DOM edits on the real page. Set `SHOTS` and `PLAYWRIGHT_CHROME`. Convert PNGs to lossless WebP, then `python3 page.py <webp dir>` builds the deck from `page.html`.

## Verification

- Checked offline at 390 and 1440 in light and dark: no broken pictures, requests, script errors or sideways scroll; Copy choices works.
- docs-critic and code-critic (two passes, LGTM); all findings fixed. No product code changed.
