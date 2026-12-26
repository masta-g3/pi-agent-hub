import { Key, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { errorMessage } from "../core/atomic-json.js";
import { QUEUED_WHEN, type QueuedMessage } from "../core/prompt.js";
import { DELIVERY_UNCONFIRMED, heldRefused, type InteractionTarget, type QueuedChange, type SessionSkill } from "../core/session-interaction.js";
import { toSkillCommand } from "../core/skill-reply.js";
import { plainTerminalText } from "../core/terminal-text.js";
import type { DialogContextFor, SessionsViewActions } from "./dialog.js";
import { ENTER, type DialogHit } from "./dialog-mouse.js";
import { glyphs } from "./glyphs.js";
import { pad, renderCursorRows, truncate } from "./layout.js";
import { blank, dialogInner, footerRows, frame, tone } from "./message-fork-dialog.js";
import { createTextInput, editMultilineInput, isEnterKey, moveCursorRows, type TextInputState } from "./text-input.js";

type HeldMessage = QueuedMessage & { id: string };

/** One change of a message Hub still holds: choose it, and for an edit write its new words. Bound to the exact bridge it was opened for. */
export interface WaitingDialog {
  kind: "waiting";
  purpose: "edit" | "move" | "delete";
  target: InteractionTarget;
  messages: HeldMessage[];
  skills: SessionSkill[];
  selected: number;
  /** The request in flight; an answer for any other is dropped. */
  request?: object;
  input?: TextInputState;
  /** Pi took it, or it was deleted: the words can only go to the reply box now. */
  gone?: boolean;
  error?: string;
}

type Context = DialogContextFor<Pick<SessionsViewActions, "readQueued" | "changeQueued" | "afterInteractionWrite" | "requestRender">>;

const TEXT_ROWS = 10;
const TITLES = { edit: "Edit waiting message", move: "Change when a message is sent", delete: "Delete waiting message" } as const;
const other = (message: QueuedMessage) => message.delivery === "steer" ? "followUp" : "steer";

export function openWaitingDialog(ctx: Context, purpose: WaitingDialog["purpose"], target: InteractionTarget, queued: readonly QueuedMessage[], skills: SessionSkill[]): WaitingDialog | undefined {
  const messages = queued.filter((message): message is HeldMessage => message.id !== undefined);
  if (!messages.length) return undefined;
  const dialog: WaitingDialog = { kind: "waiting", purpose, target, messages, skills, selected: 0 };
  // Nothing to choose from.
  return purpose === "edit" && messages.length === 1 ? choose(dialog, ctx) : dialog;
}

export function handleWaitingInput(dialog: WaitingDialog, data: string, ctx: Context): WaitingDialog | undefined {
  if (matchesKey(data, Key.escape)) return undefined;
  if (dialog.request) return dialog;
  if (dialog.input) {
    // Ctrl+J reaches the terminal as a line feed, which also reads as Enter, so it is matched first.
    if (isEnterKey(data) && !matchesKey(data, Key.ctrl("j"))) {
      if (dialog.gone) {
        const refused = ctx.putInReply?.(dialog.target, dialog.input.value);
        return refused ? { ...dialog, error: refused } : undefined;
      }
      return save(dialog, dialog.input.value, ctx);
    }
    const width = dialogInner(ctx.viewport.width) - 3;
    const page = matchesKey(data, Key.pageUp) ? -TEXT_ROWS : matchesKey(data, Key.pageDown) ? TEXT_ROWS : 0;
    const input = page ? moveCursorRows(dialog.input, page, width) : editMultilineInput(data, dialog.input, width);
    return input ? { ...dialog, input, ...(dialog.gone ? {} : { error: undefined }) } : dialog;
  }
  if (isEnterKey(data)) return dialog.gone ? undefined : choose(dialog, ctx);
  const step = matchesKey(data, Key.up) ? -1 : matchesKey(data, Key.down) ? 1 : 0;
  return step ? { ...dialog, selected: Math.max(0, Math.min(dialog.messages.length - 1, dialog.selected + step)), error: undefined, gone: undefined } : dialog;
}

function choose(dialog: WaitingDialog, ctx: Context): WaitingDialog {
  const message = dialog.messages[dialog.selected]!;
  if (dialog.purpose === "edit") return run(dialog, ctx, () => ctx.actions.readQueued!(dialog.target, message.id), (current, text) => ctx.setDialog({ ...current, input: createTextInput(text as string) }));
  const change: QueuedChange = dialog.purpose === "delete" ? { change: "delete" } : { change: "move", delivery: other(message) };
  return write(dialog, message, change, dialog.purpose === "delete" ? "Message deleted" : `Sends ${QUEUED_WHEN[other(message)]}`, ctx);
}

function save(dialog: WaitingDialog, typed: string, ctx: Context): WaitingDialog {
  const message = dialog.messages[dialog.selected]!;
  if (!typed.trim()) return { ...dialog, error: "A message needs words" };
  return write(dialog, message, { change: "edit", text: message.images ? typed : toSkillCommand(typed, dialog.skills) }, "Message changed", ctx);
}

function write(dialog: WaitingDialog, message: HeldMessage, change: QueuedChange, done: string, ctx: Context): WaitingDialog {
  return run(dialog, ctx, () => ctx.actions.changeQueued!(dialog.target, message.id, change), () => {
    ctx.close();
    ctx.flashMessage(done);
  }, () => void Promise.resolve(ctx.actions.afterInteractionWrite?.(dialog.target)).catch(() => undefined));
}

/** The change happens whether or not the dialog is still open; only an open one shows what became of it. */
function run(dialog: WaitingDialog, ctx: Context, send: () => Promise<unknown>, done: (current: WaitingDialog, value: unknown) => void, always?: () => void): WaitingDialog {
  const request = {};
  const open = () => { const current = ctx.dialog(); return current?.kind === "waiting" && current.request === request ? { ...current, request: undefined } : undefined; };
  void Promise.resolve().then(send).then((value) => {
    always?.();
    const current = open();
    if (current) done(current, value);
  }, (error: unknown) => {
    const reason = errorMessage(error);
    const current = open();
    const words = reason === DELIVERY_UNCONFIRMED ? "Not confirmed. Try again." : plainTerminalText(reason);
    if (current) ctx.setDialog({ ...current, error: words, ...(heldRefused(reason) ? { gone: true } : {}) });
    else ctx.setMessage(words);
  }).finally(() => ctx.actions.requestRender?.());
  return { ...dialog, request, error: undefined };
}

export function renderWaitingDialog(dialog: WaitingDialog, width: number, ctx: Context, hits?: DialogHit[]): string[] {
  const inner = dialogInner(width);
  const message = dialog.messages[dialog.selected]!;
  const images = message.images ? `${message.images} ${message.images === 1 ? "image stays" : "images stay"} with it` : "";
  const note = dialog.error ? tone(ctx, "error", truncate(dialog.error, inner)) : dialog.request ? `Working${glyphs.ellipsis}` : dialog.input ? images : "";
  if (dialog.input) {
    const footer = footerRows(dialog.gone ? ["Enter Put in reply", "Esc Discard"] : ["Enter Save", "Ctrl+J New line", "Esc Cancel"], inner);
    const limit = Math.max(2, Math.min(TEXT_ROWS, (ctx.viewport.height ?? 24) - 5 - footer.length));
    const rows = renderCursorRows(dialog.input, inner - 2, limit);
    return frame(TITLES.edit, [...[...rows, ...blank(limit - rows.length)].map((line, index) => `${index ? " " : tone(ctx, "accent", glyphs.focus)} ${line}`), note], footer, width, ctx, hits);
  }
  const verb = dialog.purpose === "edit" ? "Enter Edit" : dialog.purpose === "delete" ? "Enter Delete" : `Enter Send ${QUEUED_WHEN[other(message)]}`;
  const footer = footerRows(dialog.gone ? ["Esc Close"] : [...(dialog.messages.length > 1 ? [`${glyphs.up}${glyphs.down} Choose`] : []), verb, "Esc Cancel"], inner);
  const whenWidth = Math.max(...dialog.messages.map(({ delivery }) => visibleWidth(QUEUED_WHEN[delivery])));
  const textWidth = Math.max(1, inner - 4 - whenWidth);
  const list = dialog.messages.map((item, index) => {
    const line = `${index === dialog.selected ? glyphs.focus : " "} ${pad(truncate(plainTerminalText(item.text), textWidth), textWidth)}  ${QUEUED_WHEN[item.delivery]}`;
    return index === dialog.selected ? tone(ctx, "accent", line) : line;
  });
  hits?.push(...dialog.messages.map((_, index): DialogHit => ({
    id: `waiting:${index}`, row: 3 + index, confirm: ENTER,
    select: (now) => { const current = now.dialog(); // Not while a request for the chosen one runs.
      return current?.kind === "waiting" && !current.request ? { ...current, selected: index, error: undefined, gone: undefined } : current; },
  })));
  return frame(TITLES[dialog.purpose], [...list, note], footer, width, ctx, hits);
}
