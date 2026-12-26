**Feature:** feedback-003 → Reply history
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-003-294413b60980/hub, branch `feedback-003`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: Up and Down in a reply box bring back earlier messages of that session, as in Pi's own editor.

**Looks like**

```text
[ half a thought|          ]   move to the start, Up:
[ |Run the full suite      ]   Up again: the one before
[ |Fix the login test      ]   Down, Down: the unsent draft is back
[ half a thought|          ]
```

**Adds**: nothing stored; the messages come from the conversation Hub already reads.
**Removes**: nothing.
**Not included**: messages of other sessions, a phone button, search through history.

## Acceptance Criteria

- [ ] Web, conversation and overview: Up at the start of the box shows the previous message the user sent in this session; Up again goes further back.
- [ ] Down goes to newer ones and then returns the unsent draft exactly, also a suggested reply that was in the box.
- [ ] In multi-line text the arrows still move the caret; the skill list and the workflow step chips keep their keys.
- [ ] The dashboard's reply line does the same.
- [ ] A recalled message is what the user typed: a skill as its command, never its body; a message with files or pictures gives its words only; a shortened message is left out.
- [ ] Editing a recalled message makes it the draft; nothing is sent until Send.
- [ ] Switching session or conversation, or a new branch, never shows another one's messages. Nothing is stored in the browser or on disk beyond today's draft.
- [ ] Without a hardware keyboard nothing changes.

## Reuse

`splitPrompt()`, `promptHeadline()` and `editablePrompt()` in `src/core/prompt.ts`; the composer's `onkeydown` and `setText()` in `web/app.js` with `state.chat`; the conversation route and the bridge's conversation read; `handleReply` code and drafts in `src/tui/sessions-view.ts`.

## Approach

- One pure function in `src/core/prompt.ts` turns a user item into its recall text or nothing; both surfaces use it. Only recorded user entries count, never the short labels of waiting messages. It leaves a message out when it cannot tell the typed words from added text: shortened, unclear expansion markup, or Pi's image notes it cannot separate. Whitespace that the read already cleaned may differ. Consecutive repeats count once. At most the newest 100, as Pi keeps.
- Read on demand at the first Up, newest page first, older pages only when the user goes past them. In the web conversation start from the loaded transcript. Keep it in memory, bound to the managed session, conversation and branch. Pi can change branch under the same bridge, so each new browse checks the live branch before it uses kept history, and a late answer counts only while the editor, target, branch, draft and caret intent are the same.
- A shown recall lives in the composer's memory: the stored draft stays the user's own until they edit the recall, so a reload never swaps it. Do not go through `setText()` as it is.
- Web: Up acts with an empty selection at position 0. A recall puts the caret at the start going up and at the end going down, as Pi does. While an unedited recall shows, Up and Down at the start or end keep browsing; anywhere else they move the caret. A recall closes the skill list so a `/command` does not capture the arrows.
- A slow or failed read leaves the box as it is and shows no error over the reply; a late answer never replaces text typed meanwhile.
- The request-bound suggestion of feedback-002: keep the draft with its request token and edited flag together. On the way back, and before a send, an untouched suggestion is checked against the live request again.
- The dashboard reply is one line: a recalled message shows on one line, as a message put back in the reply already does there. Skill completion, step chips and delivery keys come before history.

## Implementation Phases

### Phase 1: Text
- [ ] Test and add the recall text for plain, skill, file, picture and shortened messages

### Phase 2: Web
- [ ] Write failing web checks for up, down, draft, caret, skill list, session switch and late reads
- [ ] Add recall to the composer in the conversation and the overview

### Phase 3: Dashboard
- [ ] Write failing tests and add recall to the reply line

### Phase 4: Check
- [ ] Update CHANGELOG, Help on both surfaces, `docs/FEATURES.md` and `docs/WEB.md`
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Reflection Candidates
Composer keys in `docs/STRUCTURE.md`.

## Discovered Work
