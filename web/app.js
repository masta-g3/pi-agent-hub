// Web app for pi-agent-hub. Producer text only ever reaches the page through text nodes.
import { acceptPage, callParts, callResult, clearTranscript, newTranscript, runSummary, shownItems, sizeLabel, toolCount, hunkLabel, olderLabel, otherChanges, patchPath, splitOlder, groupSummary, partsSummary, runParts, runningLabel, soleCall } from "/transcript.js";
import { earlierRows, exchangeTitle, findWhole, isCut, messageTitle, newEarlier, readEarlier, readWhole, sameTurn, showNewest, wantsWhole, wholeOf, withAsides } from "/earlier.js";
import { editRefusal, settleSent, settleWaiting, storedEdit, waitingTurns } from "/chat.js";
import { editablePrompt, promptHistory, promptLabel, readBack, QUEUED_SENT, QUEUED_WHEN, queuedLabel, queuedLines, queuedRest, repeatsText, splitPrompt } from "/prompt.js";
import { closeOpenMarks, diffNodes, renderMarkdown } from "/markdown.js";
import { skillMatches, toSkillCommand } from "/skill-reply.js";
// The dashboard's glyph tables: the page always draws the Nerd Font set, from its bundled font.
import { nerd, nerdIcons, nerdModelIcons, webIcons } from "/glyph-sets.js";
import { CAPTION_BYTES_MAX, IMAGE_BYTES_MAX, IMAGE_COUNT_MAX, IMAGE_REPLY_TYPE } from "/image-header.js";
import { base64, imageFiles, openImage, prepareImage } from "/screenshots.js";

const STALE_MS = 10_000;
const PROBE_MS = 1_000;
// Longer than a slow phone link needs to connect and answer; a few can overlap.
const PROBE_TIMEOUT_MS = 3_000;
const DETAIL_POLL_MS = 1_500;
const USAGE_POLL_MS = 60_000;
const FOLLOW_PX = 120;             // this close to the end, the view follows new messages
/** The row's own news of a finished turn comes within this of the message that ended it. */
const WRITTEN_LAG_MS = 3_000;
const TIME_GAP_MS = 5 * 60_000;    // a turn shows its time only after a pause this long
const WRITE_TIMEOUT_MS = 15_000;
// Fork and compact can outlast the usual deadline; the server answers once the fork exists or the compaction ends.
const FORK_TIMEOUT_MS = 30_000;
// An edit in a new session: the copy, the new Pi's 15 s start and its confirmation.
const EDIT_TIMEOUT_MS = 45_000;
// The server's `UNDO_TTL_MS` (src/web/server.ts): an undo token is spent or forgotten there after ten minutes.
const UNDO_TOKEN_MS = 10 * 60_000;
// An image reply's body can take the server's whole 30 s upload window and then the bridge's.
const IMAGE_WRITE_TIMEOUT_MS = 45_000;
// Picked files waiting to be read and prepared images, across every draft in this tab.
const SHOT_TAB_BYTES_MAX = 40 * 1024 * 1024;
// The dashboard's receipt words for a reply delivered while the agent works.
const DELIVERY_RECEIPTS = { steer: "Steer requested", followUp: "Queued" };
/** The web's tier headings: sentence case, and ACTIVE reads Working. */
const TIER_HEADINGS = { "needs-you": "For you", health: "Health", new: "New", active: "Working", quiet: "Resting", backlog: "Backlog", archived: "Archived" };
// The dashboard card's list marks, so the phone reads the same.
const LIST_MARKS = { done: nerd.ready, active: nerd.activeStep, pending: nerd.pendingStep, attention: nerd.blocked, skipped: nerd.range };
// WHERE's printed rail carries the dashboard's step marks.
const STEP_MARKS = { done: nerd.ready, active: nerd.running, pending: nerd.pendingStep };
/** Each tier's count in plain words, for the pane that shows nothing needs you. */
const FLEET_WORDS = { "needs-you": "for you", health: "fault", new: "new", active: "working", quiet: "resting" };
const fleetWord = (tier, count) => `${FLEET_WORDS[tier]}${tier === "health" && count > 1 ? "s" : ""}`;
const METER_CELLS = 8;
const CLOSURE_LABELS = { done: "Done", abandoned: "Abandoned" };
const CARD_SHEET = "Session card";
const QUOTA_LOW = 25;              // percent left at or under which a quota reads as a warning
const CONTEXT_HIGH = 80;           // percent of the context window used at or over which it reads as a warning
const STATUS_GLYPHS = { starting: nerd.running, running: nerd.running, waiting: nerd.waiting, idle: nerd.idle, error: nerd.error, stopped: nerd.stopped };
// A ready request is a flag: `✓` means only a completed step or item.
const KIND_GLYPHS = { question: nerd.requestQuestion, ready: nerd.requestReady, blocked: nerd.requestBlocked };
const KIND_LABELS = { question: "Question", ready: "Ready", blocked: "Blocked" };
const STATUS_WORDS = { starting: "Starting", running: "Working", waiting: "Waiting", idle: "Idle", error: "Error", stopped: "Stopped" };
/** A helper that is gone, by how it ended. */
const END_WORDS = { finished: "Finished", failed: "Failed", stopped: "Stopped" };
const END_GLYPHS = { finished: nerd.ready, failed: nerd.error, stopped: nerd.stopped };
const rowWord = (row) => row.compacting ? "Compacting" : END_WORDS[row.ended] ?? STATUS_WORDS[row.status] ?? row.status;
/** Something went wrong: the session stopped with an error, or only its last turn did, and then it still takes a reply. */
const turnFailed = (row) => row.turnEnd === "failed";
const isFault = (row) => row.status === "error" || turnFailed(row);
const isLive = (row) => row.status === "running" || row.status === "starting";
/** A subagent's state mark: its request's glyph, else its status's, toned request, fault or live. */
const stateGlyph = (row, kind, attrs) => h("span", { class: `glyph${kind ? " request" : row.status === "error" || row.ended === "failed" ? " fault" : isLive(row) ? " live" : ""}`, ...attrs },
  kind ? KIND_GLYPHS[kind] : END_GLYPHS[row.ended] ?? STATUS_GLYPHS[row.status] ?? "·");
// You and the agent are told apart by layout; other kinds keep a visible name.
const ROLE_LABELS = { user: "You", assistant: "Agent", question: "Question", answer: "Your answer" };
const QUIET_ROLES = new Set(["user", "assistant"]);
// Pi's own commands the reply box can run; the bridge performs them while Pi is idle.
const PI_COMMANDS = [{ name: "compact", description: "Summarize the conversation to free context; text after it guides the summary" }, { name: "reload", description: "Reload extensions, skills, prompts and themes" }];
const SENT_LABELS = { sending: "Sending…", unknown: "Delivery unknown", returned: "Not sent · Pi put it back in its own editor" };

const state = {
  snapshot: undefined,
  snapshotAt: 0,
  lastEventAt: 0,
  stale: true,
  collapsed: new Set(["quiet", "backlog", "archived"]),
  filters: [],                 // applied list filters in the order applied: { kind: status|lifecycle|group|text|later, value }
  palette: undefined,          // the open palette: { session?, actions?, error?, text, at, step?, reason? }
  detail: undefined,           // { id, data?, missing? }
  chat: undefined,             // transcript of the open session: { id, piSessionId, ...newTranscript() }
  waitEdits: new Map(),        // waiting messages being edited, by message id; page memory
  sent: [],                    // replies shown before Pi records them: { localId, text, delivery, status }
  earlier: false,              // an earlier page is loading
  readFail: undefined,         // the open view's failed or slow read: { id, text, retry? }; page memory
  reveal: undefined,           // id of the new message to read from its start
  spent: new Set(),            // "id:requestId" answered or marked read here, until the snapshot drops it; page memory
  retired: new Map(),          // [id, piSessionId, instanceId, toolCallId] answered here -> { ..., requestId, at: detail read count then, settled? }, until the bridge changes; page memory
  activeForms: new Map(),      // "id:piSessionId" -> the toolCallId of the questionnaire shown open; page memory
  replyInstead: new Set(),     // "id:toolCallId" forms that wait beside a reply being written; page memory
  paneHeld: undefined,         // the right pane's request the reader is working on: { id, piSessionId, requestId }; page memory
  paneDetail: undefined,       // the passive split preview's bounded detail read; page memory
  carried: undefined,          // an act-and-advance receipt shown on its destination: { from, to, next } (to is a session id or "pane"; next the session it names)
  forms: new Map(),            // "id:piSessionId:toolCallId" -> per-question { option, selected:Set, text, notes }; mirrored to sessionStorage
  drafts: new Map(),           // "id:piSessionId" -> reply text; mirrored to sessionStorage
  shots: new Map(),            // "id:piSessionId" -> { items: [{ id, status, mimeType?, bytes?, width?, height?, thumb?, error?, size }], note? }; page memory only
  edits: new Map(),            // "id:piSessionId" -> the earlier message edited for a new session (see "edit an earlier message"); changed ones mirrored to sessionStorage
  edit: undefined,             // the edit in the reply box's place: { key, id, place } where place is the reading position to return to; page memory
  expect: undefined,           // { id, piSessionId } of an opened fork: every read in this view is tied to that conversation
  receipts: new Map(),         // session id -> { kind, text, undo?, returned?, at? }
  awaits: new Map(),           // session id -> an accepted Compact or Reload whose end is still to come (`settleAwaits()`); page memory
  pending: new Set(),          // session ids with a write in flight
  listY: 0,                    // list scroll position, restored on return
  sheet: undefined,            // the open card sheet: { id, shown? }
  cards: new Map(),            // session id -> summary page memory: { drop?, list?, confirm? } where confirm freezes the target it acts on
  undo: undefined,             // the last undoable change this page made: { token, label, sessionId, until }; page memory, never stored
  byRepo: false,               // the list grouped by repository; page memory
  kept: undefined,             // the conversation a page view was opened from: { id, detail, chat, sent, expect, y }, restored on return
  usage: { period: "30d", data: undefined }, // the usage screen's period and its last read; page memory
};

const app = document.getElementById("app");
const side = document.getElementById("side");
// From this width the list stays beside the open session, unless the reader hid it.
const roomy = matchMedia("(min-width: 900px)");
// The tablet step, so a portrait iPad (768 or 810 wide) gets it: the summary opens in place under the readout,
// panels are popovers, and the readout and reply box add context and model. Below it, a phone. `web/app.css` repeats
// it as `(min-width: 760px)`, since a media query cannot read a variable.
const TABLET = 760;
const pad = matchMedia(`(min-width: ${TABLET}px)`);
/** Changed files as a list beside a diff (`app.css`). */
const columns = matchMedia("(min-width: 1200px)");
// A hardware keyboard: Enter sends. A touch keyboard keeps Enter for a new line.
const desk = matchMedia("(hover: hover) and (pointer: fine)");
// Ctrl+K and Ctrl+B move the caret in a macOS text box, so Apple devices use Command.
const APPLE = /Mac|iPhone|iPad/u.test(navigator.platform);
const MOD = APPLE ? "⌘" : "Ctrl+";
/** The band's Search key, which opens All actions. */
const searchKey = () => h("button", { class: "icon-btn find", type: "button", "aria-label": "Search", title: `All actions (${MOD}K)`, onclick: () => openPalette() }, icon("search"));
const SIDE_KEY = "hub.sessionList";
// A browser that blocks storage throws on access: the choice then lasts for the visit.
const stored = (use) => { try { return use(localStorage); } catch { return undefined; } };
let sideOff = stored((store) => store.getItem(SIDE_KEY)) === "off";
// A page view (board, usage) is a full screen of its own: the list pane hides while it shows.
const split = () => roomy.matches && !sideOff && !pageView();
/** The board's preview pane, which has the inbox pane's part there: a card, or the first request with nothing chosen. */
const boardPane = () => roomy.matches && pageView() === "board";
/** A right pane can show a request by itself: beside the list, or beside the board. */
const paneOpen = () => split() || boardPane();

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== "list") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** A key is a value, or a list of values compared one by one, so an object can be a key without being serialized. */
function sameKey(a, b) {
  return Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((value, index) => value === b[index]) : a === b;
}

/** Rebuild a child only when its data changed, so typing, selection and focus survive live updates. */
function sync(root, parts) {
  const previous = root.hubParts ?? new Map();
  const next = new Map();
  const wanted = [];
  for (const [name, key, build] of parts) {
    if (!build) continue;
    const old = previous.get(name);
    const entry = old && sameKey(old.key, key) ? old : { key, el: build() };
    next.set(name, entry);
    wanted.push(entry.el);
  }
  // Remove what is gone first: moving an unchanged node to make room would drop its focus.
  const keep = new Set(wanted);
  for (const child of [...root.children]) if (!keep.has(child)) child.remove();
  wanted.forEach((el, index) => { if (root.children[index] !== el) root.insertBefore(el, root.children[index] ?? null); });
  root.hubParts = next;
}

const rows = () => [...state.snapshot?.tiers.flatMap((tier) => tier.sessions) ?? [], ...state.snapshot?.backlog ?? [], ...state.snapshot?.archived ?? []];
const archivedNow = (id) => Boolean(state.snapshot?.archived?.some((row) => row.id === id));
const CHAT_ROUTE = /^#\/s\/([a-zA-Z0-9_-]+)(?:\/a\/([a-zA-Z0-9_-]+))?$/;
const PREVIEW_ROUTE = /^#\/preview\/([a-zA-Z0-9_-]+)$/;
/** A notification tap (src/web/push.ts): the session, its conversation `c` and the request `r` the alert was about. */
const ALERT_ROUTE = /^#\/alert\/([a-zA-Z0-9_-]+)\?(.*)$/;
/** The link a drawing's call shows in the terminal: its session, with that drawing full screen. */
const DRAWING_ROUTE = /^#\/s\/([a-zA-Z0-9_-]+)\/w\/([a-zA-Z0-9_-]+:\d+)$/;
/** The board, and the card chosen on it. From 900 the choice shows beside the board; below, as a preview of its own. */
const BOARD_ROUTE = /^#\/board(?:\/([a-zA-Z0-9_-]+))?$/;
const onBoard = () => BOARD_ROUTE.test(location.hash);
const boardPick = () => BOARD_ROUTE.exec(location.hash)?.[1];
/** Whether a session has a card, shown or hidden by a filter. */
const boardHas = (id) => Boolean(state.snapshot?.board?.lanes.some((lane) => lane.sessions.includes(id)));
/** The chosen session has left the board: parked, archived or gone. */
const pickGone = () => Boolean(state.snapshot && boardPick() && !boardHas(boardPick()));
/** Rows and cards select a bounded preview, on the board without leaving it. Direct conversation links keep `#/s/`. */
const previewHref = (id) => onBoard() && boardHas(id) ? `#/board/${id}` : `#/preview/${id}`;
const previewIn = (hash) => (PREVIEW_ROUTE.exec(hash) ?? BOARD_ROUTE.exec(hash))?.[1];
/** The selected parent. A subagent's view keeps its parent here, so the list and every parent path stay on the parent. */
const route = () => CHAT_ROUTE.exec(location.hash)?.[1] ?? previewRoute();
const previewRoute = () => previewIn(location.hash);
/** The open subagent, under `route()`. */
const childRoute = () => CHAT_ROUTE.exec(location.hash)?.[2];
/** What the detail shows: the parent, or `parent/child`. */
const viewKey = () => route() && (childRoute() ? `${route()}/${childRoute()}` : route());
/** The dashboard's views as page routes: `#/board`, with its chosen card while that shows beside it, and `#/usage`. */
const pageView = () => location.hash === "#/usage" ? "usage" : onBoard() && (!boardPick() || roomy.matches) ? "board" : undefined;
const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/**
 * A subagent's page and routes sit under its parent (`parentId`), a session's under its own id. Every write, read and late
 * answer names both through the session it was made for, never through the address, which may have changed since. State
 * by session (drafts, receipts, pending) uses the subagent's own id.
 */
const viewOf = ({ id, parentId }) => parentId ? `${parentId}/${id}` : id;
const apiOf = ({ id, parentId }) => parentId ? `/api/sessions/${parentId}/agents/${id}` : `/api/sessions/${id}`;
/** What a control keeps of the session it was drawn for. */
const bindingOf = ({ id, parentId, piSessionId, instanceId }) => ({ id, parentId, piSessionId, instanceId });
/** The transcript on screen, only while it is this session's own conversation. */
const chatOf = (session) => state.chat?.id === viewOf(session) && state.chat.piSessionId === (session.parentId ? `${session.piSessionId}:${session.instanceId}` : session.piSessionId) ? state.chat : undefined;
const draftKey = (session) => `${session.id}:${session.piSessionId ?? ""}`;
const formKey = (session, request) => `${draftKey(session)}:${request.toolCallId}`;

// ---- drafts and answer forms, kept for this tab in sessionStorage so a reload or an evicted page keeps them ----

const DRAFT_STORE = "hub.draft:";
const FORM_STORE = "hub.form:";
const EDIT_STORE = "hub.edit:";
const SAVE_MS = 400;
// Storage that is blocked or full is ignored: the drafts then last for the visit.
const tabStore = (use) => { try { return use(sessionStorage); } catch { return undefined; } };
let saveTimer;

const formTouched = (form) => form.some((entry) => entry.text || entry.notes || entry.option !== undefined || entry.selected.size);

/**
 * Write every draft and form in memory; an empty one is removed. Typing saves at most every `SAVE_MS`, so an evicted page
 * loses only its last keys; a deletion and pagehide write at once.
 */
function flushDrafts() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  tabStore((store) => {
    for (const [key, text] of state.drafts) {
      try { if (text) store.setItem(DRAFT_STORE + key, text); else store.removeItem(DRAFT_STORE + key); } catch { /* full */ }
    }
    for (const [key, form] of state.forms) {
      const value = JSON.stringify(form.map(({ option, selected, text, notes }) => ({ option, selected: [...selected], text, notes })));
      try { if (formTouched(form)) store.setItem(FORM_STORE + key, value); else store.removeItem(FORM_STORE + key); } catch { /* full */ }
    }
    for (const [key, { binding, text, stale, attempt }] of state.edits) {
      // The prompt itself is never stored: only a change to it, or an attempt that may need a check.
      try { if (text !== undefined || attempt) store.setItem(EDIT_STORE + key, JSON.stringify({ binding, text, stale, attempt })); else store.removeItem(EDIT_STORE + key); } catch { /* full */ }
    }
  });
}
const saveDrafts = () => { if (!saveTimer) saveTimer = setTimeout(flushDrafts, SAVE_MS); };
addEventListener("pagehide", flushDrafts);

/** A draft, read from storage on first use. */
function draftOf(key) {
  if (!state.drafts.has(key)) { const text = tabStore((store) => store.getItem(DRAFT_STORE + key)); if (text) state.drafts.set(key, text); }
  return state.drafts.get(key);
}
/** Each edit to a draft gets a new revision, so an accepted image send clears only the text it sent. Page memory. */
const draftRevisions = new Map();
let draftRevision = 0;
const revisionOf = (key) => draftRevisions.get(key);
function setDraft(key, text) { state.drafts.set(key, text); draftRevisions.set(key, draftRevision += 1); saveDrafts(); }
function dropDraft(key) {
  state.drafts.delete(key);
  tabStore((store) => store.removeItem(DRAFT_STORE + key));
  flushDrafts();
}
function dropForm(key) {
  state.forms.delete(key);
  tabStore((store) => store.removeItem(FORM_STORE + key));
  flushDrafts();
}

/** A replaced conversation's drafts and forms are spent: nothing can be sent to it any more. */
function dropReplaced() {
  const current = new Map(rows().filter((row) => row.piSessionId).map((row) => [row.id, draftKey(row)]));
  const spent = (key) => { const id = key.slice(0, key.indexOf(":")); return current.has(id) && key !== current.get(id) && !key.startsWith(`${current.get(id)}:`); };
  if (state.edit && spent(state.edit.key)) leaveEdit();
  const stored = tabStore((store) => Object.keys(store)) ?? [];
  for (const key of new Set([...state.drafts.keys(), ...stored.filter((item) => item.startsWith(DRAFT_STORE)).map((item) => item.slice(DRAFT_STORE.length))])) if (spent(key)) dropDraft(key);
  for (const key of new Set([...state.forms.keys(), ...stored.filter((item) => item.startsWith(FORM_STORE)).map((item) => item.slice(FORM_STORE.length))])) if (spent(key)) dropForm(key);
  for (const key of [...state.shots.keys()]) if (spent(key)) dropShots(key, state.shots.get(key).items.map((item) => item.id));
}

// ---- screenshots for an image reply: page memory only, never storage, bound to the exact conversation ----

let shotId = 0;
/** The image the preview sheet shows, so dropping it closes the sheet too. */
let shownShot;
/** Reads run one at a time, so two large photos are never decoded together. */
let shotQueue = Promise.resolve();
const shotsOf = (key) => state.shots.get(key);
/** Bytes still held by removed images whose file waits in the read queue or is being read. */
let shotsReleasing = 0;
const shotBytes = () => shotsReleasing + [...state.shots.values()].flatMap((entry) => entry.items).reduce((sum, item) => sum + item.size, 0);
/** Redraw the strip of every composer showing this conversation; one that has gone redraws from state when rebuilt. */
const redrawShots = (key) => { for (const el of document.querySelectorAll(`.dock .compose[data-draft="${CSS.escape(key)}"]`)) el.hubShots?.(); };
function noteShots(key, note) {
  const entry = shotsOf(key);
  if (entry) entry.note = note;
  if (note) announce(note);
}

/** Drop these images from a draft and release what they hold. */
function dropShots(key, ids) {
  const entry = shotsOf(key);
  if (!entry) return;
  for (const item of entry.items) {
    if (!ids.includes(item.id)) continue;
    // A pending image's file stays held by its read until that read ends, so its bytes still count until then.
    if (item.status === "pending") { item.releasing = true; shotsReleasing += item.size; }
    item.thumb?.close(); item.bytes = undefined; item.status = "removed";
    if (shownShot === item) leaveSheet();
  }
  entry.items = entry.items.filter((item) => item.status !== "removed");
  if (!entry.items.length) state.shots.delete(key);
}

/** Add picked, pasted or dropped files to a draft. Nothing uploads: they wait in the page until Send. */
function addShots(key, files) {
  // A picker can answer after the conversation was replaced: its files go nowhere.
  const row = rows().find((session) => session.id === key.slice(0, key.indexOf(":")));
  if (!files.length || (row && draftKey(row) !== key)) return;
  const entry = shotsOf(key) ?? { items: [] };
  state.shots.set(key, entry);
  const room = IMAGE_COUNT_MAX - entry.items.length;
  const notes = [];
  if (files.length > room) notes.push(`Up to ${IMAGE_COUNT_MAX} images; ${files.length - Math.max(room, 0)} not added`);
  let budget = SHOT_TAB_BYTES_MAX - shotBytes();
  for (const file of files.slice(0, Math.max(room, 0))) {
    // A refused file is a failed tile, so the caption cannot go without it until it is removed.
    // While pending, an image holds its file or, if larger, the most its prepared copy can be.
    const size = Math.max(file.size, IMAGE_BYTES_MAX);
    if (size > budget) { entry.items.push({ id: shotId += 1, status: "failed", error: "This tab holds enough images; send or remove some first", size: 0 }); continue; }
    budget -= size;
    const item = { id: shotId += 1, status: "pending", size };
    entry.items.push(item);
    shotQueue = shotQueue.then(() => readShot(key, item, file));
  }
  noteShots(key, notes.join(". ") || undefined);
  if (!entry.items.length) state.shots.delete(key);
  redrawShots(key);
}

/** Read one file into its own tile; a tile removed meanwhile, or a replaced conversation, takes nothing. */
async function readShot(key, item, file) {
  try {
    if (item.status !== "pending") return;
    const image = await prepareImage(file).catch((error) => error);
    if (item.status !== "pending") { image.thumb?.close(); return; }
    if (image instanceof Error) {
      Object.assign(item, { status: "failed", error: image.message, size: 0 });
      announce(`Image not added: ${image.message}`);
    } else Object.assign(item, image, { status: "ready", size: image.bytes.length });
    redrawShots(key);
  } finally {
    if (item.releasing) { item.releasing = false; shotsReleasing -= item.size; }
  }
}

/** Why the draft's images cannot be sent now, or undefined. Caption-only Send waits until they are removed too. */
function shotsBlocked(entry, canSend) {
  if (!entry?.items.length) return undefined;
  if (entry.items.some((item) => item.status === "pending")) return "Preparing images…";
  if (entry.items.some((item) => item.status === "failed")) return "Remove the image that could not be added";
  if (!canSend) return "Images unavailable here: reload Pi or switch to a model that accepts images, or remove them";
  return undefined;
}

/** The full image in a sheet, decoded only while it shows. */
function previewShot(key, item) {
  const entry = shotsOf(key);
  const index = entry?.items.indexOf(item) ?? -1;
  if (index < 0 || item.status !== "ready") return;
  const canvas = h("canvas", { class: "shot-full", width: item.width, height: item.height, role: "img", "aria-label": `Image ${index + 1}, ${item.width} by ${item.height}` });
  const isOpen = openSheet("Image preview", () => h("div", { class: "sheet shot-sheet" },
    h("h2", {}, `Image ${index + 1} of ${entry.items.length}`),
    canvas,
    h("p", { class: "notice" }, `${item.width} × ${item.height} · ${Math.ceil(item.bytes.length / 1024)} KB · sent to Pi with your caption`),
    h("div", { class: "sheet-foot" }, closeButton(), h("button", { class: "btn", type: "button", onclick: () => { dropShots(key, [item.id]); noteShots(key); leaveSheet(); redrawShots(key); } }, "Remove"))));
  // The decoded pixels go with the sheet, however it closes.
  shownShot = item;
  settings.addEventListener("close", () => { canvas.width = canvas.height = 0; if (shownShot === item) shownShot = undefined; }, { once: true });
  void openImage(item).then((bitmap) => {
    if (isOpen() && item.status === "ready") canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();
  }, () => {});
}

/** How long the agent has been working: 45s, 2m, 1h 5m. */
function runTime(since, until = Date.now()) {
  const seconds = Math.max(0, Math.floor((until - since) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Time until a quota resets: 45m, 3h 5m, 2d. */
function untilLabel(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`;
}

function ageSince(at) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  return minutes < 1 ? "under 1m ago" : minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}

// ---- data ----

let events;
let connectedAt = 0;
let openedAt = 0;              // the stream last answered, also after the browser's own retry
let lostAt = 0;                // the browser last said the network went away
let backAt;                    // it said the network is back, and the stream has not shown it yet
let probedAt = 0;
let shownLimits;
/** A hidden tab's snapshot work for when it is shown: undefined when none waits; `reset` when its preview was left, `left` when its chosen card has to be. */
let unshown;

/** iOS can leave a suspended page's stream open but silent, and EventSource only retries a closed one. */
function connect() {
  events?.close();
  connectedAt = Date.now();
  events = new EventSource("/api/events");
  events.addEventListener("open", () => { openedAt = Date.now(); });
  events.addEventListener("snapshot", (event) => {
    const selected = previewRoute() && rows().find((row) => row.id === previewRoute());
    const marks = JSON.stringify(state.snapshot?.marks);
    state.snapshot = JSON.parse(event.data);
    state.snapshotAt = state.lastEventAt = Date.now();
    syncLook(state.snapshot.look);
    if (JSON.stringify(state.snapshot.marks) !== marks) themeMoved?.();
    const wasStale = state.stale;
    state.stale = false;
    dropReplaced();
    dropSpent();
    let reset = false;
    let left = pickGone();
    let readDetail = Boolean(wasStale && route());
    if (selected) {
      const current = rows().find((row) => row.id === selected.id);
      // A reload or resume this page asked for replaces the bridge of the same conversation: the reader stays.
      if (!current || !renewing(current) && !reloading(current) && (current.piSessionId !== selected.piSessionId || current.instanceId !== selected.instanceId)) {
        // Left on every snapshot, so a row that goes and comes back while hidden still leaves its preview.
        if (onBoard()) left = true;
        else { history.replaceState(null, "", "#/"); reset = true; }
      } else if (paneBinding(current) !== paneBinding(selected)) readDetail = true;
    }
    // After the check above, which asks whether a reload is still awaited.
    if (settleAwaits() && route()) readDetail = true;
    void closeSpentNotifications();
    // Checked on every snapshot, so a held request that goes and comes back while hidden still lets go.
    paneRequest();
    if (document.hidden) {
      // A background tab draws nothing and starts no reads. When shown it draws the latest snapshot, and the
      // visibility handler reads the open view again.
      unshown = { reset: Boolean(unshown?.reset || reset), left: Boolean(unshown?.left || left) };
      showCount();
      return;
    }
    if (reset) onRoute();
    if (left) leaveGone();
    showSnapshot(readDetail && !left);
    void resolveAlert();
  });
  // A quiet fleet sends no snapshot, so a theme that failed to load is asked for again here.
  events.addEventListener("ping", () => { state.lastEventAt = Date.now(); syncLook(state.snapshot?.look); });
}

/** Draw the current snapshot and start the reads it calls for. */
function showSnapshot(readDetail) {
  render();
  if (readDetail) void loadDetail();
  // The usage screen's Limits follow the band's quota: a changed quota reads them again, an unrelated fleet change does not.
  const limits = JSON.stringify(state.snapshot.limits ?? null);
  if (limits !== shownLimits) { shownLimits = limits; if (pageView() === "usage") void loadUsage(); }
}

/** The open request count in the tab's title. */
function showCount() {
  const count = state.snapshot?.requestCount ?? 0;
  document.title = count ? `(${count}) Hub` : "Hub";
}

/**
 * A request answered or marked read anywhere leaves this device's notifications: each one tagged `<sessionId>:<requestId>`
 * (src/web/push.ts) whose request the live, unfiltered snapshot no longer shows open is closed. The service worker has
 * no snapshot of its own, so the page does this when a snapshot arrives and when it becomes visible.
 */
async function closeSpentNotifications() {
  if (!state.snapshot || state.stale) return;
  const registration = await navigator.serviceWorker?.getRegistration();
  if (!registration) return;
  const notifications = await registration.getNotifications();
  // Read after the awaits, so a snapshot that arrived meanwhile decides. A backlogged or archived request is still open.
  if (state.stale) return;
  const open = new Set(rows().filter((row) => row.attention?.requestId).map((row) => `${row.id}:${row.attention.requestId}`));
  for (const notification of notifications) {
    if (notification.tag && !open.has(notification.tag)) notification.close();
  }
}

function watchConnection() {
  const stale = Date.now() - state.lastEventAt > STALE_MS;
  if (stale !== state.stale || stale) { state.stale = stale; render(); }
  // A reload that never came back brings no snapshot of its own.
  else if (settleAwaits() && !document.hidden) render();
  // Reopen a silent stream, at most once per stale interval.
  if (stale && Date.now() - connectedAt > STALE_MS) connect();
}

/**
 * After `online`: a stream silent since the drop is reopened once a small read shows that the path works. `online` alone
 * does not show it (a VPN or a Wi-Fi login can lag), so until then the current stream and its own retries stay.
 */
async function probeNetwork() {
  const settled = () => !backAt || document.hidden || Math.max(state.lastEventAt, openedAt) > lostAt;
  // After this long the stale rule above has taken over.
  if (settled() || Date.now() - backAt > STALE_MS) { backAt = undefined; return; }
  const from = probedAt = Date.now();
  const back = backAt;
  const answered = await fetch("/api/instance", { cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).then((response) => response.ok, () => false);
  // An answer from before another drop says nothing now. A stream asked for just now gets its turn; the next probe looks again.
  if (!answered || back !== backAt || settled() || Date.now() - connectedAt < PROBE_MS) return;
  backAt = undefined;
  // The browser's own retry can be about to succeed: it gets as long again as the probe took.
  if (events.readyState === EventSource.CONNECTING) {
    await new Promise((resolve) => setTimeout(resolve, Date.now() - from));
    if (document.hidden || Math.max(state.lastEventAt, openedAt, connectedAt) > from || lostAt > from) return;
  }
  connect();
  // A read from before the drop can hang until its deadline. As for the poll, a write in flight reads on its own.
  if (route() && !state.pending.size) { detailAbort?.abort(); void loadDetail(); }
}

async function getJson(path, signal) {
  const timeout = AbortSignal.timeout(WRITE_TIMEOUT_MS);
  const response = await fetch(path, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return response.json();
}

/** A spent request leaves `state.spent` once the snapshot no longer shows it open. */
function dropSpent() {
  const open = new Set(rows().filter((row) => row.attention?.requestId).map((row) => `${row.id}:${row.attention.requestId}`));
  for (const key of state.spent) if (!open.has(key)) state.spent.delete(key);
  // A replaced conversation or bridge cannot show the retired questionnaire again.
  for (const [key, entry] of state.retired) {
    // A subagent has no row of its own; the bridge is part of the key, so another one's question is another entry.
    if (entry.parentId) { if (!rows().some((session) => session.id === entry.parentId)) state.retired.delete(key); continue; }
    const row = rows().find((session) => session.id === entry.id);
    if (row?.piSessionId !== entry.piSessionId || row.instanceId !== entry.instanceId) state.retired.delete(key);
  }
}
const spentRequest = (row) => Boolean(row.attention?.requestId && state.spent.has(`${row.id}:${row.attention.requestId}`));

/** Detail reads started, so a retired questionnaire waits for a read that began after its answer was accepted. */
let readCount = 0;
const retiredKey = (session, request) => JSON.stringify([session.id, session.piSessionId, session.instanceId, request.toolCallId]);
/** An accepted answer retires its exact questionnaire: this session, conversation, bridge and tool call, under the request it answered. */
const retire = (session, request, requestId) => state.retired.set(retiredKey(session, request), { ...bindingOf(session), toolCallId: request.toolCallId, requestId, at: readCount });
/**
 * A read begun after the answer that no longer lists the call, or is of another bridge, settles its retirement at that
 * read's number. The entry stays until the bridge changes (`dropSpent()`), so an older read that lands later never shows it.
 */
function settleRetired(data, seq) {
  data.seq = seq;
  const read = data.session;
  if (!read || !data.interaction) return;
  const listed = new Set((data.interaction.pending ?? []).map((request) => request.toolCallId));
  for (const entry of state.retired.values()) {
    if (entry.id !== read.id || seq <= entry.at || entry.settled !== undefined) continue;
    if (entry.piSessionId !== read.piSessionId || entry.instanceId !== read.instanceId || !listed.has(entry.toolCallId)) entry.settled = seq;
  }
}
/** A retired call stays hidden in every read that began before its retirement settled, or carries no read number. */
const retiredIn = (session, request, data) => {
  const entry = state.retired.get(retiredKey(session, request));
  return Boolean(entry) && (entry.settled === undefined || !(data.seq > entry.settled));
};
/**
 * The questionnaires a detail read offers the session on screen: none from a read of another conversation or bridge,
 * never one answered here. A form, its send and its retirement then all use that confirmed identity.
 */
function answerable(session, data) {
  const interaction = data?.interaction;
  if (!interaction?.pending?.length) return interaction;
  const read = data.session;
  const same = read?.piSessionId === session.piSessionId && read?.instanceId === session.instanceId;
  const pending = same ? interaction.pending.filter((request) => !retiredIn(session, request, data)) : [];
  // `settling`: what was held back waits for a fresh read, so nothing says answering is unavailable meanwhile.
  return pending.length === interaction.pending.length ? interaction : { ...interaction, pending, settling: true };
}

let detailToken = 0;
let detailLoading = false;
let detailRun = Promise.resolve();
let detailAgain = false;
/** The read in flight, so Retry can let go of one that hangs. */
let detailAbort;
/** A read still out after this long says so, with Retry. */
const READ_WAIT_MS = 8_000;

/**
 * A view's honest loading state (`state.readFail`): a failed read, a conversation the bridge could not read, or a
 * read still out past its wait, with the reason and Retry. What is already on screen stays. Success clears it.
 */
function readFailed(id, text, retry) {
  if (viewKey() !== id && pageView() !== id) return;
  state.readFail = { id, text, retry };
  render(false);
}
function retryRead() {
  const retry = state.readFail?.retry;
  state.readFail = undefined;
  render(false);
  if (retry) { void retry(); return; }
  // Let go of a stuck read first; the call then reads again, at once or as soon as that read ends.
  detailAbort?.abort();
  void loadDetail();
}
const readState = (id) => {
  const fail = state.readFail?.id === id ? state.readFail : undefined;
  return ["read-state", fail ? fail.text : "", fail && (() => h("div", { class: "read-state" }, h("p", { class: "notice grow" }, fail.text),
    h("button", { class: "btn", type: "button", onclick: retryRead }, "Retry")))];
};

/** One polite live line for the newest agent turn and each receipt; the transcript itself is not live. */
const announcer = h("p", { class: "sr announcer", "aria-live": "polite" });
document.body.append(announcer);
const announce = (text) => { announcer.textContent = text.length > 200 ? `${text.slice(0, 200)}…` : text; };

/** One read at a time. A call during a read discards that read's result and reads once more after it. Resolves after the last. */
function loadDetail() {
  if (!route()) return Promise.resolve();
  detailToken += 1;
  if (detailLoading) detailAgain = true;
  else { detailLoading = true; detailRun = readDetail(); }
  return detailRun;
}
async function readDetail() {
  try {
    do {
      detailAgain = false;
      const id = viewKey();
      if (!id) break;
      const token = detailToken;
      let data;
      let missing = false;
      const child = childRoute();
      const preview = Boolean(previewRoute());
      // The newest page this transcript holds, for this bridge: an unchanged conversation then comes back without items.
      const held = !preview && state.chat?.id === id && state.chat.revision !== undefined ? state.chat : undefined;
      const expect = state.expect?.id === id ? state.expect : undefined;
      const query = new URLSearchParams();
      if (expect) query.set("expectedPi", expect.piSessionId);
      if (preview) query.set("conversation", "0");
      else if (held) query.set("since", `${held.branchId}:${held.revision}`);
      const answer = child && state.detail?.id === id ? state.detail.data?.result : undefined;
      if (answer) query.set("saved", String(answer.at));
      const since = query.size ? `?${query}` : "";
      const controller = new AbortController();
      detailAbort = controller;
      const current = () => token === detailToken && viewKey() === id;
      // Any read for this view still out past the wait says so, also one a newer call has marked stale.
      const slow = setTimeout(() => { if (viewKey() === id && !state.readFail) readFailed(id, "Still loading…"); }, READ_WAIT_MS);
      const seq = readCount += 1;
      try { data = await getJson(child ? `/api/sessions/${route()}/agents/${child}${since}` : `/api/sessions/${id}${since}`, controller.signal); }
      catch (error) {
        // Let go of by Retry, which reads again; else the failure and its reason show.
        if (controller.signal.aborted) continue;
        // The new session was replaced as it opened: another conversation is never shown in its place.
        if (error.status !== 404 && !(expect && error.status === 409)) { if (current()) readFailed(id, `Could not load · ${error.message}`); continue; }
        missing = true;
      } finally { clearTimeout(slow); if (detailAbort === controller) detailAbort = undefined; }
      if (!missing) settleRetired(data, seq);
      if (!current()) continue;
      // Removed: the parent takes the page, once, as its step back lands later. A removal on its way reads again when it is done.
      // Text the reader has not sent keeps the page: it stands nowhere else.
      if (missing && child && !state.pending.has(route()) && !unsentTexts(child).length) {
        // The parent's receipt already names what this page removed.
        if (!state.receipts.get(route())?.here) showStatus("This subagent is no longer listed.");
        if (leavingChild !== id) { leavingChild = id; openParent(); }
        continue;
      }
      if (state.readFail?.id === id && !state.readFail.retry) state.readFail = undefined;
      if (missing || !data?.session || (expect && data.session.piSessionId !== expect.piSessionId)) state.detail = { id, missing: true };
      else { applyDetail(id, data, preview); rebindEdit(); }
      render(false);
      openLinkedDrawing(id);
    } while (detailAgain);
  } finally { detailLoading = false; }
}

let paneDetailToken = 0;
/** Read the passive split preview without selecting, opening or acknowledging it. */
function paneBinding(row) {
  // The outstanding request, due or deferred: another surface's Later must not rebuild the pane under the reader.
  return JSON.stringify([row.id, row.piSessionId, row.instanceId, shownRequestId(row)]);
}
function loadPaneDetail(row, refresh = false) {
  const binding = paneBinding(row);
  const cached = state.paneDetail?.binding === binding ? state.paneDetail : undefined;
  if ((cached && !refresh) || state.paneDetail?.loading === binding) return;
  const token = paneDetailToken += 1;
  // A session that stays while its request comes or goes keeps its text until the fresh read, as `syncPreview()` allows.
  const kept = state.paneDetail?.data?.session.id === row.id ? { data: state.paneDetail.data } : undefined;
  state.paneDetail = { ...(cached ?? kept), loading: binding };
  const seq = readCount += 1;
  getJson(`/api/sessions/${row.id}?conversation=0`).then((data) => {
    settleRetired(data, seq);
    if (token !== paneDetailToken) return;
    // Hidden meanwhile, or of another request: the next draw reads again.
    if (paneRequest()?.id !== row.id || paneBinding(data.session) !== binding) { state.paneDetail = kept; return; }
    state.paneDetail = { binding, data };
    render(false);
  }).catch((error) => {
    if (token !== paneDetailToken) return;
    state.paneDetail = { binding, data: (cached ?? kept)?.data, error: `Could not load · ${error.message}` };
    render(false);
  });
}

function applyDetail(id, data, preview = false) {
  const shown = state.detail?.id === id ? state.detail.data : undefined;
  if (data.result?.unchanged) data = { ...data, result: { ...shown.result, final: data.result.final } };
  // A helper that ended under its reader: the conversation on screen stays, and its answer joins it.
  if (data.parent && data.session.status === "stopped" && state.chat?.id === id && shown?.identity) {
    state.detail = { id, data: { ...data, identity: shown.identity } };
    const chat = state.chat;
    // What it had not recorded by its end is not known to have reached it.
    chat.queued = chat.queuedMore = chat.waiting = undefined;
    state.sent = state.sent.map((entry) => entry.status === "accepted" ? { ...entry, status: "unknown" } : entry);
    if (chat.live && data.result?.final) {
      // It can close before a read holds its recorded message: the saved answer takes the place of the live text.
      const answer = { id: "answer", role: "assistant", text: data.result.text };
      adoptLive(chat, chat.live, answer);
      chat.items = [...chat.items, answer];
    }
    chat.live = undefined;
    return;
  }
  // A subagent read that failed this once keeps the bridge and transcript the last good read confirmed.
  if (data.parent && !data.identity && state.chat?.id === id && state.detail?.data?.identity) {
    const reason = data.unavailable;
    const { identity, interaction, readOnly, seq, session: { canInteract } } = state.detail.data;
    data = { ...data, identity, interaction: interaction && { ...interaction, queued: undefined, thinking: undefined }, readOnly, seq, session: { ...data.session, ...identity, canInteract } };
    // What waits in Pi, and whether its model thinks, is not known until the next good read.
    state.chat.queued = state.chat.queuedMore = state.chat.waiting = undefined;
    delete data.unavailable;
    delete data.result;
    state.detail = { id, data };
    state.readFail = { id, text: `Conversation unavailable · ${reason}` };
    return;
  }
  // A parent whose bridge failed this once, on the conversation the screen shows: the last good transcript, reply
  // box and draft stay, and the reason shows with Retry. A stopped session's reason is the dock's, as before.
  const last = state.detail?.id === id ? state.detail.data : undefined;
  // Only for the same bridge instance: a replaced bridge waits for a good read before anything can be sent to it.
  const bridgeFailed = !data.parent && data.unavailable && data.session.canInteract;
  if (bridgeFailed && last?.interaction && state.chat?.id === id && last.session.piSessionId === data.session.piSessionId && last.session.instanceId === data.session.instanceId) {
    state.detail = { id, data: { ...data, interaction: { ...last.interaction, thinking: undefined }, seq: last.seq, unavailable: undefined } };
    state.readFail = { id, text: `Conversation unavailable · ${data.unavailable}` };
    // What waits in Pi is not known until the next good read.
    state.chat.queued = state.chat.queuedMore = state.chat.waiting = undefined;
    return;
  }
  if (bridgeFailed) state.readFail = { id, text: `Conversation unavailable · ${data.unavailable}` };
  state.detail = { id, data };
  if (preview) { state.chat = undefined; state.sent = []; return; }
  // A child's bridge is named by the identity the server read for this view.
  const piSessionId = data.identity ? `${data.identity.piSessionId}:${data.identity.instanceId}` : data.session.piSessionId;
  // Leaving the screen drops the transcript, so only a restarted session can differ here.
  if (!state.chat || state.chat.piSessionId !== piSessionId) {
    if (state.edit && state.edit.key !== draftKey(data.session)) leaveEdit();
    state.chat = { id, piSessionId, kept: new Set(), starts: new Set(), adopted: new Map(), openNotes: new Set(), openGroups: new Set(), soles: new Set(), openCalls: new Set(), calls: new Map(), blocks: new Map(), tiles: new Map(), heights: new Map(), opening: true, ...newTranscript() };
    state.sent = [];
  }
  noteReturned(data.session, data.interaction);
  if (!data.conversation) return;
  const chat = state.chat;
  if (data.parent) noteHelper(chat, id, data.conversation);
  const waits = (appended) => {
    const { queued } = data.interaction ?? {};
    const before = state.sent;
    state.sent = settleWaiting(before, queued, queuedLabel);
    // Gone without a record: a message deleted on another page is not a delivery in doubt.
    for (const reply of state.sent) if (reply.waited === 2 && reply.message && !before.includes(reply)) void dropDeleted(data.session, reply);
    chat.queued = queued && waitingTurns(queued.messages, state.sent, appended, queuedLabel);
    chat.queuedMore = queued?.more;
    chat.waiting = queued?.messages;
  };
  if (data.conversation.unchanged) {
    // This transcript's own token: it is still current, and only the rest of the detail is new. Any other (a transcript
    // replaced while the read was out) holds no page yet, so the next poll asks for one.
    if (chat.branchId !== data.conversation.branchId || chat.revision !== data.conversation.revision) chat.revision = undefined;
    else takeLive(chat, data.conversation.live);
    waits([]);
    return;
  }
  const branchId = chat.branchId;
  const tail = chat.items.at(-1);
  const appended = acceptPage(chat, data.conversation);
  // Calls without a note extend the last item: new lines at the end of an open group, though no item was added.
  const grown = tail && chat.items.find((item) => item.id === tail.id);
  if (!chat.following && grown && toolCount([grown]) > toolCount([tail]) && grown.tools?.some((line) => chat.openGroups.has(chat.blocks.get(line.call)))) chat.newMessages = true;
  // A jump and an Earlier read belong to the branch they were made on; a late answer is ignored by its token.
  if (branchId !== chat.branchId) {
    chat.hold = undefined;
    // `showVersion()` places the reader itself: a replaced transcript would open at its end first.
    if (chat.switching) chat.following = false;
    // An opened call was read on the branch the session left.
    chat.openCalls.clear();
    chat.calls.clear();
    earlierToken += 1;
    state.earlier = false;
    if (state.readFail?.retry === retryEarlier) state.readFail = undefined;
  }
  // A reply sent on a branch the session has left will not be recorded on this one.
  const waiting = state.sent;
  state.sent = branchId !== undefined && branchId !== chat.branchId ? [] : settleSent(waiting, appended);
  keepTiles(chat, waiting.filter((reply) => reply.tiles && !state.sent.includes(reply)), appended);
  waits(appended);
  // More than a page arrived, and the page was skipped to keep the reader's place: the text they read stays too, until New messages.
  if (chat.revision === undefined) return;
  // Not for a first or replaced page: those open at the end.
  // The first new message leads: the view follows until its first line reaches the header.
  // The message that was on screen as it was written is not new: it takes the place of its live text.
  const written = chat.live && lastWritten(chat, chat.live);
  const arrived = appended.slice(appended.indexOf(written) + 1);
  if (arrived.length && appended.length < chat.items.length) state.reveal = shownItems(arrived)[0].id;
  takeLive(chat, data.conversation.live);
  const said = branchId !== undefined && appended.findLast((item) => item.role === "assistant" && !item.interim && item.text?.trim());
  if (said) chat.said = { id: said.id, time: Date.now() };
  if (said) announce(`${ROLE_LABELS.assistant}: ${said.text}`);
}

/** What a helper's page shows of its conversation besides the transcript: its latest words, and the answer that ended its last turn. */
function noteHelper(chat, id, page) {
  // Closed, nobody reads the transcript: it keeps up with the newest page.
  if (!helperFolds(id).has("conversation")) chat.following = true;
  if (!page.unchanged) {
    const said = page.items.findLast((item) => item.role === "assistant" && item.text.trim());
    const last = page.items.at(-1);
    if (said) chat.words = said;
    chat.answer = last?.role === "assistant" && !last.interim ? last : undefined;
  }
  chat.writes = page.live;
}

/** The recorded text that live text became: the message's newest, as the bridge sends it. */
const lastWritten = (chat, live) => chat.items.findLast((item) => item.started === live.at && item.text.trim());

/** The recorded message keeps the element its live text was read in, so its words, a selection in them and focus stay. */
function adoptLive(chat, live, item) {
  const el = turnEl(live.id);
  if (el) chat.adopted.set(item.id, el);
}

/**
 * The text so far of the message being written (`chat.live`), drawn as the running turn's newest note until Pi records
 * it. The recorded item then takes over its element (`adoptLive()`).
 */
function takeLive(chat, live) {
  const was = chat.live;
  if (was && live && was.at === live.at && was.text === live.text) return;
  chat.live = live && { ...live, id: `live:${live.at}`, role: "assistant", interim: true, live: true };
  const written = was && lastWritten(chat, was);
  if (written) {
    adoptLive(chat, was, written);
    if (chat.kept.has(was.id)) for (const item of chat.items) if (item.started === was.at) chat.kept.add(item.id);
  }
  if (!chat.live) return;
  if (!chat.following) { chat.newMessages = true; return; }
  // It is followed until its first line reaches the header. A reader who went past that line follows the end.
  if (chat.live.id !== was?.id || turnEl(chat.live.id)?.getBoundingClientRect().top >= readingTop() - 1) state.reveal ??= chat.live.id;
}

let earlierToken = 0;
/** Retry on an earlier page lets go of one still out: its late answer is ignored. */
const retryEarlier = () => loadEarlier(true);
async function loadEarlier(again = false) {
  const chat = state.chat;
  if (!chat?.before || (state.earlier && !again)) return;
  const { branchId, before } = chat;
  const token = earlierToken += 1;
  state.earlier = true;
  render(false);
  let page;
  let refused = false;
  const identity = state.detail?.id === chat.id ? state.detail.data?.identity : undefined;
  const path = identity
    // A child's page goes back to the bridge the view was read from; a replaced one is refused, never substituted.
    ? `/api/sessions/${route()}/agents/${childRoute()}/conversation?before=${encodeURIComponent(before)}&branch=${encodeURIComponent(branchId)}&piSessionId=${encodeURIComponent(identity.piSessionId)}&instanceId=${encodeURIComponent(identity.instanceId)}`
    : `/api/sessions/${chat.id}/conversation?before=${encodeURIComponent(before)}&branch=${encodeURIComponent(branchId)}${state.expect ? `&expectedPi=${encodeURIComponent(state.expect.piSessionId)}` : ""}`;
  let failure;
  // Past the wait it says so, with Retry, as the session read does.
  // Only for the transcript and cursor the page is requested for.
  const current = () => state.chat === chat && chat.branchId === branchId && chat.before === before;
  const slow = setTimeout(() => { if (token === earlierToken && current() && !state.readFail) readFailed(chat.id, "Still loading…", retryEarlier); }, READ_WAIT_MS);
  try { page = await getJson(path); }
  catch (error) { refused = error.status === 409; failure = error; }
  finally { clearTimeout(slow); }
  if (token !== earlierToken) return;
  state.earlier = false;
  if (failure && !refused && current()) state.readFail = { id: chat.id, text: `Could not load earlier messages · ${failure.message}`, retry: retryEarlier };
  else if (page && state.readFail?.retry === retryEarlier) state.readFail = undefined;
  // Apply only to the transcript and cursor the page was requested for.
  const applies = current();
  if (applies && refused) {
    // The cursor is no longer on the session's branch: start again from the newest page.
    clearTranscript(chat);
    chat.hold = undefined;
    void loadDetail();
  }
  if (applies && page) acceptPage(chat, page, true);
  render(false);
}

/**
 * One POST, sent once: a lost response is unknown, never retried. Returns the receipt kind and the answer's body.
 * 504 and a lost response are `unknown`, any other refusal `rejected`.
 */
async function post(path, body, { timeout = WRITE_TIMEOUT_MS, type = "application/json" } = {}) {
  try {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": type }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
    const data = await response.json().catch(() => ({}));
    return { kind: response.ok ? "accepted" : response.status === 504 ? "unknown" : "rejected", data, status: response.status };
  } catch {
    return { kind: "unknown", data: {} };
  }
}

/** The receipt for an answer: `what` names an accepted change the page has no other sign of yet. */
function receiptOf({ kind, data, status }, what) {
  if (kind === "accepted") return { kind, text: ["Accepted", what, clock()].filter(Boolean).join(" · ") };
  if (kind === "unknown") return { kind, text: "Delivery unknown · Check Pi before retrying" };
  return { kind, text: `Rejected · ${data.error ?? `HTTP ${status}`}` };
}

/**
 * Every write shows a receipt and is sent once. Returns the receipt kind. `what` names the change on an accepted
 * receipt; `onAccepted(data)` gets the accepted answer (an undo token, a fork's id and note) and may return the receipt.
 * `here`: the session's list row shows the receipt too, as the change was made there.
 */
async function write(session, action, body, what, { onAccepted, onRejected, timeout, type, gone = false, advance = false, spend, here } = {}) {
  if (state.pending.has(session.id) || state.stale) return undefined;
  // Act and advance: where the reader is and the requests after this one, read before the write.
  const origin = advance ? advanceFrom(session.id) : undefined;
  // The receipt carried here is of the action before; the request can leave before this one's answer comes.
  if (origin) state.carried = undefined;
  state.pending.add(session.id);
  // A read that began before this write cannot show its effect.
  detailToken += 1;
  // The reader went on: `z` and the palette keep the older change's Undo.
  if (state.undo) fadeUndoKey(state.undo);
  state.receipts.set(session.id, { kind: "submitting", text: "Submitting…", ...(here ? { here } : {}) });
  // Watched from before the send: a reload can replace the bridge before its answer arrives.
  const awaited = action === "reply" && body.delivery === "send" ? awaitedCommand(session.id, body.text)
    : action === "resume" || action === "restart" ? awaitedFor(session.id, body.mode === "new" ? "new" : "resume") : undefined;
  if (awaited) state.awaits.set(session.id, awaited);
  render();
  const answer = await post(`${apiOf(session)}/${action}`, body, { timeout, type });
  if (answer.kind === "rejected") onRejected?.(answer.data);
  const receipt = (answer.kind === "accepted" && onAccepted?.(answer.data)) || receiptOf(answer, what);
  state.pending.delete(session.id);
  if (here && receipt.undo) receipt.here = here;
  state.receipts.set(session.id, receipt);
  // Named, so the spoken line says what it is and never repeats the receipt's own text word for word.
  announce(`Receipt: ${receipt.text}`);
  if (awaited && receipt.kind !== "accepted") state.awaits.delete(session.id);
  else if (awaited) { awaited.accepted = true; settleAwaits(); }
  // An answered or marked-read request is spent here until the snapshot drops it, so nothing advances back to it.
  if (receipt.kind === "accepted" && spend) state.spent.add(`${session.id}:${spend}`);
  // Answered or marked read, the pane moves on, also from a session a reply kept there.
  if (advance && receipt.kind === "accepted" && state.paneHeld?.stay && state.paneHeld.id === session.id) state.paneHeld = undefined;
  if (origin && receipt.kind === "accepted" && spend) advancePane(origin);
  render();
  // Work started from a long answer's first line, by a key or a command, is followed from the end.
  if (receipt.kind === "accepted" && ["next", "shortcut", "reply"].includes(action) && state.chat?.id === viewOf(session) && atAnswer(state.chat)) goToEnd();
  // An accepted delete leaves nothing to read: the route is on its way back to the list.
  if (viewKey() === viewOf(session) && !(gone && receipt.kind === "accepted")) void loadDetail();
  // The right pane's own read, in place of one that began before the write.
  else if (paneRequest()?.id === session.id) { if (state.paneDetail) state.paneDetail.loading = undefined; loadPaneDetail(paneRequest(), true); }
  // After the caller's own work on the accepted answer (a cleared draft or form), which runs before this timer.
  if (origin && receipt.kind === "accepted") setTimeout(() => {
    if (route()) advanceAfter(origin);
    // A request without an id stays open until its snapshot, so only now does the pane move on.
    else if (!spend) { advancePane(origin); render(); }
  });
  return receipt.kind;
}

// ---- what a write led to: Compact, Reload and Stop ----

/** A reload whose new bridge has not answered by now is not confirmed. */
const RELOAD_WAIT_MS = 30_000;

/** What gives a conversation a new bridge: while it is on its way, once it is there, and when it never came. */
const RELOAD_WORDS = { reload: ["Reloading…", "Reloaded", "Reload not confirmed · Check Pi"], resume: ["Starting…", "Resumed", "Resume not confirmed · Check Pi"] };

/** What to watch after Pi's own `/compact` or `/reload` is sent, as the row was before it; undefined for any other text. */
function awaitedCommand(id, text) {
  const command = /^\/(compact|reload)(?:\s|$)/u.exec(text.trim())?.[1];
  return awaitedFor(id, command);
}
function awaitedFor(id, command) {
  const row = command && rows().find((session) => session.id === id);
  return row && { command, piSessionId: row.piSessionId, instanceId: row.instanceId, since: row.compaction?.at, until: Date.now() + RELOAD_WAIT_MS };
}
/** Still the conversation the command went to; a session that had none yet gets its first one. */
const sameTalk = (awaited, row) => !awaited.piSessionId || awaited.piSessionId === row.piSessionId;
/** This page asked this conversation to reload and its new bridge has not answered yet. */
const reloading = (session) => { const awaited = state.awaits.get(session.id); return RELOAD_WORDS[awaited?.command] && sameTalk(awaited, session) ? awaited.command : undefined; };

/** This page asked for a new conversation here and it has not answered yet: the reader stays for it. */
const renewing = (session) => state.awaits.get(session.id)?.command === "new";

/**
 * Move each accepted Compact or Reload to its real end, only on what the snapshot reports: a session that reports
 * nothing (an older extension) keeps its plain receipt. Returns whether a receipt changed.
 */
function settleAwaits() {
  let changed = false;
  const tell = (id, kind, text) => {
    // Once per change: a refused reply's reason stays until the next one.
    if (state.awaits.get(id).told === text) return;
    state.awaits.get(id).told = text;
    state.receipts.set(id, { kind, text });
    announce(`Receipt: ${text}`);
    changed = true;
  };
  for (const [id, awaited] of state.awaits) {
    if (!awaited.accepted || state.pending.has(id)) continue;
    const row = rows().find((session) => session.id === id);
    if (row && awaited.command === "new") {
      if (row.instanceId && row.piSessionId !== awaited.piSessionId || Date.now() > awaited.until) state.awaits.delete(id);
      continue;
    }
    if (!row || !sameTalk(awaited, row)) { state.awaits.delete(id); continue; }
    const same = row.instanceId === awaited.instanceId;
    const words = RELOAD_WORDS[awaited.command];
    if (words) {
      if (row.instanceId && !same) { tell(id, "accepted", `${words[1]} · ${clock()}`); state.awaits.delete(id); }
      else if (Date.now() > awaited.until) { if (!same || !row.instanceId) tell(id, "unknown", words[2]); state.awaits.delete(id); }
      else if (!same) tell(id, "accepted", words[0]);
      continue;
    }
    const compaction = same && row.compaction?.at !== awaited.since ? row.compaction : undefined;
    if (compaction) {
      awaited.seen = true;
      tell(id, compaction.phase === "failed" ? "rejected" : "accepted", compaction.text);
      if (compaction.phase !== "running") state.awaits.delete(id);
    } else if (awaited.seen || !same) {
      if (awaited.seen) tell(id, "unknown", "Compaction not confirmed · Check Pi");
      state.awaits.delete(id);
    }
  }
  return changed;
}

/** Stop the turn. Pi moves its queued messages into its own editor: the receipt says so, and the next read offers them. */
const stopTurn = (session) => write(session, "stop", target(session), "Stop requested", { onAccepted: ({ returned }) => {
  if (!returned) return undefined;
  // Replies shown as queued did not go out; without the text nothing says which.
  const all = returned.text === undefined ? undefined : `\n\n${returned.text}\n\n`;
  if (state.chat?.id === viewOf(session)) {
    state.chat.returned = returned.token;
    state.sent = state.sent.map((entry) => entry.delivery === "send" ? entry : { ...entry,
      status: all?.includes(`\n\n${entry.text.replace(/\r\n?/gu, "\n").replace(/\t/gu, "    ")}\n\n`) ? "returned" : all ? entry.status : "unknown" });
  }
  return { kind: "accepted", text: returned.note, returned: true, at: readCount };
} });

/** This tab's claim on a Stop's messages, stored before it is sent, so a reload after a lost answer can ask again. */
const CLAIM_STORE = "hub.claim:";
const claims = new Map();
function claimOf(key) {
  if (!claims.has(key)) { const json = tabStore((store) => store.getItem(CLAIM_STORE + key)); if (json) claims.set(key, JSON.parse(json)); }
  return claims.get(key);
}
function setClaim(key, claim) {
  if (claim) claims.set(key, claim); else claims.delete(key);
  tabStore((store) => claim ? store.setItem(CLAIM_STORE + key, JSON.stringify(claim)) : store.removeItem(CLAIM_STORE + key));
}

/**
 * What the dock offers: first a claim whose answer was lost, since only this tab can still get that text, else what the
 * last read says a Stop left in Pi's editor. The bridge stops offering messages once they are changed, sent or claimed.
 */
function returnedOffer(session, interaction) {
  if (!interaction || state.pending.has(session.id)) return undefined;
  const held = claimOf(draftKey(session));
  return held ? { ...held, movable: true, note: "Queued messages left Pi's editor, but the answer was lost" } : interaction.returned;
}
/** Keep this page's reply bubbles true to a read: another page or the terminal can stop the turn, or use the messages. */
function noteReturned(session, interaction) {
  if (!interaction) return;
  const token = interaction.returned?.token;
  if (token && state.chat.returned !== token) {
    state.chat.returned = token;
    // Which of the queued replies went out is not known here.
    state.sent = state.sent.map((entry) => entry.delivery !== "send" && entry.status === "accepted" ? { ...entry, status: "unknown" } : entry);
  }
  // No longer in Pi's editor: sent, edited or cleared there, or in another page's box.
  if (!token && !claimOf(draftKey(session))) state.sent = state.sent.filter((entry) => entry.status !== "returned");
}

/** The offer in the receipt's place: it follows every read, so a reload or a second page has it too. */
const offerLine = (session, offer, blocked) => h("div", { class: "receipt accepted" }, offer.note,
  offer.movable && [" · ", h("button", { class: "link-btn undo-key", type: "button", disabled: blocked, onclick: () => takeBack(session, offer) }, "Put in reply box")]);

/**
 * Move those messages from Pi's editor into the reply box. The bridge gives the text to one claim, once Pi's editor has
 * let go of it, so it is never in two boxes; nothing is sent here. After a lost answer the same claim asks again.
 */
async function takeBack(session, { token, claim = crypto.randomUUID() }) {
  const key = draftKey(session);
  setClaim(key, { token, claim });
  let text;
  await write(session, "take-back", { ...target(session), token, claim }, undefined, { onAccepted: (data) => {
    text = data.text;
    // Saved before the claim is let go, so a reload at any moment finds the text in one of them.
    joinDraft(key, text);
    setClaim(key);
    if (state.chat?.id === viewOf(session)) state.sent = state.sent.filter((entry) => entry.status !== "returned");
    return { kind: "accepted", text: "In the reply box · Nothing was sent" };
  },
  // Only the bridge's own refusal says this claim holds nothing; a refusal on the way there keeps it.
  onRejected: (data) => { if (data.claimRefused) setClaim(key); } });
  if (text !== undefined) focusReply(session);
}
/** Before what the reply box holds: a draft is never replaced. */
function joinDraft(key, text) {
  setDraft(key, [text, draftOf(key)].filter((part) => part?.trim()).join("\n\n"));
  flushDrafts();
}
function focusReply(session) {
  const key = draftKey(session);
  if (viewKey() !== viewOf(session) && paneRequest()?.id !== session.id) return;
  const box = showComposer(session.id);
  if (box?.dataset.draft === key) { box.value = draftOf(key); box.dispatchEvent(new Event("input")); box.focus(); }
}
function putInReply(session, text) { joinDraft(draftKey(session), text); focusReply(session); }

/** Other sessions' requests: beside the title from 760, in the measured readout on a phone. */
const nextRequestPart = (count, onclick = openNextRequest) => ["next", count, count && (() => h("button", {
  class: pad.matches ? "next-request" : "next-key", type: "button", "aria-label": `Next request, ${count} waiting`, title: "Next request (])", onclick,
}, pad.matches ? h("span", { class: "key-face" }, h("span", {}, "Next", h("span", { class: "next-word" }, " request"), " ›")) : ["Next", h("span", {}, " request")]))];

/** Counts route changes, so a write's advance knows the reader never left, even for the same address. */
let viewGeneration = 0;
/**
 * The reader works through the queue: the open session was reached by Next request or an advance (`history.state.queue`,
 * written by the code that navigates), or nothing is open and the right pane shows the next request by itself.
 */
const queued = () => !route() || Boolean(history.state?.queue);
/** A history entry's state with the queue flag set or cleared, so an entry never inherits it by accident. */
function withQueue(entry, queue) {
  const { queue: _, ...rest } = entry ?? {};
  return queue ? { ...rest, queue: true } : rest;
}
/** An answer or Mark read on a visible request reached through the queue advances; the next requests are read in Next request order now. */
function advanceFrom(id) {
  const row = rows().find((session) => session.id === id);
  if (!row?.attention || spentRequest(row) || !queued()) return undefined;
  // Only the request in view: the open session, or the right pane's.
  if (route() ? route() !== id || childRoute() : paneRequest()?.id !== id) return undefined;
  return { id, view: viewGeneration, hash: location.hash, next: requestsAfter(id).map((session) => session.id) };
}

/** Whether an answer or Mark read goes on to another request (`advanceFrom()`): its key says so. */
const movesOn = (session) => !session.parentId && Boolean(advanceFrom(session.id)?.next.length);

/** A sheet or panel the reader has open: a late answer never closes it, and the page's keys do not act behind it. */
const inHand = () => settings.open || Boolean(state.models || state.subs || state.waitMenu);

/**
 * A reply never moves the reader: from before it is sent, the right pane holds this session itself, so it stays also when
 * its request clears before the receipt. The receipt carried here is of the action before.
 */
function stayAfterReply(session) {
  state.carried = undefined;
  if (!route()) holdPane(session, true);
}

/**
 * The same in the right pane. It moves on by itself as soon as the request is spent, so an answer or Mark read calls
 * this before that render, and the receipt never pairs the wrong sessions.
 */
function advancePane(origin) {
  if (viewGeneration !== origin.view || route() || !paneOpen()) return;
  const next = origin.next.find((id) => requestRows().some((row) => row.id === id));
  if (next && paneRequest()?.id === origin.id) holdPane(rows().find((row) => row.id === next));
  state.carried = { from: origin.id, to: "pane", next: paneRequest()?.id };
}

/**
 * Act and advance, only while the reader is still where the write began: a session previews the next request as
 * `]` does, or stays when none is left. The origin's receipt and Undo show on the destination, still bound to the origin.
 */
function advanceAfter(origin) {
  // The hash too: a navigation whose hashchange has not run yet has already left. Picking this session again leaves the queue.
  if (viewGeneration !== origin.view || location.hash !== origin.hash || !queued()) return;
  const open = new Set(requestRows().map((row) => row.id));
  const next = origin.next.find((id) => open.has(id));
  if (!next) return;
  // The receipt waits on the page behind it.
  if (inHand()) return;
  // The receipt lands with the route: a navigation queued behind a closing sheet's step back would otherwise clear it.
  const go = () => {
    if (viewGeneration !== origin.view || location.hash !== origin.hash || !queued() || inHand()) return;
    openPreview(next, undefined, false, true);
    // The page moved, not the reader.
    if (onScreen.view !== viewGeneration) onScreen = { view: viewGeneration };
    screenMoved();
    state.carried = { from: origin.id, to: next, next };
    render(false);
  };
  if (!afterSheet(go)) go();
}

let undoTimer;
/** The receipt that offered the token keeps its text and loses the key. */
function fadeUndoKey(undo) {
  const receipt = state.receipts.get(undo.sessionId);
  if (receipt?.undo !== undo.token) return;
  // A list row carries it only for its Undo.
  if (receipt.here) state.receipts.delete(undo.sessionId);
  else state.receipts.set(undo.sessionId, { kind: receipt.kind, text: receipt.text });
}

/** The page forgets its token. */
function dropUndo() {
  const undo = state.undo;
  if (!undo) return;
  clearTimeout(undoTimer);
  state.undo = undefined;
  fadeUndoKey(undo);
}

/** The page's token while the server can still accept it; an expired one is forgotten here. Page memory only. */
function liveUndo() {
  if (state.undo && Date.now() >= state.undo.until) dropUndo();
  return state.undo;
}

/**
 * An accepted answer that carries an undo token: the receipt names the change and offers Undo until the next write or the
 * end of the server's lifetime; `z` and the palette's entry keep it past a write that cannot be undone itself.
 */
function undoable(sessionId) {
  return (data) => data.undo && offerUndo(sessionId, { token: data.undo.token, label: data.undo.label, undone: data.undo.undone });
}
/** `send` undoes a change the server keeps no token for; `text` is what a refused Undo can still put in the reply box of `session`. */
function offerUndo(sessionId, change) {
  dropUndo();
  const undo = { ...change, sessionId, title: (rows().find((row) => row.id === sessionId) ?? change.session)?.title, until: Date.now() + UNDO_TOKEN_MS };
  state.undo = undo;
  undoTimer = setTimeout(() => { dropUndo(); render(); }, UNDO_TOKEN_MS);
  return { kind: "accepted", text: undo.label, undo: undo.token };
}

/**
 * Take ended subagents off the page's list, by their exact endings; no file goes. The receipt with Undo sits on the
 * parent, whose list row shows it too.
 */
async function removeHelpers(parentId, endings) {
  const kind = await write({ id: parentId }, "remove-agents", { endings }, undefined, { here: true, onAccepted: undoable(parentId) });
  if (!kind) return;
  // Nothing in view says it otherwise.
  if (kind !== "accepted" && viewKey() !== parentId) showStatus(state.receipts.get(parentId).text);
  // The page of one that went finds it gone and gives way to the parent.
  if (route() === parentId && childRoute()) void loadDetail();
  // The key that was pressed goes with its line, now or with the next snapshot.
  else if (document.activeElement === document.body || document.activeElement.matches(".micro-remove")) document.querySelector(`[data-focus="undo:${parentId}"]`)?.focus({ preventScroll: true });
}

/** Undo, `z` and the palette's entry: send the token once; the server says whether it still applies. */
async function undoLast() {
  const undo = state.undo;
  // A late timer never leaves a usable token: the lifetime is checked here too.
  if (undo && !liveUndo()) { render(); if (state.palette) renderPalette(); return undefined; }
  if (!undo || state.pending.has(undo.sessionId) || state.stale) return undefined;
  dropUndo();
  state.pending.add(undo.sessionId);
  detailToken += 1;
  state.receipts.set(undo.sessionId, { kind: "submitting", text: "Undoing…" });
  render();
  // Not a session path: the token names the change.
  const answer = await (undo.send ? undo.send() : post("/api/undo", { token: undo.token }));
  state.pending.delete(undo.sessionId);
  const receipt = answer.kind === "accepted" ? { kind: "accepted", text: answer.data.note ?? undo.undone } : { ...receiptOf(answer), ...(answer.kind === "rejected" && undo.text ? { put: undo.text, session: undo.session } : {}) };
  // An undone Mark read brings the request back.
  if (answer.kind === "accepted") for (const key of state.spent) if (key.startsWith(`${undo.sessionId}:`)) state.spent.delete(key);
  state.receipts.set(undo.sessionId, receipt);
  render();
  // `z` and the palette reach a change on another session: the short line names it, as its dock is not in view.
  const here = viewKey() === viewOf(undo.session ?? { id: undo.sessionId });
  if (!here) showStatus(`${undo.title} · ${receipt.text}`);
  else announce(`Receipt: ${receipt.text}`);
  if (here) void loadDetail();
  return answer.kind;
}

const target = (session) => ({ piSessionId: session.piSessionId, instanceId: session.instanceId });
/** The branch a reply is written under, where Hub can switch it: another page can show another version meanwhile. */
const shownBranch = (session) => state.chat?.id === viewOf(session) && openInteraction()?.editHere && state.chat.branchId !== undefined ? { branchId: state.chat.branchId } : {};
/** Mark read records the request shown, or none. */
/** Wake ends the exact snooze the page showed; the request comes back as due at once. */
const wake = (shown) => write({ id: shown.id }, "wake", { piSessionId: shown.piSessionId, requestId: shown.requestId, revision: shown.revision }, "Woke");
const markRead = (shown, requestId) => write(shown, "read", { piSessionId: shown.piSessionId, requestId }, undefined, { onAccepted: undoable(shown.id), advance: true, spend: requestId });
/** Restore names the bucket it undoes. */
const restore = (shown, bucket) => write(shown, "restore", { piSessionId: shown.piSessionId, bucket, ...(shown.closure ? { closure: shown.closure } : {}) }, undefined, { onAccepted: undoable(shown.id) });
const sendText = (shown, text, what) => write(shown, "reply", { ...target(shown), text, delivery: "send" }, what);
const resumable = (session) => session.status === "stopped" || session.status === "error";

// ---- shared pieces ----

function staleBanner() {
  if (!state.stale) return undefined;
  return h("div", { class: "stale", role: "status" }, state.snapshotAt ? `Reconnecting · data from ${ageSince(state.snapshotAt)}` : "Connecting…");
}

/** `named` prefixes the session's title, for a receipt carried onto another screen; `next` is the session that screen shows. */
function receiptLine(sessionId, named = false, next) {
  const receipt = state.receipts.get(sessionId);
  if (!receipt) return undefined;
  // An undoable change reads "<what happened> · Undo" while its token is fresh.
  const undo = receipt.undo && state.undo?.token === receipt.undo ? state.undo : undefined;
  const session = rows().find((row) => row.id === sessionId) ?? receipt.session;
  const title = named && session?.title;
  // Not a live region: the page's announcer speaks each receipt once.
  return h("div", { class: `receipt ${receipt.kind}` }, title && `${title} · `, receipt.text, next && ` · Next: ${next.title}`,
    wakeable(sessionId, receipt) && [" · ", h("button", { class: "link-btn undo-key", type: "button", onclick: () => { const row = wakeable(sessionId, receipt); if (row) void wake(shownTarget(row)); } }, "Wake")],
    undo && [" · ", h("button", { class: "link-btn undo-key", type: "button", "data-focus": `undo:${sessionId}`, onclick: () => undoLast() }, "Undo")],
    // Never into the draft of another conversation that took this session's place.
    receipt.put && draftKey(session) === draftKey(receipt.session) && [" · ", h("button", { class: "link-btn undo-key", type: "button", onclick: () => {
      state.receipts.set(sessionId, { kind: "accepted", text: "In the reply box · Nothing was sent" });
      putInReply(session, receipt.put);
      render();
    } }, "Put in reply box")]);
}

/** The row whose request this receipt deferred, while that same deferral holds. */
const wakeable = (id, receipt) => receipt?.wake && rows().find((row) => row.id === id && row.snooze?.deferred && row.snooze.requestId === receipt.wake.requestId && row.snooze.until === receipt.wake.until);
/** A receipt part's key: the receipt, and whether its Undo or Wake is still live. */
const receiptKey = (sessionId) => { const receipt = state.receipts.get(sessionId); return JSON.stringify([receipt ?? null, Boolean(receipt?.undo && state.undo?.token === receipt.undo), Boolean(wakeable(sessionId, receipt))]); };

/** A project's colored tile, the same everywhere: its slot from the snapshot, which has none for one project or with the switch off. */
const tileSlot = (name) => state.snapshot?.projects?.find(([project]) => project === name)?.[1];
/** The first letters of the name's first two words, else its first two letters. */
const tileLetters = (name) => { const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean); return [...(words.length > 1 ? words.slice(0, 2).map((word) => [...word][0]).join("") : words[0] ?? name)].slice(0, 2).join("").toUpperCase(); };
const tile = (name) => { const slot = tileSlot(name); return slot !== undefined && h("span", { class: `tile slot-${slot}`, "aria-hidden": "true" }, tileLetters(name)); };
/** Which AI runs a session, with the switch on. `named` where the tag is not written beside it. */
const vendorOf = (item) => state.snapshot?.marks?.modelIcons ? item?.vendor : undefined;
const modelMark = (item, named = true) => vendorOf(item) && h("span", named ? { class: "model-mark", role: "img", "aria-label": `Model ${item.modelTag}`, title: item.modelTag } : { class: "model-mark", "aria-hidden": "true" }, nerdModelIcons[item.vendor]);

const manyGroups = () => new Set(rows().map((row) => row.group)).size > 1;

/**
 * The step as the dashboard's roster names it (`rosterStep()`): the live mode's short in the step short's place, checked
 * when the producer marks the step complete. The readout uses it; a child's `step` is its short.
 */
const stepLabel = (item) => {
  const name = item.mode ?? (item.stepShort || item.step);
  return name && `${name}${item.stepDone ? nerd.ready : ""}`;
};
/** The step label as a span: the mode is a control's state, so it reads in accent. */
const stepSpan = (item, cls = "step mono") => h("span", { class: `${cls}${item.mode ? " mode" : ""}` }, stepLabel(item));

/**
 * The list title's step: the producer's step label, else its short; the live mode's short in its place; `✓` when the
 * producer marks the step complete.
 */
const stepWord = (item) => {
  const name = item.mode ?? (item.step || item.stepShort);
  return name && `${name}${item.stepDone ? ` ${nerd.ready}` : ""}`;
};

/** The dashboard's worktree marker and the word WHERE names it by. */
const WORKTREE_MARKS = { active: [nerd.worktree, "", "worktree"], merge: [nerd.worktreeMerge, "merge", "worktree awaiting merge"], check: [nerd.worktreeCheck, "check", "worktree needs a check"] };
const worktreeGlyph = (kind) => h("span", { class: `wt-mark${kind === "check" ? " warn" : ""}`, role: "img", "aria-label": WORKTREE_MARKS[kind][2], title: WORKTREE_MARKS[kind][2] }, WORKTREE_MARKS[kind][0]);

/**
 * The first line's right side: `↳N`, hidden child requests, the step word, the state dot, the age. The model, the repo
 * count and the worktree live in the summary's Where line, so the title keeps the room.
 * `hidden` counts child requests the reader cannot see: a request on a shown micro row is not counted again.
 */
function rowFacts(session, withStep = true, hidden = session.hiddenChildRequests, compact = false) {
  // A stepper line names the step, so the title does not repeat it, and an orchestrator's line stands for its own; what is left to do stands for a finished step; a mode it does not name stays, as on the dashboard.
  const closure = withStep && session.closure && CLOSURE_LABELS[session.closure];
  const step = withStep && !closure && (compact || !(session.stepper || session.orchestrator) || session.mode) && !(session.remaining && session.stepDone) && stepWord(session);
  // The state word says what the row is about; the dot says only that the agent works; the envelope, as on a folded heading, that a turn waits unread. A
  // request is always unread, and its word already says so. A board card's glyph says it instead.
  const dot = !withStep ? undefined : isLive(session) ? ["live", session.wait?.word ?? "Working"] : session.unread && !session.attention ? ["unread", "Unread"] : undefined;
  return [
    session.runningSubagents ? h("span", { class: "live mono" }, `${nerd.subagents}${session.runningSubagents}`) : undefined,
    // A request's own word takes priority over the hidden child count.
    hidden > 0 ? h("span", { class: session.attention ? "child-asks" : "request", title: `${plural(hidden, "subagent request")}` }, `?${hidden}`, h("span", { class: "child-word" }, " subagent")) : undefined,
    closure ? h("span", { class: "step" }, closure) : step && h("span", { class: `step${session.mode ? " mode" : ""}` }, step),
    session.remaining && h("span", { class: "left", title: `Left to do: ${session.remaining.text}` }, h("span", { class: "left-whole" }, session.remaining.text), h("span", { class: "left-short", "aria-hidden": "true" }, session.remaining.short)),
    dot && h("span", { class: `state-dot ${dot[0]}`, role: "img", "aria-label": dot[1], title: dot[1] }, dot[0] === "unread" && nerd.waiting),
    // A deferred request's wake time takes the age's place, as on the dashboard.
    session.snooze?.deferred ? h("span", { class: "age later" }, `Later ${laterTime(session.snooze.until)}`) : session.age && h("span", { class: "age" }, session.age),
  ];
}

/** The clock as the conversation writes it today, else with the weekday within a week, else with the date, in this device's own time zone. */
function laterTime(until) {
  const at = new Date(until);
  const clockText = clockLabel(until);
  if (at.toDateString() === new Date().toDateString()) return clockText;
  if (until > Date.now() && until - Date.now() < 6 * 86_400_000) return `${at.toLocaleDateString("en-US", { weekday: "short" })} ${clockText}`;
  return `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${clockText}`;
}

/** The dashboard's eight-cell meter, filled by class. The number beside it is the reading; the cells only show it. */
function meter(completed, total, warn = false) {
  const filled = Math.max(0, Math.min(METER_CELLS, Math.round((completed / total) * METER_CELLS)));
  return h("span", { class: `meter${warn ? " warn" : ""}`, "aria-hidden": "true" },
    Array.from({ length: METER_CELLS }, (_, index) => h("i", { class: index < filled ? "on" : undefined })));
}

/** `n/m`, and the lens's unit for a session without a workflow rail, as the dashboard's WHERE: `2/6 committed`. */
const taskUnit = (progress, session) => progress.unit && session && !session.steps?.length ? progress.unit : undefined;
const countParts = (progress, unit) => [`${progress.completed}/${progress.total}`, unit && h("span", { class: "unit" }, ` ${unit}`)];
const taskCount = (progress, session) => countParts(progress, taskUnit(progress, session));

/** A lens list's head meter: one cell per item, in its state, when the items are the whole list; else the eight-cell meter. */
const LIST_CELLS = { done: "on", active: "on now", attention: "on ask", skipped: "on skip" };
function listMeter(list) {
  const whole = list.before + list.after === 0 && list.items.length === list.progress.total;
  return whole ? h("span", { class: "meter", "aria-hidden": "true" }, list.items.map((item) => h("i", { class: LIST_CELLS[item.state] })))
    : meter(list.progress.completed, list.progress.total);
}

/**
 * The dashboard's stepper, drawn from the parts the server fitted: one unbreakable span per node, so a card's
 * line wraps between nodes. The parts' own spaces separate what belongs to one node; the gap separates nodes.
 */
function stepperNodes(stepper, form) {
  const nodes = [];
  for (const part of stepper.parts) {
    if (part.start || !nodes.length) nodes.push([]);
    nodes.at(-1).push(h("span", { class: `sp-${part.tone}` }, part.start ? part.text.trimStart() : part.text));
  }
  return h("span", { class: `step-nodes ${form}` }, nodes.map((parts) => h("span", { class: "sp-node" }, parts)));
}

// ---- list ----

/**
 * A status line's lead in plain words (the server picks it with `rowLead()`), and the word's tone. A request, a fault
 * and a live tool call carry their tone; the other words are muted.
 */
const LINE_WORDS = {
  "request-ready": ["Ready", "request"], "request-question": ["Asks", "request"], "request-blocked": ["Blocked", "request"],
  error: ["Error", "fault"], failed: ["Turn failed", "fault"], interrupted: ["Interrupted"], now: ["Doing", "live"], last: ["Last"], compacting: ["Compacting", "live"], stale: ["Stale"], waiting: ["Waiting"], doing: ["Doing"], sub: ["Subagent"], said: ["Said"], task: ["Task"],
};
/** Parents whose subagents are unfolded in the list: page memory, never stored. */
const unfolded = new Set();
/** Unfolded parents whose ended subagents show as rows too: page memory. */
const endedOpen = new Set();
/** While a search runs, folds are a search-only override (parent id -> open); cleared with the search, so the saved fold stays. */
const searchFolds = new Map();

/** The task meter with its count and unit, as the end of a status line. A fault hides it. */
const rowTasks = (session, unit) => session.progress && !isFault(session) && h("span", { class: "row-tasks", role: "img", "aria-label": `${session.progress.completed} of ${session.progress.total} ${unit ?? "done"}` },
  meter(session.progress.completed, session.progress.total), h("span", { class: "count", "aria-hidden": "true" }, countParts(session.progress, unit)));

/** An orchestrator's `ORCH` before what its line says. */
const runName = () => h("span", { class: "step-name inline run-name" }, "ORCH");
/** `⊛` by the title of an orchestrator whose drawn status line does not read ORCH, so a row carries one of the two. */
const runMark = (session, status) => session.orchestrator && !(status && status.querySelector(".run-name"))
  && h("span", { class: "run-mark", role: "img", "aria-label": "Orchestrator", title: "Orchestrator" }, nerd.orchestration);
/** How long a call has run, once that is long. The row's own age says it when both read the same and that one shows. */
const callAge = (item) => item.callAge && h("span", { class: `row-count call-age${item.callAge === item.age && !item.snooze?.deferred ? " same" : ""}`, title: `Running for ${item.callAge}` }, `· ${item.callAge}`);

/**
 * What a working or resting row says after its name: a state worded alone, or the lead's word and its value. An
 * orchestrator's `count` and a long call's `age` end it and are never cut.
 */
function leadValue(line, named, count, age, working = true) {
  const counted = [count && h("span", { class: "row-count" }, `· ${count}`), age];
  const inRow = named || age;
  // The list reads no live bridge, so it cannot tell a model that thinks from one it waits for.
  if (!line) return h("span", { class: `row-value ${named ? "text" : "working"}${inRow ? " step-line" : ""}` }, named, working && h("span", { class: "one-line" }, "Working"), counted);
  // An unread reply speaks for itself.
  if (line.kind === "reply") return h("span", { class: `row-value${inRow ? " step-line" : ""}` }, named, h("span", { class: "one-line" }, line.text), counted);
  const [word, tone] = LINE_WORDS[line.kind];
  // The value reads as text after its word; a tool call stays muted in the code face.
  return h("span", { class: `row-value${line.kind === "now" || line.kind === "last" ? " tool" : " text"}${inRow ? " step-line" : ""}` }, named,
    h("span", { class: "one-line" }, !(named && (line.kind === "doing" || line.kind === "task")) && [lineWord(word, tone), line.kind === "failed" || line.kind === "interrupted" ? " · " : " "], h("span", { class: "line-text" }, line.text)), counted);
}

/**
 * The row's one status line: the lead's word, then its value on the same line. The task meter ends the line while it
 * fits. A request leads the row itself (`rowParts()`).
 */
function statusRow(session, childrenShown = false) {
  // An orchestrator's line says its count in words.
  const progress = !session.runCount && rowTasks(session, session.progress && taskUnit(session.progress, session));
  // The step's nodes take the whole line and carry their own counts.
  if (session.stepper) return h("div", { class: "status-line" },
    h("span", { class: "row-value text step-line" }, h("span", { class: "step-name inline" }, session.stepper.label), stepperNodes(session.stepper, "compact"), callAge(session)));
  const line = childrenShown && session.line?.kind === "sub" ? undefined : session.line;
  // A working agent with nothing else to say is thinking, as the chat's activity line says.
  const thinking = !line && Boolean(session.work);
  if (!line && !thinking && !progress && !session.runCount) return undefined;
  return h("div", { class: "status-line" }, line || thinking || session.runCount ? leadValue(line, session.runLine && runName(), session.runCount, callAge(session), thinking) : h("span", { class: "row-value" }), progress);
}

/** What a request or fault leads its board card with, as an Inbox request row does. */
function cardEvidence(session) {
  const { line } = session;
  const attention = !turnFailed(session) && session.attention;
  if (!attention && !isFault(session)) return undefined;
  const text = attention ? attention.title || attention.text : line?.tone === "fault" ? line.text : undefined;
  return h("div", { class: "status-line outcome" }, lineWord(...LINE_WORDS[attention ? `request-${attention.kind}` : turnFailed(session) ? "failed" : "error"]), text && [" ", h("span", { class: "line-text" }, text)]);
}

/**
 * The status under any other card: the finished step with the one after it, else what the session does in the board's
 * full form, with the task meter. Its lane names the step, so only a run names itself. `foreign`: the card sits under
 * Other active.
 */
function cardStatus(session, foreign) {
  const line = session.boardLine ?? session.line;
  const next = session.steps?.[session.stepAt];
  const done = () => h("div", { class: "status-line" }, h("span", { class: "row-value step-done one-line" }, `Done · ${next ? `next ${titleCase(next.label ?? next.short)}` : "last step"}`));
  // Work that goes on past the finished step keeps its line; the check beside the title says the step is done.
  const busy = isLive(session) || session.wait || line?.kind === "compacting" || line?.kind === "stale" || line?.kind === "interrupted";
  if (session.stepDone && !busy) return done();
  const progress = rowTasks(session, session.progress?.unit);
  const stepper = session.boardStepper ?? session.stepper;
  const named = foreign && session.runLine && runName();
  const age = callAge(session);
  // The ticket line already names the task.
  const shown = line?.kind === "task" && line.text === session.subtitle ? undefined : line;
  const recap = session.activity && line?.kind !== "compacting" && line?.kind !== "waiting" && line?.kind !== "interrupted";
  const value = stepper ? h("span", { class: "row-value text" }, named || stepper.kind === "run" && h("span", { class: "step-name inline" }, stepper.label), age ? h("span", { class: "row-value step-line" }, stepperNodes(stepper, "wrap"), age) : stepperNodes(stepper, "wrap"))
    // The producer's activity goes ahead of any other line, as on the dashboard's board.
    : recap ? h("span", { class: `row-value text recap${age ? " step-line" : ""}` }, h("span", { class: "one-line" }, session.activity), age)
    : shown || session.work ? leadValue(shown, named, undefined, age) : undefined;
  if (!value && !progress) return session.stepDone ? done() : undefined;
  return h("div", { class: "status-line board-line" }, value, progress);
}

const waitFact = ({ on }) => `Waiting for ${on}`;
/** The lead's word at the start of a status line, in its tone. */
const lineWord = (word, tone) => h("span", { class: `state-word${tone ? ` ${tone}` : ""}` }, word);

/** How deep a subagent sits among the `shown` rows of its group: one it hangs under that is not there does not indent it. */
function nesting(child, shown, all) {
  let depth = 0;
  for (let up = child; (up = all.find((other) => other.id === up.under));) if (shown.includes(up)) depth += 1;
  return depth;
}
/** A subagent's list item, indented by its depth (`--depth`; the page's policy allows no style attribute). */
function nestedItem(props, depth, ...parts) {
  const item = h("li", { ...props, "aria-level": depth + 1 }, ...parts);
  item.style.setProperty("--depth", depth);
  return item;
}

/** A runner goes by its ticket, as in the list; any other subagent by its name. */
const childLabel = (child) => child.ticket ?? child.name;
/** What a running subagent waits to hear, in place of its task. */
const asksWords = (child) => [h("span", { class: "glyph request", role: "img", "aria-label": KIND_LABELS.question }, KIND_GLYPHS.question), " ", child.asks];

/** One subagent under its parent: branch mark, state, name, its step, then its DOING or task. */
function microRow(parent, child, depth) {
  const word = rowWord(child);
  return nestedItem({}, depth, h("a", { class: child.attention === "ready" ? "micro ready" : "micro", href: `#/s/${parent.id}/a/${child.id}`, "aria-current": parent.id === route() && child.id === childRoute() ? "page" : undefined, "data-focus": `child:${parent.id}:${child.id}`, onclick: (event) => openChildFromList(event, parent.id, child.id) },
    h("span", { class: "branch", "aria-hidden": "true" }, "└"),
    // The child's own request replaces its state glyph, as on the dashboard's micro row.
    stateGlyph(child, child.attention, { title: child.attention ? KIND_LABELS[child.attention] : word, "aria-hidden": "true" }),
    h("span", { class: "sr" }, `${child.attention ? KIND_LABELS[child.attention] : word}, `),
    // A runner of one of the parent's tickets is named by it.
    h("span", { class: "micro-name" }, child.ticket ? `${nerd.orchestration} ${child.ticket}` : child.name),
    child.step && stepSpan(child),
    (child.compacting || child.text) && h("span", { class: "micro-text" }, child.compacting ? "Compacting…" : child.text), callAge(child)),
    child.ended && h("button", { class: "link-btn micro-remove", type: "button", title: "Remove from the list", "aria-label": `Remove ${child.name}`, "data-focus": `remove:${child.id}`,
      onclick: () => void removeHelpers(parent.id, [{ id: child.id, at: child.endedAt }]) }, icon("close")));
}

/** A child matches what its micro row shows (name, runner ticket and text) and its launch task. */
const childMatches = (child, query) => [child.name, child.ticket, child.text, child.task].filter(Boolean).join("\n").toLowerCase().includes(query);

/** An ended child that did not fail folds with the others like it, as in the dashboard. */
const foldsAway = (child) => Boolean(child.ended) && child.ended !== "failed";

/**
 * A parent's subagents as the list shows them: a search shows the matching children unless its own fold says otherwise;
 * without a search, the saved fold. `shown` are the micro rows on screen; `ended` is the line the ended ones fold under,
 * absent while a search shows only its matches.
 */
function childFold(session, board = false) {
  const queries = textQueries();
  const query = queries.length > 0;
  const children = board ? [] : session.children ?? [];
  const treeOpen = query ? searchFolds.get(session.id) ?? (unfolded.has(session.id) || children.some((child) => childHit(child, queries))) : unfolded.has(session.id);
  const whole = !query || unfolded.has(session.id) || searchFolds.get(session.id);
  const shown = !treeOpen ? [] : children.filter((child) => whole ? !foldsAway(child) || endedOpen.has(session.id) || (query && childHit(child, queries)) : childHit(child, queries));
  return { query, children, treeOpen, shown, ended: treeOpen && whole ? session.endedFold : undefined };
}

/** Child requests the reader cannot see: a request on a shown micro row is not counted again. */
const hiddenRequests = (session, fold = childFold(session)) => session.hiddenChildRequests - fold.shown.filter((child) => child.attention).length;

/** A row's node stays; only its parts whose data changed are rebuilt. */
function syncRow(li, row) {
  li.className = row.className;
  sync(li, row.parts);
}

/**
 * A board card: the state glyph and the project, the title, the ticket, then one status; a request or fault leads it
 * instead. The check beside the title says only that the step is complete, whatever the session does. A tap selects the
 * card beside the board; the lane is its step, so only a card under Other active (`foreign`) names its own.
 */
function cardMain(session, foreign, { fault, hidden, link }) {
  const attention = !fault && session.attention;
  const step = foreign && (session.step ?? session.stepShort);
  const evidence = cardEvidence(session);
  const status = !evidence && cardStatus(session, foreign);
  return h("a", link, evidence,
    h("div", { class: "head" },
      attention ? h("span", { class: "glyph request", title: KIND_LABELS[attention.kind] }, KIND_GLYPHS[attention.kind])
        : h("span", { class: `glyph${fault ? " fault" : isLive(session) ? " live" : ""}`, title: turnFailed(session) ? LINE_WORDS.failed[0] : STATUS_WORDS[session.status] ?? session.status }, fault ? nerd.error : STATUS_GLYPHS[session.status]),
      tile(session.group), h("span", { class: "project", title: session.group }, session.group || "—"), h("span", { class: "fill" }),
      step && h("span", { class: "step" }, step), rowFacts(session, false, hidden)),
    h("div", { class: "card-title" }, h("span", { class: "title", title: session.title }, session.title), runMark(session, status),
      session.stepDone && h("span", { class: "done-mark", role: "img", "aria-label": "Step done", title: "Step done" }, nerd.ready), session.unopened && h("span", { class: "new", title: "not opened yet" }, "new"), modelMark(session)),
    session.ticketId || session.subtitle ? h("p", { class: "ticket-line one-line" }, [session.ticketId, session.subtitle].filter(Boolean).join(" · ")) : undefined,
    status);
}

/**
 * A list row or a board card as keyed parts: each key covers everything its part reads, so an unchanged part keeps its
 * node. `board` is `"step"` or `"other"` for a card, by its lane. `micro` is the subagents' own `li`, a sibling of the row.
 */
function rowParts(session, board, tier, preview = false) {
  const fault = isFault(session);
  // A failed turn leads its row; the older request stays in the session's own view.
  const attention = turnFailed(session) ? undefined : session.attention;
  const fold = childFold(session, board);
  const { query, children, treeOpen, shown, ended } = fold;
  // One row is the open one: the open subagent's own while it shows, else its parent.
  const openChildId = session.id === route() && shown.find((child) => child.id === childRoute())?.id;
  const open = session.id === route() && !openChildId;
  // Every working row starts with its project; under a repository heading that says the same it adds nothing.
  const archived = tier === "archived";
  const project = !archived && !(tier?.startsWith("repo:") && session.repo?.same) ? session.group : "";
  const showGroup = Boolean(archived && session.group && manyGroups());
  const hidden = hiddenRequests(session, fold);
  const underNew = tier === "new";
  const compact = (tier === "quiet" || tier === "archived") && !fault && session.line?.kind !== "stale" && session.line?.kind !== "interrupted";
  const proof = session.evidence;
  const cue = proof ? proof.kind === "file" ? `${proof.action} · ${proof.label}` : proof.action : attention?.recommendation;
  const link = { class: "row-main", href: previewHref(session.id), "data-focus": `row:${session.id}`,
    "aria-current": open ? "page" : undefined, "aria-details": preview ? "request-pane" : undefined, onclick: openFromList, onkeydown: enterFromList };
  const main = board ? () => cardMain(session, board === "other", { fault, hidden, link }) : () => {
    // Open micro rows name the subagents, so the line does not repeat SUB above them.
    const status = !attention && !compact && statusRow(session, shown.length > 0);
    const titleWords = [
      // Without fault text the lead can be absent or belong to another fact. Keep it intact.
      fault && session.line?.tone !== "fault" && lineWord(...LINE_WORDS[turnFailed(session) ? "failed" : "error"]),
      // `new` follows the title unless the row sits under the NEW heading, which already says it.
      h("span", { class: "title" }, session.title), runMark(session, status), session.unopened && !underNew && h("span", { class: "new", title: "not opened yet" }, "new")];
    return h("a", link,
    attention && h("div", { class: "status-line outcome" }, lineWord(...LINE_WORDS[`request-${attention.kind}`]), " ",
      h("span", { class: "line-text" }, attention.title || attention.text)),
    h("div", { class: `head${project && attention ? " shared" : ""}` },
      project ? [tile(project), h("span", { class: "project", title: project }, project), attention && titleWords] : titleWords,
      showGroup && h("span", { class: "group" }, session.group), h("span", { class: "fill" }),
      !(project && !attention) && modelMark(session), rowFacts(session, true, hidden, compact)),
    project && !attention && h("div", { class: "head title-line" }, titleWords, modelMark(session)),
    attention ? attention.kind !== "question" && cue && h("div", { class: "rec one-line" }, cue) : status);
  };
  // The key shows what is visible: a search can reveal children without unfolding the saved fold, and then the key
  // reads as open; a tap saves the fold the other way from what it shows.
  const expanded = shown.length > 0 || Boolean(ended);
  const disclose = () => h("button", { class: "disclose", type: "button", "aria-expanded": String(expanded), "aria-label": `${session.title}: subagents`,
    "data-focus": `fold:${session.id}`, onclick: () => {
      // During a search the tap changes only this search's fold; otherwise the saved one.
      if (query) searchFolds.set(session.id, !expanded);
      else if (expanded) unfolded.delete(session.id); else unfolded.add(session.id);
      render();
    } },
    icon(expanded ? "down" : "right"));
  // Micro rows sit outside the parent's selection.
  const more = treeOpen && session.moreChildren ? session.moreChildren : 0;
  const moreRow = (count) => count > 0 && h("li", {}, h("button", { class: "micro more", type: "button", onclick: () => openAllSubs(session.id) }, `+ ${count} more`));
  const showEnded = Boolean(ended) && endedOpen.has(session.id);
  const nestedRows = (group) => group.map((child) => microRow(session, child, nesting(child, group, children)));
  const micro = !board && (shown.length || more || ended) ? () => h("li", { class: "micro-host" }, h("ul", { class: "micro-list" },
    nestedRows(shown.filter((child) => !foldsAway(child))), moreRow(more),
    ended && h("li", {}, h("button", { class: "micro ended-fold", type: "button", "aria-expanded": String(showEnded), "data-focus": `ended:${session.id}`, onclick: () => {
      if (!endedOpen.delete(session.id)) endedOpen.add(session.id);
      render();
    } }, icon(showEnded ? "down" : "right"), ended.text),
      h("button", { class: "link-btn micro-remove", type: "button", title: "Remove from the list", "aria-label": `Remove all ${ended.text}`, "data-focus": `remove-all:${session.id}`, onclick: () => void removeHelpers(session.id, ended.endings) }, "Remove all")),
    nestedRows(shown.filter(foldsAway)), showEnded && moreRow(ended.count - children.filter(foldsAway).length))) : undefined;
  // The micro rows have their own part, so a child's update leaves the parent's row as it is.
  const { children: _children, endedFold: _ended, ...own } = session;
  // A receipt carried onto the next request's screen shows there, not twice.
  const kept = state.receipts.get(session.id);
  const receipt = (attention || fault || (kept?.here && viewKey() !== session.id)) && state.carried?.from !== session.id ? kept : undefined;
  return {
    className: attention?.kind === "ready" ? "row ready" : "row",
    parts: [
      ["disclose", JSON.stringify([session.title, expanded, query]), children.length > 0 && disclose],
      ["main", JSON.stringify([own, tileSlot(session.group), vendorOf(session), open, preview, board, project, showGroup, underNew, compact, hidden, expanded]), main],
      ["receipt", JSON.stringify([receipt ?? null, Boolean(receipt?.undo && state.undo?.token === receipt.undo)]), receipt && (() => receiptLine(session.id))],
    ],
    micro: [`micro:${session.id}`, JSON.stringify([shown, more, ended, showEnded, openChildId]), micro],
  };
}

/**
 * The first line gives way as the list narrows. A project on its own line sheds the step and shortens what is left to do before it is cut, then the age and that label go
 * to keep twelve characters. Beside a title (a request, a row without a project) the title is cut first: the step, the
 * group, the age, then `new` go until it keeps twelve characters (or all of a shorter one). `only` limits the fit to
 * those rows, as after a patch.
 */
function fitRows(root, only) {
  const within = (selector) => only ? only.flatMap((row) => [...row.querySelectorAll(selector)]) : [...root.querySelectorAll(selector)];
  const heads = only ? within(".head") : within(".row .head");
  if (!heads.length) return;
  // Names come in a few sizes and weights. Measure twelve characters once per kind, not per row.
  const lead = (head) => head.querySelector(head.classList.contains("shared") ? ".title" : ".project, .title");
  const kindOf = (head) => `${lead(head).className}:${head.previousElementSibling?.classList.contains("outcome") ?? false}`;
  const widths = new Map();
  for (const head of heads) {
    const kind = kindOf(head);
    if (widths.has(kind)) continue;
    const probe = h("span", { class: `${lead(head).className} fit-probe`, "aria-hidden": "true" }, "0".repeat(12));
    head.append(probe);
    widths.set(kind, probe.getBoundingClientRect().width);
    probe.remove();
  }
  const roomy = (el, width = widths.values().next().value) => el.clientWidth + 0.5 >= Math.min(el.scrollWidth, width);
  // Reads and writes are batched across rows for each step: one layout per step, not one per row.
  // `new` goes last, as the dashboard keeps it past the title's truncation.
  const drops = ["drop-model", "drop-step", "short-left", "drop-group", "drop-age", "drop-left", "drop-new"];
  for (const head of heads) head.classList.remove(...drops);
  let crowded = heads;
  for (const drop of drops) {
    // A project alone on its line is worth more than the step.
    crowded = crowded.filter((head) => !roomy(lead(head), (drop === "drop-model" || drop === "drop-step" || drop === "short-left") && lead(head).matches(".project") ? Infinity : widths.get(kindOf(head))));
    if (!crowded.length) break;
    for (const head of crowded) head.classList.add(drop);
  }
  // The task meter ends the status line only while the value keeps as much room; its unit goes first.
  // A board card's meter wraps under its value instead.
  let lines = within(".status-line:not(.board-line):has(.row-tasks)");
  for (const line of lines) line.classList.remove("drop-unit", "drop-tasks");
  for (const drop of ["drop-unit", "drop-tasks"]) {
    lines = lines.filter((line) => { const value = line.querySelector(".row-value > :first-child"); return value && !roomy(value); });
    for (const line of lines) line.classList.add(drop);
  }
}

const answered = (question, entry) => Boolean(entry.text.trim()) || (question.multiSelect ? entry.selected.size > 0 : entry.option !== undefined);
/** The first unanswered question after `at`, wrapping round; `at` itself when every other one has an answer. */
const nextUnanswered = (request, form, at) => {
  const count = request.questions.length;
  for (let offset = 1; offset < count; offset += 1) {
    const index = (at + offset) % count;
    if (!answered(request.questions[index], form[index])) return index;
  }
  return at;
};
const focusKey = (key) => document.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus();
/** A key hint for a fine pointer. It always takes its space, so showing it moves nothing; touch never shows it. */
const hint = (key) => h("kbd", { class: "hint", "aria-hidden": "true" }, key);

/**
 * The dashboard's answer keys inside the answer form. Tab, Space and Enter on a button stay the browser's own. In the
 * typed answer Enter commits; in a note it saves; on a choice it calls `enter(at)`. `card` acts on the question that
 * holds focus: option(at, index), go(at), typed(at), note(at), commit(at), enter(at), and chosen(at) after a number
 * chose an option. A key pressed outside the form comes with the form's own element as `el` (`printedKey()`).
 */
function answerKeys(at, card) {
  return (event, el = event.target) => {
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey) return;
    const role = el.dataset.role;
    // A held key acts once: its repeats would activate the control focus moved to, such as Send. Text fields keep them.
    if (event.repeat && !role && (event.key === "Enter" || event.key === " " || /^[1-9]$/u.test(event.key))) { event.preventDefault(); return; }
    if (event.key === "Escape") {
      event.preventDefault();
      // From a field back to its question; from the question out of the card.
      if (role) card.go(at); else el.blur();
      return;
    }
    if (role) {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (event.repeat || event.shiftKey) return;
      if (role === "note") card.go(at); else card.commit(at);
      return;
    }
    // Enter on a choice moves on, or sends from the last question, as the dashboard's Enter does.
    if (event.key === "Enter" && card.enter && el.matches("input")) { event.preventDefault(); card.enter(at); return; }
    // Letters, numbers and arrows only with a hardware keyboard: a touch keyboard has no focus in the card to use them.
    if (!desk.matches || event.shiftKey || el.matches("pre") && event.key.startsWith("Arrow")) return;
    const run = {
      ArrowLeft: () => card.go(at - 1), ArrowRight: () => card.go(at + 1), t: () => card.typed(at), n: () => card.note(at),
    }[event.key];
    if (run) { event.preventDefault(); run(); return; }
    if (!/^[1-9]$/u.test(event.key)) return;
    const option = card.option(at, Number(event.key) - 1);
    if (!option || option.disabled) return;
    event.preventDefault();
    // A number can be pressed far down a long preview. Reveal its choice before shrinking the page.
    const root = sessionRoot();
    const rect = option.getBoundingClientRect();
    if (rect.top < root.querySelector(".band").getBoundingClientRect().bottom || rect.bottom > (root.querySelector(".dock")?.getBoundingClientRect().top ?? innerHeight)) {
      option.scrollIntoView({ block: "center" });
    }
    option.click();
    card.chosen?.(at);
  };
}

/**
 * What the screen shows since the reader's last own step: the questionnaire, and in the right pane the session. When
 * one takes another's place by itself (a newer request, an advance after an answer), a key meant for the one before
 * must not answer it or send its draft.
 */
let onScreen = {};
let movedAt = 0;
const FORM_SETTLE_MS = 1_000;
function screenMoved() { movedAt = Date.now(); onScreen.form ??= ""; }
function noteShown(kind, id) {
  if (onScreen.view !== viewGeneration) { onScreen = { view: viewGeneration }; movedAt = 0; }
  const was = onScreen[kind];
  onScreen[kind] = id;
  if (was !== undefined && was !== id) screenMoved();
}
/** Too soon after such a change for a key pressed outside the form. */
const screenUnseen = () => Date.now() - movedAt < FORM_SETTLE_MS;

/** What an accepted answer chose: the option's label for one question, else the count. Long labels are cut. */
function answerLabel(request, answers) {
  if (answers.length > 1) return `${answers.length} answers`;
  const [answer] = answers;
  const options = request.questions[answer.questionIndex].options;
  const label = answer.kind === "custom" ? "Your answer" : (answer.optionIndices ?? [answer.optionIndex]).map((index) => options[index].label).join(", ");
  return label.length > RECEIPT_LABEL_MAX ? `${label.slice(0, RECEIPT_LABEL_MAX - 1).trimEnd()}…` : label;
}
const RECEIPT_LABEL_MAX = 40;

/**
 * The one answer send, from the session's form or the right pane's. `session` carries the conversation and bridge the
 * detail confirmed (`answerable()`). Accepted, the exact questionnaire is retired before anything renders, then the form is spent.
 */
async function sendAnswers(session, request, requestId) {
  const current = answersFor(request, formFor(session, request));
  if (!current) return undefined;
  const sent = await write(session, "answer", { ...target(session), toolCallId: request.toolCallId, requestId, answers: current }, answerLabel(request, current),
    { advance: true, spend: requestId, onAccepted: () => { retire(session, request, requestId); } });
  if (sent !== "accepted") return sent;
  dropForm(formKey(session, request));
  render();
  return sent;
}

/** Soft wrap for reading; the answer and note are still single-line values. */
function answerField(props, update) {
  return h("textarea", { rows: 1, autocomplete: "off", ...props, oninput: ({ target }) => {
    if (target.value.includes("\n")) {
      // A paste can land in the middle. Assigning the cleaned value would move the caret to the end.
      const caret = target.selectionStart;
      target.value = target.value.replaceAll("\n", " ");
      target.setSelectionRange(caret, caret);
    }
    update(target.value);
  } });
}

/** A per-question note (8,192 UTF-16 units, as in the dashboard). It never counts as an answer. */
const noteField = (entry, focus, busy) => h("label", { class: "q-note-field" }, h("span", { class: "label" }, "Note for this question"),
  answerField({ class: "field note-field", value: entry.notes, maxLength: 8192, placeholder: "Note for the agent", "aria-label": "Note", disabled: busy,
    enterKeyHint: "done", "data-role": "note", "data-focus": focus }, (value) => { entry.notes = value; saveDrafts(); }));

/** The dashboard's `[Recommended]`: the server strips an explicit marker from the option and flags it. */
const recommendedBadge = (option) => option.recommended && h("span", { class: "badge" }, "Recommended");
/** A lone trailing catch-all stays a choice, with the typed answer on its row, as the dashboard's question panel does. */
const catchAllRow = (option, typed) => h("div", { class: "catch-row" }, option, typed);

/** Answer selects the preview and focuses the form once it is there. `queue` keeps the queue's intent; else it is a pick. */
function answerSession(id, queue = false) {
  state.answerFocus = id;
  openPreview(id, undefined, false, queue);
  render(false);
}

/**
 * One search over what a row shows, plus the dashboard filter's terms (`search`: repos, agent and task, ticket copy,
 * the producer's activity, lens DOING and stage labels).
 */
function matches(session, query) {
  const haystack = [session.title, session.group, session.ticketId, session.subtitle, session.step, session.stepShort, session.attention?.text, ...session.search].filter(Boolean).join("\n").toLowerCase();
  return haystack.includes(query);
}

// ---- filters: kept in the address (`?status=waiting&group=ui&by=repo`), so a refresh or a shared link shows the same list ----

const FILTER_STATUSES = ["starting", "running", "waiting", "idle", "error", "stopped"];
const FILTER_LIFECYCLES = ["active", "backlog", "archived"];
const titleCase = (value) => `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
/** The dashboard's filter labels: "Status: Waiting", "Lifecycle: Backlog", "Group: beta". */
const filterLabel = (filter) => filter.kind === "later" ? "Later" : filter.kind === "text" ? `Search: ${filter.value}` : `${titleCase(filter.kind)}: ${filter.kind === "group" ? filter.value : titleCase(filter.value)}`;
/** A chip names the value only. */
const chipLabel = (filter) => filter.kind === "later" ? "Later" : filter.kind === "text" ? `"${filter.value}"` : filter.kind === "group" ? filter.value : titleCase(filter.value);
const filtering = () => state.filters.length > 0;
/** The typed text chips, lowercased: the search that also reveals matching subagents. */
const textQueries = () => state.filters.filter((filter) => filter.kind === "text").map((filter) => filter.value.toLowerCase());
const childHit = (child, queries) => queries.some((query) => childMatches(child, query));
const sectionOf = (tier) => tier === "backlog" || tier === "archived" ? tier : "active";

/** Kinds combine with AND; several values of one kind with OR. */
function passes(session, section) {
  const values = (kind) => state.filters.filter((filter) => filter.kind === kind).map((filter) => filter.value);
  const [status, lifecycle, group, text] = [values("status"), values("lifecycle"), values("group"), textQueries()];
  const later = state.filters.some((filter) => filter.kind === "later");
  return (!later || Boolean(session.snooze?.deferred)) && (!status.length || status.includes(session.status)) && (!lifecycle.length || lifecycle.includes(section))
    && (!group.length || group.includes(session.group))
    && (!text.length || text.some((query) => matches(session, query)) || Boolean(session.children?.some((child) => childHit(child, text))));
}

const FILTER_KINDS = ["status", "lifecycle", "group", "text", "later"];
/** Every history entry shows the current filters: Back moves between screens, never between filters. True when it had others. */
function writeFilters() {
  const params = new URLSearchParams(state.filters.map(({ kind, value }) => [kind, value]));
  if (state.byRepo) params.append("by", "repo");
  const search = String(params) && `?${params}`;
  if (location.search === search) return false;
  history.replaceState(history.state, "", `${location.pathname}${search}${location.hash}`);
  return true;
}
/** The address's filters; a value this page does not know is left out. */
function readFilters() {
  const known = { status: FILTER_STATUSES, lifecycle: FILTER_LIFECYCLES };
  for (const [kind, given] of new URLSearchParams(location.search)) {
    const value = kind === "later" ? "" : given.trim();
    if (kind === "by") state.byRepo = value === "repo";
    else if (FILTER_KINDS.includes(kind) && (value || kind === "later") && (known[kind]?.includes(value) ?? true)
      && !state.filters.some((filter) => sameFilter(filter, { kind, value }))) state.filters.push({ kind, value });
  }
}

const sameFilter = (a, b) => a.kind === b.kind && (a.kind === "text" ? a.value.toLowerCase() === b.value.toLowerCase() : a.value === b.value);
/** Toggle one filter; any change ends the search-only folds. */
function toggleFilter(filter) {
  const at = state.filters.findIndex((applied) => sameFilter(applied, filter));
  state.filters = at >= 0 ? state.filters.filter((_, index) => index !== at) : [...state.filters, filter];
  searchFolds.clear();
  writeFilters();
  render();
}
function removeFilter(filter) {
  state.filters = state.filters.filter((applied) => applied !== filter);
  searchFolds.clear();
  writeFilters();
  render();
  renderPalette();
}

/** The applied filters as removable chips, in the order applied: under the tabs and in the palette's field. */
function filterChips(after, { grouping = true } = {}) {
  // The hit box is 44px of padding around a small face, so the chip sits on the count's line at the count's size.
  const chip = (name, label, remove) => h("button", { class: "filter-chip", type: "button", "aria-label": `Remove ${name}`, onclick: () => { remove(); after?.(); } },
    h("span", { class: "chip-face" }, h("span", { class: "chip-label" }, label), h("span", { class: "chip-x", "aria-hidden": "true" }, icon("close"))));
  return [...state.filters.map((filter) => chip(filterLabel(filter), chipLabel(filter), () => removeFilter(filter))),
    // Grouping is not a filter, but it is removed the same way.
    grouping && state.byRepo && chip(REPO_GROUPING, "By repo", () => toggleRepo())].filter(Boolean);
}

const REPO_GROUPING = "Group by repo";
/** `v`: the list under repository headings instead of tiers; filters and search still apply. */
function toggleRepo() {
  state.byRepo = !state.byRepo;
  writeFilters();
  render();
  renderPalette();
}

/** The tightest quota window across accounts, once it runs low; it opens Usage. */
function quotaChip(limits) {
  const windows = limits?.flatMap((account) => account.windows.map((window) => ({ ...window, account: account.label, stale: account.stale }))) ?? [];
  if (!windows.length) return undefined;
  const tight = windows.reduce((a, b) => b.left < a.left ? b : a);
  if (tight.left > QUOTA_LOW) return undefined;
  // A narrow line shortens the account's name before the reading.
  return h("button", { class: "quota", type: "button", "aria-label": `Limits, ${tight.account} ${tight.left}% left`, onclick: () => showView("usage") },
    h("span", { class: "quota-name" }, tight.account), h("span", { class: "quota-left" }, ` ${tight.stale ? "~" : ""}${tight.left}% left`));
}

/** The views the band's tabs lead to. */
const TABS = [["inbox", "Inbox"], ["board", "Board"], ["usage", "Usage"]];
/**
 * Inbox, Board and Usage as flat text keys, the current one marked and inert. A tab goes to its own view: it never
 * toggles like `S` or `u` (`showView()`).
 */
function viewTabs(current) {
  return h("nav", { class: "tabs", "aria-label": "Views" }, TABS.map(([view, label]) => view === current
    ? h("button", { class: "tab", type: "button", "aria-current": "page", "data-view": view }, label)
    : h("button", { class: "tab", type: "button", "data-view": view, onclick: () => showView(view) }, label)));
}


/**
 * One icon of the bundled font, in the current color and hidden from assistive tech: its control carries the name.
 * CSS draws it from `data-icon`, so the control's own text never holds an icon character.
 */
const glyphIcon = (glyph) => h("span", { class: "icon", "aria-hidden": "true", "data-icon": glyph });
const icon = (name) => glyphIcon(webIcons[name]);
const brand = (view) => h("h1", { class: "band-title brand" }, glyphIcon(nerdIcons.brand), "Hub",
  view && h("span", { class: "sr" }, ` · ${VIEW_TITLES[view]}`));

/** Only where the list can sit beside the session. */
function sideToggle() {
  if (!roomy.matches) return undefined;
  const label = sideOff ? "Show session list" : "Hide session list";
  return h("button", { class: "icon-btn side-toggle", type: "button", "aria-label": label, title: `${label} (${MOD}B)`, onclick: toggleSide }, icon("panel"));
}

function toggleSide() {
  sideOff = !sideOff;
  stored((store) => store.setItem(SIDE_KEY, sideOff ? "off" : "on"));
  render();
}

/**
 * A tier folds only by the reader's choice and only while nothing filters the list: a filter shows every match. A
 * lifecycle filter that selects Backlog or Archived unfolds that section, since that is what it asks to see.
 */
const folded = (tier) => !filtering() && tier !== "needs-you" && tier !== "new" && state.collapsed.has(tier);

/** The list's sections: by tier, or by repository with tier order inside each; Backlog and Archived follow either way. */
function listSections() {
  const sections = tierSections();
  if (!state.byRepo) return sections;
  const repos = new Map();
  for (const section of sections.filter((item) => item.tier !== "backlog" && item.tier !== "archived")) {
    for (const session of section.sessions) {
      const key = session.repo?.key ?? "";
      if (!repos.has(key)) repos.set(key, { tier: `repo:${key}`, repo: session.repo?.label ?? "", sessions: [] });
      repos.get(key).sessions.push(session);
    }
  }
  return [...[...repos.values()].sort((a, b) => a.repo.localeCompare(b.repo)), ...sections.filter((item) => item.tier === "backlog" || item.tier === "archived")];
}

/** The list's tiers after the filters: the tiers, then Backlog, then Archived. */
function tierSections() {
  const snapshot = state.snapshot;
  return [...snapshot?.tiers ?? [],
    ...snapshot?.backlog?.length ? [{ tier: "backlog", sessions: snapshot.backlog }] : [],
    ...snapshot?.archived?.length ? [{ tier: "archived", sessions: snapshot.archived }] : []]
    .map((tier) => ({ ...tier, sessions: filtering() ? tier.sessions.filter((session) => passes(session, sectionOf(tier.tier))) : tier.sessions }))
    .filter((tier) => tier.sessions.length);
}

/** Sessions in the order the screen shows them: the board's cards, else the list's rows without its folded sections. */
function shownRows() {
  if (onBoard()) return boardLanes().flatMap((lane) => lane.cards);
  return listSections().filter((tier) => !folded(tier.tier)).flatMap((tier) => tier.sessions);
}

/** `j` and `k`: the session after or before the open one, in the order shown. */
function stepSession(delta) {
  const list = shownRows();
  if (!list.length) return;
  const at = list.findIndex((row) => row.id === route());
  const next = list[at < 0 ? (delta > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + delta))];
  if (next.id === route()) return;
  openPreview(next.id);
  revealPick();
}
/** The chosen row or card, scrolled into view. A card also takes focus, never from a field, so Enter opens it. */
function revealPick() {
  const row = document.querySelector(':is(#side, .board) .row-main[aria-current="page"]');
  row?.scrollIntoView({ block: "nearest" });
  if (onBoard() && pageKeysAct(document.activeElement)) row?.focus({ preventScroll: true });
}
const chosenCard = (el) => Boolean(el?.matches('.board .row-main[aria-current="page"]'));

/** `h` and `l` on the board: the first card of the step before or after the chosen one that has cards. */
function stepLane(delta) {
  const lanes = boardLanes().filter((lane) => lane.cards.length);
  if (!lanes.length) return;
  const at = lanes.findIndex((lane) => lane.cards.some((card) => card.id === route()));
  const lane = lanes[at < 0 ? (delta > 0 ? 0 : lanes.length - 1) : at + delta];
  if (!lane) return;
  openPreview(lane.cards[0].id);
  revealPick();
}

/** The state of a session's history entry opened from the list or the board: Back steps back, and names the board. */
const entryFrom = () => ({ fromList: true, ...(onBoard() ? { fromBoard: true } : {}) });
/**
 * The first card chosen on the board gets one entry above the board's; `under` says how the board was opened and how far
 * down its entry is, so leaving the board from a chosen card steps over both.
 */
const pickEntry = () => {
  const { view, fromInbox, under } = history.state ?? {};
  return { ...entryFrom(), under: { view: under?.view ?? view, fromInbox: under?.fromInbox ?? fromInbox, steps: (under?.steps ?? 0) + 1 } };
};
/** Leaving the board for a session: its entry keeps the scroll place, so Back returns to it. */
const keepBoardPlace = () => { if (pageView() === "board") history.replaceState({ ...history.state, y: window.scrollY }, "", location.href); };
/** The step back off a chosen card, until its route lands or the browser swallowed it: a second leave never steps twice. */
let leavingPick;
/** The removed subagent's view being left for its parent, until the route lands. */
let leavingChild;
/** Back to the plain board from its chosen card. */
function leavePick() {
  if (afterSheet(leavePick)) return;
  if (leavingPick || !boardPick()) return;
  if (history.state?.under) {
    leavingPick = setTimeout(() => { leavingPick = undefined; }, BACK_WAIT_MS);
    history.back();
    return;
  }
  history.replaceState(null, "", "#/board");
  onRoute();
}
/**
 * The chosen session left the board, or its conversation was replaced. Its reply and answers stay in their stores, and
 * the reader hears so; an action of this page keeps its receipt with Undo in view (`goneFrom`).
 */
let goneFrom;
function leaveGone() {
  const row = rows().find((session) => session.id === boardPick());
  if (!row) goneFrom = undefined;
  else {
    const key = draftKey(row);
    if (draftOf(key) || shotsOf(key) || [...state.forms].some(([name, form]) => name.startsWith(`${key}:`) && formTouched(form))) showStatus(`${row.title} left the board · Your draft is kept`);
    goneFrom = state.pending.has(row.id) || state.undo?.sessionId === row.id ? row.id : undefined;
  }
  leavePick();
}

/** Opens in flight, one per session. */
const stamping = new Set();

/**
 * The user's own open of a parent counts as interaction, as attaching does in the dashboard: it leaves NEW and moves up
 * in recency. Only for the row the snapshot displays, so a fork the list does not show yet is skipped rather than guessed.
 * Quiet: an open is not a write the reader asked for, so a refusal shows nothing. Reload, Back and refreshes never call this.
 */
function stampOpen(id) {
  const row = rows().find((session) => session.id === id);
  if (!row?.piSessionId || stamping.has(id)) return;
  stamping.add(id);
  void post(`/api/sessions/${id}/open`, { piSessionId: row.piSessionId }).finally(() => stamping.delete(id));
}

/** The session already shown was picked again: its entry takes the new intent, without a navigation. */
function keepIntent(queue) {
  if (Boolean(history.state?.queue) !== queue) history.replaceState(withQueue(history.state, queue), "", location.href);
}

/**
 * Select a preview, on the board as its chosen card. This is a read only navigation until the reader acts. `queue` marks Next request and an
 * advance: an accepted answer there opens the next request; any other pick stays.
 */
function openPreview(id, read, replace = false, queue = false) {
  if (afterSheet(() => openPreview(id, read, replace, queue))) return;
  leaveQueue = undefined;
  if (id === previewRoute()) { keepIntent(queue); return; }
  const href = previewHref(id);
  const row = rows().find((session) => session.id === id);
  const seed = read ? { id, data: read } : row && state.paneDetail?.binding === paneBinding(row) ? { id, data: state.paneDetail.data } : undefined;
  if (route() || replace) history.replaceState(withQueue(history.state, queue), "", href);
  else {
    keepBoardPlace();
    history.pushState(withQueue(BOARD_ROUTE.test(href) ? pickEntry() : entryFrom(), queue), "", href);
  }
  onRoute(seed);
}

/**
 * From a session, the new one takes its history entry, so Back still leads to the list; from a card chosen beside the
 * board it gets its own, so Back returns to the board with that card. `read` is a fork's own detail,
 * already checked: only that exact Pi conversation is shown or stamped. `queue` marks an open from the request queue;
 * any other open, a fork link included, is the reader's pick.
 */
function openSession(id, read, queue = false) {
  if (afterSheet(() => openSession(id, read, queue))) return;
  leaveQueue = undefined;
  if (read) void post(`/api/sessions/${id}/open`, { piSessionId: read.session.piSessionId });
  else stampOpen(id);
  // The open session keeps its transcript and place; from one of its subagents the row returns to it.
  // One whose tied conversation was replaced is opened anew, as the reader asked for what the session holds now.
  const row = rows().find((session) => session.id === id);
  const replaced = state.detail?.missing || Boolean(state.expect && row && row.piSessionId !== state.expect.piSessionId);
  if (id === route() && !childRoute() && !previewRoute() && !replaced) { keepIntent(queue); return; }
  if (route() && !boardPane()) history.replaceState(withQueue(history.state, queue), "", `#/s/${id}`);
  // From the board, Back names the board it returns to.
  else {
    keepBoardPlace();
    history.pushState(withQueue(entryFrom(), queue), "", `#/s/${id}`);
  }
  state.expect = read && { id, piSessionId: read.session.piSessionId };
  onRoute(read && { id, data: read });
}

/** The reader replaced this exact conversation: the open view, or the one kept behind a page view, is no longer tied to it. */
function releaseExpected({ id, piSessionId }) {
  for (const view of [state, state.kept]) if (view?.expect?.id === id && view.expect.piSessionId === piSessionId) view.expect = undefined;
}

/** Under the tabs, only while it says something: what the filters hide, the applied filters, and a quota that runs low. */
function noticeRow(limits) {
  const quota = quotaChip(limits);
  if (!quota && !filtering() && !state.byRepo) return undefined;
  const tiers = state.snapshot?.tiers ?? [];
  const listed = new Map(tierSections().map((section) => [section.tier, section.sessions.length]));
  const total = tiers.reduce((sum, tier) => sum + tier.sessions.length, 0);
  const shown = tiers.reduce((sum, tier) => sum + (listed.get(tier.tier) ?? 0), 0);
  return h("div", { class: "notice-row" }, shown < total ? h("span", { class: "fleet-count", role: "status" }, `${shown}/${total} · ${total - shown} hidden`) : undefined,
    (filtering() || state.byRepo) && h("span", { class: "filter-chips", role: "group", "aria-label": "Filters" }, filterChips()),
    quota);
}

/**
 * The list as keyed parts, patched in place: a band, the list, and its keycap footer. Each section's heading and each
 * row is its own part, so a snapshot that changes one session rebuilds only that row. Returns the rows it rebuilt.
 */
function syncListView(root) {
  const snapshot = state.snapshot;
  const band = h("header", { class: "band list-band" },
    h("div", { class: "band-row" },
      brand(),
      viewTabs("inbox"),
      h("span", { class: "band-fill" }),
      sideToggle(),
      searchKey(),
      // Below 760 it lives in the list's bottom dock (`listDock()`).
      h("button", { class: "icon-btn wide-only", type: "button", "aria-label": "New session", disabled: state.stale, onclick: openNewSession }, icon("plus")),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Notifications", onclick: () => renderSettings() }, icon("bell"))),
    noticeRow(snapshot?.limits),
    staleBanner());
  // The band is cheap to draw and reads many states; what it shows is its key. Its chips also hold the filters they remove.
  sync(root, [
    ["list-band", [band.outerHTML, ...state.filters], () => band],
    // Beside a session the list is a region of the sidebar, so the page keeps one main: the open session's.
    ["list", root === side ? "side" : "main", () => h(root === side ? "section" : "main", { class: "list", "aria-label": "Session list" })],
    ["list-foot", state.stale, keyFooter],
    ["list-dock", JSON.stringify([requestRows().length > 0, state.stale]), listDock],
  ]);
  const list = root.hubParts.get("list").el;
  const sections = listSections();
  const empty = !snapshot ? "Loading sessions…" : filtering() && !sections.length ? "No matches" : !snapshot.tiers.length ? "No active sessions." : undefined;
  const note = state.alertNote;
  const parts = [["alert-note", note ?? "", note && (() => h("p", { class: "notice alert-note", role: "status" }, note))],
    ["empty", empty, empty && (() => h("p", { class: "empty" }, empty))]];
  const groups = [];
  const sep = () => [" ", h("span", { class: "sep", "aria-hidden": "true" }, "·"), " "];
  for (const tier of sections) {
    // As the dashboard's headings: the requests of the section's subagents the reader cannot see.
    // A folded tier shows no micro rows, so every child request is hidden.
    const hidden = tier.sessions.reduce((sum, session) => sum + (folded(tier.tier) ? session.hiddenChildRequests : hiddenRequests(session)), 0);
    const childCue = () => hidden > 0 ? h("span", { class: "tier-count request" }, `?${hidden} subagent`) : undefined;
    if (tier.repo !== undefined) {
      // A repository's heading in the dashboard's words: its name and listed parents, how many ask, and hidden child requests.
      const asks = tier.sessions.filter((session) => session.attention).length;
      parts.push([`head:${tier.tier}`, JSON.stringify([tier.repo, tier.sessions.length, asks, hidden]), () => h("h2", { class: "tier-head repo-head", "data-focus": `repo:${tier.tier}`, tabIndex: -1 }, tier.repo || "—", " ", h("span", { class: "tier-count" }, String(tier.sessions.length)),
        asks ? [sep(), h("span", { class: "tier-count request" }, `${asks} needs you`)] : undefined,
        hidden > 0 ? [sep(), childCue()] : undefined)]);
      parts.push([`rows:${tier.tier}`, "ul", () => h("ul")]);
      groups.push(tier);
      continue;
    }
    // A filter shows every match; folding returns when it is cleared.
    const collapsible = !filtering() && tier.tier !== "needs-you" && tier.tier !== "new";
    const collapsed = folded(tier.tier);
    // The unread sessions a folded Working hides: their subagents still work, so they are not For you yet.
    const unread = collapsed && tier.tier === "active" ? tier.sessions.filter((session) => session.unread).length : 0;
    const total = tier.tier === "archived" && !filtering() && state.snapshot.archivedTotal || tier.sessions.length;
    // The sum of what its rows count, also while the tier is folded.
    const subagents = tier.tier === "active" ? tier.sessions.reduce((sum, session) => sum + session.runningSubagents, 0) : 0;
    const replies = tier.tier === "needs-you" ? tier.sessions.filter((session) => !session.attention).length : 0;
    const label = () => [h("span", {}, TIER_HEADINGS[tier.tier]),
      total > replies && h("span", { class: "tier-count" }, String(total - replies)),
      replies > 0 && [total > replies && sep(), h("span", { class: "tier-count" }, plural(replies, "reply"))],
      subagents > 0 && h("span", { class: "tier-count live", role: "img", "aria-label": `${plural(subagents, "subagent")} running`, title: `${plural(subagents, "subagent")} running` }, `${nerd.subagents}${subagents}`),
      total > tier.sessions.length && !collapsed && h("span", { class: "muted" }, `Latest ${tier.sessions.length}`),
      hidden > 0 ? [sep(), childCue()] : undefined, unread > 0 ? [sep(), h("span", { class: "tier-count request" }, `${nerd.waiting} ${unread} unread`)] : undefined];
    parts.push([`head:${tier.tier}`, JSON.stringify([collapsible, collapsed, total, tier.sessions.length, replies, hidden, unread, subagents]), collapsible
      ? () => h("button", { class: "tier-head", type: "button", "data-tier": tier.tier, "data-focus": `tier:${tier.tier}`, "aria-expanded": String(!collapsed), onclick: () => {
          if (collapsed) state.collapsed.delete(tier.tier); else state.collapsed.add(tier.tier);
          render();
        } }, label(), h("span", { class: "tier-toggle" }, icon(collapsed ? "right" : "down")))
      : () => h("h2", { class: "tier-head", "data-tier": tier.tier, "data-focus": `tier:${tier.tier}`, tabIndex: -1 }, label())]);
    if (collapsed) continue;
    parts.push([`rows:${tier.tier}`, "ul", () => h("ul")]);
    groups.push(tier);
  }
  sync(list, parts);
  const rebuilt = [];
  // A preview belongs to the request held in the pane, not necessarily the first row or an open conversation.
  const previewId = paneRequest()?.id;
  for (const tier of groups) {
    const ul = list.hubParts.get(`rows:${tier.tier}`).el;
    const shown = tier.sessions.map((session) => rowParts(session, false, tier.tier, session.id === previewId));
    // A row's node is its session's for as long as it stays in this section; its parts patch inside it.
    sync(ul, shown.flatMap((row, index) => [[`row:${tier.sessions[index].id}`, "li", () => h("li")], row.micro]));
    shown.forEach((row, index) => {
      const li = ul.hubParts.get(`row:${tier.sessions[index].id}`).el;
      const main = li.hubParts?.get("main")?.el;
      // Where the requests end and the replies begin.
      if (tier.tier === "needs-you" && !tier.sessions[index].attention && tier.sessions[index - 1]?.attention) row.className += " first-reply";
      syncRow(li, row);
      if (li.hubParts.get("main").el !== main) rebuilt.push(li);
    });
  }
  return rebuilt;
}

/**
 * Below 760 (CSS) the list's thumb row: `Next request` while requests exist, and New. From 760 the band holds
 * New, and `]` or the key footer the next request.
 */
function listDock() {
  return h("nav", { class: "list-dock", "aria-label": "List keys" },
    requestRows().length ? h("button", { class: "link-btn next-key", type: "button", onclick: openNextRequest }, "Next request") : h("span", { class: "band-fill" }),
    h("button", { class: "icon-btn", type: "button", "aria-label": "New session", disabled: state.stale, onclick: openNewSession }, icon("plus")));
}

/** The dashboard's keycap footer at the foot of the list, with a fine pointer from 1200 wide (CSS). A click is the key. */
function keyFooter() {
  const item = (cap, label, run, disabled, focus) => h("button", { class: "foot-key", type: "button", disabled, "data-focus": focus, onclick: run }, label, h("kbd", {}, cap));
  return h("footer", { class: "key-foot", "aria-label": "Keys" },
    item(h("span", { class: "next-cap" }, "]"), "Next request", openNextRequest),
    item(h("span", { class: "new-cap" }, "n"), "New", () => { if (!state.stale) void openNewSession(); }, state.stale),
    item(`${MOD}K`, "All actions", () => openPalette(), false, "foot:palette"),
    item("?", "Help", openHelp));
}

// ---- detail ----

/** The answers in progress, read from storage on first use; a stored form that no longer fits its questions starts over. */
function formFor(session, request) {
  const key = formKey(session, request);
  if (!state.forms.has(key)) {
    const stored = tabStore((store) => JSON.parse(store.getItem(FORM_STORE + key) ?? "null"));
    const fits = Array.isArray(stored) && stored.length === request.questions.length;
    state.forms.set(key, request.questions.map((_, index) => fits
      ? { option: stored[index].option ?? undefined, selected: new Set(stored[index].selected ?? []), text: stored[index].text ?? "", notes: stored[index].notes ?? "" }
      : { option: undefined, selected: new Set(), text: "", notes: "" }));
  }
  return state.forms.get(key);
}

function answersFor(request, form) {
  const answers = [];
  for (const [questionIndex, question] of request.questions.entries()) {
    const entry = form[questionIndex];
    const text = entry.text.trim();
    let answer;
    if (text) answer = { questionIndex, kind: "custom", text };
    else if (question.multiSelect && entry.selected.size) answer = { questionIndex, kind: "multi", optionIndices: [...entry.selected].sort((a, b) => a - b) };
    else if (!question.multiSelect && entry.option !== undefined) answer = { questionIndex, kind: "option", optionIndex: entry.option };
    if (!answer) return undefined;
    if (entry.notes.trim()) answer.notes = entry.notes;
    answers.push(answer);
  }
  return answers;
}

/**
 * An option's preview is Markdown in the ask tool, and often a drawing: a fence's own lines and the marks around text
 * outside it go, a first line that only repeats the option's label too, and every other column stays as sent.
 */
function previewLines({ label, preview }) {
  const lines = [];
  const fence = /^\s*```[^`]*$/u;
  const all = preview.split("\n");
  const fenced = all.some((line) => fence.test(line));
  let inside = false;
  for (const line of all) {
    if (fence.test(line)) { inside = !inside; continue; }
    const heading = !inside && /^\s*(?:#{1,6}\s+(.+?)|\*\*([^*]+)\*\*)\s*$/u.exec(line);
    const text = heading ? heading[1] ?? heading[2] : fenced && !inside ? line.replace(/\*\*(\S(?:.*?\S)?)\*\*/gu, "$1").replace(/(?<!`)`([^`]+)`(?!`)/gu, "$1") : line;
    if (!lines.length && (!text.trim() || heading && text.trim().toLowerCase() === label.trim().toLowerCase())) continue;
    lines.push({ text, heading: Boolean(heading) });
  }
  while (lines.length && !lines.at(-1).text.trim()) lines.pop();
  // Nothing but the label: better than an empty box.
  return lines.length ? lines : [{ text: preview, heading: false }];
}

/** Read a preview without making a choice. Comparison has its own cursor, never an answer index. */
function questionPreviews(question, entry, focusChoices, changed) {
  const options = question.options.filter((option) => option.preview);
  if (!options.length) return;
  const initial = options.find((option) => option.recommended) ?? options[0];
  const preview = h("aside", { class: "q-preview", "aria-label": "Option preview" });
  const compare = h("section", { class: "q-compare", hidden: true, "aria-label": "Compare previews" });
  const text = (option) => h("pre", { class: "preview", tabIndex: 0, "aria-label": `${option.label} preview` },
    previewLines(option).map((line, index) => [index > 0 && "\n", line.heading ? h("strong", {}, line.text) : line.text]));
  const reveal = (el) => scrollSession(el.getBoundingClientRect().top - sessionRoot().querySelector(".band").getBoundingClientRect().bottom);
  // Comparing never answers, so what is chosen stays named above the examples.
  const choice = h("p", { class: "q-choice", "aria-live": "polite" });
  const close = () => {
    compare.hidden = true;
    compare.replaceChildren();
    changed();
    focusChoices();
  };
  const key = h("button", { type: "button", class: "link-btn", onclick: () => {
    if (!compare.hidden) { close(); return; }
    const tabs = options.map((option, index) => h("button", { type: "button", class: "link-btn", onclick: () => show(index) }, option.label));
    const examples = options.map((option) => h("section", {}, h("strong", {}, option.label), text(option)));
    function show(at) {
      tabs.forEach((tab, i) => tab.setAttribute("aria-pressed", String(i === at)));
      examples.forEach((example, i) => example.classList.toggle("current", i === at));
    }
    show(Math.max(0, options.indexOf(current)));
    const back = () => h("button", { type: "button", class: "link-btn", onclick: close }, "Back to choices");
    const first = back();
    compare.replaceChildren(h("div", { class: "q-preview-head" }, "Compare previews", first), choice, h("div", { class: "q-tabs" }, tabs), h("div", { class: "q-examples" }, examples), back());
    compare.hidden = false;
    changed();
    first.focus({ preventScroll: true });
    reveal(compare);
  } }, "Compare");
  const pan = h("span", { hidden: true }, "Scroll sideways");
  const fit = new ResizeObserver(([{ target }]) => {
    if (!target.isConnected) { fit.disconnect(); return; }
    pan.hidden = target.scrollWidth <= target.clientWidth + 1;
  });
  let current;
  function update() {
    const picked = question.multiSelect ? [...entry.selected].at(-1) : entry.option;
    const option = entry.text.trim() ? undefined : picked === undefined ? initial : question.options[picked];
    const chosen = entry.text.trim() ? "your own words" : question.multiSelect ? [...entry.selected].sort((a, b) => a - b).map((index) => question.options[index].label).join(", ") : question.options[entry.option]?.label;
    const said = chosen ? `Your choice: ${chosen}` : "No choice yet";
    if (choice.textContent !== said) choice.textContent = said;
    if (preview.childElementCount && option === current) return;
    current = option;
    const label = option?.preview && h("strong", {}, option.label);
    key.textContent = label ? "Compare" : "Compare previews";
    const head = h("div", { class: "q-preview-head" }, label && h("span", { "aria-live": "polite" }, "Preview: ", label), options.length > 1 && key);
    // Keep only the room needed to hold the choices still, not a whole long example's height.
    const form = preview.closest(".qform");
    if (form && compare.hidden) {
      const pane = form.closest(".board-pane") ?? document.documentElement;
      const below = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
      const keep = form.getBoundingClientRect().height - below;
      form.style.minHeight = pane.scrollTop && keep > 0 ? `${keep}px` : "";
    }
    fit.disconnect();
    preview.replaceChildren(head);
    if (!label) return;
    const lines = previewLines(option).length;
    const block = text(option);
    fit.observe(block);
    const more = `Show all ${lines} lines`;
    block.classList.add("short");
    const expand = lines > 4 && h("button", { type: "button", class: `link-btn q-expand${lines <= 7 ? " few" : ""}`, "aria-expanded": "false", onclick: ({ currentTarget }) => {
      const short = block.classList.toggle("short");
      currentTarget.textContent = short ? more : "Show less";
      currentTarget.setAttribute("aria-expanded", String(!short));
      reveal(short ? preview.closest(".qform") : preview);
    } }, more);
    preview.append(block, h("div", { class: "q-preview-foot" }, expand, pan));
  }
  return { preview, compare, update, close, comparing: () => !compare.hidden };
}

/**
 * The one answer form: one question at a time at every width, with progress for several questions,
 * complete option labels, a typed answer, a note and one shared preview where supplied.
 * `Back`, then `Next question` until the last question, where `Send answers` (`Send answer` for one) sends them all.
 * Choosing never moves on by itself. The page shown, the answers and the notes live in the form state, so a rebuild
 * keeps them. Returns the form; its submit sits inside it. It is rebuilt only for another page (`formStateKey()`);
 * `hubPatch()` sets choices, the tally and the submit's state in place, so the typed answer keeps focus and caret.
 */
function questionForm(session, request, requestId) {
  const form = formFor(session, request);
  const count = request.questions.length;
  const base = `${session.id}:${request.toolCallId}`;
  // The page shown is page memory on the form state, so a rebuild or a live update stays on it.
  const at = Math.min(form.page ?? 0, count - 1);
  const question = request.questions[at];
  const entry = form[at];
  const last = at === count - 1;
  noteShown("form", request.toolCallId);
  const busy = state.pending.has(session.id) || state.stale;
  let root;
  const radios = () => [...root.querySelectorAll(".option input")];
  const focusChoice = () => focusChoiceOf(base, at);
  /** Show another question, keeping every answer; focus on its choice. */
  const go = (to) => {
    const page = Math.max(0, Math.min(count - 1, to));
    if (page === (form.page ?? 0)) { focusChoice(); return; }
    form.page = page;
    // Next and Back explicitly ask for a new prompt, even after scrolling through a long answer.
    if (state.chat) state.chat.following = true;
    render(false);
    focusChoiceOf(base, page, true);
  };
  const send = async () => {
    const view = viewGeneration;
    const sent = await sendAnswers(session, request, requestId);
    // A late answer after the reader moved on leaves their focus where it is.
    if (view !== viewGeneration) return;
    // Send is disabled while it writes, which drops focus: refused, it goes back to Send. Accepted on a session the
    // reader picked, the page stays and focus rests on its body, not a field, so `]`, `j`/`k` and `p` act at once and a
    // repeated Enter does nothing. A reader who moved focus meanwhile (into the reply box, say) keeps it.
    if (document.activeElement !== document.body) return;
    if (sent !== "accepted") focusKey(`send:${base}`);
    else if (!queued()) focusBody();
  };
  const firstOpen = () => request.questions.findIndex((item, index) => !answered(item, form[index]));
  /** On screen are examples, not what would be sent: every key that goes on returns to the choices first. */
  const leftCompare = () => { if (!previews?.comparing()) return false; previews.close(); return true; };
  /** The reader replies instead: no key sends the answer that waits. */
  const setAside = () => root.classList.contains("set-aside");
  /** Command+Enter: send a complete form, else show the first open question. */
  const submitForm = () => {
    if (setAside() || leftCompare()) return undefined;
    if (answersFor(request, form)) return send();
    go(firstOpen());
  };
  const forward = () => { if (leftCompare()) return; if (!last) go(at + 1); else if (!setAside() && answersFor(request, form)) void send(); };
  const keys = answerKeys(at, {
    option: (_, index) => radios()[index],
    go,
    typed: () => focusKey(`typed:${base}:${at}`),
    note: () => { if (busy) return; entry.noteOpen = true; render(false); focusKey(`note:${base}:${at}`); },
    // Enter sends only from the last page; before it, it moves on.
    commit: () => { if (leftCompare()) return; if (!last) { if (answered(question, entry)) go(at + 1); } else if (setAside()) return; else if (answersFor(request, form)) void send(); else if (answered(question, entry)) go(nextUnanswered(request, form, at)); },
    enter: () => { if (answered(question, entry) || last) forward(); },
    // A number chose a single answer: focus follows it, so Enter moves on from there.
    chosen: () => { if (!question.multiSelect) focusChoice(); },
  });
  const typed = answerField({ class: "field", value: entry.text, placeholder: "Type an answer", "aria-label": "Type an answer", enterKeyHint: last ? "done" : "next",
    "data-role": "typed", "data-focus": `typed:${base}:${at}`, disabled: busy }, (value) => {
    entry.text = value;
    entry.was = undefined;
    // A typed answer replaces the options, so the form never shows two answers at once.
    if (entry.text.trim()) { entry.option = undefined; entry.selected.clear(); }
    saveDrafts();
    root.hubPatch();
  });
  const previews = questionPreviews(question, entry, () => focusChoiceOf(base, at, true), () => root.hubPatch());
  // A choice takes the place of the typed answer, which stays one press away.
  const typedBack = h("p", { class: "put-back", hidden: true }, "Your answer was replaced · ", h("button", { class: "link-btn undo-key", type: "button", disabled: busy, onclick: () => {
    entry.text = entry.was;
    entry.was = entry.option = undefined;
    entry.selected.clear();
    saveDrafts();
    root.hubPatch();
    typed.focus();
  } }, "Undo"));
  const options = question.options.map((option, optionIndex) => {
    const input = h("input", { type: question.multiSelect ? "checkbox" : "radio", name: `q-${base}-${at}`, disabled: busy, "data-focus": optionIndex === 0 ? `opt:${base}:${at}` : undefined,
      // Safari gives a clicked choice no focus: Enter then moves on from it, as after its number.
      onclick: (event) => event.currentTarget.focus({ preventScroll: true }),
      checked: question.multiSelect ? entry.selected.has(optionIndex) : entry.option === optionIndex,
      onchange: (event) => {
        if (question.multiSelect) { if (event.target.checked) entry.selected.add(optionIndex); else entry.selected.delete(optionIndex); }
        else entry.option = optionIndex;
        if (entry.text.trim()) entry.was = entry.text;
        entry.text = "";
        saveDrafts();
        root.hubPatch();
      } });
    return h("label", { class: "option" }, input, h("span", { class: "grow" },
      h("span", { class: "option-label" }, option.label), recommendedBadge(option),
      option.description && h("div", { class: "option-desc" }, option.description)), optionIndex < 9 && hint(String(optionIndex + 1)));
  });
  const typedRow = h("span", { class: "typed" }, typed, hint("t"));
  const tally = count > 1 && h("span", { class: "q-count", "aria-live": "polite" });
  const cells = request.questions.map((_, index) => h("i", { class: index === at ? "current" : "" }));
  const noteOpen = Boolean(entry.notes) || Boolean(entry.noteOpen);
  const sendWord = `Send ${count === 1 ? "answer" : "answers"}`;
  const submit = last
    ? h("button", { class: "btn primary", type: "button", disabled: true, "data-send": request.toolCallId, "data-focus": `send:${base}`,
        // A held Enter that moved focus here sends nothing.
        onkeydown: (event) => { if (event.repeat && event.key === "Enter") event.preventDefault(); }, onclick: () => { if (leftCompare()) return; if (answersFor(request, form)) void send(); else go(firstOpen()); } }, sendWord)
    : h("button", { class: "btn primary", type: "button", disabled: busy, "data-focus": `next:${base}`, onclick: () => { if (!leftCompare()) go(at + 1); } }, "Next question");
  submit.classList.add("form-key");
  // From 760, where Answer instead stands (`syncDockBar()`).
  const mode = h("span", { class: "q-mode" });
  const sendRow = h("span", { class: "q-send", "data-answer": "" },
    at > 0 && h("button", { class: "btn q-back", type: "button", disabled: busy, "data-focus": `back:${base}`, onclick: () => go(at - 1) }, "Back"),
    submit, mode);
  const hasPreviews = request.questions.some((q) => q.options.some((option) => option.preview));
  root = h("div", { class: hasPreviews ? "qform with-previews" : "qform", "data-answer": "", onkeydown: keys },
    h("section", { class: "question" },
      count > 1 && h("div", { class: "q-head" }, h("span", {}, `Question ${at + 1} of ${count}`),
        h("span", { class: "q-progress", "aria-hidden": "true" }, cells), h("span", { class: "q-topic" }, question.header), tally),
      h("p", { class: "ask pre", tabIndex: -1 }, question.ask),
      question.conditions.length ? h("ul", { class: "conditions" }, question.conditions.map((condition) => h("li", {}, condition))) : undefined,
      question.context && h("p", { class: "notice pre" }, question.context),
      question.multiSelect && h("div", { class: "label" }, "Choose any"),
      question.catchAll ? [...options.slice(0, -1), catchAllRow(options.at(-1), typedRow)] : [...options, typedRow],
      typedBack,
      noteOpen && noteField(entry, `note:${base}:${at}`, busy)),
    previews?.preview,
    h("div", { class: "q-foot" },
      !noteOpen && h("button", { class: "btn q-note", type: "button", disabled: busy, "data-focus": `note:${base}:${at}:open`, onclick: () => { entry.noteOpen = true; render(false); focusKey(`note:${base}:${at}`); } }, "Add a note", hint("n")),
      h("span", { class: "q-keys", "aria-hidden": "true" },
        h("span", { class: "q-choose" }, hint(`1–${Math.min(9, question.options.length)}`), question.multiSelect ? " toggle" : " choose", count > 1 && [hint("← →"), " page"]),
        h("span", { class: "q-go" }, !last && h("span", { class: "q-enter" }, hint("Enter"), " next"), hint(`${MOD}Enter`), count > 1 ? " send all" : " send")), sendRow),
    previews?.compare);
  const inputs = options.map((option) => option.querySelector("input"));
  root.hubPatch = () => {
    if (tally) {
      const done = request.questions.map((item, index) => answered(item, form[index]));
      cells.forEach((cell, i) => cell.classList.toggle("filled", done[i]));
      const open = count - done.filter(Boolean).length;
      const status = open ? `${open} unanswered` : "All answered";
      if (tally.textContent !== status) tally.textContent = status;
    }
    previews?.update();
    inputs.forEach((input, index) => { input.checked = question.multiSelect ? entry.selected.has(index) : entry.option === index; });
    if (typed.value !== entry.text) typed.value = entry.text;
    typedBack.hidden = !entry.was;
    const ready = !last || Boolean(answersFor(request, form));
    const open = firstOpen();
    // The last page is done and an earlier one was skipped: the key leads there, and sends nothing.
    const back = !ready && answered(question, entry) && open !== at;
    const word = previews?.comparing() ? "Back to choices" : !last ? "Next question" : back ? `Go to question ${open + 1}` : `${sendWord}${movesOn(session) ? " & next" : ""}`;
    if (submit.textContent !== word) submit.textContent = word;
    submit.disabled = busy || !ready && !back && !previews?.comparing();
  };
  root.hubPatch();
  root.hubSend = sendRow;
  root.hubMode = mode;
  root.hubSubmit = submitForm;
  root.hubKeys = keys;
  root.hubEnter = () => focusChoiceOf(base, at, true);
  root.hubPage = at;
  root.dataset.tool = request.toolCallId;
  root.hubFoot = root.querySelector(".q-foot");
  return root;
}

/** What holds the open session's band, body and dock: the board's pane, else the page. The pane scrolls itself. */
const sessionRoot = () => app.querySelector(".board-pane") ?? app;
const scrollSession = (by) => { const root = sessionRoot(); (root === app ? window : root).scrollBy(0, by); };

/** The open session's body takes focus without moving: a resting place outside every field and key. */
function focusBody() {
  const body = sessionRoot().hubParts?.get("body")?.el;
  if (!body) return;
  body.tabIndex = -1;
  body.focus({ preventScroll: true });
}

/** On Answer or a page change, don't scroll past a long prompt to focus an option below the dock. */
function focusChoiceOf(base, page, showPrompt = false) {
  const question = document.querySelector(`[data-focus="${CSS.escape(`opt:${base}:${page}`)}"]`)?.closest(".question");
  const choice = question?.querySelector(".option input:checked") ?? question?.querySelector(".option input");
  if (!choice) return;
  if (!showPrompt) { choice.focus(); return; }
  const top = sessionRoot().querySelector(".band").getBoundingClientRect().bottom;
  const bottom = app.querySelector(".dock")?.getBoundingClientRect().top ?? innerHeight;
  const offset = question.getBoundingClientRect().top - top;
  const head = question.querySelector(".ask");
  if (offset < 0 || head.getBoundingClientRect().bottom > bottom) scrollSession(offset);
  const target = choice.getBoundingClientRect().bottom <= bottom ? choice : head;
  target.focus({ preventScroll: true });
}

/** The part key of a form: the questionnaire, the page shown, an open note, and whether a write holds it. */
function formStateKey(session, request) {
  const form = formFor(session, request);
  const at = Math.min(form.page ?? 0, request.questions.length - 1);
  return JSON.stringify([request, at, Boolean(form[at].notes) || Boolean(form[at].noteOpen), state.pending.has(session.id), state.stale]);
}

/** This page answered a questionnaire of the request shown, in this conversation and bridge: its other questionnaires are still open. */
const answeredHere = (session) => [...state.retired.values()].some((entry) => entry.id === session.id && entry.piSessionId === session.piSessionId && entry.instanceId === session.instanceId
  && entry.requestId !== undefined && entry.requestId === shownRequestId(session));
/**
 * A spent request hides its form (Mark read). An answer spends it too, but `answerable()` already holds back the exact
 * call answered, so another questionnaire in the same session shows at once.
 */
const showsForm = (session, interaction) => interaction?.canAnswer && interaction.pending.length > 0 && (!spentRequest(session) || answeredHere(session));

/** A request card's head: what the agent wants from you. */
const REQUEST_HEADS = { ready: "Ready for you", question: "Asks you", blocked: "Blocked" };
/** Text as a reader sees it: a link's destination and Markdown marks dropped, spaces folded. */
const flat = (text) => text.replace(/\]\([^)]*\)/gu, "]").replace(/[\s*_`#>[\]]+/gu, " ").trim().toLowerCase();
/**
 * The request is in the reply as whole sentences: it starts the reply or follows a sentence end, and ends one.
 * "Do not run the checks" never hides "Run the checks".
 */
function saysWhole(reply, request) {
  const wanted = request.replace(/[.!?]+$/u, "");
  if (!wanted) return false;
  for (let at = reply.indexOf(wanted); at !== -1; at = reply.indexOf(wanted, at + 1)) {
    const start = at === 0 || /[.!?]\s$/u.test(reply.slice(Math.max(0, at - 2), at));
    const end = /^(?:[.!?]+(?:\s|$)|$)/u.test(reply.slice(at + wanted.length));
    if (start && end) return true;
  }
  return false;
}

/** A path cut to its last two segments, so the file name always shows; the whole value is in the title and on Copy. */
function shortPath(path) {
  const parts = path.split("/").filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : path;
}

/**
 * The file a handoff names, in a window of its own: the page behind it keeps its place and its size. It stays on the
 * file it was opened for, also when the request behind it is replaced.
 */
async function openFile(id, proof, artifact) {
  const body = h("section", { class: "patch file-body", tabIndex: 0, "aria-label": proof.document ? "File" : "File changes" }, h("p", { role: "status" }, "Reading…"));
  const foot = h("div", { class: "sheet-foot" }, closeButton());
  const isOpen = openSheet("File", () => h("div", { class: "sheet file-sheet" },
    h("div", {}, h("h2", {}, artifact.split("/").pop()), h("div", { class: "file-place" }, h("span", { class: "path muted", title: artifact }, artifact), copyKey(artifact, artifact))), body, foot));
  // The keyboard scrolls the file at once.
  body.focus({ preventScroll: true });
  const list = post(`/api/sessions/${encodeURIComponent(id)}/changes`, {});
  const { kind, data } = await post(`/api/sessions/${encodeURIComponent(id)}/diff`, { token: proof.token });
  if (!isOpen()) return;
  if (kind !== "accepted" || typeof (data.patch ?? data.text) !== "string") {
    body.replaceChildren(h("p", { class: "notice", role: "alert" }, data.error ?? "File unavailable. Try again."));
    return;
  }
  if (data.text === undefined) body.replaceChildren(h("p", { role: "status" }, "Current working tree vs HEAD"), ...(data.patch ? hunkNodes(data.patch) : [h("p", {}, "No changes.")]));
  else body.replaceChildren(h("p", { role: "status" }, data.added ? "New file, not committed yet" : "No changes since the last commit"),
    !data.text ? h("p", {}, "Empty file") : proof.document ? h("div", { class: "preview-copy md" }, renderMarkdown(data.text, inert)) : h("pre", {}, data.text));
  // The evidence names one file. The rest of the change is a key away, once the list says there is more.
  const { kind: listed, data: changes } = await list;
  const others = listed === "accepted" && otherChanges(changes.repos, data.path ?? patchPath(data.patch));
  if (others && isOpen()) foot.prepend(h("button", { class: "link-btn other-files", type: "button", onclick: () => void openChanges(id) }, `${others} ›`));
}

/** A patch's hunks, each folding under the lines it covers. */
const hunkNodes = (patch) => patch.split(/(?=^@@ )/mu).filter((part) => part.startsWith("@@ ")).map((hunk) => {
  const end = hunk.indexOf("\n");
  const label = hunkLabel(hunk.slice(0, end));
  return h("details", { open: true }, h("summary", {}, label ? [label.lines, label.context && ` · ${label.context}`] : hunk.slice(0, end)), h("pre", {}, diffNodes(hunk.slice(end + 1), h, true)));
});

/** Keep the whole destination visible. Only the server's bound evidence projection authorizes a control. */
function artifactPart(session) {
  const artifact = session.attention?.artifact;
  // Chat can briefly retain its last detail after the row disappears from the fleet.
  const proof = session.evidence && !spentRequest(session) && openRow()?.evidence?.token === session.evidence.token ? session.evidence : undefined;
  return ["artifact", [artifact, proof?.token], artifact && (() => {
    return h("div", { class: "artifact" }, ...evidence(session.id, artifact, proof));
  })];
}

function evidence(id, artifact, proof) {
  const face = h("span", { class: "path", title: artifact }, proof?.kind === "file" ? shortPath(artifact) : artifact);
  const row = h("div", { class: "ev" }, h("span", { class: "label" }, "Evidence"), h("span", { class: "ev-value" }, face, copyKey(artifact, artifact)));
  return [row, proof && evidenceKey(id, proof, artifact, "btn primary")];
}

/** The key that inspects a handoff's evidence, bound to its token. */
function evidenceKey(id, proof, artifact, look) {
  const site = proof.kind === "site";
  const button = h("button", { class: `${look} evidence-key`, type: "button", "data-token": proof.token,
    title: site ? "Open site in a new tab (V)" : `${proof.action} (V)`, onclick: () => {
      if (!button.isConnected) return;
      const passive = paneRequest();
      if (passive?.evidence?.token === proof.token) holdPane(passive);
      if (site) window.open(`/api/sessions/${encodeURIComponent(id)}/site?token=${encodeURIComponent(proof.token)}`, "_blank", "noopener,noreferrer");
      else void openFile(id, proof, artifact);
    } }, proof.action);
  return button;
}

/** A preview's evidence: a link that names what it opens, never a raw address. */
function evidenceFact(session, proof) {
  const artifact = session.attention.artifact;
  if (!proof) return h("div", {}, cardField("Evidence", h("span", { class: "ev-line" }, h("span", { class: "path" }, artifact), copyKey(artifact, artifact))));
  const line = h("span", { class: "ev-line" });
  line.append(evidenceKey(session.id, proof, artifact, "link-btn"), ...(proof.kind === "file" ? [h("span", { class: "path muted", title: artifact }, shortPath(artifact)), copyKey(artifact, artifact)].filter(Boolean) : []));
  return h("div", {}, cardField("Evidence", line));
}

/**
 * The turn's footer: the request (head, its text unless the reply above already says it, Recommends, Evidence), the
 * answer form for a question, a fault, the suggested reply, and then `Use as reply` and `Mark read` in one row. An unread session with
 * nothing else gets a footer with only Mark read. `reply` is the final message shown directly above.
 */
function requestBlock(session, interaction, card, { reply, canRead, blocked, preview = false } = {}) {
  const attention = session.attention;
  const pending = interaction?.pending ?? [];
  if (!attention && !pending.length && session.status !== "error" && !canRead) return undefined;
  const parts = [];
  const asking = showsForm(session, interaction);
  if (attention && !preview) {
    if (!asking) parts.push(["head", attention.kind, () => h("div", { class: "block-head" }, h("span", { class: "glyph request" }, KIND_GLYPHS[attention.kind]), REQUEST_HEADS[attention.kind] ?? KIND_LABELS[attention.kind])]);
    // Left out only when the reply above says it as whole sentences; when unsure, it shows.
    const said = reply && saysWhole(flat(reply.text), flat(attention.text));
    if ((!pending.length || !interaction?.canAnswer) && !said) parts.push(["text", attention.text, () => h("p", { class: "pre" }, attention.text)]);
    if (attention.recommendation) parts.push(["recommendation", attention.recommendation, () => h("p", { class: "pre rec" }, h("span", { class: "label" }, "Recommends"), ": ", attention.recommendation)]);
    parts.push(artifactPart(session));
  } else if (!preview && session.status === "error") {
    // The detail's whole fault (the row's line is cut at 240); until the next detail read, the row's line.
    const fault = card?.error ?? (session.line?.tone === "fault" ? session.line.text : undefined);
    parts.push(["fault", fault, () => h("div", {}, h("div", { class: "block-head" }, h("span", { class: "glyph fault" }, nerd.error), "Fault"), h("p", { class: "pre" }, fault ?? "Session reported an error"))]);
  }
  // An answered request's questionnaire stays in the detail until the next read: it is not offered again.
  if (asking) {
    // One questionnaire is open at a time: the one chosen here, else the first. The others wait as one-line keys.
    const memo = draftKey(session);
    const active = pending.find((request) => request.toolCallId === state.activeForms.get(memo)) ?? pending[0];
    for (const request of pending) {
      if (request !== active) {
        const count = request.questions.length;
        const label = `Also open (${count}): ${request.questions[0].ask}`;
        parts.push([`more:${request.toolCallId}`, label, () => h("button", { class: "btn other-form one-line", title: label, type: "button", onclick: () => {
          state.activeForms.set(memo, request.toolCallId);
          render(false);
          focusChoiceOf(`${session.id}:${request.toolCallId}`, Math.min(formFor(session, request).page ?? 0, count - 1));
        } }, label)]);
        continue;
      }
      parts.push([`form:${request.toolCallId}`, JSON.stringify([formStateKey(session, request), shownRequestId(session)]), () => questionForm(session, request, shownRequestId(session))]);
    }
  } else if (!spentRequest(session) && !interaction?.settling && (pending.length || (preview && attention?.kind === "question" && interaction))) {
    parts.push(["unavailable", interaction.answerUnavailable, () => h("p", { class: "notice" }, `${interaction.answerUnavailable ?? "Direct answering unavailable"}. Open this session in Pi to answer.`)]);
  }
  // A question has its own answer form.
  const suggested = asking ? undefined : attention?.reply;
  if (suggested) parts.push(["reply", suggested, () => h("p", { class: "pre suggested" }, h("span", { class: "label" }, "Reply"), `: “${suggested}”`)]);
  const reuse = session.canInteract ? suggested : undefined;
  // Mark read binds the conversation and request it shows, so a new request rebuilds the row.
  const readKey = canRead ? `${session.piSessionId}:${shownRequestId(session) ?? ""}` : "";
  // Later… while the request is due, Wake while it is deferred: quiet keys beside Mark read, bound to what is shown.
  const deferred = Boolean(session.snooze?.deferred && session.snooze.requestId === shownRequestId(session));
  const later = !deferred && attention?.requestId && session.piSessionId && !session.closure && !spentRequest(session);
  const snoozeKey = deferred || later ? `${deferred ? "wake" : "later"}:${session.piSessionId}:${shownRequestId(session)}:${session.snooze?.revision ?? ""}` : "";
  const onward = canRead && movesOn(session);
  if (reuse || canRead || snoozeKey) parts.push(["acts", JSON.stringify([reuse, readKey, blocked, snoozeKey, onward]), () => h("div", { class: "block-acts" },
    reuse && h("button", { class: "btn", type: "button", onclick: () => {
      // Prefill only: nothing is sent until Send.
      const box = showComposer(session.id);
      if (box) { box.hubReuse(reuse); box.focus(); }
      else setDraft(draftKey(session), reuse);
    } }, "Use as reply"),
    canRead && h("button", { class: "btn read-key", type: "button", disabled: blocked, title: "Mark read (a)", onclick: () => markRead(session, shownRequestId(session)) }, onward ? "Mark read & next" : "Mark read"),
    later && h("button", { class: "btn later-key", type: "button", disabled: blocked, title: "Defer this request; it stays unread", onclick: () => openPalette({ step: "later", shown: shownTarget(session) }) }, "Later…"),
    deferred && h("button", { class: "btn wake-key", type: "button", disabled: blocked, title: "Show this request again now", onclick: () => wake(shownTarget(session)) }, "Wake"))]);
  // A deferred request is still the request on this block, so its tone (and the block) stays.
  return { tone: attention || session.snooze?.deferred ? "request" : session.status === "error" ? "fault" : "read", parts };
}

let localId = 0;

/** The reply box is one line and grows with its text, up to the limit set in the stylesheet. */
function fitComposer(box) {
  if (!box) return;
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  // The dock grew or shrank under a reader who is at the end.
  if (atEnd()) scrollToEnd();
}

/**
 * The composer's quiet row of keys under the box: Next and the configured shortcuts, then the workflow steps while
 * the box is empty and focused. It never wraps and scrolls sideways. Its nodes outlive the composer, which moves it
 * into each new row, so a step refresh never moves a key under a press.
 */
function chipStrip() {
  const fixed = h("span", { class: "strip-slot" });
  const steps = h("span", { class: "strip-slot steps-row", role: "group", "aria-label": "Workflow steps" });
  steps.addEventListener("focusout", (event) => steps.hubFocusOut?.(event));
  return h("div", { class: "compose-keys" }, fixed, steps);
}

function composer(session, interaction, blocked, keys) {
  const stepSlot = keys.lastChild;
  // Busy and idle change the placeholder, buttons, completions and Enter together; the box itself stays.
  let busy = interaction?.messageDelivery === "busy";
  const key = draftKey(session);
  // Read live, so a new step or skill list never rebuilds the box under the user's edit.
  const live = () => state.detail?.id === viewOf(session) ? state.detail.data?.interaction : state.paneDetail?.data?.session.id === session.id ? state.paneDetail.data.interaction : undefined;
  const skills = () => live()?.skills ?? [];
  // A loaded skill of the same name wins, as it does when sent.
  const commands = () => busy ? skills() : [...skills(), ...PI_COMMANDS.filter((command) => !(session.parentId && command.name === "reload") && !skills().some((skill) => skill.name === command.name))];
  // Messages, not a form: without this, iOS offers saved contact details such as a phone number.
  // The completion highlight, a list closed with Esc until the text changes, and a step pick moved with the arrows.
  let match = 0;
  let dismissed = false;
  let stepPick;
  const shownMatches = () => dismissed ? [] : skillMatches(box.value, commands());
  const shownSteps = () => {
    const steps = live()?.steps;
    const focused = document.activeElement === box || stepSlot.contains(document.activeElement);
    return steps && focused && !box.value ? { ids: steps.ids, pick: Math.min(stepPick ?? steps.pick, steps.ids.length - 1) } : undefined;
  };
  // An earlier message shown in the box, `at` steps back in `history`. The draft stays the reader's own until they edit it.
  let recall;
  /** The read an Up waits for; any other key, or a change of text or caret, lets go of it. */
  let reading;
  // Just after a send the box is empty: until then a second press of the same key neither stops the turn nor sends a step.
  let restUntil = 0;
  const resting = () => Date.now() < restUntil;
  const rest = () => { restUntil = Date.now() + COMMAND_GAP_MS; setTimeout(offer, COMMAND_GAP_MS + 20); };
  /** What follows every change of the box's text. */
  const textChanged = () => {
    match = 0;
    fitComposer(box);
    suggest();
    offer();
    clear.hidden = !box.value;
  };
  /** Text a suggestion replaced, one press away until the next edit or send. */
  const replaced = h("p", { class: "put-back", hidden: true });
  const putBack = (was) => {
    replaced.replaceChildren("Your draft was replaced · ", h("button", { class: "link-btn undo-key", type: "button", onclick: () => { setText(was); box.focus(); } }, "Undo"));
    replaced.hidden = false;
  };
  /** The box's text is the draft now, typed or set. */
  const takeText = () => {
    replaced.hidden = true;
    recall = reading = undefined;
    setDraft(key, box.value);
    dismissed = false;
    textChanged();
  };
  /** Replace the text, as typing would. */
  const setText = (text) => { box.value = text; takeText(); };
  const caretAt = () => box.selectionStart === box.selectionEnd ? box.selectionStart : undefined;
  const showRecall = (history, at, edge, text = history.texts[at]) => {
    // The skill list stays closed over a recalled `/command`, so the arrows go on through the messages.
    recall = { history, at, target: Symbol(), dismissed: recall ? recall.dismissed : dismissed };
    dismissed = true;
    box.value = text;
    textChanged();
    const caret = edge === "start" ? 0 : box.value.length;
    box.setSelectionRange(caret, caret);
    box.scrollTop = caret ? box.scrollHeight : 0;
  };
  /** Back to the draft, with the caret where the first Up left it. */
  const endRecall = () => {
    ({ dismissed } = recall);
    recall = undefined;
    box.value = draftOf(key) ?? "";
    textChanged();
    box.setSelectionRange(0, 0);
  };
  const shownChat = () => chatOf(session);
  /** The conversation this box writes to; the routes refuse the read of any other. */
  const bound = session.parentId ? new URLSearchParams(target(session)) : `expectedPi=${encodeURIComponent(session.piSessionId)}`;
  /** The newest messages of the live branch; a transcript on screen gives those it holds once the bridge confirms it. */
  const newestHistory = async () => {
    const chat = shownChat();
    const seen = chat?.branchId;
    const held = chat?.revision === undefined ? undefined : { ...chat, following: true };
    const { session: row, conversation } = await getJson(`${apiOf(session)}?${bound}${held ? `&since=${encodeURIComponent(`${held.branchId}:${held.revision}`)}` : ""}`);
    if (!conversation || row.piSessionId !== session.piSessionId || row.instanceId !== session.instanceId) return undefined;
    if (held && !conversation.unchanged) acceptPage(held, conversation);
    return { ...promptHistory(held ?? conversation), seen };
  };
  /** The transcript has moved to another branch since this history was read; one that still lags behind it has not. */
  const leftBranch = ({ branchId, seen }) => { const now = shownChat()?.branchId; return now !== undefined && now !== branchId && now !== seen; };
  const recallOlder = async () => {
    if (reading) { reading.steps += 1; return; }
    const want = reading = { steps: 1, text: box.value, caret: caretAt() };
    const from = recall?.at ?? -1;
    const wanted = () => reading === want && document.activeElement === box && box.value === want.text && caretAt() === want.caret;
    try {
      const history = recall?.history ?? await newestHistory();
      if (!history) return;
      await readBack(history, () => wanted() ? from + want.steps + 1 : 0, ({ before, branchId }) =>
        getJson(`${apiOf(session)}/conversation?before=${encodeURIComponent(before)}&branch=${encodeURIComponent(branchId)}&${bound}`));
      const at = Math.min(from + want.steps, history.texts.length - 1);
      if (wanted() && at > from && !leftBranch(history)) showRecall(history, at, "start");
    } catch (error) {
      // The session moved to another branch or conversation. Any other failed read leaves the box as it is.
      if (error.status === 409 && recall && wanted()) endRecall();
    } finally { if (reading === want) reading = undefined; }
  };
  /** Up at the start of the box goes back through this session's messages, Down forward and then to the draft. */
  const recallKey = ({ key: name, repeat }) => {
    const caret = caretAt();
    const up = name === "ArrowUp";
    if (recall ? caret !== 0 && caret !== box.value.length : !up || caret !== 0) return false;
    // A held key does not pile up steps behind a slow read.
    if (up) { if (!reading || !repeat) void recallOlder(); }
    else if (recall.at > 0) showRecall(recall.history, recall.at - 1, "end");
    else endRecall();
    return true;
  };
  const clearText = () => recall ? endRecall() : setText("");
  const box = h("textarea", { class: "field grow", rows: 1, autocomplete: "off", "data-draft": key, "aria-label": "Reply", value: draftOf(key) ?? "",
    oninput: takeText,
    onkeydown: (event) => {
      if (event.key !== "ArrowUp") reading = undefined;
      // 229: Safari reports the Enter that confirms an input method's text after composition has ended.
      if (event.isComposing || event.keyCode === 229 || event.altKey) return;
      // The dashboard's clear key.
      if (event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === "u") { event.preventDefault(); clearText(); return; }
      // With a hardware keyboard, the completion list and then the step chips take their keys first, as in the dashboard.
      const matches = desk.matches ? shownMatches() : [];
      const steps = desk.matches && !matches.length ? shownSteps() : undefined;
      const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey;
      if (matches.length && plain) {
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          match = (Math.min(match, matches.length - 1) + (event.key === "ArrowUp" ? matches.length - 1 : 1)) % matches.length;
          suggest();
          return;
        }
        if (event.key === "Tab" || event.key === "Enter") {
          event.preventDefault();
          if (!event.repeat) pick(matches[Math.min(match, matches.length - 1)].name);
          return;
        }
        if (event.key === "Escape") {
          // The list closes; the box keeps focus and text.
          event.preventDefault();
          event.stopPropagation();
          dismissed = true;
          suggest();
          return;
        }
      }
      if (steps && plain && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        stepPick = Math.max(0, Math.min(steps.ids.length - 1, steps.pick + (event.key === "ArrowLeft" ? -1 : 1)));
        suggest();
        return;
      }
      if (plain && desk.matches && (event.key === "ArrowUp" || event.key === "ArrowDown") && recallKey(event)) { event.preventDefault(); return; }
      // Command+Enter is the page's (`commandEnter()`): it works from outside the box too.
      if (event.key !== "Enter" || !plain || !desk.matches) return;
      event.preventDefault();
      // A held key sends once. The filled button: Send while idle, Steer while the agent works.
      if (event.repeat) return;
      // A step moved to with the arrows is a new choice; the one offered by itself is not.
      if (steps && stepPick === undefined && resting()) return;
      void send(busy ? "steer" : "send", steps && `/${steps.ids[steps.pick]}`)();
    },
    onfocus: () => suggest(), onblur: (event) => { if (!suggestions.contains(event.relatedTarget) && !stepSlot.contains(event.relatedTarget)) suggest(); } });
  const leave = (event) => { if (event.relatedTarget !== box && !suggestions.contains(event.relatedTarget) && !stepSlot.contains(event.relatedTarget)) suggest(); };
  // The skill list floats above the dock and adds no row.
  const suggestions = h("div", { class: "suggest", onfocusout: leave });
  // The dashboard's key line for what Enter does here, under the box; a fine pointer only.
  const keyLine = h("div", { class: "reply-keys-host" });
  stepSlot.hubFocusOut = leave;
  /** Fill a skill into the box; nothing is sent until Send. */
  const pick = (name) => {
    setText(`/${name} `);
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  };
  // Keep the keyboard up: a tap on a suggestion must not blur the box first.
  const keep = (event) => event.preventDefault();
  // Touch has no Ctrl+U: a clear control inside the box while it has text.
  const clear = h("button", { class: "clear-reply", type: "button", "aria-label": "Clear text", hidden: !box.value, onclick: () => { clearText(); box.focus(); } }, icon("close"));
  /** `/` lists matching skills; an empty, focused box offers the workflow steps on the strip, the next one marked. */
  function suggest() {
    const matches = shownMatches();
    const steps = matches.length ? undefined : shownSteps();
    const at = Math.min(match, matches.length - 1);
    // Polls call this too: unchanged suggestions stay, so focus and a tap in progress survive.
    const key = JSON.stringify(matches.length ? [matches, at] : steps ? [steps, busy] : null);
    if (suggestions.hubKey === key && stepSlot.hubKey === key) return;
    suggestions.hubKey = key;
    stepSlot.hubKey = key;
    const line = (...parts) => h("p", { class: "reply-keys" }, parts.flatMap((part, index) => index ? [" · ", part] : [part]));
    const scrolled = suggestions.querySelector(".skills")?.scrollTop ?? 0;
    suggestions.replaceChildren(...matches.length
      ? [h("ul", { class: "skills", role: "listbox", "aria-label": "Skills" }, matches.map((skill, index) => h("li", {},
          h("button", { class: "skill", type: "button", role: "option", "aria-selected": String(index === at), onpointerdown: keep, onclick: () => pick(skill.name) },
            h("span", { class: "skill-name" }, `/${skill.name}`), skill.description && h("span", { class: "skill-desc" }, skill.description)))))]
      : []);
    stepSlot.replaceChildren(...(steps?.ids ?? []).map((id, index) =>
      h("button", { class: `chip${index === steps.pick ? " primary" : ""}`, type: "button", onpointerdown: keep, onclick: () => pick(id) }, `/${id}`)));
    keyLine.replaceChildren(...matches.length ? [line([h("kbd", {}, "↑↓"), " Choose"], [h("kbd", {}, "Tab"), " Complete"], [h("kbd", {}, "Esc"), " Close"])]
      : steps ? [line([h("kbd", {}, "Enter"), ` ${busy ? "Steer" : "Send"} /${steps.ids[steps.pick]}`], [h("kbd", {}, "←/→"), " Step"])] : []);
    // The rebuilt list keeps its place, then moves only as far as the pick needs.
    const list = suggestions.querySelector(".skills");
    if (list) list.scrollTop = scrolled;
    suggestions.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    stepSlot.querySelector(".primary")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  const send = (delivery, typed) => () => commandSend(recall?.target ?? key, () => sendReply(delivery, typed), key);
  const sendReply = async (delivery, typed) => {
    const text = (typed ?? box.value).trim();
    const recalled = recall;
    reading = undefined;
    const shots = shotsOf(key);
    // Images and a caption go together or not at all: nothing here sends the caption alone while images wait.
    const refuse = shots?.items.length && (shotsBlocked(shots, canImage()) ?? (!text ? "Add a caption to send images"
      : text.startsWith("/") ? "Images cannot go with a slash command" : new TextEncoder().encode(text).length > CAPTION_BYTES_MAX ? "Caption longer than 64 KiB" : undefined));
    if (refuse) { noteShots(key, refuse); drawShots(); box.focus(); return; }
    if (!text) { box.focus(); return; }
    if (blocked || state.pending.has(session.id) || state.stale) return;
    if (shots?.items.length) return sendShots(delivery, text, shots.items.slice(), revisionOf(key), recalled);
    // `/review rest` runs as Pi's `/skill:review rest`; the draft keeps what was typed.
    const wire = toSkillCommand(text, skills());
    // Pi runs a slash command, and records a skill expanded, not as typed, so only the receipt reports those.
    const reply = (delivery === "send" && text.startsWith("/")) || wire !== text || text.startsWith("/skill:") ? undefined : { localId: localId += 1, text, delivery, status: "sending" };
    if (reply && state.chat?.id === viewOf(session)) {
      state.sent = [...state.sent, reply];
      state.chat.following = true;
    }
    let message;
    stayAfterReply(session);
    const result = await write(session, "reply", { ...target(session), ...shownBranch(session), text: wire, delivery }, DELIVERY_RECEIPTS[delivery], { onAccepted: (data) => { message = data.message; } });
    if (reply) {
      state.sent = result === "accepted" || result === "unknown"
        ? state.sent.map((entry) => entry.localId === reply.localId ? { ...entry, status: result, message } : entry)
        : state.sent.filter((entry) => entry.localId !== reply.localId);
      render(false);
    }
    if (result !== "accepted") return result;
    // The pick returns to the server's next step; the chips and their hint show it before another Enter.
    stepPick = undefined;
    suggest();
    // A step was never the draft, so nothing below rests for it.
    if (typed) rest();
    // Keep anything typed while the reply was in flight.
    clearSent(() => (draftOf(key) ?? "").trim() === text, recalled);
    returnToForm(session);
  };
  /**
   * After an accepted send: the draft clears only while `unchanged()` says it still holds what was sent. A `recalled`
   * message was never the draft, so the box goes back to that.
   */
  const clearSent = (unchanged, recalled) => {
    if (recalled) { if (recall === recalled) { rest(); endRecall(); } return; }
    if (!unchanged()) return;
    dropDraft(key);
    // The box on screen can be a later composer than this one.
    document.querySelector(`.dock .compose[data-draft="${CSS.escape(key)}"]`)?.hubSpent?.();
  };
  /**
   * A caption and these images as one image reply, under 003's own content type, so a server from before images refuses
   * it whole. Accepted means Hub handed every block to Pi. Only the images sent leave the draft; a rejected or unknown
   * send keeps them, and nothing is sent again by itself.
   */
  const sendShots = async (delivery, text, items, revision, recalled) => {
    const images = items.map((item) => ({ mimeType: item.mimeType, data: base64(item.bytes) }));
    const count = items.length;
    noteShots(key);
    const what = [DELIVERY_RECEIPTS[delivery], `${count} ${count === 1 ? "image" : "images"} handed to Pi`].filter(Boolean).join(" · ");
    const reply = { localId: localId += 1, text, delivery, status: "sending", images: count,
      // The bytes the page already holds: the picture shows at once and through the send.
      tiles: items.map(({ mimeType, bytes, width, height }, index) => pictureTile({ bytes: bytes.length, width, height }, `Picture ${index + 1} of ${count}`, async () => new Blob([bytes], { type: mimeType }))) };
    if (state.chat?.id === session.id) { state.sent = [...state.sent, reply]; state.chat.following = true; }
    let message;
    stayAfterReply(session);
    const result = await write(session, "reply", { ...target(session), ...shownBranch(session), text, delivery, images }, what, { onAccepted: (data) => { message = data.message; }, type: IMAGE_REPLY_TYPE, timeout: IMAGE_WRITE_TIMEOUT_MS });
    state.sent = result === "accepted" || result === "unknown"
      ? state.sent.map((entry) => entry.localId === reply.localId ? { ...entry, status: result, message } : entry)
      : state.sent.filter((entry) => entry.localId !== reply.localId);
    render(false);
    if (result !== "accepted") { if (result === "unknown") noteShots(key, "Images kept: check Pi before sending them again"); redrawShots(key); return result; }
    stepPick = undefined;
    dropShots(key, items.map((item) => item.id));
    redrawShots(key);
    // Any edit after Send, even one back to the same text, is newer and stays.
    clearSent(() => revisionOf(key) === revision, recalled);
    returnToForm(session);
  };
  // The box grows upward; under it one quiet row: the keys, then the send buttons at the right.
  const tools = h("div", { class: "compose-tools" }, keys);
  const row = h("div", { class: "composer" }, tools);
  /** While the agent works, an empty box offers Stop; with text it offers Queue and Steer. */
  function offer() {
    if (!busy) return;
    const empty = !box.value.trim();
    const wait = empty && resting();
    for (const button of row.querySelectorAll(".send")) {
      const stop = button.classList.contains("stop");
      button.hidden = stop !== (empty && !wait);
      button.disabled = blocked || !stop && wait;
    }
  }
  /** Busy or idle: the buttons are rebuilt, the box keeps its node, text, caret and focus. */
  const deliver = (value, first = "Reply") => {
    box.placeholder = value ? "Steer now, or Queue for later" : first;
    if (row.hubBusy === value) return;
    row.hubBusy = busy = value;
    for (const button of row.querySelectorAll(".send")) button.remove();
    row.append(...busy
      ? [h("button", { class: "send", type: "button", disabled: blocked, title: "Deliver after the agent finishes", onclick: send("followUp") }, "Queue"),
         h("button", { class: "send", type: "button", disabled: blocked, title: `Deliver now, while it works (${MOD}Enter)`, onclick: send("steer") }, "Steer"),
         h("button", { class: "send stop", type: "button", disabled: blocked, title: "Interrupt the agent", onclick: () => stopTurn(session) }, "Stop")]
      : [h("button", { class: "send primary", type: "button", disabled: blocked, title: `Send (${MOD}Enter)`, onclick: send("send") }, "Send")]);
    offer();
    suggest();
  };
  deliver(busy);
  /** A write's start and end only block and unblock the buttons: a rebuilt row would drop a press that spans either. */
  const block = (value) => {
    blocked = value;
    for (const button of row.querySelectorAll(".send")) button.disabled = blocked;
    offer();
  };
  const canImage = () => Boolean(live()?.canSendImages);
  // The device's own picker: a phone offers its photos and camera, a desktop its files. Nothing uploads until Send.
  const picker = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", multiple: true, hidden: true, tabindex: -1, "aria-hidden": "true",
    onchange: () => { const files = [...picker.files]; picker.value = ""; addShots(key, files); box.focus(); } });
  const imageKey = h("button", { class: "chip image-key", type: "button", title: "Add screenshots or photos to this reply", onclick: () => picker.click() }, "Image");
  const shotStrip = h("div", { class: "shots", role: "group", "aria-label": "Attached images" });
  /** The strip above the field: a tile per image, then one line for what is wrong or what to know. */
  function drawShots() {
    const entry = shotsOf(key);
    const can = canImage();
    imageKey.hidden = !can || (entry?.items.length ?? 0) >= IMAGE_COUNT_MAX;
    const items = entry?.items ?? [];
    // Polls call this too: an unchanged strip stays, so focus on a tile survives.
    const drawn = JSON.stringify([can, entry?.note, items.map((item) => [item.id, item.status])]);
    if (shotStrip.hubKey === drawn) return;
    shotStrip.hubKey = drawn;
    const refocus = shotStrip.contains(document.activeElement);
    const tiles = items.map((item, index) => {
      const name = `Image ${index + 1}`;
      const face = item.status === "ready"
        ? (() => { const canvas = h("canvas", { class: "shot-thumb", width: item.thumb.width, height: item.thumb.height }); canvas.getContext("2d").drawImage(item.thumb, 0, 0); return canvas; })()
        : h("span", { class: `shot-state${item.status === "failed" ? " fault" : ""}` }, item.status === "failed" ? "!" : "…");
      return h("span", { class: `shot ${item.status}` },
        h("button", { class: "shot-open", type: "button", disabled: item.status !== "ready", "aria-label": item.status === "ready" ? `Preview ${name}` : item.status === "failed" ? `${name}: ${item.error}` : `${name}: preparing`, title: item.error,
          onclick: () => previewShot(key, item) }, face),
        h("button", { class: "shot-x", type: "button", "aria-label": `Remove ${name}`, onclick: () => { dropShots(key, [item.id]); noteShots(key); drawShots(); } }, icon("close")));
    });
    const failed = items.find((item) => item.status === "failed");
    const note = entry?.note ?? (failed ? `Not added: ${failed.error}` : !can && items.length ? shotsBlocked(entry, false) : items.length ? "Kept on this page only: a reload drops them" : undefined);
    shotStrip.replaceChildren(...tiles, note && h("p", { class: `shot-note${entry?.note || failed || !can ? " fault" : ""}`, role: "status" }, note));
    shotStrip.hidden = !items.length;
    // A removed tile's focus moves to the next tile's remove key, else the reply box.
    if (refocus && !shotStrip.contains(document.activeElement)) (shotStrip.querySelector(".shot-x") ?? box).focus();
    if (atEnd()) scrollToEnd();
  }
  const takeFiles = (event, transfer) => {
    const files = canImage() ? imageFiles(transfer) : [];
    if (!files.length) return false;
    event.preventDefault();
    addShots(key, files);
    return true;
  };
  box.addEventListener("paste", (event) => takeFiles(event, event.clipboardData));
  tools.prepend(imageKey);
  const compose = h("div", { class: "compose", "data-draft": key,
    ondragover: (event) => { if (canImage() && event.dataTransfer?.types.includes("Files")) event.preventDefault(); },
    ondrop: (event) => { if (takeFiles(event, event.dataTransfer)) box.focus(); } },
  suggestions, shotStrip, replaced, h("span", { class: "reply-field" }, box, clear), row, keyLine, picker);
  drawShots();
  compose.hubShots = drawShots;
  // Every read of the session comes here: a message of a branch it left gives way to the draft.
  compose.hubSuggest = () => { if (recall && leftBranch(recall.history)) endRecall(); suggest(); };
  compose.hubBlock = block;
  compose.hubDeliver = deliver;
  // The draft was sent: a message recalled meanwhile stays in the box.
  compose.hubSpent = () => { rest(); if (!recall) setText(""); };
  box.hubReuse = (text) => {
    if (!recall) {
      const was = box.value;
      setText(text);
      if (was.trim() && was.trim() !== text.trim()) putBack(was);
      return;
    }
    reading = undefined;
    // A suggestion sits between the newest message and the draft, not in history.
    showRecall(recall.history, -1, "end", text);
  };
  compose.hubReady = () => Boolean(box.value.trim() || shotsOf(key)?.items.length);
  compose.hubSend = () => send(busy ? "steer" : "send")();
  return compose;
}

const openForm = () => sessionRoot().hubParts?.get("body")?.el.querySelector(".block .qform");
/**
 * The open session's reply box, shown, for text the reader puts in it: a form gives way, keeping its page, answers and
 * notes for `Answer instead`.
 */
function showComposer(id) {
  // Reply never writes into an edit: it steps aside with its text.
  if (state.edit) pauseEdit(false);
  const form = openForm();
  if (form && !state.replyInstead.has(`${id}:${form.dataset.tool}`)) { state.replyInstead.add(`${id}:${form.dataset.tool}`); render(false); }
  return document.querySelector(".dock textarea");
}

/**
 * The Reply key and command: the reply box, or the typed answer while a form stands in its place. The agent waits inside
 * its question, so a message would reach it only after the answer.
 */
function goToReply(id) {
  const form = openForm();
  if (!form || state.replyInstead.has(`${id}:${form.dataset.tool}`)) { showComposer(id)?.focus(); return; }
  if (state.edit) { pauseEdit(false); render(false); }
  openForm()?.querySelector('[data-role="typed"]')?.focus();
}

/** A reply sent beside an open question waits for the answer, so the form takes its place again. */
function returnToForm(session) {
  const form = openForm();
  if (!form || viewKey() !== viewOf(session) || document.querySelector(".dock .compose")?.hubReady?.()) return;
  state.replyInstead.delete(`${session.id}:${form.dataset.tool}`);
  document.activeElement?.blur();
  render(false);
}

/**
 * One input at a time: while an answer form is open the reply box is hidden. A phone moves the form's keys into the
 * bottom bar. A question that arrives while the reader writes waits, and only `Answer instead` stands there: a send key
 * would submit the answer set aside. Keep the same form and reply box through a switch.
 */
function syncDockBar(dock, body, session, open) {
  const form = body.querySelector(".block .qform");
  const formId = form && `${session.id}:${form.dataset.tool}`;
  const compose = dock.hubParts.get("composer")?.el;
  // A question that arrives while the reader writes a reply never takes the box away. With a hardware keyboard an empty
  // box stays too while it has focus: without it the next letters would be page keys, such as Mark read.
  const inBox = Boolean(form && compose?.contains(document.activeElement));
  if (inBox && compose.hubReady?.()) state.replyInstead.add(formId);
  // Another request can come or go: the key says whether it moves on.
  form?.hubPatch();
  const replying = Boolean(form) && (state.replyInstead.has(formId) || inBox && desk.matches || Boolean(editing(session)));
  const answering = Boolean(form) && !(open && replying);
  const docked = answering && !pad.matches;
  if (compose) compose.hidden = answering;
  const waits = Boolean(form) && open && !answering;
  const answer = () => {
    // The press kept focus in the box, which would count as still writing.
    document.activeElement?.blur();
    if (state.edit) pauseEdit(false);
    state.replyInstead.delete(formId);
    render(false);
    focusChoiceOf(formId, form.hubPage);
  };
  const modePart = (here) => ["mode", [formId, form?.hubPage], here && waits && (() => h("button", { class: "btn mode-key", type: "button", onclick: answer }, "Answer instead"))];
  if (form) {
    sync(form.hubMode, [modePart(pad.matches)]);
    form.classList.toggle("set-aside", waits);
  }
  sync(dock.hubParts.get("form").el, [
    modePart(!pad.matches),
    ["send", form?.hubSend, docked && (() => form.hubSend)],
  ]);
  if (!docked && form && !form.hubSend.parentElement) form.hubFoot.append(form.hubSend);
  if (docked) {
    // Measure before moving focus, then keep the clearance when the keys wrap.
    if (!dock.hubFit) {
      dock.hubFit = () => {
        if (dock.isConnected && dock.querySelector(".q-send")) document.documentElement.style.setProperty("--dock-h", `${dock.offsetHeight}px`);
      };
      new ResizeObserver(dock.hubFit).observe(dock);
    }
    dock.hubFit();
  }
}

/**
 * A press on any dock button keeps focus where it is. The step chips show only while the reply box has focus, so a
 * press that moved focus would shrink the dock and move the button away before release. Keys still work.
 */
function keepDockFocus(event) {
  if (event.target.closest?.("button")) event.preventDefault();
}
/**
 * On a phone the status line hides while you type, so a press on a key above the box, such as Mark read after a reply,
 * would move that key away before release too. The key takes the focus once the press has landed, as it would have done.
 */
let pressedKey;
app.addEventListener("pointerdown", (event) => {
  pressedKey = undefined;
  // A key that already prevented this keeps the box's focus on purpose.
  if (pad.matches || event.defaultPrevented || !document.activeElement?.matches(".dock textarea")) return;
  keepDockFocus(event);
  if (event.defaultPrevented) pressedKey = event.target.closest("button");
});
app.addEventListener("click", (event) => {
  if (pressedKey?.contains(event.target)) pressedKey.focus({ preventScroll: true });
  pressedKey = undefined;
}, true);

// ---- transcript ----

const clockLabel = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function timeLabel(at) {
  const date = new Date(at);
  const time = clockLabel(at);
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

/** What Pi expanded into a message, folded to its name: open it to read the skill or file. */
function attachment(part) {
  return h("details", { class: "attach" },
    h("summary", {}, h("span", { class: "attach-kind" }, part.kind === "skill" ? "/" : "@"), part.name),
    part.body && h("pre", { class: "attach-body" }, part.body));
}

/** Keep the question under the reader's finger even at the end of the transcript. */
function questionFold(label, body) {
  return h("details", { class: "ex-more" }, h("summary", { onclick: (event) => {
    if (event.target.closest("a, button")) return;
    event.preventDefault();
    const line = event.currentTarget;
    keepPlace(line, () => { line.parentElement.open = !line.parentElement.open; });
  } }, label, icon("right")), body);
}

/** Read the answers first. Opening a question recovers the meaning of every option, including the chosen ones. */
const exNote = (text) => h("div", { class: "ex-note" }, h("span", { class: "muted" }, "Note"), h("span", { class: "pre" }, text));
const exPrompt = (q) => h("div", { class: "md" }, renderMarkdown(q.question, h));
const exOptions = (q) => h("ul", { class: "ex-options" }, q.options.map((option) => h("li", {},
  h("span", { class: "ex-mark" }, option.chosen && [h("span", { "aria-hidden": "true" }, nerd.ready), h("span", { class: "sr" }, "Chosen: ")]),
  h("div", { class: "pre" }, h("span", { class: "ex-label" }, option.label), recommendedBadge(option), option.description && h("div", { class: "option-desc" }, option.description)))));
/** All of it at once, for a row that was opened to read it. */
const exchangeWhole = ({ questions, note, cancelled }) => [cancelled && h("p", { class: "notice" }, "Cancelled without an answer"), questions.map((q) => h("div", { class: "ex" }, exPrompt(q), exOptions(q),
  q.typed && h("div", { class: "ex-note" }, h("span", { class: "muted" }, "You"), h("span", { class: "pre" }, q.typed)), q.unanswered && h("p", { class: "notice" }, "Not answered"), q.note && exNote(q.note))), note && exNote(note)];
function exchangeBody({ questions, note, cancelled }) {
  if (cancelled) return h("div", { class: "turn-body" }, h("strong", {}, "Cancelled without an answer"),
    questionFold(`Show ${plural(questions.length, "question")}`, questions.map((q) => [exPrompt(q), exOptions(q)])), note && exNote(note));
  const count = questions.filter((q) => !q.unanswered).length;
  return h("div", { class: "turn-body" }, h("div", { class: "ex-head" },
    count < questions.length ? `${count} of ${questions.length} answered` : count === 1 ? "Your answer" : "Your answers",
    h("span", { class: "muted" }, "Open a question for options")), questions.map((q) => {
    const picked = q.options.filter((option) => option.chosen).map((option) => option.label);
    if (q.typed) picked.push(q.typed);
    return questionFold(h("div", { class: "ex" }, exPrompt(q),
      picked.length ? h("div", { class: "ex-picked" }, h("span", { class: "muted" }, "You"),
        h("ul", {}, picked.map((label) => h("li", { class: "ex-label pre" }, label))))
        : h("p", { class: "notice" }, q.unanswered ? "Not answered" : "No options selected"),
      q.note && exNote(q.note)), exOptions(q));
  }), note && exNote(note));
}

// ---- pictures in your messages: read one at a time near the screen, drawn on canvases, page memory only ----

const PICTURE_HEIGHT = 96;
const PICTURE_READ_MS = 15_000;
/** One at a time, so pictures never take the connections the conversation and a reply need. */
let pictureQueue = Promise.resolve();
const pictureWatch = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target: tile } of entries) if (isIntersecting) { pictureWatch.unobserve(tile); tile.hubLoad(); }
}, { rootMargin: "600px 0px" });

/**
 * A picture's place in a message, at its final size before it loads, so the words never move. `load` gives its bytes as
 * a Blob, again for the large view. One that cannot load names itself with its size; a tap tries again.
 */
function pictureTile(ref, name, load) {
  const width = Math.round(Math.min(220, Math.max(44, PICTURE_HEIGHT * ref.width / ref.height)));
  const tile = h("button", { class: "picture", type: "button", "aria-label": `Open ${name}`, onclick: () => {
    if (!tile.classList.contains("lost")) { openPicture(name, ref, tile.hubSource); return; }
    tile.classList.remove("lost");
    tile.replaceChildren();
    tile.hubLoad();
  } });
  tile.hubBytes = ref.bytes;
  tile.hubSource = load;
  tile.style.width = `${width}px`;
  tile.hubLoad = () => {
    pictureQueue = pictureQueue.then(async () => {
      // Scrolled away with its conversation before its turn came; drawn again, it is watched again.
      if (!tile.isConnected) { pictureWatch.observe(tile); return; }
      try {
        const bitmap = await createImageBitmap(await tile.hubSource());
        // Only the part the tile shows, at twice its size, so a panorama costs no more than any other picture.
        const canvas = h("canvas", { width: width * 2, height: PICTURE_HEIGHT * 2 });
        const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
        const [w, tall] = [bitmap.width * scale, bitmap.height * scale];
        canvas.getContext("2d").drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - tall) / 2, w, tall);
        bitmap.close();
        tile.replaceChildren(canvas);
        tile.setAttribute("aria-label", `Open ${name}`);
      } catch {
        tile.classList.add("lost");
        tile.replaceChildren(`Picture · ${sizeLabel(ref.bytes)}`);
        tile.setAttribute("aria-label", `${name}, ${sizeLabel(ref.bytes)}, could not load. Try again`);
      }
    });
  };
  pictureWatch.observe(tile);
  return tile;
}

function openPicture(name, ref, load) {
  const canvas = h("canvas", { class: "shot-full", width: ref.width, height: ref.height, role: "img", "aria-label": name });
  const line = h("p", { class: "notice", role: "status" }, "Loading…");
  const isOpen = openSheet("Picture", () => h("div", { class: "sheet shot-sheet picture-sheet" }, h("h2", {}, name), canvas, line, h("div", { class: "sheet-foot" }, closeButton())));
  // The decoded pixels go with the sheet, however it closes.
  settings.addEventListener("close", () => { canvas.width = canvas.height = 0; }, { once: true });
  void load().then(createImageBitmap).then((bitmap) => {
    if (isOpen()) {
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      line.textContent = `${bitmap.width} × ${bitmap.height} · ${sizeLabel(ref.bytes)}`;
    }
    bitmap.close();
  }).catch(() => { line.textContent = `Could not load this picture · ${sizeLabel(ref.bytes)}`; });
}

/** Reads one recorded picture from the bridge as it is now: a reload of Pi in this conversation replaces it. */
const readPicture = (entry, index) => async () => {
  const { session } = state.detail.data;
  const response = await fetch(`/api/sessions/${session.id}/picture?${new URLSearchParams({ ...target(session), entry, index })}`, { signal: AbortSignal.timeout(PICTURE_READ_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
};

/** A message's pictures, and a count of those only counted. Each tile outlives a rebuilt message, so it loads once. */
function picturesPart(item) {
  const { pictures = [], morePictures } = item;
  if (!pictures.length && !morePictures) return undefined;
  const { tiles } = state.chat;
  return h("div", { class: "pictures" }, pictures.map((ref, at) => {
    if (!ref.type) return h("span", { class: "picture lost" }, `Picture · ${sizeLabel(ref.bytes)}`);
    const key = `${item.id}:${ref.index}`;
    if (!tiles.has(key)) tiles.set(key, pictureTile(ref, `Picture ${at + 1} of ${pictures.length + (morePictures ?? 0)}`, readPicture(item.id, ref.index)));
    return tiles.get(key);
  }), morePictures && h("span", { class: "picture-count" }, plural(morePictures, pictures.length ? "more picture" : "picture")));
}

/** A recorded message takes over the tiles its reply showed, when they are the same pictures, and lets go of their bytes. */
function keepTiles(chat, retired, appended) {
  for (const { text, tiles } of retired) {
    const item = appended.find((each) => each.role === "user" && each.text.trim() === text && each.pictures?.length === tiles.length && each.pictures.every((ref, at) => ref.bytes === tiles[at].hubBytes));
    item?.pictures.forEach((ref, at) => {
      tiles[at].hubSource = readPicture(item.id, ref.index);
      chat.tiles.set(`${item.id}:${ref.index}`, tiles[at]);
    });
  }
}

/** What closes a conversation whose last turn did not finish: a failure under its reason, an interruption as a sentence. */
const noticeLine = ({ kind, title, text }) => kind === "failed"
  ? h("div", { class: "turn-notice" }, h("p", { class: "notice-title fault" }, h("span", { "aria-hidden": "true" }, `${nerd.error} `), title), text && h("p", { class: "pre" }, text))
  : h("p", { class: "turn-notice" }, h("strong", {}, `${title}.`), text && ` ${text}`);

/** One message. Only the agent writes Markdown; what a person typed is shown as typed, minus Pi's expansions. `replaced`: what the prompt an edit takes the place of says. `forks`: the sessions made from this prompt. `cutOff`: a question that nothing can answer any more. */
function turn(item, time, replaced = "", forks = [], cutOff) {
  // A kind this page does not know yet is still shown, as plain text under its own name.
  const role = String(item.role);
  // Not a message: a rule across the transcript where Pi summarized what came before.
  if (role === "compaction") return h("article", { class: "turn is-compaction" }, h("div", { class: "turn-body" }, item.text));
  const label = ROLE_LABELS[role] ?? role.toUpperCase();
  let body;
  if (item.exchange) return h("article", { class: "turn is-exchange" }, time && h("time", { class: "stamp" }, time),
    exchangeBody(item.exchange), item.truncated && h("div", { class: "turn-state" }, "Content shortened — Open in Pi"));
  // A question without an exchange is text only. Keep it whole; only a notice for that exact call explains why.
  if (role === "question") return h("article", { class: `turn is-question${cutOff ? " cut-off" : ""}` }, time && h("time", { class: "stamp" }, time),
    h("div", { class: "turn-body" }, cutOff ? noticeLine(cutOff) : h("div", { class: "turn-role" }, label),
      questionFold("Show original question", h("div", { class: "md" }, renderMarkdown(item.text, h)))));
  if (role === "assistant") body = h("div", { class: "turn-body md" }, renderMarkdown(item.text, h));
  else if (role === "user") {
    const { attachments, text } = splitPrompt(item.text);
    // Only an invocation, no typed words: the chip stands alone, without a bubble around it.
    body = h("div", { class: text ? "turn-body" : "turn-body bare" }, picturesPart(item), attachments.map(attachment), text && h("div", { class: "pre" }, text));
  } else body = h("div", { class: "turn-body pre" }, item.text);
  // Said on the way to a tool call: quieter than the reply that ends the turn.
  return h("article", { class: `turn is-${role.replace(/[^a-z0-9]/giu, "")}${item.interim ? " interim" : ""}${replaced ? " replaced" : ""}`, "data-turn": role === "user" ? item.id : undefined },
    time && h("time", { class: "stamp" }, time),
    h("div", { class: QUIET_ROLES.has(role) ? "turn-role sr" : "turn-role" }, label),
    // The pencil hangs at the bubble's left tail, so choosing a prompt moves nothing.
    role === "user" ? h("div", { class: "bubble" }, body) : body,
    replaced && h("div", { class: "turn-state" }, replaced),
    item.versions && versionSwitch(item),
    // Below the bubble and outside it: it moves neither the pencil nor the chosen prompt.
    // A press keeps focus: an open box that lost it would shift the page and move the mark away before release.
    forks.length > 0 && h("button", { class: "link-btn fork-mark", type: "button", onpointerdown: (event) => event.preventDefault(), onclick: () => goToFork(turnsBinding(), item.id) }, `${plural(forks.length, "fork")} ›`));
}

/** Puts a text into its Markdown block by block, so blocks that did not change keep the reader's selection; `writing` ends it with the cursor. */
function patchMarkdown(root, text, writing) {
  root.querySelector(".writing")?.remove();
  const blocks = renderMarkdown(writing ? closeOpenMarks(text) : text, h);
  blocks.forEach((block, index) => {
    const old = root.children[index];
    if (!old) root.append(block);
    else if (!old.isEqualNode(block)) old.replaceWith(block);
  });
  while (root.children.length > blocks.length) root.lastElementChild.remove();
  if (!writing) return;
  let end = root;
  while (end.lastElementChild?.matches("p, ul, ol, li, blockquote, pre, code, table, thead, tbody, tr, th, td, h1, h2, h3, h4, h5, h6, div")) end = end.lastElementChild;
  end.append(h("span", { class: "writing", "aria-hidden": "true" }));
}

/** The live text's element, now that Pi recorded the message: a note that led to calls, or the answer. */
function settleLive(el, item) {
  patchMarkdown(el.querySelector(".turn-body"), item.text, false);
  el.querySelector(".turn-state")?.remove();
  el.classList.toggle("interim", Boolean(item.interim));
  return el;
}

/** Live text in place: its turn stays one element for as long as the message is written. */
function writeLive(el, live) {
  if (el.hubText !== live.text) patchMarkdown(el.querySelector(".turn-body"), el.hubText = live.text, true);
  if (live.truncated && !el.querySelector(".turn-state")) el.append(h("div", { class: "turn-state" }, "Still writing · The rest shows when the message is finished"));
}

const plural = (count, word) => `${count} ${count === 1 ? word : `${word.replace(/y$/u, "ie")}s`}`;
/** Notes shown of a running turn that is already long when it first shows; one key above holds the earlier ones. */
const LATEST_NOTES = 5;

/** One name for a line that stands for several items or calls, kept while more join at either end, so its element stays. */
function lineName(chat, keys) {
  const name = keys.map((key) => chat.blocks.get(key)).find(Boolean) ?? keys[0];
  for (const key of keys) chat.blocks.set(key, name);
  return name;
}

/** What the agent does now, for the last line of a running turn; `call` with its start, whose age the page's clock keeps. */
function liveNow(session, writing, thinking) {
  const { compacting, call } = session.work ?? {};
  return compacting ? { text: "Compacting\u2026" } : writing ? { text: "Writing\u2026" } : call ? { text: call.text.replace(/^Shell command$/u, "shell command"), at: call.at }
    : { text: session.line?.kind === "stale" ? titleCase(session.line.text) : session.status === "starting" ? "Starting\u2026" : thinking ? "Thinking\u2026" : "Waiting for the model" };
}
const liveFace = ({ text, at }) => h("span", { class: "now-text" }, at !== undefined && h("b", {}, "Running "), h("span", { class: "now-words" }, text),
  at !== undefined && [", ", h("span", { class: "log-age", "data-at": String(at) }, ageShort(at))]);
/** `Worked 6m · 41 tools` or `4 tools, 18s`; the first word of a finished turn's line stands out (`.worked`). */
const summaryFace = (parts, separator) => h("span", { class: "turn-sum" }, parts.map(({ text, fault }, index) => [index ? separator : "", h("span", { class: fault && "fault" }, text)]));

/** A line that opens: a finished turn's `Worked 6m`, or a run of calls. Its element stays; `syncFold()` updates it. */
function foldLine(kind) {
  const el = h("div", { class: `turn-line ${kind}` }, h("button", { class: "turn-head", type: "button", onclick: () => toggleFold(el) }));
  return el;
}
function syncFold(el, fold) {
  el.hubFold = fold;
  const { open, face, now, all } = fold;
  const head = el.querySelector(".turn-head");
  head.setAttribute("aria-expanded", String(open));
  sync(head, [
    ["mark", String(open), () => h("span", { class: "turn-chev", "aria-hidden": "true" }, icon(open ? "down" : "right"))],
    ["now", JSON.stringify(now), now && (() => liveFace(now))],
    ["face", JSON.stringify([face, Boolean(now)]), () => fold.calls ? summaryFace(face, ", ") : summaryFace(face, " \u00b7 ")],
  ]);
  const key = el.querySelector(".turn-all");
  if (!all) key?.remove();
  else {
    const button = key ?? h("button", { class: "link-btn turn-all", type: "button", onclick: () => toggleAll(el) });
    button.textContent = all === "close" ? "Close all" : "Open all";
    button.setAttribute("aria-label", `${button.textContent.replace(" all", "")} these tool calls`);
    if (!key) el.append(button);
  }
}
function toggleFold(el) {
  const { chat, open, name, items, live } = el.hubFold;
  const flip = () => {
    if (!items) { if (open) chat.openGroups.delete(name); else chat.openGroups.add(name); }
    else if (open) for (const id of items) chat.openNotes.delete(id);
    else chat.openNotes.add(items.at(-1));
    render(false);
  };
  // The live line at the page's end opens to its newest call, and the view goes on following.
  if (live && !open && chat.following) { state.reveal = name; flip(); return; }
  keepPlace(el.querySelector(".turn-head"), flip);
}
function toggleAll(el) {
  const { chat, calls, all } = el.hubFold;
  keepPlace(el.querySelector(".turn-all"), () => {
    for (const { tool, key } of calls) if (tool?.call) { if (all === "close") chat.openCalls.delete(key); else chat.openCalls.add(key); }
    render(false);
  });
}

/** A note in an opened turn, with its time beside it when the minute is a new one. */
function timelineNote(item, time) {
  const el = turn(item, "");
  if (time) { el.classList.add("timed"); el.prepend(h("time", { class: "note-at" }, time)); }
  return el;
}

// ---- an opened tool call: read when the reader opens it, page memory only ----

/*
 * Each call has one element for as long as its conversation is open (`chat.calls`, by the call's key), so live updates
 * never close it, move it or drop a selection in it. `chat.openCalls` holds the open ones.
 */
const callWatch = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target: row } of entries) if (isIntersecting) { callWatch.unobserve(row); loadCall(row); }
}, { rootMargin: "600px 0px" });
/** One at a time, so `Open all` never takes the connections the conversation and a reply need. */
let callQueue = Promise.resolve();
function loadCall(row) {
  const turn = callQueue.then(async () => {
    const { chat, key } = row.hubCall;
    // Closed, or gone with its conversation, before its turn came; drawn open again, it is watched again.
    if (!chat.openCalls.has(key)) return;
    if (state.chat !== chat || !row.isConnected) { callWatch.observe(row); return; }
    const asked = row.hubCall.line;
    const { session, identity } = state.detail.data;
    const bound = identity ?? target(session);
    const path = `/api/sessions/${route()}${childRoute() ? `/agents/${childRoute()}` : ""}/tool`;
    let read;
    try { read = { detail: await getJson(`${path}?${new URLSearchParams({ piSessionId: bound.piSessionId, instanceId: bound.instanceId, branch: chat.branchId, call: asked.call })}`) }; }
    catch (error) { read = { error: error.name === "TimeoutError" ? "No answer in time" : error.message }; }
    if (!chat.openCalls.has(key)) return;
    row.hubCall.read = read;
    // It ended while its answer was on the way: the end is read too.
    if (read.detail?.pending && !row.hubCall.line.pending) callWatch.observe(row);
    if (state.chat !== chat || !row.isConnected) { drawCall(row); return; }
    keepPlace(row.firstChild, () => drawCall(row), false);
    showCall(row);
  });
  // A fault is reported, and the next call is still read.
  callQueue = turn.catch((error) => console.error(error));
}

/** The one element of a call in this transcript. */
function callElement(chat, { key, tool: line }) {
  let row = chat.calls.get(key);
  if (!row) {
    row = h("li", { class: "call" }, h(line.call ? "button" : "div", line.call ? { class: "call-head", type: "button", onclick: () => toggleCall(row) } : { class: "call-head" }));
    chat.calls.set(key, row);
  }
  return row;
}

/** Updates a call's row in place, once it is on the page: `live` when its turn still runs. */
function callRow(chat, { key, tool: line }, live) {
  const row = callElement(chat, { key, tool: line });
  const was = row.hubCall;
  const open = chat.openCalls.has(key);
  const shown = JSON.stringify([line, live, open]);
  if (was?.shown === shown) return;
  row.hubCall = { chat, key, line, live, shown, read: open ? was?.read : undefined };
  // Not read yet, or read before it ended.
  if (open && (!row.hubCall.read || was.line.pending && !line.pending)) callWatch.observe(row);
  drawCall(row);
}

// ---- drawings: what `show_widget` made, each in a frame that can reach neither this page nor Hub ----

const DRAWING_READ_MS = 10_000;
/** A drawing's height before it says its own. */
const DRAWING_HEIGHT = 200;
const DRAWING_FAULTS = { changed: "The conversation changed", gone: "It is not in this conversation now", stopped: "Session is not running", late: "No answer in time", failed: "Pi did not answer" };

// The markup can forge these messages: they only size its own box or say it failed.
window.addEventListener("message", ({ source, data }) => {
  const frame = data?.drawing && [...document.querySelectorAll(".drawing-frame")].find((each) => each.contentWindow === source);
  frame?.hubHeard(data);
});
// A press inside a frame focuses it without a `focusin`: the pane beside the list stays on what is being used.
window.addEventListener("blur", () => { const el = document.activeElement; if (el?.matches(".drawing-frame")) el.closest(".preview-body")?.hubHold(); });
const drawingWatch = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target: view } of entries) if (isIntersecting) { drawingWatch.unobserve(view); view.hubLoad(); }
}, { rootMargin: "600px 0px" });

/** Where the open conversation's drawings are read: its session and branch as they are now. */
const chatDrawings = () => ({ session: state.detail?.data?.session, branch: state.chat?.branchId });
/** The box of one drawing, empty until `hubLoad()`, which reads it from `from()`. `change` runs each change of its height; `heights` keeps the last one by call. */
function drawingView(call, title, from, heights, change) {
  const view = h("div", { class: "drawing-view" });
  const size = (height) => { view.style.height = height ? `${height}px` : ""; };
  let wait;
  const fail = (reason) => {
    clearTimeout(wait);
    view.classList.remove("loading");
    change(view, () => {
      size();
      view.replaceChildren(h("p", { class: "call-note", role: "status" }, `Could not load this visual · ${DRAWING_FAULTS[reason] ?? DRAWING_FAULTS.failed}`,
        h("button", { class: "link-btn", type: "button", onclick: () => view.hubLoad() }, "Retry")));
    });
  };
  view.hubLoad = () => {
    const { session, branch } = from();
    if (!session || branch === undefined) { fail(session?.canInteract ? "failed" : "stopped"); return; }
    // The address is there before the frame is: a second load in one frame would be a step for Back.
    const frame = h("iframe", { class: "drawing-frame", title, sandbox: "allow-scripts", referrerPolicy: "no-referrer", src: `/api/sessions/${session.id}/widget?${new URLSearchParams({ ...target(session), branch, call })}` });
    frame.hubHeard = ({ drawing, height, reason }) => {
      if (drawing === "failed") { fail(reason); return; }
      if (drawing !== "height" || !Number.isFinite(height)) return;
      clearTimeout(wait);
      view.classList.remove("loading");
      const next = Math.min(Math.max(Math.ceil(height), 48), 20_000);
      if (heights.get(call) === next && view.style.height) return;
      heights.set(call, next);
      change(view, () => size(next));
    };
    clearTimeout(wait);
    wait = setTimeout(() => { if (frame.isConnected) fail("late"); }, DRAWING_READ_MS);
    view.classList.add("loading");
    size(heights.get(call) ?? DRAWING_HEIGHT);
    view.replaceChildren(frame);
  };
  return view;
}

/** A drawing on a page. A theme change draws it again: its colours are in its document. */
function drawingPart(key, call, title = "Visual", from, heights, change) {
  return [`d:${key}`, [title, shownLook], () => {
    const view = drawingView(call, title, from, heights, change);
    view.style.height = `${heights.get(call) ?? DRAWING_HEIGHT}px`;
    drawingWatch.observe(view);
    return h("figure", { class: "drawing" }, h("figcaption", {}, h("span", { class: "drawing-title", title }, title),
      h("button", { class: "icon-btn", type: "button", "aria-label": `Full screen: ${title}`, title: "Full screen", onclick: () => openDrawing(call, title, from) }, icon("full"))), view);
  }];
}
const drawingParts = (chat, parts) => parts.flatMap((part) => part.note ? [] : part.lines.filter((line) => line.tool?.widget).map(({ key, tool }) => drawingPart(key, tool.call, tool.detail, chatDrawings, chat.heights,
  (el, change) => { if (el.isConnected && state.chat === chat) keepPlace(el.previousElementSibling, change, false); else change(); })));

function openDrawing(call, title, from) {
  const view = drawingView(call, title, from, new Map(), (_, change) => change());
  const isOpen = openSheet("Visual", () => h("div", { class: "sheet drawing-sheet" }, h("div", { class: "drawing-head" }, h("h2", {}, title),
    h("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => leaveSheet() }, icon("close"))), h("div", { class: "drawing-room" }, view)));
  view.hubLoad();
  // However the sheet closes, its drawing stops. The close of a sheet before it can arrive late.
  const stop = () => {
    if (isOpen()) return;
    settings.removeEventListener("close", stop);
    view.replaceChildren();
  };
  settings.addEventListener("close", stop);
}

/** The drawing a link names, until its conversation is read or the reader goes elsewhere. */
let linkedDrawing;
/** Turn a drawing's link into its session's address. The link itself never stays in history. */
function takeDrawing() {
  const [, id, call] = DRAWING_ROUTE.exec(location.hash) ?? [];
  linkedDrawing = id && { id, call };
  if (id) history.replaceState(history.state, "", `#/s/${id}`);
}
function openLinkedDrawing(id) {
  if (linkedDrawing?.id !== id || !state.detail?.data) return;
  const { call } = linkedDrawing;
  linkedDrawing = undefined;
  const line = state.chat?.items.flatMap((item) => item.tools ?? []).find((tool) => tool.call === call);
  openDrawing(call, line?.detail ?? "Visual", chatDrawings);
}

const CALL_SIGNS = { done: () => nerd.ready, failed: () => nerd.error };
function drawCall(row) {
  const { chat, key, line, live, read } = row.hubCall;
  const open = chat.openCalls.has(key);
  const head = row.firstChild;
  const { state: result, text } = callResult(line, live, Date.now());
  row.classList.toggle("open", open);
  if (line.call) head.setAttribute("aria-expanded", String(open));
  sync(head, [
    ["name", line.tool, () => h("span", { class: "tool-name", title: line.tool }, line.tool)],
    ["detail", line.detail ?? "", () => h("span", { class: "tool-detail", title: line.detail }, line.detail)],
    // While it runs, the page's clock moves its time in place.
    ["result", `${result} ${result === "running" ? line.at : text}`, () => h("span", { class: `call-result${result ? ` ${result}` : ""}`, "data-at": result === "running" && line.at !== undefined && String(line.at) }, CALL_SIGNS[result] && h("span", { class: "call-sign", "aria-hidden": "true" }, CALL_SIGNS[result]()), text)],
    ["chev", String(open), line.call && (() => h("span", { class: "turn-chev", "aria-hidden": "true" }, icon(open ? "down" : "right")))],
  ]);
  // The body stays while its call's result is on the way again, and is replaced only by another one.
  if (!open) { row.children[1]?.remove(); row.hubDrawn = undefined; return; }
  // Whether the turn still runs changes only the words of a call without a result.
  const drawn = [read, Boolean(read?.detail?.pending) && live];
  if (row.children[1] && row.hubDrawn && sameKey(row.hubDrawn, drawn)) return;
  row.hubDrawn = drawn;
  row.children[1]?.remove();
  row.append(callBody(row));
  // What went wrong is at the end of a failed command's output.
  if (line.failed && line.tool === "bash") { const output = [...row.querySelectorAll(".call-text")].at(-1); if (output) output.scrollTop = output.scrollHeight; }
}

function toggleCall(row) {
  const { chat, key, line, live } = row.hubCall;
  if (!chat.openCalls.delete(key)) chat.openCalls.add(key);
  row.hubPressed = chat.openCalls.has(key);
  keepPlace(row.firstChild, () => {
    callRow(chat, { key, tool: line }, live);
    // The turn's line names what its key does now.
    render(false);
  });
  showCall(row);
}

/**
 * A call the reader opened comes into view above the reply box once its text is there: its line stays on screen, but a
 * failed command shows its end whatever its height. Not once the reader scrolled on.
 */
function showCall(row) {
  const { chat, line, read } = row.hubCall;
  if (!row.hubPressed || !read) return;
  row.hubPressed = false;
  if (state.chat !== chat || chat.hold?.id !== "call" || Math.abs(window.scrollY - chat.hold.y) > 1) return;
  const dock = app.hubParts.get("dock").el.getBoundingClientRect().top;
  // The last text, not the blank under it: the pressed line moves no further than the output needs.
  const hidden = row.lastElementChild.lastElementChild.getBoundingClientRect().bottom - dock;
  if (hidden <= 0) return;
  const room = row.firstChild.getBoundingClientRect().top - readingTop();
  window.scrollBy(0, line.failed && line.tool === "bash" ? hidden : Math.min(hidden, Math.max(0, room)));
  chat.hold.y = window.scrollY;
}

function callBody(row) {
  const { line, live, read } = row.hubCall;
  if (!read) return h("div", { class: "call-body" }, h("p", { class: "call-note", role: "status" }, "Loading…"));
  if (read.error) return h("div", { class: "call-body" }, h("p", { class: "call-note" }, `Could not load this call · ${read.error}`,
    h("button", { class: "link-btn", type: "button", onclick: () => { row.hubCall.read = undefined; drawCall(row); loadCall(row); } }, "Retry")));
  const { path, sections, notes } = callParts(line, read.detail, live);
  return h("div", { class: "call-body" }, path && h("p", { class: "call-path" }, path),
    sections.map((section) => callSection(section)), notes.map((note) => h("p", { class: "call-note" }, note)));
}

const callBoxes = new ResizeObserver((entries) => { for (const { target: box } of entries) if (box.isConnected) box.hubFit(); });
/** One text of a call in a box of its own: it scrolls inside, `Show all` gives it its whole height. */
function callSection({ label, lines, text, tail, leftOut, diff }) {
  const draw = (part) => diff ? part.replace(/\n$/u, "").split("\n").map((line) => diffLine(line, diff)) : part;
  const gap = leftOut && h("span", { class: "call-gap" }, `${leftOut}`);
  const box = h("div", { class: `call-text${diff ? " diff" : ""}`, role: "group", "aria-label": label }, draw(text), gap, tail !== undefined && draw(tail));
  const more = h("button", { class: "link-btn", type: "button", hidden: true, onclick: () => keepPlace(more, () => {
    more.textContent = box.classList.toggle("whole") ? "Show less" : "Show all";
    more.setAttribute("aria-label", `${more.textContent} of ${label}`);
  }) }, "Show all");
  more.setAttribute("aria-label", `Show all of ${label}`);
  // Only a box that scrolls is a stop for the keyboard and has Show all; a turned phone can change which one does.
  box.hubFit = () => {
    const scrolls = box.scrollHeight > box.clientHeight + 1;
    more.hidden = !scrolls && !box.classList.contains("whole");
    if (scrolls) box.tabIndex = 0; else box.removeAttribute("tabindex");
  };
  callBoxes.observe(box);
  return h("section", { class: "call-part" },
    h("div", { class: "call-bar" }, h("span", { class: "label" }, label, lines > 1 && !label.startsWith("Line") && ` · ${lines.toLocaleString()} lines`), more,
      copyKey(label, leftOut ? `${text}\n… ${leftOut} …\n${tail}` : text)), box);
}

/** One line of a change: its sign says added or removed, its number stays apart from the words. */
function diffLine(line, kind) {
  const [, sign, number, text] = (kind === "numbered" && /^([-+ ])( *\d*) (.*)$/u.exec(line)) || [undefined, line[0] ?? " ", "", line.slice(1)];
  return h("span", { class: `diff-line${sign === "+" ? " diff-add" : sign === "-" ? " diff-del" : ""}` }, kind === "numbered" && h("span", { class: "diff-number" }, number), h("span", { class: "diff-sign" }, sign), h("span", { class: "diff-text" }, text || " "), "\n");
}

/** A key that copies `text`, where the browser has a clipboard. */
function copyKey(name, text) {
  return navigator.clipboard && h("button", { class: "link-btn copy-key", type: "button", "aria-label": `Copy ${name}`, onclick: async (event) => {
    const key = event.currentTarget;
    await navigator.clipboard.writeText(text);
    key.textContent = "Copied";
    setTimeout(() => { key.textContent = "Copy"; }, 1500);
  } }, "Copy");
}

/** Puts a line back at `was` on screen. Where the page became too short for that, room is held under the transcript (`letRoomGo()`). */
function keepLine(el, was) {
  const off = () => el.getBoundingClientRect().top - was;
  if (Math.abs(off()) > 0.01) window.scrollBy(0, off());
  const short = off();
  if (short > 0.5) {
    const body = app.hubParts.get("body").el;
    body.style.minHeight = `${body.offsetHeight + short}px`;
    body.hubRoom = (body.hubRoom ?? 0) + short;
    window.scrollBy(0, off());
  }
  if (state.chat?.hold?.id) state.chat.hold.y = window.scrollY;
}
/** Lets go of that room once the page is long enough for the reader's place without it. */
function letRoomGo(body, always) {
  if (!body?.hubRoom) return;
  // Measured, never tried: taking the room away and putting it back would stop a scroll under way. New content fills it.
  const empty = body.getBoundingClientRect().bottom - (body.lastElementChild?.getBoundingClientRect().bottom ?? 0);
  if (!always && fromEnd() < Math.min(body.hubRoom, empty)) return;
  body.hubRoom = undefined;
  body.style.minHeight = "";
}

/**
 * Every update keeps the words on screen where they are: this notes what shows between the header and the reply box, and
 * the function it returns puts the first of it that is still there back. Keys that only load or show earlier work are no
 * words, so what they bring goes above the ones being read.
 */
const wordsTop = (el) => (el.querySelector(".turn-body") ?? el).getBoundingClientRect().top;
function heldWords(body) {
  // At its very top a helper's page is read from there: what it says first never scrolls away.
  if (childRoute() && window.scrollY === 0) return () => {};
  const top = readingTop();
  const seen = [], keys = [];
  for (const [name, { el }] of body.hubParts ?? []) {
    const box = el.getBoundingClientRect();
    if (box.bottom <= top || el.matches(".earlier, .more-lines, .cut")) continue;
    if (box.top >= window.innerHeight || seen.length > 40) break;
    for (const block of el.querySelectorAll(".turn-body > *, .call-head, .call-part, .preview-copy > *, .card-field:not(:has(.earlier-said)), .fold-key, .earlier-head")) {
      const line = block.getBoundingClientRect();
      if (line.bottom > top && line.top < window.innerHeight) seen.push({ el: block, top: line.top });
    }
    // Its words can be behind the header while a key under them still shows.
    const words = el.querySelector(".turn-body") ?? el;
    if (words.getBoundingClientRect().bottom > top) (el.matches(".turn-line") ? keys : seen).push({ name, el, top: wordsTop(el) });
  }
  return () => {
    // A fold's own line counts only when nothing under it is read: earlier calls join between the two.
    const kept = [...seen, ...keys].find((each) => each.el.isConnected || each.name && body.hubParts.has(each.name));
    if (!kept) return;
    const el = kept.name ? body.hubParts.get(kept.name)?.el ?? kept.el : kept.el;
    keepLine(kept.name ? el.querySelector(".turn-body") ?? el : el, kept.top);
  };
}

/**
 * Changes the page while the words being read stay where they are: `line` when it is on screen, else the first line that
 * is. After a press the hold keeps it so also near the end, where the page would follow, until the reader scrolls. An
 * answer that arrives (`pressed` false) leaves following and a jump as they are.
 */
function keepPlace(line, change, pressed = true) {
  const chat = state.chat;
  if (pressed) {
    chat.following = false;
    // `quiet`: it offers no Latest key of its own, but keeps one that a jump offered.
    chat.hold = { id: "call", y: window.scrollY, quiet: !chat.hold || chat.hold.quiet };
  } else if (atEnd()) { change(); scrollToEnd(); return; }
  const seen = line.getBoundingClientRect().bottom > readingTop() ? line : readingAnchor()?.el;
  const was = seen?.getBoundingClientRect().top;
  change();
  if (seen?.isConnected) keepLine(seen, was);
}

/** A reply the user sent, or a message waiting in Pi's queue, that Pi has not recorded yet. */
function localTurn(reply, session, held) {
  // One that waits is not with the agent yet: it says when it goes in, as the preview does.
  const status = SENT_LABELS[reply.status] ?? (held ? QUEUED_SENT[held.delivery] : QUEUED_SENT[reply.delivery] ?? "Sent");
  return h("article", { class: `turn is-user local ${reply.status}` },
    h("div", { class: "turn-role sr" }, ROLE_LABELS.user),
    h("div", { class: "turn-body" }, reply.tiles && h("div", { class: "pictures" }, reply.tiles), h("div", { class: "pre" }, reply.text)),
    h("div", { class: "turn-state" }, reply.images ? `${status} · ${reply.images} ${reply.images === 1 ? "image" : "images"}` : status, held && waitKey(session, held)));
}
/** What waits for the agent after the transcript, in the order Pi takes it: this page's replies, any other message, and the open edits. */
function waitingParts(session, chat, sent) {
  const messages = chat?.waiting ?? [];
  // One not listed yet is the newest.
  const at = (reply) => {
    const own = messages.findIndex((message) => message.id && message.id === reply.message);
    const index = own < 0 ? messages.findIndex((message) => message.text === queuedLabel(reply.text)) : own;
    return index < 0 ? messages.length : index;
  };
  const { edits, gone } = waitEditsOf(session, chat?.waiting);
  const parts = [...sent.map((reply) => {
    const held = messages.find((message) => message.id && message.id === reply.message);
    return { at: at(reply), id: held?.id, part: [`l:${reply.localId}`, JSON.stringify([reply.status, reply.text, reply.delivery, held]), () => localTurn(reply, session, held)] };
  }), ...(chat?.queued ?? []).map((message, index) => ({ at: messages.indexOf(message), id: message.id,
    part: [message.id ? `q:${message.id}` : `q:${index}`, JSON.stringify(message), () => localTurn({ ...message, status: "accepted" }, session, message.id && message)] }))];
  const editor = (edit) => [`e:${edit.id}`, true, () => h("article", { class: "turn is-user local" }, waitEditor(edit))];
  return [...gone.map(editor), ...parts.sort((a, b) => a.at - b.at).map(({ id, part }) => edits.has(id) ? editor(edits.get(id)) : part)];
}

const fromEnd = () => document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
const scrollToEnd = () => window.scrollTo(0, document.documentElement.scrollHeight);

/** Whether the open screen draws its transcript: a helper's shows only under its fold. */
const transcriptOpen = () => !childRoute() || helperFolds(viewKey()).has("conversation");
const atEnd = () => Boolean(state.chat?.following) && transcriptOpen();

/** The sticky header and open summary cover the transcript, including when the sheet's top inset scrolls away. */
const readingTop = () => (placedCard() ?? app.querySelector(".band"))?.getBoundingClientRect().bottom ?? 0;

/**
 * Opening a conversation whose last answer is taller than the reading space: its first line goes under the header, once.
 * The hold keeps it there until the reader scrolls, so a late font or a taller header never moves the words.
 */
function placeAnswer(chat, id) {
  const answer = turnEl(id)?.querySelector(".turn-body");
  if (!answer) return;
  if (!chat.hold) {
    const room = app.hubParts.get("dock").el.getBoundingClientRect().top - readingTop();
    if (answer.getBoundingClientRect().height <= room) return;
    chat.following = false;
    chat.hold = { id, answer: true };
    // The pill says Latest from the first frame.
    render(false);
  }
  window.scrollBy(0, answer.getBoundingClientRect().top - readingLine());
  Object.assign(chat.hold, { y: window.scrollY, top: answer.getBoundingClientRect().top });
}
/** Still at the answer the conversation opened at: the reader has not scrolled. */
const atAnswer = (chat) => Boolean(chat?.hold?.answer) && !chat.following && Math.abs(window.scrollY - chat.hold.y) <= 1;

let shownHeight = 0;
/** After a render: a reader at the end sees new content from its first line. Anyone else stays where they are. */
function followTranscript(body) {
  const chat = state.chat;
  // Following again, by a reply, a question's step or Latest: a jump made before no longer holds.
  if (chat?.following) chat.hold = undefined;
  const reveal = chat?.following ? state.reveal : undefined;
  state.reveal = undefined;
  letRoomGo(body);
  if (!transcriptOpen()) return;
  const height = document.documentElement.scrollHeight;
  // Start a long question at its prompt, but don't return there when the dock changes height.
  const form = body.querySelector(".block .qform");
  const question = form && `${form.dataset.tool}:${form.hubPage}`;
  const entering = question !== body.hubQuestion;
  body.hubQuestion = question;
  if (chat?.opening && chat.branchId !== undefined) {
    chat.opening = false;
    if (body.hubAnswer && chat.following && !chat.hold) placeAnswer(chat, body.hubAnswer);
    if (chat.hold) { shownHeight = document.documentElement.scrollHeight; return; }
  } else if (atAnswer(chat)) placeAnswer(chat, chat.hold.id);
  if (height === shownHeight && !entering && !reveal) return;
  shownHeight = height;
  // Mark read came under an answer that was read as it was written: the row is a short scroll away.
  if (body.hubStill && !entering && !reveal) return;
  if (!chat?.following) return;
  // A pending question replaces its conversation item, so the form is its reveal target.
  const prompt = entering && form?.querySelector(".question");
  if (prompt) {
    window.scrollTo(0, Math.min(prompt.getBoundingClientRect().top + window.scrollY - readingTop(), height - window.innerHeight));
    // On a direct link the font or viewport can settle before the browser delivers the scroll event.
    if (fromEnd() > 0) chat.following = false;
    return;
  }
  const first = reveal && (body.hubParts.get(body.hubFolds.get(reveal) ?? `t:${reveal}`) ?? body.hubParts.get(`g:${reveal}`))?.el;
  if (!first) { scrollToEnd(); return; }
  const move = Math.min(fromEnd(), first.getBoundingClientRect().top - readingTop());
  if (move > 0) window.scrollBy(0, move);
  if (fromEnd() <= 1) return;
  // The rest is below the screen: the reader is at its first line now, not at the end, and the key leads on.
  chat.following = false;
  chat.newMessages = true;
  chat.hold = { id: "read", y: window.scrollY, el: first, top: first.getBoundingClientRect().top };
  render(false);
}

/** The pill over the dock: New messages after an arrival, else Latest while a jump left the reader upthread. */
function pillPart(chat) {
  const label = chat?.newMessages ? "New messages ↓" : chat?.hold && !chat.hold.quiet && !chat.following && !state.edit ? "Latest ↓" : "";
  return ["pill", label, label && (() => h("button", { class: "pill", type: "button", onclick: goToEnd }, h("span", {}, label)))];
}

function goToEnd() {
  const chat = state.chat;
  if (!chat) return;
  if (childRoute()) helperFolds(chat.id).add("conversation");
  chat.hold = undefined;
  chat.following = true;
  chat.newMessages = false;
  letRoomGo(app.hubParts?.get("body")?.el, true);
  render(false);
  scrollToEnd();
  // More than a page may have arrived while the reader was away from the end.
  // An edit keeps the reader off live follow: they saw the end, and later turns are announced again.
  void loadDetail().then(() => { if (state.edit && state.chat === chat) chat.following = false; });
}

// ---- turns: jump to a prompt in the open conversation ----

/*
 * A jump sets `chat.hold = { y, id }` (the scroll position and the prompt jumped to): until the reader scrolls themselves,
 * the scroll handler keeps them reading rather than following, even inside the follow margin. Their own scroll leaves
 * `{ released: true }`, which only keeps Latest offered. Page memory.
 */
/** Room left above a prompt placed under the band. */
const TURN_GAP = 8;

/** The prompts this transcript holds, oldest first: recorded user messages only, never replies not yet recorded. */
const promptItems = (chat) => chat.items.filter((item) => item.role === "user" && promptLabel(item.text));

/** The transcript a jump step was opened on: the open view, its conversation and branch. */
const turnsShown = () => Boolean(state.detail?.data) && state.detail.id === viewKey() && !previewRoute() && !pageView();
const turnsBinding = () => state.chat && state.chat.id === viewKey() && turnsShown()
  ? { chat: state.chat, key: viewKey(), piSessionId: state.chat.piSessionId, branchId: state.chat.branchId, instanceId: state.detail.data.session.instanceId } : undefined;
const turnsCurrent = (bound) => Boolean(bound) && state.chat === bound.chat && viewKey() === bound.key && turnsShown()
  && bound.chat.piSessionId === bound.piSessionId && (bound.branchId === undefined || bound.chat.branchId === bound.branchId);

/** Where a prompt is placed: just under the band, and under the summary when it is open in place. */
const readingLine = () => readingTop() + TURN_GAP;
const turnEl = (id) => app.hubParts?.get("body")?.el.hubParts?.get(`t:${id}`)?.el;

/** The prompt being read: the one jumped to, else the newest at or above the reading line; the newest while following. */
function readingPrompt(chat) {
  const prompts = promptItems(chat);
  if (chat.following) return prompts.at(-1)?.id;
  if (chat.hold?.id && prompts.some((item) => item.id === chat.hold.id)) return chat.hold.id;
  const line = readingLine() + 2;
  return (prompts.findLast((item) => (turnEl(item.id)?.getBoundingClientRect().top ?? Infinity) <= line) ?? prompts[0])?.id;
}

/** Place one prompt under the band and keep the reader there: a live arrival then shows New messages, never moves them. */
function revealTurn(bound, id) {
  if (!turnsCurrent(bound) || !bound.chat.items.some((item) => item.id === id && item.role === "user")) { showStatus("Conversation changed · Prompt not shown"); return false; }
  const chat = bound.chat;
  if (childRoute()) helperFolds(bound.key).add("conversation");
  chat.following = false;
  chat.pick = id;
  chat.hold = { y: window.scrollY, id };
  render(false);
  const el = turnEl(id);
  if (!el) return false;
  window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - readingLine()));
  chat.hold.y = window.scrollY;
  // The reply box or answer the palette was opened from keeps focus, with its draft; otherwise the prompt takes it.
  if (!document.activeElement?.matches?.(".dock textarea, [data-answer] *")) {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }
  return true;
}

/** `J` and `K` on a fine pointer: the next or previous prompt from the reading line. Past the last, Latest. */
function stepTurn(delta) {
  const bound = turnsBinding();
  // At the live end there is nothing after: J waits, K starts at the newest prompt.
  if (!bound || !transcriptOpen() || (delta > 0 && bound.chat.following)) return;
  const line = readingLine();
  const placed = promptItems(bound.chat).map((item) => ({ id: item.id, top: turnEl(item.id)?.getBoundingClientRect().top })).filter((item) => item.top !== undefined);
  // Still on the last jump: step from that prompt, which near the end may sit below the line. Else from the line; from
  // the live end, back starts at the newest prompt wherever it sits.
  const from = bound.chat.hold?.id ? placed.findIndex((item) => item.id === bound.chat.hold.id) : -1;
  const next = from >= 0 ? placed[from + delta]
    : delta > 0 ? placed.find((item) => item.top > line + 2) : bound.chat.following ? placed.at(-1) : placed.findLast((item) => item.top < line - 2);
  if (next) { revealTurn(bound, next.id); return; }
  if (delta > 0) { if (!bound.chat.following) goToEnd(); return; }
  showStatus(bound.chat.before ? "First loaded prompt · Earlier messages loads more" : "First prompt");
}

/** The palette's two prompt steps: Jump to turn, and Edit or fork from message, which lists only the prompts that can be edited. */
const PROMPT_STEPS = new Set(["turns", "fork-message"]);
/**
 * The palette's prompt steps: Earlier (one page per press, with its pending, failure and Retry), the prompts
 * oldest first with their time, then Latest. Bound to the transcript it was opened on; a changed one lists nothing.
 */
function turnItems(entry, hit) {
  const bound = entry.turns;
  if (!turnsCurrent(bound)) return [];
  const chat = bound.chat;
  const failed = state.readFail?.retry === retryEarlier ? state.readFail.text : undefined;
  const earlier = chat.before ? [failed
    ? { group: "step", id: "turn:earlier", label: "Retry earlier prompts", detail: failed, run: () => { void loadEarlier(true); } }
    : { group: "step", id: "turn:earlier", label: "Earlier prompts", reason: state.earlier ? "Loading…" : undefined, run: () => { void loadEarlier(); } }] : [];
  const forking = entry.step === "fork-message";
  const prompts = promptItems(chat).filter((item) => !forking || editablePrompt(item)).map((item) => ({ group: "step", id: `turn:${item.id}`, turn: true, lead: item.at !== undefined ? timeLabel(item.at) : undefined,
    label: promptLabel(item.text), hint: promptLabel(item.text), run: () => { closePalette(); if (forking) startEdit(bound, item.id); else revealTurn(bound, item.id); } })).filter((item) => hit(item.label, item.lead));
  return forking ? [...earlier, ...prompts] : [...earlier, ...prompts, { group: "step", id: "turn:latest", label: "Latest", run: () => { closePalette(); goToEnd(); } }];
}

/** Token counts as the dashboard's Usage view writes them: 840, 84k, 1.2M. */
const tokenCount = (n) => n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);

/** The context reading: its percent, or, while Pi cannot size a compacted conversation, that alone. */
const contextText = (use) => use.percent === undefined ? "after compaction" : `${use.percent}%`;
const contextTitle = (use) => `Context window: ${use.tokens === undefined ? "" : `${use.afterCompaction ? "about " : ""}${tokenCount(use.tokens)} of `}${tokenCount(use.window)} tokens${use.afterCompaction ? ", after compaction" : ""}`;

const stateTone = (session) => turnFailed(session) ? "error" : session.attention ? "request" : session.ended === "failed" ? "error" : session.status;
const stateWord = (session) => turnFailed(session) ? LINE_WORDS.failed[0] : session.attention ? KIND_LABELS[session.attention.kind] : session.turnEnd ? LINE_WORDS.interrupted[0] : session.work?.compacting ? "Compacting" : session.wait?.word ?? rowWord(session);
/** The readout's state segment: the request's or the status's glyph, then the state word. */
const stateSegment = (session, attrs) => h("span", { class: "ro-seg ro-state", ...attrs },
  h("span", { class: `ro-glyph is-${stateTone(session)}`, "aria-hidden": "true" }, turnFailed(session) ? nerd.error : session.attention ? KIND_GLYPHS[session.attention.kind] : END_GLYPHS[session.ended] ?? STATUS_GLYPHS[session.status]), stateWord(session));

/** The workflow position: the step label (`stepLabel()`) and its place, `RV` and `3/5`, kept when the step is complete. */
function stepPosition(session) {
  const name = stepLabel(session);
  return name ? { name, mode: Boolean(session.mode), at: session.stepAt, of: session.steps?.length } : undefined;
}

/** The readout's subagent count: `Subagents 2`, `2 running · 1 failed`, or the compact `↳2` when the line is short (`drop-sub-word`). */
const subsFace = (count, running, failed) => h("span", {}, h("span", { class: "ro-sub-word" }, failed && running ? `${count} running` : `Subagents ${count}`), h("span", { class: "ro-sub-glyph mono", "aria-hidden": "true" }, nerd.subagents, count),
  failed > 0 && h("span", { class: "fault" }, h("span", { class: "ro-sub-word muted" }, " · "), h("span", { class: "ro-sub-word" }, `${failed} failed`), h("span", { class: "ro-sub-glyph mono", "aria-hidden": "true" }, ` ${nerd.error}${failed}`)));
const failedOf = (children = []) => children.filter((child) => child.ended === "failed").length;

/**
 * The readout under the title: summary readings, subagents, model and a phone's Next request are sibling keys.
 * Each is its own keyed part, so a heartbeat that changes a reading never replaces the model key under a press.
 * The readout owns these facts on the session screen (`data-fact`); the summary repeats none of them.
 */
function syncReadout(root, session, card, key, writable, asking, others) {
  const step = stepPosition(session);
  const use = session.contextUse;
  const high = use && use.percent >= CONTEXT_HIGH;
  const running = session.runningSubagents;
  // Once all have ended the key stays, quiet: what they found is still there to read.
  const subs = running || card?.subagents?.length;
  const failed = failedOf(card?.subagents);
  // An archived parent's children do not open, so its count is text.
  const subsOpen = writable && !archivedNow(key);
  sync(root, [
    ["summary", "summary", () => h("button", { class: "ro-summary", type: "button", onclick: () => toggleSummary(key) })],
    ["sub", JSON.stringify([subs, running, failed, subsOpen]), subs && (running || subsOpen) && (() => subsOpen
      ? h("button", { class: running ? "ro-sub" : "ro-sub ended", type: "button", "aria-label": `${running ? `${subs} running subagents` : `${plural(subs, "subagent")}, none running`}${failed ? `, ${failed} failed` : ""}`, onclick: () => openSubs(session.id) }, subsFace(subs, running, failed))
      : h("span", { class: "ro-sub" }, subsFace(subs, running, failed)))],
    modelPart(session, card, writable),
    nextRequestPart(!pad.matches && writable && others),
  ]);
  const summary = root.hubParts.get("summary").el;
  // Set in place: the key keeps its node, so a press survives a change of state.
  summary.setAttribute("aria-label", asking ? "Session card" : `${stateWord(session)}, session card`);
  for (const button of [summary, root.parentElement.querySelector(".band-id")]) {
    if (pad.matches) button.setAttribute("aria-expanded", String(Boolean(placedCard())));
    else button.setAttribute("aria-haspopup", "dialog");
  }
  sync(summary, [
    ["state", [stateTone(session), stateWord(session)], !asking && (() => stateSegment(session, { "data-fact": "state" }))],
    // The readout owns the mode: its short here, its full name as the title.
    ["step", JSON.stringify([step ?? null, step?.mode && card?.mode]), step && (() => h("span", { class: "ro-seg ro-step mono", "data-fact": "step", title: step.mode ? card?.mode : undefined },
      step.mode ? h("span", { class: "mode" }, step.name) : step.name, step.at && step.of && h("span", { class: "ro-pos" }, ` ${step.at}/${step.of}`)))],
    ["tasks", JSON.stringify([session.progress ?? null, Boolean(session.steps?.length)]), session.progress && (() => h("span", { class: "ro-seg ro-tasks", "data-fact": "tasks" },
      h("span", { class: "ro-cells" }, meter(session.progress.completed, session.progress.total)), h("span", { class: "count" }, taskCount(session.progress, session))))],
    ["ctx", JSON.stringify(use ?? null), use && (() => h("span", { class: `ro-seg ro-ctx${high ? " warn" : ""}`, "data-fact": "context", title: contextTitle(use) },
      h("span", { class: "ro-label" }, "CTX"), use.percent !== undefined && h("span", { class: "ro-ctx-cells" }, meter(use.percent, 100, high)), h("span", { class: "count" }, contextText(use))))],
    ["chev", true, !pad.matches && summaryChevron],
  ]);
  fitReadout(root);
}

/**
 * The narrow drop order, by measure: shorten Next request, then drop the whole task reading (a bare count beside the
 * step would read as its position), the context cells, the CTX word and the step position; these are readings, not
 * controls. The Subagents control gives way last: first to its compact `↳N`, then the count goes. State,
 * context percent and model stay; past that the step name ends in an ellipsis.
 */
const READOUT_DROPS = ["drop-next", "drop-tasks", "drop-ctx-cells", "drop-ctx-word", "drop-pos", "drop-sub-word", "drop-sub"];
/** Tried first where Next request stands: its words say more than the word beside a count. */
const NEXT_WHOLE = ["drop-tasks", "drop-ctx-cells", "drop-ctx-word", "drop-sub-word"];
function fitReadout(root) {
  if (!root.isConnected) return;
  if (!root.hubFit) { root.hubFit = true; new ResizeObserver(() => fitReadout(root)).observe(root); }
  // Measured with nothing shrinking, so an ellipsis cannot hide an overflow.
  root.classList.add("measure");
  const drop = (names) => {
    root.classList.remove(...READOUT_DROPS);
    for (const name of names) { if (root.scrollWidth <= root.clientWidth) break; root.classList.add(name); }
    return root.scrollWidth <= root.clientWidth;
  };
  if (!root.querySelector(".next-key") || !drop(NEXT_WHOLE)) drop(READOUT_DROPS);
  root.classList.remove("measure");
  // From 760 Next request sits beside the title: it shortens before it cuts a name.
  const row = root.parentElement.querySelector(".band-row");
  row.classList.remove("drop-next");
  row.classList.toggle("drop-next", [...row.querySelectorAll(".band-project, .band-name, .crumb-name")].some((name) => name.scrollWidth > name.clientWidth));
  // At enlarged text sizes a resize can move Next request onto a second line.
  document.documentElement.style.setProperty("--band-h", `${root.parentElement.offsetHeight}px`);
}

function backLink(parent) {
  // A subagent's view steps back to its parent, beside the list too.
  if (parent) return h("a", { class: "back up", href: `#/s/${parent.id}`, "aria-label": `Back to ${parent.title}`, onclick: openParent }, icon("back"));
  const board = Boolean(history.state?.fromBoard || boardPick());
  return h("a", { class: `back${board ? " to-board" : ""}`, href: board ? "#/board" : "#/", "aria-label": board ? "Back to board" : "Back to inbox", onclick: (event) => {
    // A sheet's entry still being stepped off: follow the link once it has.
    if (inSheetEntry()) { event.preventDefault(); const link = event.currentTarget; afterSheet(() => link.click()); return; }
    if (boardPick()) { event.preventDefault(); leavePick(); return; }
    // Opened from the list: step back, so the list returns where it was and Back does not loop.
    if (!history.state?.fromList) return;
    event.preventDefault();
    history.back();
  } }, icon("back"));
}

const summaryChevron = () => h("span", { class: "ro-chev", "aria-hidden": "true" }, icon("down"));

function renderDetail() {
  // A snapshot can land after the address changed and before its `hashchange` runs: the detail held is then the last screen's.
  const detail = state.detail?.id === viewKey() ? state.detail : undefined;
  // A subagent's page, under its parent, which the band names.
  const parent = childRoute() ? detail?.data?.parent : undefined;
  // The list snapshot is fresher than the last detail fetch for everything it carries.
  const session = detail?.data && (parent ? detail.data.session : openRow() ?? detail.data.session);
  // The readout is synced inside the band after it: a reading never rebuilds the band, the transcript or the composer.
  const context = session && [session.ticketId, session.branch && `${nerd.worktree} ${session.branch}`, session.subtitle].filter(Boolean).join(" · ");
  const project = (parent ?? session)?.group;
  // Who started a nested subagent; the main session is the parent of every other.
  const under = parent && detail.data.card.helper.under;
  const head = session && [project, session.title, parent?.title, under?.id, under?.name];
  const band = ["band", JSON.stringify([state.stale, state.stale ? ageSince(state.snapshotAt) : "", head, project && tileSlot(project), roomy.matches, sideOff, pad.matches]), () => h("header", { class: "band chat-band" },
    // The list's own band hides it; this one brings it back.
    h("div", { class: "band-row" }, backLink(parent), sideOff && sideToggle(),
      // The whole identity opens the card, as a chat's header opens its info.
      session ? h(parent ? "div" : "button", parent ? { class: "band-id" } : { class: "band-id", type: "button", "aria-label": `${[project, session.title].filter(Boolean).join(", ")}, session card`, onclick: () => toggleSummary(detail.id) },
        project && [tile(project), h("span", { class: "band-project", title: project }, project)],
        h("span", { class: "band-name-row" }, h("span", { class: "band-name", title: session.title }, session.title),
          parent && h("span", { class: "crumb" }, "Subagent of ", under
            ? h("a", { class: "crumb-name", href: `#/s/${parent.id}/a/${under.id}`, title: under.name, onclick: (event) => { event.preventDefault(); swapChild(parent.id, under.id); } }, under.name)
            : h("a", { class: "crumb-name", href: `#/s/${parent.id}`, title: parent.title, onclick: openParent }, parent.title)),
          h("span", { class: "intro" }), !parent && pad.matches && summaryChevron()))
        : h("span", { class: "band-fill" }),
      session && !parent && h("button", { class: "link-btn all-actions", type: "button", "data-focus": "chat-actions", onclick: () => openPalette() }, "Actions"),
      // Synced in place: a request elsewhere never rebuilds the band under a press.
      h("span", { class: "next-slot" }), parent && h("span", { class: "step-slot" }),
      searchKey()),
    staleBanner(),
    session && h("div", { class: parent ? "readout preview-readout" : "readout" }))];
  if (!session) {
    // Before any data: the failed or slow read's reason and Retry take the loading line's place.
    // A snapshot can render before the route's first read starts, with no detail and no failure yet.
    const fail = detail && state.readFail?.id === detail.id ? state.readFail.text : "";
    sync(app, [band, ["empty", JSON.stringify([detail?.missing, fail]), () => h("main", { class: "detail" },
      fail ? readState(detail.id)[2]() : h("p", { class: "empty" }, detail?.missing ? childRoute() ? "This subagent is no longer listed." : "This session is no longer in the inbox." : "Loading…"),
      detail?.missing && childRoute() && [unsentPart(unsentTexts(childRoute()))[2]?.(), h("div", { class: "readonly" }, h("button", { class: "btn", type: "button", onclick: openParent }, "Open parent"))])]]);
    renderCardSheet();
    return;
  }
  // A summary left open on a phone moves into the page when the window widens.
  if (pad.matches && state.sheet?.id === detail.id && settings.open && settings.getAttribute("aria-label") === CARD_SHEET) {
    cardMemo(detail.id).drop = true;
    leaveSheet();
    state.sheet = undefined;
  }
  sync(app, [band,
    ["card", "card", pad.matches && !parent && state.cards.get(detail.id)?.drop && detail.data.card && (() => h("aside", { class: "card-host", "aria-label": "Session summary" }))],
    ["body", "body", () => h("main", { class: "detail transcript", onpointerdown: ({ target, clientX, clientY }) => { promptPress = { target, clientX, clientY }; }, onclick: pickPrompt })], ["dock", "dock", () => { const dock = h("footer", { class: "dock", onpointerdown: keepDockFocus }); dock.hubStrip = chipStrip(); return dock; }]]);
  const header = app.hubParts.get("band").el;
  const intro = header.querySelector(".intro");
  if (intro.textContent !== context) { intro.textContent = context; intro.title = context.replace(`${nerd.worktree} `, ""); }
  const { unavailable } = detail.data;
  // Questionnaires only from a read of the conversation and bridge on screen.
  let interaction = answerable(session, detail.data);
  // The state and the conversation are two reads: a question whose answer is already loaded is no longer open.
  const answered = new Set((state.chat?.id === detail.id ? state.chat.items : []).flatMap((item) => item.exchange ? [item.toolCallId] : []));
  if (interaction?.pending?.some((pending) => answered.has(pending.toolCallId))) interaction = { ...interaction, settling: true, pending: interaction.pending.filter((pending) => !answered.has(pending.toolCallId)) };
  const others = requestRows().filter((row) => row.id !== route()).length;
  sync(header.querySelector(".next-slot"), [nextRequestPart(pad.matches && others)]);
  // Pi waits for the reader: here with a form, or with a prompt only Pi can answer.
  const asks = Boolean(parent && interaction && (interaction.pending.length || interaction.answerUnavailable));
  if (parent) {
    const { place } = detail.data.card.helper;
    sync(header.querySelector(".step-slot"), [["step", JSON.stringify([parent.id, place]), place.of > 1 && (() => h("span", { class: "helper-step" }, helperStep(parent.id, place.previous, "Previous subagent", "back"),
      h("span", { class: "count", "aria-label": `Subagent ${place.at} of ${place.of}` }, `${place.at}/${place.of}`), helperStep(parent.id, place.next, "Next subagent", "right")))]]);
    syncStatusLine(header.querySelector(".readout"), session, detail.data.card, { asking: asks, writable: true });
  }
  else syncReadout(header.querySelector(".readout"), session, detail.data.card, detail.id, true, showsForm(session, interaction), others);
  const placed = placedCard();
  if (placed) syncCard(placed, "place");
  const body = app.hubParts.get("body").el;
  const dock = app.hubParts.get("dock").el;
  const read1 = state.chat?.id === detail.id ? state.chat : undefined;
  // A helper's transcript shows under its fold.
  const chat = parent && !helperFolds(detail.id).has("conversation") ? undefined : read1;
  const open = session.canInteract && !unavailable;
  // Skills, steps and Next come from the last detail read: wait for a fresh one when the live list names another target.
  const read = detail.data.session;
  const blocked = state.pending.has(session.id) || state.stale || read.piSessionId !== session.piSessionId || read.instanceId !== session.instanceId;

  // A question that can be answered here is shown once, as the form.
  const answering = new Set(interaction?.canAnswer ? interaction.pending.map((pending) => pending.toolCallId) : []);
  let lastAt;
  // The row can say the turn ended before the read that holds its last message: the turn runs until the live text is recorded.
  const writing = !unavailable && session.status !== "stopped" && session.status !== "error" ? chat?.live : undefined;
  const working = isLive(session) || Boolean(writing);
  // The prompt an open edit replaces: the cut is drawn before it.
  const target = parent ? undefined : editing(session)?.binding;
  const shown = shownItems(chat?.items ?? []).filter((item) => item.role !== "question" || !answering.has(item.toolCallId));
  if (writing) shown.push(writing);
  const turns = [];
  const lines = [];            // the lines that open, updated once they are in place
  const folds = new Map();     // folded item id -> the turn line's part key, so a new note can be revealed through it
  // The row can lag behind the read: an answer that has just come does not get a live line under it for that moment.
  const end = shown.at(-1);
  const ending = Boolean(end) && !end.interim && end.id === chat?.said?.id && Date.now() - chat.said.time < WRITTEN_LAG_MS;
  const now = working && !ending && (!parent || chat) ? liveNow(session, writing, interaction?.thinking) : undefined;
  // It goes the moment the agent works again, also before the next read.
  const notice = working || interaction?.messageDelivery === "busy" ? undefined : chat?.notice;
  const interrupted = notice?.kind === "interrupted" && notice.toolCallId
    ? shown.findLast((item) => item.role === "question" && item.toolCallId === notice.toolCallId) : undefined;
  let startKey = false;        // the key of a running turn's earlier notes starts the page: it goes before Earlier messages
  let lineLive = false;        // a run of calls ends the transcript, and its line says what happens now
  for (let index = 0; index < shown.length; index += 1) {
    const item = shown[index];
    const time = item.at !== undefined && (lastAt === undefined || item.at - lastAt >= TIME_GAP_MS) ? timeLabel(item.at) : "";
    if (item.at !== undefined) lastAt = item.at;
    if (!item.interim) {
      const replaced = item.id === target?.entryId && (hereOffered() ? "Replaced by your edit" : "Replaced in the new session");
      if (replaced) {
        const first = !chat.before && !chat.items.slice(0, chat.items.indexOf(item)).some((earlier) => earlier.role !== "compaction");
        turns.push(["cut", `${first}:${hereOffered()}`, () => h("p", { class: "cut" }, first ? "No earlier messages" : hereOffered() ? "Kept up to here" : "Copied up to here")]);
      }
      const made = item.role === "user" ? forksOf(item.id) : [];
      const mark = made.map((fork) => `${fork.id}:${fork.piSessionId}`).join(" ");
      // Read as it was written, the answer keeps its element, without a time above it that would move its words.
      const adopted = chat.adopted.get(item.id);
      const cutOff = item === interrupted ? notice : undefined;
      turns.push([`t:${item.id}`, adopted ? [item] : [item, time, replaced, mark, JSON.stringify([cutOff, item.versions])], adopted ? () => settleLive(adopted, item) : () => turn(item, time, replaced, made, cutOff)]);
      continue;
    }
    // A run of work between your message and the agent's reply: its notes, and between them each run of calls as one line.
    let last = index;
    while (shown[last + 1]?.interim) last += 1;
    const run = shown.slice(index, last + 1);
    const before = shown[index - 1];
    index = last;
    const items = run.map((note) => note.id);
    const live = Boolean(now) && last === shown.length - 1;
    const parts = runParts(run);
    // Drawn while the agent works, it stays as it is for this visit, also once the turn ended.
    const seen = items.some((id) => chat.kept.has(id));
    if (live && !seen) { const notes = parts.filter((part) => part.note); if (notes.length > LATEST_NOTES) chat.starts.add(notes.at(-LATEST_NOTES).key); }
    if (live) for (const id of items) chat.kept.add(id);
    // The page starts inside this run: its counts are a part, never a total.
    const partial = !before && Boolean(chat.before);
    let first = 0;
    if (!live && !seen) {
      const name = lineName(chat, items);
      const open = items.some((id) => chat.openNotes.has(id));
      if (time) turns.push([`s:${name}`, time, () => h("time", { class: "stamp" }, time)]);
      turns.push([`f:${name}`, "worked", () => foldLine("worked")]);
      lines.push({ part: `f:${name}`, name, items, open, face: runSummary(run, before, shown[last + 1], partial) });
      if (!open) { for (const id of items) folds.set(id, `f:${name}`); turns.push(...drawingParts(chat, parts)); continue; }
    } else {
      first = Math.max(0, parts.findIndex((part) => chat.starts.has(part.key)));
      if (first) {
        startKey = partial;
        turns.push([`m:${parts[first].key}`, partsSummary(parts.slice(0, first), partial), () => h("button", { class: "more-lines", type: "button", onclick: () => { chat.starts.delete(parts[first].key); render(false); } }, partsSummary(parts.slice(0, first), partial))]);
        for (const part of parts.slice(0, first)) if (part.note) folds.set(part.note.id, `m:${parts[first].key}`);
        turns.push(...drawingParts(chat, parts.slice(0, first)));
      }
    }
    let minute;
    for (const part of parts.slice(first)) {
      const { note } = part;
      if (!note) {
        const name = lineName(chat, part.lines.map((line) => line.key));
        lineLive = live && part === parts.at(-1);
        // One call is its own line, unless the reader opened its group while the agent worked in it.
        if (!lineLive && soleCall(part) && !chat.openGroups.has(name)) {
          chat.soles.add(name);
          turns.push([`k:${name}`, "sole", () => h("ul", { class: "tool-run sole" })], ...drawingParts(chat, [part]));
          lines.push({ name, open: true, calls: part.lines, running: live });
          continue;
        }
        // More calls joined it: what was open stays in view.
        if (chat.soles.delete(name) && part.lines.some((line) => chat.openCalls.has(line.key))) chat.openGroups.add(name);
        const open = chat.openGroups.has(name);
        const calls = open ? part.lines.filter((line) => line.tool?.call) : [];
        turns.push([`g:${name}`, "calls", () => foldLine("calls")]);
        if (open) turns.push([`k:${name}`, "calls", () => h("ul", { class: "tool-run" })]);
        turns.push(...drawingParts(chat, [part]));
        lines.push({ part: `g:${name}`, name, open, face: !lineLive ? groupSummary(part) : part.lines.length > 1 || part.lines[0].tool?.failed ? groupSummary({ ...part, at: undefined }) : [], now: lineLive ? now : undefined, live: lineLive, calls: part.lines, running: live,
          all: calls.length > 1 && (calls.some((line) => chat.openCalls.has(line.key)) ? "close" : "open") });
        continue;
      }
      const adopted = chat.adopted.get(note.id);
      if (live || seen) turns.push([`t:${note.id}`, note.live ? "live" : note.text, () => {
        const el = adopted ? settleLive(adopted, note) : turn(note, "");
        el.classList.add("in-run");
        return el;
      }]);
      else {
        const at = note.at === undefined ? "" : clockLabel(note.at);
        const shownAt = at === minute ? "" : minute = at;
        turns.push([`t:${note.id}`, [note.text, shownAt], () => timelineNote(note, shownAt)]);
      }
    }
  }
  // The footer reads the reply that ends the transcript.
  const last = shown.at(-1);
  const request = parent ? asks && helperRequest(session, interaction, detail.data.card, blocked) : requestBlock(session, interaction, detail.data.card,
    { reply: last?.role === "assistant" && !last.interim ? last : undefined, canRead: session.unread && !writing, blocked });
  // Mark read under an answer that was written on screen: the page stays where it is, and the row is a short scroll away.
  body.hubStill = request?.tone === "read" && !body.hubParts?.has("request") && Boolean(last) && chat.adopted.has(last.id);
  body.hubFolds = folds;
  // A finished answer with nothing to answer or decide below it: the one a conversation can open at.
  body.hubAnswer = !working && !notice && interaction?.messageDelivery !== "busy" && !interaction?.pending?.length && (!request || request.tone === "read") && last?.role === "assistant" && !last.interim ? last.id : undefined;
  const held = heldWords(body);
  const sent = chat ? state.sent : [];
  const local = (reply) => [`l:${reply.localId}`, reply.status, () => localTurn(reply)];
  const requestPart = ["request", request ? request.tone : "", request && (() => h("section", { class: `block ${request.tone}` }))];
  sync(body, [
    // On a subagent's page a question comes first, as on a preview: its conversation is folded.
    ...(parent ? [requestPart] : []),
    ["helper", "helper", parent && (() => h("section", { class: "preview-body helper-page", "aria-label": "Overview" }))],
    ["earlier", String(state.earlier), chat?.before && !unavailable && !(parent && session.status === "stopped") && !startKey && (() => h("button", { class: "btn earlier", type: "button", disabled: state.earlier, onclick: () => loadEarlier() }, "Earlier messages"))],
    ...turns,
    ["notice", JSON.stringify(notice), notice && !interrupted && (() => noticeLine(notice))],
    ...sent.filter((reply) => reply.delivery === "send").map(local),
    // Where the agent is: after what it answers, before what waits.
    ["live", JSON.stringify(now), now && !lineLive && (() => h("div", { class: "turn-line live-line" }, liveFace(now)))],
    // With its conversation folded, a subagent's page lists them in its overview.
    ...(parent && !chat ? [] : waitingParts(session, chat, sent.filter((reply) => reply.delivery !== "send"))),
    ["queued-more", chat?.queuedMore, chat?.queuedMore && (() => h("p", { class: "turn-state queued-more" }, `${chat.queuedMore} more waiting`))],
    ...(parent ? [] : [requestPart]),
    readState(detail.id),
  ]);
  if (writing) writeLive(body.hubParts.get(`t:${writing.id}`).el, writing);
  updateWaitEditors(body);
  if (parent) syncHelper(body.hubParts.get("helper").el, session, { ...detail.data, interaction }, read1, asks);
  for (const line of lines) {
    if (line.part) syncFold(body.hubParts.get(line.part).el, { chat, ...line });
    if (!line.calls || !line.open) continue;
    sync(body.hubParts.get(`k:${line.name}`).el, line.calls.map((call) => call.more
      ? [call.key, String(call.more), () => h("li", { class: "tool-more" }, `and ${plural(call.more, "more tool call")}`)] : [call.key, [callElement(chat, call)], () => callElement(chat, call)]));
    for (const call of line.calls) if (call.tool) callRow(chat, call, line.running);
  }
  held();
  if (request) sync(body.hubParts.get("request").el, request.parts);
  placePencil(parent ? undefined : session, chat);
  syncVersions(body);
  // Answer from the palette: the form's first choice takes focus once the form is there.
  if (state.answerFocus === detail.id && interaction) {
    state.answerFocus = undefined;
    body.querySelector(".block .option input")?.focus();
  }
  if (parent) {
    const { ended } = detail.data.card.helper;
    if (open) syncSessionDock(dock, body, session, { chat, interaction, open, blocked });
    // Ended, or not to be written to: the strip where the reply box would go leads on.
    else sync(dock, [
      pillPart(chat),
      ["receipt", receiptKey(session.id), state.receipts.has(session.id) && (() => receiptLine(session.id))],
      unsentPart(unsentTexts(session.id)),
      ["readonly", JSON.stringify([parent.id, session.id, Boolean(under), ended, detail.data.readOnly]), () => h("div", { class: "readonly" },
        detail.data.readOnly && h("span", { class: "grow" }, "Read only. Run /reload in Pi to write from here."),
        ended && h("button", { class: "btn", type: "button", title: "Remove from the list", onclick: () => void removeHelpers(parent.id, [{ id: session.id, at: ended.at }]) }, "Remove"),
        h("button", { class: "btn", type: "button", onclick: (event) => { stampOpen(route()); openParent(event); } }, under ? "Open session" : "Open parent"))],
    ]);
    if (state.helperFocus) {
      const side = state.helperFocus;
      state.helperFocus = undefined;
      // At either end the key that got here is off: the other one takes over.
      if (document.activeElement === document.body) (header.querySelector(`[data-focus="helper:${side}"]:not(:disabled)`) ?? header.querySelector(".helper-step button:not(:disabled)"))?.focus({ preventScroll: true });
    }
    followTranscript(body);
    renderCardSheet();
    return;
  }
  syncSessionDock(dock, body, session, { chat, interaction, unavailable, open, blocked });
  if (state.subsAfter === detail.id && detail.data && !childRoute()) { state.subsAfter = undefined; openSubs(detail.id); }
  renderSubs();
  followTranscript(body);
  renderCardSheet();
}

/** The workflow's next step, bright among the other commands; every command goes by its own name. */
const nextSkillButton = (session, skill, blocked) => h("button", { class: "chip next-step", type: "button", disabled: blocked, title: "The next workflow step",
  onclick: () => write(session, "next", { ...target(session), skill }) }, `/${skill}`);

/** A shortcut's key names the command it sends as you would type it, `/commit`, unless its label already says so. */
function shortcutFace({ label, send }) {
  const command = send.replace(/^\/skill:/u, "/");
  return !send.startsWith("/") || label.toLowerCase().includes(command.toLowerCase()) ? label : command;
}

const resumeKey = (session, blocked, look) => h("button", { class: `${look} primary resume-key`, type: "button", disabled: blocked,
  onclick: () => write(session, "resume", { piSessionId: session.piSessionId }) }, "Resume");

/** The preview and the conversation share the same bound reply, receipts and phone controls. */
function syncSessionDock(dock, body, session, { chat, interaction, unavailable, open, blocked, preview, passive, loading, start }) {
  const next = open ? interaction?.nextSkill : undefined;
  // One key for a command that is both the next step and a configured shortcut.
  const shortcuts = (open ? interaction?.shortcuts ?? [] : []).filter((shortcut) => !next || shortcutFace(shortcut) !== `/${next}`);
  const offer = returnedOffer(session, interaction);
  // The offer says what this receipt said; once it is gone the messages are no longer in Pi's editor.
  const said = state.receipts.get(session.id);
  if (interaction && said?.returned && (passive ? state.paneDetail : state.detail)?.data?.seq > said.at) state.receipts.delete(session.id);
  const receipt = state.receipts.get(session.id);
  // The composer is rebuilt only for another conversation or bridge; the draft is in state, so only focus needs restoring.
  const typing = document.activeElement?.matches?.(".dock textarea") ? document.activeElement : undefined;
  const edit = chat && editing(session);
  const strip = dock.hubStrip;
  sync(dock, [
    pillPart(chat),
    ["receipt", receiptKey(session.id), receipt && (() => receiptLine(session.id))],
    ["offer", JSON.stringify([offer, blocked]), offer && (() => offerLine(session, offer, blocked))],
    // Act and advance: the request just handled, with its Undo, still bound to that session.
    ...(() => { const from = state.carried?.to === (passive ? "pane" : session.id) ? state.carried.from : undefined;
      const next = from && state.carried.next === session.id ? session : undefined;
      return [["carried", JSON.stringify([from, from && receiptKey(from), Boolean(next)]), from && state.receipts.has(from) && (() => receiptLine(from, true, next))]]; })(),
    // A reload ends one bridge before the next answers: that pause is not a stopped session, so no Resume.
    // A failed or stopped preview has its text and Resume in its body.
    ["closed", `${open}:${unavailable}:${resumable(session)}:${blocked}:${reloading(session) ?? ""}`, !loading && !open && !(preview && resumable(session) && !reloading(session)) && (() => reloading(session) ? h("p", { class: "notice" }, reloading(session) === "resume" ? "Session is starting…" : "Pi is reloading…") : resumable(session)
      ? h("div", { class: "closed" }, h("p", { class: "notice grow" }, session.status === "error" ? "Session stopped with an error." : "Session is not running."),
          resumeKey(session, blocked, "send"))
      // A starting session gets its bridge in a moment; nothing to do but wait.
      : h("p", { class: "notice" }, session.status === "starting" ? "Session is starting…" : `${unavailable ?? "Session is not running"}. Open it in the terminal dashboard.`))],
    ["form", "form", () => h("div", { class: "dock-form" })],
    chat ? editRows(session) : ["edits", "", undefined],
    session.parentId ? unsentPart(unsentTexts(session.id, session, interaction?.pending)) : closedAnswerPart(session, interaction, loading),
    edit ? ["composer", edit, () => editComposer(session.id, edit)] : ["composer", `${draftKey(session)}:${session.instanceId}`, open && (() => composer(session, interaction, blocked, strip))],
  ]);
  if (edit) dock.hubParts.get("composer").el.hubEdit();
  syncDockBar(dock, body, session, open);
  const chipsKey = JSON.stringify([blocked, next, shortcuts]);
  if (strip.hubKey !== chipsKey) {
    strip.hubKey = chipsKey;
    strip.firstChild.replaceChildren(...[
      // The dashboard's `>`: only offered while the step is complete and Pi idle; the server checks again.
      next && nextSkillButton(session, next, blocked),
      ...shortcuts.map((shortcut) => h("button", { class: "chip", type: "button", disabled: blocked || Boolean(shortcut.disabled), title: shortcut.disabled ?? shortcut.send,
        onclick: () => write(session, "shortcut", { ...target(session), index: shortcut.index, send: shortcut.send }) }, shortcutFace(shortcut))),
    ].filter(Boolean));
  }
  // No reply box, no step chips.
  if (!open) strip.lastChild.replaceChildren();
  dock.hubParts.get("composer")?.el.hubBlock?.(blocked);
  dock.hubParts.get("composer")?.el.hubDeliver?.(interaction?.messageDelivery === "busy", start ? "What should it work on?" : session.turnEnd ? `Reply to ${turnFailed(session) ? "try again" : "continue"}` : undefined);
  // New skills or steps refresh the suggestions only; a changed image capability, the image strip.
  dock.hubParts.get("composer")?.el.hubSuggest?.();
  dock.hubParts.get("composer")?.el.hubShots?.();
  const box = dock.querySelector("textarea");
  if (box && !box.style.height) fitComposer(box);
  // Text meant for an edit never continues in the reply box.
  if (typing && box && Boolean(typing.dataset.edit) === Boolean(box.dataset.edit)) box.focus();
}

// ---- edit an earlier message, here or in a new session ----

/*
 * One edit per conversation (`state.edits`): { binding, original, text, stale, error, attempt, sending, checking }.
 * `binding` is the exact prompt: session, Pi conversation, bridge, branch, entry and its token. `text` is set only once
 * it differs from the prompt. `attempt` names a send, stored before it leaves, so a lost answer is looked up and never
 * sent again; one sent in this session (`attempt.here`) made no session, so the conversation itself is the only proof.
 * `original`, `sending`, `checking` and `rebind` are page memory. The reply draft is never read or written here.
 */
const EDIT_LOST = "The answer was lost. Your edit may have been sent.";
const HERE_LOST = "Your edit may have been sent. Check the conversation before sending it again.";
const EDIT_CHANGED = "Conversation changed. This edit can only be copied.";
const ATTEMPT_WORDS = { "saved-not-sent": "Not sent.", unconfirmed: "Check this fork before resending.",
  found: "Found your new session. Check it for your edit.", "not-confirmed": "No new session found. That does not prove it failed.",
  pending: "Your new session is still being saved. If this stays, choose Resume on it in the terminal dashboard." };

/** The edit of this exact conversation, read from storage on first use. */
function editOf(key) {
  if (!state.edits.has(key)) {
    const json = tabStore((store) => store.getItem(EDIT_STORE + key));
    const edit = json && storedEdit(json, key);
    if (edit) state.edits.set(key, edit);
  }
  return state.edits.get(key);
}
/** The edit shown in the reply box's place for this conversation. */
const editing = (session) => state.edit?.key === draftKey(session) && route() === session.id && !previewRoute() ? state.edits.get(state.edit.key) : undefined;
/** Edits of conversations this session had before: only for copying. */
function oldEdits(session) {
  const stored = tabStore((store) => Object.keys(store).filter((key) => key.startsWith(EDIT_STORE)).map((key) => key.slice(EDIT_STORE.length))) ?? [];
  return [...new Set([...state.edits.keys(), ...stored])].filter((key) => key.startsWith(`${session.id}:`) && key !== draftKey(session)).map((key) => [key, editOf(key)]).filter(([, edit]) => edit);
}
function dropEdit(key) {
  state.edits.delete(key);
  if (state.edit?.key === key) state.edit = undefined;
  tabStore((store) => store.removeItem(EDIT_STORE + key));
}
/** The reader left: the edit steps aside, and one without a change is forgotten. */
function leaveEdit() {
  const key = state.edit?.key;
  if (!key) return;
  state.edit = undefined;
  const edit = state.edits.get(key);
  if (edit && edit.text === undefined && !edit.attempt) dropEdit(key);
  flushDrafts();
}

const openInteraction = () => state.detail?.id === viewKey() ? state.detail.data?.interaction : undefined;
/** Why an edit cannot do this in the open conversation now, by its bridge's facts: undefined when this view has no such action, "" when it can. */
function editCheck(reason) {
  if (childRoute() || previewRoute()) return undefined;
  const interaction = openInteraction();
  if (!interaction) return state.detail?.data?.unavailable;
  const session = openRow();
  const read = state.detail.data.session;
  if (!session || session.piSessionId !== read.piSessionId || session.instanceId !== read.instanceId) return "Conversation changed · Wait for it to load";
  return reason(interaction);
}
const forkUnavailable = () => editCheck(({ messageFork, messageForkUnavailable }) => messageFork ? "" : messageForkUnavailable);
/** Whether this session's Pi can edit in place at all; `hereUnavailable()` says whether it can now. */
const hereOffered = () => Boolean(openInteraction()?.editHere);
const hereUnavailable = () => editCheck(({ editHere }) => editHere && (editHere.unavailable ?? ""));
/** Why no message can be edited in either way. An edit can be written while the agent works. */
const editUnavailable = () => hereOffered() ? editCheck(() => "") : forkUnavailable();
/** What helps against each reason the bridge gives. */
const HERE_ADVICE = { "Agent is working": "Stop it", "Agent is compacting": "Wait for it", "The agent has an open question": "Answer it", "Messages are waiting in Pi": "Let them run" };
/** The reason as the page says it; `edit` also names the way that is still open to an edit. */
function hereReason(reason, edit = false) {
  const advice = HERE_ADVICE[reason];
  return advice ? `${reason}. ${advice}${edit && forkUnavailable() === "" ? ", or send in a new session" : " first"}.` : reason;
}
/** The prompt the pencil is on: the one tapped or jumped to, none when that one cannot be edited, else the newest that can. */
function pickedPrompt(chat) {
  const chosen = chat.pick && chat.items.find((item) => item.id === chat.pick);
  if (chosen) return editablePrompt(chosen) ? chosen : undefined;
  return chat.items.findLast(editablePrompt);
}
/** Movement past this many pixels makes a press a drag. */
const TAP_SLOP = 10;
let promptPress;
/**
 * A tap on a prompt chooses it. Selecting its words, a drag, or using what is inside it, does not. The prompt is the one
 * pressed: taking focus off the reply box can shrink the dock and move another place under the finger before release.
 */
function pickPrompt(event) {
  // A click without a pointer, as assistive technology sends, has no press.
  const press = event.detail ? promptPress : event;
  if (!press || Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > TAP_SLOP) return;
  const id = press.target.closest(".bubble") && !press.target.closest("a, button, summary, details") && press.target.closest(".turn").dataset.turn;
  if (!id || !state.chat || state.edit || !getSelection().isCollapsed) return;
  state.chat.pick = id;
  render(false);
}
/** One pencil for the page, moved to the chosen prompt, so a poll never rebuilds it under a press. */
const pencil = h("button", { class: "pencil", type: "button", "aria-label": "Edit message", title: "Edit message",
  onpointerdown: (event) => event.preventDefault(),
  onclick: () => { const item = state.chat && pickedPrompt(state.chat); if (item) startEdit(turnsBinding(), item.id); } }, glyphIcon(nerdIcons.tools.edit));
function placePencil(session, chat) {
  const item = session && chat && !state.edit && editUnavailable() === "" ? pickedPrompt(chat) : undefined;
  const bubble = item && turnEl(item.id)?.querySelector(".bubble");
  if (!bubble) pencil.remove();
  else if (pencil.parentElement !== bubble) bubble.append(pencil);
}

const excerpt = (text) => { const chars = [...promptLabel(text)]; return chars.length > 80 ? `${chars.slice(0, 80).join("")}…` : chars.join(""); };
const editItem = (edit) => state.chat?.items.find((item) => item.id === edit.binding.entryId);
const editText = (edit) => edit.text ?? edit.original ?? (editItem(edit)?.forkToken === edit.binding.forkToken ? editItem(edit).text : "");
/** Whether the edit's prompt is known to be another one now; such an edit can only be copied. */
function editStale(session, edit) {
  const { binding } = edit;
  const chat = state.chat;
  const item = editItem(edit);
  return edit.stale || binding.piSessionId !== session.piSessionId || Boolean(session.instanceId && session.instanceId !== binding.instanceId)
    || Boolean(chat?.branchId !== undefined && chat.branchId !== binding.branchId)
    || Boolean(item && item.forkToken !== binding.forkToken) || Boolean(!item && chat?.revision !== undefined && !chat.before);
}

/** The first message whose words show under the band and its offset, so the same words can be put back there. */
function readingPlace() {
  const line = readingLine();
  const [key, part] = [...app.hubParts.get("body").el.hubParts].find(([name, { el }]) => name.startsWith("t:") && (el.querySelector(".turn-body") ?? el).getBoundingClientRect().bottom > line) ?? [];
  return { key, top: part?.el.getBoundingClientRect().top, following: Boolean(state.chat?.following), hold: state.chat?.hold };
}
function returnTo(place) {
  const chat = state.chat;
  if (!chat || !place) return;
  const el = app.hubParts.get("body")?.el.hubParts.get(place.key)?.el;
  if (el) window.scrollBy(0, el.getBoundingClientRect().top - place.top);
  chat.hold = place.hold;
  if (chat.hold?.id) chat.hold.y = window.scrollY;
  chat.following = place.following && !chat.newMessages;
}
/** Show the cut and the prompt between the band and the dock; `always` also when they are in view. */
function revealEdit(always) {
  const body = app.hubParts.get("body")?.el;
  const cut = body?.hubParts.get("cut")?.el;
  if (!cut) { showStatus("The message is on an earlier page"); return; }
  const top = cut.getBoundingClientRect().top;
  const bottom = turnEl(state.edits.get(state.edit.key).binding.entryId).getBoundingClientRect().bottom;
  if (always || top < readingLine() || bottom > app.hubParts.get("dock").el.getBoundingClientRect().top) window.scrollBy(0, top - readingLine());
}

/** Whether the cut shows between the band and the dock. */
function cutShows() {
  const box = app.hubParts.get("body")?.el.hubParts.get("cut")?.el.getBoundingClientRect();
  return Boolean(box) && box.top >= readingLine() - TURN_GAP && box.bottom <= app.hubParts.get("dock").el.getBoundingClientRect().top;
}

/** Edit this prompt: the pencil and the picker both end here, with the transcript they were shown on. */
function startEdit(bound, id) {
  const session = openRow();
  const item = turnsCurrent(bound) && bound.chat.items.find((entry) => entry.id === id);
  const current = () => item && editablePrompt(item) && sourceCurrent(bound) && editUnavailable() === ""
    && bound.chat.items.some((entry) => entry.id === id && entry.forkToken === item.forkToken);
  if (!session?.instanceId || !current()) { showStatus("Conversation changed · Choose the message again"); return; }
  const key = draftKey(session);
  const begin = () => {
    if (!current()) { showStatus("Conversation changed · Choose the message again"); return; }
    dropEdit(key);
    state.edits.set(key, { binding: { managedId: session.id, piSessionId: session.piSessionId, instanceId: session.instanceId, branchId: bound.chat.branchId, entryId: item.id, forkToken: item.forkToken }, original: item.text });
    showEdit(session, key);
  };
  const held = editOf(key);
  if (held?.sending) { showStatus("Your last edit is still being sent"); return; }
  if (held && !held.attempt && !editStale(session, held) && held.binding.entryId === id) { showEdit(session, key); return; }
  if (!held || (held.text === undefined && !held.attempt)) { begin(); return; }
  openSheet("Replace edit", () => h("div", { class: "sheet" }, h("h2", {}, "Replace your edit?"),
    h("p", { class: "notice" }, "This conversation already has a changed edit. Starting another discards it."),
    h("div", { class: "sheet-foot" }, h("button", { class: "btn", type: "button", onclick: () => leaveSheet() }, "Keep edit"),
      h("button", { class: "btn danger", type: "button", onclick: () => leaveSheet(begin) }, "Replace edit"))));
}

/** Put the edit in the reply box's place, and ask the bridge whether its prompt is still the live one. */
function showEdit(session, key) {
  const edit = state.edits.get(key);
  const chat = state.chat;
  edit.original ??= editItem(edit).text;
  const place = readingPlace();
  const shown = { key, id: session.id, place };
  state.edit = shown;
  Object.assign(chat, { following: false, pin: undefined, pick: edit.binding.entryId });
  edit.checking = true;
  edit.checkFailed = false;
  render(false);
  // The cut takes a line above the prompt: the words stay where they were, then come into view if they were not.
  const el = place.key && app.hubParts.get("body").el.hubParts.get(place.key)?.el;
  if (el) window.scrollBy(0, el.getBoundingClientRect().top - place.top);
  revealEdit(false);
  chat.hold = { y: window.scrollY, id: edit.binding.entryId };
  const box = document.querySelector(".dock textarea");
  box.focus({ preventScroll: true });
  box.setSelectionRange(box.value.length, box.value.length);
  const { managedId, ...selection } = edit.binding;
  void post(`/api/sessions/${managedId}/fork-selection`, selection).then(({ kind, data }) => {
    if (state.edit !== shown || state.edits.get(key) !== edit) return;
    edit.checking = false;
    if (kind === "accepted" && data?.status === "changed") edit.stale = true;
    else edit.checkFailed = kind !== "accepted" || data?.status !== "current";
    render(false);
  });
}

/** Back to the reply, the form or both, at the place the reader was; `focus` goes to what brings the edit back. */
function pauseEdit(focus = true) {
  const place = state.edit?.place;
  const box = document.activeElement?.matches?.(".dock textarea") ? document.activeElement : undefined;
  leaveEdit();
  box?.blur();
  render(false);
  returnTo(place);
  if (focus && !settings.open) (document.querySelector(".edit-row .resume-edit") ?? (pencil.isConnected ? pencil : undefined))?.focus({ preventScroll: true });
}

function discardEdit(key) {
  const open = state.edit?.key === key;
  if (state.edits.get(key)?.sending) return;
  if (open) { state.edits.get(key).text = undefined; pauseEdit(false); }
  dropEdit(key);
  render(false);
  announce("Edit discarded");
}

/** Copy by hand when the browser refuses the clipboard. */
async function copyEdit(edit) {
  const text = editText(edit);
  try { await navigator.clipboard.writeText(text); showStatus("Edit copied"); }
  catch {
    openSheet("Copy edit", () => h("div", { class: "sheet" }, h("h2", {}, "Copy edit"), h("textarea", { class: "field copy-text", readOnly: true, rows: 8, "aria-label": "Your edit", value: text }), closeButton()));
    settings.querySelector("textarea").select();
  }
}

/** Both the live row and the transcript still name the conversation and bridge that were on screen. */
function sourceCurrent(bound) {
  const row = openRow();
  return turnsCurrent(bound) && row && row.piSessionId === bound.piSessionId && row.instanceId === bound.instanceId
    && state.detail.data.session.instanceId === bound.instanceId && state.chat.branchId === bound.branchId;
}
/**
 * A late answer can move the reader only from this exact conversation, with nothing opened over it since. The list caps
 * Archived and Backlog, so a missing row is allowed; a listed one must still name the conversation shown.
 */
function viewStays(bound) {
  const view = viewGeneration;
  const hash = location.hash;
  const answer = () => document.activeElement?.closest?.("[data-answer]");
  const from = answer();
  return () => {
    const row = rows().find((session) => session.id === route());
    return viewGeneration === view && location.hash === hash && turnsCurrent(bound) && (!row || row.piSessionId === bound.piSessionId)
      && !settings.open && !inSheetEntry() && !state.models && !state.subs && (!answer() || answer() === from);
  };
}
/** The same, and still on this exact edit and attempt. */
function readerStays(edit) {
  const bound = turnsBinding();
  const stays = viewStays(bound);
  const shown = state.edit;
  const { binding, attempt } = edit;
  const key = `${binding.managedId}:${binding.piSessionId}`;
  return () => stays() && state.edit === shown && state.edits.get(key) === edit && edit.attempt === attempt && sourceCurrent(bound);
}
/** Open a fork only as the exact conversation it was made with; a replacement, or one not listed yet, is not opened. `from`: the transcript its card must still link back to. */
async function openFork(forkId, forkPiSessionId, stays, from) {
  let data;
  try { data = await getJson(`/api/sessions/${forkId}?expectedPi=${encodeURIComponent(forkPiSessionId)}`); } catch { return false; }
  const row = rows().find((session) => session.id === forkId);
  if (data?.session?.id !== forkId || data.session.piSessionId !== forkPiSessionId || (row && row.piSessionId !== forkPiSessionId) || !stays()) return false;
  if (from && ![data.card.forkOf, ...data.card.forks ?? []].some((end) => end?.id === from.chat.id && end.piSessionId === from.piSessionId)) return false;
  openSession(forkId, data);
  return true;
}

const FORK_CHANGED = "Fork changed or is no longer available";
/** The open session's forks, oldest first; `entryId` keeps those made from one prompt. */
const forksOf = (entryId) => (state.detail?.data?.card?.forks ?? []).filter((fork) => entryId === undefined || fork.entryId === entryId);
let linkToken = 0;
/** Open one end of a fork link as its exact conversation, from the conversation `bound` it was shown on. */
async function followLink(link, bound) {
  // A closing sheet's step back would otherwise cancel the read's guard.
  if (afterSheet(() => void followLink(link, bound))) return;
  const token = linkToken += 1;
  const here = viewStays(bound);
  // A newer choice wins over one still being read.
  const stays = () => token === linkToken && here();
  // Said only to a reader still on this session.
  if (!stays()) { if (bound && viewKey() === bound.key) showStatus(FORK_CHANGED); return; }
  if (!await openFork(link.id, link.piSessionId, stays, bound) && stays()) showStatus(FORK_CHANGED);
}
/** One fork opens at once; several are chosen in the palette. */
function goToFork(bound, entryId) {
  const forks = forksOf(entryId);
  if (forks.length === 1) void followLink(forks[0], bound);
  else if (bound) openPalette({ step: "forks", turns: bound, prompt: entryId });
}

/** Send the edit once, as a new session. Only the engine's own "accepted" counts; anything unclear is kept to check. */
async function sendEdit(id, edit) {
  const session = openRow();
  const shown = state.edit;
  if (session?.id !== id || editing(session) !== edit || edit.sending || edit.checking || edit.checkFailed || edit.attempt || state.pending.has(id) || state.stale
    || editStale(session, edit) || forkUnavailable() !== "" || editRefusal(editText(edit)) !== undefined) return;
  const { managedId, ...selection } = edit.binding;
  const { key } = shown;
  edit.attempt = { submissionId: crypto.randomUUID() };
  const stays = readerStays(edit);
  edit.sending = true;
  edit.error = undefined;
  flushDrafts();
  state.pending.add(id);
  detailToken += 1;
  announce("Creating a new session");
  render();
  const { kind, status, data } = await post(`/api/sessions/${managedId}/fork-from-message`, { ...selection, submissionId: edit.attempt.submissionId, text: editText(edit) }, { timeout: EDIT_TIMEOUT_MS });
  const named = typeof data?.forkId === "string" && data.forkId;
  const verified = named && typeof data.forkPiSessionId === "string" ? { forkId: data.forkId, forkPiSessionId: data.forkPiSessionId } : {};
  if (kind === "accepted" && named && data.status === "accepted") {
    const receipt = { kind: "accepted", text: ["Accepted", "New session", clock()].join(" · ") };
    state.receipts.set(id, receipt);
    state.receipts.set(data.forkId, receipt);
    announce(`Receipt: ${receipt.text}`);
    // Keep both locks through the read: a poll must not make the submitted text writable again.
    const opened = verified.forkId && stays() && await openFork(verified.forkId, verified.forkPiSessionId, stays);
    if (!opened && state.edit === shown) pauseEdit(false);
    if (state.edits.get(key) === edit) dropEdit(key);
  } else if (kind === "rejected" && status < 500 && data?.status === "refused" && typeof data.error === "string") {
    // Refused before anything was made: the same edit can be corrected and sent again.
    edit.attempt = undefined;
    edit.error = data.error;
    if (data.stale) edit.stale = true;
    announce(`Not sent. ${edit.error}`);
  } else {
    if (kind === "accepted" && named && ["saved-not-sent", "unconfirmed"].includes(data.status)) Object.assign(edit.attempt, { outcome: data.status, ...verified });
    announce(attemptWords(edit));
    if (state.edit === shown) pauseEdit(false);
  }
  state.pending.delete(id);
  edit.sending = false;
  flushDrafts();
  render();
  if (viewKey() === id) void loadDetail();
}

/** Send the edit once, in this session. A refusal is certain; anything else but "accepted" may have been sent. */
async function sendHere(id, edit) {
  const session = openRow();
  const shown = state.edit;
  if (session?.id !== id || editing(session) !== edit || edit.sending || edit.checking || edit.checkFailed || edit.attempt || state.pending.has(id) || state.stale
    || editStale(session, edit) || editRefusal(editText(edit)) !== undefined) return;
  const unavailable = hereUnavailable();
  if (unavailable !== "") { if (unavailable) showStatus(hereReason(unavailable, true)); return; }
  const { managedId, ...selection } = edit.binding;
  const { key } = shown;
  edit.attempt = { here: true };
  edit.sending = true;
  edit.error = undefined;
  flushDrafts();
  state.pending.add(id);
  detailToken += 1;
  announce("Sending your edit");
  render();
  const { kind, status, data } = await post(`/api/sessions/${managedId}/edit-here`, { ...selection, text: editText(edit) });
  state.pending.delete(id);
  edit.sending = false;
  if (kind === "accepted" && data?.status === "accepted") {
    const receipt = { kind: "accepted", text: ["Accepted", "Edit sent", clock()].join(" · ") };
    state.receipts.set(id, receipt);
    announce(`Receipt: ${receipt.text}`);
    const reading = state.edit === shown;
    if (state.edits.get(key) === edit) dropEdit(key);
    render();
    // The reply takes the edit's place under a keyboard; a phone's would cover the answer.
    if (reading && desk.matches && viewKey() === id && !settings.open) document.querySelector(".dock textarea")?.focus({ preventScroll: true });
  } else if (kind === "rejected" && status < 500 && data?.status === "refused" && typeof data.error === "string") {
    edit.attempt = undefined;
    if (data.stale) edit.stale = true;
    // The conversation can have moved and come back: the next read says whether this message is on it.
    else edit.rebind = true;
    // A passing reason is said once; the note under the text follows it live.
    if (HERE_ADVICE[data.error]) showStatus(`Not sent. ${hereReason(data.error, true)}`);
    else { edit.error = data.error; announce(`Not sent. ${edit.error}`); }
    render();
  } else {
    announce(HERE_LOST);
    if (state.edit === shown) pauseEdit(false);
    render();
  }
  flushDrafts();
  if (viewKey() === id) void loadDetail();
}
/** After a refused send in place: the same message, on the branch the conversation is on now, is still the one being edited. */
function rebindEdit() {
  const session = state.detail?.data?.session;
  const edit = session && state.edits.get(draftKey(session));
  if (!edit?.rebind || edit.sending) return;
  edit.rebind = undefined;
  if (state.chat?.branchId === undefined || editItem(edit)?.forkToken !== edit.binding.forkToken) return;
  edit.binding.branchId = state.chat.branchId;
  flushDrafts();
}

/** Look up this exact attempt; it never sends or creates. Returns whether its session was found. */
async function checkAttempt(edit) {
  if (edit.checking) return false;
  const { attempt, binding } = edit;
  edit.checking = true;
  edit.error = undefined;
  render(false);
  const { kind, data } = await post(`/api/sessions/${binding.managedId}/fork-check`, { piSessionId: binding.piSessionId, entryId: binding.entryId, submissionId: attempt.submissionId });
  edit.checking = false;
  if (state.edits.get(`${binding.managedId}:${binding.piSessionId}`) !== edit || edit.attempt !== attempt) return false;
  const found = kind === "accepted" && data?.status === "found" && typeof data.forkId === "string" && typeof data.forkPiSessionId === "string";
  if (found) Object.assign(attempt, { lookup: "found", forkId: data.forkId, forkPiSessionId: data.forkPiSessionId });
  else if (kind === "accepted" && ["pending", "not-confirmed"].includes(data?.status)) Object.assign(attempt, { lookup: data.status, forkId: undefined, forkPiSessionId: undefined });
  else edit.error = `Could not check${data?.error ? ` · ${data.error}` : ""}`;
  announce(edit.error ?? attemptWords(edit));
  flushDrafts();
  render(false);
  return found;
}
const attemptWords = ({ attempt: { here, outcome, lookup } }) => here ? HERE_LOST : [ATTEMPT_WORDS[outcome], !(outcome && lookup === "found") && ATTEMPT_WORDS[lookup]].filter(Boolean).join(" ") || EDIT_LOST;
/** Checked again first: the session may have been replaced or deleted since it was found. */
async function openAttempt(edit) {
  const stays = readerStays(edit);
  if (!await checkAttempt(edit) || !stays()) return;
  if (!await openFork(edit.attempt.forkId, edit.attempt.forkPiSessionId, stays) && stays()) { edit.error = "Could not open the new session"; render(false); }
}

/** The set-aside edits above the reply box: what each one is, and what can still be done with it. */
function editRows(session) {
  const key = draftKey(session);
  const own = editing(session) ? undefined : editOf(key);
  const unavailable = editUnavailable();
  const list = [...own ? [[key, own]] : [], ...oldEdits(session)].map(([at, edit]) => {
    const old = at !== key;
    const item = old ? undefined : editItem(edit);
    const name = item ? `Edit of “${excerpt(item.text)}” paused` : "Edit of an earlier message paused";
    const act = (label, run, disabled = false, cls = "") => ({ label, run, disabled, cls });
    const copy = editText(edit) ? [act("Copy edit", () => copyEdit(edit))] : [];
    const discard = act("Discard", () => discardEdit(at));
    if (old) return { at, text: "Edit from an earlier conversation", acts: [...copy, discard] };
    if (edit.sending) return { at, text: edit.attempt?.here ? "Sending your edit…" : "Creating a new session…", acts: [] };
    if (edit.attempt?.here) return { at, text: HERE_LOST, acts: [...copy, discard] };
    if (edit.attempt) return { at, text: [edit.error, attemptWords(edit)].filter(Boolean).join(". "), acts: [edit.attempt.forkPiSessionId ? act("Open fork", () => openAttempt(edit), edit.checking) : act("Check for my fork", () => checkAttempt(edit), edit.checking), ...copy, discard] };
    if (editStale(session, edit)) return { at, text: `${name} · ${EDIT_CHANGED}`, acts: [...copy, discard] };
    if (unavailable !== "") return { at, text: [name, unavailable].filter(Boolean).join(" · "), acts: [...copy, discard] };
    if (!item) return { at, text: name, acts: [state.chat.before ? act("Load earlier to resume", () => loadEarlier(), state.earlier) : act("Resume edit", () => {}, true), ...copy, discard] };
    return { at, text: name, acts: [act("Resume edit", () => { if (editItem(edit)) showEdit(session, at); }, false, "resume-edit"), discard] };
  });
  return ["edits", JSON.stringify(list.map(({ at, text, acts }) => [at, text, acts.map(({ label, disabled }) => [label, disabled])])), list.length > 0 && (() => h("div", { class: "edit-rows" },
    list.map(({ text, acts }) => h("div", { class: "edit-row" }, h("p", { class: "edit-row-text", title: text }, text),
      acts.length > 0 && h("div", { class: "edit-row-acts" }, acts.map(({ label, run, disabled, cls }) => h("button", { class: `btn ${cls}`, type: "button", disabled, onclick: run }, label)))))))];
}

/** The edit in the reply box's place: its source, the text, what each way of sending does, and their keys. Enter only writes a line. */
function editComposer(id, edit) {
  const { key } = state.edit;
  // Never the other way instead: the two do different things.
  const send = () => void (hereOffered() ? sendHere(id, edit) : sendEdit(id, edit));
  const box = h("textarea", { class: "field grow", rows: 1, autocomplete: "off", "data-edit": "1", "aria-label": "Edited message", value: editText(edit),
    oninput: () => { edit.text = box.value === edit.original ? undefined : box.value; edit.error = undefined; saveDrafts();
      // A box that grows with its text keeps the cut in view, but never pulls back a reader who scrolled away from it.
      const kept = cutShows();
      fitComposer(box);
      update();
      if (kept) revealEdit(false);
    },
    onkeydown: (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); pauseEdit(); return; }
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      event.preventDefault();
      if (event.repeat) return;
      if (edit.checking) showStatus("Checking the message · Try again in a moment");
      else send();
    } });
  const notes = h("div", { class: "edit-notes", role: "status" });
  const copy = h("button", { class: "btn", type: "button", onclick: () => copyEdit(edit) }, "Copy edit");
  const discard = h("button", { class: "btn", type: "button", onclick: () => discardEdit(key) }, "Discard");
  const fork = h("button", { class: "send", type: "button", onclick: () => void sendEdit(id, edit) }, "Send in new session");
  const here = h("button", { class: "send send-here", type: "button", title: `Send here (${MOD}Enter)`, onclick: () => void sendHere(id, edit) }, "Send here");
  /** Live facts only: the box keeps its node, text, caret and focus. */
  function update() {
    const session = openRow();
    if (!session) return;
    // While it is sent in place the conversation moves under it.
    const stale = !(edit.sending && edit.attempt?.here) && editStale(session, edit);
    const offered = hereOffered();
    const [hereBlocked, forkBlocked, unavailable] = [hereUnavailable(), forkUnavailable(), editUnavailable()];
    const refusal = editRefusal(editText(edit));
    const later = state.chat?.items.at(-1)?.id !== edit.binding.entryId;
    const busy = openInteraction()?.messageDelivery === "busy";
    const fault = stale ? EDIT_CHANGED : edit.checkFailed ? "Could not verify this message. Pause and resume to check again." : unavailable || refusal || edit.error;
    const note = edit.sending ? edit.attempt?.here ? "Sending your edit…" : "Creating a new session…" : stale ? undefined
      : offered ? hereBlocked ? [hereReason(hereBlocked, true), forkBlocked === "" && "Both can change the same files."].filter(Boolean).join(" ")
        : [later ? "Later messages move to the earlier version. Files stay as they are." : "Files stay as they are.", session.runningSubagents > 0 && "Running helpers will report here."].filter(Boolean).join(" ")
      : [later && "Later messages left out.", busy ? "Original still working. Both can change the same files." : "Both sessions can change the same files."].filter(Boolean).join(" ");
    const drawn = JSON.stringify([fault, note]);
    if (notes.hubKey !== drawn) {
      notes.hubKey = drawn;
      notes.replaceChildren(...[fault && h("p", { class: "edit-note fault" }, fault), note && h("p", { class: "edit-note" }, note)].filter(Boolean));
    }
    box.readOnly = Boolean(edit.sending);
    copy.hidden = discard.hidden = !stale && !unavailable && !edit.checkFailed;
    const blocked = Boolean(edit.sending || edit.checking || edit.checkFailed || stale || refusal !== undefined || state.stale || state.pending.has(id));
    here.hidden = !offered;
    here.disabled = blocked || hereBlocked !== "";
    fork.hidden = offered && forkBlocked !== "";
    fork.disabled = blocked || forkBlocked !== "";
    fork.title = offered ? "Send in new session" : `Send in new session (${MOD}Enter)`;
    here.classList.toggle("primary", offered);
    fork.classList.toggle("primary", !offered);
  }
  const el = h("div", { class: "compose edit-compose",
    // A dropped file must not replace the page, and an edit takes text only.
    ondragover: (event) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); },
    ondrop: (event) => { if (event.dataTransfer?.types.includes("Files")) { event.preventDefault(); showStatus("An edit takes text only"); } } },
  h("div", { class: "edit-head" },
    h("button", { class: "link-btn edit-source", type: "button", title: "Show the message", onclick: () => revealEdit(true) }, h("span", {}, `Replacing “${excerpt(edit.original)}”`)),
    h("button", { class: "btn", type: "button", onclick: () => pauseEdit() }, "Pause")),
  h("span", { class: "reply-field" }, box), notes, h("div", { class: "edit-acts" }, discard, copy, fork, here));
  el.hubEdit = update;
  return el;
}

// ---- the versions of an edited message ----

/** Why the version on this side cannot be shown now: "" when it can. */
function versionReason(item, side) {
  if (state.edit) return "Finish your edit first";
  if (!item.versions[side]) return "This version ends in an unanswered message. Open it with /tree in Pi.";
  if (state.pending.has(viewKey()) || state.stale) return "Try again in a moment";
  return hereReason(hereUnavailable() ?? "Not available in this session");
}
/** `‹ 2/2 ›` under a message sent in more than one version. A key keeps its node while it is off, so a press on it says why. */
function versionSwitch(item) {
  const { index, count } = item.versions;
  const key = (side, label, face, end) => h("button", { class: "icon-btn", type: "button", "aria-label": `${label} version`, disabled: end, "data-side": side,
    onpointerdown: (event) => event.preventDefault(),
    onclick: () => { const reason = versionReason(item, side); if (reason) showStatus(reason); else void showVersion(item, side); } }, icon(face));
  const el = h("div", { class: "versions", role: "group", "aria-label": "Versions of this message" }, key("previous", "Previous", "back", index === 1),
    h("span", { class: "count", "aria-label": `Version ${index} of ${count}` }, `${index}/${count}`), key("next", "Next", "right", index === count));
  el.hubItem = item;
  return el;
}
function syncVersions(body) {
  for (const el of body.querySelectorAll(".versions")) for (const button of el.querySelectorAll("button:not(:disabled)")) {
    const reason = versionReason(el.hubItem, button.dataset.side);
    if (reason) button.setAttribute("aria-disabled", "true"); else button.removeAttribute("aria-disabled");
    button.title = reason;
  }
}
/** Pages read to find a version's message: a long answer after it can put it far up. */
const VERSION_PAGES = 10;
/** Move the session to the version beside this one, and show it where this one is. */
async function showVersion(item, side) {
  const bound = turnsBinding();
  const session = openRow();
  if (!bound || !session || !sourceCurrent(bound)) { showStatus("Conversation changed · Try again"); return; }
  const { chat } = bound;
  const { id } = session;
  const target = item.versions[side];
  const top = turnEl(item.id).getBoundingClientRect().top;
  const pressed = turnEl(item.id).contains(document.activeElement);
  // Set before the request: a poll can read the other version before its answer comes.
  chat.switching = true;
  state.pending.add(id);
  detailToken += 1;
  render(false);
  const { kind, data, status } = await post(`/api/sessions/${id}/show-version`, { piSessionId: bound.piSessionId, instanceId: bound.instanceId, branchId: bound.branchId, entryId: target });
  state.pending.delete(id);
  const here = () => state.chat === chat && viewKey() === id;
  if (!here()) { chat.switching = false; render(false); return; }
  if (kind === "rejected" && status < 500 && data?.status === "refused") showStatus(hereReason(data.error));
  else if (kind !== "accepted" || data?.status !== "accepted") showStatus("Pi did not confirm the switch · Check the version shown");
  await loadDetail();
  chat.switching = false;
  const shown = () => chat.items.find((entry) => entry.id === target);
  for (let page = 0; here() && chat.branchId !== bound.branchId && !shown() && chat.before && page < VERSION_PAGES; page += 1) {
    const { before } = chat;
    await loadEarlier();
    // A failed page says so itself, with Retry.
    if (chat.before === before) break;
  }
  if (!here()) return;
  if (chat.branchId === bound.branchId || !shown()) { render(false); return; }
  Object.assign(chat, { pick: target, following: false, newMessages: false, hold: { id: target, y: window.scrollY, quiet: true } });
  render(false);
  keepLine(turnEl(target), top);
  if (pressed) turnEl(target).querySelector(`.versions [data-side="${side}"]:not(:disabled), .versions button:not(:disabled)`)?.focus({ preventScroll: true });
  announce(`Version ${shown().versions?.index} of ${shown().versions?.count}`);
}

// ---- model and thinking effort ----

/** Models shown at rest: the current one and the four used most, else the next four the bridge lists; the filter and All models… reach the rest. */
const MODEL_SHORT = 5;
/** The effort strip's faces; each key's name stays Pi's word. */
const LEVEL_FACES = { minimal: "min", medium: "med" };
// A browser without the popover attribute gets the same panels as bottom sheets.
const POPOVER = typeof HTMLElement.prototype.showPopover === "function";
/** A panel's host: a popover from 760 where the browser has one, else the bottom sheet. */
const panelHost = () => POPOVER && pad.matches ? "pop" : "sheet";
/** A popover panel outside the page, so a rebuilt dock never removes it; none without popover support. */
function popPanel(className, label, onClose) {
  const el = h("div", { class: `model-pop ${className}`, "aria-label": label, hidden: !POPOVER });
  if (!POPOVER) return el;
  el.setAttribute("popover", "auto");
  el.addEventListener("toggle", (event) => { if (event.newState === "closed") onClose(); });
  document.body.append(el);
  return el;
}
// ---- waiting messages Hub still holds: change them until Pi takes them ----

/** One request for the text or the reason it is gone. `{}`: no answer. */
async function heldText({ session, id }) {
  try {
    const query = new URLSearchParams({ piSessionId: session.piSessionId ?? "", instanceId: session.instanceId ?? "", message: id });
    const response = await fetch(`${apiOf(session)}/queued?${query}`, { signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) });
    const data = await response.json().catch(() => ({}));
    return response.ok ? { text: data.text } : response.status === 409 ? { gone: data.error } : {};
  } catch { return {}; }
}
async function dropDeleted(session, reply) {
  if ((await heldText({ session, id: reply.message })).gone !== "This message was deleted") return;
  state.sent = state.sent.filter((entry) => entry.localId !== reply.localId);
  render(false);
}
const changeWaiting = (session, id, change) => ({ ...target(session), message: id, ...change });

/** This conversation's open edits: by id while their message waits, and those whose message is gone. */
function waitEditsOf(session, waiting) {
  const mine = [...state.waitEdits.values()].filter((edit) => edit.key === draftKey(session));
  const waits = (edit) => !waiting || waiting.some((message) => message.id === edit.id);
  for (const edit of mine) if (!waits(edit) && !edit.gone && !edit.asked) void askGone(edit);
  // Until a read lists it (a failed one lists nothing), an edit stands alone.
  const listed = (edit) => waiting?.some((message) => message.id === edit.id);
  return { edits: new Map(mine.filter(listed).map((edit) => [edit.id, edit])), gone: mine.filter((edit) => !listed(edit)) };
}
async function askGone(edit) {
  edit.asked = true;
  const { gone } = await heldText(edit);
  edit.asked = false;
  if (!gone || edit.saving) return;
  edit.gone = gone;
  announce(gone);
  render(false);
}

async function editWaiting(session, message) {
  if (state.waitEdits.has(message.id)) return;
  const edit = { id: message.id, key: draftKey(session), session: bindingOf(session), images: message.images };
  const { text, gone } = await heldText(edit);
  if (text === undefined) { showStatus(gone ?? "Could not open the message \u00b7 Try again"); return; }
  if (state.waitEdits.has(message.id)) return;
  edit.text = edit.original = text;
  state.waitEdits.set(edit.id, edit);
  render(false);
  const box = document.querySelector(`[data-wait="${edit.id}"] textarea`);
  if (!box) return;
  fitComposer(box);
  box.focus();
  box.setSelectionRange(text.length, text.length);
}
function closeWaitEdit(edit) { state.waitEdits.delete(edit.id); render(false); }

async function saveWaiting(edit) {
  if (edit.saving || edit.gone) return;
  if (!edit.text.trim()) { edit.error = "A message needs words \u00b7 Delete removes it"; render(false); return; }
  if (edit.text === edit.original) { closeWaitEdit(edit); return; }
  const { session, id } = edit;
  const skills = state.detail?.id === viewOf(session) ? state.detail.data?.interaction?.skills : undefined;
  const text = edit.images ? edit.text : toSkillCommand(edit.text, skills ?? []);
  edit.saving = true;
  edit.error = undefined;
  const result = await write(session, "queued", changeWaiting(session, id, { change: "edit", text }), "Message changed", {
    onAccepted: () => {
      // Pi records a skill expanded, so no copy of this page would ever match it: it shows as any other waiting message.
      state.sent = text.startsWith("/skill:") ? state.sent.filter((entry) => entry.message !== id) : state.sent.map((entry) => entry.message === id ? { ...entry, text } : entry);
      state.waitEdits.delete(id);
    },
    onRejected: (data) => { edit[data.gone ? "gone" : "error"] = data.error ?? "Not saved"; } });
  edit.saving = false;
  // Saving the same words again changes nothing, so a lost answer needs no check in Pi.
  if (result === undefined) edit.error = "Not connected \u00b7 Your text stays here";
  else if (result === "unknown") {
    edit.error = "Not confirmed \u00b7 Save again";
    // It may have been saved: going back to the first words is a change too.
    edit.original = undefined;
  }
  render(false);
}

/** The text in place of its message. The node stays through every read, with its caret; only its notes and keys follow. */
function waitEditor(edit) {
  const box = h("textarea", { class: "field grow", rows: 1, autocomplete: "off", "aria-label": "Waiting message", value: edit.text,
    oninput: () => { edit.text = box.value; edit.error = undefined; fitComposer(box); update(); },
    onkeydown: (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeWaitEdit(edit); return; }
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      event.preventDefault();
      if (!event.repeat) void saveWaiting(edit);
    } });
  const note = h("div", { class: "wait-note", role: "status" });
  const cancel = h("button", { class: "btn", type: "button", onclick: () => closeWaitEdit(edit) }, "Cancel");
  const save = h("button", { class: "btn primary", type: "button", title: `Save (${MOD}Enter)`, onclick: () => void saveWaiting(edit) }, "Save");
  const put = h("button", { class: "btn primary", type: "button", onclick: () => { state.waitEdits.delete(edit.id); render(false); putInReply(edit.session, edit.text); } }, "Put in reply box");
  const el = h("div", { class: "wait-edit", "data-wait": edit.id }, box, note, h("div", { class: "wait-keys" }, cancel, save, put));
  function update() {
    const words = edit.gone ?? edit.error ?? (edit.saving ? "Saving\u2026" : edit.images ? `${plural(edit.images, "image")} ${edit.images === 1 ? "stays" : "stay"} with it` : "");
    if (note.textContent !== words) note.textContent = words;
    note.classList.toggle("fault", Boolean(edit.gone ?? edit.error));
    const label = edit.gone ? "Discard" : "Cancel";
    if (cancel.textContent !== label) cancel.textContent = label;
    save.hidden = Boolean(edit.gone);
    save.disabled = Boolean(edit.saving);
    // Words typed now would go with the field when the answer comes.
    box.readOnly = Boolean(edit.saving);
    put.hidden = !edit.gone;
  }
  el.hubUpdate = update;
  update();
  return el;
}
const updateWaitEditors = (root) => { for (const el of root.querySelectorAll(".wait-edit")) el.hubUpdate(); };

const WAIT_SHEET = "Waiting message";
const waitPop = popPanel("wait-panel", WAIT_SHEET, () => { if (state.waitMenu?.host === "pop") closeWaitMenu(); });
const waitKey = (session, message) => h("button", { class: "wait-key", type: "button", "aria-haspopup": "dialog", "aria-label": `Change waiting message: ${message.text}`, title: "Change this message", "data-focus": `wait:${message.id}`,
  // A press that first blurred the reply box would move the page under the finger, and miss.
  onpointerdown: (event) => event.preventDefault(),
  onclick: (event) => openWaitMenu(session, message, event.currentTarget) }, icon("more"));

function openWaitMenu(session, message, key) {
  if (!route()) holdPane(session);
  const entry = { host: panelHost(), id: message.id };
  state.waitMenu = entry;
  const other = message.delivery === "steer" ? "followUp" : "steer";
  const item = (label, run) => h("button", { class: "model-option", type: "button", onclick: () => { closeWaitMenu(false); run(); } }, label);
  const items = [
    item("Edit", () => void editWaiting(session, message)),
    item(other === "followUp" ? "Send when it finishes" : "Send after this step", () => void write(session, "queued", changeWaiting(session, message.id, { change: "move", delivery: other }), `Goes in ${QUEUED_WHEN[other]}`, {
      onAccepted: () => { state.sent = state.sent.map((entry) => entry.message === message.id ? { ...entry, delivery: other } : entry); } })),
    item("Delete", () => void write(session, "queued", changeWaiting(session, message.id, { change: "delete" }), undefined, { onAccepted: ({ text }) => {
      state.sent = state.sent.filter((entry) => entry.message !== message.id);
      state.waitEdits.delete(message.id);
      return offerUndo(session.id, { token: `wait:${message.id}`, label: "Message deleted", undone: "Message waits again", text, session: { ...bindingOf(session), title: session.title },
        send: () => post(`${apiOf(session)}/queued`, changeWaiting(session, message.id, { change: "restore" })) });
    } })),
  ];
  if (entry.host === "pop") {
    const at = key.getBoundingClientRect();
    waitPop.replaceChildren(...items);
    // The browser gives the focus back to what had it when the menu opened.
    key.focus({ preventScroll: true });
    waitPop.showPopover();
    waitPop.style.left = `${Math.max(8, Math.min(at.right, innerWidth - 8) - waitPop.offsetWidth)}px`;
    waitPop.style.top = `${at.bottom + waitPop.offsetHeight + 8 > innerHeight ? Math.max(8, at.top - waitPop.offsetHeight) : at.bottom}px`;
    items[0].focus({ preventScroll: true });
  } else entry.open = openSheet(WAIT_SHEET, () => h("div", { class: "sheet wait-panel" }, h("h2", {}, WAIT_SHEET), h("p", { class: "muted" }, message.text), h("div", {}, items)));
}
/** Focus goes back to the key, unless a chosen action takes it. */
function closeWaitMenu(back = true) {
  const entry = state.waitMenu;
  if (!entry) return;
  state.waitMenu = undefined;
  const inside = !document.activeElement || document.activeElement === document.body || waitPop.contains(document.activeElement);
  if (entry.host === "pop" && waitPop.matches(":popover-open")) waitPop.hidePopover();
  if (entry.host === "sheet" && entry.open?.()) leaveSheet();
  if (back && inside) focusKey(`wait:${entry.id}`);
}

const MODEL_SHEET = "Model and effort";
// A popover from 760, a bottom sheet on a phone.
const modelPop = popPanel("model-panel", MODEL_SHEET, () => { if (state.models?.host === "pop") closeModels(); });

modelPop.addEventListener("keydown", (event) => modelKeys(event));

function modelPart(session, card, writable) {
  const tag = card?.modelTag;
  const enabled = writable && session.canInteract;
  return ["model", JSON.stringify([session.id, session.piSessionId, session.instanceId, tag, card?.thinking, vendorOf(card), enabled]), tag && (() => {
    const text = [modelMark(card, false), h("span", { class: "ro-tag" }, tag), card.thinking && h("span", { class: "ro-effort" }, ` ${card.thinking}`)];
    return enabled
      ? h("button", { class: "ro-model mono", type: "button", "data-fact": "model", "aria-haspopup": "dialog", "aria-label": `Model ${tag}${card.thinking ? `, thinking ${card.thinking}` : ""}`, onclick: () => openModels(session) }, text)
      : h("span", { class: "ro-model mono", "data-fact": "model" }, text);
  })];
}

/** Open the panel for the displayed conversation and read its model list; nothing is cached. */
async function openModels(session) {
  if (!route()) holdPane(session);
  const entry = { ...bindingOf(session), host: panelHost(), filter: "", all: false };
  state.models = entry;
  if (entry.host === "pop") {
    placeModelPop();
    if (!modelPop.matches(":popover-open")) modelPop.showPopover();
  } else {
    // Its grabber drags it down, as Esc and a tap outside close it.
    entry.open = openSheet(MODEL_SHEET, () => h("div", { class: "sheet model-panel", onkeydown: modelKeys }));
  }
  renderModels();
  try {
    const data = await getJson(`${apiOf(session)}/models?piSessionId=${encodeURIComponent(session.piSessionId ?? "")}&instanceId=${encodeURIComponent(session.instanceId ?? "")}`);
    if (state.models !== entry) return;
    entry.data = data;
    const current = data.models.find((model) => model.provider === data.current?.provider && model.id === data.current?.id) ?? data.models[0];
    entry.choice = current && { provider: current.provider, id: current.id };
    entry.current = entry.choice;
    entry.thinking = current && nearestLevel(current.levels, data.thinking ?? current.levels[0]);
    entry.currentThinking = entry.thinking;
  } catch (error) {
    if (state.models !== entry) return;
    entry.error = error.status === 409 ? "Session changed; reload the page" : error.message;
  }
  renderModels();
}

/** Right-aligned under the live model key, so a resize or rotation keeps the popover beside it. */
function placeModelPop() {
  const anchor = document.querySelector(".readout .ro-model")?.getBoundingClientRect();
  if (anchor) { modelPop.style.right = `${Math.max(8, innerWidth - anchor.right)}px`; modelPop.style.top = `${anchor.bottom + 4}px`; }
}

/** Also the popover's own dismissal (Esc, a tap outside): it runs after the popover has closed. */
function closeModels() {
  const entry = state.models;
  if (!entry) return;
  state.models = undefined;
  // Focus goes back to the key that opened the panel, unless the reader moved it elsewhere (an outside tap keeps its target).
  const back = !document.activeElement || document.activeElement === document.body || modelPop.contains(document.activeElement) || settings.contains(document.activeElement);
  if (entry?.host === "pop" && modelPop.matches(":popover-open")) modelPop.hidePopover();
  if (entry?.host === "sheet" && entry.open?.()) leaveSheet();
  if (back) document.querySelector(".readout .ro-model")?.focus({ preventScroll: true });
}

/** Pi's levels, lowest first; a level the chosen model lacks moves to the nearest one it has, as Pi would. */
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
function nearestLevel(levels, wanted) {
  if (levels.includes(wanted)) return wanted;
  return LEVELS.slice(Math.max(0, LEVELS.indexOf(wanted))).find((level) => levels.includes(level)) ?? levels.at(-1);
}

const sameModel = (a, b) => Boolean(a && b) && a.provider === b.provider && a.id === b.id;

/** At rest, with nothing typed and All models… not pressed, the panel shows its short list. */
const modelsAtRest = (entry) => !entry.all && !entry.filter.trim();
/** Whether that short list is in order of use: the server ranks only models used in the last 30 days. */
const modelsByUse = (entry) => modelsAtRest(entry) && Boolean(entry.data?.models.some((model) => model.rank !== undefined));

/** The rows the panel shows: at rest the current model and four more; otherwise every model the filter keeps. */
function shownModels(entry) {
  const models = entry.data?.models ?? [];
  const query = entry.filter.trim().toLowerCase();
  const byUse = modelsByUse(entry);
  const others = models.filter((model) => !sameModel(model, entry.current));
  if (byUse) others.sort((a, b) => (a.rank ?? models.length) - (b.rank ?? models.length));
  const list = modelsAtRest(entry)
    ? [...models.filter((model) => sameModel(model, entry.current)), ...others].slice(0, MODEL_SHORT)
    : models.filter((model) => !query || `${model.id} ${model.provider} ${model.name ?? ""}`.toLowerCase().includes(query));
  // Provider headings would break an order of use: those rows name their provider themselves.
  if (byUse) return list;
  // Rows of one provider stay together under its heading, in the order they came.
  const providers = [...new Set(list.map((model) => model.provider))];
  return providers.flatMap((provider) => list.filter((model) => model.provider === provider));
}

/** The chosen model, the effort it will get, and whether either differs from what the session uses now. */
function modelChoice(entry) {
  const chosen = entry.data?.models.find((model) => sameModel(model, entry.choice));
  const level = chosen && nearestLevel(chosen.levels, entry.thinking ?? chosen.levels[0]);
  return { chosen, level, changed: Boolean(chosen) && (!sameModel(chosen, entry.current) || level !== entry.currentThinking) };
}

function chooseModel(entry, model) {
  entry.choice = { provider: model.provider, id: model.id };
  entry.thinking = nearestLevel(model.levels, entry.thinking ?? model.levels[0]);
  renderModels();
}

async function applyModel(entry) {
  const { chosen, level, changed } = modelChoice(entry);
  if (!changed || state.pending.has(entry.id) || state.stale || !shownModels(entry).some((model) => sameModel(model, chosen))) return;
  entry.sent = true;
  // One write; the readout changes from the next heartbeat, never here. The receipt names the full model id.
  const sent = await write(bindingOf(entry), "model", { ...target(entry), provider: chosen.provider, model: chosen.id, thinking: level }, [chosen.id, level].filter(Boolean).join(" · "));
  if (sent === "accepted" && state.models === entry) closeModels();
  else renderModels();
}

/** The panel's keys: ↑/↓ a model, ←/→ the effort, Enter applies, a letter searches. Esc and a tap outside belong to the host. */
function modelKeys(event) {
  const entry = state.models;
  // 229: Safari's key for an input method's text.
  if (!entry?.data || event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey) return;
  const { chosen } = modelChoice(entry);
  const text = event.target instanceof HTMLInputElement;
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    const list = shownModels(entry);
    if (!list.length) return;
    event.preventDefault();
    const at = list.findIndex((model) => sameModel(model, entry.choice));
    const next = list[Math.max(0, Math.min(list.length - 1, at < 0 ? 0 : at + (event.key === "ArrowUp" ? -1 : 1)))];
    entry.keyed = true;
    chooseModel(entry, next);
  } else if (chosen && !(text && event.target.value) && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    const at = chosen.levels.indexOf(modelChoice(entry).level);
    entry.thinking = chosen.levels[Math.max(0, Math.min(chosen.levels.length - 1, at + (event.key === "ArrowLeft" ? -1 : 1)))];
    renderModels();
  } else if (event.key === "Enter" && !event.repeat && !event.target.closest?.(".model-all, .model-apply")) {
    event.preventDefault();
    void applyModel(entry);
  } else if (!text && (event.key === "Backspace" || event.key.length === 1 && event.key !== " ")) {
    // The key lands in the field that has the focus when it types: a hardware keyboard searches from any row.
    event.currentTarget.querySelector(".model-filter")?.focus();
  } else return;
  // The page's own keys never act inside the panel.
  event.stopPropagation();
}

function renderModels() {
  const entry = state.models;
  if (!entry) return;
  // The panel belongs to the conversation it was opened for.
  const pane = paneRequest();
  const detail = pane ? state.paneDetail : state.detail;
  const live = pane ?? (previewRoute() ? openRow() : detail?.data?.session);
  if ((viewKey() ?? pane?.id) !== viewOf(entry) || !live?.canInteract || live.piSessionId !== entry.piSessionId || live.instanceId !== entry.instanceId) { closeModels(); return; }
  if (entry.host === "sheet" && !entry.open?.()) { state.models = undefined; return; }
  // Across the tablet step the panel's host changes: close rather than leave a popover on a phone or a sheet on a tablet.
  if (entry.host !== panelHost()) { closeModels(); return; }
  if (entry.host === "pop") placeModelPop();
  const root = entry.host === "pop" ? modelPop : settings.lastChild;
  const busy = detail?.data?.interaction?.messageDelivery === "busy";
  const data = entry.data;
  const { chosen, level, changed } = modelChoice(entry);
  const grouped = shownModels(entry);
  const byUse = modelsByUse(entry);
  // The provider shows only where the rows span more than one: a heading, or in order of use on each row.
  const providers = new Set(grouped.map((model) => model.provider));
  const blocked = state.pending.has(entry.id) || state.stale;
  sync(root, [
    ["status", JSON.stringify([Boolean(data), entry.error]), !data && (() => h("p", { class: entry.error ? "receipt rejected" : "notice" }, entry.error ? `Unavailable · ${entry.error}` : "Loading models…"))],
    // One field for as long as the panel is open, so its caret and an input method's text stay.
    ["filter", "", data && (() => h("input", { class: "field model-filter", type: "search", autocomplete: "off", placeholder: "Filter models", "aria-label": "Filter models",
      oninput: (event) => { entry.filter = event.target.value; if (!entry.filter.trim()) entry.all = false; renderModels(); } }))],
    // Keyed on the rows only: a choice marks a row in place, so focus and a press stay on it.
    ["models", JSON.stringify([byUse, grouped.map((model) => [model.provider, model.id])]), data && (() => h("div", { class: "model-list", role: "radiogroup", "aria-label": "Model" },
      grouped.map((model, index) => [
        !byUse && providers.size > 1 && model.provider !== grouped[index - 1]?.provider && h("p", { class: "label model-prov", role: "presentation" }, model.provider),
        h("button", { class: "model-option mono", type: "button", role: "radio", title: model.name, "data-model": `${model.provider}/${model.id}`, onclick: () => chooseModel(entry, model) },
          h("span", { class: "model-dot", "aria-hidden": "true" }), h("span", { class: "model-id" }, model.id),
          byUse && providers.size > 1 && h("span", { class: "model-now model-by" }, model.provider),
          sameModel(model, entry.current) && h("span", { class: "model-now" }, "current")),
      ])))],
    ["all", "", data && modelsAtRest(entry) && data.models.length > MODEL_SHORT && (() => h("button", { class: "model-option model-all", type: "button",
      onclick: () => { entry.all = true; renderModels(); focusModels(root); } }, h("span", { class: "model-dot", "aria-hidden": "true" }), "All models…"))],
    ["more", "", !modelsAtRest(entry) && data?.more && (() => h("p", { class: "notice model-more" }, `${data.more} more not listed. Use /model in Pi to reach them.`))],
    ["effort", JSON.stringify(chosen?.levels ?? null), chosen && (() => h("div", { class: "levels", role: "group", "aria-label": "Thinking" }, chosen.levels.map((name) =>
      h("button", { class: "level", type: "button", "data-level": name, "aria-label": name, title: name, onclick: () => { entry.thinking = name; renderModels(); } }, LEVEL_FACES[name] ?? name))))],
    ["receipt", JSON.stringify(entry.sent ? state.receipts.get(entry.id) ?? null : null), entry.sent && state.receipts.has(entry.id) && (() => receiptLine(entry.id))],
    ["foot", String(busy), data && (() => h("div", { class: "model-foot" },
      h("span", { class: "model-note" }, busy ? "For the rest of this run" : "From the next turn"),
      h("button", { class: "btn primary model-apply", type: "button", onclick: () => applyModel(entry) }, "Apply")))],
  ]);
  // Marks set in place, so a press on a row or a level is never replaced under it.
  const rows = [...root.querySelectorAll(".model-option[data-model]")];
  const anyOn = rows.some((row) => row.dataset.model === `${chosen?.provider}/${chosen?.id}`);
  for (const [index, row] of rows.entries()) {
    const on = row.dataset.model === `${chosen?.provider}/${chosen?.id}`;
    row.setAttribute("aria-checked", String(on));
    // With the choice filtered out, the first row keeps the list reachable by Tab.
    row.tabIndex = on || (!anyOn && index === 0) ? 0 : -1;
    if (on && entry.keyed) { row.focus(); row.scrollIntoView({ block: "nearest" }); }
  }
  entry.keyed = false;
  for (const key of root.querySelectorAll(".level")) key.setAttribute("aria-pressed", String(key.dataset.level === level));
  const apply = root.querySelector(".model-apply");
  // A choice the filter hides cannot be applied: Apply acts only on what the reader sees.
  const visible = grouped.some((model) => sameModel(model, chosen));
  if (apply) apply.disabled = !changed || blocked || !visible;
  // Once the list arrives, so the keys work at once.
  if (!entry.focused && data) {
    entry.focused = true;
    focusModels(root);
  }
}

/** With a mouse the search takes the focus; on touch the chosen row does, so no keyboard opens by itself. */
function focusModels(root) {
  root.querySelector(desk.matches ? ".model-filter" : '.model-option[aria-checked="true"]')?.focus();
}

// ---- subagents ----

/** The folds open on a helper's page, by its address: page memory. */
const helperFolds = (id) => cardMemo(id).folds ??= new Set();
/** Opens or closes a fold of the helper's page. An opened conversation starts under its key, with Latest offered. */
function toggleHelperFold(name) {
  const id = viewKey();
  const folds = helperFolds(id);
  if (!folds.delete(name)) {
    folds.add(name);
    if (name === "conversation" && state.chat?.id === id) Object.assign(state.chat, { opening: false, following: false, newMessages: false, hold: { released: true } });
  }
  render(false);
}

/** A subagent's own question, without the parts that act on a session: Mark read, Later and its fleet request. */
function helperRequest(session, interaction, card, blocked) {
  const own = { ...session, attention: undefined, snooze: undefined };
  const { parts } = interaction.pending.length ? requestBlock(own, interaction, card, { blocked, preview: true }) : { parts: [["unavailable", interaction.answerUnavailable, () => h("p", { class: "notice" }, `${interaction.answerUnavailable}.`)]] };
  return { tone: "request", parts };
}

/**
 * What the reader wrote for a subagent and no field here holds any more: its end, a replaced conversation, a question that
 * closed or its leaving the list turns drafts, answers and changed waiting messages into text to copy. `session` and its
 * `pending` questions are those the page still has fields for. Nothing sends this text, and a lost answer can leave a
 * message here that did arrive, so its words never say it was not sent.
 */
function unsentTexts(id, session, pending = []) {
  const shown = session ? [draftKey(session)] : [];
  const lost = (key) => key.startsWith(`${id}:`) && !shown.includes(key);
  return [
    ...keptKeys(state.drafts, DRAFT_STORE).filter((key) => lost(key)).map((key) => ["Your message", draftOf(key)]),
    ...answerTexts(closedForms(id, session, pending)),
    ...[...state.waitEdits.values()].filter((edit) => lost(edit.key) && edit.text !== edit.original).map((edit) => ["Your changed message", edit.text]),
  ].filter(([, text]) => text?.trim());
}
/** The keys held in this page or, after a reload, only in the tab's storage. */
const keptKeys = (held, prefix) => [...new Set([...held.keys(), ...(tabStore((store) => Object.keys(store)) ?? []).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))])];
/** The answer forms of `id` whose question is not among `pending`. */
function closedForms(id, session, pending) {
  const open = session ? pending.map((request) => formKey(session, request)) : [];
  return keptKeys(state.forms, FORM_STORE).filter((key) => key.startsWith(`${id}:`) && !open.includes(key));
}
const answerTexts = (keys) => keys.flatMap((key) => (state.forms.get(key) ?? tabStore((store) => JSON.parse(store.getItem(FORM_STORE + key) ?? "null")) ?? [])
  .flatMap((entry) => [["Your answer", entry.text], ["Your note", entry.notes]])).filter(([, text]) => text?.trim());
const unsentPart = (texts, clear) => ["unsent", JSON.stringify(texts), texts.length ? () => h("section", { class: "unsent", "aria-label": "Your text" }, texts.map(([name, text]) => h("div", {},
  h("p", { class: "said-meta" }, `${name} stays here`, " ", copyKey(name.toLowerCase(), text)), h("p", { class: "pre" }, text))),
  clear && h("button", { class: "btn", type: "button", onclick: clear }, "Clear")) : undefined];
/**
 * A main session's answers to questions that closed. It stays open for days and has no Remove, so Clear drops them.
 * Not while a write is on its way, which can be what closed the question, nor while a running session's questions are unread.
 */
function closedAnswerPart(session, interaction, loading) {
  const unread = loading || !interaction && (!resumable(session) || reloading(session));
  const keys = unread || state.pending.has(session.id) ? [] : closedForms(session.id, session, interaction?.pending ?? []);
  return unsentPart(answerTexts(keys), () => { for (const key of keys) dropForm(key); render(); });
}

/** How a helper's run ended, or for how long it works: `Finished 14:02, took 5m`. */
function helperTime({ run, ended }) {
  const took = run?.until !== undefined && runTime(run.since, run.until);
  if (ended) return [`${END_WORDS[ended.how]} ${timeLabel(ended.at)}${took ? `, took ${took}` : ""}`];
  if (!run) return undefined;
  return [`Started ${timeLabel(run.since)}, `, ...(took ? [`took ${took}`] : ["running for ", h("span", { class: "activity-time", "data-since": String(run.since) }, runTime(run.since))])];
}

/** The words of a helper whose bridge sends none, from its transcript: the message being written, else its latest one. */
const wordsRead = ({ writes, words } = {}) => writes ? { lastMessage: writes.text, lastMessageAt: writes.at, writing: true } : words && { lastMessage: words.text, lastMessageAt: words.at };
/** A long message its state cut, whole from the transcript this page already holds. */
function wholeWords(words, chat) {
  const found = isCut(words.lastMessage) && chat && findWhole({ text: words.lastMessage, at: words.lastMessageAt, writing: words.writing }, chat.items, chat.writes);
  return found ? { ...words, lastMessage: found.text, partial: found.partial } : words;
}

/**
 * A helper's page above its transcript, in the preview's format. While it works: what it was asked and by whom, its latest
 * words, what it does and how far it is. Once its run is over: how it ended when it failed or was stopped, then its answer
 * in full. The rest folds.
 */
function syncHelper(root, session, data, chat, asks) {
  const { card, result, unavailable, interaction } = data;
  const { helper } = card;
  const id = viewKey();
  const memo = cardMemo(id);
  const folds = helperFolds(id);
  const live = isLive(session);
  const active = live || Boolean(session.wait);
  const ended = helper.ended?.how;
  const broken = ended === "failed" || ended === "stopped" || session.status === "error";
  // Saved, else what ended the conversation this page holds.
  const answer = live ? undefined : result?.text !== undefined ? result : chat?.answer && { text: chat.answer.text, at: chat.answer.at, said: true };
  // Its bridge's words, with their time and count; an older one leaves the transcript's.
  const said = answer ? undefined : interaction?.lastMessage ? wholeWords(interaction, chat) : live ? wordsRead(chat) : undefined;
  if (memo.earlier && !sameTurn(memo.earlier, said?.turn)) memo.earlier = undefined;
  // With its conversation open they stand there, where they will be recorded.
  const waiting = waitingField(session, interaction?.queued, memo, []);
  const running = card.running;
  const now = !live || running || asks ? undefined : session.work?.compacting || session.compacting ? "Compacting\u2026" : chat?.writes || interaction?.writing ? "Writing\u2026" : interaction?.thinking ? "Thinking\u2026" : chat ? "Waiting for the model" : undefined;
  const progress = progressFacts(session, card, active, active);
  const nowLines = active ? nowParts(session, { call: running, callText: running?.detail, now, step: progress.step ? undefined : card.step && stepWords(card.step) }, memo) : [];
  const used = [helper.spend?.cost !== undefined && dollars(helper.spend.cost), helper.spend?.tokens !== undefined && `${tokenCount(helper.spend.tokens)} tokens`].filter(Boolean).join(", ");
  const place = whereField(session, card);
  const details = [
    helper.agent && cardField("Agent", helper.agent),
    helper.run && cardField("Time", h("span", {}, helperTime(helper))),
    used && cardField("Used", used),
    session.contextUse && cardField("Context", contextText(session.contextUse)),
    ...progress.rest,
    place.node,
    active && progress.list ? undefined : listField(card.list),
    card.subagents.length > 0 && helpersField(card),
    data.details && cardField("Status", detailsLine(data.details)),
  ].filter(Boolean);
  // Its task came with its launch, from the agent that started it; without that name the row only says what it is.
  const starter = helper.startedBy ?? "Task";
  const facts = [
    ["asked", starter, live && helper.task && (() => askedField(starter, helper.startedAt, memo))],
    ["agent", true, said && (() => cardField("Agent", h("div", { class: "agent-said" })))],
    ["now", true, nowLines.length > 0 && (() => cardField("Now"))],
    ...(active ? progress.parts : []),
    ...(folds.has("conversation") ? [] : [waiting.part]),
  ].filter(([, , build]) => build);
  const keys = [
    ["task", "Task", !live && helper.task],
    ["conversation", "Conversation", chat?.items.length > 0],
    ["commands", "Commands", card.log.length > 0],
    ["details", "Details", details.length > 0],
  ].filter(([, , shown]) => shown);
  const opened = (name) => folds.has(name) && keys.some((key) => key[0] === name);
  sync(root, [
    ["ended", JSON.stringify([broken, helper.ended, helper.run, card.error]), broken && (() => h("div", { class: "helper-end" },
      h("p", { class: ended === "stopped" ? "preview-headline" : "preview-headline fault" }, helperTime(helper) ?? "Failed"), card.error && h("p", { class: "pre preview-copy preview-fault" }, card.error)))],
    ["answer", JSON.stringify([answer?.at, answer?.final, answer?.text]), answer && (() => savedAnswer(answer))],
    ["facts", true, facts.length > 0 && (() => h("section", { class: "preview-facts timeline", "aria-label": "Facts" }))],
    ["none", unavailable ?? "", unavailable && !answer && (() => h("p", { class: "notice" }, unavailable))],
    ["folds", true, keys.length > 0 && (() => h("div", { class: "preview-folds" }))],
    ["fold-task", JSON.stringify(helper.task), opened("task") && (() => h("div", { class: "fold-body", id: "fold-task" }, h("div", { class: "task-text" }, helper.task.text)))],
    ["fold-commands", JSON.stringify(card.log), opened("commands") && (() => h("div", { class: "preview-commands fold-body", id: "fold-commands" }, cardLog(card.log)))],
    ["fold-details", JSON.stringify([card, session.contextUse, session.steps, data.details, active]), opened("details") && (() => h("div", { class: "fold-body", id: "fold-details" }, h("div", { class: "card-fields" }, details)))],
  ]);
  const part = (name) => root.hubParts.get(name)?.el;
  if (part("facts")) {
    sync(part("facts"), facts);
    if (factValue(part("facts"), "asked")) showAsked(factValue(part("facts"), "asked"), helper.task.text);
    if (factValue(part("facts"), "agent")) syncAgent(factValue(part("facts"), "agent").firstChild, session, memo, said, true);
    drawWork(part("facts"), { nowLines, progress, waiting, memo });
  }
  if (part("folds")) drawFoldKeys(part("folds"), keys, opened, toggleHelperFold);
}

/** What a helper was asked: about two lines, and a key for the rest. A long name wraps in the label's column. */
function askedField(name, at, memo) {
  const field = cardField(name, h("p", { class: "said-meta" }, agoSpan(at)), saidSection(memo, "Task", "task", h("div", { class: "task-text" })));
  field.classList.add("asked");
  field.firstChild.title = name;
  return field;
}
function showAsked(value, text) {
  const root = value.lastChild;
  root.hubCut = true;
  if (root.hubText.textContent !== text) root.hubText.textContent = text;
  root.hubFit();
}

const cardField = (label, ...value) => h("div", { class: "card-field" }, h("span", { class: "card-label" }, label), h("div", { class: "card-value" }, ...value));
/** Text from a file: it reads as the agent's Markdown, but a link in it only shows where it leads. */
const inert = (tag, props, ...children) => tag === "a" ? h("span", { title: props.href }, ...children) : h(tag, props, ...children);
/** The answer a helper saved to its result file, or the one that ended its conversation (`said`). */
const savedAnswer = ({ text, at, final, shortened, said }) => h("section", { class: "saved-answer" },
  h("h2", {}, final ? "Final answer" : said ? "Last answer" : "Last saved answer", at !== undefined && h("span", { class: "muted" }, `, ${said ? "" : "saved "}${timeLabel(at)}`)),
  h("div", { class: "preview-copy md" }, renderMarkdown(text, inert)),
  shortened && h("p", { class: "notice" }, "Shortened to its first 64 KB"));

/** Another helper of the same main session, in this one's history entry, so Back still returns where it did. */
function swapChild(parentId, childId) {
  history.replaceState(history.state, "", `#/s/${parentId}/a/${childId}`);
  onRoute();
}
/** The next or previous helper under the same one. */
const helperStep = (parentId, helper, label, side) => h("button", { class: "icon-btn", type: "button", disabled: !helper, title: helper?.name, "aria-label": helper ? `${label}: ${helper.name}` : label, "data-focus": `helper:${side}`,
  onclick: () => { swapChild(parentId, helper.id); state.helperFocus = side; } }, icon(side));

const SUBS_SHEET = "Subagents";
// The list beside the readout from 760, as the model panel is; a bottom sheet on a phone.
const subsPop = popPanel("subs-panel", SUBS_SHEET, () => { if (state.subs?.host === "pop") state.subs = undefined; });

/** `↳N` and SUB: every child the parent's card lists, RUNNING (with those a running one hangs under) then OTHER; OTHER is folded at rest while any child runs. */
function openSubs(id) {
  const entry = { id, host: panelHost(), done: undefined };
  state.subs = entry;
  if (entry.host === "pop") {
    const anchor = document.querySelector(".readout:not([hidden])")?.getBoundingClientRect() ?? document.querySelector(".card-host")?.getBoundingClientRect();
    if (anchor) { subsPop.style.left = `${Math.max(12, anchor.right - 352)}px`; subsPop.style.top = `${anchor.bottom + 4}px`; subsPop.style.bottom = "auto"; }
    if (!subsPop.matches(":popover-open")) subsPop.showPopover();
  } else entry.open = openSheet(SUBS_SHEET, () => h("div", { class: "sheet subs-panel" }));
  renderSubs();
}

function closeSubs() {
  const entry = state.subs;
  state.subs = undefined;
  if (entry?.host === "pop" && subsPop.matches(":popover-open")) subsPop.hidePopover();
  if (entry?.host === "sheet" && entry.open?.()) leaveSheet();
}

function renderSubs() {
  const entry = state.subs;
  if (!entry) return;
  const detail = state.detail;
  if (route() !== entry.id || childRoute() || detail?.id !== entry.id) { closeSubs(); return; }
  if (entry.host === "sheet" && !entry.open?.()) { state.subs = undefined; return; }
  const root = entry.host === "pop" ? subsPop : settings.lastChild;
  const children = detail.data?.card?.subagents ?? [];
  const live = children.filter(isLive);
  // What a running one hangs under stands above it.
  const above = new Set();
  for (const child of live) for (let up = child; (up = children.find((other) => other.id === up.under));) above.add(up);
  const running = children.filter((child) => isLive(child) || above.has(child));
  const done = children.filter((child) => !running.includes(child));
  // Until the reader toggles it, OTHER is open when there is nothing above it.
  const doneOpen = entry.done ?? !running.length;
  const row = (child, _index, group) => {
    return nestedItem({ class: "row sub-row" }, nesting(child, group, children), h("a", { class: "row-main", href: `#/s/${entry.id}/a/${child.id}`, onclick: (event) => { event.preventDefault(); openChild(entry.id, child.id); } },
      h("div", { class: "head" },
        stateGlyph(child, undefined, { "aria-hidden": "true" }),
        h("span", { class: "title", title: child.name }, childLabel(child)),
        // One word per state, the same as the list's micro row says.
        h("span", { class: "meta" }, [rowWord(child), child.step && h("span", { class: "step" }, child.step), ...helperTimes(child)].filter(Boolean).flatMap((part, index) => index ? [" · ", part] : [part]), h("span", { class: "go", "aria-hidden": "true" }, " ›"))),
      child.asks ? h("p", { class: "sub-task one-line" }, asksWords(child)) : child.task && h("p", { class: "sub-task one-line" }, child.task),
      !child.asks && !child.compacting && child.last && child.last !== child.task && h("p", { class: "sub-task one-line" }, h("span", { class: isLive(child) ? "live" : "" }, isLive(child) ? "Now " : "Last "), child.last)));
  };
  const helperTimes = ({ run, ended, age }) => run && run.until === undefined ? [h("span", { class: "activity-time", "data-since": String(run.since) }, runTime(run.since))]
    : [run && `took ${runTime(run.since, run.until)}`, age && (ended && age !== "now" ? `${age} ago` : age)];
  const title = rows().find((item) => item.id === entry.id)?.title ?? detail.data.session.title;
  sync(root, [
    ["head", title, () => h("h2", {}, `Subagents · ${title}`)],
    ["running", JSON.stringify(running), running.length && (() => h("div", {}, h("h3", { class: "tier-head" }, "Running", h("span", { class: "tier-count" }, String(live.length))), h("ul", {}, running.map(row))))],
    ["done", JSON.stringify([done, doneOpen]), done.length && (() => h("div", {},
      h("button", { class: "tier-head", type: "button", "aria-expanded": String(doneOpen), onclick: () => { entry.done = !doneOpen; renderSubs(); } },
        "Other", h("span", { class: "tier-count" }, String(done.length)), failedOf(done) > 0 && h("span", { class: "tier-count fault" }, `· ${failedOf(done)} failed`), h("span", { class: "tier-toggle" }, icon(doneOpen ? "down" : "right"))),
      doneOpen && h("ul", {}, done.map(row))))],
    ["empty", String(children.length), !children.length && detail.data && (() => h("p", { class: "notice" }, "No subagents."))],
    ["foot", entry.host, entry.host === "sheet" && (() => closeButton())],
  ]);
}

/** A micro row opens its subagent from the list: Back returns to the list, beside the chat the row switches views. */
function openChildFromList(event, parentId, childId) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const href = `#/s/${parentId}/a/${childId}`;
  if (afterSheet(() => openChildFromList({ button: 0, preventDefault() {} }, parentId, childId))) return;
  if (split() && route()) history.replaceState(null, "", href);
  else history.pushState({ fromList: true }, "", href);
  onRoute();
}

/** `+ N more` under a parent: open it, then its subagent list once its card has arrived. */
function openAllSubs(id) {
  openSession(id);
  state.subsAfter = id;
  if (state.detail?.id === id && state.detail.data) { state.subsAfter = undefined; openSubs(id); }
}

/** A subagent's page takes the parent's history entry, so Back and Open parent both return to it. */
function openChild(parentId, childId) {
  closeSubs();
  if (afterSheet(() => openChild(parentId, childId))) return;
  history.pushState({ fromParent: true }, "", `#/s/${parentId}/a/${childId}`);
  onRoute();
}

function openParent(event) {
  event?.preventDefault?.();
  if (afterSheet(() => openParent())) return;
  const id = route();
  if (!id) return;
  // Open parent is a pick: the parent's entry leaves the queue once Back lands on it.
  if (history.state?.fromParent) { leaveQueue = `#/s/${id}`; history.back(); return; }
  // Reached from the list, Back leads there from the parent too.
  history.replaceState(history.state?.fromList ? { fromList: true } : null, "", `#/s/${id}`);
  onRoute();
}

// ---- session card ----

/** The summary's page memory for one session: what is unfolded, and an Archive choice in progress. Never stored. */
function cardMemo(id) {
  if (!state.cards.has(id)) state.cards.set(id, {});
  return state.cards.get(id);
}

const placedCard = () => app.hubParts?.get("card")?.el;

/** The readout, the title and `i`: a sheet on a phone, a disclosure under the readout from 760. */
function toggleSummary(id) {
  if (pad.matches) {
    cardMemo(id).drop = !placedCard();
    render(false);
  } else {
    state.sheet = { id };
    renderCardSheet();
  }
}

const detailsLine = (details) => [details.heartbeat, details.read, details.tmux, details.placement && `placed: ${details.placement}`].filter(Boolean).join(" · ");

/** Details in the summary: page memory per session, folded at rest. */
function toggleDetails(memo) {
  memo.details = !memo.details;
  render(false);
}

/**
 * The card sheet follows detail polls while open. Its actions bind the identity the card was read with, and stay off
 * while the live list reports another conversation, until fresh detail arrives.
 */
function renderCardSheet() {
  const sheet = state.sheet;
  const detail = state.detail;
  if (!sheet) return;
  // Closed (its close event comes later), another sheet owns the dialog, or the screen moved on.
  if ((sheet.shown && !settings.open) || detail?.id !== sheet.id || (settings.open && settings.getAttribute("aria-label") !== CARD_SHEET)) { state.sheet = undefined; return; }
  if (!detail.data?.card) {
    // The session is gone: its card must not stay open with live buttons.
    if (detail.missing) { if (settings.open && settings.getAttribute("aria-label") === CARD_SHEET) leaveSheet(); state.sheet = undefined; }
    return;
  }
  if (!sheet.shown || !settings.open || settings.getAttribute("aria-label") !== CARD_SHEET) {
    openSheet(CARD_SHEET, () => h("div", { class: "sheet card-sheet" }));
    settings.scrollTop = 0;
    sheet.shown = true;
  }
  syncCard(settings.lastChild, "sheet");
}

/** One card renderer for the bottom sheet and the disclosure under the readout. */
function syncCard(root, host) {
  const detail = state.detail;
  const { card, session: shown, unavailable } = detail.data;
  const live = rows().find((row) => row.id === detail.id) ?? shown;
  // As the session screen reads it: never a questionnaire answered here.
  const interaction = answerable(live, detail.data);
  const memo = cardMemo(detail.id);
  const current = live.piSessionId === shown.piSessionId && live.instanceId === shown.instanceId;
  // The live list knows the lifecycle before the next detail read does.
  const liveSection = rows().some((row) => row.id === detail.id) ? sectionNow(detail.id) : card.section;
  const blocked = state.pending.has(detail.id) || state.stale || !current || liveSection !== card.section;
  // Pi's own commands, only while it is idle; the bridge refuses them otherwise.
  const idle = !state.edit && shown.canInteract && !unavailable && interaction?.messageDelivery === "idle";
  // The request the summary sits beside, as the dashboard card resolves it: a questionnaire the bridge holds, else the row's.
  const request = interaction?.pending?.length ? "question" : live.attention?.kind;
  // Between tool calls, the words of the conversation's last line.
  const between = !card.now && isLive(live) ? liveNow(live, state.chat?.id === detail.id && state.chat.live, detail.data.interaction?.thinking).text : undefined;
  // Separate parts: a live update to the body never rebuilds the buttons under a tap.
  sync(root, [
    ["body", detail.id, () => h("div", { class: "card-body" })],
    // In the page the dock beside it shows the receipt.
    ["receipt", JSON.stringify(state.receipts.get(detail.id) ?? null), host === "sheet" && state.receipts.has(detail.id) && (() => receiptLine(live.id))],
    ["actions", JSON.stringify([card.section, shown.piSessionId, shown.instanceId, shown.closure, shown.status, blocked, idle, host]), () => cardActions(live, shown, card, { blocked, idle, host })],
  ]);
  // A new tool, a heartbeat's age or a fold must not replace the focused Details key.
  const body = root.hubParts.get("body").el;
  sync(body, [
    ["report", JSON.stringify([card, liveSection, live.steps, live.ticketId, live.subtitle, live.closure, live.orchestrator, memo.list, memo.older, request, between, live.work?.compacting, live.wait]),
      () => h("div", { class: "card-report" }, cardBody(live, card, memo, liveSection !== "archived" && (() => openSubs(detail.id)), { request, between }))],
    ["changes", detail.id, (() => h("div", {},
      h("button", { class: "sub-key changes-key", type: "button", onclick: () => void openChanges(detail.id) }, "Changed files ›")))],
    ["details", memo, detail.data.details && (() => h("div", { class: "card-field" },
      h("button", { class: "card-label sub-key details-key", type: "button", onclick: () => toggleDetails(memo) }),
      h("div", { class: "card-value muted" })))],
  ]);
  const key = body.querySelector(".details-key");
  if (key) {
    const expanded = String(Boolean(memo.details));
    if (key.getAttribute("aria-expanded") !== expanded) {
      key.setAttribute("aria-expanded", expanded);
      key.textContent = `Details ${memo.details ? nerd.expanded : nerd.collapsed}`;
    }
    const text = memo.details ? detailsLine(detail.data.details) : "";
    if (key.nextElementSibling.textContent !== text) key.nextElementSibling.textContent = text;
  }
  // The quiet line's age moves with the clock the same way.
  const quiet = root.querySelector(".card-quiet");
  if (quiet) { const text = quietLine(live); if (quiet.textContent !== text) quiet.textContent = text; }
}

/** A card with nothing to report says so, with how long the session has been quiet, as the dashboard card does. */
const quietLine = (session) => `${session.status === "stopped" ? "Stopped" : "Idle"}${session.age && session.age !== "now" ? ` ${session.age}` : ""} · nothing reported yet`;

/** A disclosure inside the card: a quiet key that unfolds a field and survives live updates. */
function unfold(memo, key, label) {
  return h("button", { class: `link-btn card-more ${key}-more`, type: "button", onclick: () => { memo[key] = true; render(false); } }, label);
}

/** The item of a list the agent is on: the active one, else the first still open. */
const openItem = (items) => { const active = items.findIndex((item) => item.state === "active"); return active >= 0 ? active : items.findIndex((item) => item.state !== "done" && item.state !== "skipped"); };

/** The lens list around its open item: one item either side at rest, the producer's whole window when unfolded. */
function listWindow(list, all) {
  const items = list.items;
  const open = openItem(items);
  const at = open < 0 ? items.length - 1 : open;
  const start = all ? 0 : Math.max(0, at - 1);
  const end = all ? items.length : Math.min(items.length, at + 2);
  return { items: items.slice(start, end), before: list.before + start, after: list.after + items.length - end, folded: items.length - (end - start) };
}

/** WHERE: one printed line, no boxes. The rail and stages, the lens's own words, then repo and branch; `rail` says it holds more than the place. */
function whereField(live, card) {
  const marks = (items, name) => items.map((item, index) => [index ? " " : "", h("span", { class: `rail-mark is-${item.state}` }, `${STEP_MARKS[item.state]}${item[name]}`)]);
  const rail = [
    live.steps?.length && h("span", { class: "rail", "aria-label": "Workflow" }, marks(live.steps, "short")),
    card.stages?.length && h("span", { class: "rail", "aria-label": "Stages" }, marks(card.stages, "label")),
    [card.pass && `pass ${card.pass}`, card.summary].filter(Boolean).join(" · ") || undefined,
  ].filter(Boolean);
  // As the dashboard's card: the repo with `⧉N`, `⊛ orchestrator` (the list row leaves it here), then the worktree's
  // glyph, its merge or check word, and the branch.
  const worktree = card.branch && WORKTREE_MARKS[card.worktree ?? "active"];
  const place = (card.repo || card.branch) && [
    card.repo,
    card.repoCount ? [" ", h("span", { class: "repo-count" }, `${nerd.repos}${card.repoCount}`)] : "",
    live.orchestrator ? `${card.repo ? " · " : ""}${nerd.orchestration} orchestrator` : "",
    (card.repo || live.orchestrator) && card.branch && " · ",
    card.branch && [worktreeGlyph(card.worktree ?? "active"), worktree[1] ? ` ${worktree[1]}` : "", ` ${card.branch}`],
  ];
  const node = (rail.length || place) && cardField("Where", h("p", { class: "card-where" },
    // Each part draws its own separator before it; the one that starts a line is clipped, so none ends or starts one.
    rail.length ? h("span", { class: "where-rail" }, rail.map((part) => h("span", { class: "where-part" }, part))) : undefined,
    place && h("span", { class: "where-place muted" }, place)));
  return { node, rail: rail.length > 0 };
}

const listItems = (items) => h("ul", { class: "card-list" }, items.map((item) => h("li", { class: `is-${item.state}` }, h("span", { class: "mark", "aria-hidden": "true" }, LIST_MARKS[item.state]), h("span", {}, item.text))));
/** The producer's own name for its list, `TASKS`, as the page's other labels. */
const listLabel = (list) => list.label === list.label.toUpperCase() ? titleCase(list.label.toLowerCase()) : list.label;
/** The whole list, in Details. */
const listField = (list) => list && cardField(listLabel(list), checklist(list, { list: true }));

/** The producer's checklist: its head's meter and count, then its items, folded around the open one. */
function checklist(list, memo) {
  const shown = listWindow(list, memo.list);
  return [
    (list.progress ? h("div", { class: "list-head" }, listMeter(list), h("span", { class: "count" }, taskCount(list.progress)), list.head && h("span", { class: "muted" }, list.head))
      : list.head && h("div", {}, list.head)),
    shown.before ? h("div", { class: "muted" }, `${LIST_MARKS.done} ${shown.before} earlier`) : undefined,
    listItems(shown.items),
    shown.after ? h("div", { class: "muted" }, `${LIST_MARKS.pending} ${shown.after} more`) : undefined,
    shown.folded ? unfold(memo, "list", `Show ${shown.folded} more`) : undefined,
  ];
}

/** Helpers: running ones by name; when all are done, how many. With `showSubs` the label is the key to the list. */
function helpersField(card, showSubs) {
  const running = card.subagents.filter(isLive);
  const value = running.length ? running.slice(0, 3).map((child) => [h("span", { class: "live" }, `${nerd.running} `), childLabel(child), child.step && h("span", { class: "mono muted" }, ` ${child.step}`)]).flatMap((part, index) => index ? [" · ", part] : [part])
    // Not running: counted by their own state word, as the list and the panel say it.
    : [...new Set(card.subagents.map(rowWord))].map((word) => `${card.subagents.filter((child) => rowWord(child) === word).length} ${word.toLowerCase()}`).join(" · ");
  const split = card.helperSplit && h("div", { class: "muted" }, card.helperSplit);
  return showSubs
    ? h("div", { class: "card-field" }, h("button", { class: "card-label sub-key", type: "button", "aria-label": `Subagents, ${card.subagents.length}`, onclick: showSubs }, "Subagents ›"),
        h("div", { class: "card-value" }, h("span", {}, value), split))
    : cardField("Subagents", h("span", {}, value), split);
}

/** What the producer says is left to do, one line each. */
const remainingField = (items) => h("div", { class: "card-field" }, h("span", { class: "card-label whole" }, "Left to do"), h("div", { class: "card-value" }, items.map((item) => h("div", {}, [item.label, item.detail].filter(Boolean).join(" · ")))));
const stepperField = (stepper) => h("div", { class: "card-field" }, h("span", { class: "card-label step-name" }, stepper.label), h("div", { class: "card-value" }, stepperNodes(stepper, "full wrap")));
const lifecycleText = (live, card) => card.section === "archived" ? `Archived${live.closure ? ` · ${CLOSURE_LABELS[live.closure]}` : ""}` : card.section === "backlog" ? "Backlog" : undefined;

/**
 * The summary's fields, each fact once: the readout owns state, step place, tasks, context and model, and the
 * conversation owns the request and the latest message, so none of those show here. A label never shows without a value.
 */
function cardBody(live, card, memo, showSubs, { request, between }) {
  const field = cardField;
  const fields = [];
  if (card.goal) fields.push(field("Goal", card.goal));
  if (card.remaining) fields.push(remainingField(card.remaining));
  if (card.stepper) fields.push(stepperField(card.stepper));
  if (card.doing) fields.push(field("Doing", h("strong", {}, card.doing)));
  // The live call shows beside DOING, as on the dashboard card: the label can stay the same for a whole step.
  if (live.work?.compacting || live.compacting) fields.push(field("Now", "Compacting…"));
  else if (live.wait) fields.push(field("Now", waitFact(live.wait)));
  else if (card.now) fields.push(field("Now", h("span", { class: "live" }, card.now)));
  else if (between) fields.push(field("Now", between));
  // The three newest finished calls with their age, under Now; the rest of the published list folds.
  const older = card.log.slice(RECENT_CALLS);
  if (card.log.length) fields.push(field("Recent", cardLog(card.log.slice(0, RECENT_CALLS)),
    older.length ? h("button", { class: "link-btn card-more older-key", type: "button", "aria-expanded": String(Boolean(memo.older)), onclick: () => { memo.older = !memo.older; render(false); } },
      `Older calls ${memo.older ? nerd.expanded : nerd.collapsed}`) : undefined,
    older.length && memo.older ? cardLog(older) : undefined));
  const where = whereField(live, card);
  // Hub's own fields (a WHERE with only the place, and From) are not reports; `reported` skips them below.
  const hubOwned = new Set();
  if (where.node) { fields.push(where.node); if (!where.rail) hubOwned.add(where.node); }
  // The exact original of a fork.
  if (card.forkOf) {
    fields.push(field("From", h("button", { class: "link-btn from-link", type: "button", title: `Go to ${card.forkOf.title}`, onclick: () => void followLink(card.forkOf, turnsBinding()) }, card.forkOf.title)));
    hubOwned.add(fields.at(-1));
  }
  if (card.list) fields.push(field(card.list.label, checklist(card.list, memo)));
  if (card.subagents.length) fields.push(helpersField(card, showSubs));
  const reported = fields.some((node) => !hubOwned.has(node));
  const lifecycle = lifecycleText(live, card);
  const context = [live.ticketId, live.subtitle].filter(Boolean).join(" · ");
  return [
    lifecycle && h("p", { class: "card-lifecycle muted" }, lifecycle),
    context && h("p", { class: "card-context" }, context),
    // A request or fault is something to report: the conversation shows it.
    !reported && !request && !isFault(live) && !live.turnEnd && h("p", { class: "notice card-quiet" }, quietLine(live)),
    fields.length ? h("div", { class: "card-fields" }, fields) : undefined,
  ];
}

/**
 * Rename… and Compact (while idle), or Restart… when stopped or failed, then the lifecycle key (Archive… while
 * Active, Restore otherwise), then All actions. Everything else is in the palette. Archive… opens the palette's
 * outcome step, the one place Archive's outcomes are chosen.
 */
function cardActions(live, shown, card, { blocked, idle, host }) {
  const key = (label, onclick, title) => h("button", { class: "btn", type: "button", disabled: blocked, title, onclick }, label);
  const first = resumable(shown) ? [key("Restart…", () => openPalette({ step: "restart" }), "Restart (r)")]
    : [key("Rename…", () => openPalette({ step: "rename" }), "Rename (R)"),
      idle && key("Compact", () => sendText(shown, "/compact", "Compact"), "Summarize the conversation to free context")];
  const second = card.section === "active" ? key("Archive…", () => openPalette({ step: "archive" }), "Archive (A)")
    : key("Restore", () => restore(shown, card.section), "Restore active (U)");
  const sheet = host === "sheet";
  const all = h("button", { class: `${sheet ? "link-btn" : "btn"} all-actions`, type: "button", onclick: () => openPalette() }, "All actions", h("kbd", { class: "hint", "aria-hidden": "true" }, `${MOD}K`));
  return h("div", { class: "card-actions" }, h("div", { class: "card-buttons" }, first, second, !sheet && all),
    sheet && h("div", { class: "card-foot" }, all, closeButton("Close", "link-btn")));
}

/** A tool call's age in the card's fixed column: 12s, 4m, 2h. */
function ageShort(at) {
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000));
  return seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m` : seconds < 86_400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86_400)}d`;
}

/** The same in a sentence: `20s ago`, or `just now` while it changes too fast to read. The page's clock keeps `.ago` current. */
const agoText = (at) => Date.now() - at < 5_000 ? "just now" : `${ageShort(at)} ago`;

// ---- palette ----

const PALETTE = "Palette";
/** The dashboard's keys for the open session's actions; each asks the commands route first. */
const DIRECT_KEYS = { p: "send", ">": "next-skill", a: "mark-read", A: "archive", B: "backlog", U: "restore", R: "rename", g: "move-group", r: "restart", f: "fork", F: "fork-compact", d: "delete" };
/** Actions that open a step inside the palette, bound to the target captured when it opened. */
const ACTION_STEPS = { later: "later", archive: "archive", restart: "restart", delete: "delete", rename: "rename", "move-group": "group", fork: "fork", "fork-compact": "fork-compact" };
/** Text steps: the field's label, its starting value, its submit key, and the write it sends. */
const TEXT_STEPS = {
  // Opens with the current title selected, as the dashboard's rename does: typing replaces it, an arrow edits it.
  rename: { label: "New name", value: (shown) => shown.title, select: true, submit: "Rename" },
  group: { label: "Move to group", value: () => "", placeholder: "Type a new or existing group", submit: "Move" },
  fork: { label: "Fork into group", value: (shown) => shown.group, submit: "Fork" },
  "fork-compact": { label: "Fork and compact into group", value: (shown) => shown.group, submit: "Fork and compact" },
};
const STEP_HEADINGS = { forks: "Forks", turns: "Jump to turn", "fork-message": "Edit or fork from message", later: "Later", archive: "Archive as", restart: "Restart", delete: "Delete", rename: "Rename", group: "Move group", fork: "Fork", "fork-compact": "Fork and compact" };
/** Steps whose list owns single keys: each choice's key picks it. */
const KEYED_STEPS = new Set(["archive", "later"]);
const OUTCOMES = [["done", "Done", "d"], ["abandoned", "Abandoned", "x"], [undefined, "Archive only", "a"]];
/** The host computes each deadline; the page shows the choice, the route sends only its name. */
const LATER = [["30m", "30 minutes", "1"], ["2h", "2 hours", "2"], ["tomorrow", "Tomorrow at 9 AM", "3", "Hub's clock"]];
const RESTARTS = [["resume", "Restart, keep this conversation", "restart Pi with this conversation"], ["new", "Restart with a new conversation", "restart Pi with a new conversation"]];

/** The lifecycle section a parent sits in, from the live snapshot. */
const sectionNow = (id) => state.snapshot?.archived?.some((row) => row.id === id) ? "archived" : state.snapshot?.backlog?.some((row) => row.id === id) ? "backlog" : "active";
/** The open parent's row, never a subagent's view. */
const openRow = () => route() && !childRoute() ? rows().find((row) => row.id === route() && (!state.expect || row.piSessionId === state.expect.piSessionId)) : undefined;
/** What an action binds: the conversation, request and lifecycle shown when it was listed. */
const shownTarget = (row) => ({ id: row.id, title: row.title, group: row.group, piSessionId: row.piSessionId, instanceId: row.instanceId, requestId: shownRequestId(row), section: sectionNow(row.id), closure: row.closure, revision: row.snooze?.revision });
const sameShown = (a, b) => a.piSessionId === b.piSessionId && a.instanceId === b.instanceId && a.section === b.section && a.closure === b.closure;
const loadActions = (id) => getJson(`/api/commands?session=${encodeURIComponent(id)}`).then((data) => data.actions);

/** Parents with a visible request this page has not answered or marked read, in list order. */
/** The request a read names: the due one, or the snoozed one, which stays unread. */
const shownRequestId = (row) => row.attention?.requestId ?? (row.snooze?.deferred ? row.snooze.requestId : undefined);
const requestRows = () => shownRows().filter((row) => row.attention && !spentRequest(row));
/** The other requests in Next request order from `id`'s place in the list: those after it, then from the top. */
function requestsAfter(id) {
  const order = shownRows();
  const at = order.findIndex((row) => row.id === id);
  const others = requestRows().filter((row) => row.id !== id);
  return [...others.filter((row) => order.indexOf(row) > at), ...others.filter((row) => order.indexOf(row) <= at)];
}
/** The next session with a visible request after the open one, in list order, wrapping. */
/** After the open session, or after the one the right pane shows by itself. */
const nextRequest = () => requestsAfter(route() ?? paneRequest()?.id)[0];
function openNextRequest() {
  if (afterSheet(openNextRequest)) return;
  const next = nextRequest();
  if (next) { openPreview(next.id, undefined, false, true); if (onBoard()) revealPick(); } else showStatus(route() || paneRequest() ? "No other requests" : "No requests");
}

/** One transient line for what a key could not do; it never replaces a receipt. */
const statusLine = h("p", { class: "page-status", role: "status", hidden: true });
document.body.append(statusLine);
let statusTimer;
function showStatus(text) {
  statusLine.textContent = text;
  statusLine.hidden = false;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { statusLine.hidden = true; }, 4_000);
}

/** Reply pauses the edit first. These actions would send text straight to the original. */
const blockedByEdit = (action) => state.edit && ["next-skill", "shortcut", "web:compact", "web:reload"].includes(action.name);

/** Run one listed action on the target it was listed for. Writes show their receipt in the dock. */
function runAction(action, shown) {
  if (blockedByEdit(action)) { showStatus("Pause the edit first"); return; }
  if (ACTION_STEPS[action.name]) { openPalette({ step: ACTION_STEPS[action.name], actions: state.palette?.actions, shown }); return; }
  // It takes the palette's place in the one sheet.
  if (action.name === "changes") { void openChanges(shown.id); return; }
  closePalette();
  const run = {
    // The chat shows the form; the first option takes focus once it is there.
    evidence: () => activateEvidence(action.token),
    // An action on the session shown, not a pick: it keeps the way that session was reached.
    answer: () => answerSession(shown.id, queued()),
    send: () => goToReply(shown.id),
    "next-skill": () => write(shown, "next", { ...target(shown), skill: action.skill }),
    shortcut: () => write(shown, "shortcut", { ...target(shown), index: action.index, send: action.send }),
    "mark-read": () => markRead(shown, shown.requestId),
    wake: () => wake(shown),
    backlog: () => write(shown, "backlog", { piSessionId: shown.piSessionId, section: shown.section }, undefined, { onAccepted: undoable(shown.id) }),
    restore: () => restore(shown, shown.section),
    "web:undo": () => undoLast(),
    "web:compact": () => sendText(shown, "/compact", "Compact"),
    "web:reload": () => sendText(shown, "/reload"),
  }[action.name];
  // A write's promise, so a direct key holds until it settles.
  return run?.();
}

/** Keep the user gesture synchronous for window.open. The route rechecks the catalog and exact token. */
function activateEvidence(token) {
  const button = app.querySelector(".evidence-key");
  if (button && button.dataset.token === token) button.click();
  else showStatus("Handoff changed or no longer available");
}

/** A direct key on the open session: the commands route decides, so the key and the palette never disagree. */
let keyBusy = false;
async function directKey(name) {
  // A subagent's page has the reply key; every other one acts on a session.
  if (name === "send" && childRoute() && !state.edit) { goToReply(childRoute()); return; }
  const row = openRow();
  // A write in flight for this session holds its keys, also the ones that only open a step.
  if (!row || keyBusy || state.pending.has(row.id)) return;
  // The reply box is there only while the bridge takes replies: focus it at once, so the next keys are text.
  if (name === "send" && document.querySelector(".dock textarea")) { goToReply(row.id); return; }
  const shown = shownTarget(row);
  let actions;
  // One key at a time, from the lookup to the action: a second press while it reads does nothing.
  keyBusy = true;
  try {
    try { actions = await loadActions(row.id); }
    catch (error) { showStatus(`Unavailable · ${error.message}`); return; }
    // Act only on the screen the key was pressed on: same conversation, nothing opened, and focus still where page keys act.
    const now = openRow();
    if (!now || now.id !== shown.id || !sameShown(shownTarget(now), shown) || settings.open || state.models || !pageKeysAct(document.activeElement)) return;
    const action = actions.find((item) => item.name === name);
    if (!action) return;
    if (!action.enabled) { showStatus(`${action.label} · ${action.reason}`); return; }
    if (state.pending.has(shown.id)) return;
    if (ACTION_STEPS[name]) { openPalette({ step: ACTION_STEPS[name], actions, shown }); return; }
    await runAction(action, shown);
  } finally { keyBusy = false; }
}

/** Page keys act outside text fields and answer cards, as the dashboard's answer focus keeps its own keys. */
const pageKeysAct = (el) => !(el instanceof HTMLElement) || !(el.closest("[data-answer]") || el.matches("input, textarea, select") || el.isContentEditable);

/**
 * The dashboard's `:` palette: the open session's actions, then Go, Filter and, once text is typed, Sessions. It lives
 * in the one sheet, so it replaces any open sheet or popover. `step` opens at one of `ACTION_STEPS`' steps.
 */
function openPalette({ step, actions, shown, turns, prompt } = {}) {
  if (state.models) closeModels();
  if (state.subs) closeSubs();
  if (state.waitMenu) closeWaitMenu(false);
  const passive = paneRequest();
  const row = openRow() ?? (passive?.evidence ? passive : undefined);
  // A step keeps the target its caller captured, never one read again from the route.
  // Typed text also finds the open conversation's loaded prompts, bound to the transcript shown at opening.
  const prompts = turnsBinding();
  const entry = { shown: shown ?? (row && shownTarget(row)), passive: Boolean(passive), actions, error: undefined, text: "", at: 0, step: undefined, reason: undefined, turns, prompt, opener: focusKeyOf(document.activeElement),
    prompts, promptsTitle: prompts && state.detail.data.session.title };
  state.palette = entry;
  openSheet(PALETTE, () => paletteShell(entry));
  // The forks belong to the transcript, which may be of a session past the list's cap.
  if (step && (entry.shown || turns)) enterStep(entry, step);
  else { renderPalette(); entry.input.focus(); }
  if (entry.shown && !actions) fetchActions(entry);
}

/** A stable name for a control, so focus can return to it after a render replaced the node. */
const focusKeyOf = (el) => el instanceof HTMLElement && el !== document.body ? el.dataset.focus ?? (el.closest(".chat-band") ? "chat-find" : el.closest("#side .band, #app .band") && el.matches(".find") ? "list-find" : undefined) : undefined;

function fetchActions(entry) {
  const shown = entry.shown;
  // Only for the target it was asked for: a replacement conversation has the same id but its own read.
  const current = () => state.palette === entry && entry.shown === shown;
  loadActions(shown.id).then((actions) => {
    if (!current()) return;
    entry.actions = actions;
    // A step opened from the summary that cannot run says why before anything is typed.
    const refused = entry.step && actions.find((action) => ACTION_STEPS[action.name] === entry.step && !action.enabled);
    if (refused) {
      entry.refused = `a:${refused.name}:`;
      leaveStep(entry);
      entry.at = Math.max(0, entry.items.findIndex((item) => item.id === entry.refused));
      entry.reason = refused.reason;
    }
    renderPalette();
  })
    .catch((error) => { if (current()) { entry.error = error.message; renderPalette(); } });
}

function closePalette() {
  if (state.palette && settings.open && settings.getAttribute("aria-label") === PALETTE) leaveSheet();
  state.palette = undefined;
}

/** The field (applied filters as chips, then the text), the results, and one footer line. Built once per opening. */
function paletteShell(entry) {
  const chips = h("span", { class: "pal-chips" });
  const list = h("div", { class: "pal-list", role: "listbox", id: "pal-list", "aria-label": "Results",
    onkeydown: (event) => { if (KEYED_STEPS.has(entry.step) && event.target === list) paletteKeys(event, entry); } });
  const foot = h("p", { class: "pal-foot", role: "status" });
  const input = h("input", { class: "pal-input", type: "text", autocomplete: "off", spellcheck: false, enterKeyHint: "go", role: "combobox", "aria-expanded": "true",
    // In a conversation typed text also finds its prompts, so the field says so.
    "aria-controls": "pal-list", "aria-label": entry.prompts ? "Find a prompt, session or action" : "Find a session, action or filter",
    placeholder: entry.prompts ? "Prompt, session or action" : "Session, action or filter",
    // In Jump to turn, typed text picks the first matching prompt; Earlier and Latest stay in the list.
    oninput: (event) => { if (!PROMPT_STEPS.has(entry.step)) entry.items = undefined; entry.text = event.target.value; entry.at = PROMPT_STEPS.has(entry.step) && entry.text.trim() ? -1 : 0; entry.reason = undefined; renderPalette(); },
    onkeydown: (event) => paletteKeys(event, entry) });
  Object.assign(entry, { input, chips, list, foot });
  // Touch has no Esc: a Close key at the field's end.
  const close = h("button", { class: "btn pal-close", type: "button", onclick: () => leaveSheet() }, "Close");
  const field = h("div", { class: "pal-field" }, chips, input, close);
  entry.field = field;
  return h("div", { class: "sheet palette" }, field, list, foot);
}

function paletteKeys(event, entry) {
  if (event.isComposing || event.keyCode === 229) return;
  const items = entry.items ?? [];
  // The outcome list owns single keys. The search field always accepts literal text.
  if (event.target === entry.list && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    const outcome = items.find((item) => item.key === event.key);
    if (outcome) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) choose(entry, outcome);
      return;
    }
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!items.length) return;
    entry.at = (entry.at + (event.key === "ArrowUp" ? items.length - 1 : 1)) % items.length;
    entry.reason = undefined;
    renderPalette();
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat && items[entry.at]) choose(entry, items[entry.at]);
  } else if (event.key === "Backspace" && !entry.input.value && !entry.step && state.filters.length) {
    event.preventDefault();
    removeFilter(state.filters.at(-1));
  } else if (event.key === "Escape" && entry.step) {
    // From a step back to the list; a second Esc closes.
    event.preventDefault();
    leaveStep(entry);
  }
}

/**
 * Open a step inside the palette, bound to `entry.shown`. Archive and Restart list their choices under the field;
 * Delete's confirm and the text steps own the body instead: the filter field hides, so typed text never filters.
 */
function enterStep(entry, step) {
  entry.step = step;
  entry.at = 0;
  entry.items = undefined;
  entry.text = "";
  entry.input.value = "";
  entry.reason = undefined;
  entry.stepBody = step === "delete" ? deleteStep(entry) : TEXT_STEPS[step] ? textStep(entry, step) : undefined;
  if (KEYED_STEPS.has(step)) entry.stepFocus = entry.list;
  renderPalette();
  (entry.stepFocus ?? entry.input).focus();
  if (TEXT_STEPS[step]?.select) entry.stepFocus.select();
}

/** A prompt step: bound to the open transcript, with the prompt being read, or the one the pencil is on, selected. */
function openTurns(entry, step = "turns") {
  const bound = turnsBinding();
  if (!bound) return;
  entry.turns = bound;
  enterStep(entry, step);
  const reading = step === "turns" ? readingPrompt(bound.chat) : pickedPrompt(bound.chat)?.id;
  const at = entry.items.findIndex((item) => item.id === `turn:${reading}`);
  entry.at = at < 0 ? Math.max(0, entry.items.length - 1) : at;
  renderPalette();
}

function leaveStep(entry) {
  Object.assign(entry, { step: undefined, stepBody: undefined, stepFocus: undefined, turns: undefined, prompt: undefined, items: undefined, at: 0, reason: undefined });
  entry.field.hidden = false;
  renderPalette();
  entry.input.focus();
}

/** Esc inside a step's own body returns to the list, as in the field. */
const stepKeys = (entry) => (event) => {
  if (event.isComposing || event.keyCode === 229 || event.key !== "Escape") return;
  event.preventDefault();
  leaveStep(entry);
};

/** Delete's confirm: it names the session and what is kept; nothing is deleted without the second key. */
function deleteStep(entry) {
  const shown = entry.shown;
  const keep = h("button", { class: "btn", type: "button", "data-focus": "pal:keep", onclick: () => closePalette() }, "Keep");
  const remove = h("button", { class: "btn danger", type: "button", onclick: () => {
    closePalette();
    write({ id: shown.id }, "delete", { piSessionId: shown.piSessionId, title: shown.title }, undefined, { gone: true, onAccepted: () => {
      // Any read in flight for the removed session is void.
      detailToken += 1;
      // The session is gone: back to the list, with a line that says what happened.
      // A sheet opened meanwhile goes first, so its step back cannot land on the deleted session.
      const leave = () => {
        if (route() !== shown.id) return;
        if (boardPick()) { leavePick(); return; }
        if (history.state?.fromList) history.back();
        else { history.replaceState(null, "", "#/"); onRoute(); }
      };
      if (route() === shown.id && !afterSheet(leave)) leave();
      showStatus(`Deleted · ${shown.title}`);
      return undefined;
    } });
  } }, "Delete");
  // Keep takes focus first, so a held or repeated Enter never deletes.
  entry.stepFocus = keep;
  return h("div", { class: "pal-step", onkeydown: stepKeys(entry) },
    h("p", { class: "pal-step-title" }, shown.title),
    h("p", { class: "pal-step-text" }, "Delete stops this session and its subagents and forgets them in Hub. Pi conversations stay on disk."),
    h("div", { class: "sheet-foot" }, keep, remove));
}

/** One text field in the palette's body: Enter submits it, Esc returns to the list. Move group lists the fleet's groups under it. */
function textStep(entry, step) {
  const spec = TEXT_STEPS[step];
  const shown = entry.shown;
  const value = () => input.value.trim();
  const ready = () => Boolean(value()) && [...value()].length <= 120;
  const submit = h("button", { class: "btn primary", type: "button", disabled: true, onclick: () => send() }, spec.submit);
  const input = h("input", { class: "field", type: "text", autocomplete: "off", spellcheck: false, enterKeyHint: "done", value: spec.value(shown) ?? "",
    "aria-label": spec.label, placeholder: spec.placeholder, "data-focus": "pal:text",
    oninput: () => { submit.disabled = !ready(); },
    onkeydown: (event) => {
      if (event.isComposing || event.keyCode === 229 || event.key !== "Enter") return;
      event.preventDefault();
      if (!event.repeat) send();
    } });
  submit.disabled = !ready();
  const send = () => {
    if (!ready()) return;
    const text = value();
    closePalette();
    const session = { id: shown.id };
    if (step === "rename") write(session, "rename", { piSessionId: shown.piSessionId, title: text }, "Renamed");
    else if (step === "group") write(session, "group", { piSessionId: shown.piSessionId, group: text }, undefined, { onAccepted: undoable(shown.id) });
    else write(session, "fork", { piSessionId: shown.piSessionId, group: text, ...(step === "fork-compact" ? { compact: true } : {}) }, undefined, { timeout: FORK_TIMEOUT_MS, onAccepted: (data) => forked(shown, data) });
  };
  const choices = step === "group" ? groupNames().filter((name) => name !== shown.group) : [];
  entry.stepFocus = input;
  return h("div", { class: "pal-step", onkeydown: stepKeys(entry) },
    // The step's heading names it; a fork's field also says what its name is for.
    step.startsWith("fork") && h("p", { class: "label" }, "Destination group"),
    input,
    step === "group" && h("p", { class: "pal-step-now muted" }, `Now in ${shown.group || "default"}`),
    choices.length ? h("div", { class: "pal-choices", role: "group", "aria-label": "Groups" }, choices.map((name) => h("button", { class: "link-btn", type: "button",
      onpointerdown: (event) => event.preventDefault(),
      onclick: () => { input.value = name; submit.disabled = !ready(); input.focus(); } }, name))) : undefined,
    h("div", { class: "sheet-foot" }, h("button", { class: "btn", type: "button", onclick: () => leaveStep(entry) }, "Cancel"), submit));
}

/**
 * A fork exists once the server answers: the receipt (and any late step's note) goes on both sessions. The fork opens
 * only while the reader is still on the source's conversation; an answer that arrives later never moves them.
 */
function forked(source, data) {
  if (!data.id) return { kind: "unknown", text: "Delivery unknown · Check the list before retrying" };
  const receipt = { kind: "accepted", text: data.note ?? ["Accepted", "Forked", clock()].join(" · ") };
  state.receipts.set(data.id, receipt);
  // Not over a sheet or panel the reader opened meanwhile; the list has the new session.
  const go = () => { if (viewKey() === source.id && !inHand()) openSession(data.id); };
  if (settings.open || !afterSheet(go)) go();
  return receipt;
}

/** An unavailable entry repeats its reason in the footer and does nothing else. */
function choose(entry, item) {
  if (item.reason) { entry.reason = item.reason; renderPalette(); return; }
  entry.reason = undefined;
  item.run();
}

const groupNames = () => [...new Set(rows().map((row) => row.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

/** The palette's entries in order. Typed text narrows every group over label and hint; sessions then rank first. */
function paletteItems(entry) {
  const query = entry.text.trim().toLowerCase();
  const hit = (...texts) => !query || texts.filter(Boolean).join("\n").toLowerCase().includes(query);
  /** How well a label matches: whole, from its start, from a word's start, or only somewhere or in its hint. */
  const rank = ({ label }) => { const name = label.toLowerCase().replace(/…$/u, ""); return name === query ? 0 : name.startsWith(query) ? 1 : name.includes(` ${query}`) ? 2 : 3; };
  const ranked = (items) => query ? items.map((item) => [rank(item), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item) : items;
  if (entry.step === "archive") {
    const shown = entry.shown;
    return OUTCOMES.filter(([, label]) => hit(label)).map(([closure, label, key]) => ({ group: "step", id: `o:${label}`, label, key, run: () => {
      closePalette();
      write({ id: shown.id }, "archive", { piSessionId: shown.piSessionId, section: shown.section, ...(closure ? { closure } : {}) }, undefined, { onAccepted: undoable(shown.id) });
    } }));
  }
  if (entry.step === "later") {
    const shown = entry.shown;
    // The host sets the deadline; the row then shows it in this device's own time.
    return LATER.filter(([, label]) => hit(label)).map(([preset, label, key, detail]) => ({ group: "step", id: `l:${preset}`, label, key, detail, run: () => {
      closePalette();
      // Only the hold on this exact request, as it stands when the choice is made; a newer one stays.
      const hold = state.paneHeld;
      write({ id: shown.id }, "later", { piSessionId: shown.piSessionId, requestId: shown.requestId, revision: shown.revision, preset }, undefined,
        { onAccepted: (data) => {
          // The reader chose to defer it: the pane moves on to the next request.
          if (hold && state.paneHeld === hold && hold.id === shown.id && hold.piSessionId === shown.piSessionId && (hold.stay || hold.requestId === shown.requestId)) state.paneHeld = undefined;
          // The pane moves on: the receipt goes along, with its way back.
          if (!route()) state.carried = { from: shown.id, to: "pane" };
          return { kind: "accepted", text: `Later until ${laterTime(data.until)}`, wake: { requestId: shown.requestId, until: data.until } };
        } });
    } }));
  }
  if (PROMPT_STEPS.has(entry.step)) return turnItems(entry, hit);
  if (entry.step === "forks") {
    const bound = entry.turns;
    return !turnsCurrent(bound) ? [] : forksOf(entry.prompt).map((fork) => ({ group: "step", id: `fork:${fork.id}:${fork.piSessionId}`, label: fork.title, hint: fork.title, session: fork,
      detail: `${STATUS_WORDS[fork.status] ?? fork.status} · ${timeLabel(fork.at)}`, run: () => { closePalette(); void followLink(fork, bound); } })).filter((item) => hit(item.label, item.detail));
  }
  if (entry.step === "restart") {
    const shown = entry.shown;
    // Restarting a working session ends its turn: these two rows are the confirmation.
    return RESTARTS.filter(([, label]) => hit(label)).map(([mode, label, hint]) => ({ group: "step", id: `r:${mode}`, label, hint, run: () => {
      closePalette();
      write({ id: shown.id }, "restart", { piSessionId: shown.piSessionId, mode }, mode === "new" ? "New conversation" : "Resumed", { onAccepted: () => { if (mode === "new") releaseExpected(shown); } });
    } }));
  }
  // A passive preview offers only its displayed evidence, never the session's writes.
  const commands = (entry.actions ?? []).filter((action) => action.name === "evidence"
    ? action.token === app.querySelector(".evidence-key")?.dataset.token : !entry.passive && !blockedByEdit(action));
  const listed = commands.filter((action) => action.name !== "delete");
  // Undo is the page's own entry, listed only while this page holds a live token; Delete stays last.
  const undo = !entry.passive && entry.shown && entry.actions && liveUndo() ? [{ name: "web:undo", label: `Undo: ${state.undo.label}`, hint: "undo the last lifecycle, group or read change", key: "z", enabled: true }] : [];
  const actions = entry.shown ? [...listed, ...undo, ...commands.filter((action) => action.name === "delete")].filter((action) => hit(action.label, action.hint)).map((action) => ({
    group: "actions", id: `a:${action.name}:${action.index ?? ""}`, label: action.label, hint: action.hint, key: action.key, reason: action.enabled ? undefined : action.reason,
    detail: action.name === "web:undo" && state.undo.sessionId !== entry.shown.id ? state.undo.title : undefined,
    danger: action.name === "delete",
    run: () => runAction(action, entry.shown),
  })) : [];
  const next = nextRequest();
  const go = [
    { group: "go", id: "go:next", label: "Next request", detail: next?.title, key: "]", reason: next ? undefined : route() || paneRequest() ? "No other requests" : "No requests", run: () => { closePalette(); openNextRequest(); } },
    { group: "go", id: "go:new", label: "New session", key: formLetters() ? undefined : "n", reason: state.stale ? "Reconnecting" : undefined, run: () => void openNewSession() },
    { group: "go", id: "go:board", label: "Board", key: "S", run: () => openView("board") },
    { group: "go", id: "go:usage", label: "Usage", key: "u", run: () => openView("usage") },
    { group: "go", id: "go:theme", label: "Theme…", key: formLetters() ? undefined : "t", words: "dark light colour color appearance", run: () => void openTheme() },
    { group: "go", id: "go:help", label: "Help", key: "?", run: openHelp },
  ].filter((item) => item && hit(item.label, item.detail, item.words));
  const previewed = previewRoute() ?? paneRequest()?.id;
  if (previewed && hit("Open conversation")) go.unshift({ group: "go", id: "go:conversation", label: "Open conversation", run: () => { const queue = queued(); closePalette(); openSession(previewed, undefined, queue); } });
  // The open conversation's prompts, as a local step: nothing is written or stamped.
  if (turnsBinding()) {
    const unavailable = editUnavailable();
    go.unshift(...[{ group: "go", id: "go:turns", label: "Jump to turn…", run: () => openTurns(entry) },
      ...unavailable === undefined ? [] : [{ group: "go", id: "go:fork-message", label: "Edit or fork from message…", reason: unavailable || undefined, run: () => openTurns(entry, "fork-message") }]].filter((item) => hit(item.label)));
  }
  const bound = turnsBinding();
  const original = bound && state.detail.data.card?.forkOf;
  const forks = bound ? forksOf() : [];
  go.unshift(...[
    original && { group: "go", id: `go:original:${original.id}:${original.piSessionId}`, label: "Go to original", detail: original.title, run: () => { closePalette(); void followLink(original, bound); } },
    forks.length > 0 && { group: "go", id: `go:fork:${forks.map((fork) => `${fork.id}:${fork.piSessionId}`)}`, label: forks.length === 1 ? "Go to fork" : "Go to fork…", detail: forks.length === 1 ? forks[0].title : `${forks.length} forks`,
      run: () => { if (forks.length > 1) { entry.turns = bound; enterStep(entry, "forks"); } else { closePalette(); void followLink(forks[0], bound); } } },
  ].filter((item) => item && hit(item.label, item.detail)));
  const filters = [
    ...FILTER_STATUSES.map((value) => ({ kind: "status", value })), ...FILTER_LIFECYCLES.map((value) => ({ kind: "lifecycle", value })),
    ...groupNames().map((value) => ({ kind: "group", value })),
  ].filter((filter) => hit(filterLabel(filter))).map((filter) => ({
    group: "filter", id: `f:${filter.kind}:${filter.value}`, label: filterLabel(filter), on: state.filters.some((applied) => sameFilter(applied, filter)),
    run: () => { toggleFilter(filter); renderPalette(); },
  }));
  // Only while something is deferred, or while the filter is on so it can be turned off.
  const later = rows().filter((row) => row.snooze?.deferred).length;
  const laterOn = state.filters.some((applied) => applied.kind === "later");
  if ((later || laterOn) && hit("Later")) filters.push({ group: "filter", id: "f:later", label: `Later · ${later}`, on: laterOn, run: () => { toggleFilter({ kind: "later", value: "" }); renderPalette(); } });
  if (hit(REPO_GROUPING)) filters.push({ group: "filter", id: "f:repo", label: REPO_GROUPING, key: "v", on: state.byRepo, run: toggleRepo });
  const typed = entry.text.trim();
  if (typed) filters.unshift({ group: "filter", id: "f:text", label: `Filter sessions by “${typed}”`, run: () => {
    if (!state.filters.some((applied) => sameFilter(applied, { kind: "text", value: typed }))) toggleFilter({ kind: "text", value: typed });
    entry.text = "";
    entry.input.value = "";
    entry.at = 0;
    entry.items = undefined;
    renderPalette();
  } });
  const sessions = query ? rows().filter((row) => matches(row, query)).map((row) => ({
    group: "sessions", id: `s:${row.id}`, label: row.title, detail: row.group, session: row, run: () => { closePalette(); openPreview(row.id); },
  })) : [];
  // Listed just above the filters, so they take Enter only when no session, action or Go entry matches; not before the
  // open session's actions are known, so a matching action never loses Enter to a prompt while they load.
  const prompts = query && (!entry.shown || entry.actions || entry.error) ? turnItems({ turns: entry.prompts }, hit).filter((item) => item.turn).map((item) => ({ ...item, group: "prompts" })) : [];
  // At rest the list is what can be done now; a search also finds the filters, and says why an action is off.
  // One the reader asked for elsewhere (`Rename…` in the summary) stays, with its reason.
  if (!query) return [...actions, ...go].filter((item) => !item.reason || item.id === entry.refused);
  // The better match leads, within its group and between the actions and Go.
  const [first, second] = [ranked(actions), ranked(go)];
  const swap = first.length && second.length && rank(second[0]) < rank(first[0]);
  const commandsFound = swap ? [...second, ...first] : [...first, ...second];
  // A command typed by its whole name leads the sessions that only mention it.
  const named = commandsFound.length && rank(commandsFound[0]) === 0 && !sessions.some((item) => rank(item) === 0);
  return [...(named ? [...commandsFound, ...sessions] : [...sessions, ...commandsFound]), ...prompts, ...filters];
}

/** Re-rendered on every page render while open: the open session's lifecycle or a new request can change an entry. */
function renderPalette() {
  const entry = state.palette;
  if (!entry) return;
  if (!settings.open || settings.getAttribute("aria-label") !== PALETTE) { state.palette = undefined; return; }
  // The palette acts on the conversation it was opened for; a replacement drops the step and reads its own actions.
  const row = entry.shown && rows().find((item) => item.id === entry.shown.id);
  if (entry.shown && (!row || !sameShown(shownTarget(row), entry.shown))) {
    const inStep = Boolean(entry.stepFocus);
    Object.assign(entry, { step: undefined, stepBody: undefined, stepFocus: undefined, turns: undefined, prompt: undefined, items: undefined, actions: undefined, shown: row && shownTarget(row) });
    entry.field.hidden = false;
    if (inStep) entry.input.focus();
    if (row) fetchActions(entry);
  }
  entry.list.tabIndex = KEYED_STEPS.has(entry.step) ? 0 : -1;
  if (entry.stepBody) {
    // The step owns the body; a live update leaves its field, its text and its focus alone.
    entry.field.hidden = true;
    if (entry.list.firstChild?.nextSibling !== entry.stepBody) {
      entry.key = undefined;
      entry.list.replaceChildren(h("p", { class: "label pal-head", role: "presentation" }, STEP_HEADINGS[entry.step]), entry.stepBody);
    }
    entry.items = [];
    entry.input.setAttribute("aria-activedescendant", "");
    const foot = desk.matches ? (TEXT_STEPS[entry.step] ? "Enter Submit · Esc Back" : "Esc Back") : "";
    if (entry.foot.textContent !== foot) entry.foot.textContent = foot;
    entry.foot.classList.remove("reason");
    return;
  }
  // Jump to turn keeps its pick by prompt, as earlier prompts arrive above it.
  const picked = PROMPT_STEPS.has(entry.step) && entry.at >= 0 ? entry.items?.[entry.at]?.id : undefined;
  // A fork link stays picked by its exact ends.
  const selected = entry.items?.[entry.at]?.id;
  const chosen = /^(?:fork|go:fork|go:original):/u.test(selected) ? selected : undefined;
  // Entries come and go with what is possible: the pick stays on its entry, not on its place. Before
  // the actions are in, an unmoved pick is no choice yet: it goes to the first of them.
  const held = !entry.step && (entry.listed === entry.actions || entry.at > 0) ? selected : undefined;
  const lost = Boolean(entry.items) && entry.at < 0 && !PROMPT_STEPS.has(entry.step);
  const items = paletteItems(entry);
  entry.items = items;
  entry.listed = entry.actions;
  const kept = picked ? items.findIndex((item) => item.id === picked) : entry.at < 0 ? Math.max(0, items.findIndex((item) => item.turn)) : -1;
  if (kept >= 0) entry.at = kept;
  entry.at = Math.max(0, Math.min(entry.at, items.length - 1));
  // One that is gone leaves nothing picked: Enter never takes its neighbour or its replacement.
  if (chosen ?? held) entry.at = items.findIndex((item) => item.id === (chosen ?? held));
  else if (lost) entry.at = -1;
  if (chosen && entry.at < 0 && !entry.step) entry.reason = FORK_CHANGED;
  const live = Boolean(row) && isLive(row);
  const key = JSON.stringify([entry.step === "restart" && live, items.map((item) => [item.id, item.label, item.detail, item.key, item.reason, item.on, item.hint, item.lead]), turnsCurrent(entry.turns), entry.at, entry.shown?.title, Boolean(entry.actions), entry.error, entry.step, state.filters.map(filterLabel)]);
  if (entry.key !== key) {
    entry.key = key;
    entry.chips.replaceChildren(...entry.step ? [] : filterChips(() => entry.input.focus()));
    const heading = (text) => h("p", { class: "label pal-head", role: "presentation" }, text);
    const nodes = [];
    const headings = { step: entry.step === "restart" ? `Restart ${entry.shown.title}` : STEP_HEADINGS[entry.step], actions: entry.shown?.title, go: "Go", prompts: `Your prompts in ${entry.promptsTitle}`, filter: "Filter", sessions: "Sessions" };
    let group;
    if (entry.shown && !entry.step && !entry.text.trim() && !entry.actions) {
      nodes.push(heading(entry.shown.title), h("p", { class: entry.error ? "pal-note receipt rejected" : "pal-note notice" }, entry.error ? `Actions unavailable · ${entry.error}` : "Loading actions…"));
    }
    items.forEach((item, index) => {
      if (item.group !== group) { group = item.group; nodes.push(heading(headings[group])); }
      const row = item.session;
      nodes.push(h("button", { class: `pal-item${entry.step === "forks" ? " fork" : ""}${item.reason ? " off" : ""}${item.danger ? " danger" : ""}`, type: "button", role: "option", id: `pal-${index}`, tabIndex: -1, title: item.hint,
        "aria-selected": String(index === entry.at), "aria-disabled": item.reason ? "true" : undefined,
        "aria-label": KEYED_STEPS.has(entry.step) ? item.label : undefined, "aria-keyshortcuts": KEYED_STEPS.has(entry.step) ? item.key : undefined,
        // A press keeps the caret in the field, so the phone's keyboard stays up.
        onpointerdown: (event) => event.preventDefault(),
        onclick: () => { entry.at = index; choose(entry, item); } },
        row && h("span", { class: `glyph${isFault(row) ? " fault" : row.attention ? " request" : isLive(row) ? " live" : ""}`, "aria-hidden": "true" },
          isFault(row) ? nerd.error : row.attention ? KIND_GLYPHS[row.attention.kind] : STATUS_GLYPHS[row.status]),
        item.turn && h("span", { class: "pal-lead" }, item.lead ?? ""),
        h("span", { class: item.turn ? "pal-label pal-prompt" : "pal-label" }, item.label),
        item.detail && h("span", { class: item.id === "go:next" ? "pal-detail request" : "pal-detail" }, item.detail),
        item.on && h("span", { class: "pal-on" }, nerd.ready, h("span", { class: "sr" }, " applied")),
        item.reason ? h("span", { class: "pal-why" }, item.reason) : item.key && h("kbd", { class: "pal-key" }, item.key)));
    });
    if (entry.step === "restart" && live) nodes.splice(1, 0, h("p", { class: "pal-note pal-warn" }, "It is working now. Either choice stops this turn."));
    if (entry.step === "archive") nodes.push(h("p", { class: "pal-note" }, "Ends failed and stopped subagents; Pi and running ones keep going."));
    if (entry.step === "later") nodes.push(h("p", { class: "pal-note" }, "Hides this request until then; it stays unread. A new request shows at once."));
    const prompts = PROMPT_STEPS.has(entry.step);
    if (prompts && !turnsCurrent(entry.turns)) nodes.push(h("p", { class: "pal-note notice" }, `Conversation changed · Open ${STEP_HEADINGS[entry.step]} again`));
    else if (prompts && !items.some((item) => item.turn)) nodes.splice(items.length ? 1 : 0, 0, h("p", { class: "pal-note notice" }, entry.text.trim() ? "No matching prompts loaded" : entry.step === "turns" ? "No prompts loaded" : "No editable messages loaded"));
    else if (entry.step === "forks" && (entry.at < 0 || !items.length)) nodes.push(h("p", { class: "pal-note notice" }, !items.length && entry.text.trim() ? "No matches" : FORK_CHANGED));
    else if (!items.length && (entry.actions || !entry.shown || entry.text.trim())) nodes.push(h("p", { class: "pal-note notice" }, "No matches"));
    entry.list.replaceChildren(...nodes);
    entry.list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }
  entry.input.setAttribute("aria-activedescendant", items[entry.at] ? `pal-${entry.at}` : "");
  entry.list.setAttribute("aria-activedescendant", KEYED_STEPS.has(entry.step) && items.length ? `pal-${entry.at}` : "");
  const foot = entry.reason ?? (desk.matches ? `↑↓ Move · Enter Run · Esc ${entry.step ? "Back" : "Close"}` : "");
  if (entry.foot.textContent !== foot) entry.foot.textContent = foot;
  entry.foot.classList.toggle("reason", Boolean(entry.reason));
}

// ---- views: the dashboard's board and usage, read only ----

const VIEW_TITLES = { board: "Board", usage: "Usage" };
const USAGE_PERIODS = [["24h", "24h"], ["7d", "7 days"], ["30d", "30 days"], ["90d", "90 days"], ["all", "All"]];
const CONFIG_USAGE = "https://github.com/masta-g3/pi-agent-hub/blob/main/docs/CONFIG.md#usage-snapshot";

/**
 * Open a view in its own history entry. The conversation it is opened from is kept as it was (detail, transcript,
 * replies shown before Pi records them, scroll), so Back, Esc, Close and the view's key return to it with its draft.
 */
function openView(view) {
  if (afterSheet(() => openView(view))) return;
  // A write in flight holds its conversation, as the direct keys do: its answer may open another screen.
  if (route() && (keyBusy || state.pending.has(childRoute() ?? route()))) return;
  if (pageView() === view) { closeView(); return; }
  // On a phone a chosen card covers the board it came from.
  if (view === "board" && boardPick()) { leavePick(); return; }
  if (!pageView() && !onBoard()) {
    // Tied to the history entry the view was opened from, so only a return to that entry restores it.
    const token = `${Date.now()}:${Math.random()}`;
    state.kept = route() && state.detail ? { token, id: viewKey(), detail: state.detail, chat: state.chat, sent: state.sent, expect: state.expect, y: window.scrollY } : undefined;
    if (state.kept) history.replaceState({ ...history.state, kept: token }, "", location.hash);
  }
  if (state.palette) closePalette();
  // The entry records whether the list sits right behind it, so the Inbox tab can step back to it.
  const fromInbox = location.hash === "" || location.hash === "#/" || location.hash === "#";
  history.pushState({ view: true, ...(fromInbox ? { fromInbox: true } : {}) }, "", `#/${view}`);
  onRoute();
}

/**
 * A tab's one destination: the list, or a view. From the list a view opens as `openView()` opens it, so Back returns;
 * from a view the tab replaces the view's history entry, so tabs never stack entries.
 */
function showView(view) {
  if (afterSheet(() => showView(view))) return;
  const now = pageView() ?? (route() ? undefined : "inbox");
  if (view === now) return;
  if (!pageView()) { if (view !== "inbox") openView(view); return; }
  // Inbox is the list, also for a view opened from a conversation or another view: one step back only when the list
  // opened this view, else the view's entry becomes the list.
  if (view === "inbox") {
    const { fromInbox, under } = history.state ?? {};
    if (fromInbox) { history.back(); return; }
    if (under?.fromInbox) { history.go(-1 - under.steps); return; }
    history.replaceState(null, "", "#/");
    onRoute();
    return;
  }
  // The replaced entry keeps its origin, so Back and the Inbox tab still lead where the first view came from.
  history.replaceState(history.state, "", `#/${view}`);
  onRoute();
}

/** Back to the screen the view was opened from: one history step when the view pushed it, else the list. */
function closeView() {
  if (afterSheet(closeView)) return;
  const { view, under } = history.state ?? {};
  if (view) { history.back(); return; }
  // From a chosen card, over the board's own entry too.
  if (under?.view) { history.go(-1 - under.steps); return; }
  history.replaceState(null, "", "#/");
  onRoute();
}

function viewBand(view, extra) {
  return h("header", { class: "band view-band" }, h("div", { class: "band-row" },
    brand(view), viewTabs(view), extra, searchKey(),
    h("button", { class: "view-close icon-btn", type: "button", "aria-label": `Close ${view}`, title: "Close (Esc)", onclick: closeView },
      icon(view === "usage" ? "back" : "close"))), staleBanner());
}

/** The view's sticky band sits above what else sticks and scrolls: its height is `--view-band-h`. */
const bandHeight = new ResizeObserver((entries) => { for (const { target } of entries) if (target.isConnected) document.documentElement.style.setProperty("--view-band-h", `${target.offsetHeight}px`); });

function renderView(view, listToo) {
  if (view === "board") {
    sync(app, [["band", JSON.stringify([state.stale, view, state.filters.map(filterLabel), pad.matches]), () => viewBand("board", filtering() && h("span", { class: "filter-chips board-chips", role: "group", "aria-label": "Filters" }, filterChips(undefined, { grouping: false })))],
      ["view", true, () => h("div", { class: "board-view" })]]);
    const band = app.hubParts.get("band").el;
    if (!band.hubSeen) { band.hubSeen = true; bandHeight.observe(band); }
    const root = app.hubParts.get("view").el;
    // The board and the pane patch apart: a snapshot never rebuilds the preview under a caret, nor a read the cards.
    sync(root, [
      // Beside the preview the board is a region, so the page keeps one main: the preview's.
      ["board", roomy.matches, () => { const board = h(roomy.matches ? "section" : "main", { class: "board", "aria-label": "Board" }); new ResizeObserver(() => fitLanes(board)).observe(board); listToo = true; return board; }],
      ["pane", true, roomy.matches && (() => h("div", { class: "board-pane" }))],
    ]);
    if (listToo) renderList(root.hubParts.get("board").el, syncBoard);
    const pane = root.hubParts.get("pane")?.el;
    if (!pane) return;
    const pick = boardPick();
    if (pane.hubPick !== pick) { pane.hubPick = pick; pane.hubParts = undefined; pane.replaceChildren(); pane.scrollTop = 0; }
    if (pick) syncPicked(pane, pick); else syncPane(pane);
  } else {
    const entry = state.usage;
    const chart = app.querySelector(".usage-bars input");
    const focused = chart === document.activeElement;
    sync(app, [["band", JSON.stringify([state.stale, view, entry.period, pad.matches]), () => viewBand("usage", periodKeys(entry))],
      ["usage", JSON.stringify([entry.period, entry.data ?? null, state.readFail?.id === "usage" ? state.readFail.text : ""]), () => usageView(entry, chart?.dataset.bucket)]]);
    if (focused && !chart.isConnected) app.querySelector(".usage-bars input")?.focus({ preventScroll: true });
  }
}

/** The board's lanes with the cards the filters leave, in the snapshot's order: one per workflow step, then Other active. */
function boardLanes() {
  const byId = new Map(rows().map((row) => [row.id, row]));
  return (state.snapshot?.board?.lanes ?? []).map((lane) => ({ ...lane,
    // Sentence case: the producer's step name with its first letter raised; the synthetic lane by its mark.
    name: lane.other ? "Other active" : titleCase(lane.title),
    cards: lane.sessions.map((id) => byId.get(id)).filter((card) => card && (!filtering() || passes(card, "active"))) }));
}

const signalMark = (glyph) => h("span", { class: "signal-mark" }, glyph);
const REQUEST_NAMES = { question: "question", blocked: "blocker", ready: "handoff" };
/** The requests of these cards by kind, each under the mark its card wears. */
const laneRequests = (cards) => ["question", "blocked", "ready"].map((kind) => [kind, cards.filter((card) => !turnFailed(card) && card.attention?.kind === kind).length])
  .filter(([, count]) => count).map(([kind, count]) => ["request", count, KIND_GLYPHS[kind], plural(count, REQUEST_NAMES[kind])]);
/** What a lane's cards say at a glance, only what there is, the least pressing last: what they ask, how many failed, finished the step or run. */
function laneSignals({ cards }) {
  const faults = cards.filter((card) => turnFailed(card) || !card.attention && isFault(card)).length;
  const done = cards.filter((card) => card.stepDone).length;
  const running = cards.filter(isLive).length;
  return [...laneRequests(cards), ["fault", faults, nerd.error, plural(faults, "fault")], ["done", done, nerd.ready, `${done} done`], ["live", running, nerd.running, `${running} running`]].filter(([, count]) => count);
}
const laneCount = ({ cards, count }) => cards.length < count ? `${cards.length}/${count}` : String(count);

function laneHead(lane) {
  return h("h2", { class: "lane-head", tabIndex: -1 }, h("span", { class: "lane-title", title: lane.name }, lane.name), " ", h("span", { class: "tier-count" }, laneCount(lane)), " ",
    h("span", { class: "lane-signals" }, laneSignals(lane).map(([kind, count, glyph, label]) => [" ", h("span", { class: `lane-signal ${kind}`, role: "img", "aria-label": label, title: label }, signalMark(glyph), " ", count)])));
}

/** A phone's step strip over the stacked lanes: a tap goes to a step; one with no cards only keeps its place. */
function stepStrip(lanes) {
  return h("nav", { class: "step-strip", "aria-label": "Steps" }, lanes.map((lane, index) => {
    const asks = laneRequests(lane.cards);
    return h("button", { type: "button", disabled: !lane.cards.length, "aria-label": [lane.name, plural(lane.cards.length, "session"), ...asks.map(([, , , label]) => label)].filter(Boolean).join(", "), onclick: () => {
      const head = app.querySelector(`.lane[data-lane="${index}"] .lane-head`);
      head.closest(".lane").scrollIntoView({ block: "start" });
      head.focus({ preventScroll: true });
    } }, h("span", { class: "strip-name" }, lane.other ? "Other" : lane.short || lane.name), h("span", { class: "strip-count" }, laneCount(lane), asks.map(([, count, glyph]) => [" ", h("span", { class: "lane-signal request" }, signalMark(glyph), " ", count)])));
  }));
}

/**
 * The dashboard's board: one lane per workflow step, then Other active across the full width. The snapshot gives the
 * lanes and their order; nothing here is stored or moved. Patched in place like the list; returns the cards it rebuilt.
 */
function syncBoard(root) {
  const lanes = boardLanes();
  const steps = lanes.filter((lane) => !lane.other);
  const empty = !state.snapshot ? "Loading sessions…" : !lanes.length ? "No workflow sessions are Active." : undefined;
  const section = (lane, index) => [`lane:${index}`, lane.name, () => h("section", { class: `lane${lane.other ? " other" : ""}`, "aria-label": lane.name, "data-lane": String(index) })];
  sync(root, [
    ["empty", empty, empty && (() => h("p", { class: "empty" }, empty))],
    ["strip", JSON.stringify(lanes.map((lane) => [lane.name, lane.short, laneCount(lane), laneRequests(lane.cards)])), !pad.matches && steps.length > 0 && (() => stepStrip(lanes))],
    // Without the pane, the receipt of the session just parked from its preview shows here.
    ["carried", JSON.stringify([state.carried, state.carried && receiptKey(state.carried.from)]), !roomy.matches && state.carried?.to === "pane" && state.receipts.has(state.carried.from) && (() => receiptLine(state.carried.from, true))],
    ["steps", true, steps.length > 0 && (() => h("div", { class: "lanes" }))],
    ...lanes.slice(steps.length).map((lane) => section(lane, steps.length)),
  ]);
  const grid = root.hubParts.get("steps")?.el;
  if (grid) sync(grid, steps.map(section));
  const rebuilt = [];
  const previewId = paneRequest()?.id;
  lanes.forEach((lane, index) => {
    const el = (lane.other ? root : grid).hubParts.get(`lane:${index}`).el;
    // A step nobody is on keeps its column and leaves the stack; one the filters emptied still says how many it holds.
    el.classList.toggle("empty-lane", lane.count === 0);
    el.classList.toggle("no-cards", !lane.cards.length);
    sync(el, [["head", JSON.stringify([laneCount(lane), laneSignals(lane)]), () => laneHead(lane)], ["cards", "ul", lane.cards.length > 0 && (() => h("ul"))]]);
    if (!lane.cards.length) return;
    const ul = el.hubParts.get("cards").el;
    sync(ul, lane.cards.map((card) => [`row:${card.id}`, "li", () => h("li")]));
    for (const card of lane.cards) {
      const li = ul.hubParts.get(`row:${card.id}`).el;
      const main = li.hubParts?.get("main")?.el;
      syncRow(li, rowParts(card, lane.other ? "other" : "step", undefined, card.id === previewId));
      if (li.hubParts.get("main").el !== main) rebuilt.push(li);
    }
  });
  fitLanes(root);
  return rebuilt;
}

/** The narrowest column that still reads, 180px at the default text size. */
const LANE_REM = 11.25;
/** Columns once every step has that width, empty ones included, so a column never moves as its step fills or empties; else a stack. */
function fitLanes(board) {
  const grid = board.querySelector(".lanes");
  if (!grid) return;
  const count = grid.children.length;
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  grid.classList.toggle("columns", grid.clientWidth + 0.5 >= count * LANE_REM * rem + (count - 1) * gap);
}

/** The period keys in the band: they change Spend, Models and Projects, never Limits. */
function periodKeys(entry) {
  return h("span", { class: "periods", role: "group", "aria-label": "Period" }, USAGE_PERIODS.map(([period, label]) => h("button", { class: "period", type: "button",
    "aria-pressed": String(entry.period === period), onclick: () => { if (entry.period !== period) { entry.period = period; if (state.readFail?.id === "usage") state.readFail = undefined; render(false); void loadUsage(); } } }, label)));
}

let usageToken = 0;
/** The session read's honest loading state, as the view `usage`: a newer read or Retry supersedes an older answer. */
async function loadUsage() {
  const entry = state.usage;
  const token = usageToken += 1;
  const slow = setTimeout(() => { if (token === usageToken && !state.readFail) readFailed("usage", "Still loading…", loadUsage); }, READ_WAIT_MS);
  try {
    const data = await getJson(`/api/usage?period=${entry.period}`);
    if (token !== usageToken) return;
    entry.data = data;
    if (state.readFail?.id === "usage") state.readFail = undefined;
    // A failed read keeps the last data; the period it was for still shows only its Limits.
  } catch (error) {
    if (token !== usageToken) return;
    if (pageView() === "usage") state.readFail = { id: "usage", text: `Could not load · ${error.message}`, retry: loadUsage };
  } finally { clearTimeout(slow); }
  if (pageView() === "usage") render(false);
}

/** The dashboard's Limits words for a pace (`renderLimits()` in src/tui/usage-view.ts), with its run-out clock time. */
function paceWords(window) {
  if (window.pace === "ahead") return `fast: runs out ≈ ${window.runOutAt ? clockTime(window.runOutAt) : "soon"}`;
  return window.pace === "under" ? "room to spare" : window.pace === "on" ? "on pace" : undefined;
}
/** As the dashboard's `resetTime()`: 24-hour time, with the weekday when more than a day away. */
const clockTime = (at) => new Intl.DateTimeFormat("en", { ...(at - Date.now() > 86_400_000 ? { weekday: "short" } : {}), hour: "2-digit", minute: "2-digit", hour12: false }).format(at);

const dollars = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One focus stop for the whole strip, with native range keys and a reading under the pointer. */
function spendChart({ buckets, period }, selected) {
  const max = Math.max(0, ...buckets.map((bucket) => bucket.cost));
  const label = (key) => period === "24h" ? new Date(Number(key)).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : key;
  const bars = buckets.map(({ key, endKey, cost }) => {
    const dates = `${label(key)}${endKey ? `–${label(endKey)}` : ""}`;
    const height = max ? Math.max(cost > 0 ? 1 : 0, Math.round(cost / max * METER_CELLS)) : 0;
    return h("i", { class: `h${height}`, title: `${period === "all" ? "Week of " : ""}${dates} · ${dollars(cost)}` });
  });
  const reading = h("span", { class: "spend-reading" });
  let current;
  const select = (index, date = buckets[index].key) => {
    if (bars[index] === current) return;
    current?.classList.remove("current");
    current = bars[index];
    current.classList.add("current");
    reading.textContent = current.title;
    slider.value = String(index);
    // The last bar follows the clock; an older reading follows its date as the window rolls forward.
    slider.dataset.bucket = index === bars.length - 1 ? "" : date;
    slider.setAttribute("aria-valuetext", current.title);
  };
  const slider = h("input", { type: "range", min: 0, max: bars.length - 1, "aria-label": "Spend", disabled: bars.length === 1,
    oninput: () => select(slider.valueAsNumber),
    onpointermove: (event) => {
      if (event.pointerType === "mouse" && !event.buttons) select(Math.min(bars.length - 1, Math.floor(event.offsetX * bars.length / slider.clientWidth)));
    } });
  // Align the native slider's first and last stops with the bar centres, not the plot's outer edges.
  slider.style.setProperty("--bucket-w", `${100 / bars.length}%`);
  const kept = buckets.findIndex(({ key, endKey = key }) => key <= selected && selected <= endKey);
  select(kept < 0 ? bars.length - 1 : kept, selected);
  return h("div", { class: "spend-chart" }, h("div", { class: "usage-bars" }, bars, slider),
    h("div", { class: "spend-axis" }, h("span", {}, label(buckets[0].key)), reading, h("span", {}, label(buckets.at(-1).endKey ?? buckets.at(-1).key))));
}

/** The dashboard's `u` as one column: Limits, Spend with one bar strip, Models, Projects, then when it was updated. */
function usageView(entry, selected) {
  const data = entry.data;
  const main = (...children) => h("main", { class: "usage" }, ...children);
  // A failed or slow read says why, with Retry, beside the data already shown.
  const fail = readState("usage")[2]?.();
  if (!data) return main(fail ?? h("p", { class: "notice" }, "Loading usage…"));
  if (!data.limits && !data.total) return main(h("p", { class: "notice" }, "No usage data. Install pi-accounts to publish it. ", h("a", { class: "link", href: CONFIG_USAGE, target: "_blank", rel: "noreferrer" }, "Usage snapshot")));
  const heading = (name, right) => h("h2", { class: "usage-head" }, h("span", {}, name), right);
  const table = (cls, head, items) => h("div", { class: "usage-table" }, h("table", { class: cls },
    h("thead", {}, h("tr", {}, head.map((label, index) => h("th", { scope: "col", class: index ? "num" : undefined }, label)))),
    h("tbody", {}, items.map((cells) => h("tr", {}, cells.map((cell, index) => index ? h("td", { class: "num" }, cell) : h("th", { scope: "row" }, cell)))))));
  const cost = (value) => value === null ? "—" : dollars(value);
  const limits = data.limits ?? [];
  // Spend, Models and Projects only for the chosen period; Limits ignore it.
  const current = data.period === entry.period;
  return main(
    fail,
    limits.length ? [heading("Limits"), h("div", { class: "usage-limits" }, limits.map((account) => account.windows.length ? account.windows.map((window, index) => h("div", { class: `usage-limit${window.left <= QUOTA_LOW ? " low" : ""}` },
      h("span", { class: "usage-account" }, index ? "" : `${account.stale ? "~" : ""}${account.label}`),
      h("span", { class: "usage-window mono" }, window.label),
      h("span", { class: "usage-meter", role: "img", "aria-label": `${window.left}% left` }, meter(window.left, 100, window.left <= QUOTA_LOW), h("span", { class: "count" }, `${window.left}% left`)),
      h("span", { class: "usage-reset muted" }, [window.resetAt && window.resetAt > Date.now() ? `resets in ${untilLabel(window.resetAt - Date.now())}` : undefined,
        paceWords(window)].filter(Boolean).join(" · "))))
      : h("div", { class: "usage-limit" }, h("span", { class: "usage-account" }, account.label), h("span", { class: "usage-reset usage-none muted" }, "No quota windows."))))] : undefined,
    data.total && !current && !fail ? h("p", { class: "notice" }, "Loading…") : undefined,
    data.total && current ? [
      heading("Spend", h("span", { class: "usage-spend-total" }, dollars(data.total.cost), data.total.savings !== undefined ? h("span", { class: "muted" }, ` · cache saved ${dollars(data.total.savings)}`) : undefined)),
      data.buckets.length > 0 && spendChart(data, selected),
      heading("Models"),
      data.models.length ? table("usage-models", ["", "messages", "input", "output", "cache", "cost"], data.models.map((row) => [row.name, String(row.messages), tokenCount(row.input), tokenCount(row.output), tokenCount(row.cache), cost(row.cost)]))
        : h("p", { class: "notice" }, "No usage in this period."),
      heading("Projects"),
      data.projectsUnavailable ? h("p", { class: "notice" }, "Not available for 24h")
        : data.projects.length ? table("usage-projects", ["", "sessions", "tokens", "cost"], data.projects.map((row) => [row.name, String(row.sessions), tokenCount(row.tokens), cost(row.cost)]))
        : h("p", { class: "notice" }, "No usage in this period."),
    ] : undefined,
    // The age ticks in the page (see the clock below); the route sends only the time.
    h("p", { class: "usage-foot muted" }, data.updatedAt !== undefined ? ["Updated ", h("span", { class: "usage-age", "data-at": String(data.updatedAt) }, ageSince(data.updatedAt))] : undefined,
      data.producers?.length ? `${data.updatedAt !== undefined ? " · " : ""}${data.producers.join(", ")}` : undefined));
}

// ---- render ----

/**
 * The list patches in place, so taps, typing and focus on unchanged rows survive. A focused control whose row was
 * rebuilt gets focus back by name, with its caret, or its row does.
 */
function renderList(root, syncRows = syncListView) {
  const active = document.activeElement;
  const focused = active?.dataset?.focus;
  const caret = focused && [active.selectionStart, active.selectionEnd];
  // The row that owns the focused control, read before the patch can remove it.
  const owner = active?.closest?.(".row")?.querySelector(".row-main")?.dataset.focus;
  const inside = Boolean(active) && root.contains(active);
  const top = root.scrollTop;
  const rebuilt = syncRows(root);
  root.scrollTop = top;
  // A key inside a card that is no longer open (a request above it took the open card) gives focus to its row, so
  // focus never falls to the page, where page keys would act.
  // A rebuilt row loses its focused control; a moved one loses focus too.
  if (inside && document.activeElement !== active && (focused || owner)) {
    const field = (focused && root.querySelector(`[data-focus="${CSS.escape(focused)}"]`)) || (owner && root.querySelector(`[data-focus="${CSS.escape(owner)}"]`));
    if (field) { field.focus({ preventScroll: true }); if (field.setSelectionRange && focused && field.dataset.focus === focused) field.setSelectionRange(...caret); }
  }
  if (!root.hubFit) {
    root.hubFit = true;
    let width = root.clientWidth;
    new ResizeObserver(() => { if (root.clientWidth !== width) { width = root.clientWidth; fitRows(root); } }).observe(root);
    fitRows(root);
  } else if (rebuilt.length) fitRows(root, rebuilt);
}

/**
 * The request the right pane shows with nothing open: the one the reader is working on (`state.paneHeld`: focus went
 * into the pane, or its form was touched) while it stays open, else the first in list order this page has not acted on.
 */
function paneRequest() {
  if (!paneOpen() || route()) return undefined;
  const open = requestRows();
  // The held request stays while it is outstanding, also once another surface defers it: a draft or note on it stays.
  const hold = state.paneHeld;
  const same = (row) => row.id === hold.id && row.piSessionId === hold.piSessionId;
  const held = hold && (hold.stay ? state.snapshot?.tiers.flatMap((tier) => tier.sessions).find(same) : open.find((row) => same(row) && row.attention.requestId === hold.requestId)
    ?? (hold.requestId ? rows().find((row) => same(row) && row.snooze?.deferred && row.snooze.requestId === hold.requestId) : undefined));
  // A hold ends with its request, or after a reply with its conversation, once that is parked, archived or gone: it never comes back to displace the first request.
  if (state.paneHeld && !held) state.paneHeld = undefined;
  return held ?? open[0];
}
/**
 * The reader engaged the pane's request: it stays until they answer it, leave the list's `#/`, or the request goes. `stay`,
 * from a reply on, holds the session without its request, until an answer, Mark read, a pick or Next request.
 */
const holdPane = (row, stay = Boolean(state.paneHeld?.stay && state.paneHeld.id === row.id && state.paneHeld.piSessionId === row.piSessionId)) => {
  const requestId = shownRequestId(row);
  const hold = state.paneHeld;
  // The same hold keeps its identity: Later lets go of the one it was chosen on.
  if (hold?.id !== row.id || hold.piSessionId !== row.piSessionId || hold.requestId !== requestId || hold.stay !== stay) state.paneHeld = { id: row.id, piSessionId: row.piSessionId, requestId, stay };
};

/** One selected Inbox workspace. It uses the bounded detail read and never reads conversation history. */
/** Finished calls shown under Now, as on the dashboard card; older ones fold under their own key. */
const RECENT_CALLS = 3;
/** Finished tool calls with their age, which the page's clock keeps current. */
function cardLog(entries) {
  return h("ul", { class: "card-log" }, entries.map((entry) => h("li", {},
    h("span", { class: "log-age", "data-at": String(entry.at) }, ageShort(entry.at)), h("span", { class: "log-text" }, entry.text))));
}

const TICKET_STATES = { done: "Committed", queued: "Queued", failed: "Failed", parked: "Parked" };

/** Every ticket in the orchestrator's order, so one that changes state keeps its place. */
function ticketList(tickets) {
  return h("ul", { class: "ticket-list" }, tickets.map((ticket) => {
    const [glyph, tone] = ticketMark(ticket);
    const slow = tone === "request" && ticket.stalled && !ticket.blocker && ticket.kind !== "parked";
    return h("li", {},
      h("span", { class: "muted", title: ticket.id }, h("span", { class: `glyph ${tone}`, "aria-hidden": "true" }, glyph), ` ${ticket.short}`),
      h("span", {}, ticket.title, ticket.commit && ` ${ticket.commit}`),
      h("strong", { class: tone }, slow && "Slow · ", TICKET_STATES[ticket.kind] ?? ticket.step ?? "Running", ticket.time && ` ${ticket.time}`),
      ticket.blocker && h("span", { class: "request" }, ticket.blocker),
      ticket.runner && h("span", { class: "request" }, `Runner ${ticket.runner}`));
  }));
}

/** The map stays inside the preview. Remember only disclosure and exact ids, never a runner or ticket snapshot. */
function syncTickets(root, session, run, target) {
  const memo = cardMemo(session.id);
  const binding = draftKey(session);
  if (memo.map?.binding !== binding) memo.map = { binding };
  const map = memo.map;
  const { summary, tickets, pr, stepOrder } = run;
  const { issues, queued } = summary;
  const selected = tickets.find(t => t.id === map.id);
  // A refresh may move the selected ticket under a folded group. Only an explicit collapse lets it go.
  if (!selected) map.id = undefined;
  else if (selected.kind === "done" || selected.kind === "queued") map[selected.kind] = true;
  const shown = tickets.filter(t => (t.kind !== "done" || map.done) && (t.kind !== "queued" || map.queued));
  const focus = root.contains(document.activeElement) && document.activeElement.dataset.focus;
  const pick = (id, collapse = false) => {
    map.id = collapse ? undefined : id;
    syncTickets(root, session, run, `ticket:${id}`);
  };
  const move = (by) => {
    const at = shown.indexOf(selected);
    const ticket = shown[at < 0 && by < 0 ? shown.length - 1 : at + by];
    if (ticket) pick(ticket.id);
  };
  const next = () => {
    const rest = shown.slice(shown.indexOf(selected) + 1);
    const problem = [...rest, ...shown].find(t => issues.includes(t.id));
    if (problem) pick(problem.id);
  };
  const toggle = (name) => {
    map[name] = !map[name];
    if (selected?.kind === name) map.id = undefined;
    syncTickets(root, session, run, `tickets:${name}`);
  };
  const keys = (event) => {
    if (!map.open || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const act = { j: () => move(1), k: () => move(-1), n: next, Escape: () => toggle("open") }[event.key];
    if (!act) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  };
  const fold = (name, text) => h("button", { type: "button", class: "fold-key", "data-focus": `tickets:${name}`,
    "aria-expanded": String(Boolean(map[name])), onclick: () => toggle(name) }, text);
  const openRunner = (id) => {
    state.runnerReturn = { hash: location.hash, held: state.paneHeld, map };
    helperFolds(`${session.id}/${id}`).add("conversation");
    openChild(session.id, id);
  };
  // Long or ambiguous producer vocabularies use the plain step, just as on a phone.
  const columns = stepOrder.length > 0 && stepOrder.length <= 6 && new Set(stepOrder).size === stepOrder.length && stepOrder.every(code => code.length <= 3);
  const markers = (ticket) => columns && h("span", { class: "ticket-steps", "aria-hidden": "true" },
    stepOrder.map(code => h("span", {}, !ticket ? code : ticket.code === code ? nerd.activeStep : "")));
  const row = (ticket) => {
    const [glyph, tone] = ticketMark(ticket);
    const name = TICKET_STATES[ticket.kind] ?? (ticket.blocker ? "Blocked" : ticket.stalled ? "Slow" : "");
    const known = columns && stepOrder.includes(ticket.code);
    const open = selected === ticket;
    return h("li", {}, h("button", { type: "button", class: "ticket-row", "data-ticket": ticket.id, "data-focus": `ticket:${ticket.id}`,
      "aria-expanded": String(open), onclick: () => pick(ticket.id, open) },
      h("span", { class: `glyph ${tone}`, "aria-hidden": "true" }, glyph),
      h("span", { class: "ticket-name" }, h("strong", {}, ticket.short), ticket.title && ` ${ticket.title}`),
      markers(ticket),
      h("span", { class: `ticket-state ${tone}` }, name, ticket.step && h("span", { class: known ? "ticket-code" : "" }, ` ${ticket.step}`), ticket.time && ` ${ticket.time}`)),
    open && h("div", { class: "ticket-info" },
      h("strong", {}, ticket.id), [TICKET_STATES[ticket.kind] ?? "Active", ticket.step, ticket.time].filter(Boolean).join(" · "),
      ticket.blocker && h("p", { class: "request" }, ticket.blocker), ticket.commit && h("p", {}, `Commit ${ticket.commit}`),
      ticket.runner && h("p", {}, `Runner ${ticket.runner}`), ticket.doing && h("p", {}, ticket.doing),
      ticket.runnerId && h("button", { type: "button", class: "btn", "data-focus": "tickets:runner", onclick: () => openRunner(ticket.runnerId) }, "Open runner")));
  };
  sync(root, [["tickets", JSON.stringify([run, map]), () => h("div", { class: "ticket-view", onkeydown: keys },
    h("div", { class: "ticket-head" }, h("strong", {}, `${run.done}/${tickets.length} committed`),
      pr && h("span", { class: pr.state === "checks-failed" ? "fault" : "muted" }, pr.label === "PR" ? "PR" : `PR ${pr.label}`, pr.state && ` ${pr.state.replace("-", " ")}`),
      fold("open", map.open ? "Hide ticket map" : "View ticket map")),
    !map.open ? ticketList(tickets) : [
      h("div", { class: "ticket-controls" },
        issues.length > 0 && h("button", { type: "button", class: "btn", "data-focus": "tickets:next", onclick: next }, "Next problem"),
        queued > 0 && fold("queued", `Queued (${queued})`), run.done > 0 && fold("done", `Committed (${run.done})`)),
      shown.length > 0 && h("ul", { class: "ticket-map", "aria-label": "Ticket map" },
        columns && h("li", { class: "ticket-axis", "aria-hidden": "true" }, markers()), shown.map(row)),
    ])]]);
  if (map.returning) {
    delete map.returning;
    target = selected ? `ticket:${selected.id}` : "tickets:open";
  }
  if (!target && (!focus || root.contains(document.activeElement))) return;
  const key = root.querySelector(`[data-focus="${CSS.escape(target || focus)}"]`) ?? root.querySelector(".fold-key");
  key.focus({ preventScroll: true });
  // Native focus scrolling cannot see the sticky band and reply dock. Include the details when they fit.
  const top = sessionRoot().querySelector(".band").getBoundingClientRect().bottom;
  const bottom = sessionRoot().querySelector(".dock").getBoundingClientRect().top;
  const box = (key.closest("li") ?? key).getBoundingClientRect();
  if (box.top < top) scrollSession(box.top - top);
  else if (box.bottom > bottom) scrollSession(Math.min(box.top - top, box.bottom - bottom));
}

/** A ticket's mark and tone, in the dashboard card's order. */
function ticketMark(ticket) {
  if (ticket.kind === "failed") return [nerd.failed, "fault"];
  if (ticket.kind === "parked" || ticket.blocker) return [nerd.blocked, "request"];
  if (ticket.kind === "done") return [nerd.ready, ""];
  if (ticket.kind === "queued") return [nerd.progressEmpty, "muted"];
  return ticket.stalled ? [nerd.stalled, "request"] : [nerd.running, "live"];
}

/** The preview's state in words: a request by its kind, a fault, else the session's own state. */
const CHILD_ASKS = { question: "asks", ready: "is ready", blocked: "is blocked" };
const PREVIEW_WORDS = { question: "Asks you", ready: "Ready", blocked: "Blocked" };
/** Helpers and waiting messages a preview shows before their count. */
const PREVIEW_HELPERS = 2;

/** The call in flight: its words, its age, and a key that opens its whole text in place. `memo.run` names the call left open. */
function runningCall(call, full, memo, lead) {
  const open = memo.run === call.at;
  const text = full && h("pre", { class: "run-text", hidden: !open, tabIndex: 0, "aria-label": "The whole call" }, full);
  const key = full && h("button", { class: "run-key", type: "button", "aria-label": "Show the whole call", "aria-expanded": String(open), onclick: () => {
    text.hidden = !text.hidden;
    memo.run = text.hidden ? undefined : call.at;
    key.setAttribute("aria-expanded", String(!text.hidden));
  } }, icon("right"));
  return h("div", {}, h("div", { class: "run-line" }, h("span", { class: "run-words" }, lead, h("span", { class: "live" }, call.text), " ", h("span", { class: "log-age", "data-at": String(call.at) }, ageShort(call.at))), key), text);
}

const stepWords = ({ at, of, label, done }) => `${at} of ${of}: ${label}${done ? ", complete" : ""}`;
/** What a working session or subagent does, under its one Now label. */
const nowParts = (session, { call, callText, now, step }, memo) => [
  ["running", JSON.stringify([call, callText]), call && (() => runningCall(call, callText, memo, "Running "))],
  ["words", JSON.stringify([session.wait, now]), (session.wait || now) && (() => h("span", {}, session.wait ? waitFact(session.wait) : now))],
  ["step", step, step && (() => h("span", { class: "muted" }, `Step ${step}`))],
].filter(([, , build]) => build);

/**
 * How far the work is, in one format on a preview and a subagent's page: the current step's nodes under its name, the
 * tasks with their meter and count, then its running subagents. A list with nothing open left takes no space. When the
 * active phase counts the same as the meter, only the meter says it, on a page that draws one (`metering`). When the
 * meter counts all the phases together, its count reads `in all`; any other pair stays as sent. `rest` is what Details holds of the step instead.
 */
function progressFacts(session, card, active, metering = true) {
  const list = !card?.run && card?.list?.items.length ? card.list : undefined;
  const open = list ? openItem(list.items) : -1;
  const ticket = session.orchestrator && !session.steps && list?.items.length === 1 && !(list.progress ?? session.progress) ? list.items[0].text : undefined;
  const over = open < 0 && !list?.after && (list?.progress ? list.progress.completed === list.progress.total : !list?.before);
  const listed = list && !ticket && !over ? list : undefined;
  // The producer's whole count stays while its current list is done and more is to come.
  const progress = card?.run ? undefined : list && !over ? list.progress ?? session.progress : session.progress;
  const metered = progress && (listed || progress.completed < progress.total) ? progress : undefined;
  const node = card?.nodeCount;
  const same = metering && metered && node?.phase && node.text === `${metered.completed}/${metered.total}`;
  const whole = !same && metered && node?.all?.completed === metered.completed && node.all.total === metered.total;
  const counted = same && card.stepper?.parts.findLast((part) => part.tone === "accent" && part.text.trim() === node.text);
  const stepper = !card?.run && card?.stepper && (counted ? { ...card.stepper, parts: card.stepper.parts.filter((part) => part !== counted) } : card.stepper);
  const item = ticket ?? list?.items[open]?.text;
  const doing = !card?.run && !session.stepDone && card?.doing && !(item && repeatsText(card.doing, [item])) ? card.doing : undefined;
  const helpers = card?.subagents.filter(isLive) ?? [];
  const helperLabel = helpers.length > 1 ? "Subagents" : "Subagent";
  const tasks = listed || metered;
  const label = listed ? listLabel(listed) : "Tasks";
  return {
    doing, step: Boolean(stepper), list: Boolean(listed),
    parts: [
      ["nodes", JSON.stringify(stepper), active && stepper && (() => stepperField(stepper))],
      ["tasks", label, tasks && (() => cardField(label))],
      ["ticket", ticket, ticket && (() => cardField("Ticket", ticket))],
      ["doing", doing, doing && (() => cardField("Doing", doing))],
      ["helper", helperLabel, helpers.length > 0 && (() => cardField(helperLabel, h("ul", { class: "fact-helpers" })))],
    ],
    // Now says the step's place where no named row does.
    rest: [(stepper || !active) && card?.step && cardField("Step", stepWords(card.step)), !active && stepper && stepperField(stepper)],
    drawTasks(value, memo) { taskLines(value, memo, { list: listed, open, session, active, progress: metered, whole: Boolean(active && stepper && whole) }); },
    drawHelpers(value, memo) { helperLines(value, memo, { helpers, all: card.subagents, unlisted: (session.runningSubagents ?? 0) - helpers.length, split: card.helperSplit }); },
  };
}

/** The key under a shortened list, which opens it in place and closes it again. */
function drawMoreKey(root, open, folded) {
  const key = root.querySelector(":scope > .tasks-key");
  if (!key) return;
  const label = open ? "Show fewer" : `Show ${folded} more`;
  if (key.textContent !== label) key.textContent = label;
  key.setAttribute("aria-expanded", String(Boolean(open)));
}

/** The running subagents: the first ones, or all of them with a nested one indented under the one that started it. */
function helperLines(root, memo, { helpers, all, unlisted, split }) {
  const folded = helpers.length - PREVIEW_HELPERS;
  const open = folded > 0 && memo.helpers;
  const shown = open ? helpers : helpers.slice(0, PREVIEW_HELPERS);
  const words = (child) => child.asks ?? (child.compacting ? "Compacting…" : child.doing ?? child.task ?? child.last);
  sync(root.querySelector(":scope > .fact-helpers"), shown.map((child) => {
    const depth = nesting(child, shown, all);
    return [child.id, JSON.stringify([childLabel(child), Boolean(child.asks), words(child), depth]), () => nestedItem({ class: "fact-helper" }, depth,
      h("span", {}, childLabel(child)), " ", words(child) && h("span", child.asks ? {} : { class: "muted" }, child.asks ? asksWords(child) : words(child)))];
  }));
  let foot = root.querySelector(":scope > .helpers-foot");
  if (!foot) root.append(foot = h("div", { class: "helpers-foot" }));
  sync(foot, [
    ["key", true, folded > 0 && (() => h("button", { class: "link-btn tasks-key helpers-key", type: "button", onclick: () => { memo.helpers = !memo.helpers; render(false); } }))],
    ["unlisted", unlisted, unlisted > 0 && (() => h("span", { class: "muted" }, `${unlisted} more not listed`))],
    ["split", split, split && (() => h("span", { class: "muted" }, split))],
  ]);
  drawMoreKey(foot, open, folded);
}

/** The meter and count, then the open item and, while it works, the next one; one key opens the producer's whole window and closes it. */
function taskLines(root, memo, { list, open, session, active, progress, whole }) {
  const items = list?.items ?? [];
  const next = open < 0 ? [] : items.slice(open, open + (active ? 2 : 1));
  const folded = items.length - next.length;
  const all = !folded || memo.tasks;
  const shown = all ? items : next;
  sync(root, [
    ["head", JSON.stringify([progress, whole, session.steps?.length, all && list?.head]), (progress || all && list?.head) && (() => h("div", { class: "list-head" },
      progress && [meter(progress.completed, progress.total), h("span", { class: "count" }, taskCount(progress, session), whole && " in all")], all && list?.head && h("span", { class: "muted" }, list.head)))],
    ["before", list?.before, all && list?.before > 0 && (() => h("div", { class: "muted" }, `${LIST_MARKS.done} ${list.before} earlier`))],
    ["items", JSON.stringify(shown), shown.length > 0 && (() => listItems(shown))],
    ["after", list?.after, all && list?.after > 0 && (() => h("div", { class: "muted" }, `${LIST_MARKS.pending} ${list.after} more`))],
    ["key", true, folded > 0 && (() => h("button", { class: "link-btn tasks-key", type: "button", onclick: () => { memo.tasks = !memo.tasks; render(false); } }))],
  ]);
  drawMoreKey(root, all, folded);
}

/** The value of one fact, by its part's name. */
const factValue = (root, name) => root.hubParts.get(name)?.el.querySelector(".card-value");
/** Fill the facts that change in place, so their keys keep focus. */
function drawWork(root, { nowLines, progress, waiting, memo }) {
  if (factValue(root, "now")) sync(factValue(root, "now"), nowLines);
  if (factValue(root, "tasks")) progress.drawTasks(factValue(root, "tasks"), memo);
  if (factValue(root, "helper")) progress.drawHelpers(factValue(root, "helper"), memo);
  waiting.draw(root);
}
/** The folds' keys, on one line. */
function drawFoldKeys(root, folds, opened, toggle) {
  sync(root, folds.map(([name, label]) => [name, label, () => h("button", { class: `fold-key ${name}-key`, type: "button", ...(name === "conversation" ? {} : { "aria-controls": `fold-${name}` }), onclick: () => toggle(name) }, label)]));
  for (const [name] of folds) root.hubParts.get(name).el.setAttribute("aria-expanded", String(opened(name)));
}

/** The agent's message as Markdown. Cut (`showSaid()`), about four lines and a key for the rest; `memo[name]` keeps it open. */
function saidSection(memo, label = "Latest message", name = "said", text = h("div", { class: "preview-copy md" })) {
  const key = h("button", { class: "link-btn said-key", type: "button", hidden: true, onclick: () => { memo[name] = !memo[name]; root.hubFit(); root.hubOpened?.(); } });
  const rest = h("p", { class: "notice said-rest", role: "status", hidden: true });
  const root = h("section", { class: "preview-said", "aria-label": label }, text, rest, key);
  root.hubRest = rest;
  root.hubText = text;
  root.hubFit = () => {
    const cut = root.hubCut && !memo[name];
    text.classList.toggle("short", Boolean(cut));
    key.hidden = !root.hubCut || !memo[name] && text.scrollHeight <= text.clientHeight + 1;
    key.textContent = memo[name] ? "Show less" : "Show full message";
    key.setAttribute("aria-expanded", String(Boolean(memo[name])));
  };
  // A link past the cut is never focused out of sight.
  text.addEventListener("focusin", () => { if (text.classList.contains("short")) { memo[name] = true; root.hubFit(); root.hubOpened?.(); } });
  new ResizeObserver(() => { if (root.isConnected) root.hubFit(); }).observe(text);
  return root;
}
function showSaid(root, message, writing, cut) {
  const shown = [message, writing];
  root.hubCut = cut;
  if (!root.hubShown || !sameKey(root.hubShown, shown)) patchMarkdown(root.hubText, ...(root.hubShown = shown));
  root.hubFit();
}

/**
 * The agent's message from the state, which cuts a long one. The rest is read once the page shows it whole: at rest, or
 * opened with its key.
 */
function showWords(root, session, memo, words, cut) {
  const whole = memo.whole = wholeOf(memo.whole, { text: words.lastMessage, at: words.lastMessageAt, writing: Boolean(words.writing) });
  const open = !cut || memo.said;
  root.hubOpened = whole && (() => render(false));
  if (whole && open && wantsWhole(whole, Date.now())) void loadWhole(session, memo);
  showSaid(root, whole?.text ?? words.lastMessage, Boolean(words.writing), cut);
  const partial = whole ? whole.partial : words.partial;
  const note = !open ? undefined : whole?.error !== undefined ? `Could not load the rest · ${whole.error}`
    : whole?.loading && whole.text === undefined ? "Loading the rest…" : partial ? "Still writing · The rest shows when the message is finished" : undefined;
  if (root.hubNote === note) return;
  root.hubNote = note;
  root.hubRest.hidden = !note;
  root.hubRest.replaceChildren(...(note ? [note] : []), ...(whole?.error === undefined || !open ? [] : [" ", h("button", { class: "link-btn", type: "button", onclick: () => { if (memo.whole) memo.whole.error = memo.whole.readAt = undefined; render(false); } }, "Retry")]));
}
async function loadWhole(session, memo) {
  const { whole } = memo;
  const current = () => memo.whole === whole;
  await readWhole(whole, Date.now, current, conversationReads(session));
  if (current()) render(false);
}

const agoSpan = (at) => h("span", { class: "ago", "data-at": String(at) }, agoText(at));

/** A session's own conversation, bound to the Pi and bridge this page shows. */
function conversationReads(session) {
  const expected = session.parentId ? new URLSearchParams(target(session)) : `expectedPi=${encodeURIComponent(session.piSessionId)}`;
  return {
    newest: async (since) => {
      const { session: row, conversation, unavailable } = await getJson(`${apiOf(session)}?${expected}${since === undefined ? "" : `&since=${encodeURIComponent(since)}`}`);
      if (!conversation) throw new Error(unavailable ?? "Session is not running");
      if (row.piSessionId !== session.piSessionId || row.instanceId !== session.instanceId) throw new Error("The conversation changed");
      return conversation;
    },
    before: (cursor, branchId) => getJson(`${apiOf(session)}/conversation?before=${encodeURIComponent(cursor)}&branch=${encodeURIComponent(branchId)}&${expected}`),
  };
}

/**
 * Read them through the conversation's own pages, for this preview's body (`memo`) alone: an answer that comes after the
 * turn changed finds `memo.earlier` replaced and is dropped.
 */
async function loadEarlierRows(session, memo, words, older = false) {
  const { earlier } = memo;
  if (earlier.loading) return;
  const { chat, turn } = earlier;
  Object.assign(earlier, { loading: true, error: undefined, older, seen: seenOf(words) });
  render(false);
  const read = conversationReads(session);
  try {
    await readEarlier(earlier, words, older, () => memo.earlier === earlier, {
      newest: async () => {
        const conversation = await read.newest(chat.revision === undefined ? undefined : `${chat.branchId}:${chat.revision}`);
        if (conversation.branchId !== turn.branchId) throw new Error("The conversation changed");
        return conversation.unchanged ? undefined : conversation;
      },
      before: (cursor) => read.before(cursor, turn.branchId),
    });
  } catch (error) { earlier.error = `Could not load · ${error.message}`; }
  finally {
    earlier.loading = false;
    if (memo.earlier === earlier) render(false);
  }
}

const seenOf = ({ turn }) => `${turn.messages} ${turn.drawings ?? 0} ${turn.questions ?? 0}`;

/** Open or fold them; they open at the newest ones, each closed. */
function toggleEarlier(session, memo, words) {
  const earlier = memo.earlier ??= newEarlier(words.turn);
  earlier.open = !earlier.open;
  earlier.row = undefined;
  showNewest(earlier, words);
  if (earlier.open) void loadEarlierRows(session, memo, words); else render(false);
}

/** The pressed row stays under the pointer while one above it closes, as far as the page can scroll back; at its top the row moves up. */
function keepRow(row, change) {
  const pane = row.closest(".board-pane") ?? window;
  const top = row.getBoundingClientRect().top;
  // A subagent's conversation open below would follow its end instead.
  const chat = childRoute() ? state.chat : undefined;
  if (chat) { chat.following = false; chat.hold = { id: "call", y: window.scrollY, quiet: !chat.hold || chat.hold.quiet }; }
  change();
  // Twice: a page that became shorter than its scroll is moved by the browser only with the first.
  for (let pass = 0; pass < 2; pass += 1) pane.scrollBy(0, row.getBoundingClientRect().top - top);
  if (chat?.hold) chat.hold.y = window.scrollY;
}

/** One earlier message: its age and title on a line. Opened, its whole text stands where the title was. */
function earlierRow(item, memo, id = item.id) {
  const head = h("button", { class: "earlier-head", type: "button", onpointerdown: (event) => event.preventDefault(), onclick: () => {
    const { earlier } = memo;
    keepRow(head, () => { earlier.row = earlier.row === id ? undefined : id; render(false); });
  } }, item.at !== undefined && h("span", { class: "log-age", "data-at": String(item.at) }, ageShort(item.at)), h("span", { class: "earlier-mark" }), h("span", { class: "earlier-title" }));
  return h("li", { class: "earlier-row" }, head);
}
/** An earlier questionnaire: your answer and what was asked on a line, and opened, each question with its options. */
function showEarlierQuestion(li, { exchange }, open) {
  const [head, body] = li.children;
  if (!li.hubTitled) {
    const { answer, question } = li.hubTitled = exchangeTitle(exchange);
    head.lastChild.replaceChildren(h("span", { class: "label" }, "Question"), " ", h("strong", {}, answer), ` · ${question}`);
  }
  li.classList.toggle("open", open);
  head.setAttribute("aria-expanded", String(open));
  if (!open) body?.remove(); else if (!body) li.append(h("div", { class: "earlier-asked" }, exchangeWhole(exchange)));
}
/** An earlier drawing: its title on a line, and opened, the drawing itself. A closed one stops. */
function showEarlierDrawing(li, { call, title = "Visual" }, open, draw) {
  const [head, body] = li.children;
  if (li.hubTitled !== title) head.lastChild.replaceChildren(h("span", { class: "label" }, "Visual"), " ", li.hubTitled = title);
  li.classList.toggle("open", open);
  head.setAttribute("aria-expanded", String(open));
  if (open && body && li.hubLook === shownLook) return;
  body?.remove();
  if (open) { li.hubLook = shownLook; li.append(draw(call, title)); }
}
function showEarlierRow(li, { text }, open) {
  const [head, body] = li.children;
  if (li.hubTitled !== text) head.lastChild.textContent = messageTitle(li.hubTitled = text);
  li.classList.toggle("open", open);
  head.setAttribute("aria-expanded", String(open));
  if (!open) { body?.remove(); return; }
  const copy = body ?? h("div", { class: "preview-copy md" });
  if (!body || li.hubText !== text) patchMarkdown(copy, li.hubText = text, false);
  if (!body) li.append(copy);
}

/** `repeats`: the request above already says the latest message. `drawn`: the drawings the page shows already, and how one in the list is drawn. Agent: when it spoke with the key to what it wrote before that since yours, then its latest message. They open between the two, oldest first. */
function syncAgent(root, session, memo, words, cut, drawn, repeats = false) {
  const count = words.turn ? words.turn.messages - 1 : 0;
  const pictures = drawn && words.turn?.drawings || 0;
  const questions = drawn && words.turn?.questions || 0;
  const folded = count + pictures + questions > 0;
  const earlier = folded && memo.earlier?.open ? memo.earlier : undefined;
  const age = words.lastMessageAt !== undefined;
  // The keys outlive a poll: they act on the words shown when they are pressed.
  root.hubWords = words;
  sync(root, [
    ["head", true, (folded || age) && (() => h("div", { class: "said-head" }))],
    ["earlier", true, earlier && (() => h("ul", { class: "earlier-said", "aria-label": "Earlier messages" }))],
    ["meta", words.lastMessageAt, earlier && !repeats && (() => h("p", { class: "said-meta" }, age && [agoSpan(words.lastMessageAt), " · "], "latest"))],
    ["said", true, !repeats && (() => saidSection(memo))],
  ]);
  const head = root.hubParts.get("head")?.el;
  if (head) sync(head, [
    ["age", [words.lastMessageAt, folded], age && !earlier && (() => h("p", { class: "said-meta" }, agoSpan(words.lastMessageAt), folded && " ·"))],
    ["key", true, folded && (() => h("button", { class: "fold-key earlier-key", type: "button", onpointerdown: (event) => event.preventDefault(), onclick: () => toggleEarlier(session, memo, root.hubWords) }))],
  ]);
  const toggle = head?.querySelector(".earlier-key");
  const held = [[count, "message"], [pictures, "visual"], [questions, "question"]].filter(([number]) => number).map(([number, word], at) => plural(number, at ? word : `earlier ${word}`));
  const label = `${earlier ? "Hide " : ""}${held.slice(0, earlier ? 1 : undefined).join(", ")}`;
  if (toggle && toggle.textContent !== label) toggle.textContent = label;
  toggle?.setAttribute("aria-expanded", String(Boolean(earlier)));
  if (!repeats) showWords(root.hubParts.get("said").el, session, memo, words, cut);
  if (!earlier) return;
  const { loading, error } = earlier;
  const said = earlierRows(earlier, words);
  const { older } = said;
  const rows = drawn ? withAsides(earlier, said, drawn.shown) : said.rows;
  const list = root.hubParts.get("earlier").el;
  const read = (more) => () => void loadEarlierRows(session, memo, root.hubWords, more);
  const onOlder = document.activeElement?.matches(".earlier-older") && list.contains(document.activeElement);
  sync(list, [
    ["older", true, older && (() => h("li", {}, h("button", { class: "link-btn earlier-older", type: "button", onclick: read(true) })))],
    ...rows.map((item) => { const id = item.id ?? `d:${item.call}`; return [`m:${id}`, true, () => earlierRow(item, memo, id)]; }),
    ["state", error ?? "", error ? () => h("li", { class: "muted" }, error, " ", h("button", { class: "link-btn", type: "button", onclick: read(earlier.older) }, "Retry"))
      : loading && !rows.length && (() => h("li", { class: "muted" }, "Loading…"))],
  ]);
  const more = list.querySelector(".earlier-older");
  if (more) {
    const said = loading && earlier.older ? "Loading…" : "Show older";
    if (more.textContent !== said) more.textContent = said;
    more.setAttribute("aria-disabled", String(Boolean(loading)));
  }
  for (const item of rows) {
    const id = item.id ?? `d:${item.call}`;
    const row = list.hubParts.get(`m:${id}`).el;
    if (item.call) showEarlierDrawing(row, item, earlier.row === id, drawn.draw); else if (item.exchange) showEarlierQuestion(row, item, earlier.row === id); else showEarlierRow(row, item, earlier.row === id);
  }
  // The last of them came: the key is gone, and the keyboard goes on from the first row.
  if (onOlder && !more) list.querySelector(".earlier-head")?.focus({ preventScroll: true });
  // The message that was the latest joins the list.
  if (!loading && !error && earlier.seen !== seenOf(words)) queueMicrotask(() => { if (memo.earlier === earlier) void loadEarlierRows(session, memo, words); });
}

/** What the reader is at: the control in focus, else the first part below the header once they scrolled. */
function previewPlace(body, header) {
  const pane = body.closest(".board-pane");
  const focus = document.activeElement;
  const box = focus?.getBoundingClientRect();
  // Not the key under a message or a list, which what it opens pushes down, nor a control scrolled out of view.
  const held = body.contains(focus) && focus !== body && !focus.matches(".said-key, .tasks-key") && box.bottom > header.getBoundingClientRect().bottom && box.top < innerHeight;
  // The smallest part: of the agent's words its message, and of the earlier ones the one being read.
  const parts = (el) => el.matches(".preview-facts, .agent-said, .earlier-said") ? [...el.children].flatMap(parts) : el.querySelector(":scope > .card-value > .agent-said") ? parts(el.querySelector(".agent-said")) : [el];
  const at = held ? focus
    : (pane ? pane.scrollTop : window.scrollY) > 0 ? [...body.children].flatMap(parts).find((el) => el.getBoundingClientRect().bottom > header.getBoundingClientRect().bottom) : undefined;
  const top = at?.getBoundingClientRect().top;
  return () => {
    // A ticket that changed is drawn again: its new row stands for the one that held the place.
    const now = !at || at.isConnected ? at : at.dataset.focus && body.querySelector(`[data-focus="${CSS.escape(at.dataset.focus)}"]`);
    const moved = now ? now.getBoundingClientRect().top - top : 0;
    if (moved) (pane ?? window).scrollBy(0, moved);
  };
}

/** A session nothing was said in yet: where it will work and with which model. */
const startBlock = ({ folders, branch }, session, card) => h("section", { class: "preview-start" },
  h("h2", { class: "preview-headline" }, "Ready for its first message"),
  h("div", { class: "card-fields" },
    cardField(folders.length > 1 ? "Folders" : "Folder", folders.map((folder) => h("div", { class: "path" }, folder))),
    branch && cardField("Branch", h("span", { class: "path" }, branch)),
    card.modelTag && cardField("Model", h("button", { class: "link-btn start-model", type: "button", "aria-haspopup": "dialog", onclick: () => openModels(session) }, [card.modelTag, card.thinking].filter(Boolean).join(" "), " ›"))));

/** A preview's and a helper page's status line: the state in words, since when it failed, its last activity and its model. */
function syncStatusLine(root, session, card, { interaction, asking, start, writable } = {}) {
  const attention = turnFailed(session) ? undefined : session.attention;
  const fault = isFault(session);
  // Pi's own times: the newer of the heartbeat's and the live bridge's. Unknown says nothing.
  const eventAt = session.status === "running" ? Math.max(card?.eventAt ?? 0, interaction?.eventAt ?? 0) : 0;
  const word = attention ? PREVIEW_WORDS[attention.kind] : asking ? PREVIEW_WORDS.question : fault ? LINE_WORDS[turnFailed(session) ? "failed" : "error"][0] : undefined;
  const failedAt = fault && !attention && card?.errorAt;
  sync(root, [
    ["state", [word ?? stateWord(session), fault, stateTone(session), Boolean(start)], () => start ? h("span", { class: "ro-seg ro-state" }, "New") : word ? h("strong", { class: `ro-state ${fault && !attention ? "fault" : "request"}` }, word) : stateSegment(session)],
    // A state word alone would not say what was cut off.
    ["cut-off", session.line?.kind === "interrupted" ? session.line.text : "", session.line?.kind === "interrupted" && !word && (() => h("span", { class: "ro-cut muted" }, " · ", session.line.text))],
    ["failed", failedAt || 0, failedAt && (() => h("span", { class: "ro-failed" }, " ", h("span", { class: "ago", "data-at": String(failedAt) }, agoText(failedAt))))],
    ["activity", true, eventAt > 0 && (() => h("span", { class: "ro-activity" }, h("span", { class: "ro-comma" }, ", "), "last activity ", h("span", { class: "ago" })))],
    modelPart(session, card, writable),
  ]);
  const active = root.querySelector(".ro-activity .ago");
  if (active && active.dataset.at !== String(eventAt)) { active.dataset.at = String(eventAt); active.textContent = agoText(eventAt); }
  fitReadout(root);
}

/**
 * The messages that wait in Pi, on a preview or a subagent's page: those that say more than `beside`, the rest under one
 * key, each with its key while Hub holds it, and the open edits. `draw` fills the field once it stands in `root`.
 */
function waitingField(session, queued, memo, beside) {
  const { edits, gone } = waitEditsOf(session, queued?.messages);
  const { lines } = queuedLines(queued, beside);
  const messages = queued?.messages ?? [];
  // Keep an open editor even when the reader collapses the list.
  for (const item of messages) if (edits.has(item.id) && !lines.includes(item)) lines.push(item);
  const hidden = messages.length - lines.length;
  if (!messages.length) memo.queueOpen = false;
  const expanded = hidden > 0 && memo.queueOpen;
  const more = queued?.more && `${queued.more} more not shown by Pi`;
  const editLine = (edit) => [`e:${edit.id}`, true, () => h("li", {}, waitEditor(edit))];
  const parts = [...gone.map(editLine), ...(expanded ? messages : lines).map((item, index) => edits.has(item.id) ? editLine(edits.get(item.id))
    : [item.id ? `q:${item.id}` : `q:${index}`, JSON.stringify(item), () => h("li", { class: "queued-message" }, h("span", { class: "queued-text" }, item.text), h("span", { class: "muted" }, QUEUED_SENT[item.delivery]), item.id && waitKey(session, item))]),
    ["toggle", true, hidden > 0 && (() => h("li", {}, h("button", { type: "button", class: "link-btn queue-toggle",
      onpointerdown: (event) => event.preventDefault(), onclick: () => { memo.queueOpen = !memo.queueOpen; render(false); } })))],
    ["more", more, more && (() => h("li", { class: "muted" }, more))]];
  return {
    part: ["queued", true, parts.some(([, , build]) => build) && (() => cardField("Queued", h("ul", { class: "preview-queued", "aria-label": "Waiting messages" })))],
    draw(root) {
      const list = root.querySelector(".preview-queued");
      if (!list) return;
      sync(list, parts);
      const toggle = list.querySelector(".queue-toggle");
      if (toggle) {
        toggle.setAttribute("aria-expanded", String(Boolean(expanded)));
        const label = expanded ? "Show fewer" : queuedRest(lines.length, hidden);
        if (toggle.textContent !== label) toggle.textContent = label;
      }
      updateWaitEditors(list);
    },
  };
}

function syncPreview(root, session, data, { passive = false, error } = {}) {
  // The same conversation and bridge whose request just left (an answer, Mark read): its text stays until the fresh read,
  // without the request's form, and every control waits for that read. Any other change shows nothing of the old read.
  const read = data?.session;
  const settling = Boolean(read) && paneBinding(read) !== paneBinding(session)
    && read.id === session.id && read.piSessionId === session.piSessionId && read.instanceId === session.instanceId;
  if (settling) data = { ...data, interaction: data.interaction && { ...data.interaction, pending: [], settling: true } };
  else if (data && paneBinding(read) !== paneBinding(session)) data = undefined;
  const attention = session.attention;
  const interaction = answerable(session, data);
  const card = data?.card;
  const blocked = state.pending.has(session.id) || state.stale || !data || settling;
  const open = session.canInteract && Boolean(interaction);
  const asking = showsForm(session, interaction);
  const fault = isFault(session);
  const resting = session.status === "idle" || session.status === "waiting";
  const project = session.group;
  const scope = session.ticketCount ? plural(session.ticketCount, "ticket") : session.ticketId;
  // What the project and the title do not say yet.
  const identity = [!session.repo?.same && session.repo?.label, scope, !session.ticketId && session.branch && `${nerd.worktree} ${session.branch}`].filter(Boolean).join(" · ");
  const hold = () => { if (passive) holdPane(session); };
  // Beside the board, the board's own band holds Search, the connection and the way back.
  const alone = root === app;
  sync(root, [
    ["head", JSON.stringify([passive, session.id, project, tileSlot(project), session.title, identity, state.stale, roomy.matches, sideOff, pad.matches]), () => h("header", { class: "band preview-band" },
      h("div", { class: "band-row" }, alone && !passive && backLink(), alone && sideOff && sideToggle(), h("h1", { class: "preview-id" },
        project && [tile(project), h("span", { class: "band-project", title: project }, project), " "],
        h("span", { class: "band-name-row" }, h("span", { class: "band-name", title: session.title }, session.title), identity && [" ", h("span", { class: "preview-identity" }, identity)])),
        h("span", { class: "open-slot" }), alone && searchKey()), alone && staleBanner(),
      h("div", { class: "readout preview-readout" }))],
    ["body", paneBinding(session), () => h("main", { class: "detail preview-body", id: "request-pane", onfocusin: hold, oninput: hold, onchange: hold })],
    // Not by request: one that arrives while the reader types a reply leaves the box and its focus.
    ["dock", [session.id, session.piSessionId, session.instanceId], () => { const held = () => dock.hubHold(); const dock = h("footer", { class: "dock preview-dock", onpointerdown: keepDockFocus, onfocusin: held, oninput: held, onchange: held }); dock.hubStrip = chipStrip(); return dock; }],
  ]);
  const header = root.hubParts.get("head").el;
  const readout = header.querySelector(".readout");
  const body = root.hubParts.get("body").el;
  const returnPlace = previewPlace(body, header);
  // The way in: in the header, on a phone the first row under it, so nothing that comes or goes moves it. The conversation
  // keeps how its preview was reached: the queue or the right pane, or a pick.
  const way = () => h("button", { class: "btn conversation-key primary", type: "button", onclick: () => openSession(session.id, undefined, queued()) }, "Conversation", !pad.matches && icon("right"));

  // This body is keyed by paneBinding. On external deferral keep only what the reader saw,
  // never a proof, a pending read or controls from the due handoff.
  const deferred = passive && state.paneHeld && session.snooze?.deferred && !attention && !interaction?.pending.length;
  if (passive && attention?.kind === "ready" && !interaction?.pending.length && !fault) body.hubHandoff = { title: attention.title, text: attention.text, recommendation: attention.recommendation };
  else if (!deferred) body.hubHandoff = undefined;
  const copy = attention ?? body.hubHandoff;
  const question = asking || attention?.kind === "question";
  const working = !copy && !question && !fault && (isLive(session) || Boolean(interaction?.writing));
  // The agent works or rests, and nothing asks, failed or was cut off: the page reads in the order things happened.
  const ordinary = !copy && !question && !fault && !session.turnEnd;
  const goal = session.subtitle ?? card?.goal;
  const outcome = !copy && resting && !working ? card?.lastOutcome : undefined;
  const headline = asking || ordinary ? undefined : copy?.title ?? copy?.text ?? outcome;
  // A failed poll must not collapse the page under the reader. The body belongs to this exact
  // session, bridge and request. Keep only its displayed text, never stale interaction controls.
  const lost = data?.unavailable && session.canInteract;
  const words = lost ? body.hubWords ?? {} : (({ lastPrompt, lastPromptAt, lastMessage, lastMessageAt, writing, turn, previousMessage, drawings }) => ({ lastPrompt, lastPromptAt, lastMessage, lastMessageAt, writing, turn, previousMessage, drawings }))(interaction ?? {});
  body.hubWords = words;
  const message = words.lastMessage;
  const previous = message ? undefined : words.previousMessage;
  const showMessage = message && ![headline, copy?.text, copy?.recommendation].includes(message);
  // Your latest prompt, unless it only repeats text this page already shows.
  const prompt = words.lastPrompt;
  const beside = [session.title, goal, card?.doing, headline ?? outcome, copy?.text, copy?.recommendation, ...(interaction?.pending ?? []).flatMap((request) => request.questions.map((item) => item.ask))];
  const showPrompt = prompt && !repeatsText(prompt, beside);
  // What is unfolded lives with this body: another request or conversation starts closed.
  const memo = body.hubMemo ??= { folds: new Set(), heights: new Map() };
  body.hubHold = hold;
  body.hubDrawings = { session: data?.session, branch: words.drawings?.branchId ?? words.turn?.branchId };
  const drawing = (call, title) => drawingPart(call, call, title, () => body.hubDrawings, memo.heights,
    (el, change) => { const back = el.isConnected && previewPlace(body, root.hubParts.get("head").el); change(); if (back) back(); });
  const drawings = (words.drawings?.calls ?? []).map(({ call, title }) => drawing(call, title));
  const drawn = { shown: new Set(words.drawings?.calls.map(({ call }) => call)), draw: (call, title) => drawing(call, title)[2]() };
  // Never kept through a failed read: a message that no longer waits must not stay.
  const waiting = waitingField(session, interaction?.queued, memo, [...beside, prompt, message]);
  // Nothing was said yet: the page says where the session will work, and there is nothing to read or to mark read.
  const unused = ordinary && resting && !working && !goal && !session.closure && !session.wait && !session.runningSubagents && !card?.lastOutcome && !card?.forkOf;
  const start = unused ? data?.start : undefined;
  // Until its read tells, a session without context in use is probably new: Conversation waits, so it never shows and goes.
  const wayIn = !start && !(unused && !data && !error && !session.contextUse?.tokens);
  sync(header.querySelector(".open-slot"), [["conversation", session.id, pad.matches && wayIn && way]]);
  syncStatusLine(readout, session, card, { interaction, asking, start, writable: true });
  const request = data && requestBlock(session, interaction, card, { canRead: session.unread && !start, blocked, preview: true });

  const promptAt = words.lastPromptAt;
  const you = ["you", [showPrompt ? prompt : "", promptAt], showPrompt && (() => cardField("You",
    promptAt !== undefined && h("p", { class: "said-meta" }, agoSpan(promptAt)), h("span", { class: "prompt-text", title: prompt }, prompt)))];
  const call = isLive(session) && !session.work?.compacting ? card?.running : undefined;
  // A call's whole text comes with the live read and names the call by its start; an older bridge leaves its short argument.
  const callText = call && (interaction?.call?.at === call.at ? interaction.call.text : call.detail);
  const silent = session.line?.kind === "stale" && titleCase(session.line.text);
  const now = !working || call ? undefined : silent || (session.work?.compacting ? "Compacting…" : interaction?.writing ? "Writing…"
    : interaction?.thinking ? "Thinking…"
    // Without a live bridge the page cannot tell writing from waiting.
    : session.status === "running" && interaction ? "Waiting for the model" : undefined);
  // A parent whose turn ended waits for its subagents: the work goes on.
  const active = working || Boolean(session.wait);
  const step = card?.step && stepWords(card.step);
  const progress = progressFacts(session, card, ordinary && active);
  const nowLines = active ? nowParts(session, { call: working && call, callText, now, step: progress.step ? undefined : step }, memo) : [];
  // At rest the note on what it did is in Details.
  const progressParts = progress.parts.filter(([name]) => name !== "doing" || active || !ordinary);
  const work = () => [
    ["running", JSON.stringify([call, callText]), working && call && (() => cardField("Running", runningCall(call, callText, memo)))],
    ["wait", JSON.stringify(session.wait), session.wait && (() => cardField("Now", waitFact(session.wait)))],
    ["now-words", now, now && (() => cardField("Now", now))],
    ...progressParts,
    ["step", step, step && (() => cardField("Step", step))],
  ];
  // One published before your message stands above it too.
  const outcomeBefore = !message && (words.lastPromptAt === undefined ? Boolean(previous) : card?.lastOutcomeAt <= words.lastPromptAt);
  const outcomePart = ["outcome", outcome, outcome && ![message, previous?.text].some((text) => text && repeatsText(outcome, [text])) && (() => cardField("Outcome", outcome))];
  // You and the agent, oldest first. What the agent said before your message stands above it, so it never reads as the answer.
  const timeline = () => [
    ["goal", goal, goal && (() => cardField("Goal", h("span", { class: "preview-goal" }, goal)))],
    ["before", true, previous && (() => cardField("Agent", h("div", { class: "agent-said" })))],
    ...(outcomeBefore ? [outcomePart] : []),
    you, ...drawings,
    ["agent", true, message && (() => cardField("Agent", h("div", { class: "agent-said" })))],
    ...(outcomeBefore ? [] : [outcomePart]),
    ["now", true, nowLines.length > 0 && (() => cardField("Now"))],
    runFact,
    ...progressParts, waiting.part,
  ];
  // The same block under a request, which its latest message can repeat.
  const talk = [you, ...drawings, ["agent", true, message && (showMessage || words.turn?.messages > 1 || words.turn?.drawings || words.turn?.questions) && (() => cardField("Agent", h("div", { class: "agent-said" })))]];
  const goalFact = ["goal", goal, goal && (() => cardField("Goal", goal))];
  // An orchestrator's tickets are its work: they follow the goal, what was said and what it does now.
  const runFact = ["run", true, card?.run && (() => h("section", { class: "preview-run", "aria-label": "Run" }))];
  const artifact = attention?.artifact;
  const proof = session.evidence && !spentRequest(session) ? session.evidence : undefined;
  // A subagent's request is answered on its own page: the reply box here writes to the parent.
  const childAsks = (session.children ?? []).filter((child) => child.attention);
  const asksPart = ["child-asks", JSON.stringify(childAsks), childAsks.length > 0 && (() => h("ul", { class: "child-requests", "aria-label": "Subagent requests" }, childAsks.map((child) => h("li", {},
    h("button", { class: "child-request", type: "button", onclick: () => openChild(session.id, child.id) },
      h("span", { class: "glyph request", "aria-hidden": "true" }, KIND_GLYPHS[child.attention]),
      h("span", { class: "one-line" }, h("strong", {}, `${childLabel(child)} ${CHILD_ASKS[child.attention]}`), child.asks && `: ${child.asks}`), h("span", { class: "child-open" }, "Open", icon("right")))))))];
  const leads = question || copy || fault;
  const leftPart = ["remaining", JSON.stringify(card?.remaining), card?.remaining && (() => remainingField(card.remaining))];
  const facts = [leftPart, ...(ordinary ? timeline() : question ? [...talk, runFact, waiting.part] : session.status === "error" ? [...talk, runFact] : copy ? [
    goalFact, ...talk, runFact, waiting.part,
  ] : [...(headline ? [goalFact] : []), ...talk, ...work(), runFact, waiting.part])].filter(([, , build]) => build);

  // Folds: their keys on one line, what they hold under it. A fold and its key keep their nodes while their contents refresh.
  const place = card && whereField(session, card);
  const extra = !card ? [] : [
    session.contextUse && cardField("Context", contextText(session.contextUse)),
    ...(ordinary ? progress.rest : [!card.run && card.stepper && stepperField(card.stepper)]),
    card.run ? card.doing && cardField("Doing", card.doing) : ordinary && !active && progress.doing && cardField("Doing", progress.doing),
    place.node,
    // What the page shows of the list, else the whole of it; a question and an error leave it out.
    !card.run && !question && session.status !== "error" && !(progress.list && facts.some(([name]) => name === "tasks")) && listField(card.list),
    // A preview has no bound conversation to leave from, so a fork's original is only named.
    card.forkOf && cardField("From", card.forkOf.title),
    card.subagents.length > 0 && helpersField(card),
    data.details && cardField("Status", detailsLine(data.details)),
    data.details?.hub && h("p", { class: "older-hub muted" }, data.details.hub),
  ].filter(Boolean);
  const folds = [
    ["commands", "Commands", card?.log.length > 0 && !question && !copy && session.status !== "error"],
    ["details", "Details", extra.length > 0],
  ].filter(([, , shown]) => shown);
  const opened = (name) => memo.folds.has(name) && folds.some((fold) => fold[0] === name);
  const fold = (name) => [`fold-${name}`, true, opened(name) && (() => h("div", { class: `preview-${name} fold-body`, id: `fold-${name}` }))];
  const quiet = card && !session.turnEnd && !working && !copy && !question && !fault && !goal && !headline && !message && !previous && !showPrompt && !session.closure && !facts.length;
  const lifecycle = card && lifecycleText(session, card);
  // The turn ended and Pi did not: a reply is all it takes.
  const again = session.turnEnd && open && !asking ? `Pi is still running. Reply to ${turnFailed(session) ? "try again" : "continue"}.` : undefined;
  const faultText = card?.error ?? (session.line?.tone === "fault" ? session.line.text : undefined) ?? "Session reported an error";
  sync(body, [
    ["conversation", session.id, !pad.matches && wayIn && (() => h("div", { class: "preview-open" }, way()))],
    ["lifecycle", lifecycle, lifecycle && (() => h("p", { class: "card-lifecycle muted" }, lifecycle))],
    ...(leads ? [] : [asksPart]),
    ["goal", goal ?? "", !ordinary && !copy && !question && !headline && goal && (() => h("p", { class: "preview-copy preview-goal" }, goal))],
    // Before an older request: the failure is what brought the session up.
    ["fault", faultText, fault && (turnFailed(session) || !copy && !question) && (() => h("p", { class: "pre preview-copy preview-fault" }, faultText))],
    ["go-on", again, again && (() => h("p", { class: "muted" }, again))],
    // A question has its form's look from the start, so nothing changes size when the form arrives.
    ["headline", [headline ?? "", question], headline && (() => question
      ? h("section", { class: "question" }, h("h2", { class: "ask pre preview-headline" }, headline))
      : h("h2", { class: "preview-headline" }, headline))],
    ["request-text", copy?.text ?? "", !asking && copy?.text && copy.text !== headline && (() => h("p", { class: "pre preview-copy" }, copy.text))],
    // What it is about, before the advice and the keys that decide on it.
    ["evidence", [artifact, proof?.token], copy && artifact && !question && session.status !== "error" && (() => evidenceFact(session, proof))],
    ["recommendation", copy?.recommendation ?? "", copy?.recommendation && (() => h("p", { class: "pre preview-copy preview-next" }, h("span", { class: "label" }, "Recommends"), ": ", h("span", {}, copy.recommendation)))],
    ["resume", blocked, session.status === "error" && !question && !reloading(session) && (() => h("div", {}, resumeKey(session, blocked, "btn")))],
    ["request", request?.tone, request?.parts.length > 0 && (() => h("section", { class: `block ${request?.tone ?? "request"}` }))],
    ...(leads ? [asksPart] : []),
    ["start", JSON.stringify([start, card?.modelTag, card?.thinking]), start && (() => startBlock(start, session, card))],
    ["quiet", true, quiet && !start && (() => h("p", { class: "card-quiet" }))],
    ["resume-stopped", blocked, data && !open && session.status === "stopped" && !question && !reloading(session) && (() => h("div", {}, resumeKey(session, blocked, "btn")))],
    ["facts", true, facts.length > 0 && (() => h("section", { class: "preview-facts timeline", "aria-label": "Facts" }))],
    ["error", error ?? "", error && (() => h("p", { class: "notice" }, error))],
    ["loading", String(Boolean(!data && !error)), !data && !error && (() => h("p", { class: "notice" }, "Loading…"))],
    ["folds", true, folds.length > 0 && !start && (() => h("div", { class: "preview-folds" }))],
    ...["commands", "details"].map(fold),
  ]);
  const part = (name) => body.hubParts.get(name)?.el;
  // Also at rest an orchestrator's message is cut, so its tickets stay near the top.
  const cut = active || !ordinary || Boolean(card?.run);
  if (part("request")) sync(part("request"), request?.parts ?? []);
  if (part("quiet")) { const text = quietLine(session); if (part("quiet").textContent !== text) part("quiet").textContent = text; }
  // Another turn, branch or bridge never shows the messages read for this one.
  if (memo.earlier && !(message && sameTurn(memo.earlier, words.turn))) memo.earlier = undefined;
  if (part("facts")) {
    sync(part("facts"), facts);
    const fact = (name) => factValue(part("facts"), name);
    // From before your message: no count, and cut, so it never pushes the rest away.
    if (fact("before")) syncAgent(fact("before").firstChild, session, memo.before ??= {}, { lastMessage: previous.text, lastMessageAt: previous.at }, true);
    if (fact("agent")) syncAgent(fact("agent").firstChild, session, memo, words, cut, drawn, !showMessage);
    if (card?.run) syncTickets(part("facts").hubParts.get("run").el, session, card.run);
    drawWork(part("facts"), { nowLines, progress, waiting, memo });
  }
  if (part("folds")) drawFoldKeys(part("folds"), folds, opened, (name) => { if (!memo.folds.delete(name)) memo.folds.add(name); render(false); });
  if (part("fold-commands")) sync(part("fold-commands"), [["log", JSON.stringify(card.log), () => cardLog(card.log)]]);
  if (part("fold-details")) sync(part("fold-details"), [["fields", JSON.stringify([card, session.contextUse, session.steps, session.orchestrator, data.details, ordinary, active]), () => h("div", { class: "card-fields" }, extra)]]);
  returnPlace();
  const dock = root.hubParts.get("dock").el;
  dock.hubHold = hold;
  syncSessionDock(dock, body, session, { interaction, unavailable: data?.unavailable, open, blocked, preview: true, passive, loading: !data, start });
  if (state.answerFocus === session.id && data) {
    state.answerFocus = undefined;
    const form = body.querySelector(".block .qform");
    if (form) focusChoiceOf(`${session.id}:${form.dataset.tool}`, form.hubPage, true);
  }
}

/** The passive desktop default: first request, held after engagement, with no route or open stamp. */
function syncPane(root) {
  const row = paneRequest();
  if (row) noteShown("pane", row.id);
  const carried = state.carried?.to === "pane" ? state.carried.from : undefined;
  if (!row) {
    const tiers = state.snapshot?.tiers ?? [];
    const replies = tiers.find((tier) => tier.tier === "needs-you")?.sessions.filter((session) => !session.attention).length ?? 0;
    const digest = ["Nothing needs you", ...(replies ? [`${plural(replies, "reply")} to read`] : []), ...tiers.filter((tier) => tier.tier !== "needs-you" && tier.sessions.length)
      .map((tier) => `${tier.sessions.length} ${fleetWord(tier.tier, tier.sessions.length)}`)].join(" · ");
    sync(root, [["idle", digest, () => h("main", { class: "detail idle pane-idle" },
      h("p", { class: "empty" }, digest), h("p", { class: "notice" }, h("kbd", {}, "]"), " Next request · ", h("kbd", {}, "n"), " New session"))],
      ["carried", JSON.stringify([carried, carried && receiptKey(carried)]), carried && state.receipts.has(carried) && (() => receiptLine(carried, true))]]);
    return;
  }
  const binding = paneBinding(row);
  const cached = state.paneDetail?.binding === binding ? state.paneDetail : undefined;
  if (!cached && state.paneDetail?.loading !== binding) queueMicrotask(() => loadPaneDetail(row));
  syncPreview(root, row, state.paneDetail?.data, { passive: true, error: cached?.error });
}

/** The chosen session's preview, on the page or beside the board. */
function syncPicked(root, id) {
  const row = rows().find((session) => session.id === id);
  if (row) syncPreview(root, row, state.detail?.data, { error: state.readFail?.id === row.id ? state.readFail.text : undefined });
  else sync(root, [["missing", id, () => h("main", { class: "detail" }, h("p", { class: "empty" }, state.snapshot ? "This session is no longer in the inbox." : "Loading sessions…"))]]);
}

let shownRoute;
let shownSplit;
let sideY = 0;
/** `listToo` is false for a change only the open session shows, so the list beside it is not rebuilt under a tap. */
function render(listToo = true) {
  // A subagent's view is its own screen; the list and its open row stay on the parent.
  const id = viewKey();
  const view = pageView();
  const screen = view ? `view:${view}` : previewRoute() ? `preview:${id}` : id;
  const beside = split();
  document.body.classList.toggle("view-board", view === "board");
  document.body.classList.toggle("on-child", Boolean(childRoute()));
  // The right pane shows a request by itself: its form has not taken `n` and `t` (`formLetters()`).
  document.body.classList.toggle("unpicked", !screen || (boardPane() && !route()));
  let restore;
  if (beside !== shownSplit) {
    shownSplit = beside;
    if (!beside) sideY = side.scrollTop;
    document.body.classList.toggle("split", beside);
    side.hubParts = undefined;
    side.replaceChildren();
    // An open session stays as it is: its reply box keeps focus and caret. Only the list changes place.
    if (!screen) { app.hubParts = undefined; app.replaceChildren(); }
    shownHeight = 0;
    listToo = true;
    if (beside) { renderList(side); side.scrollTop = sideY; }
  }
  if (screen !== shownRoute) {
    listToo = true;
    // The list keeps its place across a visit to a session or a view. Beside the chat it has its own scroll.
    if (beside) restore = undefined;
    else if (!shownRoute) state.listY = window.scrollY;
    else if (!screen) restore = state.listY;
    if (view === "board") restore = history.state?.y;
    shownRoute = screen;
    app.hubParts = undefined;
    app.replaceChildren();
    shownHeight = 0;
    window.scrollTo(0, 0);
  }
  // The sheet sits outside the rebuilt page, so a lost connection disables its submit here.
  const submit = settings.querySelector(".new-submit");
  if (submit) submit.disabled = !submit.hubReady();
  showCount();
  if (beside && listToo) renderList(side);
  if (view) {
    renderView(view, listToo);
    if (restore !== undefined) window.scrollTo(0, restore);
  }
  else if (previewRoute()) syncPicked(app, id);
  else if (id) renderDetail();
  else if (beside) syncPane(app);
  else {
    renderList(app);
    if (restore !== undefined) window.scrollTo(0, restore);
  }
  renderModels();
  renderPalette();
}

/** A session opened from the list marks its history entry, so its Back button can step back to that list. */
function openFromList(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openListHref(event.currentTarget.getAttribute("href"));
}

/** Enter on the row already previewed opens its conversation; the first Enter is the link's own click. A held key stops there. */
function enterFromList(event) {
  if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (event.repeat) { event.preventDefault(); return; }
  const id = previewIn(event.currentTarget.getAttribute("href"));
  if (!id || id !== previewRoute()) return;
  event.preventDefault();
  openSession(id);
}

/**
 * A mouse's double-click in the list or on the board beside the preview opens the conversation its first click
 * previewed. Counted here, not with `dblclick`: that click rebuilds the row's link, and a list that re-orders before the
 * second click puts another row under the pointer, for which browsers send no `dblclick`.
 */
function doubleOpens(root, rows, beside) {
  let pointer;
  let pick;
  root.addEventListener("pointerdown", (event) => { pointer = event.pointerType; });
  root.addEventListener("mousedown", (event) => {
    // A live update can swallow the first click: an earlier row must not stand in for it.
    if (event.detail < 2) pick = undefined;
    // The second press would select a word of the title.
    else if (event.target.closest(rows)) event.preventDefault();
  }, true);
  root.addEventListener("click", (event) => {
    if (event.detail < 2) { pick = previewIn(event.target.closest(rows)?.getAttribute("href") ?? ""); return; }
    if (!pick || pointer !== "mouse" || !beside() || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.detail === 2) openSession(pick);
  }, true);
}
doubleOpens(side, ".row-main", split);
doubleOpens(app, ".board .row-main", boardPane);

function openListHref(href) {
  if (afterSheet(() => openListHref(href))) return;
  const preview = previewIn(href);
  if (preview) { openPreview(preview); return; }
  const chat = CHAT_ROUTE.exec(href)?.[1];
  if (chat) openSession(chat);
}

/** Open parent's step back clears the queue flag of the parent's entry it lands on (that hash only); browser Back keeps it. */
let leaveQueue;
let routed = location.hash;    // the address the screen was last drawn for
function onRoute(seed) {
  clearTimeout(leavingPick);
  leavingPick = undefined;
  leavingChild = undefined;
  // An address or a history entry can name a session that has left the board since.
  if (pickGone()) { leaveGone(); return; }
  const from = goneFrom;
  goneFrom = undefined;
  if (leaveQueue) { if (location.hash === leaveQueue) keepIntent(false); leaveQueue = undefined; }
  // A notification tap becomes the list plus a one-time intent; any other route lets a waiting intent go.
  const alerted = takeAlert();
  takeDrawing();
  routed = location.hash;
  if (!alerted) alertIntent = undefined;
  state.alertNote = undefined;
  viewGeneration += 1;
  // Only for the helper that Next or Previous leads to, set after this.
  state.helperFocus = undefined;
  leaveEdit();
  paneDetailToken += 1;
  state.paneDetail = undefined;
  const id = viewKey();
  // Back from a view to the conversation it was opened from: that conversation as it was left.
  const kept = !previewRoute() && id && state.kept?.id === id && history.state?.kept === state.kept.token ? state.kept : undefined;
  // Kept until the reader is back on that conversation or on the list, so a card opened from the board and Back keep it.
  if (kept || (!id && !pageView())) state.kept = undefined;
  if (kept || previewRoute() || state.expect?.id !== id) state.expect = kept?.expect;
  state.detail = kept ? kept.detail : id && seed?.id === id ? seed : id ? { id } : undefined;
  // The transcript and unrecorded replies belong to the screen that was left.
  state.chat = kept?.chat;
  state.sent = kept?.sent ?? [];
  state.earlier = false;
  state.readFail = undefined;
  // A receipt carried by act and advance belongs to the screen it landed on; leaving the list's pane lets go of its request.
  state.carried = from ? { from, to: "pane" } : undefined;
  state.paneHeld = undefined;
  // Back from a runner restores even a passive preview. paneRequest still checks that the request is outstanding.
  if (!childRoute() && state.runnerReturn) {
    const { hash, held, map } = state.runnerReturn;
    state.runnerReturn = undefined;
    if (hash === location.hash) { state.paneHeld = held; map.returning = true; }
  }
  // A new route leaves any sheet's entry behind it: close without stepping back.
  sheetPushed = false;
  if (settings.open) closeDialog();
  state.sheet = undefined;
  // The palette acts on the session it was opened for; another screen closes it.
  if (state.palette) closePalette();
  if (state.models) closeModels();
  if (state.subs) closeSubs();
  if (state.waitMenu) closeWaitMenu(false);
  state.subsAfter = undefined;
  render();
  if (kept && !atEnd()) window.scrollTo(0, kept.y);
  if (id) void loadDetail();
  if (pageView() === "usage") void loadUsage();
  if (alerted) void resolveAlert();
}

// ---- notifications ----

const settings = document.getElementById("settings");

function keyBytes(base64url) {
  const text = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

async function pushSubscription() {
  const registration = await navigator.serviceWorker.getRegistration();
  return registration?.pushManager.getSubscription();
}

async function postPush(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}`);
}

/**
 * This device's alert choice as Hub stored it: `all`, `asks` (questions and blockers) or `off`. A browser subscription
 * Hub no longer has reads as off with `lost`, and choosing again registers that same subscription without a prompt.
 */
async function alertChoice() {
  const subscription = await pushSubscription();
  if (!subscription) return { mode: "off" };
  const response = await fetch("/api/push/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: subscription.endpoint }) });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}`);
  const { mode } = await response.json();
  return mode === "off" ? { mode, lost: true } : { mode };
}

/**
 * Store a choice for this device. `permission` is the prompt the tap started: iOS accepts the request only directly
 * inside the tap, so the caller asks before any await, and only when the browser has no subscription. Off removes Hub's
 * record first, so a failed write leaves the device as it was.
 */
async function setAlertChoice(mode, permission) {
  if (mode === "off") {
    const subscription = await pushSubscription();
    if (!subscription) return;
    await postPush("/api/push/unsubscribe", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
    return;
  }
  if (permission && await permission !== "granted") throw new Error("Notifications are blocked for Hub in this device's settings");
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const key = keyBytes((await getJson("/api/push/key")).key);
  let subscription = await registration.pushManager.getSubscription();
  // A subscription made for keys Hub no longer has (its file was deleted) cannot deliver: replace it, without a prompt.
  const bound = subscription?.options?.applicationServerKey;
  if (subscription && !(bound && key.length === bound.byteLength && new Uint8Array(bound).every((byte, at) => byte === key[at]))) {
    await subscription.unsubscribe();
    subscription = undefined;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await postPush("/api/push/subscribe", { ...subscription.toJSON(), mode });
}

let sheetToken = 0;
settings.addEventListener("close", () => {
  // The event comes a task after the close: a sheet opened since then is not the one that closed.
  if (settings.open) return;
  sheetToken += 1; state.sheet = undefined;
  endPreview();
  // However it closed (Close, Esc, a tap outside, a drag), its history entry goes with it.
  leaveSheet();
  const palette = state.palette;
  state.palette = undefined;
  if (state.models?.host === "sheet") state.models = undefined;
  if (state.waitMenu?.host === "sheet") state.waitMenu = undefined;
  if (state.subs?.host === "sheet") state.subs = undefined;
  // The browser returns focus to the opener; a render may have replaced it, so find it again by name.
  if (palette?.opener && (!document.activeElement || document.activeElement === document.body || settings.contains(document.activeElement))) {
    const el = palette.opener === "list-find" ? document.querySelector("#side .band .find, #app .band:not(.chat-band) .find")
      : palette.opener === "chat-find" ? document.querySelector(".chat-band .find") : document.querySelector(`[data-focus="${CSS.escape(palette.opener)}"]`);
    el?.focus({ preventScroll: true });
  }
});

// A press and release outside the sheet closes it. A drag that began inside, such as a text selection, does not.
const outsideSheet = (event) => {
  const box = settings.getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
};
let pressedOutside = false;
settings.addEventListener("pointerdown", (event) => { pressedOutside = outsideSheet(event); });
settings.addEventListener("click", (event) => {
  const close = pressedOutside && outsideSheet(event);
  // A key press on a button is a click at 0,0: it must not count as outside later.
  pressedOutside = false;
  if (close) leaveSheet();
});

/**
 * Sheet history has one owner. Opening a sheet or the palette pushes one entry marked `sheet` on the current route;
 * another sheet replacing it reuses that entry. Back off the entry closes the sheet (`popstate`; the route did not
 * change, so no `hashchange` runs and the chat stays as it is). Closing any other way consumes the entry once through
 * `leaveSheet()`, and a navigation from inside a sheet waits for that step back, so a late back never undoes it.
 */
/** The dialog's own close; everything else closes a sheet through `leaveSheet()`. */
const closeDialog = () => settings.close();
let unloading = false;
window.addEventListener("pagehide", () => { unloading = true; });
window.addEventListener("pageshow", () => { unloading = false; });
let sheetHash;                 // the address that entry belongs to
let sheetPushed = false;       // the current history entry is this page's sheet entry
let backPending = false;       // a `history.back()` that consumes it is in flight
let afterBack;                 // a navigation waiting for that back
let backTimer;                 // the bound on that wait
/**
 * A browser can swallow a back (no `popstate`): after this long the wait ends. A same-page back lands within a task or
 * two, so the bound only meets a swallowed one; the entry it left then loses its mark and is an ordinary route entry.
 * A back that was only slow and lands after the bound steps the reader back one in-app entry: recoverable with
 * Forward, never a trap. The page does not guess which Back was the late one.
 */
const BACK_WAIT_MS = 600;
const inSheetEntry = () => sheetPushed || backPending;
/** A navigation while a sheet's entry is current or being stepped off: run it once the step back has landed. */
const afterSheet = (run) => { if (!inSheetEntry()) return false; leaveSheet(run); return true; };

function pushSheetEntry() {
  history.pushState({ ...history.state, sheet: true }, "", location.href);
  sheetPushed = true;
  sheetHash = location.hash;
}

/** Close the sheet and consume its entry, then run `then` (a navigation) once the route is back where the sheet opened. */
function leaveSheet(then) {
  if (settings.open) closeDialog();
  // A page on its way out closes its dialog too: stepping back then would undo the navigation that is leaving.
  if (sheetPushed && history.state?.sheet && !unloading) {
    sheetPushed = false;
    backPending = true;
    afterBack = then;
    history.back();
    backTimer = setTimeout(backLanded, BACK_WAIT_MS);
    return;
  }
  sheetPushed = false;
  if (backPending) { if (then) afterBack = then; return; }
  then?.();
}

/** The sheet's step back landed, or its wait ran out: run the queued navigation, once. */
function backLanded() {
  clearTimeout(backTimer);
  if (!backPending) return;
  backPending = false;
  if (history.state?.sheet) { const { sheet: _, ...rest } = history.state; history.replaceState(rest, "", location.href); }
  const run = afterBack;
  afterBack = undefined;
  if (run) run();
  // A sheet opened while the back was in flight gets its own entry now.
  else if (settings.open && !sheetPushed) pushSheetEntry();
}

window.addEventListener("popstate", () => {
  const refiltered = writeFilters();
  stepOffSheet();
  // Between entries with other filters a browser may send no `hashchange`: the screen follows the address here.
  if (refiltered && location.hash !== routed) onRoute();
});
function stepOffSheet() {
  if (backPending) { backLanded(); return; }
  // Back (or Forward) off the sheet's entry closes it; `hashchange` owns any change of route.
  if (sheetPushed && !history.state?.sheet) {
    sheetPushed = false;
    // A step inside the sheet (the folder browser) goes back to the sheet's first view, which gets the entry again.
    const step = settings.open && location.hash === sheetHash && settings.lastElementChild?.hubBack;
    if (step) { step(); pushSheetEntry(); } else if (settings.open) closeDialog();
  }
}

// A reload on a sheet's entry shows the route without the sheet and steps back off the entry, so no dead Back is left.
if (history.state?.sheet) { backPending = true; history.back(); backTimer = setTimeout(backLanded, BACK_WAIT_MS); }

/**
 * A downward drag on a sheet's grabber past a threshold closes it; less springs back. Only the grabber takes the
 * gesture (`touch-action: none` there), so the sheet's body keeps its native scroll.
 */
function grabber() {
  const el = h("div", { class: "grabber", "aria-hidden": "true" }, h("span", { class: "grabber-bar" }));
  let from;
  const settle = () => { from = undefined; settings.classList.remove("dragging"); settings.style.transform = ""; };
  el.addEventListener("pointerdown", (event) => { from = event.clientY; el.setPointerCapture(event.pointerId); settings.classList.add("dragging"); });
  el.addEventListener("pointermove", (event) => { if (from !== undefined) settings.style.transform = `translateY(${Math.max(0, event.clientY - from)}px)`; });
  el.addEventListener("pointerup", (event) => {
    if (from === undefined) return;
    const far = event.clientY - from > Math.min(120, settings.offsetHeight / 4);
    settle();
    if (far) leaveSheet();
  });
  el.addEventListener("pointercancel", settle);
  return el;
}

/**
 * One bottom sheet at a time; its body is rebuilt by `build` and is the dialog's last child, after its grabber (none
 * on the full-screen palette). Returns a check that is true while this sheet stays open.
 */
function openSheet(name, build) {
  const fresh = settings.getAttribute("aria-label") !== name || !settings.open;
  if (fresh) sheetToken += 1;
  const token = sheetToken;
  // One layer: another sheet replaces the palette.
  if (name !== PALETTE) state.palette = undefined;
  if (name !== THEME) endPreview();
  settings.setAttribute("aria-label", name);
  settings.replaceChildren(...name === PALETTE ? [] : [grabber()], build());
  if (!settings.open) settings.showModal();
  // Focus goes to the first key, which can be Close at the far end: a sheet still opens at its top.
  if (fresh) settings.scrollTop = 0;
  if (!sheetPushed && !backPending) pushSheetEntry();
  return () => token === sheetToken && settings.open;
}

const closeButton = (label = "Close", look = "btn") => h("button", { class: look, type: "button", onclick: () => leaveSheet() }, label);

const HELP = "Help";
/**
 * A static reference: with a hardware keyboard the shortcuts, one short line each; on touch the controls whose use does
 * not show. What All actions already names is not repeated. Never what the open session allows.
 */
function helpSheet() {
  const groups = desk.matches ? [
    ["Find", [
      [[`${MOD}K`, ":", "/"], "All actions"],
      [["]"], "Next request"],
      [["j", "k"], "Next or previous session"],
      [["h", "l"], "Previous or next step on the board"],
      [["Enter"], "Preview a session, then open it"],
      [["J", "K"], "Next or previous prompt"],
      roomy.matches && [[`${MOD}B`], "Show or hide the session list"],
      [["v"], "Group by repo"],
      [["S"], "Board"],
      [["u"], "Usage"],
      [["t"], "Theme"],
      [["?"], "Help"],
      [["Esc"], "Close or go back"],
    ]],
    ["Session", [
      [["n"], "New session"],
      [["p"], "Reply"],
      [[">"], "Next skill"],
      [["V"], "Review diff, or open a file or site"],
      [["i"], "Session summary"],
      [["a"], "Mark read"],
      [["A"], "Archive"],
      [["B"], "Backlog"],
      [["U"], "Restore"],
      [["R"], "Rename"],
      [["g"], "Move group"],
      [["r"], "Restart"],
      [["f"], "Fork"],
      [["F"], "Fork and compact"],
      [["d"], "Delete"],
      [["z"], "Undo"],
    ]],
    ["Answer", [
      [["1–9"], "Choose an option"],
      [["←", "→"], "Previous or next question"],
      [["t"], "Type an answer"],
      [["n"], "Add a note"],
      [["Enter"], "Next question"],
      [[`${MOD}Enter`], "Send answers"],
    ]],
    ["Reply", [
      [["Enter"], "Send"],
      [["Shift+Enter"], "New line"],
      [["/"], "Choose a skill"],
      [["Tab"], "Complete the skill"],
      [["←", "→"], "Choose a workflow step"],
      [["↑", "↓"], "Bring back an earlier message"],
      [["Ctrl+U"], "Clear the reply"],
    ]],
    ["Model", [
      [["↑", "↓"], "Choose a model"],
      [["←", "→"], "Choose the thinking level"],
      [["Enter"], "Apply"],
    ]],
  ] : [
    ["Find", [
      ["Search", "Sessions, your prompts and all actions"],
      ["Pencil on your message", "Edit it here or in a new session"],
    ]],
    ["Session", [
      ["Title", "Session summary"],
      ["Subagents", "Their work and answers"],
      ["Model", "Model and thinking level"],
      ["Worked line", "Commands, output and changes"],
    ]],
    ["Reply", [
      ["/", "Choose a skill"],
      ["Steer", "Deliver now"],
      ["Queue", "Deliver when the agent finishes"],
      ["Stop", "Stop the agent; shows while the box is empty"],
    ]],
  ];
  const keys = (caps) => h("span", { class: "key-caps" }, caps.map((cap) => h("kbd", {}, cap)));
  return h("div", { class: "sheet help" }, h("h2", {}, HELP),
    groups.map(([name, items]) => h("section", {}, h("h3", { class: "label" }, name),
      h("ul", { class: "keys" }, items.filter(Boolean).map(([what, label]) => desk.matches
        ? h("li", {}, h("span", {}, label), keys(what))
        : h("li", {}, h("span", { class: "key-control" }, what), h("span", { class: "muted" }, label)))))),
    closeButton());
}
const openHelp = () => openSheet(HELP, helpSheet);

const baseName = (path) => path.split("/").filter(Boolean).at(-1) ?? path;

// ---- Changed files ----

const CHANGES = "Changed files";
const CHANGE_WORDS = { M: "Modified", A: "Added", D: "Deleted", R: "Renamed", T: "Type changed", U: "Conflict" };

/**
 * What changed in a session's repositories, read when asked: on opening, on Refresh and when a file opens. One file is
 * open at a time, under its row, or beside the list from 1200. The page names a file only by the list's token.
 */
async function openChanges(id) {
  const path = `/api/sessions/${encodeURIComponent(id)}/changes`;
  const title = rows().find((row) => row.id === id)?.title;
  let repos = [];
  let reading = 0;
  let open;
  // The repositories whose older files show, by their place in the list.
  const unfolded = new Set();
  const list = h("div", { class: "changes-list", onkeydown: (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const keys = [...list.querySelectorAll(".change, .older-key")].filter((key) => key.offsetParent);
    const at = keys.indexOf(document.activeElement);
    if (!step || at < 0) return;
    event.preventDefault();
    keys[at + step]?.focus();
  } });
  const pane = h("div", { class: "changes-pane" });
  const patch = h("section", { class: "patch", "aria-label": "File changes" });
  const refresh = h("button", { class: "btn", type: "button", onclick: () => void load() }, "Refresh");
  const shows = openSheet(CHANGES, () => h("div", { class: "sheet changes" }, h("div", {}, h("h2", {}, CHANGES), title && h("p", { class: "muted" }, title)),
    h("div", { class: "changes-body" }, list, pane), h("div", { class: "sheet-foot" }, refresh, closeButton())));

  // A file that shows no content says so in its row, in one word; the whole reason is under it.
  const counts = ({ added, removed, note }) => note ? [h("span", { class: "muted" }, note.split(":")[0])] : [added > 0 && h("span", { class: "diff-add" }, `+${added}`), removed > 0 && h("span", { class: "diff-del" }, `−${removed}`)];
  const files = () => repos.flatMap((repo) => repo.files);
  const rowOf = (token) => [...list.querySelectorAll(".change")].find((key) => key.dataset.token === token);
  const total = h("p", { class: "changes-total" });
  /** Counts can move between the list and a file's read: the row and the total then follow the patch. */
  const drawCounts = () => {
    const more = repos.reduce((sum, repo) => sum + repo.more, 0);
    const { recent } = splitOlder(files());
    const sum = (key) => recent.reduce((all, file) => all + (file[key] ?? 0), 0);
    total.replaceChildren(plural(recent.length + more, "file"), ...more ? [] : counts({ added: sum("added"), removed: sum("removed") }).filter(Boolean));
    for (const file of files()) rowOf(file.token)?.querySelector(".change-count").replaceChildren(...counts(file).filter(Boolean));
  };
  /** The open file's row is marked and its patch sits where the width puts it. */
  const place = () => {
    for (const key of list.querySelectorAll(".change")) key.setAttribute("aria-expanded", String(key.dataset.token === open));
    const row = open && rowOf(open);
    if (columns.matches) pane.replaceChildren(row ? patch : h("p", { class: "notice" }, files().length ? "Choose a file to see its changes" : ""));
    else { pane.replaceChildren(); if (row) row.after(patch); else patch.remove(); }
  };
  async function choose(file) {
    const row = rowOf(file.token);
    const scroller = list.closest(".changes-body");
    const top = row.getBoundingClientRect().top;
    open = open === file.token && !columns.matches ? undefined : file.token;
    patch.replaceChildren();
    place();
    // The row stays under the finger while another file's patch closes above it, or its own below it.
    scroller.scrollTop += row.getBoundingClientRect().top - top;
    if (!open) { row.scrollIntoView({ block: "nearest" }); return; }
    pane.scrollTop = 0;
    if (columns.matches) patch.append(h("p", { class: "change-name" }, file.from ? `${file.from} → ${file.path}` : file.path));
    const said = h("p", { role: "status" }, file.note ?? "Reading changes…");
    patch.append(said);
    if (file.note) return;
    const { kind, data } = await post(path, { token: file.token });
    if (!said.isConnected) return;
    if (kind !== "accepted") { said.className = "notice"; said.textContent = data.error ?? "Changes could not be read · Check the connection"; return; }
    Object.assign(file, { added: data.added, removed: data.removed });
    drawCounts();
    if (data.note) said.textContent = data.note;
    else said.replaceWith(...hunkNodes(data.patch));
  }
  const fileList = (files, props = {}) => h("ul", props, files.map((file) => h("li", {}, h("button", { class: "change", type: "button", "data-token": file.token, onclick: () => void choose(file) },
    h("span", { class: "change-kind", title: CHANGE_WORDS[file.status] }, h("span", { "aria-hidden": "true" }, file.status), h("span", { class: "sr" }, CHANGE_WORDS[file.status])),
    h("span", { class: "change-path" }, file.from && h("span", { class: "muted" }, `${file.from} → `), file.path),
    h("span", { class: "change-count" })))));
  /** New files that were there before the session, under one key. */
  const olderFold = (files, index) => {
    const rows = fileList(files, { hidden: !unfolded.has(index) });
    const key = h("button", { class: "fold-key older-key", type: "button", "aria-expanded": String(!rows.hidden), onclick: () => {
      if (!unfolded.delete(index)) unfolded.add(index);
      rows.hidden = !unfolded.has(index);
      key.setAttribute("aria-expanded", String(!rows.hidden));
    } }, olderLabel(files.length));
    return [key, rows];
  };
  const repoSection = (repo, index) => { const { recent, older } = splitOlder(repo.files); return h("section", {},
    h("h3", {}, repo.name, !repo.error && h("span", { class: "muted" }, ` · ${repo.since ? `since ${repo.since}` : "not committed"}`)),
    repo.error ? h("p", { class: "notice" }, repo.error) : !repo.files.length && h("p", { class: "muted" }, "No changes"),
    fileList(recent), older.length > 0 && olderFold(older, index),
    repo.more > 0 && h("p", { class: "muted" }, `and ${plural(repo.more, "more file")}`)); };
  async function load() {
    const mine = reading += 1;
    refresh.disabled = true;
    if (!repos.length) list.replaceChildren(h("p", { role: "status" }, "Reading changes…"));
    const { kind, data } = await post(path, {});
    if (mine !== reading || !shows() || !list.isConnected) return;
    refresh.disabled = false;
    if (kind !== "accepted") {
      repos = []; open = undefined;
      list.replaceChildren(h("p", { class: "notice", role: "alert" }, data.error ?? "Changes could not be read · Check the connection"));
      place();
      return;
    }
    repos = data.repos;
    const kept = files().find((file) => file.token === open);
    open = undefined;
    list.replaceChildren(...repos.map(repoSection), ...files().length ? [total] : [], h("p", { class: "muted" }, "Includes every change in these folders, whoever made it."));
    drawCounts();
    announce(`${plural(splitOlder(files()).recent.length, "changed file")} listed`);
    if (kept) await choose(kept); else place();
  }
  const moved = () => { if (list.isConnected) place(); else columns.removeEventListener("change", moved); };
  columns.addEventListener("change", moved);
  await load();
}

// ---- New session ----

/** Worktrees in several large repositories take a while; a lost answer is asked for again, never assumed failed. */
const START_TIMEOUT_MS = 120_000;
/** Recent repositories shown before Show more, and the number of choices that brings the filter. */
const RECENT_SHOWN = 20;
const FILTER_FROM = 8;

/**
 * Shows the form with choices in it again, however its sheet closed; only Cancel and a start that succeeded let go of it.
 * One whose start has no answer yet stays even then: reopening must not make a second session.
 */
let keptForm;

/**
 * Start a session from a favorite, a recent repository or any folder, with more repositories and a worktree branch.
 * The first prompt is a normal reply once Pi is live. The sheet is built once and its parts change in place, so
 * typing, focus and the list's scroll survive every choice.
 */
async function openNewSession() {
  const name = "New session";
  if (keptForm) { keptForm(); return; }
  let current = openSheet(name, () => h("div", { class: "sheet" }, h("h2", {}, name), h("p", { class: "notice" }, "Loading repositories…")));
  let options;
  try { options = await getJson("/api/new"); }
  catch (error) { if (current()) openSheet(name, () => h("div", { class: "sheet" }, h("h2", {}, name), h("p", { class: "receipt rejected" }, `Unavailable · ${error.message}`), closeButton())); return; }
  // Closed, or replaced by another sheet, while the list loaded.
  if (!current()) return;
  const missing = new Set(options.missing);
  const known = () => [...new Set([...options.repos, ...options.favorites.flatMap((favorite) => favorite.cwds)])];
  // Two folders with one name also show the folder they are in.
  const label = (cwd) => [...known(), ...form.cwds].filter((other, index, all) => all.indexOf(other) === index && baseName(other) === baseName(cwd)).length > 1 ? cwd.split("/").filter(Boolean).slice(-2).join("/") : baseName(cwd);
  // As the dashboard starts with the selected session's group: the list's group, when one group filter names it.
  const groups = state.filters.filter((filter) => filter.kind === "group");
  /** `typed`: the group to keep instead of the chosen repository's name. `unknown`: an answer was lost, so a start may exist. */
  const form = { cwds: [], favorite: undefined, typed: groups.length === 1 ? groups[0].value : undefined, adding: false, more: false, folded: false, busy: false, unknown: false };
  // One id per form: the server joins a repeat to the first start.
  const submissionId = crypto.randomUUID();

  const onEnter = (run) => (event) => {
    if (event.isComposing || event.keyCode === 229 || event.key !== "Enter") return;
    event.preventDefault();
    if (!event.repeat) run();
  };
  const field = (label, props) => h("input", { class: "field", type: "text", autocomplete: "off", "aria-label": label, ...props });

  // The choices: favorites and recent repositories, or, while adding, every offered repository as a checkbox.
  const filter = field("Filter repositories", { placeholder: "Filter", spellcheck: false, oninput: () => drawList() });
  const list = h("div", { class: "repos" });
  const row = (type, { title, detail, path, checked, disabled, gone, onchange }) => h("label", { class: `option${disabled ? " off" : ""}${gone ? " gone" : ""}` },
    h("input", { type, name: type === "radio" ? "repo" : undefined, checked, disabled, onchange }),
    h("span", {}, h("span", { class: "option-label" }, title), path ? h("span", { class: "path muted", title: detail }, h("bdi", { dir: "ltr" }, detail)) : h("span", { class: "muted" }, detail)));
  // Tapped rather than walked through with the arrows: the list folds to the choice, so what follows it is in view.
  let tapped = false;
  list.addEventListener("pointerdown", () => { tapped = true; });
  list.addEventListener("keydown", () => { tapped = false; });
  const folded = () => form.folded && !form.adding && form.cwds.length > 0;
  const unfold = () => { form.folded = false; form.more ||= options.repos.indexOf(form.cwds[0]) >= RECENT_SHOWN; drawList(); const input = list.querySelector("input:checked"); input?.closest(".option").scrollIntoView({ block: "nearest" }); input?.focus({ preventScroll: true }); };
  const drawList = () => {
    browse.hidden = folded();
    if (folded()) {
      filter.hidden = true;
      const { favorite, cwds } = form;
      list.replaceChildren(h("div", { class: "repo-choice" }, row("radio", { title: favorite?.name ?? baseName(cwds[0]), checked: true, path: !favorite,
        detail: !favorite ? cwds[0] : favorite.cwds.length === 1 ? label(favorite.cwds[0]) : plural(favorite.cwds.length, "repository") }),
        h("button", { class: "link-btn", type: "button", onclick: unfold }, "Change")));
      return;
    }
    const words = filter.value.trim().toLowerCase();
    const matches = (text) => !words || text.toLowerCase().includes(words);
    const pool = (form.adding ? known() : options.repos).filter(matches);
    const shown = words || form.more ? pool : pool.slice(0, RECENT_SHOWN);
    const favorites = form.adding ? [] : options.favorites.filter((favorite) => matches(favorite.name) || favorite.cwds.some(matches));
    const repoRow = (cwd) => {
      const main = form.cwds[0] === cwd;
      return row(form.adding ? "checkbox" : "radio", {
        title: baseName(cwd), detail: missing.has(cwd) ? `Folder not available: ${cwd}` : cwd, path: true,
        checked: form.adding ? form.cwds.includes(cwd) : main && !form.favorite, disabled: missing.has(cwd) || (form.adding && main), gone: missing.has(cwd),
        onchange: () => form.adding ? toggle(cwd) : chosenRow(() => pickMain(cwd)),
      });
    };
    filter.hidden = known().length + options.favorites.length <= FILTER_FROM;
    list.setAttribute("role", form.adding ? "group" : "radiogroup");
    list.setAttribute("aria-label", form.adding ? "Add repositories" : "Repository");
    list.replaceChildren(...[
      favorites.length && h("p", { class: "label" }, "Favorites"),
      ...favorites.map((favorite) => {
        const gone = favorite.cwds.filter((cwd) => missing.has(cwd));
        return row("radio", { title: favorite.name, checked: form.favorite?.id === favorite.id, disabled: gone.length > 0, gone: gone.length > 0,
          detail: gone.length ? `Folder not available: ${gone.join(", ")}` : favorite.cwds.length === 1 ? label(favorite.cwds[0]) : plural(favorite.cwds.length, "repository"),
          onchange: () => chosenRow(() => pick([...favorite.cwds], favorite)) });
      }),
      shown.length && (form.adding || options.favorites.length) && h("p", { class: "label" }, form.adding ? "Add repositories" : "Recent"),
      ...shown.map(repoRow),
      pool.length > shown.length && h("button", { class: "btn", type: "button", onclick: () => {
        form.more = true;
        drawList();
        // The key is gone: focus goes to the first row it brought.
        list.querySelectorAll(form.adding ? "[type=checkbox]" : "[name=repo]")[favorites.length + shown.length]?.focus();
      } }, `Show ${pool.length - shown.length} more`),
      !favorites.length && !shown.length && h("p", { class: "notice" }, words ? "No match" : "No repositories yet. Choose a folder to start in."),
    ].filter(Boolean));
  };

  const chosenRow = (choose) => {
    choose();
    if (!tapped) return;
    form.folded = true;
    filter.value = "";
    drawList();
    list.querySelector("input").focus({ preventScroll: true });
  };

  /** Any folder, chosen in the browser: it joins the list, as it does for good once a session starts there. */
  const browse = h("button", { class: "btn", type: "button", onclick: () => {
    const scrolls = [body, list].map((el) => [el, el.scrollTop]);
    const back = sheet.hubBack = () => {
      sheet.hubBack = undefined;
      sheet.replaceChildren(...views);
      for (const [el, top] of scrolls) el.scrollTop = top;
      refresh();
      (browse.hidden ? list.querySelector("input") : browse).focus();
    };
    folderBrowser(sheet, { back, choose: (cwd) => {
      options.repos = [cwd, ...options.repos.filter((other) => other !== cwd)];
      missing.delete(cwd);
      filter.value = "";
      if (!form.adding) { pickMain(cwd); form.folded = true; }
      else if (!form.cwds.includes(cwd)) toggle(cwd);
      drawList();
      back();
      list.scrollTop = 0;
    } });
  } }, "Choose folder…");

  // The chosen set, in order: the first is the main one.
  const chips = h("ul", { class: "chosen" });
  const add = h("button", { class: "btn", type: "button", onclick: () => {
    form.adding = !form.adding;
    filter.value = "";
    drawList();
    refresh();
    if (form.adding) list.scrollIntoView({ block: "nearest" });
  } });
  const save = h("button", { class: "btn", type: "button", onclick: () => { favoriteName.value = options.favorites.some((favorite) => favorite.name === group.value.trim()) ? "" : group.value.trim(); naming.hidden = false; refresh(); favoriteName.focus(); favoriteName.select(); } }, "Save as favorite…");
  const from = h("p", { class: "notice" });
  const chosen = h("section", { class: "new-chosen", "aria-label": "Repositories" }, h("p", { class: "label" }, "Repositories"), chips, from, h("div", { class: "new-acts" }, add, save));

  const favoriteName = field("Favorite name", { placeholder: "Favorite name", enterKeyHint: "done", oninput: () => refresh(), onkeydown: onEnter(() => saveFavorite()) });
  const store = h("button", { class: "btn", type: "button", onclick: () => saveFavorite() }, "Save");
  const naming = h("div", { class: "new-naming", hidden: true }, favoriteName, store,
    h("button", { class: "link-btn", type: "button", onclick: () => { naming.hidden = true; refresh(); save.focus(); } }, "Not now"));

  const group = field("Group", { list: "groups", enterKeyHint: "go", value: form.typed ?? "", oninput: () => { form.typed = group.value; form.edited = true; refresh(); }, onkeydown: onEnter(() => start()) });
  const worktree = h("input", { type: "checkbox", checked: options.worktree, onchange: () => { refresh(); if (worktree.checked) branch.focus(); } });
  const branch = field("Branch", { spellcheck: false, autocapitalize: "none", enterKeyHint: "go", oninput: () => refresh(), onkeydown: onEnter(() => start()) });
  const branchNote = h("p", { class: "notice" });
  const branchRow = h("div", { class: "new-branch" }, h("label", { class: "label" }, "Branch", branch), branchNote);

  const receipt = h("p", { class: "receipt", role: "status" });
  const tell = (kind, text) => { receipt.className = `receipt ${kind}`; receipt.textContent = text; };
  const submit = h("button", { class: "btn primary new-submit", type: "button", onclick: () => start() }, "Start session");
  const ready = () => Boolean(form.cwds.length && group.value.trim() && (!worktree.checked || branch.value.trim())) && !form.busy && !state.stale;
  submit.hubReady = ready;
  const body = h("div", { class: "new-body" },
    filter, h("div", {}, list, browse),
    options.favoritesError && h("p", { class: "receipt rejected" }, "Favorites could not be read"),
    chosen, naming,
    h("label", { class: "label" }, "Group", group), h("datalist", { id: "groups" }, options.groups.map((value) => h("option", { value }))),
    h("div", {}, h("label", { class: "option" }, worktree, h("span", { class: "option-label" }, "New worktree")), branchRow));

  /** Everything that follows from the choices, except the list. */
  const refresh = () => {
    const { cwds, favorite } = form;
    if (cwds.length || form.edited || branch.value) keptForm = show;
    chosen.hidden = !cwds.length;
    chips.replaceChildren(...cwds.map((cwd, index) => h("li", {}, index
      ? h("button", { class: "filter-chip", type: "button", title: cwd, "aria-label": `Remove ${label(cwd)}`, onclick: () => { toggle(cwd); drawList(); add.focus(); } },
          h("span", { class: "chip-face" }, h("span", { class: "chip-label" }, label(cwd)), h("span", { class: "chip-x", "aria-hidden": "true" }, icon("close"))))
      : h("span", { class: "filter-chip", title: cwd }, h("span", { class: "chip-face" }, h("span", { class: "chip-label" }, label(cwd)), cwds.length > 1 && h("span", { class: "muted" }, "main"))))));
    const same = (other) => other.cwds.length === cwds.length && other.cwds.every((cwd, index) => cwd === cwds[index]);
    from.textContent = [favorite && !same(favorite) && `Changed from ${favorite.name}`, favorite?.instructions && cwds.length > 1 && `Uses ${favorite.name}’s workspace instructions`].filter(Boolean).join(" · ");
    from.hidden = !from.textContent;
    add.textContent = form.adding ? "Done adding" : "+ Add";
    save.hidden = !naming.hidden || options.favorites.some(same);
    store.disabled = !favoriteName.value.trim() || form.busy;
    branchRow.hidden = !worktree.checked;
    branchNote.textContent = cwds.length > 1 ? `A new branch in each of the ${cwds.length} repositories` : "A new branch in its own folder";
    submit.textContent = form.unknown ? "Check again" : "Start session";
    submit.disabled = !ready();
  };
  const pick = (cwds, favorite) => {
    form.cwds = cwds;
    form.favorite = favorite;
    // The group follows the choice until it is typed; a favorite always brings its name, as in the dashboard.
    group.value = favorite?.name ?? form.typed ?? baseName(cwds[0]);
    refresh();
  };
  const pickMain = (cwd) => pick([cwd, ...form.favorite ? [] : form.cwds.slice(1).filter((other) => other !== cwd)]);
  const toggle = (cwd) => { form.cwds = form.cwds.includes(cwd) ? form.cwds.filter((other) => other !== cwd) : [...form.cwds, cwd]; refresh(); };

  /** One request at a time; the form keeps its values and stays still until the answer. */
  const send = async (text, path, data, timeout) => {
    const focused = document.activeElement;
    // A key that is disabled, or a field in an inert form, drops the focus; Escape must stay in the sheet.
    const refocus = () => {
      const now = document.activeElement;
      if (current() && sheet.contains(focused) && (now === settings || !settings.contains(now))) focused.focus();
    };
    form.busy = true;
    body.inert = true;
    tell("submitting", text);
    refresh();
    const answer = await post(path, { ...data, cwds: form.cwds, ...(form.favorite ? { favorite: form.favorite.id } : {}) }, { timeout });
    form.busy = false;
    body.inert = false;
    refresh();
    refocus();
    return answer;
  };
  async function saveFavorite() {
    if (!favoriteName.value.trim() || form.busy || state.stale) return;
    const { kind, data, status } = await send("Saving…", "/api/favorites", { name: favoriteName.value.trim() });
    if (kind !== "accepted" || !data.favorite) {
      const refused = kind === "rejected" && status < 500;
      tell(refused ? "rejected" : "unknown", refused ? `Not saved · ${data.error ?? `HTTP ${status}`}` : "Delivery unknown · Open New session again to see whether it was saved");
      return;
    }
    options.favorites = [...options.favorites, data.favorite].sort((a, b) => a.name.localeCompare(b.name));
    form.favorite = data.favorite;
    naming.hidden = true;
    tell("accepted", `Saved · ${data.favorite.name}`);
    drawList();
    refresh();
    add.focus();
  }
  async function start() {
    if (!ready()) return;
    const { data, status } = await send(worktree.checked ? "Creating the worktree and starting…" : "Starting…", "/api/sessions", {
      submissionId, group: group.value.trim(), ...(worktree.checked ? { branch: branch.value.trim() } : {}), ...(form.unknown ? { retryOf: options.instanceId } : {}),
    }, START_TIMEOUT_MS);
    if (status === 200 && data.id) {
      keptForm = undefined;
      // The user moved on while it started; the new session is in the list.
      if (!current()) return;
      leaveSheet(() => { history.pushState(entryFrom(), "", `#/s/${data.id}`); onRoute(); });
      return;
    }
    // Accepted without an id, or an answer from a proxy instead of Hub: the session may exist.
    if (status === undefined || status >= 500 || status === 200) {
      form.unknown = true;
      // Only the same choices can be checked again.
      body.inert = true;
      tell("unknown", "Delivery unknown · It may still be starting. Check again never starts a second one.");
    } else {
      // Refused by the start itself: no session exists, so the corrected form starts afresh.
      if (data.status === "rejected") form.unknown = false;
      else body.inert = form.unknown;
      tell("rejected", `Rejected · ${data.error ?? `HTTP ${status}`}`);
    }
    refresh();
    // Neither checked nor refused by the start: it told the reader to look at the list, so the next opening is a new form.
    const lost = status !== undefined && status < 500 && status !== 200 && form.unknown;
    if (lost) keptForm = undefined;
    if (!current()) showStatus(form.unknown && !lost ? "New session: Delivery unknown · Open New session to check again" : `New session: ${receipt.textContent}`);
    else if (form.unknown) submit.focus();
  }

  drawList();
  refresh();
  const views = [h("h2", {}, name), body, h("div", { class: "new-foot" }, receipt, h("div", { class: "sheet-foot" }, h("button", { class: "link-btn", type: "button", onclick: () => { if (!form.busy && !form.unknown) keptForm = undefined; leaveSheet(); } }, "Cancel"), submit))];
  const sheet = h("div", { class: "sheet new-session" }, views);
  // Refreshed: the connection may have changed while the form was out of the page.
  const show = () => { sheet.hubBack?.(); current = openSheet(name, () => sheet); refresh(); };
  show();
}

const FOLDER_KEY = "hub.lastFolder";
let lastFolder = stored((store) => store.getItem(FOLDER_KEY)) ?? undefined;

/**
 * The terminal picker's browse mode, in the New session sheet: a tap opens a folder, the filled key chooses the one
 * shown. It starts beside the folder chosen last on this device, else at home. `back` puts the form in its place again.
 */
function folderBrowser(sheet, { back, choose }) {
  let shown;
  let asked = 0;
  let busy = false;
  const onEnter = (run) => (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") { event.preventDefault(); if (!event.repeat) run(); }
    else if (event.key === "Backspace" && event.target === filter && !filter.value && shown?.parent) { event.preventDefault(); up(); }
  };
  const path = h("input", { class: "field", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: false, enterKeyHint: "go", "aria-label": "Path", oninput: () => key(), onkeydown: onEnter(() => load(path.value)) });
  const filter = h("input", { class: "field", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: false, "aria-label": "Filter folders", placeholder: "Filter", oninput: () => draw(),
    onkeydown: onEnter(() => { if (filter.value.trim()) rows.querySelector(".folder")?.click(); }) });
  const rows = h("div", { class: "folders", role: "group", tabIndex: -1 });
  const upKey = h("button", { class: "link-btn", type: "button", disabled: true, onclick: () => up() }, "Up");
  const here = h("span", { class: "muted", role: "status" });
  const note = h("p", { class: "receipt", role: "status" });
  const main = h("button", { class: "btn primary folder-key", type: "button", onclick: () => {
    // Not disabled while a folder loads: that would drop the focus.
    if (busy) return;
    if (typed()) { load(path.value); return; }
    lastFolder = shown.path;
    stored((store) => store.setItem(FOLDER_KEY, lastFolder));
    choose(shown.path);
  } });
  /** A path typed and not opened yet: the key opens it first, so it never chooses the folder shown before. */
  const typed = () => path.value.trim() !== (shown?.shown ?? "");
  const key = () => {
    main.textContent = typed() || !shown ? "Open path" : `Choose ${shown.shown === "~" ? "home folder" : shown.name}`;
    main.disabled = typed() ? !path.value.trim() : !shown;
  };
  const tell = (text, rejected) => { note.className = `receipt${rejected ? " rejected" : ""}`; note.textContent = text; };
  const draw = () => {
    if (!shown) return;
    const words = filter.value.trim().toLowerCase();
    const folders = shown.folders.filter((folder) => folder.name.toLowerCase().includes(words));
    rows.replaceChildren(...folders.map((folder) => h("button", { class: "option folder", type: "button", onclick: (event) => {
      // The second click of a double-click would open whatever the first one brought there.
      if (event.detail < 2) load(`${shown.path === "/" ? "" : shown.path}/${folder.name}`);
    } },
      h("span", { class: "option-label" }, folder.name), folder.repo && h("span", { class: "muted" }, "Git"))),
      ...[!folders.length && h("p", { class: "notice" }, words ? "No match" : "No folders in here"),
        shown.more > 0 && h("p", { class: "notice" }, `and ${shown.more} more · type the path to open one of them`)].filter(Boolean));
  };
  const up = () => { const from = shown.name; load(shown.parent, { from }); };
  /**
   * `from`: the folder just left, which keeps the focus. `fallback`: home, when the remembered place is gone.
   * `before`: the path field as the load began; text typed since then stays, with the focus.
   */
  async function load(target, { from, fallback = false, before = path.value } = {}) {
    const mine = asked += 1;
    busy = true;
    const slow = setTimeout(() => { if (mine === asked) tell("Loading…"); }, 300);
    const { kind, data } = await post("/api/folders", target === undefined ? {} : { path: target });
    clearTimeout(slow);
    // Another folder was asked for, or the form is back.
    if (mine !== asked || !sheet.contains(rows)) return;
    if (kind !== "accepted" && fallback) { load(undefined, { before }); return; }
    busy = false;
    if (kind !== "accepted") { tell(data.error ?? "Folder could not be read · Check the connection", true); key(); return; }
    shown = data;
    const edited = path.value !== before;
    if (!edited) path.value = shown.shown;
    filter.value = "";
    upKey.disabled = !shown.parent;
    const count = shown.folders.length + shown.more;
    // Spoken when a folder opens, with its path, which the field above shows.
    here.replaceChildren(h("span", { class: "sr" }, `${shown.shown}, `), [count === 1 ? "1 folder" : `${count} folders`, shown.repo && "Git repository"].filter(Boolean).join(" · "));
    rows.setAttribute("aria-label", `Folders in ${shown.shown}`);
    tell("");
    draw();
    key();
    browser.scrollTop = 0;
    if (edited) return;
    const left = from && [...rows.querySelectorAll(".folder")].find((row) => row.firstChild.textContent === from);
    // A finger gets no on-screen keyboard it did not ask for.
    (left || (desk.matches ? filter : rows)).focus();
  }
  const leave = () => { asked += 1; back(); };
  const browser = h("div", { class: "new-body" }, h("label", { class: "label" }, "Path", path), h("div", { class: "new-acts folder-acts" }, upKey, here), filter, rows);
  const escape = (event) => {
    if (event.isComposing || event.key !== "Escape") return;
    event.preventDefault();
    leave();
  };
  const views = [h("h2", {}, "Choose folder"), browser, h("div", { class: "new-foot" }, note, h("div", { class: "sheet-foot" }, h("button", { class: "link-btn", type: "button", onclick: leave }, "Back"), main))];
  for (const view of views) view.addEventListener("keydown", escape);
  sheet.replaceChildren(...views);
  // Escape works before the first folder is there.
  rows.focus();
  key();
  load(lastFolder?.replace(/\/[^/]*$/u, "") || undefined, { fallback: Boolean(lastFolder) });
}

const ALERT_CHOICES = [
  ["all", "All requests"],
  ["asks", "Questions and blockers"],
  ["off", "Off"],
];
/** One change at a time: a second tap waits for the first, and the sheet shows only what Hub confirmed. */
let alertChange = Promise.resolve();

async function renderSettings(message) {
  const close = closeButton();
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const sheet = h("div", { class: "sheet" }, h("h2", {}, "Notify this device"));
  if (!supported) {
    // iOS only offers Web Push to a site that was added to the Home Screen.
    const ios = "standalone" in navigator && !navigator.standalone;
    sheet.append(ios
      ? h("div", {}, h("p", {}, "Add Hub to your Home Screen first, then open it from there."),
          h("ol", { class: "steps" }, h("li", {}, "Tap the Share button in Safari."), h("li", {}, "Choose Add to Home Screen."), h("li", {}, "Open Hub from the Home Screen and come back here.")))
      : h("p", { class: "notice" }, "This browser cannot receive notifications from Hub."));
  } else {
    let choice;
    // A sheet closed or replaced during the read stays that way.
    const token = sheetToken;
    try { choice = await alertChoice(); }
    catch (error) { message ??= `Could not read this device's choice · ${error.message}`; }
    if (token !== sheetToken) return;
    const subscribed = Boolean(choice?.mode !== "off" || choice?.lost);
    const choose = (mode) => {
      if (!choice || mode === choice.mode) return;
      for (const input of sheet.querySelectorAll(".alert-modes input")) input.disabled = true;
      // Asked inside the tap, before any await; a device that already has a subscription is not asked again.
      const permission = mode !== "off" && !subscribed ? Notification.requestPermission() : undefined;
      const change = alertChange.then(() => setAlertChoice(mode, permission));
      alertChange = change.catch(() => {});
      // Redrawn from what Hub stored, so a failed change never shows as made. A sheet closed meanwhile stays closed.
      const redraw = async (text) => {
        if (!settings.open || settings.getAttribute("aria-label") !== "Notifications") { if (text) showStatus(text); return; }
        await renderSettings(text);
        // The tapped or arrowed choice was replaced: keyboard focus returns to the stored one.
        settings.querySelector(".alert-modes input:checked")?.focus();
      };
      change.then(() => redraw(), (error) => redraw(error.message));
    };
    sheet.append(
      h("div", { class: "alert-modes", role: "radiogroup", "aria-label": "Notify this device about" }, ALERT_CHOICES.map(([mode, label]) => h("label", { class: "option" },
        h("input", { type: "radio", name: "alert-mode", value: mode, checked: choice?.mode === mode, disabled: !choice, onchange: () => choose(mode) }),
        h("span", { class: "option-label" }, label)))),
      ...[choice?.lost && h("p", { class: "notice" }, "Hub no longer has this device. Choose again to restore notifications."),
        Notification.permission === "denied" && h("p", { class: "notice" }, "Notifications are blocked for Hub in this device's settings. Allow them there, then choose again.")].filter(Boolean));
  }
  if (message) sheet.append(h("p", { class: "receipt rejected", role: "status" }, message));
  // The list band's menu: Theme and Help are reachable without a keyboard.
  sheet.append(h("div", { class: "sheet-foot" }, h("button", { class: "btn", type: "button", onclick: () => void openTheme() }, "Theme…"), h("button", { class: "btn", type: "button", onclick: openHelp }, HELP), close));
  openSheet("Notifications", () => sheet);
}

/** The request a notification tap names, until it is previewed, found gone, or the reader goes elsewhere. */
let alertIntent;

/** Turn an alert route into the list plus an intent. The route itself never stays in history. */
function takeAlert() {
  const match = ALERT_ROUTE.exec(location.hash);
  if (!match) return false;
  const params = new URLSearchParams(match[2]);
  alertIntent = { id: match[1], piSessionId: params.get("c") ?? "", requestId: params.get("r") ?? "" };
  history.replaceState(history.state, "", "#/");
  return true;
}

/** Why a tapped request is not previewed: said in the list, which stays where it is. */
function alertGone(row, intent) {
  alertIntent = undefined;
  state.alertNote = !row ? "That session is no longer in the inbox."
    : (row.piSessionId ?? "") !== intent.piSessionId ? "That session's conversation was replaced, so its request is gone."
    // Still outstanding, only deferred: never say answered. A deferred replacement is still a replacement.
    : row.snooze?.deferred && row.snooze.requestId === intent.requestId ? `That request is deferred with Later until ${laterTime(row.snooze.until)}. Search for Later in All actions to find it.`
    : (row.attention?.requestId && !spentRequest(row)) || row.snooze?.deferred ? "That request was replaced by a newer one. It is in the list."
    : "That request was answered or marked read.";
  render();
}

/**
 * Preview the tapped request only while it is the one open. It waits for a live snapshot, binds through a fresh bounded
 * detail read (never a cached one), and renders only once the live list shows the same request. While the list lags,
 * each new snapshot reads again, so only a fresh read, never snapshot timing, says the request is gone. A sheet open
 * meanwhile closes first. It opens, reads or acknowledges nothing else.
 */
async function resolveAlert() {
  const intent = alertIntent;
  if (!intent || intent.reading || !state.snapshot || state.stale) return;
  const current = (row) => Boolean(row) && (row.piSessionId ?? "") === intent.piSessionId && row.attention?.requestId === intent.requestId && !spentRequest(row);
  intent.reading = true;
  const seen = state.snapshotAt;
  let data;
  try { data = await getJson(`/api/sessions/${intent.id}?conversation=0`); }
  catch (error) {
    if (alertIntent !== intent) return;
    if (error.status === 404) { alertGone(undefined, intent); return; }
    alertIntent = undefined;
    state.alertNote = `Could not load that request · ${error.message}`;
    render();
    return;
  } finally { intent.reading = false; }
  if (alertIntent !== intent) return;
  if (!current(data.session)) { alertGone(data.session, intent); return; }
  // The list and the read disagree. A snapshot that came during the read may be the newer one: read again now.
  // Otherwise the list lags, and the next snapshot reads again.
  const listed = rows().find((row) => row.id === intent.id);
  if (!current(listed) || paneBinding(listed) !== paneBinding(data.session)) { if (state.snapshotAt !== seen) void resolveAlert(); return; }
  // A sheet opened during the read: decide again, with a fresh read, once it has closed.
  if (afterSheet(() => resolveAlert())) return;
  alertIntent = undefined;
  // The preview takes the alert's own entry, so Back returns to the screen the tap left.
  openPreview(intent.id, data, true);
}

navigator.serviceWorker?.addEventListener("message", (event) => {
  // A tap on a notification: any open sheet and its entry go first.
  if (typeof event.data?.url === "string" && event.data.url.startsWith("/#/")) {
    const hash = event.data.url.slice(1);
    // Marked as opened from the screen it interrupts, so the preview's Back steps back to it instead of adding an entry.
    leaveSheet(() => { history.pushState(entryFrom(), "", hash); onRoute(); });
  }
});

/**
 * The on-screen keyboard's height as the visual viewport reports it, for the phone dock (`--kb`). Without the API, or
 * with no keyboard, it is 0 and nothing moves.
 */
const viewport = window.visualViewport;
if (viewport) {
  // Under 100px is a toolbar or rounding, not a keyboard: the dock stays at the bottom edge.
  const keyboard = () => {
    const covered = innerHeight - viewport.height - viewport.offsetTop;
    const kb = `${covered >= 100 ? Math.round(covered) : 0}px`;
    if (document.documentElement.style.getPropertyValue("--kb") === kb) return;
    document.documentElement.style.setProperty("--kb", kb);
    // The raised dock would cover the cut and the prompt being replaced.
    if (state.edit) { fitComposer(document.querySelector(".dock textarea")); if (app.hubParts?.get("body")?.el.hubParts?.has("cut")) revealEdit(false); }
  };
  viewport.addEventListener("resize", keyboard);
  viewport.addEventListener("scroll", keyboard);
}

// The page restores the list's place itself; the browser's restore would race the rebuild.
history.scrollRestoration = "manual";
// One that also crossed a filter change was followed on `popstate`.
window.addEventListener("hashchange", (event) => { if (new URL(event.oldURL).search === new URL(event.newURL).search) onRoute(); });
roomy.addEventListener("change", () => render());
pad.addEventListener("change", () => render());

/**
 * The reader's place, so a reflow keeps it: the first block below the band and its offset under it. When that block
 * starts in the lower half of the reading space, the reader is inside the block the band cuts through (a tall note):
 * then that block and how far into it the band sits (`ratio`).
 */
function readingAnchor() {
  // Recorded whether or not the reader follows: the page's scroll handler updates `following` after this one runs.
  if (!state.chat) return undefined;
  const band = readingTop();
  // Paragraph level inside a long message: a turn counts only when it holds no such block.
  const blocks = [...app.querySelectorAll(".transcript > .turn .turn-body > *, .transcript > .turn .md > *, .transcript > .turn:not(:has(.turn-body > *, .md > *)), .transcript .call-head, .transcript .call-part")];
  const el = blocks.find((block) => block.getBoundingClientRect().top >= band);
  const room = (app.hubParts?.get("dock")?.el.getBoundingClientRect().top ?? innerHeight) - band;
  const offset = el ? el.getBoundingClientRect().top - band : Infinity;
  const inside = offset > room / 2 && blocks.find((block) => { const box = block.getBoundingClientRect(); return box.top < band && box.bottom > band; });
  if (inside) { const box = inside.getBoundingClientRect(); return { el: inside, ratio: (band - box.top) / box.height }; }
  return el && { el, offset };
}
/** Where a block's first line of text ends on screen; the block's own bottom when it holds no text. */
function firstLineBottom(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (node) => node.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
  const text = walker.nextNode();
  if (!text) return el.getBoundingClientRect().bottom;
  const range = document.createRange();
  const at = text.data.search(/\S/u);
  range.setStart(text, at);
  range.setEnd(text, at + 1);
  return range.getClientRects()[0]?.bottom ?? el.getBoundingClientRect().bottom;
}
let anchor;
const stage = document.getElementById("stage");
let stageWidth = stage.clientWidth;
let restoring = false;
// The chat's width changes with the window and the list; the reader keeps the message they were reading.
new ResizeObserver(() => {
  const kept = anchor;
  if (state.models?.host === "pop") renderModels();
  if (stage.clientWidth === stageWidth) return;
  stageWidth = stage.clientWidth;
  if (atEnd()) { scrollToEnd(); return; }
  if (!kept?.el.isConnected) return;
  // The band can change height too, so place the message under it.
  restoring = true;
  const box = kept.el.getBoundingClientRect();
  // Inside a tall note the band keeps the same part of the note.
  if (kept.ratio !== undefined) window.scrollBy(0, box.top + kept.ratio * box.height - readingTop());
  else {
    window.scrollBy(0, box.top - readingTop() - kept.offset);
    // A shorter reading space (a rotated phone) can leave that first line behind the reply box: it goes under the band.
    const dock = app.hubParts?.get("dock")?.el;
    if (dock && firstLineBottom(kept.el) > dock.getBoundingClientRect().top) window.scrollBy(0, kept.el.getBoundingClientRect().top - readingLine());
  }
  requestAnimationFrame(() => { restoring = false; anchor = readingAnchor(); });
}).observe(stage);
window.addEventListener("scroll", () => { if (!restoring) anchor = readingAnchor(); }, { passive: true });

/**
 * Presses during a send, or this soon after it settled, are the same intent: they never send another answer or draft,
 * here or on the next request. A reader who left while it was out has moved on; an advance comes only after it settled.
 */
const COMMAND_GAP_MS = 1_000;
let commandSent;
function commandSend(target, send, key) {
  const last = commandSent;
  // Replies never advance the page: a different composer is one the reader chose, as deliberate as a fresh edit.
  const changed = key && ((last?.key && key !== last.key) || revisionOf(key) > last?.edit);
  const pause = last && !changed && (last.target !== target || last.unknown);
  if (last && (last.at === undefined ? last.view === viewGeneration : pause && Date.now() - last.at < COMMAND_GAP_MS)) {
    if (last.at !== undefined) last.at = Date.now();
    return;
  }
  const mine = commandSent = { target, key, view: viewGeneration, edit: draftRevision, at: undefined };
  void Promise.resolve(send()).then((result) => { mine.unknown = result === "unknown"; }).finally(() => { mine.at = Date.now(); });
}

/**
 * Command+Enter (Ctrl+Enter) sends what the reader prepared, from anywhere in a preview or conversation: focus in the
 * answer form sends or completes the form; otherwise the text in the reply box goes, else a form with an answer. Only
 * what is on screen counts: never a draft behind a docked form or an edit. A link keeps the key: it opens a new tab.
 */
function commandEnter(event) {
  if (event.defaultPrevented || inHand()) return;
  const el = document.activeElement;
  if (el !== document.body && !chosenCard(el) && (!app.contains(el) || el.closest("a[href]"))) return;
  const form = app.querySelector(".qform");
  const compose = [...app.querySelectorAll(".dock .compose[data-draft]")].find((item) => item.getClientRects().length);
  const answering = el.closest("[data-answer]");
  const replying = Boolean(compose?.contains(el));
  if (!answering && !replying && el.matches("input, textarea, select")) return;
  // A focused button must not click as well.
  event.preventDefault();
  if (event.repeat) return;
  const answer = () => commandSend(form.dataset.tool, form.hubSubmit);
  if (answering) { if (form) answer(); }
  else if (!replying && screenUnseen()) return;
  else if (compose?.hubReady()) compose.hubSend();
  else if (!replying && form) answer();
}

/** Whether `n` and `t` belong to an answer form: not in a request the right pane shows by itself, which nobody picked. */
const formLetters = () => Boolean(route() && app.querySelector(".qform"));

/**
 * The keys an answer form prints work wherever the focus rests, so a reader who came with `j` or `]` answers at once.
 * `t` and `n` only once the reader picked the session. Tab and `Enter next` only from the page itself: a focused
 * control keeps its own. Returns whether the form took the key.
 */
function printedKey(event) {
  if (/^[tn]$/u.test(event.key) && !formLetters()) return false;
  const form = inHand() ? undefined : app.querySelector(".qform");
  // Its question, not the form: with the send key docked the form has no box of its own.
  if (!form?.querySelector(".question").getClientRects().length || event.shiftKey || !desk.matches) return false;
  const resting = document.activeElement === document.body || document.activeElement?.matches("main.detail");
  if (event.key === "Tab" && (resting || chosenCard(document.activeElement)) && form.querySelector(".option input:enabled")) { event.preventDefault(); form.hubEnter(); return true; }
  if (event.key === "Enter" ? !resting || !form.querySelector(".q-enter") : !/^(?:[1-9tn]|ArrowLeft|ArrowRight)$/u.test(event.key)) return false;
  // Taken, so that `t` or `n` does not act on the page instead.
  if (screenUnseen()) { event.preventDefault(); return true; }
  form.hubKeys(event, form.querySelector(event.key === "Enter" ? ".option input" : ".question"));
  return event.defaultPrevented;
}

// Single keys follow the terminal dashboard where it has the same action: j k h l / : ] n p > V a A B U R g r f F d z i S u v t ?
// J and K step through the open conversation's prompts, which the dashboard does not have.
document.addEventListener("keydown", (event) => {
  // 229: Safari's key for an input method's text. A held key acts once.
  if (event.isComposing || event.keyCode === 229 || event.altKey) return;
  // New session starts on Enter once it is ready; a field or key that uses Enter itself keeps the plain one.
  const start = event.key === "Enter" && !event.shiftKey && settings.open && settings.querySelector(".new-session .new-submit");
  if (start && !event.defaultPrevented) {
    const plain = !event.metaKey && !event.ctrlKey;
    if (plain && event.target.matches("button, a, input:not([type=radio], [type=checkbox])")) return;
    event.preventDefault();
    if (!event.repeat) start.click();
    return;
  }
  if (event.key === "Enter" && event.metaKey !== event.ctrlKey && !event.shiftKey) { commandEnter(event); return; }
  const mod = APPLE ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = event.key.toLowerCase();
  // The palette replaces any open sheet or popover; inside the palette the key does nothing more.
  if (mod && !event.shiftKey && key === "k") {
    event.preventDefault();
    // Just closed, the palette is forgotten only with the dialog's `close` event, a task later.
    if (!state.palette || !settings.open) openPalette();
    return;
  }
  // An answer card has its own keys, as the dashboard's answer focus does; no other global key acts inside it.
  if (event.target instanceof HTMLElement && event.target.closest("[data-answer]")) return;
  // Only the summary's own Details key acts inside its sheet.
  const inSummary = settings.open && settings.getAttribute("aria-label") === CARD_SHEET;
  if (state.models || (settings.open && (!inSummary || event.key !== "i"))) return;
  if (mod && !event.shiftKey && key === "b" && roomy.matches) { event.preventDefault(); toggleSide(); return; }
  if (event.metaKey || event.ctrlKey || event.repeat) return;
  const el = event.target;
  if (el instanceof HTMLElement && (el.matches("input:not([type=range]), textarea, select") || el.isContentEditable)) {
    if (event.key === "Escape" && el.isConnected) el.blur();
    return;
  }
  if (printedKey(event)) return;
  if (event.key === "Escape" && (pageView() || boardPick())) {
    // An open panel takes this Escape itself.
    if (inHand()) return;
    event.preventDefault();
    if (boardPick()) leavePick(); else closeView();
    return;
  }
  const direct = DIRECT_KEYS[event.key];
  const run = direct ? () => directKey(direct) : {
    V: () => activateEvidence((openRow() ?? paneRequest())?.evidence?.token),
    j: () => stepSession(1), k: () => stepSession(-1),
    ...(onBoard() ? { h: () => stepLane(-1), l: () => stepLane(1) } : {}), "/": () => openPalette(), ":": () => openPalette(),
    // The open conversation's next or previous prompt, with a mouse or trackpad; touch has Jump to turn.
    J: () => { if (desk.matches) stepTurn(1); }, K: () => { if (desk.matches) stepTurn(-1); },
    // Not from a subagent's page: next request starts from its parent's screen.
    "]": () => { if (!childRoute()) openNextRequest(); },
    n: () => { if (!state.stale) void openNewSession(); },
    // The page's own Undo: the token it holds names the change, not the open session.
    z: () => { if (state.undo && (!childRoute() || viewOf(state.undo.session ?? {}) === viewKey())) void undoLast(); },
    // With the summary open, `i` folds its Details, as the dashboard's `i`; otherwise it opens the summary.
    i: () => {
      if (!turnsShown()) return;
      if (childRoute()) { toggleHelperFold("details"); return; }
      if (state.detail.data.details && (placedCard() || inSummary)) toggleDetails(cardMemo(state.detail.id));
      else if (!inSummary) toggleSummary(viewKey());
    },
    S: () => openView("board"),
    u: () => openView("usage"),
    v: () => { if (!onBoard() && !pageView()) toggleRepo(); },
    t: () => void openTheme(),
    "?": openHelp }[event.key];
  if (!run) return;
  event.preventDefault();
  run();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (unshown) {
    const { reset, left } = unshown;
    unshown = undefined;
    if (reset) onRoute();
    if (left) leaveGone();
    showSnapshot(false);
    void resolveAlert();
  }
  // Returning to the app: do not wait for the stale timer to notice a stream that died in the background.
  // A new stream's first snapshot closes spent notifications; a live stream's snapshot is current.
  if (Date.now() - state.lastEventAt > STALE_MS / 2) connect();
  else void closeSpentNotifications();
  if (route()) void loadDetail();
});
window.addEventListener("offline", () => { lostAt = Date.now(); backAt = undefined; });
window.addEventListener("online", () => {
  // A hidden tab checks its stream when shown.
  if (document.hidden) return;
  backAt = Date.now();
  // However often the network flaps, at most one probe a second starts here; the timer below adds one.
  if (backAt - probedAt >= PROBE_MS) void probeNetwork();
});
setInterval(() => {
  watchConnection();
  if (backAt) void probeNetwork();
  for (const el of document.querySelectorAll(".activity-time")) el.textContent = runTime(Number(el.dataset.since));
  for (const el of document.querySelectorAll(".ago")) el.textContent = agoText(Number(el.dataset.at));
  for (const el of document.querySelectorAll(".log-age")) el.textContent = ageShort(Number(el.dataset.at));
  for (const el of document.querySelectorAll(".call-result.running[data-at]")) el.textContent = runningLabel(Number(el.dataset.at), Date.now());
  for (const el of document.querySelectorAll(".usage-age")) el.textContent = ageSince(Number(el.dataset.at));
}, 1_000);
window.addEventListener("scroll", () => {
  const chat = state.chat;
  if (!chat || !route()) return;
  letRoomGo(app.hubParts?.get("body")?.el);
  // A prompt can sit just inside the normal follow margin. A font reflow must not pull it under the band.
  // A jump near the end stays put until the reader scrolls: a resize's restore moves it with them.
  const hold = chat.following ? undefined : chat.hold;
  if (hold?.id) {
    if (restoring) hold.y = window.scrollY;
    if (Math.abs(window.scrollY - hold.y) <= 1) return;
    // The header changed height and the browser scrolled to match: the words did not move, so it was not the reader.
    if (hold.answer && Math.abs((turnEl(hold.id)?.querySelector(".turn-body")?.getBoundingClientRect().top ?? NaN) - hold.top) <= 1) { placeAnswer(chat, hold.id); return; }
    if (hold.el?.isConnected && Math.abs(hold.el.getBoundingClientRect().top - hold.top) <= 1) { hold.y = window.scrollY; return; }
    // The reader moved on: Latest stays, the place is theirs.
    chat.hold = hold.quiet ? undefined : { released: true };
  }
  const following = fromEnd() <= (app.hubParts?.get("body")?.el.hubQuestion ? 1 : FOLLOW_PX);
  // While editing, the end is read, not followed.
  if (state.edit) { if (following && chat.newMessages) goToEnd(); return; }
  if (following === chat.following) return;
  chat.following = following;
  // The reader came back to the end by hand.
  if (following && chat.newMessages) goToEnd();
  else if (following && chat.hold) { chat.hold = undefined; render(false); }
}, { passive: true });
setInterval(() => {
  if (document.hidden || state.stale || state.pending.size || detailLoading) return;
  const pane = paneRequest();
  if (pane) loadPaneDetail(pane, true);
  else if (route()) void loadDetail();
}, DETAIL_POLL_MS);
// Spend and history can change without the band's quota: an open Usage screen reads again now and then.
setInterval(() => { if (pageView() === "usage" && !document.hidden && !state.stale) void loadUsage(); }, USAGE_POLL_MS);
// ---- theme ----

// The Pi theme arrives as `/theme.css`; its `--look` names the sheet. `none` is the page's own palette.
let shownLook = getComputedStyle(document.documentElement).getPropertyValue("--look").trim() || "none";
let wantedLook = shownLook;
/** The browser's chrome takes the band's colour. */
const syncThemeColor = () => { document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue("--band").trim(); };
/** Load a changed theme beside the one that shows, and swap only once it has loaded: the page never flashes its own palette. */
function syncLook(look = "none") {
  if (look === wantedLook) return;
  wantedLook = look;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `/theme.css?v=${encodeURIComponent(look)}`;
  link.dataset.theme = "";
  // While a preview shows, the saved sheets are off, and this one changes behind it.
  link.media = document.querySelector("link[data-theme]")?.media ?? "";
  link.onload = () => {
    // A newer theme overtook this one while it loaded.
    if (wantedLook !== look) { link.remove(); return; }
    for (const old of document.querySelectorAll("link[data-theme]")) if (old !== link) old.remove();
    shownLook = look;
    // The saved theme's own sheet is here, or a newer one that overtook it.
    if (preview?.saved) { preview.saved = look; endPreview(); }
    syncThemeColor();
    themeMoved?.();
    // Drawings hold the colours they were served with.
    render(false);
  };
  // The server refuses a sheet that is no longer current; the next snapshot or keep-alive asks again.
  link.onerror = () => {
    link.remove();
    if (wantedLook !== look) return;
    wantedLook = shownLook;
    // A newer theme shows already, or the sheet is asked for again: a saved preview never outlives its answer.
    if (preview?.saved) { preview.saved = shownLook; endPreview(); }
  };
  document.head.append(link);
}

// ---- theme picker ----

const THEME = "Theme";
/** The theme this page tries on: its sheet, and `saved` once it is the saved theme and only waits for that sheet to load. */
let preview;
/** The open picker's answer to a theme saved elsewhere. */
let themeMoved;
/** Reads of the choices; only the last one draws the picker. */
let themeReads = 0;

/** Show a theme on this page only. The saved sheets stay loaded beside it, switched off, so going back needs no request. */
function previewTheme(setting, failed) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `/theme-preview.css?theme=${encodeURIComponent(setting)}`;
  link.media = "not all";
  const last = preview?.link;
  preview = { link, last: last?.media ? preview.last : last };
  const mine = preview;
  link.onload = () => {
    if (preview !== mine) { link.remove(); return; }
    link.media = "";
    mine.last?.remove();
    mine.last = undefined;
    for (const saved of document.querySelectorAll("link[data-theme]")) saved.media = "not all";
    syncThemeColor();
  };
  link.onerror = () => { link.remove(); if (preview === mine) failed(); };
  document.head.append(link);
}

/** Back to the saved theme, however the picker closed. A theme just saved keeps its preview until its own sheet is there. */
function endPreview() {
  if (!preview || (preview.saved && preview.saved !== shownLook)) return;
  for (const saved of document.querySelectorAll("link[data-theme]")) saved.media = "";
  preview.last?.remove();
  preview.link.remove();
  preview = undefined;
  syncThemeColor();
}

/**
 * The terminal's theme picker: the same choices and the same saved setting, and the lists' two switches. A theme shows at
 * once; only Use theme saves. What was not changed here is not sent, so it never undoes another device's choice.
 */
async function openTheme() {
  const shell = (...body) => () => h("div", { class: "sheet theme-picker" }, h("h2", {}, THEME), body);
  const read = themeReads += 1;
  const current = openSheet(THEME, shell(h("p", { class: "notice theme-body" }, "Loading themes…")));
  let data;
  try { data = await getJson("/api/themes"); }
  catch (error) { if (current() && read === themeReads) openSheet(THEME, shell(h("p", { class: "receipt rejected theme-body" }, `Unavailable · ${error.message}`), h("div", { class: "sheet-foot" }, closeButton()))); return; }
  if (!current() || read !== themeReads) return;

  const names = data.themes.map((theme) => theme.name);
  let setting = data.setting;
  let touched = false;
  /** The switches pressed here, by name. One pressed back stays, so its save never sends the theme this picker opened with. */
  const flipped = {};
  let saving = false;
  const receipt = h("p", { class: "receipt", role: "status" });
  const tell = (text = "", rejected = true) => { receipt.className = `receipt${text && rejected ? " rejected" : ""}`; receipt.textContent = text; };
  const choose = (next) => {
    setting = next;
    touched = true;
    use.disabled = false;
    tell();
    previewTheme(next, () => { if (current()) tell("This theme could not be shown · Check the connection, or choose another"); });
  };
  const row = (checked, label, extra, pick) => h("label", { class: "option" },
    h("input", { type: "radio", name: "theme", checked, onchange: pick, onkeydown: enter }), h("span", {}, h("span", { class: "option-label" }, label), extra));
  const enter = (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); if (!event.repeat) void save(); } };
  const side = (label, value) => h("label", { class: "theme-side" }, h("span", {}, label),
    h("select", { class: "field", "aria-label": `${label} theme`, onchange: () => { automatic.querySelector("input").checked = true; choose(pair()); } },
      // A saved theme that is gone still shows its name.
      [...names, ...names.includes(value) ? [] : [value]].map((name) => h("option", { value: name, selected: name === value }, name))));
  const light = side("Light", data.pair.lightTheme), dark = side("Dark", data.pair.darkTheme);
  const pair = () => [light, dark].map((label) => label.querySelector("select").value).join("/");
  const automatic = row(data.setting === pair(), "Automatic", h("div", { class: "option-desc" }, "Follows the light or dark setting of each device"), () => choose(pair()));
  const marks = ([page, ...colors]) => {
    const strip = h("span", { class: "theme-marks", "aria-hidden": "true" }, colors.map((color) => { const mark = h("i", {}); mark.style.background = color; return mark; }));
    strip.style.background = page;
    return strip;
  };
  const rows = data.themes.map((theme) => row(data.setting === theme.name, theme.name,
    theme.marks ? marks(theme.marks) : h("div", { class: "option-desc" }, "The web keeps its own colours"), () => choose(theme.name)));
  const sync = h("input", { type: "checkbox", checked: data.syncPi, onkeydown: enter, onchange: () => { touched = true; } });
  const mark = (name, label, desc) => h("label", { class: "option" },
    h("input", { type: "checkbox", checked: data[name], onkeydown: enter, onchange: ({ target }) => {
      flipped[name] = target.checked;
      use.disabled = !known && !touched && !Object.keys(flipped).length;
      tell();
    } }), h("span", {}, h("span", { class: "option-label" }, label), desc && h("div", { class: "option-desc" }, desc)));
  const use = h("button", { class: "btn primary", type: "button", onclick: () => void save() }, "Use theme");
  const known = Boolean(automatic.querySelector("input").checked || names.includes(data.setting));
  use.disabled = !known;

  async function save() {
    if (saving || use.disabled) return;
    saving = true;
    tell("Saving…", false);
    // The choice sent is the one shown until the answer; Cancel still leaves.
    const focus = document.activeElement;
    for (const part of choices) part.inert = true;
    const themed = touched || !Object.keys(flipped).length;
    const result = await post("/api/theme", { ...flipped, ...(themed ? { theme: setting, syncPi: sync.checked } : {}) });
    saving = false;
    for (const part of choices) part.inert = false;
    if (result.kind === "accepted") {
      const { look, note } = result.data;
      if (current()) {
        if (preview) preview.saved = look;
        leaveSheet();
      }
      syncLook(look);
      showStatus(`${themed ? "Theme saved" : "Saved"} · ${note ?? "on every device"}`);
      return;
    }
    const text = result.kind === "unknown" ? "Not confirmed · Check the connection, then try again" : `Not saved · ${result.data.error ?? `HTTP ${result.status}`}`;
    if (current()) { tell(text); focus.focus({ preventScroll: true }); } else showStatus(`Theme: ${text}`);
  }

  const choices = [
    h("label", { class: "option" }, sync, h("span", { class: "option-label" }, "Same theme in Pi and all sessions")),
    h("div", { class: "theme-body" }, h("div", { role: "radiogroup", "aria-label": THEME },
      !known && h("p", { class: "notice" }, `${data.setting} is not installed`), automatic, h("div", { class: "theme-sides" }, light, dark), rows),
      h("div", { class: "theme-lists", role: "group", "aria-labelledby": "theme-lists" }, h("p", { class: "label", id: "theme-lists" }, "In the lists, on all devices"),
        mark("projectColors", "Project colors", "Shown with two or more projects"), mark("modelIcons", "Model icons")))];
  openSheet(THEME, shell(choices,
    h("div", { class: "theme-foot" }, receipt, h("div", { class: "sheet-foot" }, closeButton("Cancel", "link-btn"), use))));
  const chosen = settings.querySelector(".theme-body [type=radio]:checked") ?? automatic.querySelector("input");
  chosen.closest(".option").scrollIntoView({ block: "center" });
  chosen.focus({ preventScroll: true });
  // Saved elsewhere: an untouched picker shows the new choice; one in use keeps its own, and Cancel leads to the new theme.
  themeMoved = () => { if (current() && !touched && !Object.keys(flipped).length && !saving) void openTheme(); };
}

syncThemeColor();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncThemeColor);

// Rows and the readout fit by measured width, and the bundled font swaps in after the first paint.
const refit = () => { fitRows(document.body); for (const readout of document.querySelectorAll(".readout")) fitReadout(readout); if (atAnswer(state.chat)) placeAnswer(state.chat, state.chat.hold.id); };
void document.fonts.ready.then(refit);
document.fonts.addEventListener("loadingdone", refit);
readFilters();
// The address in the page's own form, so a later step never sees it as a change of filters.
writeFilters();
connect();
onRoute();
