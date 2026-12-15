# Wave 2 scout: sessions-view.ts + dashboard-commands.ts (state machine, catalog, execute switch)

**Short answer:** After tidy-006, no candidate in this area removes 100 or more net lines without risk. The one solid candidate, an availability-guard combinator in dashboard-commands.ts, removes about 80 lines. The other idea in the brief, letting the catalog carry its handler so the switch disappears, does not pay off. The switch already uses one line per command, so a handler table would be the same size and would add an import cycle. Details are below.

Not repeated here (tidy-006 owns them): `runSyncAsyncAction` and the async plumbing, the 4 header-selection fields, the dialog-kind chains and `runKey`, the mouse hit-map fields, `liveCapability` and the other dead code.

---

## 1. Availability guards as an ordered list of checks (dashboard-commands.ts)

**Files/functions:** `src/tui/dashboard-commands.ts` 693–915. These are the 20 or so `*Availability` functions plus `bridgeAvailability`, `mainAvailability`, `capability`, `mainCapability` and `liveMainCapability`. Keep `openAvailability`, `slotAvailability`, `pinAvailability`/`pinCountAvailability`, `followCommand` and `idleSubagentIds` as they are, because their ladders branch, they do not just run checks in sequence.

**Evidence:** every guard is a chain of "first failure wins" checks, written by hand each time:
```ts
function renameAvailability(s, i) { const main = mainAvailability(s); if (!main.enabled) return main;
  if (!isLive(s)) return disabled("restart …"); if (s.context?.ticket) return disabled("linked ticket …");
  return i.capabilities?.renameSession === true ? enabled() : disabled("rename transport unavailable"); }
function backlogAvailability(s) { const main = mainAvailability(s); if (!main.enabled) return main;
  return s.bucket === "backlog" ? disabled(…) : archiveAvailability(s); }  // archive re-runs main
function compactAvailability(s, i) { const send = sendAvailability(s, i); if (!send.enabled) return send; … }
```
The `const x = y(...); if (!x.enabled) return x;` pattern repeats 9 times. The capability-or-reason tail repeats 14 times. In total there are 77 `disabled(` calls.

**Design:**
```ts
type Check = (session: RuntimeSession, input: DashboardCommandInput) => string | undefined;
/** The first failing check's reason disables the action; order is the user-visible precedence. */
function guards(...checks: Check[]): ActionSpec["available"] {
  return (session, input) => { for (const check of checks) { const reason = check(session, input); if (reason !== undefined) return disabled(reason); } return enabled(); };
}
const cap = (name: keyof DashboardCommandCapabilities, reason: string): Check => (_s, i) => i.capabilities?.[name] === true ? undefined : reason;
const notSubagent: Check = s => s.kind === "subagent" ? "unavailable for subagents" : undefined;
const live = (reason = "session is not live"): Check => s => isLive(s) ? undefined : reason;
const bridge = (name, reason): Check[] => [notSubagent, live(), cap(name, reason), hasBridge, deliveryKnown];
const sendAvailability = guards(...bridge("sendMessage", "send transport unavailable"));
const compactAvailability = guards(...bridge("sendMessage", "send transport unavailable"), delivery("idle", "Pi is busy"));
const renameAvailability = guards(notSubagent, live("restart the Pi session before renaming"), ticketOwnsName, cap("renameSession", "rename transport unavailable"));
```
I wrote a full scratch draft of all replaced guards. It is 52 lines, in `/var/folders/qv/sk_v0m693wv67_35qycgzsvw0000gn/T/tmp.ywWwAptCQt/guards.ts`. I checked each guard's order against the original by hand.

**What stays different, and how:**
- Each guard's check order is its argument order, so the precedence of reason strings stays the same. Examples: `backlog` is notSubagent → already-backlog → notClosed; `nextSkill` is bridge → workflow → complete → loaded → idle.
- The guards that use special reasons keep their own one-line checks rather than sharing a flagged helper. `worktree` and `closeIdleSubagents` use different subagent reasons, and `rename` uses a different live reason.
- `bridgeAvailability`'s two-level messageDelivery check becomes one check that returns either "Checking…" or "Reload…".
- `Availability` objects stay byte-identical: `{enabled:true}` and `{enabled:false, reason}`.

**Trap:** `actionSpecs` is a module-level `const` that reads these functions when the module loads. Function declarations hoist, but `const` guards do not. So the guard consts must sit above `slotActionSpecs`/`actionSpecs`, or loading the module throws a TDZ ReferenceError at startup.

**Net lines:** about 136 physical lines replaced by about 55, so about **80 net**.

**Risk:** low. Equivalence proof:
1. Add a temporary test that loops over the existing `buildDashboardCommands` fixtures in `test/` (78 capability usages already exist), across subagent, stopped, closed, backlog, following, constrained, no-bridge, busy and idle cases.
2. Compare `id/enabled/disabledReason` for each command before and after.
3. Also run `test/web-*` for `registryActionRefusal`/`webActions`, which share these reason strings.

**Perf conflicts:** none. `dashboardCommands` in sessions-view.ts is not touched. The per-call cost is a few closure calls, the same as today's nested calls.

## 2. Carry the action name on `DashboardCommand` instead of re-parsing the ID (small)

**Files/functions:**
- sessions-view.ts `executeDashboardCommand` 1412–1425: `slice(prefix)`, 5 `startsWith("x:")` checks and a slot regex.
- dashboard-commands.ts `selectWorkspaceCommands` 295: `id.slice(...).split(":")[0]`.
- `src/web/commands.ts` `actionName()` 91–100.

**Evidence:** three places decode the name back out of `action:<id>:<name>[:suffix]`, and each decodes it differently.

**Design:** add `action?: string` to `DashboardCommand`, set from `spec.name`, `"answer"`, `"dismiss-result"` and `"shortcut"`. Then the switch runs on `command.action` with no prefix or suffix parsing, and `slot-N` becomes `case "slot-1": case "slot-2": …`, or keeps its regex on the name only. `actionName()` keeps its exact-name allowlist (`!rest.includes(":")` rejects unknown suffixed names). So the web change is only `command.action`, plus the evidence and answer special cases, which already exist.

**Kept different:** IDs stay byte-identical, because stale-target protection depends on them. Only the parsing goes away.

**Net:** about 15–20 lines. **Risk:** low. Existing palette, workspace and web action tests cover it.

## 3. Rejected: let the catalog carry the handler so the switch disappears

- `executeDashboardCommand`'s switch already has one line per command: `case "rename": this.startRenameSessionDialog(); return;`. A `Record<name, (cmd) => void>` table, or a `run` field on `ActionSpec`, has the same line count.
- A `run` field on `ActionSpec` would also make `dashboard-commands.ts` depend on `SessionsView`. That is an import cycle, and `web/commands.ts` uses the same catalog without those handlers.
- The real cost sits elsewhere: the prologue and guard handling before the switch (tidy-006 #1) and the thin `startXDialog` wrappers (tidy-006 #3).
- The `view:*` literal table (about 138 lines) was already rejected in wave 1 as style-only.
- Net: about 0. Not worth the indirection.

## 4. Derivable state check (minor)

- `cardScrollSessionId`, `workspaceEvidenceSessionId` and `messageExpandedSessionId` are each "valid only for selected id X", and each is cleared by hand in `renderFrame` 549–560. They could become one `selectionScoped?: { id; cardScroll; evidence; messageExpanded }` object that is dropped when the id changes. That saves about 8–10 lines.
- `dashboardCommands` calls `this.pinState()` 5 times when building `pinState`. That is 1 line saved, and it touches a perf-owned function, so skip it.
- Nothing else in the 100-field class is derivable without a per-frame recompute, which the perf agent owns.

## Why nothing clears 100 lines cleanly

- tidy-006 already takes the four big structural items in sessions-view.ts: async plumbing, header selection, dialog dispatch and the hit map, about 335 lines.
- What is left is a command catalog of explicit, ordered, string-exact ladders, and the guard combinator is the only real structural compression.
- `renderFrame` (224 lines) and `dispatchInput` (188 lines) are long because they are ordered precedence chains: dialog → busy → card panel → conversation → workspace → header → tree keys → catalog. Their order is behavior, and splitting them only moves lines.
- `dashboardCommands`, `commandSessions` and `dashboardProjection` belong to the perf agent.

**Total realistic lines removable beyond tidy-006: about 105 (guards about 80, action name about 18, selection-scoped state about 8).**
