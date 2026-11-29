#!/bin/bash
# run.sh <label> <cmd...>: under the caller's lock; waits ≤ 600 s for load1 ≤ 3, records uptime before/after
# and the CPU the rest of the machine used meanwhile (Δ busy jiffies − this command's own CPU).
export PATH=${NODE24_BIN:?}:$PATH
label=$1; shift
out=${SCRATCH:?}/runs
mkdir -p $out
for i in $(seq 1 60); do l=$(cut -d' ' -f1 /proc/loadavg); awk "BEGIN{exit !($l <= 3.0)}" && break; sleep 10; done
busy() { awk '/^cpu /{print $2+$3+$4+$7+$8+$9}' /proc/stat; }
b0=$(busy); s0=$(date +%s.%N); u0=$(uptime)
TIMEFORMAT='%U %S'
{ time "$@" > $out/$label.out 2>&1 ; } 2> $out/$label.time
b1=$(busy); s1=$(date +%s.%N); u1=$(uptime)
read us sy < $out/$label.time
hz=$(getconf CLK_TCK)
foreign=$(awk "BEGIN{w=$s1-$s0; printf \"%.2f\", (($b1-$b0)/$hz - $us - $sy)/w}")
own=$(awk "BEGIN{w=$s1-$s0; printf \"%.2f\", ($us + $sy)/w}")
{ echo "label $label"; echo "before: $u0"; echo "after:  $u1"; echo "wall $(awk "BEGIN{print $s1-$s0}") s; own CPU $own cores avg; rest of machine $foreign cores avg"; } >> $out/$label.out
tail -4 $out/$label.out
