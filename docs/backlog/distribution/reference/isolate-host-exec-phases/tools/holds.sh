#!/bin/bash
# holds.sh <spec>...: takes the machine lock (blocking) FIRST, then each run waits inside the hold
# ≤ 240 s for load1 ≤ 3 (run.sh; refused otherwise). A hold ends after the run that passes 8 min
# (≤ ~15 min with a run and its wait); then the lock is released for others and taken again.
# Refused runs are retried once at the end.
S=${SCRATCH:?}
export SCRATCH=$S REPO=${REPO:?}
exec 9>/tmp/rifty-heavy.lock
held=0; i=0; retry=()
go() {
  for spec in "$@"; do
    i=$((i+1)); name=${spec%%=*}; spec=${spec#*=}
    if [ $held = 0 ]; then flock 9; held=1; start=$(date +%s); echo "HOLD start $(date +%T) load $(cut -d' ' -f1-3 /proc/loadavg)"; fi
    before=$(cat $S/runs/refused.log 2>/dev/null | wc -l)
    $S/series.sh $name.$i "$spec"
    [ "$(cat $S/runs/refused.log 2>/dev/null | wc -l)" != "$before" ] && retry+=("$name=$spec")
    if [ $(( $(date +%s) - start )) -gt 480 ]; then flock -u 9; held=0; echo "HOLD released $(date +%T)"; sleep 30; fi
  done
}
go "$@"
r=("${retry[@]}"); retry=(); [ ${#r[@]} -gt 0 ] && { echo "RETRY ${r[*]}"; go "${r[@]}"; }
[ $held = 1 ] && flock -u 9
echo "ALL-HOLDS done $(date +%T); still refused: ${retry[*]}"
