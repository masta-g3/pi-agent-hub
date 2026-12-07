import type { CommandResult } from "../../src/core/types.js";

/**
 * Runs one tmux invocation the way tmux does: each `;`-separated command in turn, outputs joined.
 * `inspectWindow` tags its pane and client lines; `run` returns the plain lines and the prefixes are added here.
 */
export async function runTmuxChain(
  args: string[],
  run: (command: string[]) => CommandResult | Promise<CommandResult>,
  follow: () => boolean = () => false,
): Promise<CommandResult> {
  const commands: string[][] = [[]];
  for (const arg of args) {
    if (arg === ";") commands.push([]);
    else commands.at(-1)!.push(arg);
  }
  let stdout = "";
  let stderr = "";
  for (const command of commands) {
    const result = await run(command);
    const format = command[command.indexOf("-F") + 1] ?? "";
    const prefix = command[0] === "list-panes" && format.startsWith("pane\t") ? `pane\t${follow() ? "1" : ""}\t`
      : command[0] === "list-clients" && format.startsWith("client\t") ? "client\t"
      : "";
    stdout += prefix ? result.stdout.split("\n").filter(Boolean).map((line) => `${prefix}${line}\n`).join("") : result.stdout;
    stderr += result.stderr;
  }
  return { stdout, stderr };
}
