# Web quiet epic

Goal: the web app reaches the calm, minimal standard of Claude Code and the Codex app while keeping what is specific to Hub. Same capability; one instrument per screen (the readout strip), everything around it quiet.

Approved proposal with mockups: `agent-work/decks/web-quiet-instrument.html` (open it; where a plan and the mockups differ on a visual value, the mockups win; where they differ on behaviour, the plan wins). Evidence: `agent-work/web-ux-research/SYNTHESIS.md` and `01`–`05` there; code maps in `scout-*.md` there; "before" screenshots in `agent-work/web-ux-research/shots/` (main checkout only, untracked).

Maintainer approved on 2026-12-07: the Quiet instrument look, plain words on the web, compact asks in the list, and turn summaries, act-and-advance and phone fixes. The maintainer is away for this run; the parent orchestrator approved each plan from the proposal.

## Acceptance criteria

- No control on the web has the raised keycap skirt except keyboard hints (`kbd`); every screen and dialog has at most one filled button.
- A list row shows its state as a word (Ready, Asks, Blocked, Working, …); amber appears on a request row only on its stripe and state word.
- The web has visible Inbox, Board and Usage tabs and labelled fleet counts.
- A question in the list is a compact ask with an Answer key; its full form shows in the session, and from the split layout in the right pane when nothing is open.
- Questions and blockers sort above ready handoffs in NEEDS YOU on the web and in the terminal.
- A finished turn shows one summary line (time worked, tool count, notes) that unfolds to its notes and tool names in order.
- On a phone: the next-request key is in the bottom dock, a question form shows one question at a time with a docked send, Back closes an open sheet, and a failed read shows a reason and Retry.
- The terminal draws a ready request and a completed step with different glyphs.
- `npm test` and `npm run test:web` pass on the integration branch, including the 44px, contrast and sideways-scroll checks.

## Decisions

Look (ticket 001 owns the tokens; later tickets use them and add no literal values):

- Tokens stay in the `:root` block of `web/app.css`. Colour roles do not change: `--warning` a request, `--error` a fault, `--accent` a control, `--success` live work only.
- Surfaces, dark: `--page #1b1c1f`, `--band #232428`, `--plate #2d2e34`, `--lcd #0f1213`, `--lcd-text #cfe0d2`, `--rule #34353b`. Light: `--page #ececea`, `--band #f7f7f5`, `--plate #ffffff`, `--lcd #dde3da`, `--rule #d3d3cd`. New `--edge` (a control's border, at least 3:1 on the surface it sits on; ticket 001 settled it at dark `#76777f`, light `#878780`, the quietest values that pass. The proposal page's edge colours fail 3:1: use the token, never a colour copied from the mockup) and `--code` (inline code and path tint: `--plate`'s value, never `--lcd`). Light `--success #2f6a1e`, `--warning #7d4f00` so both pass 4.5:1 on `--band` and `--lcd`. Other values stay unless a contrast check fails.
- The readout is the only recessed surface. It keeps state, step, tasks, context and model, and its fitting order.
- Controls are flat: a 1px `--edge` border, transparent or surface fill, no skirt, no press translate (a pressed control darkens). The skirt (`--key-skirt`) stays only on `kbd` hints. One filled (`--accent`) button per screen or dialog: Send in a session, Send answers / Next question in a form, Start session in New session. Destructive actions keep the error tone as text and border.
- Labels are sentence case in `--muted`, weight 500, no tracking, no fixed label column in list rows. Tier and lane headings are sentence case too (`Needs you 6`, `Working`, `Quiet`, `Other active`): the heading word in `--text` weight 600, its count muted; the ACTIVE tier reads `Working` on the web. Summary field labels (Now, Where, Log, Details) are sentence case too and may keep one column.
- Mono type only for code, paths, model ids, meter cells and their numbers, tool lines and `kbd`.
- Type scale: 12, 13, 15, 17, 20 px (plus the 16px input size iOS needs and the prose size); weights 400, 500/600, 700. Remove the other sizes.
- Icons: one inline SVG stroke set (search, new, bell, list toggle, back, close, chevrons), 20px box, 1.6 stroke, `currentColor`. No text glyph stands in for an icon in the band. No new dependency; CSP stays `default-src 'self'` (no inline styles).
- Motion stays as it is. 44px hit boxes stay; a face may be smaller than its hit box.

Words and glyphs (ticket 002):

- Web state words, in the status line's first position, weight 600: request `Ready` / `Asks` / `Blocked` in `--warning`; fault `Error` in `--error`; live tool call `Working` in `--success`; then muted weight-500 words `Stale`, `Doing`, `Next`, `Done`, `Subagent`, `Said`, `Task`. A stepper line keeps the step's name. The value follows on the same line in `--text` (requests wrap to two lines), never in amber. `Recommends:` stays as a muted line under a request.
- The server keeps choosing the lead with `rowLead()`; only the page's wording and drawing change. The terminal keeps `RDY`/`ASK`/`BLK` and its label column (assessed: no gain in a one-font grid; see the proposal's section 6).
- Parent list rows have no state glyph at the left: the state word carries it. One small state dot sits before the age: green (`--success`, the existing pulse) while the session works, `--text` while it is unread (server `unread`), none otherwise; each has an accessible name. The disclosure gutter stays. Micro rows, the readout, board cards and the request card keep glyphs.
- A ready request's glyph is `⚑` wherever a glyph shows (web and terminal); `✓` means only "step complete". (The proposal page shows `◆`; that is already the terminal's gate-done mark, so `⚑` replaces it.) The web fleet meter is replaced by labelled counts (`6 need you · 1 working · 2 quiet`), so `◐`/`◉` no longer mean a tier.
- Title line: title first and widest; then muted group; at the right the step as its label word (`Plan`, `Execute`; a live mode keeps its short in `--accent`, `✓` when complete) and the age. The model tag, `⧉N`, the worktree mark and `⊛` leave the list row and show in the session summary's Where line. `new` and `↳N` stay.
- The list band has text tabs `Inbox`, `Board` (from 760), `Usage`; the quota chip becomes a muted reading (`Codex 91% left`) that still opens Usage.

Requests (ticket 003):

- NEEDS YOU order, both surfaces: questions and blockers first, then ready handoffs; inside each kind the existing order. Ready rows draw a faint stripe (`--warning` at 40%), questions and blockers the full stripe.
- The list never holds a form. A question row shows the ask in two lines, an `Answer` key and `N questions` when more than one. The session screen holds the one form renderer: one question at a time at every width, with progress marks, full option labels and descriptions, previews, the typed answer and notes, then `Next question` / `Send answers` as the screen's filled button.
- Split layout (900 and up) with nothing open: the right pane shows the first request (title, the request, Recommends, and for a question the full form). Showing it stamps nothing; answering or pressing Open does. With no request it shows a one-line digest of the fleet and the `]` key.
- Act and advance: after Mark read, Send answers, or an accepted reply to a session that had a visible request, the page opens the next request as `]` does (this counts as the user opening it). The receipt and Undo stay visible on the new screen. With no next request the page stays where it is.

Session screen (ticket 004):

- Each finished turn starts with one line: `Worked 6m · 41 tools · 8 notes`, closed by default, unfolding to notes and tool lines in time order (tool name and one short argument, never output), capped with `N more ›`. While the agent works, the live line is this header in its running form.
- Tool names reach the page through the conversation read, bounded like the heartbeat's `activity` (name, one short argument, no output). A session whose bridge is older keeps the notes-only line.
- The request card is the turn's footer: head (`Ready for you`, `Asks you`, `Blocked`), Recommends, Evidence as a shortened path with Copy, then `Use as reply` and `Mark read`. It does not repeat text the final message already shows.
- The quick strip above the composer goes: Mark read lives on the request card; configured shortcut chips and `Next: /skill` sit inside the composer's quiet row.
- Below 1440 the summary opens from the readout (as on a phone today); from 1440 it may stay as a rail.

Phone (ticket 005):

- Below 760 the list has a bottom dock: Search, `Next request · N` (warning outline, only while requests exist), New. The session screen's next-request key moves into its dock row. The band keeps title, tabs and bell.
- Below 760 the form's `Next question` / `Send answers` key docks at the bottom with `N of M answered`.
- Opening a sheet or the palette adds a history entry; Back closes it. Every sheet with a grabber closes on a downward drag.
- While the composer has focus on a phone, the readout and any strip hide. A read that fails or exceeds its wait shows the reason and a Retry key. Type tokens are in `rem`.

Terminal (ticket 006): only the ready glyph changes (`requestReady`), in all three glyph tables, with tests and docs.

Out of scope for every ticket: a changed-files or diff view (`changes-001`), offline caching, swipe actions, new dependencies, pins or tmux behaviour, and any change to what the terminal shows beyond the request order (003) and the ready glyph (006).

## Test seams

- `scripts/web-check.mjs`: one browser check per page behaviour, written first and failing first; update existing checks that assert old words (`RDY`, `ASK`, `BLK`), glyphs or structure rather than deleting their intent. Run one check with `npm run build && node scripts/web-check.mjs "<part of its name>"`.
- Screenshots: `SHOTS=<dir> node scripts/web-check.mjs screenshots` over the fixed fleets. Every web ticket looks at its changed screens in both schemes at 390 and 1440 before it reports, and keeps at most 8 images at 1x scale in `agent-work/tickets/<ticket>/shots/` (commit them; they are the review evidence for a maintainer who was away).
- `npm test` for server, bridge, order and terminal changes. Never run `npm test` and `npm run test:web` at the same time in one checkout.
- A worktree needs `npm ci` before its first build.

## Tickets

- `web-quiet-001` Quiet surface. Tokens, flat controls, labels, type scale, icons, contrast. No behaviour change.
- `web-quiet-002` Rows in words. Row anatomy, state words, `⚑`, labelled counts, tabs. Blocked by 001.
- `web-quiet-003` Compact requests. Compact ask, right-pane request, order, act and advance. Blocked by 002.
- `web-quiet-004` Turn summary. Turn line with tool names, request footer, composer row, summary on demand. Blocked by 001.
- `web-quiet-005` Phone flow. Dock, paged questions, sheets and Back, focus chrome, Retry, rem. Blocked by 003 and 004.
- `web-quiet-006` Terminal glyph meanings. Blocked by 002.

Run order: 001; then 002 and 004 together; then 003 and 006 together; then 005. Integration branch `web-quiet-integration` from `main`, one draft PR to `main`. The parent installs the integration branch and restarts `pi-hub web` at the end; it does not merge to `main`.

## AFK limits

The parent may answer from this doc, the proposal and the plans, take reversible implementation choices that keep the acceptance criteria, and log discovered work as tickets. It may not change acceptance criteria, widen scope, add dependencies, or touch data or external systems other than pushing the integration branch, its draft PR, and the approved install.
