import { randomUUID } from "node:crypto";
import type { RuntimeSession } from "../core/types.js";
import type { ConversationPage, ConversationRead } from "../core/conversation.js";
import { requestSessionInteraction, type AnswerInput, type InteractionIdentity, type InteractionRequest, type InteractionTarget, type MessageDelivery, type ReplyImage, type SessionInteractionState, type SessionModels, type ThinkingLevelName } from "../core/session-interaction.js";
export type { AnswerInput, InteractionTarget, PendingQuestion, SessionInteractionState } from "../core/session-interaction.js";

export function interactionTarget(session: RuntimeSession): InteractionTarget | undefined {
  if (session.kind === "subagent" || !session.piSessionId || !session.interaction || session.status === "stopped" || session.status === "error") return;
  return { managedId: session.id, piSessionId: session.piSessionId, instanceId: session.interaction.instanceId };
}
const envelope = (target: InteractionTarget) => ({ ...target, version: 1 as const, id: randomUUID() });
export async function loadSessionInteractionState(target: InteractionTarget): Promise<SessionInteractionState> {
  return await requestSessionInteraction({ ...envelope(target), kind: "state" }) as SessionInteractionState;
}
/** With `since`, the answer may be unchanged instead of a page; without it, it is always a page. */
export async function loadSessionConversation(target: InteractionTarget, options?: { before?: string; branchId?: string; limit?: number; tools?: true }): Promise<ConversationPage>;
export async function loadSessionConversation(target: InteractionTarget, options?: { before?: string; branchId?: string; limit?: number; since?: string; tools?: true }): Promise<ConversationRead>;
export async function loadSessionConversation(target: InteractionTarget, options: { before?: string; branchId?: string; limit?: number; since?: string; tools?: true } = {}): Promise<ConversationRead> {
  return await requestSessionInteraction({ ...envelope(target), kind: "read", ...options }) as ConversationRead;
}
export async function submitSessionAnswer(target: InteractionTarget, toolCallId: string, answers: AnswerInput[]): Promise<void> {
  await requestSessionInteraction({ ...envelope(target), kind: "submit-answer", toolCallId, answers });
}
/** With images, the caption and images go as one `send-images` request, which an older bridge refuses whole. */
export async function sendSessionMessage(target: InteractionTarget, text: string, delivery: MessageDelivery, images?: ReplyImage[]): Promise<void> {
  await requestSessionInteraction(images ? { ...envelope(target), kind: "send-images", text, images, delivery } : { ...envelope(target), kind: "send-message", text, delivery });
}
export async function stopSessionRun(target: InteractionTarget): Promise<void> {
  await requestSessionInteraction({ ...envelope(target), kind: "stop" });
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
