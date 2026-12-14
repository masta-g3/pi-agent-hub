import type { InteractionTarget, SessionInteractionState, AnswerInput, MessageDelivery } from "../core/session-interaction.js";
import type { ConversationRead } from "../core/conversation.js";
import type { SessionsController, SyncPiNameResult } from "../app/controller.js";
import type { CloseSidePaneResult, FocusSidePaneResult, FollowSidePaneResult, ResizeSidePaneResult, SidePaneResult, SidePaneSlot, SpatialDirection } from "../app/side-pane.js";
import type { DashboardShortcut } from "../core/dashboard-shortcuts.js";
import type { ManagedSession, SessionClosure } from "../core/types.js";
import type { SessionUndo, UndoKind } from "../core/session-undo.js";
import type { NewFormContext, NewFormSubmission } from "./new-form.js";
import type { SessionFavorites } from "../core/session-favorites.js";
import type { FavoritesDialog } from "./session-favorites-dialog.js";
import type { PickerItem } from "./two-column-picker.js";
import type { SessionsTheme } from "./theme.js";
import type { PromptDialog } from "./prompt-dialog.js";
import type { FormDialog } from "./form-dialogs.js";
import type { ArchiveDialog, ConfirmDialog } from "./confirm-dialogs.js";
import type { PickerDialog } from "./picker-dialog.js";
import type { NewSessionDialog, RepoPickerDialog } from "./new-session-dialog.js";
import type { ThemeDialog, ThemeDialogInput } from "./theme-dialog.js";
import type { PhoneInboxDialog } from "./phone-inbox-dialog.js";
import type { CommandPaletteDialog } from "./command-palette-dialog.js";
import type { CockpitOnboardingState } from "./cockpit-onboarding.js";
import type { DashboardFilterState } from "../core/dashboard-filter.js";

export interface ForkDialogInput {
  group: string;
  compact?: boolean;
}

export type { CloseSidePaneResult, FocusSidePaneResult, ResizeSidePaneResult, SidePaneResult };

export type CollapsibleSection = "health" | "active" | "quiet" | "archived";

export interface SessionsViewState {
  grouping: "project" | "stage";
  fleetGrouping?: "status" | "repo";
  filter?: DashboardFilterState;
  collapsedSections?: CollapsibleSection[];
  cockpitOnboarding?: CockpitOnboardingState;
  dismissedReleaseCueId?: string;
}

export interface SessionLifecycleActions {
  restart: (sessionId: string) => unknown;
  restartNew: (sessionId: string) => unknown;
  restartAll: () => unknown;
  deleteSession: (sessionId: string) => void | Promise<void>;
  closeSubagents: (sessionId: string) => void | Promise<void>;
  discardWorktree: (sessionId: string) => void | Promise<void>;
  finishWorktree: (sessionId: string) => void | Promise<void>;
  createSession: (input: NewFormSubmission) => unknown;
  forkSession: (sourceSessionId: string, input: ForkDialogInput) => unknown;
  changeGroup: (sessionId: string, group: string) => unknown;
  /** Without a closure, archive records no outcome; `expected` binds the chooser's parent conversation. */
  archiveSession: (sessionId: string, closure: SessionClosure | undefined, expected: { piSessionId?: string }) => unknown;
  backlogSession: (sessionId: string) => unknown;
  restoreSession: (sessionId: string) => unknown;
  undoChange: (undo: SessionUndo) => unknown;
  renameSession: (sessionId: string, title: string) => unknown;
  syncPiName: (sessionId: string) => SyncPiNameResult | Promise<SyncPiNameResult>;
  renameGroup: (from: string, to: string) => unknown;
  acknowledge: () => unknown;
  acknowledgeSession: (sessionId: string, requestId?: string, dismiss?: boolean) => unknown;
}

export interface SidePaneViewState {
  slots: readonly (string | undefined)[];
  activeSessionId?: string;
  capacity: number;
  constrained: boolean;
  /** Pins are attached but hidden because the window is too narrow to show them. */
  hidden?: boolean;
  /** The single pane follows the selection instead of holding a fixed pin. */
  following?: boolean;
  splitPercent: number;
  /** Absent when the dashboard is alone in its window; then it always has the keyboard. */
  dashboardFocus?: "focused" | "unfocused";
}

export interface SidePaneActions {
  pinSidePane: (sessionId: string) => SidePaneResult | Promise<SidePaneResult>;
  assignSidePaneSlot: (sessionId: string, slot: SidePaneSlot) => SidePaneResult | Promise<SidePaneResult>;
  focusSidePaneSlot: (slot: SidePaneSlot) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  focusPinnedSession: (sessionId: string) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  closeSidePane: (sessionId: string) => CloseSidePaneResult | Promise<CloseSidePaneResult>;
  resizeSidePane: (delta: -1 | 1) => ResizeSidePaneResult | Promise<ResizeSidePaneResult>;
  focusSidePaneDirection: (direction: SpatialDirection) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  returnToCockpit: () => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  followSidePane: (sessionId: string) => FollowSidePaneResult | Promise<FollowSidePaneResult>;
  unfollowSidePane: () => CloseSidePaneResult | Promise<CloseSidePaneResult>;
  retargetFollow: (sessionId: string) => void | Promise<void>;
  focusFollow: (sessionId: string) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  sidePaneState: () => SidePaneViewState;
}

export interface ProjectPickerTarget {
  sessionId?: string;
  projectCwd: string;
}

export interface SkillsActions {
  skills: (target: ProjectPickerTarget) => PickerItem[] | Promise<PickerItem[]>;
  pickerTarget: () => ProjectPickerTarget;
  applySkills: (items: PickerItem[], target: ProjectPickerTarget) => void | Promise<void>;
  skillPoolDir: () => string | undefined;
  skillPoolDirExtraCount: () => number;
  saveSkillPoolDir: (dir: string, target: ProjectPickerTarget) => PickerItem[] | Promise<PickerItem[]>;
}

export interface McpActions {
  mcpServers: (target: ProjectPickerTarget) => PickerItem[] | Promise<PickerItem[]>;
  pickerTarget: () => ProjectPickerTarget;
  applyMcpServers: (items: PickerItem[], target: ProjectPickerTarget) => void | Promise<void>;
}

export interface ThemeActions {
  themeSettings: () => ThemeDialogInput | Promise<ThemeDialogInput>;
  previewDashboardTheme: (setting: string) => void;
  cancelDashboardTheme: (setting: string) => void;
  applyDashboardTheme: (setting: string, syncPi: boolean) => void | Promise<void>;
}

export interface FavoritesActions {
  load: () => SessionFavorites | Promise<SessionFavorites>;
  save: (name: string, cwds: string[]) => SessionFavorites | Promise<SessionFavorites>;
  update: (id: string, cwds: string[]) => SessionFavorites | Promise<SessionFavorites>;
  rename: (id: string, name: string) => SessionFavorites | Promise<SessionFavorites>;
  remove: (id: string) => SessionFavorites | Promise<SessionFavorites>;
}

export interface NavigationActions {
  attachOutsideTmux: (tmuxSession: string) => void | Promise<void>;
  switchInsideTmux: (tmuxSession: string) => void | boolean | Promise<void | boolean>;
  sendMessage: (target: InteractionTarget, message: string, delivery: MessageDelivery) => unknown;
  /** Interrupts the exact session's running turn; Pi and tmux stay up. */
  stopTurn: (target: InteractionTarget) => unknown;
  refreshStatusEvidence: () => void | Promise<void>;
}

export interface DashboardShortcutActions {
  dashboardShortcuts: readonly DashboardShortcut[];
  runDashboardShortcut: (sessionId: string, shortcut: DashboardShortcut) => unknown;
}

export interface AttentionDeliveryActions {
  attentionBellEnabled: () => boolean;
  setAttentionBell: (enabled: boolean) => void | Promise<void>;
}

/** The `pi-hub web` phone inbox, run as its own tmux session; the dashboard only starts, stops and reads it. */
export interface WebInboxActions {
  /** Ports of verified servers from the last refresh; empty when none runs. */
  ports: () => readonly number[];
  start: () => Promise<{ port: number }>;
  /** Resolves to how many servers stopped. */
  stop: () => Promise<number>;
  autostart: () => boolean;
  setAutostart: (enabled: boolean) => void | Promise<void>;
  /** The address the phone can open for the first running server, or undefined when none runs. */
  address: () => Promise<{ address: string; published: boolean; port: number } | undefined>;
  /** Opens the address in the desktop browser; absent where Hub cannot open one. */
  openAddress?: (address: string) => Promise<void>;
}

export interface FollowPreferenceActions {
  followDefault: () => boolean;
  setFollowDefault: (enabled: boolean) => void | Promise<void>;
}

/** Composition-bound action bag. Groups are optional; members are required when supplied. */
export interface SessionsViewActions {
  interactionTarget?: (session: import("../core/types.js").RuntimeSession) => InteractionTarget | undefined;
  readHandoffDiff?: (session: import("../core/types.js").RuntimeSession, token: string) => Promise<string>;
  openHandoffSite?: "link" | ((address: string) => Promise<void>);
  loadInteractionState?: (target: InteractionTarget) => Promise<SessionInteractionState>;
  /** With `since`, the answer may be unchanged instead of a page. */
  loadConversation?: (target: InteractionTarget, options?: { before?: string; branchId?: string } | { since: string }) => Promise<ConversationRead>;
  submitAnswer?: (target: InteractionTarget, toolCallId: string, answers: AnswerInput[]) => Promise<void>;
  requestRender?: () => void;
  /** Bookkeeping runs only after delivery is confirmed; it cannot change the receipt. */
  afterInteractionWrite?: (target: InteractionTarget) => void | Promise<void>;
  sessionLifecycle?: Partial<SessionLifecycleActions>;
  sidePane?: Partial<SidePaneActions>;
  skillActions?: Partial<SkillsActions>;
  mcpActions?: Partial<McpActions>;
  themeActions?: Partial<ThemeActions>;
  navigationActions?: Partial<NavigationActions>;
  shortcutActions?: Partial<DashboardShortcutActions>;
  attentionDelivery?: Partial<AttentionDeliveryActions>;
  followPreference?: FollowPreferenceActions;
  webInbox?: WebInboxActions;

  initialViewState?: SessionsViewState;
  /** Legacy flat fields remain accepted at the SessionsView composition boundary. */
  saveViewState?: (state: SessionsViewState) => void;
  attachOutsideTmux?: (tmuxSession: string) => void | Promise<void>;
  switchInsideTmux?: (tmuxSession: string) => void | boolean | Promise<void | boolean>;
  pinSidePane?: (sessionId: string) => SidePaneResult | Promise<SidePaneResult>;
  assignSidePaneSlot?: (sessionId: string, slot: SidePaneSlot) => SidePaneResult | Promise<SidePaneResult>;
  focusSidePaneSlot?: (slot: SidePaneSlot) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  focusPinnedSession?: (sessionId: string) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  closeSidePane?: (sessionId: string) => CloseSidePaneResult | Promise<CloseSidePaneResult>;
  resizeSidePane?: (delta: -1 | 1) => ResizeSidePaneResult | Promise<ResizeSidePaneResult>;
  focusSidePaneDirection?: (direction: SpatialDirection) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  returnToCockpit?: () => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  followSidePane?: (sessionId: string) => FollowSidePaneResult | Promise<FollowSidePaneResult>;
  unfollowSidePane?: () => CloseSidePaneResult | Promise<CloseSidePaneResult>;
  retargetFollow?: (sessionId: string) => void | Promise<void>;
  /** Gives a full-screen dashboard view the whole tmux window while pins would otherwise squeeze it into the sidebar. */
  fullWindow?: (on: boolean) => void | Promise<void>;
  focusFollow?: (sessionId: string) => FocusSidePaneResult | Promise<FocusSidePaneResult>;
  sidePaneState?: () => SidePaneViewState;
  refreshStatusEvidence?: () => void | Promise<void>;
  restart?: (sessionId: string) => unknown;
  restartNew?: (sessionId: string) => unknown;
  restartAll?: () => unknown;
  deleteSession?: (sessionId: string) => void | Promise<void>;
  closeSubagents?: (sessionId: string) => void | Promise<void>;
  closeIdleSubagents?: (sessionIds: readonly string[]) => void | Promise<void>;
  discardWorktree?: (sessionId: string) => void | Promise<void>;
  finishWorktree?: (sessionId: string) => void | Promise<void>;
  createSession?: (input: NewFormSubmission) => unknown;
  forkSession?: (sourceSessionId: string, input: ForkDialogInput) => unknown;
  changeGroup?: (sessionId: string, group: string) => unknown;
  archiveSession?: (sessionId: string, closure: SessionClosure | undefined, expected: { piSessionId?: string }) => unknown;
  backlogSession?: (sessionId: string) => unknown;
  restoreSession?: (sessionId: string) => unknown;
  undoChange?: (undo: SessionUndo) => unknown;
  renameSession?: (sessionId: string, title: string) => unknown;
  syncPiName?: (sessionId: string) => SyncPiNameResult | Promise<SyncPiNameResult>;
  renameGroup?: (from: string, to: string) => unknown;
  acknowledge?: () => unknown;
  acknowledgeSession?: (sessionId: string, requestId?: string, dismiss?: boolean) => unknown;
  newFormContext?: () => NewFormContext;
  isDirectory?: (path: string) => boolean;
  favorites?: FavoritesActions;
  skills?: (target: ProjectPickerTarget) => PickerItem[] | Promise<PickerItem[]>;
  applySkills?: (items: PickerItem[], target: ProjectPickerTarget) => void | Promise<void>;
  skillPoolDir?: () => string | undefined;
  skillPoolDirExtraCount?: () => number;
  saveSkillPoolDir?: (dir: string, target: ProjectPickerTarget) => PickerItem[] | Promise<PickerItem[]>;
  pickerTarget?: () => ProjectPickerTarget;
  mcpServers?: (target: ProjectPickerTarget) => PickerItem[] | Promise<PickerItem[]>;
  applyMcpServers?: (items: PickerItem[], target: ProjectPickerTarget) => void | Promise<void>;
  themeSettings?: () => ThemeDialogInput | Promise<ThemeDialogInput>;
  previewDashboardTheme?: (setting: string) => void;
  cancelDashboardTheme?: (setting: string) => void;
  applyDashboardTheme?: (setting: string, syncPi: boolean) => void | Promise<void>;
  sendMessage?: NavigationActions["sendMessage"];
  stopTurn?: NavigationActions["stopTurn"];
  dashboardShortcuts?: readonly DashboardShortcut[];
  /** Minutes an orchestrated ticket may stay in one step before it reads as stalled. */
  stallMinutes?: import("../core/run-view.js").StallMinutes;
  runDashboardShortcut?: (sessionId: string, shortcut: DashboardShortcut) => unknown;
  copy?: (text: string) => void;
  now?: () => number;
  terminalRows?: () => number;
}

export type SessionDialog = { kind: "usage" } | { kind: "help" } | CommandPaletteDialog | PromptDialog | FormDialog | ConfirmDialog | ArchiveDialog | PickerDialog | NewSessionDialog | RepoPickerDialog | FavoritesDialog | ThemeDialog | PhoneInboxDialog;

export interface DialogContext {
  viewport: { width: number; height?: number };
  controller: SessionsController;
  actions: SessionsViewActions;
  theme: SessionsTheme | undefined;
  now(): number;
  close(): void;
  setDialog(dialog: SessionDialog): void;
  dialog(): SessionDialog | undefined;
  setMessage(message: string | undefined): void;
  setFilter?: (filter: string | undefined) => void;
  message(): string | undefined;
  flashMessage(text: string): void;
  /** Records the resolved registry change of a B/A/U/a/g action as the single undo entry and shows its receipt. */
  recordUndo(kind: UndoKind, sessionId: string, label: string, result: unknown): void;
  /** `onSuccess` receives the action's resolved value. */
  runAction(action: () => unknown, pending: string, onSuccess?: (result: unknown) => void): void;
  revealSession?: (sessionId: string) => void;
  attachSession(session: ManagedSession): void;
  stop(): void;
}

/** Context boundary for a dialog family. Only the declared action fields are visible. */
export type DialogContextFor<Actions extends object> = Omit<DialogContext, "actions"> & { actions: Actions };

export type PromptDialogContext = Omit<DialogContext, "actions">;
export type FormDialogContext = DialogContextFor<Partial<Pick<SessionLifecycleActions, "forkSession" | "changeGroup" | "renameSession" | "renameGroup">> & Partial<Pick<NavigationActions, "sendMessage">> & Pick<SessionsViewActions, "interactionTarget">>;
export type ConfirmDialogContext = DialogContextFor<Partial<Pick<SessionLifecycleActions, "deleteSession" | "closeSubagents" | "discardWorktree" | "finishWorktree" | "restart" | "restartNew" | "restartAll" | "archiveSession">>>;
export type PickerDialogContext = DialogContextFor<Partial<Pick<SkillsActions, "pickerTarget" | "skillPoolDir" | "skillPoolDirExtraCount" | "saveSkillPoolDir" | "applySkills">> & Partial<Pick<McpActions, "applyMcpServers">>>;
export type NewSessionDialogContext = DialogContextFor<Partial<Pick<SessionLifecycleActions, "createSession">> & { newFormContext?: () => NewFormContext; isDirectory?: (path: string) => boolean; favorites?: FavoritesActions }>;
export type ThemeDialogContext = DialogContextFor<Partial<Pick<ThemeActions, "previewDashboardTheme" | "cancelDashboardTheme" | "applyDashboardTheme">>>;

/** Select and reveal a session created by a dialog action, when the action returned its id. */
export function revealCreated(ctx: Pick<DialogContext, "revealSession">, id: unknown): void {
  if (typeof id === "string") ctx.revealSession?.(id);
}

export function isPromise<T = unknown>(value: unknown): value is Promise<T> {
  return typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
