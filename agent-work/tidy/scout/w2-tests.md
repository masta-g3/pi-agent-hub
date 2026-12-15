# Wave 2 scout: test/*.ts + scripts/web-check.mjs (structural)

**Result:** only one candidate clears 100 net lines on its own: the extension.test.ts harness. Everything else is 15–90 lines. The table-driven idea mostly fails: no two tests in any file have identical structure, and the near-duplicate pairs differ in their assertions.

Method (read-only, scratch in `mktemp -d`):
- Skeleton grouping: string and number literals normalized, whole `test(...)` bodies compared. Result: 1 identical group in all of test/ (sessions-view 452/559, 17 lines).
- Adjacent near-duplicate scan (skeleton similarity ≥ 0.8): 17 pairs, about 640 lines in total.
- Repeated-window counts (2–3 normalized lines, ≥ 4 copies) in each target file.

## Why "table-driven" does not clear the bar
- The 17 near-duplicate pairs (`worktree` 131/158 and 253/279, `extension` 725/765 and 799/837, `theme` 45/61, `delete-session` 53/77, `render-model` 2004/2025, sessions-view ×8) differ in which function they call, in their assertions (`finished` vs `discarded`, `rejects` vs `equal`, an extra `assert.match`) and in fixture shape. A loop would need per-case assertion branches, which means a flag in disguise. That breaks the "same assertions" rule.
- Existing loops already cover the clear cases: render-model has 48 `for` loops, instrument-panel 32, sessions-view 25, web-server 13.
- render-model.test.ts (208 `buildRenderModel` calls) and web-server.test.ts (already uses one `withServer` harness) each have **0** repeated 2-line windows with ≥ 4 copies. There is nothing structural left to remove there.

## 1. `extension.test.ts`: one extension load/teardown harness (≈ −120 to −150)
- **Evidence:** 18 of 38 tests hand-roll the same scaffold, 276 matching lines in total (about 15 per test). The counts:
  - `delete (globalThis…)[EXTENSION_KEY]`: 46×
  - `new Map<string,(event,ctx)=>Promise<void>>()`: 23×
  - `pi = { on(...) { handlers.set(name, handler); }, registerTool() {} … }`: 22×
  - `piAgentHubExtension(pi as unknown as Parameters<…>[0])`: 25×
  - `finally { await handlers.get("session_shutdown")?.({}, ctx); restore(); delete … }`: 23×
  - `JSON.parse(await readFile(heartbeatPath(id, { PI_AGENT_HUB_DIR: root }), "utf8")) as Heartbeat`: 20×
  - Examples: 184–222, 237–280, 282–318, 320–361, 363–397, 521–557, 655–867.
- **Design** (file-local, next to the existing `heartbeatWithSessionManager` and `faultHarness`):
  ```ts
  async function extensionHarness(id: string, prefix: string, options: { env?: Record<string, string>; pi?: Record<string, unknown> } = {}) {
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    const root = await mkdtemp(join(tmpdir(), prefix));
    const restore = overrideEnv({ [SESSION_ID_ENV]: id, [STATE_ENV]: root, ...options.env });
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
    const pi = { on(name: string, handler: …) { handlers.set(name, handler); }, registerTool() {}, ...options.pi };
    return {
      root, handlers,
      load: () => piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]),
      read: async () => JSON.parse(await readFile(heartbeatPath(id, { PI_AGENT_HUB_DIR: root }), "utf8")) as Heartbeat,
      async close(ctx: unknown) { await handlers.get("session_shutdown")?.({}, ctx); restore(); delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY]; },
    };
  }
  ```
  Each test becomes `const h = await extensionHarness(...)`, its own `ctx`, `try { h.load(); … } finally { [t.mock.timers.reset();] await h.close(ctx); }`.
- **What stays different, and how:**
  - `load()` stays inside each test's `try`. The tests that publish a theme command before or after registration keep their exact order.
  - The test that mocks `Date.now` around registration wraps `h.load()` itself.
  - The shutdown ctx is passed explicitly, so tests that shut down with `{ cwd: root }` or `{ cwd: root, hasUI: false }` keep it.
  - `t.mock.timers.enable/reset` stays in the test, at its current position.
  - `pi` extras (`setSessionName`, `getSessionName`, `events`) go in through `options.pi`.
  - Tests that `rm(root)` keep that line.
  - Leave these unchanged because their shapes differ: test 26 (counts `on` calls), 52 (name-command test with t.mock before), 559 (prompt-typed handlers, manual key restore), `heartbeatWithSessionManager`, `faultHarness`.
- **Risk:** low to medium. Env restore order is unchanged because it is still one `overrideEnv` call. Proof: the test count (38) and per-test `assert.` counts are unchanged, and the full file passes 3× (two of its tests are already known to be load-sensitive per tidy-001).

## 2. `sessions-view.test.ts`: TMUX env via `t.after` plus a new-form builder (≈ −80 to −95)
- **Evidence:**
  - 20 tests wrap their body in `const restore = overrideEnv({ TMUX: "/tmp/tmux" }); try { … } finally { restore(); }` (2270–2470 region). That is 4 scaffold lines each.
  - 15 tests build `new SessionsView(new SessionsController(), () => {}, { createSession: (input) => { created = input; }, newFormContext: () => ({ cwd: "/tmp/api" … }) })`, 4–5 lines each (2687–2840).
- **Design:**
  - `insideTmux(t)` = `t.after(overrideEnv({ TMUX: "/tmp/tmux" }))`. One line, and the try/finally is removed (body dedented). `t.after` runs even when the test fails, which matches `finally`.
  - `newFormView(context = { cwd: "/tmp/api" }, actions = {})` returns `{ view, created: () => created }`.
- **Stays different:** the 4 tests whose `newFormContext` differs (`knownCwds`, other cwds) pass `context`. Tests with extra actions pass `actions`. The `created` variable's declared type per test is only a TS annotation, so it can drop.
- **Risk:** low. A diff with large dedent churn; review with `git diff -w`.

## 3. `scripts/web-check.mjs`: one browser-context helper plus `openSession` (≈ −55 to −70)
- **Evidence:**
  - `desktop()` (2419–2427) and `inScheme()` (2920–2928) are the same 8 lines with different `newContext` options.
  - The cold-tab check (6730–6735) repeats the same lines.
  - 6 SHOTS screenshot loops (7121, 7149, 7600, 7656, 7679, 7719, 8118) each do `newContext → newPage → open → show → waitForTimeout → screenshot → close`.
  - `await open(x, "/#/s/a"); await reply(x).waitFor();` appears **32×**.
- **Design:**
  - `withContext(page, options, fn)` owns `newPage`, `setDefaultTimeout(8_000)`, `pageerror` and `assert.deepEqual(errors, [], "page errors")`. `desktop` and `inScheme` become one-liners over it, and so does the cold tab.
  - `shoot(page, options, path, show, file)` covers the screenshot loops.
  - `openSession(p, id = "a")` covers the open-and-wait pair.
- **Stays different:** the runner (8195) keeps its own body, because its catch formats `FAIL - name` with page-error precedence. The screenshot loops keep their own options and file names, passed as arguments. The loops have no `pageerror` assertion today, so `shoot` must not add one. That makes `shoot` separate from `withContext`, not a flag on it.
- **Risk:** medium. Screenshots run only with `SHOTS`. Compare the file-name lists from a `SHOTS` run before and after, then run `npm run test:web`.

## 4. `tmux.test.ts`: return-binding exec fixture (≈ −30)
- **Evidence:** 17 `switchClientWithReturn`/sidebar-return tests (465–955) build `fakeTmux` with the same lines: `#{session_name}` → `control` (9×), `#{client_name}` → `/dev/ttys011` (10×) and the fallback `return { stdout: "", stderr: "" }` (17×).
- **Design:** `returnExec(handle?: (call) => Result | undefined)` runs `handle` first, then the standard display answers, then empty.
- **Stays different:** a test that answers `session_name` differently does so in `handle`, which runs first, so its answer wins. Under 100 lines on its own.

## 5. Small leftovers (≈ −25 together; do only alongside the above)
- `controller.test.ts`: `mkdir(heartbeats)` + `` writeFile(heartbeatPath(id), `${JSON.stringify({…})}\n`, "utf8") `` 19×. A `writeHeartbeat(id, data)` saves only the 16 `mkdir` lines, because the object literals keep their lines. The 3 writes without a trailing `\n` (1027, 1154, 1336) must stay raw.
- `side-pane-lifecycle.test.ts`: `await waitFor(() => …pins.length === 1); value.events.length = 0;` 8×.

## Conflicts with the performance agent
None. Everything is under test/ and scripts/web-check.mjs. No src function is touched.

**Total realistic lines removable: ≈ 300–370** (extension ~135, sessions-view ~85, web-check ~60, tmux ~30, leftovers ~25). Only item 1 clears the 100-line bar alone.

Files changed: only this report. Validation: rg/wc/python scans only; no build or tests run.
