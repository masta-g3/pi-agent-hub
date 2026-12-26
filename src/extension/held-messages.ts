import { randomUUID } from "node:crypto";
import { HELD_DELETED, HELD_GONE, HELD_RETURNED, HELD_UNKNOWN } from "../core/session-interaction.js";

export type HeldKind = "steer" | "followUp";
export interface HeldImage { mimeType: string; data: string }
export interface HeldMessage { id: string; text: string; delivery: HeldKind; images: readonly HeldImage[]; order: number }
export interface HeldHost {
  /** Pi's `sendUserMessage`: it joins Pi's queue only after every extension's `input` handler ran. */
  send(message: HeldMessage): void;
  /** Something waits in Pi's own queue. */
  hasPending(): boolean;
  /** Pi's `steeringMode` or `followUpMode`. */
  takesAll(kind: HeldKind): boolean;
  /** Put texts before the draft in Pi's editor, as Pi does with its own queue on Esc. */
  toEditor(texts: string[]): void;
}

/** How long a boundary waits for another extension's slow `input` handler before Pi goes on without the message. */
const LANDING_MS = 1_000;
/** The newest changes a page can still name: a deleted message for its Undo, and why another one is gone. */
const GONE_KEPT = 32;
const REMOVED_KEPT = 4;

/**
 * Messages sent from Hub to a working agent, in memory, until the moment Pi would take them. They are held only from
 * the model request (`context`, after Pi's last poll) to `turn_end` (before its next one). In between, during a retry
 * wait or a compaction, a new message goes straight into Pi's queue, unless older ones of its kind are still held.
 * Every change of the list is synchronous, so a change either finds the message here or comes too late.
 */
export function heldMessages(host: HeldHost) {
  let held: HeldMessage[] = [];
  let orders = 0;
  const gone = new Map<string, string>();
  const removed = new Map<string, HeldMessage>();
  const cut = (map: Map<string, unknown>, kept: number) => { if (map.size > kept) map.delete(map.keys().next().value!); };
  const set = (next: HeldMessage[], reason = HELD_GONE) => {
    for (const { id } of held) if (!next.some((message) => message.id === id)) { gone.set(id, reason); cut(gone, GONE_KEPT); }
    for (const { id } of next) gone.delete(id);
    held = next;
  };
  let holding = false;
  let handing = 0;
  let deliveries = 0;
  /** Handed messages this extension's own `input` handler saw. */
  let passed = 0;
  let watched: AbortSignal | undefined;
  /** Handed to Pi, and not yet through this extension's `input` handler; `run` is the run they belong to. */
  let flying: { text: string; run: AbortSignal | undefined }[] = [];
  /** Calls that asked Pi to stop after them (`terminate`): with only such calls, the run ends as without any. */
  let last = new Set<string>();
  const of = (kind: HeldKind) => held.filter((message) => message.delivery === kind).sort((a, b) => a.order - b.order);
  const list = (): readonly HeldMessage[] => [...of("steer"), ...of("followUp")];
  const release = () => {
    holding = false;
    // An Undo belongs to the run its message was sent in.
    removed.clear();
    const texts = list().map((message) => message.text);
    if (!texts.length) return;
    set([], HELD_RETURNED);
    host.toEditor(texts);
  };
  async function hand(message: HeldMessage) {
    // The newest text: it can change while an earlier one is handed over.
    const current = held.find((other) => other.id === message.id && other.delivery === message.delivery);
    if (!current) return;
    set(held.filter((other) => other !== current));
    const alone = !host.hasPending();
    const before = deliveries, seen = passed;
    const run = watched;
    flying.push({ text: current.text, run });
    handing++;
    try {
      host.send(current);
      // Pi does not say when a message joined its queue. Alone in it, it shows. Beside others, only that it passed this
      // extension: a slow `input` handler of a later one is not seen, and Pi then takes the message one step later.
      const until = Date.now() + LANDING_MS;
      for (let turn = 0, after = 0; Date.now() < until; turn++) {
        await new Promise((resolve) => turn < 20 ? setImmediate(resolve) : setTimeout(resolve, 5));
        if (run?.aborted || deliveries !== before || (alone ? host.hasPending() : passed !== seen && ++after > 2)) break;
      }
    } finally { handing--; }
  }
  async function handAll(messages: readonly HeldMessage[]) { for (const message of messages) await hand(message); }
  const due = (kind: HeldKind) => of(kind).length > 1 && !host.takesAll(kind) ? of(kind).slice(0, 1) : of(kind);
  const keeps = (kind: HeldKind) => holding || of(kind).length > 0;
  return {
    list,
    /** Its id, or undefined: the caller sends it to Pi now. */
    add(message: Omit<HeldMessage, "id" | "order">): string | undefined {
      if (!keeps(message.delivery)) return undefined;
      const id = randomUUID();
      set([...held, { ...message, id, order: ++orders }]);
      return id;
    },
    get: (id: string) => held.find((message) => message.id === id),
    /** Why a message is no longer here. */
    why: (id: string) => gone.get(id) ?? HELD_UNKNOWN,
    edit(id: string, text: string): boolean {
      if (!held.some((message) => message.id === id)) return false;
      set(held.map((message) => message.id === id ? { ...message, text } : message));
      return true;
    },
    remove(id: string): boolean {
      const message = held.find((other) => other.id === id);
      if (!message) return false;
      set(held.filter((other) => other !== message), HELD_DELETED);
      removed.set(id, message);
      cut(removed, REMOVED_KEPT);
      return true;
    },
    /** Undo a removal, once, at its old place. The caller makes sure that the agent works: sending must not start a run. */
    restore(id: string): boolean {
      const message = removed.get(id);
      if (!message) return false;
      removed.delete(id);
      if (keeps(message.delivery)) set([...held, message]);
      else { gone.set(id, HELD_GONE); host.send(message); }
      return true;
    },
    /** To the end of the other kind, as if sent now. */
    move(id: string, delivery: HeldKind): boolean {
      const message = held.find((other) => other.id === id);
      if (!message) return false;
      if (message.delivery === delivery) return true;
      const moved = { ...message, delivery, order: ++orders };
      const rest = held.filter((other) => other !== message);
      if (keeps(delivery)) set([...rest, moved]);
      else { set(rest); host.send(moved); }
      return true;
    },
    /** Pi polled its queue and asks the model: nothing is taken before `turnEnded`. */
    requested(signal: AbortSignal | undefined) {
      last = new Set();
      // Without the signal an abort would go unseen: leave the messages to Pi's own queue.
      holding = Boolean(signal) && !signal!.aborted;
      if (!signal || signal === watched) return;
      watched = signal;
      // One that never came back was changed or taken by another extension: its words must not match a later message.
      flying = [];
      // Runs inside Pi's abort, right after Pi moved its own queue into the editor.
      signal.addEventListener("abort", release, { once: true });
    },
    toolEnded(toolCallId: string, terminate: boolean) { if (terminate) last.add(toolCallId); },
    /** Pi awaits this, then polls: steers first, and follow-ups only when the run would end. */
    async turnEnded(outcome: string, toolCallIds: readonly string[]) {
      holding = false;
      if (watched?.aborted) return;
      // No poll follows an error, but a retry wait or a last attempt: Pi's own queue does both right.
      if (outcome !== "completed") return handAll(list());
      const steers = due("steer");
      if (steers.length) return handAll(steers);
      if (toolCallIds.every((id) => last.has(id))) return handAll(due("followUp"));
    },
    /** Nothing should be left when a run ends; whatever is goes to Pi's queue, which Pi checks next. */
    async runEnded() { holding = false; if (!watched?.aborted) await handAll(list()); },
    settled: release,
    /**
     * A message from elsewhere is about to join Pi's queue: the older ones of its kind go in first. True takes the
     * input from Pi: a handed message another extension held up until its run was stopped would start a new one.
     */
    async input(event: { source: string; text?: string; streamingBehavior?: HeldKind }): Promise<boolean> {
      const at = event.source === "extension" ? flying.findIndex(({ text }) => text === event.text) : -1;
      const [own] = at < 0 ? [] : flying.splice(at, 1);
      if (own?.run?.aborted) { host.toEditor([own.text]); return true; }
      if (own || handing && event.source === "extension") { passed++; return false; }
      if (event.streamingBehavior) await handAll(of(event.streamingBehavior));
      return false;
    },
    delivered() { deliveries++; },
    clear() { set([]); gone.clear(); removed.clear(); flying = []; holding = false; watched = undefined; },
  };
}
