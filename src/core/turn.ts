import { isObject } from "./atomic-json.js";
import { plainTerminalText, cutText } from "./terminal-text.js";
import type { Heartbeat, RuntimeSession, SessionTurn, TurnEnd } from "./types.js";

const REASON_MAX = 240;
const ID_MAX = 1_024;
type RecordValue = Record<string, unknown>;

/** One plain line that says why a provider refused, taken out of a JSON error when it holds one. */
export function failureReason(message: unknown): string | undefined {
  if (typeof message !== "string") return undefined;
  const text = plainTerminalText(readableError(message));
  return text ? cutText(text, REASON_MAX - 1) : undefined;
}

function readableError(message: string): string {
  const from = message.indexOf("{");
  const to = message.lastIndexOf("}");
  if (from < 0 || to < from) return message;
  let value: unknown;
  try { value = JSON.parse(message.slice(from, to + 1)); } catch { return message; }
  // `{ error: { message } }`, `{ error }` or `{ message }`; some providers wrap a second JSON error in the message.
  const inner = isObject(value) ? value.error ?? value.message : undefined;
  const said = isObject(inner) ? inner.message : inner;
  return typeof said === "string" && said.trim() ? readableError(said) : message;
}

export function parseTurn(value: unknown): SessionTurn | undefined {
  if (!isObject(value)) return undefined;
  const id = (key: "toolCallId" | "requestId") => {
    const text = value[key];
    return typeof text === "string" && text && text.length <= ID_MAX ? { [key]: text } : {};
  };
  if (value.kind === "open") return { kind: "open", ...id("toolCallId") };
  if (value.kind === "failed") {
    const reason = typeof value.reason === "string" ? cutText(plainTerminalText(value.reason), REASON_MAX) : "";
    return { kind: "failed", ...(reason ? { reason } : {}) };
  }
  if (value.kind === "interrupted" && (value.what === "question" || value.what === "turn")) {
    return { kind: "interrupted", what: value.what, ...(value.what === "question" ? { ...id("toolCallId"), ...id("requestId") } : {}) };
  }
  return undefined;
}

/**
 * How the last turn stands when Pi starts on a conversation. Only this managed session's own last heartbeat for the same
 * conversation can say that a run was cut off or failed; the branch only confirms it. In doubt nothing is marked.
 */
export function resumedTurn(previous: Heartbeat | undefined, piSessionId: string | undefined, branch: readonly unknown[]): TurnEnd | undefined {
  const turn = previous?.turn;
  if (!turn || !piSessionId || previous.piSessionId !== piSessionId) return undefined;
  const messages = branch.flatMap((entry) => isObject(entry) && entry.type === "message" && isObject(entry.message) ? [entry.message] : []);
  const last = messages.filter((message) => message.role === "user" || message.role === "assistant").at(-1);
  if (!last) return undefined;
  if (turn.kind === "failed") return last.stopReason === "error" ? turn : undefined;
  const { toolCallId } = turn.kind === "open" || turn.what === "question" ? turn as { toolCallId?: string } : {};
  if (toolCallId && asks(last, toolCallId) && !messages.some((message) => message.role === "toolResult" && message.toolCallId === toolCallId)) {
    const attention = previous.context?.attention;
    const requestId = turn.kind === "interrupted" ? turn.requestId : attention?.kind === "question" ? attention.requestId : undefined;
    return { kind: "interrupted", what: "question", toolCallId, ...(requestId ? { requestId } : {}) };
  }
  if (turn.kind === "interrupted" && turn.what === "question") return undefined;
  // The reply was recorded, or you had stopped it: only its end was not reported.
  return ["stop", "length", "aborted"].includes(String(last.stopReason)) ? undefined : { kind: "interrupted", what: "turn" };
}

const asks = (message: RecordValue, toolCallId: string) => Array.isArray(message.content)
  && message.content.some((block) => isObject(block) && block.type === "toolCall" && block.id === toolCallId);

/** How the turn ended when it did not finish; nothing while one is still open. */
export const unfinishedTurn = (turn: SessionTurn | undefined): TurnEnd | undefined => turn?.kind === "open" ? undefined : turn;

type TurnFields = Pick<RuntimeSession, "status" | "turnEnd">;
/** How the last turn ended, while nothing runs: a failure or an interruption, never a finished turn. */
export const turnEndOf = (session: TurnFields): TurnEnd | undefined =>
  session.status === "waiting" || session.status === "idle" ? session.turnEnd : undefined;
/** The last turn died on an error. The session still lives, so its status stays waiting or idle and every action works. */
export const failedTurn = (session: TurnFields): Extract<TurnEnd, { kind: "failed" }> | undefined => {
  const end = turnEndOf(session);
  return end?.kind === "failed" ? end : undefined;
};

/** The request is the question that died with its Pi: nothing can answer it any more, and the row says so itself. */
export const requestCutOff = (session: TurnFields, requestId: string | undefined): boolean => {
  const end = turnEndOf(session);
  return requestId !== undefined && end?.kind === "interrupted" && end.requestId === requestId;
};

/** The one wording both surfaces show for such an end: a word, and what is known about it. */
export function turnEndWords(end: TurnEnd): { word: string; detail: string } {
  if (end.kind === "failed") return { word: "Turn failed", detail: end.reason ?? "no reason given" };
  return { word: "Interrupted", detail: end.what === "question" ? "question not answered" : "turn did not finish" };
}

/** Those words as one line. */
export const turnEndLine = (end: TurnEnd): string => { const { word, detail } = turnEndWords(end); return `${word} \u00b7 ${detail}`; };

/** What closes the conversation after such an end. Not a message: it is never written to the history. */
export interface ConversationNotice { kind: "failed" | "interrupted"; title: string; text?: string; toolCallId?: string }
export function conversationNotice(end: TurnEnd | undefined): ConversationNotice | undefined {
  if (!end) return undefined;
  if (end.kind === "failed") return { kind: "failed", title: turnEndWords(end).word, ...(end.reason ? { text: end.reason } : {}) };
  return end.what === "question"
    ? { kind: "interrupted", title: "Not answered", text: "The session restarted. Reply to continue.", ...(end.toolCallId ? { toolCallId: end.toolCallId } : {}) }
    : { kind: "interrupted", title: "Interrupted", text: "The turn did not finish because the session restarted. Reply to continue." };
}

export function validNotice(value: unknown): value is ConversationNotice {
  return isObject(value) && (value.kind === "failed" || value.kind === "interrupted") && typeof value.title === "string"
    && (value.text === undefined || typeof value.text === "string") && (value.toolCallId === undefined || typeof value.toolCallId === "string");
}
