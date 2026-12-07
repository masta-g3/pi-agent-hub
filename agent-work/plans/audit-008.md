**Feature:** audit-008 → Web list drafts
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-008`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Web list drafts

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/web.md` findings 1 and 4 (root cause of `web-019` and `web-030`).

## Problem

- `renderList()` in `web/app.js` replaces the whole list on every snapshot (`root.replaceChildren(...)`, then `fitRows()`), and snapshots change on each tool call (`work`, `contextUse`, `line`, `age`). Taps on rebuilt controls are lost, and an input on a list answer card is replaced under the user (focus and caret are restored, an IME or dictation session is not).
- The composer is keyed by `messageDelivery`, so its textarea is rebuilt when Pi goes busy or idle.
- Drafts (`state.drafts`) and answer forms (`state.forms`: text, notes, option, selected) live only in memory. A reload or an iOS page eviction loses them.

## Approach

- `renderList` keeps its list containers and patches rows by key with the page's existing `sync()` helper, as `renderDetail` does. A row's key covers everything `listRow()` reads: the row data, route, folds, filters and group visibility. Typed text is never part of a key, or every keystroke would replace the input. Group and tier headings are keyed too. `fitRows()` measures only rows that changed or when the width changed.
- On an open answer card the bound input node stays; `inlineActions()` patches the controls around it (choices, steps, Send) separately.
- The composer keeps one textarea node across busy and idle. Everything that reads `busy` today (`composer()` captures it for keyboard delivery, completion choices, placeholder and buttons) updates together around that node.
- Mirror drafts and answer forms into `sessionStorage`. Drafts use `draftKey()` (`id:piSessionId`). Stored answer forms are keyed by session, Pi conversation and tool call, and serialise selected choices as index arrays (the in-memory forms hold `Set`s). Read on first use. Delete where memory already deletes (send accepted, answer accepted) and explicitly when a conversation is replaced, which has no deletion path today. Writes are debounced while typing and flushed at once on `pagehide` and on every deletion. Ignore a full or unavailable storage.
- No server change is required. If stabilising snapshot ages on the server turns out to be needed for the acceptance checks, report it to the parent first.

Out of scope: chat polling and notifications (`audit-009`).

## Context files

- **Core:** `web/app.js` (`renderList`, `fitRows`, `composer`, `state.drafts`, `state.forms`), `scripts/web-check.mjs`.
- **Reference:** `renderDetail` and `sync()` in `web/app.js`, `docs/WEB.md`, the Web page look entry in `docs/STRUCTURE.md`, tickets `web-019`, `web-030`.

## Reuse

`sync()` keyed patching; `draftKey()`; the `hub.sessionList` `sessionStorage` use as the storage pattern; `press()` in `scripts/web-check.mjs`.

## Implementation Phases

### Phase 1: List patch
- [ ] Failing `web-check` checks: tag a row's node, publish a snapshot that changes only another row's `work` → the tagged node is the same node; a `press()` held across that snapshot lands; text typed into a list answer input survives it with the same input node and caret.
- [ ] Implement keyed patching and the narrower `fitRows`. `npm run test:web`.

### Phase 2: Composer
- [ ] Failing check: type into the composer, flip `messageDelivery` busy → idle → the textarea is the same node and keeps text, caret and focus; the buttons change.
- [ ] Implement. `npm run test:web`.

### Phase 3: Stored drafts
- [ ] Failing checks: a reply draft, a typed answer, a chosen option and a note survive `page.reload()`; a sent reply and an accepted answer do not come back after reload (make the send fixture actually dismiss the request); a draft and a form for a replaced conversation are dropped; text typed just before `page.reload()` survives (the `pagehide` flush).
- [ ] Implement. `npm run test:web`, `npm test`.
- [ ] `docs/WEB.md`: one line that drafts survive a reload in the same tab.

## Acceptance Criteria

- [ ] When one session changes, only that row's DOM is rebuilt; unchanged rows keep their nodes. (Phase 1 check)
- [ ] A tap or typed text on the list is not lost when another session's snapshot arrives. (Phase 1 checks)
- [ ] The composer's text box is not replaced when the agent goes busy or idle. (Phase 2 check)
- [ ] Reply drafts, typed answers, chosen options and notes survive a page reload, and are gone after they are sent. (Phase 3 checks)
- [ ] Existing `npm run test:web` checks pass at 390, 760, 1180 and 1440. (all phases)

## Reflection Candidates

`docs/WEB.md`, `docs/STRUCTURE.md` web entry (keyed list, stored drafts). Tickets `web-019` and `web-030` may be closable; report to the parent, do not close them here.
