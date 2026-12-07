**Feature:** audit-008 → Web list drafts
**Branch:** `audit-008` → `audit-integration` (epic `audit-000`)

# Web list drafts

## Problem

Each fleet snapshot (sent on every tool call, because of `work`, `contextUse`, `line` and `age`) made `renderList()` replace the whole list. Taps on rebuilt controls were lost, and the list answer card's inputs were replaced under the user, which broke IME and dictation. The composer's textarea was rebuilt whenever Pi went busy or idle. Drafts and answer forms lived only in memory, so a reload or an iOS page eviction lost them. Root cause of `web-019` and `web-030` (quality audit `lenses/web.md` findings 1 and 4).

## What was built

- **Keyed list patch** (`web/app.js`): `syncListView()` keys the band, each tier or repo heading, and each row with `sync()`. `rowParts()` splits a row into keyed parts (disclose, main, key, stepper, receipt, micro rows), each keyed on what it reads, never on typed text. `syncRow()` keeps the row's `li`. `fitRows(root, only)` refits only rebuilt rows; a width change refits all. `listRow()` builds board cards only.
- **Open answer card**: `inlineActions()` returns `{ key, build, patch }`. The card keeps one node per question; `patch` rebuilds the head, options and Send/Next by their own keys and keeps the typed-answer and note inputs. `go()` reads the live inline entry.
- **Focus**: `renderList()` refocuses by `data-focus`, else the owning row, when a patch removed or moved the focused control.
- **Composer**: keyed without `messageDelivery`. `hubDeliver` swaps the placeholder, buttons (Send vs Queue/Steer/Stop), the `/` command list and what Enter does together around one textarea.
- **Stored drafts**: drafts and answer forms are copied to `sessionStorage` (`hub.draft:<id:piSessionId>`, `hub.form:<id:piSessionId:toolCallId>`, choices as index arrays), read on first use, saved after a 400 ms pause and at once on `pagehide`. They are deleted when the reply or answer is accepted and, through `dropReplaced()` on each snapshot, when the conversation is replaced. Full or blocked storage is ignored. In-memory form keys now include the Pi conversation too. No server change.
- Docs: `docs/WEB.md` (drafts survive a reload in the same tab), `docs/STRUCTURE.md` web entry (keyed patch, kept composer, focus restore, stored drafts).

## Verification

- New `scripts/web-check.mjs` checks, each failing before its fix: unchanged rows, headings and card options keep their nodes and a held press lands across a snapshot; a list answer input keeps node, text and caret; a focused row moved by a snapshot keeps focus; the composer keeps node, text, caret and focus across busy/idle while its buttons and commands switch; draft, typed answer, option and note survive `page.reload()` up to the last keystroke (fails without the `pagehide` save); a sent reply and an accepted answer do not return after reload; a replaced conversation's draft and form are dropped.
- The palette skirt assertion now waits (`assertSoon`); it flaked in full runs while Send's shadow eased in.
- `npm test` 2090/2090, `npm run test:web` 168/168 (390, 760, 1180, 1440).

## Follow-ups

- `web-019` (Tap across rebuild): covered; closable.
- `web-030` (Snapshot ages): only partly covered. Ages are still computed on the server, so an unchanged fleet republishes each minute; only rows whose age changed rebuild now.
