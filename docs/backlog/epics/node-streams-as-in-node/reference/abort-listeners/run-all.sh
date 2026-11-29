#!/bin/sh
# Every column of results/runs.jsonl: Node, then current Chromium and 108 on both harness pages.
# ONLY108=1: Node and current Chromium skipped.
# usage: sh run-all.sh TREE CHROME108 OUT   (TREE prepared by prepare.mjs; OUT must not exist; README §Rerun)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
TREE=$1 C108=$2 OUT=${3:?OUT: a new file (run.mjs appends)}
for f in "$OUT" "$OUT.noshim"; do [ ! -e "$f" ] || { echo "run-all: $f exists; write a fresh OUT" >&2; exit 1; }; done
[ -n "$ONLY108" ] || node --expose-gc --expose-internals --no-warnings "$HERE/node-column.mjs" --out "$OUT"
[ -n "$ONLY108" ] || node "$HERE/run.mjs" --tree "$TREE" --host coi --port 5531 --out "$OUT"
[ -n "$ONLY108" ] || node "$HERE/run.mjs" --tree "$TREE" --host nocoi --port 5541 --out "$OUT"
node "$HERE/run.mjs" --tree "$TREE" --host coi --port 5551 --exe "$C108" --out "$OUT"
node "$HERE/run.mjs" --tree "$TREE" --host nocoi --port 5561 --exe "$C108" --out "$OUT"
# 108 without the floor shim: what creating PR #471's core does there (m9 only).
node "$HERE/run.mjs" --tree "$TREE" --host coi --port 5571 --exe "$C108" --variants A --realms page,worker --only m9 --floor-shim off --out "$OUT.noshim"
