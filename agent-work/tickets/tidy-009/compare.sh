#!/bin/bash
# compare.sh <newDist>: layout + command matrix from /tmp/t9-base-dist vs <newDist>.
set -u
H=/tmp/t9/hub; mkdir -p $H
for side in base new; do
  d=/tmp/t9-base-dist; [ $side = new ] && d=$1
  PI_AGENT_HUB_DIR=$H node "$(dirname "$0")/matrix.mjs" $d > /tmp/t9/$side.txt || { echo "$side FAILED"; exit 1; }
done
if cmp -s /tmp/t9/base.txt /tmp/t9/new.txt; then echo "matrix IDENTICAL ($(wc -l < /tmp/t9/new.txt) lines, $(tail -1 /tmp/t9/new.txt))"; else echo "matrix DIFFER"; diff /tmp/t9/base.txt /tmp/t9/new.txt | head -20; fi
