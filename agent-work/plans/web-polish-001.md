# Static UI study

**Feature:** web-polish-001 → Static UI study
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** /Users/manager/.local/share/agent-worktrees/web-polish-001-af2fd3be3b5c/hub, branch `web-polish-001`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

## Outcome

One HTML page, `agent-work/decks/web-polish-mockups.html`, that lets the maintainer decide in a few minutes what to build. It shows ranked gaps with their causes, then before/after pictures of the same six scenes, in groups that can be approved one by one. No product code changes in this ticket.

## Confirmed decisions

The epic doc's Decisions apply. In short: the bundled font, theme sync and overall feel stay; layout, spacing, panels, headers, rows and components may change; phone and desktop count equally; no new features.

## Scenes

The same six in every comparison, at 390 × 844 and 1440 × 900, in catppuccin-latte and catppuccin-mocha (or the closest installed dark theme):

1. Crowded Inbox: questions, blockers, ready handoffs, working and resting sessions, long titles.
2. Passive request preview: a ready handoff with recommendation and evidence.
3. Opened question: options with descriptions, a recommended one, a typed answer.
4. Running conversation: prose, code, a table, an open tool list, live activity.
5. Sparse summary: a session with almost nothing to report, summary open.
6. Dialog: New session.

The palette appears only as a crop in group D.

Look at Board, Usage, Help and 820 and 1180 wide for shared defects. Do not mock them up unless a shared rule changes them.

## Method

1. **Capture.** Freeze fixture, clock, scroll, pointer mode and loaded fonts. Confirm which layout rendered at 1440: the summary column depends on the free width, not only the window.
2. **Measure** the before pages in the browser. Compare relations, not counts:

   | Measure | Test |
   |---|---|
   | Alignment | Shared left and right edges of title, readout, text, request block and reply box differ by at most 1px, or the exception is named |
   | Rhythm | Gaps inside a group are smaller than gaps between groups; list inversions |
   | Hierarchy | At thumbnail size, which reading and which action come first; list competing focal points |
   | Density | Whole requests visible, title characters kept, transcript lines visible, fixed chrome height |
   | Controls | Number of button styles side by side; one filled action at most; 44px targets |
   | Themes | Contrast on composited pairs, plus a low-separation theme and greyscale |

3. **Compare** with commercial apps by problem: dense triage list, decision form, conversation with a side panel. One principle and one trade-off per reference, with source and date. Mark marketing images.
4. **Rank** the gaps. Each names its cause, at least two affected scenes, how often it is seen, how much it hinders reading or acting, and confidence. A gap in one scene only is a defect, not a rule.
5. **Design** two directions, on the real page with real data:
   - **Rework, "reading column":** one spine shared by preview, conversation and reply box; quieter rows; grouping by space and type.
   - **Bolder, "operations console":** one continuous header across the window, a clear decision area, an anchored side panel; on the phone one compact header and a grouped action shelf. Structure and size contrast, not more colour or cards.
6. **Group** the changes so each can be approved and built alone:
   A session geometry · B fleet rows and headings · C decision controls · D dialogs, sheets and palette · E independent defects.
   Show each group with only the crops it needs, at both sizes, in latte. The full scenes show everything together.
   Each group offers the maintainer a plain choice: **Keep**, **Rework**, or **Bolder** where it really differs. Say what changes, what stays, and whether the choice mixes with the other groups. Assign a shared change to exactly one group; the continuous header belongs to A, and B must work with or without it.

Seen by the parent on today's build, to confirm or reject: title, readout, text and reply box do not share edges; preview and conversation differ in width and header; one question card mixes filled, outlined and text buttons with key hints; headline, title and tier are all bold; the open row has a plate, a stripe and an underline; the summary floats beside empty space; desktop dialogs show the phone drag handle (`web/app.css` cascade); section headings carry a full-width rule each.

## References

`/tmp/refs/` holds public images from Linear's redesign posts, the Codex app and T3 Chat (`linear-*.png`, `codex-*`, `t3chat-*`). Read "A calmer interface for a product in motion" and "How we redesigned the Linear UI" on linear.app/now: dim the navigation, keep attention for the task, let structure be felt more than seen. More public pictures of the Claude Code and Codex desktop apps are welcome. Do not open, capture or control any app on this Mac, sign in anywhere, or answer a human check. Do not commit reference images; link to them in the page.

## Reuse

- `scripts/web-check.mjs` exports nothing and runs its own browser and loop. Insert study-only checks before the final run loop in a temporary copy whose repo root is a built checkout; never commit that change to the script. Extend `REQUEST_FLEET` there with a blocker and evidence, and reuse `POLICY`. Names: fixtures `REQUEST_FLEET`, `BOARD_FLEET`, `MOCK_LIST`, `shoot()`, `webThemeSheet()`; the "theme screenshots" check is the closest example. Themes: `~/.pi/agent/git/github.com/hasit/pi-community-themes/themes/`.
- `agent-work/tickets/web-parity-007/ab-driver.mjs` for matched screenshots.
- `agent-work/decks/web-quiet-instrument.html` as an example of an approved mockup page.
- The `frontend-design` skill for direction and self-critique.

## Context files

- **Core:** `agent-work/decks/web-polish-mockups.html`, `agent-work/tickets/web-polish-001/` (the driver, mockup CSS and findings needed to build from)
- **Reference:** `web/app.css`, `web/app.js`, `docs/WEB.md`, `docs/STRUCTURE.md` "Web page look", `agent-work/web-ux-research/SYNTHESIS.md` in the main checkout (read only)

## Design direction

Tokens stay the single source of colour, size and space. Mockups use the page's tokens; a new or changed token is listed with its value and reason. Small rearrangements of the page's elements are fine in a mockup-only script. Mark any reversal of a web-quiet decision.

## Implementation Phases

### Phase 1: Evidence

- [ ] Confirm the branch holds web-polish-005 and a current build before any capture
- [ ] Capture the six scenes before, both sizes and both themes
- [ ] Measure them and save the numbers in `findings.md`
- [ ] Compare with references by problem
- [ ] Write the ranked gaps, each with cause, scenes and confidence

### Phase 2: Directions

- [ ] Draw Rework for all six scenes at both sizes
- [ ] Draw Bolder for all six scenes at both sizes
- [ ] Critique every picture yourself and redo the weak ones
- [ ] Measure both directions with the same measures as before

### Phase 3: Decision page

- [ ] Build the page: decision first, then groups with before and after, then evidence
  Self-contained and readable on a phone. Compress images; keep the page under 10 MB; show scenes small and open them full size on demand. Give each group a letter, a one-sentence reason, its cost (S/M/L) and what it reverses, if anything. State a recommendation.
- [ ] Open the page in a browser at both sizes and check every image and link
- [ ] Remove scratch files and list what the build tickets need

## Acceptance Criteria

- [ ] Ranked gaps each name a cause, the scenes affected and a confidence. (Phase 1)
- [ ] The same six scenes show before, Rework and Bolder, at phone and desktop size, in the maintainer's theme and one dark theme. (Phase 2)
- [ ] All pictures come from the real page with identical data; nothing is lost without being named. (Phase 2)
- [ ] Each group can be approved alone, and says what it costs and what it reverses. (Phase 3)
- [ ] In both directions, text and controls pass contrast, targets stay 44px and nothing scrolls sideways. (Phase 2 measurements)
- [ ] No file outside `agent-work/` changes. (`git status`)

## Discovered Work
