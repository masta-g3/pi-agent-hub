import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { RuntimeSession } from "../src/core/types.js";
import { modelBadge, modelTag, modelVendor } from "../src/tui/model-badge.js";
import { nerdModelIcons as nerd } from "../src/tui/glyphs.js";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { renderSessions } from "../src/tui/layout.js";
import { darkTheme, stripAnsi, styleToken } from "../src/tui/theme.js";

test("model tags shorten realistic ids and keep unknown ids bounded", () => {
  const cases: [string, string, string][] = [
    ["anthropic", "claude-opus-4-5", "opus4.5"],
    ["anthropic", "claude-sonnet-4-5-20250929", "son4.5"],
    ["claude-code", "claude-opus-5-5", "opus5.5"],
    ["anthropic", "claude-haiku-4-5", "haiku4.5"],
    ["anthropic", "claude-3-5-sonnet-20241022", "son3.5"],
    ["claude-code", "claude-fable-5-2", "fable5.2"],
    ["anthropic", "claude-mythos-5", "mythos5"],
    ["anthropic", "claude-3-opus-20240229", "opus3"],
    ["openai-codex", "gpt-6.1-sol", "gpt6.1s"],
    ["openai", "gpt-5", "gpt5"],
    ["openai-codex", "gpt-5.1-codex", "gpt5.1c"],
    ["openai", "gpt-5-mini", "gpt5m"],
    ["openai", "o3", "o3"],
    ["google", "gemini-2.5-pro", "gem2.5p"],
    ["google", "gemini-2.5-flash", "gem2.5f"],
    ["openrouter", "anthropic/claude-sonnet-4-5", "son4.5"],
    ["ollama", "qwen3-coder:30b-instruct", "qwen3-co"],
  ];
  for (const [provider, id, tag] of cases) assert.equal(modelTag({ provider, id }), tag, id);
});

test("vendor comes from the model id first, then the provider", () => {
  assert.equal(modelVendor({ provider: "claude-code", id: "claude-opus-5-5" }), "anthropic");
  assert.equal(modelVendor({ provider: "openrouter", id: "openai/gpt-5" }), "openai");
  assert.equal(modelVendor({ provider: "openai-codex", id: "codex-mini" }), "openai");
  assert.equal(modelVendor({ provider: "google", id: "gemini-2.5-pro" }), "google");
  assert.equal(modelVendor({ provider: "anthropic", id: "custom-router" }), "anthropic");
  assert.equal(modelVendor({ provider: "ollama", id: "qwen3" }), undefined);
});

test("only Nerd Font icons add a one-cell vendor icon", () => {
  const model = { provider: "anthropic", id: "claude-opus-4-5" };
  assert.equal(modelBadge(model, undefined), "opus4.5");
  assert.equal(modelBadge(model, nerd), `${nerd.anthropic} opus4.5`);
  assert.equal(modelBadge({ provider: "openai", id: "gpt-5" }, nerd), `${nerd.openai} gpt5`);
  assert.equal(modelBadge({ provider: "google", id: "gemini-2.5-pro" }, nerd), `${nerd.google} gem2.5p`);
  assert.equal(modelBadge({ provider: "ollama", id: "qwen3" }, nerd), `${nerd.other} qwen3`);
  assert.equal(visibleWidth(modelBadge(model, nerd)), 9);
});

const NOW = 1_800_000_000_000;
const opus = { provider: "claude-code", id: "claude-opus-5-5", thinking: "medium" };
function session(id: string, values: Partial<RuntimeSession> = {}): RuntimeSession {
  return { id, title: `Title-${id}`, cwd: "/tmp/repo", group: "team", tmuxSession: id,
    status: "running", createdAt: NOW - 120_000, updatedAt: NOW, lastActivityAt: NOW - 180_000, ...values };
}
function render(sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) {
  return renderSessions(buildRenderModel({ sessions, selectedId: sessions[0]!.id, width: 120,
    height: 40, now: NOW, guidanceHidden: true, ...input }), darkTheme);
}
function lineOf(layout: ReturnType<typeof render>, id: string): string {
  const index = layout.rowTargets.findIndex(target => target?.kind === "session" && target.id === id);
  assert.notEqual(index, -1, `missing row for ${id}`);
  return stripAnsi(layout.lines[index]!);
}

test("fleet, pin and subagent rows show the tag; the card adds thinking and provider", () => {
  const rows = [
    session("sel", { model: opus }),
    session("other", { model: { provider: "openai", id: "gpt-5" } }),
    session("child", { kind: "subagent", parentId: "other", agentName: "scout", taskPreview: "Inspect", model: { provider: "anthropic", id: "claude-sonnet-4-5" } }),
    session("bare"),
  ];
  const fleet = render(rows, { expandedProjectParentIds: new Set(["other"]) });
  assert.match(lineOf(fleet, "other"), /Title-other.*gpt5/);
  assert.match(lineOf(fleet, "child"), /scout.*son4\.5/);
  assert.doesNotMatch(lineOf(fleet, "bare"), /opus|gpt/);
  assert.ok(fleet.lines.some(line => /opus5\.5 · medium · claude-code/.test(stripAnsi(line))), "card names model, thinking and provider");

  const pins = render(rows, { pinSlots: ["sel"], expandedProjectParentIds: new Set(["other"]) });
  // Pin rows end their title row with the tag before the age.
  assert.match(lineOf(pins, "other"), /Title-other.*team.*gpt5 +3m$/);
});

test("stopped rows show no model", () => {
  const layout = render([session("a"), session("gone", { status: "stopped", model: opus })]);
  assert.doesNotMatch(lineOf(layout, "gone"), /opus/);
});

test("narrow rows drop the model before the age and readable title", () => {
  for (const width of [44, 60, 80, 100, 120, 160]) {
    const rows = [session("a"), session("long", { title: "A fairly long readable session title", model: opus })];
    const withModel = render(rows, { width });
    const without = render([rows[0]!, { ...rows[1]!, model: undefined }], { width });
    const line = lineOf(withModel, "long");
    const base = lineOf(without, "long");
    assert.ok(visibleWidth(line) <= width);
    if (line.includes("opus")) {
      // The badge only fills spare room: the title and age stay as they were without it.
      assert.equal(line.replace(/\s+opus5\.5/, "").replace(/\s+/g, " "), base.replace(/\s+/g, " "), `${width}: ${line}`);
    }
  }
});

test("the badge never changes any other signal on fleet, board or card rows", () => {
  const mode = { id: "focus", short: "FOC", label: "Focus" };
  const workflow = { version: 1 as const, source: "test", steps: [{ id: "plan", short: "PL" }, { id: "execute", short: "EX" }], activeIndex: 1, updatedAt: NOW, activeMode: mode };
  const parent = session("p", { title: "Board parent title", unopened: true, workflow, additionalCwds: ["/tmp/other"], model: opus });
  const child = session("c", { kind: "subagent", parentId: "p", agentName: "scout" });
  const strip = (line: string) => line.replace(/(?:\s+·)?\s+opus5\.5(?: · medium · claude-code)?/g, "").replace(/\s+/g, " ").trimEnd();
  for (let width = 30; width <= 160; width += 1) for (const grouping of ["project", "stage"] as const) {
    const input = { width, grouping, selectedId: "p", expandedBoardParentIds: new Set(["p"]) };
    const withModel = render([parent, child], input).lines.map(stripAnsi);
    const without = render([{ ...parent, model: undefined }, child], input).lines.map(stripAnsi);
    withModel.forEach((line, index) => {
      assert.ok(visibleWidth(line) <= width);
      assert.equal(strip(line), strip(without[index]!), `${grouping} ${width}: ${line}`);
    });
  }
});

test("the card's model line ends with context use, in the warning role from 80 percent", () => {
  const cardLine = (values: Partial<RuntimeSession>, width = 120) => {
    const layout = render([session("sel", { model: opus, ...values })], { width });
    // The card sits beside the list; its metadata line starts with the repo name.
    const line = layout.lines.find(line => /│\s+repo\b/u.test(stripAnsi(line)));
    assert.ok(line, `no metadata line at ${width}`);
    for (const each of layout.lines) assert.ok(visibleWidth(each) <= width);
    return line;
  };
  const low = cardLine({ contextUsage: { tokens: 86_000, window: 200_000 } });
  assert.match(stripAnsi(low), /repo opus5\.5 · medium · claude-code · ctx 43%/);
  assert.ok(low.includes(styleToken(darkTheme, "muted", " · ctx 43%")));
  const high = cardLine({ contextUsage: { tokens: 160_000, window: 200_000 } });
  assert.ok(high.includes(styleToken(darkTheme, "warning", " · ctx 80%")));
  assert.doesNotMatch(stripAnsi(cardLine({})), /ctx/);
  assert.doesNotMatch(stripAnsi(cardLine({ status: "stopped", contextUsage: { tokens: 1, window: 2 } })), /ctx/);
  // Roster rows never show it.
  const layout = render([session("sel", { model: opus, contextUsage: { tokens: 86_000, window: 200_000 } }), session("other", { contextUsage: { tokens: 86_000, window: 200_000 } })]);
  assert.doesNotMatch(lineOf(layout, "other"), /ctx/);
});

test("context use drops before repo, model and effort on a narrow card", () => {
  for (let width = 30; width <= 160; width += 1) {
    const usage = { contextUsage: { tokens: 86_000, window: 200_000 } };
    const strip = (lines: string[]) => lines.map(line => stripAnsi(line).replace(/ · ctx 43%/u, "").trimEnd());
    const withCtx = render([session("sel", { model: opus, ...usage })], { width }).lines;
    const without = render([session("sel", { model: opus })], { width }).lines;
    for (const line of withCtx) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    assert.deepEqual(strip(withCtx), strip(without), `${width}`);
  }
});

test("context use never shows once the model part has dropped", () => {
  const long = { provider: "a-very-long-provider-name-for-a-router", id: "claude-opus-5-5", thinking: "medium" };
  for (let width = 30; width <= 160; width += 1) {
    const layout = render([session("sel", { model: long, contextUsage: { tokens: 1, window: 100 } })], { width });
    for (const line of layout.lines.map(stripAnsi)) if (line.includes("ctx 1%")) assert.match(line, /a-very-long-provider-name-for-a-router · ctx 1%/u, `${width}: ${line}`);
  }
  // With no model reported, context use still shows.
  assert.ok(render([session("sel", { contextUsage: { tokens: 1, window: 100 } })]).lines.some(line => stripAnsi(line).includes("ctx 1%")));
});

test("context use never shows beside a group cut to its cap", () => {
  const group = "a-group-name-well-past-its-24-cell-cap";
  let cut = 0;
  for (let width = 30; width <= 160; width += 1) {
    const lines = render([session("sel", { group, title: "A title long enough to keep the group off the title row", contextUsage: { tokens: 1, window: 100 } })], { width }).lines.map(stripAnsi);
    for (const line of lines) if (/a-group-name\S*…/u.test(line)) {
      cut += 1;
      assert.doesNotMatch(line, /ctx 1%/u, `${width}: ${line}`);
    }
  }
  assert.ok(cut > 0, "the fixture cuts the group on some card");
});

test("context use never shows once a repo, branch or group part has dropped", () => {
  const usage = { contextUsage: { tokens: 1, window: 100 } };
  const rows = [
    session("sel", { cwd: "/tmp/a-really-long-repository-name-for-testing", worktreeBranch: "feature/a-really-long-branch-name", group: "a-long-group-name", ...usage }),
  ];
  for (let width = 30; width <= 160; width += 1) {
    const withCtx = render(rows, { width }).lines.map(stripAnsi);
    const without = render([{ ...rows[0]!, contextUsage: undefined }], { width }).lines.map(stripAnsi);
    const index = withCtx.findIndex(line => line.includes("ctx 1%"));
    if (index < 0) continue;
    // Shown only as a pure addition: the line without it is the line the card draws without usage.
    assert.equal(withCtx[index]!.replace(/ · ctx 1%/u, "").trimEnd(), without[index]!.trimEnd(), `${width}`);
    // Below 40 columns the card never shows the repo, so there is nothing to drop.
    if (width >= 40) assert.match(withCtx[index]!, /a-really-long-repository-name-for-testing/u, `${width}`);
  }
});
