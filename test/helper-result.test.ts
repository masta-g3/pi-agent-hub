import test from "node:test";
import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, rm, symlink, truncate, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { helperResultTime, isFinalAnswer, readHelperResult, RESULT_BYTES } from "../src/app/helper-result.js";
import { managedSession } from "./helpers.js";

const ID = "64469c27-0b10-4d03-9a50-b2a89f9a5a72";
/** As pi-tmux-subagents lays it out: `<root>/jobs/<job id>/result.md`, the answer and one line break. */
async function job(text?: string | Buffer, id = ID): Promise<{ root: string; dir: string; path: string }> {
  const root = await mkdtemp(join(tmpdir(), "hub-result-"));
  const dir = join(root, "jobs", id);
  await mkdir(dir, { recursive: true });
  const path = join(dir, "result.md");
  if (text !== undefined) await writeFile(path, text);
  return { root, dir, path };
}
const helper = (resultPath?: string) => ({ id: ID, resultPath });

test("a helper's result is read with the time it was saved", async () => {
  const { path } = await job("Two findings.\n\n---\n\n**Verdict**: ship.\n");
  await utimes(path, 1_700_000, 1_700_000);
  const result = await readHelperResult(helper(path));
  assert.equal(result?.text, "Two findings.\n\n---\n\n**Verdict**: ship.");
  assert.equal(result?.at, 1_700_000_000);
  assert.equal(result?.shortened, undefined);
  assert.equal(await helperResultTime(helper(path)), 1_700_000_000);
});

test("no path, no file, an empty file and a folder are no answer, never an error", async () => {
  const missing = await job();
  const empty = await job(" \n\n");
  const folder = await job();
  await mkdir(folder.path);
  for (const path of [undefined, "", missing.path, empty.path, folder.path, "jobs/result.md"]) assert.equal(await readHelperResult(helper(path)), undefined, String(path));
  assert.equal(await helperResultTime(helper(missing.path)), undefined);
});

test("a long result is cut at a whole character and says so", async () => {
  const { path } = await job("é".repeat(RESULT_BYTES));
  const result = await readHelperResult(helper(path));
  assert.equal(result?.shortened, true);
  assert.match(result!.text, /^é+$/u);
  assert.ok(Buffer.byteLength(result!.text) <= RESULT_BYTES);
  // A file far past the cap is never read whole.
  await truncate(path, 1024 * 1024 * 1024);
  assert.equal((await readHelperResult(helper(path)))?.shortened, true);
});

test("only a regular file in the folder that names this helper is read", async () => {
  const other = await job("SECRET", "another-helper");
  assert.equal(await readHelperResult(helper(other.path)), undefined, "another helper's folder");
  const linked = await job();
  await symlink(other.path, linked.path);
  assert.equal(await readHelperResult(helper(linked.path)), undefined, "a linked file");
  const root = await mkdtemp(join(tmpdir(), "hub-result-"));
  await symlink(other.dir, join(root, ID));
  assert.equal(await readHelperResult(helper(join(root, ID, "result.md"))), undefined, "a linked folder");
  assert.equal(await readHelperResult(helper(`${linked.dir}/../another-helper/result.md`)), undefined, "a climbing path");
  const hard = await job();
  await link(other.path, hard.path);
  assert.equal(await readHelperResult(helper(hard.path)), undefined, "a second name of another file");
  await rm(root, { recursive: true });
  const named = await job();
  await writeFile(join(named.dir, "metadata.json"), "{}");
  assert.equal(await readHelperResult(helper(join(named.dir, "metadata.json"))), undefined, "another file of the job");
});

test("terminal control text never leaves the reader", async () => {
  const { path } = await job("\u001b[31mred\u001b[0m\u001b]52;c;secret\u0007 done\u0000\n");
  assert.equal((await readHelperResult(helper(path)))?.text, "red done");
});

test("an answer is final only when the helper finished and saved it in its last run", () => {
  const row = (how: "finished" | "failed" | "stopped", since?: number) => managedSession(ID, { kind: "subagent", status: "stopped", ended: { how, at: 50 }, ...(since === undefined ? {} : { lastRun: { since } }) });
  assert.equal(isFinalAnswer(row("finished", 10), 40), true);
  assert.equal(isFinalAnswer(row("finished", 45), 40), false, "an earlier run's answer");
  assert.equal(isFinalAnswer(row("failed", 10), 40), false);
  assert.equal(isFinalAnswer(row("stopped", 10), 40), false);
  assert.equal(isFinalAnswer(row("finished"), 40), false, "the last run was not seen");
  assert.equal(isFinalAnswer(managedSession(ID, { kind: "subagent", status: "error", lastRun: { since: 10 } }), 40), false, "still listed");
});
