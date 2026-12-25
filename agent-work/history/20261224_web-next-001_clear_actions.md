# Clear actions

**Feature:** web-next-001 → Clear actions (also covers web-022)
**Branch:** `web-next-001`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

Web actions look like buttons, and the ways into a session are fast.

- Actions in the page body, the summary, dialogs and the reply box have one quiet outline (`--line`), 36px high (32px in the reply box) inside a 44px touch box. One button per screen is filled.
- **Conversation** is in every preview's header from 760, and a full-width row under it on a phone. It never moves with the state, and is filled only without a request, a form or Resume.
- In the list beside the page, a double-click with a mouse or trackpad, or `Enter` on the previewed row, opens the conversation. One click still previews at once.
- `⌘Enter` (`Ctrl+Enter`) sends the reply or the answers, once, from anywhere in a preview or conversation.
- `Next request · 4 ›` shortens to `Next · 4 ›` before it cuts a title. A shortcut key shows its command, such as `/commit`. **Rename…** is in the summary.
- A click or Space on an answer option keeps focus on it.

## Decisions

- Toolbars stay without outlines: Actions, Back, Search and Next request. So do Copy, All actions and Close in the phone summary, and Cancel, Not now, Back and Up in New session and its folder browser.
- `⌘Enter` in an empty reply box sends nothing; plain `Enter` still sends the picked workflow step. With focus outside the form and the reply box, visible reply text goes before a started form.
- While a `⌘Enter` send is out, and for a second after it settles, another press never sends a different answer or draft. Known and left: a view change during a slow answer, then two more presses, can send the draft on screen.
- The double-click is counted from clicks and bound to the first row, because browsers send no `dblclick` when the list re-orders between them.
- **Rename…** gives its place to **Restart…** on a stopped or failed session. When a ticket owns the name, the palette says so before any typing.

## Verification

- `npm test`: 2,403 passed, none failed. Full web checks: all 456 passed, on the tree merged with web-next-002.
- The double-click also runs in WebKit. Screenshots at 390 and 1440 in catppuccin-latte and mocha, and at 820 for previews and conversations; New session and its folder browser in the light default palette.
- Two phone flows walked in the flow simulator. Code-critic ran twice; its four findings are fixed.

## Reflection

Look, summary and checks wording changed in place in `docs/STRUCTURE.md` and `docs/WEB.md`. The epic redraws the README pictures at its end. No discovered work.
