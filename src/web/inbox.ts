import { createHash } from "node:crypto";
import { basename } from "node:path";
import { interactionTarget } from "../app/session-interaction.js";
import { historicalForks, historicalForkSource } from "../core/registry.js";
import type { SessionSection } from "../core/session-bucket.js";
import { listedParent } from "../core/session-tree.js";
import { artifactText } from "../core/session-context.js";
import { plainTerminalText } from "../core/terminal-text.js";
import type { HelperEnd, HelperEnding, RuntimeSession, SessionAction, SessionAttentionKind, SessionSpend, SessionCompaction, SessionClosure, SessionStatus, WorkflowLensCount, WorkflowLensState } from "../core/types.js";
import { evidenceAction, foldedWord, foldsAway, handoffEvidence, declaredRun, helperLead, helperSplit, isCompacting, isDocument, leadNamesRun, longCall, orchestrates, outcomeHeadline, remainingWords, rowDoing, rowLead, runCount, sameName, waitedFor, waitingForHelpers, waitingWord, waitWords, type HandoffEvidence, type HelperWait, type RowLead, type RowLeadFacts } from "../core/row-lead.js";
import { activityLabel, fitRun, fitStepper, runParts, workflowStepper, type StepperPart } from "../core/stepper.js";
import { searchableValues } from "../core/dashboard-filter.js";
// The page draws the Nerd Font set from its bundled font, whatever glyph mode the dashboard runs in.
import { nerd } from "../core/glyph-sets.js";
import { inStepLabel, type StallMinutes } from "../core/run-view.js";
import { callWords } from "../core/tool-action.js";
import { failedTurn, turnEndOf, turnEndWords } from "../core/turn.js";
import { compactionText, contextPercent } from "../core/heartbeat.js";
import { primaryWorktree } from "../core/worktree.js";
import { ticketDisplay } from "../core/ticket-display.js";
import { ageLabel } from "../tui/age.js";
import { effectiveSessionLifecycle } from "../tui/archive-section.js";
import { modelTag, modelVendor, type ModelVendor } from "../tui/model-badge.js";
import { buildDashboardProjection, isUnopened, orchestratorRun, runnerTicket, type DashboardProjection } from "../tui/render-model.js";
import { effectiveSnooze, isUnread, runningQuestion, visibleAttention } from "../core/unread.js";
import { worktreeMarker } from "../core/worktree-lifecycle.js";
import { OLDER_HUB, placementReason, statusEvidenceFacts } from "../tui/status-evidence.js";

/** `needs-you` holds the requests, then the unread replies: its sessions without `attention`. */
export type InboxTierName = "needs-you" | "health" | "new" | "active" | "quiet";

export interface InboxAttention {
  requestId?: string;
  kind: SessionAttentionKind;
  text: string;
  title?: string;
  recommendation?: string;
  reply?: string;
  artifact?: string;
}

export interface InboxSession {
  id: string;
  /** Exact write target; the client echoes these so a restarted session rejects a stale card. */
  piSessionId?: string;
  instanceId?: string;
  title: string;
  group: string;
  status: SessionStatus;
  /** How the last turn ended when it did not finish. The session still lives: a failed one is a fault only in its looks. */
  turnEnd?: "failed" | "interrupted";
  /** A helper that is gone, kept in memory: how it ended. */
  ended?: HelperEnd;
  /** A helper whose conversation is being compacted, whatever state its producer reports. */
  compacting?: true;
  age?: string;
  ticketId?: string;
  /** The branch of its worktree, only without a ticket to name the work. */
  branch?: string;
  subtitle?: string;
  /** Producer label of the active step (its id only without a short), and every step's short code with its positional state. */
  step?: string;
  /** The active step's short code, for the list row. */
  stepShort?: string;
  /** The live mode's short, which the row names in the step short's place; absent for a stopped session. */
  mode?: string;
  /** The producer marks the current step complete. */
  stepDone?: true;
  /** The current step's place, from 1; kept when the step is complete. */
  stepAt?: number;
  /** The producer's activity in the dashboard board's words (`activityLabel()`). */
  activity?: string;
  /** The producer lens's progress, only with a positive total, and its unit. */
  progress?: { completed: number; total: number; unit?: string };
  /** Archived parents only: the explicit outcome. */
  closure?: SessionClosure;
  steps?: { short: string; label?: string; state: "done" | "active" | "pending" }[];
  attention?: InboxAttention;
  /** Explicit evidence on the current visible ready handoff. */
  /** `document`: a file to read, drawn as Markdown. */
  evidence?: HandoffEvidence & { action: string; document?: true };
  /** Mark read has something to do: the dashboard's own rule, so the chat chip and the palette agree. */
  unread: boolean;
  /**
   * The snooze still bound to this row's outstanding request, before or after its deadline, so a later snooze or wake
   * can name its revision. `deferred` says it hides the request at the last refresh; the request stays unread.
   */
  snooze?: { requestId: string; revision: string; until: number; deferred?: true };
  /**
   * The one status line the dashboard's roster leads with (`rowLead()`), by its kind, which the page words; plain and
   * bounded. Absent when the row leads with its `stepper`.
   */
  line?: { kind: InboxLineKind; text: string; tone?: "request" | "fault" | "live" };
  /** The current workflow step's nodes under its name, in the dashboard's list-row form; it names the step, so the row's title leaves the step out. */
  stepper?: InboxStepper;
  /** The status line reads ORCH (`leadNamesRun()`); on a row that draws no such line the `⊛` marks the run. */
  runLine?: true;
  /** An orchestrator's committed tickets, `2 of 7 done`, after what the row says; only with `runLine`. */
  runCount?: string;
  /** Board cards only: the stepper in the dashboard board's full form, fitted to a board card, or an orchestrator's run, whose list row says it in words; absent when a request or fault takes the line. */
  boardStepper?: InboxStepper;
  /** Board cards only: the line in place of `line` where they differ. The ticket line already names an orchestrator's goal, so its card keeps the last call. */
  boardLine?: InboxSession["line"];
  /** The live model's short tag and who makes it, for its icon; absent for a stopped session. */
  modelTag?: string;
  vendor?: InboxVendor;
  /** The first children at any depth in tree order, running first, for the list's micro rows; only a long call's age in them moves with the clock. */
  children?: InboxListChild[];
  /** Children beyond `children`, without the ended ones that fold. */
  moreChildren?: number;
  /** The line the ended children fold under, such as `18 finished`, with the exact endings Remove all takes; the first of them follow the others in `children`. */
  endedFold?: { text: string; count: number; endings: HelperEnding[] };
  /**
   * Only while the agent works: the call in flight in words (`callWords()`) with its start. Without one it waits for the
   * model, writes, or compacts.
   */
  work?: { call?: { text: string; at: number }; compacting?: true };
  /** How long the call in flight has run, once that is long (`longCall()`). */
  callAge?: string;
  /** It waits for its helpers (`waitingForHelpers()`): the state word, and for whom. */
  wait?: { word: string; on: string };
  /** The running compaction, or how the last one ended, in the dashboard's words; `at` tells one from the next. */
  compaction?: { phase: SessionCompaction["phase"]; at: number; text: string };
  /**
   * A live session's context window: tokens used, window size, and the percent used. After a compaction the size is an
   * estimate, or absent until the next response.
   */
  contextUse?: { tokens?: number; window: number; percent?: number; afterCompaction?: true };
  /** The repository the dashboard groups this owner under: a short hash of its path as `key`, never the path. `same`: its name only repeats the group. */
  repo?: { key: string; label: string; same?: true };
  /** What is left to do after the work, as the dashboard's row says it, and shorter for a crowded one; never on an archived row. */
  remaining?: { text: string; short: string };
  /** The dashboard's title markers: the worktree's state (`⎇`, `⇡` awaiting merge, `⚠` check), an orchestrator's `⊛`, `⧉N` repositories (only above one), and `new`. */
  worktree?: WorktreeKind;
  orchestrator?: true;
  ticketCount?: number;
  repoCount?: number;
  unopened?: true;
  runningSubagents: number;
  hiddenChildRequests: number;
  canInteract: boolean;
  /** The dashboard filter's terms (`searchableValues()`), each bounded on its own; the page matches each apart. */
  search: string[];
}

/** What a status line leads with: `rowLead()`'s kind, a request by its kind. */
export type InboxLineKind = `request-${SessionAttentionKind}` | "error" | "failed" | "interrupted" | "stale" | "compacting" | "waiting" | "reply" | "doing" | "now" | "last" | "sub" | "said" | "task";

/** The maker of a session's model, by the name of its icon. */
export type InboxVendor = ModelVendor | "other";

/** The dashboard's stepper, already fitted: a row of toned text parts, each node starting at a `start` part. */
export interface InboxStepper { kind: "step" | "run"; label: string; parts: StepperPart[] }

/** `endedAt` tells its ending from a later one. `ticket` names a runner of one of the parent's run tickets (`⊛ <ticket>`); `attention` is the child's own visible request, or the question it waits on while it runs; that question is the `text`. `asks` is what its request says. `task` is its launch task for the page's filter, never drawn, and only where `text` says something else. `under` is the subagent a nested one hangs under. */
export interface InboxListChild { id: string; name: string; under?: string; status: SessionStatus; ended?: HelperEnd; endedAt?: number; step?: string; mode?: string; stepDone?: true; text?: string; task?: string; ticket?: string; attention?: SessionAttentionKind; asks?: string; compacting?: true; callAge?: string }
/** The worktree marker's state, as the dashboard draws it: `⎇` active, `⇡` awaiting merge, `⚠` check. */
export type WorktreeKind = "active" | "merge" | "check";
const WORKTREE_KINDS = { "⎇": "active", "⇡": "merge", "⚠": "check" } as const;
const worktreeKind = (row: RuntimeSession): WorktreeKind | undefined => { const marker = worktreeMarker(row); return marker && WORKTREE_KINDS[marker]; };
/** `⧉N`: a multi-repo session's repository count, only above one. */
const repoCountOf = (row: RuntimeSession) => { const count = 1 + (row.additionalCwds?.length ?? 0); return count > 1 ? { repoCount: count } : {}; };

/** One child in the card's subagent list: what its producer publishes, plain and bounded. `run` is its current run or, once it ended, its last one; `last` its DOING, else its live or last tool call. `under` is as in the list. */
export interface InboxChild { id: string; name: string; ticket?: string; under?: string; status: SessionStatus; ended?: HelperEnd; task?: string; step?: string; age?: string; run?: { since: number; until?: number }; doing?: string; last?: string; asks?: string; compacting?: true }

/** What only a helper's page shows: who it is, what it was asked, its run, what it used, and its neighbours under the same one. */
export interface InboxHelper {
  /** The subagent a nested one is listed under; absent when that is the main session. */
  under?: HelperLink;
  /** When its producer launched it with its task, and the agent that did; no name once a removal moved it under another. */
  startedAt: number;
  startedBy?: string;
  agent?: string;
  /** The whole task when `whole`, with its line breaks; else the producer's short preview. */
  task?: { text: string; whole?: true };
  run?: { since: number; until?: number };
  ended?: { how: HelperEnd; at: number };
  spend?: SessionSpend;
  place: { at: number; of: number; previous?: HelperLink; next?: HelperLink };
}
interface HelperLink { id: string; name: string }

export interface InboxTier { tier: InboxTierName; sessions: InboxSession[] }
/** One board lane: a canonical workflow step (empty when no parent is on it), or OTHER ACTIVE. Parent ids only. */
interface InboxLane { key: string; short?: string; title: string; other?: true; count: number; sessions: string[] }
export interface InboxSnapshot { now: number; requestCount: number; tiers: InboxTier[]; backlog: InboxSession[]; archived: InboxSession[]; archivedTotal?: number; board?: { lanes: InboxLane[] } }
/** The dashboard's live details for one session, in its words: present only with runtime evidence. */
interface InboxDetails { tmux: string; heartbeat?: string; read?: string; placement: string; hub?: string }

/** The selected session's card: the dashboard card's fields, bounded plain text, absent when empty. */
export interface InboxCard {
  /** The current step's place and name from the producer's own steps, else its one active stage. */
  step?: { at: number; of: number; label: string; done?: true };
  run?: ReturnType<typeof previewRun>;
  section: SessionSection;
  /** The producer's most recent ready outcome, including after it was read. */
  lastOutcome?: string;
  /** When its producer published it, which tells whether it came after your last message. */
  lastOutcomeAt?: number;
  goal?: string;
  doing?: string;
  /** An errored session's whole fault, bounded at the text limit rather than the row line's. */
  error?: string;
  /** When it failed: the fault's own time, else its last sign of life. Opening the session never moves it. */
  errorAt?: number;
  /** The current workflow step's nodes with every label, as the dashboard card draws them. */
  stepper?: InboxStepper;
  /** The active node's own count. `all` adds up every phase, only when each sends its count. A gate counts something else, so it has no `phase`. */
  nodeCount?: { text: string; phase?: true; all?: WorkflowLensCount };
  /** What is left to do, one item each with its detail. */
  remaining?: { label: string; detail?: string }[];
  /** A lens without a stepper keeps its stages, pass and summary on WHERE. */
  stages?: { label: string; state: "done" | "active" | "pending" }[];
  pass?: number;
  summary?: string;
  mode?: string;
  /** `progress` counts the whole list, for the head's meter. */
  list?: { label: string; head?: string; items: { state: WorkflowLensState; text: string }[]; before: number; after: number; progress?: { completed: number; total: number } };
  now?: string;
  /** The same call as the preview words it (`callWords()`), its bounded argument and its start. */
  running?: { text: string; detail?: string; at: number };
  /** A working session's last event (`SessionActivity.eventAt`); absent when Pi did not say. */
  eventAt?: number;
  /** Every finished call the heartbeat publishes, newest first: the page shows three as Recent and folds the rest. */
  log: { text: string; at: number }[];
  /** The session's children at any depth in tree order, running first. The row's `runningSubagents` still counts every running descendant. */
  subagents: InboxChild[];
  /** Running direct and nested subagents apart, over the whole tree, when both exist (`helperSplit()`). */
  helperSplit?: string;
  /** The model's short tag and its thinking level apart, for the readout's model key. */
  modelTag?: string;
  vendor?: InboxVendor;
  thinking?: string;
  repo?: string;
  branch?: string;
  /** WHERE names the state the row marker hints at: `⇡ merge <branch>`, `⚠ check <branch>`. */
  worktree?: WorktreeKind;
  repoCount?: number;
  /** The exact session this one was forked from by editing a message, and the sessions made from its own messages, oldest first. */
  forkOf?: { id: string; title: string; piSessionId: string };
  forks?: InboxFork[];
  helper?: InboxHelper;
}

/** `entryId` is the edited prompt; `piSessionId` the conversation a link may open, never a later one. */
interface InboxFork { id: string; title: string; status: SessionStatus; at: number; entryId: string; piSessionId: string }

const TITLE_CHARS = 120;
const TEXT_CHARS = 2_000;
const CARD_CHARS = 240;
const ITEM_CHARS = 160;
const CARD_LIST_ITEMS = 12;
/** Items shown before the open one, as in the dashboard card. */
const CARD_LIST_BEFORE = 2;
const CARD_SUBAGENTS = 24;
const LIST_CHILDREN = 8;
const LINE_CHARS = 240;
const SEARCH_CHARS = 120;
/**
 * Cells a stepper is fitted to. A list row keeps one line, so it takes what a 360px phone's row holds beside the
 * label column; a card wraps between nodes, so it takes every label of a short plan.
 */
const ROW_STEPPER_CELLS = 28;
const CARD_STEPPER_CELLS = 72;
/** A board card's room for the full-form stepper, as the dashboard's 44-cell board column holds it; a run is fitted to it too. */
const BOARD_STEPPER_CELLS = 44;
/** Steps past this many get a board heading only when a parent is on them. */
const BOARD_EMPTY_STEPS = 12;
/** The phone shows only the newest archived parents; older ones stay in the terminal dashboard. */
const INBOX_ARCHIVED_LIMIT = 20;

export function boundedText(value: string | undefined, limit: number): string | undefined {
  if (!value) return undefined;
  const text = plainTerminalText(value);
  if (!text) return undefined;
  const chars = [...text];
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("")}…` : text;
}

/** A session's project as the page names it. */
export const projectName = (row: Pick<RuntimeSession, "group">): string => boundedText(row.group, TITLE_CHARS) ?? "";

/** A parent's title as the page shows it: bounded, or its id when it has none. Delete confirms against this form. */
export function displayTitle(row: Pick<RuntimeSession, "id" | "title">): string {
  return boundedText(row.title, TITLE_CHARS) ?? row.id;
}

/** The phone's view of the fleet: owner trees in the Status cockpit's tiers and order, plus the newest archived parents apart. */
export function buildInboxSnapshot(sessions: RuntimeSession[], now: number): InboxSnapshot {
  const projection = buildDashboardProjection({ sessions, archiveExpanded: true });
  const repo = (row: RuntimeSession) => repoOf(projection, row);
  const board = boardLanes(projection);
  const onBoard = new Set(board?.lanes.flatMap((lane) => lane.sessions));
  const tiers: InboxTier[] = [];
  const archived: InboxSession[] = [];
  const backlog: { row: RuntimeSession; session: InboxSession }[] = [];
  let requestCount = 0;
  let archivedTotal = 0;
  for (const row of projection.visible) {
    const tier = projection.cockpitTierById.get(row.id);
    // Subagents are never list rows; one whose parent is gone owns its own tree in the cockpit and is not listed.
    if (!tier || row.kind === "subagent" || projection.cockpitOwnerById.get(row.id) !== row.id) continue;
    const descendants = projection.allTree.descendants(row.id);
    if (tier === "archived") {
      archivedTotal++;
      if (archived.length < INBOX_ARCHIVED_LIMIT) archived.push(inboxSession(row, descendants, now, projection, false, repo(row)));
      continue;
    }
    // Parked work leaves the working tiers on the phone: never counted or announced.
    if (sectionOf(row, projection) === "backlog") {
      backlog.push({ row, session: inboxSession(row, descendants, now, projection, true, repo(row)) });
      continue;
    }
    const session = inboxSession(row, descendants, now, projection, true, repo(row), onBoard.has(row.id));
    if (session.attention) requestCount += 1;
    const last = tiers.at(-1);
    if (last?.tier === tier) last.sessions.push(session);
    else tiers.push({ tier, sessions: [session] });
  }
  backlog.sort((a, b) => (b.row.bucketChangedAt ?? 0) - (a.row.bucketChangedAt ?? 0));
  return { now, requestCount, tiers, backlog: backlog.slice(0, INBOX_ARCHIVED_LIMIT).map((entry) => entry.session), archived, ...(archivedTotal > archived.length ? { archivedTotal } : {}), ...(board ? { board } : {}) };
}

/**
 * The dashboard board's lanes as headings and parent ids: one per step of the canonical workflow, empty when no parent
 * is on it, then OTHER ACTIVE, which is the whole board without a canonical workflow. Cards keep the lane the
 * projection gives them. No Active session, no board.
 */
function boardLanes(projection: DashboardProjection): InboxSnapshot["board"] {
  const { workflow, lanes } = projection.boardProjection;
  if (!lanes.length) return undefined;
  const parents = (rows: readonly RuntimeSession[]) => rows.filter((row) => row.kind !== "subagent").map((row) => row.id);
  const other = lanes.find((lane) => lane.other);
  return { lanes: [
    // A producer's step list is not capped: empty headings stop after the first few; a step with cards always shows.
    ...(workflow?.steps ?? []).flatMap((step, index) => {
      const lane = lanes.find((item) => !item.other && item.key === step.id);
      if (!lane && index >= BOARD_EMPTY_STEPS) return [];
      const short = boundedText(step.short, 16);
      return [{ key: boundedText(step.id, 64) ?? "", ...(short ? { short } : {}), title: boundedText(step.label ?? step.id, 60) ?? "", count: lane?.parentCount ?? 0, sessions: lane ? parents(lane.rows) : [] }];
    }),
    ...(other ? [{ key: other.key, title: other.title, other: true as const, count: other.parentCount, sessions: parents(other.rows) }] : []),
  ] };
}

/** The owner's repository as the dashboard's repo grouping names it; the path itself never leaves the server. */
function repoOf(projection: DashboardProjection, row: RuntimeSession): InboxSession["repo"] {
  const identity = projection.repoIdentityByOwnerId.get(row.id);
  if (!identity) return undefined;
  return { key: createHash("sha256").update(identity.key).digest("hex").slice(0, 12), label: boundedText(identity.label, TITLE_CHARS) ?? "", ...(sameName(identity.label, row.group) ? { same: true as const } : {}) };
}

/** The dashboard's `i` facts in its own words: tmux, heartbeat, read state, and the tier with its placement reason. */
function inboxDetails(row: RuntimeSession, projection: DashboardProjection, now: number): InboxDetails | undefined {
  const evidence = row.statusEvidence;
  const placement = projection.cockpitPlacementById.get(row.id);
  const tier = projection.cockpitTierById.get(row.id);
  if (!evidence || !placement || !tier) return undefined;
  const facts = new Map(statusEvidenceFacts(evidence, now).flatMap((field) => field.kind === "fact" ? [[field.label, field.value]] : []));
  const reason = placementReason(placement, row.id);
  const text = (value: string | undefined) => boundedText(value, CARD_CHARS);
  return {
    tmux: text(facts.get("tmux")) ?? "",
    ...(text(facts.get("heartbeat")) ? { heartbeat: text(facts.get("heartbeat")) } : {}),
    // As the dashboard's details: a read state that does not affect the result is left out.
    ...(evidence.acknowledgement.state !== "not-applicable" && text(facts.get("read")) ? { read: text(facts.get("read")) } : {}),
    ...(evidence.heartbeat.olderHub ? { hub: `${OLDER_HUB}. Reload Pi in All actions updates it.` } : {}),
    placement: text([tier.replace("-", " "), reason].filter(Boolean).join(" · ")) ?? "",
  };
}

const sectionOf = (row: RuntimeSession, projection: DashboardProjection) => effectiveSessionLifecycle(row, projection.allRows, projection.allTree).section;

/** One parent's row and card, without the list's caps, so any parent the page shows can be opened. */
export function inboxDetail(sessions: RuntimeSession[], id: string, now: number, stallMinutes?: StallMinutes): { session: InboxSession; card: InboxCard; details?: InboxDetails } | undefined {
  const projection = buildDashboardProjection({ sessions, archiveExpanded: true });
  const row = projection.allTree.get(id);
  if (!row || row.kind === "subagent" || projection.cockpitOwnerById.get(row.id) !== row.id) return undefined;
  const descendants = projection.allTree.descendants(row.id);
  const section = sectionOf(row, projection);
  const details = inboxDetails(row, projection, now);
  const card = inboxCard(row, descendants, section, now);
  Object.assign(card, forkLinks(sessions, row.id));
  if (declaredRun(row)) card.run = previewRun(row, projection, now, stallMinutes);
  return { session: inboxSession(row, descendants, now, projection, section !== "archived", repoOf(projection, row)), card, ...(details ? { details } : {}) };
}

/** Both ends of the session's exact fork edges, as its card carries them. */
export function forkLinks(sessions: RuntimeSession[], id: string): Pick<InboxCard, "forkOf" | "forks"> {
  const source = historicalForkSource({ sessions }, id);
  const forks = historicalForks({ sessions }, id);
  return {
    ...(source ? { forkOf: { id: source.id, title: displayTitle(source), piSessionId: source.piSessionId! } } : {}),
    ...(forks.length ? { forks: forks.map((fork) => ({
      id: fork.id, title: displayTitle(fork), status: fork.status, at: fork.createdAt, entryId: fork.forkOrigin!.entryId, piSessionId: fork.piSessionId!,
    })) } : {}),
  };
}

/** The dashboard's ticket facts. Time goes as its minute label, so the card changes at most once a minute. */
function previewRun(row: RuntimeSession, projection: DashboardProjection, now: number, stallMinutes?: StallMinutes) {
  const run = orchestratorRun(row, projection.allTree, now, stallMinutes);
  if (!run?.tickets.length) return undefined;
  const labels = new Map<string, string>();
  for (const child of projection.allTree.descendants(row.id)) {
    if (!runnerTicket(child, row)) continue;
    for (const step of child.workflow!.steps) {
      const label = boundedText(step.label, TITLE_CHARS);
      if (label) labels.set(step.short, label);
    }
  }
  return {
    done: run.done, pr: run.pr, summary: run.summary, stepOrder: run.stepOrder,
    tickets: run.tickets.map(({ id, short, title, kind, step, blocker, commit, inStepMs, stalled, runner }) => ({
      id, short, title, kind, code: step, step: step && (labels.get(step) ?? step), blocker, commit, stalled,
      runnerId: runner?.status === "stopped" ? undefined : runner?.sessionId, doing: boundedText(runner?.doing, CARD_CHARS),
      time: inStepMs === undefined ? undefined : inStepLabel(inStepMs),
      // A working runner is the normal case, and a failed one already names the ticket's state.
      runner: runner && runner.status !== "running" && runner.status !== "error" ? runner.status : undefined,
    })),
  };
}

const running = (row: RuntimeSession) => row.status === "starting" || row.status === "running";

/** `{ key: value }` when the value has text within `limit`; otherwise nothing. */
const optional = <K extends string>(key: K, value: string | undefined, limit: number) => {
  const bounded = boundedText(value, limit);
  return bounded ? { [key]: bounded } as Record<K, string> : {};
};

/** A subagent's name in a parent's list: its agent name, else its title, else its id. */
export const childName = (child: RuntimeSession) => boundedText(child.agentName ?? child.title, 60) ?? child.id;

/** Oldest first, by creation: tree order follows activity, and a child's clock must not reorder the snapshot. */
const byCreation = (a: RuntimeSession, b: RuntimeSession) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The subagents listed right under this one, running first and ended last, the newest end first. */
function directChildren(row: RuntimeSession, descendants: readonly RuntimeSession[]): RuntimeSession[] {
  const own = descendants.filter((child) => child.kind === "subagent" && listedParent(child) === row.id);
  const kids = own.filter((child) => !child.ended).sort(byCreation);
  return [...kids.filter(running), ...kids.filter((child) => !running(child)), ...own.filter((child) => child.ended).sort((a, b) => b.ended!.at - a.ended!.at)];
}

/** Every subagent below this one, each followed by its own. */
const listedChildren = (row: RuntimeSession, descendants: readonly RuntimeSession[], first?: ReadonlySet<RuntimeSession>): RuntimeSession[] => {
  const direct = directChildren(row, descendants);
  const ordered = first?.size ? [...direct.filter((child) => first.has(child)), ...direct.filter((child) => !first.has(child))] : direct;
  return ordered.flatMap((child) => [child, ...listedChildren(child, descendants, first)]);
};

/** `rows` and all they hang under. */
function withAncestors(rows: readonly RuntimeSession[], all: readonly RuntimeSession[]): Set<RuntimeSession> {
  const kept = new Set<RuntimeSession>();
  for (const row of rows) for (let up: RuntimeSession | undefined = row; up && !kept.has(up); up = all.find((other) => other.id === listedParent(up!))) kept.add(up);
  return kept;
}

/** The rows a cap keeps, still in their order: those in `first` before the rest. */
function capped(rows: readonly RuntimeSession[], cap: number, first: ReadonlySet<RuntimeSession>): RuntimeSession[] {
  const kept = new Set([...rows.filter((row) => first.has(row)), ...rows.filter((row) => !first.has(row))].slice(0, cap));
  return rows.filter((row) => kept.has(row));
}

const underAs = (child: RuntimeSession, owner: RuntimeSession) => listedParent(child) === owner.id ? {} : { under: listedParent(child)! };
const compactingAs = (row: RuntimeSession) => !row.ended && row.status !== "stopped" && isCompacting(row.activity) ? { compacting: true as const } : {};
const endedAs = (row: RuntimeSession) => row.ended ? { ended: row.ended.how } : {};

function listChild(child: RuntimeSession, parent: RuntimeSession, now: number): InboxListChild {
  const step = boundedText(child.workflow?.steps[child.workflow.activeIndex]?.short, 16);
  const question = runningQuestion(child);
  const lead = helperLead(child);
  const text = boundedText(question ? outcomeHeadline(question) : lead?.kind === "now" ? nowWords(lead.action) : lead?.text, ITEM_CHARS);
  const task = boundedText(child.taskPreview, ITEM_CHARS);
  const ticket = boundedText(runnerTicket(child, parent), 60);
  const request = visibleAttention(child) ?? question;
  const asks = request && boundedText(outcomeHeadline(request), ITEM_CHARS);
  return { id: child.id, name: childName(child), ...underAs(child, parent), status: child.status, ...endedAs(child), ...(child.ended ? { endedAt: child.ended.at } : {}), ...(question ? {} : compactingAs(child)), ...(step ? { step, ...stepFacts(child) } : {}), ...(text ? { text } : {}), ...(task && task !== text ? { task } : {}),
    ...(ticket ? { ticket } : {}), ...(request ? { attention: request.kind } : {}), ...(asks ? { asks } : {}), ...callAgeAs(child, now) };
}

const callAgeAs = (row: RuntimeSession, now: number) => { const age = longCall(row, now); return age === undefined ? {} : { callAge: ageLabel(age) }; };

/**
 * The current step's mode and check, as the dashboard's `rosterStep()` draws them: the mode only while the session is
 * not stopped (`activeWorkflowMode()`), the check only when the producer marks the step complete.
 */
function stepFacts(row: RuntimeSession): { mode?: string; stepDone?: true } {
  const workflow = row.workflow;
  if (!workflow?.steps[workflow.activeIndex]) return {};
  const mode = row.status === "stopped" ? undefined : boundedText(workflow.activeMode?.short, 16);
  return { ...(mode ? { mode } : {}), ...(workflow.currentStepComplete === true ? { stepDone: true as const } : {}) };
}

/** The dashboard filter's terms, each bounded apart so one long field cannot crowd out repo or stage terms. */
function searchTerms(row: RuntimeSession): string[] {
  return [...new Set(searchableValues(row).flatMap((value) => boundedText(value, SEARCH_CHARS) ?? []))];
}

/** A run owns its outcome. The parent's last planning ticket and prior progress don't describe it. */
function sessionCopy(row: RuntimeSession) {
  if (row.kind !== "subagent" && row.orchestration) {
    return { subtitle: row.orchestration.goal, ticketCount: row.orchestration.ticketIds.length };
  }
  const ticket = ticketDisplay(row);
  return { ticketId: ticket.ticketId, subtitle: ticket.ticketSubtitle ?? ticket.ticketDescription, progress: row.context?.progress };
}

/** A lens run, shown only without a positioned stepper. */
const lensRun = (row: RuntimeSession) => workflowStepper(row.workflow) ? undefined : (row.workflow?.lens ?? row.lens)?.run;

/**
 * The stepper the dashboard draws for this session, fitted to `cells`; producer labels are plain and bounded. A
 * lens run is fitted to one line for a board card, and sent whole for the card, which wraps between nodes. A list row
 * never draws a run.
 */
function stepperOf(row: RuntimeSession, cells: number, form: "full" | "compact" | "board"): InboxStepper | undefined {
  const stepper = workflowStepper(row.workflow);
  const run = lensRun(row);
  if (run) {
    const plain = { label: boundedText(run.label, 16) ?? "", nodes: run.nodes.map((node) => ({ ...node, label: boundedText(node.label, 24) ?? "" })) };
    const parts = form === "full" ? runParts(plain, nerd) : fitRun(plain, cells, nerd);
    return { kind: "run", label: plain.label, parts };
  }
  if (!stepper) return undefined;
  const stages = stepper.stages.map((stage) => ({ ...stage, label: boundedText(stage.label, 40) ?? "" }));
  // The web shows the producer's own spelling; `workflowStepper()` capitalizes it for the terminal's label column.
  const step = row.workflow!.steps[row.workflow!.activeIndex]!;
  return { kind: "step", label: boundedText(step.label ?? step.short, TITLE_CHARS) ?? "", parts: fitStepper(stages, stepper.pass, cells, form === "compact" ? "compact" : "full", nerd) };
}

/** A call on a list row: `bash npm test`, or `Shell command` for one that does not read at a glance. */
const nowWords = (action: SessionAction) => { const { tool, text } = callWords(action); return [tool, text].filter(Boolean).join(" "); };

/**
 * What the row says: the status line, which is the dashboard's pick (`rowLead`) in the web's own bounds and worded by the
 * page, or its stepper, then the run's count. A board card keeps a declared run's recap, also while the run waits.
 */
function rowStatus(row: RuntimeSession, descendants: readonly RuntimeSession[], attention: ReturnType<typeof visibleAttention>, now: number, { subtitle, progress }: ReturnType<typeof sessionCopy>, wait: HelperWait | undefined, onBoard: boolean): Pick<InboxSession, "line" | "stepper" | "runLine" | "runCount" | "boardStepper" | "boardLine"> {
  const child = descendants.filter(running).sort(byCreation)[0];
  const silentSince = row.statusEvidence?.reason === "heartbeat-stale" ? row.statusEvidence.heartbeat.updatedAt : undefined;
  const facts: RowLeadFacts = {
    attention,
    error: row.status === "error" && row.error ? plainTerminalText(row.error) : "",
    ...(turnEndOf(row) ? { turnEnd: turnEndOf(row) } : {}),
    ...(silentSince === undefined ? {} : { stale: ageLabel(Math.max(0, now - silentSince)) }),
    live: running(row),
    activity: row.activity,
    ...(wait ? { waiting: wait } : {}),
    ...(row.reply ? { reply: row.reply } : {}),
    stepper: Boolean(workflowStepper(row.workflow)) && !orchestrates(row),
    doing: rowDoing(row),
    child: child && { agentName: child.agentName ?? "subagent", ...(child.taskPreview?.trim() ? { taskPreview: child.taskPreview } : {}) },
    said: row.context?.attention,
    ...(orchestrates(row) ? { runGoal: subtitle } : {}),
    task: subtitle ?? progress?.goal,
  };
  const lead = rowLead(facts);
  const drawn = Boolean(workflowStepper(row.workflow) || lensRun(row));
  const boardLead = onBoard ? rowLead({ ...facts, reply: undefined, runGoal: undefined, waiting: declaredRun(row) ? undefined : wait, stepper: drawn }) : undefined;
  const line = lead && leadLine(lead);
  const boardLine = boardLead && boardLead.kind !== lead?.kind ? leadLine(boardLead) : undefined;
  const runLine = orchestrates(row) && leadNamesRun(lead);
  const count = runLine ? runCount(row) : undefined;
  return {
    ...(line ? { line } : {}),
    ...(lead?.kind === "stepper" ? { stepper: stepperOf(row, ROW_STEPPER_CELLS, "compact")! } : {}),
    ...(runLine ? { runLine: true as const } : {}),
    ...(count ? { runCount: count } : {}),
    ...(boardLead?.kind === "stepper" ? { boardStepper: stepperOf(row, BOARD_STEPPER_CELLS, "board")! } : {}),
    ...(boardLine ? { boardLine } : {}),
  };
}

function leadLine(lead: RowLead): InboxSession["line"] {
  // The row draws its `stepper` in this line's place.
  if (lead.kind === "stepper") return undefined;
  const [kind, value, tone]: [InboxLineKind, string | undefined, "request" | "fault" | "live" | undefined] =
    lead.kind === "request" ? [`request-${lead.attention.kind}`, lead.attention.text, "request"]
    : lead.kind === "error" ? ["error", lead.text, "fault"]
    : lead.kind === "turn-end" ? [lead.end.kind, turnEndWords(lead.end).detail, lead.end.kind === "failed" ? "fault" : undefined]
    : lead.kind === "stale" ? ["stale", `not reporting ${lead.age}`, undefined]
    : lead.kind === "now" ? [lead.live ? "now" : "last", nowWords(lead.action), lead.live ? "live" : undefined]
    : lead.kind === "compacting" ? ["compacting", "the conversation", "live"]
    : lead.kind === "waiting" ? ["waiting", Object.values(waitWords(lead.wait)).join(" · "), undefined]
    : lead.kind === "sub" ? ["sub", [lead.child.agentName, lead.child.taskPreview].filter(Boolean).join(" "), undefined]
    : lead.kind === "said" ? ["said", lead.attention.title ?? lead.attention.text, undefined]
    : [lead.kind, lead.text, undefined];
  const text = boundedText(value, LINE_CHARS);
  return text ? { kind, text, ...(tone ? { tone } : {}) } : undefined;
}

/** A run without an end counts up on the page, so only a helper that works, or has an end, shows one. */
const shownRun = (child: RuntimeSession) => child.lastRun && (running(child) || child.lastRun.until !== undefined) ? { run: child.lastRun } : {};

function inboxChildRow(child: RuntimeSession, owner: RuntimeSession, now: number): InboxChild {
  const step = child.workflow?.steps[child.workflow.activeIndex];
  const call = child.activity?.current ?? child.activity?.recent?.[0];
  const seenAt = child.ended?.at ?? child.lastActivityAt;
  const question = runningQuestion(child);
  return {
    id: child.id,
    name: childName(child),
    ...optional("ticket", runnerTicket(child, owner), 60),
    ...underAs(child, owner),
    status: child.status,
    ...endedAs(child),
    ...compactingAs(child),
    ...shownRun(child),
    ...optional("doing", (child.workflow?.lens ?? child.lens)?.doing, ITEM_CHARS),
    ...optional("last", (child.workflow?.lens ?? child.lens)?.doing ?? (call && `${call.tool}${call.detail ? ` ${call.detail}` : ""}`), ITEM_CHARS),
    ...optional("task", child.taskPreview, ITEM_CHARS),
    ...optional("asks", question && outcomeHeadline(question), ITEM_CHARS),
    ...optional("step", step?.short ?? step?.label ?? step?.id, 16),
    ...(seenAt === undefined ? {} : { age: ageLabel(Math.max(0, now - seenAt), "now") }),
  };
}

function inboxHelper(child: RuntimeSession, starter: RuntimeSession, family: readonly RuntimeSession[]): InboxHelper {
  const siblings = directChildren(starter, family);
  const at = siblings.findIndex((row) => row.id === child.id);
  const link = (row: RuntimeSession | undefined) => row && { id: row.id, name: childName(row) };
  const [previous, next] = [link(siblings[at - 1]), link(siblings[at + 1])];
  const preview = boundedText(child.taskPreview, CARD_CHARS);
  return {
    ...(starter.kind === "subagent" ? { under: link(starter)! } : {}),
    startedAt: child.createdAt,
    ...(child.parentId === starter.id ? { startedBy: starter.kind === "subagent" ? childName(starter) : displayTitle(starter) } : {}),
    ...optional("agent", child.agentType, 60),
    // The bridge bounded it and took its terminal codes out.
    ...(child.task ? { task: { text: child.task, whole: true as const } } : preview ? { task: { text: preview } } : {}),
    ...shownRun(child),
    ...(child.ended ? { ended: child.ended } : {}),
    ...(child.spend ? { spend: child.spend } : {}),
    place: { at: at + 1, of: siblings.length, ...(previous ? { previous } : {}), ...(next ? { next } : {}) },
  };
}

/**
 * A child's view: its row and card, and the row of its main session (`parentId`). Only when the child's chain leads to
 * that session now, however deep it is, and the session is not archived; anything else is not found.
 */
export function inboxChild(sessions: RuntimeSession[], parentId: string, childId: string, now: number): { row: RuntimeSession; parent: InboxSession; session: InboxSession; card: InboxCard; details?: InboxDetails } | undefined {
  const projection = buildDashboardProjection({ sessions, archiveExpanded: true });
  const parent = projection.allTree.get(parentId);
  const child = projection.allTree.get(childId);
  if (!parent || !child || child.kind !== "subagent" || projection.allTree.trace(child).owner?.id !== parent.id || parent.kind === "subagent") return undefined;
  if (projection.cockpitOwnerById.get(parent.id) !== parent.id || sectionOf(parent, projection) === "archived") return undefined;
  const descendants = projection.allTree.descendants(child.id);
  // The registry names no bridge for it: only its own read can make it a target.
  const { instanceId: _, ...row } = inboxSession(child, descendants, now, projection);
  const details = inboxDetails(child, projection, now);
  const family = projection.allTree.descendants(parent.id);
  return {
    row: child,
    parent: inboxSession(parent, family, now, projection),
    session: { ...row, title: boundedText(child.agentName ?? child.title, TITLE_CHARS) ?? child.id, canInteract: false },
    card: { ...inboxCard(child, descendants, "active", now), helper: inboxHelper(child, projection.allTree.get(listedParent(child)!)!, family) },
    ...(details ? { details } : {}),
  };
}

function nodeCount(row: RuntimeSession): InboxCard["nodeCount"] {
  const stages = workflowStepper(row.workflow)?.stages ?? [];
  const active = stages.find((stage) => stage.state === "active");
  if (!active?.progress) return undefined;
  const text = `${active.progress.completed}/${active.progress.total}`;
  if (active.gate) return { text };
  const phases = stages.filter((stage) => !stage.gate);
  if (phases.length < 2 || !phases.every((stage) => stage.progress)) return { text, phase: true };
  const sum = (key: keyof WorkflowLensCount) => phases.reduce((total, stage) => total + stage.progress![key], 0);
  return { text, phase: true, all: { completed: sum("completed"), total: sum("total") } };
}

/** `2 of 5: Execute`, in the producer's own steps and labels; a session without a position only when one stage is active. */
function stepPlace(row: RuntimeSession, lens: RuntimeSession["lens"]): InboxCard["step"] {
  const { workflow } = row;
  const step = workflow?.steps[workflow.activeIndex];
  if (step) return { at: workflow!.activeIndex + 1, of: workflow!.steps.length, label: boundedText(step.label ?? step.short, TITLE_CHARS) ?? "", ...(workflow!.currentStepComplete ? { done: true as const } : {}) };
  const active = lens?.stages?.filter((stage) => stage.state === "active") ?? [];
  const label = active.length === 1 ? boundedText(active[0]!.label, TITLE_CHARS) : undefined;
  return label ? { at: lens!.stages!.indexOf(active[0]!) + 1, of: lens!.stages!.length, label } : undefined;
}

/** When a failed session failed: its reported fault, else the last heartbeat before it went. */
function faultAt(row: RuntimeSession): number | undefined {
  const heartbeat = row.statusEvidence?.heartbeat;
  return (heartbeat?.state === "error" || failedTurn(row) ? heartbeat?.stateSince : heartbeat?.updatedAt) ?? row.lastActivityAt;
}

const worktreeBranch = (row: RuntimeSession) => row.worktreeBranch ?? row.worktreeLifecycle?.repositories?.find((item) => item.role === "primary" && item.state !== "cleaned")?.branch;

/** The call in flight in words, with its start: `read web/app.css`, or a command without the word `bash`. */
function liveCall(row: RuntimeSession): { text: string; at: number } | undefined {
  const call = running(row) && !isCompacting(row.activity) ? row.activity?.current : undefined;
  if (!call) return undefined;
  const { tool, text } = callWords(call);
  return { text: boundedText([tool !== "bash" && tool, text].filter(Boolean).join(" "), CARD_CHARS)!, at: call.at };
}

function inboxCard(row: RuntimeSession, descendants: readonly RuntimeSession[], section: SessionSection, now: number): InboxCard {
  const text = (value: string | undefined, limit = CARD_CHARS) => boundedText(value, limit);
  const lens = row.workflow?.lens ?? row.lens;
  const { subtitle, progress } = sessionCopy(row);
  const action = (tool: string, detail: string | undefined) => text(`${tool}${detail ? ` ${detail}` : ""}`)!;
  const branch = worktreeBranch(row);
  const stepper = stepperOf(row, CARD_STEPPER_CELLS, "full");
  const step = stepPlace(row, lens);
  const call = running(row) && !isCompacting(row.activity) ? row.activity?.current : undefined;
  // One that asks stands before its siblings, with those it hangs under, so neither cap hides it.
  const children = listedChildren(row, descendants, withAncestors(descendants.filter((child) => runningQuestion(child)), descendants));
  const lastOutcome = row.context?.attention?.kind === "ready" ? text(outcomeHeadline(row.context.attention)) : undefined;
  return {
    section,
    ...(lastOutcome ? { lastOutcome, lastOutcomeAt: row.context!.updatedAt } : {}),
    ...(subtitle ? {} : optional("goal", progress?.goal, CARD_CHARS)),
    // As the board's recap: the producer's activity when its lens says nothing.
    ...row.ended ? {} : optional("doing", lens?.doing || activityLabel(row.workflow?.activity), CARD_CHARS),
    ...((row.status === "error" || row.ended?.how === "failed") && text(row.error, TEXT_CHARS) ? { error: text(row.error, TEXT_CHARS) } : {}),
    ...(failedTurn(row) ? { error: turnEndWords(failedTurn(row)!).detail } : {}),
    ...((row.status === "error" || failedTurn(row)) && faultAt(row) !== undefined ? { errorAt: faultAt(row) } : {}),
    ...(step ? { step } : {}),
    ...(nodeCount(row) ? { nodeCount: nodeCount(row)! } : {}),
    ...(stepper ? { stepper } : {
      ...(lens?.stages?.length ? { stages: lens.stages.map((stage) => ({ label: text(stage.label, 40) ?? "", state: stage.state })) } : {}),
      ...(lens?.pass ? { pass: lens.pass } : {}),
      ...optional("summary", lens?.summary, CARD_CHARS),
    }),
    ...optional("mode", row.workflow?.activeMode?.label ?? row.workflow?.activeMode?.short, CARD_CHARS),
    ...(lens?.list ? { list: cardList(lens.list) } : {}),
    ...(call ? { now: action(call.tool, call.detail),
      running: { ...liveCall(row)!, ...optional("detail", call.detail, CARD_CHARS) } } : {}),
    ...(running(row) && row.activity?.eventAt !== undefined ? { eventAt: row.activity.eventAt } : {}),
    log: (row.activity?.recent ?? []).map((item) => ({ text: action(item.tool, item.detail), at: item.at })),
    subagents: capped(children, CARD_SUBAGENTS, withAncestors(children.filter(running), children)).map((child) => inboxChildRow(child, row, now)),
    ...optional("helperSplit", helperSplit(row.id, descendants), 60),
    ...(row.kind !== "subagent" && row.context?.remaining ? { remaining: row.context.remaining.map((item) => ({ label: plainTerminalText(item.label), ...(item.detail ? { detail: plainTerminalText(item.detail) } : {}) })) } : {}),
    ...(row.model ? { modelTag: text(modelTag(row.model), 40), vendor: modelVendor(row.model) ?? "other" } : {}),
    ...optional("thinking", row.model?.thinking, CARD_CHARS),
    repo: basename(primaryWorktree(row)?.repoRoot ?? row.cwd),
    ...optional("branch", branch, CARD_CHARS),
    ...(worktreeKind(row) ? { worktree: worktreeKind(row) } : {}),
    ...repoCountOf(row),
  };
}

/** A window of the lens list around its open item, as the dashboard card shows it; the rest become counts. */
function cardList(list: NonNullable<InboxCard["list"]>): NonNullable<InboxCard["list"]> {
  const items = list.items;
  const active = items.findIndex((item) => item.state === "active");
  const open = active >= 0 ? active : items.findIndex((item) => item.state !== "done" && item.state !== "skipped");
  const start = Math.max(0, Math.min((open < 0 ? items.length : open) - CARD_LIST_BEFORE, items.length - CARD_LIST_ITEMS));
  const shown = items.slice(start, start + CARD_LIST_ITEMS);
  return {
    label: boundedText(list.label, 40) ?? "List",
    ...(boundedText(list.head, CARD_CHARS) ? { head: boundedText(list.head, CARD_CHARS) } : {}),
    items: shown.map((item) => ({ state: item.state, text: boundedText(item.text, ITEM_CHARS) ?? "" })),
    before: list.before + start,
    after: list.after + items.length - start - shown.length,
    ...(list.progress && list.progress.total > 0 ? { progress: list.progress } : {}),
  };
}

/** `withChildren` is false for an archived parent: its children are not listed. `onBoard`: a board lane shows the row. */
function inboxSession(row: RuntimeSession, descendants: readonly RuntimeSession[], now: number, projection: DashboardProjection, withChildren = true, repo?: InboxSession["repo"], onBoard = false): InboxSession {
  const target = interactionTarget(row);
  const attention = visibleAttention(row);
  const snooze = effectiveSnooze(row);
  const evidence = handoffEvidence(row);
  // Unlike prose, the exact path must survive display and copy, including consecutive spaces.
  const artifact = artifactText(attention?.artifact);
  const text = attention && boundedText(attention.text, TEXT_CHARS);
  const step = row.workflow?.steps[row.workflow.activeIndex];
  const call = liveCall(row);
  const wait = waitingForHelpers(row, descendants);
  const copy = sessionCopy(row);
  const { ticketId, subtitle, ticketCount } = copy;
  const lensProgress = (row.workflow?.lens ?? row.lens)?.progress;
  // As the dashboard's archived rows: an archived parent's age is the time since it was archived.
  const lifecycle = effectiveSessionLifecycle(row, projection.allRows, projection.allTree);
  const ageFrom = lifecycle.section === "archived" && lifecycle.bucketChangedAt !== undefined ? lifecycle.bucketChangedAt : row.lastActivityAt;
  const listed = withChildren && row.kind !== "subagent" ? listedChildren(row, descendants) : [];
  const [children, folded] = [listed.filter((child) => !foldsAway(child)), listed.filter(foldsAway)];
  const shown = capped(children, LIST_CHILDREN, withAncestors(listed.filter(running), listed));
  return {
    id: row.id,
    ...(row.piSessionId ? { piSessionId: row.piSessionId } : {}),
    ...(target ? { instanceId: target.instanceId } : {}),
    title: displayTitle(row),
    group: projectName(row),
    status: row.status,
    ...(turnEndOf(row) ? { turnEnd: turnEndOf(row)!.kind } : {}),
    ...endedAs(row),
    ...(row.kind === "subagent" ? compactingAs(row) : {}),
    ...(ageFrom === undefined ? {} : { age: ageLabel(Math.max(0, now - ageFrom), "now") }),
    ...optional("ticketId", ticketId, TITLE_CHARS),
    ...(ticketId || row.kind === "subagent" ? {} : optional("branch", worktreeBranch(row), TITLE_CHARS)),
    ...optional("subtitle", subtitle, 240),
    // The producer's label names the step; the id only stands in when there is no short either.
    ...optional("step", step?.label ?? (step?.short ? undefined : step?.id), TITLE_CHARS),
    ...optional("stepShort", step?.short, 16),
    ...(step ? { ...stepFacts(row), stepAt: row.workflow!.activeIndex + 1 } : {}),
    ...optional("activity", activityLabel(row.workflow?.activity), TITLE_CHARS),
    ...(lensProgress && lensProgress.total > 0 ? { progress: {
      completed: lensProgress.completed, total: lensProgress.total, ...optional("unit", lensProgress.unit, 24),
    } } : {}),
    ...(row.closure ? { closure: row.closure } : {}),
    ...(row.workflow?.steps.length ? { steps: row.workflow.steps.map((item, index) => ({
      short: boundedText(item.short, 16) ?? "",
      ...optional("label", item.label, 60),
      // Positional cue, as in the dashboard: earlier steps are done, the current one only when the producer says so.
      state: index < row.workflow!.activeIndex || (index === row.workflow!.activeIndex && row.workflow!.currentStepComplete === true) ? "done" as const
        : index === row.workflow!.activeIndex ? "active" as const : "pending" as const,
    })) } : {}),
    ...(attention && text ? { attention: {
      ...(attention.requestId ? { requestId: attention.requestId } : {}),
      kind: attention.kind,
      text,
      ...optional("title", attention.title, TITLE_CHARS),
      ...optional("recommendation", attention.recommendation, TEXT_CHARS),
      ...optional("reply", attention.reply, TEXT_CHARS),
      ...(artifact ? { artifact } : {}),
    } } : {}),
    ...(evidence ? { evidence: { ...evidence, action: evidenceAction(evidence, attention!.artifact!), ...(evidence.kind === "file" && isDocument(attention!.artifact!) ? { document: true as const } : {}) } } : {}),
    unread: isUnread(row),
    ...(snooze ? { snooze: { requestId: snooze.requestId, revision: snooze.revision, until: snooze.until, ...(row.deferred ? { deferred: true as const } : {}) } } : {}),
    ...rowStatus(row, descendants, attention, now, copy, wait, onBoard),
    ...callAgeAs(row, now),
    ...(row.model && row.status !== "stopped" ? { ...optional("modelTag", modelTag(row.model), 40), vendor: modelVendor(row.model) ?? "other" } : {}),
    ...(listed.length ? { children: [...shown, ...capped(folded, LIST_CHILDREN, withAncestors(shown, listed))].map((child) => listChild(child, row, now)) } : {}),
    ...(children.length > LIST_CHILDREN ? { moreChildren: children.length - LIST_CHILDREN } : {}),
    ...(folded.length ? { endedFold: { text: foldedWord(folded), count: folded.length, endings: folded.map((child) => ({ id: child.id, at: child.ended!.at })) } } : {}),
    ...(row.activity?.compaction && row.status !== "stopped" ? { compaction: { phase: row.activity.compaction.phase, at: row.activity.compaction.at, text: compactionText(row.activity.compaction) } } : {}),
    // No tool runs during a compaction, and its state keeps the time of the one it interrupted.
    ...(running(row) && isCompacting(row.activity) ? { work: { compacting: true as const } } : running(row) ? { work: {
      ...(call ? { call } : {}),
    } } : {}),
    ...(wait ? { wait: { word: waitingWord(wait), on: boundedText(waitedFor(wait), 60) ?? "subagent" } } : {}),
    ...(row.contextUsage && row.status !== "stopped" ? { contextUse: {
      ...row.contextUsage, ...(row.contextUsage.tokens === undefined ? {} : { percent: contextPercent(row.contextUsage) }),
    } } : {}),
    ...(repo ? { repo } : {}),
    ...(row.kind !== "subagent" && lifecycle.section !== "archived" && row.context?.remaining ? { remaining: {
      text: plainTerminalText(remainingWords(row.context.remaining)), short: plainTerminalText(remainingWords(row.context.remaining, true)),
    } } : {}),
    ...(row.kind !== "subagent" && worktreeKind(row) ? { worktree: worktreeKind(row) } : {}),
    ...(ticketCount ? { orchestrator: true as const, ticketCount } : {}),
    ...(row.kind !== "subagent" ? repoCountOf(row) : {}),
    ...(isUnopened(row, projection.allRows, projection.allTree) ? { unopened: true as const } : {}),
    runningSubagents: descendants.filter(running).length,
    hiddenChildRequests: descendants.filter((child) => (visibleAttention(child) ?? runningQuestion(child)) !== undefined).length,
    canInteract: target !== undefined,
    search: searchTerms(row),
  };
}
