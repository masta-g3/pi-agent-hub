import { plainTerminalText } from "./terminal-text.js";

/**
 * The one rule for what Hub shows of a tool call: its name and one short argument, never its output. The heartbeat's
 * `activity` and the conversation read's tool lines both use it.
 */
export const ACTION_TOOL_MAX = 40;
export const ACTION_DETAIL_MAX = 100;

const PATH_TOOLS = new Set(["read", "edit", "write"]);
/** Short names for common tools, so they fit the dashboard's tool column. */
const TOOL_LABELS: Record<string, string> = { tmux_subagent: "agent", web_search: "search", fetch_content: "fetch" };
/** Requests and handoffs already show as the session's request; they are conversation, not work to log. */
export const CONVERSATION_TOOLS = new Set(["ask_user_question", "hand_off"]);

/** The name a tool call shows under: a short label, or the tool's own name without an MCP server prefix. */
export function actionTool(toolName: string): string {
  // An own key only: a tool named `constructor` must not read Object's prototype.
  const label = Object.hasOwn(TOOL_LABELS, toolName) ? TOOL_LABELS[toolName]! : toolName.replace(/^mcp__.*__/u, "");
  return [...plainTerminalText(label)].slice(0, ACTION_TOOL_MAX).join("");
}

/** One short argument that says what a tool call is for: a path, a command's first line, or its first text field. */
export function actionDetail(toolName: string, args: unknown, cwd: string | undefined): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const input = args as Record<string, unknown>;
  const text = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;
  let detail: string | undefined;
  if (PATH_TOOLS.has(toolName)) {
    const path = text(input.path) ?? text(input.file_path);
    detail = cwd && path?.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
  } else if (toolName === "bash") {
    // The first line, without a leading `cd <dir> &&` that only says where the command runs.
    detail = text(input.command)?.split(/\r?\n/u).find((line) => line.trim())?.replace(/^\s*cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/u, "");
  } else {
    detail = ["action", "agent", "label", "query", "url", "name", "task", "message", "prompt"].map((key) => text(input[key])).filter(Boolean).slice(0, 2).join(" ")
      || text(Object.values(input).find((value) => typeof value === "string" && value.trim()));
  }
  const clean = detail && plainTerminalText(detail);
  if (!clean) return undefined;
  const chars = [...clean];
  return chars.length <= ACTION_DETAIL_MAX ? clean : `${chars.slice(0, ACTION_DETAIL_MAX - 1).join("")}…`;
}
