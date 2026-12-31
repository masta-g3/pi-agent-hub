import { conversationText, cutText, plainTerminalText } from "./terminal-text.js";
import type { SessionAction } from "./types.js";

/**
 * The one rule for what Hub shows of a tool call: its name and one short argument, never its output. The heartbeat's
 * `activity` and the conversation read's tool lines both use it.
 */
export const ACTION_TOOL_MAX = 40;
export const ACTION_DETAIL_MAX = 100;

/** A leading `cd <dir> &&` only says where a command runs. */
const LEADING_CD = /^\s*cd\s+(?:"[^"]*"|'[^']*'|[^\s&;|]+)\s*(?:&&|;)\s*/u;
const PATH_TOOLS = new Set(["read", "edit", "write"]);
/** Short names for common tools, so they fit the dashboard's tool column. */
const TOOL_LABELS: Record<string, string> = { tmux_subagent: "subagent", web_search: "search", fetch_content: "fetch" };
/** Requests and handoffs already show as the session's request; they are conversation, not work to log. */
export const CONVERSATION_TOOLS = new Set(["ask_user_question", "hand_off"]);

/** A call that draws HTML or SVG for the web conversation, from Hub's own tool or another package's of the same shape. */
export const isDrawing = (toolName: string): boolean => /^(?:mcp__.*__)?show_widget$/u.test(toolName);

/** The skill a call loads, by its folder as Pi names it: the agent reads its `SKILL.md`. */
function loadedSkill(toolName: string, args: unknown): string | undefined {
  if (toolName !== "read" || !args || typeof args !== "object") return undefined;
  const { path, file_path } = args as Record<string, unknown>;
  const file = typeof path === "string" ? path : file_path;
  return typeof file === "string" ? /([^/\\]+)[/\\]SKILL\.md$/u.exec(file)?.[1] : undefined;
}

/** The name a tool call shows under: a short label, or the tool's own name without an MCP server prefix. */
export function actionTool(toolName: string, args?: unknown): string {
  if (loadedSkill(toolName, args)) return "skill";
  if (isDrawing(toolName)) return "drawing";
  // An own key only: a tool named `constructor` must not read Object's prototype.
  const label = Object.hasOwn(TOOL_LABELS, toolName) ? TOOL_LABELS[toolName]! : toolName.replace(/^mcp__.*__/u, "");
  return [...plainTerminalText(label)].slice(0, ACTION_TOOL_MAX).join("");
}

/** One short argument that says what a tool call is for: a path, a command's first line, or its first text field. */
function argumentText(toolName: string, args: unknown, cwd: string | undefined): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const input = args as Record<string, unknown>;
  const text = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;
  let detail = loadedSkill(toolName, args);
  if (detail) {
    // Its path says no more than its name.
  } else if (PATH_TOOLS.has(toolName)) {
    const path = text(input.path) ?? text(input.file_path);
    detail = cwd && path?.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
  } else if (toolName === "bash") {
    // The first line, without a leading `cd <dir> &&`.
    detail = text(input.command)?.split(/\r?\n/u).find((line) => line.trim())?.replace(LEADING_CD, "");
  } else if (isDrawing(toolName)) {
    // Its other text is the markup, which no line may show.
    detail = text(input.title);
  } else {
    detail = ["action", "agent", "label", "query", "url", "name", "task", "message", "prompt"].map((key) => text(input[key])).filter(Boolean).slice(0, 2).join(" ")
      || text(Object.values(input).find((value) => typeof value === "string" && value.trim()));
  }
  return (detail && plainTerminalText(detail)) || undefined;
}

/** That argument as the heartbeat and the tool lines carry it: bounded. */
export function actionDetail(toolName: string, args: unknown, cwd: string | undefined): string | undefined {
  const clean = argumentText(toolName, args, cwd);
  if (!clean) return undefined;
  const chars = [...clean];
  return chars.length <= ACTION_DETAIL_MAX ? clean : `${chars.slice(0, ACTION_DETAIL_MAX - 1).join("")}…`;
}

/** Code given to an interpreter on its command line, also behind a wrapper such as `sudo` or `uv run`. */
const INLINE_CODE = /(?:^|[\s/])(?:(?:ba|z|da|fi)?sh\s(?:.*\s)?-\w*c|(?:node|deno|bun|tsx|ts-node|python[\d.]*|ruby|perl|osascript)\s(?:.*\s)?(?:-\w*[ce]|--eval|--print|-p|eval))(?:[\s=]|$)/u;
/** A command that starts by setting a variable or evaluating text. */
const SETS_OR_EVALUATES = /^(?:(?:env|export|sudo)\s+(?:-\S+\s+)*)?\w+=|^eval\b/u;
/** Commands joined by a pipe, `&&` or `||` that still read at a glance. */
const COMMANDS_JOINED_MAX = 3;
/**
 * The command as a person reads it at a glance, without a leading `cd <dir> &&`, or undefined for one that needs study:
 * several lines, a here-document, variables, substitutions, loops, inline code, a long pipe or a long line. In doubt it
 * is undefined.
 */
export function readableCommand(command: string): string | undefined {
  const text = command.trim().replace(LEADING_CD, "");
  if (!text || [...text].length > ACTION_DETAIL_MAX || text.endsWith("\u2026")) return undefined;
  if (/[\p{Cc}$`;(){}\\]|<</u.test(text)) return undefined;
  // What is quoted is one word; a quote left over is an open one.
  const bare = text.replace(/"[^"]*"|'[^']*'/gu, "Q");
  if (/["']/u.test(bare)) return undefined;
  const commands = bare.replace(/\d?>&\d/gu, "").split(/\|\|?|&&?/u).map((part) => part.trim());
  if (commands.length > COMMANDS_JOINED_MAX || commands.some((part) => SETS_OR_EVALUATES.test(part) || INLINE_CODE.test(part))) return undefined;
  return text;
}

/** What a command that does not read at a glance is called. */
export const SHELL_COMMAND = "Shell command";
/** A tool call in words: a readable command without the word `bash`, else its tool and argument. */
export function callWords({ tool, detail, script }: SessionAction): { tool?: string; text: string } {
  if (tool !== "bash") return { tool, text: detail ?? "" };
  const command = script || !detail ? undefined : readableCommand(detail);
  return command ? { tool, text: command } : { text: SHELL_COMMAND };
}

/** Whether a call says something on a row: any tool but a shell command, or a readable command with a word that is no path. What is quoted is one word. */
export function readsAtAGlance(action: SessionAction): boolean {
  const { tool, text } = callWords(action);
  if (tool !== "bash") return tool !== undefined;
  return text.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/gu)!.some((word) => /\p{L}{2}/u.test(word) && !/[/~]/u.test(word));
}

/** The whole text of a running call, for the reader who opens it: a command with its lines, else its one argument. */
export const CALL_TEXT_CHARS = 4_000;
export function callText(toolName: string, args: unknown, cwd: string | undefined): string | undefined {
  const command = toolName === "bash" && args && typeof args === "object" ? (args as Record<string, unknown>).command : undefined;
  const text = typeof command === "string" ? conversationText(command).trim() : argumentText(toolName, args, cwd);
  return text ? cutText(text, CALL_TEXT_CHARS) : undefined;
}
