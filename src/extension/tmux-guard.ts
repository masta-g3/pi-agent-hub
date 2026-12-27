import { basename, dirname, resolve } from "node:path";

/** `/tmp` is a link to `/private/tmp` on macOS, and `$TMUX` holds the resolved path. */
const real = (path: string) => resolve(path).replace(/^\/private(?=\/tmp(?:\/|$))/u, "");
const PREFIX = /^(?:\$\{?\w+(?:\[@\])?\}?|if|then|else|elif|do|while|until|!|command|exec|sudo|nohup|time|timeout|-\S+|\d+\w?)$/u;

type Environment = { unset?: boolean; dir?: string; exported?: boolean };

/**
 * Whether a shell command would close the tmux server this process runs in, and every session with it. `$TMUX` decides
 * the server before `TMUX_TMPDIR` does, so a private `TMUX_TMPDIR` alone does not keep a cleanup away from it. This
 * catches the mistake in a command's own text, not in a script it runs.
 */
export function closesLiveTmux(command: string, tmux: string | undefined): boolean {
  const live = tmux?.split(",")[0];
  if (!live) return false;

  const check = (words: string[], shell: Environment, body = ""): boolean => {
    // Only shell builtins and bare assignments change the following commands' environment.
    const unset = words[0] === "unset";
    const persist = unset || words[0] === "export" || words.every((word) => /^\w+=/u.test(word));
    const local = persist ? shell : { ...shell };
    let env = false;
    let i = 0;
    for (; i < words.length; i++) {
      const word = words[i]!;
      const redirect = /^\d*(?:>>?|<)(.*)$/u.exec(word);
      if (redirect) { if (!redirect[1]) i++; continue; }
      if (unset || (env && word.startsWith("-u"))) {
        const name = unset ? word : word.slice(2) || words[++i];
        if (name === "TMUX") local.unset = true;
        if (name === "TMUX_TMPDIR") { local.dir = undefined; local.exported = false; }
      } else if (!persist && /^(?:\/\S*\/)?env$/u.test(word)) env = true;
      else if (env && word === "-i") { local.unset = true; local.dir = undefined; local.exported = false; }
      else if (word.startsWith("TMUX_TMPDIR=") || (words[0] === "export" && word === "TMUX_TMPDIR")) {
        if (word.includes("=")) local.dir = word.slice("TMUX_TMPDIR=".length);
        if (!persist || words[0] === "export") local.exported = true;
      } else if (word.startsWith("TMUX=")) local.unset = word === "TMUX=";
      else if (!persist && !/^\w+=/u.test(word) && !PREFIX.test(word)) break;
    }
    if (i >= words.length) return false;
    const program = basename(words[i]!);
    const args = words.slice(i + 1);
    if (program === "eval") return scan(args.join(" "), local);
    if (program === "trap") return scan(args[args[0] === "--" ? 1 : 0] ?? "", local);
    if (/^(?:ba|z|da)?sh$/u.test(program)) {
      const option = args.findIndex((arg) => /^-\w*c/u.test(arg));
      const script = option < 0 ? body : args[option + 1];
      return !!script && scan(script, local);
    }
    if (program === "pkill" || program === "killall") return args.includes("tmux");
    if (program !== "tmux") return false;
    const kill = args.findIndex((arg) => /^kill-ser/u.test(arg));
    if (kill < 0) return false;
    const socket = /(?:^|\s)-([SL])\s*(\S+)/u.exec(args.slice(0, kill).join(" "));
    const elsewhere = local.unset && local.exported && local.dir && real(local.dir) !== dirname(dirname(real(live)));
    if (!socket) return !elsewhere;
    return socket[1] === "S" ? real(socket[2]!) === real(live) : socket[2] === basename(live) && !elsewhere;
  };

  /** Read command words, not the contents of quoted arguments. Substitutions run before the command's own overrides. */
  const scan = (text: string, shell: Environment): boolean => {
    let at = 0;
    let unbalanced = false;
    const arrays = new Map<string, string[]>();
    const list = (scope: Environment, end = "", array?: string): boolean => {
      let words: string[] = [];
      let word = "";
      let quote = "";
      let braces = 0;
      let body = "";
      let afterDocs = 0;
      const finish = () => {
        if (!word) return;
        const expansion = !array && arrays.get(word);
        if (expansion) for (const item of expansion) words.push(item);
        else words.push(word);
        word = "";
      };
      while (at < text.length) {
        const c = text[at++]!;
        if (!quote && c === end) { end = ""; break; }
        if (c === quote) { quote = ""; continue; }
        if (quote === "'") { word += c; continue; }
        if (c === "\\") { const next = text[at++]; if (next && next !== "\n") word += next; continue; }
        if (!quote && (c === "'" || c === '"')) { quote = c; continue; }
        if (c === "`" || (c === "$" && text[at] === "(")) {
          if (c === "$") at++;
          if (list({ ...scope }, c === "$" ? ")" : "`")) return true;
          word += "$()";
          continue;
        }
        if (c === "$" && text[at] === "{") { braces++; at++; word += "${"; continue; }
        if (braces && c === "}") { braces--; word += c; continue; }
        if (quote || braces) { word += c; continue; }
        if (!word && c === "#") {
          while (at < text.length && text[at] !== "\n") at++;
          continue;
        }
        // Read ahead, but finish the command line before jumping past its here-documents.
        if (c === "<" && text[at] === "<" && text[at - 2] !== "<") {
          const doc = /^<(-?)[ \t]*(["']?)([\w.-]+)\2/u.exec(text.slice(at));
          if (doc) {
            finish();
            at += doc[0].length;
            const start = afterDocs || text.indexOf("\n", at) + 1;
            if (!start) continue;
            const stop = new RegExp(`^${doc[1] ? "\\t*" : ""}${doc[3]!.replaceAll(".", "\\.")}$`, "gmu");
            stop.lastIndex = start;
            const match = stop.exec(text);
            if (!match) continue;
            body = text.slice(start, match.index);
            afterDocs = stop.lastIndex + 1;
            continue;
          }
        }
        if (!/[\s;|&(){}]/u.test(c)) { word += c; continue; }
        if (c === "(" && /^\w+=$/u.test(word)) {
          if (list({ ...scope }, ")", word.slice(0, -1))) return true;
          word = "";
          continue;
        }
        finish();
        if (/[ \t\r]/u.test(c)) continue;
        if (check(words, scope, body)) return true;
        if (c === "\n" && afterDocs) { at = afterDocs; afterDocs = 0; }
        body = "";
        words = [];
        if (c === "(" && list({ ...scope }, ")")) return true;
      }
      if (quote || braces || end) unbalanced = true;
      finish();
      if (array) { arrays.set(`\${${array}[@]}`, words); return false; }
      return check(words, scope);
    };
    // If quoting confused the scanner, still protect obvious command lines independently.
    return list(shell) || (unbalanced && text.split("\n").some((line) => line.includes("kill-ser") && line.includes("tmux")
      && check(line.trim().replace(/["']/gu, "").split(/\s+/u), {})));
  };
  return scan(command, {});
}

export const TMUX_GUARD_REASON = "Blocked: this would close the tmux server that holds this session and every other Hub session. "
  + "$TMUX wins over TMUX_TMPDIR here. To close a test server, name its own socket: env -u TMUX -u TMUX_PANE tmux -S <socket> kill-server.";
