#!/bin/sh
# Every column of results/runs.jsonl: Node, then current Chromium and 108 on both harness pages.
# ONLY108=1: Node and current Chromium skipped.
# usage: sh run-all.sh TREE CHROME108 [OUT=results/runs.jsonl]   (TREE prepared by prepare.mjs; README §Rerun)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
TREE=$1 C108=$2 OUT=${3:-$HERE/results/runs.jsonl}
[ -n "$ONLY108" ] || node --expose-gc --expose-internals --no-warnings "$HERE/node-column.mjs" --out "$OUT"
[ -n "$ONLY108" ] || node "$HERE/run.mjs" --tree "$TREE" --host coi --port 5431 --out "$OUT"
[ -n "$ONLY108" ] || node "$HERE/run.mjs" --tree "$TREE" --host nocoi --port 5441 --out "$OUT"
node "$HERE/run.mjs" --tree "$TREE" --host coi --port 5451 --exe "$C108" --out "$OUT"
node "$HERE/run.mjs" --tree "$TREE" --host nocoi --port 5461 --exe "$C108" --out "$OUT"
# 108 without the floor shim: what creating PR #471's core does there (m9 only).
node "$HERE/run.mjs" --tree "$TREE" --host coi --port 5471 --exe "$C108" --variants A --realms page,worker --only m9 --floor-shim off --out "$OUT.noshim"
