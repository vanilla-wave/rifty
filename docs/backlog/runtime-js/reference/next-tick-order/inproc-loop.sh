#!/usr/bin/env bash
# usage: inproc-loop.sh REPO N [kind-program...] — each generated case N times, fresh runner process
# each; a run that fails prints `ERROR` with its first error line and makes the loop exit 1.
set -u
repo=$1; n=$2; shift 2
cd "$repo"
here=docs/backlog/runtime-js/reference/next-tick-order
cases=("$@"); [ ${#cases[@]} -eq 0 ] && cases=($(cd tools/node-parity-runner/cases/zz-ntprobe && ls | sed 's/\.case\.ts$//'))
err=$(mktemp); out=$(mktemp)
for c in "${cases[@]}"; do
  for _ in $(seq "$n"); do
    if line=$(pnpm exec tsx $here/inproc-probe.ts tools/node-parity-runner/cases/zz-ntprobe/$c.case.ts 2>"$err"); then
      echo "$line" | tail -1
    else
      echo "ERROR $(grep -m1 -E 'Error' "$err" || tail -1 "$err")"
    fi
  done | sort | uniq -c | sort -rn | awk -v p="$c" '{c=$1; $1=""; printf "%s\t%d\t%s\n", p, c, substr($0,2)}'
done > "$out"
cat "$out"
failed=0
grep -q 'ERROR' "$out" && failed=1
rm -f "$err" "$out"
exit $failed
