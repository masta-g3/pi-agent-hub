// Phone inbox for pi-agent-hub. Producer text only ever reaches the page through text nodes.
import { acceptPage, clearTranscript, newTranscript } from "/transcript.js";
import { settleSent, splitPrompt } from "/chat.js";
import { renderMarkdown } from "/markdown.js";
import { skillMatches, toSkillCommand } from "/skill-reply.js";

const STALE_MS = 10_000;
const DETAIL_POLL_MS = 1_500;
const FOLLOW_PX = 120;             // this close to the end, the view follows new messages
const TIME_GAP_MS = 5 * 60_000;    // a turn shows its time only after a pause this long
const WRITE_TIMEOUT_MS = 15_000;
const INLINE_CARD_LIMIT = 8;
const TIER_LABELS = { "needs-you": "NEEDS YOU", health: "HEALTH", new: "NEW", active: "ACTIVE", quiet: "QUIET", backlog: "BACKLOG", archived: "ARCHIVED" };
// The dashboard card's list marks, so the phone reads the same.
const LIST_MARKS = { done: "✓", active: "◉", pending: "·", attention: "!", skipped: "–" };
// Rail keys carry the dashboard's step marks.
const STEP_MARKS = { done: "✓ ", active: "◉ ", pending: "· " };
// The dashboard's fleet meter: one mark per session, a distinct shape per tier so tiers read without colour.
const FLEET_MARKS = { "needs-you": "●", health: "×", new: "◉", active: "◐", quiet: "·" };
/** A tier with more sessions than this shows its mark and count instead of one mark per session. */
const FLEET_GROUP_MARKS = 10;
const METER_CELLS = 8;
// The tier counts that carry a tone: your move and fault.
const TIER_TONES = { "needs-you": "request", health: "fault" };
const CLOSURE_LABELS = { done: "Done", abandoned: "Abandoned" };
const CARD_SHEET = "Session card";
const QUOTA_LOW = 25;              // percent left at or under which a quota reads as a warning
const CONTEXT_HIGH = 80;           // percent of the context window used at or over which it reads as a warning
const STATUS_GLYPHS = { starting: "●", running: "●", waiting: "◐", idle: "○", error: "×", stopped: "-" };
const KIND_GLYPHS = { question: "?", ready: "✓", blocked: "!" };
const KIND_LABELS = { question: "Question", ready: "Ready", blocked: "Blocked" };
const STATUS_WORDS = { starting: "Starting", running: "Working", waiting: "Waiting", idle: "Idle", error: "Error", stopped: "Stopped" };
// You and the agent are told apart by layout; other kinds keep a visible name.
const ROLE_LABELS = { user: "You", assistant: "Agent", question: "Question", answer: "Your answer" };
const QUIET_ROLES = new Set(["user", "assistant"]);
// Pi's own commands the reply box can run; the bridge performs them while Pi is idle.
const PI_COMMANDS = [{ name: "compact", description: "Summarize the conversation to free context; text after it guides the summary" }, { name: "reload", description: "Reload extensions, skills, prompts and themes" }];
const SENT_LABELS = { sending: "Sending…", unknown: "Delivery unknown" };

const state = {
  snapshot: undefined,
  snapshotAt: 0,
  lastEventAt: 0,
  stale: true,
  collapsed: new Set(["quiet", "backlog", "archived"]),
  search: undefined,           // list filter text while the search row is open
  detail: undefined,           // { id, data?, missing? }
  chat: undefined,             // transcript of the open session: { id, piSessionId, ...newTranscript() }
  sent: [],                    // replies shown before Pi records them: { localId, text, delivery, status }
  earlier: false,              // an earlier page is loading
  reveal: undefined,           // id of the first message the last poll added
  inline: new Map(),           // session id -> { requestId, question?, toolCallId?, selected? }
  forms: new Map(),            // "id:toolCallId" -> per-question { option, selected:Set, text, notes }
  drafts: new Map(),           // "id:piSessionId" -> reply text
  receipts: new Map(),         // session id -> { kind, text }
  pending: new Set(),          // session ids with a write in flight
  listY: 0,                    // list scroll position, restored on return
  sheet: undefined,            // the open card sheet: { id, confirm? } where confirm freezes the target it acts on
};

const app = document.getElementById("app");
const side = document.getElementById("side");
// From this width the list stays beside the open session, unless the reader hid it.
const roomy = matchMedia("(min-width: 900px)");
// A hardware keyboard: Enter sends. A touch keyboard keeps Enter for a new line.
const desk = matchMedia("(hover: hover) and (pointer: fine)");
// Ctrl+K and Ctrl+B move the caret in a macOS text box, so Apple devices use Command.
const APPLE = /Mac|iPhone|iPad/u.test(navigator.platform);
const MOD = APPLE ? "⌘" : "Ctrl+";
const SIDE_KEY = "hub.sessionList";
// A browser that blocks storage throws on access: the choice then lasts for the visit.
const stored = (use) => { try { return use(localStorage); } catch { return undefined; } };
let sideOff = stored((store) => store.getItem(SIDE_KEY)) === "off";
const split = () => roomy.matches && !sideOff;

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
const route = () => /^#\/s\/([a-zA-Z0-9_-]+)$/.exec(location.hash)?.[1];
const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const draftKey = (session) => `${session.id}:${session.piSessionId ?? ""}`;

/** How long the agent has been working: 45s, 2m, 1h 5m. */
function runTime(since) {
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000));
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

/** iOS can leave a suspended page's stream open but silent, and EventSource only retries a closed one. */
function connect() {
  events?.close();
  connectedAt = Date.now();
  events = new EventSource("/api/events");
  events.addEventListener("snapshot", (event) => {
    state.snapshot = JSON.parse(event.data);
    state.snapshotAt = state.lastEventAt = Date.now();
    const wasStale = state.stale;
    state.stale = false;
    loadInlineQuestions();
    render();
    if (wasStale && route()) void loadDetail();
  });
  events.addEventListener("ping", () => { state.lastEventAt = Date.now(); });
}

function watchConnection() {
  const stale = Date.now() - state.lastEventAt > STALE_MS;
  if (stale !== state.stale || stale) { state.stale = stale; render(); }
  // Reopen a silent stream, at most once per stale interval.
  if (stale && Date.now() - connectedAt > STALE_MS) connect();
}

async function getJson(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return response.json();
}

/** The questionnaires the open chat shows as forms, beside the list. */
function chatForms() {
  const interaction = split() ? state.detail?.data?.interaction : undefined;
  return interaction?.canAnswer ? interaction.pending.map((pending) => pending.toolCallId).join("\n") : "";
}

/** A question request can be answered on its list card, one question at a time. */
function loadInlineQuestions() {
  const cards = rows().filter((row) => row.attention?.kind === "question" && row.attention.requestId && row.canInteract).slice(0, INLINE_CARD_LIMIT);
  for (const [id, entry] of state.inline) {
    if (!cards.some((row) => row.id === id && row.attention.requestId === entry.requestId)) state.inline.delete(id);
  }
  for (const row of cards) {
    if (state.inline.has(row.id)) continue;
    const entry = { requestId: row.attention.requestId };
    state.inline.set(row.id, entry);
    getJson(`/api/sessions/${row.id}?conversation=0`).then((data) => {
      const pending = data.interaction?.pending ?? [];
      // Send also dismisses the card's request, so the card answers only when that request is the one questionnaire.
      if (!data.interaction?.canAnswer || pending.length !== 1) return;
      entry.request = pending[0];
      entry.step = 0;
      render();
    }).catch(() => { state.inline.delete(row.id); });
  }
}

let detailToken = 0;
let detailLoading = false;
let detailAgain = false;

/** One read at a time. A call during a read discards that read's result and reads once more after it. */
async function loadDetail() {
  if (!route()) return;
  detailToken += 1;
  if (detailLoading) { detailAgain = true; return; }
  detailLoading = true;
  try {
    do {
      detailAgain = false;
      const id = route();
      if (!id) break;
      const token = detailToken;
      let data;
      let missing = false;
      try { data = await getJson(`/api/sessions/${id}`); }
      catch (error) { if (error.status !== 404) continue; missing = true; }
      if (token !== detailToken || route() !== id) continue;
      const had = chatForms();
      if (missing || !data.session) state.detail = { id, missing: true };
      else applyDetail(id, data);
      // The list card gives up, or takes back, the form the chat shows.
      render(had !== chatForms());
    } while (detailAgain);
  } finally { detailLoading = false; }
}

function applyDetail(id, data) {
  state.detail = { id, data };
  const piSessionId = data.session.piSessionId;
  // Leaving the screen drops the transcript, so only a restarted session can differ here.
  if (!state.chat || state.chat.piSessionId !== piSessionId) {
    state.chat = { id, piSessionId, openNotes: new Set(), ...newTranscript() };
    state.sent = [];
  }
  if (!data.conversation) return;
  const chat = state.chat;
  const branchId = chat.branchId;
  const appended = acceptPage(chat, data.conversation);
  // A reply sent on a branch the session has left will not be recorded on this one.
  state.sent = branchId !== undefined && branchId !== chat.branchId ? [] : settleSent(state.sent, appended);
  // Not for a first or replaced page: those open at the end.
  if (appended.length && appended.length < chat.items.length) state.reveal = appended[0].id;
}

async function loadEarlier() {
  const chat = state.chat;
  if (!chat?.before || state.earlier) return;
  const { branchId, before } = chat;
  state.earlier = true;
  render(false);
  let page;
  let refused = false;
  try { page = await getJson(`/api/sessions/${chat.id}/conversation?before=${encodeURIComponent(before)}&branch=${encodeURIComponent(branchId)}`); }
  catch (error) { refused = error.status === 409; }
  state.earlier = false;
  // Apply only to the transcript and cursor the page was requested for.
  const current = state.chat === chat && chat.branchId === branchId && chat.before === before;
  if (current && refused) {
    // The cursor is no longer on the session's branch: start again from the newest page.
    clearTranscript(chat);
    void loadDetail();
  }
  // Keep the message that was first where it is on screen. Its element may be rebuilt, so it is found by id.
  // The first message on screen: the first loaded one may sit inside a fold.
  const anchor = [...app.hubParts?.get("body")?.el.hubParts?.keys() ?? []].find((key) => key.startsWith("t:"));
  // Its body, not the turn: the time stamp above it can come or go as earlier messages arrive.
  const top = () => app.hubParts?.get("body")?.el.hubParts?.get(anchor)?.el.querySelector(".turn-body")?.getBoundingClientRect().top;
  const was = top();
  if (current && page) acceptPage(chat, page, true);
  render(false);
  const now = top();
  if (current && page && was !== undefined && now !== undefined) window.scrollBy(0, now - was);
}

/** Every write shows a receipt and is sent once; a lost response is unknown, never retried. Returns the receipt kind. */
async function write(session, action, body) {
  if (state.pending.has(session.id) || state.stale) return undefined;
  state.pending.add(session.id);
  // A read that began before this write cannot show its effect.
  detailToken += 1;
  state.receipts.set(session.id, { kind: "submitting", text: "Submitting…" });
  render();
  let receipt;
  try {
    const response = await fetch(`/api/sessions/${session.id}/${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    });
    const result = await response.json().catch(() => ({}));
    if (response.ok) receipt = { kind: "accepted", text: `Accepted · ${clock()}` };
    else if (response.status === 504) receipt = { kind: "unknown", text: "Delivery unknown · Check Pi before retrying" };
    else receipt = { kind: "rejected", text: `Rejected · ${result.error ?? `HTTP ${response.status}`}` };
  } catch {
    receipt = { kind: "unknown", text: "Delivery unknown · Check Pi before retrying" };
  }
  state.pending.delete(session.id);
  state.receipts.set(session.id, receipt);
  render();
  if (route() === session.id) void loadDetail();
  return receipt.kind;
}

const target = (session) => ({ piSessionId: session.piSessionId, instanceId: session.instanceId });
const markRead = (session) => write(session, "read", { piSessionId: session.piSessionId, requestId: session.attention?.requestId });
const resumable = (session) => session.status === "stopped" || session.status === "error";

// ---- shared pieces ----

function connection(compact) {
  const label = state.stale ? "Offline" : "Live";
  return h("span", { class: `conn ${state.stale ? "off" : "on"}`, title: label, role: "status", "aria-label": label },
    h("span", { class: "conn-dot", "aria-hidden": "true" }, "●"), !compact && label);
}

function staleBanner() {
  if (!state.stale) return undefined;
  return h("div", { class: "stale", role: "status" }, state.snapshotAt ? `Reconnecting · data from ${ageSince(state.snapshotAt)}` : "Connecting…");
}

function receiptLine(sessionId) {
  const receipt = state.receipts.get(sessionId);
  return receipt && h("div", { class: `receipt ${receipt.kind}`, role: "status" }, receipt.text);
}

function meta(session) {
  const parts = [];
  if (session.closure) parts.push(CLOSURE_LABELS[session.closure]);
  else if ((session.stepShort || session.step) && !session.attention) parts.push(h("span", { class: "step" }, session.stepShort || session.step));
  if (session.attention && session.group) parts.push(session.group);
  if (session.runningSubagents) parts.push(h("span", { class: "live" }, `↳${session.runningSubagents}`));
  if (session.hiddenChildRequests) parts.push(h("span", { class: "request" }, `?${session.hiddenChildRequests} child`));
  if (session.age) parts.push(session.age);
  return h("span", { class: "meta" }, parts.flatMap((part, index) => index ? [" · ", part] : [part]));
}

/** The dashboard's eight-cell meter, filled by class. The number beside it is the reading; the cells only show it. */
function meter(completed, total, warn = false) {
  const filled = Math.max(0, Math.min(METER_CELLS, Math.round((completed / total) * METER_CELLS)));
  return h("span", { class: `meter${warn ? " warn" : ""}`, "aria-hidden": "true" },
    Array.from({ length: METER_CELLS }, (_, index) => h("i", { class: index < filled ? "on" : undefined })));
}

const taskCount = (progress) => `${progress.completed}/${progress.total}`;

// ---- list ----

function listRow(session) {
  const attention = session.attention;
  const fault = session.status === "error";
  const live = session.status === "running" || session.status === "starting";
  const glyph = attention ? h("span", { class: "glyph request", title: KIND_LABELS[attention.kind] }, KIND_GLYPHS[attention.kind])
    : h("span", { class: `glyph${fault ? " fault" : live ? " live" : ""}`, title: session.status }, STATUS_GLYPHS[session.status]);
  const open = session.id === route();
  const inline = state.inline.get(session.id);
  // Beside its open chat, the card leaves the answer form to the chat, once the chat shows it.
  const stepper = Boolean(attention && inline?.request && inline.requestId === attention.requestId)
    && !(open && chatForms().split("\n").includes(inline.request.toolCallId));
  const main = h("a", { class: "row-main", href: `#/s/${session.id}`, "aria-current": open ? "page" : undefined, onclick: openFromList },
    h("div", { class: "head" }, glyph, h("span", { class: "title" }, session.title), meta(session)),
    // The stepper asks the question itself, so the card does not repeat it.
    attention && !stepper && h("p", { class: "request-text clamp" }, attention.text),
    attention?.recommendation && h("p", { class: "sub rec" }, `Recommends: ${attention.recommendation}`),
    // A working agent shows what it does now; an older note would read as current.
    !attention && session.work ? h("p", { class: `sub one-line${session.work.tool ? " live mono" : " thinking"}` }, session.work.tool ?? "Thinking")
      : !attention && session.statusLine && h("p", { class: `sub one-line${fault ? " fault" : ""}` }, session.statusLine),
    session.progress && h("div", { class: "row-meter", role: "img", "aria-label": `${session.progress.completed} of ${session.progress.total} done` },
      meter(session.progress.completed, session.progress.total), h("span", { class: "count", "aria-hidden": "true" }, taskCount(session.progress))));
  if (!attention && !fault) return h("li", { class: "row" }, main);
  return h("li", { class: `row plate${fault && !attention ? " fault" : ""}` }, main, stepper ? inlineActions(session) : undefined, receiptLine(session.id));
}

const answered = (question, entry) => Boolean(entry.text.trim()) || (question.multiSelect ? entry.selected.size > 0 : entry.option !== undefined);

/**
 * The list card's answer stepper: one question at a time, dots for progress. A single choice moves on by itself;
 * nothing is sent until Send, after the last question. Answers live in the same form as the chat's.
 */
function inlineActions(session) {
  const inline = state.inline.get(session.id);
  const request = inline?.request;
  if (!request || inline.requestId !== session.attention?.requestId) return undefined;
  const form = formFor(session, request);
  const count = request.questions.length;
  const step = Math.min(inline.step, count - 1);
  const question = request.questions[step];
  const entry = form[step];
  const busy = state.pending.has(session.id) || state.stale;
  const last = step === count - 1;
  const go = (to) => { inline.step = to; render(); };
  const next = () => go(last ? step : step + 1);

  const dots = count > 1 && h("span", { class: "dots-nav" }, request.questions.map((item, index) => h("button", {
    type: "button", class: "dot-btn", "aria-label": `Question ${index + 1}${answered(item, form[index]) ? ", answered" : ""}`,
    "aria-current": index === step ? "step" : undefined, onclick: () => go(index),
  }, index === step ? "●" : answered(item, form[index]) ? "✓" : "○")));
  const options = question.options.map((option, index) => {
    const on = question.multiSelect ? entry.selected.has(index) : entry.option === index;
    return h("button", { class: "opt", type: "button", "aria-pressed": String(on), disabled: busy, onclick: () => {
      entry.text = "";
      if (question.multiSelect) { if (on) entry.selected.delete(index); else entry.selected.add(index); render(); return; }
      entry.option = index;
      if (last) render(); else next();
    } }, h("span", { class: "opt-label" }, option.label), option.description && h("span", { class: "opt-desc" }, option.description));
  });
  const typed = h("input", { class: "field", type: "text", autocomplete: "off", value: entry.text, placeholder: "Type an answer", "aria-label": "Type an answer",
    "data-focus": `typed:${session.id}:${step}`, enterKeyHint: last ? "done" : "next", disabled: busy,
    oninput: (event) => {
      entry.text = event.target.value;
      if (entry.text.trim()) { entry.option = undefined; entry.selected.clear(); }
      render();
    },
    onkeydown: (event) => { if (event.key === "Enter" && entry.text.trim()) { event.preventDefault(); if (!last) next(); } } });
  const answers = answersFor(request, form);
  const sendLabel = count === 1 ? "Send answer" : `Send ${count} answers`;
  return h("div", { class: "stepper" },
    h("div", { class: "step-head" },
      h("span", { class: "label" }, count > 1 ? `${question.header} · ${step + 1} of ${count}` : question.header), dots),
    h("p", { class: "ask pre" }, question.ask),
    question.conditions.length ? h("ul", { class: "conditions" }, question.conditions.map((condition) => h("li", {}, condition))) : undefined,
    question.context && h("p", { class: "notice pre" }, question.context),
    question.multiSelect && h("div", { class: "opt-hint" }, "Choose any"),
    h("div", { class: "opts" }, options),
    question.options.some((option) => option.preview || option.hasPreview) && h("a", { class: "opt-more", href: `#/s/${session.id}`, onclick: openFromList }, "See previews in chat ›"),
    typed,
    h("div", { class: "step-foot" },
      step > 0 ? h("button", { class: "link-btn", type: "button", onclick: () => go(step - 1) }, "‹ Back") : undefined,
      h("span", { class: "grow" }),
      last
        // Answers cannot be undone, so sending is always its own tap.
        ? h("button", { class: "send", type: "button", disabled: busy || !answers, onclick: async () => {
            const current = answersFor(request, formFor(session, request));
            if (!current) return;
            const sent = await write(session, "answer", { ...target(session), toolCallId: request.toolCallId, requestId: inline.requestId, answers: current });
            if (sent === "accepted") { state.inline.delete(session.id); state.forms.delete(`${session.id}:${request.toolCallId}`); }
          } }, answers ? sendLabel : "Answer each question")
        : h("button", { class: "send ghost", type: "button", disabled: busy || !answered(question, entry), onclick: next }, "Next")));
}

/** One search over what a row shows: title, group, ticket, subtitle, step and request. */
function matches(session, query) {
  const haystack = [session.title, session.group, session.ticketId, session.subtitle, session.step, session.attention?.text].filter(Boolean).join("\n").toLowerCase();
  return haystack.includes(query);
}

/** The tightest quota window across accounts, as one band chip. */
function quotaChip(limits) {
  const windows = limits?.flatMap((account) => account.windows.map((window) => ({ ...window, stale: account.stale }))) ?? [];
  if (!windows.length) return undefined;
  const tight = windows.reduce((a, b) => b.left < a.left ? b : a);
  const label = `${tight.stale ? "~" : ""}${tight.left}%`;
  return h("button", { class: `quota${tight.left <= QUOTA_LOW ? " low" : ""}`, type: "button", "aria-label": `Limits, ${tight.left}% left`, onclick: () => openSheet("Limits", () => limitsSheet(state.snapshot?.limits ?? [])) }, label);
}

function searchRow() {
  if (state.search === undefined) return undefined;
  return h("div", { class: "search" },
    h("input", { class: "field", type: "search", autocomplete: "off", enterKeyHint: "search", placeholder: "Search sessions", "aria-label": "Search sessions",
      value: state.search, "data-focus": "search",
      oninput: (event) => { state.search = event.target.value; render(); },
      onkeydown: (event) => {
        // Enter and Escape that belong to an input method choose or cancel its text.
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") closeSearch();
        if (event.key !== "Enter") return;
        event.target.blur();
        // Beside the chat, Enter opens the first match, as a command palette does.
        const first = split() && state.search.trim() ? shownRows()[0] : undefined;
        if (!first) return;
        state.search = undefined;
        openSession(first.id);
        render();
      } }),
    h("button", { class: "link-btn", type: "button", "aria-label": "Clear search", onclick: closeSearch }, "✕"));
}

function openSearch() {
  if (state.search !== undefined) { closeSearch(); return; }
  findSessions();
}

/** Open the search row and put the caret in it, from any screen. */
function findSessions() {
  if (route() && !split()) { history.pushState(null, "", "#/"); onRoute(); }
  state.search ??= "";
  render();
  const field = document.querySelector('[data-focus="search"]');
  field?.focus();
  field?.select();
}

function closeSearch() {
  state.search = undefined;
  render();
}

/** A line icon in the text color; an emoji would ignore the theme. */
function lineIcon(paths, size = 22) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", width: String(size), height: String(size), fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(key, value);
  for (const d of paths) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const bellIcon = () => lineIcon(["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0"]);
const sideIcon = () => lineIcon(["M3 5h18v14H3z", "M9 5v14"]);

/** Only where the list can sit beside the session. */
function sideToggle() {
  if (!roomy.matches) return undefined;
  const label = sideOff ? "Show session list" : "Hide session list";
  return h("button", { class: "icon-btn side-toggle", type: "button", "aria-label": label, title: `${label} (${MOD}B)`, onclick: toggleSide }, sideIcon());
}

function toggleSide() {
  sideOff = !sideOff;
  stored((store) => store.setItem(SIDE_KEY, sideOff ? "off" : "on"));
  render();
}

const folded = (tier, query) => !query && tier !== "needs-you" && tier !== "new" && state.collapsed.has(tier);

/** The list's sections after the search filter: tiers, then Backlog, then Archived. */
function listSections() {
  const snapshot = state.snapshot;
  const query = state.search?.trim().toLowerCase();
  return [...snapshot?.tiers ?? [],
    ...snapshot?.backlog?.length ? [{ tier: "backlog", sessions: snapshot.backlog }] : [],
    ...snapshot?.archived?.length ? [{ tier: "archived", sessions: snapshot.archived }] : []]
    .map((tier) => ({ ...tier, sessions: query ? tier.sessions.filter((session) => matches(session, query)) : tier.sessions }))
    .filter((tier) => tier.sessions.length);
}

/** Sessions in the order the list shows them; folded sections are left out. */
function shownRows() {
  const query = state.search?.trim().toLowerCase();
  return listSections().filter((tier) => !folded(tier.tier, query)).flatMap((tier) => tier.sessions);
}

/** `j` and `k`: the session after or before the open one, in list order. */
function stepSession(delta) {
  const list = shownRows();
  if (!list.length) return;
  const at = list.findIndex((row) => row.id === route());
  const next = list[at < 0 ? (delta > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + delta))];
  if (next.id === route()) return;
  openSession(next.id);
  side.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
}

/** From a session, the new one takes its history entry, so Back still leads to the list. */
function openSession(id) {
  // The open session keeps its transcript and place.
  if (id === route()) return;
  if (route()) history.replaceState(history.state, "", `#/s/${id}`);
  else history.pushState({ fromList: true }, "", `#/s/${id}`);
  onRoute();
}

/**
 * The header's fleet meter over the full snapshot, in tier order. Each group is a key to its tier: a tap unfolds the
 * tier and brings it under the band. While a search hides the tier, the tap does nothing.
 */
function fleetMeter(root) {
  const tiers = state.snapshot?.tiers ?? [];
  if (!tiers.length) return undefined;
  return h("span", { class: "fleet", role: "group", "aria-label": "Fleet" }, tiers.map(({ tier, sessions }) => {
    const mark = FLEET_MARKS[tier];
    const count = sessions.length;
    return h("button", { class: `fleet-group ${tier}`, type: "button", "data-tier": tier, "aria-label": `${count} ${TIER_LABELS[tier].toLowerCase()}`, onclick: () => showTier(root, tier) },
      count > FLEET_GROUP_MARKS ? `${mark}${count}` : mark.repeat(count));
  }));
}

function showTier(root, tier) {
  const query = state.search?.trim().toLowerCase();
  if (!listSections().some((section) => section.tier === tier)) return;
  if (folded(tier, query)) { state.collapsed.delete(tier); render(); }
  const head = root.querySelector(`.tier-head[data-tier="${tier}"]`);
  const band = root.querySelector(".band");
  if (!head || !band) return;
  const by = head.getBoundingClientRect().top - band.getBoundingClientRect().bottom;
  // The tapped key may have been rebuilt: focus follows the reader to the tier.
  head.focus({ preventScroll: true });
  // Beside a session the list scrolls itself; alone it scrolls the window.
  if (root === side) side.scrollBy(0, by); else window.scrollBy(0, by);
}

function listView(root) {
  const snapshot = state.snapshot;
  const count = snapshot?.requestCount ?? 0;
  const band = h("header", { class: "band" },
    h("div", { class: "band-row" },
      h("h1", { class: "band-title" }, "Hub"),
      // The word drops on narrow screens; the number always stays.
      h("span", { class: "band-fill" }),
      sideToggle(),
      quotaChip(snapshot?.limits),
      h("button", { class: "icon-btn find", type: "button", "aria-label": "Search", "aria-pressed": String(state.search !== undefined), onclick: openSearch }, "⌕"),
      h("button", { class: "icon-btn", type: "button", "aria-label": "New session", disabled: state.stale, onclick: openNewSession }, "+"),
      connection(true),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Notifications", onclick: openSettings }, bellIcon())),
    fleetMeter(root),
    searchRow(),
    staleBanner());
  const list = h("main", { class: "list" });
  const query = state.search?.trim().toLowerCase();
  const sections = listSections();
  if (!snapshot) list.append(h("p", { class: "empty" }, "Loading sessions…"));
  else if (query && !sections.length) list.append(h("p", { class: "empty" }, "No matches"));
  else if (!snapshot.tiers.length) list.append(h("p", { class: "empty" }, "No active sessions."));
  for (const tier of sections) {
    // A search shows every match; folding returns when it is cleared.
    const collapsible = !query && tier.tier !== "needs-you" && tier.tier !== "new";
    const collapsed = folded(tier.tier, query);
    const tone = TIER_TONES[tier.tier];
    const label = [TIER_LABELS[tier.tier], h("span", { class: `tier-count${tone ? ` ${tone}` : ""}` }, String(tier.sessions.length))];
    list.append(collapsible
      ? h("button", { class: "tier-head", type: "button", "data-tier": tier.tier, "data-focus": `tier:${tier.tier}`, "aria-expanded": String(!collapsed), onclick: () => {
          if (collapsed) state.collapsed.delete(tier.tier); else state.collapsed.add(tier.tier);
          render();
        } }, label, h("span", { class: "tier-toggle" }, collapsed ? "▸" : "▾"))
      : h("h2", { class: "tier-head", "data-tier": tier.tier, "data-focus": `tier:${tier.tier}`, tabIndex: -1 }, label));
    if (!collapsed) list.append(h("ul", {}, tier.sessions.map(listRow)));
  }
  return [band, list];
}

// ---- detail ----

function formFor(session, request) {
  const key = `${session.id}:${request.toolCallId}`;
  if (!state.forms.has(key)) state.forms.set(key, request.questions.map(() => ({ option: undefined, selected: new Set(), text: "", notes: "" })));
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

function questionForm(session, request) {
  const form = formFor(session, request);
  return h("div", {}, request.questions.map((question, questionIndex) => {
    const entry = form[questionIndex];
    const name = `q-${request.toolCallId}-${questionIndex}`;
    const inputs = [];
    const typed = h("input", { class: "field", type: "text", autocomplete: "off", value: entry.text, placeholder: "Or type an answer", "aria-label": "Type an answer", enterKeyHint: "done",
      oninput: (event) => {
        entry.text = event.target.value;
        // A typed answer replaces the options, so the form never shows two answers at once.
        if (entry.text.trim()) { entry.option = undefined; entry.selected.clear(); for (const input of inputs) input.checked = false; }
        render();
      } });
    const options = question.options.map((option, optionIndex) => {
      const input = h("input", { type: question.multiSelect ? "checkbox" : "radio", name,
        checked: question.multiSelect ? entry.selected.has(optionIndex) : entry.option === optionIndex,
        onchange: (event) => {
          if (question.multiSelect) { if (event.target.checked) entry.selected.add(optionIndex); else entry.selected.delete(optionIndex); }
          else entry.option = optionIndex;
          entry.text = ""; typed.value = "";
          render();
        } });
      inputs.push(input);
      return h("label", { class: "option" }, input, h("span", {},
        h("span", { class: "option-label" }, option.label),
        option.description && h("div", { class: "option-desc" }, option.description),
        option.preview && h("pre", { class: "preview" }, option.preview)));
    });
    return h("section", { class: "question" },
      h("div", { class: "label" }, request.questions.length > 1 ? `${question.header} — ${questionIndex + 1} of ${request.questions.length}` : question.header),
      h("p", { class: "ask pre" }, question.ask),
      question.conditions.length ? h("ul", { class: "conditions" }, question.conditions.map((condition) => h("li", {}, condition))) : undefined,
      question.context && h("p", { class: "notice pre" }, question.context),
      question.multiSelect && h("div", { class: "label" }, "Choose any"),
      options, typed,
      h("details", { open: Boolean(entry.notes) }, h("summary", {}, "Add a note"),
        h("input", { class: "field", type: "text", autocomplete: "off", value: entry.notes, maxLength: 8192, placeholder: "Note for the agent", "aria-label": "Note",
          oninput: (event) => { entry.notes = event.target.value; } })));
  }));
}

function requestBlock(session, interaction) {
  const attention = session.attention;
  const pending = interaction?.pending ?? [];
  if (!attention && !pending.length && session.status !== "error") return undefined;
  const parts = [];
  if (attention) {
    parts.push(["head", attention.kind, () => h("div", { class: "block-head" }, h("span", { class: "glyph request" }, KIND_GLYPHS[attention.kind]), KIND_LABELS[attention.kind])]);
    if (!pending.length || !interaction?.canAnswer) parts.push(["text", attention.text, () => h("p", { class: "pre" }, attention.text)]);
    if (attention.recommendation) parts.push(["recommendation", attention.recommendation, () => h("div", {},
      h("div", { class: "label" }, "Recommends"), h("p", { class: "pre" }, attention.recommendation),
      session.canInteract && h("button", { class: "chip", type: "button", onclick: () => {
        // Prefill only: nothing is sent until Send.
        state.drafts.set(draftKey(session), attention.recommendation);
        const box = document.querySelector(".dock textarea");
        if (box) { box.value = attention.recommendation; box.dispatchEvent(new Event("input")); box.focus(); }
      } }, "Use as reply"))]);
    if (attention.artifact) parts.push(["artifact", attention.artifact, () => h("div", {}, h("div", { class: "label" }, "Evidence"), h("p", { class: "path" }, attention.artifact))]);
  } else if (session.status === "error") {
    parts.push(["fault", session.statusLine, () => h("div", {}, h("div", { class: "block-head" }, h("span", { class: "glyph fault" }, "×"), "Fault"), h("p", { class: "pre" }, session.statusLine ?? "Session reported an error"))]);
  }
  if (pending.length && interaction.canAnswer) {
    for (const request of pending) {
      parts.push([`form:${request.toolCallId}`, JSON.stringify(request), () => questionForm(session, request)]);
      const answers = answersFor(request, formFor(session, request));
      const blocked = state.pending.has(session.id) || state.stale;
      parts.push([`submit:${request.toolCallId}`, `${Boolean(answers)}:${blocked}`, () => h("button", { class: "btn primary", type: "button", disabled: !answers || blocked,
        onclick: async () => {
          const current = answersFor(request, formFor(session, request));
          if (!current) return;
          const sent = await write(session, "answer", { ...target(session), toolCallId: request.toolCallId, requestId: attention?.requestId, answers: current });
          if (sent !== "accepted") return;
          state.forms.delete(`${session.id}:${request.toolCallId}`);
          // The list card's copy of this questionnaire is answered too.
          if (state.inline.get(session.id)?.request?.toolCallId === request.toolCallId) state.inline.delete(session.id);
        } }, answers ? "Send answer" : "Answer every question to send")]);
    }
  } else if (pending.length) {
    parts.push(["unavailable", interaction.answerUnavailable, () => h("p", { class: "notice" }, `${interaction.answerUnavailable ?? "Direct answering unavailable"}. Open this session in Pi to answer.`)]);
  }
  return { tone: !attention && session.status === "error" ? "fault" : "request", parts };
}

let localId = 0;

/** The reply box is one line and grows with its text, up to the limit set in the stylesheet. */
function fitComposer(box) {
  if (!box) return;
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  // The dock grew or shrank under a reader who is at the end.
  if (state.chat?.following) scrollToEnd();
}

function composer(session, interaction, blocked) {
  const busy = interaction?.messageDelivery === "busy";
  const key = draftKey(session);
  // Read live, so a new step or skill list never rebuilds the box under the user's edit.
  const live = () => state.detail?.id === session.id ? state.detail.data?.interaction : undefined;
  const skills = () => live()?.skills ?? [];
  // A loaded skill of the same name wins, as it does when sent.
  const commands = () => busy ? skills() : [...skills(), ...PI_COMMANDS.filter((command) => !skills().some((skill) => skill.name === command.name))];
  // Messages, not a form: without this, iOS offers saved contact details such as a phone number.
  const box = h("textarea", { class: "field grow", rows: 1, autocomplete: "off", "data-draft": key, placeholder: busy ? "Message" : "Reply", "aria-label": "Reply", value: state.drafts.get(key) ?? "",
    oninput: (event) => { state.drafts.set(key, event.target.value); fitComposer(event.target); suggest(); offer(); },
    onkeydown: (event) => {
      // 229: Safari reports the Enter that confirms an input method's text after composition has ended.
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.shiftKey || event.altKey) return;
      if (!(event.metaKey || event.ctrlKey) && !desk.matches) return;
      event.preventDefault();
      // A held key sends once. The filled button: Send while idle, Steer while the agent works.
      if (!event.repeat) void send(busy ? "steer" : "send")();
    },
    onfocus: () => suggest(), onblur: (event) => { if (!suggestions.contains(event.relatedTarget)) suggest(); } });
  const suggestions = h("div", { class: "suggest", onfocusout: (event) => { if (event.relatedTarget !== box && !suggestions.contains(event.relatedTarget)) suggest(); } });
  /** Fill a skill into the box; nothing is sent until Send. */
  const pick = (name) => {
    box.value = `/${name} `;
    state.drafts.set(key, box.value);
    fitComposer(box);
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    suggest();
    offer();
  };
  // Keep the keyboard up: a tap on a suggestion must not blur the box first.
  const keep = (event) => event.preventDefault();
  /** `/` lists matching skills; an empty, focused box offers the workflow steps, the next one marked. */
  function suggest() {
    const matches = skillMatches(box.value, commands());
    const focused = document.activeElement === box || suggestions.contains(document.activeElement);
    const steps = live()?.steps;
    const offerSteps = steps && focused && !box.value;
    // Polls call this too: unchanged suggestions stay, so focus and a tap in progress survive.
    const key = JSON.stringify(matches.length ? matches : offerSteps ? steps : null);
    if (suggestions.hubKey === key) return;
    suggestions.hubKey = key;
    suggestions.replaceChildren(...matches.length
      ? [h("ul", { class: "skills", role: "listbox", "aria-label": "Skills" }, matches.map((skill) => h("li", {},
          h("button", { class: "skill", type: "button", role: "option", onpointerdown: keep, onclick: () => pick(skill.name) },
            h("span", { class: "skill-name" }, `/${skill.name}`), skill.description && h("span", { class: "skill-desc" }, skill.description)))))]
      : offerSteps ? [h("div", { class: "chips steps-row", role: "group", "aria-label": "Workflow steps" }, steps.ids.map((id, index) =>
          h("button", { class: `chip${index === steps.pick ? " primary" : ""}`, type: "button", onpointerdown: keep, onclick: () => pick(id) }, `/${id}`)))]
      : []);
  }
  const send = (delivery) => async () => {
    const text = box.value.trim();
    if (!text) { box.focus(); return; }
    if (blocked || state.pending.has(session.id) || state.stale) return;
    // `/review rest` runs as Pi's `/skill:review rest`; the draft keeps what was typed.
    const wire = toSkillCommand(text, skills());
    // Pi runs a slash command, and records a skill expanded, not as typed, so only the receipt reports those.
    const reply = (delivery === "send" && text.startsWith("/")) || wire !== text || text.startsWith("/skill:") ? undefined : { localId: localId += 1, text, delivery, status: "sending" };
    if (reply && state.chat?.id === session.id) {
      state.sent = [...state.sent, reply];
      state.chat.following = true;
    }
    const result = await write(session, "reply", { ...target(session), text: wire, delivery });
    if (reply) {
      state.sent = result === "accepted" || result === "unknown"
        ? state.sent.map((entry) => entry.localId === reply.localId ? { ...entry, status: result } : entry)
        : state.sent.filter((entry) => entry.localId !== reply.localId);
      render(false);
    }
    if (result !== "accepted") return;
    // Keep anything typed while the reply was in flight.
    if ((state.drafts.get(key) ?? "").trim() !== text) return;
    state.drafts.delete(key);
    const shown = document.querySelector(`.dock textarea[data-draft="${CSS.escape(key)}"]`);
    if (shown) { shown.value = ""; fitComposer(shown); shown.dispatchEvent(new Event("input")); }
  };
  // One row, as in a messenger: the box grows upward, the buttons stay at its foot.
  const row = h("div", { class: "composer" },
    box,
    busy
      ? [h("button", { class: "send ghost", type: "button", disabled: blocked, title: "Deliver after the agent finishes", onclick: send("followUp") }, "Queue"),
         h("button", { class: "send", type: "button", disabled: blocked, title: "Deliver now, while it works", onclick: send("steer") }, "Steer"),
         h("button", { class: "send stop", type: "button", disabled: blocked, title: "Interrupt the agent", onclick: () => write(session, "stop", target(session)) }, "Stop")]
      : h("button", { class: "send", type: "button", disabled: blocked, onclick: send("send") }, "Send"));
  /** While the agent works, an empty box offers Stop; with text it offers Queue and Steer. */
  function offer() {
    if (!busy) return;
    const empty = !box.value.trim();
    for (const button of row.querySelectorAll(".send")) button.hidden = button.classList.contains("stop") !== empty;
  }
  offer();
  suggest();
  const compose = h("div", { class: "compose" }, suggestions, row);
  compose.hubSuggest = suggest;
  return compose;
}

function readChip(session, blocked) {
  return h("button", { class: "chip", type: "button", disabled: blocked, onclick: () => markRead(session) }, "Mark read");
}

// ---- transcript ----

function timeLabel(at) {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

/** What Pi expanded into a message, folded to its name: open it to read the skill or file. */
function attachment(part) {
  return h("details", { class: "attach" },
    h("summary", {}, h("span", { class: "attach-kind" }, part.kind === "skill" ? "/" : "@"), part.name),
    part.body && h("pre", { class: "attach-body" }, part.body));
}

/** One message. Only the agent writes Markdown; what a person typed is shown as typed, minus Pi's expansions. */
function turn(item, time) {
  // A kind this page does not know yet is still shown, as plain text under its own name.
  const role = String(item.role);
  // Not a message: a rule across the transcript where Pi summarized what came before.
  if (role === "compaction") return h("article", { class: "turn is-compaction" }, h("div", { class: "turn-body" }, item.text));
  const label = ROLE_LABELS[role] ?? role.toUpperCase();
  let body;
  // A question in history is the agent's own words and option list, so it reads as Markdown too.
  if (role === "assistant" || role === "question") body = h("div", { class: "turn-body md" }, renderMarkdown(item.text, h));
  else if (role === "user") {
    const { attachments, text } = splitPrompt(item.text);
    // Only an invocation, no typed words: the chip stands alone, without a bubble around it.
    body = h("div", { class: text ? "turn-body" : "turn-body bare" }, attachments.map(attachment), text && h("div", { class: "pre" }, text));
  } else body = h("div", { class: "turn-body pre" }, item.text);
  // Said on the way to a tool call: quieter than the reply that ends the turn.
  return h("article", { class: `turn is-${role.replace(/[^a-z0-9]/giu, "")}${item.interim ? " interim" : ""}` },
    time && h("time", { class: "stamp" }, time),
    h("div", { class: QUIET_ROLES.has(role) ? "turn-role sr" : "turn-role" }, label),
    body);
}

/** A reply the user sent that Pi has not recorded yet. */
function localTurn(reply) {
  const status = SENT_LABELS[reply.status] ?? (reply.delivery === "followUp" ? "Queued" : "Sent");
  return h("article", { class: `turn is-user local ${reply.status}` },
    h("div", { class: "turn-role sr" }, ROLE_LABELS.user),
    h("div", { class: "turn-body pre" }, reply.text),
    h("div", { class: "turn-state" }, status));
}

const fromEnd = () => document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
const scrollToEnd = () => window.scrollTo(0, document.documentElement.scrollHeight);

let shownHeight = 0;
/** After a render: a reader at the end sees new content from its first line. */
function followTranscript(body) {
  const chat = state.chat;
  const reveal = state.reveal;
  state.reveal = undefined;
  const height = document.documentElement.scrollHeight;
  if (height === shownHeight) return;
  shownHeight = height;
  if (!chat?.following) return;
  const first = reveal && body.hubParts.get(body.hubFolds?.get(reveal) ?? `t:${reveal}`)?.el;
  if (!first) { scrollToEnd(); return; }
  // A message taller than the screen starts under the band; a short one ends the page.
  const band = app.querySelector(".band").getBoundingClientRect().bottom;
  window.scrollTo(0, Math.min(first.getBoundingClientRect().top + window.scrollY - band, height - window.innerHeight));
}

function goToEnd() {
  const chat = state.chat;
  if (!chat) return;
  chat.following = true;
  chat.newMessages = false;
  render(false);
  scrollToEnd();
  // More than a page may have arrived while the reader was away from the end.
  void loadDetail();
}

/** Token counts as the dashboard's Usage view writes them: 840, 84k, 1.2M. */
const tokenCount = (n) => n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);

const stateTone = (session) => session.attention ? "request" : session.status;
const stateWord = (session) => session.attention ? KIND_LABELS[session.attention.kind] : STATUS_WORDS[session.status] ?? session.status;

/** The workflow position: the active step's short code and its place, `RV` and `3/5`. */
function stepPosition(session) {
  const at = session.steps?.findIndex((step) => step.state === "active") ?? -1;
  const name = session.stepShort || session.step;
  return name ? { name, at: at >= 0 ? at + 1 : undefined, of: session.steps?.length } : undefined;
}

/**
 * The readout under the title: the session's instruments on one line. Narrow widths drop the task cells, then the
 * step position, then the subagent count; the state never drops. From 820 it adds the context meter and the model.
 */
function readout(session, model) {
  const step = stepPosition(session);
  const use = session.contextUse;
  const high = use && use.percent >= CONTEXT_HIGH;
  const tone = stateTone(session);
  // A short name for the action; the readings are its description, so focus announces them too.
  return h("button", { class: "readout", type: "button", "aria-haspopup": "dialog", "aria-label": `${stateWord(session)}, session card`, "aria-describedby": "readout-line", onclick: () => openCard(session.id) },
    h("span", { class: "readout-line", id: "readout-line" },
      h("span", { class: "ro-seg ro-state" }, h("span", { class: `ro-glyph is-${tone}`, "aria-hidden": "true" }, session.attention ? KIND_GLYPHS[session.attention.kind] : STATUS_GLYPHS[session.status]), stateWord(session)),
      step && h("span", { class: "ro-seg ro-step mono" }, step.name, step.at && h("span", { class: "ro-pos" }, ` ${step.at}/${step.of}`)),
      session.progress && h("span", { class: "ro-seg ro-tasks" }, h("span", { class: "ro-cells" }, meter(session.progress.completed, session.progress.total)), h("span", { class: "count" }, taskCount(session.progress))),
      session.runningSubagents ? h("span", { class: "ro-seg ro-sub mono" }, `↳${session.runningSubagents}`) : undefined,
      use && h("span", { class: `ro-seg ro-wide ro-ctx${high ? " warn" : ""}`, title: `Context window: ${tokenCount(use.tokens)} of ${tokenCount(use.window)} tokens` },
        h("span", { class: "ro-label" }, "CTX"), meter(use.percent, 100, high), h("span", { class: "count" }, `${use.percent}%`)),
      h("span", { class: "ro-grow" }),
      model && h("span", { class: "ro-wide ro-model" }, model),
      h("span", { class: "ro-chev", "aria-hidden": "true" }, "▾")));
}

function backLink() {
  return h("a", { class: "back", href: "#/", "aria-label": "Back to inbox", onclick: (event) => {
    // Opened from the list: step back, so the list returns where it was and Back does not loop.
    if (!history.state?.fromList) return;
    event.preventDefault();
    history.back();
  } }, "‹");
}

function renderDetail() {
  const detail = state.detail;
  // The list snapshot is fresher than the last detail fetch for everything it carries.
  const session = detail?.data && (rows().find((row) => row.id === detail.id) ?? detail.data.session);
  const model = detail?.data?.card?.model;
  // The readout's inputs join this part only: a readout change never rebuilds the transcript or the composer.
  const head = session && [session.title, session.status, session.attention?.kind, session.step, session.stepShort, session.steps, session.runningSubagents, session.progress, session.contextUse, model];
  const band = ["band", JSON.stringify([state.stale, state.stale ? ageSince(state.snapshotAt) : "", head, roomy.matches, sideOff]), () => h("header", { class: "band chat-band" },
    // The list's own band hides it; this one brings it back.
    h("div", { class: "band-row" }, backLink(), sideOff && sideToggle(),
      // The whole identity opens the card, as a chat's header opens its info.
      session ? h("button", { class: "band-id", type: "button", "aria-haspopup": "dialog", "aria-label": `${session.title}, session card`, onclick: () => openCard(session.id) },
        h("span", { class: "band-name-row" }, h("span", { class: "band-name", title: session.title }, session.title)))
        : h("span", { class: "band-fill" }),
      connection(true)),
    staleBanner(),
    session && readout(session, model))];
  if (!session) {
    sync(app, [band, ["empty", String(detail?.missing), () => h("main", { class: "detail" },
      h("p", { class: "empty" }, detail?.missing ? "This session is no longer in the inbox." : "Loading…"))]]);
    renderCardSheet();
    return;
  }
  sync(app, [band, ["body", "body", () => h("main", { class: "detail transcript" })], ["dock", "dock", () => h("footer", { class: "dock" })]]);
  const body = app.hubParts.get("body").el;
  const dock = app.hubParts.get("dock").el;
  const { interaction, unavailable } = detail.data;
  const chat = state.chat?.id === detail.id ? state.chat : undefined;
  const request = requestBlock(session, interaction);
  const open = session.canInteract && !unavailable;

  // A question that can be answered here is shown once, as the form.
  const answering = new Set(interaction?.canAnswer ? interaction.pending.map((pending) => pending.toolCallId) : []);
  let lastAt;
  const working = session.status === "running" || session.status === "starting";
  const shown = (chat?.items ?? []).filter((item) => item.role !== "question" || !answering.has(item.toolCallId));
  const turns = [];
  const folds = new Map();     // folded item id -> the fold's part key, so a new note can be revealed through it
  for (let index = 0; index < shown.length; index += 1) {
    const item = shown[index];
    const time = item.at !== undefined && (lastAt === undefined || item.at - lastAt >= TIME_GAP_MS) ? timeLabel(item.at) : "";
    if (item.at !== undefined) lastAt = item.at;
    if (!item.interim) { turns.push([`t:${item.id}`, [item, time], () => turn(item, time)]); continue; }
    // One fold per run of notes written between tool calls; the reply that ends the turn stays open.
    let end = index;
    while (shown[end + 1]?.interim) end += 1;
    const run = shown.slice(index, end + 1);
    index = end;
    // The run the agent is still in keeps its newest note readable below the fold.
    const live = working && end === shown.length - 1;
    const folded = live ? run.slice(0, -1) : run;
    const open = chat.openNotes.has(run[0].id);
    if (folded.length && open) {
      // Opened folds give way to the notes they held; the first note takes the fold's time stamp.
      folded.forEach((note, at) => { const stamp = at ? "" : time; turns.push([`t:${note.id}`, [note, stamp], () => turn(note, stamp)]); });
    } else if (folded.length) {
      for (const note of folded) folds.set(note.id, `f:${run[0].id}`);
      const label = live ? `${folded.length} earlier ${folded.length === 1 ? "note" : "notes"}` : `${folded.length} ${folded.length === 1 ? "note" : "notes"}`;
      turns.push([`f:${run[0].id}`, [label, time], () => h("button", { class: "notes", type: "button", "aria-expanded": "false", onclick: (event) => {
        // The first note appears where the fold was: no following to the end, and focus moves to it.
        const was = event.currentTarget.getBoundingClientRect().top;
        chat.openNotes.add(run[0].id);
        chat.following = false;
        render(false);
        const first = body.hubParts.get(`t:${run[0].id}`)?.el;
        if (!first) return;
        window.scrollBy(0, first.getBoundingClientRect().top - was);
        first.tabIndex = -1;
        first.focus({ preventScroll: true });
      } }, time && h("time", { class: "stamp" }, time), h("span", { class: "notes-label" }, `${label} ›`))]);
    }
    if (live) { const last = run.at(-1); turns.push([`t:${last.id}`, [last, folded.length ? "" : time], () => turn(last, folded.length ? "" : time)]); }
  }
  const work = session.work ?? {};
  const context = [session.ticketId, session.subtitle, session.group].filter(Boolean).join(" · ");
  body.hubFolds = folds;
  sync(body, [
    // The band names the session; this line adds the ticket, like a chat's info line.
    ["intro", context, context && (() => h("p", { class: "intro" }, context))],
    chat?.before && !unavailable
      ? ["earlier", String(state.earlier), () => h("button", { class: "earlier", type: "button", disabled: state.earlier, onclick: loadEarlier }, "Earlier messages")]
      : ["start", `${Boolean(chat?.before)}:${turns.length}`, !chat?.before && turns.length && (() => h("p", { class: "start" }, "Start of conversation"))],
    ...turns,
    ...(chat ? state.sent : []).map((reply) => [`l:${reply.localId}`, reply.status, () => localTurn(reply)]),
    // Rebuilt for each new tool call, so the line flashes once as the agent moves on; the run time ticks in place.
    ["activity", working && JSON.stringify([work.tool, work.calls, work.since]), working && (() => h("p", { class: "activity", role: "status" },
      h("span", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")),
      h("span", { class: `activity-text${work.tool ? "" : " thinking"}` }, work.tool ?? "Thinking"),
      (work.calls || work.since) && h("span", { class: "activity-count" },
        work.calls ? `${work.calls} ${work.calls === 1 ? "tool" : "tools"}` : undefined,
        work.calls && work.since ? " · " : undefined,
        work.since ? h("span", { class: "activity-time", "data-since": String(work.since) }, runTime(work.since)) : undefined)))],
    ["request", request ? request.tone : "", request && (() => h("section", { class: `block ${request.tone}` }))],
  ]);
  if (request) sync(body.hubParts.get("request").el, request.parts);
  const canRead = Boolean(session.attention) || session.status === "waiting";
  const next = open ? interaction?.nextSkill : undefined;
  const shortcuts = open ? interaction?.shortcuts ?? [] : [];
  // Mark read binds the conversation and request it shows, so a new request must rebuild the button.
  const readKey = canRead ? `${session.piSessionId}:${session.attention?.requestId ?? ""}` : "";
  // Skills, steps and Next come from the last detail read: wait for a fresh one when the live list names another target.
  const read = detail.data.session;
  const blocked = state.pending.has(session.id) || state.stale || read.piSessionId !== session.piSessionId || read.instanceId !== session.instanceId;
  const receipt = state.receipts.get(session.id);
  // The composer is rebuilt when its buttons change; the draft is in state, so only focus needs restoring.
  const typing = document.activeElement?.matches?.(".dock textarea");
  sync(dock, [
    ["pill", "pill", chat?.newMessages && (() => h("button", { class: "pill", type: "button", onclick: goToEnd }, "New messages ↓"))],
    ["receipt", JSON.stringify(receipt ?? null), receipt && (() => receiptLine(session.id))],
    ["closed", `${open}:${unavailable}:${resumable(session)}:${blocked}`, !open && (() => resumable(session)
      ? h("div", { class: "closed" }, h("p", { class: "notice grow" }, session.status === "error" ? "Session stopped with an error." : "Session is not running."),
          h("button", { class: "send", type: "button", disabled: blocked, onclick: () => write(session, "resume", { piSessionId: session.piSessionId }) }, "Resume"))
      : h("p", { class: "notice" }, `${unavailable ?? "Session is not running"}. Open it in the terminal dashboard.`))],
    ["chips", JSON.stringify([readKey, blocked, next, shortcuts]), (canRead || next || shortcuts.length) && (() => h("div", { class: "chips" },
      // The dashboard's `>`: only offered while the step is complete and Pi idle; the server checks again.
      next && h("button", { class: "chip primary", type: "button", disabled: blocked, onclick: () => write(session, "next", { ...target(session), skill: next }) }, `Next: /${next}`),
      shortcuts.map((shortcut) => h("button", { class: "chip", type: "button", disabled: blocked || Boolean(shortcut.disabled), title: shortcut.disabled ?? shortcut.send,
        onclick: () => write(session, "shortcut", { ...target(session), index: shortcut.index, send: shortcut.send }) }, shortcut.label)),
      canRead && readChip(session, blocked)))],
    ["composer", `${draftKey(session)}:${session.instanceId}:${interaction?.messageDelivery}:${blocked}`, open && (() => composer(session, interaction, blocked))],
  ]);
  // New skills or steps refresh the suggestions only.
  dock.hubParts.get("composer")?.el.hubSuggest?.();
  const box = dock.querySelector("textarea");
  if (box && !box.style.height) fitComposer(box);
  if (typing) box?.focus();
  followTranscript(body);
  renderCardSheet();
}

// ---- session card ----

function openCard(id) {
  state.sheet = { id };
  renderCardSheet();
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
  const card = detail.data?.card;
  if (!card) {
    // The session is gone: its card must not stay open with live buttons.
    if (detail.missing) { if (settings.open && settings.getAttribute("aria-label") === CARD_SHEET) settings.close(); state.sheet = undefined; }
    return;
  }
  const shown = detail.data.session;
  const live = rows().find((row) => row.id === sheet.id) ?? shown;
  const current = live.piSessionId === shown.piSessionId;
  // An Archive choice acts on the conversation it was opened for, never on a replacement.
  if (sheet.confirm && (sheet.confirm.piSessionId !== shown.piSessionId || sheet.confirm.section !== card.section || sheet.confirm.closure !== shown.closure)) sheet.confirm = undefined;
  // The live list knows the lifecycle before the next detail read does.
  const liveSection = state.snapshot?.archived?.some((row) => row.id === sheet.id) ? "archived" : state.snapshot?.backlog?.some((row) => row.id === sheet.id) ? "backlog" : rows().some((row) => row.id === sheet.id) ? "active" : card.section;
  if (sheet.confirm && liveSection !== sheet.confirm.section) sheet.confirm = undefined;
  const blocked = state.pending.has(sheet.id) || state.stale || !current || liveSection !== card.section;
  if (!sheet.shown || !settings.open || settings.getAttribute("aria-label") !== CARD_SHEET) {
    openSheet(CARD_SHEET, () => h("div", { class: "sheet card-sheet" }));
    settings.scrollTop = 0;
    sheet.shown = true;
  }
  // Separate parts: a live update to the body never rebuilds the buttons under a tap.
  sync(settings.firstChild, [
    ["body", JSON.stringify([card, shown, live.steps, live.status, live.attention?.kind, live.closure, live.contextUse]), () => h("div", { class: "card-body" }, cardBody(live, card))],
    ["receipt", JSON.stringify(state.receipts.get(sheet.id) ?? null), state.receipts.has(sheet.id) && (() => receiptLine(live.id))],
    ["actions", JSON.stringify([card.section, shown.piSessionId, shown.closure, sheet.confirm, blocked]), () => cardActions(live, shown, card, blocked)],
  ]);
}

function cardBody(live, card) {
  const field = (label, ...value) => h("div", { class: "card-field" }, h("span", { class: "card-label" }, label), h("div", { class: "card-value" }, ...value));
  const fields = [];
  if (card.goal) fields.push(field("GOAL", card.goal));
  if (card.doing) fields.push(field("DOING", h("strong", {}, card.doing)));
  if (card.done) fields.push(field("DONE", card.done));
  if (card.next) fields.push(field("NEXT", card.next));
  if (card.list) {
    const list = card.list;
    fields.push(field(list.label,
      list.head && h("div", {}, list.head),
      list.before ? h("div", { class: "muted" }, `${LIST_MARKS.done} ${list.before} earlier`) : undefined,
      h("ul", { class: "card-list" }, list.items.map((item) => h("li", { class: `is-${item.state}` }, h("span", { class: "mark", "aria-hidden": "true" }, LIST_MARKS[item.state]), h("span", {}, item.text)))),
      list.after ? h("div", { class: "muted" }, `${LIST_MARKS.pending} ${list.after} more`) : undefined));
  }
  if (card.now) fields.push(field("NOW", h("span", { class: "live" }, card.now)));
  if (card.log.length) fields.push(field("LOG", h("ul", { class: "card-log" }, card.log.map((entry) => h("li", {},
    h("span", { class: "log-age" }, ageShort(entry.at)), h("span", { class: "log-text" }, entry.text))))));
  const use = live.contextUse;
  if (use) fields.push(field("CONTEXT", h("span", { class: use.percent >= CONTEXT_HIGH ? "request" : undefined }, `${tokenCount(use.tokens)} / ${tokenCount(use.window)} (${use.percent}%)`)));
  if (card.subagents.length) fields.push(field("SUB", h("ul", { class: "card-log" }, card.subagents.map((child) => h("li", {},
    h("span", { class: "live" }, child.name), child.task && h("span", { class: "muted" }, ` · ${child.task}`))))));
  // The card's instruments, labels above values, on the recessed display.
  const step = stepPosition(live);
  const tasks = card.progress ?? live.progress;
  const instruments = [
    step && ["STEP", h("span", { class: "lcd-value mono" }, step.at ? `${step.name} ${step.at} of ${step.of}` : step.name)],
    tasks && ["TASKS", h("span", { class: "lcd-value" }, meter(tasks.completed, tasks.total), h("span", { class: "count" }, taskCount(tasks)))],
    use && ["CTX", h("span", { class: `lcd-value mono${use.percent >= CONTEXT_HIGH ? " warn" : ""}` }, `${use.percent}%`)],
    live.runningSubagents ? ["SUB", h("span", { class: "lcd-value mono live" }, String(live.runningSubagents))] : undefined,
  ].filter(Boolean);
  const where = [];
  if (live.steps?.length) where.push(h("ol", { class: "rail", "aria-label": "Workflow" }, live.steps.map((step) => h("li", { class: `rail-step is-${step.state}` }, `${STEP_MARKS[step.state]}${step.short}`))));
  if (card.stages?.length) where.push(h("ol", { class: "rail stages", "aria-label": "Stages" }, card.stages.map((stage) => h("li", { class: `rail-step is-${stage.state}` }, `${STEP_MARKS[stage.state]}${stage.label}`))));
  const words = [card.progress && `${taskCount(card.progress)}${card.progress.unit ? ` ${card.progress.unit}` : ""}`, card.pass && `pass ${card.pass}`, card.summary, card.mode].filter(Boolean).join(" · ");
  if (words) where.push(h("div", { class: "muted card-meta" }, words));
  const lifecycle = card.section === "archived" ? `Archived${live.closure ? ` · ${CLOSURE_LABELS[live.closure]}` : ""}` : card.section === "backlog" ? "Backlog" : undefined;
  const meta = [card.repo, card.branch && `⎇ ${card.branch}`, card.model].filter(Boolean).join(" · ");
  const context = [live.ticketId, live.subtitle].filter(Boolean).join(" · ");
  return [
    h("div", { class: "card-head" },
      h("h2", {}, live.title),
      h("div", { class: "card-sub" }, h("span", { class: `state is-${stateTone(live)}` }, stateWord(live)),
        lifecycle && ` · ${lifecycle}`)),
    context && h("p", { class: "card-context" }, context),
    instruments.length ? h("div", { class: "lcd" }, instruments.map(([label, value]) => h("div", { class: "lcd-item" }, h("span", { class: "lcd-label" }, label), value))) : undefined,
    meta && h("p", { class: "muted card-meta" }, meta),
    where.length ? h("div", { class: "card-where" }, where) : undefined,
    fields.length ? h("div", { class: "card-fields" }, fields) : h("p", { class: "notice" }, "No live detail from this session yet."),
  ];
}

/** Labels only: Archive, Backlog and Restore never stop tmux or Pi. */
function cardActions(live, shown, card, blocked) {
  const sheet = state.sheet;
  const close = h("button", { class: "btn quiet", type: "button", onclick: () => settings.close() }, "Close");
  if (sheet.confirm) {
    const frozen = sheet.confirm;
    const archive = (closure) => async () => {
      await write(live, "archive", { piSessionId: frozen.piSessionId, section: frozen.section, ...(closure ? { closure } : {}) });
      // The receipt says how it went; the choice is spent either way.
      if (state.sheet === sheet) { sheet.confirm = undefined; renderCardSheet(); }
    };
    return h("div", { class: "card-actions confirm" },
      h("p", { class: "label" }, "Archive as"),
      h("div", { class: "card-buttons" },
        h("button", { class: "btn primary", type: "button", disabled: blocked, onclick: archive("done") }, "Done"),
        h("button", { class: "btn", type: "button", disabled: blocked, onclick: archive("abandoned") }, "Abandoned"),
        h("button", { class: "btn", type: "button", disabled: blocked, onclick: archive(undefined) }, "Archive only")),
      h("button", { class: "btn quiet", type: "button", onclick: () => { sheet.confirm = undefined; renderCardSheet(); } }, "Cancel"));
  }
  const buttons = [];
  if (card.section !== "archived") buttons.push(h("button", { class: "btn", type: "button", disabled: blocked, onclick: () => { sheet.confirm = { piSessionId: shown.piSessionId, section: card.section, closure: shown.closure }; renderCardSheet(); } }, "Archive…"));
  if (card.section === "active") buttons.push(h("button", { class: "btn", type: "button", disabled: blocked, onclick: () => write(live, "backlog", { piSessionId: shown.piSessionId, section: card.section }) }, "Backlog"));
  if (card.section !== "active") buttons.push(h("button", { class: "btn", type: "button", disabled: blocked,
    onclick: () => write(live, "restore", { piSessionId: shown.piSessionId, bucket: card.section, ...(shown.closure ? { closure: shown.closure } : {}) }) }, "Restore"));
  return h("div", { class: "card-actions" }, h("div", { class: "card-buttons" }, buttons, close));
}

/** A tool call's age in the card's fixed column: 12s, 4m, 2h. */
function ageShort(at) {
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000));
  return seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m` : seconds < 86_400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86_400)}d`;
}

// ---- render ----

/** The rebuilt list keeps its scroll position, and a typed answer its focus and caret. */
function renderList(root) {
  const [band, list] = listView(root);
  const focused = document.activeElement?.dataset?.focus;
  const caret = focused && [document.activeElement.selectionStart, document.activeElement.selectionEnd];
  const top = root.scrollTop;
  root.hubParts = undefined;
  root.replaceChildren(band, list);
  root.scrollTop = top;
  const field = focused && root.querySelector(`[data-focus="${CSS.escape(focused)}"]`);
  if (field) { field.focus({ preventScroll: true }); if (field.setSelectionRange) field.setSelectionRange(...caret); }
}

/** The session pane before a session is chosen. */
function idlePane() {
  return h("main", { class: "detail idle" },
    h("p", { class: "empty" }, "Choose a session from the list."),
    h("p", { class: "notice" }, "Press ? for keyboard shortcuts."));
}

let shownRoute;
let shownSplit;
let sideY = 0;
/** `listToo` is false for a change only the open session shows, so the list beside it is not rebuilt under a tap. */
function render(listToo = true) {
  const id = route();
  const beside = split();
  let restore;
  if (beside !== shownSplit) {
    shownSplit = beside;
    if (!beside) sideY = side.scrollTop;
    document.body.classList.toggle("split", beside);
    side.replaceChildren();
    // An open session stays as it is: its reply box keeps focus and caret. Only the list changes place.
    if (!id) { app.hubParts = undefined; app.replaceChildren(); }
    shownHeight = 0;
    listToo = true;
    if (beside) { renderList(side); side.scrollTop = sideY; }
  }
  if (id !== shownRoute) {
    listToo = true;
    // The list keeps its place across a visit to a session. Beside the chat it has its own scroll.
    if (beside) restore = undefined;
    else if (!shownRoute) state.listY = window.scrollY;
    else if (!id) restore = state.listY;
    shownRoute = id;
    app.hubParts = undefined;
    app.replaceChildren();
    shownHeight = 0;
    window.scrollTo(0, 0);
  }
  // The sheet sits outside the rebuilt page, so a lost connection disables its submit here.
  const submit = settings.querySelector(".new-submit");
  if (submit) submit.disabled = !submit.hubReady();
  const count = state.snapshot?.requestCount ?? 0;
  document.title = count ? `(${count}) Hub` : "Hub";
  if (beside && listToo) renderList(side);
  if (id) renderDetail();
  else if (beside) { if (!app.firstChild) app.replaceChildren(idlePane()); }
  else {
    renderList(app);
    if (restore !== undefined) window.scrollTo(0, restore);
  }
}

/** A session opened from the list marks its history entry, so its Back button can step back to that list. */
function openFromList(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const href = event.currentTarget.getAttribute("href");
  // Beside the chat, a row switches sessions; it does not stack history entries.
  if (split()) { openSession(href.slice(4)); return; }
  history.pushState({ fromList: true }, "", href);
  onRoute();
}

function onRoute() {
  const id = route();
  state.detail = id ? { id } : undefined;
  // The transcript and unrecorded replies belong to the screen that was left.
  state.chat = undefined;
  state.sent = [];
  state.earlier = false;
  if (state.sheet && settings.open) settings.close();
  state.sheet = undefined;
  render();
  if (id) void loadDetail();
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

async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}`);
}

async function enablePush() {
  // iOS only accepts the permission request directly inside the tap, so it comes before any other await.
  if (await Notification.requestPermission() !== "granted") throw new Error("Notifications are blocked for Hub in this device's settings");
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const { key } = await getJson("/api/push/key");
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await post("/api/push/subscribe", subscription.toJSON());
}

async function disablePush() {
  const subscription = await pushSubscription();
  if (!subscription) return;
  await post("/api/push/unsubscribe", { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

let sheetToken = 0;
settings.addEventListener("close", () => { sheetToken += 1; state.sheet = undefined; });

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
  if (close) settings.close();
});

/** One bottom sheet at a time; its body is rebuilt by `build`. Returns a check that is true while this sheet stays open. */
function openSheet(name, build) {
  if (settings.getAttribute("aria-label") !== name || !settings.open) sheetToken += 1;
  const token = sheetToken;
  settings.setAttribute("aria-label", name);
  settings.replaceChildren(build());
  if (!settings.open) settings.showModal();
  return () => token === sheetToken && settings.open;
}

const closeButton = () => h("button", { class: "btn quiet", type: "button", onclick: () => settings.close() }, "Close");

function limitsSheet(limits) {
  return h("div", { class: "sheet" }, h("h2", {}, "Limits"),
    limits.map((account) => h("section", { class: "limit" },
      h("div", { class: "limit-head" }, h("span", { class: "option-label" }, account.label), account.stale && h("span", { class: "notice" }, "stale")),
      account.windows.map((window) => {
        const fill = h("span", { class: "bar-fill" });
        fill.style.width = `${window.left}%`;
        return h("div", { class: `limit-row${window.left <= QUOTA_LOW ? " low" : ""}` },
          h("span", { class: "limit-label" }, window.label),
          h("span", { class: "bar", "aria-hidden": "true" }, fill),
          h("span", { class: "limit-left" }, `${window.left}% left`, window.resetAt && window.resetAt > Date.now() ? ` · resets in ${untilLabel(window.resetAt - Date.now())}` : ""));
      }))),
    closeButton());
}

function keysSheet() {
  const keys = [
    ["j  k", "Next or previous session"],
    [`/  ${MOD}K`, "Search sessions"],
    ["n", "New session"],
    ["p", "Write a reply"],
    ["i", "Session card"],
    desk.matches ? ["Enter", "Send, or Steer while the agent works"] : [`${MOD}Enter`, "Send, or Steer while the agent works"],
    desk.matches && ["Shift+Enter", "New line"],
    roomy.matches && [`${MOD}B`, "Show or hide the session list"],
    ["Esc", "Leave a text box or close a sheet"],
    ["?", "This list"],
  ].filter(Boolean);
  return h("div", { class: "sheet" }, h("h2", {}, "Keyboard shortcuts"),
    h("dl", { class: "keys" }, keys.map(([key, label]) => [h("dt", {}, h("kbd", {}, key)), h("dd", {}, label)])),
    closeButton());
}

const baseName = (path) => path.split("/").filter(Boolean).at(-1) ?? path;

/** Start a session in a repository the dashboard already knows; the first prompt is a normal reply once Pi is live. */
async function openNewSession() {
  const current = openSheet("New session", () => h("div", { class: "sheet" }, h("h2", {}, "New session"), h("p", { class: "notice" }, "Loading repositories…")));
  let options;
  try { options = await getJson("/api/new"); }
  catch (error) { if (current()) openSheet("New session", () => h("div", { class: "sheet" }, h("h2", {}, "New session"), h("p", { class: "receipt rejected" }, `Unavailable · ${error.message}`), closeButton())); return; }
  // Closed, or replaced by another sheet, while the list loaded.
  if (!current()) return;
  const form = { cwd: undefined, group: "", touched: false, receipt: undefined, busy: false };
  const draw = () => current() && openSheet("New session", () => {
    const group = h("input", { class: "field", type: "text", autocomplete: "off", list: "groups", value: form.group, "aria-label": "Group", placeholder: "Group",
      oninput: (event) => { form.group = event.target.value; form.touched = true; submit.disabled = !ready(); } });
    const ready = () => Boolean(form.cwd && form.group.trim()) && !form.busy && !state.stale;
    const submit = h("button", { class: "btn primary new-submit", type: "button", disabled: !ready(), onclick: async () => {
      if (!ready()) return;
      form.busy = true;
      form.receipt = { kind: "submitting", text: "Starting…" };
      draw();
      let result = {};
      let status = 0;
      try {
        const response = await fetch("/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cwd: form.cwd, group: form.group }), signal: AbortSignal.timeout(60_000) });
        status = response.status;
        result = await response.json().catch(() => ({}));
      } catch { /* a lost response is unknown */ }
      form.busy = false;
      if (status === 200 && result.id) {
        // The user moved on while it started; the new session is in the list.
        if (!current()) return;
        settings.close();
        history.pushState({ fromList: true }, "", `#/s/${result.id}`);
        onRoute();
        return;
      }
      // Accepted without an id means the response was cut off: the session may exist.
      form.receipt = status === 0 || status === 504 || status === 200
        ? { kind: "unknown", text: "Delivery unknown · Check the list before retrying" }
        : { kind: "rejected", text: `Rejected · ${result.error ?? `HTTP ${status}`}` };
      draw();
    } }, "Start session");
    submit.hubReady = ready;
    return h("div", { class: "sheet" }, h("h2", {}, "New session"),
      options.repos.length
        ? h("div", { class: "repos", role: "radiogroup", "aria-label": "Repository" }, options.repos.map((cwd) => h("label", { class: "option" },
            h("input", { type: "radio", name: "repo", checked: form.cwd === cwd, onchange: () => {
              form.cwd = cwd;
              // The group follows the repository until it is typed, as in the dashboard.
              if (!form.touched) form.group = baseName(cwd);
              draw();
            } }),
            h("span", {}, h("span", { class: "option-label" }, baseName(cwd)), h("div", { class: "option-desc path" }, cwd)))))
        : h("p", { class: "notice" }, "No known repositories. Start one session from the terminal dashboard first."),
      h("label", { class: "label" }, "Group", group),
      h("datalist", { id: "groups" }, options.groups.map((name) => h("option", { value: name }))),
      form.receipt && h("p", { class: `receipt ${form.receipt.kind}`, role: "status" }, form.receipt.text),
      h("div", { class: "sheet-foot" }, closeButton(), submit));
  });
  draw();
}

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
    const on = Boolean(await pushSubscription());
    sheet.append(
      h("p", { class: "notice" }, on ? "This device gets a notification when an agent asks, hands off or is blocked." : "Get a notification when an agent asks, hands off or is blocked."),
      h("button", { class: `btn${on ? "" : " primary"}`, type: "button", onclick: async (event) => {
        event.target.disabled = true;
        try { await (on ? disablePush() : enablePush()); await renderSettings(); }
        catch (error) { await renderSettings(error.message); }
      } }, on ? "Turn off notifications" : "Turn on notifications"));
  }
  if (message) sheet.append(h("p", { class: "receipt rejected", role: "status" }, message));
  sheet.append(close);
  openSheet("Notifications", () => sheet);
}

async function openSettings() {
  await renderSettings();
}

navigator.serviceWorker?.addEventListener("message", (event) => {
  if (typeof event.data?.url === "string" && event.data.url.startsWith("/#/")) location.hash = event.data.url.slice(2);
});

// The page restores the list's place itself; the browser's restore would race the rebuild.
history.scrollRestoration = "manual";
window.addEventListener("hashchange", onRoute);
roomy.addEventListener("change", () => render());

// Single keys follow the terminal dashboard where it has the same action: j k / n p i ?
document.addEventListener("keydown", (event) => {
  if (settings.open || event.isComposing || event.altKey) return;
  const mod = APPLE ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && !event.shiftKey && key === "k") { event.preventDefault(); findSessions(); return; }
  if (mod && !event.shiftKey && key === "b" && roomy.matches) { event.preventDefault(); toggleSide(); return; }
  if (event.metaKey || event.ctrlKey) return;
  const el = event.target;
  if (el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable)) {
    // The search row closes itself on Escape.
    if (event.key === "Escape" && el.isConnected) el.blur();
    return;
  }
  const run = { j: () => stepSession(1), k: () => stepSession(-1), "/": findSessions,
    n: () => { if (!state.stale) void openNewSession(); },
    p: () => document.querySelector(".dock textarea")?.focus(),
    i: () => { if (route() && state.detail?.data) openCard(route()); },
    "?": () => openSheet("Keyboard shortcuts", keysSheet) }[event.key];
  if (!run) return;
  event.preventDefault();
  run();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  // Returning to the app: do not wait for the stale timer to notice a stream that died in the background.
  if (Date.now() - state.lastEventAt > STALE_MS / 2) connect();
  if (route()) void loadDetail();
});
setInterval(() => {
  watchConnection();
  for (const el of document.querySelectorAll(".activity-time")) el.textContent = runTime(Number(el.dataset.since));
}, 1_000);
window.addEventListener("scroll", () => {
  const chat = state.chat;
  if (!chat || !route()) return;
  const following = fromEnd() <= FOLLOW_PX;
  if (following === chat.following) return;
  chat.following = following;
  // The reader came back to the end by hand.
  if (following && chat.newMessages) goToEnd();
}, { passive: true });
setInterval(() => { if (route() && !document.hidden && !state.stale && !state.pending.size && !detailLoading) void loadDetail(); }, DETAIL_POLL_MS);
connect();
onRoute();
