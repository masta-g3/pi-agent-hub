import { basename } from "node:path";

/** Where a command can start: a line, a list, a subshell, or the text given to a shell, `eval` or `trap`. */
const STARTS = /[\n;|&(){}`]|(?:\b(?:ba|z|da)?sh\s+-\w*c|\beval|\btrap)\s+["']/u;
/** Words before the program itself: variables, an expanded `env` array, keywords and wrappers with their options. */
const PREFIX = /^(?:\w+=(?:"[^"]*"|'[^']*'|\S*)|"?\$\{?\w+(?:\[@\])?\}?"?|if|then|else|elif|do|while|until|!|env|command|exec|sudo|nohup|time|timeout|-u\s*\w+|-\S+|\d+\w?)\s+/u;
const OWN_ENVIRONMENT = /\bunset\s[^\n;&|]*\bTMUX\b(?!_)|\benv\b[^\n;|]*\s(?:-u\s*TMUX\b(?!_)|-i\b)/u;

/** `/tmp` is a link to `/private/tmp` on macOS, and `$TMUX` holds the resolved path. */
const real = (path: string) => path.replace(/^\/private(?=\/tmp\/)/u, "");

/**
 * Whether a shell command would close the tmux server this process runs in, and every session with it. `$TMUX` decides
 * the server before `TMUX_TMPDIR` does, so a private `TMUX_TMPDIR` alone does not keep a cleanup away from it. This
 * catches the mistake in a command's own text, not in a script it runs.
 */
export function closesLiveTmux(command: string, tmux: string | undefined): boolean {
  const live = tmux?.split(",")[0];
  if (!live) return false;
  const elsewhere = /\bTMUX_TMPDIR=/u.test(command) && OWN_ENVIRONMENT.test(command);
  return command.split(STARTS).some((part) => {
    let words = part.trimStart();
    for (let next = words.replace(PREFIX, ""); next !== words; next = words.replace(PREFIX, "")) words = next;
    if (/^(?:pkill|killall)\s(?:.*\s)?["']?tmux["']?(?:\s|$)/u.test(words)) return true;
    const options = /^(?:\S*\/)?tmux\s+(.*?)\bkill-ser\w*/u.exec(words)?.[1];
    if (options === undefined) return false;
    const socket = /(?:^|\s)-([SL])\s*["']?([^\s"']+)/u.exec(options);
    if (!socket) return !elsewhere;
    return socket[1] === "S" ? real(socket[2]!) === real(live) : socket[2] === basename(live) && !elsewhere;
  });
}

export const TMUX_GUARD_REASON = "Blocked: this would close the tmux server that holds this session and every other Hub session. "
  + "$TMUX wins over TMUX_TMPDIR here. To close a test server, name its own socket: env -u TMUX -u TMUX_PANE tmux -S <socket> kill-server.";
