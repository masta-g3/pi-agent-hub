# Would you keep paying for Hub?

You pay for the best apps for supervising coding assistants. Be demanding. Try Hub as your assigned person and decide whether it's worth renewing. The work is fictional. Use only these commands and an image reader for returned pictures. Don't inspect other files, code or runs.

Replace `A` with your letter. `./go A brief` gives your role and goals. `./go A start` starts the browser. Prefix each action below with `./go A`.

- `open 1` starts goal 1 from scratch. Use your own goal numbers, one at a time.
- `tap 'Search'` taps visible words or an icon by name. `tap 120 240` uses x, y from the large picture's top left. `type 'Hello'` inserts text. `key Enter` presses a key, `key Shift+Tab` a combination (`Meta` is ⌘).
- `back`, `scroll up`, `scroll down`, `attach` (supplied picture), `rotate`, `offline`, `online`, `look`, `wait 5` (one to five seconds). Assistants work during actions and waits. The page's own timers always run.

The JPG shows now on the left, earlier moments on the right. Read pictures for decisions and outcomes, not every keystroke. **Before starting the next goal**, replay and read at least the two actions that changed the screen most. `./go A replay` shows the last action. `./go A replay 003` shows the action that returned `003.jpg` in this goal. Read in marked order. Record your assessment now, even if stuck. Finish with `./go A stop`.

Return one JSON object. Per goal, rate each question from 1 (poor) to 5 (excellent), with one sentence each about what you saw. Was it quick? Did the screen move as expected? Did you always know what happened? Did you keep your place? How many steps felt unnecessary (give the count too; 5 means none)? Always name one weakest moment with a picture path. Say “minor” if minor. Include problems and what felt good. No solutions or guesses. End with one paragraph: would you keep paying, and which three things decide it?

```json
{"goals":[{"flow":1,"result":"…","replays":["…","…"],"quick":[4,"…"],"movement":[4,"…"],"clarity":[4,"…"],"place":[4,"…"],"economy":[4,"…"],"unnecessary":1,"weakest":{"moment":"…","picture":"…"}}],"problems":[{"flow":1,"step":"…","wanted":"…","saw":"…","felt":"…","evidence":["…"],"severity":"blocked | slowed | rough","again":"…"}],"good":[{"flow":1,"what":"…","evidence":["…"]}],"renewal":"…"}
```
