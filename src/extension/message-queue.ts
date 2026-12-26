import { queuedLabel } from "../core/prompt.js";

/** A message waiting in Pi's queue, as it was typed or sent. */
export interface WaitingMessage { text: string; delivery: "steer" | "followUp"; images: number; id?: string }

const UNLISTED_KEPT = 8;

/**
 * What waits in Pi's queue, in memory only. Pi tells extensions when a message comes in (`input`, before other
 * extensions can take or change it), when it is delivered, and whether anything waits at all, never what or how many.
 * So the list follows Pi's order (steers first, each kind oldest first), and nothing waiting always means an empty one.
 * When the two could differ, an entry goes: showing less is better than showing a message that no longer waits.
 */
export function messageQueue(hasPending: () => boolean) {
  let waiting: WaitingMessage[] = [];
  /** Steers here at the last turn's end: Pi takes at least one, or all, before the agent speaks again. */
  let due: Set<WaitingMessage> | undefined;
  /**
   * Prompts Pi took while idle: one starts a run, and Pi can still queue another behind it (typed during `/compact`).
   * Never listed; kept so that their deliveries take nothing from the list.
   */
  let unlisted: string[] = [];
  /** The first delivery to come is the one that starts the run, whatever a template or image note made of its text. */
  let starting = false;
  const clear = () => { waiting = []; due = undefined; };
  const reset = () => { clear(); unlisted = []; starting = false; };
  const same = (typed: string, text: string) => typed === text || queuedLabel(text) !== undefined && queuedLabel(typed) === queuedLabel(text);
  const settle = () => { if (!hasPending()) clear(); };
  const inOrder = () => [...waiting.filter((entry) => entry.delivery === "steer"), ...waiting.filter((entry) => entry.delivery === "followUp")];
  return {
    /** Before the message joins Pi's queue: nothing waiting now means the entries so far were delivered or taken back. */
    input(event: { text: string; images?: readonly unknown[]; streamingBehavior?: "steer" | "followUp" }) {
      settle();
      if (event.streamingBehavior) waiting.push({ text: event.text, delivery: event.streamingBehavior, images: event.images?.length ?? 0 });
      else { unlisted = [...unlisted, event.text].slice(-UNLISTED_KEPT); starting = true; }
    },
    /** Pi took a message off its queue before it says so. A skill, template or image note can change its text. */
    delivered(text: string) {
      settle();
      const listed = inOrder();
      const known = listed.find((entry) => same(entry.text, text) || entry.images > 0 && text.startsWith(`${entry.text}\n\n`));
      const other = unlisted.findIndex((typed) => same(typed, text));
      if (starting || !known && other >= 0) {
        starting = false;
        // It took the step a listed steer would have had.
        due = undefined;
        unlisted.splice(Math.max(0, other), 1);
        return;
      }
      const taken = known ?? listed[0];
      if (!taken) return;
      if (taken.delivery === "steer") due = undefined;
      // Pi delivers each kind in order: one before it was never queued, or was queued as other words.
      const kind = listed.filter((entry) => entry.delivery === taken.delivery);
      const gone = new Set(kind.slice(0, kind.indexOf(taken) + 1));
      waiting = waiting.filter((entry) => !gone.has(entry));
    },
    turnEnded() { settle(); starting = false; due = new Set(waiting.filter((entry) => entry.delivery === "steer")); },
    /** An extension's own message can take the place of a steer, which then waits one more step. */
    otherDelivered() { due = undefined; },
    /** The agent speaks again and none of the steers from before was delivered: another extension took them. */
    agentSpeaks() {
      if (due?.size) waiting = waiting.filter((entry) => !due!.has(entry));
      due = undefined;
    },
    /** The run is over; with nothing waiting, no delivery is left to come. */
    runEnded() { if (!hasPending()) reset(); },
    clear: reset,
    list: (): WaitingMessage[] => hasPending() ? inOrder() : [],
  };
}
