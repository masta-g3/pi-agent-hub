import { Key, matchesKey } from "@earendil-works/pi-tui";
import type { ChangedFile, ChangedFileDiff, ChangedRepo } from "../app/changed-files.js";
import { olderLabel, splitOlder } from "../core/transcript.js";
import { glyphs } from "./glyphs.js";
import type { PanelViewport } from "./layout.js";
import type { RenderCardPanel } from "./render-model.js";
import { isEnterKey } from "./text-input.js";
import { styleToken, type SessionsTheme } from "./theme.js";

/** Changed files in the card's reader: the list, and one file's patch in its place. */
export interface ChangesPanel {
  repos?: ChangedRepo[];
  error?: string;
  /** The chosen row: a file by its token, so a refresh keeps it, or a repository's fold by `foldToken()`. */
  token?: string;
  /** The folds that are open. */
  unfolded: Set<string>;
  listOffset: number;
  file?: { of: ChangedFile; diff?: ChangedFileDiff; error?: string };
}

export const createChangesPanel = (): ChangesPanel => ({ unfolded: new Set(), listOffset: 0 });
/** Never a file's token, which has no colon. */
const foldToken = (index: number) => `older:${index}`;
/** What the choice moves over, top to bottom. */
const choicesOf = (state: ChangesPanel): string[] => (state.repos ?? []).flatMap((repo, index) => {
  const { recent, older } = splitOlder(repo.files);
  const fold = foldToken(index);
  return [...recent.map((file) => file.token), ...(older.length ? [fold] : []), ...(state.unfolded.has(fold) ? older.map((file) => file.token) : [])];
});
const nameOf = (file: ChangedFile) => file.from ? `${file.from} ${glyphs.right} ${file.path}` : file.path;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function changesLoaded(state: ChangesPanel, repos: ChangedRepo[]): void {
  state.repos = repos;
  const choices = choicesOf(state);
  if (!choices.includes(state.token ?? "")) state.token = choices[0];
}

type Body = RenderCardPanel["body"];

function listBody(state: ChangesPanel, theme: SessionsTheme | undefined): { body: Body; focus: number; clipRows?: number[] } {
  const ink = (token: "muted" | "toolDiffAdded" | "toolDiffRemoved" | "warning" | "error", text: string) => theme ? styleToken(theme, token, text) : text;
  const counts = (added: number, removed: number) => [added && ink("toolDiffAdded", `+${added}`), removed && ink("toolDiffRemoved", `-${removed}`)].filter(Boolean).join(" ");
  if (state.error) return { body: [ink("error", state.error)], focus: -1 };
  if (!state.repos) return { body: [`Reading changes${glyphs.ellipsis}`], focus: -1 };
  const body: Body = [];
  let focus = -1;
  const clipRows: number[] = [];
  const lead = (token: string, mark: string) => {
    if (token === state.token) focus = body.length;
    return `${token === state.token ? glyphs.primary : " "} ${mark}  `;
  };
  const fileRow = (file: ChangedFile) => body.push({ lead: lead(file.token, file.status), path: nameOf(file),
    tail: file.note ? ink("muted", file.note.split(":")[0]!) : counts(file.added ?? 0, file.removed ?? 0) });
  for (const [index, repo] of state.repos.entries()) {
    if (body.length) body.push("");
    body.push(`\x1b[1m${repo.name}\x1b[22m${repo.error ? "" : ink("muted", ` ${glyphs.pendingStep} ${repo.since ? `since ${repo.since}` : "not committed"}`)}`);
    if (repo.error) body.push(ink("warning", repo.error));
    else if (!repo.files.length) body.push(ink("muted", "No changes"));
    const { recent, older } = splitOlder(repo.files);
    for (const file of recent) fileRow(file);
    if (older.length) {
      const fold = foldToken(index);
      const open = state.unfolded.has(fold);
      // Cut at its end, so the count always shows.
      clipRows.push(body.length);
      body.push(lead(fold, open ? glyphs.expanded : glyphs.collapsed) + olderLabel(older.length));
      if (open) for (const file of older) fileRow(file);
    }
    if (repo.more) body.push(ink("muted", `and ${plural(repo.more, "more file")}`));
  }
  const files = splitOlder(state.repos.flatMap((repo) => repo.files)).recent;
  const more = state.repos.reduce((sum, repo) => sum + repo.more, 0);
  if (files.length) {
    const sum = (key: "added" | "removed") => files.reduce((total, file) => total + (file[key] ?? 0), 0);
    body.push("", [plural(files.length + more, "file"), !more && counts(sum("added"), sum("removed"))].filter(Boolean).join(` ${glyphs.pendingStep} `),
      ink("muted", "Includes every change in these folders, whoever made it."));
  }
  return { body, focus, clipRows };
}

/** The panel for the state as it is now; `offset` is where the reader stands. */
export function renderChangesPanel(state: ChangesPanel, offset: number, theme: SessionsTheme | undefined): RenderCardPanel {
  const sep = ` ${glyphs.pendingStep} `;
  if (state.file) {
    const { of, diff, error } = state.file;
    return { kind: "diff", offset, keyLine: ["PgUp/PgDn Scroll", "Esc Files"].join(sep),
      body: error ? [nameOf(of), error] : !diff ? [nameOf(of), `Reading diff${glyphs.ellipsis}`]
        : diff.note ? [nameOf(of), diff.note] : diff.patch.replace(/\n$/u, "").replace(/\t/gu, "    ").split("\n") };
  }
  const { body, focus, clipRows } = listBody(state, theme);
  return { kind: "files", offset, body, clipRows, ...(focus < 0 ? {} : { focusRows: [focus] }),
    keyLine: [focus >= 0 && `${glyphs.up}${glyphs.down} Move`, focus >= 0 && `Enter ${!state.token?.startsWith("older:") ? "Open" : state.unfolded.has(state.token) ? "Fold" : "Show"}`, "r Refresh", "Esc Back"].filter(Boolean).join(sep) };
}

/** What a key asks for; moving the choice is done here, with the offset that keeps it in view. */
export function handleChangesInput(state: ChangesPanel, panel: RenderCardPanel, viewport: PanelViewport, data: string): "close" | "refresh" | "open" | undefined {
  if (state.file) {
    if (!matchesKey(data, Key.escape)) return undefined;
    state.file = undefined;
    panel.offset = state.listOffset;
    return undefined;
  }
  if (matchesKey(data, Key.escape)) return "close";
  if (data === "r") return "refresh";
  const choices = choicesOf(state);
  const at = choices.indexOf(state.token ?? "");
  if (at < 0) return undefined;
  if (isEnterKey(data)) {
    const { token = "" } = state;
    if (!token.startsWith("older:")) return "open";
    if (!state.unfolded.delete(token)) state.unfolded.add(token);
    return undefined;
  }
  const delta = matchesKey(data, Key.up) || data === "k" ? -1 : matchesKey(data, Key.down) || data === "j" ? 1
    : matchesKey(data, Key.pageUp) ? -viewport.pageSize : matchesKey(data, Key.pageDown) ? viewport.pageSize : 0;
  if (!delta) return undefined;
  const next = Math.max(0, Math.min(choices.length - 1, at + delta));
  state.token = choices[next];
  // The ends also show the heading above the first file and the total below the last.
  const { focus } = listBody(state, undefined);
  panel.offset = next === 0 ? 0 : next === choices.length - 1 ? viewport.maxOffset : Math.max(focus - viewport.pageSize + 1, Math.min(panel.offset, focus));
  return undefined;
}
