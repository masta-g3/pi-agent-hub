**Feature:** web-037 → Direct keys flake

# Direct keys flake

The web check "the direct keys R g r f F d z run the same entries and do nothing while typing" failed now and then in full runs (`false !== true` at its restore step) and passed alone.

## Cause

To test an expired undo token, the check moved the page clock ten minutes forward and left it there. The page's one-second connection watch then saw no event for "ten minutes" and marked the page stale, and a stale page ignores keys, so `U` sent nothing. A server event arriving first hid the problem, which is why the check usually passed.

Proof: with the event stream blocked, the old check failed every time with the logged error, and the fixed check passed.

## Fix

`scripts/web-check.mjs`: after the expired-token step, the check restores the real `Date.now` and waits one watch tick (1.2 s) before pressing `U`. The page is unchanged.

Verified: 5 of 5 passes alone; `npm run test:web` 250 pass.
