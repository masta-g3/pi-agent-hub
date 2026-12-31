import type { StartPlace } from "../core/new-session.js";
import type { KeptText } from "./question-dialog.js";
import { historicalForkSource } from "../core/registry.js";
import type { UsageData } from "../core/usage.js";
import { boardDockRows, boardShape } from "./board-geometry.js";
import { glyphs, worktreeGlyph } from "./glyphs.js";
import { basename, dirname, parse, resolve, sep } from "node:path";
import { sessionClosure, type SessionSection } from "../core/session-bucket.js";
import { parseDashboardFilter } from "../core/dashboard-filter.js";
import { declaredRun, foldedWord, foldsAway, handoffEvidence, helperLead, helperSplit, isCompacting, longCall, orchestrates, outcomeHeadline, runCount, runTally, waitingForHelpers, type HandoffEvidence, type HelperLead, type HelperWait } from "../core/row-lead.js";
import { effectiveSnooze, runningQuestion, unreadReply, visibleAttention } from "../core/unread.js";
import { wakeTime } from "../core/snooze.js";
import { failedTurn, turnEndOf } from "../core/turn.js";
import { contextPercent } from "../core/heartbeat.js";
import { ticketDisplay } from "../core/ticket-display.js";
import { runView, type RunnerFacts, type RunView, type StallMinutes } from "../core/run-view.js";
import { createSessionTreeIndex, listedParent, orderedSessionRows, sessionDepth, type SessionTreeIndex } from "../core/session-tree.js";
import { primaryWorktree } from "../core/worktree.js";
import { effectiveWorktreeLifecycle, worktreeMarker } from "../core/worktree-lifecycle.js";
import type { HelperEnd, HelperEnding, PiAgentHubContextV1, RuntimeSession, HeartbeatModel, SessionActivity, SessionAttention, SessionProgress, SessionSpend, SessionClosure, SessionStatus, TurnEnd, WorkflowLens, WorkflowRuntimeSnapshot, WorkflowSnapshot, WorktreeLifecycleSnapshot } from "../core/types.js";
import { archiveSectionRows, effectiveSessionLifecycle } from "./archive-section.js";
import { ageLabel } from "./age.js";
import type { LastWords } from "../core/conversation.js";
import type { CollapsibleSection } from "./dialog.js";
import type { TextInputState } from "./text-input.js";
import type { QueuedMessages } from "../core/prompt.js";
import { dashboardFooter, followDashboardFooter, pinnedDashboardFooter, type WorkspaceCommandSelection } from "./dashboard-commands.js";
import { coachingActive, guidanceCue, type CockpitOnboardingState } from "./cockpit-onboarding.js";

export type CockpitTier = "needs-you" | "health" | "new" | "active" | "quiet" | "archived";

export type CockpitPlacementReason =
  | { kind: "archived"; ownerId: string; ownerTitle: string }
  | { kind: "explicit-attention"; ownerId: string; ownerTitle: string; attentionKind: SessionAttention["kind"] }
  | { kind: "owner-error"; ownerId: string; ownerTitle: string }
  | { kind: "owner-turn-failed"; ownerId: string; ownerTitle: string }
  | { kind: "unopened"; ownerId: string; ownerTitle: string }
  | { kind: "owner-active"; ownerId: string; ownerTitle: string; status: "starting" | "running" }
  | { kind: "descendant-active"; ownerId: string; ownerTitle: string; driverId: string; driverTitle: string; status: "starting" | "running" }
  | { kind: "unread-reply"; ownerId: string; ownerTitle: string }
  | { kind: "quiet"; ownerId: string; ownerTitle: string };

export interface RenderSession {
  id: string;
  cockpitTier: CockpitTier;
  cockpitOwnerId: string;
  cockpitPlacement: CockpitPlacementReason;
  title: string;
  repoCount: number;
  repoKey: string;
  repoLabel: string;
  group: string;
  section: SessionSection;
  closure?: SessionClosure;
  archivedAge?: string;
  activityAge?: string;
  /** `Later 14:30`: the deferred request's wake time, shown in the age slot while it is deferred. */
  laterAt?: string;
  /** How long Pi has not reported while its pane lives; absent while it reports or its pane is gone. */
  notReportingAge?: string;
  status: SessionStatus;
  statusEvidence?: RuntimeSession["statusEvidence"];
  displayStatus: "running" | "waiting" | "idle" | "error" | "stopped";
  symbol: string;
  selected: boolean;
  error?: string;
  /** How the last turn ended when it did not finish; a failed one reads as a fault everywhere but for its actions. */
  turnEnd?: TurnEnd;
  kind: "main" | "subagent";
  depth: number;
  parentId?: string;
  agentName?: string;
  taskPreview?: string;
  /** Subagents only: what their card adds. `repoName` and `runAge` are their own, not their owner's. */
  helper?: { lead?: HelperLead; parent?: string; agent?: string; task?: string; spend?: SessionSpend; repoName: string; ended?: HelperEnd; endedAge?: string; runAge?: string };
  context?: PiAgentHubContextV1;
  ticketId?: string;
  ticketSubtitle?: string;
  ticketDescription?: string;
  attention?: SessionAttention;
  /** A running subagent's open question, for its row alone; see `runningQuestion()`. */
  question?: SessionAttention;
  /** The start of its unread reply, once read; see `unreadReply()`. */
  reply?: string;
  /** Explicit evidence on the current visible ready handoff. */
  evidence?: HandoffEvidence;
  pendingQuestion?: { header: string; question: string };
  /** The selected session's latest message to the user, read live from its Pi branch; never persisted. */
  lastMessage?: string;
  /** `lastMessage` is the text so far of a message the agent is still writing. */
  writing?: true;
  /** The selected session's model is thinking now. */
  thinking?: true;
  /** Your latest prompt in that conversation as one bounded line; shown only on rows the card has spare. */
  lastPrompt?: string;
  lastPromptAt?: number;
  lastMessageAt?: number;
  /** When you wrote last, what the agent said before that. */
  previousMessage?: LastWords["previousMessage"];
  /** Messages waiting in that conversation's Pi queue; shown like `lastPrompt`. */
  queued?: QueuedMessages;
  /** That conversation's last event as its live bridge gives it; see `lastEventAt()`. */
  eventAt?: number;
  messageExpanded?: boolean;
  /** The agent's messages of this turn before its latest one, when its bridge counts them and there are any. */
  earlier?: { count: number; key?: string };
  /** What you typed for a question or conversation that is gone; see `keptDrafts()` in the view. */
  kept?: readonly KeptText[];
  /** Where it will work, while nothing was said in it. */
  start?: StartPlace;
  /** Live tool calls from a fresh heartbeat. */
  activity?: SessionActivity;
  /** How long the call in flight has run, once that is long; see `longCall()`. */
  callAge?: string;
  /** Live model selection from a fresh heartbeat. */
  model?: HeartbeatModel;
  /** Percent of the context window used, from a fresh heartbeat; absent when unknown or stopped. */
  contextPercent?: number;
  /** No response since the last compaction, so the percent is an estimate or absent. */
  afterCompaction?: true;
  progress?: SessionProgress;
  deliveryResult?: string;
  deliveryEmphasis?: boolean;
  boardDescendantCount?: number;
  boardExpanded?: boolean;
  /** On a tree's last visible row: the line under it that stands for the owner's ended subagents. */
  endedFold?: EndedFold;
  runningSubagentCount?: number;
  /** The first starting/running descendant subagent, for card lines that name what the tree is doing. */
  runningSubagent?: { agentName: string; taskPreview?: string };
  /** The first running subagent that waits for an answer, for the parent's own card only: rows count it instead. */
  askingSubagent?: { agentName: string; question: string };
  /** The helpers it waits for; see `waitingForHelpers()`. */
  waiting?: HelperWait;
  /** Running direct and nested subagents, when both exist; see `helperSplit()`. */
  helperSplit?: string;
  hiddenChildRequestCount?: number;
  workflow?: WorkflowRuntimeSnapshot;
  /** A producer lens without a workflow position, such as an orchestrator's run. */
  lens?: WorkflowLens;
  worktreeBranch?: string;
  worktreeLifecycle?: WorktreeLifecycleSnapshot;
  worktreeMarker?: string;
  /** The session publishes an orchestration run. */
  orchestrator?: true;
  /** The orchestrator's run as the dashboard shows it, overlaid with its runners' live facts. */
  run?: RunView;
  /** Its committed tickets in the list row's words; see `runCount()`. */
  runCount?: string;
  /** The same count for the title badge, such as `2/7`. */
  runTally?: string;
  /** What the whole run is for, as its producer published it. */
  runGoal?: string;
  /** Descendant subagents in error: a count only, it never promotes the owner. */
  failedSubagentCount?: number;
  /** The run ticket this subagent works, when its direct parent orchestrates that ticket. */
  orchestratedTicket?: string;
  pinned?: boolean;
  pinSlot?: number;
  pinFocused?: boolean;
  /** Title of the exact original this selected session was forked from by editing one of its messages. */
  forkedFrom?: string;
  /** Unopened Active parent shown outside a NEW heading. */
  unopened?: true;
}

export interface RenderGroup {
  name: string;
  sessions: RenderSession[];
}

export interface ArchiveDisclosure {
  expanded: boolean;
  hiddenParents: number;
  selected: boolean;
}

export interface RenderSection {
  key: string;
  cockpitTier?: CockpitTier;
  repoKey?: string;
  title: string;
  /** A board lane of the canonical workflow, with its step's own spelling; absent on OTHER ACTIVE. */
  step?: string;
  sessionsTotal: number;
  sessionsVisible?: number;
  /** NEEDS YOU only: how many of `sessionsTotal` are unread replies, not requests. */
  replyCount?: number;
  ownerAttentionCount?: number;
  groups: RenderGroup[];
  collapsible?: boolean;
  collapsed?: boolean;
  selected?: boolean;
  archiveDisclosure?: ArchiveDisclosure;
  hiddenChildRequestCount: number;
  /** Parent owners with an unread reply (`waiting`) that a collapsed ACTIVE or QUIET header hides. */
  hiddenUnreadCount?: number;
  /** ACTIVE only: the running subagents its parents' rows count, also when folded. */
  runningSubagentCount?: number;
  lesson?: string;
}

export interface RenderSummary {
  ownerTotal: number;
  visibleOwnerTotal: number;
}

export interface CockpitNavigationEntry {
  tier: CockpitTier;
  ownerCount: number;
  /** NEEDS YOU only: how many of `ownerCount` are unread replies, not requests. */
  replyCount?: number;
  firstOwnerId?: string;
}

export interface RenderCockpitNavigationEntry extends CockpitNavigationEntry {
  selected: boolean;
}

export interface RenderPinSummary {
  count: number;
  constrained: boolean;
  /** Pins stay attached but are hidden because the window is too narrow to show them. */
  hidden: boolean;
  /** The single pane follows the selection instead of holding a fixed pin. */
  following?: boolean;
}

export interface BoardHiddenCounts {
  nonActive: number;
}

export interface RenderCardPanel {
  kind?: "answer" | "reply" | "diff" | "site" | "files" | "earlier";
  /** A `path` row stays one line: its start gives way, so the file name and the tail always show. `markdown` starts beside its `lead`. */
  body: (string | { value: string; cursor: number } | { siteLink: string } | { lead: string; path: string; tail: string } | { lead: string; markdown: string })[];
  /** Body-row continuation indentation, applied by the shared panel wrapper. */
  hangingIndents?: number[];
  /** Body rows cut to the panel width instead of wrapping, such as one-line skill completions. */
  clipRows?: number[];
  /** Logical option rows whose complete wrapped extent holds the cursor. */
  focusRows?: number[];
  /** First body row of the question or reply itself; rows from here wrap at the reading measure. */
  proseFrom?: number;
  /** Explicit newlines reserve separate local-key rows outside the scrollable body. */
  keyLine: string;
  offset: number;
  /** Body rows to bring into view from `offset`, as their wrapped heights are known only where they are drawn. */
  reveal?: { from: number; to: number };
  /** Action messages stay inside the focused surface, never over its local keys. */
  statusLine?: string;
}

export interface RenderWorkspace extends WorkspaceCommandSelection {
  session: RenderSession;
  owner?: RenderSession;
  evidenceVisible: boolean;
  panel?: RenderCardPanel;
}

export interface AttentionAnnouncement {
  sessionId: string;
  requestId: string;
  kind: SessionAttention["kind"];
  text: string;
  title: string;
  ownerTitle?: string;
  announcedAt: number;
  expiresAt: number;
}

export interface RenderModel {
  usage?: UsageData;
  /** Ports of running web app servers; the header shows `web` while any runs. */
  webPorts?: readonly number[];
  width: number;
  now: number;
  height?: number;
  listScrollTop?: number;
  cardScrollOffset?: number;
  empty: boolean;
  noMatches: boolean;
  noBoardSessions: boolean;
  sections: RenderSection[];
  cockpitNavigation: RenderCockpitNavigationEntry[];
  summary: RenderSummary;
  boardCardCount: number;
  boardTotalCardCount: number;
  boardHidden: BoardHiddenCounts;
  selected?: RenderSession;
  workspace?: RenderWorkspace;
  footer: string;
  /** A status message that leads the footer band; the view sets it after building the model. */
  footerNotice?: string;
  filter?: string;
  filterEditing?: TextInputState;
  grouping: "project" | "stage";
  fleetGrouping: "status" | "repo";
  pinMode: boolean;
  compactRows?: boolean;
  pinSummary?: RenderPinSummary;
  attentionAnnouncements: readonly AttentionAnnouncement[];
  guidance: {
    coach: boolean;
    releaseCue?: { id: string; label: string; text: string; selected: boolean };
  };
}

export interface RepoIdentity {
  key: string;
  label: string;
}

export interface RepoProjectionSection {
  key: string;
  collapsed: boolean;
  label: string;
  ownerIds: readonly string[];
  visibleOwnerIds: readonly string[];
  ownerAttentionCount: number;
  rows: readonly RuntimeSession[];
}

export interface DashboardProjection {
  allRows: RuntimeSession[];
  allTree: SessionTreeIndex<RuntimeSession>;
  activeRows: RuntimeSession[];
  boardProjection: BoardProjection<RuntimeSession>;
  boardTotalCardCount: number;
  archive: ReturnType<typeof archiveSectionRows>;
  archiveDisclosureVisible: boolean;
  cockpitNavigation: CockpitNavigationEntry[];
  visible: RuntimeSession[];
  filterActive: boolean;
  board: boolean;
  cockpitTierById: ReadonlyMap<string, CockpitTier>;
  cockpitOwnerById: ReadonlyMap<string, string>;
  cockpitPlacementById: ReadonlyMap<string, CockpitPlacementReason>;
  repoIdentityByOwnerId: ReadonlyMap<string, RepoIdentity>;
  repoSections: readonly RepoProjectionSection[];
  /** By parent, the line its ended subagents fold under. */
  endedFolds: ReadonlyMap<string, EndedFold>;
  /** The same lines by the row each follows, the last visible one of its tree. */
  endedFoldAfter: ReadonlyMap<string, EndedFold>;
}

export interface FilterDisclosure {
  sections: Set<CollapsibleSection>;
  repos: Set<string>;
  projectTrees: Set<string>;
  boardTrees: Set<string>;
}

function filterDisclosureInput<T extends DashboardProjectionInput>(input: T): T {
  if (!input.filter?.trim() || !input.filterDisclosure) return input;
  const folds = input.filterDisclosure;
  const ids = input.sessions.map((session) => session.id);
  return { ...input,
    collapsedSections: folds.sections,
    collapsedRepos: folds.repos,
    expandedProjectParentIds: new Set(ids.filter((id) => !folds.projectTrees.has(id))),
    expandedBoardParentIds: new Set(ids.filter((id) => !folds.boardTrees.has(id))),
  };
}

/** `selected`: the line itself is, on the drawn list. */
export interface EndedFold { text: string; open: boolean; endings: readonly HelperEnding[]; selected?: boolean }

export interface DashboardProjectionInput {
  /** Parents whose ended subagents show as rows; elsewhere they fold under one line. */
  openEndedParentIds?: ReadonlySet<string>;
  /** Stays in view when it ends while selected. */
  selectedId?: string;
  filterDisclosure?: FilterDisclosure;
  sessions: RuntimeSession[];
  filter?: string;
  grouping?: "project" | "stage";
  fleetGrouping?: "status" | "repo";
  archiveExpanded?: boolean;
  collapsedSections?: ReadonlySet<CollapsibleSection>;
  expandedBoardParentIds?: ReadonlySet<string>;
  expandedProjectParentIds?: ReadonlySet<string>;
  collapsedRepos?: ReadonlySet<string>;
  selectedRepo?: string;
  revealedSessionId?: string;
}

export function repoIdentities(
  rows: readonly RuntimeSession[],
  ownerById: ReadonlyMap<string, string>,
): Map<string, RepoIdentity> {
  const keysByOwner = new Map<string, string>();
  const rowById = new Map(rows.map((row) => [row.id, row]));
  for (const ownerId of new Set(ownerById.values())) {
    const owner = rowById.get(ownerId);
    if (!owner) continue;
    keysByOwner.set(ownerId, resolve(primaryWorktree(owner)?.repoRoot ?? owner.cwd));
  }
  const uniqueKeys = [...new Set(keysByOwner.values())];
  const byName = new Map<string, string[]>();
  for (const key of uniqueKeys) {
    const name = basename(key) || parse(key).root || key;
    const values = byName.get(name) ?? [];
    values.push(key);
    byName.set(name, values);
  }
  const identityByKey = new Map<string, RepoIdentity>();
  for (const [name, keys] of byName) {
    for (const key of keys) {
      let qualifier: string | undefined;
      if (keys.length > 1) {
        const parentParts = pathParts(dirname(key));
        for (let length = 1; length <= parentParts.length; length += 1) {
          const candidate = parentParts.slice(-length).join(sep) || parse(key).root;
          if (keys.every((other) => other === key || pathParts(dirname(other)).slice(-length).join(sep) !== candidate)) {
            qualifier = candidate;
            break;
          }
        }
        qualifier ??= dirname(key);
      }
      identityByKey.set(key, { key, label: qualifier ? `${name} ${glyphs.pendingStep} ${qualifier}` : name });
    }
  }
  return new Map([...keysByOwner].map(([ownerId, key]) => [ownerId, identityByKey.get(key)!]));
}

function pathParts(path: string): string[] {
  const root = parse(path).root;
  return path.slice(root.length).split(sep).filter(Boolean);
}

/** Structural dashboard rows shared by rendering and navigation. */
export function buildDashboardProjection(input: DashboardProjectionInput): DashboardProjection {
  input = filterDisclosureInput(input);
  const revealFilterMatches = Boolean(input.filter?.trim()) && !input.filterDisclosure;
  const board = (input.grouping ?? "project") === "stage";
  const filterActive = Boolean(input.filter?.trim());
  const sourceRows = orderedSessionRows(input.sessions);
  const sourceTree = createSessionTreeIndex(sourceRows);
  const { tierById: cockpitTierById, ownerById: cockpitOwnerById, placementById: cockpitPlacementById } = cockpitIndex(sourceRows, sourceTree);
  const allRows = filterActive ? orderedSessionRows(input.sessions, input.filter) : sourceRows;
  const allTree = filterActive ? createSessionTreeIndex(allRows) : sourceTree;
  const sourceActiveRows = sourceRows.filter((session) => effectiveSessionLifecycle(session, sourceRows, sourceTree).section === "active");
  const activeRows = filterActive
    ? allRows.filter((session) => effectiveSessionLifecycle(session, allRows, allTree).section === "active")
    : sourceActiveRows;
  const boardTotalCardCount = sourceActiveRows.filter((session) => session.kind !== "subagent").length;
  const expandedTrees = (board ? input.expandedBoardParentIds : input.expandedProjectParentIds) ?? new Set<string>();
  const endedByOwner = new Map<string, RuntimeSession[]>();
  // A filter already picks the rows, so it folds none.
  if (!filterActive) for (const row of allRows) {
    const owner = foldsAway(row) ? allTree.trace(row).owner : undefined;
    if (owner && expandedTrees.has(owner.id)) endedByOwner.set(owner.id, [...(endedByOwner.get(owner.id) ?? []), row]);
  }
  const endedFolds = new Map([...endedByOwner].map(([id, rows]): [string, EndedFold] => [id, { text: foldedWord(rows), open: input.openEndedParentIds?.has(id) === true, endings: rows.map((row) => ({ id: row.id, at: row.ended!.at })) }]));
  const foldedIds = new Set([...endedByOwner].flatMap(([id, rows]) => endedFolds.get(id)!.open ? [] : rows.map((row) => row.id)));
  if (input.selectedId) foldedIds.delete(input.selectedId);
  const unfolded = (row: RuntimeSession) => !foldedIds.has(row.id);
  const boardProjection = projectExpandedBoardRows(
    projectBoardRows(activeRows, allRows), input.expandedBoardParentIds ?? new Set(), revealFilterMatches, foldedIds,
  );
  // A filter that only picks lifecycles keeps the archive preview; a search shows every archived match.
  const parsedFilter = parseDashboardFilter(input.filter);
  const filterSearches = Boolean(parsedFilter.text || parsedFilter.status || parsedFilter.group);
  let archive = archiveSectionRows(allRows, { expanded: input.archiveExpanded ?? false, filterActive: filterSearches }, allTree);
  const revealed = input.revealedSessionId ? allTree.get(input.revealedSessionId) : undefined;
  const revealedOwner = revealed ? (allTree.trace(revealed).owner ?? allTree.trace(revealed).terminal) : undefined;
  const revealedIds = new Set<string>();
  const revealedArchiveIds = new Set<string>();
  if (revealedOwner) {
    revealedIds.add(revealedOwner.id);
    for (const descendant of allTree.descendants(revealedOwner.id)) revealedIds.add(descendant.id);
  }
  if (revealedOwner && effectiveSessionLifecycle(revealedOwner, allRows, allTree).section === "archived") {
    for (const id of revealedIds) revealedArchiveIds.add(id);
    const archiveRowIds = new Set(archive.rows.map((row) => row.id));
    archive = {
      ...archive,
      rows: allRows.filter((row) => archiveRowIds.has(row.id) || revealedArchiveIds.has(row.id)),
    };
  }
  const visibleProjectRows = visibleTreeRows(archive.rows, allRows, input.expandedProjectParentIds ?? new Set(), revealFilterMatches).filter(unfolded);
  const projectRows = orderCockpitRows(visibleProjectRows, cockpitTierById, cockpitPlacementById);
  const repoIdentityByOwnerId = repoIdentities(sourceRows, cockpitOwnerById);
  const repoSections = buildRepoSections(sourceRows, projectRows, cockpitTierById, cockpitOwnerById, repoIdentityByOwnerId)
    .filter((section) => !filterActive || section.visibleOwnerIds.length > 0)
    .map((section) => ({
      ...section,
      collapsed: input.collapsedRepos?.has(section.key) === true && !revealFilterMatches
        && !section.rows.some((row) => revealedIds.has(row.id)),
    }));
  const cockpitNavigation = COCKPIT_TIER_ORDER.map((tier) => {
    const owners = allRows.filter((row) => cockpitTierById.get(row.id) === tier && cockpitOwnerById.get(row.id) === row.id);
    const replyCount = owners.filter((row) => isReply(cockpitPlacementById.get(row.id))).length;
    const firstOwner = projectRows.find((row) => cockpitTierById.get(row.id) === tier && cockpitOwnerById.get(row.id) === row.id);
    return {
      tier,
      ownerCount: owners.length,
      ...(replyCount ? { replyCount } : {}),
      ...(firstOwner ? { firstOwnerId: firstOwner.id } : {}),
    };
  });
  const collapsedSections = input.collapsedSections ?? new Set<CollapsibleSection>();
  const statusVisible = revealFilterMatches ? projectRows : projectRows.filter((session) => {
    const tier = cockpitTierById.get(session.id);
    return !tier || alwaysExpanded(tier) || !collapsedSections.has(tier) || revealedIds.has(session.id);
  });
  const repoVisible = repoSections.flatMap((section) => section.collapsed ? [] : section.rows);
  const archivedVisible = projectRows.filter((row) => cockpitTierById.get(row.id) === "archived" && (
    revealFilterMatches || !collapsedSections.has("archived") || revealedIds.has(row.id)
  ));
  const repo = !board && (input.fleetGrouping ?? "status") === "repo";
  const visible = board ? boardProjection.rows : repo ? [...repoVisible, ...archivedVisible] : statusVisible;
  const lastRows = new Map(visible.map((row) => [cockpitOwnerById.get(row.id)!, row.id]));
  const endedFoldAfter = new Map([...endedFolds].flatMap(([owner, fold]) => lastRows.has(owner) ? [[lastRows.get(owner)!, fold] as const] : []));
  return { allRows, allTree, activeRows, boardProjection, boardTotalCardCount, archive,
    archiveDisclosureVisible: archive.showDisclosure && !collapsedSections.has("archived"),
    cockpitNavigation, visible, filterActive, board, cockpitTierById, cockpitOwnerById, cockpitPlacementById, repoIdentityByOwnerId, repoSections, endedFolds, endedFoldAfter };
}

/** A placement that is an unread reply: in NEEDS YOU, but no request. */
export const isReply = (placement: CockpitPlacementReason | undefined): boolean => placement?.kind === "unread-reply";

/** The owners in NEEDS YOU with a request, in unfiltered Status order. */
export function needsYouOwners(sessions: RuntimeSession[]): RuntimeSession[] {
  const projection = buildDashboardProjection({ sessions });
  return projection.visible.filter((row) =>
    projection.cockpitTierById.get(row.id) === "needs-you" && projection.cockpitOwnerById.get(row.id) === row.id
    && !isReply(projection.cockpitPlacementById.get(row.id)));
}

/** Per parent whose tmux session is confirmed present, the number of owners with a request other than itself. */
export function otherRequestCounts(sessions: RuntimeSession[]): Map<string, number> {
  const owners = new Set(needsYouOwners(sessions).map((row) => row.id));
  return new Map(sessions
    .filter((row) => row.kind !== "subagent" && row.statusEvidence?.tmux.state === "present")
    .map((row) => [row.tmuxSession, owners.size - (owners.has(row.id) ? 1 : 0)]));
}

function buildRepoSections(
  sourceRows: RuntimeSession[],
  projectRows: RuntimeSession[],
  tierById: ReadonlyMap<string, CockpitTier>,
  ownerById: ReadonlyMap<string, string>,
  identities: ReadonlyMap<string, RepoIdentity>,
): RepoProjectionSection[] {
  const sourceById = new Map(sourceRows.map((row) => [row.id, row]));
  const sourceOwners = [...new Set(ownerById.values())]
    .flatMap((id) => sourceById.get(id) ?? [])
    .filter((row) => tierById.get(row.id) !== "archived");
  const keys = [...new Set(sourceOwners.flatMap((owner) => identities.get(owner.id)?.key ?? []))]
    .sort((left, right) => {
      const a = [...identities.values()].find((identity) => identity.key === left)?.label ?? left;
      const b = [...identities.values()].find((identity) => identity.key === right)?.label ?? right;
      return a.localeCompare(b) || left.localeCompare(right);
    });
  return keys.map((key) => {
    const ownerIds = sourceOwners.filter((owner) => identities.get(owner.id)?.key === key).map((owner) => owner.id);
    const ownerSet = new Set(ownerIds);
    const rows = projectRows.filter((row) => tierById.get(row.id) !== "archived" && ownerSet.has(ownerById.get(row.id) ?? row.id));
    const visibleOwnerIds = [...new Set(rows.map((row) => ownerById.get(row.id) ?? row.id))];
    const ownerAttentionCount = sourceOwners.filter((owner) => ownerIds.includes(owner.id) && visibleAttention(owner)).length;
    return { key, label: identities.get(ownerIds[0]!)!.label, ownerIds, visibleOwnerIds, ownerAttentionCount, rows, collapsed: false };
  });
}

function cockpitIndex(
  rows: RuntimeSession[],
  tree: SessionTreeIndex<RuntimeSession>,
): {
  tierById: Map<string, CockpitTier>;
  ownerById: Map<string, string>;
  placementById: Map<string, CockpitPlacementReason>;
} {
  const ownerById = new Map<string, string>();
  const ownerRows = new Map<string, RuntimeSession>();
  for (const row of rows) {
    const trace = tree.trace(row);
    const owner = trace.owner ?? trace.terminal;
    ownerById.set(row.id, owner.id);
    ownerRows.set(owner.id, owner);
  }
  const decisionByOwner = new Map<string, { tier: CockpitTier; placement: CockpitPlacementReason }>();
  for (const owner of ownerRows.values()) decisionByOwner.set(owner.id, cockpitPlacementFor(owner, rows, tree));
  const tierById = new Map<string, CockpitTier>();
  const placementById = new Map<string, CockpitPlacementReason>();
  for (const row of rows) {
    const decision = decisionByOwner.get(ownerById.get(row.id)!)!;
    tierById.set(row.id, decision.tier);
    placementById.set(row.id, decision.placement);
  }
  return { ownerById, tierById, placementById };
}

function cockpitPlacementFor(
  owner: RuntimeSession,
  rows: RuntimeSession[],
  tree: SessionTreeIndex<RuntimeSession>,
): { tier: CockpitTier; placement: CockpitPlacementReason } {
  const ownerFields = { ownerId: owner.id, ownerTitle: owner.title };
  const { section } = effectiveSessionLifecycle(owner, rows, tree);
  if (section === "archived") {
    return { tier: "archived", placement: { kind: "archived", ...ownerFields } };
  }
  if (failedTurn(owner)) return { tier: "health", placement: { kind: "owner-turn-failed", ...ownerFields } };
  const attention = visibleAttention(owner);
  if (attention) return { tier: "needs-you", placement: { kind: "explicit-attention", ...ownerFields, attentionKind: attention.kind } };
  if (owner.status === "error") return { tier: "health", placement: { kind: "owner-error", ...ownerFields } };
  if (isUnopened(owner, rows, tree)) return { tier: "new", placement: { kind: "unopened", ...ownerFields } };
  if (owner.status === "starting" || owner.status === "running") {
    return { tier: "active", placement: { kind: "owner-active", ...ownerFields, status: owner.status } };
  }
  const driver = tree.descendants(owner.id).find((row) => row.status === "starting" || row.status === "running");
  if (driver && (driver.status === "starting" || driver.status === "running")) {
    return {
      tier: "active",
      placement: {
        kind: "descendant-active",
        ...ownerFields,
        driverId: driver.id,
        driverTitle: driver.agentName ?? driver.title,
        status: driver.status,
      },
    };
  }
  // Parked work stays quiet, and a parent whose helpers still work is not done with its turn's work.
  if (section === "active" && unreadReply(owner)) return { tier: "needs-you", placement: { kind: "unread-reply", ...ownerFields } };
  return { tier: "quiet", placement: { kind: "quiet", ...ownerFields } };
}

/** The dashboard's `new`: an Active parent the user has not opened since it was created. */
export function isUnopened(session: RuntimeSession, rows: RuntimeSession[], tree: SessionTreeIndex<RuntimeSession>): boolean {
  return session.kind !== "subagent" && session.unopened === true
    && effectiveSessionLifecycle(session, rows, tree).section === "active";
}

/** Tiers that never collapse: requests and unopened sessions stay in view. */
export function alwaysExpanded(tier: CockpitTier): tier is "needs-you" | "new" {
  return tier === "needs-you" || tier === "new";
}

const COCKPIT_TIER_ORDER: CockpitTier[] = ["needs-you", "health", "new", "active", "quiet", "archived"];
/** The tier names the dashboard shows on headings, rows and Help. */
export const COCKPIT_ROW_LABELS: Record<CockpitTier, string> = {
  "needs-you": "FOR YOU",
  health: "HEALTH",
  new: "NEW",
  active: "WORKING",
  quiet: "RESTING",
  archived: "ARCHIVED",
};

const COCKPIT_TIER_LESSONS: Partial<Record<CockpitTier, string>> = {
  "needs-you": "requests and unread replies land here",
  health: "a failed owner session lands here",
  new: "new and forked sessions wait here until you open them",
  active: "work in progress lands here",
  quiet: "no intervention requested",
};

/** Tier order, then (inside NEEDS YOU) questions and blockers before ready handoffs by the owner's request, then unread replies, then the source order. */
function orderCockpitRows(
  rows: RuntimeSession[],
  tiers: ReadonlyMap<string, CockpitTier>,
  placements: ReadonlyMap<string, CockpitPlacementReason>,
): RuntimeSession[] {
  const order = new Map(COCKPIT_TIER_ORDER.map((tier, index) => [tier, index]));
  const urgency = (row: RuntimeSession) => {
    const placement = placements.get(row.id);
    return isReply(placement) ? 2 : placement?.kind === "explicit-attention" && placement.attentionKind === "ready" ? 1 : 0;
  };
  return rows.map((row, index) => ({ row, index, tier: order.get(tiers.get(row.id)!)!, urgency: urgency(row) }))
    .sort((a, b) => a.tier - b.tier || a.urgency - b.urgency || a.index - b.index)
    .map(({ row }) => row);
}

export interface BuildRenderModelInput {
  openEndedParentIds?: ReadonlySet<string>;
  usage?: UsageData;
  webPorts?: readonly number[];
  filterDisclosure?: FilterDisclosure;
  sessions: RuntimeSession[];
  selectedId?: string;
  width: number;
  height?: number;
  listScrollTop?: number;
  cardScrollOffset?: number;
  filter?: string;
  filterEditing?: TextInputState;
  workspaceCommands?: WorkspaceCommandSelection;
  workspaceEvidenceVisible?: boolean;
  selectedQuestion?: { header: string; question: string };
  selectedMessage?: string;
  selectedWriting?: boolean;
  selectedThinking?: boolean;
  selectedPrompt?: string;
  /** The times of both, and the agent's message from before yours; only from a parent's current bridge. */
  selectedWords?: Pick<LastWords, "lastPromptAt" | "lastMessageAt" | "previousMessage">;
  /** Messages waiting in the selected session's Pi queue. */
  selectedQueued?: QueuedMessages;
  selectedEventAt?: number;
  /** `C` shows the selected session's whole message in its card. */
  selectedMessageExpanded?: boolean;
  selectedKept?: readonly KeptText[];
  selectedStart?: StartPlace;
  deliveryResults?: ReadonlyMap<string, string>;
  deliveryEmphasis?: ReadonlySet<string>;
  cardPanel?: RenderCardPanel;
  selectedEarlier?: RenderSession["earlier"];
  grouping?: "project" | "stage";
  fleetGrouping?: "status" | "repo";
  now?: number;
  /** False while the dashboard lacks the keyboard: the selected row keeps a static glyph. */
  animateSelected?: boolean;
  pinSlots?: readonly (string | undefined)[];
  activePinnedSessionId?: string;
  pinCapacity?: number;
  pinConstrained?: boolean;
  pinsHidden?: boolean;
  following?: boolean;
  archiveExpanded?: boolean;
  archiveDisclosureSelected?: boolean;
  selectedSection?: CollapsibleSection;
  collapsedSections?: ReadonlySet<CollapsibleSection>;
  expandedBoardParentIds?: ReadonlySet<string>;
  expandedProjectParentIds?: ReadonlySet<string>;
  collapsedRepos?: ReadonlySet<string>;
  /** The parent whose line of ended subagents is selected, instead of a session. */
  selectedEndedFold?: string;
  selectedRepo?: string;
  revealedSessionId?: string;
  structuralProjection?: DashboardProjection;
  attentionAnnouncements?: readonly AttentionAnnouncement[];
  cockpitOnboarding?: CockpitOnboardingState;
  dismissedReleaseCueId?: string;
  releaseCueEnabled?: boolean;
  releaseCueSelected?: boolean;
  guidanceHidden?: boolean;
  compactRows?: boolean;
  visibleRequestCount?: number;
  /** A configured shortcut owns `h` or `l`, so the board's footer does not offer them. */
  laneKeysTaken?: boolean;
  /** Minutes a ticket may stay in one step before its row reads as stalled. */
  stallMinutes?: StallMinutes;
}

export function buildRenderModel(input: BuildRenderModelInput): RenderModel {
  input = filterDisclosureInput(input);
  const revealFilterMatches = Boolean(input.filter?.trim()) && !input.filterDisclosure;
  const grouping = input.grouping ?? "project";
  const fleetGrouping = input.fleetGrouping ?? "status";
  const projection = input.structuralProjection ?? buildDashboardProjection(input);
  const { allRows, allTree, boardProjection, boardTotalCardCount, archive, cockpitNavigation, visible, filterActive, board, cockpitTierById, cockpitOwnerById, cockpitPlacementById, repoIdentityByOwnerId, repoSections } = projection;
  const collapsedSections = input.collapsedSections ?? new Set<CollapsibleSection>();
  const selectedId = pickSelectedId(input.archiveDisclosureSelected || input.selectedSection || input.selectedRepo ? allRows : visible, input.selectedId);
  const pinSlots = input.pinSlots ?? [];
  const pinned = new Set(pinSlots.filter((id): id is string => Boolean(id)));
  const slotBySession = new Map(pinSlots.flatMap((id, index) => id ? [[id, index + 1] as const] : []));
  const pinMode = pinned.size > 0 && !input.pinsHidden;
  const guidanceVisible = !input.guidanceHidden && !board && fleetGrouping === "status" && !pinMode && !filterActive;
  const coach = guidanceVisible && coachingActive(input.cockpitOnboarding);
  const cue = guidanceVisible ? guidanceCue(input.cockpitOnboarding, input.dismissedReleaseCueId, input.releaseCueEnabled === true) : undefined;
  const subagentStats = descendantSubagentStats(input.sessions, createSessionTreeIndex(input.sessions));
  const attentiveDescendantIds = descendantAttentionIds(input.sessions, cockpitOwnerById);
  const visibleIds = new Set(visible.map((session) => session.id));
  const hiddenAttentionCount = (id: string) => [...(attentiveDescendantIds.get(id) ?? [])]
    .filter((descendantId) => !visibleIds.has(descendantId)).length;
  const treeExpanded = (id: string) => revealFilterMatches || (board
    ? input.expandedBoardParentIds?.has(id) === true
    : input.expandedProjectParentIds?.has(id) === true);
  // Build each source row once. Visible selection is a small overlay: lifecycle
  // headers and archive disclosure can suppress the list highlight while keeping
  // the selected row available to the details pane.
  // The NEW heading already marks unopened rows in the Status fleet; elsewhere the row badge does.
  const statusFleet = !board && fleetGrouping === "status" && !pinMode;
  const allMapped = allRows.map((session) => {
    const ownerId = cockpitOwnerById.get(session.id)!;
    const tier = cockpitTierById.get(session.id)!;
    return toRenderSession(
      session, session.id === selectedId, allRows, allTree, input.now,
      slotBySession.get(session.id), pinned.has(session.id), session.id === input.activePinnedSessionId, subagentStats.get(session.id), treeExpanded(session.id),
      tier, ownerId, cockpitPlacementById.get(session.id)!, hiddenAttentionCount(session.id), repoIdentityByOwnerId.get(ownerId)!,
      !(statusFleet && tier === "new"), input.stallMinutes,
    );
  });
  for (const session of allMapped) {
    const fold = projection.endedFoldAfter.get(session.id);
    session.endedFold = fold && { ...fold, selected: input.selectedEndedFold === session.cockpitOwnerId };
    session.deliveryResult = input.deliveryResults?.get(session.id);
    session.deliveryEmphasis = input.deliveryEmphasis?.has(session.id);
    if (session.id === selectedId) {
      session.forkedFrom = session.kind === "subagent" ? undefined : historicalForkSource({ sessions: input.sessions }, session.id)?.title;
      session.pendingQuestion = input.selectedQuestion;
      session.lastMessage = input.selectedMessage;
      session.writing = input.selectedMessage && input.selectedWriting ? true : undefined;
      session.thinking = input.selectedThinking ? true : undefined;
      session.lastPrompt = session.kind === "subagent" ? undefined : input.selectedPrompt;
      if (session.kind !== "subagent") ({ lastPromptAt: session.lastPromptAt, lastMessageAt: session.lastMessageAt, previousMessage: session.previousMessage } = input.selectedWords ?? {});
      session.queued = session.kind === "subagent" ? undefined : input.selectedQueued;
      session.eventAt = session.kind === "subagent" ? undefined : input.selectedEventAt;
      session.messageExpanded = input.selectedMessageExpanded;
      session.earlier = input.selectedEarlier;
      session.start = input.selectedStart;
      session.kept = input.selectedKept?.length ? input.selectedKept : undefined;
    }
  }
  const mappedById = new Map(allMapped.map((session) => [session.id, session]));
  const listSelected = !input.archiveDisclosureSelected && !input.selectedSection && !input.selectedRepo && !input.releaseCueSelected && !input.selectedEndedFold;
  const mapped = visible.flatMap((session) => {
    const rendered = mappedById.get(session.id);
    return rendered ? [{ ...rendered, selected: listSelected && rendered.id === selectedId,
      symbol: symbolFor(rendered.displayStatus, listSelected && rendered.id === selectedId && input.animateSelected !== false, input.now) }] : [];
  });
  const archiveDisclosure = projection.archiveDisclosureVisible ? {
    expanded: input.archiveExpanded ?? false,
    hiddenParents: archive.hiddenParents,
    selected: input.archiveDisclosureSelected ?? false,
  } : undefined;
  const sections = board
    ? lanesForBoard(mapped, boardProjection)
    : fleetGrouping === "repo"
      ? repoSectionsForSessions(repoSections, mapped, attentiveDescendantIds, visibleIds, input.selectedRepo,
        cockpitSectionsForSessions(mapped, allMapped, archiveDisclosure, collapsedSections, input.selectedSection,
          revealFilterMatches, false)
          .filter((section) => section.cockpitTier === "archived"))
      : cockpitSectionsForSessions(mapped, allMapped, archiveDisclosure, collapsedSections, input.selectedSection,
        revealFilterMatches, coach);

  const selected = (board ? mapped : allMapped).find((session) => session.id === selectedId);
  const selectedSource = selected ? allTree.get(selected.id) : undefined;
  const ownerSource = selectedSource ? allTree.trace(selectedSource).owner : undefined;
  const workspace = selected && input.workspaceCommands && listSelected ? {
    ...input.workspaceCommands,
    session: selected,
    ...(ownerSource && ownerSource.id !== selected.id ? { owner: mappedById.get(ownerSource.id) } : {}),
    evidenceVisible: input.workspaceEvidenceVisible ?? false,
    panel: input.cardPanel,
  } : undefined;
  // The no-pin fleet and board card shows its own keycaps whenever it has no open panel; a short board has no card.
  const cardless = board && input.height !== undefined && boardDockRows(input.height - 2) === 0
    && boardShape(input.width, boardProjection.workflow?.steps.length ?? 0).preview === "dock";
  const cardKeys = workspace && !pinMode && !workspace.panel && !cardless
    ? [...workspace.actions, workspace.evidenceCommand, workspace.moreCommand].flatMap((command) => command.displayKey ? [command.displayKey] : [])
    : [];
  const boardParents = mapped.filter((session) => session.kind !== "subagent");
  const noBoardMatches = board && filterActive && allRows.length > 0 && mapped.length === 0;
  return {
    usage: input.usage,
    ...(input.webPorts?.length ? { webPorts: input.webPorts } : {}),
    width: input.width,
    now: input.now ?? Date.now(),
    empty: input.sessions.length === 0,
    noMatches: input.sessions.length > 0 && (allRows.length === 0 || noBoardMatches),
    noBoardSessions: board && !filterActive && mapped.length === 0,
    sections,
    cockpitNavigation: cockpitNavigation.map((entry) => ({
      ...entry,
      selected: selected?.cockpitTier === entry.tier,
    })),
    summary: {
      ownerTotal: new Set(input.sessions.map((session) => cockpitOwnerById.get(session.id) ?? session.id)).size,
      visibleOwnerTotal: cockpitNavigation.reduce((sum, entry) => sum + entry.ownerCount, 0),
    },
    boardCardCount: boardParents.length,
    boardTotalCardCount,
    boardHidden: boardProjection.hidden,
    ...(input.height ? { height: input.height } : {}),
    ...(input.listScrollTop ? { listScrollTop: input.listScrollTop } : {}),
    cardScrollOffset: input.cardScrollOffset,
    selected,
    ...(workspace ? { workspace } : {}),
    footer: pinMode && input.following ? followDashboardFooter(input.width) : pinMode ? pinnedDashboardFooter(input.width) : dashboardFooter(input.width, {
      coaching: coach,
      requestCount: input.visibleRequestCount ?? visible.filter((session) => visibleAttention(session)).length,
      filter: input.filter,
      cardKeys,
      ...(board ? { board: { laneKeys: !input.laneKeysTaken } } : {}),
    }),
    filter: input.filter,
    filterEditing: input.filterEditing,
    grouping,
    fleetGrouping,
    pinMode,
    compactRows: input.compactRows || pinMode,
    attentionAnnouncements: input.attentionAnnouncements ?? [],
    guidance: {
      coach,
      ...(cue ? { releaseCue: { ...cue, selected: input.releaseCueSelected ?? false } } : {}),
    },
    ...(pinned.size ? {
      pinSummary: { count: pinned.size, constrained: !input.pinsHidden && (input.pinConstrained ?? false), hidden: input.pinsHidden ?? false,
        ...(input.following ? { following: true } : {}) },
    } : {}),
  };
}

export function visibleTreeRows<T extends BoardLaneRow>(
  rows: T[],
  allRows: T[],
  expandedParentIds: ReadonlySet<string>,
  revealAll = false,
): T[] {
  if (revealAll) return rows;
  const tree = createSessionTreeIndex(allRows);
  return rows.filter((row) => {
    if (row.kind !== "subagent") return true;
    const owner = tree.trace(row).owner;
    return !owner || expandedParentIds.has(owner.id);
  });
}

export interface BoardLaneRow {
  id: string;
  kind?: "main" | "subagent";
  parentId?: string;
  workflow?: WorkflowRuntimeSnapshot;
}

interface BoardProjection<T> {
  workflow?: WorkflowRuntimeSnapshot;
  rows: T[];
  /** `other` marks the synthetic OTHER ACTIVE lane; a producer's step may use the same key. */
  lanes: { key: string; title: string; rows: T[]; parentCount: number; other?: true }[];
  hidden: BoardHiddenCounts;
}

function projectBoardRows<T extends BoardLaneRow>(activeRows: T[], allRows: T[]): BoardProjection<T> {
  const activeParents = activeRows.filter((row) => row.kind !== "subagent");
  const pipelineCounts = new Map<string, number>();
  for (const parent of activeParents) {
    const identity = workflowIdentity(parent.workflow);
    if (identity) pipelineCounts.set(identity, (pipelineCounts.get(identity) ?? 0) + 1);
  }
  const canonicalIdentity = [...pipelineCounts.entries()]
    .sort(([aId, aCount], [bId, bCount]) => bCount - aCount || aId.localeCompare(bId))[0]?.[0];
  const compatibleParents = canonicalIdentity
    ? activeParents.filter((parent) => workflowIdentity(parent.workflow) === canonicalIdentity)
    : [];
  const vocabularyOwner = compatibleParents
    .slice()
    .sort((a, b) => (b.workflow?.updatedAt ?? 0) - (a.workflow?.updatedAt ?? 0) || a.id.localeCompare(b.id))[0];
  const steps = vocabularyOwner?.workflow?.steps ?? [];
  const compatibleIds = new Set(compatibleParents.map((parent) => parent.id));
  const tree = createSessionTreeIndex(activeRows);
  const ownerOf = (row: T): T | undefined => tree.trace(row).owner;
  const workflowRows = activeRows.filter((row) => {
    const owner = ownerOf(row);
    return owner ? compatibleIds.has(owner.id) : false;
  });
  const lanes: BoardProjection<T>["lanes"] = steps.flatMap((step) => {
    const laneRows = workflowRows.filter((row) => {
      const owner = ownerOf(row);
      return owner?.workflow?.steps[owner.workflow.activeIndex]?.id === step.id;
    });
    if (!laneRows.length) return [];
    return [{
      key: step.id,
      title: (step.label ?? step.id).toUpperCase(),
      rows: laneRows,
      parentCount: laneRows.filter((row) => row.kind !== "subagent").length,
    }];
  });
  const otherRows = activeRows.filter((row) => {
    const owner = ownerOf(row);
    return owner ? !compatibleIds.has(owner.id) : false;
  });
  if (otherRows.length) {
    lanes.push({
      key: "other-active",
      title: "OTHER ACTIVE",
      other: true,
      rows: otherRows,
      parentCount: otherRows.filter((row) => row.kind !== "subagent").length,
    });
  }
  const allParents = allRows.filter((row) => row.kind !== "subagent");
  const activeParentIds = new Set(activeParents.map((row) => row.id));
  return {
    workflow: vocabularyOwner?.workflow,
    rows: lanes.flatMap((lane) => lane.rows),
    lanes,
    hidden: {
      nonActive: allParents.filter((parent) => !activeParentIds.has(parent.id)).length,
    },
  };
}

function projectExpandedBoardRows<T extends BoardLaneRow>(
  projection: BoardProjection<T>,
  expandedParentIds: ReadonlySet<string>,
  revealAll: boolean,
  foldedIds: ReadonlySet<string>,
): BoardProjection<T> {
  const tree = createSessionTreeIndex(projection.rows);
  const topLevelParentId = (row: T): string | undefined => tree.trace(row).owner?.id;
  const lanes = projection.lanes.map((lane) => ({
    ...lane,
    rows: lane.rows.filter((row) => {
      if (row.kind !== "subagent" || revealAll) return true;
      const parentId = topLevelParentId(row);
      return parentId ? expandedParentIds.has(parentId) && !foldedIds.has(row.id) : false;
    }),
  }));
  return { ...projection, rows: lanes.flatMap((lane) => lane.rows), lanes };
}

function workflowIdentity(workflow: WorkflowSnapshot | undefined): string | undefined {
  if (!workflow || !Number.isFinite(workflow.updatedAt) || !Number.isInteger(workflow.activeIndex)) return undefined;
  if (!workflow.steps.length || workflow.activeIndex < 0 || workflow.activeIndex >= workflow.steps.length) return undefined;
  const ids = new Set<string>();
  const orderedIds: string[] = [];
  for (const step of workflow.steps) {
    const id = step.id?.trim();
    if (!id || !step.short?.trim() || ids.has(id)) return undefined;
    if (step.label !== undefined && !step.label.trim()) return undefined;
    ids.add(id);
    orderedIds.push(id);
  }
  return orderedIds.join("\u001f");
}

/** Every canonical step in order, empty ones included, then OTHER ACTIVE; cards keep the projection's order. */
function lanesForBoard(sessions: RenderSession[], projection: BoardProjection<RuntimeSession>): RenderSection[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const laneByKey = new Map(projection.lanes.filter((lane) => !lane.other).map((lane) => [lane.key, lane]));
  const steps = projection.workflow?.steps ?? [];
  const lanes = [
    ...steps.map((step) => ({ step: step.label ?? step.id, key: step.id, lane: laneByKey.get(step.id) })),
    ...projection.lanes.filter((lane) => lane.other).map((lane) => ({ step: undefined, key: lane.key, lane })),
  ];
  return lanes.map(({ step, key, lane }) => ({
    key,
    title: lane?.title ?? step!.toUpperCase(),
    ...(step === undefined ? {} : { step }),
    sessionsTotal: lane?.parentCount ?? 0,
    hiddenChildRequestCount: 0,
    groups: [{ name: "", sessions: (lane?.rows ?? []).flatMap((row) => byId.get(row.id) ?? []) }],
  } satisfies RenderSection));
}

function pickSelectedId(sessions: RuntimeSession[], selectedId: string | undefined): string | undefined {
  if (!sessions.length) return undefined;
  if (selectedId && sessions.some((session) => session.id === selectedId)) return selectedId;
  return sessions[0]?.id;
}

function repoSectionsForSessions(
  projection: readonly RepoProjectionSection[],
  sessions: RenderSession[],
  attentiveDescendantIds: ReadonlyMap<string, Set<string>>,
  visibleIds: ReadonlySet<string>,
  selectedRepo: string | undefined,
  archived: RenderSection[],
): RenderSection[] {
  const visibleById = new Map(sessions.map((session) => [session.id, session]));
  const repos = projection.map((repo) => {
    const sectionSessions = repo.rows.flatMap((row) => visibleById.get(row.id) ?? []);
    const collapsed = repo.collapsed;
    return {
      key: `repo:${repo.key}`,
      repoKey: repo.key,
      title: repo.label,
      sessionsTotal: repo.ownerIds.length,
      sessionsVisible: repo.visibleOwnerIds.length,
      ownerAttentionCount: repo.ownerAttentionCount,
      hiddenChildRequestCount: repo.ownerIds.reduce((sum, ownerId) => sum + [...(attentiveDescendantIds.get(ownerId) ?? [])]
        .filter((descendantId) => !visibleIds.has(descendantId)).length, 0),
      groups: collapsed ? [] : [{ name: "", sessions: sectionSessions }],
      collapsible: true,
      collapsed,
      selected: selectedRepo === repo.key,
    } satisfies RenderSection;
  });
  return [...repos, ...archived];
}

function cockpitSectionsForSessions(
  sessions: RenderSession[],
  allSessions: RenderSession[],
  archiveDisclosure?: ArchiveDisclosure,
  collapsedSections: ReadonlySet<CollapsibleSection> = new Set(),
  selectedSection?: CollapsibleSection,
  filterActive = false,
  coach = false,
): RenderSection[] {
  return COCKPIT_TIER_ORDER.flatMap((tier) => {
    const sectionSessions = sessions.filter((session) => session.cockpitTier === tier);
    const allSectionSessions = allSessions.filter((session) => session.cockpitTier === tier);
    if (!allSectionSessions.length && (!coach || tier === "archived")) return [];
    const collapsed = !alwaysExpanded(tier) && collapsedSections.has(tier);
    // The projection already limits a folded tier to its revealed tree, so keep any rows it passed through.
    const groups = collapsed && !filterActive && !sectionSessions.length ? [] : [{ name: "", sessions: sectionSessions }];
    const renderedIds = new Set(groups.flatMap((group) => group.sessions.map((session) => session.id)));
    const hiddenUnreadCount = collapsed && (tier === "active" || tier === "quiet")
      ? allSectionSessions.filter((session) => session.id === session.cockpitOwnerId
        && session.displayStatus === "waiting" && !renderedIds.has(session.id)).length
      : 0;
    const replyCount = allSectionSessions.filter((session) => session.id === session.cockpitOwnerId && isReply(session.cockpitPlacement)).length;
    const runningSubagentCount = tier === "active" ? allSectionSessions
      .filter((session) => session.id === session.cockpitOwnerId)
      .reduce((sum, session) => sum + (session.runningSubagentCount ?? 0), 0) : 0;
    return [{
      key: tier,
      cockpitTier: tier,
      title: COCKPIT_ROW_LABELS[tier],
      sessionsTotal: new Set(allSectionSessions.map((session) => session.cockpitOwnerId)).size,
      hiddenChildRequestCount: allSectionSessions
        .filter((session) => session.id === session.cockpitOwnerId)
        .reduce((sum, session) => sum + (session.hiddenChildRequestCount ?? 0), 0),
      ...(replyCount ? { replyCount } : {}),
      ...(hiddenUnreadCount ? { hiddenUnreadCount } : {}),
      ...(runningSubagentCount ? { runningSubagentCount } : {}),
      groups,
      collapsible: !alwaysExpanded(tier),
      collapsed,
      selected: !alwaysExpanded(tier) && selectedSection === tier,
      ...(coach && tier !== "archived" ? { lesson: COCKPIT_TIER_LESSONS[tier] } : {}),
      ...(tier === "archived" && archiveDisclosure ? { archiveDisclosure } : {}),
    } satisfies RenderSection];
  });
}

interface DescendantSubagentStats {
  total: number;
  running: number;
  failed: number;
  firstRunning?: RuntimeSession;
  firstAsking?: RuntimeSession;
}

function descendantSubagentStats(
  sessions: RuntimeSession[],
  tree: SessionTreeIndex<RuntimeSession>,
): Map<string, DescendantSubagentStats> {
  const stats = new Map<string, DescendantSubagentStats>();
  for (const session of sessions) {
    if (session.kind !== "subagent") continue;
    for (const parentId of tree.trace(session).linkedParentIds) {
      const current = stats.get(parentId) ?? { total: 0, running: 0, failed: 0 };
      current.total += 1;
      if (session.status === "error") current.failed += 1;
      if (session.status === "starting" || session.status === "running") {
        current.running += 1;
        current.firstRunning ??= session;
        if (runningQuestion(session)) current.firstAsking ??= session;
      }
      stats.set(parentId, current);
    }
  }
  return stats;
}

function descendantAttentionIds(
  sessions: RuntimeSession[],
  ownerById: ReadonlyMap<string, string>,
): Map<string, Set<string>> {
  const ids = new Map<string, Set<string>>();
  for (const session of sessions) {
    if (session.kind !== "subagent" || !(visibleAttention(session) ?? runningQuestion(session))) continue;
    const ownerId = ownerById.get(session.id);
    if (!ownerId || ownerId === session.id) continue;
    const descendants = ids.get(ownerId) ?? new Set<string>();
    descendants.add(session.id);
    ids.set(ownerId, descendants);
  }
  return ids;
}

function toRenderSession(session: RuntimeSession, selected: boolean, sessions: RuntimeSession[], tree: SessionTreeIndex<RuntimeSession>, now: number | undefined, pinSlot: number | undefined, pinned: boolean, pinFocused: boolean, subagentStats: DescendantSubagentStats | undefined, boardExpanded: boolean, cockpitTier: CockpitTier, cockpitOwnerId: string, cockpitPlacement: CockpitPlacementReason, hiddenChildRequestCount: number, repoIdentity: RepoIdentity, unopenedBadge: boolean, stallMinutes?: StallMinutes): RenderSession {
  const displayStatus = displayStatusFor(session.status);
  const run = orchestratorRun(session, tree, now, stallMinutes);
  // An orchestrator's age is its last ticket move: the agent itself spends its time waiting on runners.
  const ageAt = run?.lastMoveAt ?? session.lastActivityAt;
  const worktree = primaryWorktree(session);
  const lifecycle = effectiveSessionLifecycle(session, sessions, tree);
  const attention = visibleAttention(session);
  const question = runningQuestion(session);
  const evidence = handoffEvidence(session);
  const waiting = subagentStats?.running ? waitingForHelpers(session, tree.descendants(session.id)) : undefined;
  const closure = sessionClosure(session);
  const split = subagentStats?.running ? helperSplit(session.id, tree.descendants(session.id)) : undefined;
  const count = runCount(session);
  const tally = runTally(session);
  const called = now === undefined ? undefined : longCall(session, now);
  return {
    id: session.id,
    cockpitTier,
    cockpitOwnerId,
    cockpitPlacement,
    title: session.title,
    repoCount: 1 + (session.additionalCwds?.length ?? 0),
    repoKey: repoIdentity.key,
    repoLabel: repoIdentity.label,
    group: session.group,
    section: lifecycle.section,
    ...(closure ? { closure } : {}),
    ...archivedAge(lifecycle.section, lifecycle.bucketChangedAt, now),
    activityAge: activityAge(ageAt, now),
    ...laterAt(session, now),
    ...notReporting(session.statusEvidence, now),
    status: session.status,
    statusEvidence: session.statusEvidence,
    displayStatus,
    symbol: symbolFor(displayStatus, selected, now),
    selected,
    error: session.error,
    ...(turnEndOf(session) ? { turnEnd: turnEndOf(session) } : {}),
    kind: session.kind ?? "main",
    depth: sessionDepth(session, sessions, tree),
    parentId: listedParent(session),
    agentName: session.agentName,
    taskPreview: session.taskPreview,
    ...(session.kind === "subagent" ? { helper: helperFacts(session, tree.get(session.parentId ?? ""), now) } : {}),
    context: session.context,
    ...(session.activity && (session.ended || session.status !== "stopped") ? { activity: session.activity } : {}),
    ...(called === undefined ? {} : { callAge: ageLabel(called) }),
    ...(session.model && (session.ended || session.status !== "stopped") ? { model: session.model } : {}),
    ...(session.contextUsage && session.status !== "stopped" ? { contextPercent: contextPercent(session.contextUsage), ...(session.contextUsage.afterCompaction ? { afterCompaction: true as const } : {}) } : {}),
    ...(session.context?.progress ? { progress: session.context.progress } : {}),
    ...ticketDisplay(session),
    ...(session.kind !== "subagent" && subagentStats?.total ? {
      boardDescendantCount: subagentStats.total,
      boardExpanded,
      ...(subagentStats.running ? { runningSubagentCount: subagentStats.running } : {}),
      ...(subagentStats.failed ? { failedSubagentCount: subagentStats.failed } : {}),
      ...(subagentStats.firstRunning ? { runningSubagent: {
        agentName: subagentStats.firstRunning.agentName ?? "subagent",
        ...(subagentStats.firstRunning.taskPreview?.trim() ? { taskPreview: subagentStats.firstRunning.taskPreview.trim() } : {}),
      } } : {}),
      ...(subagentStats.firstAsking ? { askingSubagent: { agentName: subagentStats.firstAsking.agentName ?? "subagent", question: outcomeHeadline(runningQuestion(subagentStats.firstAsking)!) } } : {}),
      ...(session.id === cockpitOwnerId && hiddenChildRequestCount ? { hiddenChildRequestCount } : {}),
    } : {}),
    ...(waiting ? { waiting } : {}),
    ...(split ? { helperSplit: split } : {}),
    ...(attention ? { attention } : {}),
    ...(question ? { question } : {}),
    ...(session.reply ? { reply: session.reply } : {}),
    ...(evidence ? { evidence } : {}),
    workflow: session.workflow,
    ...(!session.workflow && session.lens ? { lens: session.lens } : {}),
    worktreeBranch: worktree?.branch ?? session.worktreeBranch,
    worktreeLifecycle: effectiveWorktreeLifecycle(session),
    worktreeMarker: worktreeGlyph(worktreeMarker(session)),
    ...(orchestrates(session) ? { orchestrator: true } : {}),
    ...(run ? { run } : {}),
    ...(count ? { runCount: count, runTally: `${tally!.completed}/${tally!.total}` } : {}),
    ...(orchestrates(session) && session.orchestration!.goal ? { runGoal: session.orchestration!.goal } : {}),
    ...orchestratedTicket(session, tree),
    ...(pinned ? { pinned: true } : {}),
    ...(pinSlot !== undefined ? { pinSlot } : {}),
    ...(pinFocused ? { pinFocused: true } : {}),
    ...(unopenedBadge && isUnopened(session, sessions, tree) ? { unopened: true } : {}),
  };
}

function helperFacts(session: RuntimeSession, parent: RuntimeSession | undefined, now: number | undefined): NonNullable<RenderSession["helper"]> {
  const { agentType, task, spend, ended, lastRun } = session;
  const live = session.status === "running" || session.status === "starting";
  const until = lastRun?.until ?? (live ? now : undefined);
  const lead = helperLead(session);
  return {
    ...(lead ? { lead } : {}),
    ...(parent ? { parent: parent.agentName ?? parent.title } : {}),
    ...(agentType ? { agent: agentType } : {}), ...(task ? { task } : {}), ...(spend ? { spend } : {}),
    repoName: basename(primaryWorktree(session)?.repoRoot ?? session.cwd),
    ...(ended ? { ended: ended.how, ...(now === undefined ? {} : { endedAge: ageLabel(Math.max(0, now - ended.at), "now") }) } : {}),
    ...(lastRun && until !== undefined ? { runAge: ageLabel(Math.max(0, until - lastRun.since)) } : {}),
  };
}

function archivedAge(section: SessionSection, changedAt: number | undefined, now: number | undefined): Pick<RenderSession, "archivedAge"> {
  if (section !== "archived" || changedAt === undefined || now === undefined) return {};
  return { archivedAge: ageLabel(Math.max(0, now - changedAt), "now") };
}

function notReporting(evidence: RuntimeSession["statusEvidence"], now: number | undefined): Pick<RenderSession, "notReportingAge"> {
  const since = evidence?.reason === "heartbeat-stale" ? evidence.heartbeat.updatedAt : undefined;
  return since === undefined || now === undefined ? {} : { notReportingAge: ageLabel(Math.max(0, now - since)) };
}

function laterAt(session: RuntimeSession, now: number | undefined): Pick<RenderSession, "laterAt"> {
  const snooze = session.deferred ? effectiveSnooze(session) : undefined;
  return snooze ? { laterAt: `Later ${wakeTime(snooze.until, now ?? Date.now())}` } : {};
}

function activityAge(lastActivityAt: number | undefined, now: number | undefined): string | undefined {
  if (lastActivityAt === undefined || now === undefined) return undefined;
  return ageLabel(Math.max(0, now - lastActivityAt), "now");
}

/** The run of an orchestrator without a workflow position, with each direct runner child's own step and state. */
export function orchestratorRun(session: RuntimeSession, tree: SessionTreeIndex<RuntimeSession>, now: number | undefined, limits?: StallMinutes): RunView | undefined {
  const run = declaredRun(session);
  if (!run) return undefined;
  const runners = new Map<string, RunnerFacts>();
  for (const child of tree.descendants(session.id)) {
    const ticketId = child.ended ? undefined : runnerTicket(child, session)?.toLowerCase();
    if (!ticketId) continue;
    const step = child.workflow?.steps[child.workflow.activeIndex]?.short;
    // The newest runner per ticket wins: a relaunched runner replaces a failed one.
    const previous = runners.get(ticketId);
    if (previous?.since !== undefined && (child.workflow?.updatedAt ?? 0) < previous.since) continue;
    runners.set(ticketId, {
      sessionId: child.id,
      ...(step ? { step } : {}),
      ...(child.workflow?.updatedAt !== undefined ? { since: child.workflow.updatedAt } : {}),
      status: displayStatusFor(child.status),
      ...(isCompacting(child.activity) ? { doing: `Compacting${glyphs.ellipsis}` } : child.workflow?.lens?.doing ? { doing: child.workflow.lens.doing } : {}),
    });
  }
  return runView(run, now ?? Date.now(), runners, limits, session.orchestration!.ticketIds);
}

/** Only a direct child that works one of its parent's run tickets is a runner; nested helpers stay plain. */
function orchestratedTicket(session: RuntimeSession, tree: SessionTreeIndex<RuntimeSession>): Pick<RenderSession, "orchestratedTicket"> {
  const ticketId = session.parentId ? runnerTicket(session, tree.get(session.parentId)) : undefined;
  return ticketId ? { orchestratedTicket: ticketId } : {};
}

/** Only a direct child that works one of its parent's run tickets is a runner, named by that ticket; nested helpers stay plain. */
export function runnerTicket(session: RuntimeSession, parent: RuntimeSession | undefined): string | undefined {
  const ticketId = session.kind === "subagent" && parent && session.parentId === parent.id ? session.workflow?.ticketId?.toLowerCase() : undefined;
  return ticketId ? parent!.orchestration?.ticketIds.find((id) => id.toLowerCase() === ticketId) : undefined;
}

function displayStatusFor(status: SessionStatus): RenderSession["displayStatus"] {
  if (status === "starting") return "running";
  return status;
}

export const SPINNER_FRAMES = glyphs.spinner;
export const SPINNER_FRAME_MS = 250;

/** Only the selected running row animates, and only when the render has a clock. */
function symbolFor(status: RenderSession["displayStatus"], selected: boolean, now: number | undefined): string {
  switch (status) {
    case "running": return !selected || now === undefined ? glyphs.running : SPINNER_FRAMES[Math.floor(now / SPINNER_FRAME_MS) % SPINNER_FRAMES.length]!;
    case "waiting": return glyphs.waiting;
    case "idle": return glyphs.idle;
    case "error": return glyphs.error;
    case "stopped": return glyphs.stopped;
  }
}
