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
    let index = remaining.findIndex((reply) => collapse(reply.text) === text);
    if (index === -1) index = remaining.findIndex((reply) => reply.delivery === "send");
    if (index !== -1) remaining = remaining.filter((_, at) => at !== index);
  }
  return remaining;
}

const EDIT_BYTES_MAX = 64 * 1024;
/** Why an edited message cannot be sent, as the server judges it (`validForkText`); "" for a blank one. */
export function editRefusal(text) {
  if (!text.trim()) return "";
  if (/^\s*\//u.test(text)) return "Commands cannot be sent in a new session";
  if (/<skill(?:\s|>)/iu.test(text)) return "Skills cannot be sent in a new session";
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
  if (attempt !== undefined && !text(attempt?.submissionId)) return undefined;
  if (value.text === undefined && !attempt) return undefined;
  return { binding, text: value.text, stale: value.stale === true,
    ...(attempt ? { attempt: { submissionId: attempt.submissionId, ...(OUTCOMES.has(attempt.outcome) ? { outcome: attempt.outcome } : {}), ...(LOOKUPS.has(attempt.lookup) ? { lookup: attempt.lookup } : {}),
      ...(text(attempt.forkId) && text(attempt.forkPiSessionId) ? { forkId: attempt.forkId, forkPiSessionId: attempt.forkPiSessionId } : {}) } } : {}) };
}
const OUTCOMES = new Set(["saved-not-sent", "unconfirmed"]);
const LOOKUPS = new Set(["found", "pending", "not-confirmed"]);
