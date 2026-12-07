**Feature:** web-parity-011 → Answers and markers
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40 (orchestrator)
**Worktree:** /Users/manager/.local/share/agent-worktrees/web-parity-011-77be73998e29/pi-agent-hub (branch `web-parity-011`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Answers and markers

Epic doc: `agent-work/plans/web-parity-000.md` (second wave). Evidence: `agent-work/parity-audit/card.md` items 1, 5, 11; `fleet.md` items 2, 3, 5, 8.

## Problem

1. **Answer options.** The dashboard strips explicit `(Recommended)`/`[Recommended]` markers and shows an accent `[Recommended]` badge (`displayOption()`), and folds a single trailing catch-all ("Other", "Change something first", "Tell me what to change") into the typed answer (`coLocateCatchAll()`), both in `src/tui/question-dialog.ts:172-184` and contracted in `docs/STRUCTURE.md`. The web prints raw labels and keeps the catch-all next to its own "Type an answer" field (chat form `questionForm()` and list card in `web/app.js`; server projects only `formatQuestionText` in `src/web/server.ts:551-555`).
2. **Row markers.** Dashboard parent title rows carry the worktree marker (`⎇` active, `⇡` awaiting merge, `⚠` check in warning) then `⊛` for an orchestrator (`titleMarkers()`, `src/tui/layout.ts:2858`), `⧉N` for multi-repo (`cardMarkers()`), ` new` outside the NEW heading (`newBadge()`); runner subagents are named `⊛ <ticket>` and micro rows show the child's request glyph. The web carries none of these (`InboxSession`, `InboxListChild` in `src/web/inbox.ts`), although it refuses Delete for worktree sessions. The summary shows only `⎇ <branch>` with no merge/check word.

## Approach

Server:

- Move `formatQuestionText()`, `displayOption()` and `coLocateCatchAll()` into one pure core module (e.g. `src/core/question-text.ts`) used by both `src/tui/question-dialog.ts` and `src/web/server.ts`, so the server stops importing a TUI renderer for them. In the `pending` projection, each option gets `label`/`description` with markers removed and `recommended: true` when marked; each question gets `catchAll: true` when `coLocateCatchAll()` holds. Option indexes and the submitted answer format stay unchanged.
- `InboxSession` adds, bounded: `worktree?: "active" | "merge" | "check"` (from `worktreeMarker()` in `src/core/worktree-lifecycle.ts`, as `render-model.ts:1171` does); `orchestrator?: true` (`orchestration.ticketIds.length`); `repoCount?: number` (only when > 1, `1 + additionalCwds.length`); `unopened?: true`.
- `InboxListChild` adds `ticket?: string` (the `orchestratedTicket()` rule in `src/tui/render-model.ts:1209` — move it or its predicate to a shared place rather than copy it) and `attention?: "question" | "ready" | "blocked"` from `visibleAttention(child)`.
- With child request glyphs visible, `?N child` on the row must not count a request the reader can see: the page subtracts requests of the children it shows (after fold and search) from `hiddenChildRequests`, as the dashboard subtracts visible ones. Test one visible child request beside a capped or nested hidden one.
- `InboxCard` adds `worktree` (same kind) so WHERE reads `⇡ merge <branch>` / `⚠ check <branch>` as the dashboard card does (`worktreeBranchLabel()`), and `repoCount` for `⧉N`.

Page:

- Answer forms (chat `questionForm()` and list card): draw the label, then an accent `Recommended` badge (`.badge` token, not inline style). When `catchAll`, the dashboard keeps the catch-all as a choice and puts "Type something." on the same row (`renderQuestionPanel()`); the web does the same: the last option stays a choice that submits its original index, and the typed field sits on that option's row instead of as a separate line below. Digits keep mapping to options; the typed field keeps `t`.
- Row title: after the title, before the fill: worktree glyph (muted; `⚠` in `--warning`), `⊛` (muted), `⧉N` (muted mono), then accent `new` when `unopened` and the row is not under the NEW tier heading (repo grouping, board, Backlog). Each has an `aria-label`/`title` word. `fitRows()` reserves them before fitting the title, as the dashboard does; they drop only after age.
- Micro row: name is `⊛ <ticket>` when `ticket`; the state glyph shows the child's request glyph (`KIND_GLYPHS`, `--warning`) when `attention`.
- Summary WHERE: `⎇`/`⇡ merge`/`⚠ check` + branch; `⧉N` after the repo.

Mockups:

```text
● Hub Quality Audit ⎇ ⊛ new        ↳2 RV 4m
└ ? ⊛ audit-003  RV  Reviewing changes
```

```text
Which approach?
 ( ) Integration branch, serial   Recommended
 ( ) Directly on main
 [ Tell me what to change — type an answer ]
```

## Context files

- **Core:** `src/web/server.ts` (pending projection), `src/web/inbox.ts`, `src/tui/question-dialog.ts` (export), `src/tui/render-model.ts` (share `orchestratedTicket`), `web/app.js`, `web/app.css`, `docs/STRUCTURE.md`.
- **Reference:** `titleMarkers()`, `worktreeBranchLabel()`, `newBadge()` in `src/tui/layout.ts`; `worktreeMarker()` in `src/core/worktree-lifecycle.ts`; `test/web-inbox.test.ts`, `test/web-server.test.ts`, `scripts/web-check.mjs`.

## Reuse

`displayOption()`, `coLocateCatchAll()`, `worktreeMarker()`, `orchestratedTicket()`, `visibleAttention()`, `KIND_GLYPHS`, existing palette tokens. No new dependency.

## Implementation Phases

### Phase 1: Answers
- [ ] Failing `test/web-server.test.ts`: pending options come without markers with `recommended`; a single trailing catch-all sets `catchAll`; a multi-select or previewed catch-all does not.
- [ ] Failing `scripts/web-check.mjs`: chat form and list card show the badge and no raw "(Recommended)"; with `catchAll` the typed field sits on the catch-all's row; choosing the catch-all submits its original option index, and typing text submits custom text, each checked separately.
- [ ] Implement; `npm test`, `npm run test:web`.

### Phase 2: Markers
- [ ] Failing `test/web-inbox.test.ts`: `worktree` kinds, `orchestrator`, `repoCount` only > 1, `unopened`; child `ticket` and `attention`; card `worktree`/`repoCount`.
- [ ] Failing web-check: row shows markers after the title with accessible names; `new` shows in repo grouping and board but not under the NEW heading; micro row shows `⊛ ticket` and the request glyph; WHERE shows `⇡ merge <branch>`; at 340px the title keeps its readable minimum and nothing scrolls sideways.
- [ ] Implement; `npm test`, `npm run test:web`.

### Phase 3: Docs
- [ ] `docs/STRUCTURE.md` web entry (pending option fields, row/child fields) and Web page look (title markers and drop order).
- [ ] `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [ ] Web answer options show a Recommended badge only for explicit markers, never the raw marker text, in both the chat form and the list card. (web-server + web-check)
- [ ] A single trailing catch-all is folded into the typed answer on the web exactly when the dashboard folds it. (web-server test sharing `coLocateCatchAll`)
- [ ] Web rows show the worktree state, orchestrator mark, multi-repo count and `new` (outside the NEW heading) after the title; micro rows show the runner's ticket and the child's request glyph, and `?N child` counts only child requests not shown; the summary WHERE names merge/check. (web-inbox + web-check)
- [ ] No sideways scroll at 340–430 and 44px targets hold. `npm test` and `npm run test:web` pass.

## Reflection Candidates

- `docs/STRUCTURE.md` web entry and Web page look; AGENTS.md title-marker rule mentions the dashboard only.
