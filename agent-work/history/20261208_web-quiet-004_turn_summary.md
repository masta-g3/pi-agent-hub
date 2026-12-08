**Feature:** web-quiet-004 → Turn summary
**Branch:** `web-quiet-004`, merged by the parent into `web-quiet-integration`
**Epic:** `agent-work/plans/web-quiet-000.md` (Decisions → Session screen). Mockups: `agent-work/decks/web-quiet-instrument.html`, section 3.

# Turn summary

The session screen reads one turn at a time: a turn line with time, tool count and notes; the request as the turn's footer; Next and shortcuts inside the composer; the summary beside the transcript only from 1440.

## What was built

- **Tool lines in the read** (`src/core/conversation.ts`, `src/core/tool-action.ts`): the `read` request takes an optional `tools: true`, set only by `src/web/run-web.ts`. With it, `readConversation()` cuts each assistant message at text that follows a tool call, keeping block order and stable ids (first text `<entryId>`, later texts `<entryId>:t<n>`, tool-only parts `<entryId>:w<n>`), and gives items `tools: { tool, detail? }[]` (at most 30) and `moreTools`. A message whose only calls are `ask_user_question` or `hand_off` stays the turn's reply. `actionTool()`/`actionDetail()` moved from the extension to `src/core/tool-action.ts`, so the heartbeat's `activity` and the read share one rule: a name and one argument of at most 100 characters, never output. The bridge adapter gained an optional `cwd` to shorten paths.
- **Boundary:** the response check bounds both fields and rejects them on a read that did not ask; `conversationPage()` copies only `tool` and `detail`; the revision hash and `acceptPage()` equality cover them. A read without the flag is byte-identical to before (probed against the integration branch). An extension that predates the flag ignores it and answers notes only.
- **Turn line** (`web/app.js` `turnLine()`, `turnLines()`, `turnSummary()`, `toolRun()`): `Worked 6m · 41 tools · 8 notes`, closed by default; open, notes and tool lines in time order, 12 lines then `N more ›`, counted calls as `and N more tool calls`; `41+ tools · earlier steps above` when the page starts mid-turn; running form `Working 2m · 13 tools` plus the tool in flight, with the newest note below. It replaced the notes fold and the separate activity row.
- **Request card as footer** (`requestBlock()`): `Ready for you` / `Asks you` / `Blocked`; the request text is left out only when the reply above says it as whole sentences (`saysWhole()`); `Recommends:`, Evidence as a short path (`shortPath()`) with Copy and a link only for http(s); `Use as reply` and `Mark read` in one row; an unread session with no request gets a Mark-read-only footer.
- **Composer:** the strip above the box is gone; `chipStrip()` is now the composer's key row (Next, shortcuts as muted text keys, steps) beside the send buttons inside one box.
- **Summary on demand:** a `@media (min-width: 1440px)` wrapper around the existing `@container stage` query. `--measure` is 70ch; code blocks and tables use the whole column.
- **Docs:** `docs/STRUCTURE.md` (web entry: the tools read; Web page look: Summary placement, Transcript, Request card, Composer), `docs/WEB.md`, and the `AGENTS.md` sentence on what the heartbeat and the conversation read carry.

## Deviations (accepted by the parent)

- Optional `cwd` on the bridge adapter.
- A run of tool calls with no note before it joins the previous interim note; an empty interim item is made only when none precedes it.
- Opening a turn line keeps it in place, and a second tap closes it.
- Two code-critic findings declined: narrowing the generic detail to one field (it is the heartbeat's existing rule) and reordering questions within a message (out of scope).

## Verification

`npm test` (2147) and `npm run test:web` (all checks) pass, run one after the other. New unit tests cover tool lines, bounds, ids, the revision, the response check and a socket fixture at the page and frame bounds with a planted result string. New web checks (a)–(i) cover the turn line, the older bridge, the running form, the footer, Copy, Mark read with Undo, the composer row and summary placement; old fold, strip and activity checks were updated, none deleted. code-critic: two runs in execute, three passes in review; the last found no actionable issues. Evidence: 8 screenshots in `agent-work/tickets/web-quiet-004/shots/`.

## Follow-ups (decided by the parent)

- No ticket for the web check "the direct keys R g r f F d z…" unless it fails again (one failure under load).
- The parent logs the oversized web paragraph in `docs/STRUCTURE.md` (line 97) as a docs ticket.
- The lock contenders flake is audit-011; nothing new to add.
