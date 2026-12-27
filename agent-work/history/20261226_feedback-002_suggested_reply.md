**Feature:** feedback-002 → Suggested reply
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Repositories:** Hub and Rules, branch `feedback-002` (Rules commit `6a0cd7e`, local only)

## Outcome
- `hand_off` takes an optional `reply` of 1–150 characters: the user's likely answer in their own words. A longer or blank one is refused. `recommendation` stays the agent's advice.
- The web shows the reply in the conversation and the overview; `Use as reply` fills the box with exactly it and sends nothing. Without a reply there is no button.
- The dashboard card shows the reply and `p` starts with it, replacing `Go ahead: <recommendation>`. With workflow chips the editor still starts empty and Enter sends the picked step.
- An untouched suggestion follows its request; edited text stays. Enter is refused once if the request changed since the text was shown. A refused reply stays; a sent or cleared one does not come back.
- A question shows no suggestion: Hub drops a `reply` on it, and an open answer form hides an older one.

## Decisions
- `EXTENSION_PROTOCOL` is 3 for the whole epic: feedback-001 keeps 3.
- No new entry version: an older Hub drops only `reply`, and hand-offs from older Rules work.

## Verification
- Hub: `npm test` (2659 passed), `package:check` and all web checks after merging feedback-004.
- Rules: 81 passed with a temporary `HOME`.
- New and old Rules entries checked against the new and old Hub parsers.

## Discovered Work
- Existed before, not fixed: in the phone conversation, the first press on a request button while the reply box has focus only takes the focus away. The epic's parent registers the ticket.
- Four tests in `sessions-view.test.ts` fail when `TMUX` is unset. The epic's parent logs it.
