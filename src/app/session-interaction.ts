import { randomUUID } from "node:crypto";
import type { ManagedSession, RuntimeSession } from "../core/types.js";
import type { ConversationPage, ConversationRead, Picture, ToolDetail } from "../core/conversation.js";
import { FORK_VERSION_ERROR, requestSessionInteraction, type ForkDelivery, type ForkPreparation, type ForkSelection, type AnswerInput, type InteractionIdentity, type InteractionRequest, type InteractionTarget, type MessageDelivery, type MessageSent, type MoveResult, type QueuedChange, type QueuedChanged, type ReplyImage, type SessionInteractionState, type SessionModels, type StopResult, type TakenBack, type ThinkingLevelName } from "../core/session-interaction.js";
export type { AnswerInput, InteractionTarget, PendingQuestion, SessionInteractionState } from "../core/session-interaction.js";

export function interactionTarget(session: RuntimeSession): InteractionTarget | undefined {
  if (session.kind === "subagent" || !session.piSessionId || !session.interaction || session.status === "stopped" || session.status === "error") return;
  return { managedId: session.id, piSessionId: session.piSessionId, instanceId: session.interaction.instanceId };
}
const envelope = (target: InteractionTarget) => ({ ...target, version: 1 as const, id: randomUUID() });
export async function loadSessionInteractionState(target: InteractionTarget): Promise<SessionInteractionState> {
  return await requestSessionInteraction({ ...envelope(target), kind: "state", live: true }) as SessionInteractionState;
}
/** With `since`, the answer may be unchanged instead of a page; without it, it is always a page. */
export async function loadSessionConversation(target: InteractionTarget, options?: { before?: string; branchId?: string; limit?: number; tools?: true; live?: true }): Promise<ConversationPage>;
export async function loadSessionConversation(target: InteractionTarget, options?: { before?: string; branchId?: string; limit?: number; since?: string; tools?: true; live?: true }): Promise<ConversationRead>;
export async function loadSessionConversation(target: InteractionTarget, options: { before?: string; branchId?: string; limit?: number; since?: string; tools?: true; live?: true } = {}): Promise<ConversationRead> {
  return await requestSessionInteraction({ ...envelope(target), kind: "read", ...options }) as ConversationRead;
}
/** One picture of a message the page shows. */
export async function loadSessionPicture(target: InteractionTarget, entryId: string, index: number): Promise<Picture> {
  return await requestSessionInteraction({ ...envelope(target), kind: "picture", entryId, index }) as Picture;
}
/** One tool call of the conversation a reader shows, with its output, read only when they open it. */
export async function loadSessionTool(target: InteractionTarget, branchId: string, call: string): Promise<ToolDetail> {
  return await requestSessionInteraction({ ...envelope(target), kind: "tool", branchId, call }) as ToolDetail;
}
/** What one drawing of that conversation draws. */
export async function loadSessionDrawing(target: InteractionTarget, branchId: string, call: string): Promise<string> {
  return (await requestSessionInteraction({ ...envelope(target), kind: "widget", branchId, call }) as { markup: string }).markup;
}
export async function checkForkSelection(target: InteractionTarget, { branchId, entryId, forkToken }: ForkSelection): Promise<void> {
  await requestSessionInteraction({ ...envelope(target), kind: "check-fork", branchId, entryId, forkToken });
}
/** Edit a prompt in place, or show another version of it. Only the bridge's own word, or a bridge that is not there, says that nothing was sent. */
async function moveConversation(request: Extract<InteractionRequest, { kind: "edit-here" | "show-version" }>): Promise<MoveResult> {
  try { return await requestSessionInteraction(request) as MoveResult; }
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return reason === "Session interaction unavailable" || reason === FORK_VERSION_ERROR ? { delivery: "refused", reason } : { delivery: "unconfirmed" };
  }
}
export const editPromptHere = (target: InteractionTarget, { branchId, entryId, forkToken }: ForkSelection, text: string): Promise<MoveResult> =>
  moveConversation({ ...envelope(target), kind: "edit-here", branchId, entryId, forkToken, text });
export const showPromptVersion = (target: InteractionTarget, branchId: string, entryId: string): Promise<MoveResult> =>
  moveConversation({ ...envelope(target), kind: "show-version", branchId, entryId });
export async function prepareHistoricalFork(target: InteractionTarget, { branchId, entryId, forkToken }: ForkSelection, submissionId: string, childId: string): Promise<ForkPreparation> {
  return await requestSessionInteraction({ ...envelope(target), kind: "prepare-fork", branchId, entryId, forkToken, submissionId, childId }) as ForkPreparation;
}
export async function publishHistoricalFork(target: InteractionTarget, handle: string): Promise<void> {
  await requestSessionInteraction({ ...envelope(target), kind: "publish-fork", handle });
}
/** Retry only discovery. Once we hand off the edit, a lost acknowledgement is not a reason to resend. */
export async function deliverHistoricalFork(child: ManagedSession, token: string, text: string, recheck: () => Promise<void>): Promise<ForkDelivery> {
  if (!child.forkOrigin || child.forkOrigin.piSessionId !== child.piSessionId) return "saved-not-sent";
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const bridge = await identifySession(child.id, 500).catch(() => undefined);
    if (!bridge) { await new Promise(resolve => setTimeout(resolve, 100)); continue; }
    if (bridge.piSessionId !== child.piSessionId) return "saved-not-sent";
    try { await recheck(); } catch { return "saved-not-sent"; }
    const request = { managedId: child.id, ...bridge, version: 1 as const, id: child.forkOrigin.submissionId, kind: "deliver-fork" as const, token, text };
    const result = await requestSessionInteraction(request).catch(() => undefined);
    return result && "delivery" in result ? result.delivery as ForkDelivery : "unconfirmed";
  }
  return "saved-not-sent";
}
export async function submitSessionAnswer(target: InteractionTarget, toolCallId: string, answers: AnswerInput[]): Promise<void> {
  await requestSessionInteraction({ ...envelope(target), kind: "submit-answer", toolCallId, answers });
}
/** With images, the caption and images go as one `send-images` request, which an older bridge refuses whole. */
export async function sendSessionMessage(target: InteractionTarget, text: string, delivery: MessageDelivery, images?: ReplyImage[], branchId?: string): Promise<MessageSent> {
  const message = { ...envelope(target), text, delivery, ...(branchId === undefined ? {} : { branchId }) };
  return await requestSessionInteraction(images ? { ...message, kind: "send-images", images } : { ...message, kind: "send-message" }) as MessageSent;
}
export async function stopSessionRun(target: InteractionTarget): Promise<StopResult> {
  return await requestSessionInteraction({ ...envelope(target), kind: "stop" }) as StopResult;
}
export async function takeBackMessages(target: InteractionTarget, token: string, claim: string): Promise<TakenBack> {
  return await requestSessionInteraction({ ...envelope(target), kind: "take-back", token, claim }) as TakenBack;
}
/** The whole text of a waiting message Hub still holds. */
export async function readQueuedMessage(target: InteractionTarget, message: string): Promise<string> {
  return (await requestSessionInteraction({ ...envelope(target), kind: "read-queued", message }) as { text: string }).text;
}
export async function changeQueuedMessage(target: InteractionTarget, message: string, change: QueuedChange): Promise<QueuedChanged> {
  return await requestSessionInteraction({ ...envelope(target), kind: "change-queued", message, ...change }) as QueuedChanged;
}
export async function runSessionShortcut(target: InteractionTarget, key: string, expectedSend: string): Promise<void> {
  const request: InteractionRequest = { ...envelope(target), kind: "run-shortcut", key, expectedSend };
  await requestSessionInteraction(request);
}
export async function loadSessionModels(target: InteractionTarget): Promise<SessionModels> {
  return await requestSessionInteraction({ ...envelope(target), kind: "models" }) as SessionModels;
}
export async function setSessionModel(target: InteractionTarget, choice: { provider: string; model: string; thinking?: ThinkingLevelName }): Promise<void> {
  await requestSessionInteraction({ ...envelope(target), kind: "set-model", ...choice });
}
/** The bridge's identity from the managed id alone, for a subagent whose heartbeat names no bridge. */
export async function identifySession(managedId: string, timeoutMs?: number): Promise<InteractionIdentity> {
  return await requestSessionInteraction({ version: 1, id: randomUUID(), managedId, kind: "identify" }, process.env, timeoutMs) as InteractionIdentity;
}
