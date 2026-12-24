# Overview context (web-polish-014)

Flow-study groups G and H, approved by the maintainer on 2026-12-23. Branch `web-polish-014`, merged into `web-polish-integration`. Evidence: `agent-work/tickets/web-polish-002/findings.md`, `agent-work/tickets/web-polish-011/findings.md`, groups G and H in `agent-work/decks/web-polish-flows.html`.

## Shipped

- **Your last prompt (web preview).** The bridge's live `state` reply carries `lastPrompt`: your latest user message on the active branch, as `promptHeadline()` in `src/core/prompt.ts` words it. That is a skill as typed (`/review focus on tests`), else the typed words, else `@file` names, cut to 160 characters.
  - Malformed expansion markup, or a skill body that holds `</skill>`, gives no line, so no skill or file body can show.
  - A subagent's read-only bridge sends none. It is never written to the heartbeat, the registry or browser storage.
  - The preview shows **You** and the prompt under the goal, two lines at most, after any request. It is hidden when it repeats the goal, subtitle, DOING, headline or request text on the page, ignoring spacing, letter case and closing punctuation.
- **One prompt parser.** `splitPrompt()`, `promptLabel()` and `promptHeadline()` moved from `web/chat.js` to `src/core/prompt.ts`, which the server serves compiled at `/prompt.js`.
- **Recent calls, web.**
  - `card.log` carries every published finished call (at most six). The summary shows three under **Recent** with live ages, and **Older calls** folds the rest. The Log fold is gone.
  - Under a request, and for an orchestrator, the preview moves Now and Recent to Details.
  - Between calls, the row and the conversation header say **Last** (`work.last`), never as live.
- **Recent calls, terminal.**
  - `RECENT` (0 to 3 rows) comes under `NOW`. At rest it follows SAID, and on the two- or three-column card it sits in the SAID column.
  - It takes only spare rows: never a row from SAID or a reply or answer panel. The docked strip below 100 columns usually has none unless Details is open.
  - Details `LOG` lists exactly the calls RECENT leaves out. Pins and the board keep their full LOG.
- Docs: `docs/WEB.md` (preview, summary, row and activity line), `docs/STRUCTURE.md` (card anatomy, bridge and preview detail), and two sentences in `AGENTS.md`.

## Decisions

- **Shared parser.** The prompt parser is one shared module, served like `/transcript.js`, rather than a copy in the extension.
- **Overview only.** The prompt is web-preview only; the terminal card has no evidence that it needs one.
- **Accepted name leak.** A file body that contains `</file>` followed by `<file name="x">` can add a fake `@x` name when nothing was typed. Only a name shows, never body text. No action (maintainer).

## Verification

- `npm test`: 2,319 pass, 0 fail.
- Full web checks: 345 of 345 before the 013 merge. After the merge, the 89 checks for the preview, summary, readout, Helpers, F1, overview and activity line all pass.
- 011 measurement (five runs, shipped build, `agent-work/tickets/web-polish-011/measure.mjs`):
  - Web overview names 42 of 80 calls (13 before). With Older calls open it names 58. The terminal card with Details closed names 49 (14 before).
  - Heartbeat writes (59), web requests (44) and bridge reads (78) are the same as in 011. Per-call first-seen times match 011's Recent design.
- Simulator replay of goals 7, 8, 9, 11, 12 and 24 (820, latte): the steered text becomes the prompt; a queued reply is not shown until Pi records it; Recent stays after a turn; Helpers stay reachable.
- Critics: code-critic twice, with all findings fixed; docs-critic once, with one tightening applied.
