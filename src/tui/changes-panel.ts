import { Key, matchesKey } from "@earendil-works/pi-tui";
import type { ChangedFile, ChangedFileDiff, ChangedRepo } from "../app/changed-files.js";
import { glyphs } from "./glyphs.js";
import type { PanelViewport } from "./layout.js";
import type { RenderCardPanel } from "./render-model.js";
import { isEnterKey } from "./text-input.js";
import { styleToken, type SessionsTheme } from "./theme.js";

/** Changed files in the card's reader: the list, and one file's patch in its place. */
export interface ChangesPanel {
  repos?: ChangedRepo[];
  error?: string;
  /** The chosen file, by its token, so a refresh keeps it. */
  token?: string;
  listOffset: number;
  file?: { of: ChangedFile; diff?: ChangedFileDiff; error?: string };
}

export const createChangesPanel = (): ChangesPanel => ({ listOffset: 0 });
const filesOf = (state: ChangesPanel) => (state.repos ?? []).flatMap((repo) => repo.files);
const nameOf = (file: ChangedFile) => file.from ? `${file.from} ${glyphs.right} ${file.path}` : file.path;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function changesLoaded(state: ChangesPanel, repos: ChangedRepo[]): void {
  state.repos = repos;
  const files = filesOf(state);
  if (!files.some((file) => file.token === state.token)) state.token = files[0]?.token;
}

type Body = RenderCardPanel["body"];

function listBody(state: ChangesPanel, theme: SessionsTheme | undefined): { body: Body; focus: number } {
  const ink = (token: "muted" | "toolDiffAdded" | "toolDiffRemoved" | "warning" | "error", text: string) => theme ? styleToken(theme, token, text) : text;
  const counts = (added: number, removed: number) => [added && ink("toolDiffAdded", `+${added}`), removed && ink("toolDiffRemoved", `-${removed}`)].filter(Boolean).join(" ");
  if (state.error) return { body: [ink("error", state.error)], focus: -1 };
  if (!state.repos) return { body: [`Reading changes${glyphs.ellipsis}`], focus: -1 };
  const body: Body = [];
  let focus = -1;
  for (const repo of state.repos) {
    if (body.length) body.push("");
    body.push(`\x1b[1m${repo.name}\x1b[22m${repo.error ? "" : ink("muted", ` ${glyphs.pendingStep} ${repo.since ? `since ${repo.since}` : "not committed"}`)}`);
    if (repo.error) body.push(ink("warning", repo.error));
    else if (!repo.files.length) body.push(ink("muted", "No changes"));
    for (const file of repo.files) {
      if (file.token === state.token) focus = body.length;
      body.push({ lead: `${file.token === state.token ? glyphs.primary : " "} ${file.status}  `, path: nameOf(file),
        tail: file.note ? ink("muted", file.note.split(":")[0]!) : counts(file.added ?? 0, file.removed ?? 0) });
    }
    if (repo.more) body.push(ink("muted", `and ${plural(repo.more, "more file")}`));
  }
  const files = filesOf(state);
  const more = state.repos.reduce((sum, repo) => sum + repo.more, 0);
  if (files.length) {
    const sum = (key: "added" | "removed") => files.reduce((total, file) => total + (file[key] ?? 0), 0);
    body.push("", [plural(files.length + more, "file"), !more && counts(sum("added"), sum("removed"))].filter(Boolean).join(` ${glyphs.pendingStep} `),
      ink("muted", "Includes every change in these folders, whoever made it."));
  }
  return { body, focus };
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
  const { body, focus } = listBody(state, theme);
  return { kind: "files", offset, body, ...(focus < 0 ? {} : { focusRows: [focus] }),
    keyLine: [focus >= 0 && `${glyphs.up}${glyphs.down} Move`, focus >= 0 && "Enter Open", "r Refresh", "Esc Back"].filter(Boolean).join(sep) };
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
  const files = filesOf(state);
  const at = files.findIndex((file) => file.token === state.token);
  if (at < 0) return undefined;
  if (isEnterKey(data)) return "open";
  const delta = matchesKey(data, Key.up) || data === "k" ? -1 : matchesKey(data, Key.down) || data === "j" ? 1
    : matchesKey(data, Key.pageUp) ? -viewport.pageSize : matchesKey(data, Key.pageDown) ? viewport.pageSize : 0;
  if (!delta) return undefined;
  const next = Math.max(0, Math.min(files.length - 1, at + delta));
  state.token = files[next]!.token;
  // The ends also show the heading above the first file and the total below the last.
  const { focus } = listBody(state, undefined);
  panel.offset = next === 0 ? 0 : next === files.length - 1 ? viewport.maxOffset : Math.max(focus - viewport.pageSize + 1, Math.min(panel.offset, focus));
  return undefined;
}
