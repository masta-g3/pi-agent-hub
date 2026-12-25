import { interactionTarget, loadSessionInteractionState, loadSessionConversation, submitSessionAnswer, runSessionShortcut, sendSessionMessage, stopSessionRun } from "./session-interaction.js";
import { execFile, spawn } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { appendFile } from "node:fs/promises";
import { plainTerminalText } from "../core/terminal-text.js";
import { ProcessTerminal, TuiMainScreen } from "@earendil-works/pi-tui";
import { errorMessage, readJsonOr, writeJsonAtomic } from "../core/atomic-json.js";
import { uiStatePath } from "../core/paths.js";
import { loadRegistry } from "../core/registry.js";
import { listChangedFiles, readChangedFile } from "./changed-files.js";
import { readHandoffDiff } from "./handoff-diff.js";
import { SessionsController } from "./controller.js";
import { createRegistryMutator, startRefreshLoop, type RefreshLoopHandle } from "./refresh-loop.js";
import { SessionsView } from "../tui/sessions-view.js";
import { MOUSE_DISABLE, MOUSE_ENABLE } from "../tui/mouse.js";
import type { NewFormContext } from "../tui/new-form.js";
import { dashboardThemeForSetting, readDashboardAppearance, effectiveDashboardTheme, loadGlobalThemeCatalog, noColor, saveGlobalPiTheme, type SessionsTheme } from "../tui/theme.js";
import { loadProjectSkillsState, setProjectSkills } from "../skills/attach.js";
import { listSkillPool } from "../skills/catalog.js";
import { loadMcpCatalog, loadProjectMcpState, setProjectMcpServers } from "../mcp/config.js";
import { dashboardFlag, effectiveStallMinutes, effectiveDashboardShortcuts, effectiveDashboardThemePreference, effectiveSkillPoolDirs, effectiveWorktreeDefault, setDashboardFlag, setDashboardThemePreference, setSkillPoolDirs } from "../core/config.js";
import { publishThemeCommand } from "../core/theme-command.js";
import { projectStateCwd } from "../core/multi-repo.js";
import { tmuxChromeFromTheme } from "../core/chrome.js";
import { sessionSection } from "../core/session-bucket.js";
import type { RegistryChange } from "../core/session-undo.js";
import { dashboardFilterFromState, dashboardFilterState, parseDashboardFilter, serializeDashboardFilter } from "../core/dashboard-filter.js";
import { loadRepoHistory, mergeRepoCwds, rankedRepoCwds } from "../core/repo-history.js";
import { loadSessionFavorites, saveSessionFavorite, updateSessionFavorite, renameSessionFavorite, removeSessionFavorite } from "../core/session-favorites.js";
import { attachSessionCommand, cliTuiCommand, configureDashboardStatusBar, configureManagedSessionStatusBar, currentTmuxSession, displayClientMessage, hasTmux, listTmuxClients, realTmuxExec, setDashboardMouse, setSessionAttentionCounts, type TmuxClient } from "../core/tmux.js";
import { createSidePaneLifecycle, type SidePaneLifecycle } from "./side-pane-lifecycle.js";
import { DASHBOARD_SESSION, dashboardEnv } from "./dashboard.js";
import { CLI_FILE, phoneInboxAddress, startWebInbox, stopWebInbox } from "./web-inbox.js";
import { readWebStatuses } from "../core/web-status.js";
import { consumeDashboardAction, type DashboardAction } from "./dashboard-action.js";
import { closeSubagentRows, deleteManagedSession, deleteManagedSubagentSessions } from "./delete-session.js";
import { addManagedSession, configureSessionChrome, createHistoricalFork, type HistoricalForkInput, forkManagedSession, restartManagedSession, restartManagedSessionFresh, sourceCwds } from "./session-lifecycle.js";
import { renameManagedSession, syncManagedSessionStatusBars } from "./session-commands.js";
import { discardWorktreeSession, finishWorktreeSession } from "./worktree-session.js";
import { cleanupRetiredSessionMetadata } from "./state-migration.js";
import { stateSweeper } from "./state-sweep.js";
import { primaryWorktree, sessionWorktrees } from "../core/worktree.js";
import type { ManagedSession, RuntimeSession, SessionClosure } from "../core/types.js";
import { otherRequestCounts } from "../tui/render-model.js";
import { unicode } from "../tui/glyphs.js";
import type { MessageForkResult } from "../tui/message-fork-dialog.js";
import type { CollapsibleSection, ProjectPickerTarget, SessionsViewState } from "../tui/dialog.js";
import { normalizeCockpitOnboarding } from "../tui/cockpit-onboarding.js";
import { activeAttentionRequest, createAttentionDeliveryState, observeAttentionDelivery, routeAttentionDeliveries, type AttentionDeliveryEntry } from "./attention-delivery.js";

export interface AttentionDeliveryEffects {
  dashboardSession: string;
  dashboardPaneId?: string;
  pins: readonly { sessionId: string; paneId: string }[];
  bellEnabled: boolean;
  listClients(): Promise<TmuxClient[]>;
  display(client: string, message: string): Promise<void>;
  ring(): void;
  /** Present only when desktop notifications are enabled. */
  notify?(tty: string, message: string): Promise<void>;
}

export async function dashboardOwnsTmuxSession(
  tmuxEnvironment: string | undefined,
  currentSession: () => Promise<string>,
): Promise<boolean> {
  if (!tmuxEnvironment) return false;
  return currentSession().then((session) => session === DASHBOARD_SESSION).catch(() => false);
}

export function attentionExternalMessage(entries: readonly AttentionDeliveryEntry[]): string {
  const newest = entries[0];
  if (!newest) return "";
  // Unicode in every glyph mode: tmux messages and desktop notifications may not have a Nerd Font.
  const glyph = newest.kind === "blocked" ? unicode.requestBlocked : newest.kind === "ready" ? unicode.requestReady : unicode.requestQuestion;
  const kind = entries.length > 1 ? `${glyph} ${entries.length} NEW` : `${glyph} ${newest.kind.toUpperCase()}`;
  const identity = newest.ownerTitle ? `${newest.title} → ${newest.ownerTitle}` : newest.title;
  return [kind, identity, newest.text, entries.length > 1 ? `+${entries.length - 1} more` : undefined].filter(Boolean).join(" · ");
}

/** OSC 9 desktop notification, shown by terminals such as Ghostty, iTerm2, WezTerm and kitty. */
export function terminalNotification(message: string): string {
  return `\x1b]9;${plainTerminalText(message)}\x07`;
}

export async function deliverAttentionBatch(entries: readonly AttentionDeliveryEntry[], effects: AttentionDeliveryEffects): Promise<void> {
  if (!entries.length) return;
  let clients: TmuxClient[];
  try {
    clients = await effects.listClients();
  } catch {
    return;
  }
  const routed = routeAttentionDeliveries(entries, clients, effects);
  const results = await Promise.allSettled(routed.deliveries.map((delivery) =>
    effects.display(delivery.client.name, attentionExternalMessage(delivery.entries))));
  const delivered = results.some((result) => result.status === "fulfilled");
  const notify = effects.notify;
  if (notify) {
    await Promise.allSettled(routed.deliveries.flatMap((delivery, index) => results[index]?.status === "fulfilled"
      ? [notify(delivery.client.tty, attentionExternalMessage(delivery.entries))]
      : []));
  }
  if (effects.bellEnabled && routed.bellEligible && delivered) {
    try {
      effects.ring();
    } catch {
      // The optional terminal bell must not affect request delivery or refresh health.
    }
  }
}

type AttentionCountWriter = (counts: [tmuxSession: string, count: number][]) => Promise<boolean[]>;

/**
 * Writes a count where this tick's observed `@pi_hub_needs` differs, so a restarted session that lost the option is
 * repaired on the next tick, or where it differs from the last confirmed value, because a queued sync may run on an
 * observation taken before an earlier sync's write landed. `confirmed` holds each session's last written or observed
 * value; shutdown clears every badge in it, including ones an earlier dashboard left. A failed tmux query skips the tick.
 */
export async function syncAttentionCounts(
  state: { confirmed: Map<string, string | undefined> },
  sessions: RuntimeSession[],
  observed: ReadonlyMap<string, string> | undefined,
  set: AttentionCountWriter,
): Promise<void> {
  if (!observed) return;
  const counts = otherRequestCounts(sessions);
  for (const name of state.confirmed.keys()) if (!counts.has(name)) state.confirmed.delete(name);
  const writes: [string, number][] = [];
  for (const [name, count] of counts) {
    const desired = count > 0 ? String(count) : undefined;
    if (observed.get(name) !== desired || (state.confirmed.has(name) && state.confirmed.get(name) !== desired)) writes.push([name, count]);
    else state.confirmed.set(name, desired);
  }
  if (!writes.length) return;
  const landed = await set(writes);
  writes.forEach(([name, count], index) => {
    // After a failed write the badge may still show, so keep any value that says so for the retry and shutdown.
    state.confirmed.set(name, landed[index] ? (count > 0 ? String(count) : undefined) : observed.get(name) ?? state.confirmed.get(name));
  });
}

export async function clearAttentionCounts(state: { confirmed: Map<string, string | undefined> }, set: AttentionCountWriter): Promise<void> {
  const shown = [...state.confirmed].filter(([, value]) => value !== undefined).map(([name]) => name);
  state.confirmed.clear();
  if (shown.length) await set(shown.map((name) => [name, 0]));
}

export function buildNewFormContext(input: { cwd: string; sessions: ManagedSession[]; selected?: ManagedSession; historyCwds?: string[]; worktreeDefault?: boolean }): NewFormContext {
  const selectedCwd = input.selected ? newSessionCwd(input.selected) : input.cwd;
  const selectedExtraCwds = input.selected ? newSessionAdditionalCwds(input.selected) : [];
  const worktreePaths = new Set(input.sessions.flatMap((session) => sessionWorktrees(session).map((worktree) => worktree.path)));
  const registryCwds = input.sessions.flatMap((session) => [newSessionCwd(session), ...newSessionAdditionalCwds(session)]);
  const historyCwds = (input.historyCwds ?? []).filter((cwd) => !worktreePaths.has(cwd));
  const knownCwds = mergeRepoCwds(
    [selectedCwd],
    [input.cwd],
    selectedExtraCwds,
    registryCwds,
    historyCwds,
  );
  return {
    cwd: selectedCwd,
    group: input.selected?.group,
    ...(input.worktreeDefault !== undefined ? { worktreeDefault: input.worktreeDefault } : {}),
    knownCwds,
    ...(selectedExtraCwds.length ? { additionalCwds: selectedExtraCwds } : {}),
  };
}

function newSessionCwd(session: ManagedSession): string {
  return isHubWorktree(session) ? primaryWorktree(session)?.repoRoot ?? session.worktreeRepoRoot ?? session.cwd : session.cwd;
}

function newSessionAdditionalCwds(session: ManagedSession): string[] {
  if (!isHubWorktree(session)) return session.additionalCwds ?? [];
  return sessionWorktrees(session).filter((worktree) => worktree.role !== "primary").map((worktree) => worktree.repoRoot);
}

function isHubWorktree(session: ManagedSession): boolean {
  return session.worktreeOwnedByHub === true && sessionWorktrees(session).length > 0;
}

export function normalizeSessionsViewState(
  value: unknown,
  options: { emptyFleet?: boolean } = {},
): SessionsViewState {
  const missing = value === undefined;
  const saved = value && typeof value === "object" ? value as Partial<SessionsViewState> : {};
  const collapsedSections = Array.isArray(saved.collapsedSections)
    ? [...new Set(saved.collapsedSections.filter((section): section is CollapsibleSection => section === "health" || section === "active" || section === "quiet" || section === "archived"))]
    : [];
  const savedFilter = typeof saved.filter === "string"
    ? parseDashboardFilter(saved.filter)
    : dashboardFilterFromState(saved.filter);
  const filter = savedFilter ? dashboardFilterState(savedFilter) : undefined;
  const cockpitOnboarding = normalizeCockpitOnboarding(saved.cockpitOnboarding)
    ?? (missing && options.emptyFleet ? { cohort: "new" as const, phase: "learning" as const } : undefined);
  const dismissedReleaseCueId = typeof saved.dismissedReleaseCueId === "string"
    && saved.dismissedReleaseCueId.length > 0 && saved.dismissedReleaseCueId.length <= 64
    ? saved.dismissedReleaseCueId
    : undefined;
  return {
    grouping: saved.grouping === "stage" ? "stage" : "project",
    ...(saved.fleetGrouping === "repo" ? { fleetGrouping: "repo" as const } : {}),
    ...(filter ? { filter } : {}),
    ...(collapsedSections.length ? { collapsedSections } : {}),
    ...(cockpitOnboarding ? { cockpitOnboarding } : {}),
    ...(dismissedReleaseCueId ? { dismissedReleaseCueId } : {}),
  };
}

export interface ViewStateWriter {
  save(state: SessionsViewState): void;
  drain(): Promise<void>;
}

export function createViewStateWriter(write: (state: SessionsViewState) => Promise<void>): ViewStateWriter {
  let tail = Promise.resolve();
  let failure: unknown;
  let failed = false;
  return {
    save(state) {
      const snapshot = structuredClone(state);
      tail = tail.then(async () => {
        try {
          await write(snapshot);
        } catch (error) {
          if (!failed) failure = error;
          failed = true;
        }
      });
    },
    async drain() {
      await tail;
      if (failed) throw failure;
    },
  };
}

type DashboardActionView = Pick<SessionsView, "openRenameForTmuxSession" | "completeFullScreenReturn" | "openNextRequest">;

export function applyDashboardAction(view: DashboardActionView, action: DashboardAction): void {
  if (action.action === "rename") view.openRenameForTmuxSession(action.tmuxSession);
  else if (action.action === "next-request") view.openNextRequest(action.tmuxSession);
  else view.completeFullScreenReturn(action.key);
}

export async function processDashboardAction(
  view: DashboardActionView,
  action: DashboardAction,
  refresh: () => Promise<void>,
): Promise<void> {
  if (action.action === "return") {
    applyDashboardAction(view, action);
    await refresh();
    return;
  }
  await refresh();
  applyDashboardAction(view, action);
}

export function restartAllTargets(sessions: ManagedSession[]): ManagedSession[] {
  return sessions.filter((session) => session.kind !== "subagent" && sessionSection(session) === "active");
}

export function liveChromeTargets(sessions: ManagedSession[]): ManagedSession[] {
  return sessions.filter((session) => session.status !== "stopped" && session.status !== "error");
}

export interface ThemeRefreshLoopOptions {
  initialTheme: SessionsTheme;
  load: () => Promise<SessionsTheme>;
  apply: (theme: SessionsTheme) => void;
  suspended?: () => boolean;
  intervalMs?: number;
}

export function startThemeRefreshLoop(options: ThemeRefreshLoopOptions): () => void {
  let activeThemeKey = themeKey(options.initialTheme);
  let inFlight: Promise<void> | undefined;
  let stopped = false;
  const run = () => {
    if (stopped || inFlight || options.suspended?.()) return;
    inFlight = (async () => {
      try {
        const nextTheme = await options.load();
        if (stopped || options.suspended?.()) return;
        const nextThemeKey = themeKey(nextTheme);
        if (nextThemeKey === activeThemeKey) return;
        activeThemeKey = nextThemeKey;
        options.apply(nextTheme);
      } catch {
        // Keep the last good theme if settings/theme files are mid-write.
      }
    })().finally(() => { inFlight = undefined; });
  };
  // Appearance polling spawns `defaults`; a light/dark switch may take this long to reach the dashboard.
  const timer = setInterval(run, options.intervalMs ?? 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

function themeKey(theme: SessionsTheme): string {
  return JSON.stringify(theme);
}

export interface PersistDashboardThemeDeps {
  savePi(setting: string): Promise<void>;
  savePreference(preference: { syncPi: boolean; theme?: string }): Promise<void>;
  publish(setting: string): Promise<void>;
}

export async function persistDashboardThemeSelection(setting: string, syncPi: boolean, deps: PersistDashboardThemeDeps): Promise<void> {
  if (syncPi) await deps.savePi(setting);
  try {
    await deps.savePreference({ syncPi, ...(syncPi ? {} : { theme: setting }) });
  } catch (error) {
    if (syncPi) throw new Error(`Pi default changed; Hub preference not saved: ${errorMessage(error)}`);
    throw error;
  }
  if (syncPi) await deps.publish(setting);
}

/**
 * Sends once outside the registry queue, which would hold keys and refreshes for the whole send; the engine locks the
 * registry itself. The refresh then only loads the new row, so its failure keeps the result: calling the send failed
 * would invite a duplicate. After dispatch a throw proves nothing, so it is unconfirmed.
 */
export async function forkFromMessage(
  input: HistoricalForkInput,
  refresh: () => Promise<unknown>,
  create: (input: HistoricalForkInput) => Promise<MessageForkResult> = createHistoricalFork,
): Promise<MessageForkResult> {
  const result = await create(input).catch((error: unknown): MessageForkResult => ({ status: "unconfirmed", reason: errorMessage(error) }));
  // The restarted refresh loop reports a failing refresh itself.
  await refresh().catch(() => {});
  return result;
}

/** Every Archive choice shares one guarded pin cleanup; it never stops Pi or running children, and the controller ends failed and stopped ones. */
export async function archiveDashboardSession(
  controller: Pick<SessionsController, "closeSession" | "moveSessionToBucket">,
  detach: (tmuxSession: string) => Promise<unknown>,
  sessionId: string,
  closure: SessionClosure | undefined,
  expected: { piSessionId?: string },
): Promise<RegistryChange | undefined> {
  const session = (await loadRegistry()).sessions.find((item) => item.id === sessionId);
  // Validate latest saved identity before detaching; the controller rechecks before mutation.
  if (!session || session.kind === "subagent" || session.closure !== undefined
    || (expected.piSessionId !== undefined && session.piSessionId !== expected.piSessionId)) throw new Error("target changed; archive cancelled");
  await detach(session.tmuxSession);
  return closure ? controller.closeSession(sessionId, closure, expected) : controller.moveSessionToBucket(sessionId, "archived", undefined, expected);
}

/** Archived session ids, seeded at startup so only archives made after it count. */
export function archivedSessionIds(sessions: readonly ManagedSession[]): Set<string> {
  return new Set(sessions.filter((session) => sessionSection(session) === "archived").map((session) => session.id));
}

/**
 * Pins of sessions archived since the last refresh, elsewhere such as the phone: the dashboard's own Archive already
 * closed its pin. Only a pane that was already open at the last refresh counts, so a pin opened after the archive,
 * or in the same interval, stays; the queued close re-checks that exact pane.
 */
export function newlyArchivedPins(
  previous: { archived: ReadonlySet<string>; paneIds: ReadonlySet<string> },
  current: ReadonlySet<string>,
  pins: readonly { sessionId: string; tmuxSession: string; paneId: string }[],
): { tmuxSession: string; paneId: string }[] {
  return pins.filter((pin) => current.has(pin.sessionId) && !previous.archived.has(pin.sessionId) && previous.paneIds.has(pin.paneId))
    .map(({ tmuxSession, paneId }) => ({ tmuxSession, paneId }));
}

/** Recreates the dashboard from the return keys; runs this CLI file, never a `pi-hub` found on the tmux PATH. */
export const DASHBOARD_TUI_COMMAND = cliTuiCommand({ nodePath: process.execPath, cliPath: CLI_FILE });

export async function runTui(): Promise<void> {
  const cwd = process.cwd();
  await cleanupRetiredSessionMetadata();
  const controller = new SessionsController();
  let view!: SessionsView;
  let webPorts: number[] = [];
  let webStatusError: string | undefined;
  /** A passive read: a failure shows once and reads as off, so attention and pin bookkeeping still run. */
  const readWebPorts = async () => {
    try {
      webPorts = (await readWebStatuses()).map((status) => status.port);
      webStatusError = undefined;
    } catch (error) {
      webPorts = [];
      const message = `web app status: ${errorMessage(error)}`;
      // Before the view exists the message waits for the next refresh.
      if (view && message !== webStatusError) {
        view.setMessage(message);
        webStatusError = message;
      }
    }
  };
  // The startup reads are independent, so they run together; the theme selection below waits on its three inputs.
  const [
    initialAppearance, themeCatalog, initialThemePreference,
    dashboardShortcuts, siteLinks, initialAttentionBell, initialFollowDefault, stallMinutes, initialWebAutostart,
    attentionNotifyEnabled, worktreeDefault, initialSkillPoolDirs, initialSkillPool, mcpCatalog, repoHistory, ownsDashboardTmux,
  ] = await Promise.all([
    noColor() ? "dark" as const : readDashboardAppearance(),
    noColor() ? { options: [], diagnostics: [] } : loadGlobalThemeCatalog(),
    effectiveDashboardThemePreference(),
    effectiveDashboardShortcuts(),
    dashboardFlag("siteLinks"),
    dashboardFlag("attentionBell"),
    dashboardFlag("followDefault"),
    effectiveStallMinutes(),
    dashboardFlag("webAutostart"),
    dashboardFlag("attentionNotify"),
    effectiveWorktreeDefault(),
    effectiveSkillPoolDirs(),
    listSkillPool(),
    loadMcpCatalog(),
    loadRepoHistory(),
    dashboardOwnsTmuxSession(process.env.TMUX, () => currentTmuxSession(realTmuxExec)),
    controller.refresh(),
  ]);
  let terminalAppearance = initialAppearance;
  let themePreference = initialThemePreference;
  let dashboardTheme = noColor()
    ? dashboardThemeForSetting(themeCatalog, "dark", terminalAppearance)
    : await effectiveDashboardTheme(themeCatalog, themePreference, terminalAppearance);
  const theme = dashboardTheme.theme;
  let currentTheme = theme;
  let themePreviewActive = false;
  let sidePanes: SidePaneLifecycle | undefined;
  const syncDashboardChrome = (nextTheme: SessionsTheme) => {
    if (!process.env.TMUX || noColor()) return;
    void configureDashboardStatusBar({
      name: DASHBOARD_SESSION,
      cwd,
      theme: nextTheme,
      visible: sidePanes?.snapshot().dashboardStatusVisible ?? true,
    }).catch(() => {});
  };
  syncDashboardChrome(theme);
  const terminal = new ProcessTerminal();
  const tui = new TuiMainScreen(terminal, false);
  let attentionBellEnabled = initialAttentionBell;
  let followDefaultEnabled = initialFollowDefault;
  let webAutostartEnabled = initialWebAutostart;
  let skillPoolDirs = initialSkillPoolDirs;
  let skillPool = initialSkillPool;
  let historyCwds = rankedRepoCwds(repoHistory.repos);
  // Read just before the onboarding write below, so another dashboard's save is not overwritten with defaults.
  const savedViewState = await readJsonOr<unknown | undefined>(uiStatePath(), undefined);
  const initialViewState = normalizeSessionsViewState(savedViewState, { emptyFleet: controller.snapshot().sessions.length === 0 });
  const restoredFilter = initialViewState.filter ? dashboardFilterFromState(initialViewState.filter) : undefined;
  if (restoredFilter) controller.setFilter(serializeDashboardFilter(restoredFilter));
  const viewStateWriter = createViewStateWriter((state) => writeJsonAtomic(uiStatePath(), state));
  if (savedViewState === undefined && initialViewState.cockpitOnboarding) {
    viewStateWriter.save(initialViewState);
    await viewStateWriter.drain();
  }
  let stopLoop: RefreshLoopHandle | undefined;
  let stopThemeLoop: (() => void) | undefined;
  let stopActionLoop: (() => Promise<void>) | undefined;
  let stopped = false;
  // Late, as before: the one-shot web autostart below decides from this probe.
  await readWebPorts();
  let attentionState = createAttentionDeliveryState(controller.snapshot().sessions, Date.now(), controller.lastRefresh.failures);
  const currentAttentionRequestId = (sessionId: string) => {
    const entry = activeAttentionRequest(attentionState, sessionId);
    return entry && Date.now() < entry.expiresAt ? entry.requestId : undefined;
  };
  const attentionCounts = { confirmed: new Map<string, string | undefined>() };
  const writeAttentionCounts: AttentionCountWriter = (counts) => setSessionAttentionCounts(counts, realTmuxExec);
  let attentionCountSync = Promise.resolve();
  let lastSeen = { archived: archivedSessionIds(controller.snapshot().registry.sessions), paneIds: new Set<string>() };
  const sweepState = stateSweeper();
  const afterRefresh = async () => {
    void view.refreshInteraction();
    // Beside archive pruning: at most hourly, off the refresh path, so a slow probe never delays a tick.
    void sweepState().catch((error: unknown) => view.setMessage(`State cleanup failed: ${errorMessage(error)}`));
    await readWebPorts();
    const refreshed = controller.lastRefresh;
    const observation = observeAttentionDelivery(attentionState, controller.snapshot().sessions, refreshed.at, refreshed.failures);
    attentionState = observation.state;
    view.setAttentionAnnouncements(observation.active);
    if (!ownsDashboardTmux) return;
    // Only the Hub dashboard's own pins close; queued on the side-pane lifecycle, which re-checks the live pane.
    const archived = archivedSessionIds(controller.snapshot().registry.sessions);
    const pins = sidePanes?.snapshot().pins ?? [];
    for (const pin of newlyArchivedPins(lastSeen, archived, pins)) void sidePanes?.detach(pin.tmuxSession, pin.paneId).catch(() => {});
    lastSeen = { archived, paneIds: new Set(pins.map((pin) => pin.paneId)) };
    // Registry mutations also refresh outside the loops; serialize writes so shutdown can drain them before clearing.
    if (!stopped) {
      const sessions = controller.snapshot().sessions;
      const observed = controller.observedAttentionOptions;
      attentionCountSync = attentionCountSync.then(() => syncAttentionCounts(attentionCounts, sessions, observed, writeAttentionCounts));
    }
    await attentionCountSync;
    if (!observation.fresh.length) return;
    await deliverAttentionBatch(observation.fresh, {
      dashboardSession: DASHBOARD_SESSION,
      dashboardPaneId: process.env.TMUX_PANE,
      pins: sidePanes?.snapshot().pins ?? [],
      bellEnabled: attentionBellEnabled,
      listClients: () => listTmuxClients(realTmuxExec),
      display: (client, message) => displayClientMessage(client, message, realTmuxExec),
      ring: () => terminal.write("\x07"),
      // Writing to the client tty reaches the outer terminal even when the dashboard pane is hidden.
      ...(attentionNotifyEnabled ? { notify: (tty: string, message: string) => appendFile(tty, terminalNotification(message)) } : {}),
    });
  };
  const reportRefreshFailure = (message: string | undefined) => view?.setRefreshFailure(message);
  const refreshDashboard = async () => {
    await controller.refresh();
    await afterRefresh();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    view?.disposeInteraction();
    stopThemeLoop?.();
    const actionDrain = stopActionLoop?.() ?? Promise.resolve();
    const refreshDrain = stopLoop?.stop() ?? Promise.resolve();
    const countDrain = ownsDashboardTmux
      ? Promise.all([refreshDrain, actionDrain]).then(() => attentionCountSync).then(() => clearAttentionCounts(attentionCounts, writeAttentionCounts))
      : Promise.resolve();
    const finish = () => {
      terminal.write(MOUSE_DISABLE);
      tui.stop();
    };
    void Promise.all([sidePanes?.stop() ?? Promise.resolve(), actionDrain, countDrain])
      .finally(() => viewStateWriter.drain())
      .then(() => process.env.TMUX ? setDashboardMouse({ name: DASHBOARD_SESSION, enabled: false }).catch(() => {}) : undefined)
      .finally(finish);
  };
  const mutateRegistry = createRegistryMutator({
    async pause() {
      const loop = stopLoop;
      stopLoop = undefined;
      await loop?.stop();
    },
    resume(refreshed) {
      if (!stopped) stopLoop = startRefreshLoop(controller, tui, afterRefresh, reportRefreshFailure, !refreshed);
    },
    async refresh() {
      await refreshDashboard();
      reportRefreshFailure(controller.observationFailure);
    },
    render: () => tui.requestRender(),
  });
  sidePanes = createSidePaneLifecycle({
    dashboardSession: DASHBOARD_SESSION,
    dashboardCwd: cwd,
    dashboardCommand: DASHBOARD_TUI_COMMAND,
    dashboardEnv,
    ownPane: () => process.env.TMUX_PANE,
    insideTmux: () => Boolean(process.env.TMUX),
    // Runtime rows: pin focus reads a request the row shows, as Enter does.
    sessions: () => controller.snapshot().sessions,
    selectedSessionId: () => view?.selectedSessionTarget,
    revealSession: (sessionId) => view.revealSession(sessionId),
    touchSession: (sessionId, read) => mutateRegistry(() => controller.touchSession(sessionId, Date.now(), read)),
    activeAttentionRequestId: currentAttentionRequestId,
    configureManagedSession: configureSessionChrome,
    syncManagedSessionStatusBars,
    currentChrome: () => tmuxChromeFromTheme(currentTheme),
    render: () => tui.requestRender(),
    exec: realTmuxExec,
  });
  const skillPickerItems = async (projectCwd: string) => {
    const state = await loadProjectSkillsState(projectCwd);
    const enabledSkillNames = new Set(state.attached.map((skill) => skill.name));
    return skillPool.map((skill) => ({ name: skill.name, enabled: enabledSkillNames.has(skill.name) }));
  };
  const applyDashboardThemeLocal = (nextTheme: SessionsTheme) => {
    currentTheme = nextTheme;
    view.setTheme(nextTheme);
    syncDashboardChrome(nextTheme);
    sidePanes?.refreshPanelChrome();
    tui.invalidate();
    tui.requestRender();
  };
  const applyThemeToLiveManagedChrome = async (nextTheme: SessionsTheme) => {
    const paneledSessions = new Set(sidePanes?.snapshot().pins.map((pin) => pin.tmuxSession) ?? []);
    for (const session of liveChromeTargets(controller.snapshot().registry.sessions)) {
      await configureManagedSessionStatusBar({
        name: session.tmuxSession,
        title: session.title,
        cwd: session.cwd,
        theme: nextTheme,
        visible: !paneledSessions.has(session.tmuxSession),
      }).catch(() => {});
    }
  };
  // The user's own open, pin focus, answer, and send count as session activity for recency ordering.
  const touchSession = (sessionId: string) => mutateRegistry(() => controller.touchSession(sessionId));
  const touchByTmuxSession = async (tmuxSession: string) => {
    const session = controller.snapshot().sessions.find((row) => row.tmuxSession === tmuxSession);
    if (session) await touchSession(session.id);
  };
  view = new SessionsView(controller, stop, {
    interactionTarget,
    readHandoffDiff,
    changedFiles: { list: listChangedFiles, read: readChangedFile },
    openHandoffSite: siteLinks ? "link" : address => new Promise<void>((resolve, reject) => {
      const opener = process.platform === "darwin" ? "open" : "xdg-open";
      execFile(opener, [address], { timeout: 5000 }, error => error ? reject(error) : resolve());
    }),
    loadInteractionState: loadSessionInteractionState,
    loadConversation: loadSessionConversation,
    submitAnswer: submitSessionAnswer,
    requestRender: () => tui.requestRender(),
    initialViewState,
    saveViewState(state) { viewStateWriter.save(state); },
    async attachOutsideTmux(tmuxSession) {
      await touchByTmuxSession(tmuxSession);
      stop();
      const attach = attachSessionCommand(tmuxSession);
      spawn(attach.command, attach.args, { stdio: "inherit" });
    },
    // The handoff records the touch and any read in one registry write.
    switchInsideTmux: (tmuxSession) => sidePanes!.handoff(tmuxSession),
    pinSidePane: (sessionId) => sidePanes!.pin(sessionId),
    assignSidePaneSlot: (sessionId, slot) => sidePanes!.assign(sessionId, slot),
    focusSidePaneSlot: async (slot) => {
      const pinned = sidePanes!.snapshot().pins.find((pin) => pin.slot === slot)?.sessionId;
      if (pinned) await touchSession(pinned);
      return sidePanes!.focus(slot);
    },
    focusPinnedSession: async (sessionId) => {
      await touchSession(sessionId);
      return sidePanes!.focusPinnedSession(sessionId);
    },
    closeSidePane: (sessionId) => sidePanes!.close(sessionId),
    resizeSidePane: (delta) => sidePanes!.resize(delta),
    focusSidePaneDirection: (direction) => sidePanes!.focusDirection(direction),
    returnToCockpit: () => sidePanes!.returnToCockpit(),
    followSidePane: (sessionId) => sidePanes!.follow(sessionId),
    unfollowSidePane: () => sidePanes!.unfollow(),
    retargetFollow: (sessionId) => sidePanes!.retarget(sessionId),
    fullWindow: (on) => sidePanes!.fullWindow(on),
    focusFollow: async (sessionId) => {
      await touchSession(sessionId);
      return sidePanes!.focusFollow(sessionId);
    },
    sidePaneState() {
      const state = sidePanes!.snapshot();
      return {
        slots: [1, 2, 3, 4].map((slot) => state.pins.find((pin) => pin.slot === slot)?.sessionId),
        ...(state.activeSessionId ? { activeSessionId: state.activeSessionId } : {}),
        capacity: state.capacity,
        constrained: state.constrained,
        hidden: state.hidden,
        following: state.following,
        splitPercent: state.splitPercent,
        ...(state.dashboardFocus ? { dashboardFocus: state.dashboardFocus } : {}),
      };
    },
    refreshStatusEvidence() {
      return stopLoop?.refresh() ?? refreshDashboard();
    },
    restart: (sessionId) => mutateRegistry(() => restartManagedSession(sessionId)),
    restartNew: (sessionId) => mutateRegistry(() => restartManagedSessionFresh(sessionId)),
    restartAll() {
      return mutateRegistry(async () => {
        const sessions = restartAllTargets(controller.snapshot().registry.sessions);
        for (const session of sessions) await restartManagedSession(session.id);
      });
    },
    deleteSession(sessionId) {
      return mutateRegistry(async () => {
        const deleted = await deleteManagedSession(sessionId);
        controller.removeSession(deleted.id);
      });
    },
    closeSubagents: (sessionId) => mutateRegistry(async () => { await deleteManagedSubagentSessions(sessionId); }),
    closeIdleSubagents: (sessionIds) => mutateRegistry(async () => { await closeSubagentRows(sessionIds); }),
    discardWorktree: (sessionId) => mutateRegistry(async () => { await discardWorktreeSession(sessionId); }),
    createSession(input) {
      return mutateRegistry(async () => {
        const created = await addManagedSession(input);
        historyCwds = mergeRepoCwds(sourceCwds(input, created), historyCwds);
        return created.id;
      });
    },
    finishWorktree: (sessionId) => mutateRegistry(async () => { await finishWorktreeSession(sessionId); }),
    forkSession: (sourceSessionId, input) => mutateRegistry(async () => (await forkManagedSession(sourceSessionId, input)).id),
    forkFromMessage: (input) => forkFromMessage(input, () => mutateRegistry(async () => {})),
    changeGroup: (sessionId, group) => mutateRegistry(() => controller.moveSessionToGroup(sessionId, group)),
    archiveSession: (sessionId, closure, expected) => mutateRegistry(() => archiveDashboardSession(controller, (tmuxSession) => sidePanes!.detach(tmuxSession), sessionId, closure, expected)),
    backlogSession: (sessionId) => mutateRegistry(() => controller.moveSessionToBucket(sessionId, "backlog")),
    restoreSession: (sessionId) => mutateRegistry(() => controller.restoreSessionBucket(sessionId)),
    undoChange: (undo) => mutateRegistry(() => controller.undoChange(undo)),
    renameSession(sessionId, title) {
      return renameManagedSession(sessionId, title);
    },
    syncPiName(sessionId) {
      let result: Awaited<ReturnType<SessionsController["syncPiName"]>> | undefined;
      return mutateRegistry(async () => { result = await controller.syncPiName(sessionId); }).then(() => result ?? { status: "unavailable" });
    },
    renameGroup: (from, to) => mutateRegistry(() => controller.renameGroup(from, to)),
    sendMessage: sendSessionMessage,
    stopTurn: stopSessionRun,
    afterInteractionWrite: (target) => touchSession(target.managedId),
    dashboardShortcuts,
    stallMinutes,
    async runDashboardShortcut(sessionId, shortcut) {
      const session = controller.snapshot().sessions.find(row => row.id === sessionId);
      const target = session && interactionTarget(session);
      if (!target) throw new Error("Restart this session to enable guarded commands");
      await runSessionShortcut(target, shortcut.key, shortcut.send);
    },
    acknowledgeSession: (sessionId, requestId, dismiss) => mutateRegistry(() => controller.acknowledgeSession(sessionId, Date.now(), requestId, dismiss)),
    snoozeRequest: (sessionId, until, expected) => mutateRegistry(() => controller.snoozeRequest(sessionId, until, expected)),
    wakeRequest: (sessionId, expected) => mutateRegistry(() => controller.wakeRequest(sessionId, expected)),
    attentionDelivery: {
      attentionBellEnabled: () => attentionBellEnabled,
      async setAttentionBell(enabled) {
        await setDashboardFlag("attentionBell", enabled);
        attentionBellEnabled = enabled;
      },
    },
    webInbox: {
      ports: () => webPorts,
      async start() {
        const status = await startWebInbox();
        await readWebPorts();
        return status;
      },
      async stop() {
        const stopped = await stopWebInbox();
        await readWebPorts();
        return stopped;
      },
      autostart: () => webAutostartEnabled,
      async setAutostart(enabled) {
        await setDashboardFlag("webAutostart", enabled);
        webAutostartEnabled = enabled;
      },
      address: () => phoneInboxAddress(),
      ...(process.platform === "darwin" ? {
        openAddress: (address: string) => new Promise<void>((resolve, reject) => {
          execFile("open", [address], (error) => (error ? reject(error) : resolve()));
        }),
      } : {}),
    },
    followPreference: {
      followDefault: () => followDefaultEnabled,
      async setFollowDefault(enabled) {
        await setDashboardFlag("followDefault", enabled);
        followDefaultEnabled = enabled;
      },
    },
    favorites: {
      load: () => loadSessionFavorites(),
      save: (name, cwds, instructions) => saveSessionFavorite(name, cwds, undefined, instructions),
      update: (id, cwds) => updateSessionFavorite(id, cwds),
      rename: (id, name, instructions) => renameSessionFavorite(id, name, undefined, instructions),
      remove: (id) => removeSessionFavorite(id),
    },
    isDirectory(path) {
      return statSync(resolve(path), { throwIfNoEntry: false })?.isDirectory() ?? false;
    },
    newFormContext() {
      return buildNewFormContext({
        cwd: process.cwd(),
        sessions: controller.snapshot().registry.sessions,
        selected: controller.selected(),
        historyCwds,
        worktreeDefault,
      });
    },
    async skills(target) {
      return skillPickerItems(resolveProjectPickerTarget(target, controller.snapshot().registry.sessions));
    },
    pickerTarget() {
      const selected = controller.selected();
      return selected
        ? { sessionId: selected.id, projectCwd: projectStateCwd(selected) }
        : { projectCwd: cwd };
    },
    skillPoolDir() {
      return skillPoolDirs[0];
    },
    skillPoolDirExtraCount() {
      return Math.max(0, skillPoolDirs.length - 1);
    },
    async saveSkillPoolDir(dir, target) {
      const projectCwd = resolveProjectPickerTarget(target, controller.snapshot().registry.sessions);
      await setSkillPoolDirs([dir]);
      skillPoolDirs = await effectiveSkillPoolDirs();
      skillPool = await listSkillPool();
      return skillPickerItems(projectCwd);
    },
    async applySkills(items, target) {
      const projectCwd = resolveProjectPickerTarget(target, controller.snapshot().registry.sessions);
      await setProjectSkills(projectCwd, items.flatMap((item) => {
        const skill = skillPool.find((entry) => entry.name === item.name);
        return skill ? [{ name: item.name, sourcePath: skill.path, enabled: item.enabled }] : [];
      }));
    },
    async mcpServers(target) {
      const state = await loadProjectMcpState(resolveProjectPickerTarget(target, controller.snapshot().registry.sessions));
      const enabled = new Set(state.enabledServers);
      return Object.keys(mcpCatalog.servers).sort().map((name) => ({ name, enabled: enabled.has(name) }));
    },
    async applyMcpServers(items, target) {
      const projectCwd = resolveProjectPickerTarget(target, controller.snapshot().registry.sessions);
      await setProjectMcpServers(projectCwd, items.filter((item) => item.enabled).map((item) => item.name));
    },
    async themeSettings() {
      terminalAppearance = await readDashboardAppearance();
      themePreference = await effectiveDashboardThemePreference();
      dashboardTheme = await effectiveDashboardTheme(themeCatalog, themePreference, terminalAppearance);
      return {
        names: themeCatalog.options.map((option) => option.name),
        setting: dashboardTheme.setting,
        syncPi: themePreference.syncPi,
      };
    },
    previewDashboardTheme(setting) {
      themePreviewActive = true;
      applyDashboardThemeLocal(dashboardThemeForSetting(themeCatalog, setting, terminalAppearance).theme);
    },
    cancelDashboardTheme(setting) {
      applyDashboardThemeLocal(dashboardThemeForSetting(themeCatalog, setting, terminalAppearance).theme);
      themePreviewActive = false;
    },
    async applyDashboardTheme(setting, syncPi) {
      const next = dashboardThemeForSetting(themeCatalog, setting, terminalAppearance);
      await persistDashboardThemeSelection(setting, syncPi, {
        savePi: (value) => saveGlobalPiTheme(value),
        savePreference: (preference) => setDashboardThemePreference(preference),
        publish: (value) => publishThemeCommand(value, next.name).then(() => {}),
      });
      themePreference = { syncPi, ...(syncPi ? {} : { theme: setting }) };
      dashboardTheme = next;
      applyDashboardThemeLocal(next.theme);
      if (syncPi) await applyThemeToLiveManagedChrome(next.theme);
      themePreviewActive = false;
    },
    copy(text) {
      if (process.platform !== "darwin") return;
      const child = spawn("pbcopy", [], { stdio: ["pipe", "ignore", "ignore"] });
      child.on("error", () => {});
      child.stdin.on("error", () => {});
      child.stdin.end(text);
    },
    terminalRows: () => terminal.rows,
  }, theme);
  stopThemeLoop = noColor() ? undefined : startThemeRefreshLoop({
    initialTheme: theme,
    // Another pane in the window has the keyboard: the next poll after focus returns picks up any change.
    suspended: () => themePreviewActive || sidePanes?.snapshot().dashboardFocus === "unfocused",
    async load() {
      terminalAppearance = await readDashboardAppearance();
      themePreference = await effectiveDashboardThemePreference();
      dashboardTheme = await effectiveDashboardTheme(themeCatalog, themePreference, terminalAppearance);
      return dashboardTheme.theme;
    },
    apply(nextTheme) {
      applyDashboardThemeLocal(nextTheme);
      sidePanes?.sync();
    },
  });
  stopActionLoop = startDashboardActionLoop(async () => {
    if (view.conversationWorking || view.hasAnimatingSelectedRow) tui.requestRender();
    const action = await consumeDashboardAction();
    if (!action) return;
    await processDashboardAction(view, action, refreshDashboard);
    tui.requestRender();
  });
  sidePanes.start();
  tui.addChild(view);
  tui.setFocus(view);
  terminal.write("\x1b[2J\x1b[H");
  tui.start();
  terminal.write(MOUSE_ENABLE);
  if (process.env.TMUX) void setDashboardMouse({ name: DASHBOARD_SESSION, enabled: true }).catch(() => {});
  stopLoop = startRefreshLoop(controller, tui, afterRefresh, reportRefreshFailure);
  // Once per dashboard start; a server that exits later is not restarted. A failure only shows a message.
  if (webAutostartEnabled && !webPorts.length && await hasTmux(realTmuxExec)) {
    void startWebInbox().then(readWebPorts).catch((error: unknown) => {
      view.setMessage(`web app: ${errorMessage(error)}`);
    }).finally(() => tui.requestRender());
  }
}

export function startDashboardActionLoop(processAction: () => Promise<void>, intervalMs = 250): () => Promise<void> {
  let inFlight: Promise<void> | undefined;
  let stopped = false;
  const run = () => {
    if (stopped || inFlight) return;
    inFlight = processAction().catch(() => {}).finally(() => { inFlight = undefined; });
  };
  const timer = setInterval(run, intervalMs);
  run();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
}

export function resolveProjectPickerTarget(target: ProjectPickerTarget, sessions: readonly ManagedSession[]): string {
  if (!target.sessionId) return target.projectCwd;
  const session = sessions.find((item) => item.id === target.sessionId);
  if (!session || projectStateCwd(session) !== target.projectCwd) throw new Error("picker target is no longer available");
  return target.projectCwd;
}
