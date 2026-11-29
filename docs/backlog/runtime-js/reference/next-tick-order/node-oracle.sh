#!/usr/bin/env bash
# usage: node-oracle.sh N [program...] — each program N times under `node`, each run in a fresh dir;
# prints the distinct outputs with counts (a program that writes witness.txt: ` | w=<content>`).
set -u
n=$1; shift
dir=$(cd "$(dirname "$0")/programs" && pwd)
progs=("$@"); [ ${#progs[@]} -eq 0 ] && progs=($(cd "$dir" && ls *.cjs *.mjs))
for p in "${progs[@]}"; do
  for _ in $(seq "$n"); do
    t=$(mktemp -d); cp "$dir/$p" "$t/"
    o=$(cd "$t" && node "$p" 2>/dev/null | tr '\n' ' ')
    [ -f "$t/witness.txt" ] && o="$o| w=$(cat "$t/witness.txt")"
    rm -rf "$t"; echo "$o"
  done | sort | uniq -c | sort -rn |
    awk -v p="$p" '{c=$1; $1=""; printf "%s\t%d\t%s\n", p, c, substr($0,2)}'
done
