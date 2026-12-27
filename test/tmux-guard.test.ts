import assert from "node:assert/strict";
import test from "node:test";
import { closesLiveTmux } from "../src/extension/tmux-guard.js";

const TMUX = "/private/tmp/tmux-501/default,63066,2";

test("a command that would close the live tmux server is caught", () => {
  for (const command of [
    "tmux kill-server",
    "/opt/homebrew/bin/tmux kill-server 2>/dev/null",
    "TMUX_TMPDIR=$P/tmux tmux kill-server 2>/dev/null; rm -rf \"$P\"",
    "P=/private/tmp/probe\npython3 - <<'E'\nprint(1)\nE\nTMUX_TMPDIR=$P/tmux tmux kill-server",
    "export TMUX_TMPDIR=/tmp/x && tmux kill-server",
    "cd /tmp && (tmux -f /dev/null kill-server)",
    "env -u TMUX tmux kill-server",
    "env TMUX_TMPDIR=/tmp/x tmux kill-server",
    "tmux -S /private/tmp/tmux-501/default kill-server",
    "tmux -S /tmp/tmux-501/default kill-server",
    "tmux -L default kill-server",
    "tmux kill-serv",
    "env -u TMUX TMUX_TMPDIR=/tmp/t tmux kill-server; tmux kill-server",
    "TMUX_TMPDIR=\"${TMPDIR}/t\" tmux kill-server",
    "unset TMUX; TMUX_TMPDIR=/tmp/t tmux list; tmux kill-server",
    "eval 'echo ok; tmux kill-server'",
    "# don't forget cleanup\ntmux kill-server",
    "unset TMUX; export TMUX_TMPDIR=/tmp/t; env -u TMUX_TMPDIR tmux kill-server",
    "trap -- 'tmux kill-server' EXIT",
    "echo \"$(tmux kill-server)\"",
    "echo `tmux kill-server`",
    "echo \"${value:-$(tmux kill-server)}\"",
    "env -u TMUX TMUX_TMPDIR=/tmp/x echo $(tmux kill-server)",
    "(unset TMUX; export TMUX_TMPDIR=/tmp/t); tmux kill-server",
    "E=(env -i TMUX_TMPDIR=/tmp/t); tmux kill-server",
    "unset TMUX; export TMUX_TMPDIR=/tmp/t; unset TMUX_TMPDIR; tmux kill-server",
    "export TMUX_TMPDIR=/tmp/t; env -u TMUX true; tmux kill-server",
    "unset TMUX TMUX_TMPDIR; TMUX_TMPDIR=$(mktemp -d); tmux kill-server",
    "unset TMUX\nTMUX_TMPDIR=${TMPDIR}/t\ntmux kill-server",
    "unset TMUX; export TMUX_TMPDIR=/tmp; tmux kill-server",
    "env -u TMUX TMUX_TMPDIR=/private/tmp/ tmux kill-server",
    "unset TMUX; export TMUX_TMPDIR=/tmp/test; TMUX_TMPDIR=/tmp/test/..; tmux kill-server",
    "bash -e -c 'tmux kill-server'",
    "bash -x -lc 'tmux kill-server'",
    "2>/dev/null tmux kill-server",
    "2> /dev/null tmux kill-server",
    "bash -lc 'tmux kill-server'",
    "trap 'tmux kill-server; rm -rf /tmp/x' EXIT",
    "timeout 5 tmux kill-server || true",
    "if true; then tmux kill-server; fi",
    "pkill tmux",
    "killall -9 tmux",
    "pkill -x tmux; echo done",
  ]) assert.equal(closesLiveTmux(command, TMUX), true, command);
});

test("a test server of its own, other tmux commands and plain text are left alone", () => {
  for (const command of [
    "tmux -S \"$T/sock\" kill-server",
    "tmux -S$T/sock kill-server",
    "env -u TMUX -u TMUX_PANE tmux -S /tmp/x/sock kill-server",
    "tmux -L probe -f /dev/null kill-server",
    "env -u TMUX TMUX_TMPDIR=/tmp/x tmux kill-server",
    "unset TMUX; export TMUX_TMPDIR=/tmp/x\ntmux new -d; tmux kill-server",
    "E=(env -i PATH=$PATH TMUX_TMPDIR=$T/sock); \"${E[@]}\" tmux kill-server",
    "tmux kill-session -t probe",
    "tmux list-sessions; echo kill-server",
    "rg -n 'tmux kill-server' src",
    "rg \"tmux list|tmux .*kill-server\" src",
    "echo '$(tmux kill-server)'",
    "echo ${pattern:-a|tmux kill-server}",
    "env -u TMUX TMUX_TMPDIR=\"${TMPDIR}/t\" bash -c 'tmux kill-server'",
    "bash -c 'echo \"text; tmux kill-server\"'",
    "unset TMUX; tmux -S /tmp/x/sock kill-server; TMUX_TMPDIR=/tmp/x tmux kill-server",
    "unset TMUX\nexport TMUX_TMPDIR=${TMPDIR}/t\ntmux kill-server",
    "unset TMUX; export TMUX_TMPDIR; TMUX_TMPDIR=$(mktemp -d); tmux kill-server",
    "unset TMUX; TMUX_TMPDIR=/tmp/t; export TMUX_TMPDIR; tmux kill-server",
    "2>/dev/null tmux -L probe kill-server",
    "git commit -m \"Block tmux kill-server\"",
    "echo tmux kill-server",
    "pkill -f vite",
    "pgrep tmux",
  ]) assert.equal(closesLiveTmux(command, TMUX), false, command);
});

test("here-documents are data unless a shell reads them, and scanning resumes after each delimiter", () => {
  for (const command of [
    "cat <<'E'\nit's\nE\ntmux kill-server",
    "cat <<E\nit's\nE\ntmux kill-server",
    "cat <<-E\n\tit's\n\tE\ntmux kill-server",
    "cat <<\"E\"\nit's\nE\ntmux kill-server",
    "python3 - <<'PY'\n# it's a comment\nPY\ntmux kill-server",
    "cat <<A\nit's\nA\ncat <<B\nmore\nB\ntmux kill-server",
    "bash <<'E'\ntmux kill-server\nE",
    "sh -s <<E\ntmux kill-server\nE",
    "cat <<<E\ntmux kill-server\nE",
    "echo $((1 << 2))\ntmux kill-server",
  ]) assert.equal(closesLiveTmux(command, TMUX), true, command);
  for (const command of [
    "cat > f <<'E'\ntmux kill-server\nE",
    "cat <<-E\n\tit's data\n\ttmux kill-server\n\tE",
    "cat <<A <<B\nit's\nA\ntmux kill-server\nB",
    "env -u TMUX TMUX_TMPDIR=/tmp/x bash <<E\ntmux kill-server\nE",
  ]) assert.equal(closesLiveTmux(command, TMUX), false, command);
});

test("an unmatched quote or expansion cannot hide a line that closes the live server", () => {
  for (const start of ["echo '", 'echo "', "echo ${missing", "echo $(echo \\", "echo `echo \\"]) {
    assert.equal(closesLiveTmux(`${start}\n  TMUX_TMPDIR=/tmp/t tmux kill-server`, TMUX), true);
    assert.equal(closesLiveTmux(`${start}\ntmux -S /tmp/other kill-server`, TMUX), false);
  }
});

test("outside tmux there is no live server to protect", () => {
  assert.equal(closesLiveTmux("tmux kill-server", undefined), false);
});
