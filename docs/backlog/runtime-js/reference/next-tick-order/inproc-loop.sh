#!/usr/bin/env bash
# usage: inproc-loop.sh REPO N [kind-program...] — each generated case N times, fresh runner process each.
set -u
repo=$1; n=$2; shift 2
cd "$repo"
here=docs/backlog/runtime-js/reference/next-tick-order
cases=("$@"); [ ${#cases[@]} -eq 0 ] && cases=($(cd tools/node-parity-runner/cases/zz-ntprobe && ls | sed 's/\.case\.ts$//'))
for c in "${cases[@]}"; do
  for _ in $(seq "$n"); do pnpm exec tsx $here/inproc-probe.ts tools/node-parity-runner/cases/zz-ntprobe/$c.case.ts 2>/dev/null | tail -1; done |
    sort | uniq -c | sort -rn | awk -v p="$c" '{c=$1; $1=""; printf "%s\t%d\t%s\n", p, c, substr($0,2)}'
done
