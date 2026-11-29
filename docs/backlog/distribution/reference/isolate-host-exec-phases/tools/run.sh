#!/bin/bash
# run.sh <label> <cmd...>: under the caller's lock. Refuses (exit 3, no run) unless load1 ≤ 3 within 240 s.
# Records uptime before/after and the CPU the rest of the machine used meanwhile (Δ busy jiffies −
# this command's own CPU). Verdict, one rule for every run: kept iff load1 ≤ 3 at the start and the
# rest of the machine averaged ≤ 2.0 cores during it.
export PATH=${NODE24_BIN:-${NODE24_BIN:?}}:$PATH
label=$1; shift
S_SUB=$(dirname "$0")/sub.py
out=${SCRATCH:?}/runs
mkdir -p $out
ok=0
for i in $(seq 1 24); do l=$(cut -d' ' -f1 /proc/loadavg); awk "BEGIN{exit !($l <= 3.0)}" && { ok=1; break; }; sleep 10; done
if [ $ok = 0 ]; then echo "$label REFUSED: load $(cat /proc/loadavg)" | tee -a $out/refused.log; exit 3; fi
busy() { awk '/^cpu /{print $2+$3+$4+$7+$8+$9}' /proc/stat; }
b0=$(busy); s0=$(date +%s.%N); u0=$(uptime); l0=$(cut -d' ' -f1 /proc/loadavg)
TIMEFORMAT='%U %S'
{ time python3 -I $S_SUB "$@" > $out/$label.out 2>&1 ; } 2> $out/$label.time
b1=$(busy); s1=$(date +%s.%N); u1=$(uptime)
read us sy < $out/$label.time
hz=$(getconf CLK_TCK)
foreign=$(awk "BEGIN{w=$s1-$s0; printf \"%.2f\", (($b1-$b0)/$hz - $us - $sy)/w}")
own=$(awk "BEGIN{w=$s1-$s0; printf \"%.2f\", ($us + $sy)/w}")
verdict=$(awk "BEGIN{print ($l0 <= 3.0 && $foreign <= 2.0) ? \"kept\" : \"discarded\"}")
{ echo "label $label"; echo "before: $u0"; echo "after:  $u1"; echo "wall $(awk "BEGIN{print $s1-$s0}") s; own CPU $own cores avg; rest of machine $foreign cores avg"; echo "verdict: $verdict (load1 at start ≤ 3 and rest of machine ≤ 2.0 cores)"; } >> $out/$label.out
tail -5 $out/$label.out
