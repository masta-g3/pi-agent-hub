### Story 1: Answer from the list
Result: not completed
Steps: Searched phone and selected Markdown table. The question disappeared briefly, but it appeared again on a later visit; I did not confirm an answer was submitted.
Hesitation: I expected a separate submit button.
Unexpected: The question returned.
Console errors: no.
Screenshot: retry1.png

### Story 2: Inspect and stop Slow Counter
Result: partly
Steps: Opened the phone session, saw the tick loop, and pressed Stop. On returning several minutes later, the page still showed “Working”, the same bash loop, “2 tools · 13m”, and Stop.
Hesitation: None.
Unexpected: Stop did not visibly end the work.
Console errors: no.
Screenshot: slow-now.png

### Story 3: Messages while working
Result: partly
Steps: Sent “Run: sleep 60” with Steer; the page marked it Sent, but still showed the original tick loop. With text in the box, the buttons were “Queue” and “Steer”. Sent “Say hi now” with Steer and “Say hello later” with Queue. With the box empty, the button was “Stop”.
Hesitation: The original loop was still working, so I could not confirm sleep actually started or either message was processed.
Unexpected: The queued message appeared as “Queued”.
Console errors: no.
Screenshot: queue.png

### Story 4: Compact context
Result: partly
Steps: The session card showed 23k / 200k (11%). Pressed Compact; it showed “Accepted”. The conversation snapshot showed no compaction marker; I did not establish that compaction happened.
Hesitation: None.
Unexpected: The context later showed 25k / 200k (12%).
Console errors: no.
Screenshot: compact.png

### Story 5: Model and thinking
Result: partly
Steps: Tapped Reply to reveal “haiku4.5 · low” below it. Opened it, selected claude-haiku-4-5-20251001, selected medium, and pressed Apply. After 20 seconds, the page showed “haiku4.5 · medium”; the session card also showed “repo · haiku4.5 medium”.
Hesitation: The shortened label does not distinguish the dated model from the original latest model, so I cannot confirm the model change from the label.
Unexpected: The model and effort were applied together, not separately.
Console errors: no.
Screenshot: model-result.png

### Story 6: Session summary
Result: completed
Steps: Opened the session card. Goal: “Summarize the Scratch project”. Workflow: EX, 2 of 5, implementing. Last statement described the notes as Greek-letter sequences, apparently placeholder text or encoded gibberish.
Hesitation: None.
Unexpected: None.
Console errors: not checked separately.
Screenshot: compact.png

### Story 7: Subagents
Result: completed
Steps: Opened SUB, expanded DONE, and opened helper-notes. Its task was to read README.md and calc.py and provide a three-line summary. Its answer described Scratch as a minimal test project with an add function. Returned to Project Notes.
Hesitation: DONE was collapsed. My first selection matched two places; selecting its link worked.
Unexpected: None.
Console errors: no.
Screenshot: subdetail.png (list before opening).

### Story 8: Skill and workflow chip
Result: completed
Steps: Selected /unslop and sent “this sentence: hello”. The agent answered that “hello” was already plain and needed no edit. Above the focused reply box were /plan-md, /execute, /review, /reflect, and /commit; /review is the next workflow step after execute.
Hesitation: The chips appeared after tapping Reply.
Unexpected: None.
Console errors: no.
Screenshot: story5.png

### Story 9: Create and organize sessions
Result: completed
Steps: Tapped +, selected the offered repository, entered phone, and tapped Start session. On the new session, tapped its title and Backlog: two taps; the card showed “Waiting · Backlog”. In that open card, tapped Archive… then Done: two taps; it showed “Waiting · Archived · Done”. Tapped Restore once in the same card; it returned to Waiting and offered Backlog again.
Hesitation: None.
Unexpected: Immediately after creation the page briefly said to restart the session to reply from Hub; later the reply box appeared.
Console errors: no.
Screenshot: archived.png

### Story 10: Reload Pi
Result: completed
Steps: Opened idle Project Notes' session card and tapped Reload. The card immediately showed “Accepted · 06:33 PM”. Closed it, sent “Say hi”, and waited; the agent answered “Hi!”.
Hesitation: None.
Unexpected: None.
Console errors: no.
Screenshot: answer.png

**Overall**

Heavy, unclear or missing:
1. Identical Slow Counter rows do not show groups; search was needed to distinguish them.
2. Stop did not visibly stop the original loop, and the format question returned after selection.
3. The abbreviated model label could not confirm which Haiku 4.5 variant was active.

What worked well:
1. Searching phone narrowed the list to the intended sessions.
2. The session card showed context usage, goal, workflow, and last statement together.
3. The archive card clearly showed “Archived · Done” and offered Restore in place.
