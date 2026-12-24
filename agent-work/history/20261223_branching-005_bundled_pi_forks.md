# branching-005 · Bundled Pi forks

[Conversation branching](../plans/branching-000.md) · Fork from message found no editable messages under the installed `pi` command.

- **Cause:** Pi ships a bundled build (`dist/bundle`, run by `pi`) and a modular one (`dist`), each with its own `SessionManager` class. `runningForkSdk()` compared the live session only with the package's public export, the modular build.
- **Fix:** load the `index.js` beside the running CLI file. Its class must still own the live session, so an unknown layout is refused as before.
- **Why it was missed:** the real-Pi scripts started `dist/cli.js`. They now start the package's `bin` entry, and a unit test covers both builds.

Checked with Pi 1.11.0: 2,377 Node tests, none skipped, and the branching-002, 003 and 004 real-Pi scripts through the installed command.
