import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, unlink } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { dirname } from "node:path";
import type { WaitingMessage } from "./message-queue.js";
import type { heldMessages } from "./held-messages.js";
import { queuedLabel, QUEUED_MAX, type QueuedMessages } from "../core/prompt.js";
import { isErrno, isObject } from "../core/atomic-json.js";
import { effectiveDashboardShortcuts } from "../core/config.js";
import { branchMover, editorText, type PiTree } from "./branch-move.js";
import { supportsHistoricalFork, forkPublisher, type ForkSdk, type Source } from "./historical-fork.js";
import { conversationPicture, conversationText, conversationToken, firstTask, ITEM_BYTES, lastWords, liveText, promptVersions, questionCallArguments, readConversation, drawnMarkup, toolDetail, type ConversationRead, type ToolSoFar } from "../core/conversation.js";
import { conversationNotice } from "../core/turn.js";
import type { TurnEnd } from "../core/types.js";
import { captionError, FORK_VERSION_ERROR, HELD_IDLE, LAST_MESSAGE_CHARS, RETURNED_BYTES_MAX, RETURNED_CHANGED, RETURNED_MOVED, RETURNED_UNKNOWN, SKILL_DESCRIPTION_CHARS, SKILL_LIST_MAX, SKILL_NAME, OPTION_PREVIEW_BYTE_CAP, INTERACTION_BYTE_CAP, INTERACTION_TIMEOUT_MS, DELIVERY_UNCONFIRMED, IMAGE_FRAME_CAP, IMAGE_FRAME_PREFIX, IMAGES_UNAVAILABLE, interactionSocketPath, probeSocket, isWriteRequest, parseInteractionRequest, parsePendingQuestions, responseCap, sameInteractionTarget, sessionModels, thinkingLevels, type ForkDelivery, type InteractionRequest, type InteractionResponse, type InteractionResult, type InteractionTarget, type MessageDelivery, type ReplyImage, type PendingQuestion, type PiModelInfo, type SessionInteractionState, type SessionSkill, type ReturnedOffer, type StopResult, type ThinkingLevelName } from "../core/session-interaction.js";

function boundedPreview(source: string, bytes: number): string | undefined {
  if (bytes < 2) return;
  const text = conversationText(source);
  if (Buffer.byteLength(JSON.stringify(text)) <= bytes) return text;
  let low = 0;
  let high = Math.min(text.length, bytes);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(JSON.stringify(text.slice(0, mid))) <= bytes) low = mid;
    else high = mid - 1;
  }
  if (low > 0 && /[\uD800-\uDBFF]/u.test(text[low - 1]!)) low--;
  return text.slice(0, low);
}

export interface InteractionAdapter {
  managedId: string; piSessionId: string; env?: NodeJS.ProcessEnv;
  /** The session's working directory, so a tool line names a path inside it relative to it. */
  cwd?: string;
  /** Pi's assistant message being written, or the last one written: only a reference, its text is taken when a reader asks. */
  writing?(): unknown;
  /** The model is in a thinking block now. */
  thinking?(): boolean;
  /** How long a tool call ran, by Pi's call id, when this extension saw it run. */
  toolMs?(toolCallId: string): number | undefined;
  /** A call of the current step, by Pi's call id: its start while it runs, then its time until Pi records the step's results. */
  toolSoFar?(toolCallId: string): ToolSoFar | undefined;
  /** Messages waiting in Pi's queue, in the order Pi takes them. */
  queued?(): readonly WaitingMessage[];
  /** Messages sent from Hub that Pi has not taken yet. */
  held?: Pick<ReturnType<typeof heldMessages>, "add" | "get" | "why" | "edit" | "remove" | "restore" | "move">;
  /** When something last happened, also while text is written; a parent's bridge only. */
  eventAt?(): number | undefined;
  /** The running tool call's whole text, bounded, and its start as the heartbeat gives it; a parent's bridge only. */
  runningCall?(): { at: number; text: string } | undefined;
  /** How the last turn ended when it did not finish; a parent's bridge only. */
  turnEnd?(): TurnEnd | undefined;
  forkVersion?: string;
  forkManager?: Source;
  forkSdk?: ForkSdk;
  deliverFork?(token: string, text: string): Promise<ForkDelivery>;
  events: { on(name: string, fn: (data: unknown) => void): () => void; emit(name: string, data: unknown): void };
  getPiSessionId(): string | undefined;
  getBranch(): readonly unknown[];
  /** Every entry of the conversation, all branches, in the order written. */
  getEntries?(): readonly unknown[];
  /** Runs `run` in a Pi command, the only place Pi moves between branches. It may start late or never. */
  inTree?(run: (tree: PiTree) => Promise<void>): void;
  /** Writes an entry without content at the end of the live branch (`BRANCH_MARK`). */
  markBranch?(): void;
  isIdle(): boolean;
  hasPendingMessages(): boolean;
  getEditorText(): string;
  setEditorText(text: string): void;
  uiPromptOpen(): boolean;
  sendUserMessage(content: string | PiUserContent[], options: { expandPromptTemplates: boolean; deliverAs?: "steer" | "followUp" }): void;
  /** Abort the running agent turn, as Escape does in Pi. */
  abort(): void;
  /** A compaction the user asked for is running: Pi throws on any message sent now, after the send returned. */
  compacting(): boolean;
  /** Pi's own `/compact` and `/reload`, which its terminal input handles and a sent message cannot reach. */
  compact(instructions: string | undefined, done: { onComplete(): void; onError(error: Error): void }): void;
  reload(): void;
  /** Pi's live slash commands (`pi.getCommands()`); skill commands are named `skill:<name>`. */
  getCommands(): readonly { name: string; description?: string; source: string }[];
  /** The session's model and level, and the models it may switch to: Pi's scoped models when configured, else every available one. */
  listModels(): { current?: PiModelInfo; thinking?: string; models: readonly PiModelInfo[] };
  /** Pi's `setModel`: false when the provider has no credentials. */
  setModel(model: PiModelInfo): Promise<boolean>;
  setThinkingLevel(level: ThinkingLevelName): void;
  /** A mirrored subagent: it answers only `SUBAGENT_KINDS`. */
  subagent?: boolean;
}

/** Loaded skills that `/skill:<name>` runs. Pi runs an extension command first, so a skill it shadows is left out. */
function loadedSkills(commands: ReturnType<InteractionAdapter["getCommands"]>): SessionSkill[] {
  const extensions = new Set(commands.filter((command) => command.source === "extension").map((command) => command.name));
  const skills: SessionSkill[] = [];
  for (const command of commands) {
    if (command.source !== "skill" || extensions.has(command.name) || !command.name.startsWith("skill:")) continue;
    const name = command.name.slice(6);
    if (!SKILL_NAME.test(name)) continue;
    const description = command.description?.replace(/\s+/g, " ").trim();
    skills.push({ name, ...(description ? { description: [...description].slice(0, SKILL_DESCRIPTION_CHARS).join("") } : {}) });
  }
  return skills;
}
/** The text runs a loaded skill, which Pi expands also when it queues it. */
export function queuedSkill(text: string, commands: ReturnType<InteractionAdapter["getCommands"]>): boolean {
  const name = /^\/skill:([^\s]+)(?:\s|$)/.exec(text)?.[1];
  return Boolean(name) && loadedSkills(commands).some((skill) => skill.name === name);
}
/** Whole lines that fit in `bytes`, at most `QUEUED_MAX`, and how many more wait. */
function queuedMessages(waiting: readonly WaitingMessage[], bytes: number): QueuedMessages | undefined {
  if (bytes < 0) return undefined;
  const messages: QueuedMessages["messages"] = [];
  for (const { text, delivery, images, id } of waiting) {
    const label = queuedLabel(conversationText(text));
    if (!label) continue;
    const message = { text: label, delivery, ...(images ? { images } : {}), ...(id ? { id } : {}) };
    bytes -= Buffer.byteLength(JSON.stringify(message)) + 1;
    if (bytes < 0 || messages.length === QUEUED_MAX) break;
    messages.push(message);
  }
  const more = waiting.length - messages.length;
  return { messages, ...(more ? { more } : {}) };
}
/** Pi's user message blocks, as `sendUserMessage` takes them. */
export type PiUserContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
/** Image frames held at once across connections; another one waits for none and is closed. */
const IMAGE_FRAMES_IN_FLIGHT = 2;
const IMAGE_PREFIX = Buffer.from(IMAGE_FRAME_PREFIX);
/** `live` around its text: the names, a time and the mark of a cut. */
const LIVE_FIELD_BYTES = 80;
/** `queued` around its messages: the names, and a count of the rest. */
const QUEUED_FIELD_BYTES = 60;
const RELOAD_DELAY_MS = 100;
/** Pi refuses a compaction it cannot run at once; one still running after this is accepted. Under the client's timeout. */
const COMPACT_REFUSAL_WAIT_MS = 2_000;
const COMPACTING = "Pi is compacting; send this again when it finishes";
/** Captions of the newest image messages sent to a working agent, kept to say when a Stop dropped their pictures. */
const IMAGE_CAPTIONS_KEPT = 8;
const TAKEN_KEPT = 8;
/** What a subagent's bridge answers. Forks, pictures, images and dashboard shortcuts are refused. */
const SUBAGENT_KINDS = new Set<InteractionRequest["kind"]>(["state", "read", "tool", "identify",
  "send-message", "stop", "take-back", "read-queued", "change-queued", "models", "set-model", "submit-answer"]);
/**
 * Pi reads as idle while a one-shot subagent closes, and can even start a run for a message sent then. Only one that is
 * still there after this long has taken it. Under the client's timeout.
 */
const SUBAGENT_CLOSE_MS = 1_000;

/** Another live Pi still answers for this session. */
export const ENDPOINT_OCCUPIED = "Interaction endpoint occupied";

export async function startSessionInteraction(adapter: InteractionAdapter) {
  const target: InteractionTarget = { managedId: adapter.managedId, piSessionId: adapter.piSessionId, instanceId: randomUUID() };
  const path = interactionSocketPath(target.managedId, adapter.env);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await chmod(dirname(path), 0o700);
  try {
    const old = await lstat(path);
    if (!old.isSocket()) throw new Error("Interaction endpoint occupied by a non-socket");
    if (await probeSocket(path) !== "refused") throw new Error(ENDPOINT_OCCUPIED);
    const current = await lstat(path);
    if (current.ino !== old.ino || current.dev !== old.dev) throw new Error("Interaction endpoint changed");
    await unlink(path);
  } catch (error) { if (!isErrno(error, "ENOENT")) throw error; }
  let active = true;
  let branchId: string = randomUUID();
  let dispatching = false;
  let imageFrames = 0;
  let busyImages: { text: string; count: number }[] = [];
  /** The last Stop's messages in Pi's editor: the whole editor text then, and the draft that was there before. */
  let returned: { token: string; whole: string; draft: string; text?: string; images?: number } | undefined;
  /** Messages already given to a page, by Stop: the same claim can ask again after a lost answer, also after another Stop. */
  const taken = new Map<string, { claim: string; text: string }>();
  const imageInput = () => !adapter.subagent && Boolean(adapter.listModels().current?.input?.includes("image"));
  const questionnaires = new Map<string, PendingQuestion>();
  const unsupported = new Set<string>();
  let questionProtocol = false;
  let legacyProducer = false;
  const unsubscribe = [
    adapter.events.on("rpiv:ask-user:prompt", (data) => {
      if (!isObject(data)) return;
      if (data.toolCallId === undefined) { legacyProducer = true; return; }
      const pending = parsePendingQuestions([{ toolCallId: data.toolCallId, params: { questions: data.questions } }]);
      if (!pending || Buffer.byteLength(JSON.stringify(pending)) > INTERACTION_BYTE_CAP - 2048) return;
      for (const question of pending[0]!.params.questions) for (const option of question.options) delete option.preview;
      questionnaires.set(pending[0]!.toolCallId, pending[0]!);
      questionProtocol = true;
    }),
    adapter.events.on("rpiv:ask-user:blocked", (data) => {
      if (!isObject(data) || data.active !== false || typeof data.toolCallId !== "string") return;
      questionnaires.delete(data.toolCallId);
      unsupported.delete(data.toolCallId);
    }),
  ];
  const pendingQuestions = () => [...questionnaires.values()].filter(p => !unsupported.has(p.toolCallId));
  const unavailableReason = () => legacyProducer && (!adapter.subagent || adapter.uiPromptOpen()) ? "Update rpiv-ask-user-question to 2.15+ to answer from Hub"
    : unsupported.size || adapter.uiPromptOpen() && !questionnaires.size ? "This prompt can only be answered in Pi" : undefined;
  const clients = new Set<Socket>();
  const cancellations = new Set<() => void>();
  const receipts = new Map<string, { fingerprint: string; promise: Promise<InteractionResponse>; complete: boolean }>();
  const check = () => { if (!active || adapter.getPiSessionId() !== target.piSessionId) throw new Error("Session interaction unavailable"); };
  const publisher = forkPublisher(adapter, () => { check(); return branchId; });
  const mover = branchMover(adapter, { check, branchId: () => branchId, select: publisher.select, questionOpen: () => Boolean(adapter.uiPromptOpen() || questionnaires.size || unsupported.size) });
  function submitAnswer(toolCallId: string, answers: Extract<InteractionRequest, { kind: "submit-answer" }>["answers"]): Promise<Record<string, unknown> | undefined> {
    check();
    return new Promise((resolve, reject) => {
      const requestId = randomUUID();
      let finished = false;
      const finish = (value?: Record<string, unknown>, error?: Error) => {
        if (finished) return;
        finished = true; clearTimeout(timer); off(); cancellations.delete(cancel);
        if (error) reject(error); else resolve(value);
      };
      const cancel = () => finish(undefined, new Error("Session interaction unavailable"));
      const timer = setTimeout(() => finish(), INTERACTION_TIMEOUT_MS);
      const off = adapter.events.on("rpiv:ask-user:answer-result", (data) => {
        if (isObject(data) && data.requestId === requestId && typeof data.ok === "boolean") finish(data);
      });
      cancellations.add(cancel);
      try {
        check();
        adapter.events.emit("rpiv:ask-user:answer", { toolCallId, requestId, answers: answers.map(answer => ({ ...(answer.kind === "custom"
          ? { questionIndex: answer.questionIndex, text: answer.text }
          : { questionIndex: answer.questionIndex, optionIndexes: answer.kind === "option" ? [answer.optionIndex] : answer.optionIndices }),
          ...(answer.notes === undefined ? {} : { notes: answer.notes }) })) });
      } catch { finish(undefined, new Error("Session interaction unavailable")); }
    });
  }
  function disabled(pending: PendingQuestion[]): string | undefined {
    check();
    if (dispatching) return "Command dispatch in progress";
    if (!adapter.isIdle()) return "Pi is busy";
    if (adapter.hasPendingMessages()) return "Pi has queued messages";
    if (adapter.uiPromptOpen() || pending.length || unsupported.size) return "Answer the pending Pi question first";
    if (adapter.getEditorText().trim()) return "Clear the Pi editor draft first";
  }
  function stopResult(draft: string, whole: string): StopResult {
    const sentImages = busyImages;
    busyImages = [];
    if (whole === draft) return { accepted: true };
    const token = randomUUID();
    const text = !draft.trim() ? whole : whole.endsWith(`\n\n${draft}`) ? whole.slice(0, -draft.length - 2) : undefined;
    const images = text === undefined ? 0 : sentImages.filter((sent) => `\n\n${text}\n\n`.includes(`\n\n${sent.text}\n\n`)).reduce((sum, sent) => sum + sent.count, 0);
    const shown = { ...(text !== undefined && Buffer.byteLength(JSON.stringify(text)) <= RETURNED_BYTES_MAX ? { text } : {}), ...(images ? { images } : {}) };
    returned = { token, whole, draft, ...shown };
    return { accepted: true, returned: { token, ...shown } };
  }
  /** Gone once Pi's editor holds anything else: the messages were sent, edited or cleared there. */
  function returnedOffer(): ReturnedOffer | undefined {
    if (!returned || adapter.getEditorText() !== returned.whole) return undefined;
    const { token, text, images } = returned;
    return { token, ...(text === undefined ? {} : { movable: true as const }), ...(images ? { images } : {}) };
  }
  /** A caption as Pi's editor would show it. */
  const noteImages = (text: string, count: number) => { busyImages = [...busyImages, { text: editorText(text), count }].slice(-IMAGE_CAPTIONS_KEPT); };
  /** The agent works and Hub can still hold the message: its id. */
  const hold = (text: string, delivery: MessageDelivery, images: readonly ReplyImage[]) =>
    adapter.isIdle() ? undefined : adapter.held?.add({ text, delivery: delivery === "followUp" ? "followUp" : "steer", images });
  async function handle(request: InteractionRequest): Promise<InteractionResult> {
    const generation = branchId;
    const checkRequest = () => { check(); if (generation !== branchId) throw new Error("Conversation branch changed"); };
    checkRequest();
    if (adapter.subagent && !SUBAGENT_KINDS.has(request.kind)) throw new Error("Not available for a subagent");
    if (request.kind === "identify") return { piSessionId: target.piSessionId, instanceId: target.instanceId };
    const moves = request.kind === "edit-here" || request.kind === "show-version";
    if (!moves && mover.moving() && isWriteRequest(request)) throw new Error("Hub is moving this conversation; try again in a moment");
    if ((request.kind === "send-message" || request.kind === "send-images") && request.branchId !== undefined && request.branchId !== branchId) throw new Error("This conversation shows another version now; check it, then send again");
    if (request.kind === "models") {
      const { current, thinking, models } = adapter.listModels();
      return sessionModels(current, thinking, models);
    }
    if (request.kind === "set-model") {
      // Validated before anything changes: Pi clamps an unsupported level silently, Hub refuses it.
      const { current, models } = adapter.listModels();
      const same = (model?: PiModelInfo) => model?.provider === request.provider && model.id === request.model;
      // The current model is offered even outside Pi's scope, so its effort can still change.
      const chosen = models.find(same) ?? (same(current) ? current : undefined);
      if (!chosen) throw new Error(`Model ${request.provider}/${request.model} is not available in this session`);
      if (request.thinking && !thinkingLevels(chosen).includes(request.thinking)) throw new Error(`${request.model} does not support thinking ${request.thinking}`);
      if (!same(current)) {
        let switched: boolean;
        try { switched = await adapter.setModel(chosen); } catch { switched = false; }
        if (!switched) throw new Error(`No credentials for ${chosen.provider}`);
        // The model changed; if anything else moved meanwhile, the effort cannot be confirmed for it.
        try { checkRequest(); } catch { throw new Error(DELIVERY_UNCONFIRMED); }
        if (request.thinking && !same(adapter.listModels().current)) throw new Error(DELIVERY_UNCONFIRMED);
      }
      if (request.thinking) adapter.setThinkingLevel(request.thinking);
      return { accepted: true };
    }
    const forks = !adapter.subagent && supportsHistoricalFork(adapter.forkVersion ?? "");
    const movable = forks && adapter.inTree && adapter.getEntries && adapter.markBranch;
    if (request.kind === "edit-here" || request.kind === "show-version") {
      if (!movable) throw new Error(FORK_VERSION_ERROR);
      return await mover.move(request);
    }
    if (request.kind === "check-fork") { publisher.select(request); return { accepted: true }; }
    if (request.kind === "deliver-fork") {
      if (!forks) return { delivery: "unsupported" };
      if (!adapter.deliverFork || disabled(pendingQuestions()) || adapter.getEditorText()) return { delivery: "saved-not-sent" };
      const delivery = await adapter.deliverFork(request.token, request.text);
      checkRequest();
      return { delivery };
    }
    if (request.kind === "prepare-fork") return publisher.prepare(request);
    if (request.kind === "publish-fork") { await publisher.publish(request.handle); return { accepted: true }; }
    if (request.kind === "read") {
      if (request.branchId !== undefined && request.branchId !== branchId) throw new Error("Conversation branch changed");
      const branch = [...adapter.getBranch()];
      checkRequest();
      const page = readConversation(branch, { forks, ...(movable ? { versions: promptVersions(adapter.getEntries!(), branch) } : {}), notice: adapter.subagent ? undefined : conversationNotice(adapter.turnEnd?.()), branchId: generation, before: request.before, limit: request.limit, ...(request.tools ? { tools: true, cwd: adapter.cwd, toolMs: adapter.toolMs, toolSoFar: adapter.toolSoFar } : {}), ...(request.live ? { live: true } : {}) });
      // The reader already holds this newest page: answer without the items, so nothing large is serialised.
      const result: ConversationRead = request.since === conversationToken(page) ? { branchId: page.branchId, revision: page.revision, unchanged: true } : page;
      const live = request.live && request.before === undefined ? liveText(branch, adapter.writing?.()) : undefined;
      if (!live) return result;
      // The page comes first; the text so far takes what the frame has left, up to a message's own limit.
      const room = INTERACTION_BYTE_CAP - Buffer.byteLength(JSON.stringify({ version: 1, id: request.id, ...target, ok: true, result })) - 1 - LIVE_FIELD_BYTES;
      const text = boundedPreview(live.text, Math.min(ITEM_BYTES, room));
      return text ? { ...result, live: { at: live.at, text, ...(text.length < live.text.length ? { truncated: true as const } : {}) } } : result;
    }
    if (request.kind === "picture") {
      const picture = conversationPicture(adapter.getBranch(), request.entryId, request.index);
      checkRequest();
      if (!picture) throw new Error("Picture unavailable");
      return picture;
    }
    if (request.kind === "tool") {
      if (request.branchId !== branchId) throw new Error("Conversation branch changed");
      const detail = toolDetail(adapter.getBranch(), request.call);
      checkRequest();
      if (!detail) throw new Error("Tool call unavailable");
      return detail;
    }
    if (request.kind === "widget") {
      if (request.branchId !== branchId) throw new Error("Conversation branch changed");
      const markup = drawnMarkup(adapter.getBranch(), request.call);
      checkRequest();
      if (markup === undefined) throw new Error("Drawing unavailable");
      return { markup };
    }
    if (request.kind === "state") {
      const pending = structuredClone(pendingQuestions());
      const state: SessionInteractionState = { answerChannel: "rpiv-events", questionProtocol, pending, questionUnavailableReason: unavailableReason(), shortcutDisabledReason: disabled(pending), messageDelivery: adapter.isIdle() ? "idle" : "busy", ...(imageInput() ? { imageInput: true as const } : {}), ...(!adapter.subagent && adapter.eventAt?.() !== undefined ? { eventAt: adapter.eventAt!() } : {}), ...(request.live && adapter.thinking?.() ? { thinking: true as const } : {}), ...(returnedOffer() ? { returned: returnedOffer() } : {}), ...(adapter.subagent ? { takesWrites: true as const } : {}), ...(movable ? { editHere: mover.refusal() ? { unavailable: mover.refusal() } : {} } : {}) };
      // Include the full response envelope, including the caller's ID, in the preview budget.
      let budget = INTERACTION_BYTE_CAP - Buffer.byteLength(JSON.stringify({ version: 1, id: request.id, ...target, ok: true, result: state })) - 1;
      const branch = adapter.getBranch();
      checkRequest();
      // Skills follow the questionnaire, whole entries only, so a near-cap questionnaire drops skills rather than failing.
      const skills: SessionSkill[] = [];
      let skillBytes = Buffer.byteLength(',"skills":[]');
      for (const skill of loadedSkills(adapter.getCommands()).slice(0, SKILL_LIST_MAX)) {
        const bytes = Buffer.byteLength(JSON.stringify(skill)) + (skills.length ? 1 : 0);
        if (skillBytes + bytes > budget) break;
        skills.push(skill);
        skillBytes += bytes;
      }
      if (skills.length) { state.skills = skills; budget -= skillBytes; }
      for (const request of pending) {
        const args = questionCallArguments(branch, request.toolCallId);
        const sources = args?.questions;
        if (!Array.isArray(sources)) continue;
        request.params.questions.forEach((question, qi) => {
          const source = sources[qi];
          if (!isObject(source) || source.question !== question.question || !Array.isArray(source.options)) return;
          const options = source.options;
          question.options.forEach((option, oi) => {
            const original = options[oi];
            if (!isObject(original) || original.label !== option.label || typeof original.preview !== "string") return;
            const preview = boundedPreview(original.preview, Math.min(OPTION_PREVIEW_BYTE_CAP, budget - 11));
            if (preview === undefined) return;
            option.preview = preview;
            budget -= Buffer.byteLength(JSON.stringify(preview)) + 11;
          });
        });
      }
      /** Adds a field with its name and comma, whole or not at all. */
      const add = <K extends keyof SessionInteractionState>(key: K, value: SessionInteractionState[K]): boolean => {
        const bytes = Buffer.byteLength(JSON.stringify({ [key]: value })) - 1;
        if (value === undefined || bytes > budget) return false;
        state[key] = value;
        budget -= bytes;
        return true;
      };
      // The questionnaire comes first, then your prompt's short line; the latest message takes what the frame has left.
      // A subagent's prompt is its parent's task, which goes on its own.
      const { lastPrompt, lastPromptAt, lastMessage, lastMessageAt, writing, turn, previousMessage, drawings } = lastWords(branch, generation, LAST_MESSAGE_CHARS, request.live ? liveText(branch, adapter.writing?.()) : undefined);
      if (!adapter.subagent && add("lastPrompt", lastPrompt)) add("lastPromptAt", lastPromptAt);
      const queued = !adapter.queued ? undefined : queuedMessages(adapter.queued(), budget - QUEUED_FIELD_BYTES);
      if (queued) add("queued", queued);
      if (!adapter.subagent) add("call", adapter.runningCall?.());
      if (!adapter.subagent) add("drawings", drawings);
      if (adapter.subagent) add("task", firstTask(branch));
      /** The text cut to what is left beside `name` and the marks around it. */
      const fitted = (text: string, name: string) => boundedPreview(text, budget - Buffer.byteLength(name));
      const message = lastMessage && fitted(lastMessage, `"lastMessage":,${writing ? '"writing":true,' : ""}`);
      if (message && add("lastMessage", message)) {
        if (writing) add("writing", writing);
        add("lastMessageAt", lastMessageAt);
        add("turn", turn);
      }
      const earlier = !adapter.subagent && previousMessage && fitted(previousMessage.text, '"previousMessage":{"text":,"at":0000000000000},');
      if (earlier) add("previousMessage", { ...previousMessage, text: earlier });
      return state;
    }
    if (request.kind === "submit-answer") {
      if (unsupported.has(request.toolCallId)) throw new Error("This prompt can only be answered in Pi");
      if (!questionnaires.has(request.toolCallId)) throw new Error("Question stale; answered elsewhere or closed");
      let reply: Record<string, unknown> | undefined;
      try { reply = await submitAnswer(request.toolCallId, request.answers); }
      finally { checkRequest(); }
      if (!reply) throw new Error(DELIVERY_UNCONFIRMED);
      if (reply.ok === true) { questionnaires.delete(request.toolCallId); return { accepted: true }; }
      if (reply.code === "not_found") {
        questionnaires.delete(request.toolCallId);
        throw new Error("Question stale; answered elsewhere or closed");
      }
      if (reply.code === "unsupported_host") {
        unsupported.add(request.toolCallId);
        throw new Error("This prompt can only be answered in Pi");
      }
      throw new Error(`Answer rejected: ${typeof reply.reason === "string" ? reply.reason : String(reply.code)}`);
    }
    if (request.kind === "stop") {
      if (adapter.isIdle()) throw new Error("Pi is not working");
      // Pi's abort puts every queued message, also ones typed there, before the draft in its editor, at once.
      const draft = adapter.getEditorText();
      adapter.abort();
      return stopResult(draft, adapter.getEditorText());
    }
    if (request.kind === "read-queued") {
      const message = adapter.held?.get(request.message);
      if (!message) throw new Error(adapter.held?.why(request.message) ?? "Not available in this session");
      return { text: message.text };
    }
    if (request.kind === "change-queued") {
      const { held } = adapter;
      if (!held) throw new Error("Not available in this session");
      const { message: id } = request;
      const message = held.get(id);
      if (request.change === "restore") {
        // Sent to an idle agent it would start a run.
        if (adapter.isIdle() || adapter.compacting()) throw new Error(HELD_IDLE);
        if (!held.restore(id)) throw new Error(held.why(id));
        return { accepted: true };
      }
      if (!message) throw new Error(held.why(id));
      const caption = request.change === "edit" && message.images.length ? captionError(request.text) : undefined;
      if (caption) throw new Error(caption);
      if (request.change === "edit") { held.edit(id, request.text); if (message.images.length) noteImages(request.text, message.images.length); }
      else if (request.change === "move") held.move(id, request.delivery);
      else { held.remove(id); return { accepted: true, text: message.text }; }
      return { accepted: true };
    }
    if (request.kind === "take-back") {
      const given = taken.get(request.token);
      if (given && given.claim !== request.claim) throw new Error(RETURNED_MOVED);
      if (given) return { accepted: true, text: given.text };
      if (returned?.token !== request.token || returned.text === undefined) throw new Error(RETURNED_UNKNOWN);
      if (adapter.getEditorText() !== returned.whole) throw new Error(RETURNED_CHANGED);
      adapter.setEditorText(returned.draft);
      const { text } = returned;
      taken.set(request.token, { claim: request.claim, text });
      if (taken.size > TAKEN_KEPT) taken.delete(taken.keys().next().value!);
      returned = undefined;
      return { accepted: true, text };
    }
    if ((request.kind === "send-message" || request.kind === "send-images") && adapter.compacting()) throw new Error(COMPACTING);
    if (request.kind === "send-images") {
      if (request.delivery === "send" && !adapter.isIdle()) throw new Error("Pi started working; choose Steer now or Queue for later");
      // The model is read at dispatch: one switched since the page loaded may not take images.
      if (!imageInput()) throw new Error(IMAGES_UNAVAILABLE);
      checkRequest();
      if (!adapter.isIdle()) noteImages(request.text, request.images.length);
      const message = hold(request.text, request.delivery, request.images);
      if (message) return { accepted: true, message };
      // Every block in one message, the caption literal: never a command, skill or template.
      adapter.sendUserMessage([{ type: "text", text: request.text }, ...request.images.map(({ mimeType, data }) => ({ type: "image" as const, data, mimeType }))], {
        deliverAs: request.delivery === "followUp" ? "followUp" : "steer", expandPromptTemplates: false,
      });
      return { accepted: true };
    }
    if (request.kind === "send-message") {
      const builtIn = /^\/(compact|reload)(?:\s+([\s\S]*))?$/.exec(request.text.trim());
      if (adapter.subagent && builtIn?.[1] === "reload") throw new Error("Run /reload in Pi; it cannot run from this page");
      // An extension command of the same name is the user's own, and runs as any command does; not in a subagent.
      if (builtIn && (adapter.subagent || !adapter.getCommands().some((command) => command.name === builtIn[1]))) {
        if (!adapter.isIdle()) throw new Error(`/${builtIn[1]} runs only while Pi is idle`);
        checkRequest();
        if (builtIn[1] === "compact") {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, COMPACT_REFUSAL_WAIT_MS);
            adapter.compact(builtIn[2]?.trim() || undefined, {
              onComplete: () => { clearTimeout(timer); resolve(); },
              onError: (error) => { clearTimeout(timer); reject(error); },
            });
          });
        } else if (builtIn[2]?.trim()) throw new Error("/reload takes no arguments");
        // Reload closes this bridge: answer first.
        else setTimeout(() => { if (active && adapter.isIdle()) adapter.reload(); }, RELOAD_DELAY_MS);
        return { accepted: true };
      }
      if (request.delivery === "send" && !adapter.isIdle()) throw new Error("Pi started working; choose Steer now or Queue for later");
      checkRequest();
      const message = hold(request.text, request.delivery, []);
      if (message) return { accepted: true, message };
      const resting = adapter.subagent && adapter.isIdle();
      const asked = () => adapter.getBranch().filter((entry) => isObject(entry) && isObject(entry.message) && entry.message.role === "user").length;
      const before = resting ? asked() : 0;
      adapter.sendUserMessage(request.text, {
        deliverAs: request.delivery === "followUp" ? "followUp" : "steer",
        // Busy messages are text, so slash commands cannot bypass the chosen queue. A loaded skill no extension
        // command shadows (checked now, not when the draft began) only becomes the skill's text in that queue.
        expandPromptTemplates: request.delivery === "send" && !adapter.subagent || queuedSkill(request.text, adapter.getCommands()),
      });
      if (resting) {
        await new Promise((resolve) => setTimeout(resolve, SUBAGENT_CLOSE_MS));
        if (!active || adapter.isIdle() && asked() === before) throw new Error(DELIVERY_UNCONFIRMED);
      }
      return { accepted: true };
    }
    const shortcuts = await effectiveDashboardShortcuts(adapter.env);
    const shortcut = shortcuts.find((s) => s.key === request.key);
    if (!shortcut || shortcut.send !== request.expectedSend) throw new Error("Configured command changed or unavailable");
    const pending = pendingQuestions();
    checkRequest();
    const reason = disabled(pending);
    if (reason) throw new Error(reason);
    dispatching = true;
    try { check(); adapter.sendUserMessage(shortcut.send, { expandPromptTemplates: true }); }
    catch { dispatching = false; throw new Error("Pi command dispatch unavailable"); }
    return { accepted: true };
  }
  const server = createServer((socket) => {
    clients.add(socket);
    const timer = setTimeout(() => socket.destroy(), INTERACTION_TIMEOUT_MS);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => { clearTimeout(timer); clients.delete(socket); });
    let chunks: Buffer[] = [];
    let size = 0;
    let received = false;
    // A frame past the ordinary cap is admitted only when it starts as an image frame and a slot is free; the slot is
    // released when the connection closes, on every path, including the connection timeout.
    let imageSlot = false;
    socket.on("close", () => { if (imageSlot) { imageSlot = false; imageFrames--; } });
    socket.on("data", (chunk: Buffer) => {
      if (received) return;
      const newline = chunk.indexOf(10);
      const end = newline < 0 ? chunk.length : newline;
      if (size + end > INTERACTION_BYTE_CAP && !imageSlot) {
        const head = Buffer.concat([...chunks, chunk]).subarray(0, IMAGE_PREFIX.length);
        if (adapter.subagent || !head.equals(IMAGE_PREFIX) || imageFrames >= IMAGE_FRAMES_IN_FLIGHT) { socket.destroy(); return; }
        imageSlot = true;
        imageFrames++;
      }
      if (size + end > IMAGE_FRAME_CAP) { socket.destroy(); return; }
      chunks.push(newline < 0 ? chunk : chunk.subarray(0, newline));
      size += end;
      if (newline < 0) return;
      received = true;
      let request: InteractionRequest | undefined;
      try { request = parseInteractionRequest(JSON.parse(Buffer.concat(chunks, size).toString("utf8"))); } catch {}
      chunks = [];
      // The prefix only admits the buffer; a repeated `kind` must not carry another request past the ordinary cap.
      if (!request || imageSlot && request.kind !== "send-images") { socket.destroy(); return; }
      const identity = { version: 1 as const, id: request.id, ...target };
      const failure = (error: string): InteractionResponse => ({ ...identity, ok: false, error });
      const cap = responseCap(request);
      const send = (response: InteractionResponse) => {
        if (socket.destroyed) return;
        let frame = JSON.stringify(response) + "\n";
        if (Buffer.byteLength(frame) > cap) frame = JSON.stringify(failure("Interaction response too large")) + "\n";
        socket.end(frame);
      };
      if (request.kind === "identify") {
        // Named by the managed id alone; it carries the identity and nothing else.
        const reply = request.managedId === target.managedId ? Promise.resolve().then(() => handle(request!)).then((result) => ({ ...identity, ok: true as const, result }), (error: unknown) => failure(error instanceof Error ? error.message.slice(0, 500) : "Session interaction unavailable"))
          : Promise.resolve(failure("Session interaction unavailable"));
        void reply.then(send);
        return;
      }
      if (!sameInteractionTarget(request, target)) {
        const original = { version: 1 as const, id: request.id, managedId: request.managedId, piSessionId: request.piSessionId, instanceId: request.instanceId };
        if (request.kind === "deliver-fork") send({ ...original, ok: true, result: { delivery: "saved-not-sent" } });
        else send({ ...original, ok: false, error: "Session interaction unavailable" });
        return;
      }
      const write = isWriteRequest(request);
      // A fixed-size digest: a receipt never holds a request's text or images.
      const fingerprint = createHash("sha256").update(JSON.stringify(request)).digest("base64");
      const existing = receipts.get(request.id);
      if (existing) { if (existing.fingerprint !== fingerprint) send(failure("Request ID already used")); else void existing.promise.then(send); return; }
      if (write && receipts.size >= 128) {
        const oldest = [...receipts].find(([, receipt]) => receipt.complete);
        if (!oldest) { send(failure("Session interaction busy")); return; }
        receipts.delete(oldest[0]);
      }
      // Schedule after recording the receipt, including re-entrant duplicate requests.
      const promise: Promise<InteractionResponse> = Promise.resolve().then(() => handle(request!)).then(
        (result) => ({ ...identity, ok: true as const, result }),
        (error: unknown) => failure(error instanceof Error && !error.message.includes("stale after session replacement or reload")
          ? error.message.slice(0, 500) : "Session interaction unavailable"),
      );
      if (write) {
        const receipt = { fingerprint, promise, complete: false };
        receipts.set(request.id, receipt);
        void promise.then(() => { receipt.complete = true; });
      }
      void promise.then(send);
    });
  });
  try {
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(path, () => { server.off("error", reject); resolve(); }); });
  } catch (error) { for (const off of unsubscribe) off(); throw error; }
  let owned;
  try {
    await chmod(path, 0o600);
    owned = await lstat(path);
  } catch (error) {
    active = false;
    for (const off of unsubscribe) off();
    for (const client of clients) client.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw error;
  }
  return {
    target,
    branchChanged() { branchId = randomUUID(); publisher.clear(); questionnaires.clear(); unsupported.clear(); for (const cancel of cancellations) cancel(); },
    lifecycleChanged() { dispatching = false; },
    async close() {
      if (!active) return;
      active = false;
      publisher.clear();
      for (const off of unsubscribe) off();
      for (const cancel of cancellations) cancel();
      for (const client of clients) client.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      try { const current = await lstat(path); if (current.ino === owned.ino && current.dev === owned.dev) await unlink(path); }
      catch (error) { if (!isErrno(error, "ENOENT")) throw error; }
      receipts.clear();
    },
  };
}
