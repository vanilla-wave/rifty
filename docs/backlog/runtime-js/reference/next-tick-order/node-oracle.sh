#!/usr/bin/env bash
# usage: node-oracle.sh N [program...] — run each program N times under `node`, print the distinct outputs with counts.
set -u
n=$1; shift
cd "$(dirname "$0")/programs"
progs=("$@"); [ ${#progs[@]} -eq 0 ] && progs=(*.cjs *.mjs)
for p in "${progs[@]}"; do
  for _ in $(seq "$n"); do node "$p" 2>/dev/null | tr '\n' ' '; echo; done | sort | uniq -c | sort -rn |
    awk -v p="$p" '{c=$1; $1=""; printf "%s\t%d\t%s\n", p, c, substr($0,2)}'
done
