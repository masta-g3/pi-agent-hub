// Replies the phone shows before Pi records them. Pure data, so Node can test it.
// The transcript merge itself is shared with the dashboard: see src/core/transcript.ts, served at /transcript.js.
// The prompt parser is shared with the bridge: see src/core/prompt.ts, served at /prompt.js.

const collapse = (text) => text.trim().replace(/\s+/gu, " ");

/**
 * Replies shown before Pi recorded them, minus the ones a newly recorded user message replaces.
 * A reply to an idle agent is the next user message whatever its text, because Pi may expand it;
 * a steered or queued reply is recorded as typed. Each message retires one reply, oldest first.
 */
export function settleSent(sent, appended) {
  let remaining = sent;
  for (const item of appended) {
    if (item.role !== "user") continue;
    const text = collapse(item.text);
    // The reply with this exact text first, so a retry's record does not retire an earlier, different reply.
    // Pi adds a note under a caption when it resizes the picture.
    let index = remaining.findIndex((reply) => collapse(reply.text) === text || reply.images && item.text.trim().startsWith(`${reply.text.trim()}\n\n[Image`));
    if (index === -1) index = remaining.findIndex((reply) => reply.delivery === "send");
    if (index !== -1) remaining = remaining.filter((_, at) => at !== index);
  }
  return remaining;
}

/**
 * Messages waiting in Pi's queue that this page does not show already: each of its own replies, and each message Pi
 * recorded in this same read, stands for one with the same line (`label`).
 */
export function waitingTurns(messages, sent, appended, label) {
  const own = sent.filter((reply) => reply.delivery !== "send" && reply.status !== "returned");
  // A reply Hub still holds is known by its id, whatever its words are now; any other stands for one with its line.
  const held = new Set(messages.map((message) => message.id).filter(Boolean));
  const mine = new Set(own.map((reply) => reply.message).filter((id) => held.has(id)));
  const shown = [...own.filter((reply) => !mine.has(reply.message)), ...appended.filter((item) => item.role === "user")].map((item) => label(item.text));
  return messages.filter((message) => {
    if (mine.has(message.id)) return false;
    const at = shown.indexOf(message.text);
    if (at >= 0) shown.splice(at, 1);
    return at < 0;
  });
}

/**
 * This page's steered and queued replies against what waits in Pi (`queued`, absent from an older bridge). One that was
 * seen waiting and is gone in two reads in a row, without a record, went back to Pi's editor or was changed there: the
 * page no longer says Queued. One that Hub holds with other words or another time was changed on another page: this page's
 * copy goes, and the message shows as any other waiting one. One never seen waiting may have started a run at once, so nothing is claimed.
 */
export function settleWaiting(sent, queued, label) {
  if (!queued) return sent;
  const changed = (reply) => reply.status === "accepted" && queued.messages.some((message) => message.id && message.id === reply.message && (message.text !== label(reply.text) || message.delivery !== reply.delivery));
  return sent.filter((reply) => !changed(reply)).map((reply) => {
    if (reply.delivery === "send" || reply.status !== "accepted") return reply;
    if (queued.messages.some((message) => message.text === label(reply.text))) return reply.waited === 1 ? reply : { ...reply, waited: 1 };
    if (!reply.waited || queued.more) return reply;
    return reply.waited === 2 ? { ...reply, status: "unknown" } : { ...reply, waited: 2 };
  });
}

const EDIT_BYTES_MAX = 64 * 1024;
/** Why an edited message cannot be sent, as the server judges it (`validForkText`); "" for a blank one. */
export function editRefusal(text) {
  if (!text.trim()) return "";
  if (/^\s*\//u.test(text)) return "Commands cannot be sent as an edit";
  if (/<skill(?:\s|>)/iu.test(text)) return "Skills cannot be sent as an edit";
  if (new TextEncoder().encode(text).length > EDIT_BYTES_MAX) return "Longer than 64 KiB";
  if (/\p{Cs}|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(text)) return "Contains characters Pi cannot record";
  return undefined;
}

const text = (value, max = 256) => typeof value === "string" && value.length > 0 && value.length <= max;
/** An edit read back from tab storage, or undefined when it is not one this page wrote for `key`. */
export function storedEdit(json, key) {
  let value;
  try { value = JSON.parse(json); } catch { return undefined; }
  const { binding, attempt } = value ?? {};
  if (!binding || !["managedId", "piSessionId", "instanceId", "branchId", "entryId", "forkToken"].every((name) => text(binding[name]))
    || `${binding.managedId}:${binding.piSessionId}` !== key || (value.text !== undefined && typeof value.text !== "string")) return undefined;
  if (attempt !== undefined && attempt?.here !== true && !text(attempt?.submissionId)) return undefined;
  if (value.text === undefined && !attempt) return undefined;
  if (attempt?.here) return { binding, text: value.text, stale: value.stale === true, attempt: { here: true } };
  return { binding, text: value.text, stale: value.stale === true,
    ...(attempt ? { attempt: { submissionId: attempt.submissionId, ...(OUTCOMES.has(attempt.outcome) ? { outcome: attempt.outcome } : {}), ...(LOOKUPS.has(attempt.lookup) ? { lookup: attempt.lookup } : {}),
      ...(text(attempt.forkId) && text(attempt.forkPiSessionId) ? { forkId: attempt.forkId, forkPiSessionId: attempt.forkPiSessionId } : {}) } } : {}) };
}
const OUTCOMES = new Set(["saved-not-sent", "unconfirmed"]);
const LOOKUPS = new Set(["found", "pending", "not-confirmed"]);
