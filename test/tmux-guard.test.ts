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
    "git commit -m \"Block tmux kill-server\"",
    "echo tmux kill-server",
    "pkill -f vite",
    "pgrep tmux",
  ]) assert.equal(closesLiveTmux(command, TMUX), false, command);
});

test("outside tmux there is no live server to protect", () => {
  assert.equal(closesLiveTmux("tmux kill-server", undefined), false);
});
