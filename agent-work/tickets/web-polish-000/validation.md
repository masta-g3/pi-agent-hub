# Checking the finished redesign

## Blind before and after comparison (2026-12-23)

Twelve pairs: the six agreed scenes at 390 and 1440, half in catppuccin-latte and half in catppuccin-mocha. Before is `0838826`, after is `6b75901`, both drawn by `agent-work/tickets/web-polish-001/study.mjs`. Order shuffled, key kept outside the judges' folder. Judges: GPT Terra and Claude Opus, without project context.

| Question | Terra | Opus |
|---|---|---|
| Use every day | after 12 of 12 | after 12 of 12 |
| Looks like a paid app | after 12 of 12 | after 12 of 12 |
| More minimal | after 10, before 2 | after 12 of 12 |
| Clearer at a glance | after 8, before 4 | after 12 of 12 |

Exceptions, all from one judge:

- Clearer at a glance before: the question at 1440 (inbox pane and open session) and New session at both sizes. The old boxes around options were easier to spot. The maintainer approved options without boxes, so this is listed, not changed.
- More minimal before: the running conversation on a phone, and the handoff at 1440, because of the tint behind the live line and the evidence.

Flaws both judges named in the new version, for the gap review: secondary actions (Use as reply, Mark read, Later…, Compact, Archive…) read as plain text; Commit and the desktop `?4 ›` key do not explain themselves; a resting session leaves a large empty area.

## Repeat of the user flows (2026-12-23, `6b75901`)

GPT Terra testers A, C, F, G, J, K: 36 goals, all completed.

- No tester lost sight of an answer in a one-off task (8 testers did before). After an answer they saw what was accepted.
- Rotation kept the paragraph (C). Prompt search took J to the earlier question in one step. All helpers were found (F, K). The phone and tablet Board was understood (G).
- New: "Undone · Archived · Done" reads as if nothing was undone (A, K, and E before). The search field in a conversation does not say that it finds prompts (F). Both go to the last fixes.
- In a queue, A pressed Next request just after the page had moved on by itself, and passed one question. It stayed in the queue. One case; watch the other testers.
- From the test setup, not the app: the script does not record the answer that Pi writes after a question, so three testers saw the options without their choice (C, G, K). Helper conversations are not connected (F, K).

## Second half of the repeat (`321c785`, with prompt editing merged)

Testers B, D, E, H, I, L: 36 more goals. All twelve together: 72 goals; 9 of 12 would keep paying (6 of 12 before the fixes).

- Not yet: D and H met a blank screen after browser Back. The simulator opens a session with nothing behind it, so Back leaves the page; the app's own Back key works. K missed proof behind a short summary.
- Rotation (H, L), the queue (L), prompt search (B) and the Board (B, I) worked.
- New for the gap review: all three who sent a picture missed it in the conversation (B, E, I).
- L read an open session after Mark read as a stop in the queue. It is the approved rule for a session the reader picked.

## Final review of the whole change

Two reviewers read the whole diff against `main`. Fixed: an old answer could keep a later question open after Mark read; Recent could add one row too many to a short terminal card; three browser checks that could not fail. Not changed: the simulator stays in its ticket folder, as other test tools do.

Final checks: 425 of 425 browser checks, 2,383 unit tests.
