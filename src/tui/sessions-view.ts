import { sessionClosure } from "../core/session-bucket.js";
import { nothingSaid, startFolders, type StartPlace } from "../core/new-session.js";
import { createHash } from "node:crypto";
import { historicalForks, historicalForkSource } from "../core/registry.js";
import { handoffEvidence, isCompacting, isDocument } from "../core/row-lead.js";
import { plainTerminalText } from "../core/terminal-text.js";
import { glyphs, plainMarks } from "./glyphs.js";
import { missedRestore, sessionUndo, type RemovedHelpers, type RegistryChange, type SessionUndo, type UndoKind } from "../core/session-undo.js";
import { createUsageView, handleUsageInput, renderUsageView } from "./usage-view.js";
import { mergeUsageSnapshots } from "../core/usage.js";
import { failedTurn } from "../core/turn.js";
import { ConversationReader, inGlyphs, type LiveNow, renderConversationPane, SelectedInteractionObserver } from "./conversation.js";
import { BRANCH_GONE, conversationToken, type ConversationRead } from "../core/conversation.js";
import { earlierCount, readEarlier, readWhole, sameTurn, wantsWhole, wholeOf, type TurnWords, type WholeMessage } from "../core/earlier.js";
import { callWords, SHELL_COMMAND } from "../core/tool-action.js";
import { ageLabel } from "./age.js";
import { isFinalAnswer, type HelperResult } from "../app/helper-result.js";
import { otherChanges } from "../core/transcript.js";
import { answerUnavailableReason, DELIVERY_UNCONFIRMED, INTERACTION_TIMEOUT_MS, LAST_MESSAGE_CHARS, piCommand, returnedText, sameInteractionTarget, type InteractionTarget, type MessageDelivery, type SessionInteractionState, type SessionSkill, type StopResult } from "../core/session-interaction.js";
import { promptHistory, readBack, type PromptHistory } from "../core/prompt.js";
import { nextSkill, skillMatches, toSkillCommand, workflowSkillSteps } from "../core/skill-reply.js";
import { collapsedQuestion, createQuestionDialog, handleQuestionInput, renderQuestionPanel, type QuestionDialog, typedTexts, type KeptText } from "./question-dialog.js";
import { Key, matchesKey, truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";
import { attachPlan } from "../app/actions.js";
import type { SessionsController, SyncPiNameResult } from "../app/controller.js";
import type { HelperEnding, ManagedSession, RuntimeSession, SessionStatus } from "../core/types.js";
import { projectStateCwd } from "../core/multi-repo.js";
import { allDashboardLifecycles, dashboardFilterState, parseDashboardFilter, serializeDashboardFilter } from "../core/dashboard-filter.js";
import { formatKey } from "./dashboard-shortcuts.js";
import type { DashboardShortcut } from "../core/dashboard-shortcuts.js";
import { FORK_CHANGED, isForkLink, buildDashboardCommands, commandForKey, dashboardHelpSections, idleSubagentIds, laneKeysTaken, restartsOnOpen, selectWorkspaceCommands, type DashboardCommand, type DashboardCommandCapabilities } from "./dashboard-commands.js";
import {
  createCommandPalette,
  handleCommandPaletteInput,
  handleCommandPaletteMouse,
  normalizeCommandPalette,
  renderCommandPalette,
  type CommandPaletteDetailRegion,
  type CommandPaletteTargetIdentity,
  type CommandPaletteRowTarget,
  type CommandPaletteState,
} from "./command-palette-dialog.js";
import { isUnread, visibleAttention } from "../core/unread.js";
import { alwaysExpanded, buildDashboardProjection, COCKPIT_ROW_LABELS, buildRenderModel, needsYouOwners, type AttentionAnnouncement, type CockpitTier, type DashboardProjection, type FilterDisclosure, type RenderCardPanel, type RenderSession } from "./render-model.js";
import { boardShape } from "./board-geometry.js";
import { meterGlyph, MIN_LAYOUT_WIDTH, NARROW_LAYOUT_MAX_WIDTH, pad, renderSessions, truncate, windowStart, wrapWords, type PanelViewport, type SessionListTarget, type SessionsLayout } from "./layout.js";
import { isMouseSequence, parseMouseEvent, type MouseEvent } from "./mouse.js";
import { createEarlierPanel, earlierLoaded, handleEarlierInput, oldestShown, renderEarlierPanel, type EarlierPanel } from "./earlier-panel.js";
import { changesLoaded, createChangesPanel, handleChangesInput, renderChangesPanel, type ChangesPanel } from "./changes-panel.js";
import { DOWN, PAGE_DOWN, PAGE_UP, UP, hitAt, type DialogHit } from "./dialog-mouse.js";
import { noColor, quietTheme, stripAnsi, styleToken, type SessionsTheme } from "./theme.js";
import type { PickerItem } from "./two-column-picker.js";
import type { FollowSidePaneResult } from "../app/side-pane.js";
import type { CollapsibleSection, SessionsViewState } from "./dialog.js";
import { errorMessage, isObject } from "../core/atomic-json.js";
import type { StartedFork } from "../app/session-lifecycle.js";
import { compactionText } from "../core/heartbeat.js";
import { isPromise, type CloseSidePaneResult, type DialogContext, type ResizeSidePaneResult, type SessionDialog, type SessionsViewActions, type SidePaneResult, type SidePaneViewState } from "./dialog.js";

type EvidenceTarget = { managedId: string; evidenceToken: string };
type ChangesTarget = { managedId: string; changes: ChangesPanel };
/** What a card panel is bound to; the last two only read and need no bridge. */
type EarlierTarget = { managedId: string; earlier: EarlierPanel };
type PanelTarget = InteractionTarget | EvidenceTarget | ChangesTarget | EarlierTarget;
const readsOnly = (target: PanelTarget): target is EvidenceTarget | ChangesTarget | EarlierTarget => "evidenceToken" in target || "changes" in target || "earlier" in target;

/** List rows that fold: the archive disclosure, tier sections, repo headers and the lines of ended subagents. */
type ListHeader = Extract<SessionListTarget, { kind: "archive-disclosure" | "section-header" | "repo-header" | "ended-fold" }>;

function isListHeader(target: SessionListTarget): target is ListHeader {
  return target.kind === "archive-disclosure" || target.kind === "section-header" || target.kind === "repo-header" || target.kind === "ended-fold";
}

/** `14:02`, with the date when it is not today's. */
function savedTime(at: number, now: number): string {
  const date = new Date(at);
  const time = date.toTimeString().slice(0, 5);
  return date.toDateString() === new Date(now).toDateString() ? time : `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${time}`;
}

/** The screen row of a session's own title row, or -1 while it is not drawn. */
function sessionRow(layout: SessionsLayout, id: string | undefined): number {
  const own = (target: SessionListTarget | undefined) => target?.kind === "session" && target.id === id;
  const row = layout.rowTargets.findIndex(own);
  return row >= 0 ? row : layout.cells.find((cell) => own(cell.target))?.row ?? -1;
}

/** One string per list row, so a selection and a click can be compared across renders. */
function listTargetKey(target: SessionListTarget): string {
  switch (target.kind) {
    case "release-cue":
    case "archive-disclosure": return target.kind;
    case "section-header": return `section:${target.section}`;
    case "repo-header": return `repo:${target.repoKey}`;
    case "ended-fold": return `ended:${target.id}`;
    default: return `session:${target.id}`;
  }
}

/** The row's own value without its kind; selection changes compare these, so a session id can equal a section name. */
function listTargetValue(target: SessionListTarget): string {
  switch (target.kind) {
    case "release-cue": return "cue";
    case "archive-disclosure": return "archive";
    case "section-header": return target.section;
    case "repo-header": return target.repoKey;
    // Its id is the parent's, which is a row of its own.
    case "ended-fold": return `ended:${target.id}`;
    default: return target.id;
  }
}

function sameHeader(target: ListHeader, header: ListHeader | undefined): boolean {
  return header?.kind === target.kind && listTargetValue(header) === listTargetValue(target);
}

import { handlePromptInput, openFilterPrompt, promptFilterValue } from "./prompt-dialog.js";
import { charLength, createTextInput, editMultilineInput, isEnterKey, moveCursorRows, type TextInputState } from "./text-input.js";
import { handleFormDialogInput, openFormDialog, renderFormDialog } from "./form-dialogs.js";
import { createRestartDialog, handleArchiveInput, handleLaterInput, openLaterDialog, renderLaterDialog, handleRestartDialogInput, handleConfirmInput, openArchiveDialog, openDeleteDialog, openFinishDialog, renderArchiveDialog, renderConfirmDialog, renderRestartDialog, type ConfirmationReview, type RestartDialog } from "./confirm-dialogs.js";
import { createPickerDialog, handlePickerDialogInput, renderPickerDialog } from "./picker-dialog.js";
import { handleNewSessionInput, openNewSessionDialog, renderNewSessionDialog } from "./new-session-dialog.js";
import { handleFavoritesInput, renderFavoritesDialog } from "./session-favorites-dialog.js";
import { handleWaitingInput, openWaitingDialog, renderWaitingDialog } from "./waiting-dialog.js";
import { handleTicketMapInput, openTicketMap, renderTicketMap } from "./ticket-map-dialog.js";
import { handleForkLinksInput, openForkLinksDialog, renderForkLinksDialog } from "./fork-links-dialog.js";
import { handleMessageForkInput, heldForkEdit, openMessageForkDialog, renderMessageForkDialog, type MessageForkDraft } from "./message-fork-dialog.js";
import { createThemeDialog, handleThemeDialogInput, renderThemeDialog } from "./theme-dialog.js";
import { handlePhoneInboxInput, renderPhoneInboxDialog, type PhoneInboxDialog } from "./phone-inbox-dialog.js";
import { coachingActive, completeReturnTrip, dismissCoaching, guidanceCue, startReturnTrip, type CockpitOnboardingState } from "./cockpit-onboarding.js";

const MIN_RENDER_WIDTH = MIN_LAYOUT_WIDTH;
const DOUBLE_CLICK_MS = 400;
const RECEIPT_TTL_MS = 4_000;
/** How long a disabled command's reason shows; moving the selection clears it sooner. */
const REFUSAL_TTL_MS = 4_000;
/** Follow view waits for the selection to settle so held j/k does not retarget per row. */
const FOLLOW_SETTLE_MS = 200;
/** Two pane polls: after input the dashboard stays bright until the poll can confirm focus. */
const FOCUS_INPUT_GRACE_MS = 1_000;
const BURST_GAP_MS = 150;
const BURST_QUIET_MS = 600;
/** Held navigation keys auto-repeat faster than BURST_GAP_MS. */
const REPEATABLE_KEYS = new Set(["j", "k", "+", "-"]);
/** Dialogs whose keys are choices, not text. */
const COMMAND_DIALOGS = new Set<SessionDialog["kind"]>(["confirm", "archive", "later", "ticketMap", "forkLinks", "help", "usage", "phoneInbox"]);

interface ReplyDraft {
  target: InteractionTarget;
  input: TextInputState;
  delivery: MessageDelivery;
  deliveryFocus: boolean;
  submitting?: boolean;
  /** Highlighted `/` completion row and workflow chip; view state only. */
  match: number;
  pick?: number;
  /** The request the draft last saw; until the user edits it, a new one replaces or removes the text it started with. */
  request?: string;
  edited?: boolean;
  /** An earlier message shown in the editor, `at` steps back; `input` above stays the user's own until they edit this one. */
  recall?: { history: PromptHistory; at: number; input: TextInputState };
  /** The read an Up waits for; any other key lets go of it. */
  reading?: { steps: number };
}

/** What the reply editor shows: a recalled message, else the draft. */
const shownInput = (draft: ReplyDraft): TextInputState => draft.recall?.input ?? draft.input;

/** The reply the user typed; a suggestion they left alone is not theirs. */
const typedReply = (draft: ReplyDraft): KeptText[] => draft.edited && draft.input.value.trim() ? [{ label: "Reply", text: draft.input.value }] : [];
const keptNote = (typed: readonly KeptText[]) => typed.length ? ` ${glyphs.pendingStep} your text stays on its card` : "";
const keptKey = (texts: readonly KeptText[]) => texts.length ? createHash("sha256").update(JSON.stringify(texts)).digest("hex").slice(0, 16) : undefined;

export class SessionsView implements Component {
  /** One for each exact bridge a reply was typed for; `keptDrafts()` tells which can no longer be sent. */
  private replyDrafts: ReplyDraft[] = [];
  private replyEditor: ReplyDraft | undefined;
  /** Unsent message edits by original session, apart from replies: they outlive a restart of the original. */
  private messageForks = new Map<string, MessageForkDraft>();
  private deliveryResults = new Map<string, { target: InteractionTarget; state: "submitting" | "accepted" | "rejected" | "unknown"; text: string; status: RuntimeSession["status"]; emphasis?: boolean; settle?: ReturnType<typeof setTimeout>;
    /** An accepted Compact or Reload whose end is still to come; `since` is the compaction the session reported before it. */
    awaits?: { command: "compact" | "reload"; since?: number; seen?: true; told?: string } }>();
  private shownEvidence?: { token: string; destinationVisible: boolean };
  private cardPanel: { target: PanelTarget; panel: RenderCardPanel; handleInput: (data: string) => void } | undefined;
  /** A panel closed without the user's key and is still on screen: keys are meant for it until the next frame. */
  private panelGone = false;
  private panelViewport: PanelViewport = { pageSize: 1, maxOffset: 0 };
  private conversationOpen = false;
  private conversationGeneration = 0;
  private interactionStopped = false;
  private conversationFocus: string = "fleet";
  private inlineQuestion: QuestionDialog | undefined;
  /** One for each exact question; an answer never moves to another. */
  private questionDrafts: QuestionDialog[] = [];
  private questionPanelInput = (data: string) => this.handleQuestion(data);
  private conversationReader = new ConversationReader(() => this.actions.now?.() ?? Date.now());
  private interaction = new SelectedInteractionObserver();
  private conversationActions: DashboardCommand[] = [];
  private conversationActionRows: (string | undefined)[] = [];
  /** The selected subagent's live bridge, or the last answer it saved when it has none. */
  private helper?: { id: string; target?: InteractionTarget; answer?: HelperResult; read?: true; reading?: true };
  private conversationStartY = 1;
  private start?: StartPlace & { target: InteractionTarget };
  private startReading = false;
  private olderConversationRequested = false;
  /** Your previous prompt is on an older page; the pages read for it end at that prompt. */
  private promptJump = false;
  private dialog: SessionDialog | undefined;
  private usageState = createUsageView();
  private fullWindowWanted = false;
  private helpScroll = 0;
  private helpPageSize = 1;
  private helpMaxScroll = 0;
  private message: string | undefined;
  /** Results that came after the user went on, oldest first: shown one at a time while no message or flash is. `brief`: it goes by itself. */
  private lateNotices: { text: string; brief?: true; shownAt?: number }[] = [];
  /** Set while dashboard refreshes fail; cleared by the next successful refresh, never by Esc. */
  private refreshFailure: string | undefined;
  private flash: { text: string; expiresAt: number; refusal?: boolean } | undefined;
  /** Most recent recorded B/A/U/a/g change or removed subagents; in memory only, replaced by the next one. */
  private undo: SessionUndo | RemovedHelpers | undefined;
  private fleetDetails = true;
  private workspaceEvidenceSessionId: string | undefined;
  private messageExpandedSessionId: string | undefined;
  /** The unfolded message when the state cut it; view memory only. */
  private wholeMessage: { target: InteractionTarget; whole: WholeMessage } | undefined;
  private cardScrollOffset = 0;
  private cardScrollSessionId: string | undefined;
  private lastWidth = 120;
  private grouping: "project" | "stage";
  private fleetGrouping: "status" | "repo";
  private pendingRestart: RestartDialog | undefined;
  private confirmationReview: ConfirmationReview | undefined;
  private lastMouseClick: { target: string; at: number } | undefined;
  /** Hits from the last dialog render; they apply only while `dialogHitOwner` is still the open dialog. */
  private dialogHits: DialogHit[] = [];
  private dialogHitOwner: unknown;
  private busy = false;
  private archiveExpanded = false;
  /** The selected archive disclosure, tier section, repo header or line of ended subagents; the release cue keeps its own flag. */
  private selectedHeader: ListHeader | undefined;
  private initialSelectionPending = true;
  private filterDisclosure: FilterDisclosure = { sections: new Set(), repos: new Set(), projectTrees: new Set(), boardTrees: new Set() };
  private collapsedSections = new Set<CollapsibleSection>();
  private collapsedRepos = new Set<string>();
  /** Mouse targets from the last fleet render; undefined after a render that drew no fleet. */
  private hits: SessionsLayout | undefined;
  private selectedRowAnimating = false;
  private followTarget: string | undefined;
  private followTimer: ReturnType<typeof setTimeout> | undefined;
  /** Follow view should reopen on the live selection after its pane closes; `o` and the saved default set it. */
  private followWanted: boolean;
  private followRefused: string | undefined;
  private attentionAnnouncements: readonly AttentionAnnouncement[] = [];
  private paletteRowTargets: (CommandPaletteRowTarget | undefined)[] = [];
  private paletteBounds: { start: number; end: number } | undefined;
  private paletteDetailRegion: CommandPaletteDetailRegion | undefined;
  private listScrollTop = 0;
  private expandedBoardParentIds = new Set<string>();
  private expandedProjectParentIds = new Set<string>();
  /** Unfolded trees whose ended subagents show as rows. */
  private openEndedParentIds = new Set<string>();
  private revealedSessionId: string | undefined;
  private themeLoadRequest = 0;
  private themeLoading = false;
  private pickerLoadRequest = 0;
  private pickerLoading = false;
  private projection?: DashboardProjection;
  private projectionRegistry?: object;
  private projectionKey = "";
  private unfilteredCache?: { sessions: readonly RuntimeSession[]; key: string; projection: DashboardProjection };
  private viewStateRevision = 0;
  private cockpitOnboarding: CockpitOnboardingState | undefined;
  private dismissedReleaseCueId: string | undefined;
  private releaseCueSelected = false;
  private releaseCueEnabled: boolean;
  private lastInputAt?: number;
  private burstUntil?: number;
  private lastCommandKey?: { key: string; at: number; dialogKind?: SessionDialog["kind"]; pendingRestart: boolean; cardPanel: boolean; busy: boolean };
  private unfocused = false;
  private observedFocus?: "focused" | "unfocused";
  private focusGraceTimer: ReturnType<typeof setTimeout> | undefined;
  private quietCache?: { base: SessionsTheme; quiet: SessionsTheme };

  constructor(private controller: SessionsController, private stop: () => void, private actions: SessionsViewActions = {}, private baseTheme?: SessionsTheme) {
    this.grouping = actions.initialViewState?.grouping ?? "project";
    this.fleetGrouping = actions.initialViewState?.fleetGrouping ?? "status";
    this.collapsedSections = new Set(actions.initialViewState?.collapsedSections ?? []);
    const restoredFilter = actions.initialViewState?.filter;
    if (restoredFilter) {
      controller.setFilter(serializeDashboardFilter({ ...restoredFilter, lifecycle: new Set(restoredFilter.lifecycle) }));
    }
    this.cockpitOnboarding = actions.initialViewState?.cockpitOnboarding;
    this.dismissedReleaseCueId = actions.initialViewState?.dismissedReleaseCueId;
    this.releaseCueEnabled = actions.initialViewState !== undefined;
    this.followWanted = actions.followPreference?.followDefault() ?? false;
  }

  /** Writers require a bridge; read-only evidence follows the exact visible handoff instead. */
  setCardPanel(target: PanelTarget, panel: RenderCardPanel, handleInput: (data: string) => void): void {
    this.replyEditor = undefined;
    this.cardPanel = { target, panel, handleInput };
    this.panelViewport = { pageSize: 1, maxOffset: 0 };
    this.actions.requestRender?.();
  }

  clearCardPanel(): void {
    this.replyEditor = undefined;
    this.cardPanel = undefined;
    this.actions.requestRender?.();
  }

  /** Closes the panel for a reason other than the user's key. */
  private dropCardPanel(): void {
    this.panelGone ||= this.cardPanel !== undefined;
    this.clearCardPanel();
  }

  /** The question is over; a panel opened since stays. */
  private closeQuestion(): void {
    this.inlineQuestion = undefined;
    if (this.cardPanel?.handleInput === this.questionPanelInput) this.dropCardPanel();
  }

  setTheme(theme: SessionsTheme): void {
    this.baseTheme = theme;
  }

  /** The status text shown on the card, footer and conversation: message, then flash, late result, refresh failure. */
  private get statusNotice(): string | undefined {
    return this.message ?? this.flash?.text ?? this.lateNotices[0]?.text ?? this.refreshFailure;
  }

  /** The selected repo header's key, for the render model and projection. */
  private get selectedRepo(): string | undefined {
    return this.selectedHeader?.kind === "repo-header" ? this.selectedHeader.repoKey : undefined;
  }

  /** The quiet variant while another pane in the window has the keyboard. */
  private get theme(): SessionsTheme | undefined {
    if (!this.unfocused || !this.baseTheme) return this.baseTheme;
    if (this.quietCache?.base !== this.baseTheme) this.quietCache = { base: this.baseTheme, quiet: quietTheme(this.baseTheme) };
    return this.quietCache.quiet;
  }

  /**
   * Any input proves the keyboard is here, ahead of the next pane poll. Input from before an observed
   * focus loss proves nothing: focus intents such as Alt+1 reach the dashboard on their way out.
   */
  private dashboardUnfocused(now: number): boolean {
    const focus = this.pinState().dashboardFocus;
    if (focus === "unfocused" && this.observedFocus !== "unfocused") this.lastInputAt = undefined;
    this.observedFocus = focus;
    if (focus !== "unfocused") return false;
    if (this.lastInputAt === undefined) return true;
    const remaining = FOCUS_INPUT_GRACE_MS - (now - this.lastInputAt);
    if (remaining <= 0) return true;
    // Nothing else redraws when the grace ends, so the fade would wait for an unrelated update.
    if (this.focusGraceTimer) clearTimeout(this.focusGraceTimer);
    this.focusGraceTimer = setTimeout(() => { this.focusGraceTimer = undefined; this.actions.requestRender?.(); }, remaining);
    return false;
  }

  setMessage(message: string | undefined): void {
    this.message = message;
  }

  setRefreshFailure(message: string | undefined): void {
    this.refreshFailure = message === undefined ? undefined : `Refresh failed: ${plainTerminalText(message)}`;
  }

  setAttentionAnnouncements(announcements: readonly AttentionAnnouncement[]): void {
    this.attentionAnnouncements = announcements.map((announcement) => ({ ...announcement }));
  }

  handleInput(data: string): void {
    this.lastInputAt = this.actions.now?.() ?? Date.now();
    if (this.guardTyping(data, this.lastInputAt)) return;
    const before = this.selectedInteractionSession()?.id;
    this.dispatchInput(data);
    // A new selection reads its card's live state now instead of on the next refresh tick.
    if (this.selectedInteractionSession()?.id !== before) void this.refreshInteraction();
  }

  /**
   * Keys typed into the wrong pane arrive faster than deliberate shortcuts. Only in a shared window, a
   * printable key within BURST_GAP_MS of a command key starts drop mode: it dismisses what the first
   * key opened and drops every key until BURST_QUIET_MS pass without one.
   */
  private guardTyping(data: string, now: number): boolean {
    if (isMouseSequence(data) || this.pinState().dashboardFocus === undefined) return false;
    if (this.burstUntil !== undefined && now < this.burstUntil) {
      this.burstUntil = now + BURST_QUIET_MS;
      return true;
    }
    this.burstUntil = undefined;
    const previous = this.lastCommandKey;
    this.lastCommandKey = undefined;
    if (data.length !== 1 || data < " " || data === "\u007f") return false;
    if (previous && now - previous.at < BURST_GAP_MS && !(data === previous.key && (REPEATABLE_KEYS.has(data) || this.repeatsHere(data)))) {
      this.burstUntil = now + BURST_QUIET_MS;
      // Conversation focus would consume a dispatched Escape before the restart chooser sees it.
      if (this.pendingRestart !== undefined && !previous.pendingRestart) this.clearPendingRestart();
      else if ((this.dialog !== undefined && this.dialog.kind !== previous.dialogKind)
        || (this.cardPanel !== undefined && !previous.cardPanel)
        || (this.busy && !previous.busy)) this.dispatchInput("\u001b");
      this.flashMessage(`Typing in the dashboard ${glyphs.dash} keys ignored`);
      return true;
    }
    const commandSurface = (!this.dialog || COMMAND_DIALOGS.has(this.dialog.kind)) && !this.cardPanel;
    if (commandSurface) {
      this.lastCommandKey = { key: data, at: now, dialogKind: this.dialog?.kind, pendingRestart: this.pendingRestart !== undefined,
        cardPanel: this.cardPanel !== undefined, busy: this.busy };
    }
    return false;
  }

  /** Whether `data` moves between board lanes or your prompts here, so holding it repeats; a configured shortcut on the key never does. */
  private repeatsHere(data: string): boolean {
    if (this.grouping !== "stage" && !this.conversationOpen || this.dialog || this.cardPanel) return false;
    const id = commandForKey(this.dashboardCommands(), data)?.id;
    return id !== undefined && /^view:(previous|next)-(lane|prompt)$/u.test(id);
  }

  private dispatchInput(data: string): void {
    if (isMouseSequence(data)) {
      const event = parseMouseEvent(data);
      if (event && this.conversationOpen && !this.dialog && !this.busy && this.handleConversationMouse(event)) return;
      else if (event && this.dialog?.kind === "help" && event.kind === "wheel") this.helpScroll = Math.max(0, Math.min(this.helpMaxScroll, this.helpScroll + event.delta * 3));
      else if (event && this.dialog?.kind === "commandPalette" && !this.busy) this.handlePaletteMouse(event);
      else if (event && (this.dialog || this.pendingRestart) && !this.busy && this.handleDialogMouse(event)) return;
      else if (event && !this.dialog && !this.busy) this.handleFleetMouse(event);
      else if (event) this.lastMouseClick = undefined;
      return;
    }

    this.lastMouseClick = undefined;
    if (this.dialog && this.dialogNeedsRoom() && !matchesKey(data, Key.escape)) return;
    if (this.dialog) {
      if (this.dialog.kind === "usage") {
        if (handleUsageInput(this.usageState, data)) this.dialog = undefined;
      } else if (this.dialog.kind === "help") {
        if (data === "q") this.stop();
        else if (matchesKey(data, Key.escape) || data === "?") this.dialog = undefined;
        else if (matchesKey(data, Key.down) || matchesKey(data, Key.pageDown)) this.helpScroll = Math.min(this.helpMaxScroll, this.helpScroll + (matchesKey(data, Key.pageDown) ? this.helpPageSize : 1));
        else if (matchesKey(data, Key.up) || matchesKey(data, Key.pageUp)) this.helpScroll = Math.max(0, this.helpScroll - (matchesKey(data, Key.pageUp) ? this.helpPageSize : 1));
      } else if (this.dialog.kind === "commandPalette") this.handlePaletteInput(data);
      else if (this.dialog.kind === "prompt") this.dialog = handlePromptInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "form") this.dialog = handleFormDialogInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "confirm") this.dialog = handleConfirmInput(this.dialog, data, this.dialogContext(), this.confirmationReview);
      else if (this.dialog.kind === "archive") this.dialog = handleArchiveInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "later") this.dialog = handleLaterInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "phoneInbox") this.dialog = handlePhoneInboxInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "picker") this.dialog = handlePickerDialogInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "theme") this.dialog = handleThemeDialogInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "new" || this.dialog.kind === "repoPicker") this.dialog = handleNewSessionInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "sessionFavorites") this.dialog = handleFavoritesInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "ticketMap") this.dialog = handleTicketMapInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "forkLinks") this.dialog = handleForkLinksInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "waiting") this.dialog = handleWaitingInput(this.dialog, data, this.dialogContext());
      else if (this.dialog.kind === "messageFork") this.dialog = handleMessageForkInput(this.dialog, data, this.dialogContext());
      return;
    }

    if (this.busy) {
      if ((this.themeLoading || this.pickerLoading) && matchesKey(data, Key.escape)) {
        this.themeLoadRequest += 1;
        this.pickerLoadRequest += 1;
        this.themeLoading = false;
        this.pickerLoading = false;
        this.busy = false;
        this.message = undefined;
      } else if (data === "q") {
        this.themeLoadRequest += 1;
        this.stop();
      }
      return;
    }

    this.reconcileCardPanel();
    if (this.panelGone && !this.cardPanel) { this.actions.requestRender?.(); return; }
    if (this.cardPanel) {
      if (this.panelViewport.fallback && isEnterKey(data) && !matchesKey(data, Key.ctrl("j"))) {
        this.executeDashboardCommand(`action:${this.cardPanel.target.managedId}:open`);
        return;
      }
      const choosing = "changes" in this.cardPanel.target && !this.cardPanel.target.changes.file;
      if (!choosing && (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown))) {
        const step = this.panelViewport.pageSize;
        this.cardPanel.panel.offset = Math.max(0, Math.min(this.panelViewport.maxOffset, this.cardPanel.panel.offset + (matchesKey(data, Key.pageUp) ? -step : step)));
        if ("earlier" in this.cardPanel.target) this.cardPanel.target.earlier.reveal = undefined;
      } else this.cardPanel.handleInput(data);
      return;
    }
    if (!this.conversationOpen && !this.pinMode() && (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown))) {
      this.cardScrollOffset = Math.max(0, this.cardScrollOffset + (matchesKey(data, Key.pageUp) ? -1 : 1));
      return;
    }
    if (matchesKey(data, Key.tab) && (!this.conversationOpen || this.conversationFocus === "fleet")) {
      const answer = commandForKey(this.dashboardCommands(), data);
      if (answer?.action === "answer" && answer.targetSessionId === this.selectedSessionTarget) { this.executeDashboardCommand(answer.id); return; }
      const selected = this.selectedInteractionSession();
      const questionAttention = selected && (selected.status === "waiting" || selected.status === "idle") && selected.context?.attention?.kind === "question";
      const pendingQuestion = selected && sameInteractionTarget(this.interaction.target, this.actions.interactionTarget?.(selected))
        && (this.interaction.state?.pending.length || this.interaction.state?.questionUnavailableReason);
      if (questionAttention || pendingQuestion) { this.openQuestion(); return; }
    }
    if (this.conversationOpen && this.handleConversationInput(data)) return;

    if (matchesKey(data, Key.escape)) {
      this.clearPendingRestart();
      // A late result is dismissed too, but never takes the key: the user did not ask for it now.
      this.clearLateNotice(0);
      // A showing message takes the first Escape; the filter clears on the next one.
      if (this.message !== undefined || this.flash !== undefined) {
        this.message = undefined;
        this.clearFlash();
      } else if (this.controller.snapshot().filter !== undefined) this.applyFilter(undefined);
      return;
    }

    if (this.pendingRestart) {
      const result = handleRestartDialogInput(this.pendingRestart, data, this.dialogContext(), this.confirmationReview);
      if (result === "restart") this.confirmRestartSelected(false);
      else if (result === "new") this.confirmRestartSelected(true);
      else if (result === "all") this.confirmRestartAll();
      else if (result === "cancel") this.clearPendingRestart();
      else this.pendingRestart = result;
      return;
    }

    const direction = spatialDirection(data);
    if (direction) {
      this.focusSidePaneDirection(direction);
      return;
    }
    if (matchesKey(data, Key.ctrl("q"))) {
      this.returnToCockpit();
      return;
    }
    if (data === ":") {
      if (this.lastWidth >= MIN_RENDER_WIDTH) this.executeDashboardCommand("view:palette");
      return;
    }
    if (this.grouping === "stage" && !this.boardRows().length) {
      this.runKey(data, this.dashboardCommands(false, "select a visible session first"));
      return;
    }
    if (this.releaseCueSelected) {
      if (matchesKey(data, Key.down) || data === "j") this.moveSelection(1);
      else if (matchesKey(data, Key.up) || data === "k") this.moveSelection(-1);
      else if (isEnterKey(data)) this.dismissReleaseCue();
      else this.runKey(data, this.dashboardCommands(false, "select a visible session first"));
      return;
    }
    if (this.selectedHeader) {
      if (matchesKey(data, Key.down) || data === "j") this.moveSelection(1);
      else if (matchesKey(data, Key.up) || data === "k") this.moveSelection(-1);
      else if (isEnterKey(data)) this.toggleHeader(this.selectedHeader);
      else if (data === "i") this.toggleInfo();
      else if (this.selectedHeader.kind === "ended-fold" && this.handleTreeKey(data)) return;
      else this.runKey(data, this.dashboardCommands(false, "select a session first"));
      return;
    }

    if (this.handleTreeKey(data) || this.runKey(data)) return;

    if (matchesKey(data, Key.down) || data === "j") {
      this.clearPendingRestart();
      this.moveSelection(1);
    }
    else if (matchesKey(data, Key.up) || data === "k") {
      this.clearPendingRestart();
      this.moveSelection(-1);
    }
  }

  /** Keys that open and fold the selected tree, or all of them. */
  private handleTreeKey(data: string): boolean {
    if (matchesKey(data, Key.shift("right"))) this.setAllSubagents(true);
    else if (matchesKey(data, Key.shift("left"))) this.setAllSubagents(false);
    else if (matchesKey(data, Key.right)) this.setSelectedSubagents(true);
    else if (matchesKey(data, Key.left)) this.setSelectedSubagents(false);
    else if (this.grouping === "stage" && data === " ") this.toggleBoardSubagents();
    else return false;
    return true;
  }

  render(width: number): string[] {
    this.unfocused = this.dashboardUnfocused(this.actions.now?.() ?? Date.now());
    const lines = this.renderFrame(width);
    if (!this.unfocused) return lines;
    this.selectedRowAnimating = false;
    // Removing SGR codes keeps visible width, so hit maps stay valid.
    return lines.map((line) => line.replaceAll("\u001b[1m", ""));
  }

  private renderFrame(width: number): string[] {
    this.reconcileDeliveryResults();
    this.hits = undefined;
    this.selectedRowAnimating = false;
    this.panelGone = false;
    this.confirmationReview = undefined;
    this.dialogHits = [];
    this.dialogHitOwner = this.dialog ?? this.pendingRestart;
    this.clearExpiredFlash();
    this.lastWidth = width;
    if (this.conversationOpen && this.pinMode()) this.closeConversation();
    this.scheduleFollowRetarget();
    this.syncFullWindow();
    const selectedId = this.controller.selected()?.id;
    if (this.cardScrollSessionId !== selectedId) {
      this.cardScrollSessionId = selectedId;
      this.cardScrollOffset = 0;
    }
    if (this.revealedSessionId && selectedId !== this.revealedSessionId) this.revealedSessionId = undefined;
    if (this.workspaceEvidenceSessionId && selectedId !== this.workspaceEvidenceSessionId) this.workspaceEvidenceSessionId = undefined;
    if (this.messageExpandedSessionId && selectedId !== this.messageExpandedSessionId) this.messageExpandedSessionId = undefined;
    const height = this.actions.terminalRows?.() ?? process.stdout.rows;
    if (width < MIN_RENDER_WIDTH) {
      this.shownEvidence = undefined;
      this.panelViewport = { pageSize: 1, maxOffset: 0, fallback: true };
      this.paletteRowTargets = [];
      this.paletteDetailRegion = undefined;
      this.conversationActionRows = [];
      this.conversationActions = [];
      return limitRows(narrowNotice(width), height, width, this.theme);
    }
    if (this.dialog && this.dialogNeedsRoom()) {
      return ["Resize to use this dialog", "Esc Back"].map((line) => truncate(line, width)).slice(0, height);
    }
    if (this.dialog?.kind === "commandPalette" && (width <= NARROW_LAYOUT_MAX_WIDTH || (height && height < 9))) {
      const commands = this.dashboardCommands();
      const palette = renderCommandPalette(this.dialog.state, commands, width, height ?? commands.length + 6, this.theme, this.paletteTargetIdentities());
      this.dialog = { ...this.dialog, state: palette.state };
      this.paletteRowTargets = palette.rowTargets;
      this.paletteDetailRegion = palette.detailRegion;
      this.paletteBounds = { start: 0, end: palette.lines.length - 1 };
      return palette.lines;
    }
    if (this.dialog?.kind === "usage") {
      const page = renderUsageView(this.controller.snapshot().usage ?? mergeUsageSnapshots([]), this.usageState, width, height ?? 24, this.actions.now?.() ?? Date.now(), this.theme);
      this.usageState = page.state;
      this.dialogHits = page.hits;
      return page.lines;
    }
    if (this.dialog?.kind === "help") {
      const page = renderHelp(width, this.theme, this.actions.dashboardShortcuts, height, this.helpScroll);
      this.helpScroll = page.offset;
      this.helpPageSize = page.pageSize;
      this.helpMaxScroll = page.maxOffset;
      return page.lines;
    }
    const hits = this.dialogHits;
    if (this.dialog?.kind === "picker") return this.dialogRows(renderPickerDialog(this.dialog, width, this.dialogContext(), height, hits), height, width);
    if (this.dialog?.kind === "theme") return this.dialogRows(renderThemeDialog(this.dialog, width, height, this.theme, hits), height, width);
    if (this.dialog?.kind === "new" || this.dialog?.kind === "repoPicker") return this.dialogRows(renderNewSessionDialog(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "sessionFavorites") return this.dialogRows(renderFavoritesDialog(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "messageFork") return this.dialogRows(renderMessageForkDialog(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "ticketMap") return this.dialogRows(renderTicketMap(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "forkLinks") return this.dialogRows(renderForkLinksDialog(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "waiting") return this.dialogRows(renderWaitingDialog(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "form") return this.dialogRows(renderFormDialog(this.dialog, width, this.dialogContext(), height, hits), height, width);
    if (this.dialog?.kind === "archive") return this.dialogRows(renderArchiveDialog(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "later") return this.dialogRows(renderLaterDialog(this.dialog, width, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "phoneInbox") return this.dialogRows(renderPhoneInboxDialog(this.dialog, width, height, this.dialogContext(), hits), height, width);
    if (this.dialog?.kind === "confirm" || this.pendingRestart) {
      const rendered = this.dialog?.kind === "confirm"
        ? renderConfirmDialog(this.dialog, width, height, this.dialogContext(), hits)
        : renderRestartDialog(this.pendingRestart!, width, height, this.dialogContext(), hits);
      this.confirmationReview = rendered.review;
      return rendered.lines;
    }
    if (this.initialSelectionPending) {
      this.initialSelectionPending = false;
      if (!this.controller.hasExplicitSelection && !this.releaseCueSelected && !this.selectedHeader) {
        const first = this.visibleListTargets().find((target) => target.kind === "session");
        if (first?.kind === "session" && first.id !== this.controller.snapshot().selectedId) this.selectListTarget(first);
      }
    }
    this.normalizeListSelection();
    const snapshot = this.controller.snapshot();
    this.reconcileCardPanel();
    this.panelGone = false;
    const selected = this.controller.selected();
    // Here and not on a key, so Enter sends the text that was on screen.
    if (this.replyEditor && selected) this.followRequest(this.replyEditor, selected);
    this.updateReplyPanel();
    const now = this.actions.now?.() ?? Date.now();
    const sidePaneState = this.pinState();
    const filter = (this.dialog?.kind === "prompt" ? (promptFilterValue(this.dialog) ?? snapshot.filter) : snapshot.filter)?.trim() || undefined;
    const structuralProjection = this.dashboardProjection(snapshot);
    const workspaceSelected = selected && structuralProjection.visible.some((session) => session.id === selected.id) ? selected : undefined;
    const answering = this.cardPanel?.handleInput === this.questionPanelInput;
    if (answering && this.inlineQuestion && this.cardPanel) {
      const panel = renderQuestionPanel(this.inlineQuestion, width, this.theme);
      panel.offset = this.cardPanel.panel.offset;
      this.cardPanel.panel = panel;
    }
    if (this.cardPanel && "changes" in this.cardPanel.target) this.cardPanel.panel = renderChangesPanel(this.cardPanel.target.changes, this.cardPanel.panel.offset, this.theme);
    if (this.cardPanel && "earlier" in this.cardPanel.target) {
      const { earlier } = this.cardPanel.target;
      earlier.words = this.earlierNow(selected).words ?? earlier.words;
      this.cardPanel.panel = renderEarlierPanel(earlier, this.cardPanel.panel.offset, width, now, this.theme);
    }
    const panelHeight = this.conversationOpen ? Math.max(0, Math.min(Math.ceil((height || 24) * 0.65), (height || 24) - 4)) : 0;
    const fleetHeight = this.conversationOpen ? Math.max(4, (height || 24) - panelHeight) : height;
    const commands = workspaceSelected && !this.selectedHeader ? this.dashboardCommands() : undefined;
    const model = buildRenderModel({
      sessions: snapshot.sessions,
      usage: snapshot.usage,
      webPorts: this.actions.webInbox?.ports(),
      selectedId: snapshot.selectedId,
      visibleRequestCount: this.visibleRequestIds().length,
      stallMinutes: this.actions.stallMinutes,
      width,
      compactRows: this.conversationOpen,
      filter,
      filterDisclosure: this.filterDisclosure,
      filterEditing: this.dialog?.kind === "prompt" && this.dialog.purpose === "filter" ? this.dialog.draft : undefined,
      workspaceCommands: workspaceSelected && commands
        ? { ...selectWorkspaceCommands(workspaceSelected, commands, 3),
          ...(sameInteractionTarget(this.interaction.target, this.actions.interactionTarget?.(workspaceSelected)) && this.interaction.state?.questionUnavailableReason ? { guidance: `${this.interaction.state.questionUnavailableReason}; Open in Pi` } : {}) }
        : undefined,
      workspaceEvidenceVisible: !!workspaceSelected && this.detailsVisible(workspaceSelected),
      laneKeysTaken: laneKeysTaken(this.actions.dashboardShortcuts),
      cardPanel: this.cardPanel ? { ...this.cardPanel.panel, kind: this.cardPanel.panel.kind ?? (answering ? "answer" : "reply"), statusLine: this.statusNotice } : undefined,
      deliveryResults: new Map([...this.deliveryResults].map(([id, result]) => [id, result.text])),
      deliveryEmphasis: new Set([...this.deliveryResults].flatMap(([id, result]) => result.emphasis ? [id] : [])),
      selectedQuestion: this.interaction.state?.questionProtocol && sameInteractionTarget(this.interaction.target, selected && this.actions.interactionTarget?.(selected)) ? questionSummary(this.interaction.state.pending[0]?.params.questions[0]) : undefined,
      selectedEarlier: this.earlierNote(selected, commands),
      selectedMessageExpanded: selected?.id === this.messageExpandedSessionId,
      selectedKept: this.keptDrafts(selected).texts,
      selectedStart: this.start && this.interaction.state && nothingSaid(this.interaction.state) && sameInteractionTarget(this.start.target, this.interaction.target)
        && sameInteractionTarget(this.start.target, selected && this.actions.interactionTarget?.(selected)) ? this.start : undefined,
      selectedPrompt: sameInteractionTarget(this.interaction.target, selected && this.actions.interactionTarget?.(selected)) ? this.interaction.state?.lastPrompt : undefined,
      selectedWords: sameInteractionTarget(this.interaction.target, selected && this.actions.interactionTarget?.(selected)) ? this.expandedWords(selected) : undefined,
      selectedQueued: sameInteractionTarget(this.interaction.target, selected && this.actions.interactionTarget?.(selected)) ? this.interaction.state?.queued : undefined,
      selectedEventAt: sameInteractionTarget(this.interaction.target, selected && this.actions.interactionTarget?.(selected)) ? this.interaction.state?.eventAt : undefined,
      selectedMessage: this.cardAnswer(selected) ?? (sameInteractionTarget(this.interaction.target, this.readTarget(selected)) ? this.expandedWords(selected)?.lastMessage : undefined),
      // A saved answer is finished text.
      selectedWriting: !this.cardAnswer(selected) && this.interaction.state?.writing,
      selectedThinking: sameInteractionTarget(this.interaction.target, selected && this.actions.interactionTarget?.(selected)) && this.interaction.state?.thinking,
      height: fleetHeight,
      listScrollTop: this.listScrollTop,
      cardScrollOffset: this.cardScrollOffset,
      grouping: this.grouping,
      fleetGrouping: this.fleetGrouping,
      now,
      animateSelected: !this.unfocused,
      pinSlots: sidePaneState.slots,
      activePinnedSessionId: sidePaneState.activeSessionId,
      pinCapacity: sidePaneState.capacity,
      pinConstrained: sidePaneState.constrained,
      pinsHidden: sidePaneState.hidden,
      following: sidePaneState.following === true,
      archiveExpanded: this.archiveExpanded,
      archiveDisclosureSelected: this.selectedHeader?.kind === "archive-disclosure",
      selectedEndedFold: this.selectedHeader?.kind === "ended-fold" ? this.selectedHeader.id : undefined,
      selectedSection: this.selectedHeader?.kind === "section-header" ? this.selectedHeader.section : undefined,
      collapsedSections: this.collapsedSections,
      collapsedRepos: this.collapsedRepos,
      selectedRepo: this.selectedRepo,
      expandedBoardParentIds: this.expandedBoardParentIds,
      expandedProjectParentIds: this.expandedProjectParentIds,
      openEndedParentIds: this.openEndedParentIds,
      revealedSessionId: this.revealedSessionId,
      structuralProjection,
      attentionAnnouncements: this.dialog ? [] : this.activeAttentionAnnouncements(now),
      cockpitOnboarding: this.cockpitOnboarding,
      dismissedReleaseCueId: this.dismissedReleaseCueId,
      releaseCueEnabled: this.releaseCueEnabled,
      releaseCueSelected: this.releaseCueSelected,
      guidanceHidden: Boolean(this.dialog) || this.conversationOpen,
    });
    if (this.conversationOpen) { model.workspace = undefined; model.footer = ""; }
    const notice = this.statusNotice;
    model.footerNotice = notice;
    const layout = renderSessions(model, this.theme);
    // Layouts without a footer band (empty dashboard, short windows) still show the notice on their last row.
    const noticeRow = Boolean(notice) && !this.conversationOpen && !model.workspace?.panel && layout.footerRow === undefined;
    // The footer stays untappable under a dialog or the conversation.
    this.hits = this.dialog || this.conversationOpen ? { ...layout, footerRow: undefined, footerItems: [] } : noticeRow ? withoutLastRowHits(layout) : layout;
    this.panelViewport = layout.panelViewport ?? { pageSize: 1, maxOffset: 0 };
    if (this.cardPanel && "earlier" in this.cardPanel.target && this.panelViewport.offset !== undefined) {
      this.cardPanel.panel.offset = this.panelViewport.offset;
      this.cardPanel.target.earlier.reveal = undefined;
    }
    this.selectedRowAnimating = !this.selectedHeader && !this.releaseCueSelected
      && (selected?.status === "running" || selected?.status === "starting")
      && sessionRow(layout, selected.id) >= 0;
    this.listScrollTop = layout.listScrollTop;
    let withFooter = this.conversationOpen ? this.renderConversation(layout.lines, width, panelHeight) : layout.lines;
    this.paletteRowTargets = [];
    this.paletteBounds = undefined;
    this.paletteDetailRegion = undefined;
    if (this.dialog?.kind === "commandPalette") {
      const commands = this.dashboardCommands();
      this.dialog = { ...this.dialog, state: normalizeCommandPalette(this.dialog.state, commands) };
      const overlay = overlayCommandPalette(withFooter, this.dialog.state, commands, width, this.theme);
      withFooter = overlay.lines;
      this.paletteRowTargets = overlay.rowTargets;
      this.paletteBounds = overlay.bounds;
      const selectedRow = sessionRow(layout, selected?.id);
      if (overlay.bounds && selectedRow >= overlay.bounds.start && selectedRow <= overlay.bounds.end) this.selectedRowAnimating = false;
    }
    const final = noticeRow ? replaceFooter(withFooter, notice!) : withFooter;
    const lines = limitRows(final, height, width, this.theme);
    const evidence = model.selected?.evidence;
    const artifact = model.selected?.attention?.artifact;
    this.shownEvidence = evidence && artifact ? {
      token: evidence.token,
      // A short dock or compact workspace may have cut the destination. Offer the scrollable URL first.
      destinationVisible: evidence.kind === "site" && !this.dialog && !!model.workspace && !layout.panelViewport?.fallback &&
        (model.workspace.panel?.kind === "site" ? !!layout.panelViewport : lines.some(line => stripAnsi(line).includes(glyphs.artifact + " " + artifact))),
    } : undefined;
    return lines;
  }

  disposeInteraction(): void {
    if (this.followTimer) clearTimeout(this.followTimer);
    this.followTimer = undefined;
    if (this.focusGraceTimer) clearTimeout(this.focusGraceTimer);
    this.focusGraceTimer = undefined;
    for (const result of this.deliveryResults.values()) clearTimeout(result.settle);
    this.interactionStopped = true; this.closeConversation(); this.interaction.setTarget(undefined);
  }

  async refreshInteraction(): Promise<void> {
    if (this.interactionStopped) return;
    const before = this.interactionView();
    this.normalizeListSelection();
    const question = this.inlineQuestion;
    const selected = this.selectedInteractionSession();
    if (selected?.kind === "subagent") await this.observeHelper(selected);
    if (this.interactionStopped || this.selectedInteractionSession()?.id !== selected?.id) return;
    const target = this.readTarget(selected);
    if (!sameInteractionTarget(target, this.interaction.target)) {
      this.interaction.setTarget(target);
      this.conversationReader.clear();
      this.olderConversationRequested = this.promptJump = false;
    }
    if (!this.actions.loadInteractionState) return;
    const generation = this.conversationGeneration;
    const { reads } = this.interaction;
    // The state is published before the page read, so a frame drawn in between can show it.
    let published = false;
    const current = await this.interaction.poll(this.actions.now?.() ?? Date.now(), this.actions.loadInteractionState, this.conversationOpen && this.actions.loadConversation ? async (bound, boundCurrent) => {
      published = this.interactionChanged(before);
      const older = this.olderConversationRequested && Boolean(this.conversationReader.before);
      this.olderConversationRequested = false;
      const reader = this.conversationReader;
      // A newest-page poll names the page the reader holds, so an unchanged conversation sends no items.
      const page = await this.actions.loadConversation!(bound, older ? { before: reader.before, branchId: reader.branchId, tools: true }
        : reader.branchId && reader.revision ? { since: conversationToken({ branchId: reader.branchId, revision: reader.revision }), tools: true, live: true } : { tools: true, live: true });
      const selected = this.selectedInteractionSession();
      if (boundCurrent() && this.conversationOpen && generation === this.conversationGeneration && sameInteractionTarget(bound, this.readTarget(selected))) {
        if (!("unchanged" in page)) {
          // Asked again here: the reader can have moved on while the page was on its way, or pressed the key again.
          const jumping = older && this.promptJump;
          if (jumping) this.promptJump = this.olderConversationRequested = false;
          if (!jumping) reader.accept(page, older);
          else if (!reader.acceptPrompts(page)) {
            if (reader.branchId === page.branchId && reader.before) this.readOlderPrompt();
            else this.flashMessage("First prompt");
          }
        }
        if (!older) reader.takeLive(page.live);
        this.loadOpenedCalls();
      }
    } : undefined);
    // A reply for a target left meanwhile, even one selected again since, belongs to an older request.
    if (!current) return;
    if (this.interaction.error) this.conversationReader.takeLive(undefined);
    // Only after a read of its own: a refresh that found another one running must not start the next, nor end the jump.
    if (this.promptJump && this.interaction.reads !== reads) {
      if (this.olderConversationRequested) void this.refreshInteraction();
      else this.promptJump = false;
    }
    const task = selected?.kind === "subagent" ? this.interaction.state?.task : undefined;
    if (task && task !== selected!.task) this.actions.helper?.keepTask(selected!.id, task);
    if (selected && target && this.interaction.reads !== reads) {
      const listed = new Set(this.interaction.state?.pending.map((request) => request.toolCallId));
      if (this.interaction.state) this.questionDrafts = this.questionDrafts.filter((draft) => !sameInteractionTarget(draft.target, target)
        || draft.submitting || listed.has(draft.request.toolCallId) || typedTexts(draft).length > 0);
      void this.readStart(selected, target);
    }
    this.reconcileCardPanel();
    void this.loadWholeMessage();
    // The message that was the latest joins the rows; a failed read waits for its Retry.
    if (this.cardPanel && "earlier" in this.cardPanel.target) {
      const { earlier } = this.cardPanel.target;
      const { words } = this.earlierNow(selected);
      if (words) earlier.words = words;
      if (words && !earlier.loading && !earlier.error && earlier.seen !== words.turn.messages) void this.loadEarlier(earlier);
    }
    if (question && this.inlineQuestion === question && sameInteractionTarget(question.target, target) && !question.submitting) {
      const current = this.controller.snapshot().sessions.find(session => session.id === question.target.managedId);
      if (!sameInteractionTarget(question.target, current && this.actions.interactionTarget?.(current)) || (this.interaction.state && !this.interaction.state.pending.some(request => request.toolCallId === question.request.toolCallId))) {
        this.closeQuestion();
        this.message = (this.interaction.state?.questionUnavailableReason
          ? `${this.interaction.state.questionUnavailableReason}; Open in Pi`
          : "Question answered elsewhere or no longer available") + keptNote(typedTexts(question));
      } else if (this.interaction.state) { question.available = true; }
      else if (this.interaction.error) question.available = false;
    }
    if (published || this.interactionChanged(before)) this.actions.requestRender?.();
  }

  /** Reads the branch a selected session nothing was said in will work on: after a bridge read, one at a time. */
  private async readStart(session: RuntimeSession, target: InteractionTarget): Promise<void> {
    const read = this.actions.checkedOutBranch;
    const { state } = this.interaction;
    // The card itself decides whether it is empty; these are the cases that never are.
    const empty = state && nothingSaid(state) && (session.status === "waiting" || session.status === "idle") && !sessionClosure(session) && !session.forkOrigin
      && !session.workflow && !session.lens && !session.context?.progress?.goal && !session.context?.ticket && !visibleAttention(session)
      && !this.controller.snapshot().sessions.some((child) => child.parentId === session.id && (child.status === "running" || child.status === "starting"));
    if (!read || !empty || this.startReading) return;
    this.startReading = true;
    try {
      const branch = await read(session.cwd);
      const before = this.start;
      this.start = { target, folders: startFolders(session), ...(branch ? { branch } : {}) };
      if (!sameInteractionTarget(target, this.interaction.target)) return;
      if (JSON.stringify(before) !== JSON.stringify(this.start)) this.actions.requestRender?.();
    } finally { this.startReading = false; }
  }

  /** What the observer and Conversation read: a parent's bound bridge, or a subagent's, which no write path ever sees. */
  private readTarget(session: RuntimeSession | undefined): InteractionTarget | undefined {
    if (session?.kind !== "subagent") return session && this.actions.interactionTarget?.(session);
    return session.status !== "stopped" && this.helper?.id === session.id ? this.helper.target : undefined;
  }

  /** The saved answer shown in place of a live conversation. */
  private helperAnswer(session: RuntimeSession | undefined): HelperResult | undefined {
    return session?.kind === "subagent" && this.helper?.id === session.id && !this.readTarget(session) ? this.helper.answer : undefined;
  }

  /** The card's part of a saved answer, as long as a live message; Conversation reads the whole. */
  private cardAnswer(session: RuntimeSession | undefined): string | undefined {
    const text = this.helperAnswer(session)?.text;
    return text && text.length > LAST_MESSAGE_CHARS ? `${text.slice(0, LAST_MESSAGE_CHARS).replace(/[\uD800-\uDBFF]$/u, "")}${glyphs.ellipsis}` : text;
  }

  /** A bridge is asked who it is once, and again only after a failed read. */
  private async observeHelper(session: RuntimeSession): Promise<void> {
    if (this.helper?.id !== session.id) this.helper = { id: session.id };
    const helper = this.helper;
    const source = this.actions.helper;
    if (!source || helper.reading) return;
    helper.reading = true;
    try {
      if (session.status === "stopped") { if (helper.target) helper.target = helper.read = undefined; }
      else if (!helper.target || this.interaction.error) {
        const identity = await source.identify(session.id).catch(() => undefined);
        // A read that failed this once keeps the conversation the reader has.
        if (identity) helper.target = { managedId: session.id, ...identity };
      }
      helper.answer = helper.target ? undefined : await source.answer(session, helper.answer);
      helper.read = true;
    } finally { helper.reading = undefined; }
  }

  private interactionChanged(before: unknown[]): boolean {
    return this.interactionView().some((value, index) => !Object.is(value, before[index]));
  }

  /** What a bridge poll can change on screen; each read decodes a new state, so it is compared by value. */
  private interactionView(): unknown[] {
    const reader = this.conversationReader;
    const question = this.inlineQuestion;
    return [this.interaction.target, JSON.stringify(this.interaction.state), this.interaction.error,
      reader.items, reader.live, reader.notice, reader.branchId, reader.before, reader.newMessages, reader.following,
      question, question?.available, this.cardPanel, this.message, this.helper?.answer, this.helper?.read];
  }

  /** Exact selected session id; undefined while a synthetic header, disclosure, or cue is selected. */
  get selectedSessionTarget(): string | undefined {
    if (this.selectedHeader || this.releaseCueSelected) return undefined;
    return this.controller.selected()?.id;
  }

  /** True while the selected running/starting row is on screen and needs spinner frames. */
  get hasAnimatingSelectedRow(): boolean {
    return this.selectedRowAnimating;
  }

  get conversationWorking(): boolean {
    if (!this.conversationOpen || this.interaction.error || this.interaction.state?.pending.length) return false;
    const selected = this.selectedInteractionSession();
    const target = this.readTarget(selected);
    return selected?.status === "running" && !!target && sameInteractionTarget(target, this.interaction.target);
  }

  /** The transcript's last row while the agent works: the call in flight with its age, or what it does between calls. */
  private conversationNow(session: RuntimeSession): LiveNow {
    const { activity } = session;
    if (isCompacting(activity)) return { text: `Compacting${glyphs.ellipsis}` };
    if (this.interaction.state?.writing) return { text: `Writing${glyphs.ellipsis}` };
    const call = activity?.current;
    if (!call) return { text: this.interaction.state?.thinking ? `Thinking${glyphs.ellipsis}` : "Waiting for the model" };
    const age = ageLabel(Math.max(0, (this.actions.now?.() ?? Date.now()) - call.at));
    const { tool, text } = callWords(call);
    return { text: inGlyphs([tool !== "bash" && tool, text === SHELL_COMMAND ? "shell command" : text].filter(Boolean).join(" ")), running: true, age };
  }

  private selectedInteractionSession(): RuntimeSession | undefined {
    if (this.selectedHeader || this.releaseCueSelected) return undefined;
    const selected = this.controller.selected();
    return selected && this.dashboardProjection(this.controller.snapshot()).visible.some(session => session.id === selected.id) ? selected : undefined;
  }

  private toggleConversation(): void {
    if (this.conversationOpen) { this.closeConversation(); return; }
    if (this.pinMode()) { this.message = "Close pinned panes to use Conversation"; return; }
    this.conversationOpen = true;
    this.conversationFocus = "content";
    this.resetDetails();
    this.interaction.invalidate();
    void this.refreshInteraction();
  }

  private closeConversation(): void {
    this.conversationOpen = false;
    this.conversationGeneration++;
    this.conversationReader.clear();
    this.conversationFocus = "fleet";
    this.conversationActions = [];
    this.conversationActionRows = [];
    this.olderConversationRequested = this.promptJump = false;
  }

  /** Goes to your previous or next prompt in the open conversation; past the last one, to the end. */
  private jumpPrompt(delta: 1 | -1): void {
    this.promptJump = false;
    const reader = this.conversationReader;
    if (reader.jumpPrompt(delta)) return;
    if (delta > 0) { if (!reader.following) this.conversationToEnd(); return; }
    if (!reader.before) { this.flashMessage("First prompt"); return; }
    this.readOlderPrompt();
    void this.refreshInteraction();
  }

  private readOlderPrompt(): void {
    this.promptJump = this.olderConversationRequested = true;
    this.interaction.invalidate();
  }

  private conversationToEnd(): void {
    this.conversationReader.end();
    this.interaction.invalidate();
    void this.refreshInteraction();
  }

  private handleConversationInput(data: string): boolean {
    // Any other key ends a jump that still waits for its page.
    this.promptJump = false;
    if (matchesKey(data, Key.escape)) { this.conversationFocus = "fleet"; return true; }
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab"))) {
      const cycle = ["fleet", "content", ...this.conversationActions.map(command => command.id)];
      this.conversationFocus = cycle[(cycle.indexOf(this.conversationFocus) + (matchesKey(data, Key.shift("tab")) ? -1 : 1) + cycle.length) % cycle.length]!;
      return true;
    }
    if (this.conversationFocus === "fleet") return false;
    if (this.lastWidth < MIN_RENDER_WIDTH || (this.actions.terminalRows?.() ?? 24) < 12) return data !== "c" && data !== "q";
    if (this.conversationFocus !== "content" && isEnterKey(data)) {
      this.executeDashboardCommand(this.conversationFocus);
      return true;
    }
    if (matchesKey(data, Key.pageUp)) this.scrollConversation(-this.conversationReader.pageSize);
    else if (matchesKey(data, Key.pageDown)) this.scrollConversation(this.conversationReader.pageSize);
    else if (matchesKey(data, Key.home)) { this.conversationReader.home(); this.scrollConversation(-1); }
    else if (matchesKey(data, Key.end)) this.conversationToEnd();
    else if (matchesKey(data, Key.up)) this.scrollConversation(-1);
    else if (matchesKey(data, Key.down)) this.scrollConversation(1);
    // The arrows up and down only scroll; these choose a turn or call for Enter.
    else if (matchesKey(data, Key.left)) this.conversationReader.step(-1);
    else if (matchesKey(data, Key.right)) this.conversationReader.step(1);
    else if (isEnterKey(data)) this.toggleConversationRow();
    else return false;
    return true;
  }

  private toggleConversationRow(row?: number): void {
    if (this.conversationReader.toggle(row)) this.loadOpenedCalls();
  }

  /** Reads the calls the user opened, bound to the conversation and branch they were shown on. */
  private loadOpenedCalls(): void {
    const target = this.interaction.target;
    const reader = this.conversationReader;
    const { branchId } = reader;
    const generation = this.conversationGeneration;
    if (!target || !branchId || !this.actions.loadTool) return;
    for (const call of reader.unread()) {
      void this.actions.loadTool(target, branchId, call).then((detail) => ({ detail }), (error: unknown) => ({ error: errorMessage(error) })).then((read) => {
        if (generation !== this.conversationGeneration || reader.branchId !== branchId || !sameInteractionTarget(target, this.interaction.target)) return;
        reader.showCall(call, read);
        // It may have ended while its answer was on the way.
        this.loadOpenedCalls();
        this.actions.requestRender?.();
      });
    }
  }

  private scrollConversation(delta: number): void {
    this.promptJump = false;
    this.conversationReader.scroll(delta);
    if (delta < 0 && this.conversationReader.atTop && this.conversationReader.before) {
      this.olderConversationRequested = true;
      this.interaction.invalidate();
      void this.refreshInteraction();
    }
  }

  private handleConversationMouse(event: MouseEvent): boolean {
    if (event.y === undefined || event.y < this.conversationStartY) return false;
    const localY = event.y - this.conversationStartY;
    if (event.kind === "wheel") { this.conversationFocus = "content"; this.scrollConversation(event.delta * 3); return true; }
    const command = this.conversationActionRows[localY];
    this.conversationFocus = "content";
    if (command) this.executeDashboardCommand(command);
    else if (event.kind === "press") this.toggleConversationRow(localY - 1);
    return true;
  }

  private renderConversation(fleet: string[], width: number, height: number): string[] {
    if (height < 8) {
      this.conversationActionRows = [];
      return [...fleet, truncateToWidth("Resize to read Conversation", width)];
    }
    const selected = this.selectedInteractionSession();
    const target = this.readTarget(selected);
    if (!sameInteractionTarget(target, this.interaction.target)) {
      this.interaction.setTarget(target); this.conversationReader.clear(); this.olderConversationRequested = this.promptJump = false;
      if (this.conversationFocus !== "fleet") void this.refreshInteraction();
    }
    const answer = this.helperAnswer(selected);
    if (answer) this.showAnswer(selected!, answer);
    else if (!target) this.conversationReader.clear();
    this.conversationStartY = fleet.length + 1;
    if (this.hits) this.hits.workspaceRowTargets = [];
    const commands = this.dashboardCommands();
    this.conversationActions = selected ? commands.filter(command => command.enabled && (command.id === `action:${selected.id}:open` || (command.action === "shortcut" && command.targetSessionId === selected.id))) : [];
    if (this.conversationFocus !== "fleet" && this.conversationFocus !== "content" && !this.conversationActions.some(command => command.id === this.conversationFocus)) this.conversationFocus = "content";
    const heading = answer ? `${isFinalAnswer(selected!, answer.at) ? "FINAL ANSWER" : "LAST SAVED ANSWER"} ${glyphs.pendingStep} saved ${savedTime(answer.at, this.actions.now?.() ?? Date.now())}${answer.shortened ? ` ${glyphs.pendingStep} shortened to 64 KB` : ""}` : "CONVERSATION";
    const title = `${heading} ${glyphs.pendingStep} ${selected ? `${selected.title} [${selected.group}]` : "Select a session"}`;
    const actionHeight = Math.min(2, this.conversationActions.length);
    const actions = this.conversationActions.slice(0, actionHeight);
    const reason = !selected ? "Select a session" : answer ? undefined : !target ? selected.kind !== "subagent" ? "Restart this session to enable Conversation" : this.helper?.id !== selected.id || !this.helper.read || selected.status === "stopped" && this.helper.target ? `Loading${glyphs.ellipsis}` : selected.status === "stopped" ? "No answer was saved" : "Conversation not available" : this.interaction.error ?? (this.interaction.state?.questionUnavailableReason ? `${this.interaction.state.questionUnavailableReason} ${glyphs.pendingStep} Open in Pi` : selected.context?.attention?.kind === "question" && this.interaction.state?.questionProtocol === false ? `Direct answering unavailable ${glyphs.pendingStep} Open in Pi` : this.interaction.state?.shortcutDisabledReason);
    const transcriptHeight = Math.max(0, height - actions.length - 3);
    this.conversationReader.now = this.conversationWorking ? this.conversationNow(selected!) : undefined;
    const transcript = target || answer ? this.conversationReader.render(width, transcriptHeight, this.theme) : [];
    const choice = this.conversationFocus === "content" ? this.conversationReader.choice : "none";
    const choose = choice === "none" ? "" : `${glyphs.pendingStep} ${glyphs.left}/${glyphs.right} Choose ${choice === "chosen" ? `${glyphs.pendingStep} Enter Open/close ` : ""}`;
    const keys = this.conversationFocus === "fleet" ? [] : commands.filter(({ id }) => id === "view:previous-prompt" || id === "view:next-prompt").flatMap(({ displayKey }) => displayKey ?? []);
    const jumps = keys.length === 2 ? `${glyphs.pendingStep} ${keys.join("/")} Your prompts ` : "";
    const hints = (extra: string) => `${this.conversationFocus === "fleet" ? "Fleet focused" : "Conversation focused"} ${glyphs.pendingStep} Tab Focus ${choose}${extra}${glyphs.pendingStep} PgUp/PgDn Read ${glyphs.pendingStep} c Hide`;
    const layout = renderConversationPane({ width, height, title, transcript, transcriptHeight,
      status: this.statusNotice ?? reason ?? (this.conversationReader.newMessages ? `New messages ${glyphs.down} ${glyphs.pendingStep} End Latest` : hints(visibleWidth(hints(jumps)) <= width ? jumps : "")), actions, focusedAction: this.conversationFocus }, this.theme);
    this.conversationActionRows = layout.actionRows;
    return [...fleet, ...layout.lines];
  }

  /** A subagent's task and its saved answer, drawn as the conversation they were, from the answer's first line. */
  private showAnswer(session: RuntimeSession, { text, at }: HelperResult): void {
    const reader = this.conversationReader;
    const branchId = `answer:${session.id}:${at}`;
    if (reader.branchId === branchId) return;
    reader.clear();
    const task = session.task ?? session.taskPreview;
    reader.accept({ branchId, revision: "saved", items: [...(task ? [{ id: "task", role: "user" as const, text: task }] : []), { id: "answer", role: "assistant", text }] });
    reader.following = false;
    reader.anchor = { id: "answer", offset: 0, item: "answer" };
  }

  private openQuestion(): void {
    const selected = this.selectedInteractionSession();
    const target = selected && this.actions.interactionTarget?.(selected);
    const request = this.interaction.state?.pending[0];
    const reason = answerUnavailableReason(this.interaction.state);
    if (!selected || !target || !sameInteractionTarget(target, this.interaction.target) || !request || !this.actions.submitAnswer || reason) { this.message = `${reason ?? "Direct answering unavailable"}; Open in Pi`; return; }
    const staged = this.questionDrafts.find((draft) => sameInteractionTarget(draft.target, target) && draft.request.toolCallId === request.toolCallId);
    this.inlineQuestion = staged ?? createQuestionDialog(target, selected.title, request, selected.context?.attention?.requestId);
    this.inlineQuestion.request = structuredClone(request);
    this.inlineQuestion.available = true;
    if (!staged) this.questionDrafts.push(this.inlineQuestion);
    this.closeConversation();
    this.resetDetails();
    this.setCardPanel(target, renderQuestionPanel(this.inlineQuestion, this.lastWidth, this.theme), this.questionPanelInput);
  }

  /** Reply, or the typed answer while a question is open: the agent waits inside it, so a message would arrive only after the answer. */
  private replyOrAnswer(): void {
    const state = this.interaction.state;
    if (!state?.questionProtocol || !state.pending.length || !this.actions.submitAnswer || answerUnavailableReason(state)) { this.startReply(); return; }
    this.openQuestion();
    if (this.cardPanel?.handleInput === this.questionPanelInput && !this.inlineQuestion?.custom) this.handleQuestion("t");
  }

  private handleQuestion(data: string): void {
    const dialog = this.inlineQuestion;
    if (!dialog) return;
    dialog.scroll = this.cardPanel?.panel.offset ?? 0;
    const page = dialog.page;
    const editing = Boolean(dialog.custom || dialog.noteEditor);
    const result = handleQuestionInput(dialog, data);
    if (this.cardPanel && page !== dialog.page) this.cardPanel.panel.offset = 0;
    else if (this.cardPanel && !editing && (dialog.custom || dialog.noteEditor)) this.cardPanel.panel.offset = Number.MAX_SAFE_INTEGER;
    if (result === "close") { this.clearCardPanel(); this.resetDetails(); }
    if (result === "submit") void this.submitQuestion(dialog);
  }

  private async submitQuestion(dialog: QuestionDialog): Promise<void> {
    if (dialog.submitting || dialog.uncertain || !dialog.available || !this.actions.submitAnswer) return;
    const current = this.selectedInteractionSession();
    if (!sameInteractionTarget(dialog.target, current && this.actions.interactionTarget?.(current))) {
      this.closeQuestion(); this.message = `Question is no longer available${keptNote(typedTexts(dialog))}`; return;
    }
    dialog.submitting = true;
    try {
      await this.writeInteraction(dialog.target, "Answer sent", () => this.actions.submitAnswer!(dialog.target, dialog.request.toolCallId, dialog.answers));
      this.questionDrafts = this.questionDrafts.filter((draft) => draft !== dialog);
      if (this.inlineQuestion === dialog) this.closeQuestion();
      // Acknowledgement, like activity bookkeeping, cannot turn confirmed delivery into rejection.
      const session = this.controller.snapshot().sessions.find(session => session.id === dialog.target.managedId);
      if (dialog.attentionRequestId && session?.context?.attention?.requestId === dialog.attentionRequestId && sameInteractionTarget(dialog.target, this.actions.interactionTarget?.(session))) {
        try { await this.acknowledgeSession(session.id, dialog.attentionRequestId, true); }
        catch (error) { this.message = `Accepted, but acknowledgement failed: ${errorMessage(error)}`; }
      }
    } catch (error) {
      dialog.error = errorMessage(error);
      if (/stale|answered elsewhere|no longer|unavailable|only be answered in Pi/i.test(dialog.error)) {
        if (this.inlineQuestion === dialog) this.closeQuestion();
        this.message = `${dialog.error}; Open in Pi${keptNote(typedTexts(dialog))}`;
      }
      else if (/not confirmed|timeout|timed out/i.test(dialog.error)) { dialog.uncertain = true; this.interaction.state = undefined; }
    } finally {
      dialog.submitting = false; this.interaction.invalidate();
      void this.refreshInteraction(); this.actions.requestRender?.();
    }
  }

  invalidate(): void {}

  openRenameForTmuxSession(tmuxSession: string): boolean {
    const target = this.controller.snapshot().registry.sessions.find((session) => session.tmuxSession === tmuxSession);
    if (!target) {
      this.message = `session not found: ${tmuxSession}`;
      return false;
    }
    const filterCleared = !this.controller.selectSession(target.id);
    if (filterCleared && !this.clearFilterToShow(target)) return false;
    this.openDialog((ctx) => openFormDialog(ctx, "renameSession", tmuxSession));
    if (this.dialog?.kind !== "form" || this.dialog.purpose !== "renameSession") return false;
    // The form hides the footer, so its help area says the filter was cleared.
    if (filterCleared) {
      const field = this.dialog.form.fields.title;
      this.dialog = { ...this.dialog, form: { ...this.dialog.form, fields: { ...this.dialog.form.fields, title: { ...field, hint: `Filter cleared to show ${target.title}` } } } };
    }
    return true;
  }

  /** Opens the top NEEDS YOU session other than the origin through the Enter path. */
  openNextRequest(fromTmuxSession: string): boolean {
    const target = needsYouOwners(this.controller.snapshot().sessions).find((session) => session.tmuxSession !== fromTmuxSession);
    if (!target) {
      this.message = "nothing else needs you";
      return false;
    }
    if (!this.revealSession(target.id)) return false;
    this.attachSelected();
    return true;
  }

  private visibleRequestIds(): string[] {
    const sessions = new Map(this.controller.snapshot().sessions.map((session) => [session.id, session]));
    return this.visibleListTargets().flatMap((target) => {
      if (target.kind !== "session") return [];
      const session = sessions.get(target.id);
      return session && visibleAttention(session) ? [target.id] : [];
    });
  }

  private selectNextRequest(): void {
    const ids = new Set(this.visibleRequestIds());
    const current = this.releaseCueSelected || this.selectedHeader
      ? undefined
      : this.controller.snapshot().selectedId;
    const targets = this.visibleListTargets();
    const position = targets.findIndex((target) => target.kind === "session" && target.id === current);
    const next = [...targets.slice(position + 1), ...targets.slice(0, position + 1)]
      .find((target) => target.kind === "session" && ids.has(target.id));
    if (next) this.selectListTarget(next);
  }

  /** The fleet's Details switch covers the board's card beside it; docked there, Details would take the lanes' rows, so it opens per session. */
  private fleetCard(): boolean {
    if (this.pinMode()) return false;
    if (this.grouping !== "stage") return true;
    const steps = this.dashboardProjection(this.controller.snapshot()).boardProjection.workflow?.steps.length ?? 0;
    return boardShape(this.lastWidth, steps).preview === "side";
  }

  private detailsVisible(session: RuntimeSession): boolean {
    if (this.fleetCard() && session.statusEvidence) return this.fleetDetails;
    return this.workspaceEvidenceSessionId === session.id;
  }

  private toggleInfo(): void {
    if (this.conversationOpen) this.closeConversation();
    if (this.selectedHeader) {
      this.flashMessage("select a session to show status evidence");
      return;
    }
    const selected = this.controller.selected();
    if (!selected) return;
    const selectedId = selected.id;
    if (this.detailsVisible(selected)) {
      if (this.fleetCard()) this.fleetDetails = false;
      this.cardScrollOffset = 0;
      this.workspaceEvidenceSessionId = undefined;
      return;
    }
    const reveal = (requireEvidence = false) => {
      const current = this.controller.selected();
      if (current?.id !== selectedId) return;
      if (requireEvidence && !current.statusEvidence) {
        this.message = "status evidence unavailable after refresh";
        return;
      }
      this.cardScrollOffset = 0;
      if (this.fleetCard() && current.statusEvidence) this.fleetDetails = true;
      else this.workspaceEvidenceSessionId = selectedId;
    };
    const refresh = this.actions.refreshStatusEvidence;
    if (selected.statusEvidence || !refresh) {
      reveal();
      return;
    }
    this.clearPendingRestart();
    this.clearFlash();
    this.runAction(() => refresh(), "refreshing status evidence...", () => reveal(true));
  }

  /** Shows the selected agent's whole latest message in its card, or folds it back. */
  private toggleMessage(): void {
    const selected = this.selectedSessionTarget;
    if (!selected) return;
    if (this.messageExpandedSessionId === selected) { this.messageExpandedSessionId = undefined; this.wholeMessage = undefined; this.cardScrollOffset = 0; return; }
    const session = this.controller.selected();
    const target = session && this.actions.interactionTarget?.(session);
    const words = sameInteractionTarget(this.interaction.target, target) ? this.interaction.state : undefined;
    if (!this.keptDrafts(session).texts.length && !words?.lastMessage && !words?.previousMessage && !session?.context?.attention?.text) { this.flashMessage("no message to show; c opens the conversation"); return; }
    this.messageExpandedSessionId = selected;
    this.cardScrollOffset = 0;
    void this.loadWholeMessage();
  }

  /** The state with the unfolded message whole, once it is read. */
  private expandedWords(session: RuntimeSession | undefined): SessionInteractionState | undefined {
    const { state, target } = this.interaction;
    const held = this.wholeMessage;
    if (!state || !held || held.whole.text === undefined || !session || session.id !== this.messageExpandedSessionId || !sameInteractionTarget(held.target, target)) return state;
    if (state.lastMessage) return state.lastMessage === held.whole.of.text ? { ...state, lastMessage: held.whole.text } : state;
    return state.previousMessage?.text === held.whole.of.text ? { ...state, previousMessage: { ...state.previousMessage, text: held.whole.text } } : state;
  }

  /** Reads the rest of an unfolded message the state cut, again as it grows. */
  private async loadWholeMessage(): Promise<void> {
    const session = this.controller.selected();
    const { state, target } = this.interaction;
    const load = this.actions.loadConversation;
    if (!load || !state || !target || !session || session.id !== this.messageExpandedSessionId || !sameInteractionTarget(target, this.readTarget(session))) return;
    const of = state.lastMessage ? { text: state.lastMessage, at: state.lastMessageAt, writing: state.writing } : state.previousMessage;
    const whole = of && wholeOf(this.wholeMessage && sameInteractionTarget(this.wholeMessage.target, target) ? this.wholeMessage.whole : undefined, of);
    if (this.wholeMessage?.whole !== whole) this.wholeMessage = whole && { target, whole };
    const now = () => this.actions.now?.() ?? Date.now();
    if (!whole || !wantsWhole(whole, now())) return;
    const current = () => this.wholeMessage?.whole === whole && this.messageExpandedSessionId === session.id;
    await readWhole(whole, now, current, {
      newest: (since) => load(target, since === undefined ? undefined : { since }),
      before: async (before, branchId) => {
        const page = await load(target, { before, branchId });
        if ("unchanged" in page) throw new Error("The conversation changed");
        return page;
      },
    });
    if (!current()) return;
    if (whole.error !== undefined) this.flashMessage(`Could not load the rest ${glyphs.pendingStep} ${plainTerminalText(whole.error)}`);
    this.actions.requestRender?.();
  }

  /** Details of a docked board card or a pin strip belong to one look at it; the fleet keeps its own switch. */
  private resetDetails(): void {
    this.workspaceEvidenceSessionId = undefined;
    this.cardScrollOffset = 0;
  }

  private dialogContext(): DialogContext {
    return {
      viewport: { width: this.lastWidth, height: this.actions.terminalRows?.() ?? process.stdout.rows },
      controller: this.controller,
      actions: this.actions,
      theme: this.theme,
      now: () => this.actions.now?.() ?? Date.now(),
      close: () => { this.dialog = undefined; },
      setDialog: (dialog) => { this.dialog = dialog; },
      dialog: () => this.dialog,
      setMessage: (message) => { this.message = message; },
      setFilter: (filter) => this.applyFilter(filter),
      message: () => this.message,
      flashMessage: (text) => this.flashMessage(text),
      recordUndo: (kind, sessionId, label, result) => this.recordUndo(kind, sessionId, label, result),
      runAction: (action, pending, onSuccess) => this.runAction(action, pending, onSuccess),
      revealSession: (sessionId) => { this.revealSession(sessionId); },
      putInReply: (target, text) => this.putInReply(target, text),
      followFork: (sourceId, fork) => this.followFork(sourceId, fork),
      attachSession: (session) => this.attachSession(session),
      stop: () => this.stop(),
    };
  }

  private openDialog(open: (ctx: DialogContext) => SessionDialog | undefined) {
    const dialog = open(this.dialogContext());
    if (!dialog) return;
    this.confirmationReview = undefined;
    this.resetNotice();
    this.dialog = dialog;
  }

  private startFilter() {
    if (this.controller.snapshot().registry.sessions.length === 0) return;
    this.revealedSessionId = undefined;
    this.openDialog(openFilterPrompt);
  }

  private applyFilter(filter: string | undefined): void {
    const normalized = filter === undefined ? undefined : serializeDashboardFilter(parseDashboardFilter(filter));
    if (normalized !== this.controller.snapshot().filter) {
      this.filterDisclosure = { sections: new Set(), repos: new Set(), projectTrees: new Set(), boardTrees: new Set() };
    }
    this.controller.setFilter(normalized);
    this.revealedSessionId = undefined;
    this.selectedHeader = undefined;
    this.listScrollTop = 0;
    this.viewStateRevision += 1;
    this.saveViewState();
  }

  /** Clears a filter that hides `target`, saved like any other filter change, and says so. */
  private clearFilterToShow(target: ManagedSession): boolean {
    if (this.controller.snapshot().filter === undefined) return false;
    this.applyFilter(undefined);
    if (!this.controller.selectSession(target.id)) return false;
    this.flashMessage(`Filter cleared to show ${target.title}`, RECEIPT_TTL_MS);
    return true;
  }

  private pinState(): SidePaneViewState {
    return this.actions.sidePaneState?.() ?? {
      slots: [undefined, undefined, undefined, undefined],
      capacity: 0,
      constrained: false,
      splitPercent: 50,
    };
  }

  private pinMode(): boolean {
    return this.pinState().slots.some(Boolean) && !this.pinState().hidden;
  }

  private activeAttentionAnnouncements(now = this.actions.now?.() ?? Date.now()): readonly AttentionAnnouncement[] {
    const sessions = new Map(this.controller.snapshot().sessions.map((session) => [session.id, session]));
    return this.attentionAnnouncements.filter((announcement) => {
      const session = sessions.get(announcement.sessionId);
      return now < announcement.expiresAt
        && session?.context?.attention?.requestId === announcement.requestId
        && (session.status === "waiting" || session.status === "idle")
        && (session.acknowledgedAt ?? -1) < announcement.announcedAt;
    });
  }

  private dashboardCommands(includeSelected = true, interactionBlockedReason?: string): DashboardCommand[] {
    const snapshot = this.controller.snapshot();
    const blockedReason = interactionBlockedReason ?? ((this.selectedHeader || (this.grouping === "stage" && !this.boardRows().length))
      ? "select a visible session first"
      : undefined);
    const selected = includeSelected && !blockedReason ? this.controller.selected() : undefined;
    const selectedVisible = selected && (this.grouping !== "stage" || this.boardRows().some((row) => row.id === selected.id)) ? selected : undefined;
    const capabilities: DashboardCommandCapabilities = {
      openSession: Boolean(this.actions.attachOutsideTmux || this.actions.switchInsideTmux),
      restart: Boolean(this.actions.restart),
      deleteSession: Boolean(this.actions.deleteSession),
      closeIdleSubagents: Boolean(this.actions.closeIdleSubagents),
      finishWorktree: Boolean(this.actions.finishWorktree),
      forkSession: Boolean(this.actions.forkSession),
      forkFromMessage: Boolean(this.actions.forkFromMessage && this.actions.loadConversation),
      renameSession: Boolean(this.actions.renameSession),
      syncPiName: true,
      sendMessage: Boolean(this.actions.sendMessage),
      stopTurn: Boolean(this.actions.stopTurn),
      changeQueued: Boolean(this.actions.changeQueued && this.actions.readQueued),
      runConfiguredShortcut: Boolean(this.actions.runDashboardShortcut),
      answerQuestion: Boolean(this.actions.submitAnswer),
      evidence: Boolean(selectedVisible && this.selectedSessionTarget === selectedVisible.id &&
        (handoffEvidence(selectedVisible)?.kind === "site" ? this.actions.openHandoffSite : this.actions.readHandoffDiff)),
      changedFiles: Boolean(this.actions.changedFiles),
      earlierMessages: Boolean(this.actions.loadConversation),
      copyPath: Boolean(this.actions.copy),
      skills: Boolean(this.actions.skills),
      mcp: Boolean(this.actions.mcpServers),
      theme: !noColor() && Boolean(this.actions.themeSettings),
      pinSidePane: Boolean(this.actions.pinSidePane),
      assignSidePaneSlot: Boolean(this.actions.assignSidePaneSlot),
      focusSidePaneSlot: Boolean(this.actions.focusSidePaneSlot),
      closeSidePane: Boolean(this.actions.closeSidePane),
      resizeSidePane: Boolean(this.actions.resizeSidePane),
      followSidePane: Boolean(this.actions.followSidePane && this.actions.unfollowSidePane),
      focusFollow: Boolean(this.actions.focusFollow),
      acknowledge: true,
      snooze: true,
      attentionBell: Boolean(this.actions.attentionDelivery?.setAttentionBell),
      followDefault: Boolean(this.actions.followPreference),
      webInbox: Boolean(this.actions.webInbox),
    };
    const foldId = this.selectedHeader?.kind === "ended-fold" ? this.selectedHeader.id : undefined;
    const fold = foldId === undefined ? undefined : this.dashboardProjection(snapshot).endedFolds.get(foldId);
    return buildDashboardCommands({
      sessions: this.commandSessions(snapshot),
      endedFold: fold && { parentId: foldId!, text: fold.text, endings: fold.endings },
      selectedId: selectedVisible?.id,
      deliveryResult: selectedVisible ? this.deliveryResults.get(selectedVisible.id)?.state : undefined,
      filter: snapshot.filter,
      grouping: this.grouping,
      fleetGrouping: this.fleetGrouping,
      configuredShortcuts: this.actions.dashboardShortcuts,
      conversation: this.conversationOpen,
      conversationFocused: this.conversationOpen && this.conversationFocus !== "fleet",
      heldForkEdit: selectedVisible !== undefined && heldForkEdit(this.messageForks.get(selectedVisible.id)),
      earlier: selectedVisible && this.earlierNow(selectedVisible),
      keptText: keptKey(this.keptDrafts(selectedVisible).texts),
      interactionState: sameInteractionTarget(this.interaction.target, selectedVisible && this.actions.interactionTarget?.(selectedVisible)) ? this.interaction.state : undefined,
      capabilities,
      attentionRequests: this.activeAttentionAnnouncements().map(({ sessionId, requestId }) => ({ sessionId, requestId })),
      attentionBellEnabled: this.actions.attentionDelivery?.attentionBellEnabled?.() ?? false,
      followDefaultEnabled: this.actions.followPreference?.followDefault() ?? false,
      webInboxOn: (this.actions.webInbox?.ports().length ?? 0) > 0,
      webAutostartEnabled: this.actions.webInbox?.autostart() ?? false,
      visibleRequestCount: this.visibleRequestIds().length,
      undoLabel: this.undo?.label,
      pinState: {
        slots: this.pinState().slots,
        activeSessionId: this.pinState().activeSessionId,
        count: this.pinState().slots.filter(Boolean).length,
        capacity: this.pinState().capacity,
        constrained: this.pinState().constrained,
        following: this.pinState().following === true,
      },
      interactionBlockedReason: blockedReason,
    });
  }

  private commandSessions(snapshot: ReturnType<SessionsController["snapshot"]>) {
    const unfiltered = this.unfilteredProjection(snapshot);
    const seen = new Set<string>();
    return [...unfiltered.visible, ...unfiltered.allRows].filter((session) => {
      if (seen.has(session.id)) return false;
      seen.add(session.id);
      return true;
    });
  }

  /** Commands see the whole fleet; a separate slot keeps an active filter from evicting either projection. */
  private unfilteredProjection(snapshot: ReturnType<SessionsController["snapshot"]>): DashboardProjection {
    const key = this.projectionViewKey(snapshot);
    const cache = this.unfilteredCache;
    if (cache && cache.sessions === snapshot.sessions && cache.key === key) return cache.projection;
    const projection = buildDashboardProjection({
      sessions: snapshot.sessions,
      grouping: this.grouping,
      fleetGrouping: this.fleetGrouping,
      archiveExpanded: this.archiveExpanded,
      collapsedSections: this.collapsedSections,
      collapsedRepos: this.collapsedRepos,
      expandedBoardParentIds: this.expandedBoardParentIds,
      expandedProjectParentIds: this.expandedProjectParentIds,
      openEndedParentIds: this.openEndedParentIds,
      selectedId: snapshot.selectedId,
      revealedSessionId: this.revealedSessionId,
    });
    this.unfilteredCache = { sessions: snapshot.sessions, key, projection };
    return projection;
  }

  private dialogNeedsRoom(): boolean {
    if (this.lastWidth < MIN_RENDER_WIDTH) return true;
    const height = this.actions.terminalRows?.() ?? process.stdout.rows;
    if (this.dialog?.kind === "messageFork" || this.dialog?.kind === "ticketMap" || this.dialog?.kind === "forkLinks" || this.dialog?.kind === "waiting") return Boolean(height && height < 10);
    return this.lastWidth <= NARROW_LAYOUT_MAX_WIDTH && Boolean(height && height < 10 && this.dialog
      && ["form", "new", "repoPicker", "sessionFavorites", "theme"].includes(this.dialog.kind));
  }

  private paletteTargetIdentities(): ReadonlyMap<string, CommandPaletteTargetIdentity> {
    return new Map(this.controller.snapshot().registry.sessions.map((session) => [session.id, {
      title: session.title, group: session.group, repository: session.cwd,
    }]));
  }

  private openCommandPalette(): void {
    this.resetNotice();
    const commands = this.dashboardCommands();
    this.dialog = { kind: "commandPalette", state: normalizeCommandPalette(createCommandPalette(), commands) };
  }

  private handlePaletteInput(data: string): void {
    if (this.dialog?.kind !== "commandPalette") return;
    const height = this.actions.terminalRows?.() ?? process.stdout.rows;
    if ((this.lastWidth < MIN_RENDER_WIDTH || (height && height < 6)) && isEnterKey(data)) return;
    const commands = this.dashboardCommands();
    const result = handleCommandPaletteInput(this.dialog.state, data, commands, this.paletteDetailRegion?.pageSize, this.paletteDetailRegion?.maxOffset);
    if (result.kind === "close") {
      this.dialog = undefined;
      return;
    }
    if (result.kind === "execute") {
      this.executeDashboardCommand(result.commandId);
      return;
    }
    this.dialog = { ...this.dialog, state: result.state };
  }

  /** Keeps only hits on rows that survive height limiting. */
  private dialogRows(lines: string[], height: number | undefined, width: number): string[] {
    const limited = limitRows(lines, height, width, this.theme);
    const lastRow = limited.length === lines.length ? limited.length : limited.length - 1;
    this.dialogHits = this.dialogHits.filter((hit) => hit.row < lastRow);
    return limited;
  }

  private handleDialogMouse(event: MouseEvent): boolean {
    if ((this.dialog ?? this.pendingRestart) !== this.dialogHitOwner || this.dialogNeedsRoom()) return false;
    if (event.kind === "wheel") {
      const keys = this.dialogWheelKeys();
      if (!keys) return false;
      this.dispatchInput(event.delta < 0 ? keys[0] : keys[1]);
      return true;
    }
    const hit = hitAt(this.dialogHits, event.y - 1, event.x);
    if (!hit) return false;
    const now = this.actions.now?.() ?? Date.now();
    const target = `dialog:${hit.id}`;
    const doubleClick = this.isDoubleClick(target, now);
    if (hit.select) this.dialog = hit.select(this.dialogContext());
    if (hit.key) this.dispatchInput(hit.key);
    if (doubleClick && hit.confirm) this.dispatchInput(hit.confirm);
    this.lastMouseClick = doubleClick ? undefined : { target, at: now };
    return true;
  }

  /** A second press on the same target within DOUBLE_CLICK_MS of the recorded click. */
  private isDoubleClick(target: string, now: number): boolean {
    const elapsed = this.lastMouseClick?.target === target ? now - this.lastMouseClick.at : undefined;
    return elapsed !== undefined && elapsed >= 0 && elapsed <= DOUBLE_CLICK_MS;
  }

  private dialogWheelKeys(): [string, string] | undefined {
    if (this.pendingRestart || this.dialog?.kind === "confirm" || this.dialog?.kind === "usage") return [PAGE_UP, PAGE_DOWN];
    if (this.dialog?.kind === "theme" || this.dialog?.kind === "messageFork" || this.dialog?.kind === "ticketMap" || this.dialog?.kind === "forkLinks" || this.dialog?.kind === "waiting" || this.dialog?.kind === "picker" || this.dialog?.kind === "repoPicker"
      || (this.dialog?.kind === "sessionFavorites" && this.dialog.mode === "picker")) return [UP, DOWN];
    return undefined;
  }

  private handlePaletteMouse(event: MouseEvent): void {
    if (this.dialog?.kind !== "commandPalette") return;
    const row = event.kind === "press" ? event.y - 1 : undefined;
    if (row !== undefined && this.paletteBounds && row >= this.paletteBounds.start && row <= this.paletteBounds.end && !this.paletteRowTargets[row]) return;
    const commands = this.dashboardCommands();
    if (row !== undefined && this.lastWidth > NARROW_LAYOUT_MAX_WIDTH && this.paletteBounds && (row < this.paletteBounds.start || row > this.paletteBounds.end)) {
      this.dialog = undefined;
      return;
    }
    const result = handleCommandPaletteMouse(this.dialog.state, event, this.paletteRowTargets, commands, this.paletteDetailRegion);
    if (result.kind === "close") {
      this.dialog = undefined;
      return;
    }
    if (result.kind === "execute") {
      this.executeDashboardCommand(result.commandId);
      return;
    }
    this.dialog = { ...this.dialog, state: result.state };
  }

  private executeDashboardCommand(commandId: string): void {
    const command = this.dashboardCommands().find((item) => item.id === commandId);
    if (this.dialog?.kind === "commandPalette") this.dialog = undefined;
    this.resetNotice();
    if (!command) {
      this.message = isForkLink(commandId) ? FORK_CHANGED : "command target changed and is no longer available";
      return;
    }
    if (!command.enabled) {
      this.flashMessage(`${command.disabledReason ?? "command unavailable"}${command.id.endsWith(":send") ? "; Open in Pi" : ""}`, REFUSAL_TTL_MS, true);
      return;
    }
    if (command.id.startsWith("session:")) {
      this.revealSession(command.targetSessionId);
      return;
    }
    if (command.id.startsWith("view:locate-attention:")) {
      const active = this.activeAttentionAnnouncements().find((announcement) =>
        announcement.sessionId === command.targetSessionId && announcement.requestId === command.attentionRequestId);
      const current = command.targetSessionId ? this.controller.snapshot().sessions.find((session) => session.id === command.targetSessionId) : undefined;
      if (!active || current?.context?.attention?.requestId !== command.attentionRequestId) {
        this.message = "request is no longer active";
        return;
      }
      this.revealSession(command.targetSessionId);
      return;
    }
    if (command.id.startsWith("shortcut:")) {
      this.runConfiguredCommand(command);
      return;
    }
    if (command.id.startsWith("filter:")) {
      this.executeFilterCommand(command.id);
      return;
    }
    if (command.action && command.targetSessionId) {
      const slot = command.action.match(/^slot-([1-4])$/)?.[1];
      if (slot) {
        this.closeConversation();
        this.assignSidePaneSlot(command.targetSessionId, Number(slot) as 1 | 2 | 3 | 4);
        return;
      }
      switch (command.action) {
        case "dismiss-result": this.deliveryResults.delete(command.targetSessionId); return;
        case "answer": this.openQuestion(); return;
        case "evidence": void this.inspectHandoff(command, command.id.slice(`action:${command.targetSessionId}:evidence:`.length)); return;
        case "ticket-map": this.openDialog(ctx => openTicketMap(ctx, command.targetSessionId!)); return;
        case "earlier": this.openEarlier(); return;
        case "changes": void this.openChanges(command.targetSessionId); return;
        case "copy-path": this.copyHandoffPath(command.targetSessionId); return;
        case "stop-turn": this.writeBound(command, "Stop requested", target => this.actions.stopTurn!(target)); return;
        case "queued-edit": case "queued-move": case "queued-delete": {
          const target = this.interaction.target;
          const { queued, skills } = this.interaction.state ?? {};
          const purpose = command.action.slice("queued-".length) as "edit" | "move" | "delete";
          if (target) this.openDialog((ctx) => openWaitingDialog(ctx, purpose, target, queued?.messages ?? [], skills ?? []));
          return;
        }
        case "compact": this.writeBound(command, "Compact", target => this.actions.sendMessage!(target, "/compact", "send"), "compact"); return;
        case "focus-follow": this.focusFollow(command.targetSessionId!); return;
        case "open": this.attachSelected(); return;
        case "restart": this.restartSelected(); return;
        case "send": this.replyOrAnswer(); return;
        case "next-skill": this.sendNextSkill(); return;
        case "rename": this.openDialog((ctx) => openFormDialog(ctx, "renameSession")); return;
        case "sync-name": this.syncPiNameSelected(); return;
        case "fork": this.openDialog((ctx) => openFormDialog(ctx, "fork")); return;
        case "fork-compact": this.openDialog((ctx) => openFormDialog(ctx, "forkCompact")); return;
        case "fork-message": this.openDialog((ctx) => openMessageForkDialog(ctx, command.targetSessionId!, this.messageForks)); return;
        // The rebuilt command above still carries both ends' exact IDs, so this snapshot's edge is the one the user saw.
        case "go-original": this.revealSession(historicalForkSource(this.controller.snapshot(), command.targetSessionId)?.id); return;
        case "go-fork": {
          const forks = historicalForks(this.controller.snapshot(), command.targetSessionId);
          if (forks.length === 1) this.revealSession(forks[0]!.id);
          else this.openDialog((ctx) => openForkLinksDialog(ctx, command.targetSessionId!));
          return;
        }
        case "move-group": this.openDialog((ctx) => openFormDialog(ctx, "moveGroup")); return;
        case "rename-group": this.openDialog((ctx) => openFormDialog(ctx, "renameGroup")); return;
        case "archive": this.openDialog((ctx) => openArchiveDialog(ctx, command.targetSessionId!)); return;
        case "later": {
          const bound = snoozeBinding(command);
          if (bound) this.openDialog((ctx) => openLaterDialog(ctx, command.targetSessionId!, bound));
          return;
        }
        case "wake": {
          const bound = snoozeBinding(command);
          const target = this.controller.snapshot().sessions.find((session) => session.id === command.targetSessionId);
          if (!bound?.revision || !target) { this.message = "Request changed; Wake cancelled"; return; }
          const expected = { piSessionId: bound.piSessionId, requestId: bound.requestId, revision: bound.revision };
          this.runAction(() => this.actions.wakeRequest ? this.actions.wakeRequest(target.id, expected) : this.controller.wakeRequest(target.id, expected, this.actions.now?.() ?? Date.now()),
            "waking request...", () => { this.message = `Woke ${glyphs.right} ${target.title}`; });
          return;
        }
        case "backlog": this.backlogSelected(); return;
        case "restore": this.restoreSelectedBucket(); return;
        case "delete": {
          const row = this.controller.selected();
          if (row?.ended) this.removeEnded(command.targetSessionId, [{ id: row.id, at: row.ended.at }], row.agentName ?? row.title);
          else this.openDialog(openDeleteDialog);
          return;
        }
        case "remove-ended": {
          const { endings } = this.dashboardProjection(this.controller.snapshot()).endedFolds.get(command.targetSessionId)!;
          this.removeEnded(command.targetSessionId, endings, `${endings.length} ${endings.length === 1 ? "subagent" : "subagents"}`);
          return;
        }
        case "close-idle-subagents": this.closeIdleSubagents(command.targetSessionId); return;
        case "finish-worktree": this.openDialog(openFinishDialog); return;
        case "skills": this.startPicker("skills"); return;
        case "mcp": this.startPicker("mcp"); return;
        case "pin": this.closeConversation(); this.pinSidePane(command.targetSessionId); return;
        case "close-pin": this.closeSidePane(command.targetSessionId); return;
        case "size-increase": this.resizeSidePane(1); return;
        case "size-decrease": this.resizeSidePane(-1); return;
        case "info": this.toggleInfo(); return;
        case "message": this.toggleMessage(); return;
        case "put-kept": {
          const session = this.controller.selected();
          const target = session && this.actions.interactionTarget?.(session);
          const { texts } = this.keptDrafts(session);
          const refused = target ? this.putInReply(target, texts.map(({ text }) => text).join("\n")) : "Reply is not available now; your text stays here";
          if (refused) this.message = refused; else this.dropKept(session);
          return;
        }
        case "clear-kept": this.dropKept(this.controller.selected()); this.flashMessage("Kept text cleared"); return;
        case "mark-read": {
          const target = this.controller.snapshot().sessions.find((session) => session.id === command.targetSessionId);
          const requestId = target?.context?.attention?.requestId;
          this.runAction(() => this.acknowledgeSession(command.targetSessionId!, requestId, true), "marking read...",
            (result) => this.recordUndo("read", command.targetSessionId!, `Marked read ${glyphs.right} ${target?.title ?? command.targetSessionId}`, result));
          return;
        }
      }
    }
    const focusSlot = command.id.match(/^view:focus-slot-([1-4])$/)?.[1];
    if (focusSlot) {
      this.focusSidePaneSlot(Number(focusSlot) as 1 | 2 | 3 | 4);
      return;
    }
    switch (command.id) {
      case "project:skills": this.startPicker("skills"); return;
      case "project:mcp": this.startPicker("mcp"); return;
      case "action:new": this.openDialog(openNewSessionDialog); return;
      case "action:close-idle-subagents-all": this.closeIdleSubagents(); return;
      case "view:previous-prompt": this.jumpPrompt(-1); return;
      case "view:next-prompt": this.jumpPrompt(1); return;
      case "view:previous-lane": this.moveLane(-1); return;
      case "view:next-lane": this.moveLane(1); return;
      case "view:conversation": this.toggleConversation(); return;
      case "view:follow": this.toggleFollow(command.targetSessionId); return;
      case "view:theme": this.startThemeDialog(); return;
      case "view:attention-bell": this.toggleAttentionBell(); return;
      case "view:follow-default": this.toggleFollowDefault(); return;
      case "view:web-start": this.startWebInbox(); return;
      case "view:web-stop": this.stopWebInbox(); return;
      case "view:web-autostart": this.toggleWebAutostart(); return;
      case "view:web-address": this.openPhoneInbox(); return;
      case "view:backlog": this.toggleBacklogFilter(); return;
      case "view:grouping": this.closeConversation(); this.toggleGrouping(); return;
      case "view:fleet-grouping": this.closeConversation(); this.toggleFleetGrouping(); return;
      case "view:palette": this.openCommandPalette(); return;
      case "view:next-request": this.selectNextRequest(); return;
      case "view:undo": this.undoLastChange(); return;
      case "view:usage": this.dialog = { kind: "usage" }; return;
      case "view:help": this.helpScroll = 0; this.dialog = { kind: "help" }; return;
      case "view:quit": this.stop(); return;
    }
    this.message = "command is not implemented";
  }

  private async inspectHandoff(command: DashboardCommand, token: string): Promise<void> {
    const selected = this.selectedInteractionSession();
    const evidence = selected && handoffEvidence(selected);
    const artifact = selected?.context?.attention?.artifact;
    if (!selected || selected.id !== command.targetSessionId || !artifact || !evidence || evidence.token !== token || this.shownEvidence?.token !== token) {
      this.message = "Handoff changed; review the current request";
      return;
    }
    if (this.conversationOpen) this.closeConversation();
    const site = evidence.kind === "site";
    const openSite = this.actions.openHandoffSite;
    const preview = site && openSite !== "link" && !this.shownEvidence.destinationVisible;
    const target = { managedId: selected.id, evidenceToken: token };
    const copy = site && this.dashboardCommands().find(action => action.enabled && action.action === "copy-path" && action.targetSessionId === selected.id);
    const keys = site ? [preview && `${command.displayKey} ${command.label}`, copy && `${copy.displayKey} Copy`] : ["PgUp/PgDn Scroll"];
    const heading = "Current working tree vs HEAD (including staged edits)";
    const panel: RenderCardPanel = {
      kind: site ? "site" : "diff", offset: 0,
      body: site ? [artifact] : [`Reading${glyphs.ellipsis}`],
      keyLine: [...keys, "Esc Back"].filter(Boolean).join(` ${glyphs.pendingStep} `),
    };
    this.setCardPanel(target, panel, data => {
      if (matchesKey(data, Key.escape)) { this.clearCardPanel(); return; }
      if (!site) return;
      const action = commandForKey(this.dashboardCommands(), data);
      if (action && ((preview && action.id === command.id) || (copy && action.id === copy.id))) this.executeDashboardCommand(action.id);
    });
    if (preview) return;

    // The user can leave and reopen this same handoff while an earlier read is still in flight.
    const current = () => {
      this.reconcileCardPanel();
      return this.cardPanel?.target === target && this.dashboardCommands().some(action => action.id === command.id && action.enabled);
    };
    const refresh = this.actions.refreshStatusEvidence;
    try {
      await refresh?.();
    } catch {
      if (current()) {
        panel.body = ["Could not refresh the handoff", artifact];
        this.actions.requestRender?.();
      }
      return;
    }
    if (!current()) return;
    if (this.controller.observationFailure) {
      panel.body = ["Could not verify the current handoff", artifact];
    } else if (site) {
      if (openSite === "link") {
        panel.body = [{ siteLink: artifact }, "Cmd-click the link to open it in your browser."];
      } else {
        try {
          await openSite!(artifact);
          if (current()) this.dropCardPanel();
          return;
        } catch {
          if (!current()) return;
          panel.body = ["Could not open site. Copy the address:", artifact];
        }
      }
    } else {
      try {
        const patch = await this.actions.readHandoffDiff!(this.controller.selected()!, token);
        if (!current()) return;
        if (typeof patch !== "string") {
          // Not a diff: a list's own dashes are not removed lines.
          panel.kind = "files";
          const text = patch.text.replace(/\n$/, "");
          panel.body = [patch.added ? "New file, not committed yet" : "No changes since the last commit", artifact,
            ...(!text ? ["Empty file"] : isDocument(artifact) ? [{ lead: "", markdown: text }] : text.replace(/\t/g, "    ").split("\n"))];
          panel.offset = 0;
          this.actions.requestRender?.();
          return;
        }
        panel.body = [heading, ...(patch ? patch.replace(/\n$/, "").replace(/\t/g, "    ").split("\n") : [artifact, "No changes"])];
        // After the patch, which never waits for the list; unknown says nothing.
        void this.actions.changedFiles?.list(this.controller.selected()!).then((repos) => {
          const others = otherChanges(repos, patch);
          if (!others || !current()) return;
          panel.body = [heading, `${others} other ${others === 1 ? "file" : "files"} changed: Changed files in All actions`, ...panel.body.slice(1)];
          // A reader who scrolled on keeps their lines.
          if (panel.offset) panel.offset += 1;
          this.actions.requestRender?.();
        }, () => {});
      } catch (error) {
        if (!current()) return;
        panel.body = [artifact, plainTerminalText(errorMessage(error))];
      }
    }
    panel.offset = 0;
    this.actions.requestRender?.();
  }

  /** The changed files of the selected session in the Review diff reader. Each read is asked for by a key. */
  private async openChanges(sessionId: string): Promise<void> {
    if (this.selectedInteractionSession()?.id !== sessionId) { this.message = "select a visible session first"; return; }
    if (this.conversationOpen) this.closeConversation();
    const changes = createChangesPanel();
    const { list, read } = this.actions.changedFiles!;
    const current = () => { this.reconcileCardPanel(); return this.cardPanel !== undefined && "changes" in this.cardPanel.target && this.cardPanel.target.changes === changes; };
    const session = () => this.controller.snapshot().sessions.find((row) => row.id === sessionId)!;
    let reading = false;
    const load = async () => {
      if (reading) return;
      reading = true;
      changes.error = undefined;
      changes.repos = undefined;
      try { changesLoaded(changes, await list(session())); }
      catch (error) { changes.error = plainTerminalText(errorMessage(error)); }
      reading = false;
      if (current()) this.actions.requestRender?.();
    };
    this.setCardPanel({ managedId: sessionId, changes }, renderChangesPanel(changes, 0, this.theme), (data) => {
      const { panel } = this.cardPanel!;
      const asked = handleChangesInput(changes, panel, this.panelViewport, data);
      if (asked === "close") { this.clearCardPanel(); return; }
      if (asked === "refresh") void load();
      if (asked === "open") {
        const of = changes.repos!.flatMap((repo) => repo.files).find((file) => file.token === changes.token)!;
        const file: NonNullable<ChangesPanel["file"]> = { of, ...(of.note ? { error: of.note } : {}) };
        changes.listOffset = panel.offset;
        panel.offset = 0;
        changes.file = file;
        if (!of.note) void read(session(), of.token).then((diff) => { file.diff = diff; }, (error) => { file.error = plainTerminalText(errorMessage(error)); })
          .then(() => { if (current()) this.actions.requestRender?.(); });
      }
      this.actions.requestRender?.();
    });
    await load();
  }

  /** The selected agent's turn as its bridge gives it: `words` and `turn` when messages came before the latest, else the `reason`. */
  private earlierNow(session: RuntimeSession | undefined): { words?: TurnWords; turn?: string; reason?: string } {
    const target = this.readTarget(session);
    if (!session || !target) return { reason: !session || session.status === "stopped" || session.status === "error" ? "session is not live"
      : session.kind === "subagent" ? "Checking this subagent; try again shortly" : "Reload Pi in this session to read earlier messages" };
    const state = sameInteractionTarget(this.interaction.target, target) ? this.interaction.state : undefined;
    if (!state) return { reason: this.interaction.error ?? "Checking this session; try again shortly" };
    const { turn, writing, lastMessage, lastMessageAt } = state;
    // An older extension sends the message without its time or the count.
    if (!turn && lastMessage && lastMessageAt === undefined) return { reason: "This session cannot count its messages yet; run /reload in Pi" };
    if (!turn || !earlierCount(turn)) return {};
    return { words: { turn, writing, lastMessageAt }, turn: `${target.piSessionId}:${target.instanceId}:${turn.branchId}:${turn.user}` };
  }

  /** The count for the card, with the key that lists them. */
  private earlierNote(session: RuntimeSession | undefined, commands: readonly DashboardCommand[] | undefined): RenderSession["earlier"] {
    const turn = this.earlierNow(session).words?.turn;
    const key = turn && commands?.find((command) => command.action === "earlier")?.displayKey;
    return turn && { count: earlierCount(turn)!, ...(key ? { key } : {}) };
  }

  /** The agent's earlier messages of this turn as rows on its card. Each read is asked for by a key, or by a message that joined. */
  private openEarlier(): void {
    const session = this.selectedInteractionSession();
    const { words } = this.earlierNow(session);
    const target = this.readTarget(session);
    if (!session || !words || !target) return;
    if (this.conversationOpen) this.closeConversation();
    const earlier = createEarlierPanel(target, words);
    const now = this.actions.now?.() ?? Date.now();
    const own = this.dashboardCommands().filter((command) => command.action === "earlier");
    this.setCardPanel({ managedId: session.id, earlier }, renderEarlierPanel(earlier, 0, this.lastWidth, now, this.theme), (data) => {
      // Its own key closes it too, as `C` and `c` do.
      const asked = commandForKey(own, data) ? "close" : handleEarlierInput(earlier, data);
      if (asked === "close") { this.clearCardPanel(); return; }
      if (asked) void this.loadEarlier(earlier, asked === "older" || earlier.error?.older);
      this.actions.requestRender?.();
    });
    void this.loadEarlier(earlier);
  }

  private async loadEarlier(state: EarlierPanel, older = false): Promise<void> {
    const load = this.actions.loadConversation!;
    if (state.loading) return;
    const { target, words, earlier } = state;
    const { branchId } = words.turn;
    const current = () => { this.reconcileCardPanel(); return this.cardPanel !== undefined && "earlier" in this.cardPanel.target && this.cardPanel.target.earlier === state; };
    const page = (read: ConversationRead) => {
      if (read.branchId !== branchId) throw new Error("The conversation changed");
      return "unchanged" in read ? undefined : read;
    };
    Object.assign(state, { loading: older ? "older" : "newest", error: undefined, seen: words.turn.messages });
    const first = oldestShown(state);
    try {
      await readEarlier(earlier, words, older, current, {
        newest: async () => page(await load(target, earlier.chat.revision === undefined ? undefined : { since: conversationToken({ branchId, revision: earlier.chat.revision }) })),
        before: async (before) => page(await load(target, { before, branchId }))!,
      });
      earlierLoaded(state, older ? first : undefined);
    } catch (error) { state.error = { text: `Could not load ${glyphs.pendingStep} ${plainTerminalText(errorMessage(error))}`, older }; }
    state.loading = undefined;
    if (current()) this.actions.requestRender?.();
  }

  private reconcileCardPanel(): void {
    const sessions = this.controller.snapshot().sessions;
    const targets = new Map(sessions.map((session) => [session.id, this.actions.interactionTarget?.(session)]));
    // Text typed for a bridge that is gone stays for its card; a draft without any goes, and all of them with their session.
    const held = (target: InteractionTarget, typed: () => boolean) => targets.has(target.managedId) && (sameInteractionTarget(target, targets.get(target.managedId)) || typed());
    this.replyDrafts = this.replyDrafts.filter((draft) => held(draft.target, () => Boolean(draft.submitting || typedReply(draft).length)));
    this.questionDrafts = this.questionDrafts.filter((draft) => held(draft.target, () => draft.submitting || typedTexts(draft).length > 0));
    if (!this.cardPanel) return;
    const target = this.cardPanel.target;
    const selected = this.selectedInteractionSession();
    const rows = "earlier" in target ? target.earlier : undefined;
    const sameBridge = rows && selected?.id === target.managedId && sameInteractionTarget(rows.target, this.readTarget(selected));
    // Only a state that was read says that you wrote since, or that the branch is another one.
    const turnOver = sameBridge && sameInteractionTarget(this.interaction.target, rows.target) && this.interaction.state && !sameTurn(rows.earlier, this.interaction.state.turn);
    if (turnOver) this.flashMessage(`A new turn began ${glyphs.dash} its earlier messages start again`);
    const matches = "earlier" in target ? sameBridge && !turnOver
      : "changes" in target ? selected?.id === target.managedId
      : "evidenceToken" in target ? selected && selected.id === target.managedId && handoffEvidence(selected)?.token === target.evidenceToken
      : sameInteractionTarget(target, selected && this.actions.interactionTarget?.(selected));
    if (!matches) {
      const typed = this.replyEditor ? typedReply(this.replyEditor) : this.cardPanel.handleInput === this.questionPanelInput && this.inlineQuestion ? typedTexts(this.inlineQuestion) : [];
      if (typed.length && selected?.id === target.managedId) this.message = `Pi changed${keptNote(typed)}`;
      if (this.cardPanel.handleInput === this.questionPanelInput) this.inlineQuestion = undefined;
      this.cardPanel = undefined;
      this.replyEditor = undefined;
      this.panelGone = true;
    }
  }

  /**
   * The selected session's drafts nothing can take any more: their bridge is gone, or their question is not among those a
   * read state lists. One on its way is not kept yet. Nothing sends this text.
   */
  private keptDrafts(session: RuntimeSession | undefined): { drafts: (QuestionDialog | ReplyDraft)[]; texts: KeptText[] } {
    const target = session && this.actions.interactionTarget?.(session);
    const state = sameInteractionTarget(target, this.interaction.target) ? this.interaction.state : undefined;
    const gone = (draft: QuestionDialog | ReplyDraft) => draft.target.managedId === session?.id && !draft.submitting && !sameInteractionTarget(draft.target, target);
    const questions = this.questionDrafts.filter((draft) => gone(draft)
      || state && !draft.submitting && sameInteractionTarget(draft.target, target) && !state.pending.some((request) => request.toolCallId === draft.request.toolCallId));
    const replies = this.replyDrafts.filter(gone);
    return { drafts: [...questions, ...replies], texts: [...questions.flatMap(typedTexts), ...replies.flatMap(typedReply)] };
  }

  private dropKept(session: RuntimeSession | undefined): void {
    const { drafts } = this.keptDrafts(session);
    this.questionDrafts = this.questionDrafts.filter((draft) => !drafts.includes(draft));
    this.replyDrafts = this.replyDrafts.filter((draft) => !drafts.includes(draft));
  }

  private reconcileDeliveryResults(): void {
    const sessions = this.controller.snapshot().sessions;
    for (const [id, result] of this.deliveryResults) {
      const session = sessions.find(row => row.id === id);
      const target = session && this.actions.interactionTarget?.(session);
      if (session && result.state !== "submitting" && result.awaits && this.followCommand(result, session, target)) continue;
      if (!session || !sameInteractionTarget(result.target, target) || (result.state === "accepted" && session.status === "running" && result.status !== "running")) this.deliveryResults.delete(id);
      else result.status = session.status;
    }
  }

  /**
   * Moves an accepted Compact or Reload to its real end, only on what the session reports: a bridge that reports
   * nothing keeps the plain Accepted. True while the receipt stands.
   */
  private followCommand(result: NonNullable<ReturnType<typeof this.deliveryResults.get>>, session: RuntimeSession, target: InteractionTarget | undefined): boolean {
    const { command, since, seen } = result.awaits!;
    if (command === "reload") {
      if (session.piSessionId !== result.target.piSessionId || sameInteractionTarget(result.target, target)) return false;
      result.status = session.status;
      const gone = session.statusEvidence?.reason === "tmux-missing" || session.statusEvidence?.reason === "pi-exited";
      if (!target) { result.state = "accepted"; result.text = gone ? `Reload not confirmed ${glyphs.pendingStep} Pi ended` : `Reloading${glyphs.ellipsis}`; return true; }
      Object.assign(result, { target, awaits: undefined, text: `${glyphs.ready} Reloaded` });
      return true;
    }
    if (!sameInteractionTarget(result.target, target)) return false;
    const compaction = session.activity?.compaction;
    if (!compaction || compaction.at === since) {
      // Not started yet as far as Hub knows; a bridge that never reports it keeps the plain receipt's rules.
      if (!seen) return session.status !== "running";
      Object.assign(result, { awaits: undefined, text: `Compaction not confirmed ${glyphs.pendingStep} Check Pi` });
      return true;
    }
    result.awaits!.seen = true;
    result.status = session.status;
    const text = compactionText(compaction);
    // Once per change: a refused reply's reason stays until the compaction ends. Pi's own error text is never translated.
    if (result.awaits!.told !== text) Object.assign(result, { state: "accepted", text: `${compaction.phase === "done" ? `${glyphs.ready} ` : ""}${compaction.phase === "failed" ? text : plainMarks(text)}` });
    result.awaits!.told = text;
    if (compaction.phase !== "running") result.awaits = undefined;
    return true;
  }

  /** All card writers (including reply/answer panels) share the same exact-target receipt. `command`: Pi's own command this sends. */
  async writeInteraction(target: InteractionTarget, what: string, write: () => unknown, command?: "compact" | "reload"): Promise<unknown> {
    this.reconcileDeliveryResults();
    if (this.deliveryResults.get(target.managedId)?.state === "submitting") throw new Error("write is submitting");
    const session = this.controller.snapshot().sessions.find(row => row.id === target.managedId);
    if (!session || !sameInteractionTarget(target, this.actions.interactionTarget?.(session))) throw new Error("write target changed");
    const previous = this.deliveryResults.get(target.managedId);
    clearTimeout(previous?.settle);
    const result: NonNullable<ReturnType<typeof this.deliveryResults.get>> = { target, state: "submitting", text: `Submitting${glyphs.ellipsis}`, status: session.status,
      // A reply sent meanwhile does not end the watch on a Compact or Reload.
      ...(command ? { awaits: { command, since: session.activity?.compaction?.at } } : previous?.awaits ? { awaits: previous.awaits } : {}) };
    this.deliveryResults.set(target.managedId, result);
    this.actions.requestRender?.();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let value: unknown;
    try {
      value = await Promise.race([Promise.resolve(write()), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(DELIVERY_UNCONFIRMED)), INTERACTION_TIMEOUT_MS);
      })]);
      result.state = "accepted";
      const returned = isObject(value) ? (value as Partial<StopResult>).returned : undefined;
      result.text = returned ? `${glyphs.ready} ${plainMarks(returnedText(returned))}` : `${glyphs.ready} Sent ${glyphs.pendingStep} Accepted ${glyphs.pendingStep} ${what}`;
      if (!noColor() && process.env.PI_AGENT_HUB_REDUCED_MOTION !== "1") {
        result.emphasis = true;
        result.settle = setTimeout(() => {
          result.emphasis = false;
          if (this.deliveryResults.get(target.managedId) === result) this.actions.requestRender?.();
        }, 600);
        result.settle.unref?.();
      }
    } catch (error) {
      if (command) result.awaits = undefined;
      const reason = errorMessage(error);
      const unknown = reason === DELIVERY_UNCONFIRMED || /timeout|timed out/i.test(reason);
      result.state = unknown ? "unknown" : "rejected";
      result.text = unknown ? `Delivery unknown ${glyphs.pendingStep} Check Pi before retrying` : `Rejected ${glyphs.pendingStep} ${reason}`;
      throw error;
    } finally {
      clearTimeout(timer);
      this.actions.requestRender?.();
    }
    try {
      await this.actions.afterInteractionWrite?.(target);
    } catch (error) {
      this.message = `Accepted, but activity update failed: ${errorMessage(error)}`;
    }
    return value;
  }

  private runConfiguredCommand(command: DashboardCommand): void {
    const targetId = command.targetSessionId;
    const target = targetId ? this.controller.snapshot().sessions.find((session) => session.id === targetId) : undefined;
    const prefix = targetId ? `shortcut:${targetId}:` : "";
    const index = prefix && command.id.startsWith(prefix) ? Number(command.id.slice(prefix.length).split(":", 1)[0]) : -1;
    const shortcut = this.actions.dashboardShortcuts?.[index];
    if (!target || !shortcut) {
      this.message = "shortcut target is no longer available";
      return;
    }
    if (target.kind === "subagent") {
      this.message = "subagent rows cannot receive input";
      return;
    }
    if (target.status === "stopped" || target.status === "error") {
      this.message = "session is not live; press r to restart";
      return;
    }
    if (!this.actions.runDashboardShortcut) {
      this.message = "shortcut unavailable";
      return;
    }
    this.runAction(
      () => {
        const identity = this.actions.interactionTarget?.(target);
        if (!identity) throw new Error("shortcut target is no longer available");
        return this.writeInteraction(identity, shortcut.label ?? shortcut.send, () => this.actions.runDashboardShortcut!(target.id, shortcut));
      },
      "running shortcut...",
      () => { this.flashMessage(`${shortcut.label ?? "shortcut sent"} ${glyphs.right} ${target.title}`); },
    );
  }

  private toggleBacklogFilter(): void {
    const parsed = parseDashboardFilter(this.controller.snapshot().filter);
    const lifecycle = new Set(parsed.lifecycle);
    if (lifecycle.has("backlog")) lifecycle.delete("backlog");
    else lifecycle.add("backlog");
    this.applyFilter(serializeDashboardFilter({ ...parsed, lifecycle }));
  }

  private executeFilterCommand(commandId: string): void {
    if (commandId === "filter:open") {
      this.startFilter();
      return;
    }
    let filter: string | undefined;
    if (commandId === "filter:clear") filter = undefined;
    else if (commandId.startsWith("filter:lifecycle:")) filter = `lifecycle:${commandId.slice("filter:lifecycle:".length)}`;
    else if (commandId.startsWith("filter:status:")) filter = serializeDashboardFilter({ lifecycle: allDashboardLifecycles(), status: commandId.slice("filter:status:".length) as SessionStatus });
    else if (commandId === "filter:later") filter = serializeDashboardFilter({ lifecycle: allDashboardLifecycles(), later: true });
    else if (commandId.startsWith("filter:group:")) filter = serializeDashboardFilter({ lifecycle: allDashboardLifecycles(), group: decodeURIComponent(commandId.slice("filter:group:".length)) });
    else {
      this.message = "filter command is not implemented";
      return;
    }
    this.applyFilter(filter);
  }

  revealSession(targetId: string | undefined): boolean {
    this.releaseCueSelected = false;
    if (!targetId) {
      this.message = "session is no longer available";
      return false;
    }
    const snapshot = this.controller.snapshot();
    const target = snapshot.sessions.find((session) => session.id === targetId);
    if (!target) {
      this.message = "session is no longer available";
      return false;
    }
    if (!this.controller.selectSession(targetId)) {
      if (!this.clearFilterToShow(target)) {
        this.message = "session is no longer available";
        return false;
      }
    }
    const unfiltered = buildDashboardProjection({ sessions: this.controller.snapshot().sessions, grouping: this.grouping });
    const current = unfiltered.allTree.get(targetId);
    const ownerId = current ? (unfiltered.allTree.trace(current).owner ?? unfiltered.allTree.trace(current).terminal).id : targetId;
    const revealsDescendant = targetId !== ownerId;
    if (this.grouping === "stage") {
      const expandedParentIds = revealsDescendant ? new Set([ownerId]) : undefined;
      const projection = buildDashboardProjection({ sessions: this.controller.snapshot().sessions, grouping: "stage", expandedBoardParentIds: expandedParentIds, selectedId: targetId });
      if (projection.visible.some((session) => session.id === targetId)) {
        if (revealsDescendant) this.expandedBoardParentIds.add(ownerId);
      } else this.grouping = "project";
    }
    if (this.grouping === "project" && revealsDescendant) this.expandedProjectParentIds.add(ownerId);
    this.revealedSessionId = targetId;
    this.selectedHeader = undefined;
    this.listScrollTop = 0;
    this.viewStateRevision += 1;
    return true;
  }

  /** The fork's row says it is compacting. Its end selects it only for a user who has done nothing since. */
  private followFork(sourceId: string, { id, title, finished }: StartedFork): void {
    const input = this.lastInputAt;
    this.flashMessage(`Compacting${glyphs.ellipsis} ${glyphs.right} ${title}`, RECEIPT_TTL_MS);
    void finished.then(({ note, error }) => {
      if (note) this.lateNotices.push({ text: `${title} ${glyphs.pendingStep} ${plainTerminalText(note)}` });
      else if (error) this.lateNotices.push({ text: `${title} ${glyphs.pendingStep} ${error}`, brief: true });
      // Keys typed in a pin or the follow pane never reach this view, and a new selection would retarget that pane.
      else if (this.lastInputAt === input && !this.dialog && this.selectedSessionTarget === sourceId && this.pinState().dashboardFocus !== "unfocused") this.revealSession(id);
      else this.lateNotices.push({ text: `Forked and compacted ${glyphs.right} ${title}`, brief: true });
      this.actions.requestRender?.();
    });
  }

  private startReply(): void {
    this.reconcileCardPanel();
    const selected = this.controller.selected();
    const target = selected && this.actions.interactionTarget?.(selected);
    if (!selected || !target || !sameInteractionTarget(target, this.interaction.target) || !this.interaction.state?.messageDelivery) {
      this.message = "Reload Pi in this session to enable message delivery; Open in Pi";
      return;
    }
    let draft = this.replyDrafts.find((held) => sameInteractionTarget(held.target, target));
    if (!draft) {
      draft = { target, input: createTextInput(), delivery: this.interaction.state.messageDelivery === "busy" ? "steer" : "send", deliveryFocus: false, match: 0 };
      this.replyDrafts.push(draft);
    } else {
      draft.delivery = this.interaction.state.messageDelivery === "idle" ? "send" : draft.delivery === "send" ? "steer" : draft.delivery;
      draft.deliveryFocus = false;
      draft.recall = draft.reading = undefined;
    }
    this.followRequest(draft, selected);
    this.closeConversation();
    this.message = undefined;
    this.clearFlash();
    this.setCardPanel(target, { body: [], keyLine: "", offset: 0 }, data => this.handleReplyInput(draft!, data));
    this.replyEditor = draft;
    this.updateReplyPanel();
  }

  /** Starts an untouched draft with the shown request's suggested reply; text the user typed or edited stays. Says whether a suggestion came, went or now answers another request. */
  private followRequest(draft: ReplyDraft, session: RuntimeSession): boolean {
    // Without the live state the workflow chips are unknown, and nothing can be sent.
    if (draft.submitting || !this.interaction.state) return false;
    // After a failed turn the reply is about the failure, not the older request.
    const attention = failedTurn(session) ? undefined : visibleAttention(session);
    // With workflow chips the next step is the reply; the suggested one stays visible above the editor.
    const chips = Boolean(workflowSkillSteps(session.workflow, this.replySkills(draft)));
    const request = JSON.stringify([attention?.requestId, attention?.text, attention?.reply]);
    // Steps that load later clear an untouched suggestion; steps that go never bring one back.
    if (draft.request === request && !(chips && !draft.edited && draft.input.value)) return false;
    draft.request = request;
    if (draft.edited && draft.input.value) return false;
    const before = draft.input.value;
    draft.input = createTextInput(chips ? "" : stripAnsi(attention?.reply ?? ""));
    draft.edited = false;
    return Boolean(before || draft.input.value);
  }

  private putInReply(target: InteractionTarget, text: string): string | undefined {
    if (!sameInteractionTarget(target, this.interaction.target) || this.controller.selected()?.id !== target.managedId || !this.interaction.state?.messageDelivery) return "Reply is not available now; your text stays here";
    // Its receipt clears the box, and would take this text along.
    if (this.replyDrafts.some((draft) => draft.submitting && sameInteractionTarget(draft.target, target))) return "A reply is being sent; your text stays here";
    this.startReply();
    if (!this.replyEditor) return "Reply is not available now; your text stays here";
    const kept = this.replyEditor.edited ? this.replyEditor.input.value : "";
    this.replyEditor.input = createTextInput([text, kept].filter((part) => part.trim()).join("\n"));
    this.replyEditor.edited = true;
    this.updateReplyPanel();
    return undefined;
  }

  /** The reply target's loaded skills, from its live interaction state. */
  private replySkills(draft: ReplyDraft): SessionSkill[] {
    return sameInteractionTarget(this.interaction.target, draft.target) ? this.interaction.state?.skills ?? [] : [];
  }

  /** `/` completion rows while typing a skill name; never while delivery has focus. */
  private replyMatches(draft: ReplyDraft): SessionSkill[] {
    // Closed over a recalled `/command`, so the arrows go on through the messages.
    return draft.deliveryFocus || draft.recall ? [] : skillMatches(draft.input.value, this.replySkills(draft));
  }

  /** Workflow-step chips for an empty input, with the step Enter sends picked. */
  private replyChips(draft: ReplyDraft): { ids: string[]; pick: number } | undefined {
    if (draft.deliveryFocus || shownInput(draft).value) return undefined;
    const session = this.controller.snapshot().sessions.find(row => row.id === draft.target.managedId);
    const chips = workflowSkillSteps(session?.workflow, this.replySkills(draft));
    return chips && { ids: chips.ids, pick: Math.max(0, Math.min(draft.pick ?? chips.pick, chips.ids.length - 1)) };
  }

  private updateReplyPanel(): void {
    const draft = this.replyEditor;
    if (!draft || !this.cardPanel) return;
    const title = stripAnsi(this.controller.snapshot().sessions.find(row => row.id === draft.target.managedId)!.title);
    const label = draft.delivery === "send" ? "Send" : draft.delivery === "steer" ? "Steer now" : "Queue for later";
    const narrow = this.lastWidth < 60;
    const matches = this.replyMatches(draft);
    const match = Math.min(draft.match, Math.max(0, matches.length - 1));
    const chips = this.replyChips(draft);
    const from = windowStart(matches.length, match, REPLY_SKILL_ROWS);
    const skillLines = matches.length
      ? matches.slice(from, from + REPLY_SKILL_ROWS).map((skill, index) => replySkillRow(skill, from + index === match, this.theme))
      : chips ? [replyChipRow(chips.ids, chips.pick, this.lastWidth, this.theme)] : [];
    this.cardPanel.panel.body = [
      ["REPLY", ...(!narrow ? [title] : []), label, ...(matches.length > REPLY_SKILL_ROWS ? [`${match + 1}/${matches.length}`] : [])].join(` ${glyphs.pendingStep} `),
      shownInput(draft),
      ...skillLines,
      ...(draft.delivery === "send" || narrow ? [] : [
        `${draft.deliveryFocus ? glyphs.selected : " "} Tab Delivery: ${glyphs.left} ${label} ${glyphs.right}`,
        draft.delivery === "steer" ? "Use before the next model call, after current tools" : "Use after the current run",
      ]),
    ];
    // Completion and chip rows stay one line each, so the list never reflows as the selection moves.
    this.cardPanel.panel.clipRows = skillLines.map((_, index) => index + 2);
    // Hints follow the same precedence as handleReplyInput: completion, then chips, then delivery.
    const verb = draft.delivery === "send" ? "Send" : draft.delivery === "steer" ? "Steer" : "Queue";
    this.cardPanel.panel.keyLine = matches.length
      ? [`${glyphs.up}${glyphs.down} Choose`, "Tab Complete", "Esc Keep draft"].join(` ${glyphs.pendingStep} `)
      : chips
        ? [`Enter ${verb} /${chips.ids[chips.pick]}`, `${glyphs.left}/${glyphs.right} Step`, "Esc Keep draft", ...(draft.delivery === "send" ? [] : ["Tab Delivery"])].join(narrow ? "\n" : ` ${glyphs.pendingStep} `)
      : narrow && draft.delivery !== "send" ? [
        `Tab Delivery${draft.deliveryFocus ? ` ${glyphs.selected}` : ""}`,
        `${glyphs.left}/${glyphs.right} Steer/Queue`,
        `Enter ${label}`,
        "Ctrl+J New line",
        "Esc Keep draft",
      ].join("\n")
        : `Enter ${draft.delivery === "send" ? "Send" : draft.delivery === "steer" ? "Steer" : "Queue"} ${glyphs.pendingStep} Ctrl+J New line ${glyphs.pendingStep} Esc Keep draft ${glyphs.pendingStep} Ctrl+U Clear${draft.delivery === "send" ? "" : ` ${glyphs.pendingStep} Tab Delivery ${glyphs.pendingStep} ${glyphs.left}/${glyphs.right} Steer/Queue`}`;
  }

  private handleReplyInput(draft: ReplyDraft, data: string): void {
    if (matchesKey(data, Key.escape)) { this.clearCardPanel(); this.resetDetails(); this.message = undefined; return; }
    if (draft.submitting || this.deliveryResults.get(draft.target.managedId)?.state === "submitting") return;
    // Ctrl+J reaches the terminal as a line feed, which also reads as Enter.
    const enter = isEnterKey(data) && !matchesKey(data, Key.ctrl("j"));
    const up = matchesKey(data, Key.up);
    if (!up) draft.reading = undefined;
    const matches = this.replyMatches(draft);
    const chips = this.replyChips(draft);
    if (matches.length && (matchesKey(data, Key.up) || matchesKey(data, Key.down))) {
      draft.match = (Math.min(draft.match, matches.length - 1) + (matchesKey(data, Key.up) ? matches.length - 1 : 1)) % matches.length;
    } else if (matches.length && (matchesKey(data, Key.tab) || enter)) {
      draft.input = createTextInput(`/${matches[Math.min(draft.match, matches.length - 1)]!.name} `);
      draft.edited = true;
      draft.match = 0;
    } else if (chips && (matchesKey(data, Key.left) || matchesKey(data, Key.right))) {
      draft.pick = Math.max(0, Math.min(chips.ids.length - 1, chips.pick + (matchesKey(data, Key.left) ? -1 : 1)));
    } else if (chips && enter) { this.submitReply(draft, `/${chips.ids[chips.pick]}`); return; }
    else if (matchesKey(data, Key.ctrl("u"))) { draft.input = createTextInput(); draft.edited = true; draft.recall = undefined; }
    else if (enter) { this.submitReply(draft); return; }
    else if (matchesKey(data, Key.tab)) draft.deliveryFocus = draft.delivery !== "send" && !draft.deliveryFocus;
    else if (draft.deliveryFocus) {
      if (matchesKey(data, Key.left) || matchesKey(data, Key.right)) draft.delivery = draft.delivery === "steer" ? "followUp" : "steer";
    } else if (up || matchesKey(data, Key.down)) this.recallReply(draft, up);
    else {
      const before = shownInput(draft);
      const input = editMultilineInput(data, before, this.replyWidth()) ?? before;
      if (draft.recall && input.value === before.value) draft.recall.input = input;
      else draft.input = input;
      if (input.value !== before.value) { draft.match = 0; draft.edited = true; draft.recall = undefined; }
    }
    this.message = undefined;
    this.updateReplyPanel();
  }

  /**
   * Up at the start of the reply goes back through this session's messages, Down forward and then to the draft.
   * Elsewhere they move by the rows on screen, and from the first or last row to its end.
   */
  private recallReply(draft: ReplyDraft, up: boolean): void {
    const { recall } = draft;
    const input = shownInput(draft);
    const atEdge = input.cursor === 0 || (recall && input.cursor === charLength(input.value));
    if (!atEdge || (!up && !recall)) {
      const moved = moveCursorRows(input, up ? -1 : 1, this.replyWidth());
      if (recall) recall.input = moved; else draft.input = moved;
    } else if (up) void this.recallOlder(draft);
    else if (recall!.at) this.showRecall(draft, recall!.history, recall!.at - 1, false);
    else draft.recall = undefined;
  }

  private replyWidth(): number { return this.panelViewport.inputWidth ?? this.lastWidth; }

  private showRecall(draft: ReplyDraft, history: PromptHistory, at: number, start: boolean): void {
    draft.recall = { history, at, input: createTextInput(history.texts[at]!, start ? 0 : undefined) };
  }

  private async recallOlder(draft: ReplyDraft): Promise<void> {
    const read = this.actions.loadConversation;
    if (!read) return;
    if (draft.reading) { draft.reading.steps += 1; return; }
    const want = draft.reading = { steps: 1 };
    const { target, recall } = draft;
    const from = recall?.at ?? -1;
    const shown = shownInput(draft);
    // A new request can replace an untouched suggestion while the read is out.
    const wanted = () => draft.reading === want && this.replyEditor === draft && shownInput(draft) === shown && sameInteractionTarget(target, this.interaction.target);
    const page = async (cursor?: { before: string; branchId: string }) => {
      const result = await read(target, cursor);
      if ("unchanged" in result) throw new Error("Expected a conversation page");
      return result;
    };
    try {
      const history = recall?.history ?? promptHistory(await page());
      await readBack(history, () => wanted() ? from + want.steps + 1 : 0, page);
      const at = Math.min(from + want.steps, history.texts.length - 1);
      if (wanted() && at > from) this.showRecall(draft, history, at, true);
    } catch (error) {
      // The session moved to another branch. Any other failed read leaves the reply as it is.
      if (BRANCH_GONE.test(errorMessage(error)) && wanted()) draft.recall = undefined;
    } finally {
      if (draft.reading === want) draft.reading = undefined;
    }
    // The session can be gone by now, and its reply with it.
    this.reconcileCardPanel();
    if (this.replyEditor === draft) { this.updateReplyPanel(); this.actions.requestRender?.(); }
  }

  /** `>`: send the next workflow step's skill through the same guarded write and receipt as Reply. */
  private sendNextSkill(): void {
    const selected = this.controller.selected();
    const skill = selected && nextSkill(selected.workflow, this.interaction.state?.skills ?? []);
    if (!skill) {
      this.flashMessage((selected && this.dashboardCommands().find(candidate => candidate.id === `action:${selected.id}:next-skill`)?.disabledReason) ?? "next workflow step unavailable", REFUSAL_TTL_MS, true);
      return;
    }
    this.writeBound(this.dashboardCommands().find(candidate => candidate.id === `action:${selected!.id}:next-skill`), `Sent /${skill}`, target => this.actions.sendMessage!(target, `/skill:${skill}`, "send"));
  }

  /**
   * A one-shot card write to a fresh catalog command's session, behind its guard and the shared exact-target receipt.
   * `writeInteraction` then refuses the write if that session's bridge identity changed.
   */
  private writeBound(command: DashboardCommand | undefined, what: string, write: (target: InteractionTarget) => unknown, awaits?: "compact" | "reload"): void {
    const session = command?.targetSessionId ? this.controller.snapshot().sessions.find(row => row.id === command.targetSessionId) : undefined;
    const target = session && this.actions.interactionTarget?.(session);
    if (!target || !command?.enabled) { this.flashMessage(command?.disabledReason ?? "session is no longer available", REFUSAL_TTL_MS, true); return; }
    void this.writeInteraction(target, what, () => write(target), awaits)
      .catch(() => this.reconcileCardPanel())
      .finally(() => this.actions.requestRender?.());
  }

  private submitReply(draft: ReplyDraft, typed = shownInput(draft).value): void {
    const session = this.controller.selected();
    const recalled = Boolean(draft.recall);
    // A recalled message is no suggestion: only the draft behind it follows the request.
    if (session?.id === draft.target.managedId && this.followRequest(draft, session) && !recalled) {
      this.message = "Request changed; check your reply";
      this.updateReplyPanel();
      return;
    }
    if (!typed.trim()) { this.message = "message is required"; return; }
    const text = toSkillCommand(typed, this.replySkills(draft));
    const command = this.dashboardCommands().find(command => command.id === `action:${draft.target.managedId}:send`);
    const busyRace = draft.delivery === "send" && this.interaction.state?.messageDelivery === "busy";
    const label = draft.delivery === "send" ? "Sent" : draft.delivery === "steer" ? "Steer requested" : "Queued";
    draft.submitting = true;
    void this.writeInteraction(draft.target, label, () => {
      if (!command?.enabled) throw new Error(command?.disabledReason ?? "reply target is no longer available");
      // Sending it makes it the user's: a refused reply stays.
      if (!recalled) draft.edited = true;
      if (busyRace) throw new Error("Pi started working; choose Steer now or Queue for later");
      return this.actions.sendMessage!(draft.target, text, draft.delivery);
    }, piCommand(text)).then(() => {
      // A recalled message was never the draft: that stays for the next reply.
      if (recalled) draft.recall = undefined;
      else { draft.input = createTextInput(); draft.edited = false; }
      draft.pick = undefined;
      draft.delivery = "send";
      draft.deliveryFocus = false;
      if (this.replyEditor === draft) this.dropCardPanel();
    }).catch(error => {
      if (/Pi started working/.test(errorMessage(error))) { draft.delivery = "steer"; draft.deliveryFocus = false; }
      this.reconcileCardPanel();
      this.updateReplyPanel();
    }).finally(() => {
      draft.submitting = false;
      this.actions.requestRender?.();
    });
  }

  private pinSidePane(sessionId: string) {
    this.resetNotice();
    const session = this.controller.snapshot().sessions.find((item) => item.id === sessionId);
    const pin = this.actions.pinSidePane;
    if (!session || !pin) {
      this.message = session ? "pin transport unavailable" : "session is no longer available";
      return;
    }
    this.runPaneAction(() => pin(sessionId), (result: SidePaneResult) => {
      if (result.kind === "capacity") this.flashMessage(result.capacity ? `pin capacity ${result.capacity}; close a pin or widen` : "pinning needs 100 columns; use Enter instead");
      else this.flashMessage(result.kind === "focused" ? `focused ${glyphs.pendingStep} ${session.title}` : `pinned ${glyphs.pendingStep} ${session.title}`);
    });
  }

  private assignSidePaneSlot(sessionId: string, slot: 1 | 2 | 3 | 4) {
    this.resetNotice();
    const session = this.controller.snapshot().sessions.find((item) => item.id === sessionId);
    const assign = this.actions.assignSidePaneSlot;
    if (!session || !assign) {
      this.message = session ? "slot assignment unavailable" : "session is no longer available";
      return;
    }
    this.runPaneAction(() => assign(sessionId, slot), (result: SidePaneResult) => {
      if (result.kind === "occupied") {
        const occupant = this.controller.snapshot().sessions.find((item) => item.tmuxSession === result.session)?.title ?? result.session;
        this.flashMessage(`Slot ${slot} contains ${occupant}; close it first`);
      } else if (result.kind === "capacity") {
        this.flashMessage(result.capacity ? `pin capacity ${result.capacity}; close a pin or widen` : "pinning needs 100 columns; use Enter instead");
      } else this.flashMessage(result.kind === "focused" ? `focused slot ${slot} ${glyphs.pendingStep} ${session.title}` : `slot ${slot} ${glyphs.pendingStep} ${session.title}`);
    });
  }

  private followView(): boolean {
    return this.pinState().following === true;
  }

  /** Usage needs more room than the pinned sidebar; the side-pane lifecycle zooms only while it is open. */
  private syncFullWindow(): void {
    const wanted = this.dialog?.kind === "usage";
    if (wanted === this.fullWindowWanted) return;
    this.fullWindowWanted = wanted;
    void Promise.resolve(this.actions.fullWindow?.(wanted)).catch((error) => { this.message = errorMessage(error); this.actions.requestRender?.(); });
  }

  /**
   * Once the exact live selection has been stable for FOLLOW_SETTLE_MS, retargets the follow pane,
   * or reopens follow view when it is wanted but its pane closed (archive, stop, delete, or startup).
   */
  private scheduleFollowRetarget(): void {
    const selected = this.controller.selected();
    const live = selected && this.selectedSessionTarget === selected.id && selected.status !== "stopped" && selected.status !== "error" ? selected : undefined;
    if (live?.id !== this.followRefused) this.followRefused = undefined;
    const pins = this.pinState();
    const retarget = this.actions.retargetFollow;
    const follow = this.actions.followSidePane;
    const target = !live ? undefined
      : this.followView() ? (retarget && !pins.hidden ? `retarget:${live.id}` : undefined)
      : this.followWanted && follow && !this.followRefused && !this.busy && !this.conversationOpen
        && !pins.slots.some(Boolean) && pins.capacity > 0 ? `follow:${live.id}` : undefined;
    if (target === this.followTarget) return;
    this.cancelFollowSchedule();
    this.followTarget = target;
    if (!target || !live) return;
    const sessionId = live.id;
    this.followTimer = setTimeout(() => {
      this.followTimer = undefined;
      if (target.startsWith("retarget:")) {
        void Promise.resolve(retarget!(sessionId)).catch((error) => { this.message = errorMessage(error); this.actions.requestRender?.(); });
        return;
      }
      void Promise.resolve(follow!(sessionId)).then(
        (result) => { if (result.kind === "refused") this.followRefused = sessionId; },
        (error) => { this.followRefused = sessionId; this.message = errorMessage(error); },
      ).finally(() => this.actions.requestRender?.());
    }, FOLLOW_SETTLE_MS);
  }

  private cancelFollowSchedule(): void {
    if (this.followTimer) clearTimeout(this.followTimer);
    this.followTimer = undefined;
    this.followTarget = undefined;
  }

  private toggleFollowDefault() {
    const preference = this.actions.followPreference;
    if (!preference) {
      this.message = "follow default setting unavailable";
      return;
    }
    const next = !preference.followDefault();
    this.runAction(
      () => preference.setFollowDefault(next),
      "saving follow default...",
      () => {
        this.followWanted = next;
        this.flashMessage(`follow view by default ${glyphs.pendingStep} ${next ? "On" : "Off"}`);
      },
    );
  }

  private toggleFollow(sessionId: string | undefined) {
    this.resetNotice();
    const following = this.followView();
    const follow = this.actions.followSidePane;
    const unfollow = this.actions.unfollowSidePane;
    if (!follow || !unfollow || (!following && !sessionId)) {
      this.message = "follow view unavailable";
      return;
    }
    if (!following) this.closeConversation();
    this.followWanted = !following;
    this.cancelFollowSchedule();
    this.runPaneAction<FollowSidePaneResult | CloseSidePaneResult>(() => following ? unfollow() : follow(sessionId!), (result) => {
      if (result.kind === "refused") this.flashMessage(result.reason);
      else if (result.kind === "unavailable") this.flashMessage("follow view is already closed");
    });
  }

  private focusFollow(sessionId: string) {
    this.resetNotice();
    const focus = this.actions.focusFollow;
    if (!focus) {
      this.message = "follow focus unavailable";
      return;
    }
    // A hidden follow pane cannot take the keyboard; open the session full screen instead.
    this.runPaneAction(() => focus(sessionId), (result) => {
      const session = this.controller.snapshot().sessions.find((item) => item.id === sessionId);
      if (result.kind === "focused") this.startReturnTrip(sessionId);
      else if (session) this.acknowledgeAndAttach(sessionId, questionRequestId(session));
    });
  }

  private focusSidePaneSlot(slot: 1 | 2 | 3 | 4) {
    this.resetNotice();
    const focus = this.actions.focusSidePaneSlot;
    if (!focus) {
      this.message = "slot focus unavailable";
      return;
    }
    this.runPaneAction(() => focus(slot), (result) => { if (result.kind === "unavailable") this.flashMessage(`slot ${slot} is empty`); });
  }

  private closeSidePane(sessionId: string) {
    this.resetNotice();
    const close = this.actions.closeSidePane;
    const title = this.controller.snapshot().sessions.find((item) => item.id === sessionId)?.title ?? sessionId;
    if (!close) {
      this.message = "close pin transport unavailable";
      return;
    }
    this.runPaneAction(() => close(sessionId), (result: CloseSidePaneResult) => this.flashMessage(result.kind === "closed" ? `pin closed ${glyphs.pendingStep} ${title}` : `${title} is not pinned`));
  }

  private resizeSidePane(delta: -1 | 1) {
    const resize = this.actions.resizeSidePane;
    if (!resize) {
      this.message = "resize transport unavailable";
      return;
    }
    this.runPaneAction(() => resize(delta), (result: ResizeSidePaneResult) => this.flashMessage(result.kind === "resized" ? `pin split ${glyphs.pendingStep} ${result.splitPercent}%` : "pin layout cannot be resized"));
  }

  private focusSidePaneDirection(direction: "left" | "right") {
    const focus = this.actions.focusSidePaneDirection;
    if (!focus) return;
    this.runAction(() => focus(direction), "moving between pins...", () => {});
  }

  private returnToCockpit() {
    const returnToCockpit = this.actions.returnToCockpit;
    if (!returnToCockpit) return;
    this.runPaneAction(() => returnToCockpit(), (result) => {
      if (result.kind === "focused") this.completeAttentionReturn();
    });
  }

  completeFullScreenReturn(_key: "ctrl-q"): void {
    this.completeAttentionReturn();
  }

  private completeAttentionReturn(): void {
    const next = completeReturnTrip(this.cockpitOnboarding);
    if (next === this.cockpitOnboarding) return;
    this.cockpitOnboarding = next;
    this.saveViewState();
    this.flashMessage("first open and return complete");
  }

  private handleFleetMouse(event: MouseEvent) {
    if (this.pendingRestart) {
      this.lastMouseClick = undefined;
      if (event.kind === "press") this.clearPendingRestart();
      return;
    }
    if (event.kind === "wheel") {
      this.lastMouseClick = undefined;
      this.wheel(event);
      return;
    }
    const hits = this.hits;
    if (!hits) {
      this.lastMouseClick = undefined;
      return;
    }
    const row = event.y - 1;
    const press = event.kind === "press";
    const footerItem = press && row === hits.footerRow ? hits.footerItems.find((item) => spans(item, event.x)) : undefined;
    if (footerItem) {
      // A footer tap is the same input as its key, so every availability guard still applies.
      this.lastMouseClick = undefined;
      this.dispatchInput(footerItem.key === "Enter" ? "\r" : footerItem.key === "Esc" ? "\u001b" : footerItem.key);
      return;
    }
    const announcementTarget = press ? hits.announcementRowTargets[row] : undefined;
    if (announcementTarget) {
      this.lastMouseClick = undefined;
      this.executeDashboardCommand(announcementTarget);
      return;
    }
    if (press && hits.usageHit?.row === row && spans(hits.usageHit, event.x)) {
      this.executeDashboardCommand("view:usage");
      if (this.dialog?.kind === "usage") this.usageState.tab = "limits";
      return;
    }
    // Opens the address dialog; stopping stays a deliberate palette choice.
    if (press && hits.webHit?.row === row && spans(hits.webHit, event.x)) {
      this.openPhoneInbox();
      return;
    }
    const tierChip = press && row === hits.tierChipRow ? hits.tierChips.find((chip) => spans(chip, event.x)) : undefined;
    if (tierChip) {
      this.lastMouseClick = undefined;
      this.jumpToCockpitTier(tierChip.tier);
      return;
    }
    const cardHit = hits.cardCommandHits.find(hit => hit.row === row && spans(hit, event.x));
    if (cardHit) {
      this.lastMouseClick = undefined;
      this.executeDashboardCommand(cardHit.commandId);
      return;
    }
    const workspaceTarget = hits.workspaceStartX !== undefined && event.x >= hits.workspaceStartX && event.x < this.lastWidth
      ? hits.workspaceRowTargets[row]
      : undefined;
    if (workspaceTarget) {
      this.lastMouseClick = undefined;
      this.executeDashboardCommand(workspaceTarget);
      return;
    }
    const inList = spans({ x: hits.listStartX, width: hits.listWidth }, event.x);
    // A click on the side pane's card acts on the selected session, like a click on its docked card.
    const cell = hits.cells.find((cell) => cell.row === row && spans(cell, event.x));
    const target = cell?.target ?? (inList ? hits.rowTargets[row] : hits.pane && event.x >= hits.pane.x ? hits.pane.targets[row] : undefined);
    if (!target) {
      this.lastMouseClick = undefined;
      return;
    }
    if ((target.kind === "session" || target.kind === "session-continuation") && target.id !== this.revealedSessionId) {
      this.revealedSessionId = undefined;
    }
    if (!this.selectListTarget(target)) {
      this.lastMouseClick = undefined;
      return;
    }
    if (target.kind === "ended-fold") {
      this.lastMouseClick = undefined;
      this.toggleHeader(target);
      return;
    }
    const targetKey = listTargetKey(target);
    const now = this.actions.now?.() ?? Date.now();
    const doubleClick = this.isDoubleClick(targetKey, now);
    this.lastMouseClick = doubleClick ? undefined : { target: targetKey, at: now };
    if (doubleClick) {
      if (target.kind === "release-cue") this.dismissReleaseCue();
      else if (isListHeader(target)) this.toggleHeader(target);
      else this.runKey("\r");
    }
  }

  /** Over a board lane the wheel moves inside that lane and stops at its ends; elsewhere it moves the selection. */
  private wheel(event: Extract<MouseEvent, { kind: "wheel" }>): void {
    const { x, y } = event;
    const lane = x === undefined || y === undefined ? undefined : this.hits?.lanes.find((area) => y > area.top && y <= area.bottom && spans(area, x));
    if (!lane) { this.moveSelection(event.delta); return; }
    const targets = this.visibleListTargets().filter((target) => "id" in target && lane.ids.includes(target.id));
    const index = targets.findIndex((target) => this.isSelected(target));
    const under = this.hits!.cells.find((cell) => cell.row === y! - 1 && spans(cell, x!))?.target ?? this.hits!.rowTargets[y! - 1];
    const next = index >= 0 ? targets[index + event.delta] : under ?? targets[0];
    if (next?.kind === "ended-fold") this.selectListTarget(next);
    else if (next && "id" in next) this.selectSessionRow(next.id);
  }

  private selectSessionRow(id: string): void {
    if (id !== this.revealedSessionId) this.revealedSessionId = undefined;
    this.selectListTarget({ kind: "session", id });
  }

  /** The first card of the previous or next lane that has cards; the ends stop, as on the web. */
  private moveLane(delta: number): void {
    const lanes = this.dashboardProjection(this.controller.snapshot()).boardProjection.lanes;
    const selectedId = this.controller.snapshot().selectedId;
    const first = lanes[lanes.findIndex((lane) => lane.rows.some((row) => row.id === selectedId)) + delta]?.rows[0];
    if (first) this.selectSessionRow(first.id);
  }

  private jumpToCockpitTier(tier: CockpitTier): void {
    if (this.grouping !== "project" || this.fleetGrouping !== "status") return;
    const projection = this.dashboardProjection(this.controller.snapshot());
    const ownerId = projection.cockpitNavigation.find((entry) => entry.tier === tier)?.firstOwnerId;
    if (!ownerId) return;
    this.revealedSessionId = undefined;
    this.releaseCueSelected = false;
    this.selectedHeader = undefined;
    const sections = this.controller.snapshot().filter?.trim() ? this.filterDisclosure.sections : this.collapsedSections;
    if (!alwaysExpanded(tier) && sections.delete(tier)) {
      this.viewStateRevision += 1;
      this.saveViewState();
    }
    this.selectListTarget({ kind: "session", id: ownerId });
    this.listScrollTop = 0;
  }

  /**
   * Opens the dialog at once in a loading state, then reads the phone address fresh. The result applies only while
   * that exact loading dialog is open, so Esc or any dialog that took over discards it: nothing is copied or replaced.
   */
  private openPhoneInbox() {
    const web = this.actions.webInbox;
    if (!web) { this.message = "web app unavailable"; return; }
    const loading: PhoneInboxDialog = { kind: "phoneInbox", loading: true };
    this.openDialog(() => loading);
    const settle = (apply: () => void) => {
      if (this.dialog !== loading) return;
      apply();
      this.actions.requestRender?.();
    };
    web.address().then((found) => settle(() => {
      if (!found) { this.dialog = undefined; this.flashMessage("web app off"); return; }
      this.actions.copy?.(found.address);
      this.dialog = { kind: "phoneInbox", ...found };
    }), (error: unknown) => settle(() => { this.dialog = undefined; this.message = errorMessage(error); }));
  }

  /** The palette drops a start or stop entry whose state changed before Enter, so neither reverses what the user saw. */
  private startWebInbox() {
    const web = this.actions.webInbox;
    if (!web) { this.message = "web app unavailable"; return; }
    this.runAction(() => web.start(), "starting web app...", (status) => this.flashMessage(`web app on 127.0.0.1:${(status as { port: number }).port}`));
  }

  private stopWebInbox() {
    const web = this.actions.webInbox;
    if (!web) { this.message = "web app unavailable"; return; }
    this.runAction(() => web.stop(), "stopping web app...", (stopped) => this.flashMessage(stopped ? "web app off" : "web app already off"));
  }

  private toggleWebAutostart() {
    const web = this.actions.webInbox;
    if (!web) { this.message = "web app unavailable"; return; }
    const next = !web.autostart();
    this.runAction(
      () => web.setAutostart(next),
      "saving web app autostart...",
      () => this.flashMessage(`start web app with dashboard ${glyphs.pendingStep} ${next ? "On" : "Off"}`),
    );
  }

  private toggleAttentionBell() {
    const setAttentionBell = this.actions.attentionDelivery?.setAttentionBell;
    if (!setAttentionBell) {
      this.message = "attention bell setting unavailable";
      return;
    }
    const next = !(this.actions.attentionDelivery?.attentionBellEnabled?.() ?? false);
    this.runAction(
      () => setAttentionBell(next),
      "saving attention bell...",
      () => this.flashMessage(`attention bell ${glyphs.pendingStep} ${next ? "On" : "Off"}`),
    );
  }

  private startThemeDialog() {
    this.clearPendingRestart();
    this.clearFlash();
    const result = this.actions.themeSettings?.();
    if (!result) {
      this.message = "theme settings unavailable";
      return;
    }
    if (isPromise(result)) {
      const request = ++this.themeLoadRequest;
      this.busy = true;
      this.themeLoading = true;
      this.message = `loading themes... ${glyphs.pendingStep} Esc Cancel`;
      void result.then((input) => {
        if (request !== this.themeLoadRequest) return;
        this.busy = false;
        this.themeLoading = false;
        this.message = undefined;
        this.dialog = createThemeDialog(input);
      }).catch((error: unknown) => {
        if (request !== this.themeLoadRequest) return;
        this.busy = false;
        this.themeLoading = false;
        this.message = errorMessage(error);
      });
      return;
    }
    this.dialog = createThemeDialog(result);
  }

  private startPicker(mode: "skills" | "mcp") {
    this.clearPendingRestart();
    this.clearFlash();
    const selected = this.controller.selected();
    const target = this.actions.pickerTarget?.() ?? (selected
      ? { sessionId: selected.id, projectCwd: projectStateCwd(selected) }
      : { projectCwd: process.cwd() });
    const result = mode === "skills" ? this.actions.skills?.(target) : this.actions.mcpServers?.(target);
    if (!result) {
      this.message = `${mode}: no catalog loaded`;
      return;
    }
    if (isPromise<PickerItem[]>(result)) {
      const request = ++this.pickerLoadRequest;
      this.busy = true;
      this.pickerLoading = true;
      this.message = `loading ${mode}...`;
      void result.then((items) => {
        if (request !== this.pickerLoadRequest) return;
        this.busy = false;
        this.pickerLoading = false;
        this.setPickerDialog(mode, items, target);
      }).catch((error: unknown) => {
        if (request !== this.pickerLoadRequest) return;
        this.busy = false;
        this.pickerLoading = false;
        this.message = errorMessage(error);
      });
      return;
    }
    this.setPickerDialog(mode, result, target);
  }

  private setPickerDialog(mode: "skills" | "mcp", items: PickerItem[], target: { sessionId?: string; projectCwd: string }) {
    const dialog = createPickerDialog(mode, items, this.dialogContext(), target);
    if (dialog) this.dialog = dialog;
  }

  /** Runs the catalog command bound to `data`; false when no command has that key. */
  private runKey(data: string, commands = this.dashboardCommands()): boolean {
    const command = commandForKey(commands, data);
    if (command) this.executeDashboardCommand(command.id);
    return command !== undefined;
  }

  private attachSelected() {
    this.resetNotice();
    const selected = this.controller.selected();
    if (!selected) return;
    if (selected.ended) { if (!this.conversationOpen) this.toggleConversation(); return; }
    if (restartsOnOpen(selected)) {
      if (this.actions.restart) this.runAction(() => this.actions.restart?.(selected.id), "starting session...");
      else this.message = `session ${selected.status}; press r twice to restart`;
      return;
    }
    const requestId = questionRequestId(selected);
    const focusPinned = this.actions.focusPinnedSession;
    // While following, Open means full screen; Enter already types into the follow pane.
    if (requestId && focusPinned && !this.followView()) {
      this.runPaneAction(() => focusPinned(selected.id), (result) => {
        if (result.kind === "focused") this.startReturnTrip(selected.id);
        else this.acknowledgeAndAttach(selected.id, requestId);
      });
      return;
    }
    this.acknowledgeAndAttach(selected.id, requestId);
  }

  private acknowledgeAndAttach(sessionId: string, expectedRequestId?: string) {
    const selected = this.controller.snapshot().sessions.find((session) => session.id === sessionId);
    if (!selected) {
      this.message = "session is no longer available";
      return;
    }
    if (restartsOnOpen(selected)) {
      if (this.actions.restart) this.runAction(() => this.actions.restart?.(selected.id), "starting session...");
      else this.message = `session ${selected.status}; press r twice to restart`;
      return;
    }
    const currentRequestId = questionRequestId(selected);
    const tripRequestId = expectedRequestId && currentRequestId === expectedRequestId ? expectedRequestId : undefined;
    const activeRequest = this.activeAttentionAnnouncements().find((announcement) => announcement.sessionId === selected.id);
    const currentAttentionRequestId = selected.context?.attention?.requestId;
    const attach = () => {
      const current = this.controller.snapshot().sessions.find((session) => session.id === sessionId);
      if (!current) {
        this.message = "session is no longer available";
        return;
      }
      this.afterSuccessfulHandoff(this.attachSession(current), sessionId);
    };
    if (isUnread(selected) || activeRequest) {
      try {
        const result = this.acknowledgeSession(selected.id, tripRequestId ?? currentAttentionRequestId ?? activeRequest?.requestId);
        if (isPromise(result)) {
          this.busy = true;
          this.message = "marking read...";
          void result.then(() => {
            this.busy = false;
            if (this.message === "marking read...") this.message = undefined;
            attach();
          }).catch((error: unknown) => {
            this.busy = false;
            this.message = errorMessage(error);
          });
          return;
        }
      } catch (error) {
        this.message = errorMessage(error);
        return;
      }
    }
    attach();
  }

  private startReturnTrip(sessionId: string): void {
    const next = startReturnTrip(this.cockpitOnboarding, sessionId);
    if (next === this.cockpitOnboarding) return;
    this.cockpitOnboarding = next;
    this.saveViewState();
  }

  /** Only a switch inside tmux has an observable Ctrl+Q return; an outside attach leaves coaching to its dismiss key. */
  private afterSuccessfulHandoff(result: boolean | Promise<boolean>, sessionId: string): void {
    if (!process.env.TMUX) return;
    if (isPromise<boolean>(result)) {
      void result.then((success) => {
        if (success) this.startReturnTrip(sessionId);
      });
    } else if (result) this.startReturnTrip(sessionId);
  }

  private acknowledgeSession(sessionId: string, requestId?: string, dismiss = false): unknown {
    if (this.actions.acknowledgeSession) return this.actions.acknowledgeSession(sessionId, requestId, dismiss);
    return this.controller.acknowledgeSession(sessionId, undefined, requestId, dismiss);
  }

  private attachSession(selected: ManagedSession): boolean | Promise<boolean> {
    const plan = attachPlan(selected);
    if (plan.type === "inside-tmux") {
      const switchInsideTmux = this.actions.switchInsideTmux;
      if (!switchInsideTmux) {
        this.message = plan.message;
        return false;
      }
      this.flashMessage(`switching: ${plan.command} ${glyphs.pendingStep} Ctrl+Q Return`);
      try {
        const result = switchInsideTmux(selected.tmuxSession);
        if (isPromise(result)) return result.then((switched) => switched !== false).catch((error: unknown) => {
          this.message = `switch failed: ${errorMessage(error)}`;
          return false;
        });
        return result !== false;
      } catch (error) {
        this.message = `switch failed: ${errorMessage(error)}`;
        return false;
      }
    }
    try {
      const result = this.actions.attachOutsideTmux?.(selected.tmuxSession);
      if (isPromise(result)) return result.then(() => true).catch((error: unknown) => {
        this.message = `attach failed: ${errorMessage(error)}`;
        return false;
      });
      return true;
    } catch (error) {
      this.message = `attach failed: ${errorMessage(error)}`;
      return false;
    }
  }

  private releaseCueAvailable(): boolean {
    return this.grouping === "project"
      && this.fleetGrouping === "status"
      && !this.pinMode()
      && !this.controller.snapshot().filter?.trim()
      && guidanceCue(this.cockpitOnboarding, this.dismissedReleaseCueId, this.releaseCueEnabled) !== undefined;
  }

  private dismissReleaseCue(): void {
    if (!this.releaseCueAvailable()) return;
    const coaching = coachingActive(this.cockpitOnboarding);
    if (coaching) this.cockpitOnboarding = dismissCoaching(this.cockpitOnboarding);
    else this.dismissedReleaseCueId = guidanceCue(this.cockpitOnboarding, this.dismissedReleaseCueId, this.releaseCueEnabled)!.id;
    this.releaseCueSelected = false;
    this.saveViewState();
    this.normalizeListSelection();
    this.flashMessage(coaching ? "getting started guidance dismissed" : "daily loop guidance dismissed");
  }

  private moveSelection(delta: number) {
    this.revealedSessionId = undefined;
    const targets = this.visibleListTargets();
    if (!targets.length) return;
    const index = Math.max(0, targets.findIndex((target) => this.isSelected(target)));
    const next = targets[(index + delta + targets.length) % targets.length];
    if (next) this.selectListTarget(next);
  }

  private isSelected(target: SessionListTarget): boolean {
    return target.kind === "release-cue" ? this.releaseCueSelected
      : isListHeader(target) ? sameHeader(target, this.selectedHeader)
      : !this.releaseCueSelected && !this.selectedHeader && target.id === this.controller.snapshot().selectedId;
  }

  private selectListTarget(next: SessionListTarget): boolean {
    const previous = this.releaseCueSelected ? "cue" : this.selectedHeader ? listTargetValue(this.selectedHeader) : this.controller.snapshot().selectedId;
    if ((next.kind === "session" || next.kind === "session-continuation" || next.kind === "ended-fold") && !this.controller.selectSession(next.id)) return false;
    const target = listTargetValue(next);
    if (this.flash?.refusal && target !== previous) this.clearFlash();
    if (target !== previous && this.cardPanel && readsOnly(this.cardPanel.target)) this.clearCardPanel();
    this.initialSelectionPending = false;
    this.releaseCueSelected = next.kind === "release-cue";
    this.selectedHeader = isListHeader(next) ? next : undefined;
    return true;
  }

  private visibleListTargets(): SessionListTarget[] {
    const projection = this.dashboardProjection(this.controller.snapshot());
    const rowTargets = (rows: readonly RuntimeSession[]) => rows.flatMap((row): SessionListTarget[] => [{ kind: "session", id: row.id },
      ...(projection.endedFoldAfter.has(row.id) ? [{ kind: "ended-fold" as const, id: projection.cockpitOwnerById.get(row.id)! }] : [])]);
    if (this.grouping === "stage") return rowTargets(projection.boardProjection.rows);
    if (this.fleetGrouping === "repo") {
      const targets: SessionListTarget[] = [];
      for (const repo of projection.repoSections) {
        targets.push({ kind: "repo-header", repoKey: repo.key });
        if (!repo.collapsed) targets.push(...rowTargets(repo.rows));
      }
      const archived = projection.visible.filter((row) => projection.cockpitTierById.get(row.id) === "archived");
      const allArchived = projection.allRows.some((row) => projection.cockpitTierById.get(row.id) === "archived");
      if (allArchived) {
        targets.push({ kind: "section-header", section: "archived" });
        targets.push(...rowTargets(archived));
        if (projection.archiveDisclosureVisible) targets.push({ kind: "archive-disclosure" });
      }
      return targets;
    }
    const { allRows, visible: visibleRows } = projection;
    const tierOrder: CockpitTier[] = ["needs-you", "health", "new", "active", "quiet", "archived"];
    const targets: SessionListTarget[] = [];
    let releaseCueTargetAdded = false;
    for (const tier of tierOrder) {
      const allTierRows = allRows.filter((row) => projection.cockpitTierById.get(row.id) === tier);
      if (!allTierRows.length) continue;
      if (!alwaysExpanded(tier)) targets.push({ kind: "section-header", section: tier });
      const rows = visibleRows.filter((row) => projection.cockpitTierById.get(row.id) === tier);
      targets.push(...rowTargets(rows));
      if (tier === "needs-you" && this.releaseCueAvailable()) {
        targets.push({ kind: "release-cue" });
        releaseCueTargetAdded = true;
      }
      if (tier === "archived" && projection.archiveDisclosureVisible) targets.push({ kind: "archive-disclosure" });
    }
    if (this.releaseCueAvailable() && !releaseCueTargetAdded) targets.unshift({ kind: "release-cue" });
    return targets;
  }

  private normalizeListSelection() {
    const targets = this.visibleListTargets();
    if (!targets.length) {
      this.releaseCueSelected = false;
      this.selectedHeader = undefined;
      return;
    }
    if (this.releaseCueSelected) {
      if (targets.some((target) => target.kind === "release-cue")) return;
      this.releaseCueSelected = false;
    }
    const header = this.selectedHeader;
    if (header && targets.some((target) => isListHeader(target) && sameHeader(target, header))) return;
    this.selectedHeader = undefined;
    const selectedId = this.controller.snapshot().selectedId;
    if (targets.some((target) => target.kind === "session" && target.id === selectedId)) return;
    const snapshot = this.controller.snapshot();
    const projection = this.dashboardProjection(snapshot, undefined);
    const selectedRow = projection.allRows.find((row) => row.id === selectedId);
    if (selectedRow && !snapshot.filter?.trim()) {
      const tier = projection.cockpitTierById.get(selectedRow.id);
      if (this.grouping === "project" && this.fleetGrouping === "repo" && tier !== "archived") {
        const ownerId = projection.cockpitOwnerById.get(selectedRow.id);
        const repoKey = ownerId ? projection.repoIdentityByOwnerId.get(ownerId)?.key : undefined;
        if (repoKey && this.collapsedRepos.has(repoKey)) {
          this.selectedHeader = { kind: "repo-header", repoKey };
          return;
        }
      }
      if (this.grouping === "project" && (this.fleetGrouping === "status" || tier === "archived")
        && tier && !alwaysExpanded(tier) && this.collapsedSections.has(tier)) {
        this.selectedHeader = { kind: "section-header", section: tier };
        return;
      }
    }
    const boardParentId = this.topLevelBoardParentId(selectedId);
    if (boardParentId && targets.some((target) => target.kind === "session" && target.id === boardParentId)) {
      this.controller.selectSession(boardParentId);
      return;
    }
    const fallback = [...targets].reverse().find((target) => target.kind === "session") ?? targets[0];
    if (fallback) this.selectListTarget(fallback);
  }

  private toggleHeader(header: ListHeader): void {
    if (header.kind === "repo-header") this.toggleRepo(header.repoKey);
    else if (header.kind === "section-header") this.toggleSection(header.section);
    else if (header.kind === "ended-fold") this.toggleEnded(header.id);
    else this.toggleArchiveDisclosure();
  }

  private toggleArchiveDisclosure() {
    this.revealedSessionId = undefined;
    this.archiveExpanded = !this.archiveExpanded;
    this.viewStateRevision += 1;
    this.normalizeListSelection();
  }

  private toggleSection(section: CollapsibleSection) {
    this.revealedSessionId = undefined;
    const sections = this.controller.snapshot().filter?.trim() ? this.filterDisclosure.sections : this.collapsedSections;
    if (sections.has(section)) sections.delete(section);
    else sections.add(section);
    this.viewStateRevision += 1;
    this.saveViewState();
    this.normalizeListSelection();
  }

  private toggleRepo(repoKey: string) {
    this.revealedSessionId = undefined;
    const repos = this.controller.snapshot().filter?.trim() ? this.filterDisclosure.repos : this.collapsedRepos;
    if (repos.has(repoKey)) repos.delete(repoKey);
    else repos.add(repoKey);
    this.viewStateRevision += 1;
    this.normalizeListSelection();
  }

  private boardRows() {
    return this.dashboardProjection(this.controller.snapshot()).boardProjection.rows;
  }

  private dashboardProjection(snapshot: ReturnType<SessionsController["snapshot"]>, filterOverride?: string): DashboardProjection {
    const filter = filterOverride === undefined ? snapshot.filter?.trim() || undefined : filterOverride;
    const key = `${filter ?? ""}|${this.projectionViewKey(snapshot)}`;
    if (this.projection && this.projectionRegistry === snapshot.registry && this.projectionKey === key) return this.projection;
    this.projection = buildDashboardProjection({ sessions: snapshot.sessions, filter, grouping: this.grouping,
      filterDisclosure: this.filterDisclosure,
      fleetGrouping: this.fleetGrouping,
      archiveExpanded: this.archiveExpanded, collapsedSections: this.collapsedSections, collapsedRepos: this.collapsedRepos,
      selectedRepo: this.selectedRepo,
      expandedBoardParentIds: this.expandedBoardParentIds, expandedProjectParentIds: this.expandedProjectParentIds,
      openEndedParentIds: this.openEndedParentIds, selectedId: snapshot.selectedId,
      revealedSessionId: this.revealedSessionId });
    const repoKeys = new Set([...this.projection.repoIdentityByOwnerId.values()].map((identity) => identity.key));
    for (const repoKey of this.collapsedRepos) if (!repoKeys.has(repoKey)) this.collapsedRepos.delete(repoKey);
    this.projectionRegistry = snapshot.registry;
    this.projectionKey = key;
    return this.projection;
  }

  /** View state every projection depends on; the filter is keyed separately. */
  private projectionViewKey(snapshot: ReturnType<SessionsController["snapshot"]>): string {
    return `${this.grouping}|${this.fleetGrouping}|${this.archiveExpanded}|${snapshot.sessions.length}|${this.viewStateRevision}|${this.revealedSessionId ?? ""}|${[...this.collapsedSections].join(",")}|${[...this.collapsedRepos].join(",")}|${[...this.expandedBoardParentIds].join(",")}|${[...this.expandedProjectParentIds].join(",")}|${[...this.openEndedParentIds].join(",")}|${snapshot.sessions.some((row) => row.id === snapshot.selectedId && row.ended) ? snapshot.selectedId : ""}`;
  }

  private topLevelBoardParentId(sessionId: string | undefined): string | undefined {
    if (!sessionId) return undefined;
    const projection = this.dashboardProjection(this.controller.snapshot(), undefined);
    const session = projection.allTree.get(sessionId);
    if (!session) return undefined;
    const trace = projection.allTree.trace(session);
    return (trace.owner ?? trace.terminal).id;
  }

  private subagentParentIds(): Set<string> {
    const projection = this.dashboardProjection(this.controller.snapshot(), undefined);
    const rows = projection.allRows;
    const tree = projection.allTree;
    const scopedRows = this.grouping === "stage" ? projection.activeRows : rows;
    const scopedIds = new Set(scopedRows.map((session) => session.id));
    const parentIds = new Set<string>();
    for (const session of scopedRows) {
      if (session.kind !== "subagent") continue;
      const owner = tree.trace(session).owner;
      if (owner && owner.kind !== "subagent" && scopedIds.has(owner.id)) parentIds.add(owner.id);
    }
    return parentIds;
  }

  private setSelectedSubagents(expanded: boolean) {
    this.revealedSessionId = undefined;
    const selectedId = this.controller.snapshot().selectedId;
    const parentId = this.topLevelBoardParentId(selectedId);
    if (!parentId || !this.subagentParentIds().has(parentId)) return;
    const trees = this.grouping === "stage" ? this.expandedBoardParentIds : this.expandedProjectParentIds;
    // The tree opens first, then its ended subagents; they fold in the reverse order.
    if (!this.controller.snapshot().filter?.trim() && trees.has(parentId) && this.openEndedParentIds.has(parentId) !== expanded) {
      const fold = this.dashboardProjection(this.controller.snapshot()).endedFolds.has(parentId);
      if (fold) { this.toggleEnded(parentId); return; }
    }
    const expandedIds = this.grouping === "stage" ? this.expandedBoardParentIds : this.expandedProjectParentIds;
    if (this.controller.snapshot().filter?.trim()) {
      const collapsed = this.grouping === "stage" ? this.filterDisclosure.boardTrees : this.filterDisclosure.projectTrees;
      if (expanded) collapsed.delete(parentId);
      else collapsed.add(parentId);
    } else if (expanded) expandedIds.add(parentId);
    else expandedIds.delete(parentId);
    if (!expanded && selectedId !== parentId) this.controller.selectSession(parentId);
    this.viewStateRevision += 1;
    this.listScrollTop = 0;
  }

  private toggleEnded(parentId: string) {
    if (!this.openEndedParentIds.delete(parentId)) this.openEndedParentIds.add(parentId);
    else if (this.controller.selected()?.ended) this.controller.selectSession(parentId);
    this.viewStateRevision += 1;
  }

  private setAllSubagents(expanded: boolean) {
    if (!expanded) this.openEndedParentIds.clear();
    this.revealedSessionId = undefined;
    const expandedIds = this.grouping === "stage" ? this.expandedBoardParentIds : this.expandedProjectParentIds;
    if (this.controller.snapshot().filter?.trim()) {
      const collapsed = this.grouping === "stage" ? this.filterDisclosure.boardTrees : this.filterDisclosure.projectTrees;
      if (expanded) collapsed.clear();
      else for (const parentId of this.subagentParentIds()) collapsed.add(parentId);
    } else if (expanded) {
      for (const parentId of this.subagentParentIds()) expandedIds.add(parentId);
    } else expandedIds.clear();
    this.viewStateRevision += 1;
    if (!expanded) {
      const selectedId = this.controller.snapshot().selectedId;
      const parentId = this.topLevelBoardParentId(selectedId);
      if (parentId && selectedId !== parentId) this.controller.selectSession(parentId);
    }
    this.listScrollTop = 0;
  }

  private toggleBoardSubagents() {
    const parentId = this.topLevelBoardParentId(this.controller.snapshot().selectedId);
    if (!parentId || !this.subagentParentIds().has(parentId)) return;
    this.openEndedParentIds.delete(parentId);
    this.setSelectedSubagents(this.controller.snapshot().filter?.trim()
      ? this.filterDisclosure.boardTrees.has(parentId)
      : !this.expandedBoardParentIds.has(parentId));
  }

  private saveViewState() {
    const state: SessionsViewState = { grouping: this.grouping };
    if (this.fleetGrouping === "repo") state.fleetGrouping = "repo";
    const filter = this.controller.snapshot().filter;
    if (filter !== undefined) state.filter = dashboardFilterState(parseDashboardFilter(filter));
    if (this.collapsedSections.size) state.collapsedSections = [...this.collapsedSections];
    if (this.cockpitOnboarding) state.cockpitOnboarding = this.cockpitOnboarding;
    if (this.dismissedReleaseCueId) state.dismissedReleaseCueId = this.dismissedReleaseCueId;
    this.actions.saveViewState?.(state);
  }

  private toggleGrouping() {
    const previousId = this.controller.snapshot().selectedId;
    const exactSelection = !this.selectedHeader && !this.releaseCueSelected;
    const ownerId = exactSelection ? this.topLevelBoardParentId(previousId) : undefined;
    this.revealedSessionId = exactSelection ? previousId : undefined;
    this.resetNotice();
    this.grouping = this.grouping === "project" ? "stage" : "project";
    this.selectedHeader = undefined;
    this.releaseCueSelected = false;
    if (ownerId && ownerId !== previousId) {
      (this.grouping === "stage" ? this.expandedBoardParentIds : this.expandedProjectParentIds).add(ownerId);
    }
    this.viewStateRevision += 1;
    this.saveViewState();
    if (this.grouping !== "stage") {
      this.normalizeListSelection();
      return;
    }
    const rows = this.boardRows();
    if (rows.length && !rows.some((row) => row.id === previousId)) {
      const parentId = this.topLevelBoardParentId(previousId);
      const nextId = rows.find((row) => row.id === parentId)?.id ?? rows[0]?.id ?? "";
      this.controller.selectSession(nextId);
    }
  }

  private toggleFleetGrouping() {
    if (this.grouping === "stage") {
      this.message = "return to the fleet first";
      return;
    }
    const selectedId = this.controller.snapshot().selectedId;
    const exactSelection = !this.selectedHeader && !this.releaseCueSelected;
    this.revealedSessionId = exactSelection ? selectedId : undefined;
    this.resetNotice();
    this.fleetGrouping = this.fleetGrouping === "status" ? "repo" : "status";
    this.releaseCueSelected = false;
    this.selectedHeader = undefined;
    this.viewStateRevision += 1;
    this.saveViewState();
    this.normalizeListSelection();
  }

  /** Reads the latest status at run time, so a child that started meanwhile keeps running. */
  private closeIdleSubagents(ownerId?: string) {
    const ids = idleSubagentIds(this.controller.snapshot().sessions, ownerId);
    if (!ids.length || !this.actions.closeIdleSubagents) {
      this.message = "no idle subagents";
      return;
    }
    this.runAction(() => this.actions.closeIdleSubagents!(ids), "closing idle subagents...",
      () => { this.message = `closed ${ids.length} idle ${ids.length === 1 ? "subagent" : "subagents"}`; });
  }

  private backlogSelected() {
    const selected = this.controller.selected();
    if (!selected) return;
    if (selected.kind === "subagent") {
      this.message = "subagent rows follow their parent section";
      return;
    }
    this.clearPendingRestart();
    this.clearFlash();
    this.runAction(() => this.actions.backlogSession ? this.actions.backlogSession(selected.id) : this.controller.moveSessionToBucket(selected.id, "backlog"), "moving to backlog...",
      (result) => this.recordUndo("lifecycle", selected.id, `Backlog ${glyphs.right} ${selected.title}`, result));
  }

  private restoreSelectedBucket() {
    const selected = this.controller.selected();
    if (!selected) return;
    if (selected.kind === "subagent") {
      this.message = "subagent rows follow their parent section";
      return;
    }
    if (!selected.bucket && !selected.closure) {
      this.message = "session already active";
      return;
    }
    this.clearPendingRestart();
    this.clearFlash();
    const restored = selected.closure ? "Reopened" : "Active";
    this.runAction(() => this.actions.restoreSession ? this.actions.restoreSession(selected.id) : this.controller.restoreSessionBucket(selected.id), "restoring session...",
      (result) => this.recordUndo("lifecycle", selected.id, `${restored} ${glyphs.right} ${selected.title}`, result));
  }

  private syncPiNameSelected() {
    const selected = this.controller.selected();
    if (!selected) return;
    if (selected.kind === "subagent") {
      this.message = "subagent rows cannot sync Pi names";
      return;
    }
    this.clearPendingRestart();
    this.clearFlash();
    const sync = this.actions.syncPiName ?? ((sessionId: string) => this.controller.syncPiName(sessionId));
    this.runAction(() => sync(selected.id), "syncing Pi name...", (result) => { this.message = syncPiNameMessage(result); });
  }

  private restartSelected() {
    this.clearFlash();
    const selected = this.controller.selected();
    if (!selected) return;
    if (selected.kind === "subagent") {
      this.message = "subagent rows cannot be restarted here";
      return;
    }
    this.confirmationReview = undefined;
    this.pendingRestart = createRestartDialog(selected.id);
    this.message = undefined;
  }

  private confirmRestartSelected(newConversation: boolean) {
    const selected = this.controller.snapshot().registry.sessions.find((session) => session.id === this.pendingRestart?.targetId);
    if (!selected || selected.kind === "subagent") { this.clearPendingRestart(); this.message = "restart target is no longer available"; return; }
    this.pendingRestart = undefined;
    this.message = undefined;
    if (newConversation) {
      if (!this.actions.restartNew) {
        this.message = "new conversation restart unavailable";
        return;
      }
      this.runAction(() => this.actions.restartNew?.(selected.id), "restarting new conversation...");
      return;
    }
    this.runAction(() => this.actions.restart?.(selected.id), "restarting session...");
  }

  private confirmRestartAll() {
    if (!this.pendingRestart) return;
    this.pendingRestart = undefined;
    this.message = undefined;
    if (!this.actions.restartAll) {
      this.message = "restart all unavailable";
      return;
    }
    this.runAction(() => this.actions.restartAll?.(), "restarting active sessions...");
  }

  /** Clears a pending restart choice, the flash and the message before a new command speaks. */
  private resetNotice(): void {
    this.clearLateNotice(RECEIPT_TTL_MS);
    this.clearPendingRestart();
    this.clearFlash();
    this.message = undefined;
  }

  /** Drops the late result on screen for at least `minMs`, so a key already on its way does not take it unread. */
  private clearLateNotice(minMs: number): void {
    const shownAt = this.lateNotices[0]?.shownAt;
    if (this.message === undefined && this.flash === undefined && shownAt !== undefined && (this.actions.now?.() ?? Date.now()) - shownAt >= minMs) this.lateNotices.shift();
  }

  private clearPendingRestart() {
    const hadPendingRestart = Boolean(this.pendingRestart);
    this.pendingRestart = undefined;
    if (hadPendingRestart) this.message = undefined;
  }

  // The request-bound command ID already rejects stale targets before this runs.
  private copyHandoffPath(sessionId: string): void {
    const artifact = this.controller.snapshot().sessions.find((session) => session.id === sessionId)?.context?.attention?.artifact;
    if (!artifact) return;
    this.actions.copy?.(artifact);
    this.flashMessage("Copied path");
  }

  /** `result` is the action's resolved registry change; no recorded-field change means no entry and no receipt. */
  private recordUndo(kind: UndoKind, sessionId: string, label: string, result: unknown): void {
    const title = this.controller.snapshot().registry.sessions.find((session) => session.id === sessionId)?.title ?? sessionId;
    const undo = sessionUndo(kind, result as RegistryChange | undefined, sessionId, title, label);
    if (!undo) return;
    this.undo = undo;
    this.flashMessage(`z Undo ${glyphs.pendingStep} ${label}`, RECEIPT_TTL_MS);
  }

  /** Takes ended subagents off the list at once; no file is touched, and `z` brings them back. */
  private removeEnded(sessionId: string, endings: readonly HelperEnding[], name: string): void {
    const projection = this.dashboardProjection(this.controller.snapshot());
    const owner = projection.cockpitOwnerById.get(sessionId);
    const tree = this.visibleListTargets().filter((target) => target.kind !== "release-cue" && "id" in target && projection.cockpitOwnerById.get(target.id) === owner);
    const at = tree.findIndex((target) => this.isSelected(target));
    const removed = this.controller.removeEnded(endings);
    this.viewStateRevision += 1;
    if (!removed.length) { this.flashMessage("no longer in the list"); return; }
    // The next row of the same tree, else the one before; never the line, whose `d` takes more.
    const shown = new Set(this.visibleListTargets().flatMap((target) => target.kind === "session" ? [target.id] : []));
    const next = [...tree.slice(at + 1), ...tree.slice(0, Math.max(0, at)).reverse()].find((target) => target.kind === "session" && shown.has(target.id));
    if (next) this.selectListTarget(next);
    this.undo = { sessionId: owner ?? sessionId, label: `Removed ${name}`, removed };
    this.flashMessage(`z Undo ${glyphs.pendingStep} ${this.undo.label}`, RECEIPT_TTL_MS);
  }

  private restoreRemoved({ sessionId, label, removed }: RemovedHelpers): void {
    const restored = this.controller.restoreEnded(removed);
    this.viewStateRevision += 1;
    if (restored.length) {
      this.revealSession(removed.length === 1 ? restored[0]!.id : sessionId);
      const fold = this.visibleListTargets().find((target) => target.kind === "ended-fold" && target.id === sessionId);
      if (removed.length > 1 && fold) this.selectListTarget(fold);
    }
    const missed = missedRestore(removed.length, restored.length, this.controller.snapshot().sessions.some((session) => session.id === sessionId));
    this.flashMessage(missed ?? `Undone ${glyphs.pendingStep} ${label}`, RECEIPT_TTL_MS);
  }

  private undoLastChange(): void {
    const undo = this.undo;
    this.undo = undefined;
    // The catalog keeps `z` disabled with "nothing to undo" while no entry exists.
    if (!undo) return;
    if ("removed" in undo) { this.restoreRemoved(undo); return; }
    this.clearPendingRestart();
    this.clearFlash();
    this.runAction(() => this.actions.undoChange ? this.actions.undoChange(undo) : this.controller.undoChange(undo), "undoing...", () => {
      this.revealSession(undo.sessionId);
      this.flashMessage(`Undone ${glyphs.pendingStep} ${undo.label}`, RECEIPT_TTL_MS);
    });
  }

  /** A `refusal` explains a disabled command, so it also clears once the selection moves. */
  private flashMessage(text: string, ttlMs = 1_500, refusal = false): void {
    const now = this.actions.now?.() ?? Date.now();
    this.flash = { text, expiresAt: now + ttlMs, ...(refusal ? { refusal } : {}) };
  }

  private clearFlash(): void {
    this.flash = undefined;
  }

  private clearExpiredFlash(): void {
    const now = this.actions.now?.() ?? Date.now();
    if (this.flash && this.flash.expiresAt <= now) this.flash = undefined;
    if (this.lateNotices[0]?.brief) this.clearLateNotice(RECEIPT_TTL_MS);
    if (this.lateNotices[0] && this.message === undefined && !this.flash) this.lateNotices[0].shownAt ??= now;
  }

  private runAction<T>(action: () => T | Promise<T>, pendingMessage: string, onSuccess?: (result: T) => void): void {
    try {
      const result = action();
      if (!isPromise<T>(result)) {
        onSuccess?.(result);
        return;
      }
      this.busy = true;
      this.message = pendingMessage;
      void result.then((value) => {
        this.busy = false;
        onSuccess?.(value);
        if (this.message === pendingMessage) this.message = undefined;
      }).catch((error: unknown) => {
        this.busy = false;
        this.message = errorMessage(error);
      });
    } catch (error) {
      this.message = errorMessage(error);
    }
  }

  /**
   * Like `runAction` for pin and follow transport calls, but without a pending text: their busy state shows none,
   * and the message clears after the success handler runs.
   */
  private runPaneAction<T>(action: () => T | Promise<T>, onSuccess: (result: T) => void): void {
    try {
      const result = action();
      if (!isPromise<T>(result)) {
        onSuccess(result);
        return;
      }
      this.busy = true;
      void result.then((value) => {
        this.busy = false;
        onSuccess(value);
        this.message = undefined;
      }).catch((error: unknown) => {
        this.busy = false;
        this.message = errorMessage(error);
      });
    } catch (error) {
      this.message = errorMessage(error);
    }
  }
}

function questionRequestId(session: RuntimeSession): string | undefined {
  const attention = session.context?.attention;
  if ((session.status !== "waiting" && session.status !== "idle") || attention?.kind !== "question") return undefined;
  const requestId = attention.requestId;
  return typeof requestId === "string" && requestId.length > 0 && requestId.length <= 64 ? requestId : undefined;
}

function overlayCommandPalette(
  baseLines: string[],
  state: CommandPaletteState,
  commands: readonly DashboardCommand[],
  width: number,
  theme?: SessionsTheme,
): { lines: string[]; rowTargets: (CommandPaletteRowTarget | undefined)[]; bounds?: { start: number; end: number } } {
  const lines = baseLines.slice();
  const rowTargets = lines.map(() => undefined as CommandPaletteRowTarget | undefined);
  if (lines.length < 4) return { lines, rowTargets };
  const footerIndex = lines.length - 2;
  const available = Math.max(0, footerIndex - 1);
  const preferred = width <= 60 ? 30 : 26;
  const panelHeight = Math.min(preferred, available);
  if (panelHeight < 3) return { lines, rowTargets };
  const innerWidth = Math.max(1, width - 2);
  const palette = renderCommandPalette(state, commands, innerWidth, panelHeight, theme, undefined, false);
  const start = footerIndex - panelHeight;
  const border = (text: string) => theme ? styleToken(theme, "border", text) : text;
  for (let index = 0; index < panelHeight; index += 1) {
    const panelLine = palette.lines[index] ?? "";
    const padded = `${panelLine}${" ".repeat(Math.max(0, innerWidth - visibleWidth(panelLine)))}`;
    lines[start + index] = `${border(glyphs.vertical)}${padded}${border(glyphs.vertical)}`;
    rowTargets[start + index] = palette.rowTargets[index];
  }
  return { lines, rowTargets, bounds: { start, end: start + panelHeight - 1 } };
}

/** Whether terminal column `x` falls in the item's `width` columns starting at `item.x`. */
function spans(item: { x: number; width: number }, x: number): boolean {
  return x >= item.x && x < item.x + item.width;
}

function spatialDirection(data: string): "left" | "right" | undefined {
  for (const direction of ["left", "right"] as const) {
    if (matchesKey(data, Key.alt(direction))) return direction;
  }
  return undefined;
}

function syncPiNameMessage(result: SyncPiNameResult): string {
  switch (result.status) {
    case "synced": return `renamed from Pi name: ${result.name}`;
    case "unavailable": return "Pi session file not available yet";
    case "unnamed": return "no Pi name set";
  }
}

function renderHelp(width: number, theme: SessionsTheme | undefined, shortcuts: readonly DashboardShortcut[] | undefined, height: number | undefined, scroll: number): { lines: string[]; offset: number; maxOffset: number; pageSize: number } {
  const heading = (text: string) => theme ? styleToken(theme, "accent", text) : text;
  const muted = (text: string) => theme ? styleToken(theme, "muted", text) : text;
  const inner = Math.max(MIN_RENDER_WIDTH, width) - 2;
  const sections = dashboardHelpSections(shortcuts);
  const sectionLines = (section: typeof sections[number], cells: number): string[] => {
    const keyWidth = Math.max(0, ...section.commands.map(command => visibleWidth(formatKey(command.displayKey ?? ""))));
    return [heading(section.label), ...(section.paletteNote ? [muted("  via : palette")] : []), ...section.commands.map(command => {
      const key = formatKey(command.displayKey ?? "");
      const labelWidth = cells - 4 - keyWidth;
      const label = truncate(command.label, labelWidth);
      const hintWidth = labelWidth - visibleWidth(label) - 3;
      const hint = width >= 120 && hintWidth >= 12 ? muted(` ${glyphs.pendingStep} ${truncate(command.hint, hintWidth)}`) : "";
      return `  ${pad(`${label}${hint}`, labelWidth)}  ${" ".repeat(keyWidth - visibleWidth(key))}${heading(key)}`;
    })];
  };
  const commandLines: string[] = [];
  const columns = width >= 160 ? 2 : 1;
  const columnWidth = columns === 2 ? Math.floor((inner - 4) / 2) : inner;
  for (let index = 0; index < sections.length; index += columns) {
    const left = sectionLines(sections[index]!, columnWidth);
    const right = columns === 2 ? sectionLines(sections[index + 1]!, inner - columnWidth - 4) : [];
    for (let row = 0; row < Math.max(left.length, right.length); row += 1) {
      commandLines.push(columns === 2 ? `${pad(left[row] ?? "", columnWidth)}    ${right[row] ?? ""}` : left[row]!);
    }
    commandLines.push("");
  }
  const tier = (id: CockpitTier) => `${meterGlyph(id)} ${COCKPIT_ROW_LABELS[id]}`;
  const referenceLines = [
    heading("Status view"),
    `  ${tier("needs-you")}  a waiting or idle parent has a request (question, blocker, or ready handoff)`,
    `  ${tier("health")}  a parent has a runtime error`,
    `  ${tier("new")}  a new or forked parent you have not opened, focused, answered, or sent to`,
    `  ${tier("active")}  a parent or one of its subagents is starting or running`,
    `  ${tier("quiet")}  other trees that are not archived; ARCHIVED stays last, newest first`,
    `  header meter: one dot per parent tree, grouped by tier as above; click a group to jump to it`,
    `  requests: ${glyphs.requestQuestion} ASKS question ${glyphs.pendingStep} ${glyphs.requestBlocked} BLOCKED blocker ${glyphs.pendingStep} ${glyphs.requestReady} READY ready handoff; reading never answers`,
    "",
    heading("Row status"),
    `  ${glyphs.running} running (selected row animates)     ${glyphs.waiting} waiting     ${glyphs.idle} idle     ${glyphs.error} error     ${glyphs.stopped} stopped`,
    `  ${glyphs.worktree} in a worktree     ${glyphs.worktreeMerge} ready to merge (w Finish)     ${glyphs.worktreeCheck} cleanup needs a check`,
    "  STALE not reporting: Pi stopped writing its heartbeat; the row keeps its last state",
    "",
    heading("Navigation"),
    `  ${glyphs.up}${glyphs.down}/j/k Move     Esc Dismiss a command message, then clear filter     mouse: click select, double-click open`,
    `  subagent trees: ${glyphs.left}/${glyphs.right} Collapse/expand selected ${glyphs.pendingStep} Shift+${glyphs.left}/${glyphs.right} All ${glyphs.pendingStep} board: Space Toggle`,
    `  Alt+${glyphs.left}/${glyphs.right} Move between pins     Enter/double-click on a header Fold it`,
    "",
    heading("Return from a managed session"),
    "  Ctrl+Q Return to the dashboard     Alt+R Rename session     Alt+W Open next request",
    "",
    heading("Choice dialogs"),
    "  Restart: r Resume     n New conversation     a All Active     Esc Cancel",
    "  Delete: d Delete/forget     D Discard worktree     s Close subagents only     w Finish instead",
    `  Group picker: Ctrl+N/Ctrl+P Cycle groups ${glyphs.pendingStep} palette: Ctrl+N/Ctrl+P Move selection`,
    "",
    heading("New-session form"),
    `  Enter Create from a text field, or activate the selected control     Tab/${glyphs.up}${glyphs.down} Move`,
    "  Ctrl+Y Create     Ctrl+F Favorites     Ctrl+S Save favorite",
    "  Ctrl+R Add directory     Ctrl+X Remove directory     Ctrl+N/Ctrl+P Cycle suggestions     Ctrl+O Recent",
    "  Ctrl+G Group     Ctrl+T Worktree on/off     Ctrl+L Worktree branch",
    "",
    heading("Pickers and themes"),
    `  pickers: ${glyphs.left}${glyphs.right}/Tab Switch columns ${glyphs.pendingStep} Alt+E Edit skill pool ${glyphs.pendingStep} theme: Enter Apply, Esc Cancel`,
    "",
    heading("Views"),
    "  v Status/Repo grouping     S Workflow board (read-only, one column per workflow step)",
    "  Archived shows five recent trees; Enter on the older row shows more",
    "  Archived trees are removed after 7 days once every tmux session is gone",
  ];
  const border = (text: string) => theme ? styleToken(theme, "border", text) : text;
  // Reference lines wrap only when too wide, so headings keep their color.
  const content = [...commandLines, ...referenceLines.flatMap((line) => visibleWidth(line) > inner ? wrapWords(stripAnsi(line), inner, inner) : [line])];
  const pageSize = Math.max(1, (height ?? content.length + 4) - 4);
  const maxOffset = Math.max(0, content.length - pageSize);
  const offset = Math.max(0, Math.min(scroll, maxOffset));
  const body = [heading("pi agent hub help"), ...content.slice(offset, offset + pageSize), `${glyphs.up}${glyphs.down}/PgUp/PgDn Scroll ${glyphs.pendingStep} Esc Back`];
  const rendered = [
    border(`${glyphs.topLeft}${glyphs.horizontal.repeat(inner)}${glyphs.topRight}`),
    ...body.map((line) => `${border(glyphs.vertical)}${pad(line, inner)}${border(glyphs.vertical)}`),
    border(`${glyphs.bottomLeft}${glyphs.horizontal.repeat(inner)}${glyphs.bottomRight}`),
  ];
  return { lines: height && height < 5 ? limitRows(["Help: enlarge pane", "Esc Back"], height, width, theme) : rendered, offset, maxOffset, pageSize };
}

function limitRows(lines: string[], height: number | undefined, width: number, theme?: SessionsTheme): string[] {
  if (!height || height <= 0 || lines.length <= height) return lines;
  const marker = theme ? styleToken(theme, "muted", `${glyphs.ellipsis} resize for full help`) : `${glyphs.ellipsis} resize for full help`;
  return [...lines.slice(0, Math.max(0, height - 1)), truncate(marker, Math.max(1, width))];
}

function narrowNotice(width: number): string[] {
  const safeWidth = Math.max(1, width);
  return [
    "pi agent hub",
    "pane too narrow",
    `widen to ${glyphs.atLeast}${MIN_RENDER_WIDTH} cols`,
  ].map((line) => truncate(line, safeWidth));
}

/** The hits of a layout whose last row shows a notice instead of what was drawn there. */
function withoutLastRowHits(layout: SessionsLayout): SessionsLayout {
  const last = layout.lines.length - 1;
  const clear = <T>(targets: (T | undefined)[]) => targets.map((target, row) => row === last ? undefined : target);
  const above = <T extends { row: number }>(hits: T[]) => hits.filter((hit) => hit.row !== last);
  return { ...layout, rowTargets: clear(layout.rowTargets), cells: above(layout.cells), cardCommandHits: above(layout.cardCommandHits),
    lanes: layout.lanes.map((lane) => ({ ...lane, bottom: Math.min(lane.bottom, last) })),
    workspaceRowTargets: clear(layout.workspaceRowTargets), announcementRowTargets: clear(layout.announcementRowTargets),
    ...(layout.pane ? { pane: { ...layout.pane, targets: clear(layout.pane.targets) } } : {}) };
}

/** The dashboard is frameless: the notice replaces the last row. */
function replaceFooter(lines: string[], message: string): string[] {
  if (!lines.length) return lines;
  return [...lines.slice(0, -1), truncate(message, Math.max(1, visibleWidth(stripAnsi(lines.at(-1)!))))];
}

function questionSummary(question?: { header: string; question: string }): { header: string; question: string } | undefined {
  return question ? collapsedQuestion(question) : undefined;
}

/** `/` completion rows shown at once; the rest scroll with the pick. */
const REPLY_SKILL_ROWS = 6;

/** One `/` completion row: the skill name in the accent, then its description, cut to the width. */
function replySkillRow(skill: SessionSkill, selected: boolean, theme: SessionsTheme | undefined): string {
  const accent = (text: string) => theme ? styleToken(theme, "accent", text) : text;
  const muted = (text: string) => theme ? styleToken(theme, "muted", text) : text;
  return `${selected ? glyphs.selected : " "}${accent(`/${skill.name}`)}${skill.description ? `  ${muted(skill.description)}` : ""}`;
}

/** Workflow chips on one line; the picked step is bracketed, and steps before it drop first when narrow. */
function replyChipRow(ids: string[], pick: number, width: number, theme: SessionsTheme | undefined): string {
  const accent = (text: string) => theme ? styleToken(theme, "accent", text) : text;
  const muted = (text: string) => theme ? styleToken(theme, "muted", text) : text;
  const chip = (id: string, index: number) => index === pick ? accent(`[${id}]`) : muted(id);
  const room = Math.max(1, width - 4);
  for (let start = 0; start <= pick; start++) {
    const row = ids.map(chip).slice(start).join(" ");
    if (visibleWidth(row) <= room) return (start ? muted(glyphs.ellipsis) : "") + row;
  }
  return truncateToWidth(chip(ids[pick]!, pick), room);
}

/** The conversation, request and snooze revision a Later or Wake command was listed for (its ID suffix). */
function snoozeBinding(command: DashboardCommand): { piSessionId: string; requestId: string; revision?: string } | undefined {
  const [piSessionId, requestId, revision] = command.id.slice(`action:${command.targetSessionId}:${command.action}:`.length).split(":").map(decodeURIComponent);
  return piSessionId && requestId ? { piSessionId, requestId, ...(revision ? { revision } : {}) } : undefined;
}
