# Phone usability report

Ordinary session rows showed their group names, including `phone`. I used only phone sessions.

## 1. Pick Format — partly completed
- Steps: Selected Plain text and pressed Send answer from the list. The button label was “Send answer” both before and after selection. Ten seconds later the question was still visible under NEEDS YOU.
- Hesitation: The first send attempt used a stale reference; I retried by button name.
- Unexpected: The question remained visible after the named click.
- Screenshot: `answer2.png`.

## 2. Slow Counter — completed
- Steps: Opened the phone row without touching Reply. It was running a bash loop that prints ticks every five seconds. Held Stop for 120 ms. Receipt: “Accepted · 07:05 PM”. After 10 seconds it said Waiting, not Working. Send was beside Reply; Mark read was above it.
- Hesitation: None.
- Unexpected: The running tool line disappeared immediately.
- Screenshot: `stopped.png`.

## 4. Compact Project Notes — partly completed
- Steps: Opened the session card. Context was “51k / 200k (25%)”. Pressed Compact and waited over 60 seconds. I could not find a compaction marker in the conversation. On returning to the card, Compact was absent, so a second press could not be completed. A click attempt timed out.
- Receipt: I did not capture the first receipt; the session briefly showed Working.
- Hesitation: Compact was hidden in the session card.
- Unexpected: The control was absent on return. The conversation showed “Invalid interaction response. Open it in the terminal dashboard.” I cannot establish whether that message was caused by compaction.
- Screenshot: `finalcard.png`.

## 5. Model and thinking — completed
- Steps: In the session card, opened the model picker, selected `claude-haiku-4-5-20251001`, changed thinking from low to medium, and pressed Apply. After 15 seconds the full name was visible in the session card below the step.
- Receipt: “Accepted · claude-haiku-4-5-20251001 · medium · 07:06 PM”.
- Hesitation: The model picker was a long list.
- Unexpected: None observed.
- Screenshot: `finalcard.png`.

## 7. Subagent — completed
- Steps: Two taps from the conversation: session title, then SUB. The name `helper-notes` appeared. Opened it and returned to the parent.
- First sentence: “This is a \"Scratch\" project designed as a minimal testing repository.”
- Hesitation: SUB was abbreviated.
- Unexpected: None.
- Screenshot: `child.png`.

## Three unclear or heavy things
1. The Send answer button at the bottom of the question did not visibly clear the question after the click.
2. The Compact control at the bottom of the session card was hidden on return, with no clear explanation.
3. The model picker in the session card had a long list to scan on a phone.

## Three things that worked well
1. Group names beneath session titles in the list distinguished phone sessions.
2. The Stop button beside the reply box was easy to find.
3. The SUB control in the session card led directly to the named subagent and its conversation.
