import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadSessionFavorites, renameSessionFavorite, saveSessionFavorite, updateSessionFavorite } from '../src/core/session-favorites.js';
import { ensureMultiRepoWorkspace } from '../src/core/multi-repo.js';
import { createSessionRecord } from '../src/core/registry.js';
import type { NewFormSubmission } from '../src/tui/new-form.js';
import { handleFavoritesInput, openFavoritesDialog, renderFavoritesDialog, type FavoritesDialog } from '../src/tui/session-favorites-dialog.js';
import { handleNewSessionInput, openNewSessionDialog, type NewSessionDialog } from '../src/tui/new-session-dialog.js';
import type { NewSessionDialogContext } from '../src/tui/dialog.js';

const instructions = 'Check both repos.\nKeep the API stable.';

test('favorite edits do not change instructions on an existing workspace', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hub-instructions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'favorites.json');
  const cwd = join(root, 'api');
  const extra = join(root, 'web');
  await mkdir(cwd);
  await mkdir(extra);
  const saved = await saveSessionFavorite('Pair', [cwd, extra], path, instructions);
  const id = saved.favorites[0]!.id;
  await updateSessionFavorite(id, [extra, cwd], path);
  const favorite = (await loadSessionFavorites(path)).favorites[0]!;
  assert.equal(favorite.workspaceInstructions, instructions);
  const env = { PI_AGENT_HUB_DIR: join(root, 'hub') };
  const session = await ensureMultiRepoWorkspace(createSessionRecord({ cwd, additionalCwds: [extra], workspaceInstructions: favorite.workspaceInstructions }), env);
  const file = join(session.workspaceCwd!, 'AGENTS.md');
  assert.ok((await readFile(file, 'utf8')).includes(instructions));
  await renameSessionFavorite(id, 'Pair', path, '');
  assert.equal((await loadSessionFavorites(path)).favorites[0]!.workspaceInstructions, undefined);
  await writeFile(join(cwd, 'AGENTS.md'), 'Local rules');
  await ensureMultiRepoWorkspace(session, env);
  const context = await readFile(file, 'utf8');
  assert.ok(context.includes(instructions) && context.indexOf(instructions) < context.indexOf('Local rules'));
  assert.equal(await readFile(join(cwd, 'AGENTS.md'), 'utf8'), 'Local rules');
});

test('save, edit and apply multiline instructions without sending a prompt', () => {
  const created: NewFormSubmission[] = [];
  const store = (workspaceInstructions?: string) => ({ version: 1, favorites: [{ id: 'pair', name: 'Pair', cwds: ['/api', '/web'], workspaceInstructions }] });
  const ctx = {
    actions: {
      newFormContext: () => ({ cwd: '/api', additionalCwds: ['/web'], group: 'Pair' }),
      favorites: { load: () => ({ version: 1, favorites: [] }),
        save: (_name: string, _dirs: string[], text: string) => store(text),
        rename: (_id: string, _name: string, text: string) => store(text) },
      createSession: (input: NewFormSubmission) => created.push(input),
    }, viewport: { width: 80, height: 18 }, setDialog: () => {}, runAction: (fn: () => unknown) => fn(),
  } as unknown as NewSessionDialogContext;
  let dialog = openFavoritesDialog(openNewSessionDialog(ctx), ctx, 'save');
  const press = (...keys: string[]) => {
    for (const key of keys) dialog = handleFavoritesInput(dialog, key, ctx) as FavoritesDialog;
  };
  press('\t', `\x1b[200~${instructions}\x1b[201~`);
  for (const width of [38, 80]) {
    const rows = renderFavoritesDialog(dialog, width, ctx);
    assert.ok(rows.every((line) => !line.includes('\n')));
    assert.ok(rows.some((line) => line.includes('Workspace instructions')));
  }
  press('\r', '\x12', '\t', '\n', '!', '\r');
  const draft = handleFavoritesInput(dialog, '\r', ctx) as NewSessionDialog;
  assert.equal(created.length, 0);
  handleNewSessionInput(draft, '\r', ctx);
  assert.equal(created[0]?.workspaceInstructions, instructions + '\n!');
  press('\x12', '\t', '\x15', '\r');
  const cleared = handleFavoritesInput(dialog, '\r', ctx) as NewSessionDialog;
  handleNewSessionInput(cleared, '\r', ctx);
  assert.equal(created[1]?.workspaceInstructions, undefined);
});
