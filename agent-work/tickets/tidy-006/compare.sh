#!/bin/bash
# compare.sh <newDist>: frames from /tmp/t6-base-dist vs <newDist>, both glyph sets.
set -u
H=/tmp/t6-frames/hub; rm -rf $H; mkdir -p $H
for g in unicode ascii; do
  for side in base new; do
    d=/tmp/t6-base-dist; [ $side = new ] && d=$1
    PI_AGENT_HUB_DIR=$H PI_AGENT_HUB_GLYPHS=$g TMUX= node "$(dirname "$0")/drive.mjs" $d > /tmp/t6-frames/$side-$g.txt || { echo "$side $g FAILED"; exit 1; }
  done
  if cmp -s /tmp/t6-frames/base-$g.txt /tmp/t6-frames/new-$g.txt; then echo "$g IDENTICAL ($(wc -l < /tmp/t6-frames/new-$g.txt) lines, $(grep -c '^  event' /tmp/t6-frames/new-$g.txt) events)"; else echo "$g DIFFER"; diff /tmp/t6-frames/base-$g.txt /tmp/t6-frames/new-$g.txt | head -20; fi
done
