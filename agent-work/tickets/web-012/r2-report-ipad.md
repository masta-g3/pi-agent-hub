# iPad usability test

Ordinary session rows show the group name: for example, “Slow Counter ipad” and “Project Notes EX · ipad”.

## 2. Slow Counter
- **Result:** completed.
- **Steps:** Opened the ipad row without tapping Reply. It was Working on `bash for i in $(seq 1 400); do echo tick $i; sleep 5; done`. Held Stop for 120 ms. Receipt: “Accepted · 07:05 PM”. After 10 seconds it said Waiting, not Working. Model and effort controls were to the left of Reply, and Send was to its right; Mark read was above.
- **Hesitation:** None finding Stop.
- **Unexpected:** The running tool line disappeared immediately.
- **Screenshots:** `slow-before.png`, `slow-after.png`.

## 4. Project Notes compaction
- **Result:** partly completed.
- **Steps:** Opened the ipad row and its session summary. Context was “51k / 200k (26%)”. Pressed Compact. Receipt: “Accepted · 07:06 PM”. After 60 seconds the conversation still showed the prior messages, with no visible compaction marker to quote. The page said “Invalid interaction response. Open it in the terminal dashboard.” Compact was no longer present, so the attempted second press could not be performed and produced no second receipt.
- **Hesitation:** Compact was inside the session summary, below its details.
- **Unexpected:** Context disappeared from the summary after the request and the error appeared despite acceptance.
- **Screenshots:** `card.png`, `compact.png`.

## 5. Model and effort
- **Result:** completed.
- **Steps:** Opened the model control in the summary, selected `claude-haiku-4-5-20251001`, changed low to medium, and pressed Apply. Receipt: “Accepted · claude-haiku-4-5-20251001 · medium · 07:07 PM”. After 15 seconds the full name remained visible in the session summary under the title bar and in the receipt at the bottom. The model and effort controls were visible beside Reply before tapping it. The summary opened in place under the title bar, not as a bottom sheet.
- **Hesitation:** The model list was long, although the Haiku options were near the top.
- **Unexpected:** The earlier invalid interaction message remained after the model change.
- **Screenshots:** `model.png`, `later.png`.

## Unclear or heavy
1. **Compact**, at the bottom of the session summary, was hidden until the summary was opened and scrolled.
2. **Compact receipt**, above the reply area, said Accepted even though an invalid interaction message later appeared.
3. **Model picker**, over the lower left of the conversation, showed a long list of unrelated models.

## Worked well
1. **Group labels**, beside session names in inbox rows, distinguished ipad sessions.
2. **Stop**, at the right of the reply box, was visible without focusing the box.
3. **Model and effort**, to the left of the reply box, were visible without focusing it.
